/**
 * Đợt 2 rà soát UI/UX — Backend practice:
 *   1. P0-1: POST /:articleId/attempts nhận thêm wordsPerMinute /
 *      totalWords / correctWords / wrongWords (migration 018) —
 *      validate số không âm, không gửi thì lưu NULL (tương thích
 *      ngược với client cũ); GET /stats/summary tổng hợp trên toàn
 *      bộ profile của tài khoản và ánh xạ đúng hợp đồng JSON.
 *   2. P1-10: classifyUrlError (hàm thuần trong pipeline/downloader)
 *      phân loại lỗi yt-dlp thành URL_NEEDS_COOKIES / URL_PRIVATE /
 *      URL_UNSUPPORTED / URL_UNAVAILABLE / URL_FETCH_FAILED, và
 *      route url-info trả 422 với code tương ứng.
 *
 * Mẫu mock theo idor.test.ts / job-progress.test.ts: pool giả theo
 * nội dung SQL, handler lấy từ router.stack (bỏ qua middleware —
 * danh tính req.profileId/req.accountId gán thẳng như middleware
 * đã resolve).
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { Request, Response } from 'express';
import { pool } from '../../db';
import { vnDateKey } from '../../game/dailySeed';
import {
  classifyUrlError,
  extractUrlErrorText,
  URL_FETCH_ERROR_MESSAGES,
  fetchUrlMetadata,
} from '../../pipeline/downloader';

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
// Downloader: giữ hàm thật (classifyUrlError là đối tượng kiểm chứng),
// chỉ stub fetchUrlMetadata để điều khiển lỗi yt-dlp theo từng ca.
vi.mock('../../pipeline/downloader', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../pipeline/downloader')>();
  return { ...actual, fetchUrlMetadata: vi.fn() };
});

// ─── Fixture + DB giả ────────────────────────────────────────

const ACCOUNT_ID = 'acc-stats-1';
const PROFILE_ID = 'profile-stats-1';
const ARTICLE_ID = 'article-stats-1';

interface FakeDb {
  /** Hàng tổng hợp trả cho câu SELECT COUNT(*) ... FROM article_attempts. */
  statsRow: Record<string, unknown> | null;
  calls: { sql: string; params: any[] }[];
}

function installFakeDb(fake: FakeDb): void {
  vi.mocked(pool.query).mockImplementation((async (sqlRaw: string, params: any[] = []) => {
    const sql = String(sqlRaw).replace(/\s+/g, ' ').trim();
    fake.calls.push({ sql, params });

    // resolveArticleAccess của POST /attempts — bài thuộc chính profile
    if (/SELECT profile_id FROM practice_articles WHERE id/i.test(sql)) {
      return { rows: [{ profile_id: PROFILE_ID }] };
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
    if (/FROM article_attempts/i.test(sql) && /COUNT\(\*\)/i.test(sql)) {
      return { rows: fake.statsRow ? [fake.statsRow] : [] };
    }
    return { rows: [] };
  }) as any);
}

function freshFake(): FakeDb {
  return { statsRow: null, calls: [] };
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

function lastHandler(router: any, method: string, routePath: string): Handler {
  const layer = router.stack.find(
    (s: any) => s.route?.path === routePath && s.route?.methods?.[method],
  );
  const handler = layer?.route?.stack?.slice(-1)[0]?.handle as Handler | undefined;
  if (!handler) throw new Error(`Không tìm thấy handler ${method.toUpperCase()} ${routePath}`);
  return handler;
}

async function attemptsHandler(): Promise<Handler> {
  const practiceRoute = await import('../../routes/practice.route');
  return lastHandler(practiceRoute.default, 'post', '/:articleId/attempts');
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
  vi.mocked(fetchUrlMetadata).mockReset();
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

// ════════════════════════════════════════════════════════════
// 1. classifyUrlError — hàm thuần
// ════════════════════════════════════════════════════════════

describe('classifyUrlError (P1-10)', () => {
  it('chuỗi rỗng/không rõ → URL_FETCH_FAILED', () => {
    expect(classifyUrlError('')).toBe('URL_FETCH_FAILED');
    expect(classifyUrlError('Connection timed out after 90 seconds')).toBe('URL_FETCH_FAILED');
  });

  it('giới hạn tốc độ 429 → URL_RATE_LIMITED, thắng cả "Video unavailable" và "Sign in" đi kèm', () => {
    // (a) stderr thật trên production: 429 ở bước tải webpage, rồi
    // yt-dlp rơi xuống kết luận "Video unavailable" cho video vẫn
    // bình thường — tín hiệu 429 mới là nguyên nhân gốc.
    expect(
      classifyUrlError(
        'WARNING: Unable to download webpage: HTTP Error 429: Too Many Requests\n' +
          'WARNING: Unable to download API page: HTTP Error 403: Forbidden\n' +
          'ERROR: Video unavailable. Playback on other websites has been disabled by the video owner',
      ),
    ).toBe('URL_RATE_LIMITED');
    expect(
      classifyUrlError('WARNING: HTTP Error 429: Too Many Requests\nERROR: Sign in to confirm you are not a bot'),
    ).toBe('URL_RATE_LIMITED');
    // (b) chỉ có tín hiệu 429/"too many requests" cũng đủ.
    expect(classifyUrlError('ERROR: unable to download video data: HTTP Error 429 Too Many Requests')).toBe(
      'URL_RATE_LIMITED',
    );
    expect(classifyUrlError('ERROR: Too Many Requests')).toBe('URL_RATE_LIMITED');
  });

  it('không có 429: thứ tự cũ giữ nguyên (private thắng 429-không-có, unavailable/cookies như cũ)', () => {
    // (c) "Video unavailable" THẬT, không kèm 429 → vẫn URL_UNAVAILABLE.
    expect(classifyUrlError('ERROR: Video unavailable')).toBe('URL_UNAVAILABLE');
    // (d) sign-in/cookies không kèm 429 → vẫn URL_NEEDS_COOKIES.
    expect(classifyUrlError('ERROR: Sign in to confirm your age')).toBe('URL_NEEDS_COOKIES');
    // Riêng tư vẫn được xét TRƯỚC 429: video riêng tư kèm 429 ở dòng
    // cảnh báo phụ không bị lôi sang lỗi giới hạn tốc độ.
    expect(
      classifyUrlError('WARNING: HTTP Error 429: Too Many Requests\nERROR: This video is private'),
    ).toBe('URL_PRIVATE');
    // "Unsupported URL" vẫn được xét đầu tiên, kể cả khi có 429.
    expect(
      classifyUrlError('ERROR: Unsupported URL: https://example.com/x (HTTP Error 429)'),
    ).toBe('URL_UNSUPPORTED');
  });

  it('"Unsupported URL" → URL_UNSUPPORTED', () => {
    expect(classifyUrlError('ERROR: Unsupported URL: https://example.com/watch?v=1')).toBe('URL_UNSUPPORTED');
  });

  it('video riêng tư → URL_PRIVATE, kể cả khi thông điệp chứa cả "please sign in"', () => {
    expect(
      classifyUrlError('ERROR: This video is private. If you are the owner of this video, please sign in.'),
    ).toBe('URL_PRIVATE');
    expect(classifyUrlError('ERROR: Private video')).toBe('URL_PRIVATE');
  });

  it('cổng đăng nhập/cookies → URL_NEEDS_COOKIES', () => {
    expect(
      classifyUrlError(
        "ERROR: Sign in to confirm you're not a bot. Use --cookies-from-browser or --cookies for the authentication.",
      ),
    ).toBe('URL_NEEDS_COOKIES');
    expect(
      classifyUrlError('ERROR: [Douyin] 123: Fresh cookies (not necessarily logged in) are needed'),
    ).toBe('URL_NEEDS_COOKIES');
    expect(classifyUrlError('ERROR: Sign in to confirm your age')).toBe('URL_NEEDS_COOKIES');
    expect(classifyUrlError('ERROR: Login required')).toBe('URL_NEEDS_COOKIES');
  });

  it('video không còn khả dụng → URL_UNAVAILABLE', () => {
    expect(classifyUrlError('ERROR: Video unavailable')).toBe('URL_UNAVAILABLE');
    expect(classifyUrlError('ERROR: This video has been removed by the uploader')).toBe('URL_UNAVAILABLE');
    expect(
      classifyUrlError('ERROR: The uploader has not made this video available in your country'),
    ).toBe('URL_UNAVAILABLE');
    expect(classifyUrlError('ERROR: HTTP Error 404: Not Found')).toBe('URL_UNAVAILABLE');
  });

  it('mọi code đều có message tiếng Việt dựng sẵn', () => {
    for (const code of [
      'URL_NEEDS_COOKIES',
      'URL_PRIVATE',
      'URL_UNSUPPORTED',
      'URL_UNAVAILABLE',
      'URL_RATE_LIMITED',
      'URL_FETCH_FAILED',
    ] as const) {
      expect(URL_FETCH_ERROR_MESSAGES[code]).toBeTruthy();
    }
  });
});

// ════════════════════════════════════════════════════════════
// 1b. extractUrlErrorText — chỉ lấy stderr, không bao giờ lấy
// dòng lệnh execFile (hồi quy lỗi production Đợt 2: message chứa
// "yt-dlp --cookies /tmp/…" làm mẫu /cookies/ tự khớp mọi lỗi)
// ════════════════════════════════════════════════════════════

describe('extractUrlErrorText (vá lỗi Đợt 2)', () => {
  it('ưu tiên stderr khi có — bỏ hoàn toàn message chứa dòng lệnh --cookies', () => {
    const err = new Error(
      'Command failed: yt-dlp --cookies /tmp/ap-cookies/cookies.txt --js-runtimes deno --dump-json --no-playlist -- https://www.youtube.com/watch?v=xxxxxxxxxxx',
    ) as Error & { stderr?: string };
    err.stderr = 'Video unavailable. This video is unavailable';
    expect(extractUrlErrorText(err)).toBe('Video unavailable. This video is unavailable');
    expect(extractUrlErrorText(err)).not.toMatch(/cookies/i);
  });

  it('không có stderr: cắt bỏ dòng lệnh ở đầu message, giữ phần stderr Node gắn kèm', () => {
    const err = new Error(
      'Command failed: yt-dlp --cookies /tmp/ap-cookies/cookies.txt --dump-json -- https://youtu.be/x\nERROR: Video unavailable',
    );
    expect(extractUrlErrorText(err)).toBe('ERROR: Video unavailable');
  });

  it('lỗi thường một dòng / không phải object → chuỗi rỗng (phân loại rơi về mặc định an toàn)', () => {
    expect(extractUrlErrorText(new Error('boom'))).toBe('');
    expect(extractUrlErrorText('chuỗi lạ')).toBe('');
    expect(extractUrlErrorText(null)).toBe('');
    expect(extractUrlErrorText(undefined)).toBe('');
  });

  it('chuỗi trích được từ hình dạng production phân loại thành URL_UNAVAILABLE, không phải NEEDS_COOKIES', () => {
    const err = new Error(
      'Command failed: yt-dlp --cookies /tmp/ap-cookies/cookies.txt --dump-json --no-playlist -- https://www.youtube.com/watch?v=xxxxxxxxxxx',
    ) as Error & { stderr?: string };
    err.stderr = 'Video unavailable. This video is unavailable';
    expect(classifyUrlError(extractUrlErrorText(err))).toBe('URL_UNAVAILABLE');
  });
});

// ════════════════════════════════════════════════════════════
// 2. Route url-info trả code đã phân loại
// ════════════════════════════════════════════════════════════

describe('GET /url-info — mã lỗi phân loại (P1-10)', () => {
  async function runUrlInfo(rejection: unknown) {
    installFakeDb(freshFake());
    vi.mocked(fetchUrlMetadata).mockRejectedValue(rejection);
    const practiceRoute = await import('../../routes/practice.route');
    const handler = lastHandler(practiceRoute.default, 'get', '/url-info');
    const req = {
      query: { url: 'https://www.youtube.com/watch?v=xyz' },
      profileId: PROFILE_ID,
      cookies: {},
      headers: {},
    } as unknown as Request;
    const res = makeRes();
    await handler(req, res);
    return res;
  }

  it('lỗi nằm ở stderr của execFile (Unsupported URL) → 422 URL_UNSUPPORTED', async () => {
    const err = new Error('Command failed: yt-dlp --dump-json ...') as Error & { stderr?: string };
    err.stderr = 'ERROR: Unsupported URL';
    const res = await runUrlInfo(err);
    expect(statusOf(res)).toBe(422);
    expect(bodyOf(res)).toEqual({
      error: { code: 'URL_UNSUPPORTED', message: URL_FETCH_ERROR_MESSAGES.URL_UNSUPPORTED },
    });
  });

  it('cổng bot "Sign in to confirm" → 422 URL_NEEDS_COOKIES', async () => {
    const err = new Error('Command failed') as Error & { stderr?: string };
    err.stderr = "ERROR: Sign in to confirm you're not a bot";
    const res = await runUrlInfo(err);
    expect(statusOf(res)).toBe(422);
    expect(bodyOf(res).error.code).toBe('URL_NEEDS_COOKIES');
  });

  it('lỗi lạ không phân loại được → 422 URL_FETCH_FAILED với message chung cũ', async () => {
    const res = await runUrlInfo(new Error('boom'));
    expect(statusOf(res)).toBe(422);
    expect(bodyOf(res)).toEqual({
      error: { code: 'URL_FETCH_FAILED', message: URL_FETCH_ERROR_MESSAGES.URL_FETCH_FAILED },
    });
  });

  it('HỒI QUY production: dòng lệnh có --cookies + stderr "Video unavailable" → URL_UNAVAILABLE (không phải NEEDS_COOKIES)', async () => {
    const err = new Error(
      'Command failed: yt-dlp --cookies /tmp/ap-cookies/cookies.txt --js-runtimes deno --dump-json --no-playlist -- https://www.youtube.com/watch?v=xxxxxxxxxxx',
    ) as Error & { stderr?: string };
    err.stderr = 'Video unavailable. This video is unavailable';
    const res = await runUrlInfo(err);
    expect(statusOf(res)).toBe(422);
    expect(bodyOf(res).error.code).toBe('URL_UNAVAILABLE');
  });

  it('HỒI QUY production (đường fallback): không có thuộc tính stderr, stderr nằm sau dòng lệnh trong message → vẫn URL_UNAVAILABLE', async () => {
    const err = new Error(
      'Command failed: yt-dlp --cookies /tmp/ap-cookies/cookies.txt --dump-json -- https://www.youtube.com/watch?v=xxxxxxxxxxx\nERROR: Video unavailable',
    );
    const res = await runUrlInfo(err);
    expect(statusOf(res)).toBe(422);
    expect(bodyOf(res).error.code).toBe('URL_UNAVAILABLE');
  });

  it('stderr "Fresh cookies … are needed" thật (Douyin) → 422 URL_NEEDS_COOKIES dù dòng lệnh cũng chứa --cookies', async () => {
    const err = new Error(
      'Command failed: yt-dlp --cookies /tmp/ap-cookies/cookies.txt --dump-json -- https://www.douyin.com/video/7000000000000000000',
    ) as Error & { stderr?: string };
    err.stderr = 'ERROR: [Douyin] 7000000000000000000: Fresh cookies (not necessarily logged in) are needed';
    const res = await runUrlInfo(err);
    expect(statusOf(res)).toBe(422);
    expect(bodyOf(res).error.code).toBe('URL_NEEDS_COOKIES');
  });
});

// ════════════════════════════════════════════════════════════
// 3. POST /attempts — 4 trường mới (migration 018)
// ════════════════════════════════════════════════════════════

describe('POST /:articleId/attempts — số liệu từ vựng/tốc độ (P0-1)', () => {
  it('gửi đủ 4 trường mới → INSERT 10 tham số, trả 201 kèm số liệu', async () => {
    const fake = freshFake();
    installFakeDb(fake);
    const handler = await attemptsHandler();
    const res = makeRes();

    await handler(
      attemptReq({
        accuracy: 90,
        durationSeconds: 300,
        wordsPerMinute: 45.5,
        totalWords: 120,
        correctWords: 110,
        wrongWords: 10,
      }),
      res,
    );

    expect(statusOf(res)).toBe(201);
    const insert = fake.calls.find((c) => /INSERT INTO article_attempts/i.test(c.sql));
    expect(insert).toBeDefined();
    // 10 tham số từ PM-01: thêm punctuation_mode ở cuối (không gửi → false)
    expect(insert!.params).toEqual([
      expect.any(String),
      PROFILE_ID,
      ARTICLE_ID,
      90,
      300,
      45.5,
      120,
      110,
      10,
      false,
    ]);
    expect(bodyOf(res)).toEqual(
      expect.objectContaining({ words_per_minute: 45.5, total_words: 120, correct_words: 110, wrong_words: 10 }),
    );
  });

  it('không gửi 4 trường mới (client cũ) → lưu NULL, vẫn 201', async () => {
    const fake = freshFake();
    installFakeDb(fake);
    const handler = await attemptsHandler();
    const res = makeRes();

    await handler(attemptReq({ accuracy: 95.5, durationSeconds: 120 }), res);

    expect(statusOf(res)).toBe(201);
    const insert = fake.calls.find((c) => /INSERT INTO article_attempts/i.test(c.sql));
    expect(insert!.params).toEqual([
      expect.any(String),
      PROFILE_ID,
      ARTICLE_ID,
      95.5,
      120,
      null,
      null,
      null,
      null,
      false,
    ]);
  });

  it.each([
    ['wordsPerMinute âm', { wordsPerMinute: -1 }],
    ['wordsPerMinute không phải số', { wordsPerMinute: 'nhanh' }],
    ['totalWords âm', { totalWords: -3 }],
    ['correctWords âm', { correctWords: -1 }],
    ['wrongWords không phải số', { wrongWords: 'sai' }],
    ['accuracy vượt 100 (hành vi cũ giữ nguyên)', { accuracy: 101 }],
    ['durationSeconds âm (hành vi cũ giữ nguyên)', { durationSeconds: -5 }],
  ])('validate: %s → 422 VALIDATION_ERROR và không INSERT', async (_name, body) => {
    const fake = freshFake();
    installFakeDb(fake);
    const handler = await attemptsHandler();
    const res = makeRes();

    await handler(attemptReq(body), res);

    expect(statusOf(res)).toBe(422);
    expect(bodyOf(res).error.code).toBe('VALIDATION_ERROR');
    expect(fake.calls.some((c) => /INSERT INTO article_attempts/i.test(c.sql))).toBe(false);
  });
});

// ════════════════════════════════════════════════════════════
// 3b. POST /attempts — cờ chế độ "Gõ cả dấu câu" (PM-01, migration 021)
// ════════════════════════════════════════════════════════════

describe('POST /:articleId/attempts — cờ punctuationMode (PM-01)', () => {
  it('gửi punctuationMode: true → INSERT tham số cuối true, response echo true', async () => {
    const fake = freshFake();
    installFakeDb(fake);
    const handler = await attemptsHandler();
    const res = makeRes();

    await handler(attemptReq({ accuracy: 88, durationSeconds: 200, punctuationMode: true }), res);

    expect(statusOf(res)).toBe(201);
    const insert = fake.calls.find((c) => /INSERT INTO article_attempts/i.test(c.sql));
    expect(insert).toBeDefined();
    expect(insert!.params[9]).toBe(true);
    expect(bodyOf(res)).toEqual(expect.objectContaining({ punctuation_mode: true }));
  });

  it('gửi punctuationMode: false → lưu false', async () => {
    const fake = freshFake();
    installFakeDb(fake);
    const handler = await attemptsHandler();
    const res = makeRes();

    await handler(attemptReq({ accuracy: 88, durationSeconds: 200, punctuationMode: false }), res);

    expect(statusOf(res)).toBe(201);
    const insert = fake.calls.find((c) => /INSERT INTO article_attempts/i.test(c.sql));
    expect(insert!.params[9]).toBe(false);
    expect(bodyOf(res)).toEqual(expect.objectContaining({ punctuation_mode: false }));
  });

  it('không gửi cờ (client cũ) → lưu false, vẫn 201', async () => {
    const fake = freshFake();
    installFakeDb(fake);
    const handler = await attemptsHandler();
    const res = makeRes();

    await handler(attemptReq({ accuracy: 88, durationSeconds: 200 }), res);

    expect(statusOf(res)).toBe(201);
    const insert = fake.calls.find((c) => /INSERT INTO article_attempts/i.test(c.sql));
    expect(insert!.params[9]).toBe(false);
  });

  it.each([
    ['chuỗi "true"', 'true'],
    ['số 1', 1],
    ['null', null],
  ])('gửi cờ không phải boolean (%s) → hiểu là false, không lỗi', async (_name, value) => {
    const fake = freshFake();
    installFakeDb(fake);
    const handler = await attemptsHandler();
    const res = makeRes();

    await handler(attemptReq({ accuracy: 88, durationSeconds: 200, punctuationMode: value }), res);

    expect(statusOf(res)).toBe(201);
    const insert = fake.calls.find((c) => /INSERT INTO article_attempts/i.test(c.sql));
    expect(insert!.params[9]).toBe(false);
  });
});

// ════════════════════════════════════════════════════════════
// 4. GET /stats/summary — tổng hợp theo tài khoản
// ════════════════════════════════════════════════════════════

/**
 * ĐỢT 3 — RÀ SOÁT UI/UX (P6): dailyActivity kỳ vọng khi DB giả
 * không trả dòng ngày nào — 7 khoá ngày VN gần nhất (tăng dần,
 * cuối là hôm nay theo vnDateKey), mọi ngày 0 phút.
 */
function expectedEmptyDailyActivity(): Array<{ date: string; minutes: number }> {
  const todayUtcMs = Date.parse(`${vnDateKey(new Date())}T00:00:00.000Z`);
  return Array.from({ length: 7 }, (_, i) => ({
    date: new Date(todayUtcMs - (6 - i) * 86_400_000).toISOString().slice(0, 10),
    minutes: 0,
  }));
}

describe('GET /stats/summary (P0-1)', () => {
  async function runSummary(fake: FakeDb) {
    installFakeDb(fake);
    const practiceRoute = await import('../../routes/practice.route');
    const handler = lastHandler(practiceRoute.default, 'get', '/stats/summary');
    const req = {
      profileId: PROFILE_ID,
      accountId: ACCOUNT_ID,
      cookies: {},
      headers: {},
    } as unknown as Request;
    const res = makeRes();
    await handler(req, res);
    return res;
  }

  it('route /stats/summary được khai báo TRƯỚC /:articleId (không bị nuốt)', async () => {
    const practiceRoute = await import('../../routes/practice.route');
    const stack = (practiceRoute.default as any).stack as any[];
    const statsIdx = stack.findIndex((s) => s.route?.path === '/stats/summary' && s.route?.methods?.get);
    const articleIdx = stack.findIndex((s) => s.route?.path === '/:articleId' && s.route?.methods?.get);
    expect(statsIdx).toBeGreaterThanOrEqual(0);
    expect(articleIdx).toBeGreaterThan(statsIdx);
  });

  it('chưa có lượt nào → mọi số 0, lastPracticedAt = null; phạm vi theo account_id', async () => {
    const fake = freshFake();
    fake.statsRow = {
      total_attempts: '0',
      articles_practiced: '0',
      average_accuracy: null,
      average_wpm: null,
      total_duration_seconds: null,
      total_words: null,
      correct_words: null,
      wrong_words: null,
      last_practiced_at: null,
    };
    const res = await runSummary(fake);

    expect(statusOf(res)).toBe(200);
    expect(bodyOf(res)).toEqual({
      totalAttempts: 0,
      articlesPracticed: 0,
      averageAccuracy: 0,
      averageWpm: 0,
      totalDurationSeconds: 0,
      totalWords: 0,
      correctWords: 0,
      wrongWords: 0,
      lastPracticedAt: null,
      // ĐỢT 3 — RÀ SOÁT UI/UX (P6): hợp đồng cộng dailyActivity —
      // chưa có lượt nào thì 7 ngày gần nhất toàn 0 phút.
      dailyActivity: expectedEmptyDailyActivity(),
    });
    // Tổng hợp phải quét mọi profile của TÀI KHOẢN, không chỉ profile hiện tại
    const statsCall = fake.calls.find((c) => /FROM article_attempts/i.test(c.sql));
    expect(statsCall).toBeDefined();
    expect(statsCall!.sql).toMatch(/account_id = \$1/);
    expect(statsCall!.params).toEqual([ACCOUNT_ID]);
  });

  it('có dữ liệu → ánh xạ đúng hợp đồng (string của pg thành number, trung bình làm tròn 2 chữ số)', async () => {
    const fake = freshFake();
    const lastAt = new Date('2026-10-23T10:15:00.000Z');
    fake.statsRow = {
      total_attempts: '4',
      articles_practiced: '2',
      average_accuracy: 87.456,
      average_wpm: 41.2,
      total_duration_seconds: '1500',
      total_words: '800',
      correct_words: '700',
      wrong_words: '100',
      last_practiced_at: lastAt,
    };
    const res = await runSummary(fake);

    expect(statusOf(res)).toBe(200);
    expect(bodyOf(res)).toEqual({
      totalAttempts: 4,
      articlesPracticed: 2,
      averageAccuracy: 87.46,
      averageWpm: 41.2,
      totalDurationSeconds: 1500,
      totalWords: 800,
      correctWords: 700,
      wrongWords: 100,
      lastPracticedAt: lastAt,
      // ĐỢT 3 — RÀ SOÁT UI/UX (P6): DB giả không có dòng ngày →
      // dailyActivity vẫn đủ 7 ngày toàn 0 (không phá hợp đồng cũ).
      dailyActivity: expectedEmptyDailyActivity(),
    });
  });
});
