/**
 * Word Chain — Streak freeze cho Daily Chain (Đợt 3,
 * WORDCHAIN-APPLY-DESIGN mục 9, 2026-10-28).
 *
 * Quy tắc freeze (chốt — ghi nguyên văn ở checkpoint + chữ FE):
 * 1. KIẾM: mỗi khi chuỗi hiện tại (run đang sống, tính cả ngày
 *    được freeze giữ) chạm một mốc bội số của 7 (7, 14, 21, …)
 *    → tự động +1 freeze. TÚI TỐI ĐA 2. Mốc vẫn bị tính là đã
 *    qua kể cả khi túi đang đầy (không tích mốc chờ).
 * 2. DÙNG (tự động, không cần bấm): khi chốt sổ (settle), nếu
 *    giữa ngày được tính cuối cùng của run đang sống và hôm
 *    qua có những ngày vắng, và TOÀN BỘ khoảng vắng ≤ số
 *    freeze đang có → tiêu thụ 1 freeze/ngày vắng, các ngày
 *    đó thành "ngày được freeze giữ" và run tiếp tục sống.
 *    TẤT-CẢ-HOẶC-KHÔNG: khoảng vắng dài hơn số freeze → run
 *    đứt, KHÔNG tiêu thụ freeze nào.
 * 3. Ngày được freeze giữ tính như ngày đã chơi cho cả
 *    current lẫn longest (tập ngày hiệu dụng = ngày có lượt
 *    ∪ ngày freeze).
 * 4. Settle LƯỜI phía đọc: không cron, không sửa đường lưu
 *    trận. Mỗi lần đọc Daily chạy một settle trong
 *    transaction, idempotent. Thuần tuý cộng thêm: lỗi settle
 *    KHÔNG được làm hỏng dữ liệu lượt Daily (hai bảng khác
 *    nhau) — xem đường lui trong settleDailyFreezes.
 *
 * Thuật toán dãy liên tiếp ở đây PHẢN CHIẾU ĐÚNG thuật toán
 * của computeStreak (services/wordchainDaily.ts): cùng hằng
 * DAY_MS, cùng phép so hiệu số mốc ngày UTC, cùng định nghĩa
 * anchor (hôm nay, else hôm qua). Module này KHÔNG import
 * wordchainDaily để tránh vòng phụ thuộc hai chiều
 * (wordchainDaily import settle từ module này; vòng import
 * destructured kiểu CommonJS sẽ cho undefined ở một phía khi
 * tải) — hai thuật toán được khoá nhất quán bằng test ở cả
 * hai phía (wordchain-daily.test.ts + wordchain-freeze.test.ts).
 */

import { createId } from '@paralleldrive/cuid2';
import { pool } from '../db';

// ─── Kiểu dữ liệu ────────────────────────────────────────

export type StreakStatus = 'active' | 'alive' | 'frozen' | 'broken' | 'new';

/** Bản ghi freeze_state ĐÃ CHUẨN HOÁ (camelCase) — vào/ra của planner. */
export interface FreezeState {
  freezesAvailable: number;
  totalGranted: number;
  totalUsed: number;
  runStartKey: string | null;
  /** Mốc gốc: giá trị streak tại lần chốt mốc cấp gần nhất. */
  lastGrantStreak: number;
}

export const DEFAULT_FREEZE_STATE: FreezeState = {
  freezesAvailable: 0,
  totalGranted: 0,
  totalUsed: 0,
  runStartKey: null,
  lastGrantStreak: 0,
};

export interface FreezeSummary {
  available: number;
  totalGranted: number;
  totalUsed: number;
  lastUsedDateKey: string | null;
}

export interface FreezeSettlement {
  current: number;
  longest: number;
  playedToday: boolean;
  status: StreakStatus;
  freeze: FreezeSummary;
}

export interface FreezePlan {
  freezeDatesToAdd: string[];
  state: FreezeState;
  streak: { current: number; longest: number; playedToday: boolean };
  status: StreakStatus;
}

// ─── Tiện ích ngày (dateKey YYYY-MM-DD, số học theo UTC) ─

const DATE_KEY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const DAY_MS = 86_400_000;

function isValidDateKey(value: unknown): value is string {
  if (typeof value !== 'string' || !DATE_KEY_PATTERN.test(value)) return false;
  const ms = Date.parse(`${value}T00:00:00.000Z`);
  return !Number.isNaN(ms) && new Date(ms).toISOString().slice(0, 10) === value;
}

function dateKeyToMs(dateKey: string): number {
  return Date.parse(`${dateKey}T00:00:00.000Z`);
}

function msToDateKey(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

/** Chuẩn hoá state vào planner: nhận cả bản camelCase lẫn dòng DB snake_case, kẹp túi 0..2. */
export function normalizeFreezeState(raw: unknown): FreezeState {
  if (!raw || typeof raw !== 'object') return { ...DEFAULT_FREEZE_STATE };
  const r = raw as Record<string, unknown>;
  const num = (...keys: string[]): number => {
    for (const k of keys) {
      const v = r[k];
      if (typeof v === 'number' && Number.isFinite(v)) return Math.trunc(v);
      if (typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v))) return Math.trunc(Number(v));
    }
    return 0;
  };
  const runStartRaw = (r.runStartKey ?? r.run_start_key) as unknown;
  const runStartKey =
    runStartRaw instanceof Date
      ? runStartRaw.toISOString().slice(0, 10)
      : isValidDateKey(runStartRaw)
        ? runStartRaw
        : null;
  return {
    freezesAvailable: Math.min(2, Math.max(0, num('freezesAvailable', 'freezes_available'))),
    totalGranted: Math.max(0, num('totalGranted', 'total_granted')),
    totalUsed: Math.max(0, num('totalUsed', 'total_used')),
    runStartKey,
    lastGrantStreak: Math.max(0, num('lastGrantStreak', 'last_grant_streak')),
  };
}

/** Dãy liên tiếp dài nhất trên tập mốc ngày đã sắp xếp (cùng thuật toán computeStreak). */
function longestRun(sortedMs: number[]): number {
  let longest = 0;
  let run = 0;
  let prev: number | null = null;
  for (const ms of sortedMs) {
    run = prev !== null && ms - prev === DAY_MS ? run + 1 : 1;
    if (run > longest) longest = run;
    prev = ms;
  }
  return longest;
}

/** Độ dài dãy liên tiếp KẾT THÚC tại anchorMs (0 khi anchor không thuộc tập). */
function runEndingAt(msSet: Set<number>, anchorMs: number): number {
  let current = 0;
  let cursor = anchorMs;
  while (msSet.has(cursor)) {
    current++;
    cursor -= DAY_MS;
  }
  return current;
}

// ─── Planner thuần (mục 9, thuật toán 5 bước) ────────────

/**
 * Tính một lần chốt sổ freeze — KHÔNG chạm DB.
 * playedKeys: ngày có lượt Daily; frozenKeys: ngày đã được
 * freeze giữ; state: bản ghi freeze_state đã chuẩn hoá (nhận
 * cả snake_case); todayKey: hôm nay theo giờ Việt Nam.
 */
export function planFreezeSettlement(
  playedKeys: Iterable<string>,
  frozenKeys: Iterable<string>,
  state: FreezeState | Record<string, unknown> | null | undefined,
  todayKey: string,
): FreezePlan {
  const input = normalizeFreezeState(state);
  const out: FreezeState = { ...input };

  const playedMs = new Set<number>();
  for (const k of playedKeys ?? []) if (isValidDateKey(k)) playedMs.add(dateKeyToMs(k));
  const frozenMs = new Set<number>();
  for (const k of frozenKeys ?? []) if (isValidDateKey(k)) frozenMs.add(dateKeyToMs(k));

  const playedToday = isValidDateKey(todayKey) && playedMs.has(dateKeyToMs(todayKey));

  // Bước 1: lastDay = max(P ∪ F); rỗng → 'new', không đổi gì.
  const allMs = [...new Set([...playedMs, ...frozenMs])].sort((a, b) => a - b);
  if (allMs.length === 0 || !isValidDateKey(todayKey)) {
    return {
      freezeDatesToAdd: [],
      state: out,
      streak: { current: 0, longest: 0, playedToday: false },
      status: 'new',
    };
  }
  const todayMs = dateKeyToMs(todayKey);
  const lastDayMs = allMs[allMs.length - 1];

  // Bước 2: neo (anchor) + dùng freeze bắc cầu tất-cả-hoặc-không.
  let freezeDatesToAdd: string[] = [];
  let anchorMs: number | null = null;
  let broken = false;

  if (playedToday) {
    anchorMs = todayMs;
  } else if (lastDayMs >= todayMs - DAY_MS) {
    // gap rỗng: lastDay là hôm qua (hoặc hôm nay dạng freeze) → run còn sống tại lastDay.
    anchorMs = lastDayMs;
  } else {
    const gapMsList: number[] = [];
    for (let ms = lastDayMs + DAY_MS; ms <= todayMs - DAY_MS; ms += DAY_MS) gapMsList.push(ms);
    if (gapMsList.length <= out.freezesAvailable) {
      freezeDatesToAdd = gapMsList.map(msToDateKey);
      out.freezesAvailable -= gapMsList.length;
      out.totalUsed += gapMsList.length;
      anchorMs = todayMs - DAY_MS;
    } else {
      broken = true; // khoảng vắng dài hơn túi → đứt, KHÔNG tiêu thụ freeze nào
    }
  }

  // Bước 3: tập ngày hiệu dụng E = P ∪ F ∪ ngày freeze mới;
  // current = dãy kết thúc tại anchor (0 khi đứt); longest trên E.
  const effectiveMs = new Set<number>([...playedMs, ...frozenMs]);
  for (const k of freezeDatesToAdd) effectiveMs.add(dateKeyToMs(k));
  const longest = longestRun([...effectiveMs].sort((a, b) => a - b));
  const current = !broken && anchorMs !== null ? runEndingAt(effectiveMs, anchorMs) : 0;

  // Bước 5 (tính trước bước 4 vì bước 4 không đổi status):
  // anchor thuộc ngày freeze (đã ghi hoặc vừa thêm) và hôm nay
  // chưa chơi → 'frozen'; hôm nay đã chơi → 'active'; run sống
  // nhờ ngày chơi hôm qua → 'alive'; có lịch sử mà đứt → 'broken'.
  let status: StreakStatus;
  if (playedToday) {
    status = 'active';
  } else if (
    !broken &&
    anchorMs !== null &&
    (frozenMs.has(anchorMs) || freezeDatesToAdd.includes(msToDateKey(anchorMs)))
  ) {
    status = 'frozen';
  } else if (current > 0) {
    status = 'alive';
  } else {
    status = 'broken';
  }

  // Bước 4: mốc cấp freeze — chỉ khi còn run đang sống.
  if (current > 0 && anchorMs !== null) {
    const runStartKey = msToDateKey(anchorMs - (current - 1) * DAY_MS);
    let milestoneBase: number;
    if (runStartKey !== input.runStartKey) {
      // Run mới: mốc gốc đặt lại 0, neo runStartKey sang run này.
      milestoneBase = 0;
      out.runStartKey = runStartKey;
    } else {
      milestoneBase = input.lastGrantStreak;
    }
    const milestonesPassed = Math.floor(current / 7) - Math.floor(milestoneBase / 7);
    if (milestonesPassed > 0) {
      const grant = Math.min(milestonesPassed, 2 - out.freezesAvailable);
      out.freezesAvailable += grant;
      out.totalGranted += grant;
      // Mốc bị tính đã qua KỂ CẢ khi grant = 0 vì túi đầy.
      milestoneBase = current;
    }
    out.lastGrantStreak = milestoneBase;
  }

  return {
    freezeDatesToAdd,
    state: out,
    streak: { current, longest, playedToday },
    status,
  };
}

// ─── Settle phía DB (settle lười phía đọc) ───────────────

function settlementFromPlan(
  plan: FreezePlan,
  frozenKeys: string[],
): FreezeSettlement {
  const usedKeys = [...frozenKeys.filter(isValidDateKey), ...plan.freezeDatesToAdd].sort();
  return {
    current: plan.streak.current,
    longest: plan.streak.longest,
    playedToday: plan.streak.playedToday,
    status: plan.status,
    freeze: {
      available: plan.state.freezesAvailable,
      totalGranted: plan.state.totalGranted,
      totalUsed: plan.state.totalUsed,
      lastUsedDateKey: usedKeys.length > 0 ? usedKeys[usedKeys.length - 1] : null,
    },
  };
}

function sameState(a: FreezeState, b: FreezeState): boolean {
  return (
    a.freezesAvailable === b.freezesAvailable &&
    a.totalGranted === b.totalGranted &&
    a.totalUsed === b.totalUsed &&
    a.runStartKey === b.runStartKey &&
    a.lastGrantStreak === b.lastGrantStreak
  );
}

/**
 * Đường lui khi tầng freeze lỗi (bảng chưa migrate ở môi
 * trường lạ / DB giả của test cũ không biết bảng freeze):
 * streak vẫn tính đúng từ lượt Daily với túi freeze rỗng —
 * lỗi settle KHÔNG ĐƯỢC làm hỏng đường đọc Daily.
 */
async function fallbackSettlement(profileId: string, todayKey: string): Promise<FreezeSettlement> {
  let playedKeys: string[] = [];
  try {
    const res = await pool.query(
      `SELECT DISTINCT date_key::text AS date_key
         FROM word_chain_daily_attempts
        WHERE profile_id = $1
        ORDER BY date_key ASC`,
      [profileId],
    );
    playedKeys = res.rows.map((r: any) => String(r.date_key));
  } catch {
    // Không đọc nổi cả lượt Daily → trả streak rỗng; caller ở
    // tầng trên vẫn còn đường báo lỗi của riêng nó nếu cần.
  }
  const plan = planFreezeSettlement(playedKeys, [], { ...DEFAULT_FREEZE_STATE }, todayKey);
  return settlementFromPlan(plan, []);
}

/**
 * Chốt sổ freeze cho một hồ sơ tại ngày hôm nay (giờ VN):
 * chạy planner trong transaction (khoá dòng state của hồ
 * sơ), ghi các ngày freeze mới (ON CONFLICT DO NOTHING —
 * idempotent) và upsert state khi có thay đổi. Trả streak
 * đã gồm ngày freeze + trạng thái + tóm tắt túi freeze.
 */
export async function settleDailyFreezes(
  profileId: string,
  todayKey: string,
): Promise<FreezeSettlement> {
  let client: any;
  try {
    client = await pool.connect();
  } catch (err) {
    console.error('[WordChainFreeze] settle connect error:', err);
    return fallbackSettlement(profileId, todayKey);
  }

  try {
    await client.query('BEGIN');

    const stateRes = await client.query(
      `SELECT freezes_available, total_granted, total_used,
              run_start_key::text AS run_start_key, last_grant_streak
         FROM word_chain_daily_freeze_state
        WHERE profile_id = $1
        FOR UPDATE`,
      [profileId],
    );
    const hadStateRow = stateRes.rows.length > 0;
    const before = normalizeFreezeState(hadStateRow ? stateRes.rows[0] : null);

    const playedRes = await client.query(
      `SELECT DISTINCT date_key::text AS date_key
         FROM word_chain_daily_attempts
        WHERE profile_id = $1
        ORDER BY date_key ASC`,
      [profileId],
    );
    const playedKeys: string[] = playedRes.rows.map((r: any) => String(r.date_key));

    const frozenRes = await client.query(
      `SELECT date_key::text AS date_key
         FROM word_chain_daily_freeze_uses
        WHERE profile_id = $1
        ORDER BY date_key ASC`,
      [profileId],
    );
    const frozenKeys: string[] = frozenRes.rows.map((r: any) => String(r.date_key));

    const plan = planFreezeSettlement(playedKeys, frozenKeys, before, todayKey);

    for (const dateKey of plan.freezeDatesToAdd) {
      await client.query(
        `INSERT INTO word_chain_daily_freeze_uses (id, profile_id, date_key)
         VALUES ($1, $2, $3::date)
         ON CONFLICT (profile_id, date_key) DO NOTHING`,
        [createId(), profileId, dateKey],
      );
    }

    // INSERT state chỉ khi có thay đổi (hồ sơ 'new' đọc bao
    // nhiêu lần cũng không sinh dòng state rỗng).
    if (!sameState(before, plan.state) || plan.freezeDatesToAdd.length > 0) {
      await client.query(
        `INSERT INTO word_chain_daily_freeze_state
           (profile_id, freezes_available, total_granted, total_used, run_start_key, last_grant_streak, updated_at)
         VALUES ($1, $2, $3, $4, $5::date, $6, now())
         ON CONFLICT (profile_id) DO UPDATE SET
           freezes_available = EXCLUDED.freezes_available,
           total_granted = EXCLUDED.total_granted,
           total_used = EXCLUDED.total_used,
           run_start_key = EXCLUDED.run_start_key,
           last_grant_streak = EXCLUDED.last_grant_streak,
           updated_at = now()`,
        [
          profileId,
          plan.state.freezesAvailable,
          plan.state.totalGranted,
          plan.state.totalUsed,
          plan.state.runStartKey,
          plan.state.lastGrantStreak,
        ],
      );
    }

    await client.query('COMMIT');
    return settlementFromPlan(plan, frozenKeys);
  } catch (err) {
    try {
      await client.query('ROLLBACK');
    } catch {
      // rollback lỗi thì bỏ qua — đường lui bên dưới vẫn chạy
    }
    console.error('[WordChainFreeze] settle error (lui về streak không freeze):', err);
    return fallbackSettlement(profileId, todayKey);
  } finally {
    client.release();
  }
}
