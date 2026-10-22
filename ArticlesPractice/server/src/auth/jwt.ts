/**
 * JWT utilities — sign and verify tokens
 * Spec: NFR-02, SR-02
 *
 * B-03 (worker-07): KHÔNG còn secret mặc định hardcode trong code.
 * - Production: JWT_SECRET bắt buộc, tối thiểu 32 ký tự — thiếu/ngắn là
 *   fail-fast ngay khi module được nạp (server không khởi động với secret yếu).
 * - Ngoài production: nếu JWT_SECRET thiếu/ngắn, dùng secret tạm NGẪU NHIÊN
 *   sinh theo từng lần khởi động + cảnh báo. Token cũ sẽ mất hiệu lực khi
 *   server restart ở dev — chấp nhận được và an toàn hơn secret công khai.
 * Thuật toán được pin cứng HS256 ở cả sign và verify (chống alg-confusion).
 */

import jwt from 'jsonwebtoken';
import crypto from 'crypto';

export interface JwtPayload {
  accountId?: string;
  email?: string;
  profileId?: string;
  isGuest?: boolean;
  /**
   * Token version — CHỈ dành cho token TÀI KHOẢN: ảnh chụp của
   * accounts.token_version tại thời điểm ký (migration 016,
   * auth/tokenVersion.ts). requireAuth đối chiếu trường này với DB để
   * thu hồi phiên khi đổi/đặt lại mật khẩu. Token KHÁCH không dùng
   * trường này. Token cấp trước migration 016 không có `tv` — được hiểu
   * là 0, khớp DEFAULT 0 của cột, nên không bị thu hồi oan.
   */
  tv?: number;
}

const JWT_EXPIRY = '7d';
const MIN_SECRET_LENGTH = 32;

let cachedSecret: string | null = null;

function resolveJwtSecret(): string {
  if (cachedSecret) return cachedSecret;

  const configured = process.env.JWT_SECRET;
  if (configured && configured.length >= MIN_SECRET_LENGTH) {
    cachedSecret = configured;
    return cachedSecret;
  }

  if (process.env.NODE_ENV === 'production') {
    throw new Error(
      `[Auth] JWT_SECRET bắt buộc trong production và phải có ít nhất ${MIN_SECRET_LENGTH} ký tự. ` +
      'Hãy đặt JWT_SECRET trong .env rồi khởi động lại server.'
    );
  }

  // Môi trường dev: secret tạm ngẫu nhiên theo lần khởi động.
  console.warn(
    '[Auth] CẢNH BÁO: JWT_SECRET chưa được cấu hình hợp lệ ' +
    `("${MIN_SECRET_LENGTH}" ký tự trở lên) — đang dùng secret tạm ngẫu nhiên cho phiên chạy này. ` +
    'Mọi token sẽ mất hiệu lực khi server khởi động lại. KHÔNG dùng cách này trong production.'
  );
  cachedSecret = crypto.randomBytes(48).toString('hex');
  return cachedSecret;
}

/**
 * Sign a JWT token with account or guest info
 */
export function signToken(payload: JwtPayload): string {
  return jwt.sign(payload, resolveJwtSecret(), {
    expiresIn: JWT_EXPIRY,
    algorithm: 'HS256',
  });
}

/**
 * Verify and decode a JWT token
 * Throws if invalid or expired
 */
export function verifyToken(token: string): JwtPayload {
  const decoded = jwt.verify(token, resolveJwtSecret(), {
    algorithms: ['HS256'],
  }) as any;
  return {
    accountId: decoded.accountId,
    email: decoded.email,
    profileId: decoded.profileId,
    isGuest: decoded.isGuest,
    tv: decoded.tv,
  };
}
