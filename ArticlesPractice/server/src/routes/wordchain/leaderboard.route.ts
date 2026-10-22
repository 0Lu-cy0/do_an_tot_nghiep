/**
 * Word Chain — Leaderboard route
 * GET /api/wordchain/leaderboard   — top 20 + personal rank (FR-14)
 * Yêu cầu tài khoản (authenticateProfile); hạng cá nhân lấy từ hồ sơ do
 * server resolve (req.profileId), không còn nhận ?userId= tự khai.
 * Bảng top 20 KHÔNG lọc hồ sơ khách lịch sử — dữ liệu cũ giữ nguyên.
 */

import { Router, Request, Response } from 'express';
import { pool } from '../../db';
import { getRankInfo } from './rank-system';
import { authenticateProfile } from '../../middleware/auth';

const router = Router();

// GET /leaderboard
router.get('/', authenticateProfile, async (req: Request, res: Response) => {
  try {
    const userId = req.profileId;

    // Top 20 by RP descending
    const topResult = await pool.query(
      `SELECT id, display_name, avatar, rp, wins, best_streak, total_words
       FROM profiles
       ORDER BY rp DESC, wins DESC
       LIMIT 20`
    );

    const top = topResult.rows.map((row, index) => {
      const rankInfo = getRankInfo(row.rp);
      return {
        rank: index + 1,
        id: row.id,
        displayName: row.display_name,
        avatar: row.avatar,
        rp: row.rp,
        tier: rankInfo.tier,
        level: rankInfo.level,
        rankName: rankInfo.name,
        wins: row.wins,
        bestStreak: row.best_streak,
        totalWords: row.total_words,
      };
    });

    // Personal rank if userId provided and not in top 20
    let me: { rank: number; rp: number; displayName: string; tier: string; rankName: string } | null = null;

    if (userId) {
      const isInTop = top.some(t => t.id === userId);

      if (!isInTop) {
        // WC-22: hạng cá nhân dùng CÙNG khoá sắp xếp với top 20 (rp DESC, wins DESC)
        // để không còn cảnh cùng một người có 2 hạng khác nhau ở 2 phần của response.
        const rankResult = await pool.query(
          `SELECT u.display_name, u.rp,
                  (SELECT COUNT(*) + 1 FROM profiles u2
                    WHERE u2.rp > u.rp OR (u2.rp = u.rp AND u2.wins > u.wins)) as rank
           FROM profiles u
           WHERE u.id = $1`,
          [userId]
        );

        if (rankResult.rows.length > 0) {
          const row = rankResult.rows[0];
          const rankInfo = getRankInfo(row.rp);
          me = {
            rank: parseInt(row.rank, 10),
            rp: row.rp,
            displayName: row.display_name,
            tier: rankInfo.tier,
            rankName: rankInfo.name,
          };
        }
      }
    }

    res.json({ top, me });
  } catch (err) {
    console.error('[WordChain] GET /leaderboard error:', err);
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: 'Lỗi lấy bảng xếp hạng' } });
  }
});

export default router;
