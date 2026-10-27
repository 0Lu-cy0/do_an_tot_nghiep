/**
 * Unit test cho tầng xác thực thật auth/googleAuth.ts (đợt Đăng
 * nhập Google 2026-10-27): google-auth-library bị mock để
 * OAuth2Client.verifyIdToken trả payload tuỳ ý — khoá các kiểm
 * tra tường minh SAU verify: aud khớp GOOGLE_CLIENT_ID, iss
 * thuộc Google, email tồn tại, email_verified === true.
 *
 * GOOGLE_CLIENT_ID được đặt bằng vi.stubEnv và module được nạp
 * TƯƠI mỗi ca (vi.resetModules + import động) vì googleAuth
 * cache OAuth2Client theo clientId.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

// ─── Mock google-auth-library ─────────────────────────────────
// verifyIdToken sống trong vi.hoisted để giữ NGUYÊN một mock fn
// qua các lần vi.resetModules() (module nạp tươi mỗi ca vì
// googleAuth cache OAuth2Client theo clientId).

const hoisted = vi.hoisted(() => ({ verifyIdToken: vi.fn() }));

vi.mock('google-auth-library', () => {
  class FakeOAuth2Client {
    verifyIdToken = hoisted.verifyIdToken;
    constructor(public clientId?: string) {}
  }
  return { OAuth2Client: FakeOAuth2Client };
});

const mockVerifyIdToken = hoisted.verifyIdToken;

const CLIENT_ID = 'test-client-id.apps.googleusercontent.com';

function validPayload(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    aud: CLIENT_ID,
    iss: 'https://accounts.google.com',
    email: 'google-user@example.com',
    email_verified: true,
    sub: 'google-sub-123',
    ...overrides,
  };
}

async function freshModule() {
  vi.resetModules();
  vi.stubEnv('GOOGLE_CLIENT_ID', CLIENT_ID);
  return import('../../auth/googleAuth');
}

beforeEach(() => {
  mockVerifyIdToken.mockReset();
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('verifyGoogleIdToken (googleAuth.ts)', () => {
  it('payload chuẩn → trả { email, googleSub }', async () => {
    mockVerifyIdToken.mockResolvedValue({ getPayload: () => validPayload() });
    const { verifyGoogleIdToken, isGoogleAuthConfigured } = await freshModule();

    expect(isGoogleAuthConfigured()).toBe(true);
    await expect(verifyGoogleIdToken('token-hop-le')).resolves.toEqual({
      email: 'google-user@example.com',
      googleSub: 'google-sub-123',
    });
    // verifyIdToken phải được gọi với audience = GOOGLE_CLIENT_ID
    expect(mockVerifyIdToken).toHaveBeenCalledWith({
      idToken: 'token-hop-le',
      audience: CLIENT_ID,
    });
  });

  it('aud sai (token cấp cho app khác) → null', async () => {
    mockVerifyIdToken.mockResolvedValue({
      getPayload: () => validPayload({ aud: 'client-id-cua-app-khac' }),
    });
    const { verifyGoogleIdToken } = await freshModule();

    await expect(verifyGoogleIdToken('token-sai-aud')).resolves.toBeNull();
  });

  it('iss không thuộc Google → null', async () => {
    mockVerifyIdToken.mockResolvedValue({
      getPayload: () => validPayload({ iss: 'https://attacker.example.com' }),
    });
    const { verifyGoogleIdToken } = await freshModule();

    await expect(verifyGoogleIdToken('token-sai-iss')).resolves.toBeNull();
  });

  it('email_verified = false → null', async () => {
    mockVerifyIdToken.mockResolvedValue({
      getPayload: () => validPayload({ email_verified: false }),
    });
    const { verifyGoogleIdToken } = await freshModule();

    await expect(verifyGoogleIdToken('token-email-chua-xac-thuc')).resolves.toBeNull();
  });

  it('verifyIdToken ném lỗi (token hết hạn / sai chữ ký) → null, không ném ra ngoài', async () => {
    mockVerifyIdToken.mockRejectedValue(new Error('Token used too late'));
    const { verifyGoogleIdToken } = await freshModule();

    await expect(verifyGoogleIdToken('token-het-han')).resolves.toBeNull();
  });

  it('chưa cấu hình GOOGLE_CLIENT_ID → isGoogleAuthConfigured false và verify trả null', async () => {
    vi.resetModules();
    vi.stubEnv('GOOGLE_CLIENT_ID', '');
    const mod = await import('../../auth/googleAuth');

    expect(mod.isGoogleAuthConfigured()).toBe(false);
    await expect(mod.verifyGoogleIdToken('token-nao-do')).resolves.toBeNull();
    expect(mockVerifyIdToken).not.toHaveBeenCalled();
  });
});
