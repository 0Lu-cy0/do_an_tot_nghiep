/**
 * Dạng 2 — Sắp xếp câu (Order the lines): lấy 4–5 câu LIÊN TIẾP
 * trong bài, xáo thứ tự hiển thị, người học chạm theo thứ tự đúng.
 *
 * Bất biến: các dòng của một câu hỏi là một cửa sổ liên tiếp của bài
 * (chỉ số câu tăng dần liên tục); thứ tự hiển thị khác thứ tự gốc;
 * các cửa sổ trong một phiên ưu tiên không chồng lấn nhau (chỉ khi
 * bài quá ngắn mới chấp nhận chồng lấn ở lượt sinh thứ hai).
 */
import { randomInt, shuffle, type Rng } from './rng';
import type { ExerciseSentence } from './types';

export interface OrderLine {
  sentenceIndex: number;
  text: string;
}

export interface OrderLinesQuestion {
  kind: 'order-lines';
  /** Dòng theo thứ tự HIỂN THỊ (đã xáo). */
  lines: OrderLine[];
  /** Chỉ số câu theo thứ tự đúng (tăng dần) — đáp án. */
  correctOrder: number[];
}

export const ORDER_LINES_MIN_SIZE = 4;
export const ORDER_LINES_MAX_SIZE = 5;

function sameOrder(a: readonly OrderLine[], b: readonly OrderLine[]): boolean {
  return a.length === b.length && a.every((l, i) => l.sentenceIndex === b[i].sentenceIndex);
}

/** Xáo tới khi thứ tự hiển thị khác thứ tự gốc; chống kẹt bằng xoay vòng. */
function shuffledDifferent(lines: OrderLine[], rng: Rng): OrderLine[] {
  for (let attempt = 0; attempt < 10; attempt++) {
    const candidate = shuffle(lines, rng);
    if (!sameOrder(candidate, lines)) return candidate;
  }
  return [...lines.slice(1), lines[0]];
}

export function generateOrderLines(
  sentences: readonly ExerciseSentence[],
  rng: Rng,
  count = 5
): OrderLinesQuestion[] {
  const n = sentences.length;
  if (n < ORDER_LINES_MIN_SIZE) return [];

  const maxStart = n - ORDER_LINES_MIN_SIZE;
  const starts = shuffle(
    Array.from({ length: maxStart + 1 }, (_, i) => i),
    rng
  );
  const questions: OrderLinesQuestion[] = [];
  const usedRanges: Array<[number, number]> = [];

  const buildPass = (allowOverlap: boolean) => {
    for (const start of starts) {
      if (questions.length >= count) return;
      const size = Math.min(
        ORDER_LINES_MIN_SIZE + randomInt(rng, ORDER_LINES_MAX_SIZE - ORDER_LINES_MIN_SIZE + 1),
        n - start
      );
      if (size < ORDER_LINES_MIN_SIZE) continue;
      const end = start + size;
      if (usedRanges.some(([a, b]) => a === start && b === end)) continue;
      if (!allowOverlap && usedRanges.some(([a, b]) => start < b && a < end)) continue;
      const original: OrderLine[] = sentences
        .slice(start, end)
        .map((s, k) => ({ sentenceIndex: start + k, text: s.text }));
      questions.push({
        kind: 'order-lines' as const,
        lines: shuffledDifferent(original, rng),
        correctOrder: original.map((l) => l.sentenceIndex),
      });
      usedRanges.push([start, end]);
    }
  };

  buildPass(false);
  if (questions.length < count) buildPass(true);
  return questions;
}
