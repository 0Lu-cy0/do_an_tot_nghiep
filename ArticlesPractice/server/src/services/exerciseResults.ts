/**
 * Gói bài tập 2 (2026-10-26) — LƯU KẾT QUẢ phiên bài tập và
 * TỔNG HỢP cho trang Thống kê.
 *
 *  - POST /api/practice/:articleId/exercises/results: client
 *    báo kết quả một phiên vừa hoàn tất (mọi dạng, kể cả
 *    'mixed'). Server KHÔNG chấm lại (điểm do client chấm tại
 *    chỗ như gói 1) nhưng là TRỌNG TÀI về HÌNH DẠNG: validate
 *    thuần — kind hợp lệ, total 1..10, correct 0..total,
 *    breakdown khớp tổng — lệch là 422, không ghi. Bảng
 *    exercise_sessions (migration 033).
 *  - GET /api/practice/stats/exercises: aggregate theo profile
 *    — tổng phiên/câu/đúng + byKind cộng dồn từ breakdown
 *    (câu của phiên Mixed tính vào dạng gốc của nó qua
 *    breakdown, không tính vào 'mixed').
 *
 * Phạm vi theo profile_id (khớp quiz/exercise_ai_usage — hệ
 * bài tập gắn với hồ sơ đang đăng nhập, không gộp theo tài
 * khoản như /stats/summary của lượt luyện gõ).
 */

import { randomUUID } from 'node:crypto';
import { pool } from '../db';

export const EXERCISE_SESSION_KINDS = ['word-order', 'order-lines', 'fill-blank', 'spot-error', 'mixed'] as const;
export type ExerciseSessionKind = (typeof EXERCISE_SESSION_KINDS)[number];

/** Bốn dạng gốc — khoá hợp lệ duy nhất trong breakdown. */
export const EXERCISE_BASE_KINDS = ['word-order', 'order-lines', 'fill-blank', 'spot-error'] as const;
export type ExerciseBaseKind = (typeof EXERCISE_BASE_KINDS)[number];

export const EXERCISE_RESULT_MAX_TOTAL = 10;

export interface ExerciseBreakdownEntry {
  total: number;
  correct: number;
}

export interface ExerciseResultPayload {
  kind: ExerciseSessionKind;
  total: number;
  correct: number;
  breakdown: Partial<Record<ExerciseBaseKind, ExerciseBreakdownEntry>>;
}

export interface ExerciseServiceResult {
  status: number;
  body: any;
}

function errorResult(status: number, code: string, message: string): ExerciseServiceResult {
  return { status, body: { error: { code, message } } };
}

function validationError(message: string): ExerciseServiceResult {
  return errorResult(422, 'VALIDATION_ERROR', message);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isIntInRange(value: unknown, min: number, max: number): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max;
}

/**
 * Validate thuần payload kết quả phiên (không chạm DB — test
 * trực tiếp). Trả payload đã chuẩn hoá hoặc thông điệp lỗi.
 * Bất biến chốt:
 *  - kind ∈ 5 dạng phiên; total nguyên 1..10; correct nguyên
 *    0..total;
 *  - breakdown là object; mỗi khoá thuộc 4 dạng gốc; mỗi mục
 *    { total, correct } nguyên, total ≥ 1, 0 ≤ correct ≤ total;
 *  - tổng total các mục = total phiên; tổng correct = correct;
 *  - phiên đơn dạng: breakdown đúng MỘT mục là chính dạng đó;
 *    phiên 'mixed': 1..4 mục.
 */
export function validateExerciseResultPayload(
  raw: unknown
): { ok: true; value: ExerciseResultPayload } | { ok: false; message: string } {
  if (!isRecord(raw)) return { ok: false, message: 'Kết quả phiên không hợp lệ' };
  const { kind, total, correct, breakdown } = raw;

  if (typeof kind !== 'string' || !(EXERCISE_SESSION_KINDS as readonly string[]).includes(kind)) {
    return { ok: false, message: 'Dạng bài tập không hợp lệ' };
  }
  if (!isIntInRange(total, 1, EXERCISE_RESULT_MAX_TOTAL)) {
    return { ok: false, message: 'Tổng số câu của phiên phải là số nguyên từ 1 đến 10' };
  }
  if (!isIntInRange(correct, 0, total)) {
    return { ok: false, message: 'Số câu đúng phải là số nguyên từ 0 đến tổng số câu' };
  }
  if (!isRecord(breakdown)) {
    return { ok: false, message: 'Phân rã kết quả theo dạng không hợp lệ' };
  }
  const keys = Object.keys(breakdown);
  if (keys.length === 0) {
    return { ok: false, message: 'Phân rã kết quả theo dạng không được rỗng' };
  }
  const normalized: Partial<Record<ExerciseBaseKind, ExerciseBreakdownEntry>> = {};
  let sumTotal = 0;
  let sumCorrect = 0;
  for (const key of keys) {
    if (!(EXERCISE_BASE_KINDS as readonly string[]).includes(key)) {
      return { ok: false, message: `Dạng trong phân rã không hợp lệ: ${key}` };
    }
    const entry = breakdown[key];
    if (!isRecord(entry)) {
      return { ok: false, message: `Phân rã của dạng ${key} không hợp lệ` };
    }
    if (!isIntInRange(entry.total, 1, EXERCISE_RESULT_MAX_TOTAL)) {
      return { ok: false, message: `Tổng số câu của dạng ${key} không hợp lệ` };
    }
    if (!isIntInRange(entry.correct, 0, entry.total)) {
      return { ok: false, message: `Số câu đúng của dạng ${key} không hợp lệ` };
    }
    normalized[key as ExerciseBaseKind] = { total: entry.total, correct: entry.correct };
    sumTotal += entry.total;
    sumCorrect += entry.correct;
  }
  if (sumTotal !== total || sumCorrect !== correct) {
    return { ok: false, message: 'Phân rã theo dạng không khớp tổng số câu/số đúng của phiên' };
  }
  if (kind !== 'mixed') {
    if (keys.length !== 1 || keys[0] !== kind) {
      return { ok: false, message: 'Phiên đơn dạng phải có phân rã đúng dạng của phiên' };
    }
  }
  return { ok: true, value: { kind: kind as ExerciseSessionKind, total, correct, breakdown: normalized } };
}

/** Lưu một phiên đã validate. Quyền sở hữu bài do route kiểm trước. */
export async function saveExerciseResult(
  profileId: string,
  articleId: string,
  rawBody: unknown
): Promise<ExerciseServiceResult> {
  const validated = validateExerciseResultPayload(rawBody);
  if (!validated.ok) return validationError(validated.message);
  const { kind, total, correct, breakdown } = validated.value;
  try {
    const id = randomUUID();
    await pool.query(
      `INSERT INTO exercise_sessions (id, profile_id, article_id, kind, total, correct, breakdown)
       VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb)`,
      [id, profileId, articleId, kind, total, correct, JSON.stringify(breakdown)]
    );
    return { status: 201, body: { id } };
  } catch (err) {
    console.error('[Exercises] saveExerciseResult error:', err);
    return errorResult(500, 'INTERNAL_ERROR', 'Không thể lưu kết quả bài tập');
  }
}

export interface ExerciseStats {
  sessions: number;
  totalQuestions: number;
  correctAnswers: number;
  /** Phần trăm đúng, làm tròn 2 chữ số lẻ; 0 khi chưa có câu nào. */
  accuracy: number;
  byKind: Partial<Record<ExerciseBaseKind, ExerciseBreakdownEntry>>;
}

/**
 * Aggregate thống kê bài tập của một profile. Hai truy vấn:
 * tổng từ chính các dòng phiên; byKind cộng dồn breakdown bằng
 * jsonb_each (câu Mixed đi vào dạng gốc). node-pg trả COUNT/SUM
 * dạng string — chuẩn hoá về number như /stats/summary.
 */
export async function getExerciseStats(profileId: string): Promise<ExerciseStats> {
  const totalsRes = await pool.query(
    `SELECT COUNT(*) AS sessions,
            COALESCE(SUM(total), 0) AS questions,
            COALESCE(SUM(correct), 0) AS correct
       FROM exercise_sessions
      WHERE profile_id = $1`,
    [profileId]
  );
  const byKindRes = await pool.query(
    `SELECT entry.key AS kind,
            SUM((entry.value->>'total')::int) AS total,
            SUM((entry.value->>'correct')::int) AS correct
       FROM exercise_sessions, jsonb_each(breakdown) AS entry
      WHERE profile_id = $1
      GROUP BY entry.key`,
    [profileId]
  );

  const row = totalsRes.rows[0] ?? {};
  const sessions = Number(row.sessions ?? 0) || 0;
  const totalQuestions = Number(row.questions ?? 0) || 0;
  const correctAnswers = Number(row.correct ?? 0) || 0;
  const accuracy =
    totalQuestions > 0 ? Math.round((correctAnswers / totalQuestions) * 10000) / 100 : 0;

  const byKind: ExerciseStats['byKind'] = {};
  for (const r of byKindRes.rows) {
    if ((EXERCISE_BASE_KINDS as readonly string[]).includes(r.kind)) {
      byKind[r.kind as ExerciseBaseKind] = {
        total: Number(r.total ?? 0) || 0,
        correct: Number(r.correct ?? 0) || 0,
      };
    }
  }
  return { sessions, totalQuestions, correctAnswers, accuracy, byKind };
}
