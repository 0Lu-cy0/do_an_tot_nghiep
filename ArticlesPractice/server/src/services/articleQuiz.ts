/**
 * TT-03 — KIỂM TRA CHỦ ĐỘNG BẰNG AI TRÊN CHÍNH BÀI VỪA HỌC
 * (TT03-THIET-KE-TRIEN-KHAI.md mục 2–6).
 *
 * 4 lớp, theo đúng thiết kế:
 *  (1) Chọn khung bằng LUẬT — server dựng tối đa 5 khe (segment
 *      + từ đích + đáp án đúng từ dataset) trước khi gọi AI.
 *  (2) Sinh bằng AI có hợp đồng chặt (prompt quiz-v1) — server
 *      là trọng tài cuối: đáp án đúng của câu nghĩa/cloze do
 *      server chốt từ dataset/câu gốc, không tin correctIndex
 *      của model; sai thì gọi lại 1 lần, hỏng hẳn thì rơi về
 *      bộ cloze cơ học cùng schema (source 'mechanical').
 *  (3) Chấm server theo từng câu — client không bao giờ nhận
 *      đáp án đúng trước khi trả lời (publicQuestion).
 *  (4) Khép vòng ôn — từ đích của câu sai (nếu trong dataset)
 *      chảy vào hàng ôn qua kênh 'quiz' (vocab.enqueueQuizWord).
 *
 * Bất biến: chạy theo sự kiện, đúng 1–2 lời gọi LLM cho mỗi
 * lần sinh bộ câu hỏi, và LỖI LLM KHÔNG BAO GIỜ thành 500 —
 * AI hỏng → bộ cơ học với 200/201 bình thường.
 *
 * Token hoá + stopwords dùng chung module contentWords.ts
 * (TT-04 đã tách) — KHÔNG sao chép tay tập stopwords.
 *
 * Đợt 3 "Sửa cả cụm trước 7/11" (2026-10-27):
 *  - B9b: segment có bản dịch fallback tiếng Anh (trùng nguyên
 *    văn) không được làm câu hỏi "nghĩa"; bài ≤4 câu → 422
 *    QUIZ_NOT_ENOUGH_CONTENT với thông điệp "bài quá ngắn để
 *    tạo quiz" thay vì lỗi câm.
 *  - B11: hết trần 5 bộ AI/ngày KHÔNG còn trả 429
 *    QUIZ_DAILY_LIMIT (hành vi cũ, đã từng kiểm chứng live với
 *    tài khoản exp-quizcap) — thay bằng 200 bộ cơ học kèm cờ
 *    dailyLimitReached để FE gắn nhãn "bộ luyện cơ bản". Trần
 *    chỉ đếm bộ source='ai'.
 */

import { randomUUID as uuidv4 } from 'node:crypto';
import { pool } from '../db';
import { analyzeContentWords, type ContentSurface } from './contentWords';
import { resolveHeadwords } from '../routes/wordchain/dictionary';
import { saigonToday } from './vocabSessions';
import { enqueueQuizWord } from './vocab';
import { chatModel, createChatClient, llmProvider, type ChatClient } from '../pipeline/llm';
import {
  buildQuizRetryNote,
  buildQuizUserPrompt,
  PROMPT_VERSION,
  QUIZ_SYSTEM_PROMPT,
  type QuizSlotPrompt,
} from './articleQuizPrompt';

// ─── Hằng số vận hành (§4.5) ───────────────────────────────────

/** Ngân sách token cho RIÊNG lời gọi sinh quiz (căn cứ đo TT-02:
 *  đầu ra 5 câu ≈ 900–1.500 token văn bản + reasoning Groq
 *  ~1.200 token; trần 3000 của chẩn đoán đã từng hụt — 4000 cho
 *  dư địa cả hai thành phần trên cả hai provider). */
export const QUIZ_MAX_TOKENS = 4000;
/** Trần sinh bộ mới mỗi ngày/user (làm lại bộ cũ không tính). */
export const QUIZ_DAILY_LIMIT = 5;
export const QUIZ_MAX_QUESTIONS = 5;
export const QUIZ_MIN_QUESTIONS = 3;

// ─── Hình dạng dữ liệu ─────────────────────────────────────────

export type QuizQuestionType = 'meaning' | 'cloze' | 'truefalse';

/** Một câu hỏi như LƯU trong DB (đầy đủ đáp án — chỉ server đọc). */
export interface QuizQuestion {
  type: QuizQuestionType;
  segmentIndex: number;
  segmentText: string;
  translation: string;
  /** Từ đích — null với câu đúng/sai. Câu nghĩa: headword; câu
   *  cloze: dạng bề mặt trong câu gốc. */
  focusWord: string | null;
  stem: string;
  options: string[];
  correctIndex: number;
  explanation: string;
}

/** Một khe đã dựng bằng luật (§3) — đầu vào của prompt/validate. */
export interface QuizSlot {
  slot: number;
  type: QuizQuestionType;
  segmentIndex: number;
  segmentText: string;
  translation: string;
  /** Từ đích (headword với nghĩa, dạng bề mặt với cloze, null với đúng/sai). */
  focusWord: string | null;
  /** Gloss Việt đúng — chỉ khe nghĩa, server chốt đáp án từ đây. */
  correctMeaning?: string;
}

/** Segment thô như đọc từ DB (đã sắp theo sort_order). */
export interface QuizSegmentInput {
  text: string;
  translation: string | null;
}

/** Dữ kiện từ điển của một headword (lấy từ word_definitions). */
export interface QuizWordDef {
  cefrLevel: string | null;
  cefrSuggested: boolean;
  /** Gloss Việt đầu tiên trong definitions — null khi không có. */
  gloss: string | null;
}

export interface QuizSlotInputs {
  segments: QuizSegmentInput[];
  /** Headword user vừa gõ sai trong attempt gần nhất của bài (hạng 1). */
  wrongHeadwords: Set<string>;
  /** Headword user đã tra trong bài này (hạng 2). */
  lookedUpWords: Set<string>;
  /** Dữ kiện từ điển theo headword. */
  defs: Map<string, QuizWordDef>;
  /** Ánh xạ dạng bề mặt → headword (null = ngoài dataset). */
  headwordBySurface: Map<string, string | null>;
}

export interface VocabServiceResult {
  status: number;
  body: any;
}

/**
 * Lý do liên quan tới việc đưa từ vào hàng ôn trong response chấm
 * câu (cộng thêm, không phá hợp đồng cũ — `enqueued` giữ nguyên).
 * Chỉ có ý nghĩa khi correct = false (FE chỉ hiện dòng ôn cho câu
 * sai): câu đúng không đánh giá enqueue nên nhận giá trị mặc định
 * 'no_focus_word'; FE không được suy ra trạng thái ôn từ giá trị
 * này khi correct = true.
 *  - 'enqueued': từ đã vào hàng ôn.
 *  - 'out_of_dataset': từ đích ngoài dataset (mục 6.3) — FE hiện
 *    "từ này chưa có trong từ điển nên chưa đưa vào hàng ôn được".
 *  - 'mastered': từ đã thuộc (mục 6.2) — bỏ qua hoàn toàn.
 *  - 'no_focus_word': câu không có từ đích (đúng/sai) hoặc câu đúng.
 */
export type QuizEnqueueReason = 'enqueued' | 'out_of_dataset' | 'mastered' | 'no_focus_word';

function errorResult(status: number, code: string, message: string): VocabServiceResult {
  return { status, body: { error: { code, message } } };
}

/** Lỗi nghiệp vụ "bài không đủ nội dung để dựng quiz" → 422.
 *  Thông điệp là hợp đồng hiển thị phía FE (B9b, Đợt 3 mục 3.3):
 *  nói thẳng "bài quá ngắn để tạo quiz" thay vì lỗi câm/500. */
export class QuizNotEnoughContentError extends Error {
  constructor() {
    super('Bài quá ngắn để tạo quiz — hãy chọn một bài dài hơn để có đủ câu hỏi');
  }
}

// ─── Tiện ích thuần ─────────────────────────────────────────────

export function wordCountOf(text: string): number {
  return String(text ?? '').split(/\s+/).filter(Boolean).length;
}

/** Segment đạt chuẩn §3.1: 6–40 từ và có translation không rỗng. */
export function isEligibleSegment(seg: QuizSegmentInput): boolean {
  return wordCountOf(seg.text) >= 6 && wordCountOf(seg.text) <= 40 && (seg.translation ?? '').trim().length > 0;
}

/**
 * Chuẩn hoá nhận diện bản dịch fallback (hợp đồng B9, Đợt 3 mục
 * 3.3 — cùng luật với articleExport): trim + thường hoá + gộp
 * khoảng trắng. KHÔNG bỏ dấu câu để tránh nuốt câu dịch đúng.
 */
export function normalizeTranslationCompare(value: string): string {
  return String(value ?? '').trim().toLowerCase().replace(/\s+/g, ' ');
}

/**
 * true khi segment có bản dịch THẬT: không rỗng và không trùng
 * nguyên văn tiếng Anh sau chuẩn hoá (translator fallback chép
 * nguyên câu gốc). Segment fallback vẫn đạt chuẩn cho cloze/
 * đúng-sai, nhưng TUYỆT ĐỐI không được làm câu hỏi "nghĩa" (B9b).
 */
export function hasRealTranslation(seg: QuizSegmentInput): boolean {
  const vi = normalizeTranslationCompare(seg.translation ?? '');
  if (!vi) return false;
  return vi !== normalizeTranslationCompare(seg.text);
}

/** Chuẩn hoá nhẹ để so sánh option (§4.6): trim/lowercase/gộp
 *  khoảng trắng/bỏ dấu câu cuối. */
export function normalizeOption(value: string): string {
  return String(value ?? '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .replace(/[.!?;:,]+$/g, '');
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Dựng stem cloze phía server: thay ĐÚNG MỘT lần xuất hiện đầu
 * tiên của từ đích trong câu gốc bằng '___', giữ nguyên dấu câu
 * quanh từ (vd 'simmer,' → '___,'). Luôn đúng theo cấu trúc —
 * model không bao giờ được sửa câu gốc.
 */
export function buildClozeStem(text: string, surface: string): string {
  const re = new RegExp(`\\b${escapeRegExp(surface)}\\b`, 'i');
  return String(text ?? '').replace(re, '___');
}

/** Xáo trộn options phía server, trả correctIndex mới (§4.6). */
export function shuffleOptions(options: string[], correctIndex: number): { options: string[]; correctIndex: number } {
  const order = options.map((_, i) => i);
  for (let i = order.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [order[i], order[j]] = [order[j], order[i]];
  }
  return { options: order.map((i) => options[i]), correctIndex: order.indexOf(correctIndex) };
}

function cefrRank(level: string | null): number {
  const order = ['A1', 'A2', 'B1', 'B2', 'C1', 'C2'];
  const idx = level ? order.indexOf(level) : -1;
  return idx >= 0 ? idx + 1 : 0;
}

/** Hạng ứng viên §3.2 (nhỏ thắng): 1 gõ sai → 2 đã tra → 3 cấp
 *  chuẩn ≥ B2 → 4 cấp gợi ý ≥ B2 → 5 ngoài dataset → 6 còn lại
 *  (trong dataset nhưng cấp thấp/không cấp — chỉ lấp cloze). */
export function rankCandidate(
  headword: string | null,
  def: QuizWordDef | undefined,
  inputs: Pick<QuizSlotInputs, 'wrongHeadwords' | 'lookedUpWords'>
): number {
  if (headword && inputs.wrongHeadwords.has(headword)) return 1;
  if (headword && inputs.lookedUpWords.has(headword)) return 2;
  if (headword && def && def.cefrLevel && cefrRank(def.cefrLevel) >= 4 && !def.cefrSuggested) return 3;
  if (headword && def && def.cefrLevel && cefrRank(def.cefrLevel) >= 4 && def.cefrSuggested) return 4;
  if (!headword) return 5;
  return 6;
}

interface SegmentCandidates {
  segmentIndex: number;
  text: string;
  translation: string;
  /** Ứng viên theo thứ tự xuất hiện trong segment. */
  candidates: Array<{
    surface: string;
    headword: string | null;
    def: QuizWordDef | undefined;
    rank: number;
  }>;
}

function segmentCandidates(seg: QuizSegmentInput, segmentIndex: number, inputs: QuizSlotInputs): SegmentCandidates {
  const surfaces = analyzeContentWords([seg.text]).surfaces.filter((s) => s.surface.length >= 4);
  const candidates = surfaces.map((s: ContentSurface) => {
    const headword = inputs.headwordBySurface.get(s.surface) ?? null;
    const def = headword ? inputs.defs.get(headword) : undefined;
    return { surface: s.surface, headword, def, rank: rankCandidate(headword, def, inputs) };
  });
  return { segmentIndex, text: seg.text, translation: (seg.translation ?? '').trim(), candidates };
}

// ─── Chọn khe bằng luật (§3) ───────────────────────────────────

/**
 * Dựng tối đa 5 khe: 2 nghĩa + 2 cloze + 1 đúng/sai; thiếu nghĩa
 * dồn sang cloze (tối đa 4 cloze + 1 đúng/sai khi nghĩa = 0).
 * Trả mảng rỗng khi không dựng được khe nào — nơi gọi quyết
 * định đi đường cơ học hay 422 theo §3.3.
 */
export function buildSlots(inputs: QuizSlotInputs): QuizSlot[] {
  const all = inputs.segments.map((seg, i) => ({ seg, i }));
  const eligible = all.filter(({ seg }) => isEligibleSegment(seg));
  if (eligible.length === 0) return [];

  const perSegment = eligible.map(({ seg, i }) => segmentCandidates(seg, i, inputs));

  // Ứng viên nghĩa tốt nhất mỗi segment: hạng 1–3 + có gloss.
  // B9b: segment có bản dịch fallback tiếng Anh (trùng nguyên
  // văn) bị loại khỏi dạng "nghĩa" — câu hỏi nghĩa dựa trên một
  // "bản dịch" không phải tiếng Việt là câu hỏi sai bản chất.
  const meaningBest = perSegment
    .filter((p) => hasRealTranslation({ text: p.text, translation: p.translation }))
    .map((p) => {
      const best = p.candidates
        .filter((c) => c.rank <= 3 && c.headword && c.def?.gloss)
        .sort((a, b) => a.rank - b.rank || p.candidates.indexOf(a) - p.candidates.indexOf(b))[0];
      return best ? { ...p, best } : null;
    })
    .filter((x): x is NonNullable<typeof x> => x !== null)
    .sort((a, b) => a.best.rank - b.best.rank || a.segmentIndex - b.segmentIndex);

  const usedSegments = new Set<number>();
  const usedKeys = new Set<string>();
  const slots: QuizSlot[] = [];
  let slotNo = 0;

  // 2 khe nghĩa.
  for (const p of meaningBest) {
    if (slots.filter((s) => s.type === 'meaning').length >= 2) break;
    const key = p.best.headword!;
    if (usedKeys.has(key)) continue;
    usedKeys.add(key);
    usedSegments.add(p.segmentIndex);
    slots.push({
      slot: slotNo++,
      type: 'meaning',
      segmentIndex: p.segmentIndex,
      segmentText: p.text,
      translation: p.translation,
      focusWord: key,
      correctMeaning: p.best.def!.gloss!,
    });
  }
  const meaningCount = slots.length;

  // 1 khe đúng/sai — CHỌN TRƯỚC cloze để giữ chỗ: segment 10–40
  // từ, chưa dùng cho nghĩa, ở phần giữa bài (bỏ đầu/cuối khi
  // còn đủ ứng viên, rồi lấy segment ở giữa).
  const tfPool = perSegment.filter(
    (p) => !usedSegments.has(p.segmentIndex) && wordCountOf(p.text) >= 10 && wordCountOf(p.text) <= 40
  );
  let tfSegment: SegmentCandidates | null = null;
  if (tfPool.length > 0) {
    const middle = tfPool.length > 2 ? tfPool.slice(1, -1) : tfPool;
    tfSegment = middle[Math.floor(middle.length / 2)];
  }

  // Cloze: lấp phần còn lại tới tối đa 5 câu.
  const clozeBudget = QUIZ_MAX_QUESTIONS - meaningCount - (tfSegment ? 1 : 0);
  const clozePool = perSegment
    .filter((p) => !usedSegments.has(p.segmentIndex) && tfSegment?.segmentIndex !== p.segmentIndex)
    .map((p) => {
      const best = [...p.candidates].sort((a, b) => a.rank - b.rank || p.candidates.indexOf(a) - p.candidates.indexOf(b))[0];
      return best ? { ...p, best } : null;
    })
    .filter((x): x is NonNullable<typeof x> => x !== null)
    .sort((a, b) => a.best.rank - b.best.rank || a.segmentIndex - b.segmentIndex);
  for (const p of clozePool) {
    if (slots.filter((s) => s.type === 'cloze').length >= clozeBudget) break;
    const key = p.best.headword ?? `surface:${p.best.surface}`;
    if (usedKeys.has(key)) continue;
    usedKeys.add(key);
    usedSegments.add(p.segmentIndex);
    slots.push({
      slot: slotNo++,
      type: 'cloze',
      segmentIndex: p.segmentIndex,
      segmentText: p.text,
      translation: p.translation,
      focusWord: p.best.surface,
    });
  }

  if (tfSegment) {
    slots.push({
      slot: slotNo++,
      type: 'truefalse',
      segmentIndex: tfSegment.segmentIndex,
      segmentText: tfSegment.text,
      translation: tfSegment.translation,
      focusWord: null,
    });
  }
  return slots;
}

// ─── Bộ cloze cơ học (§4.7, DX-08) ─────────────────────────────

/**
 * Dựng 5 câu cloze thuần luật, dàn đều theo vị trí để phủ cả
 * bài. Trả null khi không đủ: < 5 segment đạt chuẩn, < 5 từ nội
 * dung toàn bài, hoặc không đủ đáp án nhiễu — nơi gọi chuyển
 * thành 422 QUIZ_NOT_ENOUGH_CONTENT.
 */
export function buildMechanicalQuestions(
  inputs: QuizSlotInputs,
  fallbackByLevel: Map<string, string[]>
): QuizQuestion[] | null {
  const eligible = inputs.segments
    .map((seg, i) => ({ seg, i }))
    .filter(({ seg }) => isEligibleSegment(seg));
  if (eligible.length < 5) return null;
  const perSegment = eligible.map(({ seg, i }) => segmentCandidates(seg, i, inputs));
  const totalContent = perSegment.reduce((sum, p) => sum + p.candidates.length, 0);
  if (totalContent < 5) return null;

  // Chọn dàn đều: bước nhảy trên danh sách ứng viên, rồi lấp
  // thêm từ các segment còn lại nếu segment được chọn không có
  // từ đích — không dồn đầu bài.
  const picked: SegmentCandidates[] = [];
  const seen = new Set<number>();
  for (let k = 0; k < QUIZ_MAX_QUESTIONS; k++) {
    const idx = Math.floor((k * perSegment.length) / QUIZ_MAX_QUESTIONS);
    const cand = perSegment[idx];
    if (cand && !seen.has(cand.segmentIndex) && cand.candidates.length > 0) {
      picked.push(cand);
      seen.add(cand.segmentIndex);
    }
  }
  for (const p of perSegment) {
    if (picked.length >= QUIZ_MAX_QUESTIONS) break;
    if (!seen.has(p.segmentIndex) && p.candidates.length > 0) {
      picked.push(p);
      seen.add(p.segmentIndex);
    }
  }
  if (picked.length < QUIZ_MAX_QUESTIONS) return null;

  const articleSurfaces = [...new Set(perSegment.flatMap((p) => p.candidates.map((c) => c.surface)))];
  const questions: QuizQuestion[] = [];
  for (const p of picked) {
    const best = [...p.candidates].sort((a, b) => a.rank - b.rank || p.candidates.indexOf(a) - p.candidates.indexOf(b))[0];
    const target = best.surface;
    const pool = articleSurfaces
      .filter((s) => s !== target)
      .sort((a, b) => Math.abs(a.length - target.length) - Math.abs(b.length - target.length) || (a < b ? -1 : 1));
    const distractors: string[] = [];
    for (const d of pool) {
      if (distractors.length >= 3) break;
      if (!distractors.includes(d)) distractors.push(d);
    }
    if (distractors.length < 3) {
      const level = best.headword ? inputs.defs.get(best.headword)?.cefrLevel ?? null : null;
      const fallback: string[] = [
        ...(level ? fallbackByLevel.get(level) ?? [] : []),
        ...[...fallbackByLevel.values()].flat(),
      ];
      for (const d of fallback) {
        if (distractors.length >= 3) break;
        const w = String(d).trim().toLowerCase();
        if (w && w !== target && !w.includes(' ') && !distractors.includes(w)) distractors.push(w);
      }
    }
    if (distractors.length < 3) return null;
    const shuffled = shuffleOptions([target, ...distractors], 0);
    questions.push({
      type: 'cloze',
      segmentIndex: p.segmentIndex,
      segmentText: p.text,
      translation: p.translation,
      focusWord: target,
      stem: buildClozeStem(p.text, target),
      options: shuffled.options,
      correctIndex: shuffled.correctIndex,
      explanation: `Câu gốc: ${p.text} — ${p.translation}`,
    });
  }
  return questions;
}

// ─── Parse + validate AI (§4.6) ────────────────────────────────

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

function defaultExplanation(q: QuizSlot, correctText: string): string {
  if (q.type === 'truefalse') return `Xem lại câu gốc: ${q.segmentText} — ${q.translation}`;
  return `Đáp án đúng: ${correctText} — xem lại câu gốc: ${q.segmentText} (${q.translation})`;
}

function contentTokens(text: string): Set<string> {
  return new Set(analyzeContentWords([text]).surfaces.map((s) => s.surface));
}

/**
 * Validate từng câu theo khe. Server chốt correctIndex cho
 * nghĩa/cloze từ gloss/từ đích (BỎ QUA correctIndex của model);
 * cloze stem do server tự dựng; options xáo trộn phía server
 * (trừ đúng/sai). Khe rớt → ghi vào dropped (để gọi lại nhắc
 * lỗi); bộ còn ≥ 3 câu mới hợp lệ ở tầng gọi.
 */
export function validateAiQuestions(
  slots: QuizSlot[],
  rawQuestions: unknown
): { questions: QuizQuestion[]; dropped: string[] } {
  const dropped: string[] = [];
  if (!Array.isArray(rawQuestions)) {
    return { questions: [], dropped: ['reply questions was not an array'] };
  }
  const bySlot = new Map<number, any>();
  for (const q of rawQuestions) {
    if (q && typeof q === 'object' && Number.isInteger((q as any).slot)) {
      const s = (q as any).slot as number;
      if (s >= 0 && s < slots.length && !bySlot.has(s)) bySlot.set(s, q);
    }
  }

  const questions: QuizQuestion[] = [];
  for (const slot of slots) {
    const raw = bySlot.get(slot.slot);
    if (!raw) {
      dropped.push(`slot ${slot.slot} missing`);
      continue;
    }
    const stemRaw = typeof raw.stem === 'string' ? raw.stem.trim() : '';
    const explanationRaw = typeof raw.explanation === 'string' ? raw.explanation.trim() : '';
    const optionsRaw = Array.isArray(raw.options) ? raw.options : null;

    if (slot.type === 'meaning') {
      const correct = slot.correctMeaning!;
      if (!optionsRaw || optionsRaw.length !== 4 || optionsRaw.some((o: unknown) => typeof o !== 'string' || !String(o).trim())) {
        dropped.push(`slot ${slot.slot} meaning options must be 4 non-empty strings`);
        continue;
      }
      const options = (optionsRaw as string[]).map((o) => String(o));
      const normalized = options.map(normalizeOption);
      const correctPositions = normalized.map((n, i) => (n === normalizeOption(correct) ? i : -1)).filter((i) => i >= 0);
      if (correctPositions.length !== 1) {
        dropped.push(`slot ${slot.slot} meaning options must contain the correct meaning verbatim exactly once`);
        continue;
      }
      if (new Set(normalized).size !== 4) {
        dropped.push(`slot ${slot.slot} meaning options must be distinct`);
        continue;
      }
      if (!stemRaw) {
        dropped.push(`slot ${slot.slot} meaning stem is empty`);
        continue;
      }
      const trimmedOptions = options.map((o, i) => (i === correctPositions[0] ? o : o.slice(0, 120)));
      const shuffled = shuffleOptions(trimmedOptions, correctPositions[0]);
      questions.push({
        type: 'meaning',
        segmentIndex: slot.segmentIndex,
        segmentText: slot.segmentText,
        translation: slot.translation,
        focusWord: slot.focusWord,
        stem: stemRaw.slice(0, 300),
        options: shuffled.options,
        correctIndex: shuffled.correctIndex,
        explanation: explanationRaw ? explanationRaw.slice(0, 240) : defaultExplanation(slot, correct),
      });
    } else if (slot.type === 'cloze') {
      const target = slot.focusWord!;
      if (!optionsRaw || optionsRaw.length !== 4 || optionsRaw.some((o: unknown) => typeof o !== 'string' || !String(o).trim())) {
        dropped.push(`slot ${slot.slot} cloze options must be 4 non-empty strings`);
        continue;
      }
      const options = (optionsRaw as string[]).map((o) => String(o).trim());
      const normalized = options.map((o) => o.toLowerCase());
      const targetPositions = normalized.map((n, i) => (n === target.toLowerCase() ? i : -1)).filter((i) => i >= 0);
      if (targetPositions.length !== 1) {
        dropped.push(`slot ${slot.slot} cloze options must contain the target word verbatim exactly once`);
        continue;
      }
      if (new Set(normalized).size !== 4) {
        dropped.push(`slot ${slot.slot} cloze options must be distinct`);
        continue;
      }
      if (options.some((o, i) => i !== targetPositions[0] && (o.includes(' ') || o.length > 32))) {
        dropped.push(`slot ${slot.slot} cloze distractors must be single words of at most 32 characters`);
        continue;
      }
      const shuffled = shuffleOptions(options, targetPositions[0]);
      questions.push({
        type: 'cloze',
        segmentIndex: slot.segmentIndex,
        segmentText: slot.segmentText,
        translation: slot.translation,
        focusWord: target,
        stem: buildClozeStem(slot.segmentText, target),
        options: shuffled.options,
        correctIndex: shuffled.correctIndex,
        explanation: explanationRaw ? explanationRaw.slice(0, 240) : defaultExplanation(slot, target),
      });
    } else {
      // truefalse — dạng duy nhất đáp án không kiểm chứng cơ học
      // được (giới hạn R1): chỉ bắt cặp options + hàng rào chồng
      // lấp token chống statement lạc đề hoàn toàn.
      if (!optionsRaw || optionsRaw.length !== 2) {
        dropped.push(`slot ${slot.slot} truefalse options must be exactly ["True", "False"]`);
        continue;
      }
      const normalized = (optionsRaw as unknown[]).map((o) => normalizeOption(String(o ?? '')));
      if (!(normalized.includes('true') && normalized.includes('false'))) {
        dropped.push(`slot ${slot.slot} truefalse options must be exactly ["True", "False"]`);
        continue;
      }
      if (!Number.isInteger(raw.correctIndex) || raw.correctIndex < 0 || raw.correctIndex > 1) {
        dropped.push(`slot ${slot.slot} truefalse correctIndex must be 0 or 1`);
        continue;
      }
      if (!stemRaw) {
        dropped.push(`slot ${slot.slot} truefalse statement is empty`);
        continue;
      }
      const statement = stemRaw.slice(0, 240);
      const overlap = [...contentTokens(statement)].filter((t) => contentTokens(slot.segmentText).has(t));
      if (overlap.length < 2) {
        dropped.push(`slot ${slot.slot} truefalse statement shares too few content tokens with its segment`);
        continue;
      }
      const modelSaysTrue = normalized[raw.correctIndex] === 'true';
      questions.push({
        type: 'truefalse',
        segmentIndex: slot.segmentIndex,
        segmentText: slot.segmentText,
        translation: slot.translation,
        focusWord: null,
        stem: statement,
        options: ['True', 'False'],
        correctIndex: modelSaysTrue ? 0 : 1,
        explanation: explanationRaw ? explanationRaw.slice(0, 240) : defaultExplanation(slot, modelSaysTrue ? 'True' : 'False'),
      });
    }
  }
  return { questions, dropped };
}

// ─── Đường AI (§4.2–4.3) ──────────────────────────────────────

type QuizClientFactory = (opts: { timeout: number; maxRetries: number; purpose: 'quiz' }) => ChatClient;

let quizClientFactory: QuizClientFactory | null = null;

/** Chỉ dùng cho test: thay nhà máy tạo client quiz (null = dùng createChatClient thật). */
export function _setQuizChatClientFactory(factory: QuizClientFactory | null): void {
  quizClientFactory = factory;
}

function createQuizClient(): ChatClient {
  const opts = { timeout: 30_000, maxRetries: 1, purpose: 'quiz' as const };
  return quizClientFactory ? quizClientFactory(opts) : createChatClient(opts);
}

export interface GeneratedQuiz {
  source: 'ai' | 'mechanical';
  provider: string | null;
  model: string | null;
  promptVersion: string | null;
  llmCalls: number;
  questions: QuizQuestion[];
}

/**
 * Sinh bộ câu hỏi: AI trước (tối đa 2 lời gọi — gốc + 1 gọi lại
 * có nhắc lỗi), hỏng hẳn → bộ cơ học do nơi gọi dựng sẵn qua
 * buildMechanical. Ném QuizNotEnoughContentError khi cả AI lẫn
 * cơ học đều không đủ (nơi gọi chuyển thành 422).
 */
export async function generateQuizQuestions(
  slots: QuizSlot[],
  buildMechanical: () => QuizQuestion[] | null | Promise<QuizQuestion[] | null>
): Promise<GeneratedQuiz> {
  let llmCalls = 0;
  let client: ChatClient | null = null;
  try {
    client = createQuizClient();
  } catch (err) {
    console.error('[Quiz] createChatClient failed, falling back to mechanical:', err);
  }

  if (client && slots.length >= QUIZ_MIN_QUESTIONS) {
    const slotPrompts: QuizSlotPrompt[] = slots.map((s) => ({
      slot: s.slot,
      type: s.type,
      sentence: s.segmentText,
      translation: s.translation,
      targetWord: s.focusWord,
      ...(s.correctMeaning ? { correctMeaning: s.correctMeaning } : {}),
    }));
    const userPrompt = buildQuizUserPrompt(slotPrompts);
    let lastDropped: string[] = [];
    for (let attempt = 0; attempt < 2; attempt++) {
      const systemPrompt = attempt === 0 ? QUIZ_SYSTEM_PROMPT : `${QUIZ_SYSTEM_PROMPT}\n\n${buildQuizRetryNote(lastDropped)}`;
      try {
        llmCalls += 1;
        const completion: any = await client.chat.completions.create({
          model: chatModel(),
          messages: [
            { role: 'system', content: systemPrompt },
            { role: 'user', content: userPrompt },
          ],
          temperature: 0.3,
          max_tokens: QUIZ_MAX_TOKENS,
        });
        const content = completion?.choices?.[0]?.message?.content;
        if (typeof content !== 'string' || !content.trim()) {
          lastDropped = ['reply was empty'];
          continue;
        }
        const parsed = parseAiJson(content);
        if ('error' in parsed) {
          lastDropped = [parsed.error];
          continue;
        }
        const rawQuestions = (parsed.value as any)?.questions;
        const validated = validateAiQuestions(slots, rawQuestions);
        lastDropped = validated.dropped;
        if (validated.questions.length === slots.length) {
          return {
            source: 'ai',
            provider: llmProvider(),
            model: chatModel(),
            promptVersion: PROMPT_VERSION,
            llmCalls,
            questions: validated.questions,
          };
        }
        if (attempt === 1 && validated.questions.length >= QUIZ_MIN_QUESTIONS) {
          return {
            source: 'ai',
            provider: llmProvider(),
            model: chatModel(),
            promptVersion: PROMPT_VERSION,
            llmCalls,
            questions: validated.questions,
          };
        }
        // attempt 0 chưa đủ → gọi lại 1 lần có nhắc lỗi.
      } catch (err) {
        console.error('[Quiz] LLM call failed:', err);
        lastDropped = ['LLM call failed'];
      }
    }
  }

  const mechanical = await buildMechanical();
  if (mechanical) {
    return { source: 'mechanical', provider: null, model: null, promptVersion: null, llmCalls, questions: mechanical };
  }
  throw new QuizNotEnoughContentError();
}

// ─── Dạng công khai (§5.1) ─────────────────────────────────────

/** Câu như client được thấy: câu chưa trả lời TUYỆT ĐỐI không
 *  chứa correctIndex/explanation. */
export function publicQuestion(q: QuizQuestion, answeredChoice: number | null): Record<string, unknown> {
  const base: Record<string, unknown> = {
    type: q.type,
    segmentIndex: q.segmentIndex,
    segmentText: q.segmentText,
    translation: q.translation,
    focusWord: q.focusWord,
    stem: q.stem,
    options: q.options,
  };
  if (answeredChoice !== null && answeredChoice !== undefined) {
    base.yourChoice = answeredChoice;
    base.correctIndex = q.correctIndex;
    base.explanation = q.explanation;
    base.correct = answeredChoice === q.correctIndex;
  }
  return base;
}

export interface QuizRow {
  id: string;
  profile_id: string;
  article_id: string;
  attempt_id: string | null;
  source: string;
  provider: string | null;
  model: string | null;
  prompt_version: string | null;
  llm_calls: number;
  questions: QuizQuestion[];
  answers: Record<string, number>;
  status: string;
  score: number | null;
  wrong_words: string[];
  created_at: string;
  completed_at: string | null;
}

export function publicQuiz(row: QuizRow): Record<string, unknown> {
  const questions = row.questions.map((q, i) => {
    const key = String(i);
    const answered = Object.prototype.hasOwnProperty.call(row.answers ?? {}, key) ? (row.answers as any)[key] : null;
    return { questionIndex: i, ...publicQuestion(q, typeof answered === 'number' ? answered : null) };
  });
  return {
    id: row.id,
    articleId: row.article_id,
    source: row.source,
    promptVersion: row.prompt_version,
    status: row.status,
    score: row.score,
    totalQuestions: row.questions.length,
    answeredCount: Object.keys(row.answers ?? {}).length,
    wrongWords: row.wrong_words ?? [],
    questions,
    createdAt: row.created_at,
    completedAt: row.completed_at,
  };
}

// ─── Nạp dữ kiện chọn khe từ DB ────────────────────────────────

async function loadQuizInputs(profileId: string, articleId: string): Promise<QuizSlotInputs & { attemptId: string | null }> {
  const segRes = await pool.query(
    `SELECT text, translation FROM segments WHERE article_id = $1 ORDER BY sort_order ASC`,
    [articleId]
  );
  const segments: QuizSegmentInput[] = segRes.rows.map((r: any) => ({ text: r.text, translation: r.translation }));

  const attemptRes = await pool.query(
    `SELECT id FROM article_attempts WHERE profile_id = $1 AND article_id = $2 ORDER BY created_at DESC LIMIT 1`,
    [profileId, articleId]
  );
  const attemptId = attemptRes.rows.length > 0 ? (attemptRes.rows[0].id as string) : null;

  const wrongHeadwords = new Set<string>();
  if (attemptId) {
    const errRes = await pool.query(
      `SELECT headword FROM attempt_word_errors WHERE attempt_id = $1 AND headword IS NOT NULL`,
      [attemptId]
    );
    for (const r of errRes.rows) wrongHeadwords.add(r.headword as string);
  }
  const lookRes = await pool.query(
    `SELECT DISTINCT word FROM vocab_lookup_events WHERE profile_id = $1 AND article_id = $2`,
    [profileId, articleId]
  );
  const lookedUpWords = new Set<string>(lookRes.rows.map((r: any) => r.word as string));

  // Resolve mọi dạng bề mặt của segment đạt chuẩn về headword
  // theo lô (khuôn resolveHeadwords của TT-02 đợt 1).
  const eligibleSurfaces = new Map<string, string[]>();
  for (const seg of segments) {
    if (!isEligibleSegment(seg)) continue;
    for (const s of analyzeContentWords([seg.text]).surfaces) {
      if (s.surface.length >= 4 && !eligibleSurfaces.has(s.surface)) eligibleSurfaces.set(s.surface, s.candidates);
    }
  }
  const allCandidates = [...new Set([...eligibleSurfaces.values()].flat())];
  const resolved = allCandidates.length > 0 ? await resolveHeadwords(allCandidates) : new Map<string, string | null>();
  const headwordBySurface = new Map<string, string | null>();
  for (const [surface, candidates] of eligibleSurfaces) {
    let headword: string | null = null;
    for (const c of candidates) {
      const h = resolved.get(c) ?? null;
      if (h) {
        headword = h;
        break;
      }
    }
    headwordBySurface.set(surface, headword);
  }

  const headwords = [...new Set([...headwordBySurface.values()].filter((h): h is string => h !== null))];
  const defs = new Map<string, QuizWordDef>();
  if (headwords.length > 0) {
    const defRes = await pool.query(
      `SELECT word, cefr_level, cefr_suggested, definitions FROM word_definitions WHERE word = ANY($1::text[])`,
      [headwords]
    );
    for (const r of defRes.rows) {
      const list = Array.isArray(r.definitions) ? r.definitions : [];
      const first = list.find((d: any) => d && typeof d.meaning_vi === 'string' && d.meaning_vi.trim().length > 0);
      defs.set(r.word as string, {
        cefrLevel: (r.cefr_level as string | null) ?? null,
        cefrSuggested: r.cefr_suggested === true,
        gloss: first ? String(first.meaning_vi).trim() : null,
      });
    }
  }
  return { segments, wrongHeadwords, lookedUpWords, defs, headwordBySurface, attemptId };
}

async function loadFallbackByLevel(inputs: QuizSlotInputs): Promise<Map<string, string[]>> {
  const levels = [...new Set([...inputs.defs.values()].map((d) => d.cefrLevel).filter((l): l is string => l !== null))];
  const byLevel = new Map<string, string[]>();
  if (levels.length === 0) return byLevel;
  const res = await pool.query(
    `SELECT word, cefr_level FROM word_definitions WHERE cefr_level = ANY($1::text[]) ORDER BY word ASC LIMIT 200`,
    [levels]
  );
  for (const r of res.rows) {
    const arr = byLevel.get(r.cefr_level as string) ?? [];
    arr.push(r.word as string);
    byLevel.set(r.cefr_level as string, arr);
  }
  return byLevel;
}

// ─── Endpoints (service — route chỉ chép status/body) ─────────

async function findQuizRow(profileId: string, articleId: string, status: string | null): Promise<QuizRow | null> {
  const res = await pool.query(
    `SELECT id, profile_id, article_id, attempt_id, source, provider, model, prompt_version, llm_calls, questions, answers, status, score, wrong_words, created_at, completed_at
       FROM article_quizzes WHERE profile_id = $1 AND article_id = $2 ${status ? `AND status = $3` : ''}
      ORDER BY created_at DESC LIMIT 1`,
    status ? [profileId, articleId, status] : [profileId, articleId]
  );
  if (res.rows.length === 0) return null;
  const r = res.rows[0];
  return {
    ...r,
    questions: typeof r.questions === 'string' ? JSON.parse(r.questions) : r.questions,
    answers: typeof r.answers === 'string' ? JSON.parse(r.answers) : r.answers ?? {},
    wrong_words: typeof r.wrong_words === 'string' ? JSON.parse(r.wrong_words) : r.wrong_words ?? [],
  };
}

/** GET /api/practice/:articleId/quiz — không gọi LLM. */
export async function getQuiz(profileId: string, articleId: string): Promise<VocabServiceResult> {
  try {
    const row = (await findQuizRow(profileId, articleId, 'active')) ?? (await findQuizRow(profileId, articleId, 'completed'));
    if (!row) return { status: 200, body: { quiz: null } };
    return { status: 200, body: { quiz: publicQuiz(row) } };
  } catch (err) {
    console.error('[Quiz] getQuiz error:', err);
    return errorResult(500, 'INTERNAL_ERROR', 'Không thể lấy bài kiểm tra');
  }
}

/** POST /api/practice/:articleId/quiz — sinh (hoặc trả cache). */
export async function generateQuiz(profileId: string, articleId: string, force: boolean): Promise<VocabServiceResult> {
  try {
    const active = await findQuizRow(profileId, articleId, 'active');
    if (active && !force) {
      return { status: 200, body: { cached: true, quiz: publicQuiz(active) } };
    }
    if (active && force) {
      await pool.query(
        `UPDATE article_quizzes SET status = 'completed', completed_at = now() WHERE id = $1`,
        [active.id]
      );
    }
    // Trần sinh AI: đếm CHỈ các dòng source='ai' theo ngày
    // Asia/Saigon (B11, Đợt 3 mục 3.4); làm lại bộ cũ
    // (cache/restart) không tính, bộ cơ học không tính vào trần.
    const today = saigonToday();
    const countRes = await pool.query(
      `SELECT COUNT(*)::int AS n FROM article_quizzes
        WHERE profile_id = $1 AND source = 'ai' AND (created_at AT TIME ZONE 'Asia/Saigon')::date = $2::date`,
      [profileId, today]
    );
    const dailyLimitReached = (countRes.rows[0]?.n ?? 0) >= QUIZ_DAILY_LIMIT;

    const inputs = await loadQuizInputs(profileId, articleId);
    // B9b: bài ≤4 câu không dựng nổi bộ cơ học tối thiểu (cần 5
    // câu) — báo rõ 422 QUIZ_NOT_ENOUGH_CONTENT ngay, kể cả khi
    // AI có thể cố sinh bộ rút gọn, để FE nói đúng một thông điệp.
    const sentenceCount = inputs.segments.filter((s) => (s.text ?? '').trim().length > 0).length;
    if (sentenceCount < QUIZ_MAX_QUESTIONS) {
      return errorResult(422, 'QUIZ_NOT_ENOUGH_CONTENT', new QuizNotEnoughContentError().message);
    }
    const slots = buildSlots(inputs);
    let generated: GeneratedQuiz;
    if (dailyLimitReached) {
      // B11: hết trần AI KHÔNG còn chặn cứng 429 — rơi êm về bộ
      // cơ học (đường cơ học sẵn có) kèm cờ dailyLimitReached để
      // FE gắn nhãn trung thực "bộ luyện cơ bản". Không gọi LLM.
      const fallback = await loadFallbackByLevel(inputs);
      const mechanical = buildMechanicalQuestions(inputs, fallback);
      if (!mechanical) {
        return errorResult(422, 'QUIZ_NOT_ENOUGH_CONTENT', new QuizNotEnoughContentError().message);
      }
      generated = { source: 'mechanical', provider: null, model: null, promptVersion: null, llmCalls: 0, questions: mechanical };
    } else {
      try {
        generated = await generateQuizQuestions(slots, async () => {
          const fallback = await loadFallbackByLevel(inputs);
          return buildMechanicalQuestions(inputs, fallback);
        });
      } catch (err) {
        if (err instanceof QuizNotEnoughContentError) {
          return errorResult(422, 'QUIZ_NOT_ENOUGH_CONTENT', err.message);
        }
        throw err;
      }
    }

    const id = uuidv4();
    const insertRes = await pool.query(
      `INSERT INTO article_quizzes (id, profile_id, article_id, attempt_id, source, provider, model, prompt_version, llm_calls, questions, answers, status, score, wrong_words)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10::jsonb, '{}'::jsonb, 'active', NULL, '[]'::jsonb)
       RETURNING id, profile_id, article_id, attempt_id, source, provider, model, prompt_version, llm_calls, questions, answers, status, score, wrong_words, created_at, completed_at`,
      [id, profileId, articleId, inputs.attemptId, generated.source, generated.provider, generated.model, generated.promptVersion, generated.llmCalls, JSON.stringify(generated.questions)]
    );
    const row = insertRes.rows[0] as any;
    const quizRow: QuizRow = {
      id: row.id,
      profile_id: row.profile_id,
      article_id: row.article_id,
      attempt_id: row.attempt_id,
      source: row.source,
      provider: row.provider,
      model: row.model,
      prompt_version: row.prompt_version,
      llm_calls: row.llm_calls,
      questions: generated.questions,
      answers: {},
      status: row.status,
      score: row.score,
      wrong_words: [],
      created_at: row.created_at,
      completed_at: row.completed_at,
    };
    const publicBody = publicQuiz(quizRow);
    if (dailyLimitReached) {
      // Cờ nhãn B11 phơi ở cả hai tầng (body + trong quiz) để FE
      // service/component đọc được dù chuẩn hoá theo đường nào.
      publicBody.dailyLimitReached = true;
      return { status: 200, body: { cached: false, dailyLimitReached: true, quiz: publicBody } };
    }
    return { status: 201, body: { cached: false, quiz: publicBody } };
  } catch (err) {
    console.error('[Quiz] generateQuiz error:', err);
    return errorResult(500, 'INTERNAL_ERROR', 'Không thể sinh bài kiểm tra');
  }
}

export async function answerQuiz(
  profileId: string,
  articleId: string,
  quizId: string,
  questionIndex: unknown,
  choiceIndex: unknown
): Promise<VocabServiceResult> {
  if (!Number.isInteger(questionIndex) || !Number.isInteger(choiceIndex)) {
    return errorResult(422, 'VALIDATION_ERROR', 'questionIndex và choiceIndex phải là số nguyên');
  }
  const qi = questionIndex as number;
  const ci = choiceIndex as number;

  let client: any;
  try {
    client = await pool.connect();
  } catch (err) {
    console.error('[Quiz] answerQuiz connect error:', err);
    return errorResult(500, 'INTERNAL_ERROR', 'Lỗi máy chủ nội bộ');
  }
  try {
    await client.query('BEGIN');
    const quizRes = await client.query(
      `SELECT id, profile_id, article_id, attempt_id, source, provider, model, prompt_version, llm_calls, questions, answers, status, score, wrong_words, created_at, completed_at
         FROM article_quizzes WHERE id = $1 AND profile_id = $2 AND article_id = $3`,
      [quizId, profileId, articleId]
    );
    if (quizRes.rows.length === 0) {
      await client.query('ROLLBACK').catch(() => {});
      return errorResult(404, 'NOT_FOUND', 'Không tìm thấy bài kiểm tra');
    }
    const raw = quizRes.rows[0];
    const questionsRaw: any = typeof raw.questions === 'string' ? JSON.parse(raw.questions) : raw.questions;
    const questionsArr: QuizQuestion[] = Array.isArray(questionsRaw) ? questionsRaw : questionsRaw?.questions ?? [];
    const answers: Record<string, number> = typeof raw.answers === 'string' ? JSON.parse(raw.answers) : raw.answers ?? {};
    if (qi < 0 || qi >= questionsArr.length) {
      await client.query('ROLLBACK').catch(() => {});
      return errorResult(422, 'VALIDATION_ERROR', 'questionIndex ngoài tầm');
    }
    const question = questionsArr[qi];
    if (ci < 0 || ci >= question.options.length) {
      await client.query('ROLLBACK').catch(() => {});
      return errorResult(422, 'VALIDATION_ERROR', 'choiceIndex ngoài tầm');
    }
    if (Object.prototype.hasOwnProperty.call(answers, String(qi))) {
      await client.query('ROLLBACK').catch(() => {});
      const current: QuizRow = {
        ...raw,
        questions: questionsArr,
        answers,
        wrong_words: typeof raw.wrong_words === 'string' ? JSON.parse(raw.wrong_words) : raw.wrong_words ?? [],
      };
      return { status: 409, body: { error: { code: 'ALREADY_ANSWERED', message: 'Câu này đã được trả lời' }, quiz: publicQuiz(current) } };
    }

    const correct = ci === question.correctIndex;
    let enqueued = false;
    let enqueueReason: QuizEnqueueReason = 'no_focus_word';
    let wrongWords: string[] = typeof raw.wrong_words === 'string' ? JSON.parse(raw.wrong_words) : raw.wrong_words ?? [];
    if (!correct && question.focusWord) {
      // Resolve từ đích về headword (câu nghĩa đã là headword;
      // câu cloze có thể là dạng biến hình) — ngoài dataset thì
      // không vào được hàng ôn (FK), không bịa dòng từ điển.
      const resolved = await resolveHeadwords([question.focusWord]);
      const headword = resolved.get(question.focusWord) ?? null;
      if (!headword) {
        enqueueReason = 'out_of_dataset';
      } else {
        const result = await enqueueQuizWord(client, profileId, headword, {
          articleId,
          segmentIndex: question.segmentIndex,
          sentence: question.segmentText,
        });
        enqueued = result.enqueued;
        enqueueReason = result.enqueued ? 'enqueued' : result.mastered ? 'mastered' : 'no_focus_word';
        if (enqueued && !wrongWords.includes(headword)) wrongWords = [...wrongWords, headword];
      }
    }

    const newAnswers = { ...answers, [String(qi)]: ci };
    const completed = questionsArr.every((_, i) => Object.prototype.hasOwnProperty.call(newAnswers, String(i)));
    let score: number | null = null;
    if (completed) {
      score = questionsArr.reduce((sum, q, i) => sum + (newAnswers[String(i)] === q.correctIndex ? 1 : 0), 0);
    }
    await client.query(
      `UPDATE article_quizzes SET answers = $2::jsonb, wrong_words = $3::jsonb ${completed ? `, status = 'completed', score = $4, completed_at = now()` : ''}
         WHERE id = $1`,
      completed
        ? [quizId, JSON.stringify(newAnswers), JSON.stringify(wrongWords), score]
        : [quizId, JSON.stringify(newAnswers), JSON.stringify(wrongWords)]
    );
    await client.query('COMMIT');
    return {
      status: 200,
      body: {
        correct,
        correctIndex: question.correctIndex,
        explanation: question.explanation,
        enqueued,
        enqueueReason,
        completed,
        score,
        totalQuestions: questionsArr.length,
      },
    };
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    console.error('[Quiz] answerQuiz error:', err);
    return errorResult(500, 'INTERNAL_ERROR', 'Không thể chấm câu trả lời');
  } finally {
    client.release();
  }
}

/** POST .../quiz/:quizId/restart — reset bộ về active; từ đã vào
 *  ôn ở lần làm trước KHÔNG rút lại. */
export async function restartQuiz(profileId: string, articleId: string, quizId: string): Promise<VocabServiceResult> {
  try {
    const res = await pool.query(
      `SELECT id, profile_id, article_id, attempt_id, source, provider, model, prompt_version, llm_calls, questions, answers, status, score, wrong_words, created_at, completed_at
         FROM article_quizzes WHERE id = $1 AND profile_id = $2 AND article_id = $3`,
      [quizId, profileId, articleId]
    );
    if (res.rows.length === 0) return errorResult(404, 'NOT_FOUND', 'Không tìm thấy bài kiểm tra');
    const updated = await pool.query(
      `UPDATE article_quizzes SET answers = '{}'::jsonb, score = NULL, completed_at = NULL, status = 'active' WHERE id = $1
       RETURNING id, profile_id, article_id, attempt_id, source, provider, model, prompt_version, llm_calls, questions, answers, status, score, wrong_words, created_at, completed_at`,
      [quizId]
    );
    const raw = updated.rows[0];
    const questions: any = typeof raw.questions === 'string' ? JSON.parse(raw.questions) : raw.questions;
    const row: QuizRow = {
      ...raw,
      questions: Array.isArray(questions) ? questions : questions?.questions ?? [],
      answers: {},
      wrong_words: typeof raw.wrong_words === 'string' ? JSON.parse(raw.wrong_words) : raw.wrong_words ?? [],
    };
    return { status: 200, body: { quiz: publicQuiz(row) } };
  } catch (err) {
    console.error('[Quiz] restartQuiz error:', err);
    return errorResult(500, 'INTERNAL_ERROR', 'Không thể làm lại bài kiểm tra');
  }
}
