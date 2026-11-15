/**
 * Email Service — lớp provider gửi thư (đợt XÁC THỰC EMAIL +
 * AUTH-01, 15/11/2026)
 *
 * Hai loại thư: đặt lại mật khẩu (link token) và mã xác thực
 * email 6 số. Cả hai đi qua CÙNG một lớp chọn provider:
 *   1. Brevo (HTTP API) — khi có env BREVO_API_KEY. Đây là kênh
 *      chính từ đợt này: Brevo cho xác minh một địa chỉ gửi lẻ
 *      (không cần domain riêng) và gửi được tới mọi người nhận,
 *      mở khoá cả xác thực email lẫn quên mật khẩu cho người
 *      dùng thật (trước đó from onboarding@resend.dev của Resend
 *      chỉ gửi được tới email chủ tài khoản Resend).
 *   2. Resend — khi có env RESEND_API_KEY (giữ nguyên hành vi cũ
 *      làm đường lui; muốn gửi tới mọi người nhận qua Resend vẫn
 *      cần domain đã xác minh đặt ở FROM_EMAIL).
 *   3. Chế độ dev — không provider nào: in nội dung thư ra console
 *      CHỈ khi NODE_ENV !== 'production' (vá OPS-02, báo cáo bảo
 *      mật 2026-10-28: trước đây nhánh này in cả link reset kèm
 *      token thô ra log mà không gác NODE_ENV — env key bị mất
 *      trên production là token nằm trong log). Ở production mà
 *      không có provider: log lỗi rõ ràng (KHÔNG chứa token/mã)
 *      và NÉM lỗi để route gọi xử lý, tuyệt đối không in bí mật.
 *
 * FROM_EMAIL đọc tại thời điểm gửi (như trước): dạng
 * 'Tên <email>' hoặc email trần; Brevo cần tách { name, email },
 * Resend nhận nguyên chuỗi.
 */

import { Resend } from 'resend';

const RESEND_API_KEY = process.env.RESEND_API_KEY || '';
const FRONTEND_URL = process.env.FRONTEND_URL || 'http://localhost:5173';
const DEFAULT_FROM_EMAIL = 'Articles Practice <onboarding@resend.dev>';
const BREVO_API_URL = 'https://api.brevo.com/v3/smtp/email';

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

/**
 * Tách FROM_EMAIL thành { name, email } cho Brevo. FROM_EMAIL dạng
 * 'Articles Practice <noreply@vidu.com>' → name 'Articles Practice';
 * dạng email trần → name mặc định 'Articles Practice'.
 */
function parseFromEmail(): { name: string; email: string } {
  const raw = resolveFromEmail();
  const match = /^\s*"?([^"<]*?)"?\s*<([^>]+)>\s*$/.exec(raw);
  if (match) {
    return { name: match[1].trim() || 'Articles Practice', email: match[2].trim() };
  }
  return { name: 'Articles Practice', email: raw.trim() };
}

let resendClient: Resend | null = null;
if (RESEND_API_KEY) {
  resendClient = new Resend(RESEND_API_KEY);
}

/**
 * Lấy client Resend, tạo lười nếu lúc nạp module chưa có key nhưng
 * lúc gửi đã có (vd test stub env sau import, hoặc env được nạp muộn).
 * Khi key đã có từ đầu, client eager ở trên được dùng nguyên — hành
 * vi không đổi. Khi không có key ở cả hai thời điểm, trả null.
 */
function getResendClient(): Resend | null {
  if (resendClient) return resendClient;
  const apiKey = process.env.RESEND_API_KEY || '';
  if (!apiKey) return null;
  resendClient = new Resend(apiKey);
  return resendClient;
}

type EmailProvider = 'brevo' | 'resend' | 'none';

/**
 * Chọn provider tại thời điểm gửi (đọc env lúc gọi như FROM_EMAIL):
 * Brevo ưu tiên khi có key — đây là kênh gửi được tới mọi người
 * nhận mà không cần domain; Resend là đường lui giữ nguyên.
 */
function resolveProvider(): EmailProvider {
  if (process.env.BREVO_API_KEY) return 'brevo';
  if (getResendClient()) return 'resend';
  return 'none';
}

interface EmailMessage {
  to: string;
  subject: string;
  html: string;
  text: string;
  /** Nhãn cho log: 'reset email' | 'verification email'. */
  logLabel: string;
  /**
   * Nội dung bí mật (link reset / mã số) CHỈ để in ở chế độ dev.
   * Tuyệt đối không xuất hiện trong bất kỳ log production nào.
   */
  devPreview: string;
}

async function sendViaBrevo(message: EmailMessage): Promise<void> {
  const from = parseFromEmail();
  try {
    const response = await fetch(BREVO_API_URL, {
      method: 'POST',
      headers: {
        'api-key': process.env.BREVO_API_KEY as string,
        'Content-Type': 'application/json',
        accept: 'application/json',
      },
      body: JSON.stringify({
        sender: { name: from.name, email: from.email },
        to: [{ email: message.to }],
        subject: message.subject,
        htmlContent: message.html,
        textContent: message.text,
      }),
    });
    if (!response.ok) {
      // Lỗi API của Brevo KHÔNG được nuốt (cùng kỷ luật B1 với
      // Resend): log kèm người nhận + trạng thái + trích thân lỗi;
      // thân lỗi của Brevo không chứa nội dung thư nên an toàn.
      let detail = '';
      try {
        detail = (await response.text()).slice(0, 300);
      } catch { /* thân lỗi không đọc được — chỉ log trạng thái */ }
      console.error(
        `[Email Service] Failed to send ${message.logLabel} to ${message.to} via Brevo: HTTP ${response.status}${detail ? ` — ${detail}` : ''}`
      );
      return;
    }
    console.log(`[Email Service] ${capitalize(message.logLabel)} sent to ${message.to} via Brevo`);
  } catch (err) {
    console.error(
      `[Email Service] Failed to send ${message.logLabel} to ${message.to} via Brevo:`,
      (err as Error).message
    );
  }
}

async function sendViaResend(message: EmailMessage): Promise<void> {
  const client = getResendClient();
  if (!client) return; // resolveProvider đã chốt có client mới vào đây
  try {
    // SDK Resend KHÔNG throw khi API trả lỗi — nó trả { data, error }.
    // Phải kiểm tra trường error tường minh: trước đây code bỏ qua giá
    // trị trả về và in "đã gửi" vô điều kiện nên lỗi bị nuốt im lặng
    // (B1 — quên mật khẩu, SUA-CA-CUM-CHECKPOINT.md).
    const { error } = await client.emails.send({
      from: resolveFromEmail(),
      to: message.to,
      subject: message.subject,
      html: message.html,
      text: message.text,
    });
    if (error) {
      console.error(
        `[Email Service] Failed to send ${message.logLabel} to ${message.to}: ${error.name}: ${error.message}`
      );
      return;
    }
    console.log(`[Email Service] ${capitalize(message.logLabel)} sent to ${message.to}`);
  } catch (err) {
    // SR-04: client still gets success response, log error server-side
    console.error(
      `[Email Service] Failed to send ${message.logLabel} to ${message.to}:`,
      (err as Error).message
    );
  }
}

function capitalize(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/**
 * Cổng gửi duy nhất của cả hai loại thư. Lỗi phía provider (API trả
 * lỗi / mất mạng) được LOG và nuốt ở tầng này như hành vi cũ (nơi
 * gọi không phụ thuộc kết quả gửi để trả response — SR-04); NGOẠI
 * LỆ duy nhất là production không có provider nào cấu hình: đó là
 * lỗi CẤU HÌNH, hàm ném Error('EMAIL_PROVIDER_NOT_CONFIGURED') để
 * route xử lý thay vì âm thầm "gửi" vào hư không (vá OPS-02).
 */
async function deliverEmail(message: EmailMessage): Promise<void> {
  const provider = resolveProvider();

  if (provider === 'brevo') {
    await sendViaBrevo(message);
    return;
  }
  if (provider === 'resend') {
    await sendViaResend(message);
    return;
  }

  // Không provider nào được cấu hình.
  if (process.env.NODE_ENV === 'production') {
    console.error(
      `[Email Service] Không gửi được ${message.logLabel} tới ${message.to}: ` +
        'chưa cấu hình nhà cung cấp email (BREVO_API_KEY/RESEND_API_KEY) trên production.'
    );
    throw new Error('EMAIL_PROVIDER_NOT_CONFIGURED');
  }
  console.log(`[Email Service] DEV MODE — ${capitalize(message.logLabel)} for ${message.to}:`);
  console.log(`  ${message.devPreview}`);
  console.log('  (Đặt BREVO_API_KEY hoặc RESEND_API_KEY trong .env để gửi email thật)');
}

/**
 * Send a password reset email
 * If no email provider is configured, logs the reset link to console
 * instead (dev only — production throws, xem deliverEmail/OPS-02)
 */
export async function sendResetPasswordEmail(to: string, rawToken: string): Promise<void> {
  const resetLink = `${FRONTEND_URL}/reset-password?token=${rawToken}`;

  await deliverEmail({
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
    text:
      `Đặt lại mật khẩu — Articles Practice\n\n` +
      `Bạn đã yêu cầu đặt lại mật khẩu cho tài khoản Articles Practice.\n` +
      `Mở liên kết sau để tạo mật khẩu mới: ${resetLink}\n\n` +
      `Link này sẽ hết hạn sau 30 phút. Nếu bạn không yêu cầu đặt lại mật khẩu, hãy bỏ qua email này.`,
    logLabel: 'reset email',
    devPreview: resetLink,
  });
}

/**
 * Gửi mã xác thực email 6 số (đợt XÁC THỰC EMAIL + AUTH-01).
 * Mã chỉ sống 10 phút; thư nói rõ cả hai điều đó và cảnh báo bỏ qua
 * nếu người nhận không phải người yêu cầu.
 */
export async function sendVerificationCodeEmail(to: string, code: string): Promise<void> {
  await deliverEmail({
    to,
    subject: 'Mã xác thực ArticlesPractice',
    html: `
        <div style="font-family: sans-serif; max-width: 480px; margin: 0 auto; padding: 32px;">
          <h2 style="color: #1a1a2e;">Xác thực email của bạn</h2>
          <p>Cảm ơn bạn đã đăng ký Articles Practice. Nhập mã dưới đây để xác thực địa chỉ email này:</p>
          <div style="text-align: center; margin: 24px 0;">
            <span style="display: inline-block; padding: 14px 28px; background: #f4f4f8; border: 1px solid #ddd; border-radius: 8px; font-size: 28px; font-weight: 700; letter-spacing: 8px; color: #1a1a2e;">${code}</span>
          </div>
          <p style="color: #666; font-size: 13px;">
            Mã có hiệu lực trong 10 phút. Nếu bạn không yêu cầu mã này, hãy bỏ qua email này — tài khoản sẽ không được xác thực.
          </p>
        </div>
      `,
    text:
      `Mã xác thực ArticlesPractice\n\n` +
      `Mã xác thực email của bạn là: ${code}\n\n` +
      `Mã có hiệu lực trong 10 phút. Nếu bạn không yêu cầu mã này, hãy bỏ qua email này.`,
    logLabel: 'verification email',
    devPreview: `Mã xác thực: ${code}`,
  });
}
