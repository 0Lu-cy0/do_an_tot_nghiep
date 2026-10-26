/**
 * TT-04 — hợp đồng difficulty trên /api/practice (thiết kế mục 6.1,
 * 6.2, 8.2):
 *
 *  - GET / cộng difficulty đúng shape cho từng bài; phán quyết so
 *    với cấp hiệu lực của người đọc (mặc định A2 khi trắng dữ kiện).
 *  - GET /:articleId cộng difficulty vào payload chi tiết.
 *  - GET /next-suggestion đăng ký TRƯỚC /:articleId (kiểm cấu trúc
 *    router + hành vi): chỉ bài 'fit', ưu tiên chưa từng attempt →
 *    cấp cao nhất còn fit → mới nhất; không có fit → mảng rỗng.
 *  - Backfill lười có TRẦN 10 bài/request: 12 bài chưa có hồ sơ →
 *    lần đọc đầu đúng 10 bài có difficulty (và đúng 10 dòng được
 *    ghi), lần đọc sau đầy đủ.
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

const ACC = 'acc-diff-a';
const PROF = 'prof-diff-a';

// ─── Dữ kiện giả ──────────────────────────────────────────────

/** Từ giả toàn chữ thường, duy nhất (cùng khuôn article-difficulty.test). */
function fakeWord(i: number): string {
  let s = '';
  let n = i;
  do {
    s = String.fromCharCode(97 + (n % 26)) + s;
    n = Math.floor(n / 26) - 1;
  } while (n >= 0);
  return 'wq' + s;
}

/** 25 từ chuẩn phân biệt ở một cấp → hồ sơ cấp đó (≥ 20 tối thiểu). */
function wordsForLevel(offset: number): string {
  return Array.from({ length: 25 }, (_, k) => fakeWord(offset + k)).join(' ');
}

interface FakeArticle {
  id: string;
  title: string;
  created_at: string;
  segments: Array<{ text: string; start_time: number; end_time: number }>;
}

interface FakeState {
  articles: FakeArticle[];
  defs: Map<string, { cefr_level: string | null; cefr_suggested: boolean }>;
  difficultyRows: Map<string, Record<string, unknown>>;
  attempts: Array<{ article_id: string }>;
  difficultyInserts: number;
}

const ARTICLE_A1 = '11111111-1111-4111-8111-111111111111';
const ARTICLE_A2 = '22222222-2222-4222-8222-222222222222';
const ARTICLE_C1 = '33333333-3333-4333-8333-333333333333';
const ARTICLE_EMPTY = '44444444-4444-4444-8444-444444444444';

function freshState(): FakeState {
  const defs = new Map<string, { cefr_level: string | null; cefr_suggested: boolean }>();
  for (let k = 0; k < 25; k += 1) defs.set(fakeWord(k), { cefr_level: 'A1', cefr_suggested: false });
  for (let k = 0; k < 25; k += 1) defs.set(fakeWord(100 + k), { cefr_level: 'A2', cefr_suggested: false });
  for (let k = 0; k < 25; k += 1) defs.set(fakeWord(200 + k), { cefr_level: 'C1', cefr_suggested: false });
  return {
    articles: [
      {
        id: ARTICLE_A1,
        title: 'Bài A1',
        created_at: '2026-10-20T00:00:00.000Z',
        segments: [{ text: wordsForLevel(0), start_time: 0, end_time: 50 }],
      },
      {
        id: ARTICLE_C1,
        title: 'Bài C1',
        created_at: '2026-10-21T00:00:00.000Z',
        segments: [{ text: wordsForLevel(200), start_time: 0, end_time: 50 }],
      },
      {
        id: ARTICLE_EMPTY,
        title: 'Bài rỗng',
        created_at: '2026-10-22T00:00:00.000Z',
        segments: [],
      },
      {
        id: ARTICLE_A2,
        title: 'Bài A2',
        created_at: '2026-10-23T00:00:00.000Z',
        segments: [{ text: wordsForLevel(100), start_time: 0, end_time: 50 }],
      },
    ],
    defs,
    difficultyRows: new Map(),
    attempts: [],
    difficultyInserts: 0,
  };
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

    // Cấp hiệu lực: chưa khai báo + trắng tiến độ → mặc định A2.
    if (/SELECT current_level FROM vocab_study_settings/i.test(sql)) return { rows: [] };
    if (/GROUP BY wd\.cefr_level/i.test(sql)) return { rows: [] };

    // ── article_difficulty ──
    if (/INSERT INTO article_difficulty/i.test(sql)) {
      state.difficultyInserts += 1;
      const [
        articleId, algoVersion, level, distribution, standardDistinct,
        distinctContent, totalTokens, speechWpm, outsideRate,
        suggestedShare, standardCoverage, properNounCount, taggedSuggestedCount,
      ] = params;
      state.difficultyRows.set(articleId, {
        article_id: articleId,
        algo_version: algoVersion,
        level,
        distribution: JSON.parse(distribution),
        standard_distinct: standardDistinct,
        distinct_content: distinctContent,
        total_tokens: totalTokens,
        speech_wpm: speechWpm,
        outside_rate: outsideRate,
        suggested_share: suggestedShare,
        standard_coverage: standardCoverage,
        proper_noun_count: properNounCount,
        tagged_suggested_count: taggedSuggestedCount,
      });
      return { rows: [] };
    }
    if (/FROM article_difficulty/i.test(sql) && /ANY/i.test(sql)) {
      const ids = params[0] as string[];
      return {
        rows: ids
          .filter((id) => state.difficultyRows.has(id))
          .map((id) => state.difficultyRows.get(id)),
      };
    }
    if (/FROM article_difficulty/i.test(sql)) {
      const row = state.difficultyRows.get(params[0]);
      return { rows: row ? [row] : [] };
    }

    // ── practice_articles / segments ──
    if (/FROM practice_articles pa/i.test(sql)) {
      // Truy vấn danh sách của route (LEFT JOIN segments).
      return {
        rows: [...state.articles]
          .sort((a, b) => b.created_at.localeCompare(a.created_at))
          .map((a) => ({
            id: a.id,
            title: a.title,
            created_at: a.created_at,
            createdAt: a.created_at,
            segment_count: a.segments.length,
            segmentCount: a.segments.length,
            duration_seconds: a.segments.length
              ? Math.max(...a.segments.map((s) => s.end_time))
              : null,
            durationSeconds: a.segments.length
              ? Math.max(...a.segments.map((s) => s.end_time))
              : null,
          })),
      };
    }
    if (/SELECT id FROM practice_articles WHERE profile_id/i.test(sql)) {
      return {
        rows: [...state.articles]
          .sort((a, b) => b.created_at.localeCompare(a.created_at))
          .map((a) => ({ id: a.id })),
      };
    }
    if (/SELECT id, title, created_at FROM practice_articles WHERE id = ANY/i.test(sql)) {
      const ids = params[0] as string[];
      return {
        rows: state.articles
          .filter((a) => ids.includes(a.id))
          .map((a) => ({ id: a.id, title: a.title, created_at: a.created_at })),
      };
    }
    if (/SELECT profile_id FROM practice_articles WHERE id/i.test(sql)) {
      const found = state.articles.find((a) => a.id === params[0]);
      return { rows: found ? [{ profile_id: PROF }] : [] };
    }
    if (/SELECT id, title, audio_url FROM practice_articles/i.test(sql)) {
      const found = state.articles.find((a) => a.id === params[0]);
      return { rows: found ? [{ id: found.id, title: found.title, audio_url: null }] : [] };
    }
    if (/SELECT id FROM practice_articles WHERE id/i.test(sql)) {
      const found = state.articles.find((a) => a.id === params[0]);
      return { rows: found ? [{ id: found.id }] : [] };
    }
    if (/SELECT id, start_time, end_time, text, translation, audio_clip_url FROM segments/i.test(sql)) {
      const found = state.articles.find((a) => a.id === params[0]);
      return {
        rows: (found?.segments ?? []).map((s, i) => ({
          id: `seg-${i}`,
          start_time: s.start_time,
          end_time: s.end_time,
          text: s.text,
          translation: '',
          audio_clip_url: null,
        })),
      };
    }
    if (/SELECT text, start_time, end_time FROM segments/i.test(sql)) {
      const found = state.articles.find((a) => a.id === params[0]);
      return { rows: found ? found.segments : [] };
    }

    // ── attempts (cho next-suggestion) ──
    if (/FROM article_attempts/i.test(sql)) {
      const ids = params[1] as string[];
      const counts = new Map<string, number>();
      for (const att of state.attempts) {
        if (ids.includes(att.article_id)) {
          counts.set(att.article_id, (counts.get(att.article_id) ?? 0) + 1);
        }
      }
      return {
        rows: [...counts.entries()].map(([article_id, attempts]) => ({ article_id, attempts })),
      };
    }

    // ── dataset cho compute ──
    if (/FROM word_definitions/i.test(sql)) {
      const wanted = params[0] as string[];
      return {
        rows: wanted
          .filter((w) => state.defs.has(w))
          .map((w) => ({ word: w, ...state.defs.get(w) })),
      };
    }
    if (/FROM word_forms/i.test(sql)) return { rows: [] };
    if (/FROM word_tags/i.test(sql)) return { rows: [] };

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
    cookies: { auth_token: signToken({ accountId: ACC, email: 'diff@example.com', tv: 0 }) },
    ...overrides,
  });
}

let practiceRouter: any;
let state: FakeState;

beforeAll(async () => {
  practiceRouter = (await import('../../routes/practice.route')).default;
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

describe('TT-04 — difficulty trên /api/practice', () => {
  it('GET / cộng difficulty đúng shape + verdict theo cấp hiệu lực mặc định A2', async () => {
    const res = makeRes();
    await invokeRoute(practiceRouter, 'get', '/', authReq(), res);

    expect(statusOf(res)).toBe(200);
    const rows = bodyOf(res) as Array<any>;
    expect(rows).toHaveLength(4);
    const byId = new Map(rows.map((r) => [r.id, r]));

    expect(byId.get(ARTICLE_A1).difficulty).toMatchObject({
      level: 'A1',
      speechWpm: 30,
      standardCoverage: 1,
      lowConfidence: false,
      verdict: 'fit',
      effectiveLevel: 'A2',
      levelSource: 'default',
    });
    expect(byId.get(ARTICLE_C1).difficulty).toMatchObject({
      level: 'C1',
      verdict: 'too_hard',
    });
    // Bài rỗng: hồ sơ tồn tại nhưng level null + verdict unknown.
    expect(byId.get(ARTICLE_EMPTY).difficulty).toMatchObject({
      level: null,
      verdict: 'unknown',
      speechWpm: null,
    });
  });

  it('backfill lười GHI dòng sau lần đọc đầu — lần đọc sau không tính lại', async () => {
    const res = makeRes();
    await invokeRoute(practiceRouter, 'get', '/', authReq(), res);
    expect(state.difficultyRows.size).toBe(4);
    const insertsAfterFirst = state.difficultyInserts;

    const res2 = makeRes();
    await invokeRoute(practiceRouter, 'get', '/', authReq(), res2);
    expect(state.difficultyInserts).toBe(insertsAfterFirst);
  });

  it('trần backfill: 12 bài chưa có hồ sơ → lần đầu đúng 10 bài có difficulty, lần sau đầy đủ', async () => {
    state.articles = Array.from({ length: 12 }, (_, i) => ({
      id: `55555555-5555-4555-8555-${String(i).padStart(12, '0')}`,
      title: `Bài ${i}`,
      created_at: `2026-10-${String(10 + i).padStart(2, '0')}T00:00:00.000Z`,
      segments: [{ text: wordsForLevel(0), start_time: 0, end_time: 50 }],
    }));

    const res = makeRes();
    await invokeRoute(practiceRouter, 'get', '/', authReq(), res);
    const rows = bodyOf(res) as Array<any>;
    expect(rows).toHaveLength(12);
    expect(rows.filter((r) => r.difficulty !== null)).toHaveLength(10);
    expect(rows.filter((r) => r.difficulty === null)).toHaveLength(2);
    expect(state.difficultyInserts).toBe(10);

    const res2 = makeRes();
    await invokeRoute(practiceRouter, 'get', '/', authReq(), res2);
    const rows2 = bodyOf(res2) as Array<any>;
    expect(rows2.filter((r) => r.difficulty !== null)).toHaveLength(12);
  });

  it('GET /:articleId cộng difficulty vào payload chi tiết', async () => {
    const res = makeRes();
    await invokeRoute(
      practiceRouter, 'get', '/:articleId',
      authReq({ params: { articleId: ARTICLE_C1 } }),
      res
    );

    expect(statusOf(res)).toBe(200);
    expect(bodyOf(res).id).toBe(ARTICLE_C1);
    expect(bodyOf(res).segments).toHaveLength(1);
    expect(bodyOf(res).difficulty).toMatchObject({ level: 'C1', verdict: 'too_hard' });
  });

  it('route /next-suggestion đăng ký TRƯỚC /:articleId trong router', () => {
    const paths = practiceRouter.stack
      .filter((s: any) => s.route?.methods?.get)
      .map((s: any) => s.route.path as string);
    expect(paths.indexOf('/next-suggestion')).toBeGreaterThanOrEqual(0);
    expect(paths.indexOf('/next-suggestion')).toBeLessThan(paths.indexOf('/:articleId'));
  });

  it('GET /next-suggestion: chỉ bài fit, chưa attempt trước, rồi cấp cao nhất còn fit', async () => {
    state.attempts = [{ article_id: ARTICLE_A1 }]; // A1 fit nhưng đã học
    const res = makeRes();
    await invokeRoute(practiceRouter, 'get', '/next-suggestion', authReq(), res);

    expect(statusOf(res)).toBe(200);
    const suggestions = bodyOf(res).suggestions as Array<any>;
    // A2 (fit, chưa học) đứng trước A1 (fit, đã học); C1 too_hard và
    // bài rỗng (unknown) bị loại.
    expect(suggestions.map((s) => s.articleId)).toEqual([ARTICLE_A2, ARTICLE_A1]);
    expect(suggestions[0].difficulty).toMatchObject({ level: 'A2', verdict: 'fit' });
    expect(suggestions[0].title).toBe('Bài A2');
  });

  it('GET /next-suggestion: không có bài fit → mảng rỗng (FE ẩn dải)', async () => {
    state.articles = state.articles.filter((a) => a.id === ARTICLE_C1);
    const res = makeRes();
    await invokeRoute(practiceRouter, 'get', '/next-suggestion', authReq(), res);

    expect(statusOf(res)).toBe(200);
    expect(bodyOf(res)).toEqual({ suggestions: [] });
  });
});
