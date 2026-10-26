/**
 * IDOR Security Boundary Tests — fixture danh tính theo HỢP ĐỒNG MỨC CHẶT.
 *
 * Đợt siết quyền khách: danh tính server-verified không còn đến từ JWT
 * khách hay header X-Guest-Id. Các ca trong file này vì thế dựng fixture
 * bằng TOKEN TÀI KHOẢN thật (payload accountId + claim tv) chạy qua
 * authenticateProfile THẬT — middleware resolve hồ sơ liên kết từ
 * account_id và đối chiếu accounts.token_version trên DB giả có trạng
 * thái (mẫu của auth-routes.test.ts) — rồi mới gọi handler. Mục tiêu
 * IDOR giữ nguyên: handler phải dùng req.profileId do server resolve,
 * tuyệt đối không tin guestId/profileId/profile_id do client tự khai
 * trong body.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { Request, Response } from 'express';
import { pool } from '../../db';
import { signToken } from '../../auth/jwt';
import { authenticateProfile } from '../../middleware/auth';

// Mock DB pool
vi.mock('../../db', () => ({
  pool: {
    query: vi.fn(),
    connect: vi.fn(),
  },
}));

// Mock groq-sdk and translators to prevent API initialization errors in test env
vi.mock('groq-sdk', () => {
  return {
    default: vi.fn().mockImplementation(() => ({})),
  };
});
vi.mock('../../pipeline/translator', () => ({
  translateText: vi.fn(),
}));

// Mock pipeline runners so they don't run during unit test
vi.mock('../../pipeline/runner', () => ({
  runPipelineAsync: vi.fn().mockResolvedValue(undefined),
}));
vi.mock('../../pipeline/urlRunner', () => ({
  runUrlPipeline: vi.fn().mockResolvedValue(undefined),
}));

// ─── Hằng số fixture ──────────────────────────────────────────

const ACC_A = 'acc-idor-a';
const PROFILE_A = 'ProfileA';
const PROFILE_B = 'ProfileB';

const UNAUTH_BODY = {
  error: {
    code: 'UNAUTHENTICATED',
    message: 'Tính năng này yêu cầu đăng nhập bằng tài khoản',
  },
};

// ─── DB giả có trạng thái ─────────────────────────────────────

interface FakeState {
  accounts: Map<string, number>;
  profileByAccount: Map<string, string>;
  /** articleId → profile_id của chủ bài (null = bài không gắn chủ). */
  articles: Map<string, string | null>;
  calls: { sql: string; params: any[] }[];
}

function freshState(): FakeState {
  return {
    accounts: new Map([[ACC_A, 0]]),
    profileByAccount: new Map([[ACC_A, PROFILE_A]]),
    articles: new Map<string, string | null>([
      ['article_123', PROFILE_B], // bài của người khác — ca delete
      ['article_abc', PROFILE_A], // bài của chính mình — ca attempts
    ]),
    calls: [],
  };
}

function installFakeDb(state: FakeState): void {
  vi.mocked(pool.query).mockImplementation((async (sqlRaw: string, params: any[] = []) => {
    const sql = String(sqlRaw).replace(/\s+/g, ' ').trim();
    state.calls.push({ sql, params });

    if (/token_version/i.test(sql)) {
      const version = state.accounts.get(params[0]);
      return { rows: version === undefined ? [] : [{ token_version: version }] };
    }
    if (/FROM profiles WHERE account_id/i.test(sql)) {
      const pid = state.profileByAccount.get(params[0]);
      return { rows: pid ? [{ id: pid }] : [] };
    }
    if (/SELECT profile_id FROM practice_articles WHERE id/i.test(sql)) {
      if (!state.articles.has(params[0])) return { rows: [] };
      return { rows: [{ profile_id: state.articles.get(params[0]) }] };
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
            created_at: new Date(),
          },
        ],
      };
    }
    return { rows: [] };
  }) as any);
}

// ─── Tiện ích ─────────────────────────────────────────────────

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

function accountCookie(accountId: string = ACC_A, tv: number = 0): string {
  return signToken({ accountId, email: `${accountId}@example.com`, tv });
}

/**
 * Chạy authenticateProfile THẬT để gắn danh tính server-verified vào req
 * (thay cho fixture cũ gán thẳng req.profileId kiểu khách). Trả về true
 * nếu middleware cho qua (next được gọi).
 */
async function attachIdentity(req: Request): Promise<boolean> {
  const res = makeRes();
  let passed = false;
  await authenticateProfile(req, res, (() => {
    passed = true;
  }) as any);
  return passed;
}

type Handler = (req: Request, res: Response) => Promise<void> | void;

function lastHandler(router: any, method: string, path: string): Handler {
  const layer = router.stack.find(
    (s: any) => s.route?.path === path && s.route?.methods?.[method]
  );
  const handler = layer?.route?.stack?.slice(-1)[0]?.handle as Handler | undefined;
  if (!handler) throw new Error(`Không tìm thấy handler ${method.toUpperCase()} ${path}`);
  return handler;
}

beforeEach(() => {
  vi.mocked(pool.query).mockReset();
  vi.mocked(pool.connect).mockReset();
});

// ═══════════════════════════════════════════════════════════════

describe('IDOR Security Boundary Tests', () => {
  it('Practice Upload Endpoint must ignore client-supplied guestId/profileId in body and use account-resolved profileId', async () => {
    installFakeDb(freshState());

    const practiceRoute = await import('../../routes/practice.route');
    const uploadHandler = lastHandler(practiceRoute.default, 'post', '/upload');

    // Profile A đến từ TOKEN TÀI KHOẢN; Profile B là payload tấn công trong body
    const req = {
      cookies: { auth_token: accountCookie() },
      headers: {},
      file: { originalname: 'audio.mp3', path: 'temp/audio.mp3' },
      body: {
        title: 'Valid Lesson Title',
        guestId: PROFILE_B, // Attempted exploit
        profileId: PROFILE_B, // Attempted exploit
      },
    } as unknown as Request;

    // Danh tính phải do middleware resolve từ tài khoản → hồ sơ liên kết ProfileA
    expect(await attachIdentity(req)).toBe(true);
    expect((req as any).profileId).toBe(PROFILE_A);

    const res = makeRes();
    const mockCreateJob = vi
      .spyOn(await import('../../db/jobs'), 'createJob')
      .mockResolvedValue(undefined as any);
    // A2 (2026-10-26): handler /upload nay probe file bằng ffprobe trước
    // khi tạo job — file giả của test này không tồn tại trên đĩa nên phải
    // stub kết quả probe hợp lệ. Test này chỉ chốt biên IDOR; cổng media
    // có test riêng ở upload-gate.test.ts.
    vi.spyOn(await import('../../pipeline/audioExtractor'), 'probeMediaInfo')
      .mockResolvedValue({ durationSeconds: 60, hasAudioStream: true });
    const runnerMock = vi.spyOn(await import('../../pipeline/runner'), 'runPipelineAsync');

    await uploadHandler(req, res);

    expect(statusOf(res)).toBe(202);
    expect(mockCreateJob).toHaveBeenCalledWith(expect.any(String), PROFILE_A);
    expect(runnerMock).toHaveBeenCalledWith(
      (req as any).file,
      'Valid Lesson Title',
      expect.any(String),
      PROFILE_A // Crucial: must be Profile A
    );
    expect(runnerMock).not.toHaveBeenCalledWith(
      expect.anything(),
      expect.anything(),
      expect.anything(),
      PROFILE_B
    );
  });

  it('Practice Delete Endpoint must verify ownership based on account-resolved profileId and ignore body guestId', async () => {
    installFakeDb(freshState());

    const practiceRoute = await import('../../routes/practice.route');
    const deleteHandler = lastHandler(practiceRoute.default, 'delete', '/:articleId');

    const req = {
      cookies: { auth_token: accountCookie() },
      headers: {},
      params: { articleId: 'article_123' },
      body: { guestId: PROFILE_B }, // Attack payload
    } as unknown as Request;

    expect(await attachIdentity(req)).toBe(true);
    expect((req as any).profileId).toBe(PROFILE_A);

    const res = makeRes();

    // Mock checkOwnership check
    const ownershipMock = vi
      .spyOn(await import('../../middleware/auth'), 'checkOwnership')
      .mockResolvedValue(false);

    await deleteHandler(req, res);

    // Verify ownership check was requested with ProfileA and not ProfileB
    expect(ownershipMock).toHaveBeenCalledWith('practice_articles', 'article_123', PROFILE_A);
    expect(ownershipMock).not.toHaveBeenCalledWith('practice_articles', 'article_123', PROFILE_B);
    expect(res.status).toHaveBeenCalledWith(403); // Forbidden because Profile A doesn't own it
  });

  it('WordChain Registration Endpoint must reject attempts to claim another existing profile without an account token (401 before any profile write)', async () => {
    const state = freshState();
    installFakeDb(state);

    const usersRoute = await import('../../routes/wordchain/users.route');
    const registerHandler = lastHandler(usersRoute.default, 'post', '/');

    // Request không token, cố chiếm Profile B (đang tồn tại) qua body id tự khai
    const req = {
      body: {
        id: PROFILE_B, // Attempt to hijack
        displayName: 'Hacker',
        avatar: '🐱',
      },
      cookies: {},
      headers: {},
    } as unknown as Request;

    const res = makeRes();

    await registerHandler(req, res);

    // Hợp đồng mức chặt: 401 UNAUTHENTICATED trước mọi validate/ghi hồ sơ
    expect(statusOf(res)).toBe(401);
    expect(bodyOf(res)).toEqual(UNAUTH_BODY);
    // Và tuyệt đối không có lệnh ghi nào chạm vào bảng profiles
    const writes = state.calls.filter((c) => /INSERT INTO profiles|UPDATE profiles/i.test(c.sql));
    expect(writes).toHaveLength(0);
  });

  it('Practice Attempts Endpoint must ignore profile_id/user_id in body and use account-resolved profileId', async () => {
    const state = freshState();
    installFakeDb(state);

    const practiceRoute = await import('../../routes/practice.route');
    const attemptsHandler = lastHandler(practiceRoute.default, 'post', '/:articleId/attempts');

    const req = {
      cookies: { auth_token: accountCookie() },
      headers: {},
      params: { articleId: 'article_abc' },
      body: {
        accuracy: 95.5,
        durationSeconds: 120,
        profile_id: PROFILE_B, // Attack payload
        profileId: PROFILE_B, // Attack payload
      },
    } as unknown as Request;

    expect(await attachIdentity(req)).toBe(true);
    expect((req as any).profileId).toBe(PROFILE_A);

    const res = makeRes();

    await attemptsHandler(req, res);

    // Verify DB insert received ProfileA, not ProfileB. 4 tham số cuối
    // (migration 018: wpm/total/correct/wrong words) là null vì body
    // không gửi — client cũ vẫn ghi được như trước Đợt 2.
    const insert = state.calls.find((c) => /INSERT INTO article_attempts/i.test(c.sql));
    expect(insert).toBeDefined();
    expect(insert!.params).toEqual([expect.any(String), PROFILE_A, 'article_abc', 95.5, 120, null, null, null, null, false]);

    expect(statusOf(res)).toBe(201);
    expect(bodyOf(res)).toEqual(expect.objectContaining({ profile_id: PROFILE_A }));
  });
});
