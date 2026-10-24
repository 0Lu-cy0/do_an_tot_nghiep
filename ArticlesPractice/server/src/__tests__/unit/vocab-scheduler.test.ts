/**
 * Test scheduler FSRS (TT-01 Đợt 4 — mục 2.1/2.2 của bản thiết kế):
 *
 * - cardFromRow: thẻ chưa ôn (reps = 0, stability NULL) →
 *   createEmptyCard(); thẻ tiền-FSRS (reps > 0, stability NULL) →
 *   lắp theo công thức 2.2 (stability ?? 0, state từ fsrs_state).
 * - applyGrade: hạn đơn điệu theo hạng trên cùng một thẻ; thẻ mới
 *   Again/Hard ở bước học trong ngày (phút), Good ≈ 2 ngày,
 *   Easy ≈ 10 ngày; thẻ Review có stability thì Again → Relearning
 *   + lapses, Good cho hạn xa hơn hẳn thẻ mới.
 * - applyReviewOutcome (client giả tối thiểu): tạo thẻ mới khi
 *   chưa có, chép đủ cột FSRS xuống UPDATE, ghi log kèm snapshot
 *   stability_after/difficulty_after, giữ quy tắc thuộc tự động
 *   3 lần gặp liên tiếp 0 sai và ánh xạ trạng thái học như bước 1.
 *
 * Số hạn là KHOẢNG đo thật với ts-fsrs 5.4.2 + tham số mục 2.1
 * (thư viện bật fuzz — không khóa số cứng ngoài các nấc phút của
 * bước học, vốn không qua fuzz).
 */
import { describe, it, expect } from 'vitest';
import {
  applyGrade,
  applyReviewOutcome,
  cardFromRow,
  type Queryable,
  type VocabCardRow,
} from '../../services/vocabScheduler';

const DAY = 86400000;
const now = new Date('2026-10-24T03:00:00Z');

function daysUntil(due: Date, from: Date): number {
  return (due.getTime() - from.getTime()) / DAY;
}

function freshRow(): VocabCardRow {
  return {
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

/** Thẻ tạo ở bước 1 (lịch cố định): đã ôn 2 lần nhưng stability vẫn NULL, fsrs_state vẫn New. */
function legacyRow(): VocabCardRow {
  return {
    learning_state: 'REVIEWING',
    fsrs_state: 0,
    stability: null,
    difficulty: null,
    due_at: new Date(now.getTime() - DAY),
    last_review_at: new Date(now.getTime() - 4 * DAY),
    reps: 2,
    lapses: 0,
    elapsed_days: 0,
    scheduled_days: 3,
    learning_steps: 0,
  };
}

/** Thẻ Review FSRS thật: stability 10, đã ôn 3 lần, lần cuối 10 ngày trước. */
function reviewRow(): VocabCardRow {
  return {
    learning_state: 'REVIEWING',
    fsrs_state: 2,
    stability: 10,
    difficulty: 5,
    due_at: now,
    last_review_at: new Date(now.getTime() - 10 * DAY),
    reps: 3,
    lapses: 0,
    elapsed_days: 10,
    scheduled_days: 10,
    learning_steps: 0,
  };
}

describe('cardFromRow (mục 2.2)', () => {
  it('reps = 0 + stability NULL → thẻ rỗng của ts-fsrs', () => {
    const card = cardFromRow(freshRow(), now);
    expect(card.state).toBe(0);
    expect(card.reps).toBe(0);
    expect(card.stability).toBe(0);
    expect(card.due.getTime()).toBe(now.getTime());
    expect(card.last_review).toBeUndefined();
  });

  it('thẻ tiền-FSRS (reps > 0, stability NULL) → lắp theo công thức, giữ reps/due/last_review', () => {
    const row = legacyRow();
    const card = cardFromRow(row, now);
    expect(card.reps).toBe(2);
    expect(card.stability).toBe(0);
    expect(card.difficulty).toBe(0);
    expect(card.state).toBe(0);
    expect(card.scheduled_days).toBe(3);
    expect(card.due.getTime()).toBe(row.due_at instanceof Date ? row.due_at.getTime() : NaN);
    expect(card.last_review?.getTime()).toBe(
      row.last_review_at instanceof Date ? row.last_review_at.getTime() : NaN
    );
  });

  it('thẻ Review → ánh xạ đủ trường FSRS đã lưu', () => {
    const card = cardFromRow(reviewRow(), now);
    expect(card.state).toBe(2);
    expect(card.stability).toBe(10);
    expect(card.difficulty).toBe(5);
    expect(card.elapsed_days).toBe(10);
    expect(card.reps).toBe(3);
  });
});

describe('applyGrade — thẻ mới', () => {
  it('hạn đơn điệu theo hạng: Again < Hard < Good < Easy', () => {
    const dues = ([1, 2, 3, 4] as const).map(
      (g) => applyGrade(freshRow(), g, now).due.getTime()
    );
    expect(dues[0]).toBeLessThan(dues[1]);
    expect(dues[1]).toBeLessThan(dues[2]);
    expect(dues[2]).toBeLessThan(dues[3]);
  });

  it('Again/Hard ở bước học trong ngày (10/15 phút); Good ≈ 2 ngày → Review; Easy ≈ 10 ngày', () => {
    const again = applyGrade(freshRow(), 1, now);
    expect(again.state).toBe(1); // Learning
    expect(again.due.getTime() - now.getTime()).toBe(10 * 60 * 1000);
    expect(again.scheduled_days).toBe(0);
    expect(again.stability).toBeGreaterThan(0);

    const hard = applyGrade(freshRow(), 2, now);
    expect(hard.state).toBe(1);
    expect(hard.due.getTime() - now.getTime()).toBe(15 * 60 * 1000);

    const good = applyGrade(freshRow(), 3, now);
    expect(good.state).toBe(2); // Review
    expect(daysUntil(good.due, now)).toBeGreaterThanOrEqual(1);
    expect(daysUntil(good.due, now)).toBeLessThanOrEqual(4);
    expect(good.scheduled_days).toBeGreaterThanOrEqual(1);
    expect(good.scheduled_days).toBeLessThanOrEqual(4);

    const easy = applyGrade(freshRow(), 4, now);
    expect(easy.state).toBe(2);
    // Fuzz của FSRS làm hạn Easy thẻ mới dao động ~6–11 ngày quanh danh định — biên dưới nới xuống 5 để test không flake theo lượt chạy.
    expect(daysUntil(easy.due, now)).toBeGreaterThanOrEqual(5);
    expect(daysUntil(easy.due, now)).toBeLessThanOrEqual(14);
    expect(easy.stability).toBeGreaterThan(good.stability);
  });
});

describe('applyGrade — thẻ tiền-FSRS (stability NULL, reps > 0)', () => {
  it('Good: hạn hợp lệ trong tương lai, stability được khởi tạo, reps giữ +1', () => {
    const next = applyGrade(legacyRow(), 3, now);
    expect(next.due.getTime()).toBeGreaterThan(now.getTime());
    expect(daysUntil(next.due, now)).toBeGreaterThanOrEqual(1);
    expect(daysUntil(next.due, now)).toBeLessThanOrEqual(4);
    expect(next.stability).toBeGreaterThan(0);
    expect(next.difficulty).toBeGreaterThan(0);
    expect(next.reps).toBe(3);
    expect(next.state).toBe(2);
  });

  it('Again: về bước học lại 10 phút, không văng lỗi dù stability cũ NULL', () => {
    const next = applyGrade(legacyRow(), 1, now);
    expect(next.due.getTime() - now.getTime()).toBe(10 * 60 * 1000);
    expect(next.reps).toBe(3);
    expect(next.stability).toBeGreaterThan(0);
  });
});

describe('applyGrade — thẻ Review có stability', () => {
  it('Again → Relearning, lapses +1, hạn 10 phút; Good → hạn xa theo stability', () => {
    const again = applyGrade(reviewRow(), 1, now);
    expect(again.state).toBe(3); // Relearning
    expect(again.lapses).toBe(1);
    expect(again.due.getTime() - now.getTime()).toBe(10 * 60 * 1000);

    const good = applyGrade(reviewRow(), 3, now);
    expect(good.state).toBe(2);
    expect(daysUntil(good.due, now)).toBeGreaterThanOrEqual(14);
    expect(good.stability).toBeGreaterThan(10);
    expect(good.lapses).toBe(0);
  });

  it('đơn điệu trên cùng thẻ Review: Again < Hard < Good < Easy', () => {
    const dues = ([1, 2, 3, 4] as const).map(
      (g) => applyGrade(reviewRow(), g, now).due.getTime()
    );
    expect(dues[0]).toBeLessThan(dues[1]);
    expect(dues[1]).toBeLessThan(dues[2]);
    expect(dues[2]).toBeLessThan(dues[3]);
  });
});

// ─── applyReviewOutcome với client giả ──────────────────────

interface Captured {
  insertedCard: boolean;
  updateParams: any[] | null;
  logParams: any[] | null;
}

function makeClient(existing: VocabCardRow | null, prevLogWrongs: number[]): {
  client: Queryable;
  captured: Captured;
} {
  const captured: Captured = { insertedCard: false, updateParams: null, logParams: null };
  const client: Queryable = {
    query: async (sqlRaw: string, params: any[] = []) => {
      const sql = String(sqlRaw).replace(/\s+/g, ' ').trim();
      if (/SELECT id, learning_state, fsrs_state, stability, difficulty/.test(sql)) {
        return {
          rows: existing
            ? [{ id: 'card-x', ...existing }]
            : [],
        };
      }
      if (/INSERT INTO user_vocabularies/.test(sql)) {
        captured.insertedCard = true;
        return { rows: [] };
      }
      if (/SELECT wrong_times FROM vocabulary_reviews/.test(sql)) {
        return { rows: prevLogWrongs.map((w) => ({ wrong_times: w })) };
      }
      if (/UPDATE user_vocabularies/.test(sql)) {
        captured.updateParams = params;
        return { rows: [] };
      }
      if (/INSERT INTO vocabulary_reviews/.test(sql)) {
        captured.logParams = params;
        return { rows: [] };
      }
      throw new Error(`SQL không ngờ trong client giả: ${sql}`);
    },
  };
  return { client, captured };
}

const TH = { easyMaxWrong: 0, goodMaxWrong: 3, hardMaxWrong: 6 };

function baseInput(overrides: Partial<Parameters<typeof applyReviewOutcome>[1]> = {}) {
  return {
    profileId: 'prof-x',
    word: 'simmer',
    grade: 3 as const,
    filteredWrongTimes: 1,
    thresholds: TH,
    sessionId: 'sess-x',
    exerciseType: 'identify',
    durationMs: 4000,
    sourceOnInsert: 'lookup',
    now,
    ...overrides,
  };
}

describe('applyReviewOutcome (FSRS)', () => {
  it('chưa có thẻ → tạo mới, UPDATE chép đủ cột FSRS, log có snapshot', async () => {
    const { client, captured } = makeClient(null, []);
    const outcome = await applyReviewOutcome(client, baseInput());

    expect(captured.insertedCard).toBe(true);
    expect(outcome.learningState).toBe('LEARNING');
    expect(outcome.autoMastered).toBe(false);
    expect(outcome.reps).toBe(1);
    expect(daysUntil(outcome.nextDueAt, now)).toBeGreaterThanOrEqual(1);
    expect(daysUntil(outcome.nextDueAt, now)).toBeLessThanOrEqual(4);

    const p = captured.updateParams!;
    expect(p[1]).toBe('LEARNING'); // learning_state
    expect(p[2]).toBe(1); // reps
    expect(p[3]).toBe(outcome.intervalDays); // scheduled_days khớp outcome
    expect((p[4] as Date).getTime()).toBe(outcome.nextDueAt.getTime()); // due_at
    expect(p[6]).toBe(2); // fsrs_state = Review
    expect(p[7]).toBeGreaterThan(0); // stability
    expect(p[8]).toBeGreaterThan(0); // difficulty
    expect(p[12]).toBe(false); // autoMastered

    const log = captured.logParams!;
    expect(log[3]).toBe('good'); // result
    expect(log[6]).toBe(outcome.intervalDays); // interval = scheduled_days mới
    expect(log[7]).toBe(1); // review_count = reps mới
    expect(log[11]).toBe(3); // grade
    expect(log[12]).toBe(p[7]); // stability_after = stability vừa ghi
    expect(log[13]).toBe(p[8]); // difficulty_after
  });

  it('thẻ tiền-FSRS: reps 2 → 3, stability NULL được thay bằng số thật', async () => {
    const { client, captured } = makeClient(legacyRow(), []);
    const outcome = await applyReviewOutcome(client, baseInput({ filteredWrongTimes: 2 }));

    expect(captured.insertedCard).toBe(false);
    expect(outcome.reps).toBe(3);
    expect(outcome.learningState).toBe('REVIEWING'); // đã có lịch cũ
    expect(captured.updateParams![7]).toBeGreaterThan(0);
    expect(captured.logParams![12]).toBeGreaterThan(0);
  });

  it('thuộc tự động giữ nguyên: 3 lần gặp liên tiếp 0 sai → MASTERED + mastered_at', async () => {
    const { client, captured } = makeClient(reviewRow(), [0, 0]);
    const outcome = await applyReviewOutcome(
      client,
      baseInput({ grade: 4, filteredWrongTimes: 0 })
    );
    expect(outcome.autoMastered).toBe(true);
    expect(outcome.learningState).toBe('MASTERED');
    expect(captured.updateParams![12]).toBe(true);
    expect(captured.logParams![3]).toBe('easy');
  });

  it('lần này 0 sai nhưng lịch sử có sai → không thuộc tự động', async () => {
    const { client } = makeClient(reviewRow(), [0, 2]);
    const outcome = await applyReviewOutcome(
      client,
      baseInput({ grade: 4, filteredWrongTimes: 0 })
    );
    expect(outcome.autoMastered).toBe(false);
    expect(outcome.learningState).toBe('REVIEWING');
  });
});
