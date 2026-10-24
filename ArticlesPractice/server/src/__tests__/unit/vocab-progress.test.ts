/**
 * Test GET /api/vocab/progress (TT-01 Đợt 4 — bản đồ tiến độ theo
 * cấp, DX-07) + hàm thuần buildProgressPayload:
 *
 * - Không JWT → 401 UNAUTHENTICATED, không truy vấn dữ liệu.
 * - Có JWT → 200 { levels[5], totals, weekActivity[7] }: levels
 *   luôn đủ A1–C1 đúng thứ tự (cấp dataset không có dòng → 0),
 *   số liệu seen/learning/mastered/due lấy từ liên kết
 *   word_definitions.cefr_level ↔ user_vocabularies.word;
 *   weekActivity luôn đủ 7 ngày kết thúc hôm nay (Asia/Saigon),
 *   ngày không hoạt động lấp 0.
 *
 * Harness theo mẫu vocab-stats.test.ts: mock pool trả đúng các
 * dòng thô của 3 truy vấn (levels / totals / activity), JWT thật
 * qua authenticateProfile thật.
 */
import { describe, it, expect, vi, beforeAll, beforeEach } from 'vitest';
import { Request, Response } from 'express';
import { pool } from '../../db';
import { signToken } from '../../auth/jwt';
import { buildProgressPayload, saigonToday } from '../../services/vocabSessions';

vi.mock('../../db', () => ({
  pool: {
    query: vi.fn(),
    connect: vi.fn(),
  },
}));

const ACC = 'acc-vocab-progress';
const PROF = 'prof-vocab-progress';

const UNAUTH_BODY = {
  error: {
    code: 'UNAUTHENTICATED',
    message: 'Tính năng này yêu cầu đăng nhập bằng tài khoản',
  },
};

function shiftDate(dateStr: string, deltaDays: number): string {
  const ms = new Date(`${dateStr}T00:00:00Z`).getTime() + deltaDays * 86400000;
  return new Date(ms).toISOString().slice(0, 10);
}

// Dòng thô mà DB giả trả cho 3 truy vấn của service.
let levelRows: Array<Record<string, unknown>> = [];
let totalsRow: Record<string, unknown> | null = null;
let activityRows: Array<Record<string, unknown>> = [];

function createFakeQuery() {
  return async (sqlRaw: string, params: any[] = []) => {
    const sql = String(sqlRaw).replace(/\s+/g, ' ').trim();
    if (/token_version/i.test(sql)) {
      return { rows: params[0] === ACC ? [{ token_version: 0 }] : [] };
    }
    if (/SELECT id FROM profiles WHERE account_id/i.test(sql)) {
      return { rows: params[0] === ACC ? [{ id: PROF }] : [] };
    }
    if (/FROM word_definitions wd/i.test(sql)) {
      expect(params[0]).toBe(PROF);
      expect(params[1]).toEqual(['A1', 'A2', 'B1', 'B2', 'C1']);
      return { rows: levelRows };
    }
    if (/AS due_today/i.test(sql)) {
      expect(params[0]).toBe(PROF);
      return { rows: totalsRow ? [totalsRow] : [] };
    }
    if (/FROM vocab_study_sessions s/i.test(sql) && /items_done/i.test(sql)) {
      expect(params[0]).toBe(PROF);
      // Khoảng tuần: 7 ngày kết thúc hôm nay (Asia/Saigon)
      expect(params[2]).toBe(saigonToday());
      expect(params[1]).toBe(shiftDate(saigonToday(), -6));
      return { rows: activityRows };
    }
    throw new Error(`SQL không ngờ trong DB giả: ${sql}`);
  };
}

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

let vocabRouter: any;

beforeAll(async () => {
  vocabRouter = (await import('../../routes/vocab.route')).default;
});

beforeEach(() => {
  levelRows = [];
  totalsRow = null;
  activityRows = [];
  const fakeQuery = createFakeQuery();
  vi.mocked(pool.query).mockReset();
  vi.mocked(pool.query).mockImplementation(fakeQuery as any);
});

describe('buildProgressPayload (thuần)', () => {
  it('không có dữ liệu → levels đủ A1–C1 toàn 0, totals 0, tuần đủ 7 ngày lấp 0', () => {
    const payload = buildProgressPayload([], null, [], '2026-10-24');
    expect(payload.levels).toEqual([
      { level: 'A1', total: 0, seen: 0, learning: 0, mastered: 0, due: 0 },
      { level: 'A2', total: 0, seen: 0, learning: 0, mastered: 0, due: 0 },
      { level: 'B1', total: 0, seen: 0, learning: 0, mastered: 0, due: 0 },
      { level: 'B2', total: 0, seen: 0, learning: 0, mastered: 0, due: 0 },
      { level: 'C1', total: 0, seen: 0, learning: 0, mastered: 0, due: 0 },
    ]);
    expect(payload.totals).toEqual({ seen: 0, mastered: 0, dueToday: 0 });
    expect(payload.weekActivity).toHaveLength(7);
    expect(payload.weekActivity[0].date).toBe('2026-10-18');
    expect(payload.weekActivity[6]).toEqual({ date: '2026-10-24', itemsDone: 0, sessions: 0 });
  });

  it('cấp thiếu dòng được lấp 0 đúng vị trí; hoạt động gộp đúng ngày', () => {
    const payload = buildProgressPayload(
      [
        { level: 'B1', total: 2166, seen: 40, learning: 35, mastered: 5, due: 9 },
        { level: 'A1', total: 1077, seen: 100, learning: 80, mastered: 20, due: 0 },
      ],
      { seen: 140, mastered: 25, due_today: 9 },
      [
        { study_date: '2026-10-24', items_done: 15, sessions: 1 },
        { study_date: '2026-10-21', items_done: 30, sessions: 2 },
      ],
      '2026-10-24'
    );
    // Thứ tự luôn A1 → C1 dù dòng vào lộn thứ tự; B2/C1 (thiếu) = 0
    expect(payload.levels.map((l) => l.level)).toEqual(['A1', 'A2', 'B1', 'B2', 'C1']);
    expect(payload.levels[0]).toMatchObject({ total: 1077, seen: 100, mastered: 20 });
    expect(payload.levels[2]).toMatchObject({ total: 2166, seen: 40, due: 9 });
    expect(payload.levels[3]).toEqual({ level: 'B2', total: 0, seen: 0, learning: 0, mastered: 0, due: 0 });
    expect(payload.totals).toEqual({ seen: 140, mastered: 25, dueToday: 9 });
    expect(payload.weekActivity[6]).toEqual({ date: '2026-10-24', itemsDone: 15, sessions: 1 });
    expect(payload.weekActivity[3]).toEqual({ date: '2026-10-21', itemsDone: 30, sessions: 2 });
  });
});

describe('GET /api/vocab/progress', () => {
  it('không đăng nhập → 401', async () => {
    const res = makeRes();
    await invokeRoute(vocabRouter, 'get', '/progress', makeReq(), res);
    expect(statusOf(res)).toBe(401);
    expect(bodyOf(res)).toEqual(UNAUTH_BODY);
  });

  it('đăng nhập → 200 với số liệu đếm đúng theo cấp', async () => {
    const today = saigonToday();
    levelRows = [
      { level: 'A1', total: 1077, seen: 12, learning: 10, mastered: 2, due: 3 },
      { level: 'A2', total: 1243, seen: 4, learning: 4, mastered: 0, due: 1 },
      { level: 'B1', total: 2166, seen: 0, learning: 0, mastered: 0, due: 0 },
      { level: 'B2', total: 2411, seen: 1, learning: 0, mastered: 1, due: 0 },
      { level: 'C1', total: 906, seen: 0, learning: 0, mastered: 0, due: 0 },
    ];
    totalsRow = { seen: 17, mastered: 3, due_today: 4 };
    activityRows = [
      { study_date: shiftDate(today, -1), items_done: 15, sessions: 1 },
      { study_date: today, items_done: 8, sessions: 1 },
    ];
    const res = makeRes();
    await invokeRoute(
      vocabRouter,
      'get',
      '/progress',
      makeReq({
        cookies: { auth_token: signToken({ accountId: ACC, email: 'progress@example.com', tv: 0 }) },
      }),
      res
    );

    expect(statusOf(res)).toBe(200);
    const body = bodyOf(res);
    expect(body.levels).toHaveLength(5);
    expect(body.levels[0]).toEqual({ level: 'A1', total: 1077, seen: 12, learning: 10, mastered: 2, due: 3 });
    expect(body.levels[3]).toEqual({ level: 'B2', total: 2411, seen: 1, learning: 0, mastered: 1, due: 0 });
    expect(body.totals).toEqual({ seen: 17, mastered: 3, dueToday: 4 });
    expect(body.weekActivity).toHaveLength(7);
    expect(body.weekActivity[6]).toEqual({ date: today, itemsDone: 8, sessions: 1 });
    expect(body.weekActivity[5]).toEqual({ date: shiftDate(today, -1), itemsDone: 15, sessions: 1 });
    expect(body.weekActivity[0].itemsDone).toBe(0);
  });

  it('người học chưa có thẻ nào → levels vẫn có total của dataset, seen toàn 0', async () => {
    levelRows = [
      { level: 'A1', total: 1077, seen: 0, learning: 0, mastered: 0, due: 0 },
      { level: 'C1', total: 906, seen: 0, learning: 0, mastered: 0, due: 0 },
    ];
    totalsRow = { seen: 0, mastered: 0, due_today: 0 };
    const res = makeRes();
    await invokeRoute(
      vocabRouter,
      'get',
      '/progress',
      makeReq({
        cookies: { auth_token: signToken({ accountId: ACC, email: 'progress@example.com', tv: 0 }) },
      }),
      res
    );
    expect(statusOf(res)).toBe(200);
    const body = bodyOf(res);
    expect(body.levels[0]).toMatchObject({ level: 'A1', total: 1077, seen: 0 });
    expect(body.levels[4]).toMatchObject({ level: 'C1', total: 906, seen: 0 });
    expect(body.totals).toEqual({ seen: 0, mastered: 0, dueToday: 0 });
  });
});
