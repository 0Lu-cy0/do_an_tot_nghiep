/**
 * TT-02 đợt 1 — POST /:articleId/attempts cộng trường `wordErrors`
 * (hợp đồng mục 2.3 của TT02-THIET-KE-TRIEN-KHAI.md):
 *
 *  1. wordErrors hợp lệ → attempt + chi tiết ghi trong MỘT
 *     transaction (BEGIN → INSERT attempt → INSERT chi tiết →
 *     COMMIT qua một client riêng); headword resolve theo lô:
 *     có mục riêng thì lấy chính nó, không thì qua word_forms,
 *     ngoài dataset → NULL. Response 201 giữ nguyên hình dạng cũ.
 *  2. Server chuẩn hoá (thường hoá + bóc dấu câu hai đầu) và khử
 *     trùng theo khoá đã chuẩn hoá: cộng dồn số đếm, giữ mẫu của
 *     dòng lệch nhất.
 *  3. Payload bẩn (sai kiểu, số âm, từ rỗng, từ > 64 ký tự,
 *     > 200 mục, không phải mảng) → 422 VALIDATION_ERROR và
 *     KHÔNG ghi gì cả (không INSERT attempt, không mở transaction).
 *  4. Không có wordErrors (hoặc mảng rỗng) → đường cũ nguyên vẹn:
 *     một INSERT qua pool.query, không transaction.
 *  5. INSERT chi tiết lỗi giữa transaction → ROLLBACK, trả 500 —
 *     attempt không tồn tại ở trạng thái nửa vời.
 *
 * Mẫu mock theo practice-stats-url-errors.test.ts: pool giả theo
 * nội dung SQL, handler lấy từ router.stack. Điểm khác: fake DB
 * dùng chung cho pool.query và client của pool.connect để nhìn
 * được toàn bộ luồng transaction.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { Request, Response } from 'express';
import { pool } from '../../db';

// ─── Mock DB pool ────────────────────────────────────────────
vi.mock('../../db', () => ({
  pool: {
    query: vi.fn(),
    connect: vi.fn(),
  },
}));

// ─── Mock các module nặng quanh route ────────────────────────
vi.mock('groq-sdk', () => ({
  default: vi.fn().mockImplementation(() => ({})),
}));
vi.mock('../../pipeline/runner', () => ({
  runPipelineAsync: vi.fn().mockResolvedValue(undefined),
}));
vi.mock('../../pipeline/urlRunner', () => ({
  runUrlPipeline: vi.fn().mockResolvedValue(undefined),
}));
vi.mock('../../pipeline/uploader', () => ({
  ensureBucket: vi.fn().mockResolvedValue(undefined),
  uploadFile: vi.fn().mockResolvedValue('https://storage.test/job/full_audio.mp3'),
  deleteArticleFiles: vi.fn().mockResolvedValue(undefined),
}));
vi.mock('../../pipeline/downloader', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../pipeline/downloader')>();
  return { ...actual, fetchUrlMetadata: vi.fn() };
});

// ─── Fixture + DB giả ────────────────────────────────────────

const ACCOUNT_ID = 'acc-tt02-1';
const PROFILE_ID = 'profile-tt02-1';
const ARTICLE_ID = 'article-tt02-1';

interface FakeCall {
  via: 'pool' | 'client';
  sql: string;
  params: any[];
}

interface FakeDb {
  calls: FakeCall[];
  /** Các từ có mục riêng trong word_definitions. */
  dictionaryWords: Set<string>;
  /** Ánh xạ biến hình form → lemma (theo thứ tự priority). */
  formLemmas: Array<{ form: string; lemma: string }>;
  failDetailInsert: boolean;
  releaseCalls: number;
}

function freshFake(): FakeDb {
  return {
    calls: [],
    dictionaryWords: new Set(['walk', 'decided']),
    formLemmas: [{ form: 'walked', lemma: 'walk' }],
    failDetailInsert: false,
    releaseCalls: 0,
  };
}

function installFakeDb(fake: FakeDb): void {
  const runQuery = async (via: 'pool' | 'client', sqlRaw: string, params: any[] = []) => {
    const sql = String(sqlRaw).replace(/\s+/g, ' ').trim();
    fake.calls.push({ via, sql, params });

    if (sql === 'BEGIN' || sql === 'COMMIT' || sql === 'ROLLBACK') {
      return { rows: [] };
    }
    // resolveArticleAccess của POST /attempts — bài thuộc chính profile
    if (/SELECT profile_id FROM practice_articles WHERE id/i.test(sql)) {
      return { rows: [{ profile_id: PROFILE_ID }] };
    }
    // resolveHeadwords lô 1 + 3: từ có mục trong word_definitions
    if (/SELECT word FROM word_definitions WHERE word = ANY/i.test(sql)) {
      const words = params[0] as string[];
      return { rows: words.filter((w) => fake.dictionaryWords.has(w)).map((word) => ({ word })) };
    }
    // resolveHeadwords lô 2: ứng viên biến hình qua word_forms
    if (/SELECT form, lemma FROM word_forms WHERE form = ANY/i.test(sql)) {
      const forms = params[0] as string[];
      return { rows: fake.formLemmas.filter((r) => forms.includes(r.form)) };
    }
    if (/INSERT INTO attempt_word_errors/i.test(sql)) {
      if (fake.failDetailInsert) throw new Error('detail insert boom');
      return { rows: [] };
    }
    if (/INSERT INTO article_attempts/i.test(sql)) {
      return {
        rows: [
          {
            id: params[0],
            profile_id: params[1],
            article_id: params[2],
            accuracy: params[3],
            duration_seconds: params[4],
            words_per_minute: params[5],
            total_words: params[6],
            correct_words: params[7],
            wrong_words: params[8],
            punctuation_mode: params[9],
            created_at: new Date(),
          },
        ],
      };
    }
    return { rows: [] };
  };

  vi.mocked(pool.query).mockImplementation(((sql: string, params: any[]) =>
    runQuery('pool', sql, params)) as any);
  vi.mocked(pool.connect).mockImplementation((async () => ({
    query: (sql: string, params: any[]) => runQuery('client', sql, params),
    release: () => {
      fake.releaseCalls++;
    },
  })) as any);
}

// ─── Tiện ích (mẫu idor.test.ts) ─────────────────────────────

function makeRes(): Response & Record<string, any> {
  return {
    status: vi.fn().mockReturnThis(),
    json: vi.fn().mockReturnThis(),
    send: vi.fn().mockReturnThis(),
    cookie: vi.fn().mockReturnThis(),
    clearCookie: vi.fn().mockReturnThis(),
  } as unknown as Response & Record<string, any>;
}

function bodyOf(res: Record<string, any>): any {
  const calls = res.json.mock.calls;
  return calls.length ? calls[calls.length - 1][0] : undefined;
}

function statusOf(res: Record<string, any>): number {
  const calls = res.status.mock.calls;
  return calls.length ? calls[calls.length - 1][0] : 200;
}

type Handler = (req: Request, res: Response) => Promise<void> | void;

async function attemptsHandler(): Promise<Handler> {
  const practiceRoute = await import('../../routes/practice.route');
  const layer = (practiceRoute.default as any).stack.find(
    (s: any) => s.route?.path === '/:articleId/attempts' && s.route?.methods?.post,
  );
  const handler = layer?.route?.stack?.slice(-1)[0]?.handle as Handler | undefined;
  if (!handler) throw new Error('Không tìm thấy handler POST /:articleId/attempts');
  return handler;
}

function attemptReq(body: Record<string, unknown>): Request {
  return {
    params: { articleId: ARTICLE_ID },
    body,
    profileId: PROFILE_ID,
    accountId: ACCOUNT_ID,
    cookies: {},
    headers: {},
  } as unknown as Request;
}

beforeEach(() => {
  vi.mocked(pool.query).mockReset();
  vi.mocked(pool.connect).mockReset();
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

// ════════════════════════════════════════════════════════════
// 1. wordErrors hợp lệ → ghi chi tiết trong cùng transaction
// ════════════════════════════════════════════════════════════

describe('POST /:articleId/attempts — wordErrors hợp lệ (TT-02 đợt 1)', () => {
  it('ghi attempt + từng dòng chi tiết trong một transaction; headword resolve theo lô', async () => {
    const fake = freshFake();
    installFakeDb(fake);
    const handler = await attemptsHandler();
    const res = makeRes();

    await handler(
      attemptReq({
        accuracy: 92,
        durationSeconds: 240,
        wrongWords: 4,
        wordErrors: [
          // 'walked' không có mục riêng → qua word_forms về 'walk'
          { word: 'walked', typedSample: 'walkd', errorPositions: 2, occurrences: 1 },
          // 'decided' có mục riêng → headword là chính nó
          { word: 'decided', typedSample: 'decidde', errorPositions: 2, occurrences: 2 },
          // 'zzqx' ngoài dataset → headword NULL, typedSample vắng → NULL
          { word: 'zzqx', errorPositions: 1, occurrences: 1 },
        ],
      }),
      res,
    );

    expect(statusOf(res)).toBe(201);
    // Response giữ nguyên hình dạng cũ (dòng attempt, không cộng trường lạ)
    expect(bodyOf(res)).toEqual(
      expect.objectContaining({ profile_id: PROFILE_ID, article_id: ARTICLE_ID, accuracy: 92 }),
    );
    expect(bodyOf(res)).not.toHaveProperty('wordErrors');

    const sqls = fake.calls.map((c) => c.sql);
    const beginIdx = sqls.indexOf('BEGIN');
    const commitIdx = sqls.indexOf('COMMIT');
    const attemptIdx = sqls.findIndex((s) => /INSERT INTO article_attempts/i.test(s));
    const detailIdx = sqls.findIndex((s) => /INSERT INTO attempt_word_errors/i.test(s));
    expect(beginIdx).toBeGreaterThanOrEqual(0);
    expect(attemptIdx).toBeGreaterThan(beginIdx);
    expect(detailIdx).toBeGreaterThan(attemptIdx);
    expect(commitIdx).toBeGreaterThan(detailIdx);
    // Cả ba câu ghi đều đi qua client của transaction, không qua pool
    expect(fake.calls[attemptIdx].via).toBe('client');
    expect(fake.calls[detailIdx].via).toBe('client');
    expect(fake.releaseCalls).toBe(1);

    const attemptId = fake.calls[attemptIdx].params[0];
    expect(fake.calls[detailIdx].params).toEqual([
      attemptId, PROFILE_ID, ARTICLE_ID, 'walked', 'walk', 'walkd', 2, 1,
      attemptId, PROFILE_ID, ARTICLE_ID, 'decided', 'decided', 'decidde', 2, 2,
      attemptId, PROFILE_ID, ARTICLE_ID, 'zzqx', null, null, 1, 1,
    ]);
  });

  it('chuẩn hoá + khử trùng: "Walked." và "walked" gộp một dòng, cộng dồn, giữ mẫu lệch nhất', async () => {
    const fake = freshFake();
    installFakeDb(fake);
    const handler = await attemptsHandler();
    const res = makeRes();

    await handler(
      attemptReq({
        accuracy: 90,
        durationSeconds: 120,
        wordErrors: [
          { word: 'Walked.', typedSample: 'walkd', errorPositions: 1, occurrences: 1 },
          { word: 'walked', typedSample: 'walkde', errorPositions: 3, occurrences: 2 },
        ],
      }),
      res,
    );

    expect(statusOf(res)).toBe(201);
    const detail = fake.calls.find((c) => /INSERT INTO attempt_word_errors/i.test(c.sql));
    expect(detail).toBeDefined();
    expect(detail!.params).toEqual([
      expect.any(String), PROFILE_ID, ARTICLE_ID, 'walked', 'walk', 'walkde', 4, 3,
    ]);
  });
});

// ════════════════════════════════════════════════════════════
// 2. Payload bẩn → 422, không ghi gì cả
// ════════════════════════════════════════════════════════════

describe('POST /:articleId/attempts — wordErrors bẩn → 422, không ghi nửa vời', () => {
  it.each([
    ['không phải mảng', 'không-phải-mảng'],
    ['mục không phải đối tượng', [42]],
    ['errorPositions sai kiểu (chuỗi)', [{ word: 'walked', errorPositions: '2', occurrences: 1 }]],
    ['errorPositions âm', [{ word: 'walked', errorPositions: -1, occurrences: 1 }]],
    ['errorPositions bằng 0', [{ word: 'walked', errorPositions: 0, occurrences: 1 }]],
    ['occurrences âm', [{ word: 'walked', errorPositions: 1, occurrences: -2 }]],
    ['từ rỗng', [{ word: '', errorPositions: 1, occurrences: 1 }]],
    ['từ chỉ khoảng trắng', [{ word: '   ', errorPositions: 1, occurrences: 1 }]],
    ['từ không chứa chữ cái', [{ word: '123!', errorPositions: 1, occurrences: 1 }]],
    ['từ dài hơn 64 ký tự', [{ word: 'a'.repeat(65), errorPositions: 1, occurrences: 1 }]],
    ['typedSample sai kiểu', [{ word: 'walked', typedSample: 7, errorPositions: 1, occurrences: 1 }]],
  ])('%s → 422 VALIDATION_ERROR và không INSERT', async (_name, wordErrors) => {
    const fake = freshFake();
    installFakeDb(fake);
    const handler = await attemptsHandler();
    const res = makeRes();

    await handler(attemptReq({ accuracy: 90, durationSeconds: 60, wordErrors }), res);

    expect(statusOf(res)).toBe(422);
    expect(bodyOf(res).error.code).toBe('VALIDATION_ERROR');
    expect(fake.calls.some((c) => /INSERT INTO article_attempts/i.test(c.sql))).toBe(false);
    expect(fake.calls.some((c) => /INSERT INTO attempt_word_errors/i.test(c.sql))).toBe(false);
    expect(fake.calls.some((c) => c.sql === 'BEGIN')).toBe(false);
  });

  it('hơn 200 mục → 422 và không INSERT', async () => {
    const fake = freshFake();
    installFakeDb(fake);
    const handler = await attemptsHandler();
    const res = makeRes();
    const wordErrors = Array.from({ length: 201 }, (_, i) => ({
      word: `word${i}`,
      errorPositions: 1,
      occurrences: 1,
    }));

    await handler(attemptReq({ accuracy: 90, durationSeconds: 60, wordErrors }), res);

    expect(statusOf(res)).toBe(422);
    expect(bodyOf(res).error.code).toBe('VALIDATION_ERROR');
    expect(fake.calls.some((c) => /INSERT INTO/i.test(c.sql))).toBe(false);
  });
});

// ════════════════════════════════════════════════════════════
// 3. Không có wordErrors → hành vi cũ nguyên vẹn
// ════════════════════════════════════════════════════════════

describe('POST /:articleId/attempts — không có chi tiết lỗi (tương thích ngược)', () => {
  it('không gửi wordErrors → INSERT qua pool.query như cũ, không mở transaction', async () => {
    const fake = freshFake();
    installFakeDb(fake);
    const handler = await attemptsHandler();
    const res = makeRes();

    await handler(attemptReq({ accuracy: 95, durationSeconds: 100 }), res);

    expect(statusOf(res)).toBe(201);
    const insert = fake.calls.find((c) => /INSERT INTO article_attempts/i.test(c.sql));
    expect(insert).toBeDefined();
    expect(insert!.via).toBe('pool');
    expect(fake.calls.some((c) => c.sql === 'BEGIN')).toBe(false);
    expect(fake.calls.some((c) => /INSERT INTO attempt_word_errors/i.test(c.sql))).toBe(false);
  });

  it('wordErrors là mảng rỗng → như không gửi: đường cũ, 201', async () => {
    const fake = freshFake();
    installFakeDb(fake);
    const handler = await attemptsHandler();
    const res = makeRes();

    await handler(attemptReq({ accuracy: 95, durationSeconds: 100, wordErrors: [] }), res);

    expect(statusOf(res)).toBe(201);
    expect(fake.calls.some((c) => /INSERT INTO attempt_word_errors/i.test(c.sql))).toBe(false);
    expect(fake.calls.some((c) => c.sql === 'BEGIN')).toBe(false);
  });
});

// ════════════════════════════════════════════════════════════
// 4. Lỗi giữa transaction → ROLLBACK, không COMMIT
// ════════════════════════════════════════════════════════════

describe('POST /:articleId/attempts — tính nguyên tử của transaction', () => {
  it('INSERT chi tiết lỗi → ROLLBACK + 500, attempt không được ghi nửa vời', async () => {
    const fake = freshFake();
    fake.failDetailInsert = true;
    installFakeDb(fake);
    const handler = await attemptsHandler();
    const res = makeRes();

    await handler(
      attemptReq({
        accuracy: 90,
        durationSeconds: 60,
        wordErrors: [{ word: 'decided', typedSample: 'decidde', errorPositions: 2, occurrences: 1 }],
      }),
      res,
    );

    expect(statusOf(res)).toBe(500);
    const sqls = fake.calls.map((c) => c.sql);
    expect(sqls).toContain('BEGIN');
    expect(sqls).toContain('ROLLBACK');
    expect(sqls).not.toContain('COMMIT');
    expect(fake.releaseCalls).toBe(1);
  });
});
