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

import { sendResetPasswordEmail } from '../../auth/emailService';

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
