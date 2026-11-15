/**
 * Route-level tests cho POST /api/auth/google (đợt Đăng nhập
 * Google + Tên ngẫu nhiên 2026-10-27, GOOGLE-AUTH-DESIGN mục 2/4)
 * + ca đăng nhập mật khẩu vào tài khoản Google (password_hash
 * NULL) + unit test cho util tên ngẫu nhiên.
 *
 * Mẫu harness bám đúng auth-routes.test.ts: pool bị mock bằng
 * DB giả có trạng thái định tuyến theo SQL, handler trích từ
 * router stack (bỏ qua rate limiter). Khác biệt: module
 * auth/googleAuth bị mock bằng vi.mock để điều khiển
 * verifyGoogleIdToken / isGoogleAuthConfigured theo từng ca —
 * việc kiểm tra aud/iss/email_verified nằm ở tầng verify thật
 * và được khoá riêng trong google-auth.test.ts.
 */
import { describe, it, expect, vi, beforeAll, beforeEach } from 'vitest';
import { Request, Response } from 'express';
import { pool } from '../../db';
import { isGoogleAuthConfigured, verifyGoogleIdToken } from '../../auth/googleAuth';
import {
  generateRandomDisplayName,
  generateUniqueRandomDisplayName,
} from '../../auth/randomDisplayName';

// ─── Mock DB pool + email service + googleAuth ───────────────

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

vi.mock('../../auth/googleAuth', () => ({
  isGoogleAuthConfigured: vi.fn(),
  verifyGoogleIdToken: vi.fn(),
}));

// ─── Tiện ích req/res giả lập (như auth-routes.test.ts) ──────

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

function statusOf(res: Record<string, any>): number {
  const calls = res.status.mock.calls;
  return calls.length ? calls[calls.length - 1][0] : 200;
}

function bodyOf(res: Record<string, any>): any {
  const calls = res.json.mock.calls;
  return calls.length ? calls[calls.length - 1][0] : undefined;
}

// ─── Trích handler từ router stack ────────────────────────────

type Handler = (req: Request, res: Response) => Promise<void> | void;

function mustGetHandler(router: any, method: string, path: string): Handler {
  const layer = router.stack.find(
    (s: any) => s.route?.path === path && s.route?.methods?.[method]
  );
  const handler = layer?.route?.stack?.slice(-1)[0]?.handle as Handler | undefined;
  if (!handler) {
    throw new Error(`Không tìm thấy handler ${method.toUpperCase()} ${path} trong auth router`);
  }
  return handler;
}

// ─── DB giả ───────────────────────────────────────────────────

interface FakeAccount {
  id: string;
  email: string;
  password_hash: string | null;
  display_name: string;
  avatar: string | null;
  token_version?: number;
  /** accounts.email_verified_at (migration 049) — null = chưa xác thực. */
  email_verified_at?: Date | string | null;
  /** accounts.google_sub (migration 049) — neo danh tính Google. */
  google_sub?: string | null;
}

interface RecordedQuery {
  sql: string;
  params: any[];
}

interface FakeDbState {
  account: FakeAccount | null;
  calls: RecordedQuery[];
  /** Account do INSERT tạo ra (để kiểm chứng password_hash NULL + tên ngẫu nhiên). */
  insertedAccountParams: any[] | null;
}

const BEGIN_LIKE = /^\s*(BEGIN|COMMIT|ROLLBACK)\b/i;

function makeFakeQuery(state: FakeDbState) {
  return async (sqlRaw: string, params: any[] = []): Promise<{ rows: any[] }> => {
    const sql = String(sqlRaw).replace(/\s+/g, ' ').trim();
    state.calls.push({ sql, params });

    if (BEGIN_LIKE.test(sql)) return { rows: [] };

    // Kiểm tra trùng tên hiển thị: mặc định không trùng
    if (/FROM accounts/i.test(sql) && /WHERE display_name/i.test(sql)) {
      return { rows: [] };
    }

    if (/INSERT INTO accounts/i.test(sql)) {
      state.insertedAccountParams = params;
      const row = {
        id: 'acc-google-new',
        email: params[0],
        password_hash: params[1],
        display_name: params[2],
        avatar: '👤',
        token_version: 0,
        created_at: new Date(),
        // INSERT của nhánh Google đặt email_verified_at = now() trong
        // SQL và google_sub ở params[4] (XÁC THỰC EMAIL + AUTH-01).
        email_verified_at: new Date(),
        google_sub: params[4] ?? null,
      };
      state.account = { ...row };
      return { rows: [row] };
    }

    if (/INSERT INTO profiles/i.test(sql)) {
      return { rows: [{ id: 'profile-google-new' }] };
    }

    // SELECT profile theo account_id (nhánh claim khách của google-login)
    if (/FROM profiles/i.test(sql) && /WHERE account_id/i.test(sql)) {
      return {
        rows:
          state.account && params[0] === state.account.id
            ? [{ id: 'profile-existing' }]
            : [],
      };
    }

    // SELECT từ accounts theo email
    if (/FROM accounts/i.test(sql)) {
      const hit = state.account && params[0] === state.account.email;
      return {
        rows: hit
          ? [
              {
                id: state.account!.id,
                email: state.account!.email,
                password_hash: state.account!.password_hash,
                display_name: state.account!.display_name,
                avatar: state.account!.avatar,
                token_version: state.account!.token_version ?? 0,
                email_verified_at: state.account!.email_verified_at ?? null,
                google_sub: state.account!.google_sub ?? null,
              },
            ]
          : [],
      };
    }

    return { rows: [] };
  };
}

function installFakeDb(state: FakeDbState): void {
  const fakeQuery = makeFakeQuery(state);
  vi.mocked(pool.query).mockImplementation(fakeQuery as any);
  vi.mocked(pool.connect).mockResolvedValue({
    query: fakeQuery,
    release: vi.fn(),
  } as any);
}

// ─── Nạp handler ──────────────────────────────────────────────

let googleHandler: Handler;
let loginHandler: Handler;

beforeAll(async () => {
  const router = (await import('../../routes/auth.route')).default;
  googleHandler = mustGetHandler(router, 'post', '/google');
  loginHandler = mustGetHandler(router, 'post', '/login');
});

beforeEach(() => {
  vi.mocked(pool.query).mockReset();
  vi.mocked(pool.connect).mockReset();
  vi.mocked(isGoogleAuthConfigured).mockReset();
  vi.mocked(verifyGoogleIdToken).mockReset();
  // Mặc định: đã cấu hình + token hợp lệ cho email dưới đây
  vi.mocked(isGoogleAuthConfigured).mockReturnValue(true);
  vi.mocked(verifyGoogleIdToken).mockResolvedValue({
    email: 'google-user@example.com',
    googleSub: 'google-sub-123',
  });
});

// ═══════════════════════════════════════════════════════════════
// POST /api/auth/google
// ═══════════════════════════════════════════════════════════════

describe('Route: POST /api/auth/google', () => {
  it('chưa cấu hình GOOGLE_CLIENT_ID → 503 GOOGLE_AUTH_NOT_CONFIGURED', async () => {
    vi.mocked(isGoogleAuthConfigured).mockReturnValue(false);
    const state: FakeDbState = { account: null, calls: [], insertedAccountParams: null };
    installFakeDb(state);

    const res = makeRes();
    await googleHandler(makeReq({ body: { idToken: 'token-nao-do' } }), res);

    expect(statusOf(res)).toBe(503);
    expect(bodyOf(res).error.code).toBe('GOOGLE_AUTH_NOT_CONFIGURED');
    expect(verifyGoogleIdToken).not.toHaveBeenCalled();
  });

  it('thiếu idToken → 400 VALIDATION_ERROR', async () => {
    const state: FakeDbState = { account: null, calls: [], insertedAccountParams: null };
    installFakeDb(state);

    const res = makeRes();
    await googleHandler(makeReq({ body: {} }), res);

    expect(statusOf(res)).toBe(400);
    expect(bodyOf(res).error.code).toBe('VALIDATION_ERROR');
    expect(verifyGoogleIdToken).not.toHaveBeenCalled();
  });

  it('token sai/hết hạn (verify trả null) → 401 INVALID_GOOGLE_TOKEN', async () => {
    vi.mocked(verifyGoogleIdToken).mockResolvedValue(null);
    const state: FakeDbState = { account: null, calls: [], insertedAccountParams: null };
    installFakeDb(state);

    const res = makeRes();
    await googleHandler(makeReq({ body: { idToken: 'token-sai' } }), res);

    expect(statusOf(res)).toBe(401);
    expect(bodyOf(res).error.code).toBe('INVALID_GOOGLE_TOKEN');
    expect(state.insertedAccountParams).toBeNull();
  });

  it('email đã có tài khoản ĐÃ XÁC THỰC email → 200 + cookie + đúng account id, không tạo tài khoản mới, lưu google_sub lần đầu', async () => {
    // XÁC THỰC EMAIL + AUTH-01 (15/11): ca này trước đây là "đã có
    // tài khoản → 200" vô điều kiện; nay hợp đồng tách theo trạng
    // thái xác thực — tài khoản ĐÃ xác thực giữ nguyên hành vi tự
    // liên kết như cũ.
    const state: FakeDbState = {
      account: {
        id: 'acc-existing-1',
        email: 'google-user@example.com',
        password_hash: 'argon2-hash-da-co',
        display_name: 'Người Dùng Cũ',
        avatar: '👤',
        token_version: 0,
        email_verified_at: new Date('2026-10-01T00:00:00Z'),
        google_sub: null,
      },
      calls: [],
      insertedAccountParams: null,
    };
    installFakeDb(state);

    const res = makeRes();
    await googleHandler(makeReq({ body: { idToken: 'token-hop-le' } }), res);

    expect(statusOf(res)).toBe(200);
    expect(bodyOf(res)).toMatchObject({
      id: 'acc-existing-1',
      email: 'google-user@example.com',
      displayName: 'Người Dùng Cũ',
      emailVerified: true,
    });
    expect(res.cookie).toHaveBeenCalledWith('auth_token', expect.any(String), expect.any(Object));
    expect(state.insertedAccountParams).toBeNull();

    // google_sub đang NULL → có UPDATE lưu sub của Google lần đầu
    const subUpdate = state.calls.find(
      (c) => /UPDATE accounts/i.test(c.sql) && /google_sub/i.test(c.sql)
    );
    expect(subUpdate, 'kỳ vọng có UPDATE accounts lưu google_sub').toBeDefined();
    expect(subUpdate!.params).toContain('google-sub-123');
  });

  it('email đã có tài khoản CHƯA xác thực + CÓ mật khẩu → 403 GOOGLE_LINK_REQUIRES_PASSWORD và TUYỆT ĐỐI không cấp cookie phiên (vá AUTH-01)', async () => {
    const state: FakeDbState = {
      account: {
        id: 'acc-preclaimed-1',
        email: 'google-user@example.com',
        password_hash: 'argon2-hash-cua-ke-tan-cong',
        display_name: 'Tên Bị Đăng Ký Trước',
        avatar: '👤',
        token_version: 0,
        email_verified_at: null,
        google_sub: null,
      },
      calls: [],
      insertedAccountParams: null,
    };
    installFakeDb(state);

    const res = makeRes();
    await googleHandler(makeReq({ body: { idToken: 'token-hop-le' } }), res);

    expect(statusOf(res)).toBe(403);
    expect(bodyOf(res).error.code).toBe('GOOGLE_LINK_REQUIRES_PASSWORD');
    expect(bodyOf(res).error.message).toContain('chưa xác thực email');
    // Chốt an toàn của vá: không cookie phiên, không tạo tài khoản mới
    expect(res.cookie).not.toHaveBeenCalled();
    expect(state.insertedAccountParams).toBeNull();
  });

  it('email đã có tài khoản CHƯA xác thực + KHÔNG mật khẩu (tài khoản Google thuần) → 200 + cookie + được đánh dấu đã xác thực', async () => {
    const state: FakeDbState = {
      account: {
        id: 'acc-google-only-1',
        email: 'google-user@example.com',
        password_hash: null,
        display_name: 'Sunny4821',
        avatar: '👤',
        token_version: 0,
        email_verified_at: null,
        google_sub: 'google-sub-123',
      },
      calls: [],
      insertedAccountParams: null,
    };
    installFakeDb(state);

    const res = makeRes();
    await googleHandler(makeReq({ body: { idToken: 'token-hop-le' } }), res);

    expect(statusOf(res)).toBe(200);
    expect(bodyOf(res)).toMatchObject({ id: 'acc-google-only-1', emailVerified: true });
    expect(res.cookie).toHaveBeenCalledWith('auth_token', expect.any(String), expect.any(Object));

    // Có UPDATE đặt email_verified_at = now() cho tài khoản
    const verifyUpdate = state.calls.find(
      (c) => /UPDATE accounts/i.test(c.sql) && /email_verified_at\s*=\s*now\(\)/i.test(c.sql)
    );
    expect(verifyUpdate, 'kỳ vọng có UPDATE accounts đặt email_verified_at').toBeDefined();
  });

  it('email mới → 201, account tạo với password_hash NULL và display_name đúng mẫu tên ngẫu nhiên', async () => {
    const state: FakeDbState = { account: null, calls: [], insertedAccountParams: null };
    installFakeDb(state);

    const res = makeRes();
    await googleHandler(makeReq({ body: { idToken: 'token-hop-le' } }), res);

    expect(statusOf(res)).toBe(201);
    const body = bodyOf(res);
    expect(body.email).toBe('google-user@example.com');
    expect(body.displayName).toMatch(/^[A-Z][a-z]+\d{4}$/);
    expect(body.avatar).toBe('👤');
    expect(res.cookie).toHaveBeenCalledWith('auth_token', expect.any(String), expect.any(Object));

    // INSERT accounts: params = [email, passwordHash, displayName, avatar, googleSub]
    expect(state.insertedAccountParams).not.toBeNull();
    expect(state.insertedAccountParams![0]).toBe('google-user@example.com');
    expect(state.insertedAccountParams![1]).toBeNull(); // password_hash NULL — tài khoản Google
    expect(state.insertedAccountParams![2]).toBe(body.displayName);
    expect(state.insertedAccountParams![2]).toMatch(/^[A-Z][a-z]+\d{4}$/);
    // XÁC THỰC EMAIL + AUTH-01 (15/11): google_sub được lưu ngay khi tạo
    expect(state.insertedAccountParams![4]).toBe('google-sub-123');
    expect(body.emailVerified).toBe(true);

    // Profile liên kết cũng mang cùng tên ngẫu nhiên
    const profileInsert = state.calls.find((c) => /INSERT INTO profiles/i.test(c.sql));
    expect(profileInsert).toBeDefined();
    expect(profileInsert!.params[0]).toBe(body.displayName);
  });
});

// ═══════════════════════════════════════════════════════════════
// POST /api/auth/login vào tài khoản Google (password_hash NULL)
// ═══════════════════════════════════════════════════════════════

describe('Route: POST /api/auth/login — tài khoản Google chưa có mật khẩu', () => {
  it('password_hash NULL → 401 GOOGLE_ACCOUNT_NO_PASSWORD (không phải INVALID_CREDENTIALS)', async () => {
    const state: FakeDbState = {
      account: {
        id: 'acc-google-only',
        email: 'google-user@example.com',
        password_hash: null,
        display_name: 'Sunny4821',
        avatar: '👤',
        token_version: 0,
      },
      calls: [],
      insertedAccountParams: null,
    };
    installFakeDb(state);

    const res = makeRes();
    await loginHandler(
      makeReq({ body: { email: 'google-user@example.com', password: 'BatKyMatKhau123' } }),
      res
    );

    expect(statusOf(res)).toBe(401);
    expect(bodyOf(res).error.code).toBe('GOOGLE_ACCOUNT_NO_PASSWORD');
  });
});

// ═══════════════════════════════════════════════════════════════
// Util: randomDisplayName
// ═══════════════════════════════════════════════════════════════

describe('Util: generateRandomDisplayName', () => {
  it('200 lần sinh đều đúng mẫu /^[A-Z][a-z]+\\d{4}$/ và độ dài ≤ 20', () => {
    for (let i = 0; i < 200; i++) {
      const name = generateRandomDisplayName();
      expect(name).toMatch(/^[A-Z][a-z]+\d{4}$/);
      expect(name.length).toBeLessThanOrEqual(20);
    }
  });
});

describe('Util: generateUniqueRandomDisplayName', () => {
  it('exists trả true 2 lần đầu rồi false → trả ứng viên thứ 3', async () => {
    const seen: string[] = [];
    const exists = vi.fn(async (name: string) => {
      seen.push(name);
      return seen.length <= 2; // hai ứng viên đầu "đã trùng"
    });

    const result = await generateUniqueRandomDisplayName(exists);

    expect(exists).toHaveBeenCalledTimes(3);
    expect(result).toBe(seen[2]);
    expect(result).toMatch(/^[A-Z][a-z]+\d{4}$/);
  });

  it('exists luôn true → vẫn trả một tên đúng mẫu sau maxAttempts (tên không bắt buộc duy nhất)', async () => {
    const seen: string[] = [];
    const exists = vi.fn(async (name: string) => {
      seen.push(name);
      return true;
    });

    const result = await generateUniqueRandomDisplayName(exists, 5);

    expect(exists).toHaveBeenCalledTimes(5);
    expect(result).toBe(seen[seen.length - 1]);
    expect(result).toMatch(/^[A-Z][a-z]+\d{4}$/);
  });
});
