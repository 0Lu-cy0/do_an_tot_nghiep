/**
 * Service góp ý (mục 3.6 — chương trình "Sửa cả cụm trước 7/11";
 * mở cho khách ở Bong bóng trợ giúp GĐ0, HELP-BUBBLE-DESIGN mục 4).
 *
 * Kênh góp ý TỐI THIỂU: POST /api/feedback (route qua optionalAuth)
 * ghi một dòng vào bảng feedback (migration 040 + 042). Danh tính
 * lấy từ PHIÊN phía server: route truyền accountId đã xác thực
 * (hoặc null cho khách), service resolve sang profile_id — client
 * không gửi/không chọn được danh tính. Khách chưa đăng nhập ghi
 * với profile_id = NULL: không gắn tài khoản, KHÔNG gắn hồ sơ
 * khách. Mỗi góp ý kèm trang FE đang mở (page do FE gửi lên từ
 * window.location.pathname) và thời điểm (created_at mặc định của
 * bảng); email liên hệ TUỲ CHỌN để chủ dự án phản hồi.
 *
 * Không có đường đọc trong đợt này (không trang quản trị, không
 * vai trò mới — thiết kế 3.6): đọc lại bằng truy vấn DB trực tiếp.
 *
 * Kết quả theo tiền lệ services/vocab.ts: { status, body }, lỗi
 * dạng { error: { code, message } }.
 */

import { randomUUID as uuidv4 } from 'node:crypto';
import { pool } from '../db';

export interface FeedbackServiceResult {
  status: number;
  body: any;
}

export function errorResult(status: number, code: string, message: string): FeedbackServiceResult {
  return { status, body: { error: { code, message } } };
}

/** Trần độ dài — cùng tinh thần các endpoint ghi khác (validate
 *  phía service là trọng tài; DB không chứa dữ liệu chưa qua cửa này). */
export const FEEDBACK_MESSAGE_MAX_LENGTH = 2000;
export const FEEDBACK_PAGE_MAX_LENGTH = 300;
export const FEEDBACK_CONTACT_EMAIL_MAX_LENGTH = 254;

const CONTACT_EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export interface FeedbackInput {
  message: string;
  page: string;
  contactEmail: string | null;
}

type FeedbackValidationResult =
  | { valid: true; input: FeedbackInput }
  | { valid: false; error: string };

/** Validate thuần thân POST /api/feedback — chỉ nhận các trường đã biết. */
export function validateFeedbackInput(body: unknown): FeedbackValidationResult {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return { valid: false, error: 'Dữ liệu góp ý không hợp lệ' };
  }
  const b = body as Record<string, unknown>;

  if (typeof b.message !== 'string') {
    return { valid: false, error: 'Nội dung góp ý là bắt buộc' };
  }
  const message = b.message.trim();
  if (message.length === 0) {
    return { valid: false, error: 'Nội dung góp ý không được để trống' };
  }
  if (message.length > FEEDBACK_MESSAGE_MAX_LENGTH) {
    return {
      valid: false,
      error: `Nội dung góp ý tối đa ${FEEDBACK_MESSAGE_MAX_LENGTH} ký tự`,
    };
  }

  // page: FE luôn gửi pathname hiện tại; vắng → coi như trang chủ
  // '/' (góp ý vẫn có giá trị), nhưng nếu có gửi thì phải là chuỗi
  // trong trần — không để client nhồi dữ liệu rác vào cột này.
  let page = '/';
  if (b.page !== undefined && b.page !== null) {
    if (typeof b.page !== 'string' || b.page.trim().length === 0) {
      return { valid: false, error: 'Trang gửi góp ý không hợp lệ' };
    }
    if (b.page.trim().length > FEEDBACK_PAGE_MAX_LENGTH) {
      return {
        valid: false,
        error: `Trang gửi góp ý tối đa ${FEEDBACK_PAGE_MAX_LENGTH} ký tự`,
      };
    }
    page = b.page.trim();
  }

  // contact_email TUỲ CHỌN: vắng/rỗng → NULL; có giá trị thì phải
  // đúng dạng email cơ bản và trong trần ký tự.
  let contactEmail: string | null = null;
  if (b.contactEmail !== undefined && b.contactEmail !== null) {
    if (typeof b.contactEmail !== 'string') {
      return { valid: false, error: 'Email liên hệ không hợp lệ' };
    }
    const trimmed = b.contactEmail.trim();
    if (trimmed.length > 0) {
      if (trimmed.length > FEEDBACK_CONTACT_EMAIL_MAX_LENGTH || !CONTACT_EMAIL_PATTERN.test(trimmed)) {
        return { valid: false, error: 'Email liên hệ không hợp lệ' };
      }
      contactEmail = trimmed;
    }
  }

  return { valid: true, input: { message, page, contactEmail } };
}

/**
 * Ghi một góp ý. Có accountId (từ optionalAuth) → giữ hành vi cũ:
 * resolve profile phía server; tài khoản không có hồ sơ → 401
 * (phiên không gắn được danh tính thì không ghi danh tính giả).
 * Không accountId (khách) → INSERT với profile_id = NULL
 * (migration 042 đã nới NOT NULL cho đúng ca này).
 */
export async function createFeedback(
  accountId: string | null,
  body: unknown,
): Promise<FeedbackServiceResult> {
  const validated = validateFeedbackInput(body);
  if (!validated.valid) {
    return errorResult(422, 'VALIDATION_ERROR', validated.error);
  }

  try {
    let profileId: string | null = null;
    if (accountId) {
      const profileRes = await pool.query('SELECT id FROM profiles WHERE account_id = $1', [accountId]);
      if (profileRes.rows.length === 0) {
        return errorResult(401, 'UNAUTHENTICATED', 'Không tìm thấy hồ sơ cho tài khoản này');
      }
      profileId = profileRes.rows[0].id as string;
    }

    const id = uuidv4();
    const result = await pool.query(
      `INSERT INTO feedback (id, profile_id, page, contact_email, message)
       VALUES ($1, $2, $3, $4, $5)
       RETURNING id, created_at`,
      [id, profileId, validated.input.page, validated.input.contactEmail, validated.input.message],
    );
    const row = result.rows[0];
    return {
      status: 201,
      body: { id: row.id, createdAt: row.created_at },
    };
  } catch (err) {
    console.error('[Feedback] createFeedback error:', err);
    return errorResult(500, 'INTERNAL_ERROR', 'Lỗi máy chủ nội bộ');
  }
}
