/**
 * JWT verification for Word Chain game-server (WC-01)
 *
 * Backend (server/src/auth/jwt.ts) ký JWT bằng jsonwebtoken, HS256,
 * secret từ env JWT_SECRET. Game-server verify lại bằng node:crypto —
 * không cần thêm dependency, chữ ký so bằng timingSafeEqual, có kiểm tra exp.
 * QUAN TRỌNG: JWT_SECRET của game-server PHẢI trùng với backend, nếu không
 * mọi token đều bị từ chối. Không có secret fallback hardcode.
 */

import { createHmac, timingSafeEqual } from 'node:crypto';

export interface GameJwtPayload {
  accountId?: string;
  email?: string;
  profileId?: string;
  isGuest?: boolean;
  exp?: number;
  iat?: number;
}

const JWT_SECRET = process.env.JWT_SECRET ?? '';

if (!process.env.JWT_SECRET) {
  console.warn('[Auth] JWT_SECRET chưa được cấu hình — game-server sẽ TỪ CHỐI mọi token cho tới khi đặt JWT_SECRET trùng với backend.');
}

function base64UrlDecode(segment: string): Buffer {
  const b64 = segment.replace(/-/g, '+').replace(/_/g, '/');
  const padded = b64 + '='.repeat((4 - (b64.length % 4)) % 4);
  return Buffer.from(padded, 'base64');
}

/**
 * Verify an HS256 JWT. Returns payload or null if invalid/expired/wrong alg.
 */
export function verifyGameToken(token: string): GameJwtPayload | null {
  // Chưa cấu hình secret thì từ chối mọi token (fail-closed) — tránh bị giả chữ ký bằng khóa rỗng.
  if (!JWT_SECRET) return null;
  try {
    const parts = token.split('.');
    if (parts.length !== 3) return null;
    const [headerSeg, payloadSeg, signatureSeg] = parts;

    const header = JSON.parse(base64UrlDecode(headerSeg).toString('utf8'));
    if (header?.alg !== 'HS256') return null;

    const expected = createHmac('sha256', JWT_SECRET)
      .update(`${headerSeg}.${payloadSeg}`)
      .digest();
    const actual = base64UrlDecode(signatureSeg);
    if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) {
      return null;
    }

    const payload = JSON.parse(base64UrlDecode(payloadSeg).toString('utf8')) as GameJwtPayload;
    if (payload.exp && payload.exp * 1000 <= Date.now()) return null;
    return payload;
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
