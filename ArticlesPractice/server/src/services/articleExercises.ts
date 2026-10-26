/**
 * Gói bài tập nhẹ (2026-10-26) — SINH CÂU HỎI BẰNG AI cho hai dạng
 * Điền từ (fill-blank) và Tìm từ sai (spot-error). Hai dạng còn lại
 * (Sắp xếp từ / Sắp xếp câu) sinh bằng luật thuần client, không qua
 * endpoint này.
 *
 * Mô hình lai theo khuôn TT-03 (articleQuiz.ts):
 *  (1) Chọn khe bằng LUẬT — server chọn tối đa 5 câu của chính bài,
 *      dàn đều khắp bài; AI chỉ điền nội dung quanh khe.
 *  (2) Sinh bằng AI có hợp đồng chặt (prompt exercises-v1) —
 *      server là TRỌNG TÀI CUỐI: từ khoét/đáp án/câu biến đổi đều
 *      được kiểm cấu trúc cơ học với câu gốc (xem hai hàm
 *      validate*); sai thì gọi lại 1 lần, hỏng hẳn thì trả
 *      source 'unavailable' để FE rơi về bộ sinh luật — LỖI LLM
 *      KHÔNG BAO GIỜ thành 500 và người học không thấy lỗi.
 *  (3) Trần 5 bộ AI/ngày/user CHO MỖI DẠNG (bảng
 *      exercise_ai_usage, migration 031; đếm riêng từng dạng để
 *      hết lượt dạng này không khoá dạng kia). Chỉ đếm khi sinh
 *      THÀNH CÔNG. Hết trần → source 'limit', FE dùng luật kèm
 *      ghi chú trung thực.
 *
 * Khác TT-03 ở một điểm có chủ đích: bộ câu hỏi KHÔNG lưu ở
 * server và KHÔNG chấm ở server — kết quả phiên bài tập chỉ ở
 * client (phạm vi đợt 1), nên đáp án đi kèm câu hỏi trong
 * response là đúng hợp đồng (client cần đáp án để chấm tại chỗ).
 */

import { pool } from '../db';
import { chatModel, createChatClient, llmProvider, type ChatClient } from '../pipeline/llm';
import { shuffleOptions } from './articleQuiz';
import { saigonToday } from './vocabSessions';
import {
  generateRuleFillBlank,
  generateRuleOrderLines,
  generateRuleSpotError,
  generateRuleWordOrder,
  ruleCandidateCounts,
  type RuleQuestion,
} from './articleExerciseRules';
import {
  buildExerciseRetryNote,
  buildExerciseUserPrompt,
  FILL_BLANK_SYSTEM_PROMPT,
  PROMPT_VERSION,
  SPOT_ERROR_SYSTEM_PROMPT,
  type ExerciseSlotPrompt,
} from './articleExercisesPrompt';

// ─── Hằng số vận hành ──────────────────────────────────────────

/** Ngân sách token cho lời gọi sinh bài tập: đầu ra 5 câu rất gọn
 *  (fill-blank: 1 từ + 3 nhiễu/câu; spot-error: 1 câu + 1 từ/câu)
 *  ≈ 400–800 token văn bản + reasoning của model — 3000 cho dư địa. */
export const EXERCISE_MAX_TOKENS = 3000;
/** Nhiệt độ CAO CỐ Ý theo chủ đích đa dạng (prompt exercises-v1):
 *  các bộ câu hỏi phải khác nhau giữa các lần sinh; độ an toàn do
 *  kiểm cấu trúc phía server gánh, không khoá 0 như tách câu. */
export const EXERCISE_TEMPERATURE = 0.7;
/** Trần bộ AI mỗi ngày/user cho MỖI dạng (tiền lệ QUIZ_DAILY_LIMIT). */
export const EXERCISE_DAILY_LIMIT = 5;
export const EXERCISE_MAX_QUESTIONS = 5;
export const EXERCISE_MIN_QUESTIONS = 3;

// ─── Hình dạng dữ liệu ─────────────────────────────────────────

export type ExerciseAiKind = 'fill-blank' | 'spot-error';

export interface ExerciseSegmentInput {
  text: string;
  translation: string | null;
}

/** Một khe đã chọn bằng luật — đầu vào của prompt/validate. */
export interface ExerciseSlot {
  slot: number;
  segmentIndex: number;
  segmentText: string;
  translation: string;
}

/** Câu Điền từ như trả cho client — khớp FillBlankQuestion phía FE. */
export interface AiFillBlankQuestion {
  kind: 'fill-blank';
  sentenceIndex: number;
  sentence: string;
  before: string;
  after: string;
  answer: string;
  options: string[];
}

/** Câu Tìm từ sai như trả cho client — khớp SpotErrorQuestion phía FE. */
export interface AiSpotErrorQuestion {
  kind: 'spot-error';
  sentenceIndex: number;
  sentence: string;
  tokens: string[];
  errorIndex: number;
  wrongWord: string;
  correctWord: string;
}

export type AiExerciseQuestion = AiFillBlankQuestion | AiSpotErrorQuestion;

export interface ExerciseServiceResult {
  status: number;
  body: any;
}

function errorResult(status: number, code: string, message: string): ExerciseServiceResult {
  return { status, body: { error: { code, message } } };
}

/** Bài không đủ câu đạt chuẩn để dựng bộ AI → 422. */
export class ExerciseNotEnoughContentError extends Error {
  constructor() {
    super('Bài quá ngắn để sinh bài tập bằng AI — hãy chọn một bài dài hơn');
  }
}

// ─── Tiện ích token (bản server, cùng luật với FE utils/exercises) ──

export function tokenizeSentence(text: string): string[] {
  return String(text ?? '')
    .split(/\s+/)
    .map((t) => t.trim())
    .filter((t) => t.length > 0);
}

const LEAD_RE = /^[^\p{L}\p{N}]+/u;
const TRAIL_RE = /[^\p{L}\p{N}]+$/u;

/** Lõi chữ/số của token: bỏ dấu câu ở hai đầu. */
export function tokenCore(token: string): string {
  return token.replace(LEAD_RE, '').replace(TRAIL_RE, '');
}

export function wordCountOf(text: string): number {
  return tokenizeSentence(text).length;
}

// ─── Chọn khe bằng luật ────────────────────────────────────────

/** Câu đạt chuẩn làm khe: 5–40 từ (đủ ngữ cảnh cho cả hai dạng). */
export function isEligibleExerciseSegment(seg: ExerciseSegmentInput): boolean {
  const n = wordCountOf(seg.text);
  return n >= 5 && n <= 40;
}

/**
 * Chọn tối đa `count` khe DÀN ĐỀU khắp bài (bước nhảy trên danh
 * sách câu đạt chuẩn, rồi lấp thêm theo thứ tự bài nếu bước nhảy
 * chưa đủ) — tránh mọi câu hỏi dồn vào đầu bài.
 */
export function buildExerciseSlots(
  segments: readonly ExerciseSegmentInput[],
  count = EXERCISE_MAX_QUESTIONS
): ExerciseSlot[] {
  const eligible = segments
    .map((seg, i) => ({ seg, segmentIndex: i }))
    .filter(({ seg }) => isEligibleExerciseSegment(seg));
  if (eligible.length === 0) return [];

  const picked: Array<{ seg: ExerciseSegmentInput; segmentIndex: number }> = [];
  const seen = new Set<number>();
  for (let k = 0; k < count; k++) {
    const idx = Math.floor((k * eligible.length) / count);
    const cand = eligible[idx];
    if (cand && !seen.has(cand.segmentIndex)) {
      picked.push(cand);
      seen.add(cand.segmentIndex);
    }
  }
  for (const cand of eligible) {
    if (picked.length >= count) break;
    if (!seen.has(cand.segmentIndex)) {
      picked.push(cand);
      seen.add(cand.segmentIndex);
    }
  }
  return picked
    .sort((a, b) => a.segmentIndex - b.segmentIndex)
    .map((p, i) => ({
      slot: i,
      segmentIndex: p.segmentIndex,
      segmentText: p.seg.text,
      translation: (p.seg.translation ?? '').trim(),
    }));
}

// ─── Parse + validate AI (server là trọng tài cuối) ────────────

function stripCodeFences(raw: string): string {
  const trimmed = raw.trim();
  const fenced = /^```(?:json)?\s*\n?([\s\S]*?)\n?```$/.exec(trimmed);
  return fenced ? fenced[1].trim() : trimmed;
}

function parseAiJson(raw: string): { value: unknown } | { error: string } {
  const stripped = stripCodeFences(raw);
  try {
    return { value: JSON.parse(stripped) };
  } catch {
    const start = stripped.indexOf('{');
    const end = stripped.lastIndexOf('}');
    if (start >= 0 && end > start) {
      try {
        return { value: JSON.parse(stripped.slice(start, end + 1)) };
      } catch {
        /* rơi xuống lỗi chung */
      }
    }
    return { error: 'reply was not valid JSON' };
  }
}

/**
 * Trích mảng câu hỏi từ reply đã parse: chấp nhận cả hai hình
 * {"questions": [...]} đúng hợp đồng và mảng trần [...] — model
 * thỉnh thoảng bỏ lớp bọc; hình dạng từng câu vẫn qua validate
 * nghiêm như thường, nới ở đây không nới chuẩn câu hỏi.
 */
export function extractRawQuestions(parsed: unknown): unknown {
  if (Array.isArray(parsed)) return parsed;
  if (parsed && typeof parsed === 'object') return (parsed as any).questions;
  return undefined;
}

function indexRawBySlot(slots: ExerciseSlot[], rawQuestions: unknown): Map<number, any> {
  const bySlot = new Map<number, any>();
  if (!Array.isArray(rawQuestions)) return bySlot;
  for (const q of rawQuestions) {
    if (q && typeof q === 'object' && Number.isInteger((q as any).slot)) {
      const s = (q as any).slot as number;
      if (s >= 0 && s < slots.length && !bySlot.has(s)) bySlot.set(s, q);
    }
  }
  return bySlot;
}

/**
 * Validate Điền từ theo khe. Bất biến chốt cơ học (không tin model):
 *  - targetWord phải là lõi của MỘT token thật trong câu gốc (lần
 *    xuất hiện đầu tiên), không phải token đầu câu, lõi ≥ 4 ký tự;
 *  - đúng 3 từ nhiễu: từ đơn, không rỗng, khác nhau từng đôi một
 *    (thường hoá), không trùng đáp án;
 *  - đáp án + thứ tự lựa chọn do server chốt (xáo phía server).
 */
export function validateFillBlankQuestions(
  slots: ExerciseSlot[],
  rawQuestions: unknown
): { questions: AiFillBlankQuestion[]; dropped: string[] } {
  const dropped: string[] = [];
  if (!Array.isArray(rawQuestions)) {
    return { questions: [], dropped: ['reply questions was not an array'] };
  }
  const bySlot = indexRawBySlot(slots, rawQuestions);
  const questions: AiFillBlankQuestion[] = [];

  for (const slot of slots) {
    const raw = bySlot.get(slot.slot);
    if (!raw) {
      dropped.push(`slot ${slot.slot} missing`);
      continue;
    }
    const targetRaw =
      typeof raw.targetWord === 'string'
        ? raw.targetWord.trim()
        : typeof raw.target_word === 'string'
          ? raw.target_word.trim()
          : '';
    const tokens = tokenizeSentence(slot.segmentText);
    const targetIndex = tokens.findIndex(
      (t) => tokenCore(t).toLowerCase() === targetRaw.toLowerCase() && targetRaw.length > 0
    );
    if (targetIndex === -1) {
      dropped.push(`slot ${slot.slot} targetWord "${targetRaw}" is not a word in the sentence`);
      continue;
    }
    if (targetIndex === 0) {
      dropped.push(`slot ${slot.slot} targetWord must not be the first word of the sentence`);
      continue;
    }
    const answer = tokenCore(tokens[targetIndex]);
    if (answer.length < 4) {
      dropped.push(`slot ${slot.slot} targetWord must be at least 4 letters long`);
      continue;
    }
    const distractorsRaw = Array.isArray(raw.distractors) ? raw.distractors : null;
    if (
      !distractorsRaw ||
      distractorsRaw.length !== 3 ||
      distractorsRaw.some((d: unknown) => typeof d !== 'string' || !String(d).trim())
    ) {
      dropped.push(`slot ${slot.slot} distractors must be exactly 3 non-empty strings`);
      continue;
    }
    const distractors = (distractorsRaw as string[]).map((d) => String(d).trim());
    if (distractors.some((d) => d.includes(' ') || d.length > 32)) {
      dropped.push(`slot ${slot.slot} distractors must be single words of at most 32 characters`);
      continue;
    }
    const lowered = [answer, ...distractors].map((o) => o.toLowerCase());
    if (new Set(lowered).size !== 4) {
      dropped.push(`slot ${slot.slot} options must be distinct and different from the target word`);
      continue;
    }
    const shuffled = shuffleOptions([answer, ...distractors], 0);
    questions.push({
      kind: 'fill-blank',
      sentenceIndex: slot.segmentIndex,
      sentence: slot.segmentText,
      before: tokens.slice(0, targetIndex).join(' '),
      after: tokens.slice(targetIndex + 1).join(' '),
      answer,
      options: shuffled.options,
    });
  }
  return { questions, dropped };
}

/**
 * Validate Tìm từ sai theo khe. Bất biến chốt cơ học:
 *  - câu biến đổi có CÙNG số token với câu gốc và khác đúng 1 token;
 *  - từ đúng gốc do server suy từ token gốc tại vị trí khác đó —
 *    trường correctWord của model chỉ để đối chiếu chéo, lệch là rớt;
 *  - token bị thay phải chứa chữ cái (không chấp nhận đổi dấu câu).
 */
export function validateSpotErrorQuestions(
  slots: ExerciseSlot[],
  rawQuestions: unknown
): { questions: AiSpotErrorQuestion[]; dropped: string[] } {
  const dropped: string[] = [];
  if (!Array.isArray(rawQuestions)) {
    return { questions: [], dropped: ['reply questions was not an array'] };
  }
  const bySlot = indexRawBySlot(slots, rawQuestions);
  const questions: AiSpotErrorQuestion[] = [];

  for (const slot of slots) {
    const raw = bySlot.get(slot.slot);
    if (!raw) {
      dropped.push(`slot ${slot.slot} missing`);
      continue;
    }
    // Alias 'sentence': quan sát production 2026-10-26 — model
    // trả đúng câu biến đổi nhưng trôi theo tên trường của khe
    // đầu vào ("sentence") ở các slot sau slot 0. Chấp nhận alias
    // không nới chuẩn nào: câu vẫn phải qua đủ kiểm cấu trúc cơ
    // học với câu gốc ở dưới (số token, đúng 1 token khác, đối
    // chiếu correctWord).
    const modifiedRaw =
      typeof raw.modifiedSentence === 'string'
        ? raw.modifiedSentence.trim()
        : typeof raw.modified_sentence === 'string'
          ? raw.modified_sentence.trim()
          : typeof raw.sentence === 'string'
            ? raw.sentence.trim()
            : '';
    const claimedRaw =
      typeof raw.correctWord === 'string'
        ? raw.correctWord.trim()
        : typeof raw.correct_word === 'string'
          ? raw.correct_word.trim()
          : '';
    if (!modifiedRaw || !claimedRaw) {
      dropped.push(`slot ${slot.slot} modifiedSentence and correctWord are required`);
      continue;
    }
    const original = tokenizeSentence(slot.segmentText);
    const modified = tokenizeSentence(modifiedRaw);
    if (modified.length !== original.length) {
      dropped.push(`slot ${slot.slot} modified sentence must have the same number of words as the original`);
      continue;
    }
    const diffs: number[] = [];
    original.forEach((t, i) => {
      if (t !== modified[i]) diffs.push(i);
    });
    if (diffs.length !== 1) {
      dropped.push(`slot ${slot.slot} modified sentence must differ from the original in exactly one word`);
      continue;
    }
    const errorIndex = diffs[0];
    if (!/\p{L}/u.test(modified[errorIndex])) {
      dropped.push(`slot ${slot.slot} changed word must contain a letter`);
      continue;
    }
    if (tokenCore(modified[errorIndex]) === tokenCore(original[errorIndex])) {
      // Chỉ khác dấu câu dính quanh từ — không phải lỗi từ thật.
      // (Khác HOA/thường ở lõi, vd "is" → "Is", vẫn là lỗi thật.)
      dropped.push(`slot ${slot.slot} changed word must differ from the original word, not only in punctuation`);
      continue;
    }
    if (tokenCore(original[errorIndex]).toLowerCase() !== tokenCore(claimedRaw).toLowerCase()) {
      dropped.push(`slot ${slot.slot} correctWord does not match the word that was changed`);
      continue;
    }
    questions.push({
      kind: 'spot-error',
      sentenceIndex: slot.segmentIndex,
      sentence: slot.segmentText,
      tokens: modified,
      errorIndex,
      wrongWord: modified[errorIndex],
      correctWord: original[errorIndex],
    });
  }
  return { questions, dropped };
}

// ─── Đường AI ──────────────────────────────────────────────────

type ExerciseClientFactory = (opts: { timeout: number; maxRetries: number; purpose: 'exercises' }) => ChatClient;

let exerciseClientFactory: ExerciseClientFactory | null = null;

/** Chỉ dùng cho test: thay nhà máy tạo client (null = dùng createChatClient thật). */
export function _setExerciseChatClientFactory(factory: ExerciseClientFactory | null): void {
  exerciseClientFactory = factory;
}

function createExerciseClient(): ChatClient {
  const opts = { timeout: 30_000, maxRetries: 1, purpose: 'exercises' as const };
  return exerciseClientFactory ? exerciseClientFactory(opts) : createChatClient(opts);
}

export interface GeneratedExerciseSet {
  provider: string | null;
  model: string | null;
  promptVersion: string;
  llmCalls: number;
  questions: AiExerciseQuestion[];
}

/**
 * Sinh bộ câu hỏi bằng AI: tối đa 2 lời gọi (gốc + 1 gọi lại có
 * nhắc lỗi). Lần đầu đòi đủ mọi khe; lần gọi lại chấp nhận
 * ≥ `minQuestions` (mặc định EXERCISE_MIN_QUESTIONS — đường gói 1
 * giữ nguyên hành vi; đường Mixed truyền 1 vì mỗi dạng trong bộ
 * trộn chỉ có 1–2 khe và phần thiếu sẽ bù bằng luật). Mọi đường
 * hỏng (không tạo được client, lỗi gọi, JSON hỏng, validate rớt)
 * đều trả null — nơi gọi chuyển thành source 'unavailable' cho
 * FE rơi về luật.
 */
export async function generateExerciseQuestions(
  kind: ExerciseAiKind,
  slots: ExerciseSlot[],
  minQuestions: number = EXERCISE_MIN_QUESTIONS
): Promise<GeneratedExerciseSet | null> {
  if (slots.length < minQuestions) return null;
  let client: ChatClient | null = null;
  try {
    client = createExerciseClient();
  } catch (err) {
    console.error('[Exercises] createChatClient failed:', err);
    return null;
  }

  const basePrompt = kind === 'fill-blank' ? FILL_BLANK_SYSTEM_PROMPT : SPOT_ERROR_SYSTEM_PROMPT;
  const slotPrompts: ExerciseSlotPrompt[] = slots.map((s) => ({
    slot: s.slot,
    sentence: s.segmentText,
    translation: s.translation,
  }));
  const userPrompt = buildExerciseUserPrompt(slotPrompts);
  let llmCalls = 0;
  let lastDropped: string[] = [];
  let lastRawSnippet = '';

  for (let attempt = 0; attempt < 2; attempt++) {
    const systemPrompt = attempt === 0 ? basePrompt : `${basePrompt}\n\n${buildExerciseRetryNote(lastDropped)}`;
    try {
      llmCalls += 1;
      const completion: any = await client.chat.completions.create({
        model: chatModel(),
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: userPrompt },
        ],
        temperature: EXERCISE_TEMPERATURE,
        max_tokens: EXERCISE_MAX_TOKENS,
      });
      const content = completion?.choices?.[0]?.message?.content;
      if (typeof content !== 'string' || !content.trim()) {
        lastDropped = ['reply was empty'];
        continue;
      }
      lastRawSnippet = content.slice(0, 400).replace(/\s+/g, ' ');
      const parsed = parseAiJson(content);
      if ('error' in parsed) {
        lastDropped = [parsed.error];
        continue;
      }
      const rawQuestions = extractRawQuestions(parsed.value);
      const validated =
        kind === 'fill-blank'
          ? validateFillBlankQuestions(slots, rawQuestions)
          : validateSpotErrorQuestions(slots, rawQuestions);
      lastDropped = validated.dropped;
      if (validated.questions.length === slots.length) {
        return {
          provider: llmProvider(),
          model: chatModel(),
          promptVersion: PROMPT_VERSION,
          llmCalls,
          questions: validated.questions,
        };
      }
      if (attempt === 1 && validated.questions.length >= minQuestions) {
        return {
          provider: llmProvider(),
          model: chatModel(),
          promptVersion: PROMPT_VERSION,
          llmCalls,
          questions: validated.questions,
        };
      }
      // attempt 0 chưa đủ → gọi lại 1 lần có nhắc lỗi.
    } catch (err) {
      console.error('[Exercises] LLM call failed:', err);
      lastDropped = ['LLM call failed'];
    }
  }
  // Chẩn đoán vận hành: rơi về luật là hành vi đúng thiết kế, nhưng
  // phải nhìn thấy LÝ DO rớt trong log để còn chỉnh prompt/luật
  // kiểm — im lặng hoàn toàn thì không phân biệt được AI hỏng thật
  // với validate quá tay.
  console.error(
    `[Exercises] generation unavailable (kind=${kind}, slots=${slots.length}): ${lastDropped.join(' | ') || 'no questions validated'} :: raw: ${lastRawSnippet}`
  );
  return null;
}

// ─── Endpoint (service — route chỉ chép status/body) ───────────

/**
 * POST /api/practice/:articleId/exercises/:kind
 *  - 422 EXERCISE_NOT_ENOUGH_CONTENT: bài < 3 câu đạt chuẩn.
 *  - 200 { source: 'limit', questions: null }: hết 5 bộ AI hôm nay
 *    cho dạng này.
 *  - 200 { source: 'unavailable', questions: null }: AI hỏng/sai
 *    cấu trúc — FE rơi về luật, không báo lỗi người học.
 *  - 200 { source: 'ai', questions, ... }: bộ AI hợp lệ; lượt này
 *    đã được đếm vào trần ngày.
 */
export async function generateExerciseSet(
  profileId: string,
  articleId: string,
  kind: ExerciseAiKind
): Promise<ExerciseServiceResult> {
  try {
    const segRes = await pool.query(
      `SELECT text, translation FROM segments WHERE article_id = $1 ORDER BY sort_order ASC`,
      [articleId]
    );
    const segments: ExerciseSegmentInput[] = segRes.rows.map((r: any) => ({
      text: r.text,
      translation: r.translation,
    }));
    const slots = buildExerciseSlots(segments);
    if (slots.length < EXERCISE_MIN_QUESTIONS) {
      return errorResult(422, 'EXERCISE_NOT_ENOUGH_CONTENT', new ExerciseNotEnoughContentError().message);
    }

    const today = saigonToday();
    const usageRes = await pool.query(
      `SELECT sets_generated FROM exercise_ai_usage WHERE profile_id = $1 AND day = $2::date AND kind = $3`,
      [profileId, today, kind]
    );
    const usedToday = (usageRes.rows[0]?.sets_generated as number | undefined) ?? 0;
    if (usedToday >= EXERCISE_DAILY_LIMIT) {
      return {
        status: 200,
        body: { source: 'limit', questions: null, dailyLimit: EXERCISE_DAILY_LIMIT, usedToday },
      };
    }

    const generated = await generateExerciseQuestions(kind, slots);
    if (!generated) {
      return { status: 200, body: { source: 'unavailable', questions: null } };
    }

    // Chỉ đếm lượt sinh THÀNH CÔNG (lượt hỏng không trừ quota).
    await pool.query(
      `INSERT INTO exercise_ai_usage (profile_id, day, kind, sets_generated, updated_at)
       VALUES ($1, $2::date, $3, 1, now())
       ON CONFLICT (profile_id, day, kind)
       DO UPDATE SET sets_generated = exercise_ai_usage.sets_generated + 1, updated_at = now()`,
      [profileId, today, kind]
    );

    return {
      status: 200,
      body: {
        source: 'ai',
        provider: generated.provider,
        model: generated.model,
        promptVersion: generated.promptVersion,
        dailyLimit: EXERCISE_DAILY_LIMIT,
        usedToday: usedToday + 1,
        questions: generated.questions,
      },
    };
  } catch (err) {
    console.error('[Exercises] generateExerciseSet error:', err);
    return errorResult(500, 'INTERNAL_ERROR', 'Không thể sinh bài tập');
  }
}

// ─── Mixed (gói bài tập 2, 2026-10-26) ─────────────────────────

/**
 * MIXED — bộ 5 câu trộn cả 4 dạng trong MỘT response khép kín.
 *
 * Phân bổ (chốt ở checkpoint đợt gói 2): nền mỗi dạng 1 câu; câu
 * thứ 5 theo thứ tự ưu tiên fill-blank → spot-error → word-order
 * → order-lines (dạng AI trước; dạng đầu tiên còn sinh thêm được
 * thì lấy). Thứ tự chơi được xáo trộn ở cuối — không dồn dạng.
 *
 * Nguồn câu: hai dạng sắp xếp luôn sinh bằng luật phía server
 * (articleExerciseRules — port của luật FE). Hai dạng AI đi đúng
 * đường gói 1 (chọn khe + generateExerciseQuestions + kiểm cấu
 * trúc); khe AI thiếu/hỏng được bù bằng câu LUẬT của chính dạng
 * đó tại server (mỗi câu mang `source` 'ai' | 'rule' để FE hiện
 * trung thực). Tránh trùng câu giữa các dạng khi còn lựa chọn:
 * khe AI loại các câu đã dùng, câu luật bị trùng chỉ số câu với
 * câu đã chọn cũng bị bỏ qua.
 *
 * Trần: hàng usage riêng kind='mixed' (migration 033 nới CHECK),
 * cùng trần 5 bộ/ngày; CHỈ đếm khi bộ có ≥ 1 câu AI thành công.
 * Hết trần → không gọi AI, source bộ 'limit'. AI hỏng toàn bộ →
 * source bộ 'unavailable', không đếm. Tổng câu cuối < 3 (ngưỡng
 * gói 1) → 422 EXERCISE_NOT_ENOUGH_CONTENT.
 */

export type ExerciseAllKind = ExerciseAiKind | 'word-order' | 'order-lines';

/** Câu hỏi trong bộ Mixed — hình dạng của dạng gốc + nguồn sinh. */
export type MixedExerciseQuestion = (AiExerciseQuestion | RuleQuestion) & {
  source: 'ai' | 'rule';
};

const ALL_EXERCISE_KINDS: ExerciseAllKind[] = ['word-order', 'order-lines', 'fill-blank', 'spot-error'];
/** Thứ tự ưu tiên nhận câu thứ 5 (và lấp thiếu khi một dạng cạn). */
const MIXED_PRIORITY: ExerciseAllKind[] = ['fill-blank', 'spot-error', 'word-order', 'order-lines'];
export const MIXED_USAGE_KIND = 'mixed';

/** Mọi chỉ số câu mà một câu hỏi chiếm (order-lines chiếm cả cửa sổ). */
function sentenceIndicesOf(q: AiExerciseQuestion | RuleQuestion): number[] {
  return q.kind === 'order-lines' ? q.lines.map((l) => l.sentenceIndex) : [q.sentenceIndex];
}

/**
 * Chọn khe cho một dạng AI trong bộ Mixed: cùng luật dàn đều của
 * buildExerciseSlots nhưng loại các câu đã dùng cho dạng khác.
 */
export function buildMixedSlots(
  segments: readonly ExerciseSegmentInput[],
  count: number,
  exclude: ReadonlySet<number>
): ExerciseSlot[] {
  if (count <= 0) return [];
  const eligible = segments
    .map((seg, i) => ({ seg, segmentIndex: i }))
    .filter(({ seg, segmentIndex }) => isEligibleExerciseSegment(seg) && !exclude.has(segmentIndex));
  if (eligible.length === 0) return [];

  const pickedIdx: number[] = [];
  const seen = new Set<number>();
  for (let k = 0; k < count; k++) {
    const cand = eligible[Math.floor((k * eligible.length) / count)];
    if (cand && !seen.has(cand.segmentIndex)) {
      pickedIdx.push(cand.segmentIndex);
      seen.add(cand.segmentIndex);
    }
  }
  for (const cand of eligible) {
    if (pickedIdx.length >= count) break;
    if (!seen.has(cand.segmentIndex)) {
      pickedIdx.push(cand.segmentIndex);
      seen.add(cand.segmentIndex);
    }
  }
  return pickedIdx
    .sort((a, b) => a - b)
    .map((segmentIndex, i) => ({
      slot: i,
      segmentIndex,
      segmentText: segments[segmentIndex].text,
      translation: (segments[segmentIndex].translation ?? '').trim(),
    }));
}

function shuffleInPlace<T>(arr: T[]): T[] {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

/**
 * POST /api/practice/:articleId/exercises/mixed
 *  - 422 EXERCISE_NOT_ENOUGH_CONTENT: tổng câu sinh được < 3.
 *  - 200 { source: 'ai' | 'limit' | 'unavailable', questions,
 *    dailyLimit, usedToday } — ngữ nghĩa source như gói 1, cộng
 *    `source` trên TỪNG câu hỏi.
 */
export async function generateMixedExerciseSet(
  profileId: string,
  articleId: string
): Promise<ExerciseServiceResult> {
  try {
    const segRes = await pool.query(
      `SELECT text, translation FROM segments WHERE article_id = $1 ORDER BY sort_order ASC`,
      [articleId]
    );
    const segments: ExerciseSegmentInput[] = segRes.rows.map((r: any) => ({
      text: r.text,
      translation: r.translation,
    }));
    if (segments.length === 0) {
      return errorResult(422, 'EXERCISE_NOT_ENOUGH_CONTENT', new ExerciseNotEnoughContentError().message);
    }

    const today = saigonToday();
    const usageRes = await pool.query(
      `SELECT sets_generated FROM exercise_ai_usage WHERE profile_id = $1 AND day = $2::date AND kind = $3`,
      [profileId, today, MIXED_USAGE_KIND]
    );
    const usedToday = (usageRes.rows[0]?.sets_generated as number | undefined) ?? 0;
    const atLimit = usedToday >= EXERCISE_DAILY_LIMIT;

    // Sức chứa ước lượng theo ứng viên luật (order-lines tính
    // theo cửa sổ: có ≥ 4 câu là sinh được, tối đa 2 câu hỏi
    // cho phân bổ). Dạng AI khi chưa hết trần còn có thể sinh
    // từ mọi khe đạt chuẩn kể cả khi luật cạn.
    const counts = ruleCandidateCounts(segments);
    const eligibleCount = segments.filter((s) => isEligibleExerciseSegment(s)).length;
    const aiCapacity = (ruleCount: number): number =>
      atLimit ? ruleCount : Math.max(ruleCount, Math.min(2, eligibleCount));
    const capacity: Record<ExerciseAllKind, number> = {
      'word-order': counts['word-order'],
      'order-lines': segments.length >= 4 ? 2 : 0,
      'fill-blank': aiCapacity(counts['fill-blank']),
      'spot-error': aiCapacity(counts['spot-error']),
    };

    // Phân bổ: nền 1 câu mỗi dạng còn sinh được + câu thứ 5 theo
    // thứ tự ưu tiên (mỗi dạng tối đa 2 để giữ tính trộn).
    const alloc: Record<ExerciseAllKind, number> = {
      'word-order': 0,
      'order-lines': 0,
      'fill-blank': 0,
      'spot-error': 0,
    };
    for (const kind of ALL_EXERCISE_KINDS) {
      if (capacity[kind] >= 1) alloc[kind] = 1;
    }
    let remaining = EXERCISE_MAX_QUESTIONS - ALL_EXERCISE_KINDS.reduce((sum, k) => sum + alloc[k], 0);
    for (const kind of MIXED_PRIORITY) {
      while (remaining > 0 && alloc[kind] < Math.min(2, capacity[kind])) {
        alloc[kind] += 1;
        remaining -= 1;
      }
    }

    const used = new Set<number>();
    const picked: MixedExerciseQuestion[] = [];
    /** Đưa câu vào bộ + đánh dấu mọi chỉ số câu nó chiếm đã dùng. */
    const take = (poolQs: MixedExerciseQuestion[], want: number): number => {
      let got = 0;
      for (const q of poolQs) {
        if (got >= want) break;
        const idxs = sentenceIndicesOf(q);
        if (idxs.some((i) => used.has(i))) continue;
        picked.push(q);
        idxs.forEach((i) => used.add(i));
        got += 1;
      }
      return got;
    };
    const asRule = (qs: RuleQuestion[]): MixedExerciseQuestion[] =>
      qs.map((q) => ({ ...q, source: 'rule' as const }));
    /** Sinh luật TẠI CHỖ cho một dạng với các câu đã dùng bị loại
     *  — sinh cố định từ đầu sẽ cạn giả tạo khi bài ngắn (câu sinh
     *  ra trùng đúng các câu dạng khác đã lấy). */
    const genRule = (kind: ExerciseAllKind, want: number): MixedExerciseQuestion[] => {
      if (want <= 0) return [];
      switch (kind) {
        case 'word-order':
          return asRule(generateRuleWordOrder(segments, want, Math.random, used));
        case 'order-lines':
          return asRule(generateRuleOrderLines(segments, want, Math.random, used));
        case 'fill-blank':
          return asRule(generateRuleFillBlank(segments, want, Math.random, used));
        case 'spot-error':
          return asRule(generateRuleSpotError(segments, want, Math.random, used));
      }
    };

    take(genRule('word-order', alloc['word-order']), alloc['word-order']);
    take(genRule('order-lines', alloc['order-lines']), alloc['order-lines']);

    // Hai dạng AI: sinh + lấy xen kẽ từng dạng (khe của dạng sau
    // loại trừ câu dạng trước đã lấy — hai dạng AI loại trừ nhau);
    // AI trước (nếu còn trần), luật bù phần thiếu của chính dạng.
    const takeAiKind = async (kind: ExerciseAiKind): Promise<void> => {
      let got = 0;
      if (!atLimit && alloc[kind] > 0) {
        const slots = buildMixedSlots(segments, alloc[kind], used);
        if (slots.length > 0) {
          const generated = await generateExerciseQuestions(kind, slots, 1);
          if (generated) {
            got += take(
              generated.questions.map((q) => ({ ...q, source: 'ai' as const })),
              alloc[kind]
            );
          }
        }
      }
      if (got < alloc[kind]) {
        take(genRule(kind, alloc[kind] - got), alloc[kind] - got);
      }
    };
    await takeAiKind('fill-blank');
    await takeAiKind('spot-error');

    // Lấp thiếu: dạng nào cạn sớm thì dạng khác bù bằng LUẬT
    // (không gọi thêm LLM), theo cùng thứ tự ưu tiên, tới khi
    // đủ 5 hoặc cạn mọi dạng.
    for (const kind of MIXED_PRIORITY) {
      if (picked.length >= EXERCISE_MAX_QUESTIONS) break;
      take(genRule(kind, EXERCISE_MAX_QUESTIONS - picked.length), EXERCISE_MAX_QUESTIONS - picked.length);
    }

    if (picked.length < EXERCISE_MIN_QUESTIONS) {
      return errorResult(422, 'EXERCISE_NOT_ENOUGH_CONTENT', new ExerciseNotEnoughContentError().message);
    }

    // Trần ngày: chỉ đếm khi bộ có ít nhất một câu AI thành công.
    const aiCount = picked.filter((q) => q.source === 'ai').length;
    let source: 'ai' | 'limit' | 'unavailable';
    let usedTodayOut = usedToday;
    if (atLimit) {
      source = 'limit';
    } else if (aiCount >= 1) {
      await pool.query(
        `INSERT INTO exercise_ai_usage (profile_id, day, kind, sets_generated, updated_at)
         VALUES ($1, $2::date, $3, 1, now())
         ON CONFLICT (profile_id, day, kind)
         DO UPDATE SET sets_generated = exercise_ai_usage.sets_generated + 1, updated_at = now()`,
        [profileId, today, MIXED_USAGE_KIND]
      );
      usedTodayOut = usedToday + 1;
      source = 'ai';
    } else {
      source = 'unavailable';
    }

    return {
      status: 200,
      body: {
        source,
        dailyLimit: EXERCISE_DAILY_LIMIT,
        usedToday: usedTodayOut,
        questions: shuffleInPlace(picked),
      },
    };
  } catch (err) {
    console.error('[Exercises] generateMixedExerciseSet error:', err);
    return errorResult(500, 'INTERNAL_ERROR', 'Không thể sinh bài tập');
  }
}
