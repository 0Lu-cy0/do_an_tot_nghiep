/**
 * Dictionary service for Word Chain module
 * Cache-first lookup: DB → Free Dictionary API + AI translate → cache
 * Spec: FR-09, FR-10, FR-11, EH-06, EH-07
 */

import { pool } from '../../db';
import { chatModel, createChatClient, type ChatClient } from '../../pipeline/llm';
import { LruCache } from '../../services/lruCache';
import {
  isWordTagKey,
  getWordTagsWithCounts,
  type WordTagWithCount,
} from '../../services/wordTags';
import { audioGainFor } from '../../data/audioGains';

// ─── Rate Limiter (in-memory, per IP/userId) ───────────────

interface RateLimitEntry {
  count: number;
  resetAt: number;
}

const rateLimitMap = new Map<string, RateLimitEntry>();

const RATE_LIMIT_WINDOW_MS = 60_000; // 1 minute
const RATE_LIMIT_MAX = parseInt(process.env.WORDCHAIN_DICTIONARY_RATE_LIMIT ?? '30', 10);

function checkRateLimit(key: string): boolean {
  const now = Date.now();
  const entry = rateLimitMap.get(key);

  if (!entry || now > entry.resetAt) {
    rateLimitMap.set(key, { count: 1, resetAt: now + RATE_LIMIT_WINDOW_MS });
    return true; // allowed
  }

  if (entry.count >= RATE_LIMIT_MAX) {
    return false; // blocked
  }

  entry.count++;
  return true; // allowed
}

/**
 * Số giây client nên chờ trước khi tra tiếp với cùng key (cho
 * header Retry-After khi route trả 429 — P2-14/G9: trước đây
 * 429 của route tra từ không kèm Retry-After nên client không
 * có căn cứ để backoff). Key chưa có cửa sổ đang mở → trả trọn
 * một cửa sổ (mặc định an toàn).
 */
export function getRateLimitRetryAfterSeconds(key: string): number {
  const entry = rateLimitMap.get(key);
  if (!entry) return Math.ceil(RATE_LIMIT_WINDOW_MS / 1000);
  const remainingMs = entry.resetAt - Date.now();
  if (remainingMs <= 0) return Math.ceil(RATE_LIMIT_WINDOW_MS / 1000);
  return Math.max(1, Math.ceil(remainingMs / 1000));
}

// Cleanup old entries periodically
setInterval(() => {
  const now = Date.now();
  for (const [key, entry] of rateLimitMap) {
    if (now > entry.resetAt) {
      rateLimitMap.delete(key);
    }
  }
}, 5 * 60_000); // every 5 minutes

// ─── Types ──────────────────────────────────────────────────

export interface WordDefinition {
  pos: string;           // part of speech
  meaning_en: string | null; // null ở 39 bản ghi FVDP-only (chỉ có nghĩa Việt) — API-CONTRACT-FINAL mục 5
  meaning_vi: string | null;
  example: string | null;
}

/** Một thành viên của gia đình từ (hợp đồng API: xem dictionary-data/design/API-CONTRACT-FINAL.md) */
export interface FamilyMember {
  word: string;
  cefr_level: string | null;
  // P1-16 (Đợt 2 rà soát UI/UX): gloss ngắn trích từ definitions của chính
  // thành viên đó (nghĩa đầu tiên có giá trị) để hàng gia đình từ hiện được
  // nghĩa thay vì chỉ từ + mốc CEFR. FE đã có type/chỗ render sẵn.
  gloss_vi: string | null;
  gloss_en: string | null;
}

/** Thông tin biến hình: từ đã tra là dạng biến hình của lemma này */
export interface FormOf {
  lemma: string;
  form_class: string;
  label_vi: string;
}

export interface LookupResult {
  word: string;
  phonetic: string | null;
  audioUrl: string | null;
  // Hệ số cân bằng âm lượng của audio_url (đợt cân bằng loudness
  // 2026-11-04): 1 = phát nguyên mức; nhỏ hơn 1 = bản thu này to hơn
  // mặt bằng nên trình phát hạ xuống. Tính từ audio-gains.json phía
  // server (data/audioGains) — URL không có trong map đo -> 1.
  audioGain: number;
  definitions: WordDefinition[];
  cached: boolean;
  // ── Trường bổ sung từ bộ dữ liệu nạp sẵn (migration 014) ──
  // Dòng cache runtime (source='dictionaryapi') không có các dữ liệu này
  // -> cefrLevel/familyRoot = null, family = null, đúng tương thích ngược.
  cefrLevel: string | null;
  // CEFR GĐ1 (migration 024/028): cờ cấp ƯỚC LƯỢNG + truy vết nguồn cấp
  // để hiển thị trung thực — cấp do máy gán (suggested) phải phân biệt
  // được với cấp danh sách chuẩn. Dòng runtime/API ngoài: false/null.
  cefrSuggested: boolean;
  cefrBasis: string | null;
  levelInherited: boolean;
  familyRoot: string | null;
  family: FamilyMember[] | null;
  formOf: FormOf | null;
  formAlternatives: FormOf[];
  resolvedFrom: string | null;
  // P1-16: các biến hình chính của từ đang xem (word_forms với lemma = từ
  // này), dạng chuỗi thuần để FE render chips "Các dạng khác:". Trước đợt
  // này route không trả trường này nên khối chips chết lặng dù FE đã có sẵn.
  forms: string[];
}

const CEFR_RANK: Record<string, number> = { A1: 1, A2: 2, B1: 3, B2: 4, C1: 5, C2: 6 };

function sortFamilyMembers(members: FamilyMember[]): FamilyMember[] {
  const rank = (lv: string | null) => (lv ? CEFR_RANK[lv] ?? 99 : 99);
  return [...members].sort((a, b) => rank(a.cefr_level) - rank(b.cefr_level) || a.word.localeCompare(b.word));
}

function toFormOf(c: any): FormOf {
  return { lemma: c.lemma, form_class: c.form_class, label_vi: c.label_vi };
}

// ─── Cache trong tiến trình cho tra từ (PERF đợt tối ưu 2026-10-26) ────
//
// LookupResult KHÔNG chứa trạng thái theo người dùng nào (trạng thái
// "đã lưu từ" sống ở endpoint favorite riêng) và lookupWord chỉ dùng
// rateLimitKey để chặn quota, không đổi nội dung — nên cache theo từ
// an toàn giữa mọi người dùng. Cache CẢ kết quả null (headword không
// có mục); saveCache xoá mục của từ vừa ghi để lượt tra sau thấy ngay.
const lookupResultCache = new LruCache<LookupResult | null>({
  maxEntries: 5000,
  ttlMs: 15 * 60_000,
});
const suggestionCache = new LruCache<WordSuggestion[]>({
  maxEntries: 500,
  ttlMs: 60_000,
});
// Cache facet/total của endpoint duyệt từ (DICTIONARY-BROWSE-DESIGN
// mục 3.5): hai cache RIÊNG vì khoá khác nhau — total áp TOÀN BỘ lọc
// (gồm level) còn facet KHÔNG áp level của chính nó. TTL 60 giây,
// trần số mục như suggestionCache.
const browseTotalCache = new LruCache<number>({
  maxEntries: 500,
  ttlMs: 60_000,
});
const browseFacetCache = new LruCache<Array<{ level: string; count: number }>>({
  maxEntries: 500,
  ttlMs: 60_000,
});

let lookupCacheHits = 0;
let lookupCacheMisses = 0;
let suggestionCacheHits = 0;
let suggestionCacheMisses = 0;

/** Trạng thái cache tra từ (phơi qua /health cạnh llmUsage). */
export function dictionaryCacheStatus(): {
  lookup: { size: number; hits: number; misses: number };
  suggestions: { size: number; hits: number; misses: number };
} {
  return {
    lookup: { size: lookupResultCache.size, hits: lookupCacheHits, misses: lookupCacheMisses },
    suggestions: { size: suggestionCache.size, hits: suggestionCacheHits, misses: suggestionCacheMisses },
  };
}

/** Xoá các cache + zero bộ đếm — dùng cho test cô lập trạng thái. */
export function resetDictionaryCaches(): void {
  lookupResultCache.clear();
  suggestionCache.clear();
  browseTotalCache.clear();
  browseFacetCache.clear();
  lookupCacheHits = 0;
  lookupCacheMisses = 0;
  suggestionCacheHits = 0;
  suggestionCacheMisses = 0;
}

// ─── Cache Lookup ───────────────────────────────────────────

// Một truy vấn duy nhất cho đường cache-hit: kèm metadata CEFR/gia đình từ
// (cột của migration 014) + 3 subquery tương quan:
//  - family_members: mọi dòng cùng họ — loader đã làm phẳng family_root về
//    gốc cuối khi nạp (điều kiện C5 của QC) nên họ của một từ = {gốc} ∪
//    {mọi dòng có family_root = gốc}; từ là gốc thì gốc chính là nó.
//    Mỗi thành viên kèm gloss_vi/gloss_en trích ngay trong SQL từ
//    definitions của chính thành viên (nghĩa đầu tiên có giá trị) — P1-16.
//  - form_candidates: các ứng viên biến hình của CHÍNH từ này trong
//    word_forms (lemma khác nó) — chỉ đóng vai gợi ý phụ khi từ đã có mục
//    headword riêng (bất biến headword-thắng, WORD-FORMS-DESIGN mục 4.2).
//  - forms_list: các biến hình CỦA từ này (lemma = từ này) cho chips
//    "Các dạng khác:" — khử trùng theo form (một form có thể có nhiều
//    form_class), sắp theo priority nhỏ nhất của form đó — P1-16.
// Giữ đúng MỘT truy vấn cho đường headword-hit: test DICT khoá bất biến
// "headword-hit chỉ tốn 1 query" nên không tách query riêng cho forms/gloss.
async function lookupCacheFull(word: string): Promise<LookupResult | null> {
  const result = await pool.query(
    `SELECT wd.word, wd.phonetic, wd.audio_url, wd.definitions,
            wd.cefr_level, wd.cefr_suggested, wd.cefr_basis,
            wd.family_root, wd.level_inherited,
            (SELECT COALESCE(json_agg(json_build_object(
                      'word', m.word,
                      'cefr_level', m.cefr_level,
                      'gloss_vi', (SELECT d ->> 'meaning_vi'
                                     FROM jsonb_array_elements(m.definitions) AS d
                                    WHERE NULLIF(d ->> 'meaning_vi', '') IS NOT NULL
                                    LIMIT 1),
                      'gloss_en', (SELECT d ->> 'meaning_en'
                                     FROM jsonb_array_elements(m.definitions) AS d
                                    WHERE NULLIF(d ->> 'meaning_en', '') IS NOT NULL
                                    LIMIT 1))), '[]'::json)
               FROM word_definitions m
              WHERE m.word = COALESCE(wd.family_root, wd.word)
                 OR m.family_root = COALESCE(wd.family_root, wd.word)) AS family_members,
            (SELECT COALESCE(json_agg(json_build_object('lemma', wf.lemma, 'form_class', wf.form_class, 'label_vi', wf.label_vi) ORDER BY wf.priority), '[]'::json)
               FROM word_forms wf
              WHERE wf.form = wd.word AND wf.lemma <> wd.word) AS form_candidates,
            (SELECT COALESCE(json_agg(s.form ORDER BY s.priority, s.form), '[]'::json)
               FROM (SELECT DISTINCT ON (wf.form) wf.form, wf.priority
                       FROM word_forms wf
                      WHERE wf.lemma = wd.word AND wf.form <> wd.word
                      ORDER BY wf.form, wf.priority) AS s) AS forms_list
       FROM word_definitions wd
      WHERE wd.word = $1`,
    [word]
  );
  if (result.rows.length === 0) return null;

  const row = result.rows[0];

  const rawMembers: any[] = Array.isArray(row.family_members) ? row.family_members : [];
  const members: FamilyMember[] = rawMembers
    .filter(m => m && typeof m.word === 'string')
    .map(m => ({
      word: m.word,
      cefr_level: m.cefr_level ?? null,
      gloss_vi: typeof m.gloss_vi === 'string' && m.gloss_vi !== '' ? m.gloss_vi : null,
      gloss_en: typeof m.gloss_en === 'string' && m.gloss_en !== '' ? m.gloss_en : null,
    }));

  const rawFormsList: any[] = Array.isArray(row.forms_list) ? row.forms_list : [];
  const forms: string[] = rawFormsList.filter(
    (f): f is string => typeof f === 'string' && f !== '' && f !== row.word
  );
  // Họ chỉ có ý nghĩa hiển thị khi có từ 2 thành viên trở lên (gốc + >= 1 họ hàng).
  const family = members.length >= 2 ? sortFamilyMembers(members) : null;

  const rawForms: any[] = Array.isArray(row.form_candidates) ? row.form_candidates : [];
  const formCandidates: FormOf[] = rawForms
    .filter(c => c && typeof c.lemma === 'string' && c.lemma !== row.word)
    .map(toFormOf);

  return {
    word: row.word,
    phonetic: row.phonetic,
    audioUrl: row.audio_url,
    audioGain: audioGainFor(row.audio_url),
    definitions: row.definitions,
    cached: true,
    cefrLevel: row.cefr_level ?? null,
    cefrSuggested: row.cefr_suggested === true,
    cefrBasis: row.cefr_basis ?? null,
    levelInherited: row.level_inherited === true,
    familyRoot: row.family_root ?? null,
    family,
    formOf: formCandidates.length > 0 ? formCandidates[0] : null,
    formAlternatives: formCandidates.slice(1),
    resolvedFrom: null,
    forms,
  };
}

// ─── Suy giảm mềm khi DB chưa có schema migration 014 ───────

// Mã lỗi PostgreSQL thuộc nhóm schema: 42P01 = bảng chưa tồn tại,
// 42703 = cột chưa tồn tại. Server vẫn khởi động khi migration lỗi
// (index.ts bắt lỗi runMigrations rồi chạy tiếp) nên DB thiếu 014 là
// trạng thái có thể gặp thật — khi đó lookup KHÔNG được chết 502 hàng
// loạt: tra lại bằng truy vấn chỉ dùng các cột cũ và trả metadata
// CEFR/gia đình từ/biến hình rỗng (đúng shape của dòng runtime).
// Lỗi DB khác (mất kết nối, ...) vẫn ném ra như cũ.
const SCHEMA_ERROR_CODES = new Set(['42P01', '42703']);
let schemaFallbackWarned = false;

/**
 * Điểm vào tra cache của mọi đường tra từ: tra cache trong tiến trình
 * trước (trúng cả khi kết quả là null — headword không có mục), trượt
 * thì xuống DB qua lookupCacheFromDb rồi ghi lại kết quả (kể cả null).
 * Lỗi DB ném ra từ đường DB KHÔNG được cache — lần tra sau thử lại DB.
 */
async function lookupCache(word: string): Promise<LookupResult | null> {
  const cached = lookupResultCache.get(word);
  if (cached !== undefined) {
    lookupCacheHits++;
    return cached;
  }
  lookupCacheMisses++;
  const result = await lookupCacheFromDb(word);
  lookupResultCache.set(word, result);
  return result;
}

async function lookupCacheFromDb(word: string): Promise<LookupResult | null> {
  try {
    return await lookupCacheFull(word);
  } catch (err) {
    if (!SCHEMA_ERROR_CODES.has((err as any).code)) throw err;
    if (!schemaFallbackWarned) {
      schemaFallbackWarned = true;
      console.warn(
        '[Dictionary] DB chưa có schema migration từ điển (014/024/028 — thiếu cột cefr_level/family_root/cefr_suggested/cefr_basis hoặc bảng word_forms) — ' +
        'tra từ tạm bằng các cột cũ, metadata CEFR/gia đình từ để trống. Hãy khởi động lại server để migration tự áp.'
      );
    }
  }

  const result = await pool.query(
    'SELECT word, phonetic, audio_url, definitions FROM word_definitions WHERE word = $1',
    [word]
  );
  if (result.rows.length === 0) return null;

  const row = result.rows[0];
  return {
    word: row.word,
    phonetic: row.phonetic,
    audioUrl: row.audio_url,
    audioGain: audioGainFor(row.audio_url),
    definitions: row.definitions,
    cached: true,
    cefrLevel: null,
    cefrSuggested: false,
    cefrBasis: null,
    levelInherited: false,
    familyRoot: null,
    family: null,
    formOf: null,
    formAlternatives: [],
    resolvedFrom: null,
    forms: [],
  };
}

// ─── Gợi ý theo tiền tố (trang Từ điển độc lập, 2026-10-26) ────

/** Một gợi ý tra từ: headword + cấp CEFR (null nếu từ chưa được gán cấp). */
export interface WordSuggestion {
  word: string;
  cefrLevel: string | null;
}

export const SEARCH_SUGGESTION_LIMIT = 10;
const SEARCH_PREFIX_MAX_LENGTH = 32;

/**
 * Chuẩn hoá tiền tố gợi ý: cắt trắng, hạ chữ thường. Trả null khi đầu
 * vào không dùng được làm tiền tố tra từ: rỗng, quá dài, không có chữ
 * cái nào, hoặc chứa ký tự không thể xuất hiện trong headword (headword
 * trong kho chỉ gồm chữ cái, dấu nháy, gạch nối và khoảng trắng nội bộ).
 * Route khi đó trả danh sách rỗng thay vì lỗi — hộp gợi ý gõ tới đâu
 * gọi tới đó, đầu vào dở không phải lỗi của người dùng.
 */
export function normalizeSearchPrefix(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const prefix = raw.trim().toLowerCase();
  if (prefix.length === 0 || prefix.length > SEARCH_PREFIX_MAX_LENGTH) return null;
  if (!/^[a-z][a-z' -]*$/.test(prefix)) return null;
  return prefix;
}

/** Escape các ký tự đặc biệt của LIKE (\, %, _) để tiền tố khớp đúng nghĩa đen. */
export function escapeLikePattern(value: string): string {
  return value.replace(/[\\%_]/g, (c) => `\\${c}`);
}

/**
 * Gợi ý các headword bắt đầu bằng tiền tố, lấy thẳng từ kho từ điển nội
 * bộ (word_definitions). Việc dùng index cho LIKE tiền tố được
 * migration 037 đảm bảo bằng index (word varchar_pattern_ops), hoạt
 * động bất kể collation của DB; với collation khác C, PK thường KHÔNG
 * phục vụ được LIKE tiền tố (đã kiểm chứng EXPLAIN trên dữ liệu cỡ
 * production — FETCH-INFO-OPT-CHECKPOINT.md).
 * Sắp xếp từ ngắn trước (từ khớp trọn tiền tố đứng đầu vì nó là từ ngắn
 * nhất có thể), rồi theo bảng chữ cái. DB chưa có bảng từ điển (schema
 * 014 chưa áp) thì trả rỗng như triết lý suy giảm mềm của lookupCache —
 * gợi ý là tính năng phụ trợ, không được làm hỏng trang tra từ.
 */
export async function searchWordSuggestions(
  rawPrefix: unknown,
  limit: number = SEARCH_SUGGESTION_LIMIT,
): Promise<WordSuggestion[]> {
  const prefix = normalizeSearchPrefix(rawPrefix);
  if (!prefix) return [];
  const cappedLimit = Math.min(Math.max(1, Math.floor(limit) || 1), SEARCH_SUGGESTION_LIMIT);

  // Cache gợi ý theo (tiền tố đã chuẩn hoá + limit đã kẹp), TTL ngắn —
  // hộp gợi ý gõ tới đâu gọi tới đó nên cùng một tiền tố bị hỏi liên tục.
  const cacheKey = `${prefix}::${cappedLimit}`;
  const cachedSuggestions = suggestionCache.get(cacheKey);
  if (cachedSuggestions !== undefined) {
    suggestionCacheHits++;
    return cachedSuggestions;
  }
  suggestionCacheMisses++;

  let result;
  try {
    result = await pool.query(
      `SELECT word, cefr_level
         FROM word_definitions
        WHERE word LIKE $1 ESCAPE '\\'
        ORDER BY LENGTH(word) ASC, word ASC
        LIMIT $2`,
      [`${escapeLikePattern(prefix)}%`, cappedLimit],
    );
  } catch (err) {
    // Đường suy giảm schema-error trả [] KHÔNG được cache: DB có bảng
    // trở lại là gợi ý phải sống ngay, không chờ hết TTL.
    if (SCHEMA_ERROR_CODES.has((err as any).code)) return [];
    throw err;
  }

  const suggestions: WordSuggestion[] = result.rows
    .filter((r: any) => r && typeof r.word === 'string' && r.word !== '')
    .map((r: any) => ({
      word: r.word,
      cefrLevel: typeof r.cefr_level === 'string' && r.cefr_level !== '' ? r.cefr_level : null,
    }));
  suggestionCache.set(cacheKey, suggestions);
  return suggestions;
}

// ─── Duyệt từ điển theo cấp/thẻ (trang Từ điển, 2026-10-28) ──
//
// GET /api/wordchain/words/browse — DICTIONARY-BROWSE-DESIGN mục 3.
// "Rổ chuẩn" là cefr_suggested = false (đúng định nghĩa TT-04 trong
// articleDifficulty.ts); includeEstimated=1 mới mở sang cấp ước lượng.
// NGOẠI LỆ (vá 2026-10-28): khi có lọc theo thẻ, tư cách thành viên
// của thẻ quyết định tập nên KHÔNG áp rổ chuẩn — thẻ là danh sách đã
// tuyển sẵn, áp chồng rổ sẽ giấu thành viên cấp ước lượng của chính
// thẻ (chip ngsl-1 ghi 560 từ nhưng danh sách mặc định chỉ có 557).
// Phân trang keyset theo PK word (ORDER BY word ASC, word > cursor),
// facet cấp đếm ĐÚNG cấp trên tập đã áp mọi trục lọc NGOẠI TRỪ level,
// total áp toàn bộ lọc gồm level. Facet + total cache trong tiến
// trình 60 giây (hai khoá riêng — xem khai báo browse*Cache ở trên).

export const BROWSE_LEVELS = ['A1', 'A2', 'B1', 'B2', 'C1', 'C2'] as const;
export const BROWSE_DEFAULT_LIMIT = 20;
export const BROWSE_MAX_LIMIT = 50;

export interface DictionaryBrowseParams {
  level: string | null;
  tag: string | null;
  /** Tiền tố đã chuẩn hoá bằng normalizeSearchPrefix; null = không lọc. */
  q: string | null;
  hasAudio: boolean;
  includeEstimated: boolean;
  limit: number;
  cursor: string | null;
}

export type NormalizeBrowseParamsResult =
  | { ok: true; params: DictionaryBrowseParams }
  | { ok: false; error: string };

/**
 * Chuẩn hoá + validate tham số browse (hàm thuần, tách riêng để test
 * như normalizeSearchPrefix/normalizeLookupToken):
 * - level sai (ngoài A1..C2) hoặc tag ngoài danh mục WORD_TAGS →
 *   { ok: false } và route ánh xạ thành 422 VALIDATION_ERROR.
 * - q không hợp lệ làm tiền tố → bỏ qua lọc (null), không lỗi.
 * - hasAudio/includeEstimated chỉ bật khi đúng giá trị '1'.
 * - limit kẹp 1..50, mặc định 20; limit không phải số → mặc định.
 * - cursor: cắt trắng + hạ chữ thường; rỗng/không phải chuỗi → null.
 */
export function normalizeBrowseParams(raw: unknown): NormalizeBrowseParamsResult {
  const query: Record<string, unknown> =
    raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};

  let level: string | null = null;
  if (query.level !== undefined && query.level !== null && query.level !== '') {
    if (
      typeof query.level !== 'string' ||
      !(BROWSE_LEVELS as readonly string[]).includes(query.level)
    ) {
      return { ok: false, error: 'level phải là một trong A1, A2, B1, B2, C1, C2' };
    }
    level = query.level;
  }

  let tag: string | null = null;
  if (query.tag !== undefined && query.tag !== null && query.tag !== '') {
    if (!isWordTagKey(query.tag)) {
      return { ok: false, error: 'tag không thuộc danh mục thẻ từ vựng' };
    }
    tag = query.tag;
  }

  const q = normalizeSearchPrefix(query.q);

  let limit = BROWSE_DEFAULT_LIMIT;
  if (query.limit !== undefined && query.limit !== null && query.limit !== '') {
    const parsed = typeof query.limit === 'number' ? query.limit : Number(query.limit);
    if (Number.isFinite(parsed)) {
      limit = Math.min(BROWSE_MAX_LIMIT, Math.max(1, Math.floor(parsed)));
    }
  }

  let cursor: string | null = null;
  if (typeof query.cursor === 'string') {
    const trimmed = query.cursor.trim().toLowerCase();
    if (trimmed.length > 0 && trimmed.length <= 128) cursor = trimmed;
  }

  return {
    ok: true,
    params: {
      level,
      tag,
      q,
      hasAudio: query.hasAudio === '1',
      includeEstimated: query.includeEstimated === '1',
      limit,
      cursor,
    },
  };
}

export interface DictionaryBrowseItem {
  word: string;
  phonetic: string | null;
  audioUrl: string | null;
  /** Hệ số cân bằng âm lượng của audioUrl (như LookupResult.audioGain). */
  audioGain: number;
  meaningVi: string | null;
  cefrLevel: string | null;
  cefrSuggested: boolean;
  levelInherited: boolean;
}

export interface DictionaryBrowseResult {
  items: DictionaryBrowseItem[];
  total: number;
  nextCursor: string | null;
  facets: { levels: Array<{ level: string; count: number }> };
  tags: WordTagWithCount[];
}

interface BrowseFilter {
  whereSql: string;
  values: unknown[];
}

/**
 * Dựng mệnh đề WHERE của browse. Thứ tự điều kiện cố định để test
 * khoá được: rổ chuẩn (chỉ khi không có thẻ — xem bên dưới) → level
 * (tuỳ includeLevel) → tag EXISTS → tiền tố LIKE → audio → cursor
 * (tuỳ includeCursor) → extra.
 * Facet gọi với includeLevel=false nên level không bao giờ lọt vào
 * facet của chính nó.
 */
function buildBrowseFilter(
  params: DictionaryBrowseParams,
  opts: { includeLevel: boolean; includeCursor?: boolean; extraClauses?: string[] },
): BrowseFilter {
  const values: unknown[] = [];
  const clauses: string[] = [];
  const push = (value: unknown): string => {
    values.push(value);
    return `$${values.length}`;
  };

  // Rổ chuẩn chỉ áp khi KHÔNG lọc theo thẻ. Khi có tag: thẻ quyết
  // định tập (trả đủ thành viên, kể cả từ cấp ước lượng — chúng vẫn
  // mang cờ cefrSuggested để FE gắn huy hiệu ~), bất kể
  // includeEstimated. Kết hợp level + tag: thẻ quyết định tập, level
  // lọc trong tập đó, rổ chuẩn không lọc chồng.
  if (!params.tag && !params.includeEstimated) {
    clauses.push('wd.cefr_suggested = false');
  }
  if (opts.includeLevel && params.level) {
    clauses.push(`wd.cefr_level = ${push(params.level)}`);
  }
  if (params.tag) {
    clauses.push(
      `EXISTS (SELECT 1 FROM word_tags wt WHERE wt.word = wd.word AND wt.tag = ${push(params.tag)})`,
    );
  }
  if (params.q) {
    clauses.push(`wd.word LIKE ${push(`${escapeLikePattern(params.q)}%`)} ESCAPE '\\'`);
  }
  if (params.hasAudio) {
    clauses.push(`wd.audio_url IS NOT NULL AND wd.audio_url <> ''`);
  }
  if (opts.includeCursor && params.cursor) {
    clauses.push(`wd.word > ${push(params.cursor)}`);
  }
  if (opts.extraClauses) clauses.push(...opts.extraClauses);

  return {
    whereSql: clauses.length > 0 ? ` WHERE ${clauses.join(' AND ')}` : '',
    values,
  };
}

function browseStringOrNull(value: unknown): string | null {
  return typeof value === 'string' && value !== '' ? value : null;
}

/**
 * Thực thi browse: trang từ (limit+1 dòng để biết còn trang sau),
 * total + facet (cache 60s theo khoá đã chuẩn hoá), danh mục thẻ kèm
 * wordCount toàn kho qua getWordTagsWithCounts dùng chung với
 * GET /api/vocab/tags. Tham số sai → ném lỗi mang statusCode 422 +
 * code VALIDATION_ERROR; lỗi DB ném nguyên cho route trả 500
 * BROWSE_FAILED.
 */
export async function browseDictionaryWords(raw: unknown): Promise<DictionaryBrowseResult> {
  const norm = normalizeBrowseParams(raw);
  if (!norm.ok) {
    const err = new Error(norm.error) as Error & { statusCode?: number; code?: string };
    err.statusCode = 422;
    err.code = 'VALIDATION_ERROR';
    throw err;
  }
  const params = norm.params;

  // 1) Trang từ — lấy dư 1 dòng: còn dư nghĩa là còn trang sau.
  const itemFilter = buildBrowseFilter(params, { includeLevel: true, includeCursor: true });
  const itemRes = await pool.query(
    `SELECT wd.word, wd.phonetic, wd.audio_url,
            (SELECT d ->> 'meaning_vi'
               FROM jsonb_array_elements(wd.definitions) AS d
              WHERE NULLIF(d ->> 'meaning_vi', '') IS NOT NULL
              LIMIT 1) AS meaning_vi,
            wd.cefr_level, wd.cefr_suggested, wd.level_inherited
       FROM word_definitions wd${itemFilter.whereSql}
      ORDER BY wd.word ASC
      LIMIT $${itemFilter.values.length + 1}`,
    [...itemFilter.values, params.limit + 1],
  );
  const rows: any[] = Array.isArray(itemRes.rows) ? itemRes.rows : [];
  const hasMore = rows.length > params.limit;
  const pageRows = hasMore ? rows.slice(0, params.limit) : rows;
  const items: DictionaryBrowseItem[] = pageRows
    .filter((r: any) => r && typeof r.word === 'string' && r.word !== '')
    .map((r: any) => ({
      word: r.word,
      phonetic: browseStringOrNull(r.phonetic),
      audioUrl: browseStringOrNull(r.audio_url),
      audioGain: audioGainFor(browseStringOrNull(r.audio_url)),
      meaningVi: browseStringOrNull(r.meaning_vi),
      cefrLevel: browseStringOrNull(r.cefr_level),
      cefrSuggested: r.cefr_suggested === true,
      levelInherited: r.level_inherited === true,
    }));
  const nextCursor =
    hasMore && items.length > 0 ? items[items.length - 1].word : null;

  // 2) Total — áp TOÀN BỘ lọc gồm level (không cursor/limit).
  const totalCacheKey = JSON.stringify({
    level: params.level,
    tag: params.tag,
    q: params.q,
    hasAudio: params.hasAudio,
    includeEstimated: params.includeEstimated,
  });
  let total = browseTotalCache.get(totalCacheKey);
  if (total === undefined) {
    const totalFilter = buildBrowseFilter(params, { includeLevel: true });
    const totalRes = await pool.query(
      `SELECT COUNT(*)::int AS n FROM word_definitions wd${totalFilter.whereSql}`,
      totalFilter.values,
    );
    total = Number(totalRes.rows?.[0]?.n ?? 0) || 0;
    browseTotalCache.set(totalCacheKey, total);
  }

  // 3) Facet cấp — áp các trục còn lại (rổ chuẩn chỉ khi không có
  // thẻ, cộng tag + q + hasAudio) nhưng KHÔNG áp level; chỉ đếm từ
  // đã có cấp, luôn trả đủ 6 cấp A1..C2 (thiếu = 0).
  const facetCacheKey = JSON.stringify({
    tag: params.tag,
    q: params.q,
    hasAudio: params.hasAudio,
    includeEstimated: params.includeEstimated,
  });
  let facetLevels = browseFacetCache.get(facetCacheKey);
  if (facetLevels === undefined) {
    const facetFilter = buildBrowseFilter(params, {
      includeLevel: false,
      extraClauses: ['wd.cefr_level IS NOT NULL'],
    });
    const facetRes = await pool.query(
      `SELECT wd.cefr_level, COUNT(*)::int AS n
         FROM word_definitions wd${facetFilter.whereSql}
        GROUP BY wd.cefr_level`,
      facetFilter.values,
    );
    const counts = new Map<string, number>(
      (facetRes.rows ?? []).map((r: any) => [r.cefr_level as string, Number(r.n) || 0]),
    );
    facetLevels = BROWSE_LEVELS.map((level) => ({
      level,
      count: counts.get(level) ?? 0,
    }));
    browseFacetCache.set(facetCacheKey, facetLevels);
  }

  // 4) Danh mục thẻ + wordCount toàn kho (dùng chung với /vocab/tags).
  const tags = await getWordTagsWithCounts();

  return {
    items,
    total,
    nextCursor,
    facets: { levels: facetLevels },
    tags,
  };
}

/** Trần từ xử lý trong một lượt resolve cả tập (MY-DICTIONARY). */
export const BROWSE_FILTER_MAX_WORDS = 20000;

/**
 * MY-DICTIONARY (2026-11-04): resolve TOÀN BỘ headword khớp cùng
 * một bộ lọc browse — nền cho "thêm cả tập đã lọc vào từ điển của
 * tôi". Dùng LẠI buildBrowseFilter + normalizeBrowseParams của
 * browse (không viết lại điều kiện nào: rổ chuẩn/thẻ/cấp/tiền
 * tố/audio y hệt trang duyệt) nên tập resolve luôn khớp đúng tập
 * người học đang nhìn. Khác browse: không cursor/limit trang,
 * không facet/total cache — thay vào đó một COUNT thẳng (matched,
 * số từ khớp toàn bộ lọc) + danh sách word sắp ASC trần `cap`
 * (mặc định 20.000 theo hợp đồng from-filter). Tham số sai → ném
 * lỗi statusCode 422 + code VALIDATION_ERROR như browseDictionaryWords.
 */
export async function resolveBrowseFilterHeadwords(
  raw: unknown,
  cap: number = BROWSE_FILTER_MAX_WORDS,
): Promise<{ words: string[]; matched: number }> {
  const norm = normalizeBrowseParams(raw);
  if (!norm.ok) {
    const err = new Error(norm.error) as Error & { statusCode?: number; code?: string };
    err.statusCode = 422;
    err.code = 'VALIDATION_ERROR';
    throw err;
  }
  const params = norm.params;
  const capped = Math.max(1, Math.floor(cap) || 1);

  const countFilter = buildBrowseFilter(params, { includeLevel: true });
  const countRes = await pool.query(
    `SELECT COUNT(*)::int AS n FROM word_definitions wd${countFilter.whereSql}`,
    countFilter.values,
  );
  const matched = Number(countRes.rows?.[0]?.n ?? 0) || 0;

  const wordFilter = buildBrowseFilter(params, { includeLevel: true });
  const wordRes = await pool.query(
    `SELECT wd.word FROM word_definitions wd${wordFilter.whereSql}
      ORDER BY wd.word ASC
      LIMIT $${wordFilter.values.length + 1}`,
    [...wordFilter.values, capped],
  );
  const words: string[] = (Array.isArray(wordRes.rows) ? wordRes.rows : [])
    .map((r: any) => r?.word)
    .filter((w: unknown): w is string => typeof w === 'string' && w !== '');
  return { words, matched };
}

// ─── Inflected-form resolution (word_forms) ─────────────────

/**
 * Tra các ứng viên biến hình của một từ trong bảng word_forms.
 * Lỗi DB ở đây (vd bảng chưa tồn tại trên DB chưa chạy migration 014)
 * KHÔNG được làm hỏng luồng tra từ chính — nuốt lỗi, coi như không có ứng viên.
 */
async function lookupFormCandidates(word: string): Promise<FormOf[]> {
  try {
    const result = await pool.query(
      'SELECT lemma, form_class, label_vi FROM word_forms WHERE form = $1 AND lemma <> $1 ORDER BY priority ASC',
      [word]
    );
    return result.rows.map(toFormOf);
  } catch (err) {
    console.error('[Dictionary] word_forms lookup error:', (err as Error).message);
    return [];
  }
}

/**
 * Nếu `word` là biến hình của một lemma có mục trong word_definitions,
 * trả mục của lemma (ứng viên đầu tiên theo thứ tự ưu tiên có mục thật),
 * kèm resolvedFrom/formOf để frontend hiện banner. Headword có mục riêng
 * luôn thắng: hàm này CHỈ chạy khi tra trực tiếp đã miss (xem lookupWord).
 * Toàn bộ là dữ liệu nội bộ nên không tốn rate limit (như cache hit, FR-11).
 */
async function resolveInflectedForm(word: string): Promise<LookupResult | null> {
  const candidates = await lookupFormCandidates(word);
  if (candidates.length === 0) return null;

  const lemmaOrder: string[] = [];
  for (const c of candidates) {
    if (!lemmaOrder.includes(c.lemma)) lemmaOrder.push(c.lemma);
  }

  const entries = new Map<string, LookupResult>();
  for (const lemma of lemmaOrder) {
    const entry = await lookupCache(lemma);
    if (entry) entries.set(lemma, entry);
  }

  const winnerLemma = lemmaOrder.find(l => entries.has(l));
  if (!winnerLemma) return null;

  const winnerEntry = entries.get(winnerLemma)!;
  const winnerCand = candidates.find(c => c.lemma === winnerLemma)!;
  const alternatives = candidates.filter(c => c !== winnerCand && entries.has(c.lemma));

  return {
    ...winnerEntry,
    cached: true,
    resolvedFrom: word,
    formOf: winnerCand,
    formAlternatives: alternatives,
  };
}

/**
 * TT-05 (ghi vết tra cứu): resolve một token về HEADWORD có mục thật
 * trong word_definitions, chỉ bằng dữ liệu nội bộ — headword có mục
 * riêng luôn thắng; không có thì thử đường biến hình qua word_forms.
 * KHÔNG gọi API ngoài và KHÔNG tốn rate limit (khác lookupWord): hàm
 * này chỉ chạy SAU khi lượt tra chính đã thành công, để biết thẻ học
 * phải neo vào từ điển danh nào. Không resolve được → null.
 */
export async function resolveHeadword(word: string): Promise<string | null> {
  const cached = await lookupCache(word);
  if (cached) return cached.word;
  const resolved = await resolveInflectedForm(word);
  return resolved ? resolved.word : null;
}

/**
 * TT-02 đợt 1: resolve headword theo LÔ cho chi tiết lỗi của một
 * attempt (tối đa 200 từ phân biệt) — cùng ngữ nghĩa resolveHeadword
 * ở trên (headword có mục riêng luôn thắng; không có thì biến hình
 * qua word_forms, lemma đầu tiên theo thứ tự priority có mục thật
 * thắng) nhưng chỉ 3 truy vấn cho cả lô thay vì N+1 theo từng từ.
 * Từ không resolve được → null trong Map (ngoài dataset/chưa có
 * mục — dòng lỗi vẫn được ghi, chỉ thiếu headword).
 */
export async function resolveHeadwords(words: string[]): Promise<Map<string, string | null>> {
  const resolved = new Map<string, string | null>();
  const unique = [...new Set(words)];
  for (const w of unique) resolved.set(w, null);
  if (unique.length === 0) return resolved;

  const directRes = await pool.query(
    'SELECT word FROM word_definitions WHERE word = ANY($1::text[])',
    [unique]
  );
  const directHits = new Set<string>(directRes.rows.map((r: any) => r.word as string));
  for (const w of unique) {
    if (directHits.has(w)) resolved.set(w, w);
  }

  const misses = unique.filter((w) => !directHits.has(w));
  if (misses.length === 0) return resolved;

  // Ứng viên biến hình của các từ trượt — lỗi DB (vd DB chưa có
  // bảng word_forms) nuốt như lookupFormCandidates: coi như không
  // có ứng viên, không làm hỏng luồng ghi attempt.
  let formRows: Array<{ form: string; lemma: string }> = [];
  try {
    const formRes = await pool.query(
      'SELECT form, lemma FROM word_forms WHERE form = ANY($1::text[]) AND lemma <> form ORDER BY priority ASC',
      [misses]
    );
    formRows = formRes.rows;
  } catch (err) {
    console.error('[Dictionary] word_forms batch lookup error:', (err as Error).message);
    return resolved;
  }

  const lemmasByForm = new Map<string, string[]>();
  const allLemmas = new Set<string>();
  for (const row of formRows) {
    const arr = lemmasByForm.get(row.form) ?? [];
    if (!arr.includes(row.lemma)) arr.push(row.lemma);
    lemmasByForm.set(row.form, arr);
    allLemmas.add(row.lemma);
  }
  if (allLemmas.size === 0) return resolved;

  const lemmaRes = await pool.query(
    'SELECT word FROM word_definitions WHERE word = ANY($1::text[])',
    [[...allLemmas]]
  );
  const lemmaHits = new Set<string>(lemmaRes.rows.map((r: any) => r.word as string));

  for (const w of misses) {
    const winner = (lemmasByForm.get(w) ?? []).find((lemma) => lemmaHits.has(lemma));
    if (winner) resolved.set(w, winner);
  }
  return resolved;
}

async function saveCache(word: string, phonetic: string | null, audioUrl: string | null, definitions: WordDefinition[]): Promise<void> {
  await pool.query(
    `INSERT INTO word_definitions (word, phonetic, audio_url, definitions, source, cached_at)
     VALUES ($1, $2, $3, $4, 'dictionaryapi', now())
     ON CONFLICT (word) DO NOTHING`,
    [word, phonetic, audioUrl, JSON.stringify(definitions)]
  );
  // Invalidate cache trong tiến trình của chính từ vừa ghi: mục cũ
  // (thường là null của lượt tra trượt trước đó) phải biến mất để
  // lượt tra kế tiếp xuống DB và thấy ngay dòng mới.
  lookupResultCache.delete(word);
}

// ─── Free Dictionary API ────────────────────────────────────

interface DictApiMeaning {
  partOfSpeech: string;
  definitions: Array<{ definition: string; example?: string }>;
}

interface DictApiEntry {
  word: string;
  phonetic?: string;
  phonetics?: Array<{ text?: string; audio?: string }>;
  meanings: DictApiMeaning[];
}

async function fetchFreeDictionary(word: string): Promise<{ phonetic: string | null; audioUrl: string | null; meanings: DictApiMeaning[] } | null> {
  try {
    // WC-07: timeout 5s — upstream treo không còn treo theo request của user
    const res = await fetch(`https://api.dictionaryapi.dev/api/v2/entries/en/${encodeURIComponent(word)}`, {
      signal: AbortSignal.timeout(5_000),
    });
    if (res.status === 404) return null;
    if (!res.ok) throw new Error(`Dictionary API returned ${res.status}`);

    const data = (await res.json()) as DictApiEntry[];
    if (!data || data.length === 0) return null;

    const entry = data[0];
    const phonetic = entry.phonetic || entry.phonetics?.find(p => p.text)?.text || null;
    const audioUrl = entry.phonetics?.find(p => p.audio && p.audio.length > 0)?.audio || null;

    return {
      phonetic,
      audioUrl,
      meanings: entry.meanings || [],
    };
  } catch (err) {
    // Hạ cấp êm: upstream hỏng (mạng/timeout/HTTP lỗi) KHÔNG ném ra
    // ngoài nữa — ghi log rồi coi như nguồn ngoài không có từ này,
    // lookupWord kết thúc bằng NOT_FOUND (route trả 404) thay vì 502.
    // Người dùng thấy "chưa có nghĩa" thay vì lỗi hệ thống khi từ điển
    // ngoài chết — đúng thực tế tra cứu được của hệ thống lúc đó.
    console.error('[Dictionary] Free Dictionary API error:', (err as Error).message);
    return null;
  }
}

// ─── AI Translate (Groq) ────────────────────────────────────

let groqClient: ChatClient | null = null;

function getGroqClient(): ChatClient {
  if (!groqClient) {
    // WC-07: giới hạn thời gian chờ + số lần retry.
    // Client theo provider đang chọn (LLM_PROVIDER) — xem pipeline/llm.ts.
    // DX-31: gắn nhãn purpose 'dictionary' để bộ đếm lời gọi LLM
    // trong llm.ts tách được dòng quota của đường tra từ này.
    groqClient = createChatClient({ timeout: 10_000, maxRetries: 1, purpose: 'dictionary' });
  }
  return groqClient;
}

async function translateToVietnamese(meanings: Array<{ pos: string; meaningEn: string }>): Promise<Map<string, string>> {
  const translations = new Map<string, string>();

  try {
    const prompt = meanings.map((m, i) => `${i + 1}. [${m.pos}] ${m.meaningEn}`).join('\n');
    const groq = getGroqClient();
    const completion = await groq.chat.completions.create({
      // Provider + model chọn qua env — xem pipeline/llm.ts.
      model: chatModel(),
      messages: [
        {
          role: 'system',
          content: 'Bạn là từ điển Anh-Việt. Dịch từng nghĩa sau sang tiếng Việt ngắn gọn. Trả về đúng định dạng: mỗi dòng là "số. bản dịch". Không giải thích thêm.',
        },
        { role: 'user', content: prompt },
      ],
      temperature: 0.1,
      max_tokens: 1000,
    });

    const responseText: string = completion.choices[0]?.message?.content ?? '';
    const lines = responseText.split('\n').filter(l => l.trim());

    for (const line of lines) {
      const match = line.match(/^(\d+)\.\s*(.+)/);
      if (match) {
        const idx = parseInt(match[1], 10) - 1;
        if (idx >= 0 && idx < meanings.length) {
          // Clean up: remove [pos] prefix if AI included it
          let vi = match[2].trim();
          vi = vi.replace(/^\[.*?\]\s*/, '');
          translations.set(`${idx}`, vi);
        }
      }
    }
  } catch (err) {
    console.error('[Dictionary] AI translate error:', (err as Error).message);
    // EH-07: fallback — return empty translations, caller will use null for meaning_vi
  }

  return translations;
}

// ─── Main Lookup Function ───────────────────────────────────

/**
 * Look up a word definition (cache-first, no lemmatization)
 * 
 * @param word - lowercase word to look up
 * @param rateLimitKey - key for rate limiting (IP or userId)
 * @returns LookupResult or throws
 */
export async function lookupWord(word: string, rateLimitKey: string): Promise<LookupResult> {
  // 1. Check cache first (FR-11: cache hit bypasses rate limit)
  const cached = await lookupCache(word);
  if (cached) return cached;

  // 1b. Biến hình -> từ gốc (word_forms, dữ liệu nội bộ — cũng bỏ qua rate
  // limit như cache hit). Chỉ chạy khi từ KHÔNG có mục headword riêng:
  // headword thật luôn thắng, biến hình không bao giờ nuốt mục riêng
  // (WORD-FORMS-DESIGN mục 4.2; TEST-PLAN DICT-12/13/14).
  const resolved = await resolveInflectedForm(word);
  if (resolved) return resolved;

  // 2. Cache miss — check rate limit before external calls
  if (!checkRateLimit(rateLimitKey)) {
    const error = new Error('RATE_LIMITED');
    (error as any).statusCode = 429;
    throw error;
  }

  // 3. Fetch from Free Dictionary API
  const dictResult = await fetchFreeDictionary(word);

  // EH-06: word not found — return 404, don't cache negative results
  if (!dictResult) {
    const error = new Error('NOT_FOUND');
    (error as any).statusCode = 404;
    throw error;
  }

  // 4. Build definitions array
  const rawMeanings: Array<{ pos: string; meaningEn: string; example: string | null }> = [];
  for (const meaning of dictResult.meanings) {
    for (const def of meaning.definitions.slice(0, 3)) { // max 3 definitions per POS
      rawMeanings.push({
        pos: meaning.partOfSpeech,
        meaningEn: def.definition,
        example: def.example ?? null,
      });
    }
  }

  // 5. AI translate EN → VI (EH-07: fallback to null if fails)
  const viTranslations = await translateToVietnamese(
    rawMeanings.map(m => ({ pos: m.pos, meaningEn: m.meaningEn }))
  );

  const definitions: WordDefinition[] = rawMeanings.map((m, i) => ({
    pos: m.pos,
    meaning_en: m.meaningEn,
    meaning_vi: viTranslations.get(`${i}`) ?? null,
    example: m.example,
  }));

  // 6. Save to cache (permanent, FR-11)
  await saveCache(word, dictResult.phonetic, dictResult.audioUrl, definitions);

  return {
    word,
    phonetic: dictResult.phonetic,
    audioUrl: dictResult.audioUrl,
    audioGain: audioGainFor(dictResult.audioUrl),
    definitions,
    cached: false,
    // Từ vừa lấy từ API ngoài không thuộc bộ dữ liệu nạp sẵn -> không có
    // metadata CEFR/gia đình từ/biến hình.
    cefrLevel: null,
    cefrSuggested: false,
    cefrBasis: null,
    levelInherited: false,
    familyRoot: null,
    family: null,
    formOf: null,
    formAlternatives: [],
    resolvedFrom: null,
    forms: [],
  };
}
