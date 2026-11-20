/**
 * Service vocab — phía client cho TT-01/TT-05.
 *
 * Đợt 1: recordLookup (ghi vết tra) + setWordSaved (nút Lưu ở popup).
 * Đợt 3: toàn bộ API phiên học — today/stats/settings/sessions/result/
 * words — với kiểu bám đúng payload thật của server (services/
 * vocabSessions.ts + services/vocab.ts phía backend):
 * - POST /sessions và GET /sessions/:id trả { session, items }.
 * - POST result trả { item, session, nextItemId, retryItems? }; item
 *   done mang thêm grade/gradeLabel/nextDueAt.
 * - GET /words trả { items, total, page, pageSize }.
 *
 * Quy ước lỗi: các hàm "đọc/ghi có hậu quả UI" ném VocabApiError
 * (status + code + message tiếng Việt từ server) để trang hiển thị;
 * các hàm nền/toggle giữ tiền lệ nuốt lỗi có kiểm soát (recordLookup
 * trả null, setWordSaved/setWordMastered trả null khi thất bại).
 * Mọi endpoint đều kèm credentials: 'include' (cookie JWT).
 */

// ─── Kiểu dữ liệu theo payload server ───────────────────────

export interface LookupContext {
  articleId?: string | null;
  segmentIndex?: number | null;
  sentence?: string | null;
}

export interface RecordLookupResult {
  queued: boolean;
  word: string;
  /** Trạng thái Lưu của thẻ SAU lượt tra (đợt 3) — popup dùng khởi tạo nút Lưu. */
  saved: boolean;
}

export interface VocabSettings {
  newPerDay: number;
  reviewRatio: number;
  easyMaxWrong: number;
  goodMaxWrong: number;
  hardMaxWrong: number;
  cefrLevels: string[];
  /** TT-04: cấp người học tự khai báo (null = chưa khai báo).
   *  Khai optional để các fixture/cấu hình cũ không có trường này
   *  vẫn hợp lệ; server luôn trả về trong GET/PUT settings. */
  currentLevel?: string | null;
  /** Ôn bù ngày trống (2026-10-26): bật thì khi hết từ đến hạn và
   *  hết từ mới, server lắp một buổi ôn ngẫu nhiên từ kho từ đã học
   *  thay vì báo "chưa có từ nào để học". Optional như currentLevel;
   *  server luôn trả về trong GET/PUT settings. */
  fillReviewEnabled?: boolean;
  /** Nhịp dừng sau khi gõ xong (ADVANCE-PAUSE, 2026-11-09): độ
   *  trễ (ms) trước khi tự chuyển bước/từ tiếp theo, thuộc
   *  {0, 500, 1000, 1500, 2000}; 0 = chuyển ngay. Optional như
   *  fillReviewEnabled; server luôn trả về trong GET/PUT settings. */
  advanceDelayMs?: number;
  /** Nhịp dừng — chế độ bấm tay: true thì gõ xong đứng yên chờ
   *  bấm "Tiếp tục" (hoặc Enter/Space) mới chuyển. */
  advanceManual?: boolean;
  /** TT-04: cấp hiệu lực sau cơ chế lai ba tầng + nguồn của nó —
   *  chỉ để hiển thị, server tính lại ở mọi lời gọi. */
  effectiveLevel?: string;
  levelSource?: 'declared' | 'derived' | 'default';
}

/**
 * Giá trị MẶC ĐỊNH của cấu hình học phía server — nguồn sự thật là
 * DEFAULT của các cột trong schema, KHÔNG tự chế số:
 * - server/src/db/022_vocab_study_fsrs.sql: new_per_day 15,
 *   review_ratio 2, easy_max_wrong 0, good_max_wrong 3,
 *   hard_max_wrong 6, cefr_levels ARRAY['A1','A2','B1','B2','C1'].
 * - server/src/db/026_article_difficulty.sql: current_level không
 *   có DEFAULT → NULL (chưa khai báo).
 * - server/src/db/030_fill_review_setting.sql: fill_review_enabled
 *   DEFAULT false.
 * - server/src/db/048_advance_pause_setting.sql: advance_delay_ms
 *   DEFAULT 1000, advance_manual DEFAULT false.
 * Nút "Khôi phục mặc định" của thẻ Học từ vựng (B13) PUT đúng bộ
 * này qua /api/vocab/settings; effectiveLevel/levelSource là trường
 * server tự tính nên không nằm trong payload đặt lại.
 */
export const DEFAULT_VOCAB_SETTINGS: VocabSettings = {
  newPerDay: 15,
  reviewRatio: 2,
  easyMaxWrong: 0,
  goodMaxWrong: 3,
  hardMaxWrong: 6,
  cefrLevels: ['A1', 'A2', 'B1', 'B2', 'C1'],
  currentLevel: null,
  fillReviewEnabled: false,
  advanceDelayMs: 1000,
  advanceManual: false,
};

export interface VocabToday {
  date: string;
  openSession: {
    id: string;
    status: string;
    doneItems: number;
    totalItems: number;
    currentPosition: number;
  } | null;
  dueCount: number;
  lookupPending: number;
  todaySession: { id: string; status: string } | null;
  counts: { learning: number; mastered: number; saved: number; wrong: number };
}

export interface VocabStats {
  todayMs: number;
  totalMs: number;
  totalDays: number;
  week: Array<{ date: string; ms: number }>;
}

export interface VocabProgressLevel {
  level: string;
  /** Tổng số từ của cấp trong dataset. */
  total: number;
  /** Số từ của cấp người học đã có thẻ. */
  seen: number;
  /** Trong số đã gặp: đang học (chưa thuộc). */
  learning: number;
  mastered: number;
  /** Đã đến hạn ôn. */
  due: number;
}

export interface VocabProgress {
  levels: VocabProgressLevel[];
  totals: { seen: number; mastered: number; dueToday: number };
  weekActivity: Array<{ date: string; itemsDone: number; sessions: number }>;
}

export interface WordDefinitionEntry {
  pos?: string;
  meaning_en?: string;
  meaning_vi?: string;
  example?: string | null;
}

export interface VocabCard {
  word: string;
  phonetic: string | null;
  audioUrl: string | null;
  /** Hệ số cân bằng âm lượng của audioUrl (server cộng thêm, đợt cân
   *  bằng loudness 2026-11-04; bản cũ thiếu -> undefined = 1). */
  audioGain?: number;
  definitions: WordDefinitionEntry[];
  cefr_level: string | null;
  /** CEFR GĐ1: cờ cấp ước lượng (server cộng thêm; bản cũ thiếu → undefined = chuẩn). */
  cefr_suggested?: boolean;
  family_root: string | null;
  forms: string[];
  /** Khoá thẻ kỳ thi/học thuật của từ (lớp thẻ — GET /tags giữ danh mục nhãn). */
  tags: string[];
}

/** Một thẻ trong danh mục lớp thẻ (GET /api/vocab/tags). */
export interface VocabTag {
  key: string;
  label: string;
  description: string;
  wordCount: number;
}

export interface VocabTagsResponse {
  tags: VocabTag[];
}

export type VocabItemKind = 'new' | 'review' | 'lookup' | 'drill';
export type StudyStageName = 'follow' | 'listen' | 'spell' | 'identify';
export type VocabItemStatus = 'pending' | 'in_progress' | 'done' | 'skipped';

export interface VocabSessionItem {
  id: string;
  word: string;
  kind: VocabItemKind;
  position: number;
  stage: StudyStageName;
  /** Chuỗi dạng bài THỰC TẾ của item (server quyết định — thiếu audio thì mất 'listen'). */
  stages: StudyStageName[];
  status: VocabItemStatus;
  isRetry: boolean;
  /** Vòng làm lại hiện tại của item (server trả; vắng mặt/0 = chưa
   * vào vòng làm lại). */
  retryRound?: number;
  /** Kết quả vòng làm lại (server trả): true = đã gõ sạch ở vòng
   * làm lại, false = hết trần vòng vẫn còn sai, null = chưa chốt. */
  retryPassed?: boolean | null;
  wrongTimes: number;
  durationMs: number;
  grade: number | null;
  sentence: string | null;
  articleId: string | null;
  card: VocabCard | null;
}

/**
 * source_config của phiên như server lưu (chỉ các trường FE cần
 * đối chiếu; phần còn lại để mở). TT-02 đợt 4 cộng cho phiên drill:
 * kind 'error_drill' + diagnosisId + patternIndex + patternCode.
 */
export interface VocabSessionSourceConfig {
  kind?: string;
  diagnosisId?: string;
  patternIndex?: number;
  patternCode?: string;
  /** Nguồn "học theo danh sách cá nhân" (MY-DICTIONARY): server ghi
   *  source 'word_list' kèm listId/listName của danh sách nguồn. */
  source?: string;
  listId?: string;
  listName?: string;
  supplementary?: boolean;
  /** Ôn bù ngày trống (2026-10-26): phiên được lắp từ kho từ đã
   *  học vì hôm nay không còn từ đến hạn/từ mới. */
  fillReview?: boolean;
  [key: string]: unknown;
}

export interface VocabSessionInfo {
  id: string;
  studyDate: string;
  status: string;
  newQuota: number;
  reviewQuota: number;
  totalItems: number;
  currentPosition: number;
  sourceConfig?: VocabSessionSourceConfig | null;
}

export interface VocabSessionPayload {
  session: VocabSessionInfo;
  items: VocabSessionItem[];
}

export interface SessionSources {
  cefrLevels?: string[];
  articleIds?: string[];
  includeLookup?: boolean;
  includeFamilyOf?: string;
  /** Khoá thẻ kỳ thi/học thuật muốn ưu tiên trong nhóm lấp đầy (lớp thẻ). */
  tags?: string[];
  /**
   * Nguồn drill của TT-02: luyện theo một mẫu lỗi trong bản chẩn
   * đoán đã lưu — server tự đọc danh sách từ từ bản chẩn đoán,
   * client không gửi từ thô.
   */
  diagnosisPattern?: { diagnosisId: string; patternIndex: number };
  /**
   * Nguồn "học theo danh sách cá nhân" (MY-DICTIONARY): server tự
   * đọc items của danh sách thuộc profile (client không gửi từ),
   * loại trừ lẫn nhau với diagnosisPattern, không trừ liều ngày —
   * cùng khuôn nguồn drill của TT-02.
   */
  wordListId?: string;
  /**
   * Nguồn ôn từ ván Nối Từ (cầu nối FSRS): client gửi từ thô đã
   * chọn ở màn tổng kết ván (từ bị chặn trước, NOT_LEMMA đã thay
   * bằng lemma gợi ý, rồi từ mới gặp) — server làm sạch, ánh xạ về
   * headword và trả phiên có sourceConfig.kind 'wordchain_review'
   * (phiên mở khác trả về khi chặn mềm thì kind khác hẳn).
   */
  wordchainReview?: { words: string[] };
}

export type SelfRating = 'know' | 'dontknow' | 'mastered';

export interface SubmitResultBody {
  stage: StudyStageName;
  wrongTimes: number;
  durationMs?: number;
  selfRating?: SelfRating | null;
}

export interface SubmitResultResponse {
  item: {
    id: string;
    word: string;
    status: string;
    stage: StudyStageName;
    wrongTimes: number;
    grade?: number;
    gradeLabel?: string;
    nextDueAt?: string;
    mastered?: boolean;
  };
  session: {
    doneItems: number;
    totalItems: number;
    currentPosition: number;
    status: string;
  };
  nextItemId: string | null;
  retryItems?: string[];
}

export type VocabBook = 'saved' | 'wrong' | 'mastered' | 'learning';

export interface VocabBookItem {
  word: string;
  card: {
    word: string;
    phonetic: string | null;
    cefr_level: string | null;
    /** CEFR GĐ1: cờ cấp ước lượng (server cộng thêm; thiếu → undefined = chuẩn). */
    cefr_suggested?: boolean;
    meaning_vi: string | null;
    /** Khoá thẻ kỳ thi/học thuật của từ (lớp thẻ). */
    tags: string[];
  };
  learningState: string;
  isSaved: boolean;
  dueAt: string | null;
  reps: number;
  wrongTotal: number;
  masteredAt: string | null;
}

export interface VocabWordsPage {
  items: VocabBookItem[];
  total: number;
  page: number;
  pageSize: number;
}

// ─── Lỗi API ────────────────────────────────────────────────

export class VocabApiError extends Error {
  status: number;
  code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = 'VocabApiError';
    this.status = status;
    this.code = code;
  }
}

async function vocabFetch<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, {
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    ...init,
  });
  const body: unknown = await res.json().catch(() => null);
  if (!res.ok) {
    const err = (body as { error?: { code?: string; message?: string } } | null)?.error;
    throw new VocabApiError(
      res.status,
      err?.code ?? 'INTERNAL_ERROR',
      err?.message ?? `Yêu cầu thất bại (${res.status})`
    );
  }
  return body as T;
}

// ─── Ghi vết tra cứu (TT-05) ────────────────────────────────

/**
 * Ghi vết một lượt tra THÀNH CÔNG vào hàng đợi ôn (POST /lookups).
 * Fire-and-forget: nuốt mọi lỗi và trả null — ghi vết là việc nền,
 * không bao giờ được làm phiền luồng tra từ. Thành công trả payload
 * gồm cờ `saved` để popup khởi tạo đúng trạng thái nút Lưu.
 */
export async function recordLookup(
  word: string,
  context?: LookupContext
): Promise<RecordLookupResult | null> {
  try {
    const res = await fetch('/api/vocab/lookups', {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        word,
        articleId: context?.articleId ?? null,
        segmentIndex: context?.segmentIndex ?? null,
        sentence: context?.sentence ?? null,
      }),
    });
    if (!res.ok) return null;
    const body: unknown = await res.json().catch(() => null);
    if (!body || typeof body !== 'object') return null;
    const b = body as { queued?: unknown; word?: unknown; saved?: unknown };
    if (typeof b.word !== 'string') return null;
    return {
      queued: b.queued === true,
      word: b.word,
      saved: b.saved === true,
    };
  } catch {
    // Nuốt lỗi có chủ đích: mất một vết tra không được phép ảnh hưởng
    // tới trải nghiệm tra từ đang diễn ra.
    return null;
  }
}

// ─── Cấu hình học ───────────────────────────────────────────

export async function getVocabSettings(): Promise<VocabSettings> {
  return vocabFetch<VocabSettings>('/api/vocab/settings');
}

export async function updateVocabSettings(
  patch: Partial<VocabSettings>
): Promise<VocabSettings> {
  return vocabFetch<VocabSettings>('/api/vocab/settings', {
    method: 'PUT',
    body: JSON.stringify(patch),
  });
}

// ─── Hôm nay + thói quen học ────────────────────────────────

export async function getToday(): Promise<VocabToday> {
  return vocabFetch<VocabToday>('/api/vocab/today');
}

export async function getStats(): Promise<VocabStats> {
  return vocabFetch<VocabStats>('/api/vocab/stats');
}

export async function getProgress(): Promise<VocabProgress> {
  return vocabFetch<VocabProgress>('/api/vocab/progress');
}

// ─── Lớp thẻ kỳ thi/học thuật ───────────────────────────────

/**
 * Danh mục thẻ (GET /api/vocab/tags) — nguồn nhãn + số từ duy nhất
 * cho trục lọc ở trang Học từ và chip thẻ trên các bề mặt từ vựng.
 * Server luôn trả đủ 4 thẻ theo thứ tự cố định.
 */
export async function getTags(): Promise<VocabTagsResponse> {
  return vocabFetch<VocabTagsResponse>('/api/vocab/tags');
}

// ─── Phiên học ──────────────────────────────────────────────

export async function createSession(sources?: SessionSources): Promise<VocabSessionPayload> {
  return vocabFetch<VocabSessionPayload>('/api/vocab/sessions', {
    method: 'POST',
    body: JSON.stringify(sources ? { sources } : {}),
  });
}

export async function getSession(sessionId: string): Promise<VocabSessionPayload> {
  return vocabFetch<VocabSessionPayload>(
    `/api/vocab/sessions/${encodeURIComponent(sessionId)}`
  );
}

export async function submitItemResult(
  sessionId: string,
  itemId: string,
  body: SubmitResultBody
): Promise<SubmitResultResponse> {
  return vocabFetch<SubmitResultResponse>(
    `/api/vocab/sessions/${encodeURIComponent(sessionId)}/items/${encodeURIComponent(itemId)}/result`,
    { method: 'POST', body: JSON.stringify(body) }
  );
}

export async function completeSession(sessionId: string): Promise<VocabSessionPayload> {
  return vocabFetch<VocabSessionPayload>(
    `/api/vocab/sessions/${encodeURIComponent(sessionId)}/complete`,
    { method: 'POST', body: JSON.stringify({}) }
  );
}

export async function abandonSession(sessionId: string): Promise<VocabSessionPayload> {
  return vocabFetch<VocabSessionPayload>(
    `/api/vocab/sessions/${encodeURIComponent(sessionId)}/abandon`,
    { method: 'POST', body: JSON.stringify({}) }
  );
}

// ─── Các sổ từ + thao tác theo từ ───────────────────────────

export async function getWords(
  book: VocabBook,
  page = 1,
  pageSize = 50
): Promise<VocabWordsPage> {
  return vocabFetch<VocabWordsPage>(
    `/api/vocab/words?book=${encodeURIComponent(book)}&page=${page}&pageSize=${pageSize}`
  );
}

/**
 * Đặt/bỏ Lưu từ (POST /words/:word/favorite) cho nút Lưu trong popup
 * tra từ và trang sổ; trả trạng thái saved SAU khi ghi từ chính
 * response của endpoint, hoặc null khi ghi thất bại để UI giữ
 * nguyên trạng thái cũ.
 */
export async function setWordSaved(word: string, saved: boolean): Promise<boolean | null> {
  try {
    const res = await fetch(
      `/api/vocab/words/${encodeURIComponent(word)}/favorite`,
      {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ saved }),
      },
    );
    if (!res.ok) return null;
    const body: unknown = await res.json();
    if (body && typeof body === 'object' && typeof (body as { saved?: unknown }).saved === 'boolean') {
      return (body as { saved: boolean }).saved;
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * Đọc trạng thái Lưu HIỆN TẠI của một từ (GET /words/:word/favorite —
 * endpoint chỉ đọc, không ghi vết tra, không đụng hàng đợi ôn) cho
 * các bề mặt không có ngữ cảnh ghi vết như trang Từ điển độc lập:
 * nhờ nó nút Lưu khởi tạo đúng ngay khi thẻ từ hiển thị, kể cả khi
 * mở qua liên kết sâu hoặc quay lại từ từ họ hàng. Trả null khi đọc
 * thất bại để UI giữ nguyên trạng thái đang có (suy giảm mềm).
 */
export async function getWordSaved(word: string): Promise<boolean | null> {
  try {
    const res = await fetch(
      `/api/vocab/words/${encodeURIComponent(word)}/favorite`,
      { credentials: 'include' },
    );
    if (!res.ok) return null;
    const body: unknown = await res.json();
    if (body && typeof body === 'object' && typeof (body as { saved?: unknown }).saved === 'boolean') {
      return (body as { saved: boolean }).saved;
    }
    return null;
  } catch {
    return null;
  }
}

/** Đặt/bỏ ĐÃ THUỘC (POST /words/:word/mastered) — cùng quy ước trả null khi thất bại. */
export async function setWordMastered(word: string, mastered: boolean): Promise<boolean | null> {
  try {
    const res = await fetch(
      `/api/vocab/words/${encodeURIComponent(word)}/mastered`,
      {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mastered }),
      },
    );
    if (!res.ok) return null;
    const body: unknown = await res.json();
    if (body && typeof body === 'object' && typeof (body as { mastered?: unknown }).mastered === 'boolean') {
      return (body as { mastered: boolean }).mastered;
    }
    return null;
  } catch {
    return null;
  }
}

/** "Đưa vào phiên học" (POST /words/:word/enqueue) — true khi từ đã vào hàng đợi. */
export async function enqueueWord(word: string): Promise<boolean> {
  try {
    const res = await fetch(
      `/api/vocab/words/${encodeURIComponent(word)}/enqueue`,
      {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      },
    );
    if (!res.ok) return false;
    const body: unknown = await res.json().catch(() => null);
    return !!body && typeof body === 'object' && (body as { queued?: unknown }).queued === true;
  } catch {
    return false;
  }
}
