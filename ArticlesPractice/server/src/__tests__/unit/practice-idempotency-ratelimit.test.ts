/**
 * Đợt 4 rà soát UI/UX — P2-14 vệ sinh hợp đồng phía BE:
 *   1. Idempotency cho tạo job (G10): POST /upload + /upload-url
 *      nhận header Idempotency-Key — retry cùng khoá trả đúng
 *      jobId gốc (middleware replay), hai request đồng thời cùng
 *      khoá chỉ một job chạy pipeline (claim ở handler), khoá của
 *      tài khoản khác không xung đột, không header → hành vi cũ.
 *   2. Rate limit tạo job (G3): 30 lần/giờ/tài khoản qua
 *      express-rate-limit, vượt → 429 + Retry-After + RATE_LIMITED.
 *   3. Quy ước validation (G8): lỗi trường dữ liệu thống nhất
 *      422 + VALIDATION_ERROR ở practice (trước đây 400);
 *      DELETE bài không tồn tại → 404 (trước đây gộp vào 403).
 *   4. GET /api/practice: alias camelCase (createdAt,
 *      segmentCount, durationSeconds) bên cạnh snake_case (G11).
 *   5. 429 của route tra từ điển kèm Retry-After (G9).
 *
 * Mẫu mock theo practice-stats-url-errors.test.ts / idor.test.ts:
 * pool giả theo nội dung SQL; handler lấy từ router.stack (bỏ qua
 * middleware — req.accountId/profileId/idempotencyKey gán thẳng
 * như middleware đã resolve); middleware được kiểm thử riêng
 * bằng cách gọi trực tiếp với req/res giả.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { Request, Response, NextFunction } from 'express';
import { pool } from '../../db';
import { runPipelineAsync } from '../../pipeline/runner';
import { runUrlPipeline } from '../../pipeline/urlRunner';
import { idempotentReplay } from '../../middleware/idempotency';
import { jobCreationLimiter } from '../../middleware/jobCreationRateLimit';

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
// Words route: giữ module dictionary thật (helper Retry-After là
// đối tượng kiểm chứng), chỉ stub lookupWord để ép lỗi 429.
vi.mock('../../routes/wordchain/dictionary', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../routes/wordchain/dictionary')>();
  return { ...actual, lookupWord: vi.fn() };
});

// ─── Fixture + DB giả ────────────────────────────────────────

const ACC_1 = 'acc-p214-1';
const ACC_2 = 'acc-p214-2';
const PROFILE_1 = 'profile-p214-1';

interface FakeDb {
  /** Khoá idempotency: `${accountId}|${key}` → jobId + cờ hết hạn. */
  idem: Map<string, { jobId: string; expired: boolean }>;
  /** Các job đang tồn tại trong bảng jobs. */
  jobs: Set<string>;
  /** articleId → profile_id của chủ bài. */
  articles: Map<string, string | null>;
  listRow: Record<string, unknown> | null;
  calls: { sql: string; params: any[] }[];
}

function idemKeyOf(params: any[]): string {
  return `${params[0]}|${params[1]}`;
}

function installFakeDb(fake: FakeDb): void {
  vi.mocked(pool.query).mockImplementation((async (sqlRaw: string, params: any[] = []) => {
    const sql = String(sqlRaw).replace(/\s+/g, ' ').trim();
    fake.calls.push({ sql, params });

    // db/jobs.ts tự kiểm tra cột profile_id (cache trong tiến trình)
    if (/information_schema\.columns/i.test(sql)) {
      return { rows: [{}] };
    }
    // ── job_idempotency_keys ──
    if (/DELETE FROM job_idempotency_keys/i.test(sql)) {
      const entry = fake.idem.get(idemKeyOf(params));
      if (entry?.expired) fake.idem.delete(idemKeyOf(params));
      return { rows: [] };
    }
    if (/INSERT INTO job_idempotency_keys/i.test(sql)) {
      const k = idemKeyOf(params);
      if (fake.idem.has(k)) return { rows: [] }; // ON CONFLICT DO NOTHING
      fake.idem.set(k, { jobId: params[2] as string, expired: false });
      return { rows: [{ job_id: params[2] }] };
    }
    if (/SELECT job_id FROM job_idempotency_keys/i.test(sql)) {
      const entry = fake.idem.get(idemKeyOf(params));
      return { rows: entry ? [{ job_id: entry.jobId }] : [] };
    }
    // ── jobs ──
    if (/INSERT INTO jobs/i.test(sql)) {
      fake.jobs.add(params[0] as string);
      return { rows: [] };
    }
    if (/DELETE FROM jobs/i.test(sql)) {
      fake.jobs.delete(params[0] as string);
      return { rows: [] };
    }
    // ── practice_articles ──
    if (/SELECT profile_id FROM practice_articles WHERE id/i.test(sql)) {
      if (!fake.articles.has(params[0])) return { rows: [] };
      return { rows: [{ profile_id: fake.articles.get(params[0]) }] };
    }
    if (/FROM practice_articles pa/i.test(sql)) {
      return { rows: fake.listRow ? [fake.listRow] : [] };
    }
    return { rows: [] };
  }) as any);
}

function freshFake(): FakeDb {
  return {
    idem: new Map(),
    jobs: new Set(),
    articles: new Map(),
    listRow: null,
    calls: [],
  };
}

// ─── Tiện ích (mẫu idor.test.ts) ─────────────────────────────

function makeRes(): Response & Record<string, any> {
  return {
    status: vi.fn().mockReturnThis(),
    json: vi.fn().mockReturnThis(),
    send: vi.fn().mockReturnThis(),
    setHeader: vi.fn().mockReturnThis(),
    getHeader: vi.fn().mockReturnValue(undefined),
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

/** Lần gọi setHeader(name, ...) đầu tiên trên res giả (nếu có). */
function headerCallOf(res: Record<string, any>, name: string): any[] | undefined {
  return (res.setHeader as any).mock.calls.find((c: any[]) => c[0] === name);
}

type Handler = (req: Request, res: Response) => Promise<void> | void;

function lastHandler(router: any, method: string, routePath: string): Handler {
  const layer = router.stack.find(
    (s: any) => s.route?.path === routePath && s.route?.methods?.[method],
  );
  const handler = layer?.route?.stack?.slice(-1)[0]?.handle as Handler | undefined;
  if (!handler) throw new Error(`Không tìm thấy handler ${method.toUpperCase()} ${routePath}`);
  return handler;
}

async function uploadUrlHandler(): Promise<Handler> {
  const practiceRoute = await import('../../routes/practice.route');
  return lastHandler(practiceRoute.default, 'post', '/upload-url');
}

function uploadUrlReq(overrides: Record<string, unknown> = {}): Request {
  return {
    params: {},
    body: { url: 'https://www.youtube.com/watch?v=abc123', title: 'Bài học mẫu' },
    headers: {},
    cookies: {},
    profileId: PROFILE_1,
    accountId: ACC_1,
    ...overrides,
  } as unknown as Request;
}

beforeEach(() => {
  vi.mocked(pool.query).mockReset();
  vi.mocked(pool.connect).mockReset();
  vi.mocked(runPipelineAsync).mockReset().mockResolvedValue(undefined as any);
  vi.mocked(runUrlPipeline).mockReset().mockResolvedValue(undefined as any);
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});

// ════════════════════════════════════════════════════════════
// 1. Middleware idempotentReplay
// ════════════════════════════════════════════════════════════

describe('idempotentReplay (P2-14)', () => {
  it('chưa có khoá: cho qua và gắn req.idempotencyKey', async () => {
    const fake = freshFake();
    installFakeDb(fake);

    const req = {
      headers: { 'idempotency-key': 'key-first' },
      accountId: ACC_1,
    } as unknown as Request;
    const res = makeRes();
    const next = vi.fn() as unknown as NextFunction;

    await idempotentReplay(req, res, next);

    expect(next).toHaveBeenCalledTimes(1);
    expect((req as any).idempotencyKey).toBe('key-first');
    expect(res.status).not.toHaveBeenCalled();
  });

  it('đã có khoá: trả ngay 202 + jobId gốc, không gọi next', async () => {
    const fake = freshFake();
    fake.idem.set(`${ACC_1}|key-dup`, { jobId: 'job-original', expired: false });
    installFakeDb(fake);

    const req = {
      headers: { 'idempotency-key': 'key-dup' },
      accountId: ACC_1,
    } as unknown as Request;
    const res = makeRes();
    const next = vi.fn() as unknown as NextFunction;

    await idempotentReplay(req, res, next);

    expect(next).not.toHaveBeenCalled();
    expect(statusOf(res)).toBe(202);
    expect(bodyOf(res)).toEqual({ jobId: 'job-original' });
  });

  it('khoá đã hết hạn (24h): bị dọn lười và cho qua như khoá mới', async () => {
    const fake = freshFake();
    fake.idem.set(`${ACC_1}|key-old`, { jobId: 'job-expired', expired: true });
    installFakeDb(fake);

    const req = {
      headers: { 'idempotency-key': 'key-old' },
      accountId: ACC_1,
    } as unknown as Request;
    const res = makeRes();
    const next = vi.fn() as unknown as NextFunction;

    await idempotentReplay(req, res, next);

    expect(next).toHaveBeenCalledTimes(1);
    expect(fake.idem.has(`${ACC_1}|key-old`)).toBe(false);
    expect(res.status).not.toHaveBeenCalled();
  });

  it('không có header / header rác: hành vi như cũ (cho qua, không gắn khoá)', async () => {
    const fake = freshFake();
    installFakeDb(fake);

    for (const headers of [{}, { 'idempotency-key': '   ' }, { 'idempotency-key': 'x'.repeat(300) }]) {
      const req = { headers, accountId: ACC_1 } as unknown as Request;
      const next = vi.fn() as unknown as NextFunction;
      await idempotentReplay(req, makeRes(), next);
      expect(next).toHaveBeenCalledTimes(1);
      expect((req as any).idempotencyKey).toBeUndefined();
    }
  });

  it('cùng chuỗi khoá ở tài khoản khác không xung đột', async () => {
    const fake = freshFake();
    fake.idem.set(`${ACC_1}|key-shared`, { jobId: 'job-of-acc-1', expired: false });
    installFakeDb(fake);

    const req = {
      headers: { 'idempotency-key': 'key-shared' },
      accountId: ACC_2,
    } as unknown as Request;
    const res = makeRes();
    const next = vi.fn() as unknown as NextFunction;

    await idempotentReplay(req, res, next);

    expect(next).toHaveBeenCalledTimes(1);
    expect(res.status).not.toHaveBeenCalled();
  });
});

// ════════════════════════════════════════════════════════════
// 2. Claim ở handler tạo job (đường đua + đủ bộ khoá)
// ════════════════════════════════════════════════════════════

describe('POST /upload-url — claim idempotency (P2-14)', () => {
  it('lần đầu có khoá: tạo job, claim khoá, chạy pipeline, 202 jobId mới', async () => {
    const fake = freshFake();
    installFakeDb(fake);
    const handler = await uploadUrlHandler();

    const res = makeRes();
    await handler(uploadUrlReq({ idempotencyKey: 'key-a' }), res);

    expect(statusOf(res)).toBe(202);
    const jobId = bodyOf(res).jobId as string;
    expect(typeof jobId).toBe('string');
    expect(fake.jobs.has(jobId)).toBe(true);
    expect(fake.idem.get(`${ACC_1}|key-a`)?.jobId).toBe(jobId);
    expect(runUrlPipeline).toHaveBeenCalledTimes(1);
    expect(vi.mocked(runUrlPipeline).mock.calls[0][2]).toBe(jobId);
  });

  it('hai request đồng thời cùng khoá: bên thua nhận jobId gốc, job thừa bị xoá, pipeline chỉ chạy 1 lần', async () => {
    const fake = freshFake();
    installFakeDb(fake);
    const handler = await uploadUrlHandler();

    // Bên thắng: chạy trọn handler (tra cứu ở middleware đã lọt,
    // mô phỏng bằng cách gắn idempotencyKey như middleware làm).
    const resWin = makeRes();
    await handler(uploadUrlReq({ idempotencyKey: 'key-race' }), resWin);
    const winnerJobId = bodyOf(resWin).jobId as string;

    // Bên thua: cùng khoá — claim xung đột ở handler.
    const resLose = makeRes();
    await handler(uploadUrlReq({ idempotencyKey: 'key-race' }), resLose);

    expect(statusOf(resLose)).toBe(202);
    expect(bodyOf(resLose).jobId).toBe(winnerJobId);
    // Job thừa của bên thua đã bị xoá; chỉ job gốc còn tồn tại.
    expect([...fake.jobs]).toEqual([winnerJobId]);
    // Pipeline chỉ chạy đúng một lần cho job gốc.
    expect(runUrlPipeline).toHaveBeenCalledTimes(1);
  });

  it('khác khoá → hai job khác nhau; cùng khoá khác tài khoản → job độc lập', async () => {
    const fake = freshFake();
    installFakeDb(fake);
    const handler = await uploadUrlHandler();

    const res1 = makeRes();
    await handler(uploadUrlReq({ idempotencyKey: 'key-1' }), res1);
    const res2 = makeRes();
    await handler(uploadUrlReq({ idempotencyKey: 'key-2' }), res2);
    const res3 = makeRes();
    await handler(uploadUrlReq({ idempotencyKey: 'key-1', accountId: ACC_2 }), res3);

    const ids = [bodyOf(res1).jobId, bodyOf(res2).jobId, bodyOf(res3).jobId];
    expect(new Set(ids).size).toBe(3);
    expect(fake.jobs.size).toBe(3);
    expect(runUrlPipeline).toHaveBeenCalledTimes(3);
  });

  it('không có khoá: tạo job như cũ, không chạm bảng idempotency', async () => {
    const fake = freshFake();
    installFakeDb(fake);
    const handler = await uploadUrlHandler();

    const res = makeRes();
    await handler(uploadUrlReq(), res);

    expect(statusOf(res)).toBe(202);
    expect(fake.jobs.size).toBe(1);
    expect(fake.calls.some(c => /job_idempotency_keys/i.test(c.sql))).toBe(false);
    expect(runUrlPipeline).toHaveBeenCalledTimes(1);
  });
});

// ════════════════════════════════════════════════════════════
// 3. Rate limit tạo job
// ════════════════════════════════════════════════════════════

describe('jobCreationLimiter (P2-14)', () => {
  function limiterReq(accountId: string): Request {
    return {
      headers: {},
      ip: '127.0.0.1',
      accountId,
      profileId: PROFILE_1,
    } as unknown as Request;
  }

  it('30 lần đầu qua, lần 31 → 429 + Retry-After + RATE_LIMITED', async () => {
    const account = 'acc-rl-main';
    for (let i = 0; i < 30; i++) {
      const next = vi.fn();
      await (jobCreationLimiter as any)(limiterReq(account), makeRes(), next);
      expect(next).toHaveBeenCalledTimes(1);
    }

    const res = makeRes();
    const next = vi.fn();
    await (jobCreationLimiter as any)(limiterReq(account), res, next);

    expect(next).not.toHaveBeenCalled();
    expect(statusOf(res)).toBe(429);
    expect(bodyOf(res).error.code).toBe('RATE_LIMITED');
    const retryAfter = headerCallOf(res, 'Retry-After');
    expect(retryAfter).toBeDefined();
    expect(Number(retryAfter![1])).toBeGreaterThan(0);
  });

  it('tài khoản khác có quota riêng', async () => {
    const next = vi.fn();
    await (jobCreationLimiter as any)(limiterReq('acc-rl-other'), makeRes(), next);
    expect(next).toHaveBeenCalledTimes(1);
  });
});

// ════════════════════════════════════════════════════════════
// 4. Quy ước validation + 403/404 đã chốt
// ════════════════════════════════════════════════════════════

describe('Quy ước validation thống nhất (P2-14/G8)', () => {
  it('POST /upload-url thiếu tiêu đề → 422 VALIDATION_ERROR (trước đây 400)', async () => {
    const fake = freshFake();
    installFakeDb(fake);
    const handler = await uploadUrlHandler();

    const res = makeRes();
    await handler(uploadUrlReq({ body: { url: 'https://www.youtube.com/watch?v=abc123', title: 'ab' } }), res);

    expect(statusOf(res)).toBe(422);
    expect(bodyOf(res).error.code).toBe('VALIDATION_ERROR');
    expect(fake.jobs.size).toBe(0);
  });

  it('POST /upload-url URL sai định dạng → 422 VALIDATION_ERROR', async () => {
    installFakeDb(freshFake());
    const handler = await uploadUrlHandler();

    const res = makeRes();
    await handler(uploadUrlReq({ body: { url: 'khong-phai-url', title: 'Bài học mẫu' } }), res);

    expect(statusOf(res)).toBe(422);
    expect(bodyOf(res).error.code).toBe('VALIDATION_ERROR');
  });

  it('POST /upload tiêu đề ngắn → 422 VALIDATION_ERROR (trước đây 400)', async () => {
    installFakeDb(freshFake());
    const practiceRoute = await import('../../routes/practice.route');
    const handler = lastHandler(practiceRoute.default, 'post', '/upload');

    const res = makeRes();
    await handler(
      {
        file: { originalname: 'a.mp3', path: '/tmp/p214-khong-ton-tai/a.mp3' },
        body: { title: 'ab' },
        headers: {},
        cookies: {},
        profileId: PROFILE_1,
        accountId: ACC_1,
      } as unknown as Request,
      res,
    );

    expect(statusOf(res)).toBe(422);
    expect(bodyOf(res).error.code).toBe('VALIDATION_ERROR');
  });

  it('GET /url-info thiếu tham số url → 422 VALIDATION_ERROR (trước đây 400)', async () => {
    installFakeDb(freshFake());
    const practiceRoute = await import('../../routes/practice.route');
    const handler = lastHandler(practiceRoute.default, 'get', '/url-info');

    const res = makeRes();
    await handler(
      { query: {}, headers: {}, cookies: {}, profileId: PROFILE_1, accountId: ACC_1 } as unknown as Request,
      res,
    );

    expect(statusOf(res)).toBe(422);
    expect(bodyOf(res).error.code).toBe('VALIDATION_ERROR');
  });

  it('DELETE bài không tồn tại → 404 ARTICLE_NOT_FOUND (trước đây gộp vào 403)', async () => {
    installFakeDb(freshFake()); // articles rỗng = bài không tồn tại
    const practiceRoute = await import('../../routes/practice.route');
    const handler = lastHandler(practiceRoute.default, 'delete', '/:articleId');

    const res = makeRes();
    await handler(
      {
        params: { articleId: 'article-khong-co' },
        headers: {},
        cookies: {},
        body: {},
        profileId: PROFILE_1,
        accountId: ACC_1,
      } as unknown as Request,
      res,
    );

    expect(statusOf(res)).toBe(404);
    expect(bodyOf(res).error.code).toBe('ARTICLE_NOT_FOUND');
  });
});

// ════════════════════════════════════════════════════════════
// 5. Alias camelCase cho danh sách bài
// ════════════════════════════════════════════════════════════

describe('GET /api/practice — alias camelCase (P2-14/G11)', () => {
  it('SQL phát cả snake_case lẫn alias camelCase; handler trả nguyên dòng', async () => {
    const fake = freshFake();
    const created = new Date('2026-10-23T10:00:00Z');
    fake.listRow = {
      id: 'article-1',
      title: 'Bài một',
      created_at: created,
      createdAt: created,
      segment_count: 12,
      segmentCount: 12,
      duration_seconds: 345.5,
      durationSeconds: 345.5,
    };
    installFakeDb(fake);

    const practiceRoute = await import('../../routes/practice.route');
    const handler = lastHandler(practiceRoute.default, 'get', '/');

    const res = makeRes();
    await handler(
      { headers: {}, cookies: {}, profileId: PROFILE_1, accountId: ACC_1 } as unknown as Request,
      res,
    );

    const listCall = fake.calls.find(c => /FROM practice_articles pa/i.test(c.sql));
    expect(listCall).toBeDefined();
    expect(listCall!.sql).toContain('AS "createdAt"');
    expect(listCall!.sql).toContain('AS "segmentCount"');
    expect(listCall!.sql).toContain('AS "durationSeconds"');
    // Trường cũ vẫn còn nguyên trong SQL (cộng thêm, không thay thế)
    expect(listCall!.sql).toContain('pa.created_at,');
    expect(listCall!.sql).toContain('AS segment_count');
    expect(listCall!.sql).toContain('AS duration_seconds');

    const rows = bodyOf(res) as any[];
    expect(rows[0].createdAt).toEqual(created);
    expect(rows[0].segmentCount).toBe(12);
    expect(rows[0].durationSeconds).toBe(345.5);
    expect(rows[0].created_at).toEqual(created);
    expect(rows[0].segment_count).toBe(12);
  });
});

// ════════════════════════════════════════════════════════════
// 6. 429 từ điển kèm Retry-After
// ════════════════════════════════════════════════════════════

describe('GET /wordchain/words/lookup — 429 kèm Retry-After (P2-14/G9)', () => {
  it('lookupWord ném RATE_LIMITED → 429 + header Retry-After', async () => {
    installFakeDb(freshFake());
    const dictionary = await import('../../routes/wordchain/dictionary');
    const rateLimited = new Error('RATE_LIMITED') as Error & { statusCode?: number };
    rateLimited.statusCode = 429;
    vi.mocked(dictionary.lookupWord).mockReset().mockRejectedValue(rateLimited);

    const wordsRoute = await import('../../routes/wordchain/words.route');
    const handler = lastHandler(wordsRoute.default, 'get', '/lookup');

    const res = makeRes();
    await handler(
      {
        query: { word: 'serendipity' },
        headers: {},
        cookies: {},
        ip: '127.0.0.1',
        profileId: PROFILE_1,
        accountId: ACC_1,
      } as unknown as Request,
      res,
    );

    expect(statusOf(res)).toBe(429);
    expect(bodyOf(res).error.code).toBe('RATE_LIMITED');
    const retryAfter = headerCallOf(res, 'Retry-After');
    expect(retryAfter).toBeDefined();
    // Key chưa từng chạm giới hạn trong test này → helper trả trọn
    // cửa sổ 60 giây của limiter từ điển.
    expect(retryAfter![1]).toBe('60');
  });
});
