/**
 * Vocab sessions — TT-01 Đợt 2: phiên học. Thiết kế:
 * TT01-TT05-THIET-KE-TRIEN-KHAI.md mục 3.3–3.5, 3.7, 4.1–4.2,
 * 4.4, 5. Lên lịch qua interface applyReviewOutcome của
 * vocabScheduler (đợt 2 = lịch cố định bước 1; đợt 4 đã thay ruột
 * bằng FSRS — file này không đổi).
 *
 * Nguyên tắc giữ nguyên từ đợt 1: mọi hàm trả { status, body };
 * danh tính chỉ từ authenticateProfile (profileId); ghi nhiều bảng
 * trong một transaction; ngày học theo Asia/Saigon.
 */

import { randomUUID as uuidv4 } from 'node:crypto';
import { pool } from '../db';
import { normalizeLookupToken } from '../routes/wordchain/validation';
import {
  errorResult,
  ensureSettingsRow,
  type VocabServiceResult,
  type VocabSettings,
} from './vocab';
import {
  applyReviewOutcome,
  gradeFromWrongTimes,
  gradeWithSelfRating,
  markCardMastered,
  GRADE_LABEL,
  type GradeValue,
  type Queryable,
} from './vocabScheduler';
import { WORD_TAG_KEYS, isWordTagKey } from './wordTags';
import { ARTICLE_STOPWORDS } from './contentWords';
import { audioGainFor } from '../data/audioGains';

// ─── Ngày học + chuỗi dạng bài ──────────────────────────────

/** Ngày học theo Asia/Saigon (mục 4.4) dạng 'YYYY-MM-DD'. */
export function saigonToday(now: Date = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Saigon',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);
}

export type StudyStage = 'follow' | 'listen' | 'spell' | 'identify';

/**
 * Chuỗi dạng bài THỰC TẾ của một item (mục 4.2 + đường lui 4.3):
 * server quyết định và trả kèm payload — từ thiếu audio_url bị
 * cắt stage 'listen'. Vòng làm lại luôn là follow → spell.
 */
export function stageChainFor(itemKind: string, hasAudio: boolean, isRetry: boolean): StudyStage[] {
  if (isRetry) return ['follow', 'spell'];
  const chain: StudyStage[] =
    itemKind === 'review'
      ? ['identify', 'listen', 'spell']
      : ['follow', 'listen', 'spell', 'identify'];
  return hasAudio ? chain : chain.filter((s) => s !== 'listen');
}

// ─── Đọc phiên / items / thẻ từ ─────────────────────────────

async function loadSessionRow(q: Queryable, sessionId: string): Promise<any | null> {
  const res = await q.query(
    `SELECT id, profile_id, study_date::text AS study_date, status,
            new_quota, review_quota, source_config, current_position, total_items,
            started_at, completed_at
       FROM vocab_study_sessions WHERE id = $1`,
    [sessionId]
  );
  return res.rows.length > 0 ? res.rows[0] : null;
}

async function findOpenSession(q: Queryable, profileId: string): Promise<any | null> {
  const res = await q.query(
    `SELECT id, profile_id, study_date::text AS study_date, status,
            new_quota, review_quota, source_config, current_position, total_items,
            started_at, completed_at
       FROM vocab_study_sessions
      WHERE profile_id = $1 AND status = 'in_progress'
      ORDER BY created_at DESC
      LIMIT 1`,
    [profileId]
  );
  return res.rows.length > 0 ? res.rows[0] : null;
}

async function loadSessionItems(q: Queryable, sessionId: string): Promise<any[]> {
  const res = await q.query(
    `SELECT id, session_id, word, item_kind, position, stage, status,
            is_retry, wrong_times, grade, sentence, article_id,
            self_rating, duration_ms, wrong_total_all, retry_round, retry_passed
       FROM vocab_session_items
      WHERE session_id = $1
      ORDER BY position ASC`,
    [sessionId]
  );
  return res.rows;
}

export interface WordCardPayload {
  word: string;
  phonetic: string | null;
  audioUrl: string | null;
  /** Hệ số cân bằng âm lượng của audioUrl (đợt cân bằng loudness
   *  2026-11-04, data/audioGains): 1 = nguyên mức, < 1 = hạ xuống
   *  ngang mặt bằng chung. Trình phát nhân vào kênh phát âm từ. */
  audioGain: number;
  definitions: any[];
  cefr_level: string | null;
  /** CEFR GĐ1: cờ cấp ước lượng để badge học từ hiển thị trung thực. */
  cefr_suggested: boolean;
  family_root: string | null;
  forms: string[];
  /** Khoá thẻ kỳ thi/học thuật của từ (lớp thẻ — word_tags), sắp theo key. */
  tags: string[];
}

/**
 * Lấy thẻ hiển thị cho nhiều từ trong MỘT truy vấn — đúng hình dạng
 * response lookup hiện tại (mục 3.1): word, phonetic, audioUrl,
 * definitions, cefr_level, family_root, forms. Đợt lớp thẻ cộng thêm
 * `tags` (mảng khoá thẻ từ word_tags, gộp ngay trong cùng truy vấn
 * bằng subquery để không đổi số truy vấn của các luồng hiện có).
 */
export async function fetchWordCards(q: Queryable, words: string[]): Promise<Map<string, WordCardPayload>> {
  const cards = new Map<string, WordCardPayload>();
  if (words.length === 0) return cards;
  const res = await q.query(
    `SELECT wd.word, wd.phonetic, wd.audio_url, wd.definitions,
            wd.cefr_level, wd.cefr_suggested, wd.family_root,
            (SELECT COALESCE(json_agg(s.form ORDER BY s.priority, s.form), '[]'::json)
               FROM (SELECT DISTINCT ON (wf.form) wf.form, wf.priority
                       FROM word_forms wf
                      WHERE wf.lemma = wd.word AND wf.form <> wd.word
                      ORDER BY wf.form, wf.priority) AS s) AS forms_list,
            (SELECT COALESCE(json_agg(t.tag ORDER BY t.tag), '[]'::json)
               FROM word_tags t
              WHERE t.word = wd.word) AS tags_list
       FROM word_definitions wd
      WHERE wd.word = ANY($1::text[])`,
    [words]
  );
  for (const row of res.rows) {
    cards.set(row.word, {
      word: row.word,
      phonetic: row.phonetic ?? null,
      audioUrl: row.audio_url ?? null,
      audioGain: audioGainFor(row.audio_url ?? null),
      definitions: Array.isArray(row.definitions) ? row.definitions : [],
      cefr_level: row.cefr_level ?? null,
      cefr_suggested: row.cefr_suggested === true,
      family_root: row.family_root ?? null,
      forms: Array.isArray(row.forms_list) ? row.forms_list : [],
      tags: Array.isArray(row.tags_list) ? row.tags_list : [],
    });
  }
  return cards;
}

function sessionPayload(session: any) {
  return {
    id: session.id,
    studyDate: session.study_date,
    status: session.status,
    newQuota: session.new_quota,
    reviewQuota: session.review_quota,
    totalItems: session.total_items,
    currentPosition: session.current_position,
    // TT-02 đợt 4: FE cần đối chiếu phiên vừa tạo/trả về có phải
    // phiên drill vừa yêu cầu không (kind/diagnosisId/patternIndex)
    // để phân biệt "vào thẳng lượt luyện" với "bị chặn mềm bởi một
    // phiên mở khác". Cộng thuần, không đổi trường cũ. Cầu nối
    // Nối Từ (mục 3) dùng đúng kênh này với kind 'wordchain_review'.
    sourceConfig: session.source_config ?? null,
  };
}

async function buildSessionPayload(q: Queryable, session: any): Promise<any> {
  const items = await loadSessionItems(q, session.id);
  const cards = await fetchWordCards(
    q,
    items.map((i: any) => i.word)
  );
  return {
    session: sessionPayload(session),
    items: items.map((i: any) => {
      const card = cards.get(i.word) ?? null;
      return {
        id: i.id,
        word: i.word,
        kind: i.item_kind,
        position: i.position,
        stage: i.stage,
        stages: stageChainFor(i.item_kind, card?.audioUrl != null, i.is_retry === true),
        status: i.status,
        isRetry: i.is_retry === true,
        wrongTimes: i.wrong_times,
        // Đợt siết vòng làm lại (migration 051): FE hiển thị
        // nhãn vòng làm lại + kết quả qua sạch ở tổng kết.
        retryRound: i.retry_round ?? 0,
        retryPassed: i.retry_passed ?? null,
        durationMs: i.duration_ms ?? 0,
        grade: i.grade,
        sentence: i.sentence,
        articleId: i.article_id,
        card,
      };
    }),
  };
}

async function countTerminalItems(q: Queryable, sessionId: string): Promise<number> {
  const res = await q.query(
    `SELECT COUNT(*)::int AS n FROM vocab_session_items
      WHERE session_id = $1 AND status IN ('done', 'skipped')`,
    [sessionId]
  );
  return res.rows[0].n as number;
}

// ─── GET /today (mục 3.3) ───────────────────────────────────

export async function getToday(profileId: string): Promise<VocabServiceResult> {
  try {
    const today = saigonToday();
    const open = await findOpenSession(pool, profileId);

    let openSession: any = null;
    if (open) {
      openSession = {
        id: open.id,
        status: open.status,
        doneItems: await countTerminalItems(pool, open.id),
        totalItems: open.total_items,
        currentPosition: open.current_position,
      };
    }

    // Phiên drill của TT-02 KHÔNG tính là "phiên hôm nay" ở đây:
    // nó là lượt luyện thêm theo mẫu lỗi, không phải phiên chính —
    // tính vào sẽ báo sai "đã hoàn thành phiên hôm nay" ở trang
    // Học từ trong khi người học chưa hề học phiên chính. Phiên ôn
    // từ ván Nối Từ (kind 'wordchain_review') và phiên học theo
    // danh sách cá nhân (kind 'word_list', MY-DICTIONARY) cùng
    // bản chất lượt thêm nên cũng bị loại khỏi bộ đếm này.
    const todayRes = await pool.query(
      `SELECT id, status FROM vocab_study_sessions
        WHERE profile_id = $1 AND study_date = $2::date AND status = 'completed'
          AND COALESCE(source_config ->> 'kind', '') NOT IN ('error_drill', 'wordchain_review', 'word_list')
        ORDER BY completed_at DESC
        LIMIT 1`,
      [profileId, today]
    );
    const todaySession =
      todayRes.rows.length > 0 ? { id: todayRes.rows[0].id, status: todayRes.rows[0].status } : null;

    const dueRes = await pool.query(
      `SELECT COUNT(*)::int AS n FROM user_vocabularies
        WHERE profile_id = $1 AND due_at IS NOT NULL AND due_at <= now()
          AND learning_state <> 'MASTERED'`,
      [profileId]
    );
    const lookupRes = await pool.query(
      `SELECT COUNT(*)::int AS n FROM vocab_lookup_events
        WHERE profile_id = $1 AND consumed = false`,
      [profileId]
    );
    const countsRes = await pool.query(
      `SELECT
         COUNT(*) FILTER (WHERE learning_state IN ('NEW', 'LEARNING', 'REVIEWING'))::int AS learning,
         COUNT(*) FILTER (WHERE learning_state = 'MASTERED')::int AS mastered,
         COUNT(*) FILTER (WHERE is_saved = true)::int AS saved,
         COUNT(*) FILTER (WHERE wrong_total > 0 AND learning_state <> 'MASTERED')::int AS wrong
       FROM user_vocabularies
       WHERE profile_id = $1`,
      [profileId]
    );

    return {
      status: 200,
      body: {
        date: today,
        openSession,
        dueCount: dueRes.rows[0].n,
        lookupPending: lookupRes.rows[0].n,
        todaySession,
        counts: countsRes.rows[0],
      },
    };
  } catch (err) {
    console.error('[Vocab] getToday error:', err);
    return errorResult(500, 'INTERNAL_ERROR', 'Lỗi máy chủ nội bộ');
  }
}

// ─── Thống kê thói quen học (đợt 3 — khối 5 của trang Học từ) ─

/**
 * Dựng payload /stats từ các dòng tổng hợp theo ngày học. Hàm thuần
 * để test không cần DB: week luôn đủ 7 ngày kết thúc ở `today`
 * (ngày Asia/Saigon), ngày không có dữ liệu lấp 0; totalDays chỉ
 * đếm ngày có thời lượng > 0.
 */
export function buildStatsPayload(
  rows: Array<{ study_date: string; ms: number }>,
  today: string
): { todayMs: number; totalMs: number; totalDays: number; week: Array<{ date: string; ms: number }> } {
  const byDate = new Map<string, number>();
  for (const r of rows) {
    byDate.set(r.study_date, (byDate.get(r.study_date) ?? 0) + (Number(r.ms) || 0));
  }
  let totalMs = 0;
  let totalDays = 0;
  for (const ms of byDate.values()) {
    totalMs += ms;
    if (ms > 0) totalDays += 1;
  }
  const week: Array<{ date: string; ms: number }> = [];
  const baseMs = new Date(`${today}T00:00:00Z`).getTime();
  for (let back = 6; back >= 0; back--) {
    const key = new Date(baseMs - back * 86400000).toISOString().slice(0, 10);
    week.push({ date: key, ms: byDate.get(key) ?? 0 });
  }
  return { todayMs: byDate.get(today) ?? 0, totalMs, totalDays, week };
}

/**
 * GET /api/vocab/stats — thời lượng học cộng dồn từ duration_ms
 * của từng item (migration 023), gộp theo study_date của phiên.
 * Mọi trạng thái phiên đều tính: thời lượng đã tiêu thật thì bỏ
 * phiên giữa chừng cũng vẫn là thời gian đã học.
 */
export async function getStats(profileId: string): Promise<VocabServiceResult> {
  try {
    const res = await pool.query(
      `SELECT s.study_date::text AS study_date,
              COALESCE(SUM(i.duration_ms), 0)::bigint AS ms
         FROM vocab_study_sessions s
         JOIN vocab_session_items i ON i.session_id = s.id
        WHERE s.profile_id = $1
        GROUP BY s.study_date
        ORDER BY s.study_date ASC`,
      [profileId]
    );
    const rows = res.rows.map((r: any) => ({
      study_date: r.study_date as string,
      ms: Number(r.ms) || 0,
    }));
    return { status: 200, body: buildStatsPayload(rows, saigonToday()) };
  } catch (err) {
    console.error('[Vocab] getStats error:', err);
    return errorResult(500, 'INTERNAL_ERROR', 'Lỗi máy chủ nội bộ');
  }
}

// ─── Bản đồ tiến độ theo cấp (đợt 4 — DX-07, mục 3.7) ──────

/** Các cấp có học liệu thật trong dataset (bộ gốc + lô mở rộng đều A1–C1). */
export const PROGRESS_LEVELS = ['A1', 'A2', 'B1', 'B2', 'C1'] as const;

export interface ProgressLevel {
  level: string;
  /** Tổng số từ của cấp trong word_definitions. */
  total: number;
  /** Số từ của cấp người học đã có thẻ. */
  seen: number;
  /** Trong số đã gặp: đang ở trạng thái học (NEW/LEARNING/REVIEWING). */
  learning: number;
  mastered: number;
  /** Đã đến hạn ôn (due_at <= now, chưa thuộc). */
  due: number;
}

export interface VocabProgressPayload {
  levels: ProgressLevel[];
  totals: { seen: number; mastered: number; dueToday: number };
  weekActivity: Array<{ date: string; itemsDone: number; sessions: number }>;
}

interface ProgressLevelRow {
  level: string;
  total: number;
  seen: number;
  learning: number;
  mastered: number;
  due: number;
}

interface ProgressActivityRow {
  study_date: string;
  items_done: number;
  sessions: number;
}

/**
 * Dựng payload /progress từ các dòng truy vấn thô. Hàm thuần để
 * test không cần DB: levels luôn đủ A1–C1 theo đúng thứ tự (cấp
 * thiếu dòng → 0), weekActivity luôn đủ 7 ngày kết thúc ở `today`
 * (Asia/Saigon), ngày không hoạt động lấp 0.
 */
export function buildProgressPayload(
  levelRows: ProgressLevelRow[],
  totalsRow: { seen: number; mastered: number; due_today: number } | null,
  activityRows: ProgressActivityRow[],
  today: string
): VocabProgressPayload {
  const byLevel = new Map(levelRows.map((r) => [r.level, r]));
  const levels: ProgressLevel[] = PROGRESS_LEVELS.map((level) => {
    const r = byLevel.get(level);
    return {
      level,
      total: Number(r?.total) || 0,
      seen: Number(r?.seen) || 0,
      learning: Number(r?.learning) || 0,
      mastered: Number(r?.mastered) || 0,
      due: Number(r?.due) || 0,
    };
  });

  const byDate = new Map(activityRows.map((r) => [r.study_date, r]));
  const weekActivity: VocabProgressPayload['weekActivity'] = [];
  const baseMs = new Date(`${today}T00:00:00Z`).getTime();
  for (let back = 6; back >= 0; back--) {
    const key = new Date(baseMs - back * 86400000).toISOString().slice(0, 10);
    const r = byDate.get(key);
    weekActivity.push({
      date: key,
      itemsDone: Number(r?.items_done) || 0,
      sessions: Number(r?.sessions) || 0,
    });
  }

  return {
    levels,
    totals: {
      seen: Number(totalsRow?.seen) || 0,
      mastered: Number(totalsRow?.mastered) || 0,
      dueToday: Number(totalsRow?.due_today) || 0,
    },
    weekActivity,
  };
}

/**
 * GET /api/vocab/progress — bản đồ tiến độ theo cấp: mỗi cấp đối
 * chiếu tổng từ của dataset (word_definitions.cefr_level) với thẻ
 * của người học (user_vocabularies liên kết theo word), cộng hoạt
 * động 7 ngày gần nhất từ phiên/item. Lưu ý trung thực cho UI: cấp
 * của lô mở rộng là cấp máy gán, chưa qua đợt chuẩn hoá CEFR riêng.
 */
export async function getProgress(profileId: string): Promise<VocabServiceResult> {
  try {
    const today = saigonToday();
    const weekStart = new Date(new Date(`${today}T00:00:00Z`).getTime() - 6 * 86400000)
      .toISOString()
      .slice(0, 10);

    const levelsRes = await pool.query(
      `SELECT wd.cefr_level AS level,
              COUNT(*)::int AS total,
              COUNT(uv.word)::int AS seen,
              COUNT(uv.word) FILTER (WHERE uv.learning_state IN ('NEW', 'LEARNING', 'REVIEWING'))::int AS learning,
              COUNT(uv.word) FILTER (WHERE uv.learning_state = 'MASTERED')::int AS mastered,
              COUNT(uv.word) FILTER (WHERE uv.due_at IS NOT NULL AND uv.due_at <= now()
                                       AND uv.learning_state <> 'MASTERED')::int AS due
         FROM word_definitions wd
         LEFT JOIN user_vocabularies uv
           ON uv.word = wd.word AND uv.profile_id = $1
        WHERE wd.cefr_level = ANY($2::text[])
        GROUP BY wd.cefr_level`,
      [profileId, [...PROGRESS_LEVELS]]
    );

    const totalsRes = await pool.query(
      `SELECT COUNT(*)::int AS seen,
              COUNT(*) FILTER (WHERE learning_state = 'MASTERED')::int AS mastered,
              COUNT(*) FILTER (WHERE due_at IS NOT NULL AND due_at <= now()
                                 AND learning_state <> 'MASTERED')::int AS due_today
         FROM user_vocabularies
        WHERE profile_id = $1`,
      [profileId]
    );

    const activityRes = await pool.query(
      `SELECT s.study_date::text AS study_date,
              COUNT(DISTINCT s.id)::int AS sessions,
              COUNT(i.id) FILTER (WHERE i.status = 'done')::int AS items_done
         FROM vocab_study_sessions s
         LEFT JOIN vocab_session_items i ON i.session_id = s.id
        WHERE s.profile_id = $1 AND s.study_date >= $2::date AND s.study_date <= $3::date
        GROUP BY s.study_date
        ORDER BY s.study_date ASC`,
      [profileId, weekStart, today]
    );

    return {
      status: 200,
      body: buildProgressPayload(
        levelsRes.rows as ProgressLevelRow[],
        (totalsRes.rows[0] as { seen: number; mastered: number; due_today: number }) ?? null,
        activityRes.rows as ProgressActivityRow[],
        today
      ),
    };
  } catch (err) {
    console.error('[Vocab] getProgress error:', err);
    return errorResult(500, 'INTERNAL_ERROR', 'Lỗi máy chủ nội bộ');
  }
}

/**
 * Điều kiện kích hoạt ôn bù ngày trống (thuần, để test): gói trộn
 * thường rỗng hoàn toàn VÀ công tắc ôn bù của tài khoản đang bật.
 * Gói còn bất kỳ item nào thì ôn bù không chen vào — nó chỉ thay
 * thế kết cục 409 EMPTY_PACKAGE.
 */
export function shouldFillReview(pickedCount: number, fillReviewEnabled: boolean): boolean {
  return pickedCount === 0 && fillReviewEnabled === true;
}

// ─── Tạo phiên + trộn gói (mục 3.4 + 5) ─────────────────────

const UUID_RE = /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/;
const CEFR_ALL = ['A1', 'A2', 'B1', 'B2', 'C1', 'C2'];

interface SessionSources {
  cefrLevels?: string[];
  articleIds?: string[];
  includeLookup: boolean;
  includeFamilyOf?: string;
  /** Nguồn theo thẻ kỳ thi/học thuật (lớp thẻ): khoá thẻ đã validate. */
  tags?: string[];
  /**
   * Nguồn drill của TT-02 (thiết kế mục 5.2): luyện theo một mẫu
   * lỗi của bản chẩn đoán đã lưu — server tự đọc drillWords từ
   * typing_error_diagnoses, client không gửi danh sách từ.
   */
  diagnosisPattern?: { diagnosisId: string; patternIndex: number };
  /**
   * Nguồn ôn từ ván Nối Từ (cầu nối FSRS — WORDCHAIN-APPLY-DESIGN
   * mục 3): client GỬI danh sách từ thô (từ bị chặn + từ mới gặp
   * trong ván, NOT_LEMMA đã thay bằng lemma gợi ý phía client);
   * server làm sạch + ánh xạ về headword như đường drill. Danh
   * sách ở đây đã qua bước làm sạch của validateSessionBody (chỉ
   * chuỗi hợp lệ, trim, thường hoá, khử trùng giữ thứ tự, trần 10).
   */
  wordchainReview?: { words: string[] };
  /**
   * Nguồn học theo danh sách cá nhân (MY-DICTIONARY, 2026-11-04):
   * id của word_lists thuộc chính profile — server tự đọc items
   * của danh sách (client không gửi từ), đúng khuôn
   * diagnosisPattern. Loại trừ lẫn nhau với diagnosisPattern
   * (validateSessionBody chặn 422 khi gửi cả hai).
   */
  wordListId?: string;
}

function validateSessionBody(
  body: unknown
): { valid: true; sources: SessionSources } | { valid: false; error: string } {
  if (body === undefined || body === null) return { valid: true, sources: { includeLookup: true } };
  if (typeof body !== 'object' || Array.isArray(body)) {
    return { valid: false, error: 'Dữ liệu tạo phiên không hợp lệ' };
  }
  const rawSources = (body as Record<string, unknown>).sources;
  if (rawSources === undefined || rawSources === null) {
    return { valid: true, sources: { includeLookup: true } };
  }
  if (typeof rawSources !== 'object' || Array.isArray(rawSources)) {
    return { valid: false, error: 'sources phải là một đối tượng' };
  }
  const s = rawSources as Record<string, unknown>;
  const sources: SessionSources = { includeLookup: true };

  if (s.cefrLevels !== undefined) {
    if (!Array.isArray(s.cefrLevels) || s.cefrLevels.length === 0) {
      return { valid: false, error: 'cefrLevels phải là mảng không rỗng gồm các cấp A1, A2, B1, B2, C1, C2' };
    }
    const levels: string[] = [];
    for (const lv of s.cefrLevels) {
      if (typeof lv !== 'string' || !CEFR_ALL.includes(lv)) {
        return { valid: false, error: 'cefrLevels phải là mảng không rỗng gồm các cấp A1, A2, B1, B2, C1, C2' };
      }
      if (!levels.includes(lv)) levels.push(lv);
    }
    sources.cefrLevels = levels;
  }
  if (s.articleIds !== undefined) {
    if (!Array.isArray(s.articleIds)) {
      return { valid: false, error: 'articleIds phải là mảng UUID các bài của chính người học' };
    }
    for (const id of s.articleIds) {
      if (typeof id !== 'string' || !UUID_RE.test(id)) {
        return { valid: false, error: 'articleIds phải là mảng UUID các bài của chính người học' };
      }
    }
    sources.articleIds = s.articleIds as string[];
  }
  if (s.includeLookup !== undefined) {
    if (typeof s.includeLookup !== 'boolean') {
      return { valid: false, error: 'includeLookup phải là boolean' };
    }
    sources.includeLookup = s.includeLookup;
  }
  if (s.includeFamilyOf !== undefined && s.includeFamilyOf !== null) {
    if (typeof s.includeFamilyOf !== 'string' || s.includeFamilyOf.trim() === '') {
      return { valid: false, error: 'includeFamilyOf phải là một từ' };
    }
    sources.includeFamilyOf = s.includeFamilyOf;
  }
  if (s.tags !== undefined) {
    if (!Array.isArray(s.tags) || s.tags.length === 0) {
      return { valid: false, error: `tags phải là mảng không rỗng gồm các thẻ: ${WORD_TAG_KEYS.join(', ')}` };
    }
    const tags: string[] = [];
    for (const t of s.tags) {
      if (!isWordTagKey(t)) {
        return { valid: false, error: `tags phải là mảng không rỗng gồm các thẻ: ${WORD_TAG_KEYS.join(', ')}` };
      }
      if (!tags.includes(t)) tags.push(t);
    }
    sources.tags = tags;
  }
  if (s.diagnosisPattern !== undefined && s.diagnosisPattern !== null) {
    // Chỉ validate HÌNH THỨC ở tầng này (UUID + số nguyên không
    // âm). Tồn tại/thuộc sở hữu/tầm của patternIndex được kiểm tra
    // trong transaction của createSession (cần đọc bản chẩn đoán).
    const dp = s.diagnosisPattern;
    if (typeof dp !== 'object' || Array.isArray(dp)) {
      return { valid: false, error: 'diagnosisPattern phải là một đối tượng { diagnosisId, patternIndex }' };
    }
    const d = dp as Record<string, unknown>;
    if (typeof d.diagnosisId !== 'string' || !UUID_RE.test(d.diagnosisId)) {
      return { valid: false, error: 'diagnosisPattern.diagnosisId phải là UUID của bản chẩn đoán' };
    }
    if (!Number.isInteger(d.patternIndex) || (d.patternIndex as number) < 0) {
      return { valid: false, error: 'diagnosisPattern.patternIndex phải là số nguyên không âm' };
    }
    sources.diagnosisPattern = {
      diagnosisId: d.diagnosisId as string,
      patternIndex: d.patternIndex as number,
    };
  }
  if (s.wordchainReview !== undefined && s.wordchainReview !== null) {
    // Chỉ validate HÌNH THỨC ở tầng này (đối tượng + words là mảng);
    // làm sạch nội dung ngay tại đây như kỷ luật của đường drill:
    // chỉ giữ chuỗi hợp lệ, trim, thường hoá, khử trùng giữ thứ tự,
    // trần 10 từ. Từ không ánh xạ được về headword / danh sách rỗng
    // sau ánh xạ → 422 ở createSession (cần DB mới biết).
    const wr = s.wordchainReview;
    if (typeof wr !== 'object' || Array.isArray(wr)) {
      return { valid: false, error: 'wordchainReview phải là một đối tượng { words }' };
    }
    const rawWords = (wr as Record<string, unknown>).words;
    if (!Array.isArray(rawWords)) {
      return { valid: false, error: 'wordchainReview.words phải là mảng các từ cần ôn' };
    }
    const cleaned: string[] = [];
    for (const w of rawWords) {
      if (typeof w !== 'string') continue;
      const norm = w.trim().toLowerCase();
      if (norm === '' || cleaned.includes(norm)) continue;
      cleaned.push(norm);
      if (cleaned.length >= 10) break;
    }
    sources.wordchainReview = { words: cleaned };
  }
  if (s.wordListId !== undefined && s.wordListId !== null) {
    // Chỉ validate HÌNH THỨC (UUID) như diagnosisPattern; tồn
    // tại/thuộc sở hữu/rỗng được kiểm tra trong transaction của
    // createSession (cần đọc word_lists của chính profile).
    if (typeof s.wordListId !== 'string' || !UUID_RE.test(s.wordListId)) {
      return { valid: false, error: 'wordListId phải là UUID của danh sách từ' };
    }
    sources.wordListId = s.wordListId;
  }
  if (sources.wordListId && sources.diagnosisPattern) {
    // Hai nguồn "server tự đọc danh sách từ của profile" không
    // thể trộn trong một phiên — FE chỉ gửi một trong hai.
    return {
      valid: false,
      error: 'Không thể dùng đồng thời diagnosisPattern và wordListId — chỉ chọn một nguồn cho phiên',
    };
  }
  return { valid: true, sources };
}

interface PickedItem {
  word: string;
  kind: 'new' | 'review' | 'lookup' | 'quiz';
  sentence: string | null;
  articleId: string | null;
}

/**
 * ARTICLE_STOPWORDS (từ chức năng bị loại khỏi ứng viên nguồn bài —
 * nhóm 4) đã chuyển sang services/contentWords.ts ở đợt TT-04 để
 * TT-04/TT-03 dùng chung một danh sách (thiết kế TT-04 mục 3.2 chốt
 * việc tách này); pickArticleWords ở dưới import lại, hành vi không
 * đổi một chữ.
 */

/**
 * Nhóm 4 (mục 5.1.4): từ trong các bài của chính người học. Cấu
 * trúc lưu đã xác minh: segments là BẢNG RIÊNG (segments.text theo
 * article_id), practice_articles có profile_id (012) — trích trực
 * tiếp từ segments.text, không cần phương án lui transcript.
 * Token hoá từng segment → normalizeLookupToken → resolve về
 * headword theo đúng ngữ nghĩa resolveHeadword (headword thắng →
 * biến hình qua word_forms) nhưng theo LÔ (2 truy vấn cho mọi ứng
 * viên) để không tốn hàng nghìn truy vấn cho một phiên.
 */
async function pickArticleWords(
  client: Queryable,
  profileId: string,
  articleIds: string[] | undefined,
  selected: Set<string>,
  doneToday: Set<string>,
  limit: number
): Promise<PickedItem[]> {
  const segRes =
    articleIds !== undefined
      ? await client.query(
          `SELECT pa.id AS article_id, s.text AS text
             FROM practice_articles pa
             JOIN segments s ON s.article_id = pa.id
            WHERE pa.profile_id = $1 AND pa.id = ANY($2::uuid[])
            ORDER BY pa.created_at DESC, s.sort_order ASC`,
          [profileId, articleIds]
        )
      : await client.query(
          `SELECT pa.id AS article_id, s.text AS text
             FROM practice_articles pa
             JOIN segments s ON s.article_id = pa.id
            WHERE pa.profile_id = $1
            ORDER BY pa.created_at DESC, s.sort_order ASC`,
          [profileId]
        );
  if (segRes.rows.length === 0) return [];

  const tokenCandidates = new Map<string, string[]>();
  const segments: Array<{ articleId: string; text: string; tokens: string[] }> = [];
  for (const row of segRes.rows) {
    const tokens = String(row.text).split(/\s+/).filter(Boolean);
    segments.push({ articleId: row.article_id, text: row.text, tokens });
    for (const t of tokens) {
      if (!tokenCandidates.has(t)) {
        const norm = normalizeLookupToken(t);
        tokenCandidates.set(t, norm.ok ? norm.candidates : []);
      }
    }
  }
  const allCandidates = [...new Set([...tokenCandidates.values()].flat())];
  if (allCandidates.length === 0) return [];

  const headRes = await client.query(
    `SELECT word FROM word_definitions WHERE word = ANY($1::text[])`,
    [allCandidates]
  );
  const headwordSet = new Set<string>(headRes.rows.map((r: any) => r.word));
  const formRes = await client.query(
    `SELECT form, lemma FROM word_forms
      WHERE form = ANY($1::text[]) AND lemma <> form
      ORDER BY priority ASC`,
    [allCandidates]
  );
  const formMap = new Map<string, string[]>();
  for (const r of formRes.rows) {
    const arr = formMap.get(r.form) ?? [];
    if (!arr.includes(r.lemma)) arr.push(r.lemma);
    formMap.set(r.form, arr);
  }
  const resolveToken = (raw: string): string | null => {
    for (const c of tokenCandidates.get(raw) ?? []) {
      if (headwordSet.has(c)) return c;
      for (const lemma of formMap.get(c) ?? []) {
        if (headwordSet.has(lemma)) return lemma;
      }
    }
    return null;
  };

  const freq = new Map<string, number>();
  const firstSeen = new Map<string, { sentence: string; articleId: string }>();
  for (const seg of segments) {
    for (const t of seg.tokens) {
      const hw = resolveToken(t);
      if (!hw) continue;
      freq.set(hw, (freq.get(hw) ?? 0) + 1);
      if (!firstSeen.has(hw)) {
        firstSeen.set(hw, { sentence: seg.text, articleId: seg.articleId });
      }
    }
  }

  const cardRes = await client.query(
    `SELECT word FROM user_vocabularies WHERE profile_id = $1`,
    [profileId]
  );
  const cardWords = new Set<string>(cardRes.rows.map((r: any) => r.word));

  return [...freq.entries()]
    .filter(
      ([w]) =>
        !ARTICLE_STOPWORDS.has(w) && !cardWords.has(w) && !selected.has(w) && !doneToday.has(w)
    )
    .sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))
    .slice(0, limit)
    .map(([w]) => ({
      word: w,
      kind: 'new' as const,
      sentence: firstSeen.get(w)!.sentence,
      articleId: firstSeen.get(w)!.articleId,
    }));
}

/** Nhóm họ từ trong nhóm 5: các từ cùng family_root chưa có thẻ. */
async function pickFamilyWords(
  client: Queryable,
  profileId: string,
  rawWord: string,
  selected: Set<string>,
  limit: number
): Promise<string[]> {
  const norm = normalizeLookupToken(rawWord);
  if (!norm.ok) return [];
  let root: string | null = null;
  for (const cand of norm.candidates) {
    const direct = await client.query(
      `SELECT word, family_root FROM word_definitions WHERE word = $1`,
      [cand]
    );
    if (direct.rows.length > 0) {
      root = direct.rows[0].family_root ?? direct.rows[0].word;
      break;
    }
    const forms = await client.query(
      `SELECT lemma FROM word_forms WHERE form = $1 AND lemma <> $1 ORDER BY priority ASC`,
      [cand]
    );
    for (const f of forms.rows) {
      const lemmaRow = await client.query(
        `SELECT word, family_root FROM word_definitions WHERE word = $1`,
        [f.lemma]
      );
      if (lemmaRow.rows.length > 0) {
        root = lemmaRow.rows[0].family_root ?? lemmaRow.rows[0].word;
        break;
      }
    }
    if (root) break;
  }
  if (!root) return [];

  const res = await client.query(
    `SELECT wd.word FROM word_definitions wd
      WHERE (wd.word = $1 OR wd.family_root = $1)
        AND NOT EXISTS (SELECT 1 FROM user_vocabularies uv
                         WHERE uv.profile_id = $2 AND uv.word = wd.word)
        AND NOT (wd.word = ANY($3::text[]))
      ORDER BY wd.word ASC
      LIMIT $4`,
    [root, profileId, [...selected], limit]
  );
  return res.rows.map((r: any) => r.word);
}

/**
 * Đợt vá drill-FK (TT-02): ánh xạ danh sách từ về HEADWORD có
 * mục thật trong word_definitions, giữ thứ tự đầu vào, khử
 * trùng SAU ánh xạ (walked/walking → một 'walk'); từ không ánh
 * xạ được (ngoài dataset, hoặc form mà lemma không có mục) bị
 * LOẠI. Cùng ngữ nghĩa resolveHeadwords (headword thắng → biến
 * hình qua word_forms theo priority → lemma đầu tiên có mục
 * thật thắng) nhưng chạy trên Queryable của transaction hiện
 * tại. Đây là chốt chặn bắt buộc cho đường drill:
 * vocab_session_items.word có FK → word_definitions(word),
 * trong khi drillWords của các bản chẩn đoán đã lưu (sinh ở đợt
 * 2/3 bằng phép resolve hợp word_definitions ∪ word_forms) có
 * thể là DẠNG BỀ MẶT như 'decided'/'better' — INSERT thẳng sẽ
 * chết 23503 vocab_session_items_word_fkey (production, đợt 5
 * mục B4). Đơn vị học của toàn hệ thống TT-01 là lemma nên thẻ
 * drill cũng neo vào lemma.
 */
export async function mapWordsToHeadwords(q: Queryable, words: string[]): Promise<string[]> {
  if (words.length === 0) return [];
  const directRes = await q.query(
    `SELECT word FROM word_definitions WHERE word = ANY($1::text[])`,
    [words],
  );
  const direct = new Set<string>(directRes.rows.map((r: any) => r.word as string));
  const misses = words.filter((w) => !direct.has(w));

  const viaForm = new Map<string, string>();
  if (misses.length > 0) {
    const formRes = await q.query(
      `SELECT form, lemma FROM word_forms
        WHERE form = ANY($1::text[]) AND lemma <> form
        ORDER BY priority ASC`,
      [misses],
    );
    const lemmasByForm = new Map<string, string[]>();
    const allLemmas = new Set<string>();
    for (const row of formRes.rows as Array<{ form: string; lemma: string }>) {
      const arr = lemmasByForm.get(row.form) ?? [];
      if (!arr.includes(row.lemma)) arr.push(row.lemma);
      lemmasByForm.set(row.form, arr);
      allLemmas.add(row.lemma);
    }
    if (allLemmas.size > 0) {
      const lemmaRes = await q.query(
        `SELECT word FROM word_definitions WHERE word = ANY($1::text[])`,
        [[...allLemmas]],
      );
      const lemmaHits = new Set<string>(lemmaRes.rows.map((r: any) => r.word as string));
      for (const w of misses) {
        const winner = (lemmasByForm.get(w) ?? []).find((lemma) => lemmaHits.has(lemma));
        if (winner) viaForm.set(w, winner);
      }
    }
  }

  const out: string[] = [];
  for (const w of words) {
    const hw = direct.has(w) ? w : viaForm.get(w);
    if (hw && !out.includes(hw)) out.push(hw);
  }
  return out;
}

export async function createSession(profileId: string, body: unknown): Promise<VocabServiceResult> {
  const validated = validateSessionBody(body);
  if (!validated.valid) return errorResult(422, 'VALIDATION_ERROR', validated.error);
  const sources = validated.sources;

  // Đang có phiên mở → trả luôn phiên đó (đường khôi phục học dở).
  try {
    const open = await findOpenSession(pool, profileId);
    if (open) return { status: 200, body: await buildSessionPayload(pool, open) };
  } catch (err) {
    console.error('[Vocab] createSession open-check error:', err);
    return errorResult(500, 'INTERNAL_ERROR', 'Lỗi máy chủ nội bộ');
  }

  let client;
  try {
    client = await pool.connect();
  } catch (err) {
    console.error('[Vocab] createSession connect error:', err);
    return errorResult(500, 'INTERNAL_ERROR', 'Lỗi máy chủ nội bộ');
  }

  try {
    await client.query('BEGIN');

    const openInTx = await findOpenSession(client, profileId);
    if (openInTx) {
      await client.query('COMMIT');
      return { status: 200, body: await buildSessionPayload(pool, openInTx) };
    }

    const settings = await ensureSettingsRow(client, profileId);
    const today = saigonToday();

    // ── Đường drill của TT-02 (thiết kế mục 5.2) ──────────────
    // Phiên luyện theo MỘT mẫu lỗi của bản chẩn đoán ĐÃ LƯU: server
    // tự đọc drillWords từ typing_error_diagnoses của chính
    // profile — client không gửi danh sách từ. Phiên drill không
    // trừ liều mới/ôn (quota = 0 cả hai), không qua trộn gói 5
    // nhóm, tạo được kể cả khi phiên chính hôm nay đã hoàn thành.
    // Bất biến một-phiên-mở đã xử lý ở trên (có phiên mở thì
    // createSession trả phiên đó trước khi tới đây — chặn mềm).
    // Mọi sai lệch về chẩn đoán/mẫu đều là 422 VALIDATION_ERROR
    // theo chỉ đạo đợt 4 (thiết kế 5.2 từng gợi ý 404 cho chẩn
    // đoán lạ — đợt 4 chốt thống nhất 422 như mọi lỗi dữ liệu vào
    // của endpoint này; ghi nhận ở TT02-CHECKPOINT mục đợt 4).
    if (sources.diagnosisPattern) {
      const { diagnosisId, patternIndex } = sources.diagnosisPattern;
      const diagRes = await client.query(
        `SELECT id, result FROM typing_error_diagnoses
          WHERE id = $1 AND profile_id = $2 AND status = 'ready'`,
        [diagnosisId, profileId]
      );
      if (diagRes.rows.length === 0) {
        await client.query('ROLLBACK');
        return errorResult(422, 'VALIDATION_ERROR', 'Không tìm thấy bản chẩn đoán lỗi gõ để luyện');
      }
      const result = diagRes.rows[0].result as any;
      const patterns = Array.isArray(result?.patterns) ? result.patterns : [];
      const pattern = patterns[patternIndex];
      if (!pattern || typeof pattern !== 'object') {
        await client.query('ROLLBACK');
        return errorResult(422, 'VALIDATION_ERROR', 'Mẫu lỗi không tồn tại trong bản chẩn đoán này');
      }
      // Làm sạch phòng thủ: chuỗi không rỗng, khử trùng giữ thứ
      // tự (từ bằng chứng trước), trần 10 — rồi ÁNH XẠ VỀ
      // HEADWORD (đợt vá drill-FK): drillWords đã lưu có thể là
      // dạng bề mặt ('decided', 'better') hoặc từ ngoài dataset,
      // INSERT thẳng vào vocab_session_items sẽ phạm FK
      // word_definitions(word). Sau ánh xạ mà còn < 3 từ thì mẫu
      // không luyện được → 422 như các ca dữ liệu vào khác.
      const rawDrillWords: string[] = [];
      for (const w of Array.isArray(pattern.drillWords) ? pattern.drillWords : []) {
        if (typeof w === 'string' && w.trim() !== '' && !rawDrillWords.includes(w)) {
          rawDrillWords.push(w);
        }
        if (rawDrillWords.length >= 10) break;
      }
      const drillWords = await mapWordsToHeadwords(client, rawDrillWords);
      if (drillWords.length < 3) {
        await client.query('ROLLBACK');
        return errorResult(422, 'VALIDATION_ERROR', 'Mẫu lỗi này chưa đủ từ để tạo lượt luyện');
      }

      const drillSessionId = uuidv4();
      const drillSourceConfig = {
        cefrLevels: sources.cefrLevels ?? settings.cefrLevels,
        articleIds: sources.articleIds ?? null,
        includeLookup: sources.includeLookup,
        includeFamilyOf: sources.includeFamilyOf ?? null,
        tags: sources.tags ?? null,
        supplementary: false,
        kind: 'error_drill',
        diagnosisId,
        patternIndex,
        patternCode: typeof pattern.code === 'string' ? pattern.code : null,
      };
      await client.query(
        `INSERT INTO vocab_study_sessions
           (id, profile_id, study_date, status, new_quota, review_quota, source_config, current_position, total_items)
         VALUES ($1, $2, $3::date, 'in_progress', 0, 0, $4, 0, $5)`,
        [drillSessionId, profileId, today, JSON.stringify(drillSourceConfig), drillWords.length]
      );
      for (let idx = 0; idx < drillWords.length; idx++) {
        await client.query(
          `INSERT INTO vocab_session_items
             (id, session_id, profile_id, word, item_kind, position, stage, status, sentence, article_id)
           VALUES ($1, $2, $3, $4, 'drill', $5, 'follow', $6, NULL, NULL)`,
          [
            uuidv4(),
            drillSessionId,
            profileId,
            drillWords[idx],
            idx,
            idx === 0 ? 'in_progress' : 'pending',
          ]
        );
      }
      await client.query('COMMIT');

      const drillRow = await loadSessionRow(pool, drillSessionId);
      return { status: 201, body: await buildSessionPayload(pool, drillRow) };
    }

    // ── Đường ôn từ ván Nối Từ (cầu nối FSRS, thiết kế mục 3) ──
    // Client gửi danh sách từ thô đã chọn ở màn tổng kết ván (từ bị
    // chặn trước — NOT_LEMMA đã thay bằng lemma gợi ý — rồi từ mới
    // gặp); validateSessionBody đã làm sạch (chuỗi hợp lệ, trim,
    // thường hoá, khử trùng giữ thứ tự, trần 10). Tại đây ÁNH XẠ VỀ
    // HEADWORD qua mapWordsToHeadwords như đường drill: từ ngoài
    // dataset / dạng bề mặt không có lemma trong dataset bị loại;
    // còn < 1 từ hợp lệ → 422 VALIDATION_ERROR. Phiên không trừ
    // liều mới/ôn (quota = 0 cả hai), không qua trộn gói, tạo được
    // kể cả khi phiên chính hôm nay đã hoàn thành; bất biến
    // một-phiên-mở đã xử lý ở trên (có phiên mở thì trả phiên đó).
    //
    // KIND ĐÃ CHỐT (kiểm chứng ràng buộc DB 2026-10-28):
    // - PHIÊN: vocab_study_sessions không có cột kind — danh tính
    //   phiên sống ở source_config (JSONB, không CHECK) nên dùng
    //   kind riêng 'wordchain_review'; buildSessionPayload trả
    //   nguyên sourceConfig nên FE phân biệt được phiên này với
    //   phiên mở khác (chặn mềm) qua session.sourceConfig.kind.
    // - ITEM: vocab_session_items.item_kind bị CHECK (022 tạo
    //   ('new','review','lookup'); 025 nới thêm 'drill'; 027 nới
    //   thêm 'quiz') — 'wordchain_review' KHÔNG được phép và đợt
    //   này không đổi schema, nên item tái dùng khuôn drill:
    //   item_kind = 'drill' (cùng chuỗi dạng bài từ-mới của
    //   stageChainFor; FE VocabItemKind đã có 'drill').
    if (sources.wordchainReview) {
      const reviewWords = await mapWordsToHeadwords(client, sources.wordchainReview.words);
      if (reviewWords.length < 1) {
        await client.query('ROLLBACK');
        return errorResult(422, 'VALIDATION_ERROR', 'Chưa có từ hợp lệ nào từ ván để ôn');
      }

      const reviewSessionId = uuidv4();
      const reviewSourceConfig = {
        cefrLevels: sources.cefrLevels ?? settings.cefrLevels,
        articleIds: sources.articleIds ?? null,
        includeLookup: sources.includeLookup,
        includeFamilyOf: sources.includeFamilyOf ?? null,
        tags: sources.tags ?? null,
        supplementary: false,
        kind: 'wordchain_review',
      };
      await client.query(
        `INSERT INTO vocab_study_sessions
           (id, profile_id, study_date, status, new_quota, review_quota, source_config, current_position, total_items)
         VALUES ($1, $2, $3::date, 'in_progress', 0, 0, $4, 0, $5)`,
        [reviewSessionId, profileId, today, JSON.stringify(reviewSourceConfig), reviewWords.length]
      );
      for (let idx = 0; idx < reviewWords.length; idx++) {
        await client.query(
          `INSERT INTO vocab_session_items
             (id, session_id, profile_id, word, item_kind, position, stage, status, sentence, article_id)
           VALUES ($1, $2, $3, $4, 'drill', $5, 'follow', $6, NULL, NULL)`,
          [
            uuidv4(),
            reviewSessionId,
            profileId,
            reviewWords[idx],
            idx,
            idx === 0 ? 'in_progress' : 'pending',
          ]
        );
      }
      await client.query('COMMIT');

      const reviewRow = await loadSessionRow(pool, reviewSessionId);
      return { status: 201, body: await buildSessionPayload(pool, reviewRow) };
    }

    // ── Đường học theo danh sách cá nhân (MY-DICTIONARY) ──────
    // Đúng khuôn diagnosisPattern: server tự đọc items của
    // word_lists thuộc CHÍNH profile (client chỉ gửi wordListId)
    // — danh sách lạ/không phải của mình → 422 VALIDATION_ERROR
    // như khuôn drill (không lộ tồn tại của người khác); danh
    // sách rỗng → 422. Phiên không trừ liều (quota = 0 cả hai),
    // không qua trộn gói; bất biến một-phiên-mở đã xử lý ở trên.
    // Item tái dùng item_kind 'drill' như đường wordchainReview
    // (CHECK của vocab_session_items không có kind riêng cho
    // nguồn này và đợt này không đổi schema); danh tính phiên
    // sống ở source_config: kind 'word_list' + source 'word_list'
    // + listId/listName để FE đối chiếu và để bộ đếm "phiên
    // hoàn thành hôm nay" loại trừ (không trừ liều ngày).
    // Chọn tối đa 20 từ theo ưu tiên: (1) đã đến hạn ôn theo
    // FSRS (due_at <= now, chưa MASTERED — hạn cũ nhất trước);
    // (2) chưa học (chưa có dòng user_vocabularies) theo thứ tự
    // thêm vào; (3) còn lại theo thứ tự thêm vào.
    if (sources.wordListId) {
      const listRes = await client.query(
        `SELECT id, name FROM word_lists WHERE id = $1 AND profile_id = $2`,
        [sources.wordListId, profileId]
      );
      if (listRes.rows.length === 0) {
        await client.query('ROLLBACK');
        return errorResult(422, 'VALIDATION_ERROR', 'Không tìm thấy danh sách từ để học');
      }
      const listRow = listRes.rows[0];

      const itemsRes = await client.query(
        `SELECT word FROM word_list_items
          WHERE list_id = $1
          ORDER BY added_at ASC, word ASC`,
        [listRow.id]
      );
      const listWords: string[] = itemsRes.rows
        .map((r: any) => r.word)
        .filter((w: unknown): w is string => typeof w === 'string' && w !== '');
      if (listWords.length === 0) {
        await client.query('ROLLBACK');
        return errorResult(422, 'VALIDATION_ERROR', 'Danh sách chưa có từ nào');
      }

      const dueRes = await client.query(
        `SELECT word FROM user_vocabularies
          WHERE profile_id = $1 AND word = ANY($2::text[])
            AND due_at IS NOT NULL AND due_at <= now()
            AND learning_state <> 'MASTERED'
          ORDER BY due_at ASC`,
        [profileId, listWords]
      );
      const dueWords: string[] = dueRes.rows.map((r: any) => r.word as string);
      const learnedRes = await client.query(
        `SELECT word FROM user_vocabularies
          WHERE profile_id = $1 AND word = ANY($2::text[])`,
        [profileId, listWords]
      );
      const learnedSet = new Set<string>(learnedRes.rows.map((r: any) => r.word as string));

      const pickedListWords: string[] = [];
      const pickedSet = new Set<string>();
      const pushWord = (w: string) => {
        if (!pickedSet.has(w) && pickedListWords.length < 20) {
          pickedSet.add(w);
          pickedListWords.push(w);
        }
      };
      for (const w of dueWords) pushWord(w);
      for (const w of listWords) {
        if (!learnedSet.has(w)) pushWord(w);
      }
      for (const w of listWords) pushWord(w);

      const listSessionId = uuidv4();
      const listSourceConfig = {
        cefrLevels: sources.cefrLevels ?? settings.cefrLevels,
        articleIds: sources.articleIds ?? null,
        includeLookup: sources.includeLookup,
        includeFamilyOf: sources.includeFamilyOf ?? null,
        tags: sources.tags ?? null,
        supplementary: false,
        kind: 'word_list',
        source: 'word_list',
        listId: listRow.id,
        listName: listRow.name,
      };
      await client.query(
        `INSERT INTO vocab_study_sessions
           (id, profile_id, study_date, status, new_quota, review_quota, source_config, current_position, total_items)
         VALUES ($1, $2, $3::date, 'in_progress', 0, 0, $4, 0, $5)`,
        [listSessionId, profileId, today, JSON.stringify(listSourceConfig), pickedListWords.length]
      );
      for (let idx = 0; idx < pickedListWords.length; idx++) {
        await client.query(
          `INSERT INTO vocab_session_items
             (id, session_id, profile_id, word, item_kind, position, stage, status, sentence, article_id)
           VALUES ($1, $2, $3, $4, 'drill', $5, 'follow', $6, NULL, NULL)`,
          [
            uuidv4(),
            listSessionId,
            profileId,
            pickedListWords[idx],
            idx,
            idx === 0 ? 'in_progress' : 'pending',
          ]
        );
      }
      await client.query('COMMIT');

      const listSessionRow = await loadSessionRow(pool, listSessionId);
      return { status: 201, body: await buildSessionPayload(pool, listSessionRow) };
    }

    // Đã hoàn thành một phiên hôm nay → phiên phụ: liều mới = 0,
    // chỉ nhận từ đến hạn mới + lookup mới (mục 4.1). Phiên DRILL
    // của TT-02 bị loại khỏi bộ đếm này: hoàn thành một lượt luyện
    // mẫu lỗi không được biến phiên chính kế tiếp thành phiên phụ
    // (đó chính là "trừ liều ngày" mà thiết kế cấm). Phiên ôn từ
    // ván Nối Từ (kind 'wordchain_review') và phiên học theo
    // danh sách cá nhân (kind 'word_list') cùng lý do đó.
    const completedRes = await client.query(
      `SELECT COUNT(*)::int AS n FROM vocab_study_sessions
        WHERE profile_id = $1 AND study_date = $2::date AND status = 'completed'
          AND COALESCE(source_config ->> 'kind', '') NOT IN ('error_drill', 'wordchain_review', 'word_list')`,
      [profileId, today]
    );
    const isSupplementary = (completedRes.rows[0].n as number) > 0;
    const newQuota = isSupplementary ? 0 : settings.newPerDay;
    const reviewQuota = settings.newPerDay * settings.reviewRatio;

    const doneTodayRes = await client.query(
      `SELECT DISTINCT i.word FROM vocab_session_items i
         JOIN vocab_study_sessions s ON s.id = i.session_id
        WHERE s.profile_id = $1 AND s.study_date = $2::date
          AND s.status = 'completed' AND i.status IN ('done', 'skipped')`,
      [profileId, today]
    );
    const doneToday = new Set<string>(doneTodayRes.rows.map((r: any) => r.word));

    const picked: PickedItem[] = [];
    const selected = new Set<string>();
    const consumedEventIds: string[] = [];
    let remainingNew = newQuota;

    // Nhóm 1 — từ ôn đến hạn (không trừ liều mới), hạn cũ nhất trước.
    if (reviewQuota > 0) {
      const reviewRes = await client.query(
        `SELECT word FROM user_vocabularies
          WHERE profile_id = $1 AND due_at IS NOT NULL AND due_at <= now()
            AND learning_state <> 'MASTERED'
            AND NOT (word = ANY($3::text[]))
          ORDER BY due_at ASC
          LIMIT $2`,
        [profileId, reviewQuota, [...doneToday]]
      );
      for (const row of reviewRes.rows) {
        picked.push({ word: row.word, kind: 'review', sentence: null, articleId: null });
        selected.add(row.word);
      }
    }

    const masteredRes = await client.query(
      `SELECT word FROM user_vocabularies WHERE profile_id = $1 AND learning_state = 'MASTERED'`,
      [profileId]
    );
    const masteredSet = new Set<string>(masteredRes.rows.map((r: any) => r.word));

    // Nhóm 2 — từ đã tra chờ học (tính vào liều mới; phiên phụ vẫn
    // nhận lookup mới dù liều = 0 theo mục 4.1). Từ đã chui vào gói
    // ở nhóm 1 thì event cũng được tính là đã tiêu thụ, kèm câu gốc
    // được gắn sang item ôn để không mất ngữ cảnh TT-05.
    const eventsRes = await client.query(
      `SELECT id, word, sentence, article_id, origin FROM vocab_lookup_events
        WHERE profile_id = $1 AND consumed = false
        ORDER BY looked_up_at ASC`,
      [profileId]
    );
    for (const ev of eventsRes.rows) {
      if (doneToday.has(ev.word) || masteredSet.has(ev.word)) continue;
      if (selected.has(ev.word)) {
        const item = picked.find((p) => p.word === ev.word);
        if (item && item.sentence == null) {
          item.sentence = ev.sentence;
          item.articleId = ev.article_id;
        }
        consumedEventIds.push(ev.id);
        continue;
      }
      if (!sources.includeLookup) continue;
      if (!isSupplementary && remainingNew <= 0) continue;
      // TT-03 mục 6.1: event origin='quiz' (từ của câu quiz sai)
      // → item_kind='quiz' (CHECK đã nới ở migration 027) để thẻ
      // học mang đúng danh tính nguồn; các origin khác giữ 'lookup'.
      picked.push({
        word: ev.word,
        kind: ev.origin === 'quiz' ? 'quiz' : 'lookup',
        sentence: ev.sentence,
        articleId: ev.article_id,
      });
      selected.add(ev.word);
      consumedEventIds.push(ev.id);
      remainingNew -= 1;
    }

    // Nhóm 3 — từ hay sai chưa thuộc (tính vào liều mới). Loại trừ
    // thêm: từ đã có log ôn trong NGÀY HỌC HIỆN TẠI (ngày Asia/Saigon
    // của review_time khớp saigonToday) — từ vừa được chốt hạng hôm
    // nay mà học lại ngay cùng ngày sẽ phá lịch ôn vừa sinh.
    if (!isSupplementary && remainingNew > 0) {
      const wrongRes = await client.query(
        `SELECT word FROM user_vocabularies
          WHERE profile_id = $1 AND wrong_total > 0 AND learning_state <> 'MASTERED'
            AND (due_at IS NULL OR due_at > now())
            AND (reps = 0 OR learning_state = 'LEARNING')
            AND NOT EXISTS (
              SELECT 1 FROM vocabulary_reviews vr
               WHERE vr.vocabulary_id = user_vocabularies.id
                 AND (vr.review_time AT TIME ZONE 'Asia/Saigon')::date = $2::date
            )
          ORDER BY wrong_total DESC, word ASC`,
        [profileId, today]
      );
      for (const row of wrongRes.rows) {
        if (remainingNew <= 0) break;
        if (selected.has(row.word) || doneToday.has(row.word)) continue;
        picked.push({ word: row.word, kind: 'new', sentence: null, articleId: null });
        selected.add(row.word);
        remainingNew -= 1;
      }
    }

    // Nhóm 4 — từ trong bài của chính người dùng.
    if (!isSupplementary && remainingNew > 0) {
      const articleItems = await pickArticleWords(
        client,
        profileId,
        sources.articleIds,
        selected,
        doneToday,
        remainingNew
      );
      for (const it of articleItems) {
        picked.push(it);
        selected.add(it.word);
        remainingNew -= 1;
      }
    }

    // Nhóm 5 — từ mới theo cấp CEFR (họ từ chèn đầu nhóm nếu có;
    // tiểu nguồn THẺ chèn tiếp theo, trước truy vấn lấp đầy theo cấp).
    if (!isSupplementary && remainingNew > 0) {
      if (sources.includeFamilyOf) {
        const familyWords = await pickFamilyWords(
          client,
          profileId,
          sources.includeFamilyOf,
          selected,
          remainingNew
        );
        for (const w of familyWords) {
          picked.push({ word: w, kind: 'new', sentence: null, articleId: null });
          selected.add(w);
          remainingNew -= 1;
        }
      }
      // Tiểu nguồn thẻ (lớp thẻ kỳ thi/học thuật): cùng bản chất với
      // cefrLevels/includeFamilyOf — đều là tiêu chí chọn TỪ MỚI nên
      // cùng sống ở Nhóm 5. Ý định tường minh của người học (chọn thẻ)
      // thắng đường lấp đầy chung theo cấp nhưng nhường các nguồn cá
      // nhân ở Nhóm 1–4 và họ từ (yêu cầu sâu vào một từ cụ thể).
      // Ngữ nghĩa liều giữ nguyên: trừ liều mới, chỉ từ chưa gặp.
      if (remainingNew > 0 && sources.tags && sources.tags.length > 0) {
        const tagRes = await client.query(
          `SELECT wd.word FROM word_definitions wd
            WHERE EXISTS (SELECT 1 FROM word_tags wt
                           WHERE wt.word = wd.word AND wt.tag = ANY($1::text[]))
              AND NOT EXISTS (SELECT 1 FROM user_vocabularies uv
                               WHERE uv.profile_id = $2 AND uv.word = wd.word)
              AND NOT (wd.word = ANY($3::text[]))
            ORDER BY CASE wd.cefr_level
                       WHEN 'A1' THEN 1 WHEN 'A2' THEN 2 WHEN 'B1' THEN 3
                       WHEN 'B2' THEN 4 WHEN 'C1' THEN 5 WHEN 'C2' THEN 6
                       ELSE 7 END,
                     wd.word ASC
            LIMIT $4`,
          [sources.tags, profileId, [...selected], remainingNew]
        );
        for (const row of tagRes.rows) {
          picked.push({ word: row.word, kind: 'new', sentence: null, articleId: null });
          selected.add(row.word);
          remainingNew -= 1;
        }
      }
      if (remainingNew > 0) {
        const levels = sources.cefrLevels ?? settings.cefrLevels;
        const cefrRes = await client.query(
          `SELECT wd.word FROM word_definitions wd
            WHERE wd.cefr_level = ANY($1::text[])
              AND NOT EXISTS (SELECT 1 FROM user_vocabularies uv
                               WHERE uv.profile_id = $2 AND uv.word = wd.word)
              AND NOT (wd.word = ANY($3::text[]))
            ORDER BY CASE wd.cefr_level
                       WHEN 'A1' THEN 1 WHEN 'A2' THEN 2 WHEN 'B1' THEN 3
                       WHEN 'B2' THEN 4 WHEN 'C1' THEN 5 WHEN 'C2' THEN 6
                       ELSE 7 END,
                     wd.word ASC
            LIMIT $4`,
          [levels, profileId, [...selected], remainingNew]
        );
        for (const row of cefrRes.rows) {
          picked.push({ word: row.word, kind: 'new', sentence: null, articleId: null });
          selected.add(row.word);
          remainingNew -= 1;
        }
      }
    }

    // ── Ôn bù ngày trống (2026-10-26, học từ TypeWords) ─────────
    // Gói thường rỗng hoàn toàn (không từ đến hạn + hết từ mới theo
    // nguồn đã chọn — điển hình là phiên phụ sau khi phiên chính
    // hôm nay đã xong) và người học ĐÃ BẬT công tắc ôn bù → lắp tối
    // đa MỘT LIỀU (newPerDay) từ ĐÃ HỌC: đã chốt hạng ít nhất một
    // lần (reps > 0), chưa thuộc, chưa đến hạn, chọn ngẫu nhiên.
    // Mỗi từ tối đa một lần/ngày: loại doneToday + từ đã có log ôn
    // hôm nay (cùng mẫu loại trừ của Nhóm 3). Item giữ kind
    // 'review' — cùng chuỗi stage và cùng đường chốt hạng FSRS như
    // ôn đúng hạn (FSRS tự xử lý ôn sớm); dấu phân biệt nằm ở
    // source_config.fillReview của PHIÊN (mọi thống kê theo phiên
    // đều truy được về phiên cha; log ôn mang session_id).
    let isFillReview = false;
    if (shouldFillReview(picked.length, settings.fillReviewEnabled)) {
      const fillRes = await client.query(
        `SELECT word FROM user_vocabularies
          WHERE profile_id = $1 AND reps > 0
            AND learning_state <> 'MASTERED'
            AND (due_at IS NULL OR due_at > now())
            AND NOT (word = ANY($3::text[]))
            AND NOT EXISTS (
              SELECT 1 FROM vocabulary_reviews vr
               WHERE vr.vocabulary_id = user_vocabularies.id
                 AND (vr.review_time AT TIME ZONE 'Asia/Saigon')::date = $4::date
            )
          ORDER BY random()
          LIMIT $2`,
        [profileId, settings.newPerDay, [...doneToday], today]
      );
      for (const row of fillRes.rows) {
        picked.push({ word: row.word, kind: 'review', sentence: null, articleId: null });
        selected.add(row.word);
      }
      isFillReview = picked.length > 0;
    }

    if (picked.length === 0) {
      await client.query('ROLLBACK');
      return errorResult(409, 'EMPTY_PACKAGE', 'Chưa có từ nào để học với nguồn đã chọn');
    }

    const sessionId = uuidv4();
    const sourceConfig = {
      cefrLevels: sources.cefrLevels ?? settings.cefrLevels,
      articleIds: sources.articleIds ?? null,
      includeLookup: sources.includeLookup,
      includeFamilyOf: sources.includeFamilyOf ?? null,
      tags: sources.tags ?? null,
      supplementary: isSupplementary,
      ...(isFillReview ? { fillReview: true } : {}),
    };
    await client.query(
      `INSERT INTO vocab_study_sessions
         (id, profile_id, study_date, status, new_quota, review_quota, source_config, current_position, total_items)
       VALUES ($1, $2, $3::date, 'in_progress', $4, $5, $6, 0, $7)`,
      [
        sessionId,
        profileId,
        today,
        isFillReview ? 0 : newQuota,
        isFillReview ? picked.length : reviewQuota,
        JSON.stringify(sourceConfig),
        picked.length,
      ]
    );
    for (let idx = 0; idx < picked.length; idx++) {
      const p = picked[idx];
      await client.query(
        `INSERT INTO vocab_session_items
           (id, session_id, profile_id, word, item_kind, position, stage, status, sentence, article_id)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
        [
          uuidv4(),
          sessionId,
          profileId,
          p.word,
          p.kind,
          idx,
          p.kind === 'review' ? 'identify' : 'follow',
          idx === 0 ? 'in_progress' : 'pending',
          p.sentence,
          p.articleId,
        ]
      );
    }
    if (consumedEventIds.length > 0) {
      await client.query(
        `UPDATE vocab_lookup_events
            SET consumed = true, consumed_session_id = $2
          WHERE id = ANY($1::text[])`,
        [consumedEventIds, sessionId]
      );
    }
    await client.query('COMMIT');

    const sessionRow = await loadSessionRow(pool, sessionId);
    return { status: 201, body: await buildSessionPayload(pool, sessionRow) };
  } catch (err: any) {
    await client.query('ROLLBACK').catch(() => {});
    if (err && err.code === '23505') {
      // Đua tạo phiên: unique index một-phiên-mở đã chặn — trả phiên vừa thắng.
      const open = await findOpenSession(pool, profileId).catch(() => null);
      if (open) return { status: 200, body: await buildSessionPayload(pool, open) };
    }
    console.error('[Vocab] createSession error:', err);
    return errorResult(500, 'INTERNAL_ERROR', 'Lỗi máy chủ nội bộ');
  } finally {
    client.release();
  }
}

// ─── Lấy lại một phiên (mục 3.4) ────────────────────────────

export async function getSession(profileId: string, sessionId: string): Promise<VocabServiceResult> {
  try {
    const session = await loadSessionRow(pool, sessionId);
    if (!session || session.profile_id !== profileId) {
      return errorResult(404, 'NOT_FOUND', 'Không tìm thấy phiên học');
    }
    return { status: 200, body: await buildSessionPayload(pool, session) };
  } catch (err) {
    console.error('[Vocab] getSession error:', err);
    return errorResult(500, 'INTERNAL_ERROR', 'Lỗi máy chủ nội bộ');
  }
}

// ─── Nộp kết quả từng dạng bài (mục 3.5) ────────────────────

const STAGE_SET = ['follow', 'listen', 'spell', 'identify'];
const SELF_RATINGS = ['know', 'dontknow', 'mastered'];

function sourceForItem(item: any): string {
  // TT-02: item drill ghi nguồn 'error_drill' để thẻ từ phân biệt
  // được từ đến từ lượt luyện mẫu lỗi (thiết kế mục 5.2).
  if (item.item_kind === 'drill') return 'error_drill';
  // TT-03: item quiz ghi nguồn 'quiz' — phải đứng TRƯỚC nhánh
  // article_id vì item quiz mang article_id của câu vừa sai.
  if (item.item_kind === 'quiz') return 'quiz';
  if (item.item_kind === 'lookup') return 'lookup';
  if (item.article_id) return 'article';
  return 'cefr';
}

export async function submitItemResult(
  profileId: string,
  sessionId: string,
  itemId: string,
  body: unknown
): Promise<VocabServiceResult> {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return errorResult(422, 'VALIDATION_ERROR', 'Dữ liệu kết quả không hợp lệ');
  }
  const b = body as Record<string, unknown>;
  if (typeof b.stage !== 'string' || !STAGE_SET.includes(b.stage)) {
    return errorResult(422, 'VALIDATION_ERROR', 'stage phải là một trong follow, listen, spell, identify');
  }
  if (!Number.isInteger(b.wrongTimes) || (b.wrongTimes as number) < 0) {
    return errorResult(422, 'VALIDATION_ERROR', 'wrongTimes phải là số nguyên không âm');
  }
  const selfRating = b.selfRating === undefined ? null : b.selfRating;
  if (selfRating !== null && !SELF_RATINGS.includes(selfRating as string)) {
    return errorResult(422, 'VALIDATION_ERROR', "selfRating phải là 'know', 'dontknow', 'mastered' hoặc null");
  }
  let durationMs: number | null = null;
  if (b.durationMs !== undefined && b.durationMs !== null) {
    // Trần 30 phút/stage: đủ rộng cho một dạng bài thật, chặn dữ liệu
    // rác làm phình thống kê thời lượng học (migration 023). Giá trị
    // vượt trần — thường do người học treo phiên quá lâu rồi quay lại
    // làm tiếp — được KẸP về trần thay vì từ chối: từ chối ở đây sẽ
    // làm mất kết quả của một stage đã hoàn thành chỉ vì số liệu thời
    // lượng (lỗi người dùng gặp trên live, ghi nhận 2026-11-09).
    if (!Number.isInteger(b.durationMs) || (b.durationMs as number) < 0) {
      return errorResult(422, 'VALIDATION_ERROR', 'durationMs phải là số nguyên không âm');
    }
    durationMs = Math.min(b.durationMs as number, 1800000);
  }
  if (selfRating !== null && b.stage !== 'identify') {
    return errorResult(422, 'VALIDATION_ERROR', 'selfRating chỉ dùng ở dạng bài identify');
  }

  let client;
  try {
    client = await pool.connect();
  } catch (err) {
    console.error('[Vocab] submitItemResult connect error:', err);
    return errorResult(500, 'INTERNAL_ERROR', 'Lỗi máy chủ nội bộ');
  }

  try {
    await client.query('BEGIN');

    const sessionRes = await client.query(
      `SELECT id, profile_id, status, total_items FROM vocab_study_sessions
        WHERE id = $1 FOR UPDATE`,
      [sessionId]
    );
    if (sessionRes.rows.length === 0 || sessionRes.rows[0].profile_id !== profileId) {
      await client.query('ROLLBACK');
      return errorResult(404, 'NOT_FOUND', 'Không tìm thấy phiên học');
    }
    const session = sessionRes.rows[0];
    if (session.status !== 'in_progress') {
      await client.query('ROLLBACK');
      return errorResult(409, 'CONFLICT', 'Phiên học đã kết thúc');
    }

    const itemRes = await client.query(
      `SELECT id, session_id, word, item_kind, position, stage, status,
              is_retry, wrong_times, grade, sentence, article_id,
              self_rating, duration_ms, wrong_total_all, retry_round, retry_passed
         FROM vocab_session_items
        WHERE id = $1 AND session_id = $2 FOR UPDATE`,
      [itemId, sessionId]
    );
    if (itemRes.rows.length === 0) {
      await client.query('ROLLBACK');
      return errorResult(404, 'NOT_FOUND', 'Không tìm thấy từ trong phiên học');
    }
    const item = itemRes.rows[0];
    if (item.status === 'done' || item.status === 'skipped') {
      await client.query('ROLLBACK');
      return errorResult(409, 'CONFLICT', 'Từ này đã hoàn thành trong phiên');
    }
    if (b.stage !== item.stage) {
      await client.query('ROLLBACK');
      return errorResult(422, 'VALIDATION_ERROR', 'Dạng bài không khớp với trạng thái hiện tại của từ');
    }

    const settings = await ensureSettingsRow(client, profileId);
    const now = new Date();

    const audioRes = await client.query(
      `SELECT audio_url FROM word_definitions WHERE word = $1`,
      [item.word]
    );
    const hasAudio = audioRes.rows.length > 0 && audioRes.rows[0].audio_url != null;
    const chain = stageChainFor(item.item_kind, hasAudio, item.is_retry === true);
    const stageIdx = chain.indexOf(item.stage as StudyStage);
    const isLastStage = stageIdx === -1 || stageIdx === chain.length - 1;

    // Sai của riêng dạng bài này; "Không biết" ở identify tính thêm 1 (mục 2.3/4.3).
    const effectiveWrong =
      (b.wrongTimes as number) + (item.stage === 'identify' && selfRating === 'dontknow' ? 1 : 0);

    // wrong_total tích luỹ MỌI lần sai (kể cả follow — mục 2.3/5.3);
    // thẻ chỉ được tạo tại đây khi thật sự có sai, từ chưa có thẻ và
    // học sạch sẽ được applyReviewOutcome tạo lúc chốt hạng.
    if (effectiveWrong > 0) {
      await client.query(
        `INSERT INTO user_vocabularies (id, profile_id, word, learning_state, mastery_level, is_saved, encounter_count, last_encountered_at, source, wrong_total)
         VALUES ($1, $2, $3, 'NEW', 0, false, 1, $4, $5, $6)
         ON CONFLICT (profile_id, word) DO UPDATE SET
           wrong_total = user_vocabularies.wrong_total + EXCLUDED.wrong_total`,
        [uuidv4(), profileId, item.word, now, sourceForItem(item), effectiveWrong]
      );
    }

    // Số sai ĐÃ LỌC của item: bỏ follow, vòng làm lại giữ nguyên (hạng đã chốt).
    const filteredWrong =
      item.stage !== 'follow' && item.is_retry !== true
        ? item.wrong_times + effectiveWrong
        : item.wrong_times;

    // Migration 023 — trạng thái item mang xuyên stage (vòng làm
    // lại KHÔNG chạm hai cột này: hạng đã chốt, dữ liệu đã lưu giữ
    // nguyên): cộng dồn duration_ms của stage vừa nộp, và lưu
    // self_rating khi stage là identify — item review nộp rating ở
    // stage ĐẦU, phải còn nguyên khi chốt grade ở stage cuối.
    const storedRating: string | null =
      selfRating ?? (typeof item.self_rating === 'string' ? item.self_rating : null);
    if (item.is_retry !== true) {
      await client.query(
        `UPDATE vocab_session_items
            SET duration_ms = duration_ms + $2,
                self_rating = CASE WHEN $3 THEN $4 ELSE self_rating END,
                updated_at = $5
          WHERE id = $1`,
        [item.id, durationMs ?? 0, item.stage === 'identify' && selfRating !== null, selfRating, now]
      );
      // Migration 051 — tổng sai CHƯA LỌC của item gốc: cộng
      // effectiveWrong của MỌI stage gốc (gồm cả follow bị
      // loại khỏi điểm hạng). Đây là căn cứ ứng viên vòng làm
      // lại (thiết kế 5.2); sai ở các stage vòng làm lại
      // KHÔNG cộng vào đây (chỉ cộng wrong_total toàn cục ở
      // trên như cũ).
      await client.query(
        `UPDATE vocab_session_items
            SET wrong_total_all = wrong_total_all + $2, updated_at = $3
          WHERE id = $1`,
        [item.id, effectiveWrong, now]
      );
    }

    let itemStatus: string = item.status;
    let itemStageOut: string = item.stage;
    let gradeInfo: { grade: GradeValue; gradeLabel: string; nextDueAt: string } | null = null;
    let masteredMarked = false;
    let retryPassedNow: boolean | null = null;
    let retryRoundOut: number | null = null;

    if (selfRating === 'mastered') {
      // "Đã thuộc" ở identify: rời phiên ngay (item skipped), thẻ
      // sang MASTERED nhưng không xoá — giữ nguyên lịch (mục 2.5/4.2).
      await markCardMastered(client, profileId, item.word, sourceForItem(item), now);
      masteredMarked = true;
      itemStatus = 'skipped';
      await client.query(
        `UPDATE vocab_session_items SET status = 'skipped', wrong_times = $2, updated_at = $3 WHERE id = $1`,
        [item.id, filteredWrong, now]
      );
    } else if (!isLastStage) {
      const nextStage = chain[stageIdx + 1];
      itemStatus = 'in_progress';
      itemStageOut = nextStage;
      await client.query(
        `UPDATE vocab_session_items SET stage = $2, status = 'in_progress', wrong_times = $3, updated_at = $4 WHERE id = $1`,
        [item.id, nextStage, filteredWrong, now]
      );
    } else if (item.is_retry === true) {
      // Vòng làm lại xong: không đổi hạng/lịch đã chốt, không ghi log.
      // Đợt siết vòng làm lại (migration 051, thiết kế 5.2):
      // stage cuối của chuỗi retry luôn là spell — "qua sạch"
      // khi spell nộp 0 sai. Chưa sạch mà còn vòng (retry_round
      // < 3) thì khối mở vòng bên dưới mở vòng kế ngay trong
      // cùng giao dịch; hết trần thì item đóng hẳn với
      // retry_passed = false.
      itemStatus = 'done';
      retryPassedNow = effectiveWrong === 0;
      // Chụp vòng VỪA khép trước khi khối mở vòng bên dưới
      // cộng retry_round cho vòng kế (response phải nói vòng
      // vừa xong, payload GET mới nói vòng sắp học).
      retryRoundOut = item.retry_round ?? 0;
      await client.query(
        `UPDATE vocab_session_items SET status = 'done', retry_passed = $2, updated_at = $3 WHERE id = $1`,
        [item.id, retryPassedNow, now]
      );
    } else {
      // Chốt hạng ngay khi item xong (mục 2.3) + lên lịch FSRS
      // qua applyReviewOutcome (đợt 4; bước 1 là lịch cố định).
      // Ghi đè tự kiểm tra áp từ self_rating ĐÃ LƯU (migration 023)
      // cho mọi item_kind — không chỉ rating của request chốt.
      const grade = gradeWithSelfRating(gradeFromWrongTimes(filteredWrong, settings), storedRating);
      const outcome = await applyReviewOutcome(client, {
        profileId,
        word: item.word,
        grade,
        filteredWrongTimes: filteredWrong,
        thresholds: settings,
        sessionId,
        exerciseType: item.stage,
        durationMs,
        sourceOnInsert: sourceForItem(item),
        now,
      });
      itemStatus = 'done';
      gradeInfo = {
        grade,
        gradeLabel: GRADE_LABEL[grade],
        nextDueAt: outcome.nextDueAt.toISOString(),
      };
      await client.query(
        `UPDATE vocab_session_items SET status = 'done', grade = $2, wrong_times = $3, updated_at = $4 WHERE id = $1`,
        [item.id, grade, filteredWrong, now]
      );
    }

    // Vòng làm lại (mục 4.2 + siết vòng làm lại, migration 051,
    // thiết kế 5.2): khi MỌI item của phiên đã đóng (không còn
    // pending/in_progress — vòng mở theo "đợt sóng": cả vòng
    // hiện tại đóng hết mới mở vòng kế), các item có tổng sai
    // CHƯA LỌC > 0 và chưa qua sạch được mở vòng làm lại
    // follow → spell. Predicate hợp nhất cho cả vòng đầu
    // (retry_round 0, retry_passed NULL) và vòng kế (đã trượt
    // vòng trước): retry_passed IS NOT TRUE và retry_round < 3
    // (trần 3 vòng). Item 'skipped' (Đã thuộc ở identify)
    // không bao giờ là ứng viên — giữ như hành vi cũ.
    let retryItemIds: string[] = [];
    if (itemStatus === 'done' || itemStatus === 'skipped') {
      const remainingRes = await client.query(
        `SELECT COUNT(*)::int AS n FROM vocab_session_items
          WHERE session_id = $1 AND status IN ('pending', 'in_progress')`,
        [sessionId]
      );
      if (remainingRes.rows[0].n === 0) {
        const candRes = await client.query(
          `SELECT id FROM vocab_session_items
            WHERE session_id = $1 AND status = 'done' AND wrong_total_all > 0
              AND retry_passed IS NOT TRUE AND retry_round < 3
            ORDER BY position ASC`,
          [sessionId]
        );
        if (candRes.rows.length > 0) {
          retryItemIds = candRes.rows.map((r: any) => r.id);
          await client.query(
            `UPDATE vocab_session_items
                SET is_retry = true, status = 'pending', stage = 'follow',
                    retry_round = retry_round + 1, updated_at = $2
              WHERE id = ANY($1::text[])`,
            [retryItemIds, now]
          );
        }
      }
    }

    // Vị trí học dở + tiến độ sau mọi cập nhật.
    const itemsAfter = await loadSessionItems(client, sessionId);
    const firstOpen = itemsAfter.find((i: any) => i.status === 'pending' || i.status === 'in_progress');
    const currentPosition = firstOpen ? firstOpen.position : session.total_items;
    const doneItems = itemsAfter.filter(
      (i: any) => i.status === 'done' || i.status === 'skipped'
    ).length;
    await client.query(
      `UPDATE vocab_study_sessions SET current_position = $2, updated_at = $3 WHERE id = $1`,
      [sessionId, currentPosition, now]
    );

    await client.query('COMMIT');

    const itemBody: any = {
      id: item.id,
      word: item.word,
      status: itemStatus,
      stage: itemStageOut,
      wrongTimes: filteredWrong,
    };
    if (gradeInfo) {
      itemBody.grade = gradeInfo.grade;
      itemBody.gradeLabel = gradeInfo.gradeLabel;
      itemBody.nextDueAt = gradeInfo.nextDueAt;
    }
    if (masteredMarked) itemBody.mastered = true;
    if (retryPassedNow !== null) {
      itemBody.retryPassed = retryPassedNow;
      itemBody.retryRound = retryRoundOut ?? 0;
    }

    const responseBody: any = {
      item: itemBody,
      session: {
        doneItems,
        totalItems: session.total_items,
        currentPosition,
        status: 'in_progress',
      },
      nextItemId: firstOpen ? firstOpen.id : null,
    };
    if (retryItemIds.length > 0) responseBody.retryItems = retryItemIds;
    return { status: 200, body: responseBody };
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    console.error('[Vocab] submitItemResult error:', err);
    return errorResult(500, 'INTERNAL_ERROR', 'Lỗi máy chủ nội bộ');
  } finally {
    client.release();
  }
}

// ─── Chốt / bỏ phiên (mục 3.5) ──────────────────────────────

async function closeSession(
  profileId: string,
  sessionId: string,
  action: 'complete' | 'abandon'
): Promise<VocabServiceResult> {
  let client;
  try {
    client = await pool.connect();
  } catch (err) {
    console.error('[Vocab] closeSession connect error:', err);
    return errorResult(500, 'INTERNAL_ERROR', 'Lỗi máy chủ nội bộ');
  }
  try {
    await client.query('BEGIN');
    const sessionRes = await client.query(
      `SELECT id, profile_id, status FROM vocab_study_sessions WHERE id = $1 FOR UPDATE`,
      [sessionId]
    );
    if (sessionRes.rows.length === 0 || sessionRes.rows[0].profile_id !== profileId) {
      await client.query('ROLLBACK');
      return errorResult(404, 'NOT_FOUND', 'Không tìm thấy phiên học');
    }
    const session = sessionRes.rows[0];
    const now = new Date();

    if (action === 'complete') {
      if (session.status === 'abandoned') {
        await client.query('ROLLBACK');
        return errorResult(409, 'CONFLICT', 'Phiên học đã bị bỏ');
      }
      if (session.status === 'in_progress') {
        const openRes = await client.query(
          `SELECT COUNT(*)::int AS n FROM vocab_session_items
            WHERE session_id = $1 AND status IN ('pending', 'in_progress')`,
          [sessionId]
        );
        if (openRes.rows[0].n > 0) {
          await client.query('ROLLBACK');
          return errorResult(409, 'CONFLICT', 'Phiên học còn từ chưa hoàn thành');
        }
        await client.query(
          `UPDATE vocab_study_sessions SET status = 'completed', completed_at = $2, updated_at = $2 WHERE id = $1`,
          [sessionId, now]
        );
      }
    } else {
      if (session.status === 'completed') {
        await client.query('ROLLBACK');
        return errorResult(409, 'CONFLICT', 'Phiên học đã hoàn thành, không bỏ được');
      }
      if (session.status === 'in_progress') {
        await client.query(
          `UPDATE vocab_study_sessions SET status = 'abandoned', updated_at = $2 WHERE id = $1`,
          [sessionId, now]
        );
      }
    }
    await client.query('COMMIT');

    const row = await loadSessionRow(pool, sessionId);
    return { status: 200, body: await buildSessionPayload(pool, row) };
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    console.error('[Vocab] closeSession error:', err);
    return errorResult(500, 'INTERNAL_ERROR', 'Lỗi máy chủ nội bộ');
  } finally {
    client.release();
  }
}

export function completeSession(profileId: string, sessionId: string): Promise<VocabServiceResult> {
  return closeSession(profileId, sessionId, 'complete');
}

export function abandonSession(profileId: string, sessionId: string): Promise<VocabServiceResult> {
  return closeSession(profileId, sessionId, 'abandon');
}

// ─── Ba sổ từ (mục 3.7 + định nghĩa 5.3) ────────────────────

const BOOK_DEFS: Record<string, { where: string; order: string }> = {
  saved: {
    where: `uv.is_saved = true`,
    // user_vocabularies không có cột updated_at — dùng mốc gặp gần
    // nhất (last_encountered_at) làm tiêu chí "mới nhất" của sổ.
    order: `uv.last_encountered_at DESC, uv.word ASC`,
  },
  wrong: {
    where: `uv.wrong_total > 0 AND uv.learning_state <> 'MASTERED'`,
    order: `uv.wrong_total DESC, uv.word ASC`,
  },
  mastered: {
    where: `uv.learning_state = 'MASTERED'`,
    order: `uv.mastered_at DESC NULLS LAST, uv.word ASC`,
  },
  learning: {
    where: `uv.learning_state <> 'MASTERED'`,
    order: `uv.due_at ASC NULLS LAST, uv.word ASC`,
  },
};

export async function listWords(
  profileId: string,
  query: Record<string, unknown>
): Promise<VocabServiceResult> {
  const book = typeof query?.book === 'string' ? query.book : '';
  const def = BOOK_DEFS[book];
  if (!def) {
    return errorResult(422, 'VALIDATION_ERROR', 'book phải là saved, wrong, mastered hoặc learning');
  }
  let page = 1;
  if (query.page !== undefined) {
    page = Number(query.page);
    if (!Number.isInteger(page) || page < 1) {
      return errorResult(422, 'VALIDATION_ERROR', 'page phải là số nguyên từ 1');
    }
  }
  let pageSize = 50;
  if (query.pageSize !== undefined) {
    pageSize = Number(query.pageSize);
    if (!Number.isInteger(pageSize) || pageSize < 1 || pageSize > 100) {
      return errorResult(422, 'VALIDATION_ERROR', 'pageSize phải là số nguyên từ 1 đến 100');
    }
  }

  try {
    const countRes = await pool.query(
      `SELECT COUNT(*)::int AS n
         FROM user_vocabularies uv
         JOIN word_definitions wd ON wd.word = uv.word
        WHERE uv.profile_id = $1 AND ${def.where}`,
      [profileId]
    );
    const total = countRes.rows[0].n as number;

    const res = await pool.query(
      `SELECT uv.word, uv.learning_state, uv.is_saved, uv.due_at, uv.reps,
              uv.wrong_total, uv.mastered_at,
              wd.phonetic, wd.cefr_level, wd.cefr_suggested,
              (SELECT d ->> 'meaning_vi'
                 FROM jsonb_array_elements(wd.definitions) AS d
                WHERE NULLIF(d ->> 'meaning_vi', '') IS NOT NULL
                LIMIT 1) AS meaning_vi,
              (SELECT COALESCE(json_agg(t.tag ORDER BY t.tag), '[]'::json)
                 FROM word_tags t
                WHERE t.word = wd.word) AS tags_list
         FROM user_vocabularies uv
         JOIN word_definitions wd ON wd.word = uv.word
        WHERE uv.profile_id = $1 AND ${def.where}
        ORDER BY ${def.order}
        LIMIT $2 OFFSET $3`,
      [profileId, pageSize, (page - 1) * pageSize]
    );

    return {
      status: 200,
      body: {
        items: res.rows.map((r: any) => ({
          word: r.word,
          card: {
            word: r.word,
            phonetic: r.phonetic ?? null,
            cefr_level: r.cefr_level ?? null,
            cefr_suggested: r.cefr_suggested === true,
            meaning_vi: r.meaning_vi ?? null,
            tags: Array.isArray(r.tags_list) ? r.tags_list : [],
          },
          learningState: r.learning_state,
          isSaved: r.is_saved === true,
          dueAt: r.due_at,
          reps: r.reps,
          wrongTotal: r.wrong_total,
          masteredAt: r.mastered_at,
        })),
        total,
        page,
        pageSize,
      },
    };
  } catch (err) {
    console.error('[Vocab] listWords error:', err);
    return errorResult(500, 'INTERNAL_ERROR', 'Lỗi máy chủ nội bộ');
  }
}


