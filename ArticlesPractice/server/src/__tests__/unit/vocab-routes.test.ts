/**
 * Test hợp đồng Đợt 1 của /api/vocab (TT-01 nền + TT-05 ghi vết tra):
 *
 * - GET /settings: chưa có dòng → tạo mặc định (15/2/0/3/6, A1..C1).
 * - PUT /settings: cập nhật từng phần; sai kiểu/khoảng → 422; ngưỡng
 *   được kiểm trên bản GỘP với cấu hình hiện tại.
 * - POST /lookups: resolve token về headword bằng pipeline lookup nội
 *   bộ (headword thắng; biến hình qua word_forms; token dính dấu câu
 *   vẫn resolve), upsert thẻ source 'lookup' + ghi event; tra lặp khi
 *   event chưa consumed thì GỘP (không thêm dòng, cập nhật ngữ cảnh);
 *   không resolve được → 404 và không ghi gì; thiếu word → 422.
 * - POST /words/:word/favorite: đặt/bỏ is_saved (thẻ mới source
 *   'manual'), resolve cả dạng biến hình; saved không phải boolean →
 *   422; từ không có trong từ điển → 404.
 * - GET /words/:word/favorite: đọc trạng thái is_saved hiện tại
 *   (chỉ đọc — không upsert thẻ, không ghi event), resolve cả dạng
 *   biến hình; từ không có trong từ điển → 404.
 * - Mọi endpoint: không JWT tài khoản → 401 UNAUTHENTICATED và không
 *   ghi bất kỳ dữ liệu nào.
 *
 * Harness theo mẫu gating.test.ts: pool bị mock bằng DB giả có trạng
 * thái định tuyến theo nội dung SQL; invokeRoute chạy toàn bộ chuỗi
 * handler của route (gồm authenticateProfile thật) với JWT thật.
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

// ─── Hằng số hợp đồng ─────────────────────────────────────────

const UNAUTH_BODY = {
  error: {
    code: 'UNAUTHENTICATED',
    message: 'Tính năng này yêu cầu đăng nhập bằng tài khoản',
  },
};

const ACC = 'acc-vocab-a';
const PROF = 'prof-vocab-a';
const ARTICLE_ID = '3f6d0e62-6c4f-4f3a-9d2a-1b2c3d4e5f60';

const DEFAULT_SETTINGS_ROW = {
  new_per_day: 15,
  review_ratio: 2,
  easy_max_wrong: 0,
  good_max_wrong: 3,
  hard_max_wrong: 6,
  cefr_levels: ['A1', 'A2', 'B1', 'B2', 'C1'],
};

// ─── DB giả có trạng thái ─────────────────────────────────────

interface FakeCard {
  encounter_count: number;
  is_saved: boolean;
  source: string | null;
}

interface FakeEvent {
  id: string;
  profile_id: string;
  word: string;
  token_raw: string | null;
  article_id: string | null;
  segment_index: number | null;
  sentence: string | null;
  consumed: boolean;
}

interface FakeState {
  settings: Map<string, Record<string, unknown>>;
  cards: Map<string, FakeCard>;
  events: FakeEvent[];
  knownWords: Set<string>;
  formMap: Map<string, Array<{ lemma: string; form_class: string; label_vi: string }>>;
  calls: { sql: string; params: any[] }[];
}

function freshState(): FakeState {
  return {
    settings: new Map(),
    cards: new Map(),
    events: [],
    knownWords: new Set(['simmer', 'cancel', 'friend']),
    formMap: new Map([
      ['simmering', [{ lemma: 'simmer', form_class: 'verb_ing', label_vi: 'dạng -ing' }]],
      ['friends', [{ lemma: 'friend', form_class: 'plural', label_vi: 'số nhiều' }]],
    ]),
    calls: [],
  };
}

function createFakeQuery(state: FakeState) {
  return async (sqlRaw: string, params: any[] = []) => {
    const sql = String(sqlRaw).replace(/\s+/g, ' ').trim();
    state.calls.push({ sql, params });

    if (/^(BEGIN|COMMIT|ROLLBACK)\b/i.test(sql)) return { rows: [] };

    if (/token_version/i.test(sql)) {
      return { rows: params[0] === ACC ? [{ token_version: 0 }] : [] };
    }
    if (/SELECT id FROM profiles WHERE account_id/i.test(sql)) {
      return { rows: params[0] === ACC ? [{ id: PROF }] : [] };
    }

    // ── vocab_study_settings ──
    if (/INSERT INTO vocab_study_settings/i.test(sql)) {
      if (!state.settings.has(params[0])) {
        state.settings.set(params[0], { ...DEFAULT_SETTINGS_ROW });
      }
      return { rows: [] };
    }
    if (/UPDATE vocab_study_settings/i.test(sql)) {
      state.settings.set(params[0], {
        new_per_day: params[1],
        review_ratio: params[2],
        easy_max_wrong: params[3],
        good_max_wrong: params[4],
        hard_max_wrong: params[5],
        cefr_levels: params[6],
        // TT-04: current_level là tham số thứ 8 của UPDATE.
        current_level: params[7] ?? null,
      });
      return { rows: [] };
    }
    if (/FROM vocab_study_settings/i.test(sql)) {
      const row = state.settings.get(params[0]);
      return { rows: row ? [row] : [] };
    }
    // TT-04: truy vấn suy cấp hiệu lực (getEffectiveLevel) — suite
    // này không gieo tiến độ từ nên luôn 0 dòng; hợp đồng currentLevel
    // đầy đủ nằm ở vocab-settings-level.test.ts.
    if (/GROUP BY wd\.cefr_level/i.test(sql)) {
      return { rows: [] };
    }

    // ── dictionary resolve (lookupCacheFull của dictionary.ts) ──
    if (/family_members/i.test(sql)) {
      const word = params[0];
      if (!state.knownWords.has(word)) return { rows: [] };
      return {
        rows: [{
          word,
          phonetic: '/test/',
          audio_url: null,
          definitions: [],
          cefr_level: 'B2',
          family_root: null,
          level_inherited: false,
          family_members: [],
          form_candidates: [],
          forms_list: [],
        }],
      };
    }
    if (/SELECT lemma, form_class, label_vi FROM word_forms/i.test(sql)) {
      return { rows: state.formMap.get(params[0]) ?? [] };
    }

    // ── user_vocabularies: đọc is_saved (response lookups đợt 3) ──
    if (/SELECT is_saved FROM user_vocabularies/i.test(sql)) {
      const card = state.cards.get(`${params[0]}|${params[1]}`);
      return { rows: card ? [{ is_saved: card.is_saved }] : [] };
    }

    // ── user_vocabularies upsert ──
    if (/INSERT INTO user_vocabularies/i.test(sql)) {
      const [, profileId, word] = params;
      const key = `${profileId}|${word}`;
      const existing = state.cards.get(key);
      if (sql.includes("'lookup'")) {
        if (existing) {
          existing.encounter_count += 1;
          existing.source = 'lookup';
        } else {
          state.cards.set(key, { encounter_count: 1, is_saved: false, source: 'lookup' });
        }
      } else {
        const saved = params[3] as boolean;
        if (existing) {
          existing.is_saved = saved;
        } else {
          state.cards.set(key, { encounter_count: 1, is_saved: saved, source: 'manual' });
        }
      }
      return { rows: [] };
    }

    // ── vocab_lookup_events ──
    if (/SELECT id FROM vocab_lookup_events/i.test(sql)) {
      const pending = state.events.filter(
        (e) => e.profile_id === params[0] && e.word === params[1] && !e.consumed
      );
      return { rows: pending.length ? [{ id: pending[pending.length - 1].id }] : [] };
    }
    if (/UPDATE vocab_lookup_events/i.test(sql)) {
      const ev = state.events.find((e) => e.id === params[0]);
      if (ev) {
        ev.token_raw = params[1];
        ev.article_id = params[2];
        ev.segment_index = params[3];
        ev.sentence = params[4];
      }
      return { rows: [] };
    }
    if (/INSERT INTO vocab_lookup_events/i.test(sql)) {
      state.events.push({
        id: params[0],
        profile_id: params[1],
        word: params[2],
        token_raw: params[3],
        article_id: params[4],
        segment_index: params[5],
        sentence: params[6],
        consumed: false,
      });
      return { rows: [] };
    }

    throw new Error(`SQL không ngờ trong DB giả: ${sql}`);
  };
}

// ─── Tiện ích req/res + chạy route (noi theo gating.test.ts) ──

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
    cookies: { auth_token: signToken({ accountId: ACC, email: 'vocab@example.com', tv: 0 }) },
    ...overrides,
  });
}

// ─── Nạp router + trạng thái ──────────────────────────────────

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
// Settings
// ═══════════════════════════════════════════════════════════════

describe('GET /api/vocab/settings', () => {
  it('chưa có dòng → tạo mặc định và trả đúng hợp đồng 3.2', async () => {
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
      // TT-04 (mục 6.3): GET settings cộng ba trường cấp người học.
      currentLevel: null,
      effectiveLevel: 'A2',
      levelSource: 'default',
      // Ôn bù ngày trống (2026-10-26): trường mới, mặc định false.
      fillReviewEnabled: false,
      // Nhịp dừng sau khi gõ xong (ADVANCE-PAUSE, 2026-11-09):
      // mặc định 1000ms, không bấm tay.
      advanceDelayMs: 1000,
      advanceManual: false,
    });
    expect(state.settings.has(PROF)).toBe(true);
  });

  it('không đăng nhập → 401 và không tạo dòng cấu hình', async () => {
    const res = makeRes();
    await invokeRoute(vocabRouter, 'get', '/settings', makeReq(), res);

    expect(statusOf(res)).toBe(401);
    expect(bodyOf(res)).toEqual(UNAUTH_BODY);
    expect(state.settings.size).toBe(0);
  });
});

describe('PUT /api/vocab/settings', () => {
  it('cập nhật từng phần hợp lệ → trả cấu hình đã gộp, đọc lại khớp', async () => {
    const res = makeRes();
    await invokeRoute(
      vocabRouter, 'put', '/settings',
      authReq({ body: { newPerDay: 20, cefrLevels: ['A2', 'B1', 'A2'] } }),
      res
    );

    expect(statusOf(res)).toBe(200);
    expect(bodyOf(res)).toEqual({
      newPerDay: 20,
      reviewRatio: 2,
      easyMaxWrong: 0,
      goodMaxWrong: 3,
      hardMaxWrong: 6,
      cefrLevels: ['A2', 'B1'],
      // TT-04 (mục 6.3): PUT settings cũng trả kèm ba trường cấp.
      currentLevel: null,
      effectiveLevel: 'A2',
      levelSource: 'default',
      fillReviewEnabled: false,
      advanceDelayMs: 1000,
      advanceManual: false,
    });

    const res2 = makeRes();
    await invokeRoute(vocabRouter, 'get', '/settings', authReq(), res2);
    expect(bodyOf(res2).newPerDay).toBe(20);
    expect(bodyOf(res2).cefrLevels).toEqual(['A2', 'B1']);
  });

  it.each([
    [{ newPerDay: 0 }, 'newPerDay dưới khoảng'],
    [{ newPerDay: 101 }, 'newPerDay trên khoảng'],
    [{ newPerDay: 15.5 }, 'newPerDay không nguyên'],
    [{ reviewRatio: 11 }, 'reviewRatio trên khoảng'],
    [{ reviewRatio: -1 }, 'reviewRatio âm'],
    [{ easyMaxWrong: -1 }, 'easyMaxWrong âm'],
    [{ cefrLevels: [] }, 'cefrLevels rỗng'],
    [{ cefrLevels: ['X9'] }, 'cefrLevels ngoài A1..C2'],
    [{ cefrLevels: 'A1' }, 'cefrLevels không phải mảng'],
  ] as Array<[Record<string, unknown>, string]>)('body %o → 422 VALIDATION_ERROR (%s)', async (body) => {
    const res = makeRes();
    await invokeRoute(vocabRouter, 'put', '/settings', authReq({ body }), res);

    expect(statusOf(res)).toBe(422);
    expect(bodyOf(res).error.code).toBe('VALIDATION_ERROR');
  });

  it('ngưỡng kiểm trên bản gộp: chỉ nâng easyMaxWrong lên 5 (good đang 3) → 422', async () => {
    const res = makeRes();
    await invokeRoute(
      vocabRouter, 'put', '/settings',
      authReq({ body: { easyMaxWrong: 5 } }),
      res
    );

    expect(statusOf(res)).toBe(422);
    expect(bodyOf(res).error.code).toBe('VALIDATION_ERROR');
  });

  it('nâng cả ba ngưỡng nhất quán → 200', async () => {
    const res = makeRes();
    await invokeRoute(
      vocabRouter, 'put', '/settings',
      authReq({ body: { easyMaxWrong: 1, goodMaxWrong: 4, hardMaxWrong: 8 } }),
      res
    );

    expect(statusOf(res)).toBe(200);
    expect(bodyOf(res)).toMatchObject({ easyMaxWrong: 1, goodMaxWrong: 4, hardMaxWrong: 8 });
  });
});

// ═══════════════════════════════════════════════════════════════
// Lookups (TT-05)
// ═══════════════════════════════════════════════════════════════

describe('POST /api/vocab/lookups', () => {
  it('tra headword thành công → 201, tạo thẻ lookup + event kèm ngữ cảnh', async () => {
    const res = makeRes();
    await invokeRoute(
      vocabRouter, 'post', '/lookups',
      authReq({
        body: {
          word: 'simmer',
          articleId: ARTICLE_ID,
          segmentIndex: 12,
          sentence: 'Let the sauce simmer for ten minutes.',
        },
      }),
      res
    );

    expect(statusOf(res)).toBe(201);
    expect(bodyOf(res)).toEqual({ queued: true, word: 'simmer', saved: false });
    expect(state.cards.get(`${PROF}|simmer`)).toEqual({
      encounter_count: 1,
      is_saved: false,
      source: 'lookup',
    });
    expect(state.events).toHaveLength(1);
    expect(state.events[0]).toMatchObject({
      profile_id: PROF,
      word: 'simmer',
      token_raw: 'simmer',
      article_id: ARTICLE_ID,
      segment_index: 12,
      sentence: 'Let the sauce simmer for ten minutes.',
      consumed: false,
    });
  });

  it('từ đã Lưu từ trước → response lookups mang saved=true (đợt 3, khởi tạo nút Lưu ở popup)', async () => {
    const favRes = makeRes();
    await invokeRoute(
      vocabRouter, 'post', '/words/:word/favorite',
      authReq({ params: { word: 'cancel' }, body: { saved: true } }),
      favRes
    );
    expect(statusOf(favRes)).toBe(200);

    const res = makeRes();
    await invokeRoute(
      vocabRouter, 'post', '/lookups',
      authReq({ body: { word: 'cancel' } }),
      res
    );

    expect(statusOf(res)).toBe(201);
    expect(bodyOf(res)).toEqual({ queued: true, word: 'cancel', saved: true });
  });

  it('tra dạng biến hình → resolve về headword; tra lặp GỘP vào event chưa consumed', async () => {
    const res1 = makeRes();
    await invokeRoute(
      vocabRouter, 'post', '/lookups',
      authReq({ body: { word: 'simmer' } }),
      res1
    );
    expect(statusOf(res1)).toBe(201);

    const res2 = makeRes();
    await invokeRoute(
      vocabRouter, 'post', '/lookups',
      authReq({
        body: {
          word: 'simmering',
          articleId: ARTICLE_ID,
          segmentIndex: 3,
          sentence: 'Keep the sauce simmering gently.',
        },
      }),
      res2
    );

    expect(statusOf(res2)).toBe(201);
    expect(bodyOf(res2)).toEqual({ queued: true, word: 'simmer', saved: false });
    // Gộp: vẫn đúng 1 event, ngữ cảnh cập nhật theo lượt mới nhất
    expect(state.events).toHaveLength(1);
    expect(state.events[0]).toMatchObject({
      word: 'simmer',
      token_raw: 'simmering',
      segment_index: 3,
      sentence: 'Keep the sauce simmering gently.',
    });
    // Thẻ cộng encounter qua cả hai lượt
    expect(state.cards.get(`${PROF}|simmer`)?.encounter_count).toBe(2);
  });

  it('token dính dấu câu "friends." → resolve về "friend"', async () => {
    const res = makeRes();
    await invokeRoute(
      vocabRouter, 'post', '/lookups',
      authReq({ body: { word: 'friends.' } }),
      res
    );

    expect(statusOf(res)).toBe(201);
    expect(bodyOf(res)).toEqual({ queued: true, word: 'friend', saved: false });
    expect(state.events[0].word).toBe('friend');
    expect(state.events[0].token_raw).toBe('friends.');
  });

  it('từ không resolve được → 404 NOT_FOUND và không ghi thẻ/event nào', async () => {
    const res = makeRes();
    await invokeRoute(
      vocabRouter, 'post', '/lookups',
      authReq({ body: { word: 'zzqxunknown' } }),
      res
    );

    expect(statusOf(res)).toBe(404);
    expect(bodyOf(res).error.code).toBe('NOT_FOUND');
    expect(state.cards.size).toBe(0);
    expect(state.events).toHaveLength(0);
  });

  it('thiếu word → 422; articleId không phải UUID → 422; segmentIndex âm → 422', async () => {
    for (const body of [
      {},
      { word: 'simmer', articleId: 'khong-phai-uuid' },
      { word: 'simmer', segmentIndex: -1 },
    ]) {
      const res = makeRes();
      await invokeRoute(vocabRouter, 'post', '/lookups', authReq({ body }), res);
      expect(statusOf(res)).toBe(422);
      expect(bodyOf(res).error.code).toBe('VALIDATION_ERROR');
    }
    expect(state.events).toHaveLength(0);
  });

  it('không đăng nhập → 401 và không ghi gì', async () => {
    const res = makeRes();
    await invokeRoute(
      vocabRouter, 'post', '/lookups',
      makeReq({ body: { word: 'simmer' } }),
      res
    );

    expect(statusOf(res)).toBe(401);
    expect(bodyOf(res)).toEqual(UNAUTH_BODY);
    expect(state.cards.size).toBe(0);
    expect(state.events).toHaveLength(0);
  });
});

// ═══════════════════════════════════════════════════════════════
// Favorite (3.7)
// ═══════════════════════════════════════════════════════════════

describe('POST /api/vocab/words/:word/favorite', () => {
  it('lưu từ chưa có thẻ → tạo thẻ source manual, is_saved=true', async () => {
    const res = makeRes();
    await invokeRoute(
      vocabRouter, 'post', '/words/:word/favorite',
      authReq({ params: { word: 'cancel' }, body: { saved: true } }),
      res
    );

    expect(statusOf(res)).toBe(200);
    expect(bodyOf(res)).toEqual({ word: 'cancel', saved: true });
    expect(state.cards.get(`${PROF}|cancel`)).toEqual({
      encounter_count: 1,
      is_saved: true,
      source: 'manual',
    });
  });

  it('bỏ lưu → is_saved=false, không đổi source/encounter của thẻ đã có', async () => {
    const res1 = makeRes();
    await invokeRoute(
      vocabRouter, 'post', '/words/:word/favorite',
      authReq({ params: { word: 'cancel' }, body: { saved: true } }),
      res1
    );
    const res2 = makeRes();
    await invokeRoute(
      vocabRouter, 'post', '/words/:word/favorite',
      authReq({ params: { word: 'cancel' }, body: { saved: false } }),
      res2
    );

    expect(statusOf(res2)).toBe(200);
    expect(bodyOf(res2)).toEqual({ word: 'cancel', saved: false });
    expect(state.cards.get(`${PROF}|cancel`)?.is_saved).toBe(false);
  });

  it('param là biến hình → resolve về headword trước khi đặt is_saved', async () => {
    const res = makeRes();
    await invokeRoute(
      vocabRouter, 'post', '/words/:word/favorite',
      authReq({ params: { word: 'simmering' }, body: { saved: true } }),
      res
    );

    expect(statusOf(res)).toBe(200);
    expect(bodyOf(res)).toEqual({ word: 'simmer', saved: true });
    expect(state.cards.has(`${PROF}|simmer`)).toBe(true);
  });

  it('saved không phải boolean → 422; từ không có trong từ điển → 404; không đăng nhập → 401', async () => {
    const res1 = makeRes();
    await invokeRoute(
      vocabRouter, 'post', '/words/:word/favorite',
      authReq({ params: { word: 'cancel' }, body: { saved: 'yes' } }),
      res1
    );
    expect(statusOf(res1)).toBe(422);

    const res2 = makeRes();
    await invokeRoute(
      vocabRouter, 'post', '/words/:word/favorite',
      authReq({ params: { word: 'zzqxunknown' }, body: { saved: true } }),
      res2
    );
    expect(statusOf(res2)).toBe(404);
    expect(bodyOf(res2).error.code).toBe('NOT_FOUND');

    const res3 = makeRes();
    await invokeRoute(
      vocabRouter, 'post', '/words/:word/favorite',
      makeReq({ params: { word: 'cancel' }, body: { saved: true } }),
      res3
    );
    expect(statusOf(res3)).toBe(401);
    expect(bodyOf(res3)).toEqual(UNAUTH_BODY);

    expect(state.cards.size).toBe(0);
  });
});

// ═══════════════════════════════════════════════════════════════
// Favorite — đọc trạng thái (vá trạng thái nút Lưu trang Từ điển)
// ═══════════════════════════════════════════════════════════════

describe('GET /api/vocab/words/:word/favorite', () => {
  it('chưa có thẻ → 200 saved=false và KHÔNG ghi bất cứ dữ liệu nào', async () => {
    const res = makeRes();
    await invokeRoute(
      vocabRouter, 'get', '/words/:word/favorite',
      authReq({ params: { word: 'cancel' } }),
      res
    );

    expect(statusOf(res)).toBe(200);
    expect(bodyOf(res)).toEqual({ word: 'cancel', saved: false });
    expect(state.cards.size).toBe(0);
    expect(state.events).toHaveLength(0);
    expect(
      state.calls.some((c) => /INSERT INTO user_vocabularies/i.test(c.sql))
    ).toBe(false);
  });

  it('phản ánh đúng trạng thái thật sau khi lưu rồi bỏ lưu qua POST', async () => {
    const resPost1 = makeRes();
    await invokeRoute(
      vocabRouter, 'post', '/words/:word/favorite',
      authReq({ params: { word: 'cancel' }, body: { saved: true } }),
      resPost1
    );

    const resGet1 = makeRes();
    await invokeRoute(
      vocabRouter, 'get', '/words/:word/favorite',
      authReq({ params: { word: 'cancel' } }),
      resGet1
    );
    expect(statusOf(resGet1)).toBe(200);
    expect(bodyOf(resGet1)).toEqual({ word: 'cancel', saved: true });

    const resPost2 = makeRes();
    await invokeRoute(
      vocabRouter, 'post', '/words/:word/favorite',
      authReq({ params: { word: 'cancel' }, body: { saved: false } }),
      resPost2
    );

    const resGet2 = makeRes();
    await invokeRoute(
      vocabRouter, 'get', '/words/:word/favorite',
      authReq({ params: { word: 'cancel' } }),
      resGet2
    );
    expect(statusOf(resGet2)).toBe(200);
    expect(bodyOf(resGet2)).toEqual({ word: 'cancel', saved: false });
  });

  it('param là biến hình → resolve về headword trước khi đọc', async () => {
    const resPost = makeRes();
    await invokeRoute(
      vocabRouter, 'post', '/words/:word/favorite',
      authReq({ params: { word: 'simmering' }, body: { saved: true } }),
      resPost
    );

    const res = makeRes();
    await invokeRoute(
      vocabRouter, 'get', '/words/:word/favorite',
      authReq({ params: { word: 'simmering' } }),
      res
    );

    expect(statusOf(res)).toBe(200);
    expect(bodyOf(res)).toEqual({ word: 'simmer', saved: true });
  });

  it('từ không có trong từ điển → 404; không đăng nhập → 401; vẫn không ghi gì', async () => {
    const res1 = makeRes();
    await invokeRoute(
      vocabRouter, 'get', '/words/:word/favorite',
      authReq({ params: { word: 'zzqxunknown' } }),
      res1
    );
    expect(statusOf(res1)).toBe(404);
    expect(bodyOf(res1).error.code).toBe('NOT_FOUND');

    const res2 = makeRes();
    await invokeRoute(
      vocabRouter, 'get', '/words/:word/favorite',
      makeReq({ params: { word: 'cancel' } }),
      res2
    );
    expect(statusOf(res2)).toBe(401);
    expect(bodyOf(res2)).toEqual(UNAUTH_BODY);

    expect(state.cards.size).toBe(0);
    expect(state.events).toHaveLength(0);
  });
});
