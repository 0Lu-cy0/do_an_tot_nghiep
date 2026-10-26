/**
 * TT-03 đợt 2 — PROMPT SINH QUIZ `quiz-v1`
 * (TT03-THIET-KE-TRIEN-KHAI.md mục 4.3).
 *
 * Kỷ luật Prompt Engineer (khuôn typingDiagnosisPrompt.ts):
 * định dạng đầu ra + luật viết TRƯỚC nội dung; prompt là hợp
 * đồng có version + changelog. Server là trọng tài cuối
 * (validate ở articleQuiz.ts) — prompt này KHÔNG phải lớp an
 * toàn duy nhất: model trả lệch hợp đồng thì validate lọc /
 * gọi lại / fallback cơ học chịu hết, user không thấy lỗi.
 *
 * ── Changelog ──────────────────────────────────────────────────
 * quiz-v1 — 2026-10-26 (đợt 2): bản đầu. System prompt là
 * nguyên văn bản thảo chốt ở thiết kế §4.3 (8 luật cứng) + 1
 * ví dụ few-shot bằng dữ kiện BỊA hoàn toàn gắn cuối. Thông số
 * gọi (chốt ở articleQuiz.ts theo §4.2): temperature 0.3,
 * max_tokens 4000, qua createChatClient({ purpose: 'quiz' }).
 * Ngân sách đo theo thiết kế: đầu vào ~1,2–2K token (tối đa 5
 * segment đã chọn, mỗi segment ≤ 40 từ), đầu ra 5 câu ≈
 * 900–1.500 token văn bản cộng phần reasoning của model Groq
 * (~1.200 token theo đo TT-02) — trần 4000 cho dư địa cả hai.
 *
 * Phần luật viết tiếng Anh (độ bám cao với cả hai model
 * production); nội dung hiển thị cho user theo quy ước §4.4:
 * stem câu nghĩa + explanation bằng tiếng Việt, stem cloze /
 * statement đúng-sai bằng tiếng Anh.
 */

export const PROMPT_VERSION = 'quiz-v1';

/** Một khe câu hỏi như server gửi cho model (mục 4.3). */
export interface QuizSlotPrompt {
  slot: number;
  type: 'meaning' | 'cloze' | 'truefalse';
  sentence: string;
  translation: string;
  /** Từ đích — null với khe đúng/sai (không có từ đích). */
  targetWord: string | null;
  /** Gloss Việt đúng của từ đích — chỉ khe nghĩa. */
  correctMeaning?: string;
}

// ─── System prompt (nguyên văn thiết kế §4.3) ───────────────────

const SYSTEM_PROMPT_RULES = `You are an English-learning quiz writer for a Vietnamese learner. The server gives you up to 5 pre-selected slots (JSON in the user message). Each slot already fixes: the question type, the source sentence from the learner's own article, the target word, and — for meaning slots — the correct Vietnamese meaning taken from a verified dictionary. Your job is only to write the question text and the wrong options (distractors) around each slot.

Hard rules:
1. Reply with ONE JSON object only. No markdown fences, no commentary before or after.
2. Shape: {"questions": [{"slot": number, "stem": string, "options": string[], "correctIndex": number, "explanation": string}]} — exactly one question per slot, same order, \`slot\` echoes the slot number given.
3. MEANING slots: \`options\` must contain the slot's \`correctMeaning\` text **verbatim** as one of the 4 options. The other 3 options are Vietnamese meanings of *other* words — plausible for a learner who confuses words in this article's topic, clearly different from the correct one, similar length. Never invent a different "correct" meaning.
4. CLOZE slots: \`stem\` is the slot's sentence with the target word replaced by "___" (exactly once). \`options\` are 4 single English words: the target word itself plus 3 distractors of the same part of speech that a learner might plausibly pick but that do NOT fit the sentence grammatically or semantically. The target word must appear verbatim as one option.
5. TRUEFALSE slots: write ONE statement in English about the slot's sentence — either clearly true or clearly false according to that sentence alone (change a fact, number, person, or negation when false; never make it ambiguous or dependent on outside knowledge). \`options\` is exactly ["True", "False"], \`correctIndex\` 0 for true, 1 for false.
6. \`stem\` for meaning slots: a short Vietnamese question that quotes the English sentence and asks what the target word means in this sentence. \`explanation\` (every slot): 1–2 sentences in Vietnamese explaining why the correct option is right, referring to the actual sentence content.
7. Use ONLY the sentences and data in the slots. Do not reference other parts of the article, the learner's level, or outside facts.
8. Length caps: stem ≤ 300 characters (cloze stems are the sentence itself), each option ≤ 120 characters, explanation ≤ 240 characters.`;

// Ví dụ few-shot đầy đủ (bộ 2 khe thu nhỏ → JSON đầu ra mẫu).
// Dữ kiện bịa 100%: không thuộc bài hay user thật nào.
const FEW_SHOT_EXAMPLE = `Example — two small slots and the correct reply format:

Slots:
[{"slot":0,"type":"meaning","sentence":"She let the soup simmer gently for an hour.","translation":"Cô ấy để nồi súp sôi liu riu nhẹ nhàng trong một giờ.","targetWord":"simmer","correctMeaning":"sôi liu riu"},{"slot":1,"type":"cloze","sentence":"The river flows gradually into the valley.","translation":"Dòng sông chảy dần dần vào thung lũng.","targetWord":"gradually"}]

Correct reply:
{"questions":[{"slot":0,"stem":"Trong câu \\"She let the soup simmer gently for an hour.\\", từ \\"simmer\\" có nghĩa là gì?","options":["nấu chín nhanh","sôi liu riu","đông lạnh","cắt nhỏ"],"correctIndex":1,"explanation":"Simmer nghĩa là sôi liu riu ở lửa nhỏ, đúng với việc để nồi súp một giờ như trong câu."},{"slot":1,"stem":"The river flows ___ into the valley.","options":["quickly","gradually","loudly","brightly"],"correctIndex":1,"explanation":"Gradually là từ trong câu gốc, diễn tả dòng sông chảy dần dần vào thung lũng."}]}`;

export const QUIZ_SYSTEM_PROMPT = `${SYSTEM_PROMPT_RULES}\n\n${FEW_SHOT_EXAMPLE}`;

// ─── User prompt — dựng tất định từ các khe (§4.3) ─────────────

/** Dựng user prompt từ mảng khe theo đúng thứ tự slot. */
export function buildQuizUserPrompt(slots: QuizSlotPrompt[]): string {
  return JSON.stringify(slots);
}

/** Nhắc lỗi cho lần gọi lại duy nhất (§4.6): liệt kê khe rớt + lý do. */
export function buildQuizRetryNote(errors: string[]): string {
  if (errors.length === 0) return 'Your previous reply was not valid JSON. Reply again with ONE JSON object only, following all hard rules.';
  return (
    'Your previous reply failed validation for these reasons:\n' +
    errors.map((e) => `- ${e}`).join('\n') +
    '\nReply again with ONE JSON object only, fixing every issue above and following all hard rules.'
  );
}
