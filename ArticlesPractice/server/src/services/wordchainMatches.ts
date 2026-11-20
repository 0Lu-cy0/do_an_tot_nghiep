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

import { createId } from '@paralleldrive/cuid2';
import { pool } from '../db';
import { validateMode, validateParticipants } from '../routes/wordchain/validation';
import { calculateRankRp } from '../routes/wordchain/rank-system';
import { recordStreakActivityForProfile } from './streak';

// ─── Daily Chain (Đợt 2, WORDCHAIN-APPLY-DESIGN mục 5/5c) ──
// Hợp đồng đóng băng A↔B: payload cộng khối tuỳ chọn
//   daily?: { dateKey, level, startWord, challengeId: string | null, durationMs }
// và participants[].lifelinesUsed?: number (chỉ daily_chain mang).
// Khi có khối daily, hàm này ghi THÊM trong CÙNG transaction:
// 1 dòng word_chain_daily_attempts (+ 1 dòng
// word_chain_challenge_attempts nếu challengeId có) và chốt
// metadata của word_chain_sessions. Ván Daily có ĐÚNG 1
// participant người thật (không bot) nên validateParticipants
// (2–5 người, khuôn ván nhiều người) không áp cho mode này.

const DAILY_LEVELS = new Set(['A1', 'A2', 'B1', 'B2', 'C1']);
const DAILY_DATE_KEY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

interface DailyPayload {
  dateKey: string;
  level: string;
  startWord: string;
  challengeId: string | null;
  durationMs: number | null;
}

function isValidDailyDateKey(value: unknown): value is string {
  if (typeof value !== 'string' || !DAILY_DATE_KEY_PATTERN.test(value)) return false;
  const ms = Date.parse(`${value}T00:00:00.000Z`);
  return !Number.isNaN(ms) && new Date(ms).toISOString().slice(0, 10) === value;
}

/** Validate + chuẩn hoá khối daily của payload; null = payload không mang daily, string = thông điệp lỗi. */
function parseDailyPayload(raw: unknown): { daily: DailyPayload | null } | { error: string } {
  if (raw === undefined || raw === null) return { daily: null };
  if (typeof raw !== 'object' || Array.isArray(raw)) return { error: 'Khối daily không hợp lệ' };
  const d = raw as Record<string, unknown>;
  if (!isValidDailyDateKey(d.dateKey)) return { error: 'daily.dateKey phải là ngày hợp lệ dạng YYYY-MM-DD' };
  if (typeof d.level !== 'string' || !DAILY_LEVELS.has(d.level)) {
    return { error: 'daily.level phải thuộc A1, A2, B1, B2 hoặc C1' };
  }
  if (typeof d.startWord !== 'string' || d.startWord.length === 0 || d.startWord.length > 24) {
    return { error: 'daily.startWord không hợp lệ' };
  }
  let challengeId: string | null = null;
  if (d.challengeId !== undefined && d.challengeId !== null) {
    if (typeof d.challengeId !== 'string' || d.challengeId.length === 0) {
      return { error: 'daily.challengeId không hợp lệ' };
    }
    challengeId = d.challengeId;
  }
  let durationMs: number | null = null;
  if (d.durationMs !== undefined && d.durationMs !== null) {
    if (!Number.isInteger(d.durationMs) || (d.durationMs as number) < 0) {
      return { error: 'daily.durationMs phải là số nguyên không âm' };
    }
    durationMs = d.durationMs as number;
  }
  return {
    daily: { dateKey: d.dateKey, level: d.level, startWord: d.startWord, challengeId, durationMs },
  };
}

/**
 * Đợt 3 (WORDCHAIN-APPLY-DESIGN mục 10.5) — khối ranked tuỳ
 * chọn của payload: `ranked?: { levelCap }`, CHỈ solo_rank
 * mang (tầng socket game/index cộng vào saveMatchResults).
 * Đây là dữ kiện PHỤ (bracket của phiên, ghi vào metadata để
 * các đợt sau tách league theo bracket) nên validate NHẸ:
 * levelCap thuộc A1..C1 thì lấy, sai/thiếu/khối rác → BỎ QUA
 * (trả null) — TUYỆT ĐỐI không 422 cả trận vì metadata.
 * Không một dòng tính RP nào đọc giá trị này.
 */
function parseRankedLevelCap(raw: unknown): string | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const levelCap = (raw as Record<string, unknown>).levelCap;
  return typeof levelCap === 'string' && DAILY_LEVELS.has(levelCap) ? levelCap : null;
}

/**
 * Validate participants cho ván Daily: ĐÚNG 1 người thật, không
 * bot (createDailyGame không lấp bot). Các trường số giữ cùng
 * kỷ luật validateParticipants; lifelinesUsed là trường cộng
 * thêm chỉ mode này mang (số phao đã dùng trong ván).
 */
function validateDailyParticipants(participants: unknown): { valid: boolean; error?: string } {
  if (!Array.isArray(participants) || participants.length !== 1) {
    return { valid: false, error: 'participants của ván Daily phải có đúng 1 người chơi' };
  }
  const p = participants[0];
  if (!p || typeof p !== 'object' || p.isBot) {
    return { valid: false, error: 'participants của ván Daily phải là người chơi thật' };
  }
  if (typeof p.userId !== 'string' || p.userId.length === 0) {
    return { valid: false, error: 'userId của người chơi thật phải là chuỗi khác rỗng' };
  }
  if (!Number.isInteger(p.placement) || p.placement !== 1) {
    return { valid: false, error: 'placement của ván Daily phải là 1' };
  }
  const wordsCount = p.wordsCount ?? 0;
  if (!Number.isInteger(wordsCount) || wordsCount < 0 || wordsCount > 500) {
    return { valid: false, error: 'wordsCount phải là số nguyên từ 0 đến 500' };
  }
  const streak = p.streak ?? 0;
  if (!Number.isInteger(streak) || streak < 0 || streak > wordsCount) {
    return { valid: false, error: 'streak phải là số nguyên từ 0 đến wordsCount' };
  }
  const rareConnections = p.rareConnections ?? 0;
  if (!Number.isInteger(rareConnections) || rareConnections < 0 || rareConnections > wordsCount) {
    return { valid: false, error: 'rareConnections phải là số nguyên từ 0 đến wordsCount' };
  }
  const lifelinesUsed = p.lifelinesUsed ?? 0;
  if (!Number.isInteger(lifelinesUsed) || lifelinesUsed < 0 || lifelinesUsed > 500) {
    return { valid: false, error: 'lifelinesUsed phải là số nguyên từ 0 đến 500' };
  }
  return { valid: true };
}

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

    // Khối daily (tuỳ chọn, chỉ daily_chain mang): validate TRƯỚC
    // transaction — khối rác phải bị 422 chứ không ghi nửa vời.
    const parsedDaily = parseDailyPayload((body as any)?.daily);
    if ('error' in parsedDaily) {
      return errorResult(422, 'VALIDATION_ERROR', parsedDaily.error);
    }
    const daily = parsedDaily.daily;

    // Khối ranked (tuỳ chọn, chỉ solo_rank mang): validate nhẹ,
    // sai → bỏ qua lặng lẽ (xem parseRankedLevelCap) — không
    // bao giờ chặn lưu trận vì dữ kiện bracket phụ này.
    const rankedLevelCap = mode === 'solo_rank' ? parseRankedLevelCap((body as any)?.ranked) : null;

    // Validate participants: ván Daily đúng 1 người thật nên có
    // khuôn riêng; mọi mode khác giữ validateParticipants nguyên văn.
    const partResult = mode === 'daily_chain' || daily
      ? validateDailyParticipants(participants)
      : validateParticipants(participants);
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
    // Daily: metadata chốt { dailyDateKey, challengeId, startWord }
    // để truy vết lượt thuộc ngày/thử thách nào ngay từ dòng phiên;
    // solo_rank có ranked.levelCap hợp lệ: metadata { levelCap }
    // (Đợt 3 mục 10.5 — chỉ ghi dữ kiện bracket, league đợt này
    // chưa dùng); mode khác / ranked rác giữ NULL như trước.
    const sessionMetadata = daily
      ? JSON.stringify({
          dailyDateKey: daily.dateKey,
          challengeId: daily.challengeId,
          startWord: daily.startWord,
        })
      : rankedLevelCap
        ? JSON.stringify({ levelCap: rankedLevelCap })
        : null;
    await client.query(
      `INSERT INTO word_chain_sessions (session_id, room_code, mode, word_chain, metadata)
       VALUES ($1, $2, $3, $4, $5)`,
      [matchId, roomCode || null, mode, JSON.stringify(wordChain), sessionMetadata]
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

    // 5b. Daily Chain: ghi lượt Daily (+ lượt thử thách) trong
    // CÙNG transaction — trận đã lưu mà thiếu dòng daily (hoặc
    // ngược lại) là trạng thái không được phép tồn tại. Số liệu
    // lấy từ participant duy nhất; total_words là độ dài chuỗi
    // đầy đủ gồm cả từ mở đầu của seed.
    if (daily) {
      const sole = participants.find((p: any) => !p.isBot);
      const chainLength = sole.wordsCount || 0;
      const totalWords = Array.isArray(wordChain) ? wordChain.length : 0;
      const rareConnections =
        Number.isInteger(sole.rareConnections) && sole.rareConnections > 0 ? sole.rareConnections : 0;
      const lifelinesUsed =
        Number.isInteger(sole.lifelinesUsed) && sole.lifelinesUsed > 0 ? sole.lifelinesUsed : 0;
      const bestStreak = sole.streak || 0;
      let durationMs = daily.durationMs;
      if (durationMs === null) {
        const diff = new Date(endedAt).getTime() - new Date(startedAt).getTime();
        durationMs = Number.isFinite(diff) && diff > 0 ? Math.round(diff) : 0;
      }

      await client.query(
        `INSERT INTO word_chain_daily_attempts
           (id, profile_id, match_id, date_key, level, start_word, chain_length, total_words,
            rare_connections, lifelines_used, best_streak, duration_ms, word_chain)
         VALUES ($1, $2, $3, $4::date, $5, $6, $7, $8, $9, $10, $11, $12, $13)`,
        [
          createId(),
          sole.userId,
          matchId,
          daily.dateKey,
          daily.level,
          daily.startWord,
          chainLength,
          totalWords,
          rareConnections,
          lifelinesUsed,
          bestStreak,
          durationMs,
          JSON.stringify(wordChain),
        ]
      );

      if (daily.challengeId) {
        await client.query(
          `INSERT INTO word_chain_challenge_attempts
             (id, profile_id, match_id, challenge_id, chain_length, total_words,
              rare_connections, lifelines_used, best_streak, duration_ms, word_chain)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
          [
            createId(),
            sole.userId,
            matchId,
            daily.challengeId,
            chainLength,
            totalWords,
            rareConnections,
            lifelinesUsed,
            bestStreak,
            durationMs,
            JSON.stringify(wordChain),
          ]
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

    // 7. Streak (050): ván đã chốt = một đơn vị Nối Từ cho mỗi
    // người chơi là tài khoản thật. Best-effort SAU COMMIT như
    // ghi vocab: hàm ghi tự tra account_id từ profile (hồ sơ
    // khách/bot tự bỏ qua), chống trùng theo ref
    // `${matchId}:${profileId}`, và nuốt lỗi — lỗi streak
    // không bao giờ làm mất trận đã lưu. occurred_at lấy theo
    // thời điểm kết thúc ván của payload (lưu lại/lặp lại sau
    // đó không dời ngày luyện của ván).
    try {
      const ended = new Date(endedAt);
      const occurredAt = Number.isNaN(ended.getTime()) ? undefined : ended;
      const seenProfiles = new Set<string>();
      for (const p of participants) {
        if (p.isBot || !p.userId || seenProfiles.has(p.userId)) continue;
        seenProfiles.add(p.userId);
        await recordStreakActivityForProfile(
          p.userId,
          'wordchain',
          `${matchId}:${p.userId}`,
          occurredAt
        );
      }
    } catch (streakErr) {
      console.error('[WordChain] saveMatchResult streak recording error (match already saved):', streakErr);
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
