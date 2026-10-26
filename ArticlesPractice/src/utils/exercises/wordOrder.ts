/**
 * Dạng 1 — Sắp xếp từ (Word order): xáo các token của một câu,
 * người học chạm lần lượt để dựng lại câu gốc.
 *
 * Bất biến: `shuffled` là một hoán vị của `tokens` và KHÔNG BAO GIỜ
 * bằng thứ tự gốc (so theo từng vị trí) — câu trả về y nguyên thứ tự
 * gốc là một câu hỏi hỏng (chưa làm gì đã đúng).
 */
import { shuffle, type Rng } from './rng';
import { tokenize } from './tokenize';
import type { ExerciseSentence } from './types';

export interface WordOrderQuestion {
  kind: 'word-order';
  /** Chỉ số câu trong bài (để phát lại đúng đoạn audio). */
  sentenceIndex: number;
  /** Câu gốc nguyên văn. */
  sentence: string;
  /** Token theo thứ tự gốc — đáp án. */
  tokens: string[];
  /** Token đã xáo — thứ tự hiển thị của các chip lựa chọn. */
  shuffled: string[];
}

/** Câu quá ngắn thì việc sắp xếp trở nên hiển nhiên — tối thiểu 5 token. */
export const WORD_ORDER_MIN_TOKENS = 5;

function sameSequence(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((t, i) => t === b[i]);
}

/** Xáo tới khi khác thứ tự gốc; chống kẹt bằng xoay vòng 1 vị trí. */
function shuffledDifferent(tokens: string[], rng: Rng): string[] {
  for (let attempt = 0; attempt < 10; attempt++) {
    const candidate = shuffle(tokens, rng);
    if (!sameSequence(candidate, tokens)) return candidate;
  }
  // Xoay vòng khác gốc trừ khi mọi token giống hệt nhau (câu vô nghĩa).
  return [...tokens.slice(1), tokens[0]];
}

export function generateWordOrder(
  sentences: readonly ExerciseSentence[],
  rng: Rng,
  count = 5
): WordOrderQuestion[] {
  const candidates = sentences
    .map((s, i) => ({ sentenceIndex: i, text: s.text, tokens: tokenize(s.text) }))
    .filter((c) => c.tokens.length >= WORD_ORDER_MIN_TOKENS);
  return shuffle(candidates, rng)
    .slice(0, count)
    .map((c) => ({
      kind: 'word-order' as const,
      sentenceIndex: c.sentenceIndex,
      sentence: c.text,
      tokens: c.tokens,
      shuffled: shuffledDifferent(c.tokens, rng),
    }));
}
