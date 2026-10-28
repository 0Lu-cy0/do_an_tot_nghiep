/**
 * Service Daily Chain + Thách đấu Nối Từ — phía client (Đợt 2 áp
 * khuyến nghị Nối Từ, Mục 5d/6/7/8 của WORDCHAIN-APPLY-DESIGN.md).
 *
 * Hợp đồng REST (đóng băng, server/src/routes/wordchain/daily.route.ts):
 * - GET  /api/wordchain/daily/today        → tổng quan hôm nay
 * - GET  /api/wordchain/daily/me           → streak + lịch sử ngày của mình
 * - GET  /api/wordchain/daily/:dateKey     → các lượt của CHÍNH MÌNH ngày đó
 * - POST /api/wordchain/challenges         → tạo thử thách { dateKey, level }
 * - GET  /api/wordchain/challenges/:id     → bảng thử thách (cần tài khoản)
 * - GET  /api/wordchain/challenges/:id/public → bản tối thiểu cho khách
 *
 * Quy ước lỗi như services/vocab.ts: ném WordchainDailyApiError mang
 * status + code + message tiếng Việt từ server để màn hình hiển thị
 * trung thực. Mọi endpoint đều kèm credentials: 'include' (cookie JWT).
 */

// ─── Kiểu dữ liệu theo payload server (Mục 5d) ──────────────

/**
 * Trạng thái chuỗi Daily (Đợt 3, Mục 9): 'active' = hôm nay đã chơi;
 * 'alive' = chuỗi còn sống, kết thúc hôm qua, không nhờ freeze;
 * 'frozen' = chuỗi đang được freeze giữ; 'broken' = đã đứt (current
 * = 0 nhưng từng có lịch sử); 'new' = chưa chơi bao giờ.
 */
export type DailyStreakStatus = 'active' | 'alive' | 'frozen' | 'broken' | 'new';

/** Túi freeze của hồ sơ (Đợt 3, Mục 9): tối đa 2, +1 mỗi mốc 7 ngày chuỗi. */
export interface DailyFreezeInfo {
  available: number;
  totalGranted: number;
  totalUsed: number;
  lastUsedDateKey: string | null;
}

export interface DailyStreak {
  current: number;
  longest: number;
  /** Chỉ bản /daily/today chắc chắn có; /daily/me có thể thiếu. */
  playedToday?: boolean;
  /**
   * Đợt 3 (Mục 9): optional để tương thích ngược với payload cũ khi
   * FE/BE lệch phiên bản lúc deploy — vắng thì FE không hiện chip
   * freeze / ghi chú trạng thái, giữ nguyên hiển thị Đợt 2.
   */
  status?: DailyStreakStatus;
  /** Đợt 3 (Mục 9): thông tin túi freeze; optional như status. */
  freeze?: DailyFreezeInfo;
}

/** Kỷ lục của chính người chơi ở một (ngày, cấp). */
export interface DailyBest {
  chainLength: number;
  totalWords: number;
  rareConnections: number;
  lifelinesUsed: number;
  attempts: number;
}

export interface DailyTodayLevel {
  level: string;
  /** null khi pool chưa sẵn sàng (kèm poolReady: false ở cấp trên). */
  startWord: string | null;
  myBest: DailyBest | null;
}

export interface DailyTodayResponse {
  dateKey: string;
  dayNumber: number;
  streak: DailyStreak;
  levels: DailyTodayLevel[];
  /** false khi pool cấp chưa nạp xong phía server. */
  poolReady?: boolean;
}

export interface DailyHistoryDay {
  dateKey: string;
  level: string;
  attempts: number;
  bestChainLength: number;
}

export interface DailyMeResponse {
  streak: DailyStreak;
  days: DailyHistoryDay[];
}

/** Một lượt Daily đã lưu — chuỗi đầy đủ của CHÍNH người chơi. */
export interface DailyAttemptDetail {
  chainLength: number;
  totalWords: number;
  rareConnections: number;
  lifelinesUsed: number;
  durationMs: number;
  wordChain: string[];
  createdAt: string;
}

export interface DailyDayLevel {
  level: string;
  startWord: string | null;
  attempts: DailyAttemptDetail[];
}

export interface DailyDayResponse {
  dateKey: string;
  dayNumber: number;
  levels: DailyDayLevel[];
}

export interface CreateChallengeResult {
  id: string;
  dateKey: string;
  dayNumber: number;
  level: string;
  startWord: string;
  path: string;
}

/** Lượt tốt nhất của người tạo trong Daily gốc của thử thách. */
export interface ChallengeCreatorBest {
  chainLength: number;
  totalWords: number;
  rareConnections: number;
  lifelinesUsed: number;
  attempts?: number;
  durationMs?: number;
  createdAt?: string;
}

export interface ChallengeAttempt {
  profileId: string;
  displayName: string;
  avatar: string;
  chainLength: number;
  totalWords: number;
  rareConnections: number;
  lifelinesUsed: number;
  durationMs: number;
  createdAt: string;
  /**
   * Chuỗi của lượt — endpoint CHỈ kèm khi lượt là của chính người xem
   * hoặc người xem đã có lượt trong thử thách này (chống lộ đáp án
   * cho người chưa chơi). Vắng = không được xem, FE không hiển thị.
   */
  wordChain?: string[];
}

export interface ChallengeDetail {
  id: string;
  dateKey: string;
  dayNumber: number;
  level: string;
  startWord: string;
  creator: { id: string; displayName: string; avatar: string };
  creatorDailyBest: ChallengeCreatorBest | null;
  viewerHasPlayed: boolean;
  attempts: ChallengeAttempt[];
}

/** Bản công khai tối thiểu cho khách mở link thử thách (Mục 7). */
export interface ChallengePublic {
  id: string;
  dateKey: string;
  dayNumber: number;
  level: string;
  creator: { displayName: string; avatar: string };
}

// ─── Lỗi API ────────────────────────────────────────────────

export class WordchainDailyApiError extends Error {
  status: number;
  code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = 'WordchainDailyApiError';
    this.status = status;
    this.code = code;
  }
}

async function dailyFetch<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, {
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    ...init,
  });
  const body: unknown = await res.json().catch(() => null);
  if (!res.ok) {
    const err = (body as { error?: { code?: string; message?: string } } | null)?.error;
    throw new WordchainDailyApiError(
      res.status,
      err?.code ?? 'INTERNAL_ERROR',
      err?.message ?? `Yêu cầu thất bại (${res.status})`,
    );
  }
  return body as T;
}

// ─── Daily ──────────────────────────────────────────────────

export async function getDailyToday(): Promise<DailyTodayResponse> {
  return dailyFetch<DailyTodayResponse>('/api/wordchain/daily/today');
}

export async function getDailyMe(): Promise<DailyMeResponse> {
  return dailyFetch<DailyMeResponse>('/api/wordchain/daily/me');
}

export async function getDailyDay(dateKey: string): Promise<DailyDayResponse> {
  return dailyFetch<DailyDayResponse>(
    `/api/wordchain/daily/${encodeURIComponent(dateKey)}`,
  );
}

// ─── Thách đấu ──────────────────────────────────────────────

export async function createChallenge(body: {
  dateKey: string;
  level: string;
}): Promise<CreateChallengeResult> {
  return dailyFetch<CreateChallengeResult>('/api/wordchain/challenges', {
    method: 'POST',
    body: JSON.stringify(body),
  });
}

export async function getChallenge(id: string): Promise<ChallengeDetail> {
  return dailyFetch<ChallengeDetail>(
    `/api/wordchain/challenges/${encodeURIComponent(id)}`,
  );
}

export async function getChallengePublic(id: string): Promise<ChallengePublic> {
  return dailyFetch<ChallengePublic>(
    `/api/wordchain/challenges/${encodeURIComponent(id)}/public`,
  );
}
