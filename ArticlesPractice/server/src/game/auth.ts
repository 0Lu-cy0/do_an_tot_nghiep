/**
 * JWT verification cho tầng socket Word Chain (WC-01)
 *
 * Trước đây file này thuộc game-server riêng (mini-services/game-server),
 * verify JWT HS256 thủ công bằng node:crypto với secret đọc thẳng từ
 * process.env.JWT_SECRET. Sau khi gộp game vào server chính, cả hai tầng
 * chạy trong CÙNG một tiến trình nên chuyển sang tái sử dụng `verifyToken`
 * của backend (server/src/auth/jwt.ts) — nguồn secret duy nhất, đã pin
 * HS256 ở cả sign/verify:
 * - JWT_SECRET hợp lệ (>= 32 ký tự): hành vi verify y hệt bản cũ
 *   (đúng secret, kiểm tra exp, chữ ký so hằng thời gian trong jsonwebtoken).
 * - Production thiếu/yếu secret: resolveJwtSecret() throw → bắt ở đây và
 *   trả null, giữ nguyên tính fail-closed (từ chối mọi token) như bản cũ.
 * - Dev thiếu secret: backend dùng secret tạm ngẫu nhiên theo lần khởi
 *   động; token guest/account do chính backend ký trong cùng tiến trình
 *   vẫn verify được, còn kẻ ngoài không thể giả chữ ký vì secret ngẫu
 *   nhiên 48 byte — không tồn tại khóa rỗng/mặc định như thiết kế cũ lo ngại.
 *
 * Chính sách mức chặt: chỉ token TÀI KHOẢN mới là danh tính được tin ở
 * tầng socket — `accountId` trong token được tầng socket (./index) đối
 * chiếu claim `tv` với DB rồi resolve sang profile liên kết; token KHÁCH
 * (isGuest, kể cả khi chứa profileId) không còn được gán danh tính.
 * userId client tự khai trong các sự kiện socket sẽ bị bỏ qua
 * (xem tầng socket ./index).
 */

import { verifyToken } from '../auth/jwt';

export interface GameJwtPayload {
  accountId?: string;
  email?: string;
  profileId?: string;
  isGuest?: boolean;
  /**
   * Token version — CHỈ dành cho token TÀI KHOẢN (migration 016):
   * tầng socket đối chiếu với accounts.token_version để thu hồi phiên
   * chạm được tới socket, giống requireAuth ở tầng REST. Token cấp
   * trước migration 016 không có trường này — hiểu là 0.
   */
  tv?: number;
  exp?: number;
  iat?: number;
}

/**
 * Verify an HS256 JWT. Returns payload or null if invalid/expired.
 * Bọc verifyToken của backend (vốn throw khi token sai/hết hạn hoặc khi
 * secret chưa cấu hình ở production) để giữ contract "null khi không hợp lệ".
 */
export function verifyGameToken(token: string): GameJwtPayload | null {
  try {
    const payload = verifyToken(token);
    return {
      accountId: payload.accountId,
      email: payload.email,
      profileId: payload.profileId,
      isGuest: payload.isGuest,
      tv: payload.tv,
    };
  } catch {
    return null;
  }
}

/**
 * Extract the backend auth token from a Socket.IO handshake:
 * ưu tiên socket.handshake.auth.token, sau đó cookie `auth_token`
 * (cookie httpOnly do backend set khi POST /api/wordchain/users / đăng nhập).
 */
export function extractHandshakeToken(handshake: {
  auth?: Record<string, unknown>;
  headers?: Record<string, string | string[] | undefined>;
}): string | null {
  const authToken = handshake.auth?.token;
  if (typeof authToken === 'string' && authToken.length > 0) return authToken;

  const cookieHeader = handshake.headers?.cookie;
  const cookieStr = Array.isArray(cookieHeader) ? cookieHeader.join('; ') : cookieHeader;
  if (cookieStr) {
    for (const part of cookieStr.split(';')) {
      const eq = part.indexOf('=');
      if (eq > 0 && part.slice(0, eq).trim() === 'auth_token') {
        const value = part.slice(eq + 1).trim();
        try {
          return decodeURIComponent(value);
        } catch {
          return value;
        }
      }
    }
  }
  return null;
}
