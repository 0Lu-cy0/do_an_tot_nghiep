/**
 * Word Chain — Matches route
 * GET  /api/wordchain/matches/history — get match history for a user
 *
 * Việc lưu kết quả trận (trước đây là POST /matches/save nội bộ) đã chuyển
 * thành service dùng chung tại ../../services/wordchainMatches.ts —
 * game-server nay chạy cùng tiến trình và gọi trực tiếp saveMatchResult(),
 * không còn endpoint HTTP nội bộ hay secret dùng chung giữa hai tiến trình.
 */

import { Router, Request, Response } from 'express';
import { pool } from '../../db';
import { authenticateProfile } from '../../middleware/auth';

const router = Router();

// GET /matches/history?userId=xxx&limit=20
router.get('/history', authenticateProfile, async (req: Request, res: Response) => {
  try {
    const profileId = req.profileId!;
    const userIdQuery = req.query.userId as string | undefined;

    // Enforce requesting only own history
    if (userIdQuery && userIdQuery !== profileId) {
      res.status(403).json({
        error: {
          code: 'FORBIDDEN',
          message: 'Bạn chỉ có thể truy xuất lịch sử đấu của chính mình',
        },
      });
      return;
    }

    // WC-22: clamp limit vào [1, 50] — limit âm trước đây làm SQL lỗi → 500
    const limit = Math.min(50, Math.max(1, parseInt(req.query.limit as string, 10) || 20));

    // NOTE: placement nằm ở game_session_players (migration 007), KHÔNG có
    // trong word_chain_session_players — truy vấn wcsp.placement làm
    // PostgreSQL ném lỗi 42703 → endpoint trả 500 (giống lỗi đã vá ở users.route.ts).
    const result = await pool.query(
      `SELECT wcs.session_id AS id, wcs.mode, wcs.word_chain, gs.started_at, gs.ended_at,
              gsp.placement, wcsp.rp_before, wcsp.rp_delta, wcsp.rp_after, wcsp.words_count
       FROM word_chain_session_players wcsp
       JOIN word_chain_sessions wcs ON wcs.session_id = wcsp.session_id
       JOIN game_sessions gs ON gs.id = wcs.session_id
       JOIN game_session_players gsp
         ON gsp.session_id = wcsp.session_id AND gsp.profile_id = wcsp.profile_id
       WHERE wcsp.profile_id = $1
       ORDER BY gs.ended_at DESC
       LIMIT $2`,
      [profileId, limit]
    );

    res.json({
      history: result.rows.map(row => ({
        matchId: row.id,
        mode: row.mode,
        wordChain: row.word_chain,
        startedAt: row.started_at,
        endedAt: row.ended_at,
        placement: row.placement,
        rpBefore: row.rp_before,
        rpDelta: row.rp_delta,
        rpAfter: row.rp_after,
        wordsCount: row.words_count,
      })),
    });
  } catch (err) {
    console.error('[WordChain] GET /matches/history error:', err);
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: 'Lỗi lấy lịch sử' } });
  }
});

export default router;
