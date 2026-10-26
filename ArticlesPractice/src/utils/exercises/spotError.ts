/**
 * Dạng 4 — Tìm từ sai (Spot the error): cài sẵn đúng MỘT lỗi vào câu
 * bằng cách hoán đổi một từ ĐÓNG (closed-class) theo bảng luật cố
 * định. Chỉ hoán đổi từ đóng (mạo từ, giới từ, trợ động từ, đại từ)
 * vì nhóm này thay là câu gần như luôn sai thật — hoán đổi từ nội
 * dung có thể vẫn thành câu đúng nghĩa khác, làm đáp án mơ hồ.
 *
 * Bất biến: câu hiển thị khác câu gốc ở đúng 1 token; từ thay thế
 * khác từ gốc và thuộc bảng luật; giữ nguyên hoa đầu câu và dấu câu
 * dính quanh từ bị thay.
 */
import { shuffle, type Rng } from './rng';
import { splitToken, tokenize } from './tokenize';
import type { ExerciseSentence } from './types';

export interface SpotErrorQuestion {
  kind: 'spot-error';
  sentenceIndex: number;
  /** Câu gốc đúng nguyên văn. */
  sentence: string;
  /** Token của câu ĐÃ cài lỗi theo thứ tự hiển thị. */
  tokens: string[];
  /** Vị trí token bị sửa trong `tokens`. */
  errorIndex: number;
  /** Token sai như đang hiển thị. */
  wrongWord: string;
  /** Token đúng ở câu gốc. */
  correctWord: string;
}

/**
 * Bảng hoán đổi từ đóng: khóa là lõi từ thường hoá, giá trị là từ
 * thay thế. Mọi ánh xạ đều cho từ KHÁC từ gốc.
 */
export const SWAP_TABLE: Readonly<Record<string, string>> = {
  // Mạo từ
  a: 'the',
  the: 'a',
  an: 'a',
  // Giới từ
  in: 'on',
  on: 'in',
  at: 'on',
  to: 'for',
  for: 'to',
  with: 'for',
  of: 'for',
  // Trợ động từ / động từ to-be
  am: 'is',
  is: 'are',
  are: 'is',
  was: 'were',
  were: 'was',
  has: 'have',
  have: 'has',
  do: 'does',
  does: 'do',
  // Đại từ
  he: 'she',
  she: 'he',
  him: 'her',
  her: 'him',
  it: 'they',
  they: 'it',
};

/** Câu cần đủ ngữ cảnh để lỗi có đất diễn — tối thiểu 4 token. */
export const SPOT_ERROR_MIN_TOKENS = 4;

/** Mọi vị trí token có thể hoán đổi theo bảng luật. */
export function findSwappableIndices(tokens: readonly string[]): number[] {
  const out: number[] = [];
  tokens.forEach((token, i) => {
    const { core } = splitToken(token);
    if (core && SWAP_TABLE[core.toLowerCase()] !== undefined) out.push(i);
  });
  return out;
}

/** Áp hoa thường của từ gốc lên từ thay thế (thường / Hoa đầu / HOA HẾT). */
function matchCase(originalCore: string, replacement: string): string {
  if (originalCore.length > 1 && originalCore === originalCore.toUpperCase()) {
    return replacement.toUpperCase();
  }
  if (/^\p{Lu}/u.test(originalCore)) {
    return replacement.charAt(0).toUpperCase() + replacement.slice(1);
  }
  return replacement;
}

/** Hoán đổi token tại vị trí i theo bảng luật; null nếu không hoán đổi được. */
export function swapTokenAt(tokens: readonly string[], index: number): string[] | null {
  const parts = splitToken(tokens[index]);
  const replacement = SWAP_TABLE[parts.core.toLowerCase()];
  if (replacement === undefined) return null;
  const next = [...tokens];
  next[index] = parts.lead + matchCase(parts.core, replacement) + parts.trail;
  return next;
}

export function generateSpotError(
  sentences: readonly ExerciseSentence[],
  rng: Rng,
  count = 5
): SpotErrorQuestion[] {
  const candidates = sentences
    .map((s, i) => {
      const tokens = tokenize(s.text);
      return {
        sentenceIndex: i,
        text: s.text,
        tokens,
        swappable: tokens.length >= SPOT_ERROR_MIN_TOKENS ? findSwappableIndices(tokens) : [],
      };
    })
    .filter((c) => c.swappable.length > 0);

  return shuffle(candidates, rng)
    .slice(0, count)
    .map((c) => {
      const errorIndex = c.swappable[Math.floor(rng() * c.swappable.length)];
      const modified = swapTokenAt(c.tokens, errorIndex) as string[];
      return {
        kind: 'spot-error' as const,
        sentenceIndex: c.sentenceIndex,
        sentence: c.text,
        tokens: modified,
        errorIndex,
        wrongWord: modified[errorIndex],
        correctWord: c.tokens[errorIndex],
      };
    });
}
