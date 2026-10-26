/**
 * Client cho endpoint sinh bài tập bằng AI (gói bài tập nhẹ,
 * 2026-10-26): POST /api/practice/:articleId/exercises/:kind cho
 * hai dạng Điền từ / Tìm từ sai.
 *
 * Hợp đồng phía server: AI hỏng hoặc sai cấu trúc KHÔNG thành lỗi
 * HTTP — response 200 mang source 'ai' | 'limit' | 'unavailable'.
 * Mọi trục trặc ở tầng này (mạng, HTTP lỗi, payload lạ) đều được
 * chuẩn hoá thành 'unavailable' để component rơi về bộ sinh luật
 * thuần client mà không báo lỗi cho người học. Payload 'ai' vẫn
 * được kiểm hình dạng tối thiểu trước khi dùng — server là trọng
 * tài chính, lớp này chỉ chống payload hỏng làm vỡ giao diện.
 */

import type {
  ExerciseQuestion,
  FillBlankQuestion,
  OrderLinesQuestion,
  SpotErrorQuestion,
  WordOrderQuestion,
} from '../utils/exercises';

export type AiExerciseKind = 'fill-blank' | 'spot-error';

export type AiExerciseFetchResult =
  | { source: 'ai'; questions: ExerciseQuestion[] }
  | { source: 'limit' | 'unavailable'; questions: null };

const UNAVAILABLE: AiExerciseFetchResult = { source: 'unavailable', questions: null };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((v) => typeof v === 'string');
}

function isFillBlankQuestion(value: unknown): value is FillBlankQuestion {
  if (!isRecord(value)) return false;
  if (value.kind !== 'fill-blank') return false;
  if (!Number.isInteger(value.sentenceIndex)) return false;
  if (typeof value.sentence !== 'string' || typeof value.before !== 'string' || typeof value.after !== 'string') return false;
  if (typeof value.answer !== 'string' || !value.answer) return false;
  if (!isStringArray(value.options) || value.options.length !== 4) return false;
  return value.options.filter((o) => o === value.answer).length === 1;
}

function isSpotErrorQuestion(value: unknown): value is SpotErrorQuestion {
  if (!isRecord(value)) return false;
  if (value.kind !== 'spot-error') return false;
  if (!Number.isInteger(value.sentenceIndex)) return false;
  if (typeof value.sentence !== 'string') return false;
  if (!isStringArray(value.tokens) || value.tokens.length === 0) return false;
  if (!Number.isInteger(value.errorIndex)) return false;
  const errorIndex = value.errorIndex as number;
  if (errorIndex < 0 || errorIndex >= value.tokens.length) return false;
  if (value.wrongWord !== value.tokens[errorIndex]) return false;
  if (typeof value.correctWord !== 'string' || !value.correctWord) return false;
  return value.correctWord !== value.wrongWord;
}

/** Bộ AI quá mỏng (< 3 câu) thì coi như hỏng — luật tự sinh còn hơn. */
const MIN_AI_QUESTIONS = 3;

// ─── Gói 2: Mixed + lưu kết quả ────────────────────────────────

/** Câu hỏi trong bộ Mixed — hình dạng của dạng gốc + nguồn sinh. */
export type MixedQuestion = ExerciseQuestion & { source: 'ai' | 'rule' };

export type MixedExerciseFetchResult =
  | { source: 'ai' | 'limit' | 'unavailable'; questions: MixedQuestion[] }
  | { source: 'limit' | 'unavailable'; questions: null };

function hasValidSource(value: unknown): value is MixedQuestion {
  return isRecord(value) && (value.source === 'ai' || value.source === 'rule');
}

function isWordOrderQuestion(value: unknown): value is WordOrderQuestion {
  if (!isRecord(value)) return false;
  if (value.kind !== 'word-order') return false;
  if (!Number.isInteger(value.sentenceIndex)) return false;
  if (typeof value.sentence !== 'string') return false;
  if (!isStringArray(value.tokens) || value.tokens.length === 0) return false;
  if (!isStringArray(value.shuffled) || value.shuffled.length !== value.tokens.length) return false;
  return true;
}

function isOrderLinesQuestion(value: unknown): value is OrderLinesQuestion {
  if (!isRecord(value)) return false;
  if (value.kind !== 'order-lines') return false;
  if (!Array.isArray(value.lines) || value.lines.length < 2) return false;
  for (const line of value.lines) {
    if (!isRecord(line)) return false;
    if (!Number.isInteger(line.sentenceIndex) || typeof line.text !== 'string') return false;
  }
  if (!Array.isArray(value.correctOrder) || value.correctOrder.length !== value.lines.length) {
    return false;
  }
  if (!value.correctOrder.every((n: unknown) => Number.isInteger(n))) return false;
  const lineIdx = new Set((value.lines as Array<{ sentenceIndex: number }>).map((l) => l.sentenceIndex));
  return (value.correctOrder as number[]).every((n) => lineIdx.has(n));
}

function isMixedQuestion(value: unknown): value is MixedQuestion {
  if (!hasValidSource(value)) return false;
  switch ((value as unknown as Record<string, unknown>).kind) {
    case 'word-order':
      return isWordOrderQuestion(value);
    case 'order-lines':
      return isOrderLinesQuestion(value);
    case 'fill-blank':
      return isFillBlankQuestion(value);
    case 'spot-error':
      return isSpotErrorQuestion(value);
    default:
      return false;
  }
}

/**
 * Sinh bộ Mixed qua endpoint gói 2. Hợp đồng như đường AI gói 1:
 * mọi trục trặc chuẩn hoá thành 'unavailable' (component tự lắp
 * bộ trộn bằng luật); 'limit' giữ nguyên để hiện ghi chú trung
 * thực. Bộ trả về < 3 câu hợp lệ coi như hỏng.
 */
export async function fetchMixedExerciseSet(articleId: string): Promise<MixedExerciseFetchResult> {
  try {
    const res = await fetch(
      `/api/practice/${encodeURIComponent(articleId)}/exercises/mixed`,
      {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: '{}',
      }
    );
    if (!res.ok) return { source: 'unavailable', questions: null };
    const data: unknown = await res.json().catch(() => null);
    if (!isRecord(data)) return { source: 'unavailable', questions: null };
    if (data.source === 'limit') return { source: 'limit', questions: null };
    if (data.source !== 'ai' && data.source !== 'unavailable') {
      return { source: 'unavailable', questions: null };
    }
    if (!Array.isArray(data.questions)) return { source: 'unavailable', questions: null };
    const questions = data.questions.filter(isMixedQuestion);
    if (questions.length < MIN_AI_QUESTIONS) return { source: 'unavailable', questions: null };
    return { source: data.source, questions };
  } catch {
    return { source: 'unavailable', questions: null };
  }
}

export interface ExerciseResultPayload {
  kind: 'word-order' | 'order-lines' | 'fill-blank' | 'spot-error' | 'mixed';
  total: number;
  correct: number;
  breakdown: Record<string, { total: number; correct: number }>;
}

/**
 * Lưu kết quả một phiên bài tập vừa hoàn tất (gói 2). Gọi nền
 * khi phiên kết thúc — lỗi (mạng/HTTP) KHÔNG bao giờ ném ra
 * ngoài: màn kết quả của người học không được phép vỡ vì việc
 * lưu thống kê; chỉ ghi log để còn truy vết.
 */
export async function saveExerciseResult(
  articleId: string,
  payload: ExerciseResultPayload
): Promise<boolean> {
  try {
    const res = await fetch(
      `/api/practice/${encodeURIComponent(articleId)}/exercises/results`,
      {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      }
    );
    if (!res.ok) {
      console.error(`[Exercises] save result failed: HTTP ${res.status}`);
      return false;
    }
    return true;
  } catch (err) {
    console.error('[Exercises] save result failed:', err);
    return false;
  }
}

export async function fetchAiExerciseSet(
  articleId: string,
  kind: AiExerciseKind
): Promise<AiExerciseFetchResult> {
  try {
    const res = await fetch(
      `/api/practice/${encodeURIComponent(articleId)}/exercises/${kind}`,
      {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: '{}',
      }
    );
    if (!res.ok) return UNAVAILABLE;
    const data: unknown = await res.json().catch(() => null);
    if (!isRecord(data)) return UNAVAILABLE;
    if (data.source === 'limit') return { source: 'limit', questions: null };
    if (data.source !== 'ai' || !Array.isArray(data.questions)) return UNAVAILABLE;
    const guard = kind === 'fill-blank' ? isFillBlankQuestion : isSpotErrorQuestion;
    const questions = data.questions.filter(guard);
    if (questions.length < MIN_AI_QUESTIONS) return UNAVAILABLE;
    return { source: 'ai', questions };
  } catch {
    return UNAVAILABLE;
  }
}
