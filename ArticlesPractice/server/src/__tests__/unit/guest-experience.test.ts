/**
 * Test TRẢI NGHIỆM KHÁCH (đợt Guest Experience, 2026-10-26) — phía
 * SERVER. Hợp đồng chốt trong GUEST-EXPERIENCE-CHECKPOINT.md mục 0–4:
 *
 *  1. Danh tính khách ẩn danh: POST /api/guest/session không cookie
 *     → 201 + Set-Cookie guest_token + hồ sơ profiles MỚI is_guest
 *     =true, account_id NULL; gọi lại kèm cookie → 200 CÙNG hồ sơ.
 *     GET /api/guest/session không cookie → 401; cookie của hồ sơ
 *     khách LỊCH SỬ (is_guest=false) → KHÔNG resolve (401).
 *  2. Bài free: khách tạo bài lần 1 (POST /upload-url + /upload)
 *     → 202; lần 2 → 403 GUEST_FREE_ARTICLE_LIMIT (kể cả khi mới
 *     có job 'processing', chưa có bài — chống đúp-click). Hàng
 *     xóm: khách A đọc bài/job của khách B → 404; không danh tính
 *     → GET /api/practice 401.
 *  3. Claim: POST /api/guest/claim (phiên tài khoản) chuyển
 *     articles + progress + attempts + jobs đúng chủ, claimed_at
 *     được set; cookie khách cũ sau claim → 401 (không resolve
 *     lại); claim lần 2 → { claimed: false, articlesMoved: 0 }.
 *  4. Tự nhận khi đăng ký/đăng nhập: register/login kèm cookie
 *     khách → bài free tự về tài khoản (best-effort hook trong
 *     auth.route).
 *  5. Hồi quy cổng: wordchain leaderboard không cookie → vẫn 401.
 *
 * Harness theo dictionary-history.test.ts / article-progress
 * .test.ts: pool bị mock bằng DB giả CÓ TRẠNG THÁI định tuyến theo
 * nội dung SQL; middleware auth THẬT chạy trong chuỗi route qua
 * invokeRoute. Pipeline runner bị mock như
 * practice-idempotency-ratelimit.test.ts.
 */
import { describe, it, expect, vi, beforeAll, beforeEach } from 'vitest';
import { Request, Response } from 'express';
import { pool } from '../../db';
import { signToken } from '../../auth/jwt';
import { hashPassword } from '../../auth/passwordHasher';
import { runPipelineAsync } from '../../pipeline/runner';
import { runUrlPipeline } from '../../pipeline/urlRunner';

vi.mock('../../db', () => ({
  pool: {
    query: vi.fn(),
    connect: vi.fn(),
  },
}));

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
  getMinioClient: vi.fn(),
}));
vi.mock('../../pipeline/audioExtractor', () => ({
  probeMediaInfo: vi.fn(async () => ({ hasAudioStream: true, durationSeconds: 120 })),
}));

// ─── DB giả có trạng thái ───────────────────────────────────────

interface ProfileRow {
  id: string;
  display_name: string;
  avatar: string;
  rp: number;
  account_id: string | null;
  is_guest: boolean;
  claimed_at: string | null;
}

interface AccountRow {
  id: string;
  email: string;
  password_hash: string;
  display_name: string;
  avatar: string;
  token_version: number;
}

interface ArticleRow {
  id: string;
  profile_id: string | null;
  title: string;
  audio_url: string;
  created_at: Date;
}

interface JobRow {
  id: string;
  status: string;
  profile_id: string | null;
  article_id: string | null;
  error_message: string | null;
}

interface ProgressRow {
  profile_id: string;
  article_id: string;
  segment_index: number;
  completed_at: string | null;
}

interface AttemptRow {
  id: string;
  profile_id: string;
  article_id: string;
}

interface FakeState {
  profiles: Map<string, ProfileRow>;
  accounts: Map<string, AccountRow>;
  articles: Map<string, ArticleRow>;
  jobs: Map<string, JobRow>;
  progress: ProgressRow[];
  attempts: AttemptRow[];
  seq: number;
}

function freshState(): FakeState {
  return {
    profiles: new Map(),
    accounts: new Map(),
    articles: new Map(),
    jobs: new Map(),
    progress: [],
    attempts: [],
    seq: 0,
  };
}

let state: FakeState;
let seededPasswordHash = '';

function accountProfileOf(accountId: string): ProfileRow | undefined {
  return [...state.profiles.values()].find((p) => p.account_id === accountId);
}

function createFakeQuery() {
  return async (sqlRaw: string, params: unknown[] = []): Promise<{ rows: any[]; rowCount?: number }> => {
    const sql = String(sqlRaw);

    if (/^\s*(BEGIN|COMMIT|ROLLBACK)/i.test(sql)) return { rows: [] };
    if (/pg_advisory_xact_lock/i.test(sql)) return { rows: [] };
    if (/information_schema\.columns/i.test(sql)) return { rows: [{}] };

    // ── accounts ──
    if (/SELECT token_version FROM accounts/i.test(sql)) {
      const acc = state.accounts.get(params[0] as string);
      return { rows: acc ? [{ token_version: acc.token_version }] : [] };
    }
    if (/SELECT id FROM accounts WHERE email/i.test(sql)) {
      const acc = [...state.accounts.values()].find((a) => a.email === params[0]);
      return { rows: acc ? [{ id: acc.id }] : [] };
    }
    if (/FROM accounts WHERE email/i.test(sql)) {
      const acc = [...state.accounts.values()].find((a) => a.email === params[0]);
      return { rows: acc ? [acc] : [] };
    }
    if (/INSERT INTO accounts/i.test(sql)) {
      const [email, passwordHash, displayName, avatar] = params as [string, string, string, string];
      const id = `acc-new-${++state.seq}`;
      const row: AccountRow = {
        id, email, password_hash: passwordHash, display_name: displayName,
        avatar, token_version: 0,
      };
      state.accounts.set(id, row);
      return { rows: [{ ...row, created_at: new Date() }] };
    }

    // ── profiles: claim đánh dấu claimed_at ──
    if (/UPDATE profiles SET claimed_at/i.test(sql)) {
      const profile = state.profiles.get(params[0] as string);
      if (profile && profile.claimed_at === null) {
        profile.claimed_at = new Date().toISOString();
        return { rows: [{ id: profile.id }] };
      }
      return { rows: [] };
    }
    // ── profiles: resolve khách (chỉ is_guest + chưa claim) ──
    if (/FROM profiles WHERE id = \$1 AND is_guest/i.test(sql)) {
      const p = state.profiles.get(params[0] as string);
      return { rows: p && p.is_guest && p.claimed_at === null ? [{ id: p.id }] : [] };
    }
    if (/SELECT id FROM profiles WHERE account_id/i.test(sql)) {
      const p = accountProfileOf(params[0] as string);
      return { rows: p ? [{ id: p.id }] : [] };
    }
    if (/INSERT INTO profiles/i.test(sql)) {
      if (/is_guest/i.test(sql)) {
        // guestIdentity.createGuestProfile: params [id, name, avatar]
        const [id, displayName, avatar] = params as [string, string, string];
        state.profiles.set(id, {
          id, display_name: displayName, avatar, rp: 0,
          account_id: null, is_guest: true, claimed_at: null,
        });
        return { rows: [{ id }] };
      }
      // auth register: params [displayName, avatar, accountId], id do DB sinh
      const [displayName, avatar, accountId] = params as [string, string, string];
      const id = `profile-acc-${++state.seq}`;
      state.profiles.set(id, {
        id, display_name: displayName, avatar, rp: 0,
        account_id: accountId, is_guest: false, claimed_at: null,
      });
      return { rows: [{ id }] };
    }

    // ── cổng 1 bài free: đếm bài + job processing của khách ──
    if (/SELECT COUNT\(\*\)::int FROM practice_articles WHERE profile_id/i.test(sql) && /FROM jobs WHERE profile_id/i.test(sql)) {
      const profileId = params[0] as string;
      const articles = [...state.articles.values()].filter((a) => a.profile_id === profileId).length;
      const processing = [...state.jobs.values()].filter(
        (j) => j.profile_id === profileId && j.status === 'processing',
      ).length;
      return { rows: [{ used: articles + processing }] };
    }

    // ── claim: chuyển chủ ──
    if (/UPDATE practice_articles SET profile_id/i.test(sql)) {
      const [to, from] = params as [string, string];
      const moved: any[] = [];
      for (const a of state.articles.values()) {
        if (a.profile_id === from) { a.profile_id = to; moved.push({ id: a.id }); }
      }
      return { rows: moved };
    }
    if (/UPDATE article_progress SET profile_id/i.test(sql)) {
      const [to, from] = params as [string, string];
      for (const p of state.progress) if (p.profile_id === from) p.profile_id = to;
      return { rows: [] };
    }
    if (/UPDATE article_attempts SET profile_id/i.test(sql)) {
      const [to, from] = params as [string, string];
      for (const a of state.attempts) if (a.profile_id === from) a.profile_id = to;
      return { rows: [] };
    }
    if (/UPDATE jobs SET profile_id/i.test(sql)) {
      const [to, from] = params as [string, string];
      for (const j of state.jobs.values()) if (j.profile_id === from) j.profile_id = to;
      return { rows: [] };
    }

    // ── jobs ──
    if (/INSERT INTO jobs/i.test(sql)) {
      const [id, profileId] = params as [string, string | undefined];
      state.jobs.set(id, {
        id, status: 'processing', profile_id: profileId ?? null,
        article_id: null, error_message: null,
      });
      return { rows: [] };
    }
    if (/DELETE FROM jobs/i.test(sql)) {
      state.jobs.delete(params[0] as string);
      return { rows: [] };
    }
    if (/FROM jobs WHERE id/i.test(sql)) {
      const job = state.jobs.get(params[0] as string);
      if (!job) return { rows: [] };
      return {
        rows: [{
          status: job.status, article_id: job.article_id,
          error_message: job.error_message, profile_id: job.profile_id,
          stage: null, stage_index: null, stage_total: null,
          sub_done: null, sub_total: null, diagnostics: null,
        }],
      };
    }

    // ── practice_articles ──
    if (/SELECT id FROM practice_articles WHERE profile_id/i.test(sql)) {
      const rows = [...state.articles.values()]
        .filter((a) => a.profile_id === params[0])
        .sort((a, b) => a.created_at.getTime() - b.created_at.getTime());
      return { rows: rows.slice(0, 1).map((a) => ({ id: a.id })) };
    }
    if (/SELECT profile_id FROM practice_articles WHERE id/i.test(sql)) {
      const a = state.articles.get(params[0] as string);
      return { rows: a ? [{ profile_id: a.profile_id }] : [] };
    }
    if (/SELECT id, title, audio_url FROM practice_articles/i.test(sql)) {
      const a = state.articles.get(params[0] as string);
      return { rows: a ? [{ id: a.id, title: a.title, audio_url: a.audio_url }] : [] };
    }
    if (/SELECT id FROM practice_articles WHERE id/i.test(sql)) {
      const a = state.articles.get(params[0] as string);
      return { rows: a ? [{ id: a.id }] : [] };
    }
    if (/FROM practice_articles pa/i.test(sql)) {
      const rows = [...state.articles.values()]
        .filter((a) => a.profile_id === params[0])
        .map((a) => ({
          id: a.id, title: a.title,
          created_at: a.created_at, createdAt: a.created_at,
          segment_count: 3, segmentCount: 3,
          duration_seconds: 42, durationSeconds: 42,
        }));
      return { rows };
    }
    if (/FROM segments WHERE article_id/i.test(sql)) {
      const a = state.articles.get(params[0] as string);
      if (!a) return { rows: [] };
      return {
        rows: [{
          id: 'seg-1', start_time: 0, end_time: 5,
          text: 'Hello world.', translation: 'Xin chào.', audio_clip_url: null,
        }],
      };
    }

    // ── article_progress (summaries cho danh sách) ──
    if (/FROM article_progress/i.test(sql)) {
      const profileId = params[0] as string;
      const ids = (params[1] as string[]) ?? [];
      const rows = state.progress
        .filter((p) => p.profile_id === profileId && ids.includes(p.article_id))
        .map((p) => ({
          article_id: p.article_id, segment_index: p.segment_index,
          completed_at: p.completed_at,
        }));
      return { rows };
    }

    // Mọi truy vấn phụ khác (độ khó, settings, từ vựng…) → rỗng.
    return { rows: [] };
  };
}

// ─── Harness req/res (mẫu dictionary-history.test.ts) ───────────

function makeReq(overrides: Record<string, unknown> = {}): Request {
  return {
    body: {},
    cookies: {},
    headers: {},
    params: {},
    query: {},
    ip: '203.0.113.9',
    ...overrides,
  } as unknown as Request;
}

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

function statusOf(res: Record<string, any>): number {
  const calls = res.status.mock.calls;
  return calls.length ? calls[calls.length - 1][0] : 200;
}

function bodyOf(res: Record<string, any>): any {
  const calls = res.json.mock.calls;
  return calls.length ? calls[calls.length - 1][0] : undefined;
}

/** Cookie guest_token được set trên res (qua setGuestCookie) — lấy từ lần gọi res.cookie. */
function guestCookieOf(res: Record<string, any>): string | undefined {
  const call = (res.cookie as any).mock.calls.find((c: any[]) => c[0] === 'guest_token');
  return call?.[1] as string | undefined;
}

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
    let advanced = false;
    await layer.handle(req, res, () => { advanced = true; });
    if (!advanced) return;
  }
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

let guestRouter: any;
let practiceRouter: any;
let authRouter: any;
let leaderboardRouter: any;

beforeAll(async () => {
  seededPasswordHash = await hashPassword('MatKhau123!');
  guestRouter = (await import('../../routes/guest.route')).default;
  practiceRouter = (await import('../../routes/practice.route')).default;
  authRouter = (await import('../../routes/auth.route')).default;
  leaderboardRouter = (await import('../../routes/wordchain/leaderboard.route')).default;
});

beforeEach(() => {
  state = freshState();
  const fakeQuery = createFakeQuery();
  vi.mocked(pool.query).mockReset();
  vi.mocked(pool.query).mockImplementation(fakeQuery as any);
  vi.mocked(pool.connect).mockReset();
  vi.mocked(pool.connect).mockResolvedValue({ query: fakeQuery, release: vi.fn() } as any);
  vi.mocked(runPipelineAsync).mockReset().mockResolvedValue(undefined as any);
  vi.mocked(runUrlPipeline).mockReset().mockResolvedValue(undefined as any);
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(console, 'log').mockImplementation(() => {});
});

/** Cấp danh tính khách qua endpoint thật; trả { profileId, cookie }. */
async function issueGuest(): Promise<{ profileId: string; cookie: string }> {
  const res = makeRes();
  await invokeRoute(guestRouter, 'post', '/session', makeReq(), res);
  expect(statusOf(res)).toBe(201);
  const cookie = guestCookieOf(res);
  expect(cookie).toBeTruthy();
  return { profileId: bodyOf(res).profileId as string, cookie: cookie! };
}

function guestReq(cookie: string, overrides: Record<string, unknown> = {}): Request {
  return makeReq({ cookies: { guest_token: cookie }, ...overrides });
}

function seedArticle(profileId: string, id: string): void {
  state.articles.set(id, {
    id, profile_id: profileId, title: `Bài ${id}`,
    audio_url: 'dictation-app/x/full_audio.wav', created_at: new Date(),
  });
}

function seedAccountWithProfile(): { accountId: string; profileId: string; cookie: string } {
  const accountId = 'acc-claim-1';
  const profileId = 'profile-claim-1';
  state.accounts.set(accountId, {
    id: accountId, email: 'claim@example.com', password_hash: seededPasswordHash,
    display_name: 'Người Nhận', avatar: '👤', token_version: 0,
  });
  state.profiles.set(profileId, {
    id: profileId, display_name: 'Người Nhận', avatar: '👤', rp: 0,
    account_id: accountId, is_guest: false, claimed_at: null,
  });
  return {
    accountId, profileId,
    cookie: signToken({ accountId, email: 'claim@example.com', tv: 0 }),
  };
}

// ═══════════════════════════════════════════════════════════════

describe('POST/GET /api/guest/session — cấp + đọc danh tính khách', () => {
  it('không cookie → POST 201 + Set-Cookie guest_token + hồ sơ is_guest mới tinh', async () => {
    const res = makeRes();
    await invokeRoute(guestRouter, 'post', '/session', makeReq(), res);

    expect(statusOf(res)).toBe(201);
    const body = bodyOf(res);
    expect(typeof body.profileId).toBe('string');
    expect(body.hasArticle).toBe(false);
    expect(body.articleId).toBeNull();
    expect(guestCookieOf(res)).toBeTruthy();

    const profile = state.profiles.get(body.profileId);
    expect(profile).toBeDefined();
    expect(profile!.is_guest).toBe(true);
    expect(profile!.account_id).toBeNull();
    expect(profile!.claimed_at).toBeNull();
  });

  it('có cookie hợp lệ → POST 200 cùng một hồ sơ, không sinh hồ sơ mới', async () => {
    const { profileId, cookie } = await issueGuest();
    const sizeBefore = state.profiles.size;

    const res = makeRes();
    await invokeRoute(guestRouter, 'post', '/session', guestReq(cookie), res);

    expect(statusOf(res)).toBe(200);
    expect(bodyOf(res).profileId).toBe(profileId);
    expect(state.profiles.size).toBe(sizeBefore);
  });

  it('GET /session không cookie → 401 UNAUTHENTICATED; có cookie → 200 shape', async () => {
    const noCookie = makeRes();
    await invokeRoute(guestRouter, 'get', '/session', makeReq(), noCookie);
    expect(statusOf(noCookie)).toBe(401);
    expect(bodyOf(noCookie).error.code).toBe('UNAUTHENTICATED');

    const { profileId, cookie } = await issueGuest();
    const res = makeRes();
    await invokeRoute(guestRouter, 'get', '/session', guestReq(cookie), res);
    expect(statusOf(res)).toBe(200);
    expect(bodyOf(res)).toEqual({ profileId, hasArticle: false, articleId: null });
  });

  it('GET /session phản ánh bài free đã có (hasArticle + articleId)', async () => {
    const { profileId, cookie } = await issueGuest();
    seedArticle(profileId, 'article-free-1');

    const res = makeRes();
    await invokeRoute(guestRouter, 'get', '/session', guestReq(cookie), res);
    expect(bodyOf(res)).toEqual({ profileId, hasArticle: true, articleId: 'article-free-1' });
  });

  it('hồ sơ khách LỊCH SỬ (is_guest=false) KHÔNG được resolve bằng JWT khách', async () => {
    // Hồ sơ khách thời Word Chain mở khách: account_id NULL nhưng
    // is_guest=false — chủ đích không tái dùng (checkpoint mục 1).
    state.profiles.set('profile-legacy-guest', {
      id: 'profile-legacy-guest', display_name: 'Khách cũ', avatar: '👤', rp: 0,
      account_id: null, is_guest: false, claimed_at: null,
    });
    const forged = signToken({ profileId: 'profile-legacy-guest', isGuest: true });

    const res = makeRes();
    await invokeRoute(guestRouter, 'get', '/session', guestReq(forged), res);
    expect(statusOf(res)).toBe(401);
  });

  it('JWT tài khoản (không có isGuest) trong cookie khách → 401; JWT rác → 401', async () => {
    const accountJwt = signToken({ accountId: 'acc-x', email: 'x@example.com', tv: 0 });
    const res1 = makeRes();
    await invokeRoute(guestRouter, 'get', '/session', guestReq(accountJwt), res1);
    expect(statusOf(res1)).toBe(401);

    const res2 = makeRes();
    await invokeRoute(guestRouter, 'get', '/session', guestReq('token-rac'), res2);
    expect(statusOf(res2)).toBe(401);
  });
});

describe('Cổng 1 bài free + quyền sở hữu của khách', () => {
  const urlBody = { url: 'https://www.youtube.com/watch?v=abc123', title: 'Bài học mẫu' };

  it('tạo bài lần 1 qua /upload-url → 202 + job gắn hồ sơ khách; lần 2 (job còn processing) → 403 GUEST_FREE_ARTICLE_LIMIT', async () => {
    const { profileId, cookie } = await issueGuest();

    const first = makeRes();
    await invokeRoute(practiceRouter, 'post', '/upload-url', guestReq(cookie, { body: urlBody }), first);
    expect(statusOf(first)).toBe(202);
    const jobId = bodyOf(first).jobId as string;
    expect(state.jobs.get(jobId)?.profile_id).toBe(profileId);
    expect(runUrlPipeline).toHaveBeenCalledTimes(1);

    // Job đầu còn 'processing' (chưa có bài) — cú đúp-click/retry
    // vẫn phải bị cổng chặn, không lọt job thứ hai.
    const second = makeRes();
    await invokeRoute(practiceRouter, 'post', '/upload-url', guestReq(cookie, { body: urlBody }), second);
    expect(statusOf(second)).toBe(403);
    expect(bodyOf(second).error.code).toBe('GUEST_FREE_ARTICLE_LIMIT');
    expect(runUrlPipeline).toHaveBeenCalledTimes(1);
    expect(state.jobs.size).toBe(1);
  });

  it('đã có bài (job xong) → tạo tiếp vẫn 403, kể cả qua /upload', async () => {
    const { profileId, cookie } = await issueGuest();
    seedArticle(profileId, 'article-free-done');

    const viaUrl = makeRes();
    await invokeRoute(practiceRouter, 'post', '/upload-url', guestReq(cookie, { body: urlBody }), viaUrl);
    expect(statusOf(viaUrl)).toBe(403);
    expect(bodyOf(viaUrl).error.code).toBe('GUEST_FREE_ARTICLE_LIMIT');

    const uploadHandler = lastHandler(practiceRouter, 'post', '/upload');
    const viaUpload = makeRes();
    await uploadHandler(
      guestReq(cookie, {
        file: { originalname: 'a.mp3', path: '/tmp/guest-experience-test/a.mp3' },
        body: { title: 'Bài tải lên' },
        profileId,
        isGuestIdentity: true,
      }),
      viaUpload,
    );
    expect(statusOf(viaUpload)).toBe(403);
    expect(bodyOf(viaUpload).error.code).toBe('GUEST_FREE_ARTICLE_LIMIT');
    expect(runPipelineAsync).not.toHaveBeenCalled();
  });

  it('tạo bài lần 1 qua /upload (handler) → 202 và job gắn hồ sơ khách', async () => {
    const { profileId, cookie } = await issueGuest();
    const uploadHandler = lastHandler(practiceRouter, 'post', '/upload');

    const res = makeRes();
    await uploadHandler(
      guestReq(cookie, {
        file: { originalname: 'a.mp3', path: '/tmp/guest-experience-test/a.mp3' },
        body: { title: 'Bài tải lên' },
        profileId,
        isGuestIdentity: true,
      }),
      res,
    );

    expect(statusOf(res)).toBe(202);
    const jobId = bodyOf(res).jobId as string;
    expect(state.jobs.get(jobId)?.profile_id).toBe(profileId);
    expect(runPipelineAsync).toHaveBeenCalledTimes(1);
  });

  it('khách A đọc bài + job của khách B → 404; đọc của mình → qua cổng', async () => {
    const guestA = await issueGuest();
    const guestB = await issueGuest();
    seedArticle(guestB.profileId, 'article-of-b');
    state.jobs.set('job-of-b', {
      id: 'job-of-b', status: 'completed', profile_id: guestB.profileId,
      article_id: 'article-of-b', error_message: null,
    });

    const readArticle = makeRes();
    await invokeRoute(practiceRouter, 'get', '/:articleId',
      guestReq(guestA.cookie, { params: { articleId: 'article-of-b' } }), readArticle);
    expect(statusOf(readArticle)).toBe(404);
    expect(bodyOf(readArticle).error.code).toBe('ARTICLE_NOT_FOUND');

    const readJob = makeRes();
    await invokeRoute(practiceRouter, 'get', '/job/:jobId',
      guestReq(guestA.cookie, { params: { jobId: 'job-of-b' } }), readJob);
    expect(statusOf(readJob)).toBe(404);
    expect(bodyOf(readJob).error.code).toBe('JOB_NOT_FOUND');

    const ownJob = makeRes();
    await invokeRoute(practiceRouter, 'get', '/job/:jobId',
      guestReq(guestB.cookie, { params: { jobId: 'job-of-b' } }), ownJob);
    expect(statusOf(ownJob)).toBe(200);
    expect(bodyOf(ownJob).articleId).toBe('article-of-b');
  });

  it('không danh tính → GET /api/practice 401; có danh tính khách → 200 chỉ bài của mình', async () => {
    const anon = makeRes();
    await invokeRoute(practiceRouter, 'get', '/', makeReq(), anon);
    expect(statusOf(anon)).toBe(401);
    expect(bodyOf(anon).error.code).toBe('UNAUTHENTICATED');

    const guestA = await issueGuest();
    const guestB = await issueGuest();
    seedArticle(guestA.profileId, 'article-list-a');
    seedArticle(guestB.profileId, 'article-list-b');

    const res = makeRes();
    await invokeRoute(practiceRouter, 'get', '/', guestReq(guestA.cookie), res);
    expect(statusOf(res)).toBe(200);
    const rows = bodyOf(res) as any[];
    expect(rows.map((r) => r.id)).toEqual(['article-list-a']);
  });

  it('khách KHÔNG xoá được bài free (DELETE giữ authenticateProfile) → 401', async () => {
    const { profileId, cookie } = await issueGuest();
    seedArticle(profileId, 'article-no-delete');

    const res = makeRes();
    await invokeRoute(practiceRouter, 'delete', '/:articleId',
      guestReq(cookie, { params: { articleId: 'article-no-delete' } }), res);
    expect(statusOf(res)).toBe(401);
    expect(state.articles.has('article-no-delete')).toBe(true);
  });

  it('tài khoản tạo bài KHÔNG bị cổng khách chặn (2 job liên tiếp đều 202)', async () => {
    const acc = seedAccountWithProfile();
    const req = () => makeReq({
      cookies: { auth_token: acc.cookie },
      body: urlBody,
    });

    const first = makeRes();
    await invokeRoute(practiceRouter, 'post', '/upload-url', req(), first);
    const second = makeRes();
    await invokeRoute(practiceRouter, 'post', '/upload-url', req(), second);
    expect(statusOf(first)).toBe(202);
    expect(statusOf(second)).toBe(202);
    expect(runUrlPipeline).toHaveBeenCalledTimes(2);
  });
});

describe('POST /api/guest/claim + tự nhận khi đăng ký/đăng nhập', () => {
  function seedGuestData(guestProfileId: string): void {
    seedArticle(guestProfileId, 'article-claim-1');
    state.progress.push({ profile_id: guestProfileId, article_id: 'article-claim-1', segment_index: 2, completed_at: null });
    state.attempts.push({ id: 'attempt-claim-1', profile_id: guestProfileId, article_id: 'article-claim-1' });
    state.jobs.set('job-claim-1', {
      id: 'job-claim-1', status: 'completed', profile_id: guestProfileId,
      article_id: 'article-claim-1', error_message: null,
    });
  }

  it('claim chuyển articles + progress + attempts + jobs đúng chủ, set claimed_at, xoá cookie khách', async () => {
    const guest = await issueGuest();
    seedGuestData(guest.profileId);
    const acc = seedAccountWithProfile();

    const res = makeRes();
    await invokeRoute(guestRouter, 'post', '/claim',
      makeReq({ cookies: { auth_token: acc.cookie, guest_token: guest.cookie } }), res);

    expect(statusOf(res)).toBe(200);
    expect(bodyOf(res)).toEqual({ claimed: true, articlesMoved: 1 });
    expect(state.articles.get('article-claim-1')?.profile_id).toBe(acc.profileId);
    expect(state.progress[0].profile_id).toBe(acc.profileId);
    expect(state.attempts[0].profile_id).toBe(acc.profileId);
    expect(state.jobs.get('job-claim-1')?.profile_id).toBe(acc.profileId);
    expect(state.profiles.get(guest.profileId)?.claimed_at).not.toBeNull();
    const cleared = (res.clearCookie as any).mock.calls.find((c: any[]) => c[0] === 'guest_token');
    expect(cleared).toBeDefined();
  });

  it('sau claim, cookie khách cũ không resolve lại được (GET /session → 401) và claim lần 2 → claimed:false', async () => {
    const guest = await issueGuest();
    seedGuestData(guest.profileId);
    const acc = seedAccountWithProfile();
    const claimReq = () => makeReq({ cookies: { auth_token: acc.cookie, guest_token: guest.cookie } });

    const first = makeRes();
    await invokeRoute(guestRouter, 'post', '/claim', claimReq(), first);
    expect(bodyOf(first)).toEqual({ claimed: true, articlesMoved: 1 });

    const session = makeRes();
    await invokeRoute(guestRouter, 'get', '/session', guestReq(guest.cookie), session);
    expect(statusOf(session)).toBe(401);

    const second = makeRes();
    await invokeRoute(guestRouter, 'post', '/claim', claimReq(), second);
    expect(statusOf(second)).toBe(200);
    expect(bodyOf(second)).toEqual({ claimed: false, articlesMoved: 0 });
    // Không nhân đôi: bài vẫn thuộc tài khoản, đúng 1 bài.
    expect([...state.articles.values()].filter((a) => a.profile_id === acc.profileId)).toHaveLength(1);
  });

  it('claim khi không có danh tính khách → { claimed: false, articlesMoved: 0 }; không phiên tài khoản → 401', async () => {
    const acc = seedAccountWithProfile();

    const noGuest = makeRes();
    await invokeRoute(guestRouter, 'post', '/claim',
      makeReq({ cookies: { auth_token: acc.cookie } }), noGuest);
    expect(statusOf(noGuest)).toBe(200);
    expect(bodyOf(noGuest)).toEqual({ claimed: false, articlesMoved: 0 });

    const noAccount = makeRes();
    await invokeRoute(guestRouter, 'post', '/claim', makeReq(), noAccount);
    expect(statusOf(noAccount)).toBe(401);
  });

  it('register kèm cookie khách → bài free tự về tài khoản mới + cookie khách bị xoá', async () => {
    const guest = await issueGuest();
    seedGuestData(guest.profileId);

    const res = makeRes();
    await invokeRoute(authRouter, 'post', '/register', makeReq({
      cookies: { guest_token: guest.cookie },
      body: { email: 'new-user@example.com', password: 'MatKhau123!', displayName: 'Người Mới' },
    }), res);

    expect(statusOf(res)).toBe(201);
    // Đợt tên ngẫu nhiên 2026-10-27 (GOOGLE-AUTH-DESIGN): register
    // không còn nhận displayName từ client — hồ sơ tài khoản mới
    // mang tên SERVER sinh, nên định vị bằng account_id (hồ sơ
    // khách có account_id null) và kiểm mẫu tên ngẫu nhiên thay
    // cho tên client gửi 'Người Mới' như trước.
    const newProfile = [...state.profiles.values()].find((p) => p.account_id !== null);
    expect(newProfile).toBeDefined();
    expect(newProfile!.display_name).toMatch(/^[A-Z][a-z]+\d{4}$/);
    expect(state.articles.get('article-claim-1')?.profile_id).toBe(newProfile!.id);
    expect(state.profiles.get(guest.profileId)?.claimed_at).not.toBeNull();
    const cleared = (res.clearCookie as any).mock.calls.find((c: any[]) => c[0] === 'guest_token');
    expect(cleared).toBeDefined();
  });

  it('login kèm cookie khách → bài free tự về tài khoản', async () => {
    const guest = await issueGuest();
    seedGuestData(guest.profileId);
    const acc = seedAccountWithProfile();

    const res = makeRes();
    await invokeRoute(authRouter, 'post', '/login', makeReq({
      cookies: { guest_token: guest.cookie },
      body: { email: 'claim@example.com', password: 'MatKhau123!' },
    }), res);

    expect(statusOf(res)).toBe(200);
    expect(state.articles.get('article-claim-1')?.profile_id).toBe(acc.profileId);
    expect(state.profiles.get(guest.profileId)?.claimed_at).not.toBeNull();
  });

  it('register KHÔNG có cookie khách → 201 bình thường, không đụng dữ liệu khách nào', async () => {
    const res = makeRes();
    await invokeRoute(authRouter, 'post', '/register', makeReq({
      body: { email: 'solo@example.com', password: 'MatKhau123!', displayName: 'Người Lẻ' },
    }), res);
    expect(statusOf(res)).toBe(201);
    expect(state.articles.size).toBe(0);
  });
});

describe('Hồi quy cổng khách', () => {
  it('GET /wordchain/leaderboard không cookie → vẫn 401 (wordchain không mở cho khách đợt này)', async () => {
    const res = makeRes();
    await invokeRoute(leaderboardRouter, 'get', '/', makeReq(), res);
    expect(statusOf(res)).toBe(401);
    expect(bodyOf(res).error.code).toBe('UNAUTHENTICATED');
  });

  it('cookie khách KHÔNG mở được wordchain leaderboard (guest_token không phải phiên tài khoản)', async () => {
    const { cookie } = await issueGuest();
    const res = makeRes();
    await invokeRoute(leaderboardRouter, 'get', '/', guestReq(cookie), res);
    expect(statusOf(res)).toBe(401);
  });
});
