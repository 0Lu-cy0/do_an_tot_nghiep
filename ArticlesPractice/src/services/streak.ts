/**
 * Service Streak (chuỗi ngày học) — phía client.
 *
 * Hợp đồng REST (thiết kế 2026-11-20, mục 4 + bổ sung mục 5):
 * - GET  /api/streak              → trạng thái streak đầy đủ (đã fold phía server)
 * - POST /api/streak/timezone     → báo múi giờ IANA của thiết bị { timezone }
 * - POST /api/streak/celebrate    → ghi đã ăn mừng mốc { milestone }
 * - POST /api/streak/repair-seen  → xác nhận đã thấy thông báo khôi phục
 *
 * Mọi endpoint bắt buộc đăng nhập (khách → 401). Quy ước lỗi như
 * services/wordchainDaily.ts: ném StreakApiError mang status + code
 * + message tiếng Việt từ server. Mọi request kèm credentials:
 * 'include' (cookie JWT).
 */

// ─── Kiểu dữ liệu theo payload server ───────────────────────

/** Trạng thái một ngày trong hàng tuần hiển thị (thứ Hai → Chủ Nhật). */
export type StreakWeekDayState =
  | 'done'
  | 'frozen'
  | 'repaired'
  | 'today'
  | 'missed'
  | 'future';

export interface StreakWeekDay {
  /** Ngày luyện YYYY-MM-DD (bucket 03:00 theo múi giờ người dùng). */
  date: string;
  state: StreakWeekDayState;
}

/** Lời mời khôi phục đang mở: đứt chuỗi nhưng còn trong hạn 48 giờ. */
export interface StreakRepairOffer {
  brokenStreak: number;
  /** Mốc hết hạn khôi phục (ISO 8601). */
  deadline: string;
  unitsDone: number;
  unitsNeeded: 2;
}

export interface StreakStatus {
  currentStreak: number;
  longestStreak: number;
  /** Chỉ đếm ngày có hoạt động thật — ngày đóng băng không vào. */
  totalDays: number;
  freezesAvailable: number;
  freezeCap: number;
  todayCounted: boolean;
  unitsToday: number;
  /** Mục tiêu ngày tách riêng (chỉ hiển thị, không trừng phạt). */
  dailyTarget: 2;
  timezone: string;
  week: StreakWeekDay[];
  repair: StreakRepairOffer | null;
  /**
   * Khôi phục VỪA được áp ở lần fold này (server chỉ trả khác null
   * cho tới khi FE gọi POST /api/streak/repair-seen) — bề mặt hoàn
   * thành dùng để hiện toast chúc mừng.
   */
  repairJustApplied: { restoredStreak: number } | null;
  /** Mốc cao nhất chưa ăn mừng mà streak hiện tại đã chạm; null = không có. */
  pendingMilestone: number | null;
  nextMilestone: number | null;
  daysToNextMilestone: number | null;
}

// ─── Lỗi API ────────────────────────────────────────────────

export class StreakApiError extends Error {
  status: number;
  code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = 'StreakApiError';
    this.status = status;
    this.code = code;
  }
}

async function streakFetch<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, {
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    ...init,
  });
  const body: unknown = await res.json().catch(() => null);
  if (!res.ok) {
    const err = (body as { error?: { code?: string; message?: string } } | null)?.error;
    throw new StreakApiError(
      res.status,
      err?.code ?? 'INTERNAL_ERROR',
      err?.message ?? `Yêu cầu thất bại (${res.status})`,
    );
  }
  return body as T;
}

// ─── Endpoints ──────────────────────────────────────────────

export async function getStreak(): Promise<StreakStatus> {
  return streakFetch<StreakStatus>('/api/streak');
}

export async function reportTimezone(timezone: string): Promise<{ timezone: string }> {
  return streakFetch<{ timezone: string }>('/api/streak/timezone', {
    method: 'POST',
    body: JSON.stringify({ timezone }),
  });
}

export async function celebrateMilestone(milestone: number): Promise<unknown> {
  return streakFetch<unknown>('/api/streak/celebrate', {
    method: 'POST',
    body: JSON.stringify({ milestone }),
  });
}

export async function markRepairSeen(): Promise<unknown> {
  return streakFetch<unknown>('/api/streak/repair-seen', {
    method: 'POST',
    body: JSON.stringify({}),
  });
}
