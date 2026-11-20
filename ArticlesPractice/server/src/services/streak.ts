/**
 * Streak luyện tập toàn cục — thiết kế:
 * research_notes/streak-implementation/2026-11-20-design.md
 * (user duyệt 20/11/2026, bản đầy đủ theo công thức nghiên cứu).
 *
 * Luật tính (mục 1 của thiết kế — file này là nơi thi hành):
 * - Một ngày luyện được tính khi tài khoản HOÀN THÀNH ≥1 đơn
 *   vị: lượt luyện bài (practice), phiên Học từ (vocab), ván
 *   Nối Từ (wordchain). Không cổng accuracy, không tính đăng
 *   nhập/mở bài/gõ dở. Khách không có streak.
 * - Ngày luyện chạy 03:00 → 03:00 theo múi giờ của tài khoản:
 *   bucket ngày = ngày lịch của (thời điểm − 3 giờ).
 * - Freeze: trần mặc định 2 (mốc streak 7 → vĩnh viễn 3);
 *   ngày trống còn ô thì tự phủ (streak +1, không vào
 *   total_days); nạp đầy lại vào thứ Hai mỗi tuần ISO.
 * - Đứt + khôi phục: ngày trống không còn ô phủ → đứt. Trong
 *   48 giờ kể từ cuối ngày lỡ, một ngày có ≥2 đơn vị thì
 *   streak được khôi phục; giới hạn 1 lần / 30 ngày.
 * - total_days chỉ đếm ngày có hoạt động thật; longest không
 *   bao giờ giảm; ngày hôm nay đang dở không bao giờ làm đứt.
 *
 * Kiến trúc: trạng thái streak KHÔNG lưu sẵn — `foldStreak`
 * là hàm THUẦN, xác định, tính lại từ (danh sách occurred_at,
 * repairs, freeze_cap, timezone, last_milestone, now). Tầng
 * DB (`getStreakState` và bạn bè) chạy fold trong transaction
 * có khoá dòng user_streaks, ghi lại repair mới (nếu fold
 * quyết định khôi phục) và trần freeze đã nâng — đúng mục 3
 * của thiết kế. Ghi hoạt động ở 3 điểm móc qua
 * `recordStreakActivity` — hàm này NUỐT lỗi: hỏng ghi streak
 * không bao giờ được làm hỏng luồng chính.
 */

import { pool } from '../db';

// ─── Kiểu dữ liệu ─────────────────────────────────────────

export type StreakActivityKind = 'practice' | 'vocab' | 'wordchain';

export interface StreakRepairRecord {
  /** Ngày luyện bị lỡ gây đứt, dạng 'YYYY-MM-DD' (bucket 03:00). */
  breakDay: string;
  restoredStreak: number;
  usedAt: Date;
}

export type StreakDayState = 'done' | 'frozen' | 'missed' | 'today' | 'future' | 'repaired';

export interface StreakWeekDay {
  date: string;
  state: StreakDayState;
}

export interface StreakPendingRepair {
  brokenStreak: number;
  /** ISO instant — hạn chót hoàn thành 2 đơn vị để khôi phục. */
  deadline: string;
  unitsDone: number;
  unitsNeeded: 2;
}

export interface FoldInput {
  occurredAts: Date[];
  repairs: StreakRepairRecord[];
  freezeCap: number;
  timeZone: string;
  lastMilestone: number;
  now: Date;
}

export interface FoldResult {
  /** Streak hiển thị (đã gồm hôm nay nếu hôm nay được tính). */
  currentStreak: number;
  longestStreak: number;
  totalDays: number;
  freezesAvailable: number;
  /** Trần freeze hiệu lực sau fold (3 nếu đã từng đạt mốc 7). */
  freezeCap: number;
  todayCounted: boolean;
  unitsToday: number;
  week: StreakWeekDay[];
  repair: StreakPendingRepair | null;
  /** Repair fold quyết định ghi NGAY (đủ điều kiện khôi phục). */
  repairToRecord: { breakDay: string; restoredStreak: number } | null;
  pendingMilestone: number | null;
  nextMilestone: number | null;
  daysToNextMilestone: number | null;
}

/** Hình dạng trả về của GET /api/streak (hợp đồng mục 4 + repairJustApplied của mục 5). */
export interface StreakStateResponse extends FoldResult {
  dailyTarget: 2;
  timezone: string;
  repairJustApplied: { restoredStreak: number } | null;
}

// ─── Hằng số luật ─────────────────────────────────────────

export const DAILY_TARGET = 2;
const REPAIR_UNITS_NEEDED = 2;
const REPAIR_WINDOW_MS = 48 * 60 * 60 * 1000;
const REPAIR_LIMIT_MS = 30 * 24 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
const BUCKET_SHIFT_MS = 3 * 60 * 60 * 1000; // ngày luyện bắt đầu 03:00
const BASE_MILESTONES = [3, 7, 14, 30, 50, 100, 200, 365];

export function isMilestone(n: number): boolean {
  return BASE_MILESTONES.includes(n) || (n > 365 && n % 100 === 0);
}

function highestMilestoneAtOrBelow(n: number): number | null {
  let best: number | null = null;
  for (const m of BASE_MILESTONES) {
    if (m <= n) best = m;
  }
  if (n > 365) {
    const hundred = Math.floor(n / 100) * 100;
    if (hundred >= 400) best = hundred;
  }
  return best;
}

function nextMilestoneAbove(n: number): number {
  for (const m of BASE_MILESTONES) {
    if (m > n) return m;
  }
  return (Math.floor(n / 100) + 1) * 100;
}

// ─── Toán ngày tháng theo múi giờ ─────────────────────────

const dtfCache = new Map<string, Intl.DateTimeFormat>();

function dayPartsFormatter(timeZone: string): Intl.DateTimeFormat {
  let dtf = dtfCache.get(timeZone);
  if (!dtf) {
    dtf = new Intl.DateTimeFormat('en-US', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hourCycle: 'h23',
    });
    dtfCache.set(timeZone, dtf);
  }
  return dtf;
}

interface LocalParts {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
}

function localParts(instant: Date, timeZone: string): LocalParts {
  const parts = dayPartsFormatter(timeZone).formatToParts(instant);
  const get = (type: string): number => {
    const p = parts.find((x) => x.type === type);
    return p ? Number(p.value) : 0;
  };
  return {
    year: get('year'),
    month: get('month'),
    day: get('day'),
    hour: get('hour') % 24,
    minute: get('minute'),
    second: get('second'),
  };
}

function pad2(n: number): string {
  return n < 10 ? `0${n}` : `${n}`;
}

function keyFromParts(year: number, month: number, day: number): string {
  return `${year}-${pad2(month)}-${pad2(day)}`;
}

/** Cộng n ngày vào một date key 'YYYY-MM-DD' (toán UTC thuần, không dính múi giờ). */
export function addDaysToKey(key: string, n: number): string {
  const [y, m, d] = key.split('-').map(Number);
  const t = new Date(Date.UTC(y, m - 1, d) + n * DAY_MS);
  return keyFromParts(t.getUTCFullYear(), t.getUTCMonth() + 1, t.getUTCDate());
}

/** Thứ trong tuần của date key: 0 = Chủ Nhật … 6 = Thứ Bảy. */
function utcDayOfWeek(key: string): number {
  const [y, m, d] = key.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
}

/** Thứ Hai của tuần ISO chứa date key. */
function mondayOfWeek(key: string): string {
  const dow = utcDayOfWeek(key);
  const sinceMonday = (dow + 6) % 7; // thứ Hai → 0, Chủ Nhật → 6
  return addDaysToKey(key, -sinceMonday);
}

/**
 * Bucket ngày luyện của một thời điểm: ngày lịch (theo timeZone)
 * của (thời điểm − 3 giờ). Hoạt động lúc 02:30 rạng sáng thuộc
 * về ngày luyện hôm trước — ân hạn cú đêm của thiết kế.
 */
export function practiceDayKey(instant: Date, timeZone: string): string {
  const shifted = new Date(instant.getTime() - BUCKET_SHIFT_MS);
  const p = localParts(shifted, timeZone);
  return keyFromParts(p.year, p.month, p.day);
}

/**
 * Instant bắt đầu một ngày luyện (03:00 giờ địa phương của
 * dateKey trong timeZone) — dùng để tính deadline khôi phục:
 * hạn chót = cuối ngày lỡ + 48 giờ = mốc bắt đầu của ngày
 * breakDay + 3 (vì ngày luyện D kết thúc ở 03:00 của D+1).
 * Đổi giờ tường → UTC bằng vòng lặp hiệu chỉnh offset Intl
 * (đúng cả khi có DST).
 */
export function practiceDayStartInstant(dateKey: string, timeZone: string): Date {
  const [y, m, d] = dateKey.split('-').map(Number);
  const targetWallAsUtc = Date.UTC(y, m - 1, d, 3, 0, 0);
  let guess = targetWallAsUtc;
  for (let i = 0; i < 3; i++) {
    const p = localParts(new Date(guess), timeZone);
    const actualWallAsUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
    const diff = targetWallAsUtc - actualWallAsUtc;
    if (diff === 0) break;
    guess += diff;
  }
  return new Date(guess);
}

// ─── Thuật toán fold (thuần) ──────────────────────────────

interface WalkOutcome {
  streak: number;
  longest: number;
  totalDays: number;
  freezes: number;
  cap: number;
  frozenDays: Set<string>;
  repairedDays: Set<string>;
  /** Lần đứt gần nhất trong lượt đi bộ (streak > 0 → 0). */
  lastBreak: { brokenStreak: number; breakDay: string } | null;
  /** Streak ngay sau khi xử lý xong từng ngày (để lấy restoredStreak ở ngày quay lại). */
  streakAfterDay: Map<string, number>;
}

/**
 * Một lượt đi bộ từ ngày hoạt động đầu tiên tới `throughKey`
 * (gồm cả ngày đó). repairsByBreakDay: cầu khôi phục đã ghi —
 * ngày trống là break_day của một repair thì KHÔNG đứt, và cả
 * đoạn ngày trống liên tiếp theo sau nó (trước ngày quay lại)
 * cũng được bắc cầu: cửa sổ khôi phục 48 giờ có thể chứa một
 * ngày trống nằm giữa ngày lỡ và ngày quay lại, lời hứa với
 * người học là "2 đơn vị trước deadline thì khôi phục".
 */
function runWalk(
  unitsByDay: Map<string, number>,
  firstDay: string,
  throughKey: string,
  repairsByBreakDay: Map<string, StreakRepairRecord>,
  initialCap: number
): WalkOutcome {
  let streak = 0;
  let longest = 0;
  let totalDays = 0;
  let cap = initialCap;
  let freezes = initialCap;
  let lastBreak: { brokenStreak: number; breakDay: string } | null = null;
  let bridgeActive = false;
  const frozenDays = new Set<string>();
  const repairedDays = new Set<string>();
  const streakAfterDay = new Map<string, number>();

  let day = firstDay;
  for (;;) {
    // Nạp freeze TRƯỚC khi xử lý ngày thứ Hai (tuần ISO mới).
    if (utcDayOfWeek(day) === 1) {
      freezes = cap;
    }
    const units = unitsByDay.get(day) ?? 0;
    if (units > 0) {
      bridgeActive = false;
      streak += 1;
      totalDays += 1;
      if (streak > longest) longest = streak;
    } else if (repairsByBreakDay.has(day) || bridgeActive) {
      // Ngày được bắc cầu bởi repair: không cộng, không đứt.
      if (repairsByBreakDay.has(day)) bridgeActive = true;
      repairedDays.add(day);
    } else if (streak > 0) {
      if (freezes > 0) {
        freezes -= 1;
        streak += 1;
        frozenDays.add(day);
        if (streak > longest) longest = streak;
      } else {
        lastBreak = { brokenStreak: streak, breakDay: day };
        streak = 0;
      }
    }
    // streak = 0 và ngày trống: không đốt freeze cho chuỗi đã đứt.
    if (streak >= 7 && cap < 3) {
      cap = 3; // mốc 7: trần freeze vĩnh viễn lên 3
    }
    streakAfterDay.set(day, streak);
    if (day === throughKey) break;
    day = addDaysToKey(day, 1);
  }

  return { streak, longest, totalDays, freezes, cap, frozenDays, repairedDays, lastBreak, streakAfterDay };
}

export function foldStreak(input: FoldInput): FoldResult {
  const { timeZone, now, lastMilestone } = input;
  const todayKey = practiceDayKey(now, timeZone);
  const yesterdayKey = addDaysToKey(todayKey, -1);

  // Bucket hoạt động theo ngày luyện; bỏ qua thời điểm tương
  // lai (lệch đồng hồ ở nguồn ghi) — chúng thuộc ngày sau.
  const unitsByDay = new Map<string, number>();
  for (const at of input.occurredAts) {
    if (at.getTime() > now.getTime()) continue;
    const key = practiceDayKey(at, timeZone);
    unitsByDay.set(key, (unitsByDay.get(key) ?? 0) + 1);
  }
  const activityDays = [...unitsByDay.keys()].sort();

  const buildWeek = (
    frozenDays: Set<string>,
    repairedDays: Set<string>
  ): StreakWeekDay[] => {
    const monday = mondayOfWeek(todayKey);
    const week: StreakWeekDay[] = [];
    for (let i = 0; i < 7; i++) {
      const date = addDaysToKey(monday, i);
      let state: StreakDayState;
      if (date > todayKey) state = 'future';
      else if (date === todayKey) state = 'today';
      else if (unitsByDay.has(date)) state = 'done';
      else if (frozenDays.has(date)) state = 'frozen';
      else if (repairedDays.has(date)) state = 'repaired';
      else state = 'missed';
      week.push({ date, state });
    }
    return week;
  };

  const finish = (
    walk: WalkOutcome,
    walkIncludesToday: boolean,
    repair: StreakPendingRepair | null,
    repairToRecord: FoldResult['repairToRecord']
  ): FoldResult => {
    const todayCounted = unitsByDay.has(todayKey);
    const currentStreak = walk.streak + (!walkIncludesToday && todayCounted ? 1 : 0);
    // total_days: walk đã tính hôm nay khi walkIncludesToday; ngược
    // lại cộng thêm nếu hôm nay có hoạt động thật.
    const finalTotal = walkIncludesToday
      ? walk.totalDays
      : walk.totalDays + (todayCounted ? 1 : 0);
    const longest = Math.max(walk.longest, currentStreak);
    const pending = highestMilestoneAtOrBelow(currentStreak);
    const pendingMilestone = pending !== null && pending > lastMilestone ? pending : null;
    const next = nextMilestoneAbove(currentStreak);
    return {
      currentStreak,
      longestStreak: longest,
      totalDays: finalTotal,
      freezesAvailable: walk.freezes,
      freezeCap: walk.cap,
      todayCounted,
      unitsToday: unitsByDay.get(todayKey) ?? 0,
      week: buildWeek(walk.frozenDays, walk.repairedDays),
      repair,
      repairToRecord,
      pendingMilestone,
      nextMilestone: next,
      daysToNextMilestone: next - currentStreak,
    };
  };

  const emptyWalk: WalkOutcome = {
    streak: 0,
    longest: 0,
    totalDays: 0,
    freezes: input.freezeCap,
    cap: input.freezeCap,
    frozenDays: new Set(),
    repairedDays: new Set(),
    lastBreak: null,
    streakAfterDay: new Map(),
  };

  if (activityDays.length === 0) {
    return finish(emptyWalk, false, null, null);
  }

  const firstDay = activityDays[0];
  const repairsByBreakDay = new Map<string, StreakRepairRecord>();
  for (const r of input.repairs) {
    repairsByBreakDay.set(r.breakDay, r);
  }

  // Lượt đi bộ chính: tới hết hôm qua (hôm nay đang dở, để riêng).
  // Mọi hoạt động đều rơi vào hôm nay → không có gì để đi bộ.
  const walk1 =
    firstDay <= yesterdayKey
      ? runWalk(unitsByDay, firstDay, yesterdayKey, repairsByBreakDay, input.freezeCap)
      : emptyWalk;

  // ── Khôi phục trực tiếp (mục 3 bước 3 của thiết kế) ──
  const brk = walk1.lastBreak;
  if (brk) {
    // Hạn chót = cuối ngày lỡ (03:00 của ngày hôm sau) + 48 giờ.
    const deadline = new Date(
      practiceDayStartInstant(addDaysToKey(brk.breakDay, 1), timeZone).getTime() +
        REPAIR_WINDOW_MS
    );
    // Ngày quay lại: ngày hoạt động đầu tiên sau break_day,
    // trong cửa sổ (break_day, break_day + 2], có ≥ 2 đơn vị.
    // Mọi đơn vị của các bucket ≤ break_day + 2 đều nằm trước
    // deadline theo cấu trúc bucket 03:00 — nên điều kiện khôi
    // phục xét theo THỜI ĐIỂM THẬT của hoạt động (mục 1 của
    // thiết kế), không theo thời điểm fold chạy: người học đã
    // làm đủ 2 đơn vị trong hạn thì được khôi phục kể cả khi
    // lần fold đầu tiên chạy sau deadline. Mốc now < deadline
    // chỉ quyết định còn CHÀO khôi phục (repair pending) hay
    // không.
    const lastWindowDay = addDaysToKey(brk.breakDay, 2);
    let returnDay: string | null = null;
    let unitsDone = 0;
    for (const d of activityDays) {
      if (d <= brk.breakDay || d > lastWindowDay) continue;
      const units = unitsByDay.get(d) ?? 0;
      if (units > unitsDone) unitsDone = Math.min(units, REPAIR_UNITS_NEEDED);
      if (returnDay === null && units >= REPAIR_UNITS_NEEDED) returnDay = d;
    }
    const usedRecently = input.repairs.some(
      (r) => now.getTime() - r.usedAt.getTime() < REPAIR_LIMIT_MS
    );
    {
      if (returnDay !== null && !usedRecently) {
        // Ghi repair rồi đi bộ lại với cầu vừa dựng. restoredStreak
        // = streak của lượt đi bộ đã khôi phục ngay sau ngày quay
        // lại — ở ca chuẩn (quay lại ngay ngày sau) nó đúng bằng
        // brokenStreak + 1 như công thức đơn giản hoá của thiết kế.
        const withRepair = new Map(repairsByBreakDay);
        withRepair.set(brk.breakDay, {
          breakDay: brk.breakDay,
          restoredStreak: 0, // giá trị thật lấy từ lượt đi bộ lại bên dưới
          usedAt: now,
        });
        const includesToday = returnDay === todayKey;
        const through = includesToday ? todayKey : yesterdayKey;
        const walk2 = runWalk(unitsByDay, firstDay, through, withRepair, input.freezeCap);
        const restoredStreak = walk2.streakAfterDay.get(returnDay) ?? walk2.streak;
        return finish(walk2, includesToday, null, {
          breakDay: brk.breakDay,
          restoredStreak,
        });
      }
      if (!usedRecently && now.getTime() < deadline.getTime()) {
        // Còn hạn nhưng chưa đủ 2 đơn vị trong một ngày → chào khôi phục.
        return finish(
          walk1,
          false,
          {
            brokenStreak: brk.brokenStreak,
            deadline: deadline.toISOString(),
            unitsDone,
            unitsNeeded: REPAIR_UNITS_NEEDED,
          },
          null
        );
      }
      // Đã dùng quyền khôi phục trong 30 ngày → đứt hẳn, không chào.
    }
  }

  return finish(walk1, false, null, null);
}

// ─── Tầng DB ──────────────────────────────────────────────

type Queryable = {
  query: (sql: string, params?: unknown[]) => Promise<{ rows: any[] }>;
};

/**
 * Ghi một đơn vị hoạt động đã hoàn thành. NUỐT LỖI tuyệt đối:
 * các điểm móc (attempt / phiên Học từ / ván Nối Từ) gọi hàm
 * này sau khi luồng chính đã thành công — lỗi ghi streak chỉ
 * được log, không bao giờ ném ra ngoài.
 */
export async function recordStreakActivity(
  accountId: string,
  kind: StreakActivityKind,
  refId: string | null,
  occurredAt?: Date
): Promise<void> {
  try {
    await pool.query(
      `INSERT INTO streak_activity (user_id, kind, ref_id, occurred_at)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (user_id, kind, ref_id) DO NOTHING`,
      [accountId, kind, refId, occurredAt ?? new Date()]
    );
  } catch (err) {
    console.error('[Streak] recordStreakActivity error:', err);
  }
}

/**
 * Ghi hoạt động cho một HỒ SƠ (profiles.id) — dùng ở điểm móc
 * Nối Từ, nơi danh tính sẵn có là profile. Chỉ ghi khi hồ sơ
 * gắn với tài khoản thật (account_id NOT NULL); khách/bot bỏ
 * qua. Nuốt lỗi như recordStreakActivity.
 */
export async function recordStreakActivityForProfile(
  profileId: string,
  kind: StreakActivityKind,
  refId: string | null,
  occurredAt?: Date
): Promise<void> {
  try {
    const res = await pool.query('SELECT account_id FROM profiles WHERE id = $1', [profileId]);
    const accountId = res.rows[0]?.account_id as string | null | undefined;
    if (!accountId) return;
    await recordStreakActivity(accountId, kind, refId, occurredAt);
  } catch (err) {
    console.error('[Streak] recordStreakActivityForProfile error:', err);
  }
}

/**
 * Backfill một lần cho mỗi tài khoản (fold gọi khi
 * user_streaks.backfilled_at còn NULL):
 * - practice: từ article_attempts, nối qua profiles.account_id,
 *   occurred_at = completed_at (013 đã bảo đảm cột tồn tại;
 *   COALESCE về created_at cho dữ liệu rất cũ).
 * - wordchain: từ game_sessions + game_session_players —
 *   ĐÂY là nơi ván thật được lưu (007); hai bảng
 *   matches/match_participants của 002 không còn đường ghi.
 * - vocab: KHÔNG backfill (dữ liệu cũ không có mốc "hoàn
 *   thành phiên" đáng tin — đúng thiết kế).
 * Idempotent nhờ ON CONFLICT (user_id, kind, ref_id).
 */
async function backfillStreakActivity(client: Queryable, accountId: string): Promise<void> {
  await client.query(
    `INSERT INTO streak_activity (user_id, kind, ref_id, occurred_at)
     SELECT p.account_id, 'practice', a.id::text, COALESCE(a.completed_at, a.created_at)
       FROM article_attempts a
       JOIN profiles p ON p.id = a.profile_id
      WHERE p.account_id = $1
     ON CONFLICT (user_id, kind, ref_id) DO NOTHING`,
    [accountId]
  );
  await client.query(
    `INSERT INTO streak_activity (user_id, kind, ref_id, occurred_at)
     SELECT p.account_id, 'wordchain', gs.id || ':' || gsp.profile_id, gs.ended_at
       FROM game_sessions gs
       JOIN game_session_players gsp ON gsp.session_id = gs.id
       JOIN profiles p ON p.id = gsp.profile_id
      WHERE p.account_id = $1 AND gs.game_type_id = 'word_chain'
     ON CONFLICT (user_id, kind, ref_id) DO NOTHING`,
    [accountId]
  );
}

interface UserStreakRow {
  timezone: string;
  freeze_cap: number;
  last_milestone: number;
  repair_unseen_streak: number | null;
  backfilled_at: Date | null;
}

/**
 * Nạp + fold + chốt các ghi phụ (repair mới, trần freeze nâng,
 * backfill) trong MỘT transaction có khoá dòng user_streaks.
 * Trả fold + dòng cấu hình (đã phản ánh các ghi phụ) để các
 * endpoint dùng tiếp.
 */
async function loadFoldAndPersist(
  client: Queryable & { query: (sql: string, params?: unknown[]) => Promise<{ rows: any[] }> },
  accountId: string
): Promise<{ row: UserStreakRow; fold: FoldResult }> {
  await client.query(
    `INSERT INTO user_streaks (user_id) VALUES ($1) ON CONFLICT (user_id) DO NOTHING`,
    [accountId]
  );
  const usRes = await client.query(
    `SELECT timezone, freeze_cap, last_milestone, repair_unseen_streak, backfilled_at
       FROM user_streaks WHERE user_id = $1 FOR UPDATE`,
    [accountId]
  );
  const row = usRes.rows[0] as UserStreakRow;

  if (!row.backfilled_at) {
    await backfillStreakActivity(client, accountId);
    await client.query(`UPDATE user_streaks SET backfilled_at = now() WHERE user_id = $1`, [
      accountId,
    ]);
    row.backfilled_at = new Date();
  }

  const actRes = await client.query(
    `SELECT occurred_at FROM streak_activity WHERE user_id = $1 ORDER BY occurred_at ASC`,
    [accountId]
  );
  const repRes = await client.query(
    `SELECT break_day::text AS break_day, restored_streak, used_at
       FROM streak_repairs WHERE user_id = $1 ORDER BY used_at ASC`,
    [accountId]
  );
  const repairs: StreakRepairRecord[] = repRes.rows.map((r: any) => ({
    breakDay: r.break_day as string,
    restoredStreak: Number(r.restored_streak),
    usedAt: new Date(r.used_at),
  }));

  const fold = foldStreak({
    occurredAts: actRes.rows.map((r: any) => new Date(r.occurred_at)),
    repairs,
    freezeCap: Number(row.freeze_cap),
    timeZone: row.timezone,
    lastMilestone: Number(row.last_milestone),
    now: new Date(),
  });

  if (fold.repairToRecord) {
    await client.query(
      `INSERT INTO streak_repairs (user_id, break_day, restored_streak)
       VALUES ($1, $2::date, $3)`,
      [accountId, fold.repairToRecord.breakDay, fold.repairToRecord.restoredStreak]
    );
    await client.query(`UPDATE user_streaks SET repair_unseen_streak = $2 WHERE user_id = $1`, [
      accountId,
      fold.repairToRecord.restoredStreak,
    ]);
    row.repair_unseen_streak = fold.repairToRecord.restoredStreak;
  }
  if (fold.freezeCap > Number(row.freeze_cap)) {
    await client.query(`UPDATE user_streaks SET freeze_cap = $2 WHERE user_id = $1`, [
      accountId,
      fold.freezeCap,
    ]);
    row.freeze_cap = fold.freezeCap;
  }
  await client.query(`UPDATE user_streaks SET updated_at = now() WHERE user_id = $1`, [accountId]);

  return { row, fold };
}

async function inTransaction<T>(fn: (client: any) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const out = await fn(client);
    await client.query('COMMIT');
    return out;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

/** GET /api/streak — trạng thái đầy đủ theo hợp đồng mục 4 + repairJustApplied. */
export async function getStreakState(accountId: string): Promise<StreakStateResponse> {
  return inTransaction(async (client) => {
    const { row, fold } = await loadFoldAndPersist(client, accountId);
    return {
      ...fold,
      dailyTarget: DAILY_TARGET,
      timezone: row.timezone,
      repairJustApplied:
        row.repair_unseen_streak !== null && row.repair_unseen_streak !== undefined
          ? { restoredStreak: Number(row.repair_unseen_streak) }
          : null,
    };
  });
}

/** POST /api/streak/timezone — route đã validate IANA trước khi gọi. */
export async function setStreakTimezone(
  accountId: string,
  timeZone: string
): Promise<{ timezone: string }> {
  await pool.query(
    `INSERT INTO user_streaks (user_id, timezone) VALUES ($1, $2)
     ON CONFLICT (user_id) DO UPDATE SET timezone = EXCLUDED.timezone, updated_at = now()`,
    [accountId, timeZone]
  );
  return { timezone: timeZone };
}

/**
 * POST /api/streak/celebrate — ghi nhận FE đã ăn mừng một cột
 * mốc: chỉ nâng last_milestone khi mốc hợp lệ, ≤ streak hiện
 * tại và > last_milestone đã lưu. Trả trạng thái rút gọn.
 */
export async function celebrateStreakMilestone(
  accountId: string,
  milestone: number
): Promise<{ currentStreak: number; lastMilestone: number; pendingMilestone: number | null }> {
  return inTransaction(async (client) => {
    const { row, fold } = await loadFoldAndPersist(client, accountId);
    let lastMilestone = Number(row.last_milestone);
    if (
      isMilestone(milestone) &&
      milestone <= fold.currentStreak &&
      milestone > lastMilestone
    ) {
      await client.query(`UPDATE user_streaks SET last_milestone = $2 WHERE user_id = $1`, [
        accountId,
        milestone,
      ]);
      lastMilestone = milestone;
    }
    const pending = highestMilestoneAtOrBelow(fold.currentStreak);
    return {
      currentStreak: fold.currentStreak,
      lastMilestone,
      pendingMilestone: pending !== null && pending > lastMilestone ? pending : null,
    };
  });
}

/** POST /api/streak/repair-seen — FE đã hiện toast khôi phục, xoá cờ chưa báo. */
export async function markStreakRepairSeen(accountId: string): Promise<{ ok: true }> {
  await pool.query(
    `INSERT INTO user_streaks (user_id) VALUES ($1) ON CONFLICT (user_id) DO NOTHING`,
    [accountId]
  );
  await pool.query(`UPDATE user_streaks SET repair_unseen_streak = NULL WHERE user_id = $1`, [
    accountId,
  ]);
  return { ok: true };
}
