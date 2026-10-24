/**
 * Vocab scheduler — TT-01, service lên lịch ôn sau MỘT interface duy
 * nhất `applyReviewOutcome` (thiết kế mục 2.4). Đợt 2 cài đặt BƯỚC 1:
 * lịch cố định theo số lần sai đã lọc. Đợt 4 thay ruột bằng ts-fsrs
 * (mục 2.1–2.2) — API/schema/hàm gọi không đổi.
 *
 * Quy tắc bước 1 (mục 2.3 + 2.4 + 2.5):
 *   - Hạng từ số sai ĐÃ LỌC (không tính dạng bài follow):
 *       <= easyMaxWrong → Easy(4) · <= goodMaxWrong → Good(3) ·
 *       <= hardMaxWrong → Hard(2) · còn lại → Again(1).
 *     Ngưỡng đọc từ vocab_study_settings của chính người học.
 *   - Hạn ôn cố định: 0 sai → +7 ngày · 1 sai → +3 ngày · >= 2 sai
 *     → +1 ngày. Cột FSRS chi tiết (stability/difficulty) để NULL.
 *   - Trạng thái học: NEW → LEARNING ở lần gặp đầu; thẻ đã có lịch
 *     (due_at cũ khác NULL) → REVIEWING; đạt mốc thuộc → MASTERED.
 *   - Thuộc tự động (tương đương bước 1 ở 2.5): 3 lần gặp liên tiếp
 *     đều 0 sai đã lọc → MASTERED, KHÔNG xoá thẻ — bỏ thuộc là khôi
 *     phục đúng lịch cũ.
 *   - Mỗi lần chốt hạng ghi một dòng vocabulary_reviews
 *     (game_type='study') làm nhật ký; bước 2/đợt 4 đọc lại được.
 */

import { randomUUID as uuidv4 } from 'node:crypto';

export type Queryable = {
  query: (sql: string, params?: any[]) => Promise<{ rows: any[] }>;
};

export type GradeValue = 1 | 2 | 3 | 4;

export const GRADE_CODE: Record<GradeValue, string> = {
  1: 'again',
  2: 'hard',
  3: 'good',
  4: 'easy',
};

export const GRADE_LABEL: Record<GradeValue, string> = {
  1: 'Again',
  2: 'Hard',
  3: 'Good',
  4: 'Easy',
};

export interface WrongThresholds {
  easyMaxWrong: number;
  goodMaxWrong: number;
  hardMaxWrong: number;
}

/** Số sai đã lọc → hạng, theo ngưỡng trong cài đặt của người học (mục 2.3). */
export function gradeFromWrongTimes(filteredWrongTimes: number, thresholds: WrongThresholds): GradeValue {
  if (filteredWrongTimes <= thresholds.easyMaxWrong) return 4;
  if (filteredWrongTimes <= thresholds.goodMaxWrong) return 3;
  if (filteredWrongTimes <= thresholds.hardMaxWrong) return 2;
  return 1;
}

/**
 * Ghi đè tự kiểm tra (mục 2.3 — TUYỆT ĐỐI cho mọi item_kind, áp từ
 * self_rating ĐÃ LƯU trên item chứ không chỉ rating của request
 * chốt): 'know' → hạng tối thiểu Good; 'dontknow' → Again.
 * 'mastered' không đi qua đường này (xử lý ngay khi nộp, mục 2.5).
 */
export function gradeWithSelfRating(grade: GradeValue, selfRating: string | null | undefined): GradeValue {
  if (selfRating === 'know') return Math.max(grade, 3) as GradeValue;
  if (selfRating === 'dontknow') return 1;
  return grade;
}

/** Lịch cố định bước 1 (mục 2.4): 0 sai → 7 ngày, 1 sai → 3 ngày, từ 2 sai → 1 ngày. */
export function fixedIntervalDays(filteredWrongTimes: number): number {
  if (filteredWrongTimes <= 0) return 7;
  if (filteredWrongTimes === 1) return 3;
  return 1;
}

const DAY_MS = 24 * 60 * 60 * 1000;

export interface ReviewOutcomeInput {
  profileId: string;
  word: string;
  /** Hạng đã chốt ở tầng phiên (đã gồm ghi đè tự kiểm tra ở mục 2.3). */
  grade: GradeValue;
  /** Số lần sai đã lọc của lần gặp này — căn cứ tính lịch cố định + mốc thuộc tự động. */
  filteredWrongTimes: number;
  thresholds: WrongThresholds;
  sessionId: string;
  /** Dạng bài cuối cùng của item ('spell' | 'identify' | 'listen' | 'mixed'). */
  exerciseType: string;
  /** Thời lượng dạng bài cuối (ms) — ghi vào response_time của nhật ký; null nếu FE không gửi. */
  durationMs: number | null;
  /** Nguồn ghi khi phải tạo thẻ mới (điểm vào hệ học gần nhất). */
  sourceOnInsert: string;
  now: Date;
}

export interface ReviewOutcome {
  intervalDays: number;
  nextDueAt: Date;
  learningState: string;
  autoMastered: boolean;
  reps: number;
}

/**
 * Áp kết quả một lần gặp đã chốt hạng lên thẻ của người học, trong
 * transaction của caller (mọi ghi qua `client`): cập nhật lịch trên
 * user_vocabularies + ghi nhật ký vocabulary_reviews. Thẻ chưa tồn
 * tại (từ mới CEFR/bài chưa từng có thẻ) thì tạo mới tại đây.
 */
export async function applyReviewOutcome(client: Queryable, input: ReviewOutcomeInput): Promise<ReviewOutcome> {
  const { profileId, word, now } = input;

  const cardRes = await client.query(
    `SELECT id, learning_state, due_at, reps
       FROM user_vocabularies
      WHERE profile_id = $1 AND word = $2
      FOR UPDATE`,
    [profileId, word]
  );

  let cardId: string;
  let prevState = 'NEW';
  let prevDue: Date | null = null;
  let prevReps = 0;
  if (cardRes.rows.length > 0) {
    const row = cardRes.rows[0];
    cardId = row.id;
    prevState = row.learning_state;
    prevDue = row.due_at ? new Date(row.due_at) : null;
    prevReps = row.reps ?? 0;
  } else {
    cardId = uuidv4();
    await client.query(
      `INSERT INTO user_vocabularies (id, profile_id, word, learning_state, mastery_level, is_saved, encounter_count, last_encountered_at, source)
       VALUES ($1, $2, $3, 'NEW', 0, false, 1, $4, $5)`,
      [cardId, profileId, word, now, input.sourceOnInsert]
    );
  }

  const intervalDays = fixedIntervalDays(input.filteredWrongTimes);
  const nextDueAt = new Date(now.getTime() + intervalDays * DAY_MS);
  const reps = prevReps + 1;

  // Thuộc tự động: lần này 0 sai và HAI lần gặp gần nhất trước đó
  // (theo nhật ký study) cũng 0 sai → đủ 3 lần liên tiếp.
  let autoMastered = false;
  if (input.filteredWrongTimes === 0) {
    const prevLogs = await client.query(
      `SELECT wrong_times FROM vocabulary_reviews
        WHERE vocabulary_id = $1 AND game_type = 'study'
        ORDER BY review_time DESC, id DESC
        LIMIT 2`,
      [cardId]
    );
    autoMastered =
      prevLogs.rows.length === 2 && prevLogs.rows.every((r: any) => r.wrong_times === 0);
  }

  let learningState: string;
  if (autoMastered) learningState = 'MASTERED';
  else if (prevState === 'NEW') learningState = 'LEARNING';
  else if (prevDue !== null) learningState = 'REVIEWING';
  else learningState = prevState;

  await client.query(
    `UPDATE user_vocabularies
        SET learning_state = $2, reps = $3, scheduled_days = $4,
            due_at = $5, last_review_at = $6,
            mastered_at = CASE WHEN $7 THEN $6 ELSE mastered_at END
      WHERE id = $1`,
    [cardId, learningState, reps, intervalDays, nextDueAt, now, autoMastered]
  );

  const exerciseType = ['spell', 'identify', 'listen'].includes(input.exerciseType)
    ? input.exerciseType
    : 'mixed';
  await client.query(
    `INSERT INTO vocabulary_reviews
       (id, vocabulary_id, review_time, result, response_time, game_type,
        next_review_at, interval, review_count,
        session_id, exercise_type, wrong_times, grade, stability_after, difficulty_after)
     VALUES ($1, $2, $3, $4, $5, 'study', $6, $7, $8, $9, $10, $11, $12, NULL, NULL)`,
    [
      uuidv4(),
      cardId,
      now,
      GRADE_CODE[input.grade],
      input.durationMs,
      nextDueAt,
      intervalDays,
      reps,
      input.sessionId,
      exerciseType,
      input.filteredWrongTimes,
      input.grade,
    ]
  );

  return { intervalDays, nextDueAt, learningState, autoMastered, reps };
}

/**
 * Đánh dấu một từ là ĐÃ THUỘC (mục 2.5): chỉ đổi trạng thái + mốc
 * thuộc, giữ nguyên toàn bộ lịch/thẻ. Chưa có thẻ thì tạo mới ở
 * trạng thái MASTERED. Dùng cho cả nút "Đã thuộc" ở identify trong
 * phiên lẫn endpoint /words/:word/mastered.
 */
export async function markCardMastered(
  client: Queryable,
  profileId: string,
  word: string,
  sourceOnInsert: string,
  now: Date
): Promise<void> {
  await client.query(
    `INSERT INTO user_vocabularies (id, profile_id, word, learning_state, mastery_level, is_saved, encounter_count, last_encountered_at, source, mastered_at)
     VALUES ($1, $2, $3, 'MASTERED', 0, false, 1, $4, $5, $4)
     ON CONFLICT (profile_id, word) DO UPDATE SET
       learning_state = 'MASTERED', mastered_at = $4`,
    [uuidv4(), profileId, word, now, sourceOnInsert]
  );
}

/**
 * Bỏ đánh dấu ĐÃ THUỘC: khôi phục trạng thái học suy từ chính thẻ
 * (đã ôn → REVIEWING nếu còn lịch, không thì LEARNING; chưa ôn lần
 * nào → NEW) và xoá mốc thuộc. Thẻ không tồn tại/không ở MASTERED
 * thì không làm gì.
 */
export async function unmarkCardMastered(client: Queryable, profileId: string, word: string): Promise<void> {
  const res = await client.query(
    `SELECT learning_state, reps, due_at FROM user_vocabularies
      WHERE profile_id = $1 AND word = $2`,
    [profileId, word]
  );
  if (res.rows.length === 0 || res.rows[0].learning_state !== 'MASTERED') return;
  const row = res.rows[0];
  const restored = row.reps > 0 ? (row.due_at ? 'REVIEWING' : 'LEARNING') : 'NEW';
  await client.query(
    `UPDATE user_vocabularies
        SET learning_state = $3, mastered_at = NULL
      WHERE profile_id = $1 AND word = $2`,
    [profileId, word, restored]
  );
}
