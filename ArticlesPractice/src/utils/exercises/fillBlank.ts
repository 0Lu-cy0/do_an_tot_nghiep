/**
 * Dạng 3 — Điền từ trắc nghiệm (Fill the blank): khoét một từ nội
 * dung trong câu, 4 lựa chọn gồm đáp án + 3 từ nhiễu lấy từ kho từ
 * của CHÍNH bài đang mở.
 *
 * Luật sinh:
 * - Từ đích: lõi chữ dài ≥ 4 ký tự, KHÔNG phải token đầu câu (từ đầu
 *   câu bị viết hoa và thường là chủ ngữ hiển nhiên — tránh nếu được,
 *   ở đây tránh hẳn).
 * - Từ nhiễu: khác đáp án (không phân biệt hoa thường), độ dài lõi
 *   xấp xỉ đáp án ±3 (thiếu thì nới dần ±4, ±5 rồi bất kỳ), 4 lựa
 *   chọn khác nhau từng đôi một, đáp án xuất hiện đúng 1 lần.
 * - Trong một phiên, ưu tiên không lặp lại cùng một đáp án.
 */
import { shuffle, type Rng } from './rng';
import { coreOf, isLetterCore, tokenize } from './tokenize';
import type { ExerciseSentence } from './types';

export interface FillBlankQuestion {
  kind: 'fill-blank';
  sentenceIndex: number;
  /** Câu gốc nguyên văn. */
  sentence: string;
  /** Phần câu trước chỗ trống (đã ghép khoảng trắng). */
  before: string;
  /** Phần câu sau chỗ trống. */
  after: string;
  /** Từ đáp án — dạng lõi như trong câu (bỏ dấu câu dính). */
  answer: string;
  /** 4 lựa chọn đã xáo, chứa đáp án đúng 1 lần. */
  options: string[];
}

export const FILL_BLANK_MIN_WORD_LENGTH = 4;
export const FILL_BLANK_OPTION_COUNT = 4;

interface Target {
  tokenIndex: number;
  core: string;
}

/** Các vị trí có thể khoét trong một câu (theo luật ở đầu file). */
export function findTargets(tokens: readonly string[]): Target[] {
  const out: Target[] = [];
  tokens.forEach((token, i) => {
    if (i === 0) return;
    const core = coreOf(token);
    if (core.length >= FILL_BLANK_MIN_WORD_LENGTH && isLetterCore(core)) {
      out.push({ tokenIndex: i, core });
    }
  });
  return out;
}

/** Kho từ của bài: lõi chữ thường hoá, duy nhất, từ MỌI câu. */
function articleVocabulary(sentences: readonly ExerciseSentence[]): string[] {
  const seen = new Set<string>();
  for (const s of sentences) {
    for (const token of tokenize(s.text)) {
      const core = coreOf(token);
      if (isLetterCore(core) && core.length >= 3) seen.add(core.toLowerCase());
    }
  }
  return [...seen];
}

/** Chọn tối đa 3 từ nhiễu theo cửa sổ độ dài nới dần. */
function pickDistractors(
  vocab: readonly string[],
  answerLower: string,
  answerLength: number,
  rng: Rng
): string[] {
  const pool = vocab.filter((w) => w !== answerLower);
  for (const window of [3, 4, 5, Number.POSITIVE_INFINITY]) {
    const inWindow = pool.filter((w) => Math.abs(w.length - answerLength) <= window);
    if (inWindow.length >= 3) return shuffle(inWindow, rng).slice(0, 3);
  }
  return shuffle(pool, rng).slice(0, 3);
}

export function generateFillBlank(
  sentences: readonly ExerciseSentence[],
  rng: Rng,
  count = 5
): FillBlankQuestion[] {
  const vocab = articleVocabulary(sentences);
  const candidates = sentences
    .map((s, i) => {
      const tokens = tokenize(s.text);
      return { sentenceIndex: i, text: s.text, tokens, targets: findTargets(tokens) };
    })
    .filter((c) => c.targets.length > 0);

  const usedAnswers = new Set<string>();
  const questions: FillBlankQuestion[] = [];

  for (const candidate of shuffle(candidates, rng)) {
    if (questions.length >= count) break;
    // Ưu tiên đáp án chưa dùng trong phiên này.
    const freshTargets = candidate.targets.filter(
      (t) => !usedAnswers.has(t.core.toLowerCase())
    );
    const targetPool = freshTargets.length > 0 ? freshTargets : candidate.targets;
    const target = targetPool[Math.floor(rng() * targetPool.length)];
    const distractors = pickDistractors(vocab, target.core.toLowerCase(), target.core.length, rng);
    if (distractors.length < FILL_BLANK_OPTION_COUNT - 1) continue;

    const options = shuffle([target.core, ...distractors], rng);
    // Chốt bất biến: đúng 1 đáp án, 4 lựa chọn khác nhau từng đôi một.
    const lowered = options.map((o) => o.toLowerCase());
    if (new Set(lowered).size !== options.length) continue;
    if (lowered.filter((o) => o === target.core.toLowerCase()).length !== 1) continue;

    usedAnswers.add(target.core.toLowerCase());
    questions.push({
      kind: 'fill-blank' as const,
      sentenceIndex: candidate.sentenceIndex,
      sentence: candidate.text,
      before: candidate.tokens.slice(0, target.tokenIndex).join(' '),
      after: candidate.tokens.slice(target.tokenIndex + 1).join(' '),
      answer: target.core,
      options,
    });
  }
  return questions;
}
