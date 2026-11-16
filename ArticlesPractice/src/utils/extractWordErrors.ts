import type { Segment, Word } from '../types';
import { SENTENCE_PUNCTUATION } from './textParser';
import { foldedCharsEqual } from './foldDiacritics';

/**
 * TT-02 đợt 1 — trích chi tiết lỗi theo từ từ trạng thái CHỐT của
 * engine gõ tại thời điểm hoàn thành buổi luyện (hợp đồng ghi
 * `wordErrors` của POST /attempts, TT02-THIET-KE-TRIEN-KHAI.md
 * mục 1.5 + 2.3).
 *
 * Hàm thuần trên `segments` mà engine trao cho onComplete — không
 * đọc state ngoài, không sửa cơ chế chốt điểm FE-01:
 * - Chỉ lấy token `type === 'word'` có `status === 'wrong'`. Token
 *   symbol/number luôn auto-skip (status 'skipped') và từ bị bỏ
 *   câu cũng 'skipped' → dấu câu/số KHÔNG bao giờ thành lỗi.
 * - `errorPositions` của một lần xuất hiện = số vị trí ký tự lệch
 *   trong input chốt — mở rộng chính thuật toán của `wordHadError`
 *   (useTypingEngine) từ boolean thành đếm: gõ sai rồi Backspace
 *   sửa trước khi chốt thì input cuối đã đúng → không ghi (đúng
 *   ngữ nghĩa engine, xem mục 1.4.1 của bản thiết kế).
 * - Gom theo KHOÁ từ: chế độ "Gõ cả dấu câu" BẬT thì bóc phần dấu
 *   câu gộp ở cuối từ đích (token "morning," → khoá "morning") để
 *   cùng một từ không thành hai khoá giữa hai chế độ; khoá luôn
 *   thường hoá. `errorPositions`/`occurrences` cộng dồn qua các
 *   lần xuất hiện; `typedSample` là input của lần lệch nhiều nhất.
 * - Buổi khôi phục dở (resume): phần trước điểm khôi phục được
 *   engine dựng lại với input = từ đích và status 'correct' nên
 *   tự nhiên không sinh lỗi — chi tiết chỉ đáng tin cho phần gõ
 *   trong lần chạy hiện tại (giới hạn đã ghi ở mục 1.4.2).
 */
export interface AttemptWordError {
  word: string;
  typedSample: string;
  errorPositions: number;
  occurrences: number;
}

/**
 * Số vị trí ký tự lệch giữa input chốt và từ đích (đếm như wordHadError).
 * Cùng luật GẬP DẤU PHỤ với engine (2026-11-16): vị trí gõ ký tự gốc
 * cho ký tự có dấu không tính là lệch — nếu lệch ở đây mà engine
 * không tính sai thì chẩn đoán TT-02 sinh lỗi ma cho từ có dấu.
 */
function countErrorPositions(token: Word): number {
  let count = 0;
  for (let i = 0; i < token.input.length; i++) {
    const expected = token.word[i];
    if (!expected || !foldedCharsEqual(token.input[i], expected)) {
      count++;
    }
  }
  return count;
}

/** Bóc dấu câu câu cú gộp ở cuối từ đích (chỉ áp dụng ở chế độ gõ cả dấu câu). */
function stripMergedPunctuation(word: string): string {
  let end = word.length;
  while (end > 0 && SENTENCE_PUNCTUATION.has(word[end - 1])) {
    end--;
  }
  return word.slice(0, end);
}

export function extractWordErrors(segments: Segment[], punctuationMode: boolean): AttemptWordError[] {
  const byKey = new Map<string, AttemptWordError & { bestDeviation: number }>();

  for (const segment of segments) {
    for (const token of segment.words) {
      if (token.type !== 'word' || token.status !== 'wrong') continue;

      const keySource = punctuationMode ? stripMergedPunctuation(token.word) : token.word;
      const key = keySource.toLowerCase();
      if (!key) continue;

      const deviation = countErrorPositions(token);
      const existing = byKey.get(key);
      if (!existing) {
        byKey.set(key, {
          word: key,
          typedSample: token.input,
          errorPositions: deviation,
          occurrences: 1,
          bestDeviation: deviation,
        });
      } else {
        existing.errorPositions += deviation;
        existing.occurrences += 1;
        if (deviation > existing.bestDeviation) {
          existing.bestDeviation = deviation;
          existing.typedSample = token.input;
        }
      }
    }
  }

  return [...byKey.values()].map((entry) => ({
    word: entry.word,
    typedSample: entry.typedSample,
    errorPositions: entry.errorPositions,
    occurrences: entry.occurrences,
  }));
}
