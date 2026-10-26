/**
 * TT-04 — hợp đồng currentLevel trên /api/vocab/settings (mục 6.3):
 *
 *  - GET cộng currentLevel + effectiveLevel + levelSource vào body
 *    (các trường cũ giữ nguyên).
 *  - PUT nhận currentLevel ∈ A1..C2 → cấp hiệu lực thành 'declared'
 *    ngay ở response; null → xoá khai báo, quay về suy/mặc định;
 *    giá trị khác (chuỗi lạ, số) → 422 VALIDATION_ERROR và không ghi.
 *  - Chưa khai báo + tiến độ từ chuẩn đạt ngưỡng → levelSource
 *    'derived' với cấp suy được (chỉ từ chuẩn — tầng SQL lọc gợi ý).
 *
 * Harness theo mẫu vocab-routes.test.ts: DB giả có trạng thái định
 * tuyến theo nội dung SQL; invokeRoute chạy chuỗi handler thật với
 * JWT thật.
 */
import { describe, it, expect, vi, beforeAll, beforeEach } from 'vitest';
import { Request, Response } from 'express';
import { pool } from '../../db';
import { signToken } from '../../auth/jwt';

vi.mock('../../db', () => ({
  pool: {
    query: vi.fn(),
    connect: vi.fn(),
  },
}));

const ACC = 'acc-level-a';
const PROF = 'prof-level-a';

interface FakeState {
  settings: Map<string, Record<string, unknown>>;
  countRows: Array<{ level: string; seen: number; mastered: number }>;
}

function freshState(): FakeState {
  return { settings: new Map(), countRows: [] };
}

function createFakeQuery(state: FakeState) {
  return async (sqlRaw: string, params: any[] = []) => {
    const sql = String(sqlRaw).replace(/\s+/g, ' ').trim();

    if (/^(BEGIN|COMMIT|ROLLBACK)\b/i.test(sql)) return { rows: [] };
    if (/token_version/i.test(sql)) {
      return { rows: params[0] === ACC ? [{ token_version: 0 }] : [] };
    }
    if (/SELECT id FROM profiles WHERE account_id/i.test(sql)) {
      return { rows: params[0] === ACC ? [{ id: PROF }] : [] };
    }

    if (/INSERT INTO vocab_study_settings/i.test(sql)) {
      if (!state.settings.has(params[0])) {
        state.settings.set(params[0], {
          new_per_day: 15,
          review_ratio: 2,
          easy_max_wrong: 0,
          good_max_wrong: 3,
          hard_max_wrong: 6,
          cefr_levels: ['A1', 'A2', 'B1', 'B2', 'C1'],
          current_level: null,
        });
      }
      return { rows: [] };
    }
    if (/UPDATE vocab_study_settings/i.test(sql)) {
      const prev = state.settings.get(params[0]) ?? {};
      state.settings.set(params[0], {
        ...prev,
        new_per_day: params[1],
        review_ratio: params[2],
        easy_max_wrong: params[3],
        good_max_wrong: params[4],
        hard_max_wrong: params[5],
        cefr_levels: params[6],
        current_level: params[7],
      });
      return { rows: [] };
    }
    if (/FROM vocab_study_settings/i.test(sql)) {
      const row = state.settings.get(params[0]);
      return { rows: row ? [row] : [] };
    }
    if (/GROUP BY wd\.cefr_level/i.test(sql)) {
      return { rows: state.countRows };
    }

    throw new Error(`SQL không ngờ trong DB giả: ${sql}`);
  };
}

// ─── Harness req/res (noi theo vocab-routes.test.ts) ──────────

function makeReq(overrides: Record<string, unknown> = {}): Request {
  return {
    body: {},
    cookies: {},
    headers: {},
    params: {},
    query: {},
    ...overrides,
  } as unknown as Request;
}

function makeRes(): Response & Record<string, any> {
  return {
    status: vi.fn().mockReturnThis(),
    json: vi.fn().mockReturnThis(),
    cookie: vi.fn().mockReturnThis(),
    clearCookie: vi.fn().mockReturnThis(),
  } as unknown as Response & Record<string, any>;
}

function statusOf(res: Record<string, any>): number {
  const calls = res.status.mock.calls;
  return calls.length ? calls[calls.length - 1][0] : 200;
}

function bodyOf(res: Record<string, any>): any {
  const calls = res.json.mock.calls;
  return calls.length ? calls[calls.length - 1][0] : undefined;
}

async function invokeRoute(
  router: any,
  method: string,
  path: string,
  req: Request,
  res: Response
): Promise<void> {
  const layer = router.stack.find(
    (s: any) => s.route?.path === path && s.route?.methods?.[method]
  );
  if (!layer) throw new Error(`Không tìm thấy route ${method.toUpperCase()} ${path}`);
  for (const entry of layer.route.stack) {
    let advanced = false;
    await entry.handle(req, res, () => {
      advanced = true;
    });
    if (!advanced) return;
  }
}

function authReq(overrides: Record<string, unknown> = {}): Request {
  return makeReq({
    cookies: { auth_token: signToken({ accountId: ACC, email: 'level@example.com', tv: 0 }) },
    ...overrides,
  });
}

let vocabRouter: any;
let state: FakeState;

beforeAll(async () => {
  vocabRouter = (await import('../../routes/vocab.route')).default;
});

beforeEach(() => {
  state = freshState();
  const fakeQuery = createFakeQuery(state);
  vi.mocked(pool.query).mockReset();
  vi.mocked(pool.query).mockImplementation(fakeQuery as any);
  vi.mocked(pool.connect).mockReset();
  vi.mocked(pool.connect).mockResolvedValue({ query: fakeQuery, release: vi.fn() } as any);
});

// ═══════════════════════════════════════════════════════════════

describe('TT-04 — settings currentLevel', () => {
  it('GET: chưa khai báo, trắng tiến độ → currentLevel null, effectiveLevel A2, levelSource default; trường cũ nguyên vẹn', async () => {
    const res = makeRes();
    await invokeRoute(vocabRouter, 'get', '/settings', authReq(), res);

    expect(statusOf(res)).toBe(200);
    expect(bodyOf(res)).toEqual({
      newPerDay: 15,
      reviewRatio: 2,
      easyMaxWrong: 0,
      goodMaxWrong: 3,
      hardMaxWrong: 6,
      cefrLevels: ['A1', 'A2', 'B1', 'B2', 'C1'],
      currentLevel: null,
      effectiveLevel: 'A2',
      levelSource: 'default',
      // Ôn bù ngày trống (2026-10-26): trường mới, mặc định false.
      fillReviewEnabled: false,
    });
  });

  it('GET: chưa khai báo nhưng tiến độ chuẩn đạt ngưỡng → levelSource derived', async () => {
    state.countRows = [{ level: 'B1', seen: 60, mastered: 25 }];
    const res = makeRes();
    await invokeRoute(vocabRouter, 'get', '/settings', authReq(), res);

    expect(bodyOf(res)).toMatchObject({
      currentLevel: null,
      effectiveLevel: 'B1',
      levelSource: 'derived',
    });
  });

  it('PUT currentLevel hợp lệ → 200 declared ngay ở response và bền qua GET lại', async () => {
    const res = makeRes();
    await invokeRoute(
      vocabRouter, 'put', '/settings',
      authReq({ body: { currentLevel: 'B2' } }),
      res
    );
    expect(statusOf(res)).toBe(200);
    expect(bodyOf(res)).toMatchObject({
      currentLevel: 'B2',
      effectiveLevel: 'B2',
      levelSource: 'declared',
    });

    const res2 = makeRes();
    await invokeRoute(vocabRouter, 'get', '/settings', authReq(), res2);
    expect(bodyOf(res2)).toMatchObject({ currentLevel: 'B2', levelSource: 'declared' });
  });

  it('PUT currentLevel = null → xoá khai báo, quay về mặc định', async () => {
    const seed = makeRes();
    await invokeRoute(
      vocabRouter, 'put', '/settings',
      authReq({ body: { currentLevel: 'C1' } }),
      seed
    );
    expect(bodyOf(seed).levelSource).toBe('declared');

    const res = makeRes();
    await invokeRoute(
      vocabRouter, 'put', '/settings',
      authReq({ body: { currentLevel: null } }),
      res
    );
    expect(statusOf(res)).toBe(200);
    expect(bodyOf(res)).toMatchObject({
      currentLevel: null,
      effectiveLevel: 'A2',
      levelSource: 'default',
    });
  });

  it.each([
    [{ currentLevel: 'X9' }, 'cấp lạ'],
    [{ currentLevel: 'a1' }, 'cấp thường'],
    [{ currentLevel: 3 }, 'số'],
    [{ currentLevel: true }, 'boolean'],
  ] as Array<[Record<string, unknown>, string]>)(
    'PUT body %o → 422 VALIDATION_ERROR (%s) và không ghi',
    async (body) => {
      const res = makeRes();
      await invokeRoute(vocabRouter, 'put', '/settings', authReq({ body }), res);

      expect(statusOf(res)).toBe(422);
      expect(bodyOf(res).error.code).toBe('VALIDATION_ERROR');
      expect(state.settings.get(PROF)?.current_level ?? null).toBeNull();
    }
  );

  it('PUT không nhắc currentLevel → khai báo hiện có được giữ nguyên', async () => {
    const seed = makeRes();
    await invokeRoute(
      vocabRouter, 'put', '/settings',
      authReq({ body: { currentLevel: 'B1' } }),
      seed
    );

    const res = makeRes();
    await invokeRoute(
      vocabRouter, 'put', '/settings',
      authReq({ body: { newPerDay: 20 } }),
      res
    );
    expect(statusOf(res)).toBe(200);
    expect(bodyOf(res)).toMatchObject({
      newPerDay: 20,
      currentLevel: 'B1',
      levelSource: 'declared',
    });
  });
});
