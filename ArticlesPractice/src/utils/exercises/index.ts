/**
 * Bộ sinh câu hỏi cho gói 4 bài tập nhẹ trên trang luyện (2026-10-26,
 * học theo app đối thủ): mọi dạng sinh TỰ ĐỘNG từ các câu của chính
 * bài đang mở, thuần client, không gọi server.
 *
 *   - word-order  : Sắp xếp từ
 *   - order-lines : Sắp xếp câu
 *   - fill-blank  : Điền từ trắc nghiệm
 *   - spot-error  : Tìm từ sai (lỗi cài sẵn bằng luật từ đóng)
 */
import type { Rng } from './rng';
import type { ExerciseSentence } from './types';
import { generateFillBlank, type FillBlankQuestion } from './fillBlank';
import { generateOrderLines, type OrderLinesQuestion } from './orderLines';
import { generateSpotError, type SpotErrorQuestion } from './spotError';
import { generateWordOrder, type WordOrderQuestion } from './wordOrder';

export type { Rng } from './rng';
export { mulberry32 } from './rng';
export type { ExerciseSentence } from './types';
export type { WordOrderQuestion } from './wordOrder';
export type { OrderLinesQuestion, OrderLine } from './orderLines';
export type { FillBlankQuestion } from './fillBlank';
export type { SpotErrorQuestion } from './spotError';
export { SWAP_TABLE } from './spotError';

export type ExerciseKind = 'word-order' | 'order-lines' | 'fill-blank' | 'spot-error';

export type ExerciseQuestion =
  | WordOrderQuestion
  | OrderLinesQuestion
  | FillBlankQuestion
  | SpotErrorQuestion;

/** Mỗi phiên gồm tối đa 5 câu hỏi như app mẫu (bài ngắn thì ít hơn). */
export const SESSION_QUESTION_COUNT = 5;

/** Sinh một phiên câu hỏi cho dạng đã chọn. */
export function generateSession(
  kind: ExerciseKind,
  sentences: readonly ExerciseSentence[],
  rng: Rng,
  count = SESSION_QUESTION_COUNT
): ExerciseQuestion[] {
  switch (kind) {
    case 'word-order':
      return generateWordOrder(sentences, rng, count);
    case 'order-lines':
      return generateOrderLines(sentences, rng, count);
    case 'fill-blank':
      return generateFillBlank(sentences, rng, count);
    case 'spot-error':
      return generateSpotError(sentences, rng, count);
  }
}
