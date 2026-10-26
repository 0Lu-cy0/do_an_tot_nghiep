/**
 * Danh tính khách ẩn danh — đợt Trải nghiệm khách (2026-10-26,
 * GUEST-EXPERIENCE-CHECKPOINT mục 1/4).
 *
 * Hồ sơ khách là MỘT DÒNG profiles MỚI: account_id NULL,
 * display_name 'Khách', avatar '👤', is_guest = true (migration
 * 035). Điều kiện resolve DUY NHẤT là
 * `is_guest = true AND claimed_at IS NULL` — hồ sơ khách LỊCH SỬ
 * (thời Word Chain mở khách, is_guest mặc định false) TUYỆT ĐỐI
 * không bao giờ được resolve qua cơ chế này.
 *
 * Danh tính đi trong cookie riêng `guest_token` (JWT
 * { profileId, isGuest: true }) — xem auth/guestCookie.ts.
 */

import { Request } from 'express';
import { randomUUID as uuidv4 } from 'node:crypto';
import { pool } from '../db';
import { verifyToken } from '../auth/jwt';
import { GUEST_COOKIE_NAME } from '../auth/guestCookie';

/** Tạo một hồ sơ khách ẩn danh mới; trả profileId vừa chèn. */
export async function createGuestProfile(): Promise<string> {
  const id = uuidv4();
  await pool.query(
    `INSERT INTO profiles (id, display_name, avatar, rp, account_id, is_guest)
     VALUES ($1, 'Khách', '👤', 0, NULL, true)
     RETURNING id`,
    [id]
  );
  return id;
}

/**
 * Resolve danh tính khách từ cookie guest_token của request.
 * Trả profileId khi: cookie tồn tại, JWT hợp lệ, payload.isGuest
 * === true, và hồ sơ khớp điều kiện is_guest + claimed_at IS NULL.
 * Mọi trường hợp còn lại → null (fail-quiet như optional-auth:
 * cookie rác/hết hạn/đã claim đều chỉ là "không có khách").
 */
export async function resolveGuestProfile(req: Request): Promise<string | null> {
  const token = req.cookies?.[GUEST_COOKIE_NAME];
  if (!token || typeof token !== 'string') return null;

  try {
    const payload = verifyToken(token);
    if (payload.isGuest !== true || !payload.profileId) return null;

    const result = await pool.query(
      'SELECT id FROM profiles WHERE id = $1 AND is_guest = true AND claimed_at IS NULL',
      [payload.profileId]
    );
    if (result.rows.length === 0) return null;
    return result.rows[0].id as string;
  } catch {
    return null;
  }
}

export interface GuestArticleState {
  hasArticle: boolean;
  /** Id bài free của khách (bài sớm nhất); null khi chưa có bài. */
  articleId: string | null;
}

/** Trạng thái bài free của một hồ sơ khách — cho shape session. */
export async function getGuestArticleState(profileId: string): Promise<GuestArticleState> {
  const result = await pool.query(
    'SELECT id FROM practice_articles WHERE profile_id = $1 ORDER BY created_at ASC LIMIT 1',
    [profileId]
  );
  if (result.rows.length === 0) return { hasArticle: false, articleId: null };
  return { hasArticle: true, articleId: result.rows[0].id as string };
}

/**
 * Nhận toàn bộ dữ liệu của hồ sơ khách về tài khoản (claim) —
 * chạy trong MỘT transaction trên một client: chuyển chủ
 * practice_articles, article_progress, article_attempts, jobs
 * rồi đóng dấu claimed_at cho hồ sơ khách (hàng rào
 * `claimed_at IS NULL` trong WHERE giữ tính idempotent ở tầng
 * ghi; tầng resolve đã chặn khách claimed từ trước nên claim
 * chạy lại không tới được đây).
 *
 * Trả { articlesMoved } = số bài đã chuyển.
 */
export async function claimGuestIntoAccount(
  guestProfileId: string,
  accountProfileId: string
): Promise<{ articlesMoved: number }> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    const articles = await client.query(
      'UPDATE practice_articles SET profile_id = $1 WHERE profile_id = $2 RETURNING id',
      [accountProfileId, guestProfileId]
    );
    await client.query(
      'UPDATE article_progress SET profile_id = $1 WHERE profile_id = $2',
      [accountProfileId, guestProfileId]
    );
    await client.query(
      'UPDATE article_attempts SET profile_id = $1 WHERE profile_id = $2',
      [accountProfileId, guestProfileId]
    );
    await client.query(
      'UPDATE jobs SET profile_id = $1 WHERE profile_id = $2',
      [accountProfileId, guestProfileId]
    );
    await client.query(
      'UPDATE profiles SET claimed_at = now() WHERE id = $1 AND claimed_at IS NULL',
      [guestProfileId]
    );

    await client.query('COMMIT');
    return { articlesMoved: articles.rows.length };
  } catch (err) {
    try { await client.query('ROLLBACK'); } catch { /* transaction đã kết thúc */ }
    throw err;
  } finally {
    client.release();
  }
}
