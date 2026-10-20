/**
 * Email Service — Resend integration
 * Spec: FR-06, P15
 * Falls back to console.log if RESEND_API_KEY is not set (dev mode)
 */

import { Resend } from 'resend';

const RESEND_API_KEY = process.env.RESEND_API_KEY || '';
const FRONTEND_URL = process.env.FRONTEND_URL || 'http://localhost:5173';
const FROM_EMAIL = 'Articles Practice <onboarding@resend.dev>';

let resendClient: Resend | null = null;
if (RESEND_API_KEY) {
  resendClient = new Resend(RESEND_API_KEY);
}

/**
 * Send a password reset email
 * If RESEND_API_KEY is not configured, logs the reset link to console instead
 */
export async function sendResetPasswordEmail(to: string, rawToken: string): Promise<void> {
  const resetLink = `${FRONTEND_URL}/reset-password?token=${rawToken}`;

  if (!resendClient) {
    console.log(`[Email Service] DEV MODE — Reset link for ${to}:`);
    console.log(`  ${resetLink}`);
    console.log(`  (Set RESEND_API_KEY in .env to send real emails)`);
    return;
  }

  try {
    await resendClient.emails.send({
      from: FROM_EMAIL,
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
    console.log(`[Email Service] Reset email sent to ${to}`);
  } catch (err) {
    // SR-04: client still gets success response, log error server-side
    console.error('[Email Service] Failed to send reset email:', (err as Error).message);
  }
}
