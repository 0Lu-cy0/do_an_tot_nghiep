/**
 * TT-02 đợt 3 — PROMPT CHẨN ĐOÁN LỖI GÕ `tt02-v1.1`
 * (TT02-THIET-KE-TRIEN-KHAI.md mục 4.2–4.3).
 *
 * Kỷ luật Prompt Engineer: định dạng đầu ra + tiêu chí thành công
 * viết TRƯỚC nội dung; prompt là hợp đồng có version + changelog.
 * Server là trọng tài cuối (validate ở typingDiagnosis.ts) — prompt
 * này KHÔNG phải lớp an toàn duy nhất: model trả lệch hợp đồng thì
 * validate lọc/gọi lại/fallback luật chịu hết, user không thấy lỗi.
 *
 * ── Changelog ──────────────────────────────────────────────────
 * tt02-v1 — 2026-10-24 (đợt 3): bản đầu. System prompt là nguyên
 * văn bản chốt ở thiết kế §4.3 (9 luật cứng) + 1 ví dụ few-shot
 * bằng dữ kiện BỊA hoàn toàn gắn cuối. Thông số gọi (chốt ở
 * typingDiagnosis.ts theo §4.2): temperature 0.2, max_tokens 1200,
 * qua createChatClient({ purpose: 'diagnosis' }). Ngân sách đo
 * theo thiết kế: đầu vào ~0,9–1,4K token, đầu ra ≤ 1,2K token —
 * mỗi lần chẩn đoán ≈ 2–2,6K token.
 * tt02-v1.1 — 2026-10-25 (đợt v1.1): cộng luật cứng 10 — chỉ mô
 * tả biến dạng NHÌN THẤY trong typedSample (thiếu/thừa/thay ký
 * tự ở vị trí nào), CẤM khẳng định một cơ chế nguyên nhân duy
 * nhất cho cả nhóm khi các typedSample trong nhóm cho thấy các
 * biến dạng khác nhau. Bắt từ ca thật Groq (phụ lục đợt 3): AI
 * khẳng định "sót chữ đôi trước đuôi -ed" cho cả nhóm trong khi
 * mẫu trội là sót chữ 'e' của đuôi (watchd, playd) và biến dạng
 * đuôi (walkde, decidde) — validator kiểm được từ/số, không
 * kiểm được khẳng định nguyên nhân. Đồng thời ngân sách token
 * của lời gọi chẩn đoán ở typingDiagnosis.ts nâng 1200 → 3000
 * (hằng số DIAGNOSIS_MAX_TOKENS): model Groq gpt-oss-20b là
 * model suy luận, reasoning ngốn 1198/1200 token khiến content
 * rỗng → đường Groq rơi về chẩn đoán luật 100%; ca thật cần
 * ~1.247 completion token. Luật 1–9 giữ nguyên văn.
 */

import type { ErrorProfile, WordErrorEntry } from './typingErrorProfile';

export const PROMPT_VERSION = 'tt02-v1.1';

// ─── System prompt (nguyên văn thiết kế §4.3) ────────────────────
//
// Phần luật viết tiếng Anh (model production bám luật tiếng Anh
// tốt hơn); phần văn bản HIỂN THỊ cho user bắt buộc tiếng Việt
// (luật 7). Ví dụ few-shot ở cuối dùng dữ kiện bịa — không phải
// dữ kiện của bất kỳ user thật nào.

const SYSTEM_PROMPT_RULES = `You are an English-typing tutor for a Vietnamese learner. Your only job: read the learner's error profile (JSON, provided by the user message) and return a diagnosis of their recurring typing-error patterns.

Hard rules:
1. Reply with ONE JSON object only. No markdown fences, no commentary before or after.
2. The JSON must match exactly this shape: {"summary": string, "patterns": [{"code": string, "title": string, "description": string, "evidenceWords": string[], "action": string, "drillWords": string[]}]}.
3. Return 2 or 3 patterns. Order them by strength of evidence (most wrong occurrences first).
4. \`code\` must be one of: PAST_ED, LONG_MULTISYLLABLE, SILENT_LETTER, DOUBLE_LETTER, IE_EI, SUFFIX_COMPLEX, ABOVE_LEVEL, MIXED_OTHER. Never invent a new code.
5. \`evidenceWords\` must be copied verbatim from the profile's word list or from the candidate group with the same code. Never cite a word that is not in the profile.
6. \`drillWords\`: 5 to 10 lowercase English words to practice this pattern. Prefer the evidence words first; you may add other common English words that clearly belong to the same pattern.
7. \`title\`, \`description\`, \`action\`, and \`summary\` must be in Vietnamese. title ≤ 80 characters; description ≤ 240 characters and must mention concrete evidence (word forms or counts from the profile); action ≤ 160 characters and must be one concrete practice action; summary ≤ 200 characters, one sentence.
8. Use ONLY the data in the profile. Do not guess the learner's level, habits, or history beyond it. For words flagged \`cefrSuggested: true\`, do not state their level as fact.
9. If the profile has fewer than 2 candidate groups with signal, return the patterns you can support and no more — never pad with a pattern that has no evidence.
10. Describe ONLY the deformations actually visible in each word's \`typedSamples\`: which characters are missing, extra, or substituted, and where in the word. Never assert one single cause or mechanism for a whole pattern when the \`typedSamples\` of its words show different deformations — in that case describe the mix neutrally (for example "missing or extra characters") instead of naming one mechanism.`;

// Ví dụ few-shot đầy đủ (hồ sơ thu nhỏ → đầu ra mẫu đúng schema).
// Dữ kiện bịa 100%: stopped/planned/knife/listen không thuộc user
// nào. Đầu ra mẫu tuân thủ mọi trần ký tự của luật 7.
const FEW_SHOT_EXAMPLE = `Example — a small profile and the correct reply format:

Profile:
{"windowDays":7,"gate":{"attempts":3,"wrongOccurrences":34,"distinctWrongWords":12},"words":[{"word":"stopped","headword":"stop","typedSamples":["stoped"],"occurrences":7,"errorPositions":9,"attempts":2,"cefrLevel":"A2","cefrSuggested":false,"features":["endsEd","isPastForm","pastKind:regular","doubleLetter"],"lastArticleTitle":"Podcast: Morning routines"},{"word":"planned","headword":"plan","typedSamples":["planed"],"occurrences":6,"errorPositions":8,"attempts":2,"cefrLevel":"A2","cefrSuggested":false,"features":["endsEd","isPastForm","pastKind:regular","doubleLetter"],"lastArticleTitle":"Podcast: Morning routines"},{"word":"knife","headword":"knife","typedSamples":["nife"],"occurrences":5,"errorPositions":6,"attempts":2,"cefrLevel":"A1","cefrSuggested":false,"features":["silentLetter"],"lastArticleTitle":"Story: The old house"},{"word":"listen","headword":"listen","typedSamples":["lisen"],"occurrences":4,"errorPositions":5,"attempts":1,"cefrLevel":"A2","cefrSuggested":false,"features":["silentLetter","multisyllable"],"lastArticleTitle":"Story: The old house"}],"candidateGroups":[{"code":"PAST_ED","words":["stopped","planned"],"occurrences":13,"signal":false},{"code":"DOUBLE_LETTER","words":["stopped","planned"],"occurrences":13,"signal":false},{"code":"SILENT_LETTER","words":["knife","listen"],"occurrences":9,"signal":false}]}

Correct reply:
{"summary":"Bạn hay sót một chữ trong cặp chữ đôi trước đuôi -ed và bỏ qua chữ câm trong từ.","patterns":[{"code":"PAST_ED","title":"Sót chữ đôi trước đuôi -ed","description":"Bạn gõ sai 2 từ quá khứ dạng nhân đôi phụ âm trong 13 lượt: stopped thành \\"stoped\\" và planned thành \\"planed\\" — đều thiếu một chữ trong cặp đôi trước -ed.","evidenceWords":["stopped","planned"],"action":"Luyện các từ quá khứ bên dưới, dừng một nhịp ở chữ đôi rồi mới gõ -ed.","drillWords":["stopped","planned","dropped","grabbed","rubbed","clapped","stepped","wrapped"]},{"code":"SILENT_LETTER","title":"Quên chữ câm trong từ","description":"Bạn gõ sai 2 từ có chữ câm trong 9 lượt: knife mất chữ k thành \\"nife\\", listen mất chữ t thành \\"lisen\\".","evidenceWords":["knife","listen"],"action":"Luyện các từ bên dưới và đọc thầm cả chữ câm khi gõ.","drillWords":["knife","listen","knee","write","climb","honest","island","castle"]}]}`;

export const DIAGNOSIS_SYSTEM_PROMPT = `${SYSTEM_PROMPT_RULES}\n\n${FEW_SHOT_EXAMPLE}`;

// ─── User prompt — dựng tất định từ hồ sơ luật (§3.4 + §4.3) ─────

/** Đặc trưng của một từ rút thành mã ngắn cho prompt (tiết kiệm token, model đọc đủ ý). */
function featureCodes(entry: WordErrorEntry): string[] {
  const f = entry.features;
  const codes: string[] = [];
  if (f.endsEd) codes.push('endsEd');
  if (f.isPastForm) codes.push('isPastForm');
  if (f.pastKind) codes.push(`pastKind:${f.pastKind}`);
  if (f.isMultisyllable) codes.push('multisyllable');
  if (f.hasDoubleLetter) codes.push('doubleLetter');
  if (f.silentLetterPattern) codes.push('silentLetter');
  if (f.ieEiPattern) codes.push('ieEi');
  if (f.suffixPattern) codes.push('suffixComplex');
  if (f.hasApostrophe) codes.push('apostrophe');
  if (f.confusablePair) codes.push('confusablePair');
  if (f.errorZone.firstDeviation) codes.push(`firstError:${f.errorZone.firstDeviation}`);
  if (f.errorZone.missingChars) codes.push('missingChars');
  if (f.errorZone.extraChars) codes.push('extraChars');
  return codes;
}

/**
 * Hồ sơ lỗi rút gọn thành JSON cho model — CÙNG dữ kiện hồ sơ đầy
 * đủ đã lưu vào input_summary, chỉ rút gọn cách trình bày (đặc
 * trưng thành mã ngắn, bỏ các trường truy vết). Server dựng tất
 * định; model không tự đọc DB (kỷ luật §4.3).
 */
export function buildDiagnosisUserPrompt(profile: ErrorProfile): string {
  const compact = {
    windowDays: profile.windowDays,
    gate: {
      attempts: profile.gate.attempts,
      wrongOccurrences: profile.gate.wrongOccurrences,
      distinctWrongWords: profile.gate.distinctWrongWords,
    },
    words: profile.words.map((e) => ({
      word: e.word,
      headword: e.headword,
      typedSamples: e.typedSamples,
      occurrences: e.totalOccurrences,
      errorPositions: e.totalErrorPositions,
      attempts: e.attemptCount,
      cefrLevel: e.features.cefrLevel,
      cefrSuggested: e.features.cefrSuggested,
      features: featureCodes(e),
      lastArticleTitle: e.lastArticleTitle,
    })),
    candidateGroups: profile.candidateGroups.map((g) => ({
      code: g.code,
      words: g.words,
      occurrences: g.occurrences,
      signal: g.signal,
    })),
  };
  return JSON.stringify(compact);
}

/**
 * Đoạn nhắc lỗi cộng vào user prompt ở lần gọi lại duy nhất (§4.5,
 * khuôn `strict` của pipeline tạo bài): nêu lý do ngắn gọn vì sao
 * phản hồi trước không hợp lệ và yêu cầu trả lại đúng JSON.
 */
export function buildDiagnosisRetryNote(reason: string): string {
  return `Your previous reply was invalid: ${reason}. Reply again with ONLY the corrected JSON object.`;
}
