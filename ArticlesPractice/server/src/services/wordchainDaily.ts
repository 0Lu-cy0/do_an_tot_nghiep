/**
 * Word Chain — Daily Chain + thách đấu bất đồng bộ (service)
 * Đợt 2 áp khuyến nghị Nối Từ, WORDCHAIN-APPLY-DESIGN mục
 * 5c/5d (2026-10-28). Route ở routes/wordchain/daily.route.ts.
 *
 * Nguyên tắc (như services/wordchainMatches + vocab):
 * - Mọi hàm trả { status, body }; lỗi dạng
 *   { error: { code, message } } như các route hiện hành.
 * - Danh tính CHỈ từ profileId do authenticateProfile resolve
 *   phía server — client không tự khai được hồ sơ của mình.
 * - Seed (từ mở đầu theo ngày + cấp) CHỈ do server suy qua
 *   game/dailySeed (Worker A): cùng (ngày, cấp) luôn cùng từ
 *   trên mọi máy — client không tự khai seed khi tạo thử thách.
 * - Streak suy từ word_chain_daily_attempts — dãy ngày liên
 *   tiếp; streak hiện tại kết thúc hôm nay, hoặc kết thúc hôm
 *   qua nếu hôm nay chưa chơi (streak còn sống); streak dài
 *   nhất là dãy liên tiếp dài nhất trong toàn bộ lịch sử.
 *   Từ Đợt 3 (mục 9): việc tính streak đi qua settle freeze
 *   (services/wordchainFreeze — bảng trạng thái phụ
 *   word_chain_daily_freeze_*), ngày được freeze giữ tính
 *   như ngày đã chơi, payload cộng `status` + `freeze`.
 * - Quy tắc không-spoiler (mục 5d/7): chuỗi đầy đủ của CHÍNH
 *   người chơi luôn xem được; chuỗi của NGƯỜI KHÁC trong một
 *   thử thách chỉ kèm khi người xem đã có lượt trong thử
 *   thách đó. Bản công khai của thử thách không chứa lượt
 *   chơi hay chuỗi nào.
 */

import { createId } from '@paralleldrive/cuid2';
import { pool } from '../db';
import { CEFR_LEVELS, isCefrLevel, type CefrLevel } from '../game/gradedPool';
import { getDailySeed, vnDateKey, dailyDayNumber } from '../game/dailySeed';
import { settleDailyFreezes, type FreezeSettlement } from './wordchainFreeze';

export interface DailyServiceResult {
  status: number;
  body: any;
}

function errorResult(status: number, code: string, message: string): DailyServiceResult {
  return { status, body: { error: { code, message } } };
}

export interface StreakInfo {
  current: number;
  longest: number;
  playedToday: boolean;
}

// ─── Ngày Daily (giờ Việt Nam) ──────────────────────────

const DATE_KEY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const DAY_MS = 86_400_000;
/** Epoch của Daily — khớp DAILY_EPOCH trong game/dailySeed (chỉ dùng làm đường lui khi hàm của seed module không dùng được). */
const DAILY_EPOCH_KEY = '2026-10-28';

/** dateKey hợp lệ: đúng định dạng YYYY-MM-DD VÀ là ngày lịch thật (2026-02-30 bị loại). */
export function isValidDateKey(value: unknown): value is string {
  if (typeof value !== 'string' || !DATE_KEY_PATTERN.test(value)) return false;
  const ms = Date.parse(`${value}T00:00:00.000Z`);
  if (Number.isNaN(ms)) return false;
  return new Date(ms).toISOString().slice(0, 10) === value;
}

function dateKeyToMs(dateKey: string): number {
  return Date.parse(`${dateKey}T00:00:00.000Z`);
}

/** Hôm nay theo giờ Việt Nam — qua vnDateKey của seed module; đường lui tự tính bằng Intl khi module trả giá trị lạ. */
export function todayDateKey(now: Date = new Date()): string {
  try {
    const key = vnDateKey(now);
    if (isValidDateKey(key)) return key;
  } catch {
    // rơi xuống đường lui bên dưới
  }
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Ho_Chi_Minh',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);
}

/** Số thứ tự ngày Daily (Ngày 1 = epoch) — qua dailyDayNumber của seed module; đường lui tự tính khi cần. */
export function dayNumberOf(dateKey: string): number {
  try {
    const n = dailyDayNumber(dateKey);
    if (Number.isFinite(n)) return n;
  } catch {
    // rơi xuống đường lui bên dưới
  }
  return Math.round((dateKeyToMs(dateKey) - dateKeyToMs(DAILY_EPOCH_KEY)) / DAY_MS) + 1;
}

/**
 * Từ mở đầu của (ngày, cấp) do server suy. dailySeed có thể trả
 * chuỗi trực tiếp hoặc entry { word } — chấp nhận cả hai; pool
 * chưa sẵn sàng/lỗi → null (route phơi poolReady: false).
 */
async function seedStartWord(level: CefrLevel, dateKey: string): Promise<string | null> {
  try {
    const raw: any = await (getDailySeed as any)(level, dateKey);
    if (!raw) return null;
    if (typeof raw === 'string') return raw;
    if (typeof raw.word === 'string') return raw.word;
    if (typeof raw.startWord === 'string') return raw.startWord;
    return null;
  } catch {
    return null;
  }
}

// ─── Streak ─────────────────────────────────────────────

/**
 * Tính streak thuần từ danh sách ngày đã chơi (bất kỳ thứ tự,
 * có thể trùng): current = dãy liên tiếp kết thúc hôm nay,
 * hoặc kết thúc hôm qua nếu hôm nay chưa chơi (còn sống);
 * longest = dãy liên tiếp dài nhất.
 */
export function computeStreak(dateKeys: string[], todayKey: string): StreakInfo {
  const uniqueMs = [...new Set(dateKeys.filter(isValidDateKey).map(dateKeyToMs))].sort((a, b) => a - b);
  const playedToday = uniqueMs.includes(dateKeyToMs(todayKey));

  let longest = 0;
  let run = 0;
  let prev: number | null = null;
  for (const ms of uniqueMs) {
    run = prev !== null && ms - prev === DAY_MS ? run + 1 : 1;
    if (run > longest) longest = run;
    prev = ms;
  }

  let current = 0;
  const anchor = playedToday
    ? dateKeyToMs(todayKey)
    : uniqueMs.includes(dateKeyToMs(todayKey) - DAY_MS)
      ? dateKeyToMs(todayKey) - DAY_MS
      : null;
  if (anchor !== null) {
    const set = new Set(uniqueMs);
    let cursor = anchor;
    while (set.has(cursor)) {
      current++;
      cursor -= DAY_MS;
    }
  }

  return { current, longest, playedToday };
}

/**
 * Streak sau Đợt 3 (mục 9): MỌI đường đọc streak (overview /
 * me / getStreak) đều qua settleDailyFreezes TRƯỚC — settle
 * lười phía đọc chốt sổ freeze (bắc cầu ngày vắng bằng túi
 * freeze, cấp freeze ở mốc bội 7) rồi mới tính streak trên
 * tập ngày hiệu dụng (lượt ∪ ngày freeze). Payload CỘNG
 * THÊM `status` + `freeze` cạnh 3 field cũ nguyên vẹn;
 * computeStreak ở trên giữ vai trò thuật toán gốc cho các
 * ngày không freeze và cho test thuần.
 */
async function fetchStreak(profileId: string, todayKey: string): Promise<FreezeSettlement> {
  return settleDailyFreezes(profileId, todayKey);
}

/** GET streak của một hồ sơ: { current, longest, playedToday }. */
export async function getStreak(
  profileId: string,
  todayKey: string = todayDateKey(),
): Promise<DailyServiceResult> {
  try {
    const streak = await fetchStreak(profileId, todayKey);
    return { status: 200, body: streak };
  } catch (err) {
    console.error('[WordChainDaily] getStreak error:', err);
    return errorResult(500, 'INTERNAL_ERROR', 'Lỗi lấy chuỗi ngày chơi');
  }
}

// ─── Đọc lượt Daily ─────────────────────────────────────

interface DailyBest {
  chainLength: number;
  totalWords: number;
  rareConnections: number;
  lifelinesUsed: number;
  attempts: number;
}

/** Lượt tốt nhất + số lượt của (profile, ngày, cấp); null khi chưa chơi cấp đó ngày đó. */
async function fetchDailyBest(
  profileId: string,
  dateKey: string,
  level: CefrLevel,
): Promise<DailyBest | null> {
  const res = await pool.query(
    `SELECT chain_length, total_words, rare_connections, lifelines_used
       FROM word_chain_daily_attempts
      WHERE profile_id = $1 AND date_key = $2::date AND level = $3
      ORDER BY chain_length DESC, created_at ASC`,
    [profileId, dateKey, level],
  );
  if (res.rows.length === 0) return null;
  const best = res.rows[0];
  return {
    chainLength: best.chain_length,
    totalWords: best.total_words,
    rareConnections: best.rare_connections,
    lifelinesUsed: best.lifelines_used,
    attempts: res.rows.length,
  };
}

function toIso(value: unknown): string {
  if (value instanceof Date) return value.toISOString();
  return String(value);
}

/**
 * Tổng quan ngày hôm nay cho sảnh Daily (GET /daily/today):
 * seed từng cấp + kỷ lục của chính người chơi từng cấp hôm nay.
 */
export async function getDailyOverview(profileId: string): Promise<DailyServiceResult> {
  try {
    const dateKey = todayDateKey();
    const dayNumber = dayNumberOf(dateKey);
    const streak = await fetchStreak(profileId, dateKey);

    // Mọi lượt hôm nay của chính hồ sơ — dòng đầu mỗi cấp (đã sắp
    // chain_length DESC) là lượt tốt nhất, số dòng là số lượt.
    const res = await pool.query(
      `SELECT level, chain_length, total_words, rare_connections, lifelines_used
         FROM word_chain_daily_attempts
        WHERE profile_id = $1 AND date_key = $2::date
        ORDER BY level ASC, chain_length DESC, created_at ASC`,
      [profileId, dateKey],
    );
    const byLevel = new Map<string, any[]>();
    for (const row of res.rows) {
      const list = byLevel.get(row.level) ?? [];
      list.push(row);
      byLevel.set(row.level, list);
    }

    const levels: any[] = [];
    let poolReady = true;
    for (const level of CEFR_LEVELS) {
      const startWord = await seedStartWord(level, dateKey);
      if (startWord === null) poolReady = false;
      const rows = byLevel.get(level) ?? [];
      const best = rows.length > 0 ? rows[0] : null;
      levels.push({
        level,
        startWord,
        myBest: best
          ? {
              chainLength: best.chain_length,
              totalWords: best.total_words,
              rareConnections: best.rare_connections,
              lifelinesUsed: best.lifelines_used,
              attempts: rows.length,
            }
          : null,
      });
    }

    return {
      status: 200,
      body: { dateKey, dayNumber, poolReady, streak, levels },
    };
  } catch (err) {
    console.error('[WordChainDaily] getDailyOverview error:', err);
    return errorResult(500, 'INTERNAL_ERROR', 'Lỗi lấy tổng quan Daily');
  }
}

/**
 * Lịch sử Daily của chính hồ sơ (GET /daily/me): streak + 30
 * nhóm (ngày, cấp) gần nhất có chơi kèm lượt tốt nhất từng nhóm.
 */
export async function getMyDailyHistory(profileId: string): Promise<DailyServiceResult> {
  try {
    const streak = await fetchStreak(profileId, todayDateKey());
    const res = await pool.query(
      `SELECT date_key::text AS date_key, level,
              COUNT(*)::int AS attempts,
              MAX(chain_length)::int AS best_chain_length
         FROM word_chain_daily_attempts
        WHERE profile_id = $1
        GROUP BY date_key, level
        ORDER BY date_key DESC, level ASC
        LIMIT 30`,
      [profileId],
    );
    const days = res.rows.map((r: any) => ({
      dateKey: String(r.date_key),
      level: r.level,
      attempts: r.attempts,
      bestChainLength: r.best_chain_length,
    }));
    return { status: 200, body: { streak, days } };
  } catch (err) {
    console.error('[WordChainDaily] getMyDailyHistory error:', err);
    return errorResult(500, 'INTERNAL_ERROR', 'Lỗi lấy lịch sử Daily');
  }
}

/**
 * Chi tiết một ngày của CHÍNH hồ sơ (GET /daily/:dateKey):
 * mọi lượt từng cấp kèm chuỗi đầy đủ — chuỗi của chính mình
 * luôn xem được (màn kết ván đã hiện nguyên chuỗi cho chính
 * người chơi; giấu ở REST là giả tạo — xem mục 5d).
 */
export async function getDailyDayDetail(
  profileId: string,
  dateKey: unknown,
): Promise<DailyServiceResult> {
  if (!isValidDateKey(dateKey)) {
    return errorResult(422, 'VALIDATION_ERROR', 'dateKey phải là ngày hợp lệ dạng YYYY-MM-DD');
  }
  try {
    const res = await pool.query(
      `SELECT level, chain_length, total_words, rare_connections, lifelines_used,
              duration_ms, word_chain, created_at
         FROM word_chain_daily_attempts
        WHERE profile_id = $1 AND date_key = $2::date
        ORDER BY level ASC, created_at DESC`,
      [profileId, dateKey],
    );
    const byLevel = new Map<string, any[]>();
    for (const row of res.rows) {
      const list = byLevel.get(row.level) ?? [];
      list.push({
        chainLength: row.chain_length,
        totalWords: row.total_words,
        rareConnections: row.rare_connections,
        lifelinesUsed: row.lifelines_used,
        durationMs: row.duration_ms,
        wordChain: row.word_chain,
        createdAt: toIso(row.created_at),
      });
      byLevel.set(row.level, list);
    }

    const levels: any[] = [];
    for (const level of CEFR_LEVELS) {
      levels.push({
        level,
        startWord: await seedStartWord(level, dateKey),
        attempts: byLevel.get(level) ?? [],
      });
    }

    return {
      status: 200,
      body: { dateKey, dayNumber: dayNumberOf(dateKey), levels },
    };
  } catch (err) {
    console.error('[WordChainDaily] getDailyDayDetail error:', err);
    return errorResult(500, 'INTERNAL_ERROR', 'Lỗi lấy chi tiết ngày Daily');
  }
}

// ─── Thử thách ──────────────────────────────────────────

/**
 * Tạo thử thách từ một ngày Daily ĐÃ CHƠI (POST /challenges):
 * - dateKey hợp lệ và KHÔNG phải ngày tương lai;
 * - level thuộc A1..C1;
 * - người tạo đã có ≥1 lượt Daily ở đúng (dateKey, level) —
 *   chưa có → 422 NO_DAILY_ATTEMPT;
 * - startWord do SERVER suy từ seed — client không tự khai.
 */
export async function createChallenge(
  profileId: string,
  dateKey: unknown,
  level: unknown,
): Promise<DailyServiceResult> {
  if (!isValidDateKey(dateKey)) {
    return errorResult(422, 'VALIDATION_ERROR', 'dateKey phải là ngày hợp lệ dạng YYYY-MM-DD');
  }
  if (!isCefrLevel(level)) {
    return errorResult(422, 'VALIDATION_ERROR', 'level phải thuộc A1, A2, B1, B2 hoặc C1');
  }
  if (dateKey > todayDateKey()) {
    return errorResult(422, 'VALIDATION_ERROR', 'Không thể tạo thử thách cho ngày tương lai');
  }

  try {
    const best = await fetchDailyBest(profileId, dateKey, level);
    if (!best) {
      return errorResult(
        422,
        'NO_DAILY_ATTEMPT',
        'Bạn cần chơi Daily ngày này ở cấp này trước khi thách đấu',
      );
    }

    const startWord = await seedStartWord(level, dateKey);
    if (startWord === null) {
      return errorResult(503, 'POOL_NOT_READY', 'Pool từ vựng theo cấp đang được nạp — thử lại sau ít giây');
    }

    const id = createId();
    const res = await pool.query(
      `INSERT INTO word_chain_challenges (id, creator_profile_id, date_key, level, start_word)
       VALUES ($1, $2, $3::date, $4, $5)
       RETURNING id, date_key::text AS date_key, level, start_word`,
      [id, profileId, dateKey, level, startWord],
    );
    const row = res.rows[0];
    const createdKey = String(row.date_key);
    return {
      status: 201,
      body: {
        id: row.id,
        dateKey: createdKey,
        dayNumber: dayNumberOf(createdKey),
        level: row.level,
        startWord: row.start_word,
        path: `/word-chain/challenge/${row.id}`,
      },
    };
  } catch (err) {
    console.error('[WordChainDaily] createChallenge error:', err);
    return errorResult(500, 'INTERNAL_ERROR', 'Lỗi tạo thử thách');
  }
}

interface ChallengeRow {
  id: string;
  date_key: string;
  level: CefrLevel;
  start_word: string;
  creator_profile_id: string;
  creator_display_name: string;
  creator_avatar: string | null;
}

async function fetchChallengeRow(challengeId: string): Promise<ChallengeRow | null> {
  const res = await pool.query(
    `SELECT c.id, c.date_key::text AS date_key, c.level, c.start_word,
            c.creator_profile_id,
            p.display_name AS creator_display_name, p.avatar AS creator_avatar
       FROM word_chain_challenges c
       JOIN profiles p ON p.id = c.creator_profile_id
      WHERE c.id = $1`,
    [challengeId],
  );
  return res.rows.length > 0 ? (res.rows[0] as ChallengeRow) : null;
}

/**
 * Đọc một thử thách cho người ĐÃ đăng nhập (GET /challenges/:id):
 * bảng so sánh xếp chain_length giảm dần (hoà → lượt sớm hơn
 * trước); wordChain của một lượt CHỈ kèm khi lượt đó là của
 * chính người xem hoặc người xem đã có lượt trong thử thách
 * này (chống lộ đáp án cho người chưa chơi — mục 5d).
 */
export async function getChallenge(
  challengeId: string,
  viewerProfileId: string,
): Promise<DailyServiceResult> {
  try {
    const challenge = await fetchChallengeRow(challengeId);
    if (!challenge) {
      return errorResult(404, 'CHALLENGE_NOT_FOUND', 'Thử thách không tồn tại');
    }
    const dateKey = String(challenge.date_key);

    const creatorDailyBest = await fetchDailyBest(
      challenge.creator_profile_id,
      dateKey,
      challenge.level,
    );

    const attemptsRes = await pool.query(
      `SELECT a.profile_id, p.display_name, p.avatar,
              a.chain_length, a.total_words, a.rare_connections, a.lifelines_used,
              a.duration_ms, a.word_chain, a.created_at
         FROM word_chain_challenge_attempts a
         JOIN profiles p ON p.id = a.profile_id
        WHERE a.challenge_id = $1
        ORDER BY a.chain_length DESC, a.created_at ASC`,
      [challengeId],
    );

    const viewerHasPlayed = attemptsRes.rows.some((r: any) => r.profile_id === viewerProfileId);

    const attempts = attemptsRes.rows.map((r: any) => {
      const attempt: any = {
        profileId: r.profile_id,
        displayName: r.display_name,
        avatar: r.avatar,
        chainLength: r.chain_length,
        totalWords: r.total_words,
        rareConnections: r.rare_connections,
        lifelinesUsed: r.lifelines_used,
        durationMs: r.duration_ms,
        createdAt: toIso(r.created_at),
      };
      // Quy tắc không-spoiler: chỉ chủ lượt hoặc người đã chơi
      // thử thách này mới thấy chuỗi của lượt.
      if (r.profile_id === viewerProfileId || viewerHasPlayed) {
        attempt.wordChain = r.word_chain;
      }
      return attempt;
    });

    return {
      status: 200,
      body: {
        id: challenge.id,
        dateKey,
        dayNumber: dayNumberOf(dateKey),
        level: challenge.level,
        startWord: challenge.start_word,
        creator: {
          id: challenge.creator_profile_id,
          displayName: challenge.creator_display_name,
          avatar: challenge.creator_avatar,
        },
        creatorDailyBest,
        viewerHasPlayed,
        attempts,
      },
    };
  } catch (err) {
    console.error('[WordChainDaily] getChallenge error:', err);
    return errorResult(500, 'INTERNAL_ERROR', 'Lỗi lấy thử thách');
  }
}

/**
 * Bản công khai tối thiểu của thử thách (GET /challenges/:id/public)
 * cho khách chưa đăng nhập: chỉ thông tin lời mời — KHÔNG lượt
 * chơi, KHÔNG chuỗi, KHÔNG id của người tạo.
 */
export async function getChallengePublic(challengeId: string): Promise<DailyServiceResult> {
  try {
    const res = await pool.query(
      `SELECT c.id, c.date_key::text AS date_key, c.level,
              p.display_name AS creator_display_name, p.avatar AS creator_avatar
         FROM word_chain_challenges c
         JOIN profiles p ON p.id = c.creator_profile_id
        WHERE c.id = $1`,
      [challengeId],
    );
    if (res.rows.length === 0) {
      return errorResult(404, 'CHALLENGE_NOT_FOUND', 'Thử thách không tồn tại');
    }
    const row = res.rows[0];
    const dateKey = String(row.date_key);
    return {
      status: 200,
      body: {
        id: row.id,
        dateKey,
        dayNumber: dayNumberOf(dateKey),
        level: row.level,
        creator: {
          displayName: row.creator_display_name,
          avatar: row.creator_avatar,
        },
      },
    };
  } catch (err) {
    console.error('[WordChainDaily] getChallengePublic error:', err);
    return errorResult(500, 'INTERNAL_ERROR', 'Lỗi lấy thử thách');
  }
}
