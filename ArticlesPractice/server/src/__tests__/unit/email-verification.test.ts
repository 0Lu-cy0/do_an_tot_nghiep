/**
 * Test cho đợt XÁC THỰC EMAIL + AUTH-01 (15/11/2026):
 *
 *  1. Unit `auth/verificationCode.ts`: sinh mã 6 số + hash trói tài
 *     khoản; cấp mã huỷ mã cũ; kiểm mã đúng/sai (bộ đếm attempts,
 *     quá 5 lần vô hiệu kể cả khi nhập đúng), hết hạn, dùng lại mã
 *     đã dùng, chưa có mã; đúng mã → accounts.email_verified_at
 *     được đặt trong cùng transaction.
 *  2. Route POST /api/auth/verify-email: validate định dạng mã,
 *     map lỗi phân biệt của tầng mã sang mã lỗi API, thành công
 *     trả { emailVerified: true }.
 *  3. Route POST /api/auth/resend-verification: đã xác thực → 400
 *     ALREADY_VERIFIED; cooldown 60 giây → 429 RESEND_COOLDOWN kèm
 *     retryAfterSeconds; trần 5 mã/ngày → 429 RESEND_DAILY_LIMIT;
 *     hợp lệ → cấp mã mới + gọi sendVerificationCodeEmail.
 *
 * Mẫu harness bám auth-routes.test.ts: pool bị mock bằng DB giả có
 * trạng thái cho bảng email_verification_codes + accounts,
 * requireAuth THẬT ghép trước handler, emailService bị mock (mã
 * gửi đi được bắt qua mock để kiểm chứng).
 */
import { describe, it, expect, vi, beforeAll, beforeEach } from 'vitest';
import { Request, Response } from 'express';
import { pool } from '../../db';
import { signToken } from '../../auth/jwt';
import { sendVerificationCodeEmail } from '../../auth/emailService';
import { requireAuth } from '../../middleware/authMiddleware';
import {
  generateVerificationCode,
  hashVerificationCode,
  issueVerificationCode,
  verifyVerificationCode,
} from '../../auth/verificationCode';

// ─── Mock DB pool + email service ────────────────────────────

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

interface FakeCodeRow {
  id: string;
  account_id: string;
  code_hash: string;
  expires_at: Date;
  attempts: number;
  used_at: Date | null;
  created_at: Date;
}

interface FakeState {
  account: {
    id: string;
    email: string;
    email_verified_at: Date | null;
    token_version: number;
  };
  codes: FakeCodeRow[];
  nextCodeId: number;
}

const BEGIN_LIKE = /^\s*(BEGIN|COMMIT|ROLLBACK)\b/i;

function makeFakeQuery(state: FakeState) {
  return async (sqlRaw: string, params: any[] = []): Promise<{ rows: any[] }> => {
    const sql = String(sqlRaw).replace(/\s+/g, ' ').trim();

    if (BEGIN_LIKE.test(sql)) return { rows: [] };

    // requireAuth → getTokenVersion
    if (/SELECT token_version FROM accounts/i.test(sql)) {
      return params[0] === state.account.id
        ? { rows: [{ token_version: state.account.token_version }] }
        : { rows: [] };
    }

    // Cấp mã mới
    if (/INSERT INTO email_verification_codes/i.test(sql)) {
      const row: FakeCodeRow = {
        id: `code-${++state.nextCodeId}`,
        account_id: params[0],
        code_hash: params[1],
        expires_at: params[2],
        attempts: 0,
        used_at: null,
        created_at: new Date(),
      };
      state.codes.push(row);
      return { rows: [{ id: row.id }] };
    }

    // Huỷ mọi mã chưa dùng của tài khoản (khi cấp mã mới) — phải xét
    // TRƯỚC nhánh claim theo id vì cả hai cùng SET used_at.
    if (/UPDATE email_verification_codes/i.test(sql) && /WHERE account_id/i.test(sql)) {
      for (const row of state.codes) {
        if (row.account_id === params[0] && row.used_at === null) {
          row.used_at = new Date();
        }
      }
      return { rows: [] };
    }

    // Claim mã khi kiểm đúng (theo id, chỉ khi chưa dùng)
    if (/UPDATE email_verification_codes/i.test(sql) && /WHERE id/i.test(sql) && /used_at/i.test(sql)) {
      const row = state.codes.find((c) => c.id === params[0]);
      if (row && row.used_at === null) {
        row.used_at = new Date();
        return { rows: [{ id: row.id }] };
      }
      return { rows: [] };
    }

    // Tăng bộ đếm lần thử sai
    if (/UPDATE email_verification_codes/i.test(sql) && /attempts = attempts \+ 1/i.test(sql)) {
      const row = state.codes.find((c) => c.id === params[0]);
      if (!row) return { rows: [] };
      row.attempts += 1;
      return { rows: [{ attempts: row.attempts }] };
    }

    // Đếm mã đã cấp hôm nay (DB giả đếm mọi mã của tài khoản — các
    // ca test chỉ gieo mã "hôm nay" nên tương đương)
    if (/SELECT COUNT/i.test(sql) && /FROM email_verification_codes/i.test(sql)) {
      const count = state.codes.filter((c) => c.account_id === params[0]).length;
      return { rows: [{ count }] };
    }

    // Mã mới nhất của tài khoản
    if (/FROM email_verification_codes/i.test(sql)) {
      const mine = state.codes.filter((c) => c.account_id === params[0]);
      const latest = mine[mine.length - 1];
      return { rows: latest ? [{ ...latest }] : [] };
    }

    // Đặt mốc đã xác thực (transaction kiểm mã đúng)
    if (/UPDATE accounts/i.test(sql) && /email_verified_at/i.test(sql)) {
      if (params[0] === state.account.id) {
        state.account.email_verified_at = new Date();
      }
      return { rows: [{}] };
    }

    // Route resend đọc email + trạng thái xác thực theo id
    if (/FROM accounts/i.test(sql)) {
      return params[0] === state.account.id
        ? {
            rows: [
              {
                email: state.account.email,
                email_verified_at: state.account.email_verified_at,
              },
            ],
          }
        : { rows: [] };
    }

    return { rows: [] };
  };
}

function installFakeDb(state: FakeState): void {
  const fakeQuery = makeFakeQuery(state);
  vi.mocked(pool.query).mockImplementation(fakeQuery as any);
  vi.mocked(pool.connect).mockResolvedValue({
    query: fakeQuery,
    release: vi.fn(),
  } as any);
}

function freshState(): FakeState {
  return {
    account: {
      id: 'acc-verify-1',
      email: 'xac-thuc@example.com',
      email_verified_at: null,
      token_version: 0,
    },
    codes: [],
    nextCodeId: 0,
  };
}

// ─── Nạp handler ──────────────────────────────────────────────

let verifyEmailHandler: Handler;
let resendHandler: Handler;

beforeAll(async () => {
  const router = (await import('../../routes/auth.route')).default;
  verifyEmailHandler = mustGetHandler(router, 'post', '/verify-email');
  resendHandler = mustGetHandler(router, 'post', '/resend-verification');
});

beforeEach(() => {
  vi.mocked(pool.query).mockReset();
  vi.mocked(pool.connect).mockReset();
  vi.mocked(sendVerificationCodeEmail).mockClear();
});

// ═══════════════════════════════════════════════════════════════
// Unit: verificationCode
// ═══════════════════════════════════════════════════════════════

describe('Unit: verificationCode — sinh + hash mã', () => {
  it('generateVerificationCode: 200 lần đều đúng mẫu 6 chữ số', () => {
    for (let i = 0; i < 200; i++) {
      expect(generateVerificationCode()).toMatch(/^\d{6}$/);
    }
  });

  it('hashVerificationCode: SHA-256 hex 64 ký tự, trói theo tài khoản (khác tài khoản → khác hash)', () => {
    const h1 = hashVerificationCode('123456', 'acc-a');
    expect(h1).toMatch(/^[0-9a-f]{64}$/);
    expect(h1).not.toBe(hashVerificationCode('123456', 'acc-b'));
    expect(h1).not.toBe(hashVerificationCode('654321', 'acc-a'));
    expect(h1).toBe(hashVerificationCode('123456', 'acc-a'));
  });
});

describe('Unit: verificationCode — vòng đời mã', () => {
  let state: FakeState;

  beforeEach(() => {
    state = freshState();
    installFakeDb(state);
  });

  it('cấp mã → DB chỉ lưu hash (không lưu mã thô); kiểm đúng mã → ok + đặt email_verified_at + chốt used_at', async () => {
    const code = await issueVerificationCode(state.account.id);

    expect(code).toMatch(/^\d{6}$/);
    expect(state.codes).toHaveLength(1);
    expect(state.codes[0].code_hash).toBe(hashVerificationCode(code, state.account.id));
    expect(state.codes[0].code_hash).not.toBe(code);

    const result = await verifyVerificationCode(state.account.id, code);
    expect(result).toEqual({ ok: true });
    expect(state.account.email_verified_at).not.toBeNull();
    expect(state.codes[0].used_at).not.toBeNull();
  });

  it('chưa từng cấp mã → CODE_NOT_FOUND', async () => {
    const result = await verifyVerificationCode(state.account.id, '123456');
    expect(result).toEqual({ ok: false, code: 'CODE_NOT_FOUND' });
  });

  it('sai mã → CODE_INVALID và attempts tăng lên 1', async () => {
    const code = await issueVerificationCode(state.account.id);
    const wrong = code === '000000' ? '000001' : '000000';

    const result = await verifyVerificationCode(state.account.id, wrong);
    expect(result).toEqual({ ok: false, code: 'CODE_INVALID' });
    expect(state.codes[0].attempts).toBe(1);
    expect(state.account.email_verified_at).toBeNull();
  });

  it('sai 5 lần → lần 5 trả CODE_TOO_MANY_ATTEMPTS; sau đó nhập ĐÚNG mã cũng bị từ chối (mã đã vô hiệu)', async () => {
    const code = await issueVerificationCode(state.account.id);
    const wrong = code === '000000' ? '000001' : '000000';

    for (let i = 1; i <= 4; i++) {
      expect(await verifyVerificationCode(state.account.id, wrong)).toEqual({
        ok: false,
        code: 'CODE_INVALID',
      });
    }
    expect(await verifyVerificationCode(state.account.id, wrong)).toEqual({
      ok: false,
      code: 'CODE_TOO_MANY_ATTEMPTS',
    });
    expect(state.codes[0].attempts).toBe(5);

    expect(await verifyVerificationCode(state.account.id, code)).toEqual({
      ok: false,
      code: 'CODE_TOO_MANY_ATTEMPTS',
    });
    expect(state.account.email_verified_at).toBeNull();
  });

  it('mã hết hạn 10 phút → CODE_EXPIRED', async () => {
    const code = await issueVerificationCode(state.account.id);
    state.codes[0].expires_at = new Date(Date.now() - 1000);

    const result = await verifyVerificationCode(state.account.id, code);
    expect(result).toEqual({ ok: false, code: 'CODE_EXPIRED' });
  });

  it('dùng lại mã đã dùng thành công → CODE_NOT_FOUND', async () => {
    const code = await issueVerificationCode(state.account.id);
    expect(await verifyVerificationCode(state.account.id, code)).toEqual({ ok: true });

    const again = await verifyVerificationCode(state.account.id, code);
    expect(again).toEqual({ ok: false, code: 'CODE_NOT_FOUND' });
  });

  it('cấp mã mới → mã cũ bị huỷ (used_at được chốt); mã mới kiểm được', async () => {
    const first = await issueVerificationCode(state.account.id);
    const second = await issueVerificationCode(state.account.id);

    expect(state.codes).toHaveLength(2);
    expect(state.codes[0].used_at).not.toBeNull(); // mã cũ đã huỷ
    expect(state.codes[1].used_at).toBeNull();

    expect(await verifyVerificationCode(state.account.id, second)).toEqual({ ok: true });
    void first;
  });
});

// ═══════════════════════════════════════════════════════════════
// Route: POST /api/auth/verify-email
// ═══════════════════════════════════════════════════════════════

describe('Route: POST /api/auth/verify-email', () => {
  let state: FakeState;

  beforeEach(() => {
    state = freshState();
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
    await invokeProtected(verifyEmailHandler, makeReq({ body: { code: '123456' } }), res);

    expect(statusOf(res)).toBe(401);
    expect(bodyOf(res).error.code).toBe('UNAUTHENTICATED');
  });

  it('mã không phải 6 chữ số → 422 VALIDATION_ERROR', async () => {
    const res = makeRes();
    await invokeProtected(verifyEmailHandler, authedReq({ code: '12345' }), res);

    expect(statusOf(res)).toBe(422);
    expect(bodyOf(res).error.code).toBe('VALIDATION_ERROR');
  });

  it('sai mã → 400 CODE_INVALID kèm thông điệp tiếng Việt', async () => {
    const code = await issueVerificationCode(state.account.id);
    const wrong = code === '000000' ? '000001' : '000000';

    const res = makeRes();
    await invokeProtected(verifyEmailHandler, authedReq({ code: wrong }), res);

    expect(statusOf(res)).toBe(400);
    expect(bodyOf(res).error.code).toBe('CODE_INVALID');
    expect(bodyOf(res).error.message).toContain('không đúng');
  });

  it('đúng mã → 200 { emailVerified: true } và tài khoản được đánh dấu đã xác thực', async () => {
    const code = await issueVerificationCode(state.account.id);

    const res = makeRes();
    await invokeProtected(verifyEmailHandler, authedReq({ code }), res);

    expect(statusOf(res)).toBe(200);
    expect(bodyOf(res)).toEqual({ emailVerified: true });
    expect(state.account.email_verified_at).not.toBeNull();
  });
});

// ═══════════════════════════════════════════════════════════════
// Route: POST /api/auth/resend-verification
// ═══════════════════════════════════════════════════════════════

describe('Route: POST /api/auth/resend-verification', () => {
  let state: FakeState;

  beforeEach(() => {
    state = freshState();
    installFakeDb(state);
  });

  function authedReq(): Request {
    return makeReq({
      cookies: {
        auth_token: signToken({ accountId: state.account.id, email: state.account.email }),
      },
    });
  }

  it('tài khoản đã xác thực → 400 ALREADY_VERIFIED, không cấp mã mới', async () => {
    state.account.email_verified_at = new Date();

    const res = makeRes();
    await invokeProtected(resendHandler, authedReq(), res);

    expect(statusOf(res)).toBe(400);
    expect(bodyOf(res).error.code).toBe('ALREADY_VERIFIED');
    expect(state.codes).toHaveLength(0);
    expect(sendVerificationCodeEmail).not.toHaveBeenCalled();
  });

  it('mã gần nhất vừa cấp cách đây chưa đầy 60 giây → 429 RESEND_COOLDOWN kèm retryAfterSeconds', async () => {
    await issueVerificationCode(state.account.id); // created_at = bây giờ

    const res = makeRes();
    await invokeProtected(resendHandler, authedReq(), res);

    expect(statusOf(res)).toBe(429);
    expect(bodyOf(res).error.code).toBe('RESEND_COOLDOWN');
    const retry = bodyOf(res).error.retryAfterSeconds;
    expect(typeof retry).toBe('number');
    expect(retry).toBeGreaterThan(0);
    expect(retry).toBeLessThanOrEqual(60);
    expect(sendVerificationCodeEmail).not.toHaveBeenCalled();
  });

  it('đã qua cooldown → 200, cấp mã mới và gửi thư mã tới email của tài khoản', async () => {
    await issueVerificationCode(state.account.id);
    state.codes[0].created_at = new Date(Date.now() - 61_000);

    const res = makeRes();
    await invokeProtected(resendHandler, authedReq(), res);

    expect(statusOf(res)).toBe(200);
    expect(state.codes).toHaveLength(2);
    expect(sendVerificationCodeEmail).toHaveBeenCalledTimes(1);
    expect(sendVerificationCodeEmail).toHaveBeenCalledWith(
      'xac-thuc@example.com',
      expect.stringMatching(/^\d{6}$/)
    );
  });

  it('đã cấp 5 mã trong ngày → 429 RESEND_DAILY_LIMIT dù đã qua cooldown', async () => {
    for (let i = 0; i < 5; i++) {
      await issueVerificationCode(state.account.id);
    }
    // Mọi mã đều "cũ" hơn 60 giây để cooldown không che trần ngày
    for (const row of state.codes) {
      row.created_at = new Date(Date.now() - 120_000);
    }

    const res = makeRes();
    await invokeProtected(resendHandler, authedReq(), res);

    expect(statusOf(res)).toBe(429);
    expect(bodyOf(res).error.code).toBe('RESEND_DAILY_LIMIT');
    expect(sendVerificationCodeEmail).not.toHaveBeenCalled();
  });
});
