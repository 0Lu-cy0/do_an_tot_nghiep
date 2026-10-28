/**
 * TT-02 — CHẨN ĐOÁN LỖI GÕ: THUẦN LUẬT (đợt 2) + AI CÓ HỢP ĐỒNG
 * (đợt 3) (TT02-THIET-KE-TRIEN-KHAI.md mục 4.1–4.6).
 *
 * Hai endpoint phía trên (practice.route.ts):
 *
 *   GET  /api/practice/stats/error-diagnosis — trạng thái tươi:
 *        cổng dữ liệu + bản chẩn đoán ready mới nhất (nếu có).
 *   POST /api/practice/stats/error-diagnosis — theo sự kiện bấm
 *        nút: cache theo (cửa sổ, kỳ) → trả cache; chưa đủ dữ liệu
 *        → insufficient (KHÔNG lưu); đủ → sinh + lưu
 *        (typing_error_diagnoses) rồi trả bản chẩn đoán.
 *
 * Đường sinh (đợt 3): AI TRƯỚC (prompt tt02-v1.1 — xem
 * typingDiagnosisPrompt.ts) qua createChatClient purpose
 * 'diagnosis'; đầu ra bị server validate từng trường (mục 4.4),
 * sai thì gọi lại ĐÚNG 1 lần với nhắc lỗi (mục 4.5); vẫn hỏng
 * hoặc LLM ném lỗi → rơi về chẩn đoán THUẦN LUẬT của đợt 2
 * (buildRuleDiagnosis) cùng schema. Lỗi LLM KHÔNG BAO GIỜ thành
 * lỗi cho user.
 *
 * Kỷ luật xuyên suốt: trạng thái 'insufficient' không bao giờ lưu;
 * 'failed' không dùng ở đường này (mọi lần sinh đều cho ra một bản
 * 'ready' — AI hoặc luật); GET chỉ trả bản 'ready'; số liệu hiển
 * thị luôn là số server tính từ hồ sơ thật, không phải số model
 * tự khai.
 */

import { pool } from '../db';
import { chatModel, createChatClient, llmProvider, type ChatClient } from '../pipeline/llm';
import { saigonToday } from './vocabSessions';
import {
  buildErrorProfile,
  isDiagnosisPatternCode,
  type CandidateGroup,
  type DiagnosisPatternCode,
  type ErrorGate,
  type ErrorProfile,
  type WordErrorEntry,
} from './typingErrorProfile';
import {
  DIAGNOSIS_SYSTEM_PROMPT,
  PROMPT_VERSION,
  buildDiagnosisRetryNote,
  buildDiagnosisUserPrompt,
} from './typingDiagnosisPrompt';

// ─── Hình dạng chẩn đoán (schema mục 4.4 — dùng chung với AI) ────

export interface DiagnosisEvidence {
  word: string;
  /** Tổng lượt chốt-sai của từ trong cửa sổ — số của server. */
  occurrences: number;
  /** Mẫu gõ sai đại diện; null khi không có mẫu nào được ghi. */
  typedSample: string | null;
}

export interface DiagnosisPattern {
  code: DiagnosisPatternCode;
  title: string;
  description: string;
  evidence: DiagnosisEvidence[];
  action: string;
  /** 3–10 từ luyện của mẫu; < 3 → FE ẩn nút luyện (mục 4.4). */
  drillWords: string[];
}

export interface DiagnosisPayload {
  summary: string;
  patterns: DiagnosisPattern[];
}

/** Bản chẩn đoán như GET/POST trả cho FE (mục 4.1). */
export interface DiagnosisView extends DiagnosisPayload {
  id: string;
  windowDays: number;
  source: 'ai' | 'rules';
  promptVersion: string | null;
  generatedAt: string;
  stale: boolean;
}

export interface DiagnosisStateBody {
  status: 'ready' | 'insufficient';
  gate: ErrorGate;
  diagnosis: DiagnosisView | null;
  /** Chỉ POST mới trả: true khi bản chẩn đoán là cache của kỳ hiện tại. */
  cached?: boolean;
}

// ─── Văn bản mẫu tĩnh theo mã (mục 4.6) ──────────────────────────
//
// Mỗi mã có tiêu đề/gợi ý tĩnh; mô tả ĐIỀN SỐ LIỆU THẬT của server
// (số từ bằng chứng, số lượt sai, ví dụ từ thật). Văn bản tự viết
// tại chỗ — taxonomy lấy cảm hứng phân loại lỗi người Việt học
// tiếng Anh (thiếu -ed, chữ câm, ie/ei), không chép từ tài liệu
// ngoài nào.

interface PatternTextContext {
  wordCount: number;
  occurrences: number;
  /** Tối đa 3 từ bằng chứng đầu tiên, dạng 'walked, decided, watched'. */
  examples: string;
  windowDays: number;
}

const PATTERN_TEXT: Record<
  DiagnosisPatternCode,
  { title: string; describe: (c: PatternTextContext) => string; action: string }
> = {
  PAST_ED: {
    title: 'Hay sai từ quá khứ đuôi -ed',
    describe: (c) =>
      `Bạn gõ sai ${c.wordCount} từ quá khứ trong ${c.occurrences} lượt, như ${c.examples}. Lỗi điển hình là sót hoặc nhầm âm cuối -ed khi gõ nhanh.`,
    action: 'Luyện 5 phút với các từ quá khứ bên dưới — gõ chậm, để ý đọc đủ âm cuối -ed của từng từ.',
  },
  LONG_MULTISYLLABLE: {
    title: 'Hay sai từ dài, nhiều âm tiết',
    describe: (c) =>
      `${c.wordCount} từ dài xuất hiện trong lỗi của bạn với tổng ${c.occurrences} lượt sai, như ${c.examples}. Từ dài thường lệch ở giữa hoặc cuối từ.`,
    action: 'Khi gặp từ dài, chia nhỏ theo âm tiết rồi gõ từng phần; luyện các từ bên dưới theo cách đó.',
  },
  SILENT_LETTER: {
    title: 'Vấp ở từ có chữ câm',
    describe: (c) =>
      `Bạn gõ sai ${c.wordCount} từ có chữ câm trong ${c.occurrences} lượt, như ${c.examples}. Chữ câm không phát âm nhưng vẫn phải gõ đủ.`,
    action: 'Luyện các từ bên dưới và ghi nhớ vị trí chữ câm trong từng từ trước khi gõ.',
  },
  DOUBLE_LETTER: {
    title: 'Nhầm chữ đôi trong từ',
    describe: (c) =>
      `Có ${c.wordCount} từ chứa chữ đôi trong lỗi của bạn (${c.occurrences} lượt sai), như ${c.examples} — thường là thiếu hoặc thừa một chữ trong cặp đôi.`,
    action: 'Luyện các từ bên dưới, dừng lại một nhịp ở vị trí chữ đôi để gõ đủ cả hai chữ.',
  },
  IE_EI: {
    title: 'Lẫn lộn ie/ei và các cặp dễ nhầm',
    describe: (c) =>
      `Bạn gõ sai ${c.wordCount} từ chứa ie/ei hoặc thuộc cặp dễ nhầm trong ${c.occurrences} lượt, như ${c.examples}.`,
    action: 'Luyện các từ bên dưới; với ie/ei, đọc thầm "i trước e" và đối chiếu khi gặp ngoại lệ.',
  },
  SUFFIX_COMPLEX: {
    title: 'Sai ở đuôi từ phức tạp',
    describe: (c) =>
      `${c.wordCount} từ có đuôi phức tạp (-tion, -ough, -ous…) xuất hiện trong lỗi của bạn với ${c.occurrences} lượt sai, như ${c.examples}.`,
    action: 'Luyện các từ bên dưới theo từng đuôi: nhìn nhận diện đuôi trước, sau đó mới gõ cả từ.',
  },
  ABOVE_LEVEL: {
    title: 'Nhiều lỗi ở từ vượt cấp đang học',
    describe: (c) =>
      `${c.wordCount} từ vượt cấp bạn đang học xuất hiện trong lỗi với ${c.occurrences} lượt sai, như ${c.examples}. Gõ bài chứa nhiều từ trên trình độ khiến lỗi dồn lại ở đúng các từ khó nhất.`,
    action: 'Ôn các từ bên dưới trong phiên luyện 5 phút; khi chọn bài mới, ưu tiên bài ở cấp bạn đang học trước.',
  },
  MIXED_OTHER: {
    title: 'Cụm lỗi chưa thành mẫu riêng',
    describe: (c) =>
      `Ngoài các mẫu chính, còn ${c.wordCount} từ sai rải rác trong ${c.occurrences} lượt, như ${c.examples} — chưa đủ lặp lại để kết luận một mẫu riêng.`,
    action: 'Luyện lại các từ bên dưới để củng cố; nếu chúng tiếp tục sai, lần chẩn đoán sau sẽ tách thành mẫu riêng.',
  },
};

/** Điểm tín hiệu của một nhóm: số từ phân biệt × tổng lượt sai (mục 4.6). */
export function groupSignalScore(group: CandidateGroup): number {
  return group.words.length * group.occurrences;
}

// ─── Từ luyện (drillWords) ───────────────────────────────────────

export const DRILL_TARGET = 8;
export const DRILL_MAX = 10;
export const DRILL_MIN = 3;
/** Trần quét heuristic khi bổ sung từ dataset (mục 4.6). */
const SUPPLEMENT_SCAN_LIMIT = 200;

/**
 * Ánh xạ MỖI từ ứng viên về HEADWORD có mục thật trong
 * word_definitions — cùng ngữ nghĩa resolveHeadwords (headword
 * thắng → biến hình qua word_forms theo priority → lemma đầu
 * tiên có mục thật thắng), 3 truy vấn cho cả lô. Từ không ánh xạ
 * được (ngoài dataset, hoặc là form mà lemma không có mục) VẮNG
 * trong Map.
 *
 * Đợt vá drill-FK: drillWords PHẢI là headword, vì
 * vocab_session_items.word có FK → word_definitions(word) —
 * bản cũ chỉ kiểm "resolve được" bằng phép hợp
 * (word_definitions ∪ word_forms) nên các dạng bề mặt như
 * 'decided'/'walked'/'better' lọt vào drillWords và làm INSERT
 * item chết 23503 trên production (checkpoint đợt 5 mục B4).
 * Bằng chứng (evidence) KHÔNG qua ánh xạ này — vẫn là dạng bề
 * mặt người dùng đã gõ sai, đúng hồ sơ thật.
 */
async function fetchHeadwordMap(words: readonly string[]): Promise<Map<string, string>> {
  const map = new Map<string, string>();
  const unique = [...new Set(words)];
  if (unique.length === 0) return map;

  const directRes = await pool.query(
    'SELECT word FROM word_definitions WHERE word = ANY($1::text[])',
    [unique],
  );
  const direct = new Set<string>(directRes.rows.map((r: any) => r.word as string));
  for (const w of unique) {
    if (direct.has(w)) map.set(w, w);
  }
  const misses = unique.filter((w) => !direct.has(w));
  if (misses.length === 0) return map;

  const formRes = await pool.query(
    `SELECT form, lemma FROM word_forms
      WHERE form = ANY($1::text[]) AND lemma <> form
      ORDER BY priority ASC`,
    [misses],
  );
  const lemmasByForm = new Map<string, string[]>();
  const allLemmas = new Set<string>();
  for (const row of formRes.rows as Array<{ form: string; lemma: string }>) {
    const arr = lemmasByForm.get(row.form) ?? [];
    if (!arr.includes(row.lemma)) arr.push(row.lemma);
    lemmasByForm.set(row.form, arr);
    allLemmas.add(row.lemma);
  }
  if (allLemmas.size === 0) return map;

  const lemmaRes = await pool.query(
    'SELECT word FROM word_definitions WHERE word = ANY($1::text[])',
    [[...allLemmas]],
  );
  const lemmaHits = new Set<string>(lemmaRes.rows.map((r: any) => r.word as string));
  for (const w of misses) {
    const winner = (lemmasByForm.get(w) ?? []).find((lemma) => lemmaHits.has(lemma));
    if (winner) map.set(w, winner);
  }
  return map;
}

/**
 * Headword của một dòng lỗi: resolve từ chính từ bề mặt trước
 * (cùng winner với lúc ghi attempt); trượt thì dùng headword đã
 * resolve sẵn lúc ghi attempt (entry.headword) nếu nó thật có
 * mục trong word_definitions. Không có → undefined (từ này
 * không luyện được — chỉ ở bằng chứng, không vào drillWords).
 */
function entryHeadword(
  entry: WordErrorEntry,
  headwords: Map<string, string>,
): string | undefined {
  return (
    headwords.get(entry.word) ??
    (entry.headword !== null ? headwords.get(entry.headword) : undefined)
  );
}

/** Truy vấn bổ sung từ dataset cùng đặc trưng của nhóm — heuristic có trần quét. */
async function fetchSupplementCandidates(
  code: DiagnosisPatternCode,
  evidenceEntries: readonly WordErrorEntry[],
): Promise<string[]> {
  const limit = SUPPLEMENT_SCAN_LIMIT;
  let rows: any[] = [];
  if (code === 'PAST_ED') {
    // DISTINCT trên (lemma, cefr_level) trong subquery: PostgreSQL
    // không cho ORDER BY cột ngoài danh sách chọn của SELECT
    // DISTINCT — lỗi 42P10 bắt được ở cổng PG scratch đợt 2.
    // Đợt vá drill-FK: lấy LEMMA (đã JOIN nên chắc chắn có mục
    // trong word_definitions) thay cho form bề mặt — drillWords
    // phải là headword (xem fetchHeadwordMap).
    const res = await pool.query(
      `SELECT word FROM (
         SELECT DISTINCT wf.lemma AS word, wd.cefr_level AS lvl
           FROM word_forms wf
           JOIN word_definitions wd ON wd.word = wf.lemma
          WHERE wf.pos = 'verb' AND wf.form_class IN ('past', 'past_participle')
       ) s
       ORDER BY lvl NULLS LAST, word ASC
       LIMIT ${limit}`,
    );
    rows = res.rows;
  } else if (code === 'DOUBLE_LETTER') {
    const res = await pool.query(
      `SELECT word FROM word_definitions
        WHERE word ~ '([a-z])\\1'
        ORDER BY cefr_level NULLS LAST, word ASC
        LIMIT ${limit}`,
    );
    rows = res.rows;
  } else if (code === 'SILENT_LETTER') {
    const res = await pool.query(
      `SELECT word FROM word_definitions
        WHERE word ~ '^(kn|wr|gn|ps|mn)' OR word ~ 'mb$' OR word ~ 'ght' OR word ~ 'alk' OR word ~ 'alm'
        ORDER BY cefr_level NULLS LAST, word ASC
        LIMIT ${limit}`,
    );
    rows = res.rows;
  } else if (code === 'IE_EI') {
    const res = await pool.query(
      `SELECT word FROM word_definitions
        WHERE word ~ 'ie' OR word ~ 'ei'
        ORDER BY cefr_level NULLS LAST, word ASC
        LIMIT ${limit}`,
    );
    rows = res.rows;
  } else if (code === 'SUFFIX_COMPLEX') {
    const res = await pool.query(
      `SELECT word FROM word_definitions
        WHERE word ~ '(tion|sion|ough|augh|ious|eous|ous|ture|sure)$'
        ORDER BY cefr_level NULLS LAST, word ASC
        LIMIT ${limit}`,
    );
    rows = res.rows;
  } else if (code === 'LONG_MULTISYLLABLE') {
    const res = await pool.query(
      `SELECT word FROM word_definitions
        WHERE char_length(word) >= 8
        ORDER BY cefr_level NULLS LAST, word ASC
        LIMIT ${limit}`,
    );
    rows = res.rows;
  } else if (code === 'ABOVE_LEVEL') {
    const levels = [
      ...new Set(
        evidenceEntries
          .map((e) => e.features.cefrLevel)
          .filter((l): l is string => l !== null),
      ),
    ];
    if (levels.length === 0) return [];
    const res = await pool.query(
      `SELECT word FROM word_definitions
        WHERE cefr_level = ANY($1) AND cefr_suggested = false
        ORDER BY cefr_level, word ASC
        LIMIT ${limit}`,
      [levels],
    );
    rows = res.rows;
  } else {
    // MIXED_OTHER: không có đặc trưng dataset để bổ sung — chỉ dùng từ bằng chứng.
    return [];
  }
  return rows.map((r: any) => r.word as string);
}

/**
 * Dựng drillWords cho một mẫu: HEADWORD của từ bằng chứng trước
 * (theo lượt sai giảm dần — thứ tự của group.words), sau đó bổ
 * sung từ dataset cùng đặc trưng tới mục tiêu DRILL_TARGET (trần
 * DRILL_MAX). Mọi từ đều qua fetchHeadwordMap nên drillWords
 * chỉ chứa khoá của word_definitions (đợt vá drill-FK); hai dạng
 * bề mặt cùng một lemma (walked/walking) khử trùng thành một
 * headword. Vẫn thiếu DRILL_MIN thì giữ nguyên số có được — FE
 * ẩn nút luyện.
 */
async function buildDrillWords(
  group: CandidateGroup,
  entriesByWord: Map<string, WordErrorEntry>,
): Promise<string[]> {
  const evidenceEntries = group.words
    .map((w) => entriesByWord.get(w))
    .filter((e): e is WordErrorEntry => e !== undefined);

  // Bổ sung chỉ cần khi bằng chứng (trước ánh xạ) chưa đủ mục
  // tiêu — ánh xạ chỉ thu hẹp thêm, không phình ra.
  const supplementWords =
    evidenceEntries.length < DRILL_TARGET
      ? await fetchSupplementCandidates(group.code, evidenceEntries)
      : [];

  const candidates = new Set<string>();
  for (const e of evidenceEntries) {
    candidates.add(e.word);
    if (e.headword) candidates.add(e.headword);
  }
  for (const s of supplementWords) candidates.add(s);
  const headwords = await fetchHeadwordMap([...candidates]);

  const drill: string[] = [];
  const pushHeadword = (hw: string | undefined): void => {
    if (hw && !drill.includes(hw)) drill.push(hw);
  };
  for (const e of evidenceEntries) {
    if (drill.length >= DRILL_MAX) break;
    pushHeadword(entryHeadword(e, headwords));
  }
  for (const s of supplementWords) {
    if (drill.length >= DRILL_TARGET) break;
    pushHeadword(headwords.get(s));
  }
  return drill;
}

// ─── Sinh chẩn đoán thuần luật (mục 4.6) ─────────────────────────

/**
 * Dựng chẩn đoán từ hồ sơ: tối đa 3 nhóm CÓ TÍN HIỆU mạnh nhất.
 * Cổng đã đạt nhưng không nhóm nào có tín hiệu (lỗi rải quá mỏng)
 * → một mẫu MIXED_OTHER từ các từ sai nặng nhất, để POST luôn có
 * chẩn đoán thật khi dữ kiện đã đủ cổng.
 */
export async function buildRuleDiagnosis(profile: ErrorProfile): Promise<DiagnosisPayload> {
  const entriesByWord = new Map(profile.words.map((e) => [e.word, e]));
  const signalGroups = profile.candidateGroups
    .filter((g) => g.signal)
    .sort(
      (a, b) =>
        groupSignalScore(b) - groupSignalScore(a) || a.code.localeCompare(b.code),
    )
    .slice(0, 3);

  const patterns: DiagnosisPattern[] = [];
  const topByOccurrences = [...profile.words].sort(
    (a, b) => b.totalOccurrences - a.totalOccurrences,
  );
  const fallbackWords = topByOccurrences.slice(0, 5);
  const groupsToUse: CandidateGroup[] =
    signalGroups.length > 0
      ? signalGroups
      : [
          {
            code: 'MIXED_OTHER' as const,
            words: fallbackWords.map((e) => e.word),
            occurrences: fallbackWords.reduce((s, e) => s + e.totalOccurrences, 0),
            signal: false,
          },
        ];

  for (const group of groupsToUse) {
    const evidenceEntries = group.words
      .map((w) => entriesByWord.get(w))
      .filter((e): e is WordErrorEntry => e !== undefined)
      .slice(0, 5);
    const text = PATTERN_TEXT[group.code];
    const examples = evidenceEntries.slice(0, 3).map((e) => e.word).join(', ');
    patterns.push({
      code: group.code,
      title: text.title,
      description: text.describe({
        wordCount: group.words.length,
        occurrences: group.occurrences,
        examples,
        windowDays: profile.windowDays,
      }),
      evidence: evidenceEntries.map((e) => ({
        word: e.word,
        occurrences: e.totalOccurrences,
        typedSample: e.typedSamples[0] ?? null,
      })),
      action: text.action,
      drillWords: await buildDrillWords(group, entriesByWord),
    });
  }

  const topTitle = patterns[0]?.title ?? 'chưa rõ mẫu';
  const summary =
    `Trong ${profile.windowDays} ngày qua, bạn gõ sai ${profile.gate.distinctWrongWords} từ khác nhau ` +
    `trong ${profile.gate.wrongOccurrences} lượt qua ${profile.gate.attempts} buổi luyện. ` +
    `Mẫu lỗi rõ nhất: ${topTitle.charAt(0).toLowerCase()}${topTitle.slice(1)}.`;
  return { summary: summary.slice(0, 200), patterns };
}

// ─── Đường AI (đợt 3): gọi + validate + retry → fallback ────────
//
// Server là TRỌNG TÀI CUỐI (mục 4.4): model chỉ được CHỌN mẫu
// trong taxonomy 8 mã + diễn giải; bằng chứng bị lọc về tập con
// của hồ sơ thật, số liệu gắn lại từ hồ sơ, drillWords phải
// resolve được trong dataset. Sai hợp đồng → gọi lại đúng 1 lần
// với nhắc lỗi cụ thể (mục 4.5); vẫn hỏng hoặc lời gọi ném lỗi
// (429 sau failover/timeout/5xx) → trả null để nơi gọi rơi về
// buildRuleDiagnosis. llm_calls đếm MỌI lần create() đã thực gọi,
// kể cả lần hỏng — ghi thẳng vào bản chẩn đoán đã lưu.

type DiagnosisClientFactory = (opts: {
  timeout: number;
  maxRetries: number;
  purpose: 'diagnosis';
}) => ChatClient;

let diagnosisClientFactory: DiagnosisClientFactory | null = null;

/** Chỉ dùng cho test: thay nhà máy tạo client chẩn đoán (null = dùng createChatClient thật). */
export function _setDiagnosisChatClientFactory(factory: DiagnosisClientFactory | null): void {
  diagnosisClientFactory = factory;
}

function createDiagnosisClient(): ChatClient {
  const opts = { timeout: 30_000, maxRetries: 1, purpose: 'diagnosis' as const };
  return diagnosisClientFactory ? diagnosisClientFactory(opts) : createChatClient(opts);
}

/**
 * Ngân sách token cho RIÊNG lời gọi chẩn đoán (đợt v1.1). Bản
 * tt02-v1 dùng 1200 theo thiết kế §4.2 — đủ cho Gemini nhưng
 * KHÔNG đủ cho đường Groq: model openai/gpt-oss-20b là model
 * SUY LUẬN, nó đốt 1198/1200 token vào trường reasoning và trả
 * content RỖNG (finish_reason 'length') → validate rớt 'not
 * valid JSON' → đường Groq rơi về chẩn đoán luật 100% (đo thật
 * ở phụ lục ca Groq của checkpoint đợt 3). Ca thật đó cần
 * ~1.247 completion token khi được cấp 4000; 3000 cho dư địa an
 * toàn. Chỉ áp tại điểm gọi chẩn đoán này — ngân sách của các
 * purpose khác (pipeline/dictionary) trong llm.ts không đổi.
 */
export const DIAGNOSIS_MAX_TOKENS = 3000;

const SUMMARY_MAX_CHARS = 200;
const TITLE_MAX_CHARS = 80;
const DESCRIPTION_MAX_CHARS = 240;
const ACTION_MAX_CHARS = 160;
const EVIDENCE_MAX_WORDS = 5;

/** Bóc markdown fences bọc quanh JSON (ca edge kinh điển của model). */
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
    // Lần bóc thứ hai: model chêm lời dẫn trước/sau JSON — lấy
    // đoạn từ '{' đầu tiên tới '}' cuối cùng rồi parse lại.
    const start = stripped.indexOf('{');
    const end = stripped.lastIndexOf('}');
    if (start >= 0 && end > start) {
      try {
        return { value: JSON.parse(stripped.slice(start, end + 1)) };
      } catch {
        /* rơi xuống lỗi chung bên dưới */
      }
    }
    return { error: 'reply was not valid JSON' };
  }
}

function truncateText(value: string, max: number): string {
  return value.length > max ? value.slice(0, max) : value;
}

/**
 * Dựng drillWords cho một mẫu DO AI ĐỀ XUẤT (mục 4.4): giữ các từ
 * AI gợi ý — ÁNH XẠ VỀ HEADWORD (đợt vá drill-FK: từ gợi ý là
 * dạng bề mặt như 'walked' thì luyện bằng lemma 'walk'; từ
 * không ánh xạ được vào word_definitions bị lọc) — tối đa
 * DRILL_MAX; chưa đủ DRILL_MIN thì server bù — headword của từ
 * bằng chứng trước, rồi từ dataset cùng đặc trưng (đường luật
 * như fallback) tới DRILL_TARGET. Vẫn thiếu thì giữ nguyên số
 * có được — FE ẩn nút luyện khi < DRILL_MIN.
 */
async function buildAiDrillWords(
  code: DiagnosisPatternCode,
  rawWords: unknown,
  evidence: DiagnosisEvidence[],
  entriesByWord: Map<string, WordErrorEntry>,
): Promise<string[]> {
  const suggested: string[] = [];
  if (Array.isArray(rawWords)) {
    for (const w of rawWords) {
      if (typeof w !== 'string') continue;
      const word = w.trim().toLowerCase();
      if (word && !suggested.includes(word)) suggested.push(word);
    }
  }

  const candidates = new Set<string>(suggested);
  for (const e of evidence) {
    candidates.add(e.word);
    const entry = entriesByWord.get(e.word);
    if (entry?.headword) candidates.add(entry.headword);
  }
  const headwords = await fetchHeadwordMap([...candidates]);

  const drill: string[] = [];
  const pushHeadword = (hw: string | undefined): void => {
    if (hw && !drill.includes(hw)) drill.push(hw);
  };
  for (const w of suggested) {
    if (drill.length >= DRILL_MAX) break;
    pushHeadword(headwords.get(w));
  }
  if (drill.length >= DRILL_MIN) return drill;

  for (const e of evidence) {
    if (drill.length >= DRILL_TARGET) break;
    const entry = entriesByWord.get(e.word);
    if (entry) pushHeadword(entryHeadword(entry, headwords));
  }
  if (drill.length < DRILL_TARGET) {
    const evidenceEntries = evidence
      .map((e) => entriesByWord.get(e.word))
      .filter((e): e is WordErrorEntry => e !== undefined);
    const supplements = await fetchSupplementCandidates(code, evidenceEntries);
    if (supplements.length > 0) {
      const supplementHeadwords = await fetchHeadwordMap(supplements);
      for (const word of supplements) {
        if (drill.length >= DRILL_TARGET) break;
        pushHeadword(supplementHeadwords.get(word));
      }
    }
  }
  return drill.slice(0, DRILL_MAX);
}

type AiValidation =
  | { ok: true; payload: DiagnosisPayload }
  | { ok: false; reason: string };

/**
 * Validate đầu ra AI theo bảng luật mục 4.4. Trả `reason` ngắn
 * (tiếng Anh) để nhét vào đoạn nhắc lỗi của lần gọi lại. Mẫu
 * không đạt (mã lạ / thiếu văn bản / bằng chứng sau lọc < 2 từ)
 * bị LOẠI; mọi mẫu đều rớt → cả phản hồi coi là không hợp lệ.
 */
export async function validateAiDiagnosis(
  raw: string,
  profile: ErrorProfile,
): Promise<AiValidation> {
  const parsed = parseAiJson(raw);
  if ('error' in parsed) return { ok: false, reason: parsed.error };
  const root = parsed.value;
  if (!root || typeof root !== 'object' || Array.isArray(root)) {
    return { ok: false, reason: 'reply was not a JSON object' };
  }
  const obj = root as Record<string, unknown>;
  const summary = typeof obj.summary === 'string' ? obj.summary.trim() : '';
  if (!summary) return { ok: false, reason: 'summary missing or empty' };
  if (!Array.isArray(obj.patterns) || obj.patterns.length === 0) {
    return { ok: false, reason: 'patterns missing or empty' };
  }

  const entriesByWord = new Map(profile.words.map((e) => [e.word, e]));
  const groupByCode = new Map(profile.candidateGroups.map((g) => [g.code, g]));

  const patterns: DiagnosisPattern[] = [];
  for (const item of obj.patterns) {
    if (patterns.length >= 3) break;
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
    const p = item as Record<string, unknown>;
    if (!isDiagnosisPatternCode(p.code)) continue; // mã lạ → loại mẫu
    const title = typeof p.title === 'string' ? p.title.trim() : '';
    const description = typeof p.description === 'string' ? p.description.trim() : '';
    const action = typeof p.action === 'string' ? p.action.trim() : '';
    if (!title || !description || !action) continue;

    // Bằng chứng: tập con của hồ sơ thật (từ trong danh sách từ
    // HOẶC thành viên nhóm ứng viên CÙNG MÃ) — từ bịa bị lọc.
    const allowed = new Set<string>([
      ...entriesByWord.keys(),
      ...(groupByCode.get(p.code)?.words ?? []),
    ]);
    const evidence: DiagnosisEvidence[] = [];
    const seen = new Set<string>();
    const rawEvidence = Array.isArray(p.evidenceWords) ? p.evidenceWords : [];
    for (const w of rawEvidence) {
      if (evidence.length >= EVIDENCE_MAX_WORDS) break;
      if (typeof w !== 'string') continue;
      const word = w.trim().toLowerCase();
      if (!word || seen.has(word) || !allowed.has(word)) continue;
      const entry = entriesByWord.get(word);
      if (!entry) continue;
      seen.add(word);
      // Số liệu gắn lại từ hồ sơ — KHÔNG tin số model tự khai.
      evidence.push({
        word,
        occurrences: entry.totalOccurrences,
        typedSample: entry.typedSamples[0] ?? null,
      });
    }
    if (evidence.length < 2) continue; // mẫu 1 từ bằng chứng là quá yếu → loại

    patterns.push({
      code: p.code,
      title: truncateText(title, TITLE_MAX_CHARS),
      description: truncateText(description, DESCRIPTION_MAX_CHARS),
      evidence,
      action: truncateText(action, ACTION_MAX_CHARS),
      drillWords: await buildAiDrillWords(p.code, p.drillWords, evidence, entriesByWord),
    });
  }

  if (patterns.length === 0) {
    return {
      ok: false,
      reason: 'no pattern survived validation (unknown code, missing text, or evidence outside the profile)',
    };
  }
  return {
    ok: true,
    payload: { summary: truncateText(summary, SUMMARY_MAX_CHARS), patterns },
  };
}

export interface AiDiagnosisOutcome {
  /** null = AI không dùng được sau mọi lần thử → nơi gọi dùng chẩn đoán luật. */
  payload: DiagnosisPayload | null;
  /** Số lần create() đã THỰC gọi (0 khi không tạo nổi client). */
  llmCalls: number;
}

/**
 * Gọi AI sinh chẩn đoán cho một hồ sơ (mục 4.2 + 4.5). Hàm này
 * KHÔNG BAO GIỜ ném: mọi thất bại (không tạo được client — thiếu
 * key; lỗi 429/timeout/5xx; đầu ra sai hợp đồng sau 2 lần) đều
 * về { payload: null, llmCalls } để nơi gọi rơi về luật.
 *
 * Kỷ luật thử lại (cụ thể hoá §4.5): lần 1 hỏng VÌ BẤT KỲ LÝ DO
 * gì (lời gọi ném lỗi hoặc đầu ra sai hợp đồng) đều được đúng 1
 * lần gọi lại; lần gọi lại cộng đoạn nhắc lỗi khi lần 1 CÓ phản
 * hồi văn bản sai hợp đồng — lần 1 ném lỗi (không có phản hồi)
 * thì gọi lại bằng prompt gốc.
 */
export async function tryGenerateAiDiagnosis(profile: ErrorProfile): Promise<AiDiagnosisOutcome> {
  let client: ChatClient;
  try {
    client = createDiagnosisClient();
  } catch (err) {
    console.error(
      '[TT-02] Không tạo được client LLM cho chẩn đoán — dùng chẩn đoán luật:',
      err instanceof Error ? err.message : String(err),
    );
    return { payload: null, llmCalls: 0 };
  }

  const userPrompt = buildDiagnosisUserPrompt(profile);
  let llmCalls = 0;
  let invalidReason: string | null = null;

  for (let attempt = 1; attempt <= 2; attempt++) {
    let raw: string;
    try {
      llmCalls++;
      const completion = await client.chat.completions.create({
        model: chatModel(),
        messages: [
          { role: 'system', content: DIAGNOSIS_SYSTEM_PROMPT },
          {
            role: 'user',
            content:
              attempt === 1 || invalidReason === null
                ? userPrompt
                : `${userPrompt}\n\n${buildDiagnosisRetryNote(invalidReason)}`,
          },
        ],
        temperature: 0.2,
        max_tokens: DIAGNOSIS_MAX_TOKENS,
      });
      raw = completion?.choices?.[0]?.message?.content ?? '';
    } catch (err) {
      console.error(
        `[TT-02] Lời gọi AI chẩn đoán lần ${attempt} lỗi — ${attempt < 2 ? 'gọi lại' : 'rơi về chẩn đoán luật'}:`,
        err instanceof Error ? err.message : String(err),
      );
      invalidReason = null;
      continue;
    }

    let validation: AiValidation;
    try {
      validation = await validateAiDiagnosis(raw, profile);
    } catch (err) {
      // Validate có truy vấn DB (resolve drillWords) — lỗi tầng
      // dữ liệu ở đây cũng chỉ là một lần thử hỏng, không được
      // phép biến thành lỗi cho user (bất biến của hàm này).
      console.error(
        `[TT-02] Validate đầu ra AI chẩn đoán lần ${attempt} lỗi — ${attempt < 2 ? 'gọi lại' : 'rơi về chẩn đoán luật'}:`,
        err instanceof Error ? err.message : String(err),
      );
      invalidReason = null;
      continue;
    }
    if (validation.ok) return { payload: validation.payload, llmCalls };
    invalidReason = validation.reason;
    console.error(
      `[TT-02] Đầu ra AI chẩn đoán lần ${attempt} không hợp lệ (${validation.reason}) — ${attempt < 2 ? 'gọi lại với nhắc lỗi' : 'rơi về chẩn đoán luật'}`,
    );
  }
  return { payload: null, llmCalls };
}

// ─── Đọc/ghi bản chẩn đoán đã lưu ───────────────────────────────

interface DiagnosisRow {
  id: string;
  window_days: number;
  period_end: string;
  source: 'ai' | 'rules';
  prompt_version: string | null;
  result: DiagnosisPayload | null;
  created_at: Date | string;
  /** Mốc sinh GẦN NHẤT (UPSERT force sinh lại chỉ cập nhật cột này) — đợt vá drill-FK. */
  updated_at: Date | string | null;
}

/** Bản ready mới nhất của profile (GET chỉ trả bản ready — mục 2.2). */
async function fetchLatestReadyDiagnosis(profileId: string): Promise<DiagnosisRow | null> {
  const { rows } = await pool.query(
    `SELECT id, window_days, period_end::text AS period_end, source, prompt_version,
            result, created_at, updated_at
       FROM typing_error_diagnoses
      WHERE profile_id = $1 AND status = 'ready'
      ORDER BY created_at DESC
      LIMIT 1`,
    [profileId],
  );
  return (rows[0] as DiagnosisRow | undefined) ?? null;
}

/** Bản ready của đúng (cửa sổ, kỳ) hiện tại — khoá cache của POST. */
async function fetchDiagnosisForPeriod(
  profileId: string,
  windowDays: number,
  periodEnd: string,
): Promise<DiagnosisRow | null> {
  const { rows } = await pool.query(
    `SELECT id, window_days, period_end::text AS period_end, source, prompt_version,
            result, created_at, updated_at
       FROM typing_error_diagnoses
      WHERE profile_id = $1 AND status = 'ready' AND window_days = $2 AND period_end = $3::date
      ORDER BY created_at DESC
      LIMIT 1`,
    [profileId, windowDays, periodEnd],
  );
  return (rows[0] as DiagnosisRow | undefined) ?? null;
}

/** Số attempt có chi tiết lỗi MỚI kể từ một mốc — thành phần (b) của cờ stale. */
async function countDetailedAttemptsSince(profileId: string, since: Date | string): Promise<number> {
  const { rows } = await pool.query(
    `SELECT COUNT(DISTINCT attempt_id)::int AS n
       FROM attempt_word_errors
      WHERE profile_id = $1 AND created_at > $2`,
    [profileId, since],
  );
  return Number(rows[0]?.n ?? 0);
}

/**
 * Cờ stale tất định (mục 4.1): bản chẩn đoán thành cũ khi (a) kỳ
 * của nó khác kỳ hiện tại (period_end ≠ hôm nay theo Saigon), HOẶC
 * (b) có ≥ 2 attempt mới có chi tiết lỗi kể từ lúc sinh GẦN NHẤT.
 * Mốc sinh gần nhất là updated_at (đợt vá drill-FK): UPSERT khi
 * force sinh lại giữ nguyên created_at của lần tạo đầu — bám
 * created_at làm generatedAt hiện sai thời điểm và stale tính
 * cả attempt đã nằm TRƯỚC lần sinh lại gần nhất.
 */
export async function isDiagnosisStale(
  profileId: string,
  row: Pick<DiagnosisRow, 'period_end' | 'created_at'> & {
    updated_at?: Date | string | null;
  },
  now: Date = new Date(),
): Promise<boolean> {
  if (row.period_end !== saigonToday(now)) return true;
  const fresh = await countDetailedAttemptsSince(profileId, row.updated_at ?? row.created_at);
  return fresh >= 2;
}

function toDiagnosisView(row: DiagnosisRow, stale: boolean): DiagnosisView | null {
  if (!row.result) return null;
  return {
    id: row.id,
    windowDays: Number(row.window_days),
    source: row.source,
    promptVersion: row.prompt_version,
    generatedAt: new Date(row.updated_at ?? row.created_at).toISOString(),
    stale,
    summary: row.result.summary,
    patterns: row.result.patterns,
  };
}

// ─── Logic hai endpoint ──────────────────────────────────────────

/**
 * GET: trạng thái tươi — cổng tính từ dữ kiện hiện tại, bản chẩn
 * đoán ready mới nhất kèm cờ stale (nếu có). Không sinh gì mới.
 */
export async function getDiagnosisState(
  profileId: string,
  now: Date = new Date(),
): Promise<DiagnosisStateBody> {
  const profile = await buildErrorProfile(profileId, now);
  const row = await fetchLatestReadyDiagnosis(profileId);
  const diagnosis = row
    ? toDiagnosisView(row, await isDiagnosisStale(profileId, row, now))
    : null;
  return {
    status: profile.gate.passed ? 'ready' : 'insufficient',
    gate: profile.gate,
    diagnosis,
  };
}

// ─── Trần chẩn đoán lại (force) — INP-04 ─────────────────────
//
// POST với force: true bỏ qua cache của kỳ và sinh lại bằng
// LLM (tối đa DIAGNOSIS_MAX_TOKENS token/lần) — trước đây là
// đường AI duy nhất không trần. Hai chốt dưới đây áp ở
// generateDiagnosis, CHỈ cho lượt force và CHỈ sau khi cổng
// dữ liệu đã đạt; lượt không-force giữ nguyên tuyệt đối.

/**
 * Trần số lần force sinh lại thật mỗi ngày/hồ sơ — khớp khuôn
 * QUIZ_DAILY_LIMIT = 5 bộ/ngày của TT-03 (articleQuiz.ts);
 * ngày tính theo Asia/Saigon (saigonToday), nguồn đếm là bảng
 * typing_diagnosis_force_usage (migration 045).
 */
export const DIAGNOSIS_FORCE_DAILY_LIMIT = 5;
/**
 * Cooldown tối thiểu giữa hai lần force của một hồ sơ: 10
 * phút chặn vòng lặp bấm "Chẩn đoán lại" liên tục — kể cả khi
 * trần ngày chưa chạm, mỗi lần sinh lại đều tốn quota LLM
 * dùng chung toàn hệ thống.
 */
export const DIAGNOSIS_FORCE_COOLDOWN_MS = 10 * 60 * 1000;

/** Thân lỗi cho các nhánh 429 — đúng shape lỗi toàn app `{ error: { code, message } }`. */
export interface DiagnosisErrorBody {
  error: { code: string; message: string };
}

export type GenerateDiagnosisOutcome =
  | { httpStatus: 200 | 201; body: DiagnosisStateBody }
  | { httpStatus: 429; body: DiagnosisErrorBody };

/**
 * POST theo sự kiện (mục 4.1):
 * - Chưa đủ dữ liệu → 200 insufficient + tiến độ (KHÔNG lưu).
 * - Đã có bản ready cho (cửa sổ, kỳ) hiện tại và không force →
 *   200 với bản cache (cached: true), không sinh lại.
 * - Ngược lại → sinh mới: AI TRƯỚC (đợt 3 — prompt tt02-v1.1,
 *   validate + 1 lần gọi lại), hỏng thì rơi về THUẦN LUẬT (đợt
 *   2); ghi đè cùng kỳ qua UNIQUE (profile_id, window_days,
 *   period_end), trả 201. Bản lưu ghi source thật ('ai'/'rules'),
 *   prompt_version ('tt02-v1.1' chỉ khi AI), và llm_calls = số
 *   lần gọi LLM đã THỰC tốn (kể cả khi rơi về luật).
 * - Riêng lượt force (INP-04): sau khi cổng đã đạt, áp trần
 *   5 lần sinh lại/ngày + cooldown 10 phút giữa hai lần force
 *   (bảng typing_diagnosis_force_usage, migration 045) — vi
 *   phạm → 429 với shape lỗi toàn app, không sinh gì, không
 *   đếm thêm. Chỉ lượt force sinh lại THẬT mới tăng đếm.
 */
export async function generateDiagnosis(
  profileId: string,
  force: boolean,
  now: Date = new Date(),
): Promise<GenerateDiagnosisOutcome> {
  const profile = await buildErrorProfile(profileId, now);
  if (!profile.gate.passed) {
    return {
      httpStatus: 200,
      body: { status: 'insufficient', gate: profile.gate, diagnosis: null },
    };
  }

  const periodEnd = saigonToday(now);
  if (force) {
    // Thứ tự chốt: TRẦN NGÀY TRƯỚC, cooldown sau — thông điệp
    // hết lượt trong ngày là dứt khoát (chờ sang ngày mới),
    // đáng báo hơn việc còn phải chờ vài phút; và khi cả hai
    // cùng chạm, user nhận đúng lý do không tự hết theo thời
    // gian chờ ngắn.
    const usageRes = await pool.query(
      `SELECT force_count FROM typing_diagnosis_force_usage
        WHERE profile_id = $1 AND day = $2::date`,
      [profileId, periodEnd],
    );
    const forceCountToday = Number(usageRes.rows[0]?.force_count ?? 0);
    if (forceCountToday >= DIAGNOSIS_FORCE_DAILY_LIMIT) {
      return {
        httpStatus: 429,
        body: {
          error: {
            code: 'DIAGNOSIS_FORCE_DAILY_LIMIT',
            message: `Bạn đã dùng hết ${DIAGNOSIS_FORCE_DAILY_LIMIT} lần chẩn đoán lại trong hôm nay. Hãy quay lại vào ngày mai để chẩn đoán lại.`,
          },
        },
      };
    }

    // Cooldown đọc last_forced_at MỚI NHẤT qua MỌI ngày: lần
    // force cuối ngày hôm trước vẫn phải chặn đầu ngày hôm sau.
    const lastRes = await pool.query(
      `SELECT MAX(last_forced_at) AS last_forced_at FROM typing_diagnosis_force_usage
        WHERE profile_id = $1`,
      [profileId],
    );
    const lastForcedRaw = lastRes.rows[0]?.last_forced_at as Date | string | null | undefined;
    if (lastForcedRaw) {
      const elapsedMs = now.getTime() - new Date(lastForcedRaw).getTime();
      if (elapsedMs < DIAGNOSIS_FORCE_COOLDOWN_MS) {
        const waitMinutes = Math.max(
          1,
          Math.ceil((DIAGNOSIS_FORCE_COOLDOWN_MS - elapsedMs) / 60_000),
        );
        return {
          httpStatus: 429,
          body: {
            error: {
              code: 'DIAGNOSIS_FORCE_COOLDOWN',
              message: `Bạn vừa chẩn đoán lại cách đây chưa lâu. Vui lòng chờ thêm ${waitMinutes} phút rồi hãy chẩn đoán lại.`,
            },
          },
        };
      }
    }
  }

  if (!force) {
    const cached = await fetchDiagnosisForPeriod(profileId, profile.windowDays, periodEnd);
    if (cached) {
      const view = toDiagnosisView(cached, false);
      if (view) {
        return {
          httpStatus: 200,
          body: { status: 'ready', gate: profile.gate, diagnosis: view, cached: true },
        };
      }
    }
  }

  const ai = await tryGenerateAiDiagnosis(profile);
  const useAi = ai.payload !== null;
  const payload = ai.payload ?? (await buildRuleDiagnosis(profile));
  const source = useAi ? 'ai' : 'rules';
  const provider = useAi ? llmProvider() : null;
  const model = useAi ? chatModel() : null;
  const promptVersion = useAi ? PROMPT_VERSION : null;
  // Vị trí tham số $4/$5 (input_summary/result) GIỮ NGUYÊN như
  // đợt 2 — các trường nguồn sinh cộng ở $6–$10.
  const { rows } = await pool.query(
    `INSERT INTO typing_error_diagnoses
       (profile_id, window_days, period_end, status, source, provider, model, prompt_version,
        input_summary, result, llm_calls)
     VALUES ($1, $2, $3::date, 'ready', $6, $7, $8, $9, $4, $5, $10)
     ON CONFLICT (profile_id, window_days, period_end) DO UPDATE SET
       status = 'ready', source = EXCLUDED.source, provider = EXCLUDED.provider,
       model = EXCLUDED.model, prompt_version = EXCLUDED.prompt_version,
       input_summary = EXCLUDED.input_summary, result = EXCLUDED.result,
       llm_calls = EXCLUDED.llm_calls, updated_at = now()
     RETURNING id, window_days, period_end::text AS period_end, source, prompt_version, result, created_at, updated_at`,
    [
      profileId,
      profile.windowDays,
      periodEnd,
      JSON.stringify(profile),
      JSON.stringify(payload),
      source,
      provider,
      model,
      promptVersion,
      ai.llmCalls,
    ],
  );
  const row = rows[0] as DiagnosisRow;
  if (force) {
    // INP-04: chỉ tăng đếm khi lượt force đã sinh lại THẬT và
    // bản chẩn đoán đã ghi thành công (lượt bị chặn 429 không
    // tới được đây; lượt không-force không đếm). Ghi chẩn
    // đoán ở trên là query đơn — service này không mở
    // transaction — nên UPSERT bộ đếm đặt ngay sau nó trong
    // cùng luồng ghi, cùng khuôn exercise_ai_usage/tts_usage.
    await pool.query(
      `INSERT INTO typing_diagnosis_force_usage (profile_id, day, force_count, last_forced_at)
       VALUES ($1, $2::date, 1, now())
       ON CONFLICT (profile_id, day)
       DO UPDATE SET force_count = typing_diagnosis_force_usage.force_count + 1,
                     last_forced_at = now()`,
      [profileId, periodEnd],
    );
  }
  return {
    httpStatus: 201,
    body: {
      status: 'ready',
      gate: profile.gate,
      diagnosis: toDiagnosisView(row, false),
      cached: false,
    },
  };
}
