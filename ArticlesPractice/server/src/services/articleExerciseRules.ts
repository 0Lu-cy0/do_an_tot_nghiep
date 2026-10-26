/**
 * Bộ sinh câu hỏi bằng LUẬT phía server — gói bài tập 2 (Mixed,
 * 2026-10-26). Đây là bản PORT của `src/utils/exercises/` phía FE
 * (wordOrder / orderLines / fillBlank / spotError), giữ nguyên
 * từng bất biến của bản gốc:
 *
 *  - word-order : câu ≥ 5 token; `shuffled` là hoán vị của
 *    `tokens` và không bao giờ bằng thứ tự gốc.
 *  - order-lines: cửa sổ 4–5 câu LIÊN TIẾP; thứ tự hiển thị khác
 *    gốc; ưu tiên các cửa sổ không chồng lấn (lượt hai mới cho
 *    chồng khi bài ngắn).
 *  - fill-blank : từ đích là lõi chữ ≥ 4 ký tự, không phải token
 *    đầu câu; 3 nhiễu từ kho từ của chính bài, cửa sổ độ dài nới
 *    dần ±3 → ±4 → ±5 → bất kỳ; 4 lựa chọn khác nhau từng đôi.
 *  - spot-error : chỉ hoán đổi TỪ ĐÓNG theo bảng SWAP_TABLE (mạo
 *    từ/giới từ/trợ động/đại từ), giữ hoa thường + dấu câu dính;
 *    câu hiển thị khác gốc đúng 1 token.
 *
 * Vì sao cần bản server: endpoint Mixed phải trả ĐỦ bộ 5 câu
 * (cả 4 dạng) trong một response khép kín, và khi AI hỏng/hết
 * trần thì các khe AI của Mixed rơi về luật NGAY tại server —
 * không thể bắt FE lắp ráp thay. Hình dạng câu hỏi khớp chính
 * xác bản FE để runner dùng chung. Mọi ngẫu nhiên đi qua `Rng`
 * tiêm được (mặc định Math.random) như bản FE.
 */

/** Câu đầu vào — chỉ cần văn bản (khớp cấu trúc ExerciseSegmentInput). */
export interface RuleSegmentInput {
  text: string;
}

export type RuleRng = () => number;

/** Tách token theo khoảng trắng — cùng luật với tokenizeSentence
 *  của articleExercises.ts (bản cục bộ để tránh import vòng). */
function tokenizeSentence(text: string): string[] {
  return String(text ?? '')
    .split(/\s+/)
    .map((t) => t.trim())
    .filter((t) => t.length > 0);
}

function randomInt(rng: RuleRng, maxExclusive: number): number {
  if (maxExclusive <= 0) return 0;
  return Math.floor(rng() * maxExclusive);
}

function shuffle<T>(items: readonly T[], rng: RuleRng): T[] {
  const arr = [...items];
  for (let i = arr.length - 1; i > 0; i--) {
    const j = randomInt(rng, i + 1);
    const tmp = arr[i];
    arr[i] = arr[j];
    arr[j] = tmp;
  }
  return arr;
}

// ─── Tách token (bản server của splitToken phía FE) ────────────

const LEAD_RE = /^[^\p{L}\p{N}]+/u;
const TRAIL_RE = /[^\p{L}\p{N}]+$/u;

/** Lõi chữ/số của token: bỏ dấu câu ở hai đầu (cùng luật tokenCore). */
function tokenCore(token: string): string {
  return token.replace(LEAD_RE, '').replace(TRAIL_RE, '');
}

interface TokenParts {
  lead: string;
  core: string;
  trail: string;
}

function splitToken(token: string): TokenParts {
  const lead = token.match(LEAD_RE)?.[0] ?? '';
  const rest = token.slice(lead.length);
  const trail = rest.match(TRAIL_RE)?.[0] ?? '';
  const core = rest.slice(0, rest.length - trail.length);
  return { lead, core, trail };
}

function isLetterCore(core: string): boolean {
  return core.length > 0 && /^\p{L}/u.test(core);
}

// ─── Hình dạng câu hỏi (khớp bản FE từng trường) ──────────────

export interface RuleWordOrderQuestion {
  kind: 'word-order';
  sentenceIndex: number;
  sentence: string;
  tokens: string[];
  shuffled: string[];
}

export interface RuleOrderLine {
  sentenceIndex: number;
  text: string;
}

export interface RuleOrderLinesQuestion {
  kind: 'order-lines';
  lines: RuleOrderLine[];
  correctOrder: number[];
}

export interface RuleFillBlankQuestion {
  kind: 'fill-blank';
  sentenceIndex: number;
  sentence: string;
  before: string;
  after: string;
  answer: string;
  options: string[];
}

export interface RuleSpotErrorQuestion {
  kind: 'spot-error';
  sentenceIndex: number;
  sentence: string;
  tokens: string[];
  errorIndex: number;
  wrongWord: string;
  correctWord: string;
}

export type RuleQuestion =
  | RuleWordOrderQuestion
  | RuleOrderLinesQuestion
  | RuleFillBlankQuestion
  | RuleSpotErrorQuestion;

// ─── Sắp xếp từ ────────────────────────────────────────────────

export const RULE_WORD_ORDER_MIN_TOKENS = 5;

function sameSequence(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((t, i) => t === b[i]);
}

function shuffledDifferentTokens(tokens: string[], rng: RuleRng): string[] {
  for (let attempt = 0; attempt < 10; attempt++) {
    const candidate = shuffle(tokens, rng);
    if (!sameSequence(candidate, tokens)) return candidate;
  }
  return [...tokens.slice(1), tokens[0]];
}

export function generateRuleWordOrder(
  segments: readonly RuleSegmentInput[],
  count = 5,
  rng: RuleRng = Math.random,
  exclude?: ReadonlySet<number>
): RuleWordOrderQuestion[] {
  const candidates = segments
    .map((s, i) => ({ sentenceIndex: i, text: s.text, tokens: tokenizeSentence(s.text) }))
    .filter((c) => c.tokens.length >= RULE_WORD_ORDER_MIN_TOKENS && !(exclude?.has(c.sentenceIndex)));
  return shuffle(candidates, rng)
    .slice(0, count)
    .map((c) => ({
      kind: 'word-order' as const,
      sentenceIndex: c.sentenceIndex,
      sentence: c.text,
      tokens: c.tokens,
      shuffled: shuffledDifferentTokens(c.tokens, rng),
    }));
}

// ─── Sắp xếp câu ───────────────────────────────────────────────

export const RULE_ORDER_LINES_MIN_SIZE = 4;
export const RULE_ORDER_LINES_MAX_SIZE = 5;

function sameOrder(a: readonly RuleOrderLine[], b: readonly RuleOrderLine[]): boolean {
  return a.length === b.length && a.every((l, i) => l.sentenceIndex === b[i].sentenceIndex);
}

function shuffledDifferentLines(lines: RuleOrderLine[], rng: RuleRng): RuleOrderLine[] {
  for (let attempt = 0; attempt < 10; attempt++) {
    const candidate = shuffle(lines, rng);
    if (!sameOrder(candidate, lines)) return candidate;
  }
  return [...lines.slice(1), lines[0]];
}

export function generateRuleOrderLines(
  segments: readonly RuleSegmentInput[],
  count = 5,
  rng: RuleRng = Math.random,
  exclude?: ReadonlySet<number>
): RuleOrderLinesQuestion[] {
  const n = segments.length;
  if (n < RULE_ORDER_LINES_MIN_SIZE) return [];

  const maxStart = n - RULE_ORDER_LINES_MIN_SIZE;
  const starts = shuffle(
    Array.from({ length: maxStart + 1 }, (_, i) => i),
    rng
  );
  const questions: RuleOrderLinesQuestion[] = [];
  const usedRanges: Array<[number, number]> = [];

  const buildPass = (allowOverlap: boolean) => {
    for (const start of starts) {
      if (questions.length >= count) return;
      const size = Math.min(
        RULE_ORDER_LINES_MIN_SIZE + randomInt(rng, RULE_ORDER_LINES_MAX_SIZE - RULE_ORDER_LINES_MIN_SIZE + 1),
        n - start
      );
      if (size < RULE_ORDER_LINES_MIN_SIZE) continue;
      const end = start + size;
      if (exclude && Array.from({ length: end - start }, (_, k) => start + k).some((i) => exclude.has(i))) continue;
      if (usedRanges.some(([a, b]) => a === start && b === end)) continue;
      if (!allowOverlap && usedRanges.some(([a, b]) => start < b && a < end)) continue;
      const original: RuleOrderLine[] = segments
        .slice(start, end)
        .map((s, k) => ({ sentenceIndex: start + k, text: s.text }));
      questions.push({
        kind: 'order-lines' as const,
        lines: shuffledDifferentLines(original, rng),
        correctOrder: original.map((l) => l.sentenceIndex),
      });
      usedRanges.push([start, end]);
    }
  };

  buildPass(false);
  if (questions.length < count) buildPass(true);
  return questions;
}

// ─── Điền từ (luật) ────────────────────────────────────────────

export const RULE_FILL_BLANK_MIN_WORD_LENGTH = 4;
export const RULE_FILL_BLANK_OPTION_COUNT = 4;

interface FillTarget {
  tokenIndex: number;
  core: string;
}

function findFillTargets(tokens: readonly string[]): FillTarget[] {
  const out: FillTarget[] = [];
  tokens.forEach((token, i) => {
    if (i === 0) return;
    const core = tokenCore(token);
    if (core.length >= RULE_FILL_BLANK_MIN_WORD_LENGTH && isLetterCore(core)) {
      out.push({ tokenIndex: i, core });
    }
  });
  return out;
}

/** Kho từ của bài: lõi chữ thường hoá, duy nhất, từ MỌI câu. */
function articleVocabulary(segments: readonly RuleSegmentInput[]): string[] {
  const seen = new Set<string>();
  for (const s of segments) {
    for (const token of tokenizeSentence(s.text)) {
      const core = tokenCore(token);
      if (isLetterCore(core) && core.length >= 3) seen.add(core.toLowerCase());
    }
  }
  return [...seen];
}

function pickFillDistractors(
  vocab: readonly string[],
  answerLower: string,
  answerLength: number,
  rng: RuleRng
): string[] {
  const pool = vocab.filter((w) => w !== answerLower);
  for (const window of [3, 4, 5, Number.POSITIVE_INFINITY]) {
    const inWindow = pool.filter((w) => Math.abs(w.length - answerLength) <= window);
    if (inWindow.length >= 3) return shuffle(inWindow, rng).slice(0, 3);
  }
  return shuffle(pool, rng).slice(0, 3);
}

export function generateRuleFillBlank(
  segments: readonly RuleSegmentInput[],
  count = 5,
  rng: RuleRng = Math.random,
  exclude?: ReadonlySet<number>
): RuleFillBlankQuestion[] {
  const vocab = articleVocabulary(segments);
  const candidates = segments
    .map((s, i) => {
      const tokens = tokenizeSentence(s.text);
      return { sentenceIndex: i, text: s.text, tokens, targets: findFillTargets(tokens) };
    })
    .filter((c) => c.targets.length > 0 && !(exclude?.has(c.sentenceIndex)));

  const usedAnswers = new Set<string>();
  const questions: RuleFillBlankQuestion[] = [];

  for (const candidate of shuffle(candidates, rng)) {
    if (questions.length >= count) break;
    const freshTargets = candidate.targets.filter((t) => !usedAnswers.has(t.core.toLowerCase()));
    const targetPool = freshTargets.length > 0 ? freshTargets : candidate.targets;
    const target = targetPool[Math.floor(rng() * targetPool.length)];
    const distractors = pickFillDistractors(vocab, target.core.toLowerCase(), target.core.length, rng);
    if (distractors.length < RULE_FILL_BLANK_OPTION_COUNT - 1) continue;

    const options = shuffle([target.core, ...distractors], rng);
    const lowered = options.map((o) => o.toLowerCase());
    if (new Set(lowered).size !== options.length) continue;
    if (lowered.filter((o) => o === target.core.toLowerCase()).length !== 1) continue;

    usedAnswers.add(target.core.toLowerCase());
    questions.push({
      kind: 'fill-blank',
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

// ─── Tìm từ sai (luật) ─────────────────────────────────────────

/**
 * Bảng hoán đổi từ đóng — BẢN SAO của SWAP_TABLE phía FE
 * (utils/exercises/spotError.ts). Đổi bảng này thì phải đổi cả
 * hai phía; tính "lỗi luôn sai thật" dựa trên chính bảng đóng này.
 */
export const RULE_SWAP_TABLE: Readonly<Record<string, string>> = {
  a: 'the',
  the: 'a',
  an: 'a',
  in: 'on',
  on: 'in',
  at: 'on',
  to: 'for',
  for: 'to',
  with: 'for',
  of: 'for',
  am: 'is',
  is: 'are',
  are: 'is',
  was: 'were',
  were: 'was',
  has: 'have',
  have: 'has',
  do: 'does',
  does: 'do',
  he: 'she',
  she: 'he',
  him: 'her',
  her: 'him',
  it: 'they',
  they: 'it',
};

export const RULE_SPOT_ERROR_MIN_TOKENS = 4;

function findSwappableIndices(tokens: readonly string[]): number[] {
  const out: number[] = [];
  tokens.forEach((token, i) => {
    const { core } = splitToken(token);
    if (core && RULE_SWAP_TABLE[core.toLowerCase()] !== undefined) out.push(i);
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

function swapTokenAt(tokens: readonly string[], index: number): string[] | null {
  const parts = splitToken(tokens[index]);
  const replacement = RULE_SWAP_TABLE[parts.core.toLowerCase()];
  if (replacement === undefined) return null;
  const next = [...tokens];
  next[index] = parts.lead + matchCase(parts.core, replacement) + parts.trail;
  return next;
}

export function generateRuleSpotError(
  segments: readonly RuleSegmentInput[],
  count = 5,
  rng: RuleRng = Math.random,
  exclude?: ReadonlySet<number>
): RuleSpotErrorQuestion[] {
  const candidates = segments
    .map((s, i) => {
      const tokens = tokenizeSentence(s.text);
      return {
        sentenceIndex: i,
        text: s.text,
        tokens,
        swappable: tokens.length >= RULE_SPOT_ERROR_MIN_TOKENS ? findSwappableIndices(tokens) : [],
      };
    })
    .filter((c) => c.swappable.length > 0 && !(exclude?.has(c.sentenceIndex)));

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

/**
 * Số câu ứng viên của ba dạng sinh theo câu đơn (word-order /
 * fill-blank / spot-error) — dùng để ước lượng sức chứa khi
 * phân bổ bộ Mixed trước khi sinh thật. order-lines tính theo
 * cửa sổ nên nơi gọi tự ước lượng từ tổng số câu.
 */
export function ruleCandidateCounts(segments: readonly RuleSegmentInput[]): {
  'word-order': number;
  'fill-blank': number;
  'spot-error': number;
} {
  let wordOrder = 0;
  let fillBlank = 0;
  let spotError = 0;
  for (const s of segments) {
    const tokens = tokenizeSentence(s.text);
    if (tokens.length >= RULE_WORD_ORDER_MIN_TOKENS) wordOrder += 1;
    if (findFillTargets(tokens).length > 0) fillBlank += 1;
    if (tokens.length >= RULE_SPOT_ERROR_MIN_TOKENS && findSwappableIndices(tokens).length > 0) {
      spotError += 1;
    }
  }
  return { 'word-order': wordOrder, 'fill-blank': fillBlank, 'spot-error': spotError };
}
