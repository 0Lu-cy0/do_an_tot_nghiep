/**
 * Email Service — Resend integration
 * Spec: FR-06, P15
 * Falls back to console.log if RESEND_API_KEY is not set (dev mode)
 */

import { Resend } from 'resend';

const RESEND_API_KEY = process.env.RESEND_API_KEY || '';
const FRONTEND_URL = process.env.FRONTEND_URL || 'http://localhost:5173';
const DEFAULT_FROM_EMAIL = 'Articles Practice <onboarding@resend.dev>';

/**
 * Địa chỉ gửi: đọc từ env FROM_EMAIL tại thời điểm gửi, dự phòng về
 * đúng chuỗi cũ khi biến trống/chưa đặt — hành vi không đổi khi chưa
 * cấu hình domain riêng.
 *
 * Vì sao đọc tại thời điểm gửi (không phải module-level như trước):
 * test đơn vị cần kiểm soát giá trị env mà không phải reset module /
 * import động lại toàn bộ file; cách này cũng khớp phong cách của
 * pipeline/llm.ts trong cùng codebase (llmProvider()/chatModel() đều
 * đọc env tại thời điểm gọi). Trên production env chỉ đổi khi
 * redeploy/restart nên hai cách cho kết quả như nhau.
 */
function resolveFromEmail(): string {
  return process.env.FROM_EMAIL || DEFAULT_FROM_EMAIL;
}

let resendClient: Resend | null = null;
if (RESEND_API_KEY) {
  resendClient = new Resend(RESEND_API_KEY);
}

/**
 * Lấy client Resend, tạo lười nếu lúc nạp module chưa có key nhưng
 * lúc gửi đã có (vd test stub env sau import, hoặc env được nạp muộn).
 * Khi key đã có từ đầu, client eager ở trên được dùng nguyên — hành
 * vi không đổi. Khi không có key ở cả hai thời điểm, trả null để giữ
 * nguyên chế độ dev (in link ra console).
 */
function getResendClient(): Resend | null {
  if (resendClient) return resendClient;
  const apiKey = process.env.RESEND_API_KEY || '';
  if (!apiKey) return null;
  resendClient = new Resend(apiKey);
  return resendClient;
}

/**
 * Send a password reset email
 * If RESEND_API_KEY is not configured, logs the reset link to console instead
 */
export async function sendResetPasswordEmail(to: string, rawToken: string): Promise<void> {
  const resetLink = `${FRONTEND_URL}/reset-password?token=${rawToken}`;

  const client = getResendClient();
  if (!client) {
    console.log(`[Email Service] DEV MODE — Reset link for ${to}:`);
    console.log(`  ${resetLink}`);
    console.log(`  (Set RESEND_API_KEY in .env to send real emails)`);
    return;
  }

  try {
    // SDK Resend KHÔNG throw khi API trả lỗi — nó trả { data, error }.
    // Phải kiểm tra trường error tường minh: trước đây code bỏ qua giá
    // trị trả về và in "đã gửi" vô điều kiện nên lỗi bị nuốt im lặng
    // (B1 — quên mật khẩu, SUA-CA-CUM-CHECKPOINT.md).
    const { error } = await client.emails.send({
      from: resolveFromEmail(),
      to,
      subject: 'Đặt lại mật khẩu — Articles Practice',
      html: `
        <div style="font-family: sans-serif; max-width: 480px; margin: 0 auto; padding: 32px;">
          <h2 style="color: #1a1a2e;">Đặt lại mật khẩu</h2>
          <p>Bạn đã yêu cầu đặt lại mật khẩu cho tài khoản Articles Practice.</p>
          <p>Click vào nút bên dưới để tạo mật khẩu mới:</p>
          <div style="text-align: center; margin: 24px 0;">
            <a href="${resetLink}" 
               style="display: inline-block; padding: 12px 32px; background: #7c3aed; color: white; text-decoration: none; border-radius: 8px; font-weight: 600;">
              Đặt lại mật khẩu
            </a>
          </div>
          <p style="color: #666; font-size: 13px;">
            Link này sẽ hết hạn sau 30 phút. Nếu bạn không yêu cầu đặt lại mật khẩu, hãy bỏ qua email này.
          </p>
        </div>
      `,
    });
    if (error) {
      console.error(
        `[Email Service] Failed to send reset email to ${to}: ${error.name}: ${error.message}`
      );
      return;
    }
    console.log(`[Email Service] Reset email sent to ${to}`);
  } catch (err) {
    // SR-04: client still gets success response, log error server-side
    console.error('[Email Service] Failed to send reset email:', (err as Error).message);
  }
}
