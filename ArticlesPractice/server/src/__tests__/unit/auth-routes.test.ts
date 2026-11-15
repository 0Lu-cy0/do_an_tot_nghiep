/**
 * Route-level tests cho Auth API — POST /register, POST /login, GET /me,
 * PATCH /me, POST /change-password, POST /forgot-password, POST /reset-password
 * (base path khi mount trong app: /api/auth).
 *
 * Mẫu harness (theo đúng idor.test.ts / auth-middleware.test.ts sẵn có):
 * - KHÔNG dùng supertest và KHÔNG cần DB thật: `pool` bị mock bằng vi.mock,
 *   bên dưới pool là một "DB giả" có trạng thái (stateful fake) định tuyến
 *   theo nội dung SQL — đủ để kiểm chứng vòng đời thật: đổi mật khẩu xong
 *   đăng nhập bằng mật khẩu mới, reset token dùng một lần, PATCH xong
 *   GET /me phản ánh giá trị mới.
 * - Handler được trích từ router stack (phần tử cuối của route — bỏ qua
 *   rate limiter đứng trước, giống idor.test.ts) và gọi trực tiếp với
 *   req/res giả lập. Với route có requireAuth (GET /me, PATCH /me,
 *   POST /change-password), middleware THẬT được ghép nối phía trước
 *   handler để kiểm chứng cả lớp bảo vệ phiên.
 * - passwordHasher / jwt / resetToken / validators chạy THẬT (Argon2id,
 *   HS256) — chỉ DB và emailService bị mock.
 *
 * Điều kiện chạy: `npm test` (vitest) — không cần PostgreSQL, không cần
 * biến môi trường. requireAuth hiện còn đối chiếu token version
 * (migration 016, auth/tokenVersion.ts): DB giả giữ token_version = 0 và
 * token test ký không kèm claim `tv` được hiểu là tv = 0 — khớp nhau.
 * Khối PATCH /me có chốt an toàn: nếu route chưa tồn tại trong cây code,
 * từng ca trong khối tự ctx.skip(); endpoint xuất hiện là test tự chạy.
 */
import { describe, it, expect, vi, beforeAll, beforeEach } from 'vitest';
import { Request, Response } from 'express';
import { pool } from '../../db';
import { signToken } from '../../auth/jwt';
import { hashPassword } from '../../auth/passwordHasher';
import { generateResetToken } from '../../auth/resetToken';
import { sendResetPasswordEmail } from '../../auth/emailService';
import { requireAuth } from '../../middleware/authMiddleware';

// ─── Mock DB pool + email service (theo mẫu idor.test.ts) ────

vi.mock('../../db', () => ({
  pool: {
    query: vi.fn(),
    connect: vi.fn(),
  },
}));

vi.mock('../../auth/emailService', () => ({
  sendResetPasswordEmail: vi.fn().mockResolvedValue(undefined),
  sendVerificationCodeEmail: vi.fn().mockResolvedValue(undefined),
}));

// ─── Tiện ích req/res giả lập ─────────────────────────────────

function makeReq(overrides: Record<string, unknown> = {}): Request {
  return {
    body: {},
    cookies: {},
    headers: {},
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

/** Status cuối cùng handler ghi (mặc định 200 khi chỉ gọi res.json). */
function statusOf(res: Record<string, any>): number {
  const calls = res.status.mock.calls;
  return calls.length ? calls[calls.length - 1][0] : 200;
}

/** Body JSON cuối cùng handler ghi. */
function bodyOf(res: Record<string, any>): any {
  const calls = res.json.mock.calls;
  return calls.length ? calls[calls.length - 1][0] : undefined;
}

// ─── Trích handler từ router stack (mẫu idor.test.ts) ────────

type Handler = (req: Request, res: Response) => Promise<void> | void;

function getHandler(router: any, method: string, path: string): Handler | undefined {
  const layer = router.stack.find(
    (s: any) => s.route?.path === path && s.route?.methods?.[method]
  );
  return layer?.route?.stack?.slice(-1)[0]?.handle as Handler | undefined;
}

function mustGetHandler(router: any, method: string, path: string): Handler {
  const handler = getHandler(router, method, path);
  if (!handler) {
    throw new Error(`Không tìm thấy handler ${method.toUpperCase()} ${path} trong auth router`);
  }
  return handler;
}

/** Chạy requireAuth THẬT trước handler — mô phỏng đúng chuỗi route. */
async function invokeProtected(handler: Handler, req: Request, res: Response): Promise<void> {
  let passed = false;
  await requireAuth(req, res, (() => {
    passed = true;
  }) as any);
  if (passed) {
    await handler(req, res);
  }
}

// ─── DB giả có trạng thái ─────────────────────────────────────

interface FakeAccount {
  id: string;
  email: string;
  password_hash: string;
  display_name: string;
  avatar: string | null;
  /** accounts.token_version (migration 016) — requireAuth đối chiếu với claim `tv` của JWT. */
  token_version?: number;
  /** accounts.email_verified_at (migration 049) — null = chưa xác thực email. */
  email_verified_at?: string | null;
}

interface RecordedQuery {
  sql: string;
  params: any[];
}

interface FakeDbState {
  account: FakeAccount;
  /** Mọi query đã chạy qua (pool.query + client.query) để kiểm chứng phụ. */
  calls: RecordedQuery[];
  /** Trạng thái token reset: hash kỳ vọng + còn dùng được hay đã claim. */
  reset: { hash: string; usable: boolean } | null;
}

function accountRow(a: FakeAccount): Record<string, unknown> {
  return {
    id: a.id,
    email: a.email,
    password_hash: a.password_hash,
    display_name: a.display_name,
    avatar: a.avatar,
    token_version: a.token_version ?? 0,
    email_verified_at: a.email_verified_at ?? null,
    created_at: new Date('2026-01-01T00:00:00Z'),
  };
}

const BEGIN_LIKE = /^\s*(BEGIN|COMMIT|ROLLBACK)\b/i;

/**
 * Bộ định tuyến SQL giả: nhận diện theo mẫu câu lệnh của auth.route.ts và
 * cập nhật state như DB thật (đổi hash, claim token, sửa hồ sơ). Áp được
 * cho cả pool.query lẫn client.query trong transaction.
 */
function makeFakeQuery(state: FakeDbState) {
  return async (sqlRaw: string, params: any[] = []): Promise<{ rows: any[] }> => {
    const sql = String(sqlRaw).replace(/\s+/g, ' ').trim();
    state.calls.push({ sql, params });

    if (BEGIN_LIKE.test(sql)) return { rows: [] };

    // Claim token reset (UPDATE ... SET used_at ... RETURNING account_id)
    if (/UPDATE password_reset_tokens/i.test(sql)) {
      if (state.reset && state.reset.usable && params[0] === state.reset.hash) {
        state.reset.usable = false; // dùng một lần: lần claim sau trả 0 row
        return { rows: [{ account_id: state.account.id }] };
      }
      return { rows: [] };
    }

    if (/INSERT INTO password_reset_tokens/i.test(sql)) return { rows: [] };

    // INSERT account khi đăng ký: params = [email, passwordHash, displayName]
    if (/INSERT INTO accounts/i.test(sql)) {
      return {
        rows: [
          {
            id: state.account.id,
            email: params[0],
            display_name: params[2],
            avatar: '👤',
            created_at: new Date(),
          },
        ],
      };
    }

    if (/INSERT INTO profiles/i.test(sql)) return { rows: [] };

    // Mọi UPDATE accounts: bóc giá trị theo vị trí $n cạnh tên cột nên
    // không phụ thuộc thứ tự params của bản cài đặt.
    if (/UPDATE accounts/i.test(sql)) {
      // bumpTokenVersion: SET token_version = token_version + 1 — tự tăng
      // trong state để RETURNING token_version và requireAuth khớp nhau.
      if (/token_version\s*=\s*token_version\s*\+\s*1/i.test(sql)) {
        state.account.token_version = (state.account.token_version ?? 0) + 1;
      }
      const grab = (col: string): { found: boolean; value?: any } => {
        const m = new RegExp(`${col}\\s*=\\s*\\$(\\d+)`, 'i').exec(sql);
        return m ? { found: true, value: params[Number(m[1]) - 1] } : { found: false };
      };
      const pw = grab('password_hash');
      if (pw.found) state.account.password_hash = pw.value;
      const dn = grab('display_name');
      if (dn.found) state.account.display_name = dn.value;
      const av = grab('avatar');
      if (av.found) state.account.avatar = av.value;
      return { rows: [accountRow(state.account)] };
    }

    // UPDATE profiles (đồng bộ hồ sơ game): không giữ state, chỉ ghi nhận
    // qua state.calls để ca test PATCH kiểm chứng.
    if (/UPDATE profiles/i.test(sql)) return { rows: [{ id: 'profile-1' }] };

    // SELECT kiểm tra trùng tên hiển thị (đợt tên ngẫu nhiên
    // 2026-10-27): mặc định trả 0 row = tên chưa ai dùng, để
    // generateUniqueRandomDisplayName nhận ứng viên đầu tiên.
    if (/FROM accounts/i.test(sql) && /WHERE display_name/i.test(sql)) {
      return { rows: [] };
    }

    // SELECT từ accounts: theo email (login/register/forgot) hoặc theo id
    if (/FROM accounts/i.test(sql)) {
      const byEmail = /WHERE email/i.test(sql);
      const hit = byEmail
        ? params[0] === state.account.email
        : params[0] === state.account.id;
      return { rows: hit ? [accountRow(state.account)] : [] };
    }

    return { rows: [] };
  };
}

/** Client transaction giả dùng chung bộ định tuyến với pool. */
function makeFakeClient(state: FakeDbState) {
  return {
    query: makeFakeQuery(state),
    release: vi.fn(),
  };
}

function installFakeDb(state: FakeDbState): void {
  const fakeQuery = makeFakeQuery(state);
  vi.mocked(pool.query).mockImplementation(fakeQuery as any);
  vi.mocked(pool.connect).mockResolvedValue(makeFakeClient(state) as any);
}

// ─── Nạp router + handler ─────────────────────────────────────

let registerHandler: Handler;
let loginHandler: Handler;
let meHandler: Handler;
let patchMeHandler: Handler | undefined;
let changePasswordHandler: Handler;
let forgotPasswordHandler: Handler;
let resetPasswordHandler: Handler;

beforeAll(async () => {
  const router = (await import('../../routes/auth.route')).default;
  registerHandler = mustGetHandler(router, 'post', '/register');
  loginHandler = mustGetHandler(router, 'post', '/login');
  meHandler = mustGetHandler(router, 'get', '/me');
  patchMeHandler = getHandler(router, 'patch', '/me'); // endpoint mới — có thể chưa có
  changePasswordHandler = mustGetHandler(router, 'post', '/change-password');
  forgotPasswordHandler = mustGetHandler(router, 'post', '/forgot-password');
  resetPasswordHandler = mustGetHandler(router, 'post', '/reset-password');
});

beforeEach(() => {
  vi.mocked(pool.query).mockReset();
  vi.mocked(pool.connect).mockReset();
  vi.mocked(sendResetPasswordEmail).mockClear();
});

const STRONG_PASSWORD = 'MatKhauManh123';

// ═══════════════════════════════════════════════════════════════
// POST /api/auth/register
// ═══════════════════════════════════════════════════════════════

describe('Route: POST /api/auth/register', () => {
  function freshState(): FakeDbState {
    return {
      account: {
        id: 'acc-register-1',
        email: 'nguoi-moi@example.com',
        password_hash: '',
        display_name: 'Người Mới',
        avatar: '👤',
      },
      calls: [],
      reset: null,
    };
  }

  it('đăng ký hợp lệ → 201 và đặt cookie phiên auth_token', async () => {
    // Email trong state khác email đăng ký → SELECT tồn tại trả 0 row
    const state = freshState();
    state.account.email = 'chua-co@example.com';
    installFakeDb(state);

    const res = makeRes();
    await registerHandler(
      makeReq({
        body: { email: 'nguoi-moi@example.com', password: STRONG_PASSWORD, displayName: 'Người Mới' },
      }),
      res
    );

    expect(statusOf(res)).toBe(201);
    const body = bodyOf(res);
    // Đợt tên ngẫu nhiên 2026-10-27 (GOOGLE-AUTH-DESIGN): tên do
    // SERVER sinh theo mẫu Từ + 4 chữ số — KHÁC tên client gửi.
    expect(body.email).toBe('nguoi-moi@example.com');
    expect(body.displayName).toMatch(/^[A-Z][a-z]+\d{4}$/);
    expect(body.displayName).not.toBe('Người Mới');
    expect(res.cookie).toHaveBeenCalledWith('auth_token', expect.any(String), expect.any(Object));
  });

  it('đăng ký hợp lệ → response có emailVerificationRequired: true + emailVerified: false và một mã xác thực được cấp vào DB (XÁC THỰC EMAIL + AUTH-01)', async () => {
    const state = freshState();
    state.account.email = 'chua-co@example.com';
    installFakeDb(state);

    const res = makeRes();
    await registerHandler(
      makeReq({
        body: { email: 'nguoi-moi@example.com', password: STRONG_PASSWORD, displayName: 'Người Mới' },
      }),
      res
    );

    expect(statusOf(res)).toBe(201);
    const body = bodyOf(res);
    expect(body.emailVerificationRequired).toBe(true);
    expect(body.emailVerified).toBe(false);
    // Có đúng một lượt cấp mã: INSERT vào email_verification_codes
    const codeInserts = state.calls.filter((c) => /INSERT INTO email_verification_codes/i.test(c.sql));
    expect(codeInserts).toHaveLength(1);
  });

  it('response đăng ký trả avatar mặc định 👤', async () => {
    const state = freshState();
    state.account.email = 'chua-co@example.com';
    installFakeDb(state);

    const res = makeRes();
    await registerHandler(
      makeReq({
        body: { email: 'nguoi-moi@example.com', password: STRONG_PASSWORD, displayName: 'Người Mới' },
      }),
      res
    );

    expect(statusOf(res)).toBe(201);
    expect(bodyOf(res).avatar).toBe('👤');
  });

  it('trùng email → 409 EMAIL_ALREADY_EXISTS', async () => {
    const state = freshState(); // account.email trùng email đăng ký
    installFakeDb(state);

    const res = makeRes();
    await registerHandler(
      makeReq({
        body: { email: 'nguoi-moi@example.com', password: STRONG_PASSWORD, displayName: 'Người Mới' },
      }),
      res
    );

    expect(statusOf(res)).toBe(409);
    expect(bodyOf(res).error.code).toBe('EMAIL_ALREADY_EXISTS');
  });

  it('mật khẩu yếu (dưới 8 ký tự) → 422 WEAK_PASSWORD, không chạm DB', async () => {
    // P2-14 (G8): lỗi mật khẩu thống nhất WEAK_PASSWORD ở mọi
    // endpoint — ca này trước đây khoá VALIDATION_ERROR (chính
    // là điểm lệch quy ước mà P2-14 chốt lại); các ca
    // reset/change-password trong file này đã khoá WEAK_PASSWORD.
    const res = makeRes();
    await registerHandler(
      makeReq({
        body: { email: 'nguoi-moi@example.com', password: 'ngan12', displayName: 'Người Mới' },
      }),
      res
    );

    expect(statusOf(res)).toBe(422);
    expect(bodyOf(res).error.code).toBe('WEAK_PASSWORD');
    expect(pool.connect).not.toHaveBeenCalled();
  });

  it('displayName rác (chứa HTML) vẫn → 201 và tên lưu là tên ngẫu nhiên hợp lệ', async () => {
    // LÝ DO ĐỔI CA NÀY (đợt tên ngẫu nhiên 2026-10-27 theo
    // GOOGLE-AUTH-DESIGN): client KHÔNG còn gửi tên khi đăng ký —
    // server bỏ qua displayName hoàn toàn và tự sinh tên, nên
    // displayName rác không còn là lỗi validate 422 nữa. Hàng
    // rào chống HTML trong tên vẫn sống ở PATCH /me (nơi user tự
    // đổi tên) — ca PATCH tương ứng trong file này vẫn khoá 422.
    const state = freshState();
    state.account.email = 'chua-co@example.com';
    installFakeDb(state);

    const res = makeRes();
    await registerHandler(
      makeReq({
        body: {
          email: 'nguoi-moi@example.com',
          password: STRONG_PASSWORD,
          displayName: '<script>alert(1)</script>',
        },
      }),
      res
    );

    expect(statusOf(res)).toBe(201);
    expect(bodyOf(res).displayName).toMatch(/^[A-Z][a-z]+\d{4}$/);
  });

  it('email sai định dạng → 422 VALIDATION_ERROR', async () => {
    const res = makeRes();
    await registerHandler(
      makeReq({
        body: { email: 'khong-phai-email', password: STRONG_PASSWORD, displayName: 'Người Mới' },
      }),
      res
    );

    expect(statusOf(res)).toBe(422);
    expect(bodyOf(res).error.code).toBe('VALIDATION_ERROR');
  });
});

// ═══════════════════════════════════════════════════════════════
// POST /api/auth/login
// ═══════════════════════════════════════════════════════════════

describe('Route: POST /api/auth/login', () => {
  let state: FakeDbState;

  beforeAll(async () => {
    state = {
      account: {
        id: 'acc-login-1',
        email: 'hoc-vien@example.com',
        password_hash: await hashPassword(STRONG_PASSWORD),
        display_name: 'Học Viên',
        avatar: '👤',
      },
      calls: [],
      reset: null,
    };
  });

  beforeEach(() => {
    installFakeDb(state);
  });

  it('đúng thông tin → 200 + đặt cookie phiên', async () => {
    const res = makeRes();
    await loginHandler(
      makeReq({ body: { email: 'hoc-vien@example.com', password: STRONG_PASSWORD } }),
      res
    );

    expect(statusOf(res)).toBe(200);
    expect(bodyOf(res)).toMatchObject({ id: 'acc-login-1', email: 'hoc-vien@example.com' });
    expect(res.cookie).toHaveBeenCalledWith('auth_token', expect.any(String), expect.any(Object));
  });

  it('response đăng nhập có avatar của tài khoản', async () => {
    const res = makeRes();
    await loginHandler(
      makeReq({ body: { email: 'hoc-vien@example.com', password: STRONG_PASSWORD } }),
      res
    );

    expect(statusOf(res)).toBe(200);
    expect(bodyOf(res).avatar).toBe('👤');
  });

  it('sai mật khẩu → 401 INVALID_CREDENTIALS', async () => {
    const res = makeRes();
    await loginHandler(
      makeReq({ body: { email: 'hoc-vien@example.com', password: 'SaiMatKhau999' } }),
      res
    );

    expect(statusOf(res)).toBe(401);
    expect(bodyOf(res).error.code).toBe('INVALID_CREDENTIALS');
  });

  it('email không tồn tại → 401 INVALID_CREDENTIALS', async () => {
    const res = makeRes();
    await loginHandler(
      makeReq({ body: { email: 'khong-ton-tai@example.com', password: STRONG_PASSWORD } }),
      res
    );

    expect(statusOf(res)).toBe(401);
    expect(bodyOf(res).error.code).toBe('INVALID_CREDENTIALS');
  });

  it('sai mật khẩu và email không tồn tại cho response GIỐNG HỆT nhau (chống lộ tồn tại email)', async () => {
    const resWrongPw = makeRes();
    await loginHandler(
      makeReq({ body: { email: 'hoc-vien@example.com', password: 'SaiMatKhau999' } }),
      resWrongPw
    );

    const resUnknown = makeRes();
    await loginHandler(
      makeReq({ body: { email: 'khong-ton-tai@example.com', password: STRONG_PASSWORD } }),
      resUnknown
    );

    expect(statusOf(resWrongPw)).toBe(statusOf(resUnknown));
    expect(bodyOf(resWrongPw)).toEqual(bodyOf(resUnknown));
  });
});

// ═══════════════════════════════════════════════════════════════
// GET /api/auth/me  (requireAuth + handler)
// ═══════════════════════════════════════════════════════════════

describe('Route: GET /api/auth/me', () => {
  let state: FakeDbState;

  beforeAll(async () => {
    state = {
      account: {
        id: 'acc-me-1',
        email: 'me@example.com',
        password_hash: await hashPassword(STRONG_PASSWORD),
        display_name: 'Người Dùng Me',
        avatar: '👤',
        // Tài khoản cũ — đã được grandfather đánh dấu xác thực
        // (migration 049) nên /me báo emailVerified: true.
        email_verified_at: '2026-01-01T00:00:00.000Z',
      },
      calls: [],
      reset: null,
    };
  });

  beforeEach(() => {
    installFakeDb(state);
  });

  function accountCookie(): string {
    return signToken({ accountId: state.account.id, email: state.account.email });
  }

  it('có cookie phiên tài khoản → 200 {id, email, displayName, avatar không null, emailVerified}', async () => {
    const req = makeReq({ cookies: { auth_token: accountCookie() } });
    const res = makeRes();
    await invokeProtected(meHandler, req, res);

    expect(statusOf(res)).toBe(200);
    const body = bodyOf(res);
    expect(body).toEqual({
      id: 'acc-me-1',
      email: 'me@example.com',
      displayName: 'Người Dùng Me',
      avatar: '👤',
      emailVerified: true,
    });
    expect(body.avatar).not.toBeNull();
  });

  it('không có cookie → 401 UNAUTHENTICATED và handler không chạy', async () => {
    const req = makeReq({ cookies: {} });
    const res = makeRes();
    await invokeProtected(meHandler, req, res);

    expect(statusOf(res)).toBe(401);
    expect(bodyOf(res).error.code).toBe('UNAUTHENTICATED');
    expect(pool.query).not.toHaveBeenCalled();
  });

  it('dùng guest token (hồ sơ khách) → 401 UNAUTHENTICATED', async () => {
    const guestToken = signToken({ profileId: 'guest-profile-1', isGuest: true });
    const req = makeReq({ cookies: { auth_token: guestToken } });
    const res = makeRes();
    await invokeProtected(meHandler, req, res);

    expect(statusOf(res)).toBe(401);
    expect(bodyOf(res).error.code).toBe('UNAUTHENTICATED');
  });

  it('cookie chứa token rác/hết hạn → 401 UNAUTHENTICATED', async () => {
    const req = makeReq({ cookies: { auth_token: 'token-khong-hop-le' } });
    const res = makeRes();
    await invokeProtected(meHandler, req, res);

    expect(statusOf(res)).toBe(401);
    expect(bodyOf(res).error.code).toBe('UNAUTHENTICATED');
  });
});

// ═══════════════════════════════════════════════════════════════
// PATCH /api/auth/me  (endpoint MỚI — đang thi công song song)
// Các ca tự ctx.skip() nếu route chưa tồn tại trong cây code.
// ═══════════════════════════════════════════════════════════════

describe('Route: PATCH /api/auth/me', () => {
  let state: FakeDbState;

  beforeAll(async () => {
    state = {
      account: {
        id: 'acc-patch-1',
        email: 'patch@example.com',
        password_hash: await hashPassword(STRONG_PASSWORD),
        display_name: 'Tên Cũ',
        avatar: '👤',
      },
      calls: [],
      reset: null,
    };
  });

  beforeEach(() => {
    state.account.display_name = 'Tên Cũ';
    state.account.avatar = '👤';
    state.calls = [];
    installFakeDb(state);
  });

  function authedReq(body: Record<string, unknown>): Request {
    return makeReq({
      body,
      cookies: {
        auth_token: signToken({ accountId: state.account.id, email: state.account.email }),
      },
    });
  }

  /** GET /me sau khi sửa — dùng để kiểm chứng giá trị mới được phản ánh. */
  async function fetchMe(): Promise<{ status: number; body: any }> {
    const req = makeReq({
      cookies: {
        auth_token: signToken({ accountId: state.account.id, email: state.account.email }),
      },
    });
    const res = makeRes();
    await invokeProtected(meHandler, req, res);
    return { status: statusOf(res), body: bodyOf(res) };
  }

  it('chưa đăng nhập → 401 UNAUTHENTICATED', async (ctx) => {
    if (!patchMeHandler) return ctx.skip();
    const res = makeRes();
    await invokeProtected(patchMeHandler, makeReq({ body: { displayName: 'Tên Mới' } }), res);

    expect(statusOf(res)).toBe(401);
    expect(bodyOf(res).error.code).toBe('UNAUTHENTICATED');
  });

  it('sửa displayName hợp lệ → 200, GET /me phản ánh tên mới và hồ sơ game liên kết được đồng bộ', async (ctx) => {
    if (!patchMeHandler) return ctx.skip();
    const res = makeRes();
    await invokeProtected(patchMeHandler, authedReq({ displayName: 'Tên Mới' }), res);

    expect(statusOf(res)).toBe(200);

    const me = await fetchMe();
    expect(me.status).toBe(200);
    expect(me.body.displayName).toBe('Tên Mới');

    // Đồng bộ sang profiles: phải có một UPDATE profiles mang tên mới
    const profileUpdate = state.calls.find(
      (c) => /UPDATE profiles/i.test(c.sql) && c.params.includes('Tên Mới')
    );
    expect(profileUpdate, 'kỳ vọng có UPDATE profiles với displayName mới').toBeDefined();
  });

  it('avatar ngoài whitelist (🚀) → 422', async (ctx) => {
    if (!patchMeHandler) return ctx.skip();
    const res = makeRes();
    await invokeProtected(patchMeHandler, authedReq({ avatar: '🚀' }), res);

    expect(statusOf(res)).toBe(422);
    expect(bodyOf(res).error.code).toBe('VALIDATION_ERROR');
  });

  it('body rỗng (không có trường nào để sửa) → 422', async (ctx) => {
    if (!patchMeHandler) return ctx.skip();
    const res = makeRes();
    await invokeProtected(patchMeHandler, authedReq({}), res);

    expect(statusOf(res)).toBe(422);
  });

  it('đặt avatar về mặc định 👤 → 200 và GET /me phản ánh', async (ctx) => {
    if (!patchMeHandler) return ctx.skip();
    state.account.avatar = '🐱'; // đang dùng avatar khác, sửa về mặc định

    const res = makeRes();
    await invokeProtected(patchMeHandler, authedReq({ avatar: '👤' }), res);

    expect(statusOf(res)).toBe(200);
    const me = await fetchMe();
    expect(me.body.avatar).toBe('👤');
  });

  it('displayName chứa ký tự HTML → 422', async (ctx) => {
    if (!patchMeHandler) return ctx.skip();
    const res = makeRes();
    await invokeProtected(
      patchMeHandler,
      authedReq({ displayName: '<img src=x onerror=alert(1)>' }),
      res
    );

    expect(statusOf(res)).toBe(422);
  });
});

// ═══════════════════════════════════════════════════════════════
// POST /api/auth/change-password  (requireAuth + handler)
// ═══════════════════════════════════════════════════════════════

describe('Route: POST /api/auth/change-password', () => {
  const OLD_PASSWORD = 'MatKhauCu123';
  const NEW_PASSWORD = 'MatKhauMoi456';
  let state: FakeDbState;

  beforeAll(async () => {
    state = {
      account: {
        id: 'acc-chpw-1',
        email: 'doi-mk@example.com',
        password_hash: await hashPassword(OLD_PASSWORD),
        display_name: 'Đổi MK',
        avatar: '👤',
      },
      calls: [],
      reset: null,
    };
  });

  beforeEach(async () => {
    // Đặt lại hash gốc để các ca độc lập với nhau
    state.account.password_hash = await hashPassword(OLD_PASSWORD);
    installFakeDb(state);
  });

  function authedReq(body: Record<string, unknown>): Request {
    return makeReq({
      body,
      cookies: {
        auth_token: signToken({ accountId: state.account.id, email: state.account.email }),
      },
    });
  }

  it('chưa đăng nhập → 401 UNAUTHENTICATED', async () => {
    const res = makeRes();
    await invokeProtected(
      changePasswordHandler,
      makeReq({ body: { currentPassword: OLD_PASSWORD, newPassword: NEW_PASSWORD } }),
      res
    );

    expect(statusOf(res)).toBe(401);
    expect(bodyOf(res).error.code).toBe('UNAUTHENTICATED');
  });

  it('sai mật khẩu hiện tại → 401 INVALID_CREDENTIALS (4xx) và mật khẩu không đổi', async () => {
    const hashBefore = state.account.password_hash;
    const res = makeRes();
    await invokeProtected(
      changePasswordHandler,
      authedReq({ currentPassword: 'KhongDung123', newPassword: NEW_PASSWORD }),
      res
    );

    expect(statusOf(res)).toBe(401);
    expect(bodyOf(res).error.code).toBe('INVALID_CREDENTIALS');
    expect(state.account.password_hash).toBe(hashBefore);
  });

  it('mật khẩu mới yếu → 422 WEAK_PASSWORD', async () => {
    const res = makeRes();
    await invokeProtected(
      changePasswordHandler,
      authedReq({ currentPassword: OLD_PASSWORD, newPassword: 'yeu' }),
      res
    );

    expect(statusOf(res)).toBe(422);
    expect(bodyOf(res).error.code).toBe('WEAK_PASSWORD');
  });

  it(
    'đổi đúng → 200; sau đó đăng nhập bằng mật khẩu MỚI được, mật khẩu CŨ bị từ chối',
    async () => {
      const resChange = makeRes();
      await invokeProtected(
        changePasswordHandler,
        authedReq({ currentPassword: OLD_PASSWORD, newPassword: NEW_PASSWORD }),
        resChange
      );
      expect(statusOf(resChange)).toBe(200);

      // Đăng nhập lại bằng mật khẩu mới — qua handler login THẬT + DB giả
      // đã mang hash mới do handler change-password ghi.
      const resLoginNew = makeRes();
      await loginHandler(
        makeReq({ body: { email: 'doi-mk@example.com', password: NEW_PASSWORD } }),
        resLoginNew
      );
      expect(statusOf(resLoginNew)).toBe(200);

      const resLoginOld = makeRes();
      await loginHandler(
        makeReq({ body: { email: 'doi-mk@example.com', password: OLD_PASSWORD } }),
        resLoginOld
      );
      expect(statusOf(resLoginOld)).toBe(401);
      expect(bodyOf(resLoginOld).error.code).toBe('INVALID_CREDENTIALS');
    },
    20_000
  );
});

// ═══════════════════════════════════════════════════════════════
// POST /api/auth/forgot-password
// ═══════════════════════════════════════════════════════════════

describe('Route: POST /api/auth/forgot-password', () => {
  let state: FakeDbState;

  beforeAll(async () => {
    state = {
      account: {
        id: 'acc-forgot-1',
        email: 'quen-mk@example.com',
        password_hash: await hashPassword(STRONG_PASSWORD),
        display_name: 'Quên MK',
        avatar: '👤',
      },
      calls: [],
      reset: null,
    };
  });

  beforeEach(() => {
    installFakeDb(state);
  });

  it('email tồn tại và email không tồn tại → status + body GIỐNG HỆT nhau (chống lộ)', async () => {
    const resKnown = makeRes();
    await forgotPasswordHandler(makeReq({ body: { email: 'quen-mk@example.com' } }), resKnown);

    const resUnknown = makeRes();
    await forgotPasswordHandler(
      makeReq({ body: { email: 'chua-tung-dang-ky@example.com' } }),
      resUnknown
    );

    expect(statusOf(resKnown)).toBe(200);
    expect(statusOf(resUnknown)).toBe(200);
    expect(bodyOf(resKnown)).toEqual(bodyOf(resUnknown));
    expect(bodyOf(resKnown)).toEqual({
      message: 'Nếu email của bạn đã được đăng ký, chúng tôi sẽ gửi hướng dẫn đặt lại mật khẩu.',
    });
  });

  it('chỉ gửi email reset khi email tồn tại (và có ghi token vào DB)', async () => {
    const resKnown = makeRes();
    await forgotPasswordHandler(makeReq({ body: { email: 'quen-mk@example.com' } }), resKnown);

    expect(sendResetPasswordEmail).toHaveBeenCalledTimes(1);
    expect(sendResetPasswordEmail).toHaveBeenCalledWith('quen-mk@example.com', expect.any(String));
    const tokenInsert = state.calls.find((c) => /INSERT INTO password_reset_tokens/i.test(c.sql));
    expect(tokenInsert).toBeDefined();

    vi.mocked(sendResetPasswordEmail).mockClear();
    state.calls = [];

    const resUnknown = makeRes();
    await forgotPasswordHandler(
      makeReq({ body: { email: 'chua-tung-dang-ky@example.com' } }),
      resUnknown
    );
    expect(sendResetPasswordEmail).not.toHaveBeenCalled();
  });
});

// ═══════════════════════════════════════════════════════════════
// POST /api/auth/reset-password
// ═══════════════════════════════════════════════════════════════

describe('Route: POST /api/auth/reset-password', () => {
  const OLD_PASSWORD = 'MatKhauTruoc123';
  const NEW_PASSWORD = 'MatKhauSauReset1';
  let state: FakeDbState;
  let rawToken: string;

  beforeAll(async () => {
    const gen = generateResetToken();
    rawToken = gen.raw;
    state = {
      account: {
        id: 'acc-reset-1',
        email: 'reset@example.com',
        password_hash: await hashPassword(OLD_PASSWORD),
        display_name: 'Reset MK',
        avatar: '👤',
      },
      calls: [],
      reset: { hash: gen.hashed, usable: true },
    };
  });

  beforeEach(async () => {
    // Token sống lại + mật khẩu về gốc để các ca độc lập
    state.reset = { hash: state.reset!.hash, usable: true };
    state.account.password_hash = await hashPassword(OLD_PASSWORD);
    installFakeDb(state);
  });

  it('thiếu token → 400 INVALID_OR_EXPIRED_TOKEN', async () => {
    const res = makeRes();
    await resetPasswordHandler(makeReq({ body: { newPassword: NEW_PASSWORD } }), res);

    expect(statusOf(res)).toBe(400);
    expect(bodyOf(res).error.code).toBe('INVALID_OR_EXPIRED_TOKEN');
  });

  it('token sai (không có trong DB / đã hết hạn) → 400 INVALID_OR_EXPIRED_TOKEN', async () => {
    const res = makeRes();
    await resetPasswordHandler(
      makeReq({ body: { token: 'token-sai-hoac-het-han', newPassword: NEW_PASSWORD } }),
      res
    );

    expect(statusOf(res)).toBe(400);
    expect(bodyOf(res).error.code).toBe('INVALID_OR_EXPIRED_TOKEN');
  });

  it('mật khẩu mới yếu → 422 WEAK_PASSWORD và token chưa bị tiêu thụ', async () => {
    const res = makeRes();
    await resetPasswordHandler(
      makeReq({ body: { token: rawToken, newPassword: 'yeu' } }),
      res
    );

    expect(statusOf(res)).toBe(422);
    expect(bodyOf(res).error.code).toBe('WEAK_PASSWORD');
    expect(state.reset!.usable).toBe(true);
  });

  it(
    'token đúng → 200, mật khẩu thật sự đổi (đăng nhập bằng mật khẩu mới được); dùng lại token lần hai → 400 (dùng một lần)',
    async () => {
      const resFirst = makeRes();
      await resetPasswordHandler(
        makeReq({ body: { token: rawToken, newPassword: NEW_PASSWORD } }),
        resFirst
      );
      expect(statusOf(resFirst)).toBe(200);

      // Mật khẩu đã đổi trong "DB": đăng nhập bằng mật khẩu mới phải qua
      const resLogin = makeRes();
      await loginHandler(
        makeReq({ body: { email: 'reset@example.com', password: NEW_PASSWORD } }),
        resLogin
      );
      expect(statusOf(resLogin)).toBe(200);

      // Cùng token dùng lần hai — claim trả 0 row vì đã used
      const resSecond = makeRes();
      await resetPasswordHandler(
        makeReq({ body: { token: rawToken, newPassword: 'MatKhauKhacNua1' } }),
        resSecond
      );
      expect(statusOf(resSecond)).toBe(400);
      expect(bodyOf(resSecond).error.code).toBe('INVALID_OR_EXPIRED_TOKEN');
    },
    20_000
  );

  it(
    'token đúng → UPDATE accounts đồng thời đánh dấu đã xác thực email (COALESCE email_verified_at) — đường thoát của nạn nhân AUTH-01',
    async () => {
      const res = makeRes();
      await resetPasswordHandler(
        makeReq({ body: { token: rawToken, newPassword: NEW_PASSWORD } }),
        res
      );
      expect(statusOf(res)).toBe(200);

      // XÁC THỰC EMAIL + AUTH-01 (15/11): câu UPDATE đổi mật khẩu
      // phải mang theo việc đánh dấu xác thực — nhận được thư reset
      // là bằng chứng sở hữu hộp thư.
      const accountUpdate = state.calls.find(
        (c) => /UPDATE accounts/i.test(c.sql) && /password_hash/i.test(c.sql)
      );
      expect(accountUpdate, 'kỳ vọng có UPDATE accounts đổi mật khẩu').toBeDefined();
      expect(accountUpdate!.sql).toMatch(/email_verified_at\s*=\s*COALESCE\(email_verified_at,\s*now\(\)\)/i);
    },
    20_000
  );
});
