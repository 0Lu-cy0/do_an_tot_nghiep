/**
 * TT-02 đợt 2 — HỒ SƠ LỖI THUẦN LUẬT (TT02-THIET-KE-TRIEN-KHAI.md
 * mục 3). Tổng hợp chi tiết lỗi theo từ (attempt_word_errors, đợt 1)
 * trong cửa sổ 7 ngày — tự nới 28 ngày khi 7 ngày chưa đạt cổng —
 * thành:
 *   - bộ đếm CỔNG dữ liệu tối thiểu (mục 3.1),
 *   - danh sách từ sai kèm ĐẶC TRƯNG hình thái/CEFR tính trước
 *     (mục 3.2),
 *   - NHÓM ỨNG VIÊN theo taxonomy 8 mã do server sở hữu (mục 3.3 +
 *     4.7) — đầu vào rút gọn cho AI ở đợt 3 và là nguồn trực tiếp
 *     của chẩn đoán fallback thuần luật (typingDiagnosis.ts).
 *
 * MỘT NGUỒN SỰ THẬT DUY NHẤT: GET hiển thị tiến độ, POST dựng chẩn
 * đoán và (đợt 3) prompt AI đều nhìn cùng hồ sơ này. Mọi heuristic
 * đều là heuristic và được ghi nhãn như vậy trong comment; mọi số
 * liệu đều do server tính từ dữ kiện thật của user — AI không được
 * bịa số (kỷ luật mục 4.4).
 *
 * Ngày/cửa sổ tính theo Asia/Saigon (khớp saigonToday của TT-01).
 */

import { pool } from '../db';
import { saigonToday } from './vocabSessions';

// ─── Hằng số đã chốt (mục 3.1 + quyết định user 2026-10-24) ─────

export const PRIMARY_WINDOW_DAYS = 7;
export const EXTENDED_WINDOW_DAYS = 28;

/** Cổng tối thiểu: đồng thời cả ba mới đủ dữ kiện chẩn đoán. */
export const GATE_THRESHOLDS = {
  attempts: 3,
  wrongOccurrences: 30,
  distinctWrongWords: 10,
} as const;

/** Hồ sơ chỉ mang tối đa 40 từ sai nặng nhất (mục 3.4). */
export const MAX_PROFILE_WORDS = 40;

/** Nhóm ứng viên có TÍN HIỆU khi đủ cả hai (mục 3.3). */
export const GROUP_SIGNAL_MIN_WORDS = 3;
export const GROUP_SIGNAL_MIN_OCCURRENCES = 5;

// ─── Taxonomy 8 mã (server sở hữu — mục 4.7) ─────────────────────

export type DiagnosisPatternCode =
  | 'PAST_ED'
  | 'LONG_MULTISYLLABLE'
  | 'SILENT_LETTER'
  | 'DOUBLE_LETTER'
  | 'IE_EI'
  | 'SUFFIX_COMPLEX'
  | 'ABOVE_LEVEL'
  | 'MIXED_OTHER';

/** Thứ tự taxonomy cố định — dùng làm thứ tự hoà khi sắp xếp. */
export const PATTERN_CODES: readonly DiagnosisPatternCode[] = [
  'PAST_ED',
  'LONG_MULTISYLLABLE',
  'SILENT_LETTER',
  'DOUBLE_LETTER',
  'IE_EI',
  'SUFFIX_COMPLEX',
  'ABOVE_LEVEL',
  'MIXED_OTHER',
] as const;

export function isDiagnosisPatternCode(value: unknown): value is DiagnosisPatternCode {
  return typeof value === 'string' && (PATTERN_CODES as readonly string[]).includes(value);
}

// ─── CEFR ────────────────────────────────────────────────────────

export const CEFR_ORDER = ['A1', 'A2', 'B1', 'B2', 'C1', 'C2'] as const;

/** Hạng số của một cấp CEFR (A1=1 … C2=6); null khi không rõ cấp. */
export function cefrRank(level: string | null | undefined): number | null {
  if (!level) return null;
  const idx = (CEFR_ORDER as readonly string[]).indexOf(level);
  return idx >= 0 ? idx + 1 : null;
}

// ─── Cổng dữ liệu ────────────────────────────────────────────────

export interface ErrorGateCounts {
  /** Số attempt CÓ ghi chi tiết lỗi trong cửa sổ. */
  attempts: number;
  /** Tổng lượt từ chốt-sai (SUM occurrences). */
  wrongOccurrences: number;
  /** Số từ phân biệt bị sai. */
  distinctWrongWords: number;
}

export interface ErrorGate extends ErrorGateCounts {
  thresholds: typeof GATE_THRESHOLDS;
  passed: boolean;
}

/** Đánh giá cổng từ bộ đếm thô — cả ba thành phần phải cùng đạt. */
export function evaluateGate(counts: ErrorGateCounts): ErrorGate {
  return {
    ...counts,
    thresholds: GATE_THRESHOLDS,
    passed:
      counts.attempts >= GATE_THRESHOLDS.attempts &&
      counts.wrongOccurrences >= GATE_THRESHOLDS.wrongOccurrences &&
      counts.distinctWrongWords >= GATE_THRESHOLDS.distinctWrongWords,
  };
}

// ─── Đặc trưng thuần luật cho một từ (mục 3.2) ───────────────────

/**
 * Ước lượng số âm tiết: đếm nhóm nguyên âm liên tiếp, trừ một 'e'
 * câm ở cuối từ (khi còn trên một nhóm). CHỈ là heuristic phục vụ
 * cờ isMultisyllable — không phải số âm tiết sư phạm.
 */
export function estimateSyllables(word: string): number {
  const groups = word.toLowerCase().match(/[aeiouy]+/g);
  let count = groups ? groups.length : 0;
  if (count > 1 && /[^aeiouy]e$/.test(word.toLowerCase())) count -= 1;
  return Math.max(count, word.length > 0 ? 1 : 0);
}

/**
 * Mẫu chữ câm — DANH SÁCH ĐÓNG viết tại chỗ (không chép từ tài liệu
 * ngoài): kn-/wr-/gn-/ps-/mn- ở đầu, -mb ở cuối, cụm ght, và 'l' câm
 * trong alk/alm (walk, talk, calm…). Heuristic: khớp mẫu không đảm
 * bảo chữ đó câm trong mọi từ, chỉ đủ làm tín hiệu nhóm.
 */
const SILENT_LETTER_PATTERNS: readonly RegExp[] = [
  /^kn/, /^wr/, /^gn/, /^ps/, /^mn/, /mb$/, /ght/, /alk/, /alm/,
];

/** Đuôi phức tạp — danh sách đóng (mục 3.2). */
const SUFFIX_PATTERN = /(tion|sion|ough|augh|ious|eous|ous|ture|sure)$/;

/**
 * Cặp từ dễ nhầm — danh sách đóng tự viết (~15 cặp). Chỉ gán cờ khi
 * TỪ ĐÍCH thuộc một cặp; lỗi gõ-theo-bài không chứng minh được
 * "nhầm nghĩa" nên cờ này chỉ là tín hiệu nhóm yếu cho IE_EI
 * (cảnh báo trung thực ở mục 4.7 của thiết kế).
 */
const CONFUSABLE_PAIRS: readonly (readonly [string, string])[] = [
  ['their', 'there'],
  ["your", "you're"],
  ["its", "it's"],
  ['then', 'than'],
  ['to', 'too'],
  ['were', 'where'],
  ['lose', 'loose'],
  ['quite', 'quiet'],
  ['affect', 'effect'],
  ['accept', 'except'],
  ['advice', 'advise'],
  ['weather', 'whether'],
  ['hear', 'here'],
  ['know', 'no'],
  ['principal', 'principle'],
];
const CONFUSABLE_WORDS = new Set(CONFUSABLE_PAIRS.flatMap((p) => [...p]));

export interface ErrorZone {
  /** Phần ba của từ chứa vị trí lệch đầu tiên so với mẫu gõ sai; null khi chưa suy ra được. */
  firstDeviation: 'start' | 'middle' | 'end' | null;
  /** Mẫu gõ ngắn hơn từ đích (thiếu ký tự). */
  missingChars: boolean;
  /** Mẫu gõ dài hơn từ đích (thừa ký tự). */
  extraChars: boolean;
}

/**
 * Vùng lỗi từ cặp (từ đích, mẫu gõ sai đại diện): vị trí lệch đầu
 * tiên thuộc phần ba nào của từ + cờ thiếu/thừa ký tự. Không có mẫu
 * → firstDeviation null, hai cờ false.
 */
export function errorZoneFor(word: string, typedSample: string | null): ErrorZone {
  if (!typedSample) return { firstDeviation: null, missingChars: false, extraChars: false };
  const target = word.toLowerCase();
  const typed = typedSample.toLowerCase();
  const missingChars = typed.length < target.length;
  const extraChars = typed.length > target.length;
  if (target.length === 0) return { firstDeviation: null, missingChars, extraChars };
  let idx = 0;
  while (idx < target.length && idx < typed.length && target[idx] === typed[idx]) idx++;
  if (idx >= target.length && idx >= typed.length) {
    // Mẫu trùng hệt từ đích (không nên xảy ra với dữ kiện lỗi) — không có vị trí lệch.
    return { firstDeviation: null, missingChars, extraChars };
  }
  const ratio = idx / target.length;
  const firstDeviation = ratio < 1 / 3 ? 'start' : ratio < 2 / 3 ? 'middle' : 'end';
  return { firstDeviation, missingChars, extraChars };
}

/**
 * Dạng quá khứ của `word` (lemma) là QUY TẮC (+ed/+d/nhân đôi phụ
 * âm/y→ied) hay BẤT QUY TẮC — suy từ cặp (word, lemma) của
 * word_forms, không cần bảng phụ.
 */
export function pastKindFor(word: string, lemma: string): 'regular' | 'irregular' {
  const w = word.toLowerCase();
  const l = lemma.toLowerCase();
  if (w === `${l}ed`) return 'regular';
  if (l.endsWith('e') && w === `${l}d`) return 'regular';
  if (/[^aeiou]y$/.test(l) && w === `${l.slice(0, -1)}ied`) return 'regular';
  // Nhân đôi phụ âm cuối: stop → stopped, plan → planned (CVC).
  if (/[^aeiou][aeiou][^aeiouwxy]$/.test(l) && w === `${l}${l[l.length - 1]}ed`) return 'regular';
  return 'irregular';
}

/** Thông tin dataset của một từ sai — đầu vào tra cứu cho đặc trưng. */
export interface WordDatasetInfo {
  /** Cấp CEFR theo headword (fallback theo chính từ); null khi không có mục/không gắn cấp. */
  cefrLevel: string | null;
  /** Cờ cấp GỢI Ý máy (024) — bằng chứng ABOVE_LEVEL phải loại các từ này (mục 3.3). */
  cefrSuggested: boolean;
  /** Từ (hoặc headword của nó) có mục trong word_definitions hay resolve được qua word_forms. */
  inDataset: boolean;
  /** Các lemma mà word là dạng quá khứ/quá khứ phân từ của chúng (word_forms, lemma ≠ word). */
  pastLemmas: string[];
}

export interface WordErrorFeatures {
  cefrLevel: string | null;
  cefrSuggested: boolean;
  inDataset: boolean;
  length: number;
  syllableEstimate: number;
  /** length ≥ 8 hoặc ước lượng ≥ 3 âm tiết (điều kiện nhóm LONG_MULTISYLLABLE). */
  isMultisyllable: boolean;
  endsEd: boolean;
  isPastForm: boolean;
  pastKind: 'regular' | 'irregular' | null;
  hasDoubleLetter: boolean;
  silentLetterPattern: boolean;
  ieEiPattern: boolean;
  suffixPattern: boolean;
  hasApostrophe: boolean;
  confusablePair: boolean;
  errorZone: ErrorZone;
}

/**
 * Tính đặc trưng cho một từ sai. Hàm THUẦN: mọi tra cứu dataset do
 * buildErrorProfile làm theo lô rồi truyền vào qua `info`.
 * `typedSample` là mẫu đại diện (lần lệch nhiều nhất) để tính vùng lỗi.
 */
export function extractWordFeatures(
  word: string,
  typedSample: string | null,
  info: WordDatasetInfo,
): WordErrorFeatures {
  const w = word.toLowerCase();
  const syllableEstimate = estimateSyllables(w);
  const isPastForm = info.pastLemmas.length > 0;
  const pastKind = isPastForm
    ? info.pastLemmas.some((lemma) => pastKindFor(w, lemma) === 'regular')
      ? 'regular'
      : 'irregular'
    : null;
  return {
    cefrLevel: info.cefrLevel,
    cefrSuggested: info.cefrSuggested,
    inDataset: info.inDataset,
    length: w.length,
    syllableEstimate,
    isMultisyllable: w.length >= 8 || syllableEstimate >= 3,
    endsEd: /ed$/.test(w),
    isPastForm,
    pastKind,
    hasDoubleLetter: /(.)\1/.test(w.replace(/[^a-z]/g, '')),
    silentLetterPattern: SILENT_LETTER_PATTERNS.some((re) => re.test(w)),
    ieEiPattern: w.includes('ie') || w.includes('ei'),
    suffixPattern: SUFFIX_PATTERN.test(w),
    hasApostrophe: w.includes("'"),
    confusablePair: CONFUSABLE_WORDS.has(w),
    errorZone: errorZoneFor(w, typedSample),
  };
}

// ─── Hồ sơ lỗi ───────────────────────────────────────────────────

export interface WordErrorEntry {
  /** Dạng bề mặt đã chuẩn hoá (khoá trong attempt_word_errors). */
  word: string;
  /** Mục từ điển đã resolve lúc ghi attempt; null = ngoài dataset. */
  headword: string | null;
  /** Tối đa 2 mẫu gõ sai khác nhau (ưu tiên mẫu của lần lệch nhiều vị trí nhất). */
  typedSamples: string[];
  totalErrorPositions: number;
  totalOccurrences: number;
  attemptCount: number;
  /** Tiêu đề bài của lần xuất hiện gần nhất; null khi bài đã bị xoá/không tra được. */
  lastArticleTitle: string | null;
  features: WordErrorFeatures;
}

export interface CandidateGroup {
  code: DiagnosisPatternCode;
  /** Các từ thành viên, sắp theo tổng lượt sai giảm dần. */
  words: string[];
  /** Tổng lượt sai của cả nhóm. */
  occurrences: number;
  /** ≥ 3 từ phân biệt VÀ ≥ 5 lượt sai (mục 3.3). */
  signal: boolean;
}

export interface ErrorProfile {
  windowDays: number;
  gate: ErrorGate;
  /** Tối đa MAX_PROFILE_WORDS từ, sắp theo tổng vị trí lệch giảm dần. Chỉ có khi cổng đạt. */
  words: WordErrorEntry[];
  /** Mọi nhóm có ít nhất một từ thành viên, theo thứ tự taxonomy. Chỉ có khi cổng đạt. */
  candidateGroups: CandidateGroup[];
  /**
   * Số từ vượt ngưỡng "trên trình độ" nhưng bị LOẠI khỏi bằng chứng
   * ABOVE_LEVEL vì cấp của chúng là cấp gợi ý máy — ghi vào hồ sơ
   * để truy vết hàng rào trung thực (mục 3.3).
   */
  aboveLevelSuggestedExcluded: number;
}

/**
 * Cấp trung vị theo lượt sai: hạng CEFR mà tại đó tổng lượt sai
 * tích luỹ đạt một nửa — "trình độ lỗi điển hình" của hồ sơ. Chỉ
 * tính trên các từ CÓ cấp (kể cả cấp gợi ý — đây là mô tả hồ sơ,
 * hàng rào bằng chứng nằm ở khâu chọn thành viên ABOVE_LEVEL).
 */
export function medianCefrRankByOccurrences(entries: readonly WordErrorEntry[]): number | null {
  const byRank = new Map<number, number>();
  let total = 0;
  for (const e of entries) {
    const rank = cefrRank(e.features.cefrLevel);
    if (rank === null) continue;
    byRank.set(rank, (byRank.get(rank) ?? 0) + e.totalOccurrences);
    total += e.totalOccurrences;
  }
  if (total === 0) return null;
  let cumulative = 0;
  for (const rank of [...byRank.keys()].sort((a, b) => a - b)) {
    cumulative += byRank.get(rank)!;
    if (cumulative >= total / 2) return rank;
  }
  return null;
}

/**
 * Dựng nhóm ứng viên từ danh sách từ đã có đặc trưng. "Trên trình
 * độ" (định nghĩa vận hành, mục 3.3): cấp của từ cao hơn cấp cao
 * nhất user đang bật học trong vocab_study_settings.cefr_levels
 * ít nhất 1 bậc, HOẶC cao hơn cấp trung vị theo lượt sai ít nhất
 * 2 bậc. Chỉ từ có cấp CHUẨN (cefrSuggested = false) mới là thành
 * viên bằng chứng của ABOVE_LEVEL.
 */
export function buildCandidateGroups(
  entries: readonly WordErrorEntry[],
  enabledLevels: readonly string[],
): { groups: CandidateGroup[]; aboveLevelSuggestedExcluded: number } {
  const enabledRanks = enabledLevels
    .map((l) => cefrRank(l))
    .filter((r): r is number => r !== null);
  const maxEnabledRank = enabledRanks.length > 0 ? Math.max(...enabledRanks) : null;
  const medianRank = medianCefrRankByOccurrences(entries);

  const isAboveLevel = (e: WordErrorEntry): boolean => {
    const rank = cefrRank(e.features.cefrLevel);
    if (rank === null) return false;
    if (maxEnabledRank !== null && rank >= maxEnabledRank + 1) return true;
    if (medianRank !== null && rank >= medianRank + 2) return true;
    return false;
  };

  const membership: Record<DiagnosisPatternCode, WordErrorEntry[]> = {
    PAST_ED: [],
    LONG_MULTISYLLABLE: [],
    SILENT_LETTER: [],
    DOUBLE_LETTER: [],
    IE_EI: [],
    SUFFIX_COMPLEX: [],
    ABOVE_LEVEL: [],
    MIXED_OTHER: [],
  };
  let aboveLevelSuggestedExcluded = 0;
  const groupedSomewhere = new Set<string>();

  for (const e of entries) {
    const f = e.features;
    const memberOf: DiagnosisPatternCode[] = [];
    if (f.endsEd || f.isPastForm) memberOf.push('PAST_ED');
    if (f.isMultisyllable) memberOf.push('LONG_MULTISYLLABLE');
    if (f.silentLetterPattern) memberOf.push('SILENT_LETTER');
    if (f.hasDoubleLetter) memberOf.push('DOUBLE_LETTER');
    if (f.ieEiPattern || f.confusablePair) memberOf.push('IE_EI');
    if (f.suffixPattern) memberOf.push('SUFFIX_COMPLEX');
    if (isAboveLevel(e)) {
      if (f.cefrSuggested) {
        aboveLevelSuggestedExcluded++;
      } else {
        memberOf.push('ABOVE_LEVEL');
      }
    }
    for (const code of memberOf) {
      membership[code].push(e);
      groupedSomewhere.add(e.word);
    }
  }
  // MIXED_OTHER: phần còn lại không thuộc nhóm nào ở trên.
  for (const e of entries) {
    if (!groupedSomewhere.has(e.word)) membership.MIXED_OTHER.push(e);
  }

  const groups: CandidateGroup[] = [];
  for (const code of PATTERN_CODES) {
    const members = [...membership[code]].sort(
      (a, b) => b.totalOccurrences - a.totalOccurrences || a.word.localeCompare(b.word),
    );
    if (members.length === 0) continue;
    const occurrences = members.reduce((sum, e) => sum + e.totalOccurrences, 0);
    groups.push({
      code,
      words: members.map((e) => e.word),
      occurrences,
      signal:
        members.length >= GROUP_SIGNAL_MIN_WORDS &&
        occurrences >= GROUP_SIGNAL_MIN_OCCURRENCES,
    });
  }
  return { groups, aboveLevelSuggestedExcluded };
}

// ─── Đọc DB: cửa sổ, cổng, tổng hợp ──────────────────────────────

/**
 * Mốc bắt đầu cửa sổ theo Asia/Saigon: 00:00 (giờ Saigon) của ngày
 * (hôm nay − windowDays + 1). Trả ISO kèm offset +07:00 để
 * PostgreSQL so sánh timestamptz chính xác.
 */
export function windowCutoffIso(windowDays: number, now: Date = new Date()): string {
  const today = saigonToday(now); // 'YYYY-MM-DD' theo Saigon
  const [y, m, d] = today.split('-').map(Number);
  const start = new Date(Date.UTC(y, m - 1, d - (windowDays - 1)));
  const ys = start.getUTCFullYear();
  const ms = String(start.getUTCMonth() + 1).padStart(2, '0');
  const ds = String(start.getUTCDate()).padStart(2, '0');
  return `${ys}-${ms}-${ds}T00:00:00+07:00`;
}

/** Bộ đếm cổng của một cửa sổ (đếm trên attempt_word_errors). */
export async function fetchGateCounts(
  profileId: string,
  windowDays: number,
  now: Date = new Date(),
): Promise<ErrorGateCounts> {
  const { rows } = await pool.query(
    `SELECT COUNT(DISTINCT attempt_id)::int AS attempts,
            COALESCE(SUM(occurrences), 0)::int AS wrong_occurrences,
            COUNT(DISTINCT word)::int AS distinct_words
       FROM attempt_word_errors
      WHERE profile_id = $1 AND created_at >= $2`,
    [profileId, windowCutoffIso(windowDays, now)],
  );
  const row = rows[0] ?? {};
  return {
    attempts: Number(row.attempts ?? 0),
    wrongOccurrences: Number(row.wrong_occurrences ?? 0),
    distinctWrongWords: Number(row.distinct_words ?? 0),
  };
}

interface AggregatedWordRow {
  word: string;
  headword: string | null;
  typedSamples: string[];
  totalErrorPositions: number;
  totalOccurrences: number;
  attemptCount: number;
  lastArticleTitle: string | null;
}

/** Tổng hợp theo từ trong cửa sổ (GROUP BY word) — tối đa MAX_PROFILE_WORDS từ nặng nhất. */
async function fetchAggregatedWords(
  profileId: string,
  windowDays: number,
  now: Date,
): Promise<AggregatedWordRow[]> {
  const { rows } = await pool.query(
    `SELECT e.word AS word,
            MAX(e.headword) AS headword,
            COALESCE(SUM(e.error_positions), 0)::int AS total_error_positions,
            COALESCE(SUM(e.occurrences), 0)::int AS total_occurrences,
            COUNT(DISTINCT e.attempt_id)::int AS attempt_count,
            (ARRAY_AGG(e.typed_sample ORDER BY e.error_positions DESC)
               FILTER (WHERE e.typed_sample IS NOT NULL))[1:2] AS typed_samples,
            (ARRAY_AGG(e.article_id ORDER BY e.created_at DESC))[1] AS last_article_id
       FROM attempt_word_errors e
      WHERE e.profile_id = $1 AND e.created_at >= $2
      GROUP BY e.word
      ORDER BY total_error_positions DESC, e.word ASC
      LIMIT ${MAX_PROFILE_WORDS}`,
    [profileId, windowCutoffIso(windowDays, now)],
  );

  // Tiêu đề bài gần nhất của mỗi từ: một truy vấn lô theo các
  // article_id đã thu (bài có thể đã bị xoá → title null).
  const articleIds = [
    ...new Set(rows.map((r: any) => r.last_article_id as string | null).filter(Boolean)),
  ] as string[];
  const titles = new Map<string, string>();
  if (articleIds.length > 0) {
    const titleRes = await pool.query(
      'SELECT id, title FROM practice_articles WHERE id = ANY($1)',
      [articleIds],
    );
    for (const r of titleRes.rows as any[]) titles.set(r.id as string, r.title as string);
  }

  return rows.map((r: any) => ({
    word: r.word as string,
    headword: (r.headword as string | null) ?? null,
    typedSamples: Array.isArray(r.typed_samples) ? (r.typed_samples as string[]) : [],
    totalErrorPositions: Number(r.total_error_positions ?? 0),
    totalOccurrences: Number(r.total_occurrences ?? 0),
    attemptCount: Number(r.attempt_count ?? 0),
    lastArticleTitle: r.last_article_id ? (titles.get(r.last_article_id as string) ?? null) : null,
  }));
}

/**
 * Tra dataset theo lô cho các từ đã tổng hợp: cấp CEFR (theo
 * headword, fallback theo chính từ) + dạng quá khứ qua word_forms.
 * Đúng 2 truy vấn cho cả hồ sơ — không N+1.
 */
async function fetchDatasetInfo(
  aggregated: readonly AggregatedWordRow[],
): Promise<Map<string, WordDatasetInfo>> {
  const result = new Map<string, WordDatasetInfo>();
  if (aggregated.length === 0) return result;

  const lookupKeys = new Set<string>();
  for (const row of aggregated) {
    lookupKeys.add(row.headword ?? row.word);
    lookupKeys.add(row.word);
  }
  const keys = [...lookupKeys];

  const defsRes = await pool.query(
    'SELECT word, cefr_level, cefr_suggested FROM word_definitions WHERE word = ANY($1)',
    [keys],
  );
  const defs = new Map<string, { cefrLevel: string | null; cefrSuggested: boolean }>();
  for (const r of defsRes.rows as any[]) {
    defs.set(r.word as string, {
      cefrLevel: (r.cefr_level as string | null) ?? null,
      cefrSuggested: r.cefr_suggested === true,
    });
  }

  const formsRes = await pool.query(
    `SELECT form, lemma FROM word_forms
      WHERE form = ANY($1) AND pos = 'verb'
        AND form_class IN ('past', 'past_participle') AND lemma <> form`,
    [aggregated.map((r) => r.word)],
  );
  const pastLemmas = new Map<string, string[]>();
  for (const r of formsRes.rows as any[]) {
    const list = pastLemmas.get(r.form as string) ?? [];
    list.push(r.lemma as string);
    pastLemmas.set(r.form as string, list);
  }

  for (const row of aggregated) {
    const def = defs.get(row.headword ?? row.word) ?? defs.get(row.word);
    result.set(row.word, {
      cefrLevel: def?.cefrLevel ?? null,
      cefrSuggested: def?.cefrSuggested ?? false,
      inDataset: row.headword !== null || defs.has(row.word),
      pastLemmas: pastLemmas.get(row.word) ?? [],
    });
  }
  return result;
}

/** Cấp CEFR user đang bật học (mặc định toàn bộ khi chưa có dòng cấu hình). */
async function fetchEnabledLevels(profileId: string): Promise<string[]> {
  const { rows } = await pool.query(
    'SELECT cefr_levels FROM vocab_study_settings WHERE profile_id = $1',
    [profileId],
  );
  const levels = rows[0]?.cefr_levels;
  if (Array.isArray(levels) && levels.length > 0) return levels as string[];
  return [...CEFR_ORDER];
}

/**
 * Dựng hồ sơ lỗi đầy đủ cho một profile:
 * - Cửa sổ 7 ngày đạt cổng → dùng 7 ngày.
 * - Chưa đạt → tính lại trên 28 ngày (cổng + từ đều theo 28 ngày).
 * - Cổng không đạt ở cả 28 ngày → hồ sơ rút gọn (chỉ gate, không
 *   từ/nhóm) — GET/POST trả insufficient từ chính bộ đếm này.
 */
export async function buildErrorProfile(
  profileId: string,
  now: Date = new Date(),
): Promise<ErrorProfile> {
  const counts7 = await fetchGateCounts(profileId, PRIMARY_WINDOW_DAYS, now);
  let windowDays: number = PRIMARY_WINDOW_DAYS;
  let gate = evaluateGate(counts7);
  if (!gate.passed) {
    const counts28 = await fetchGateCounts(profileId, EXTENDED_WINDOW_DAYS, now);
    const gate28 = evaluateGate(counts28);
    if (gate28.passed) {
      windowDays = EXTENDED_WINDOW_DAYS;
      gate = gate28;
    } else {
      // Chưa đủ ở cả hai cửa sổ: báo theo cửa sổ RỘNG (tiến độ cao
      // nhất user đã đạt) để FE hiển thị số thiếu trung thực nhất.
      return {
        windowDays: EXTENDED_WINDOW_DAYS,
        gate: gate28,
        words: [],
        candidateGroups: [],
        aboveLevelSuggestedExcluded: 0,
      };
    }
  }

  const aggregated = await fetchAggregatedWords(profileId, windowDays, now);
  const datasetInfo = await fetchDatasetInfo(aggregated);
  const enabledLevels = await fetchEnabledLevels(profileId);

  const words: WordErrorEntry[] = aggregated.map((row) => {
    const info = datasetInfo.get(row.word) ?? {
      cefrLevel: null,
      cefrSuggested: false,
      inDataset: row.headword !== null,
      pastLemmas: [],
    };
    return {
      word: row.word,
      headword: row.headword,
      typedSamples: row.typedSamples,
      totalErrorPositions: row.totalErrorPositions,
      totalOccurrences: row.totalOccurrences,
      attemptCount: row.attemptCount,
      lastArticleTitle: row.lastArticleTitle,
      features: extractWordFeatures(row.word, row.typedSamples[0] ?? null, info),
    };
  });

  const { groups, aboveLevelSuggestedExcluded } = buildCandidateGroups(words, enabledLevels);
  return { windowDays, gate, words, candidateGroups: groups, aboveLevelSuggestedExcluded };
}
