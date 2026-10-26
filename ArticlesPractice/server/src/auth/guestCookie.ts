/**
 * Cookie danh tính khách ẩn danh — đợt Trải nghiệm khách
 * (2026-10-26, GUEST-EXPERIENCE-CHECKPOINT mục 0/1).
 *
 * Cookie `guest_token` TÁCH HẲN khỏi `auth_token` của tài khoản:
 * - Đăng xuất (clearAuthCookie) KHÔNG xoá cookie khách — danh tính
 *   khách sống độc lập với phiên tài khoản.
 * - requireAuth / authenticateProfile không bao giờ đọc cookie này
 *   thành phiên tài khoản (chúng chỉ đọc `auth_token`).
 * JWT khách mang payload { profileId, isGuest: true } qua
 * signToken/verifyToken sẵn có (HS256, hết hạn 7 ngày như token
 * tài khoản). Cookie options cùng khuôn cookieConfig (httpOnly,
 * secure khi production, sameSite lax, path /).
 */

import { Response, CookieOptions } from 'express';

const GUEST_COOKIE_NAME = 'guest_token';
const GUEST_COOKIE_MAX_AGE = 7 * 24 * 60 * 60 * 1000; // 7 days in ms

function getGuestCookieOptions(): CookieOptions {
  const isProduction = process.env.NODE_ENV === 'production';

  return {
    httpOnly: true,
    secure: isProduction,
    sameSite: 'lax',
    path: '/',
    maxAge: GUEST_COOKIE_MAX_AGE,
  };
}

/** Set the guest identity JWT cookie on the response */
export function setGuestCookie(res: Response, token: string): void {
  res.cookie(GUEST_COOKIE_NAME, token, getGuestCookieOptions());
}

/**
 * Clear the guest identity cookie — chỉ dùng sau khi claim thành
 * công (danh tính khách đã nghỉ hưu: claimed_at đã set nên cookie
 * ở lại cũng không resolve được nữa; xoá cho sạch phía client).
 */
export function clearGuestCookie(res: Response): void {
  res.clearCookie(GUEST_COOKIE_NAME, {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    path: '/',
  });
}

export { GUEST_COOKIE_NAME };
