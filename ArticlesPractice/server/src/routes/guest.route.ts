/**
 * Guest Routes — /api/guest/* (đợt Trải nghiệm khách, 2026-10-26;
 * hợp đồng chốt ở GUEST-EXPERIENCE-CHECKPOINT mục 0/4).
 *
 * POST /session — cấp (201) hoặc tái dùng (200) danh tính khách
 *   ẩn danh: body { profileId, hasArticle, articleId }.
 * GET  /session — đọc danh tính hiện tại: 200 cùng shape, không
 *   có danh tính hợp lệ → 401 UNAUTHENTICATED.
 * POST /claim   — (bắt buộc phiên tài khoản) nhận dữ liệu khách
 *   về tài khoản hiện tại: { claimed, articlesMoved }, chạy lại
 *   → { claimed: false, articlesMoved: 0 } (idempotent).
 *
 * Danh tính khách sống trong cookie riêng `guest_token` (JWT
 * { profileId, isGuest: true }) trỏ tới một dòng profiles
 * is_guest=true, account_id NULL — xem services/guestIdentity.ts.
 */

import { Router, Request, Response } from 'express';
import rateLimit from 'express-rate-limit';
import { signToken } from '../auth/jwt';
import { setGuestCookie, clearGuestCookie } from '../auth/guestCookie';
import { requireAuth } from '../middleware/authMiddleware';
import { pool } from '../db';
import {
  createGuestProfile,
  resolveGuestProfile,
  getGuestArticleState,
  claimGuestIntoAccount,
} from '../services/guestIdentity';

const router = Router();

// Cấp danh tính là thao tác rẻ nhưng không để vòng lặp sinh hồ
// sơ vô hạn: trần 20 lần/giờ/IP, cùng khuôn rate-limit của
// auth.route (checkpoint mục 4).
const guestSessionLimiter = rateLimit({
  windowMs: 60 * 60 * 1000, // 1 hour
  max: 20,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    error: {
      code: 'RATE_LIMITED',
      message: 'Quá nhiều yêu cầu, vui lòng thử lại sau',
    },
  },
});

/** Shape session dùng chung cho POST/GET /session. */
async function sessionBody(profileId: string) {
  const article = await getGuestArticleState(profileId);
  return { profileId, hasArticle: article.hasArticle, articleId: article.articleId };
}

// ─── POST /session ──────────────────────────────────────────

router.post('/session', guestSessionLimiter, async (req: Request, res: Response): Promise<void> => {
  try {
    const existing = await resolveGuestProfile(req);
    if (existing) {
      res.status(200).json(await sessionBody(existing));
      return;
    }

    const profileId = await createGuestProfile();
    setGuestCookie(res, signToken({ profileId, isGuest: true }));
    res.status(201).json(await sessionBody(profileId));
  } catch (err) {
    console.error('[Guest] POST /session error:', (err as Error).message);
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: 'Không thể cấp danh tính khách' } });
  }
});

// ─── GET /session ───────────────────────────────────────────

router.get('/session', async (req: Request, res: Response): Promise<void> => {
  try {
    const profileId = await resolveGuestProfile(req);
    if (!profileId) {
      res.status(401).json({
        error: { code: 'UNAUTHENTICATED', message: 'Chưa có danh tính khách' },
      });
      return;
    }
    res.json(await sessionBody(profileId));
  } catch (err) {
    console.error('[Guest] GET /session error:', (err as Error).message);
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: 'Không thể đọc danh tính khách' } });
  }
});

// ─── POST /claim ────────────────────────────────────────────

router.post('/claim', requireAuth, async (req: Request, res: Response): Promise<void> => {
  try {
    const guestProfileId = await resolveGuestProfile(req);
    if (!guestProfileId) {
      res.json({ claimed: false, articlesMoved: 0 });
      return;
    }

    // requireAuth đã gắn accountId; profile tài khoản resolve
    // theo account_id như authenticateProfile vẫn làm.
    const profileRes = await pool.query(
      'SELECT id FROM profiles WHERE account_id = $1',
      [req.accountId]
    );
    if (profileRes.rows.length === 0) {
      // Tài khoản chưa có profile liên kết — không có đích để
      // nhận; coi như không claim được thay vì lỗi máy chủ.
      res.json({ claimed: false, articlesMoved: 0 });
      return;
    }

    const { articlesMoved } = await claimGuestIntoAccount(guestProfileId, profileRes.rows[0].id);
    // Danh tính khách đã nghỉ hưu (claimed_at đã set) — xoá
    // cookie cho sạch; để lại cũng vô hiệu.
    clearGuestCookie(res);
    res.json({ claimed: true, articlesMoved });
  } catch (err) {
    console.error('[Guest] POST /claim error:', (err as Error).message);
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: 'Không thể nhận dữ liệu khách' } });
  }
});

export default router;
