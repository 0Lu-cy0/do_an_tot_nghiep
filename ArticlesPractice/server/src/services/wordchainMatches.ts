/**
 * Word Chain — Matches service
 * Logic lưu kết quả trận đấu (FR-06), tách nguyên vẹn từ handler
 * POST /api/wordchain/matches/save cũ trong routes/wordchain/matches.route.ts.
 *
 * Sau khi gộp game-server vào cùng tiến trình với server chính, game gọi
 * TRỰC TIẾP hàm này — không còn endpoint HTTP nội bộ /matches/save và không
 * còn secret dùng chung giữa hai tiến trình.
 *
 * saveMatchResult trả { status, body } tương ứng đúng mã trạng thái và
 * shape body mà route cũ trả về:
 *   201 { matchId }
 *   409 { error: { code: 'CONFLICT', ... } }        — session đã tồn tại
 *   422 { error: { code: 'VALIDATION_ERROR', ... } } — dữ liệu không hợp lệ
 *   500 { error: { code: 'INTERNAL_ERROR', ... } }   — lỗi hệ thống
 */

import { pool } from '../db';
import { validateMode, validateParticipants } from '../routes/wordchain/validation';
import { calculateRankRp } from '../routes/wordchain/rank-system';

export interface SaveMatchResult {
  status: number;
  body: any;
}

function errorResult(status: number, code: string, message?: string): SaveMatchResult {
  return { status, body: { error: { code, message } } };
}

/**
 * Lưu kết quả một trận Word Chain: tạo session, cập nhật RP/thống kê cho
 * người chơi thật (chế độ solo_rank), và ghi nhận từ vựng đã gặp (best-effort
 * sau khi COMMIT — lỗi vocab không làm mất trận đã lưu).
 */
export async function saveMatchResult(body: unknown): Promise<SaveMatchResult> {
  let client;
  try {
    client = await pool.connect();
  } catch (err) {
    console.error('[WordChain] saveMatchResult error:', err);
    return errorResult(500, 'INTERNAL_ERROR', 'Lỗi lưu trận đấu');
  }

  let committed = false;

  try {
    const { matchId, mode, roomCode, wordChain, startedAt, endedAt, participants } = (body ?? {}) as any;

    // Validate mode
    const modeResult = validateMode(mode);
    if (!modeResult.valid) {
      return errorResult(422, 'VALIDATION_ERROR', modeResult.error);
    }

    // Validate participants
    const partResult = validateParticipants(participants);
    if (!partResult.valid) {
      return errorResult(422, 'VALIDATION_ERROR', partResult.error);
    }

    if (!matchId || !wordChain || !startedAt || !endedAt) {
      return errorResult(422, 'VALIDATION_ERROR', 'Thiếu thông tin trận đấu');
    }

    // WC-06: kiểm tra mọi người chơi thật đều tồn tại TRƯỚC khi mở transaction —
    // một userId rác không còn làm rollback cả trận của những người còn lại.
    const realUserIds = participants.filter((p: any) => !p.isBot).map((p: any) => p.userId);
    if (realUserIds.length > 0) {
      const found = await client.query('SELECT id FROM profiles WHERE id = ANY($1)', [realUserIds]);
      if (found.rows.length !== realUserIds.length) {
        return errorResult(422, 'VALIDATION_ERROR', 'Có người chơi không tồn tại');
      }
    }

    await client.query('BEGIN');

    // 1. Create a game_sessions row
    // WC-06: check trùng NGAY TRONG transaction bằng ON CONFLICT DO NOTHING —
    // hai lần lưu song song cùng matchId: một thắng, một nhận 409 (không còn 500).
    const sessionInsert = await client.query(
      `INSERT INTO game_sessions (id, game_type_id, started_at, ended_at, metadata)
       VALUES ($1, 'word_chain', $2, $3, NULL)
       ON CONFLICT (id) DO NOTHING
       RETURNING id`,
      [matchId, new Date(startedAt), new Date(endedAt)]
    );
    if (sessionInsert.rows.length === 0) {
      await client.query('ROLLBACK');
      return errorResult(409, 'CONFLICT', 'Session đã tồn tại');
    }

    // 2. Create a word_chain_sessions row
    await client.query(
      `INSERT INTO word_chain_sessions (session_id, room_code, mode, word_chain, metadata)
       VALUES ($1, $2, $3, $4, NULL)`,
      [matchId, roomCode || null, mode, JSON.stringify(wordChain)]
    );

    // 3. Process each participant
    // Số người thật của trận — đầu vào chọn bảng điểm RP (đúng 1 người
    // thật = ván toàn bot → bảng nhẹ tay; xem getRpDelta) VÀ điều kiện
    // thưởng nối chữ hiếm Pha 3 (chỉ ván ≥2 người thật mới thưởng).
    // withRpPreview đếm CÙNG một cách từ results và cùng đi qua
    // calculateRankRp nên số preview ở 'match:end' và số ghi ở đây
    // không thể lệch nhau.
    const realPlayerCount = participants.filter((p: any) => !p.isBot).length;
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
            // Pha 3: RP ghi thật = delta bảng hạng (calculateNewRp qua
            // calculateRankRp) + thưởng nối chữ hiếm của CHÍNH người
            // này (participants mang rareConnections từ kết quả ván;
            // thiếu/không hợp lệ → 0). Bot không vào nhánh này nên
            // không bao giờ nhận RP thưởng.
            const rareConnections = Number.isInteger(p.rareConnections) && p.rareConnections > 0 ? p.rareConnections : 0;
            const rpCalc = calculateRankRp(user.rp, p.placement, realPlayerCount, rareConnections);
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

      }
    }

    await client.query('COMMIT');
    committed = true;

    // 6. Record passive vocabulary encounters during gameplay
    // WC-06: chuyển ra SAU COMMIT, dạng best-effort (lỗi vocab không làm mất trận),
    // và gộp truy vấn: 1 SELECT cho cả chain + 1 INSERT nhiều dòng cho mỗi người
    // (bản cũ: tới 500 từ × N người query tuần tự trong cùng 1 transaction).
    try {
      if (Array.isArray(wordChain)) {
        const uniqueWords = [...new Set(
          wordChain.filter((w: unknown) => typeof w === 'string')
            .map((w: string) => w.toLowerCase().trim())
            .filter((w: string) => w.length > 0)
        )] as string[];

        if (uniqueWords.length > 0) {
          const dictResult = await pool.query(
            'SELECT word FROM word_definitions WHERE word = ANY($1)',
            [uniqueWords]
          );
          const knownWords = dictResult.rows.map((r: any) => r.word as string);

          if (knownWords.length > 0) {
            for (const p of participants) {
              if (p.isBot || !p.userId) continue;
              const values: string[] = [];
              const params: unknown[] = [];
              knownWords.forEach((word, i) => {
                const base = i * 4;
                values.push(`($${base + 1}, $${base + 2}, $${base + 3}, 'NEW', 0, false, 1, now(), 'word_chain', $${base + 4})`);
                params.push(`uv_${p.userId}_${word}`, p.userId, word, matchId);
              });
              await pool.query(
                `INSERT INTO user_vocabularies (id, profile_id, word, learning_state, mastery_level, is_saved, encounter_count, last_encountered_at, source_game, source_session)
                 VALUES ${values.join(', ')}
                 ON CONFLICT (profile_id, word) DO UPDATE SET
                   encounter_count = user_vocabularies.encounter_count + 1,
                   last_encountered_at = now(),
                   source_session = EXCLUDED.source_session,
                   source_game = EXCLUDED.source_game`,
                params
              );
            }
          }
        }
      }
    } catch (vocabErr) {
      console.error('[WordChain] saveMatchResult vocab recording error (match already saved):', vocabErr);
    }

    return { status: 201, body: { matchId } };
  } catch (err) {
    if (!committed) {
      await client.query('ROLLBACK').catch(() => {});
    }
    console.error('[WordChain] saveMatchResult error:', err);
    return errorResult(500, 'INTERNAL_ERROR', 'Lỗi lưu trận đấu');
  } finally {
    client.release();
  }
}
