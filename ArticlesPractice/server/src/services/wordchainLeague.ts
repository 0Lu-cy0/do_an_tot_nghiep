/**
 * Word Chain — League tuần (Đợt 3, WORDCHAIN-APPLY-DESIGN
 * mục 10, 2026-10-28).
 *
 * Quyết định đã chốt:
 * - MỘT bảng league tuần duy nhất trên RP tuần (không tách
 *   bracket đợt này: RP là một thang chung; bracket của các
 *   phiên ranked đã qua không tồn tại trong dữ liệu).
 * - RP tuần = SUM(rp_delta) của các phiên solo_rank có
 *   game_sessions.ended_at trong cửa sổ tuần; matchesPlayed
 *   = số phiên đó. RP tuần âm hiển thị nguyên giá trị.
 * - Cửa sổ tuần: giờ Việt Nam, thứ Hai 00:00 (VN) → thứ Hai
 *   kế tiếp 00:00 (VN), đổi sang mốc UTC phía service
 *   (vnWeekWindow).
 * - Lọc B4b Y NGUYÊN BXH tổng: cùng CTE `eligible` của
 *   routes/wordchain/leaderboard.route.ts (loại khách chưa
 *   claim + email/profile kiểm thử từ leaderboardExclusions
 *   — import, không chép danh sách). Hạng và `me` tính trên
 *   tập đã lọc; người gọi bị lọc hoặc chưa đấu ranked tuần
 *   này → me = null.
 * - Thứ tự: weeklyRp DESC, matchesPlayed DESC,
 *   profiles.created_at ASC, id ASC; hạng = ROW_NUMBER;
 *   top 50. lastWeek của từng dòng + me tính bằng cùng công
 *   thức trên cửa sổ tuần trước, cùng tập lọc.
 * - League chỉ hiển thị thi đua: không cộng/trừ RP, không
 *   thưởng/phạt, không lên/xuống hạng.
 */

import { pool } from '../db';
import {
  LEADERBOARD_EXCLUDED_EMAILS,
  LEADERBOARD_EXCLUDED_PROFILE_IDS,
} from '../routes/wordchain/leaderboardExclusions';

export interface LeagueServiceResult {
  status: number;
  body: any;
}

function errorResult(status: number, code: string, message: string): LeagueServiceResult {
  return { status, body: { error: { code, message } } };
}

// ─── Cửa sổ tuần (giờ Việt Nam) ──────────────────────────

const DAY_MS = 86_400_000;
/** VN = UTC+7 quanh năm (không DST) — mốc 00:00 VN = 17:00 UTC ngày trước. */
const VN_OFFSET_MS = 7 * 3_600_000;

export interface WeekWindow {
  /** dateKey (YYYY-MM-DD, lịch VN) của thứ Hai đầu tuần. */
  startKey: string;
  /** dateKey của Chủ nhật — ngày cuối tuần, để hiển thị. */
  endKey: string;
  /** Mốc UTC của thứ Hai 00:00 VN (đầu cửa sổ, inclusive). */
  startUtc: Date;
  /** Mốc UTC của thứ Hai kế tiếp 00:00 VN (cuối cửa sổ, exclusive). */
  endUtc: Date;
}

function msToDateKey(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

/** dateKey lịch VN của một instant — qua Intl như vnDateKey của dailySeed. */
function vnDateKeyOf(now: Date): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Ho_Chi_Minh',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);
}

/**
 * Cửa sổ tuần VN chứa `now`, lệch `offset` tuần (0 = tuần
 * này, −1 = tuần trước). Thuần — không chạm DB/mạng.
 * Ví dụ khoá: 2026-10-28 (thứ Tư) → startKey 2026-10-26,
 * endKey 2026-11-01, [startUtc, endUtc) đúng 7 ngày.
 */
export function vnWeekWindow(offset: number, now: Date = new Date()): WeekWindow {
  const todayKey = vnDateKeyOf(now);
  const todayMs = Date.parse(`${todayKey}T00:00:00.000Z`);
  // Thứ trong tuần của ngày lịch: Mon=0 … Sun=6 (getUTCDay trên
  // mốc UTC của chính dateKey cho đúng thứ của ngày lịch đó).
  const dow = (new Date(todayMs).getUTCDay() + 6) % 7;
  const mondayMs = todayMs - dow * DAY_MS + Math.trunc(offset) * 7 * DAY_MS;
  const startUtcMs = mondayMs - VN_OFFSET_MS;
  return {
    startKey: msToDateKey(mondayMs),
    endKey: msToDateKey(mondayMs + 6 * DAY_MS),
    startUtc: new Date(startUtcMs),
    endUtc: new Date(startUtcMs + 7 * DAY_MS),
  };
}

// ─── Truy vấn một cửa sổ tuần ────────────────────────────

/**
 * SQL xếp hạng một cửa sổ tuần — DÙNG CHUNG cho cửa sổ được
 * yêu cầu và cửa sổ tuần trước (chỉ khác tham số mốc giờ và
 * mệnh đề lọc cuối):
 * - $1: người gọi (kiểu 'caller') hoặc danh sách id cần tra
 *   lastWeek (kiểu 'ids'); $2/$3: danh sách loại trừ B4b;
 *   $4/$5: [startUtc, endUtc).
 * - CTE `eligible` chép ĐÚNG khuôn leaderboard.route.ts
 *   (cùng danh sách import từ leaderboardExclusions).
 * - filterMode 'caller': trả top 50 + dòng của người gọi kể
 *   cả ngoài top (WHERE rn <= 50 OR id = $1).
 * - filterMode 'ids': trả các dòng thuộc $1 (ANY) — hạng vẫn
 *   là ROW_NUMBER trên TOÀN tập đã lọc của cửa sổ đó.
 */
function rankedWindowSql(filterMode: 'caller' | 'ids'): string {
  const tail =
    filterMode === 'caller' ? 'WHERE rn <= 50 OR id = $1' : 'WHERE id = ANY($1::text[])';
  return `
    WITH eligible AS (
      SELECT p.id, p.display_name, p.avatar, p.created_at
      FROM profiles p
      LEFT JOIN accounts a ON a.id = p.account_id
      WHERE
        NOT (
          (p.is_guest = true AND p.claimed_at IS NULL)
          OR p.account_id IS NULL
        )
        AND NOT (
          a.email IS NOT NULL
          AND LOWER(a.email::text) = ANY($2::text[])
        )
        AND p.id <> ALL($3::text[])
    ),
    weekly AS (
      SELECT e.id, e.display_name, e.avatar, e.created_at,
             COALESCE(SUM(sp.rp_delta), 0)::int AS weekly_rp,
             COUNT(*)::int AS matches_played
      FROM eligible e
      JOIN word_chain_session_players sp ON sp.profile_id = e.id
      JOIN word_chain_sessions wcs ON wcs.session_id = sp.session_id AND wcs.mode = 'solo_rank'
      JOIN game_sessions gs ON gs.id = sp.session_id
      WHERE gs.ended_at >= $4 AND gs.ended_at < $5
      GROUP BY e.id, e.display_name, e.avatar, e.created_at
    ),
    ranked AS (
      SELECT id, display_name, avatar, weekly_rp, matches_played,
             ROW_NUMBER() OVER (
               ORDER BY weekly_rp DESC, matches_played DESC, created_at ASC, id ASC
             ) AS rn,
             COUNT(*) OVER () AS total_players
      FROM weekly
    )
    SELECT id, display_name, avatar, weekly_rp, matches_played, rn, total_players
    FROM ranked
    ${tail}
    ORDER BY rn ASC`;
}

interface RankedRow {
  id: string;
  displayName: string;
  avatar: string | null;
  weeklyRp: number;
  matchesPlayed: number;
  rank: number;
}

function toRankedRow(r: any): RankedRow {
  return {
    id: String(r.id),
    displayName: r.display_name,
    avatar: r.avatar ?? null,
    weeklyRp: Number(r.weekly_rp),
    matchesPlayed: Number(r.matches_played),
    rank: Number(r.rn),
  };
}

async function fetchRankedWindow(
  window: WeekWindow,
  filterMode: 'caller' | 'ids',
  firstParam: string | string[],
): Promise<{ rows: RankedRow[]; totalPlayers: number }> {
  const res = await pool.query(rankedWindowSql(filterMode), [
    firstParam,
    [...LEADERBOARD_EXCLUDED_EMAILS],
    [...LEADERBOARD_EXCLUDED_PROFILE_IDS],
    window.startUtc.toISOString(),
    window.endUtc.toISOString(),
  ]);
  const rows = res.rows.map(toRankedRow);
  const totalPlayers = res.rows.length > 0 ? Number(res.rows[0].total_players) : 0;
  return { rows, totalPlayers };
}

// ─── League tuần (GET /leaderboard/week) ─────────────────

/**
 * League của tuần được yêu cầu ('current' mặc định |
 * 'previous'; giá trị khác → 422 VALIDATION_ERROR), kèm
 * lastWeek (cửa sổ ngay trước cửa sổ được yêu cầu) cho từng
 * dòng top 50 + dòng me.
 */
export async function getWeeklyLeague(
  profileId: string,
  weekParam?: unknown,
  now: Date = new Date(),
): Promise<LeagueServiceResult> {
  const which = weekParam === undefined || weekParam === null || weekParam === '' ? 'current' : weekParam;
  if (which !== 'current' && which !== 'previous') {
    return errorResult(422, 'VALIDATION_ERROR', "week chỉ nhận 'current' hoặc 'previous'");
  }

  try {
    const offset = which === 'current' ? 0 : -1;
    const window = vnWeekWindow(offset, now);
    const lastWindow = vnWeekWindow(offset - 1, now);

    const { rows, totalPlayers } = await fetchRankedWindow(window, 'caller', profileId);
    const entryRows = rows.filter(r => r.rank <= 50);
    const myRow = rows.find(r => r.id === profileId) ?? null;

    // lastWeek chỉ cần cho các hồ sơ đang hiển thị (top 50 +
    // me) — vẫn xếp hạng trên toàn tập lọc của tuần trước.
    const lookupIds = [...new Set([...entryRows.map(r => r.id), ...(myRow ? [myRow.id] : [])])];
    const lastById = new Map<string, { rank: number; weeklyRp: number; matchesPlayed: number }>();
    if (lookupIds.length > 0) {
      const { rows: lastRows } = await fetchRankedWindow(lastWindow, 'ids', lookupIds);
      for (const r of lastRows) {
        lastById.set(r.id, { rank: r.rank, weeklyRp: r.weeklyRp, matchesPlayed: r.matchesPlayed });
      }
    }
    const lastWeekOf = (id: string) => lastById.get(id) ?? null;

    const entries = entryRows.map(r => ({
      rank: r.rank,
      id: r.id,
      displayName: r.displayName,
      avatar: r.avatar,
      weeklyRp: r.weeklyRp,
      matchesPlayed: r.matchesPlayed,
      lastWeek: lastWeekOf(r.id),
    }));

    const me = myRow
      ? {
          rank: myRow.rank,
          weeklyRp: myRow.weeklyRp,
          matchesPlayed: myRow.matchesPlayed,
          lastWeek: lastWeekOf(myRow.id),
        }
      : null;

    return {
      status: 200,
      body: {
        week: { which, startKey: window.startKey, endKey: window.endKey },
        totalPlayers,
        entries,
        me,
      },
    };
  } catch (err) {
    console.error('[WordChainLeague] getWeeklyLeague error:', err);
    return errorResult(500, 'INTERNAL_ERROR', 'Lỗi lấy league tuần');
  }
}
