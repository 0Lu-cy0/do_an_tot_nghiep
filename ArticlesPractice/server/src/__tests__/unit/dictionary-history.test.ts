/**
 * Test LỊCH SỬ TRA TỪ theo tài khoản (migration 034 — đợt "Từ điển
 * mở cho khách + lịch sử tra từ", 2026-10-26) + việc MỞ hai đường
 * đọc từ điển cho khách.
 *
 * Khoá hành vi:
 *  1. Validate thuần: từ (trim/thường, 1..64, có chữ a–z), cefr
 *     thuộc A1..C2 hoặc null, gloss cắt 300, count nguyên 1..1000,
 *     mốc first <= last; bản ghi 1 lượt do server gán count/mốc.
 *  2. mergeHistoryValues thuần: count cộng dồn, first = min,
 *     last = max, ảnh chụp lấy của phía có last mới hơn (hoà →
 *     incoming).
 *  3. Route /api/dictionary/history*: KHÔNG cookie → 401 cả 4
 *     endpoint (lịch sử là dữ liệu cá nhân, khác đường đọc chung).
 *  4. Có cookie: POST ghi 1 lượt tạo dòng (count 1); POST lại cùng
 *     từ → count 2, first giữ nguyên; GET sort recent/frequent
 *     đúng thứ tự; limit kẹp; DELETE dọn sạch.
 *  5. Merge: batch hợp lệ gộp đúng (cộng count, min/max mốc,
 *     snapshot mới hơn thắng); batch có MỘT mục lỗi → 422 và
 *     KHÔNG ghi mục nào (validate toàn batch trước).
 *  6. Mở khách đường đọc: GET /words/search + /words/lookup KHÔNG
 *     cookie → 200; rate-limit key của khách là "guest:ip:...",
 *     của người đăng nhập là "profile:<id>:ip:..." (dịch vụ tra từ
 *     bị mock — chỉ kiểm tra route + middleware + khoá giới hạn).
 *  7. Endpoint game giữ nguyên mức chặt: GET /wordchain/leaderboard
 *     không cookie → 401.
 *  8. (B8, Đợt 3) Đường popup: payload chỉ {word, cefr, gloss} ghi
 *     qua cùng POST /history — hai lượt cùng từ gộp đúng luật (1
 *     dòng, count cộng, first giữ, snapshot mới thắng).
 *
 * Harness theo article-progress.test.ts: pool bị mock bằng DB giả
 * có trạng thái; middleware auth THẬT chạy trước handler.
 */
import { describe, it, expect, vi, beforeAll, beforeEach } from 'vitest';
import { Request, Response } from 'express';
import { pool } from '../../db';
import { signToken } from '../../auth/jwt';
import {
  normalizeHistoryWord,
  parseHistoryItem,
  mergeHistoryValues,
  type NormalizedHistoryItem,
} from '../../services/dictionaryHistory';

vi.mock('../../db', () => ({
  pool: {
    query: vi.fn(),
    connect: vi.fn(),
  },
}));

// Mock dịch vụ tra từ cho test mở khách (test 6): không chạm DB/API
// ngoài; ghi lại rate-limit key route truyền xuống.
const lookupCalls: Array<{ word: string; key: string }> = [];
vi.mock('../../routes/wordchain/dictionary', () => ({
  lookupWord: vi.fn(async (word: string, key: string) => {
    lookupCalls.push({ word, key });
    return {
      word,
      phonetic: null,
      audioUrl: null,
      audioGain: 1,
      definitions: [{ pos: 'noun', meaning_en: 'a test word', meaning_vi: 'từ kiểm tra', example: null }],
      cached: true,
      cefrLevel: 'A2',
      cefrSuggested: false,
      cefrBasis: null,
      levelInherited: false,
      familyRoot: word,
      family: [],
      formOf: null,
      formAlternatives: [],
      resolvedFrom: null,
      forms: [],
    };
  }),
  searchWordSuggestions: vi.fn(async (q: unknown) => {
    const prefix = typeof q === 'string' ? q.trim().toLowerCase() : '';
    if (prefix.length < 2) return [];
    return [{ word: 'resilient', cefrLevel: 'B2' }];
  }),
  getRateLimitRetryAfterSeconds: vi.fn(() => 30),
}));

// ─── Hằng số ────────────────────────────────────────────────────

const ACC = 'acc-dict-1';
const PROFILE = 'profile-dict-1';

// ─── DB giả có trạng thái ───────────────────────────────────────

interface HistoryRow {
  profile_id: string;
  word: string;
  cefr_level: string | null;
  gloss: string | null;
  lookup_count: number;
  first_looked_at: string;
  last_looked_at: string;
}

interface FakeState {
  history: Map<string, HistoryRow>; // `${profileId}|${word}` -> row
}

function freshState(): FakeState {
  return { history: new Map() };
}

function createFakeQuery(state: FakeState) {
  return async (sqlRaw: string, params: unknown[] = []): Promise<{ rows: any[] }> => {
    const sql = String(sqlRaw);

    if (/^\s*(BEGIN|COMMIT|ROLLBACK)/i.test(sql)) return { rows: [] };

    // Auth: token version + resolve profile
    if (/token_version/i.test(sql)) {
      return { rows: params[0] === ACC ? [{ token_version: 0 }] : [] };
    }
    if (/SELECT id FROM profiles WHERE account_id/i.test(sql)) {
      return { rows: params[0] === ACC ? [{ id: PROFILE }] : [] };
    }

    // Upsert lịch sử — mô phỏng đúng ngữ nghĩa ON CONFLICT của SQL
    // thật (cộng count, first = min, last = max, snapshot của phía
    // có last mới hơn; hoà → lấy bản ghi mới).
    if (/INSERT INTO dictionary_lookup_history/i.test(sql)) {
      const [profileId, word, cefr, gloss, count, firstIso, lastIso] = params as [
        string, string, string | null, string | null, number, string, string,
      ];
      const key = `${profileId}|${word}`;
      const existing = state.history.get(key);
      let row: HistoryRow;
      if (!existing) {
        row = {
          profile_id: profileId, word, cefr_level: cefr, gloss,
          lookup_count: count, first_looked_at: firstIso, last_looked_at: lastIso,
        };
      } else {
        const incomingNewer = lastIso >= existing.last_looked_at;
        row = {
          profile_id: profileId,
          word,
          cefr_level: incomingNewer ? cefr : existing.cefr_level,
          gloss: incomingNewer ? gloss : existing.gloss,
          lookup_count: existing.lookup_count + count,
          first_looked_at: existing.first_looked_at < firstIso ? existing.first_looked_at : firstIso,
          last_looked_at: existing.last_looked_at > lastIso ? existing.last_looked_at : lastIso,
        };
      }
      state.history.set(key, row);
      return { rows: [row] };
    }

    if (/DELETE FROM dictionary_lookup_history/i.test(sql)) {
      for (const key of [...state.history.keys()]) {
        if (key.startsWith(`${params[0]}|`)) state.history.delete(key);
      }
      return { rows: [] };
    }

    if (/FROM dictionary_lookup_history/i.test(sql)) {
      const profileId = params[0] as string;
      const limit = params[1] as number;
      const rows = [...state.history.values()].filter((r) => r.profile_id === profileId);
      if (/lookup_count DESC/i.test(sql)) {
        rows.sort((a, b) => b.lookup_count - a.lookup_count || b.last_looked_at.localeCompare(a.last_looked_at));
      } else {
        rows.sort((a, b) => b.last_looked_at.localeCompare(a.last_looked_at));
      }
      return { rows: rows.slice(0, limit) };
    }

    throw new Error(`SQL không ngờ trong DB giả: ${sql}`);
  };
}

// ─── Harness req/res ────────────────────────────────────────────

function makeReq(overrides: Record<string, unknown> = {}): Request {
  return {
    body: {},
    cookies: {},
    headers: {},
    params: {},
    query: {},
    ip: '203.0.113.7',
    ...overrides,
  } as unknown as Request;
}

function makeRes(): Response & Record<string, any> {
  return {
    status: vi.fn().mockReturnThis(),
    json: vi.fn().mockReturnThis(),
    send: vi.fn().mockReturnThis(),
    setHeader: vi.fn().mockReturnThis(),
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

/**
 * Chạy một route trong router có cả tầng `use` (middleware bọc
 * toàn router như authenticateProfile của dictionary.route) lẫn
 * route con: duyệt stack theo thứ tự, tầng use chạy trước, route
 * khớp method+path chạy sau; middleware không next thì dừng.
 */
async function invokeRoute(router: any, method: string, path: string, req: Request, res: Response): Promise<void> {
  for (const layer of router.stack) {
    if (layer.route) {
      if (layer.route.path !== path || !layer.route.methods?.[method]) continue;
      for (const entry of layer.route.stack) {
        let advanced = false;
        await entry.handle(req, res, () => { advanced = true; });
        if (!advanced) return;
      }
      return;
    }
    // Tầng use (middleware): chạy và tôn trọng next()
    let advanced = false;
    await layer.handle(req, res, () => { advanced = true; });
    if (!advanced) return;
  }
}

function authReq(overrides: Record<string, unknown> = {}): Request {
  return makeReq({
    cookies: { auth_token: signToken({ accountId: ACC, email: 'dict@example.com', tv: 0 }) },
    ...overrides,
  });
}

let dictionaryRouter: any;
let wordsRouter: any;
let leaderboardRouter: any;
let state: FakeState;

beforeAll(async () => {
  dictionaryRouter = (await import('../../routes/dictionary.route')).default;
  wordsRouter = (await import('../../routes/wordchain/words.route')).default;
  leaderboardRouter = (await import('../../routes/wordchain/leaderboard.route')).default;
});

beforeEach(() => {
  state = freshState();
  lookupCalls.length = 0;
  const fakeQuery = createFakeQuery(state);
  vi.mocked(pool.query).mockReset();
  vi.mocked(pool.query).mockImplementation(fakeQuery as any);
  vi.mocked(pool.connect).mockReset();
  vi.mocked(pool.connect).mockResolvedValue({ query: fakeQuery, release: vi.fn() } as any);
});

async function callDict(method: string, path: string, req: Request) {
  const res = makeRes();
  await invokeRoute(dictionaryRouter, method, path, req, res);
  return res;
}

// ═══════════════════════════════════════════════════════════════

describe('Validate thuần — parseHistoryItem / normalizeHistoryWord', () => {
  it('chuẩn hoá từ: trim + thường; loại rỗng/quá dài/không có chữ', () => {
    expect(normalizeHistoryWord('  Resilient ')).toBe('resilient');
    expect(normalizeHistoryWord('')).toBeNull();
    expect(normalizeHistoryWord('   ')).toBeNull();
    expect(normalizeHistoryWord('12345')).toBeNull();
    expect(normalizeHistoryWord('a'.repeat(65))).toBeNull();
    expect(normalizeHistoryWord(42)).toBeNull();
  });

  it('bản ghi 1 lượt: count/mốc do server gán, payload tự khai bị bỏ qua', () => {
    const item = parseHistoryItem(
      { word: 'Run', cefr: 'A1', gloss: 'chạy', count: 99, firstAt: 1, lastAt: 2 },
      { withCountAndTimestamps: false, now: 1_700_000_000_000 },
    );
    expect(item).toEqual({
      word: 'run', cefr: 'A1', gloss: 'chạy',
      count: 1, firstAt: 1_700_000_000_000, lastAt: 1_700_000_000_000,
    });
  });

  it('loại cefr ngoài thang, gloss sai kiểu; gloss dài bị cắt 300', () => {
    expect(parseHistoryItem({ word: 'run', cefr: 'D1' }, { withCountAndTimestamps: false })).toBeNull();
    expect(parseHistoryItem({ word: 'run', gloss: 5 }, { withCountAndTimestamps: false })).toBeNull();
    const long = parseHistoryItem({ word: 'run', gloss: 'x'.repeat(400) }, { withCountAndTimestamps: false });
    expect(long?.gloss).toHaveLength(300);
    const noGloss = parseHistoryItem({ word: 'run', gloss: '   ' }, { withCountAndTimestamps: false });
    expect(noGloss?.gloss).toBeNull();
  });

  it('bản gộp: đòi count nguyên 1..1000 và first <= last', () => {
    const ok = parseHistoryItem(
      { word: 'run', count: 3, firstAt: '2026-10-20T00:00:00.000Z', lastAt: '2026-10-25T00:00:00.000Z' },
      { withCountAndTimestamps: true },
    );
    expect(ok?.count).toBe(3);
    expect(ok?.firstAt).toBe(Date.parse('2026-10-20T00:00:00.000Z'));
    expect(parseHistoryItem({ word: 'run', count: 0, firstAt: 1, lastAt: 2 }, { withCountAndTimestamps: true })).toBeNull();
    expect(parseHistoryItem({ word: 'run', count: 1.5, firstAt: 1, lastAt: 2 }, { withCountAndTimestamps: true })).toBeNull();
    expect(parseHistoryItem({ word: 'run', count: 2, firstAt: 2000, lastAt: 1000 }, { withCountAndTimestamps: true })).toBeNull();
    expect(parseHistoryItem({ word: 'run', count: 2, firstAt: 'không-phải-ngày', lastAt: 1000 }, { withCountAndTimestamps: true })).toBeNull();
  });
});

describe('mergeHistoryValues — ngữ nghĩa gộp thuần', () => {
  const base = (over: Partial<NormalizedHistoryItem>): NormalizedHistoryItem => ({
    word: 'run', cefr: 'A1', gloss: 'chạy', count: 1, firstAt: 1000, lastAt: 2000, ...over,
  });

  it('cộng count, first = min, last = max, snapshot của phía mới hơn', () => {
    const merged = mergeHistoryValues(
      base({ count: 2, firstAt: 1000, lastAt: 3000, cefr: 'A1', gloss: 'cũ' }),
      base({ count: 3, firstAt: 500, lastAt: 2500, cefr: 'A2', gloss: 'mới hơn về từ nhưng last cũ hơn' }),
    );
    expect(merged.count).toBe(5);
    expect(merged.firstAt).toBe(500);
    expect(merged.lastAt).toBe(3000);
    // existing có last lớn hơn → snapshot giữ của existing
    expect(merged.cefr).toBe('A1');
    expect(merged.gloss).toBe('cũ');
  });

  it('hoà mốc last → snapshot lấy incoming', () => {
    const merged = mergeHistoryValues(
      base({ lastAt: 3000, cefr: 'A1', gloss: 'cũ' }),
      base({ lastAt: 3000, cefr: 'B1', gloss: 'mới' }),
    );
    expect(merged.cefr).toBe('B1');
    expect(merged.gloss).toBe('mới');
  });
});

describe('Route /api/dictionary/history — xác thực + ghi/đọc/xoá', () => {
  it('không cookie → 401 ở cả 4 endpoint', async () => {
    for (const [method, path] of [
      ['post', '/history'],
      ['get', '/history'],
      ['delete', '/history'],
      ['post', '/history/merge'],
    ] as const) {
      const res = await callDict(method, path, makeReq({ body: { word: 'run' } }));
      expect(statusOf(res), `${method} ${path}`).toBe(401);
    }
    expect(state.history.size).toBe(0);
  });

  it('POST ghi 1 lượt tạo dòng count 1; POST lại cùng từ → count 2, first giữ nguyên', async () => {
    const first = await callDict('post', '/history', authReq({ body: { word: 'Resilient', cefr: 'B2', gloss: 'kiên cường' } }));
    expect(statusOf(first)).toBe(201);
    const firstItem = bodyOf(first).item;
    expect(firstItem.word).toBe('resilient');
    expect(firstItem.count).toBe(1);
    expect(firstItem.cefr_level).toBe('B2');

    const second = await callDict('post', '/history', authReq({ body: { word: 'resilient', cefr: 'B2', gloss: 'kiên cường' } }));
    expect(statusOf(second)).toBe(201);
    const secondItem = bodyOf(second).item;
    expect(secondItem.count).toBe(2);
    expect(secondItem.first_looked_at).toBe(firstItem.first_looked_at);
    expect(state.history.size).toBe(1);
  });

  it('POST dữ liệu lỗi → 422, không ghi', async () => {
    const res = await callDict('post', '/history', authReq({ body: { word: '12345' } }));
    expect(statusOf(res)).toBe(422);
    expect(bodyOf(res).error.code).toBe('VALIDATION_ERROR');
    expect(state.history.size).toBe(0);
  });

  it('GET sort recent/frequent đúng thứ tự; sort lạ → 422', async () => {
    // Gieo trực tiếp 3 dòng với count/mốc khác nhau qua merge
    const mergeRes = await callDict('post', '/history/merge', authReq({
      body: {
        items: [
          { word: 'alpha', count: 1, firstAt: '2026-10-26T08:00:00.000Z', lastAt: '2026-10-26T08:00:00.000Z' },
          { word: 'beta', count: 5, firstAt: '2026-10-20T08:00:00.000Z', lastAt: '2026-10-21T08:00:00.000Z' },
          { word: 'gamma', count: 3, firstAt: '2026-10-24T08:00:00.000Z', lastAt: '2026-10-25T08:00:00.000Z' },
        ],
      },
    }));
    expect(statusOf(mergeRes)).toBe(200);
    expect(bodyOf(mergeRes).merged).toBe(3);

    const recent = await callDict('get', '/history', authReq({ query: {} }));
    expect(bodyOf(recent).items.map((i: any) => i.word)).toEqual(['alpha', 'gamma', 'beta']);

    const frequent = await callDict('get', '/history', authReq({ query: { sort: 'frequent' } }));
    expect(bodyOf(frequent).items.map((i: any) => i.word)).toEqual(['beta', 'gamma', 'alpha']);

    const limited = await callDict('get', '/history', authReq({ query: { limit: '2' } }));
    expect(bodyOf(limited).items).toHaveLength(2);

    const badSort = await callDict('get', '/history', authReq({ query: { sort: 'abc' } }));
    expect(statusOf(badSort)).toBe(422);
  });

  it('Merge cộng dồn với dòng đã có: count cộng, first = min, snapshot mới hơn thắng', async () => {
    await callDict('post', '/history/merge', authReq({
      body: { items: [{ word: 'run', cefr: 'A1', gloss: 'chạy (local)', count: 2, firstAt: '2026-10-20T00:00:00.000Z', lastAt: '2026-10-22T00:00:00.000Z' }] },
    }));
    const res = await callDict('post', '/history/merge', authReq({
      body: { items: [{ word: 'run', cefr: 'A2', gloss: 'chạy (server)', count: 3, firstAt: '2026-10-21T00:00:00.000Z', lastAt: '2026-10-25T00:00:00.000Z' }] },
    }));
    expect(statusOf(res)).toBe(200);
    const item = bodyOf(res).items.find((i: any) => i.word === 'run');
    expect(item.count).toBe(5);
    expect(item.first_looked_at).toBe('2026-10-20T00:00:00.000Z');
    expect(item.last_looked_at).toBe('2026-10-25T00:00:00.000Z');
    expect(item.gloss).toBe('chạy (server)');
    expect(item.cefr_level).toBe('A2');
  });

  it('Merge có một mục lỗi → 422 và KHÔNG ghi mục nào', async () => {
    const res = await callDict('post', '/history/merge', authReq({
      body: {
        items: [
          { word: 'valid', count: 1, firstAt: '2026-10-20T00:00:00.000Z', lastAt: '2026-10-20T00:00:00.000Z' },
          { word: 'broken', count: 0, firstAt: '2026-10-20T00:00:00.000Z', lastAt: '2026-10-20T00:00:00.000Z' },
        ],
      },
    }));
    expect(statusOf(res)).toBe(422);
    expect(state.history.size).toBe(0);
  });

  it('DELETE xoá sạch lịch sử của hồ sơ', async () => {
    await callDict('post', '/history', authReq({ body: { word: 'run' } }));
    expect(state.history.size).toBe(1);
    const res = await callDict('delete', '/history', authReq());
    expect(statusOf(res)).toBe(200);
    expect(bodyOf(res).cleared).toBe(true);
    const list = await callDict('get', '/history', authReq({ query: {} }));
    expect(bodyOf(list).items).toEqual([]);
  });
});

describe('Mở khách hai đường đọc từ điển (words.route)', () => {
  async function invokeWords(method: string, path: string, req: Request) {
    const res = makeRes();
    await invokeRoute(wordsRouter, method, path, req, res);
    return res;
  }

  it('GET /search không cookie → 200 kèm gợi ý', async () => {
    const res = await invokeWords('get', '/search', makeReq({ query: { q: 'res' } }));
    expect(statusOf(res)).toBe(200);
    expect(bodyOf(res).suggestions).toEqual([{ word: 'resilient', cefr_level: 'B2' }]);
  });

  it('GET /lookup không cookie → 200 và rate-limit key là guest:ip', async () => {
    const res = await invokeWords('get', '/lookup', makeReq({ query: { word: 'resilient' } }));
    expect(statusOf(res)).toBe(200);
    expect(bodyOf(res).word).toBe('resilient');
    expect(lookupCalls).toHaveLength(1);
    expect(lookupCalls[0].key).toBe('guest:ip:203.0.113.7');
  });

  it('GET /lookup có cookie → rate-limit key gắn profile thật', async () => {
    const res = await invokeWords('get', '/lookup', authReq({ query: { word: 'resilient' } }));
    expect(statusOf(res)).toBe(200);
    expect(lookupCalls[0].key).toBe(`profile:${PROFILE}:ip:203.0.113.7`);
  });

  it('GET /lookup kèm JWT rác → vẫn tra được như khách (không 401)', async () => {
    const res = await invokeWords('get', '/lookup', makeReq({
      cookies: { auth_token: 'token-khong-hop-le' },
      query: { word: 'resilient' },
    }));
    expect(statusOf(res)).toBe(200);
    expect(lookupCalls[0].key).toBe('guest:ip:203.0.113.7');
  });
});

describe('Đường popup (B8 — Đợt 3 chương trình 7/11)', () => {
  it('payload popup {word, cefr, gloss}: hai lượt cùng từ gộp 1 dòng count 2, snapshot mới thắng; từ khác là dòng riêng', async () => {
    // Popup FE chỉ gửi {word, cefr, gloss} — count/mốc do server
    // gán như mọi lượt ghi 1 lần khác; không có trường riêng cho
    // popup trong hợp đồng.
    const p1 = await callDict('post', '/history', authReq({ body: { word: 'Serene', cefr: 'B1', gloss: 'yên bình' } }));
    expect(statusOf(p1)).toBe(201);
    expect(bodyOf(p1).item.word).toBe('serene');
    expect(bodyOf(p1).item.count).toBe(1);

    const p2 = await callDict('post', '/history', authReq({ body: { word: 'serene', cefr: 'B1', gloss: 'yên bình (mới)' } }));
    expect(statusOf(p2)).toBe(201);
    expect(bodyOf(p2).item.count).toBe(2);
    expect(bodyOf(p2).item.first_looked_at).toBe(bodyOf(p1).item.first_looked_at);
    expect(bodyOf(p2).item.gloss).toBe('yên bình (mới)');
    expect(state.history.size).toBe(1);

    const p3 = await callDict('post', '/history', authReq({ body: { word: 'vivid', cefr: 'B2', gloss: 'sống động' } }));
    expect(statusOf(p3)).toBe(201);
    expect(bodyOf(p3).item.count).toBe(1);
    expect(state.history.size).toBe(2);

    const list = await callDict('get', '/history', authReq({ query: {} }));
    const serene = bodyOf(list).items.find((i: any) => i.word === 'serene');
    expect(serene.count).toBe(2);
    expect(serene.gloss).toBe('yên bình (mới)');
  });
});

describe('Endpoint game giữ nguyên mức chặt', () => {
  it('GET /wordchain/leaderboard không cookie → 401', async () => {
    const res = makeRes();
    await invokeRoute(leaderboardRouter, 'get', '/', makeReq(), res);
    expect(statusOf(res)).toBe(401);
    expect(bodyOf(res).error.code).toBe('UNAUTHENTICATED');
  });
});
