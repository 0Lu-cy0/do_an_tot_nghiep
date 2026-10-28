/**
 * Service League tuần Nối Từ — phía client (Đợt 3 áp khuyến nghị
 * Nối Từ, Mục 10 của WORDCHAIN-APPLY-DESIGN.md).
 *
 * Hợp đồng REST (đóng băng, server/src/routes/wordchain/leaderboard.route.ts):
 * - GET /api/wordchain/leaderboard/week?week=current|previous
 *   → { week: { which, startKey, endKey }, totalPlayers,
 *       entries: [{ rank, id, displayName, avatar, weeklyRp,
 *                   matchesPlayed, lastWeek | null }],
 *       me: { rank, weeklyRp, matchesPlayed, lastWeek } | null }
 *
 * League tuần CHỈ là hiển thị thi đua trên RP đấu hạng trong cửa sổ
 * tuần (thứ Hai → Chủ nhật, giờ VN) — không cộng/trừ RP, không
 * thưởng/phạt. Khuôn lỗi nhân bản tối thiểu từ
 * services/wordchainDaily.ts (dailyFetch / WordchainDailyApiError)
 * với tên lỗi riêng cho miền league.
 */

// ─── Kiểu dữ liệu theo payload server (Mục 10) ──────────────

export type WeeklyLeagueWhich = 'current' | 'previous';

/** Hạng/RP của cùng một hồ sơ ở tuần trước (null = tuần trước không đấu hạng / bị lọc). */
export interface WeeklyLeagueLastWeek {
  rank: number;
  weeklyRp: number;
  matchesPlayed: number;
}

export interface WeeklyLeagueEntry {
  rank: number;
  id: string;
  displayName: string;
  avatar: string;
  weeklyRp: number;
  matchesPlayed: number;
  lastWeek: WeeklyLeagueLastWeek | null;
}

/** Dòng của chính người gọi khi không nằm trong entries (hoặc null khi chưa đấu / bị lọc). */
export interface WeeklyLeagueMe {
  rank: number;
  weeklyRp: number;
  matchesPlayed: number;
  lastWeek: WeeklyLeagueLastWeek | null;
}

export interface WeeklyLeagueResponse {
  week: { which: WeeklyLeagueWhich; startKey: string; endKey: string };
  totalPlayers: number;
  entries: WeeklyLeagueEntry[];
  me: WeeklyLeagueMe | null;
}

// ─── Chênh hạng so với tuần trước (hàm thuần, dùng chung) ────

/**
 * Chênh hạng của một dòng league so với tuần trước:
 * - chưa có lastWeek → 'mới' (người chơi mới của league tuần này);
 * - hạng không đổi → '—';
 * - hạng tăng (số hạng nhỏ đi) → '▲{n}'; hạng giảm → '▼{n}'.
 * n là độ chênh tuyệt đối giữa hai hạng.
 */
export function formatLeagueRankDelta(
  currentRank: number,
  lastWeek: WeeklyLeagueLastWeek | null | undefined,
): string {
  if (!lastWeek) return 'mới';
  const delta = lastWeek.rank - currentRank;
  if (delta === 0) return '—';
  return delta > 0 ? `▲${delta}` : `▼${-delta}`;
}

// ─── Lỗi API ────────────────────────────────────────────────

export class WordchainLeagueApiError extends Error {
  status: number;
  code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = 'WordchainLeagueApiError';
    this.status = status;
    this.code = code;
  }
}

async function leagueFetch<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, {
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    ...init,
  });
  const body: unknown = await res.json().catch(() => null);
  if (!res.ok) {
    const err = (body as { error?: { code?: string; message?: string } } | null)?.error;
    throw new WordchainLeagueApiError(
      res.status,
      err?.code ?? 'INTERNAL_ERROR',
      err?.message ?? `Yêu cầu thất bại (${res.status})`,
    );
  }
  return body as T;
}

// ─── League tuần ────────────────────────────────────────────

export async function getWeeklyLeague(
  week: WeeklyLeagueWhich = 'current',
): Promise<WeeklyLeagueResponse> {
  return leagueFetch<WeeklyLeagueResponse>(
    `/api/wordchain/leaderboard/week?week=${encodeURIComponent(week)}`,
  );
}
