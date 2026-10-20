/**
 * Word Chain — Matches route
 * POST /api/wordchain/matches/save   — save match results (FR-06, SR-02)
 * GET  /api/wordchain/matches/history — get match history for a user
 */

import { Router, Request, Response, NextFunction } from 'express';
import { pool } from '../../db';
import { validateMode, validateParticipants } from './validation';
import { calculateNewRp } from './rank-system';
import { authenticateProfile } from '../../middleware/auth';

const router = Router();

/**
 * Middleware: verify shared secret (SR-02)
 * Only game-server should call matches/save
 */
function verifyInternalSecret(req: Request, res: Response, next: NextFunction) {
  const secret = process.env.WORDCHAIN_MATCHES_SAVE_SECRET;
  if (!secret || secret === 'change-me-to-a-real-secret') {
    console.warn('[WordChain] WORDCHAIN_MATCHES_SAVE_SECRET is not configured or using default placeholder!');
    res.status(500).json({
      error: {
        code: 'INTERNAL_ERROR',
        message: 'Cấu hình bảo mật chưa chính xác',
      },
    });
    return;
  }

  const authHeader = req.headers['x-internal-secret'] as string;
  if (authHeader !== secret) {
    res.status(401).json({ error: { code: 'UNAUTHORIZED', message: 'Unauthorized' } });
    return;
  }

  next();
}

// POST /matches/save — Save match results (internal only)
router.post('/save', verifyInternalSecret, async (req: Request, res: Response) => {
  const client = await pool.connect();

  try {
    const { matchId, mode, roomCode, wordChain, startedAt, endedAt, participants } = req.body;

    // Validate mode
    const modeResult = validateMode(mode);
    if (!modeResult.valid) {
      res.status(422).json({ error: { code: 'VALIDATION_ERROR', message: modeResult.error } });
      return;
    }

    // Validate participants
    const partResult = validateParticipants(participants);
    if (!partResult.valid) {
      res.status(422).json({ error: { code: 'VALIDATION_ERROR', message: partResult.error } });
      return;
    }

    if (!matchId || !wordChain || !startedAt || !endedAt) {
      res.status(422).json({ error: { code: 'VALIDATION_ERROR', message: 'Thiếu thông tin trận đấu' } });
      return;
    }

    // Check for duplicate (409 Conflict)
    const existingMatch = await client.query('SELECT id FROM game_sessions WHERE id = $1', [matchId]);
    if (existingMatch.rows.length > 0) {
      res.status(409).json({ error: { code: 'CONFLICT', message: 'Session đã tồn tại' } });
      return;
    }

    await client.query('BEGIN');

    // 1. Create a game_sessions row
    await client.query(
      `INSERT INTO game_sessions (id, game_type_id, started_at, ended_at, metadata)
       VALUES ($1, 'word_chain', $2, $3, NULL)`,
      [matchId, new Date(startedAt), new Date(endedAt)]
    );

    // 2. Create a word_chain_sessions row
    await client.query(
      `INSERT INTO word_chain_sessions (session_id, room_code, mode, word_chain, metadata)
       VALUES ($1, $2, $3, $4, NULL)`,
      [matchId, roomCode || null, mode, JSON.stringify(wordChain)]
    );

    // 3. Process each participant
    for (const p of participants) {
      let rpBefore: number | null = null;
      let rpDelta: number | null = null;
      let rpAfter: number | null = null;

      // Only calculate RP and update stats for real players (not bots)
      if (!p.isBot && p.userId) {
        if (mode === 'solo_rank') {
          // Get current RP
          const userResult = await client.query('SELECT rp, wins, best_streak, total_words FROM profiles WHERE id = $1', [p.userId]);
          if (userResult.rows.length > 0) {
            const user = userResult.rows[0];
            rpBefore = user.rp;
            const rpCalc = calculateNewRp(user.rp, p.placement);
            rpDelta = rpCalc.rpDelta;
            rpAfter = rpCalc.rpAfter;

            // Update user stats
            const isWin = p.placement === 1;
            const newWins = user.wins + (isWin ? 1 : 0);
            const newTotalWords = user.total_words + (p.wordsCount || 0);
            const newBestStreak = Math.max(user.best_streak, p.streak || 0);

            await client.query(
              `UPDATE profiles SET rp = $1, wins = $2, best_streak = $3, total_words = $4, updated_at = now()
               WHERE id = $5`,
              [rpAfter, newWins, newBestStreak, newTotalWords, p.userId]
            );
          }
        }

        // 4. Create a game_session_players row for this player
        await client.query(
          `INSERT INTO game_session_players (session_id, profile_id, placement, score, reward, metadata)
           VALUES ($1, $2, $3, $4, NULL, NULL)`,
          [matchId, p.userId, p.placement, p.wordsCount || 0]
        );

        // 5. Create a word_chain_session_players row for this player
        await client.query(
          `INSERT INTO word_chain_session_players (session_id, profile_id, rp_before, rp_delta, rp_after, words_count, is_bot)
           VALUES ($1, $2, $3, $4, $5, $6, $7)`,
          [matchId, p.userId, rpBefore, rpDelta, rpAfter, p.wordsCount || 0, false]
        );

        // 6. Record passive vocabulary encounters during gameplay
        if (Array.isArray(wordChain)) {
          for (const rawWord of wordChain) {
            if (typeof rawWord === 'string') {
              const word = rawWord.toLowerCase().trim();
              // Check if word exists in dict cache to maintain integrity
              const dictCheck = await client.query('SELECT word FROM word_definitions WHERE word = $1', [word]);
              if (dictCheck.rows.length > 0) {
                const vocabId = `uv_${p.userId}_${word}`;
                await client.query(
                  `INSERT INTO user_vocabularies (id, profile_id, word, learning_state, mastery_level, is_saved, encounter_count, last_encountered_at, source_game, source_session)
                   VALUES ($1, $2, $3, 'NEW', 0, false, 1, now(), 'word_chain', $4)
                   ON CONFLICT (profile_id, word) DO UPDATE SET
                     encounter_count = user_vocabularies.encounter_count + 1,
                     last_encountered_at = now(),
                     source_session = EXCLUDED.source_session,
                     source_game = EXCLUDED.source_game`,
                  [vocabId, p.userId, word, matchId]
                );
              }
            }
          }
        }
      }
    }

    await client.query('COMMIT');
    res.status(201).json({ matchId });
  } catch (err) {
    await client.query('ROLLBACK');
    console.error('[WordChain] POST /matches/save error:', err);
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: 'Lỗi lưu trận đấu' } });
  } finally {
    client.release();
  }
});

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

    const limit = Math.min(parseInt(req.query.limit as string, 10) || 20, 50);

    const result = await pool.query(
      `SELECT wcs.session_id AS id, wcs.mode, wcs.word_chain, gs.started_at, gs.ended_at,
              wcsp.placement, wcsp.rp_before, wcsp.rp_delta, wcsp.rp_after, wcsp.words_count
       FROM word_chain_session_players wcsp
       JOIN word_chain_sessions wcs ON wcs.session_id = wcsp.session_id
       JOIN game_sessions gs ON gs.id = wcs.session_id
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
