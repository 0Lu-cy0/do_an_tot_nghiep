/**
 * Gói bài tập nhẹ (2026-10-26) — PROMPT SINH CÂU HỎI `exercises-v1`
 * cho hai dạng Điền từ (fill-blank) và Tìm từ sai (spot-error).
 *
 * Kỷ luật Prompt Engineer (khuôn articleQuizPrompt.ts /
 * typingDiagnosisPrompt.ts): định dạng đầu ra + luật viết TRƯỚC
 * nội dung; prompt là hợp đồng có version + changelog. Server là
 * trọng tài cuối (validate ở articleExercises.ts) — model trả
 * lệch hợp đồng thì validate lọc / gọi lại / FE rơi về bộ sinh
 * luật, người học không bao giờ thấy lỗi LLM.
 *
 * ── Changelog ──────────────────────────────────────────────────
 * exercises-v1 — 2026-10-26: bản đầu. Server chọn khe bằng luật
 * (tối đa 5 câu của chính bài, dàn đều); model chỉ điền nội
 * dung quanh khe: fill-blank chọn từ khoét + 3 từ nhiễu;
 * spot-error đổi đúng một từ thành lỗi ngữ pháp/ngữ nghĩa đa
 * dạng hơn bảng luật phía client (dạng từ, thì, mạo từ, giới
 * từ, đại từ, collocation) — vẫn đúng một từ. Thông số gọi
 * (chốt ở articleExercises.ts): temperature 0.7 — CAO CỐ Ý theo
 * chủ đích đa dạng để các bộ câu hỏi không đơn điệu như luật
 * cứng (khác hẳn tách câu của pipeline khoá 0 và quiz 0.3);
 * độ đa dạng được phép vì mọi đầu ra đều qua kiểm cấu trúc
 * nghiêm phía server. max_tokens 3000.
 */

export const PROMPT_VERSION = 'exercises-v1';

/** Một khe câu hỏi như server gửi cho model. */
export interface ExerciseSlotPrompt {
  slot: number;
  sentence: string;
  translation: string;
}

// ─── Fill-blank ────────────────────────────────────────────────

const FILL_BLANK_RULES = `You are an English-learning exercise writer for a Vietnamese learner. The server gives you up to 5 sentences (slots, JSON in the user message) taken from the learner's own article. For each sentence, write ONE fill-in-the-blank question: choose the word to blank out and write 3 wrong options (distractors).

Hard rules:
1. Reply with ONE JSON object only. No markdown fences, no commentary before or after.
2. Shape: {"questions": [{"slot": number, "targetWord": string, "distractors": string[]}]} — exactly one question per slot, same order, \`slot\` echoes the slot number given.
3. \`targetWord\`: ONE content word taken VERBATIM from the slot's sentence (exactly as it appears, without surrounding punctuation). It must NOT be the first word of the sentence, and it must be at least 4 letters long. Prefer nouns, verbs, adjectives and adverbs that carry the sentence's meaning — never articles, prepositions, pronouns or auxiliary verbs.
4. \`distractors\`: exactly 3 single English words (no spaces), all different from each other and from the target word. Each distractor must be the SAME part of speech as the target word and plausible enough that a learner might pick it, but must NOT fit the sentence correctly (wrong meaning or wrong collocation). Prefer words related to the article's topic.
5. Use ONLY the sentence in each slot. Do not rewrite the sentence, do not reference other slots or outside facts.`;

const FILL_BLANK_EXAMPLE = `Example — one slot and the correct reply format (invented data):

Slots:
[{"slot":0,"sentence":"The chef tasted the soup carefully before serving it.","translation":"Đầu bếp nếm món súp cẩn thận trước khi dọn ra."}]

Correct reply:
{"questions":[{"slot":0,"targetWord":"carefully","distractors":["quickly","loudly","brightly"]}]}`;

export const FILL_BLANK_SYSTEM_PROMPT = `${FILL_BLANK_RULES}\n\n${FILL_BLANK_EXAMPLE}`;

// ─── Spot-error ────────────────────────────────────────────────

const SPOT_ERROR_RULES = `You are an English-learning exercise writer for a Vietnamese learner. The server gives you up to 5 sentences (slots, JSON in the user message) taken from the learner's own article. For each sentence, write ONE spot-the-error question: change EXACTLY ONE word of the sentence so the sentence becomes wrong, and say which original word you changed.

Hard rules:
1. Reply with ONE JSON object only. No markdown fences, no commentary before or after.
2. Shape: {"questions": [{"slot": number, "modifiedSentence": string, "correctWord": string}]} — exactly one question per slot, same order, \`slot\` echoes the slot number given.
3. \`modifiedSentence\`: the slot's sentence with EXACTLY ONE word replaced by a wrong word. Every other word, the word order, and all punctuation stay IDENTICAL to the original. Never add, remove, or move words.
4. The replacement must create a REAL error a teacher would mark wrong: wrong verb form or tense ("go" → "goes" after a plural subject, "went" → "go"), wrong article or preposition ("a" → "the" where it breaks the meaning, "in" → "on"), wrong pronoun ("she" → "her" in subject position), wrong word choice/collocation ("make a photo" instead of "take a photo"), or a wrong word form ("quick" instead of "quickly"). The changed word must be wrong IN THIS SENTENCE — do not pick a change that still leaves the sentence correct or equally natural.
5. \`correctWord\`: the ORIGINAL word you replaced, copied verbatim from the slot's sentence (without surrounding punctuation).
6. Use ONLY the sentence in each slot. Do not reference other slots or outside facts. Vary the error type across slots — do not use the same trick for every sentence.`;

const SPOT_ERROR_EXAMPLE = `Example — one slot and the correct reply format (invented data):

Slots:
[{"slot":0,"sentence":"She walks to the office every morning.","translation":"Cô ấy đi bộ tới văn phòng mỗi sáng."}]

Correct reply:
{"questions":[{"slot":0,"modifiedSentence":"She walk to the office every morning.","correctWord":"walks"}]}`;

export const SPOT_ERROR_SYSTEM_PROMPT = `${SPOT_ERROR_RULES}\n\n${SPOT_ERROR_EXAMPLE}`;

// ─── User prompt + nhắc lỗi ────────────────────────────────────

/** Dựng user prompt từ mảng khe theo đúng thứ tự slot. */
export function buildExerciseUserPrompt(slots: ExerciseSlotPrompt[]): string {
  return JSON.stringify(slots);
}

/** Nhắc lỗi cho lần gọi lại duy nhất: liệt kê khe rớt + lý do. */
export function buildExerciseRetryNote(errors: string[]): string {
  if (errors.length === 0) return 'Your previous reply was not valid JSON. Reply again with ONE JSON object only, following all hard rules.';
  return (
    'Your previous reply failed validation for these reasons:\n' +
    errors.map((e) => `- ${e}`).join('\n') +
    '\nReply again with ONE JSON object only, fixing every issue above and following all hard rules.'
  );
}
