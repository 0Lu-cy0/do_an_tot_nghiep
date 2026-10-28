/**
 * Test kênh GÓP Ý (migration 040 + 042 + POST /api/feedback —
 * mục 3.6, chương trình "Sửa cả cụm trước 7/11", 2026-10-27;
 * mở cho khách ở Bong bóng trợ giúp GĐ0, 2026-10-28).
 *
 * Khoá hành vi:
 *  1. Chưa đăng nhập / khách → 201 và dòng lưu profile_id = NULL
 *     (không gắn tài khoản, không gắn hồ sơ khách; token khách
 *     isGuest cũng đi đường này vì optionalAuth không gắn
 *     accountId cho nó).
 *  2. Đã đăng nhập → 201 và dòng lưu ĐÚNG profile (resolve phía
 *     server từ accountId của phiên), page, message, contact_email.
 *     Tài khoản có phiên mà không có hồ sơ → 401 như cũ, không ghi.
 *  3. contact_email vắng → lưu NULL (trường tuỳ chọn).
 *  4. Message quá trần 2000 ký tự → 422, không ghi; message rỗng
 *     → 422; email liên hệ sai dạng → 422 (cả với khách).
 *  5. Validate thuần validateFeedbackInput: cắt/trim đúng, page
 *     vắng → '/', page quá 300 → lỗi.
 *
 * Harness theo article-progress.test.ts: pool bị mock bằng DB giả
 * có trạng thái; middleware optionalAuth THẬT chạy trước handler.
 */
import { describe, it, expect, vi, beforeAll, beforeEach } from 'vitest';
import { Request, Response } from 'express';
import { pool } from '../../db';
import { signToken } from '../../auth/jwt';
import {
  validateFeedbackInput,
  FEEDBACK_MESSAGE_MAX_LENGTH,
} from '../../services/feedback';

vi.mock('../../db', () => ({
  pool: {
    query: vi.fn(),
    connect: vi.fn(),
  },
}));

// ─── Hằng số ────────────────────────────────────────────────────

const ACC = 'acc-feedback-1';
const PROFILE = 'profile-feedback-1';

// ─── DB giả có trạng thái ───────────────────────────────────────

interface FeedbackRow {
  id: string;
  profile_id: string | null;
  page: string;
  contact_email: string | null;
  message: string;
}

let inserted: FeedbackRow[];

function createFakeQuery() {
  return async (sqlRaw: string, params: unknown[] = []): Promise<{ rows: any[] }> => {
    const sql = String(sqlRaw);

    // Service: resolve profile từ accountId của phiên
    if (/SELECT id FROM profiles WHERE account_id/i.test(sql)) {
      return { rows: params[0] === ACC ? [{ id: PROFILE }] : [] };
    }
    if (/INSERT INTO feedback/i.test(sql)) {
      const [id, profileId, page, contactEmail, message] = params as [
        string,
        string | null,
        string,
        string | null,
        string,
      ];
      const row: FeedbackRow = {
        id,
        profile_id: profileId,
        page,
        contact_email: contactEmail,
        message,
      };
      inserted.push(row);
      return { rows: [{ id, created_at: '2026-10-27T07:00:00.000Z' }] };
    }
    throw new Error(`SQL không ngờ trong test feedback: ${sql.slice(0, 80)}`);
  };
}

// ─── Harness req/res ────────────────────────────────────────────

function makeReq(overrides: Record<string, unknown> = {}): Request {
  return {
    body: {},
    cookies: {},
    headers: {},
    params: {},
    query: {},
    ip: '198.51.100.10',
    // express-rate-limit đọc req.app.get('trust proxy') khi sinh
    // khoá — cấp bản giả tối thiểu để validation của thư viện
    // không kêu thiếu app trong harness không-Express này.
    app: { get: () => false },
    ...overrides,
  } as unknown as Request;
}

function makeRes(): Response & Record<string, any> {
  return {
    status: vi.fn().mockReturnThis(),
    json: vi.fn().mockReturnThis(),
    send: vi.fn().mockReturnThis(),
    setHeader: vi.fn().mockReturnThis(),
    getHeader: vi.fn(),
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

async function invokeRoute(router: any, method: string, path: string, req: Request, res: Response): Promise<void> {
  const layer = router.stack.find((s: any) => s.route?.path === path && s.route?.methods?.[method]);
  if (!layer) throw new Error(`Không tìm thấy route ${method.toUpperCase()} ${path}`);
  for (const entry of layer.route.stack) {
    let advanced = false;
    await entry.handle(req, res, () => {
      advanced = true;
    });
    if (!advanced) return;
  }
}

let ipCounter = 10;
function authReq(body: Record<string, unknown>): Request {
  ipCounter += 1;
  return makeReq({
    cookies: { auth_token: signToken({ accountId: ACC, email: 'feedback@example.com', tv: 0 }) },
    ip: `198.51.100.${ipCounter}`,
    body,
  });
}

let feedbackRouter: any;

beforeAll(async () => {
  feedbackRouter = (await import('../../routes/feedback.route')).default;
});

beforeEach(() => {
  inserted = [];
  const fakeQuery = createFakeQuery();
  vi.mocked(pool.query).mockReset();
  vi.mocked(pool.query).mockImplementation(fakeQuery as any);
});

async function postFeedback(req: Request) {
  const res = makeRes();
  await invokeRoute(feedbackRouter, 'post', '/', req, res);
  return res;
}

// ═══════════════════════════════════════════════════════════════

describe('POST /api/feedback', () => {
  it('chưa đăng nhập (không cookie) → 201 và ghi profile_id NULL', async () => {
    const res = await postFeedback(makeReq({ body: { message: 'Trang chậm quá', page: '/stats' } }));
    expect(statusOf(res)).toBe(201);
    expect(bodyOf(res)?.id).toBeTruthy();
    expect(inserted).toHaveLength(1);
    expect(inserted[0]).toMatchObject({
      profile_id: null,
      page: '/stats',
      message: 'Trang chậm quá',
      contact_email: null,
    });
  });

  it('token khách (isGuest) → 201 như khách ẩn danh, profile_id NULL (không gắn hồ sơ khách)', async () => {
    const res = await postFeedback(
      makeReq({
        cookies: { auth_token: signToken({ profileId: 'guest-profile-1', isGuest: true }) },
        body: { message: 'Góp ý từ khách', page: '/' },
      }),
    );
    expect(statusOf(res)).toBe(201);
    expect(inserted).toHaveLength(1);
    expect(inserted[0].profile_id).toBeNull();
  });

  it('khách gửi message rỗng → 422, không ghi', async () => {
    const res = await postFeedback(makeReq({ body: { message: '   ', page: '/' } }));
    expect(statusOf(res)).toBe(422);
    expect(bodyOf(res)?.error?.code).toBe('VALIDATION_ERROR');
    expect(inserted).toHaveLength(0);
  });

  it('tài khoản có phiên nhưng không có hồ sơ → 401 như cũ, không ghi', async () => {
    ipCounter += 1;
    const res = await postFeedback(
      makeReq({
        cookies: {
          auth_token: signToken({ accountId: 'acc-feedback-unknown', email: 'unknown@example.com', tv: 0 }),
        },
        ip: `198.51.100.${ipCounter}`,
        body: { message: 'Góp ý không có hồ sơ', page: '/' },
      }),
    );
    expect(statusOf(res)).toBe(401);
    expect(bodyOf(res)?.error?.code).toBe('UNAUTHENTICATED');
    expect(inserted).toHaveLength(0);
  });

  it('đã đăng nhập → 201, lưu đúng profile/page/message/email liên hệ', async () => {
    const res = await postFeedback(
      authReq({
        message: '  Trang Thống kê tải hơi chậm  ',
        page: '/stats',
        contactEmail: 'ban@example.com',
      }),
    );
    expect(statusOf(res)).toBe(201);
    expect(bodyOf(res)?.id).toBeTruthy();
    expect(inserted).toHaveLength(1);
    expect(inserted[0]).toMatchObject({
      profile_id: PROFILE,
      page: '/stats',
      message: 'Trang Thống kê tải hơi chậm',
      contact_email: 'ban@example.com',
    });
  });

  it('không để email liên hệ → lưu NULL', async () => {
    const res = await postFeedback(authReq({ message: 'Mọi thứ ổn', page: '/' }));
    expect(statusOf(res)).toBe(201);
    expect(inserted).toHaveLength(1);
    expect(inserted[0].contact_email).toBeNull();
  });

  it('message quá trần 2000 ký tự → 422, không ghi', async () => {
    const res = await postFeedback(
      authReq({ message: 'a'.repeat(FEEDBACK_MESSAGE_MAX_LENGTH + 1), page: '/' }),
    );
    expect(statusOf(res)).toBe(422);
    expect(bodyOf(res)?.error?.code).toBe('VALIDATION_ERROR');
    expect(inserted).toHaveLength(0);
  });

  it('message rỗng → 422; email liên hệ sai dạng → 422', async () => {
    const empty = await postFeedback(authReq({ message: '   ', page: '/' }));
    expect(statusOf(empty)).toBe(422);

    const badEmail = await postFeedback(
      authReq({ message: 'Nội dung ổn', page: '/', contactEmail: 'khong-phai-email' }),
    );
    expect(statusOf(badEmail)).toBe(422);
    expect(inserted).toHaveLength(0);
  });
});

describe('validateFeedbackInput — validate thuần', () => {
  it('page vắng → mặc định "/"', () => {
    const result = validateFeedbackInput({ message: 'Xin chào' });
    expect(result.valid).toBe(true);
    if (result.valid) {
      expect(result.input.page).toBe('/');
      expect(result.input.contactEmail).toBeNull();
    }
  });

  it('page quá 300 ký tự → không hợp lệ', () => {
    const result = validateFeedbackInput({ message: 'Ok', page: `/${'a'.repeat(300)}` });
    expect(result.valid).toBe(false);
  });

  it('message đúng trần 2000 ký tự → hợp lệ', () => {
    const result = validateFeedbackInput({
      message: 'a'.repeat(FEEDBACK_MESSAGE_MAX_LENGTH),
      page: '/learn',
    });
    expect(result.valid).toBe(true);
  });
});
