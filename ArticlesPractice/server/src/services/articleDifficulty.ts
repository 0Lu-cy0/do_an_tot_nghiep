/**
 * articleDifficulty — TT-04: hồ sơ độ khó của bài + cấp hiệu lực
 * của người học + phán quyết cá nhân hoá. Thiết kế:
 * TT04-THIET-KE-TRIEN-KHAI.md (điểm trung thực trung tâm ở mục 2).
 *
 * NGUYÊN TẮC CỐT LÕI (không được phá):
 *  - 0 LLM ở bất kỳ đâu: toàn bộ là thống kê thuần trên dataset +
 *    timestamp Whisper.
 *  - CHỈ từ có cấp CHUẨN (word_definitions.cefr_suggested = false và
 *    cefr_level IS NOT NULL) mới được định cấp bài. Lô mở rộng mang
 *    cấp gợi ý máy (67% dồn C1) bị loại hoàn toàn khỏi phép suy
 *    nhãn — chỉ được đếm vào suggestedShare để minh bạch.
 *  - Phán quyết (về người học) thận trọng hơn nhãn (thống kê của
 *    bài): bằng chứng chuẩn quá mỏng (standardCoverage < 0,40) thì
 *    phán quyết rút về 'unknown' dù nhãn vẫn hiện kèm dấu ước lượng.
 *
 * Phân tầng: hàm THUẦN (buildProfile/verdictForProfile) nhận dữ kiện
 * đã đọc — test được không cần DB; hàm DB mỏng (resolve theo lô,
 * đọc/ghi article_difficulty, getEffectiveLevel) bọc quanh.
 */

import { pool } from '../db';
import { analyzeContentWords, type ContentSurface } from './contentWords';

// ─── Hằng số thuật toán (tham số hiệu chỉnh — mục 10/R3) ─────

/** Phiên bản thuật toán: tăng khi luật tính đổi → hồ sơ cũ bị coi
 *  là cũ và tự tính lại lười ở lần đọc kế tiếp (thiết kế 5.3).
 *  v2 (CEFR GĐ1, 2026-10-26): rổ cấp chuẩn đổi do 11.814 từ lọt
 *  manifest được đặt lại cefr_suggested=true trên production —
 *  luật tính không đổi nhưng dữ kiện rổ đổi, hồ sơ cũ phải tính lại.
 *  v3 (CEFR GĐ2, 2026-10-26): 2.185 từ thông dụng ngoài khung được
 *  gán lại cefr_level theo bằng chứng và rổ chuẩn đổi thành viên
 *  (9.910 → 9.843) — dữ kiện cấp + rổ đổi, hồ sơ cũ phải tính lại. */
export const ALGO_VERSION = 3;

/** Phân vị suy nhãn: cấp nhỏ nhất mà tỉ lệ tích luỹ từ chuẩn ở
 *  cấp ≤ L đạt ngưỡng này (mục 3.4 — "85% kho từ chuẩn của bài nằm
 *  trong tầm cấp L trở xuống"). */
export const LEVEL_PERCENTILE = 0.85;

/** Số từ chuẩn phân biệt tối thiểu để được kết luận cấp (mục 3.4). */
export const MIN_STANDARD_DISTINCT = 20;

/** standardCoverage dưới ngưỡng này → nhãn là ước lượng
 *  (lowConfidence) và phán quyết rút về trung tính (mục 2.2/3.5). */
export const LOW_COVERAGE_THRESHOLD = 0.4;

/** Tầng suy cấp người học (mục 4.1): cấp cao nhất có ít nhất ngần
 *  này từ chuẩn ĐÃ THUỘC, hoặc ngần này từ chuẩn ĐÃ GẶP. */
export const DERIVED_MASTERED_MIN = 20;
export const DERIVED_SEEN_MIN = 50;

/** Cấp mặc định khi trắng dữ kiện — tiền lệ game theo cấp (mục 4.1). */
export const DEFAULT_LEVEL = 'A2';

/** Trần backfill lười mỗi request đọc (mục 5.3). */
export const LAZY_COMPUTE_BUDGET = 10;

export const CEFR_ORDER = ['A1', 'A2', 'B1', 'B2', 'C1', 'C2'] as const;
export type CefrLevelCode = (typeof CEFR_ORDER)[number];

export function isCefrLevel(value: unknown): value is CefrLevelCode {
  return typeof value === 'string' && (CEFR_ORDER as readonly string[]).includes(value);
}

function levelIndex(level: string): number {
  return (CEFR_ORDER as readonly string[]).indexOf(level);
}

// ─── Kiểu dữ kiện ─────────────────────────────────────────────

export interface SegmentTiming {
  text: string;
  startTime: number;
  endTime: number;
}

/** Siêu dữ kiện dataset của một headword đã resolve. */
export interface WordMeta {
  cefrLevel: string | null;
  cefrSuggested: boolean;
  /** Có ít nhất một thẻ kỳ thi/học thuật đã kiểm chứng nguồn. */
  tagged: boolean;
}

/** Hồ sơ độ khó KHÁCH QUAN của bài (phần lưu DB — migration 026). */
export interface DifficultyProfileData {
  level: string | null;
  /** Phân bố cấp trên từ PHÂN BIỆT rổ standard: {"A1": n, ...}. */
  distribution: Record<string, number>;
  standardDistinct: number;
  distinctContent: number;
  totalTokens: number;
  speechWpm: number | null;
  outsideRate: number | null;
  suggestedShare: number | null;
  standardCoverage: number | null;
  properNounCount: number;
  /** Từ gợi ý nhưng có thẻ đã kiểm chứng (phân tích — mục 2.3). */
  taggedSuggestedCount: number;
}

export type LevelSource = 'declared' | 'derived' | 'default';

export interface EffectiveLevel {
  level: string;
  source: LevelSource;
}

export type Verdict = 'fit' | 'slightly_hard' | 'too_hard' | 'unknown';

/** Shape trả về client (thiết kế 6.1). */
export interface ApiDifficulty {
  level: string | null;
  speechWpm: number | null;
  outsideRate: number | null;
  suggestedShare: number | null;
  standardCoverage: number | null;
  lowConfidence: boolean;
  verdict: Verdict;
  effectiveLevel: string;
  levelSource: LevelSource;
}

// ─── Thuật toán thuần ─────────────────────────────────────────

/**
 * Suy nhãn cấp theo quy tắc phân vị (mục 3.4): đếm từ PHÂN BIỆT rổ
 * standard theo cấp; nhãn = cấp nhỏ nhất L mà tỉ lệ tích luỹ các
 * cấp ≤ L đạt ≥ LEVEL_PERCENTILE. Dưới MIN_STANDARD_DISTINCT từ
 * chuẩn → null (không đủ bằng chứng để kết luận).
 */
export function levelFromDistribution(
  distribution: Record<string, number>,
  standardDistinct: number
): string | null {
  if (standardDistinct < MIN_STANDARD_DISTINCT) return null;
  let cumulative = 0;
  for (const level of CEFR_ORDER) {
    cumulative += distribution[level] ?? 0;
    if (cumulative / standardDistinct >= LEVEL_PERCENTILE) return level;
  }
  return null;
}

/**
 * Dựng hồ sơ từ segments + bản đồ resolve (surface → headword+meta,
 * null = ngoài dataset). Từ phân biệt được đếm theo HEADWORD sau
 * resolve (walked/walking cùng một mục từ vựng — độ khó của bài nằm
 * ở kho từ nó đòi hỏi, mục 3.4); từ ngoài dataset đếm theo surface.
 */
export function buildProfile(
  segments: SegmentTiming[],
  resolvedBySurface: Map<string, { headword: string; meta: WordMeta } | null>
): DifficultyProfileData {
  const analysis = analyzeContentWords(segments.map((s) => s.text));

  const headwordMeta = new Map<string, WordMeta>();
  let outsideDistinct = 0;
  for (const surface of analysis.surfaces) {
    const resolved = resolvedBySurface.get(surface.surface) ?? null;
    if (!resolved) {
      outsideDistinct += 1;
    } else if (!headwordMeta.has(resolved.headword)) {
      headwordMeta.set(resolved.headword, resolved.meta);
    }
  }

  let standardDistinct = 0;
  let suggestedDistinct = 0;
  let ungradedDistinct = 0;
  let taggedSuggestedCount = 0;
  const distribution: Record<string, number> = {};
  for (const meta of headwordMeta.values()) {
    if (meta.cefrSuggested) {
      suggestedDistinct += 1;
      if (meta.tagged) taggedSuggestedCount += 1;
    } else if (meta.cefrLevel) {
      standardDistinct += 1;
      distribution[meta.cefrLevel] = (distribution[meta.cefrLevel] ?? 0) + 1;
    } else {
      ungradedDistinct += 1;
    }
  }

  const distinctContent =
    standardDistinct + suggestedDistinct + ungradedDistinct + outsideDistinct;
  const ratio = (n: number): number | null =>
    distinctContent > 0 ? n / distinctContent : null;

  // Tốc độ nói (mục 3.5): tổng token / tổng THỜI LƯỢNG NÓI — cộng
  // dồn (end − start) của các segment hợp lệ để loại khoảng lặng
  // giữa các câu; tổng này ≤ 0 thì lùi về MAX(end_time); vẫn ≤ 0
  // thì không có timestamp dùng được → null.
  let speechSeconds = 0;
  let maxEnd = 0;
  for (const seg of segments) {
    const start = Number(seg.startTime);
    const end = Number(seg.endTime);
    if (Number.isFinite(end)) maxEnd = Math.max(maxEnd, end);
    if (Number.isFinite(start) && Number.isFinite(end) && end > start) {
      speechSeconds += end - start;
    }
  }
  const durationSeconds = speechSeconds > 0 ? speechSeconds : maxEnd;
  const speechWpm =
    durationSeconds > 0 ? Math.round((analysis.totalTokens / durationSeconds) * 60) : null;

  return {
    level: levelFromDistribution(distribution, standardDistinct),
    distribution,
    standardDistinct,
    distinctContent,
    totalTokens: analysis.totalTokens,
    speechWpm,
    outsideRate: ratio(outsideDistinct),
    suggestedShare: ratio(suggestedDistinct),
    standardCoverage: ratio(standardDistinct),
    properNounCount: analysis.properNounCount,
    taggedSuggestedCount,
  };
}

/** lowConfidence theo đúng định nghĩa 3.5: độ phủ chuẩn < 0,40. */
export function isLowConfidence(data: DifficultyProfileData): boolean {
  return data.standardCoverage !== null && data.standardCoverage < LOW_COVERAGE_THRESHOLD;
}

/**
 * Phán quyết cá nhân hoá (mục 6.1): gap = idx(cấp bài) − idx(cấp
 * hiệu lực) → ≤ 0 'fit' · 1 'slightly_hard' · ≥ 2 'too_hard'.
 * level null hoặc lowConfidence → 'unknown' (phán quyết thận trọng
 * hơn nhãn — mục 2.2.3).
 */
export function verdictForProfile(data: DifficultyProfileData, effectiveLevel: string): Verdict {
  if (!data.level || isLowConfidence(data)) return 'unknown';
  const gap = levelIndex(data.level) - levelIndex(effectiveLevel);
  if (gap <= 0) return 'fit';
  if (gap === 1) return 'slightly_hard';
  return 'too_hard';
}

/** Gắn phán quyết + cấp hiệu lực thành shape API (mục 6.1). */
export function toApiDifficulty(
  data: DifficultyProfileData,
  effective: EffectiveLevel
): ApiDifficulty {
  return {
    level: data.level,
    speechWpm: data.speechWpm,
    outsideRate: data.outsideRate,
    suggestedShare: data.suggestedShare,
    standardCoverage: data.standardCoverage,
    lowConfidence: isLowConfidence(data),
    verdict: verdictForProfile(data, effective.level),
    effectiveLevel: effective.level,
    levelSource: effective.source,
  };
}

// ─── Resolve theo lô (DB) ─────────────────────────────────────

/**
 * Resolve mọi surface về headword + meta dataset bằng 3–4 truy vấn
 * cho cả lô (khuôn resolveHeadwords/pickArticleWords): khớp thẳng
 * word_definitions thắng; trượt thì biến hình qua word_forms theo
 * priority, lemma đầu tiên có mục thật thắng. Meta lấy từ dòng của
 * headword thắng cuộc; thẻ (word_tags) chỉ tra cho headword gợi ý
 * (phục vụ taggedSuggestedCount — mục 2.3).
 */
export async function resolveSurfaces(
  surfaces: ContentSurface[]
): Promise<Map<string, { headword: string; meta: WordMeta } | null>> {
  const resolved = new Map<string, { headword: string; meta: WordMeta } | null>();
  for (const s of surfaces) resolved.set(s.surface, null);
  if (surfaces.length === 0) return resolved;

  const allCandidates = [...new Set(surfaces.flatMap((s) => s.candidates))];
  if (allCandidates.length === 0) return resolved;

  const defRes = await pool.query(
    `SELECT word, cefr_level, cefr_suggested FROM word_definitions WHERE word = ANY($1::text[])`,
    [allCandidates]
  );
  const defByWord = new Map<string, { cefrLevel: string | null; cefrSuggested: boolean }>();
  for (const row of defRes.rows) {
    defByWord.set(row.word as string, {
      cefrLevel: (row.cefr_level as string | null) ?? null,
      cefrSuggested: row.cefr_suggested === true,
    });
  }

  // Ứng viên trượt khớp thẳng → đường biến hình.
  const misses = allCandidates.filter((c) => !defByWord.has(c));
  const lemmasByForm = new Map<string, string[]>();
  if (misses.length > 0) {
    let formRows: Array<{ form: string; lemma: string }> = [];
    try {
      const formRes = await pool.query(
        `SELECT form, lemma FROM word_forms
          WHERE form = ANY($1::text[]) AND lemma <> form
          ORDER BY priority ASC`,
        [misses]
      );
      formRows = formRes.rows;
    } catch (err) {
      // Bảng word_forms lỗi/thiếu: coi như không có ứng viên biến
      // hình (tiền lệ resolveHeadwords) — các từ đó rơi rổ outside.
      console.error('[Difficulty] word_forms batch lookup error:', (err as Error).message);
    }
    const lemmaSet = new Set<string>();
    for (const row of formRows) {
      const arr = lemmasByForm.get(row.form) ?? [];
      if (!arr.includes(row.lemma)) arr.push(row.lemma);
      lemmasByForm.set(row.form, arr);
      lemmaSet.add(row.lemma);
    }
    const lemmaMisses = [...lemmaSet].filter((l) => !defByWord.has(l));
    if (lemmaMisses.length > 0) {
      const lemmaRes = await pool.query(
        `SELECT word, cefr_level, cefr_suggested FROM word_definitions WHERE word = ANY($1::text[])`,
        [lemmaMisses]
      );
      for (const row of lemmaRes.rows) {
        defByWord.set(row.word as string, {
          cefrLevel: (row.cefr_level as string | null) ?? null,
          cefrSuggested: row.cefr_suggested === true,
        });
      }
    }
  }

  const pickHeadword = (surface: ContentSurface): string | null => {
    for (const candidate of surface.candidates) {
      if (defByWord.has(candidate)) return candidate;
      for (const lemma of lemmasByForm.get(candidate) ?? []) {
        if (defByWord.has(lemma)) return lemma;
      }
    }
    return null;
  };

  const suggestedHeadwords = new Set<string>();
  for (const surface of surfaces) {
    const headword = pickHeadword(surface);
    if (!headword) continue;
    const def = defByWord.get(headword)!;
    resolved.set(surface.surface, {
      headword,
      meta: { cefrLevel: def.cefrLevel, cefrSuggested: def.cefrSuggested, tagged: false },
    });
    if (def.cefrSuggested) suggestedHeadwords.add(headword);
  }

  if (suggestedHeadwords.size > 0) {
    try {
      const tagRes = await pool.query(
        `SELECT DISTINCT word FROM word_tags WHERE word = ANY($1::text[])`,
        [[...suggestedHeadwords]]
      );
      const tagged = new Set<string>(tagRes.rows.map((r: any) => r.word as string));
      for (const entry of resolved.values()) {
        if (entry && tagged.has(entry.headword)) entry.meta.tagged = true;
      }
    } catch (err) {
      // Thẻ là bằng chứng phân tích phụ trợ (mục 2.3) — lỗi tra thẻ
      // không được làm hỏng phép tính chính; tagged giữ false.
      console.error('[Difficulty] word_tags lookup error:', (err as Error).message);
    }
  }

  return resolved;
}

// ─── Đọc/ghi hồ sơ (DB) ───────────────────────────────────────

interface DifficultyRow {
  algo_version: number;
  level: string | null;
  distribution: Record<string, number> | string;
  standard_distinct: number;
  distinct_content: number;
  total_tokens: number;
  speech_wpm: number | null;
  outside_rate: number | null;
  suggested_share: number | null;
  standard_coverage: number | null;
  proper_noun_count: number;
  tagged_suggested_count: number;
}

function rowToProfile(row: DifficultyRow): DifficultyProfileData {
  return {
    level: row.level,
    distribution:
      typeof row.distribution === 'string' ? JSON.parse(row.distribution) : row.distribution ?? {},
    standardDistinct: row.standard_distinct,
    distinctContent: row.distinct_content,
    totalTokens: row.total_tokens,
    speechWpm: row.speech_wpm,
    outsideRate: row.outside_rate,
    suggestedShare: row.suggested_share,
    standardCoverage: row.standard_coverage,
    properNounCount: row.proper_noun_count,
    taggedSuggestedCount: row.tagged_suggested_count ?? 0,
  };
}

const PROFILE_COLUMNS = `algo_version, level, distribution, standard_distinct,
  distinct_content, total_tokens, speech_wpm, outside_rate, suggested_share,
  standard_coverage, proper_noun_count, tagged_suggested_count`;

/** Tính hồ sơ cho một bài từ segments trong DB (không ghi). Bài
 *  không tồn tại → null. */
export async function computeProfileForArticle(
  articleId: string
): Promise<DifficultyProfileData | null> {
  const segRes = await pool.query(
    `SELECT text, start_time, end_time FROM segments
      WHERE article_id = $1 ORDER BY sort_order ASC`,
    [articleId]
  );
  const articleRes = await pool.query(`SELECT id FROM practice_articles WHERE id = $1`, [articleId]);
  if (articleRes.rows.length === 0) return null;

  const segments: SegmentTiming[] = segRes.rows.map((r: any) => ({
    text: String(r.text ?? ''),
    startTime: Number(r.start_time),
    endTime: Number(r.end_time),
  }));

  const analysis = analyzeContentWords(segments.map((s) => s.text));
  const resolved = await resolveSurfaces(analysis.surfaces);
  return buildProfile(segments, resolved);
}

/** Tính + lưu hồ sơ (upsert). Dùng cho hook lúc lưu bài và backfill. */
export async function computeAndStoreDifficulty(
  articleId: string
): Promise<DifficultyProfileData | null> {
  const data = await computeProfileForArticle(articleId);
  if (!data) return null;
  await pool.query(
    `INSERT INTO article_difficulty (
       article_id, algo_version, level, distribution, standard_distinct,
       distinct_content, total_tokens, speech_wpm, outside_rate,
       suggested_share, standard_coverage, proper_noun_count,
       tagged_suggested_count, computed_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, now())
     ON CONFLICT (article_id) DO UPDATE SET
       algo_version = EXCLUDED.algo_version,
       level = EXCLUDED.level,
       distribution = EXCLUDED.distribution,
       standard_distinct = EXCLUDED.standard_distinct,
       distinct_content = EXCLUDED.distinct_content,
       total_tokens = EXCLUDED.total_tokens,
       speech_wpm = EXCLUDED.speech_wpm,
       outside_rate = EXCLUDED.outside_rate,
       suggested_share = EXCLUDED.suggested_share,
       standard_coverage = EXCLUDED.standard_coverage,
       proper_noun_count = EXCLUDED.proper_noun_count,
       tagged_suggested_count = EXCLUDED.tagged_suggested_count,
       computed_at = now()`,
    [
      articleId,
      ALGO_VERSION,
      data.level,
      JSON.stringify(data.distribution),
      data.standardDistinct,
      data.distinctContent,
      data.totalTokens,
      data.speechWpm,
      data.outsideRate,
      data.suggestedShare,
      data.standardCoverage,
      data.properNounCount,
      data.taggedSuggestedCount,
    ]
  );
  return data;
}

/** Đọc hồ sơ đã lưu; chưa có dòng hoặc version cũ → null. */
export async function getStoredProfile(
  articleId: string
): Promise<DifficultyProfileData | null> {
  const res = await pool.query(
    `SELECT ${PROFILE_COLUMNS} FROM article_difficulty WHERE article_id = $1`,
    [articleId]
  );
  if (res.rows.length === 0) return null;
  const row = res.rows[0] as DifficultyRow;
  if (row.algo_version !== ALGO_VERSION) return null;
  return rowToProfile(row);
}

/** Hồ sơ của một bài, tính lười khi thiếu/cũ (đường đọc chi tiết). */
export async function ensureDifficulty(
  articleId: string
): Promise<DifficultyProfileData | null> {
  const stored = await getStoredProfile(articleId);
  if (stored) return stored;
  return computeAndStoreDifficulty(articleId);
}

/**
 * Hồ sơ cho một DANH SÁCH bài với trần tính lười (mục 5.3): bài đã
 * có hồ sơ tươi thì dùng ngay; bài thiếu/cũ được tính trong request
 * này tối đa `budget` bài, phần còn lại trả null (tự đầy ở các lần
 * đọc sau). Một truy vấn đọc cho cả danh sách.
 */
export async function ensureDifficulties(
  articleIds: string[],
  budget: number = LAZY_COMPUTE_BUDGET
): Promise<Map<string, DifficultyProfileData | null>> {
  const out = new Map<string, DifficultyProfileData | null>();
  for (const id of articleIds) out.set(id, null);
  if (articleIds.length === 0) return out;

  const res = await pool.query(
    `SELECT article_id, ${PROFILE_COLUMNS} FROM article_difficulty
      WHERE article_id = ANY($1::uuid[])`,
    [articleIds]
  );
  const fresh = new Set<string>();
  for (const row of res.rows as Array<DifficultyRow & { article_id: string }>) {
    if (row.algo_version === ALGO_VERSION) {
      out.set(row.article_id, rowToProfile(row));
      fresh.add(row.article_id);
    }
  }

  let remaining = budget;
  for (const id of articleIds) {
    if (remaining <= 0) break;
    if (fresh.has(id)) continue;
    remaining -= 1;
    try {
      out.set(id, await computeAndStoreDifficulty(id));
    } catch (err) {
      // Backfill lười là best-effort: một bài tính lỗi không được
      // làm hỏng cả danh sách — bài đó trả null như chưa tính.
      console.error(`[Difficulty] Lazy compute failed for article ${id}:`, err);
      out.set(id, null);
    }
  }
  return out;
}

// ─── Cấp hiệu lực của người học (lai ba tầng — mục 4) ────────

/**
 * 1. Khai báo (vocab_study_settings.current_level) thắng tuyệt đối.
 * 2. Chưa khai báo: suy từ tiến độ từ vựng CHỈ ĐẾM TỪ CẤP CHUẨN —
 *    cấp cao nhất có ≥ DERIVED_MASTERED_MIN từ chuẩn đã thuộc hoặc
 *    ≥ DERIVED_SEEN_MIN từ chuẩn đã gặp (một truy vấn riêng của
 *    TT-04: getProgress của TT-01 không lọc gợi ý nên không dùng lại).
 * 3. Trắng dữ kiện: mặc định A2 (tiền lệ game theo cấp).
 */
export async function getEffectiveLevel(profileId: string): Promise<EffectiveLevel> {
  const declaredRes = await pool.query(
    `SELECT current_level FROM vocab_study_settings WHERE profile_id = $1`,
    [profileId]
  );
  const declared = declaredRes.rows[0]?.current_level as string | null | undefined;
  if (declared && isCefrLevel(declared)) {
    return { level: declared, source: 'declared' };
  }

  const countsRes = await pool.query(
    `SELECT wd.cefr_level AS level,
            COUNT(*)::int AS seen,
            COUNT(*) FILTER (WHERE uv.learning_state = 'MASTERED')::int AS mastered
       FROM user_vocabularies uv
       JOIN word_definitions wd ON wd.word = uv.word
      WHERE uv.profile_id = $1
        AND wd.cefr_suggested = false
        AND wd.cefr_level IS NOT NULL
      GROUP BY wd.cefr_level`,
    [profileId]
  );
  const byLevel = new Map<string, { seen: number; mastered: number }>();
  for (const row of countsRes.rows) {
    byLevel.set(row.level as string, {
      seen: Number(row.seen) || 0,
      mastered: Number(row.mastered) || 0,
    });
  }
  for (let i = CEFR_ORDER.length - 1; i >= 0; i -= 1) {
    const level = CEFR_ORDER[i];
    const counts = byLevel.get(level);
    if (counts && (counts.mastered >= DERIVED_MASTERED_MIN || counts.seen >= DERIVED_SEEN_MIN)) {
      return { level, source: 'derived' };
    }
  }

  return { level: DEFAULT_LEVEL, source: 'default' };
}
