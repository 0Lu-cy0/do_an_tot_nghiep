/**
 * guestSession — service mỏng cho danh tính khách ẩn danh (đợt
 * TRẢI NGHIỆM KHÁCH, 2026-10-26 — checkpoint quyết định 0/1).
 *
 * Danh tính khách sống trong cookie httpOnly `guest_token` phía
 * server (tách hẳn `auth_token`); FE không đọc/giữ token — chỉ gọi:
 *  - POST /api/guest/session: cấp danh tính mới (201) hoặc trả danh
 *    tính đang có (200). Body: { profileId, hasArticle, articleId }.
 *  - GET  /api/guest/session: cùng shape; chưa có danh tính hợp lệ
 *    → 401.
 *
 * hasArticle/articleId cho FE biết khách đã dùng bài free duy nhất
 * chưa và bài đó là bài nào (CreatePage + GuestLibraryPage dùng).
 *
 * Mọi lỗi (mạng, 4xx/5xx, shape lạ) đều rơi về null — danh tính
 * khách là lớp trải nghiệm, hỏng thì các trang khách hiển thị trạng
 * thái trống thay vì chặn cả trang.
 */

export interface GuestSession {
  profileId: string;
  hasArticle: boolean;
  articleId: string | null;
}

function asGuestSession(data: unknown): GuestSession | null {
  if (!data || typeof data !== 'object') return null;
  const { profileId, hasArticle, articleId } = data as Record<string, unknown>;
  if (typeof profileId !== 'string' || !profileId) return null;
  return {
    profileId,
    hasArticle: hasArticle === true,
    articleId: typeof articleId === 'string' && articleId ? articleId : null,
  };
}

/** Đảm bảo trình duyệt có danh tính khách (tạo mới nếu chưa có). */
export async function ensureGuestSession(): Promise<GuestSession | null> {
  try {
    const res = await fetch('/api/guest/session', {
      method: 'POST',
      credentials: 'include',
    });
    if (!res.ok) return null;
    return asGuestSession(await res.json().catch(() => null));
  } catch {
    return null;
  }
}

/** Đọc danh tính khách hiện tại; chưa có → null (không tự tạo). */
export async function fetchGuestSession(): Promise<GuestSession | null> {
  try {
    const res = await fetch('/api/guest/session', {
      credentials: 'include',
    });
    if (!res.ok) return null;
    return asGuestSession(await res.json().catch(() => null));
  } catch {
    return null;
  }
}
