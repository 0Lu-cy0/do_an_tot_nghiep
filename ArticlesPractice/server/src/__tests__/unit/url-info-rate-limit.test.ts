/**
 * INP-01 (rà soát bảo mật 2026-10-28): GET /api/practice/url-info
 * không có rate-limit — mỗi lượt gọi spawn một tiến trình yt-dlp
 * tới 90 giây. Đợt sửa gắn urlInfoLimiter riêng cho route này:
 * 20 lần / 10 phút / khoá (accountId ?? profileId ?? IP), vượt
 * → 429 + Retry-After + error.code RATE_LIMITED (cùng shape với
 * jobCreationLimiter).
 *
 * Kiểm chứng ở đây:
 *  1. Hằng số đã chốt: limit 20, cửa sổ 10 phút.
 *  2. Limiter trực tiếp: 20 lần đầu đi qua (next được gọi), lần
 *     thứ 21 → 429 + Retry-After + RATE_LIMITED; khoá khác có
 *     quota riêng; fallback khoá theo profileId rồi IP khi
 *     không có accountId.
 *  3. Gắn route: stack của GET /url-info đúng thứ tự
 *     resolvePracticeIdentity → urlInfoLimiter → handler, và
 *     chạy qua chuỗi limiter + handler (fetchUrlMetadata đã
 *     mock, không spawn yt-dlp thật) thì 20 lần trong hạn đều
 *     tới được handler, lần thứ 21 bị limiter chặn trước
 *     handler.
 *
 * Mẫu mock theo practice-idempotency-ratelimit.test.ts /
 * practice-stats-url-errors.test.ts: pool giả, handler/limiter
 * lấy từ router.stack, req.accountId/profileId gán thẳng như
 * resolvePracticeIdentity đã resolve.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { Request, Response } from 'express';
import { pool } from '../../db';
import { fetchUrlMetadata } from '../../pipeline/downloader';
import {
  urlInfoLimiter,
  URL_INFO_LIMIT,
  URL_INFO_WINDOW_MS,
} from '../../middleware/urlInfoRateLimit';
import { resolvePracticeIdentity } from '../../middleware/auth';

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
// Downloader: giữ module thật, chỉ stub fetchUrlMetadata để
// test không spawn yt-dlp thật.
vi.mock('../../pipeline/downloader', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../pipeline/downloader')>();
  return { ...actual, fetchUrlMetadata: vi.fn() };
});

// ─── Tiện ích (mẫu practice-idempotency-ratelimit.test.ts) ───

const PROFILE_ID = 'profile-url-info-1';

const FAKE_METADATA = {
  title: 'Video mẫu',
  duration: 120,
  thumbnail: null,
  uploader: 'Kênh mẫu',
  webpage_url: 'https://www.youtube.com/watch?v=abc123',
};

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

function limiterReq(overrides: Record<string, unknown> = {}): Request {
  return {
    headers: {},
    cookies: {},
    ip: '127.0.0.1',
    // express-rate-limit đọc req.app.get('trust proxy') khi sinh
    // khoá IP — cấp bản giả tối thiểu như feedback.test.ts.
    app: { get: () => false },
    accountId: 'acc-url-info-main',
    profileId: PROFILE_ID,
    ...overrides,
  } as unknown as Request;
}

beforeEach(() => {
  vi.mocked(pool.query).mockReset();
  vi.mocked(pool.connect).mockReset();
  vi.mocked(fetchUrlMetadata).mockReset().mockResolvedValue(FAKE_METADATA as any);
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});

// ════════════════════════════════════════════════════════════
// 1. Hằng số đã chốt
// ════════════════════════════════════════════════════════════

describe('urlInfoLimiter — hằng số (INP-01)', () => {
  it('limit = 20 lần, cửa sổ = 10 phút', () => {
    expect(URL_INFO_LIMIT).toBe(20);
    expect(URL_INFO_WINDOW_MS).toBe(10 * 60 * 1000);
  });
});

// ════════════════════════════════════════════════════════════
// 2. Limiter trực tiếp — chạm trần thật
// ════════════════════════════════════════════════════════════

describe('urlInfoLimiter (INP-01)', () => {
  it('20 lần đầu qua, lần 21 → 429 + Retry-After + RATE_LIMITED', async () => {
    const account = 'acc-url-info-limit';
    for (let i = 0; i < URL_INFO_LIMIT; i++) {
      const next = vi.fn();
      await (urlInfoLimiter as any)(limiterReq({ accountId: account }), makeRes(), next);
      expect(next).toHaveBeenCalledTimes(1);
    }

    const res = makeRes();
    const next = vi.fn();
    await (urlInfoLimiter as any)(limiterReq({ accountId: account }), res, next);

    expect(next).not.toHaveBeenCalled();
    expect(statusOf(res)).toBe(429);
    expect(bodyOf(res).error.code).toBe('RATE_LIMITED');
    expect(typeof bodyOf(res).error.message).toBe('string');
    expect(bodyOf(res).error.message.length).toBeGreaterThan(0);
    const retryAfter = headerCallOf(res, 'Retry-After');
    expect(retryAfter).toBeDefined();
    expect(Number(retryAfter![1])).toBe(Math.ceil(URL_INFO_WINDOW_MS / 1000));
  });

  it('tài khoản khác có quota riêng (không ăn quota của nhau)', async () => {
    const next = vi.fn();
    await (urlInfoLimiter as any)(limiterReq({ accountId: 'acc-url-info-other' }), makeRes(), next);
    expect(next).toHaveBeenCalledTimes(1);
  });

  it('không có accountId → khoá theo profileId (khách): chạm trần theo hồ sơ khách', async () => {
    const guestProfile = 'profile-url-info-guest';
    for (let i = 0; i < URL_INFO_LIMIT; i++) {
      const next = vi.fn();
      await (urlInfoLimiter as any)(
        limiterReq({ accountId: undefined, profileId: guestProfile }),
        makeRes(),
        next,
      );
      expect(next).toHaveBeenCalledTimes(1);
    }

    const res = makeRes();
    const next = vi.fn();
    await (urlInfoLimiter as any)(
      limiterReq({ accountId: undefined, profileId: guestProfile }),
      res,
      next,
    );

    expect(next).not.toHaveBeenCalled();
    expect(statusOf(res)).toBe(429);
    expect(bodyOf(res).error.code).toBe('RATE_LIMITED');
  });

  it('không có accountId lẫn profileId → khoá theo IP', async () => {
    const ip = '203.0.113.77';
    for (let i = 0; i < URL_INFO_LIMIT; i++) {
      const next = vi.fn();
      await (urlInfoLimiter as any)(
        limiterReq({ accountId: undefined, profileId: undefined, ip }),
        makeRes(),
        next,
      );
      expect(next).toHaveBeenCalledTimes(1);
    }

    const res = makeRes();
    const next = vi.fn();
    await (urlInfoLimiter as any)(
      limiterReq({ accountId: undefined, profileId: undefined, ip }),
      res,
      next,
    );

    expect(next).not.toHaveBeenCalled();
    expect(statusOf(res)).toBe(429);
    expect(bodyOf(res).error.code).toBe('RATE_LIMITED');

    // IP khác vẫn còn quota riêng.
    const nextOtherIp = vi.fn();
    await (urlInfoLimiter as any)(
      limiterReq({ accountId: undefined, profileId: undefined, ip: '203.0.113.78' }),
      makeRes(),
      nextOtherIp,
    );
    expect(nextOtherIp).toHaveBeenCalledTimes(1);
  });
});

// ════════════════════════════════════════════════════════════
// 3. Gắn route GET /url-info
// ════════════════════════════════════════════════════════════

describe('GET /url-info — gắn urlInfoLimiter (INP-01)', () => {
  async function urlInfoLayer(): Promise<any> {
    const practiceRoute = await import('../../routes/practice.route');
    const layer = (practiceRoute.default as any).stack.find(
      (s: any) => s.route?.path === '/url-info' && s.route?.methods?.get,
    );
    if (!layer) throw new Error('Không tìm thấy route GET /url-info');
    return layer;
  }

  it('stack đúng thứ tự: resolvePracticeIdentity → urlInfoLimiter → handler', async () => {
    const layer = await urlInfoLayer();
    const handles = layer.route.stack.map((e: any) => e.handle);
    expect(handles).toHaveLength(3);
    expect(handles[0]).toBe(resolvePracticeIdentity);
    expect(handles[1]).toBe(urlInfoLimiter);
    expect(typeof handles[2]).toBe('function');
    expect(handles[2]).not.toBe(urlInfoLimiter);
  });

  it('20 lần trong hạn đều tới được handler (200 + metadata), lần 21 bị limiter chặn trước handler', async () => {
    const layer = await urlInfoLayer();
    const limiter = layer.route.stack[1].handle;
    const handler = layer.route.stack[layer.route.stack.length - 1].handle;
    const account = 'acc-url-info-route';

    async function callUrlInfo(): Promise<{ res: any; handlerCalled: boolean }> {
      const req = limiterReq({
        accountId: account,
        query: { url: 'https://www.youtube.com/watch?v=abc123' },
      });
      const res = makeRes();
      let advanced = false;
      await limiter(req, res, () => {
        advanced = true;
      });
      if (!advanced) return { res, handlerCalled: false };
      await handler(req, res);
      return { res, handlerCalled: true };
    }

    for (let i = 0; i < URL_INFO_LIMIT; i++) {
      const { res, handlerCalled } = await callUrlInfo();
      expect(handlerCalled).toBe(true);
      expect(statusOf(res)).toBe(200);
      expect(bodyOf(res)).toEqual(FAKE_METADATA);
    }
    expect(vi.mocked(fetchUrlMetadata)).toHaveBeenCalledTimes(URL_INFO_LIMIT);

    const { res, handlerCalled } = await callUrlInfo();
    expect(handlerCalled).toBe(false);
    expect(statusOf(res)).toBe(429);
    expect(bodyOf(res).error.code).toBe('RATE_LIMITED');
    const retryAfter = headerCallOf(res, 'Retry-After');
    expect(retryAfter).toBeDefined();
    expect(Number(retryAfter![1])).toBeGreaterThan(0);
    // Handler không chạy thêm: không thêm lượt fetchUrlMetadata nào.
    expect(vi.mocked(fetchUrlMetadata)).toHaveBeenCalledTimes(URL_INFO_LIMIT);
  });
});
