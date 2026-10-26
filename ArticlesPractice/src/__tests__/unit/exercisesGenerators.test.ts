/**
 * Test bộ sinh câu hỏi gói bài tập nhẹ (src/utils/exercises/) —
 * chạy tất định bằng mulberry32 qua nhiều seed, chốt các bất biến
 * của từng dạng:
 *  - word-order : hoán vị khác thứ tự gốc, đủ token, câu ngắn bị loại
 *  - order-lines: cửa sổ câu liên tiếp, thứ tự hiển thị khác gốc,
 *                 cửa sổ trong một phiên không trùng khít nhau
 *  - fill-blank : đúng 1 đáp án trong 4 lựa chọn khác nhau từng đôi,
 *                 đáp án là từ nội dung ≥4 ký tự không ở đầu câu,
 *                 từ nhiễu thuộc kho từ của bài, dài ±3
 *  - spot-error : sửa đúng 1 token, từ thay thế thuộc bảng luật từ
 *                 đóng và khác từ gốc, câu không có từ hoán đổi được
 *                 thì không bao giờ được chọn
 */
import { describe, expect, it } from 'vitest';
import {
  generateSession,
  mulberry32,
  SWAP_TABLE,
} from '../../utils/exercises';
import { generateFillBlank } from '../../utils/exercises/fillBlank';
import { generateOrderLines } from '../../utils/exercises/orderLines';
import { generateSpotError, swapTokenAt } from '../../utils/exercises/spotError';
import { generateWordOrder } from '../../utils/exercises/wordOrder';
import { coreOf, tokenize } from '../../utils/exercises/tokenize';

const SENTENCES = [
  { text: 'The morning train arrives at the station before seven every day.' },
  { text: 'She keeps a small notebook on the table beside her bed.' },
  { text: 'They walked through the quiet market while the rain was falling softly.' },
  { text: 'He has lived in this village for more than twenty years.' },
  { text: 'The children are playing in the garden behind the old house.' },
  { text: 'We usually have dinner together at the weekend with our friends.' },
  { text: 'It is important to drink enough water during the hot summer days.' },
  { text: 'The teacher asked the students to open their books on page twelve.' },
];

const SHORT_SENTENCE = { text: 'Hello there.' };
const NO_SWAP_SENTENCE = { text: 'Bright stars twinkle quietly above silent hills tonight.' };

const SEEDS = Array.from({ length: 40 }, (_, i) => i + 1);

describe('word-order generator', () => {
  it('shuffled luôn là hoán vị khác thứ tự gốc, câu <5 token bị loại', () => {
    const pool = [...SENTENCES, SHORT_SENTENCE];
    for (const seed of SEEDS) {
      const questions = generateWordOrder(pool, mulberry32(seed));
      expect(questions.length).toBeGreaterThan(0);
      expect(questions.length).toBeLessThanOrEqual(5);
      for (const q of questions) {
        expect(q.tokens.length).toBeGreaterThanOrEqual(5);
        expect(q.sentence).not.toBe(SHORT_SENTENCE.text);
        // Hoán vị thật: cùng đa tập token.
        expect([...q.shuffled].sort()).toEqual([...q.tokens].sort());
        // Không bao giờ trả thứ tự gốc.
        expect(q.shuffled).not.toEqual(q.tokens);
        // Câu hỏi trỏ đúng câu nguồn.
        expect(SENTENCES[q.sentenceIndex].text).toBe(q.sentence);
      }
    }
  });

  it('tất định theo seed', () => {
    expect(generateWordOrder(SENTENCES, mulberry32(7))).toEqual(
      generateWordOrder(SENTENCES, mulberry32(7))
    );
  });

  it('bài toàn câu ngắn thì không sinh được câu hỏi nào', () => {
    expect(generateWordOrder([SHORT_SENTENCE], mulberry32(1))).toEqual([]);
  });
});

describe('order-lines generator', () => {
  it('cửa sổ liên tiếp, thứ tự hiển thị khác gốc, cửa sổ không trùng khít', () => {
    for (const seed of SEEDS) {
      const questions = generateOrderLines(SENTENCES, mulberry32(seed));
      expect(questions.length).toBeGreaterThan(0);
      const windows = new Set<string>();
      for (const q of questions) {
        expect(q.lines.length).toBeGreaterThanOrEqual(4);
        expect(q.lines.length).toBeLessThanOrEqual(5);
        // Thứ tự đúng là một khoảng liên tiếp tăng dần.
        const sorted = [...q.correctOrder].sort((a, b) => a - b);
        expect(q.correctOrder).toEqual(sorted);
        for (let i = 1; i < sorted.length; i++) {
          expect(sorted[i]).toBe(sorted[i - 1] + 1);
        }
        // Các dòng hiển thị là đúng tập câu của cửa sổ đó…
        expect(q.lines.map((l) => l.sentenceIndex).sort((a, b) => a - b)).toEqual(sorted);
        for (const line of q.lines) {
          expect(SENTENCES[line.sentenceIndex].text).toBe(line.text);
        }
        // …nhưng thứ tự hiển thị khác thứ tự gốc.
        expect(q.lines.map((l) => l.sentenceIndex)).not.toEqual(q.correctOrder);
        const key = q.correctOrder.join(',');
        expect(windows.has(key)).toBe(false);
        windows.add(key);
      }
    }
  });

  it('ít hơn 4 câu thì không sinh được', () => {
    expect(generateOrderLines(SENTENCES.slice(0, 3), mulberry32(1))).toEqual([]);
  });

  it('tất định theo seed', () => {
    expect(generateOrderLines(SENTENCES, mulberry32(3))).toEqual(
      generateOrderLines(SENTENCES, mulberry32(3))
    );
  });
});

describe('fill-blank generator', () => {
  const vocab = new Set(
    SENTENCES.flatMap((s) => tokenize(s.text).map((t) => coreOf(t).toLowerCase()))
  );

  it('đúng 1 đáp án trong 4 lựa chọn; đáp án hợp lệ; nhiễu thuộc kho từ của bài ±3', () => {
    for (const seed of SEEDS) {
      const questions = generateFillBlank(SENTENCES, mulberry32(seed));
      expect(questions.length).toBeGreaterThan(0);
      expect(questions.length).toBeLessThanOrEqual(5);
      for (const q of questions) {
        expect(q.options).toHaveLength(4);
        const lowered = q.options.map((o) => o.toLowerCase());
        expect(new Set(lowered).size).toBe(4);
        expect(lowered.filter((o) => o === q.answer.toLowerCase())).toHaveLength(1);

        // Đáp án là từ trong chính câu, không phải token đầu, lõi ≥4 ký tự.
        const tokens = tokenize(q.sentence);
        const blankIndex = tokenize(q.before).length;
        expect(blankIndex).toBeGreaterThan(0);
        expect(coreOf(tokens[blankIndex])).toBe(q.answer);
        expect(q.answer.length).toBeGreaterThanOrEqual(4);
        expect(tokens.slice(0, blankIndex).join(' ')).toBe(q.before);
        expect(tokens.slice(blankIndex + 1).join(' ')).toBe(q.after);

        // Nhiễu: thuộc kho từ của bài, khác đáp án, độ dài ±3.
        for (const option of q.options) {
          if (option.toLowerCase() === q.answer.toLowerCase()) continue;
          expect(vocab.has(option.toLowerCase())).toBe(true);
          expect(Math.abs(option.length - q.answer.length)).toBeLessThanOrEqual(3);
        }
      }
    }
  });

  it('không lặp cùng một đáp án trong một phiên khi còn lựa chọn khác', () => {
    for (const seed of SEEDS) {
      const questions = generateFillBlank(SENTENCES, mulberry32(seed));
      const answers = questions.map((q) => q.answer.toLowerCase());
      expect(new Set(answers).size).toBe(answers.length);
    }
  });

  it('tất định theo seed', () => {
    expect(generateFillBlank(SENTENCES, mulberry32(11))).toEqual(
      generateFillBlank(SENTENCES, mulberry32(11))
    );
  });
});

describe('spot-error generator', () => {
  it('sửa đúng 1 token theo bảng luật; câu không có từ hoán đổi được thì bị loại', () => {
    const pool = [...SENTENCES, NO_SWAP_SENTENCE];
    for (const seed of SEEDS) {
      const questions = generateSpotError(pool, mulberry32(seed));
      expect(questions.length).toBeGreaterThan(0);
      for (const q of questions) {
        expect(q.sentence).not.toBe(NO_SWAP_SENTENCE.text);
        const original = tokenize(q.sentence);
        expect(original.length).toBeGreaterThanOrEqual(4);
        expect(q.tokens).toHaveLength(original.length);
        const diffs = original.filter((t, i) => t !== q.tokens[i]);
        expect(diffs).toHaveLength(1);
        expect(original[q.errorIndex]).toBe(q.correctWord);
        expect(q.tokens[q.errorIndex]).toBe(q.wrongWord);
        expect(q.wrongWord).not.toBe(q.correctWord);
        // Từ thay thế đúng bảng luật, xét trên lõi thường hoá.
        const expected = SWAP_TABLE[coreOf(q.correctWord).toLowerCase()];
        expect(expected).toBeDefined();
        expect(coreOf(q.wrongWord).toLowerCase()).toBe(expected);
      }
    }
  });

  it('swapTokenAt giữ hoa đầu câu và dấu câu dính', () => {
    const tokens = tokenize('The cat is on the mat.');
    expect(swapTokenAt(tokens, 0)?.[0]).toBe('A');
    expect(swapTokenAt(tokens, 2)?.[2]).toBe('are');
    expect(swapTokenAt(tokens, 3)?.[3]).toBe('in');
    expect(swapTokenAt(tokens, 5)).toBeNull();
  });

  it('tất định theo seed', () => {
    expect(generateSpotError(SENTENCES, mulberry32(5))).toEqual(
      generateSpotError(SENTENCES, mulberry32(5))
    );
  });
});

describe('generateSession', () => {
  it('điều phối đúng cả 4 dạng và tôn trọng số câu hỏi', () => {
    for (const kind of ['word-order', 'order-lines', 'fill-blank', 'spot-error'] as const) {
      const questions = generateSession(kind, SENTENCES, mulberry32(9), 3);
      expect(questions.length).toBeGreaterThan(0);
      expect(questions.length).toBeLessThanOrEqual(3);
      expect(questions.every((q) => q.kind === kind)).toBe(true);
    }
  });
});
