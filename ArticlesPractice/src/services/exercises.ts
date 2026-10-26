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
  SpotErrorQuestion,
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
