/**
 * Test đơn vị cho auth/emailService.ts — mục B1 (quên mật khẩu, phạm vi
 * code) trong SUA-CA-CUM-CHECKPOINT.md:
 *
 *  (a) FROM truyền vào emails.send lấy từ process.env.FROM_EMAIL khi
 *      biến được đặt, và bằng chuỗi mặc định
 *      'Articles Practice <onboarding@resend.dev>' khi không đặt —
 *      hành vi không đổi khi chưa cấu hình domain riêng.
 *  (b) SDK Resend trả { data: null, error: {...} } (SDK KHÔNG throw
 *      khi API lỗi) → console.error được gọi kèm người nhận + lỗi,
 *      console.log "đã gửi" KHÔNG xuất hiện, hàm không throw.
 *  (c) SDK trả { data: {...}, error: null } → có log đã gửi,
 *      không console.error.
 *
 * Module 'resend' bị mock hoàn toàn (mẫu vi.mock như các test khác
 * trong thư mục này) — test không chạm mạng và không cần key thật.
 * emailService đọc FROM_EMAIL tại thời điểm gửi và tạo client lười
 * khi cần, nên test kiểm soát env qua process.env trực tiếp mà
 * không cần reset module.
 *
 * Bổ sung đợt XÁC THỰC EMAIL + AUTH-01 (15/11/2026):
 *  (d) Nhánh Brevo (ưu tiên khi có BREVO_API_KEY): gọi đúng endpoint
 *      https://api.brevo.com/v3/smtp/email với header api-key và
 *      body sender tách từ FROM_EMAIL; lỗi HTTP của Brevo được log
 *      (không nuốt) và không có log "đã gửi".
 *  (e) sendVerificationCodeEmail qua Brevo: tiêu đề + nội dung mang
 *      đúng mã 6 số.
 *  (f) OPS-02: production không có provider nào → hàm NÉM lỗi và
 *      link/mã bí mật KHÔNG xuất hiện trong bất kỳ log nào; chế độ
 *      dev (NODE_ENV khác production) vẫn in ra console như trước.
 *      Hai ca này cần module MỚI (client Resend lười đã cache ở các
 *      ca trước) nên dùng vi.resetModules + import động — đặt ở
 *      CUỐI file để không ảnh hưởng các ca dùng module gốc.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const { mockSend } = vi.hoisted(() => ({ mockSend: vi.fn() }));

vi.mock('resend', () => ({
  Resend: class MockResend {
    emails = { send: mockSend };
    constructor(_apiKey: string) {
      // Key giả chỉ để emailService chịu tạo client — không dùng thật.
    }
  },
}));

import { sendResetPasswordEmail, sendVerificationCodeEmail } from '../../auth/emailService';

const DEFAULT_FROM = 'Articles Practice <onboarding@resend.dev>';
const CUSTOM_FROM = 'Articles Practice <no-reply@example.com>';
const RECIPIENT = 'hoc-vien@example.com';
const TOKEN = 'raw-reset-token-for-test';

let logSpy: ReturnType<typeof vi.spyOn>;
let errorSpy: ReturnType<typeof vi.spyOn>;
let savedFrom: string | undefined;
let savedResendKey: string | undefined;

function allLogText(): string {
  return (logSpy.mock.calls as unknown[][])
    .flat()
    .map((v) => String(v))
    .join('\n');
}

function allErrorText(): string {
  return (errorSpy.mock.calls as unknown[][])
    .flat()
    .map((v) => String(v))
    .join('\n');
}

beforeEach(() => {
  savedFrom = process.env.FROM_EMAIL;
  savedResendKey = process.env.RESEND_API_KEY;
  // Đảm bảo nhánh gửi thật (không phải dev-mode) luôn được kích hoạt:
  // client lười của emailService sẽ được tạo từ key giả này.
  process.env.RESEND_API_KEY = 'test-resend-key-khong-phai-key-that';
  delete process.env.FROM_EMAIL;
  mockSend.mockReset();
  logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});
  errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  logSpy.mockRestore();
  errorSpy.mockRestore();
  if (savedFrom === undefined) delete process.env.FROM_EMAIL;
  else process.env.FROM_EMAIL = savedFrom;
  if (savedResendKey === undefined) delete process.env.RESEND_API_KEY;
  else process.env.RESEND_API_KEY = savedResendKey;
});

describe('emailService — FROM_EMAIL + xử lý error Resend (B1)', () => {
  it('(a) FROM lấy từ process.env.FROM_EMAIL khi biến được đặt', async () => {
    process.env.FROM_EMAIL = CUSTOM_FROM;
    mockSend.mockResolvedValue({ data: { id: 'email-id-1' }, error: null });

    await sendResetPasswordEmail(RECIPIENT, TOKEN);

    expect(mockSend).toHaveBeenCalledTimes(1);
    const arg = mockSend.mock.calls[0][0];
    expect(arg.from).toBe(CUSTOM_FROM);
    expect(arg.to).toBe(RECIPIENT);
  });

  it('(a) FROM bằng chuỗi mặc định khi FROM_EMAIL không đặt', async () => {
    delete process.env.FROM_EMAIL;
    mockSend.mockResolvedValue({ data: { id: 'email-id-2' }, error: null });

    await sendResetPasswordEmail(RECIPIENT, TOKEN);

    expect(mockSend).toHaveBeenCalledTimes(1);
    const arg = mockSend.mock.calls[0][0];
    expect(arg.from).toBe(DEFAULT_FROM);
  });

  it('(a) FROM bằng chuỗi mặc định khi FROM_EMAIL là chuỗi trống', async () => {
    process.env.FROM_EMAIL = '';
    mockSend.mockResolvedValue({ data: { id: 'email-id-3' }, error: null });

    await sendResetPasswordEmail(RECIPIENT, TOKEN);

    expect(mockSend.mock.calls[0][0].from).toBe(DEFAULT_FROM);
  });

  it('(b) send trả { error } → console.error kèm người nhận + lỗi, KHÔNG log "đã gửi", hàm không throw', async () => {
    mockSend.mockResolvedValue({
      data: null,
      error: {
        name: 'validation_error',
        message: 'The onboarding@resend.dev sender can only send to the account owner',
        statusCode: 403,
      },
    });

    await expect(sendResetPasswordEmail(RECIPIENT, TOKEN)).resolves.toBeUndefined();

    expect(errorSpy).toHaveBeenCalled();
    const errText = allErrorText();
    expect(errText).toContain(RECIPIENT);
    expect(errText).toContain('validation_error');
    expect(errText).toContain('onboarding@resend.dev');
    expect(allLogText()).not.toContain('Reset email sent');
  });

  it('(c) send trả { data, error: null } → log đã gửi, không console.error', async () => {
    mockSend.mockResolvedValue({ data: { id: 'email-id-ok' }, error: null });

    await sendResetPasswordEmail(RECIPIENT, TOKEN);

    expect(allLogText()).toContain(`Reset email sent to ${RECIPIENT}`);
    expect(errorSpy).not.toHaveBeenCalled();
  });
});

// ═══════════════════════════════════════════════════════════════
// (d)+(e) Nhánh Brevo — đợt XÁC THỰC EMAIL + AUTH-01 (15/11)
// ═══════════════════════════════════════════════════════════════

describe('emailService — nhánh Brevo (XÁC THỰC EMAIL + AUTH-01)', () => {
  const BREVO_KEY = 'test-brevo-key-khong-phai-key-that';
  let fetchMock: ReturnType<typeof vi.fn>;
  let savedBrevoKey: string | undefined;

  beforeEach(() => {
    savedBrevoKey = process.env.BREVO_API_KEY;
    process.env.BREVO_API_KEY = BREVO_KEY;
    process.env.FROM_EMAIL = 'Articles Practice <noreply@vidu.com>';
    fetchMock = vi.fn(async () => ({
      ok: true,
      status: 201,
      text: async () => '',
    }));
    vi.stubGlobal('fetch', fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    if (savedBrevoKey === undefined) delete process.env.BREVO_API_KEY;
    else process.env.BREVO_API_KEY = savedBrevoKey;
  });

  it('(d) gọi đúng endpoint + header api-key + body sender/to/subject của thư reset', async () => {
    await sendResetPasswordEmail(RECIPIENT, TOKEN);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(mockSend).not.toHaveBeenCalled(); // không rơi sang Resend
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://api.brevo.com/v3/smtp/email');
    const headers = init.headers as Record<string, string>;
    expect(headers['api-key']).toBe(BREVO_KEY);
    const body = JSON.parse(String(init.body));
    // FROM_EMAIL 'Articles Practice <noreply@vidu.com>' tách đúng name/email
    expect(body.sender).toEqual({ name: 'Articles Practice', email: 'noreply@vidu.com' });
    expect(body.to).toEqual([{ email: RECIPIENT }]);
    expect(body.subject).toContain('Đặt lại mật khẩu');
    expect(body.htmlContent).toContain(`reset-password?token=${TOKEN}`);
    expect(body.textContent).toContain(`reset-password?token=${TOKEN}`);
    expect(allLogText()).toContain(`Reset email sent to ${RECIPIENT}`);
    expect(errorSpy).not.toHaveBeenCalled();
  });

  it('(d) Brevo trả lỗi HTTP → console.error kèm người nhận + trạng thái, KHÔNG log "đã gửi", không throw', async () => {
    fetchMock.mockResolvedValue({
      ok: false,
      status: 401,
      text: async () => '{"code":"unauthorized","message":"Key not found"}',
    });

    await expect(sendResetPasswordEmail(RECIPIENT, TOKEN)).resolves.toBeUndefined();

    expect(errorSpy).toHaveBeenCalled();
    const errText = allErrorText();
    expect(errText).toContain(RECIPIENT);
    expect(errText).toContain('401');
    expect(errText).toContain('Brevo');
    expect(allLogText()).not.toContain('Reset email sent');
  });

  it('(e) sendVerificationCodeEmail qua Brevo: subject đúng + nội dung mang mã 6 số', async () => {
    await sendVerificationCodeEmail(RECIPIENT, '483920');

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const body = JSON.parse(String((fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1].body));
    expect(body.subject).toBe('Mã xác thực ArticlesPractice');
    expect(body.htmlContent).toContain('483920');
    expect(body.textContent).toContain('483920');
    expect(body.to).toEqual([{ email: RECIPIENT }]);
    expect(allLogText()).toContain(`Verification email sent to ${RECIPIENT}`);
  });
});

// ═══════════════════════════════════════════════════════════════
// (f) OPS-02 — production không provider: ném lỗi + không lộ bí
// mật ra log. PHẢI đặt cuối file: dùng module mới qua resetModules.
// ═══════════════════════════════════════════════════════════════

describe('emailService — OPS-02: gác NODE_ENV cho nhánh in ra log', () => {
  let savedNodeEnv: string | undefined;
  let savedBrevoKey: string | undefined;

  beforeEach(() => {
    savedNodeEnv = process.env.NODE_ENV;
    savedBrevoKey = process.env.BREVO_API_KEY;
    delete process.env.BREVO_API_KEY;
    delete process.env.RESEND_API_KEY;
  });

  afterEach(() => {
    if (savedNodeEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = savedNodeEnv;
    if (savedBrevoKey === undefined) delete process.env.BREVO_API_KEY;
    else process.env.BREVO_API_KEY = savedBrevoKey;
  });

  it('(f) NODE_ENV=production + không provider → ném EMAIL_PROVIDER_NOT_CONFIGURED và link reset KHÔNG nằm trong log', async () => {
    process.env.NODE_ENV = 'production';
    vi.resetModules();
    const fresh = await import('../../auth/emailService');

    await expect(fresh.sendResetPasswordEmail(RECIPIENT, TOKEN)).rejects.toThrow(
      'EMAIL_PROVIDER_NOT_CONFIGURED'
    );

    expect(allLogText()).not.toContain(TOKEN);
    expect(allErrorText()).not.toContain(TOKEN);
    expect(allErrorText()).toContain('chưa cấu hình nhà cung cấp email');
  });

  it('(f) NODE_ENV=production + không provider → mã xác thực KHÔNG nằm trong log khi gửi thư mã', async () => {
    process.env.NODE_ENV = 'production';
    vi.resetModules();
    const fresh = await import('../../auth/emailService');

    await expect(fresh.sendVerificationCodeEmail(RECIPIENT, '917304')).rejects.toThrow(
      'EMAIL_PROVIDER_NOT_CONFIGURED'
    );

    expect(allLogText()).not.toContain('917304');
    expect(allErrorText()).not.toContain('917304');
  });

  it('(f) NODE_ENV=development + không provider → vẫn in link ra console (chế độ dev giữ nguyên)', async () => {
    process.env.NODE_ENV = 'development';
    vi.resetModules();
    const fresh = await import('../../auth/emailService');

    await expect(fresh.sendResetPasswordEmail(RECIPIENT, TOKEN)).resolves.toBeUndefined();

    expect(allLogText()).toContain(`reset-password?token=${TOKEN}`);
  });
});
