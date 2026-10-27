/**
 * Xác thực Google ID token — đợt Đăng nhập Google (2026-10-27,
 * GOOGLE-AUTH-DESIGN mục 2).
 *
 * AppSec (áp security-appsec-engineer):
 * - Dùng google-auth-library (OAuth2Client.verifyIdToken) để
 *   kiểm tra chữ ký + hạn của token phía Google — KHÔNG tự
 *   giải mã JWT bằng tay.
 * - Sau verifyIdToken vẫn kiểm tra TƯỜNG MINH thêm một lớp:
 *   aud khớp GOOGLE_CLIENT_ID của server, iss thuộc Google,
 *   email tồn tại và email_verified === true, sub tồn tại.
 *   Lớp này giữ an toàn ngay cả khi cấu hình thư viện thay đổi
 *   và cho unit test khoá chặt hành vi.
 * - Mọi lỗi/không đạt đều trả null, chỉ log gọn phía server —
 *   KHÔNG lộ chi tiết (hết hạn / sai aud / sai chữ ký) ra client;
 *   route chỉ trả một thông báo chung INVALID_GOOGLE_TOKEN.
 * - GOOGLE_CLIENT_ID đọc tại thời điểm GỌI (không cache lúc nạp
 *   module) để test đặt env được và việc đổi env không cần sửa
 *   code. Client OAuth2 thì cache theo clientId.
 */

import { OAuth2Client } from 'google-auth-library';

const VALID_ISSUERS = new Set(['accounts.google.com', 'https://accounts.google.com']);

let cachedClient: OAuth2Client | null = null;
let cachedClientId: string | null = null;

function getClient(clientId: string): OAuth2Client {
  if (!cachedClient || cachedClientId !== clientId) {
    cachedClient = new OAuth2Client(clientId);
    cachedClientId = clientId;
  }
  return cachedClient;
}

/** Server đã cấu hình GOOGLE_CLIENT_ID hay chưa (đọc env tại lúc gọi). */
export function isGoogleAuthConfigured(): boolean {
  const clientId = process.env.GOOGLE_CLIENT_ID;
  return typeof clientId === 'string' && clientId.trim().length > 0;
}

export interface GoogleIdentity {
  email: string;
  googleSub: string;
}

/**
 * Xác thực một Google ID token. Trả { email, googleSub } khi hợp
 * lệ tuyệt đối; trả null cho MỌI trường hợp còn lại (chưa cấu
 * hình, token rác/hết hạn/sai aud/sai iss, email chưa xác thực…).
 */
export async function verifyGoogleIdToken(idToken: string): Promise<GoogleIdentity | null> {
  const clientId = process.env.GOOGLE_CLIENT_ID?.trim();
  if (!clientId) return null;
  if (typeof idToken !== 'string' || idToken.length === 0) return null;

  try {
    const client = getClient(clientId);
    const ticket = await client.verifyIdToken({ idToken, audience: clientId });
    const payload = ticket.getPayload();
    if (!payload) return null;

    // Kiểm tra tường minh sau verifyIdToken (defense in depth).
    if (payload.aud !== clientId) return null;
    if (!payload.iss || !VALID_ISSUERS.has(payload.iss)) return null;
    if (typeof payload.email !== 'string' || payload.email.trim().length === 0) return null;
    if (payload.email_verified !== true) return null;
    if (typeof payload.sub !== 'string' || payload.sub.length === 0) return null;

    return { email: payload.email, googleSub: payload.sub };
  } catch (err) {
    // Log gọn phía server, không lộ chi tiết ra client.
    console.error('[Auth] Xác thực Google ID token thất bại:', (err as Error).message);
    return null;
  }
}
