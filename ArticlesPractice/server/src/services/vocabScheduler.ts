/**
 * Vocab scheduler — TT-01, service lên lịch ôn sau MỘT interface duy
 * nhất `applyReviewOutcome` (thiết kế mục 2.4).
 *
 * Đợt 2 cài BƯỚC 1 (lịch cố định +7/+3/+1 ngày theo số sai đã lọc).
 * Đợt 4 thay ruột bằng FSRS thật qua `ts-fsrs` (mục 2.1–2.2) — chữ
 * ký interface, quy tắc chấm hạng và hành vi thuộc giữ nguyên:
 *
 *   - Hạng từ số sai ĐÃ LỌC (không tính dạng bài follow):
 *       <= easyMaxWrong → Easy(4) · <= goodMaxWrong → Good(3) ·
 *       <= hardMaxWrong → Hard(2) · còn lại → Again(1).
 *     Ngưỡng đọc từ vocab_study_settings của chính người học.
 *   - Ghi đè tự kiểm tra (mục 2.3): 'know' → tối thiểu Good;
 *     'dontknow' → Again — áp ở tầng phiên từ self_rating ĐÃ LƯU.
 *   - Hạn ôn + toàn bộ cột FSRS (stability, difficulty, fsrs_state,
 *     elapsed_days, scheduled_days, learning_steps, reps, lapses,
 *     last_review_at) lấy từ Card mà ts-fsrs trả ra sau khi áp hạng.
 *     Hành vi đo thật (ts-fsrs 5.4.2, tham số mục 2.1): thẻ mới
 *     Again → +10 phút (bước học), Hard → +15 phút, Good → +2 ngày,
 *     Easy → +10 ngày; thẻ Review có stability càng cao hạn càng xa.
 *   - Trạng thái học: NEW → LEARNING ở lần gặp đầu; thẻ đã có lịch
 *     (due_at cũ khác NULL) → REVIEWING; đạt mốc thuộc → MASTERED.
 *   - Thuộc tự động (giữ nguyên từ bước 1): 3 lần gặp liên tiếp đều
 *     0 sai đã lọc → MASTERED, KHÔNG xoá thẻ — bỏ thuộc là khôi
 *     phục đúng lịch cũ.
 *   - Mỗi lần chốt hạng ghi một dòng vocabulary_reviews
 *     (game_type='study') kèm snapshot stability/difficulty SAU lần
 *     ôn để đợt hiệu chỉnh FSRS sau này đọc lại được.
 *   - Thẻ tiền-FSRS (tạo ở bước 1: stability NULL): reps = 0 →
 *     createEmptyCard(); reps > 0 → lắp Card theo công thức mục 2.2
 *     (stability ?? 0, state lấy từ fsrs_state đang là New) — ts-fsrs
 *     khởi tạo FSRS cho chúng ở lần ôn đầu tiên sau nâng cấp.
 */

import { randomUUID as uuidv4 } from 'node:crypto';
import {
  fsrs,
  createEmptyCard,
  State,
  type Card,
  type FSRSParameters,
  type Grade,
} from 'ts-fsrs';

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

// ─── FSRS (mục 2.1–2.2) ─────────────────────────────────────

/**
 * Tham số FSRS đã chốt ở mục 2.1: retention 0,9; trần khoảng 365
 * ngày; bật fuzz rải hạn; một bước học trong ngày 10 phút (phiên học
 * theo ngày nên không cần nấc 1 phút của TypeWords); trọng số để
 * mặc định của thư viện — không mang mảng trọng số của TypeWords.
 */
export const FSRS_PARAMS: Partial<FSRSParameters> = {
  request_retention: 0.9,
  maximum_interval: 365,
  enable_fuzz: true,
  enable_short_term: true,
  learning_steps: ['10m'],
  relearning_steps: ['10m'],
};

const scheduler = fsrs(FSRS_PARAMS);

/** Hình dạng tối thiểu của một dòng user_vocabularies mà FSRS cần. */
export interface VocabCardRow {
  learning_state: string;
  fsrs_state: number | null;
  stability: number | null;
  difficulty: number | null;
  due_at: Date | string | null;
  last_review_at: Date | string | null;
  reps: number | null;
  lapses: number | null;
  elapsed_days: number | null;
  scheduled_days: number | null;
  learning_steps: number | null;
}

/**
 * Ánh xạ dòng DB → Card của ts-fsrs (mục 2.2). Thẻ chưa từng ôn
 * (reps = 0 và stability NULL) → createEmptyCard(); thẻ tiền-FSRS
 * đã ôn ở bước 1 (reps > 0, stability vẫn NULL) → lắp theo công
 * thức với stability ?? 0 — ts-fsrs sẽ sinh stability thật ở lần
 * áp hạng này.
 */
export function cardFromRow(row: VocabCardRow, now: Date): Card {
  if ((row.reps ?? 0) === 0 && row.stability == null) {
    return createEmptyCard(now);
  }
  return {
    due: row.due_at ? new Date(row.due_at) : now,
    stability: row.stability ?? 0,
    difficulty: row.difficulty ?? 0,
    elapsed_days: row.elapsed_days ?? 0,
    scheduled_days: row.scheduled_days ?? 0,
    learning_steps: row.learning_steps ?? 0,
    reps: row.reps ?? 0,
    lapses: row.lapses ?? 0,
    state: (row.fsrs_state ?? 0) as State,
    last_review: row.last_review_at ? new Date(row.last_review_at) : undefined,
  };
}

/**
 * Áp một hạng lên thẻ (mục 2.2): trả Card MỚI của ts-fsrs — mọi cột
 * lịch/FSRS trên user_vocabularies chép từ đây. Hàm thuần (ngoài
 * fuzz của thư viện), test trực tiếp không cần DB.
 */
export function applyGrade(row: VocabCardRow, grade: GradeValue, now: Date): Card {
  const card = cardFromRow(row, now);
  return scheduler.next(card, now, grade as Grade).card;
}

export interface ReviewOutcomeInput {
  profileId: string;
  word: string;
  /** Hạng đã chốt ở tầng phiên (đã gồm ghi đè tự kiểm tra ở mục 2.3). */
  grade: GradeValue;
  /** Số lần sai đã lọc của lần gặp này — căn cứ mốc thuộc tự động + ghi log. */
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
  /** scheduled_days của Card FSRS mới (0 khi thẻ còn ở bước học trong ngày). */
  intervalDays: number;
  nextDueAt: Date;
  learningState: string;
  autoMastered: boolean;
  reps: number;
}

/**
 * Áp kết quả một lần gặp đã chốt hạng lên thẻ của người học, trong
 * transaction của caller (mọi ghi qua `client`): cập nhật lịch FSRS
 * trên user_vocabularies + ghi nhật ký vocabulary_reviews (kèm
 * snapshot stability/difficulty sau lần ôn). Thẻ chưa tồn tại (từ
 * mới CEFR/bài chưa từng có thẻ) thì tạo mới tại đây.
 */
export async function applyReviewOutcome(client: Queryable, input: ReviewOutcomeInput): Promise<ReviewOutcome> {
  const { profileId, word, now } = input;

  const cardRes = await client.query(
    `SELECT id, learning_state, fsrs_state, stability, difficulty,
            due_at, last_review_at, reps, lapses,
            elapsed_days, scheduled_days, learning_steps
       FROM user_vocabularies
      WHERE profile_id = $1 AND word = $2
      FOR UPDATE`,
    [profileId, word]
  );

  let cardId: string;
  let row: VocabCardRow;
  let prevState = 'NEW';
  let prevDue: Date | null = null;
  if (cardRes.rows.length > 0) {
    const r = cardRes.rows[0];
    cardId = r.id;
    row = r as VocabCardRow;
    prevState = r.learning_state;
    prevDue = r.due_at ? new Date(r.due_at) : null;
  } else {
    cardId = uuidv4();
    await client.query(
      `INSERT INTO user_vocabularies (id, profile_id, word, learning_state, mastery_level, is_saved, encounter_count, last_encountered_at, source)
       VALUES ($1, $2, $3, 'NEW', 0, false, 1, $4, $5)`,
      [cardId, profileId, word, now, input.sourceOnInsert]
    );
    row = {
      learning_state: 'NEW',
      fsrs_state: 0,
      stability: null,
      difficulty: null,
      due_at: null,
      last_review_at: null,
      reps: 0,
      lapses: 0,
      elapsed_days: 0,
      scheduled_days: 0,
      learning_steps: 0,
    };
  }

  // FSRS quyết định hạn + toàn bộ trạng thái thẻ mới (mục 2.2).
  const nextCard = applyGrade(row, input.grade, now);
  const nextDueAt = new Date(nextCard.due);
  const reps = nextCard.reps;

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
            fsrs_state = $7, stability = $8, difficulty = $9,
            lapses = $10, elapsed_days = $11, learning_steps = $12,
            mastered_at = CASE WHEN $13 THEN $6 ELSE mastered_at END
      WHERE id = $1`,
    [
      cardId,
      learningState,
      reps,
      nextCard.scheduled_days,
      nextDueAt,
      now,
      nextCard.state,
      nextCard.stability,
      nextCard.difficulty,
      nextCard.lapses,
      nextCard.elapsed_days,
      nextCard.learning_steps,
      autoMastered,
    ]
  );

  const exerciseType = ['spell', 'identify', 'listen'].includes(input.exerciseType)
    ? input.exerciseType
    : 'mixed';
  await client.query(
    `INSERT INTO vocabulary_reviews
       (id, vocabulary_id, review_time, result, response_time, game_type,
        next_review_at, interval, review_count,
        session_id, exercise_type, wrong_times, grade, stability_after, difficulty_after)
     VALUES ($1, $2, $3, $4, $5, 'study', $6, $7, $8, $9, $10, $11, $12, $13, $14)`,
    [
      uuidv4(),
      cardId,
      now,
      GRADE_CODE[input.grade],
      input.durationMs,
      nextDueAt,
      nextCard.scheduled_days,
      reps,
      input.sessionId,
      exerciseType,
      input.filteredWrongTimes,
      input.grade,
      nextCard.stability,
      nextCard.difficulty,
    ]
  );

  return { intervalDays: nextCard.scheduled_days, nextDueAt, learningState, autoMastered, reps };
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
