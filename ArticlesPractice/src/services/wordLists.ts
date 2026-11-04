/**
 * Service "Từ điển của tôi" — phía client cho danh sách từ cá nhân
 * (MY-DICTIONARY, Cách 1 — hợp đồng ở MY-DICTIONARY-DESIGN.md).
 *
 * Mọi endpoint nằm dưới /api/word-lists, đều `authenticateProfile`
 * phía server (khách gọi sẽ 401) và kèm credentials: 'include' như
 * mọi service khác. Quy ước lỗi theo khuôn services/vocab: ném
 * WordListApiError (status + code + message tiếng Việt từ server)
 * để bề mặt hiển thị đúng lý do (vd 422 WORD_NOT_FOUND khi thêm từ
 * không có trong kho, 422 LIST_LIMIT khi chạm trần 50 danh sách).
 */

import type { BrowseLevel } from './dictionary';

// ─── Kiểu dữ liệu theo hợp đồng ─────────────────────────────

export interface WordListSummary {
  id: string;
  name: string;
  wordCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface WordListWord {
  word: string;
  phonetic: string | null;
  glossVi: string | null;
  /** Thang đầy đủ tới C2 như endpoint duyệt (kho có từ C2). */
  cefrLevel: BrowseLevel | null;
  audioUrl: string | null;
  /** Hệ số cân bằng âm lượng của audioUrl (đợt loudness 2026-11-04);
   *  payload cũ thiếu -> chuẩn hoá về 1. */
  audioGain: number;
}

export interface WordListWordsPage {
  words: WordListWord[];
  nextCursor: string | null;
}

export interface AddWordToListResult {
  added: boolean;
  /** Headword sau chuẩn hoá/ánh xạ (server trả khi thêm mới). */
  word?: string;
}

export interface AddFilterToListResult {
  added: number;
  matched: number;
  total: number;
}

/**
 * Tham số lọc của from-filter — ĐÚNG tên trường của endpoint duyệt
 * (browse), để server dùng lại nguyên logic lọc của browse.
 */
export interface WordListFilterParams {
  level?: BrowseLevel | null;
  tag?: string | null;
  q?: string;
  hasAudio?: boolean;
  includeEstimated?: boolean;
}

// ─── Lỗi API ────────────────────────────────────────────────

export class WordListApiError extends Error {
  status: number;
  code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = 'WordListApiError';
    this.status = status;
    this.code = code;
  }
}

async function wordListsFetch<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, {
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    ...init,
  });
  const body: unknown = await res.json().catch(() => null);
  if (!res.ok) {
    const err = (body as { error?: { code?: string; message?: string } } | null)?.error;
    throw new WordListApiError(
      res.status,
      err?.code ?? 'INTERNAL_ERROR',
      err?.message ?? `Yêu cầu thất bại (${res.status})`,
    );
  }
  return body as T;
}

// ─── Chuẩn hoá phòng thủ ────────────────────────────────────

function asCount(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : 0;
}

function asNullableString(value: unknown): string | null {
  return typeof value === 'string' && value !== '' ? value : null;
}

/** Hệ số cân bằng âm lượng: chỉ số hữu hạn thuộc (0, 1] mới có hiệu lực, còn lại -> 1. */
function asGain(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 && value <= 1
    ? value
    : 1;
}

const WORD_LIST_LEVELS: readonly string[] = ['A1', 'A2', 'B1', 'B2', 'C1', 'C2'];

function normalizeSummary(raw: unknown): WordListSummary | null {
  if (!raw || typeof raw !== 'object') return null;
  const item = raw as Record<string, unknown>;
  if (typeof item.id !== 'string' || item.id === '') return null;
  return {
    id: item.id,
    name: typeof item.name === 'string' ? item.name : '',
    wordCount: asCount(item.wordCount ?? item.word_count),
    createdAt: typeof item.createdAt === 'string' ? item.createdAt : '',
    updatedAt: typeof item.updatedAt === 'string' ? item.updatedAt : '',
  };
}

function normalizeWord(raw: unknown): WordListWord | null {
  if (!raw || typeof raw !== 'object') return null;
  const item = raw as Record<string, unknown>;
  if (typeof item.word !== 'string' || item.word === '') return null;
  const levelRaw = item.cefrLevel ?? item.cefr_level;
  return {
    word: item.word,
    phonetic: asNullableString(item.phonetic),
    glossVi: asNullableString(item.glossVi ?? item.gloss_vi ?? item.meaningVi ?? item.meaning_vi),
    cefrLevel:
      typeof levelRaw === 'string' && WORD_LIST_LEVELS.includes(levelRaw)
        ? (levelRaw as BrowseLevel)
        : null,
    audioUrl: asNullableString(item.audioUrl ?? item.audio_url),
    audioGain: asGain(item.audioGain ?? item.audio_gain),
  };
}

// ─── CRUD danh sách ─────────────────────────────────────────

/** GET /api/word-lists → danh sách của chính profile, mới sửa trước. */
export async function getWordLists(): Promise<WordListSummary[]> {
  const body = await wordListsFetch<{ lists?: unknown }>('/api/word-lists');
  const rawList = Array.isArray(body?.lists) ? body.lists : [];
  return rawList
    .map(normalizeSummary)
    .filter((item): item is WordListSummary => item !== null);
}

/** POST /api/word-lists { name } → 201 { list }. */
export async function createWordList(name: string): Promise<WordListSummary> {
  const body = await wordListsFetch<{ list?: unknown }>('/api/word-lists', {
    method: 'POST',
    body: JSON.stringify({ name }),
  });
  const list = normalizeSummary(body?.list);
  if (!list) throw new WordListApiError(500, 'INTERNAL_ERROR', 'Phản hồi tạo danh sách không hợp lệ');
  return list;
}

/** PATCH /api/word-lists/:id { name } → danh sách sau đổi tên. */
export async function renameWordList(id: string, name: string): Promise<WordListSummary> {
  const body = await wordListsFetch<{ list?: unknown }>(
    `/api/word-lists/${encodeURIComponent(id)}`,
    { method: 'PATCH', body: JSON.stringify({ name }) },
  );
  const list = normalizeSummary(body?.list ?? body);
  if (!list) throw new WordListApiError(500, 'INTERNAL_ERROR', 'Phản hồi đổi tên không hợp lệ');
  return list;
}

/** DELETE /api/word-lists/:id — items bị xoá theo cascade phía server. */
export async function deleteWordList(id: string): Promise<void> {
  await wordListsFetch<unknown>(`/api/word-lists/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  });
}

// ─── Từ trong danh sách ─────────────────────────────────────

/** GET /api/word-lists/:id/words?limit&cursor — phân trang keyset theo word tăng dần. */
export async function getWordListWords(
  id: string,
  cursor?: string | null,
  limit = 50,
): Promise<WordListWordsPage> {
  const query = new URLSearchParams();
  query.set('limit', String(limit));
  if (cursor) query.set('cursor', cursor);
  const body = await wordListsFetch<{ words?: unknown; nextCursor?: unknown }>(
    `/api/word-lists/${encodeURIComponent(id)}/words?${query.toString()}`,
  );
  const rawWords = Array.isArray(body?.words) ? body.words : [];
  return {
    words: rawWords
      .map(normalizeWord)
      .filter((item): item is WordListWord => item !== null),
    nextCursor: asNullableString(body?.nextCursor ?? (body as { next_cursor?: unknown })?.next_cursor),
  };
}

/**
 * POST /api/word-lists/:id/words { word } — server chuẩn hoá và ánh
 * xạ về headword: thêm mới → { added: true, word }, đã có →
 * { added: false }, từ không có trong kho → 422 WORD_NOT_FOUND.
 */
export async function addWordToList(
  id: string,
  word: string,
): Promise<AddWordToListResult> {
  const body = await wordListsFetch<{ added?: unknown; word?: unknown }>(
    `/api/word-lists/${encodeURIComponent(id)}/words`,
    { method: 'POST', body: JSON.stringify({ word }) },
  );
  return {
    added: body?.added === true,
    word: typeof body?.word === 'string' ? body.word : undefined,
  };
}

/**
 * POST /api/word-lists/:id/words/from-filter — thêm CẢ TẬP đang lọc
 * ở khối Duyệt vào danh sách. Chỉ gửi các tham số đang thực sự bật,
 * đúng tên trường của browse (level/tag/q/hasAudio/includeEstimated).
 */
export async function addFilterToList(
  id: string,
  filter: WordListFilterParams,
): Promise<AddFilterToListResult> {
  const payload: Record<string, unknown> = {};
  if (filter.level) payload.level = filter.level;
  if (filter.tag) payload.tag = filter.tag;
  const q = filter.q?.trim();
  if (q) payload.q = q;
  if (filter.hasAudio) payload.hasAudio = true;
  if (filter.includeEstimated) payload.includeEstimated = true;
  const body = await wordListsFetch<{ added?: unknown; matched?: unknown; total?: unknown }>(
    `/api/word-lists/${encodeURIComponent(id)}/words/from-filter`,
    { method: 'POST', body: JSON.stringify(payload) },
  );
  return {
    added: asCount(body?.added),
    matched: asCount(body?.matched),
    total: asCount(body?.total),
  };
}

/** DELETE /api/word-lists/:id/words/:word — gỡ một từ khỏi danh sách. */
export async function removeWordFromList(id: string, word: string): Promise<void> {
  await wordListsFetch<unknown>(
    `/api/word-lists/${encodeURIComponent(id)}/words/${encodeURIComponent(word)}`,
    { method: 'DELETE' },
  );
}
