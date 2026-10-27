/**
 * Lịch sử tra từ điển theo tài khoản (migration 034 — đợt "Từ điển
 * mở cho khách + lịch sử tra từ", user duyệt 2026-10-26).
 *
 *  - POST /api/dictionary/history: FE báo MỘT lượt tra THÀNH CÔNG
 *    (phía FE là trọng tài điểm ghi — chỉ ghi khi thẻ định nghĩa
 *    hiện thành công). Ban đầu chỉ trang Từ điển ghi; từ B8 (Đợt 3
 *    chương trình 7/11) các popup tra từ (WordLookup trong bài
 *    luyện/sổ/thống kê, WordPopup trong game) cũng báo qua ĐÚNG
 *    đường này qua recordDictionaryLookup phía FE — hợp đồng và
 *    luật gộp/trần dưới đây không đổi. Server upsert theo (profile_id, word): cộng số
 *    lần, giữ mốc đầu, cập nhật mốc gần nhất + ảnh chụp CEFR/nghĩa.
 *  - GET /api/dictionary/history: danh sách cho khối "Lịch sử tra
 *    từ" — sort recent (mốc gần nhất) hoặc frequent (số lần giảm
 *    dần, hoà thì gần nhất trước).
 *  - DELETE /api/dictionary/history: xoá toàn bộ lịch sử của hồ sơ.
 *  - POST /api/dictionary/history/merge: gộp lịch sử KHÁCH từ
 *    localStorage khi người dùng đăng nhập (cộng số lần, mốc đầu =
 *    min, mốc cuối = max, ảnh chụp lấy của phía có mốc cuối mới
 *    hơn). Validate TOÀN batch trước khi ghi — một mục lỗi là 422
 *    cả request, không ghi nửa vời; gộp chạy trong transaction.
 *
 * Validate tách hàm thuần (parseHistoryItem / mergeHistoryValues)
 * để test không cần DB — cùng tiền lệ exerciseResults.
 */

import { pool } from '../db';

export const HISTORY_SORTS = ['recent', 'frequent'] as const;
export type HistorySort = (typeof HISTORY_SORTS)[number];

export const HISTORY_LIST_DEFAULT_LIMIT = 12;
export const HISTORY_LIST_MAX_LIMIT = 50;
export const HISTORY_MERGE_MAX_ITEMS = 50;
export const HISTORY_GLOSS_MAX_LENGTH = 300;
export const HISTORY_WORD_MAX_LENGTH = 64;
export const HISTORY_COUNT_MAX = 1000;

const CEFR_LEVELS = ['A1', 'A2', 'B1', 'B2', 'C1', 'C2'] as const;

/** Dạng đã chuẩn hoá dùng trong service (mốc là ms epoch). */
export interface NormalizedHistoryItem {
  word: string;
  cefr: string | null;
  gloss: string | null;
  count: number;
  firstAt: number;
  lastAt: number;
}

/** Dạng trả ra API (snake_case như các endpoint còn lại của app). */
export interface DictHistoryApiItem {
  word: string;
  cefr_level: string | null;
  gloss: string | null;
  count: number;
  first_looked_at: string;
  last_looked_at: string;
}

export interface HistoryServiceResult {
  status: number;
  body: any;
}

function errorResult(status: number, code: string, message: string): HistoryServiceResult {
  return { status, body: { error: { code, message } } };
}

function validationError(message: string): HistoryServiceResult {
  return errorResult(422, 'VALIDATION_ERROR', message);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Chuẩn hoá từ cho lịch sử: trim + viết thường; hợp lệ khi 1..64 ký
 * tự và chứa ít nhất một chữ cái a–z (từ tra thành công luôn là
 * headword hợp lệ — đầu vào ngoài hình dạng này là bug client).
 * Trả null khi không hợp lệ.
 */
export function normalizeHistoryWord(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const word = raw.trim().toLowerCase();
  if (word.length === 0 || word.length > HISTORY_WORD_MAX_LENGTH) return null;
  if (!/[a-z]/.test(word)) return null;
  return word;
}

function parseTimestamp(raw: unknown): number | null {
  if (typeof raw === 'number' && Number.isFinite(raw) && raw > 0) return Math.floor(raw);
  if (typeof raw === 'string') {
    const ms = Date.parse(raw);
    if (Number.isFinite(ms) && ms > 0) return ms;
  }
  return null;
}

/**
 * Validate + chuẩn hoá MỘT mục lịch sử từ payload thô.
 * - withCountAndTimestamps = false (ghi 1 lượt): count/mốc do server
 *   gán (1 / now) — payload gửi thêm cũng bị bỏ qua.
 * - withCountAndTimestamps = true (gộp từ local): count nguyên
 *   1..1000, firstAt/lastAt bắt buộc parse được và firstAt <= lastAt.
 * Trả null khi không hợp lệ.
 */
export function parseHistoryItem(
  raw: unknown,
  opts: { withCountAndTimestamps: boolean; now?: number },
): NormalizedHistoryItem | null {
  if (!isRecord(raw)) return null;

  const word = normalizeHistoryWord(raw.word);
  if (!word) return null;

  let cefr: string | null = null;
  if (raw.cefr !== undefined && raw.cefr !== null) {
    if (typeof raw.cefr !== 'string' || !(CEFR_LEVELS as readonly string[]).includes(raw.cefr)) {
      return null;
    }
    cefr = raw.cefr;
  }

  let gloss: string | null = null;
  if (raw.gloss !== undefined && raw.gloss !== null) {
    if (typeof raw.gloss !== 'string') return null;
    const trimmed = raw.gloss.trim();
    gloss = trimmed === '' ? null : trimmed.slice(0, HISTORY_GLOSS_MAX_LENGTH);
  }

  if (!opts.withCountAndTimestamps) {
    const now = opts.now ?? Date.now();
    return { word, cefr, gloss, count: 1, firstAt: now, lastAt: now };
  }

  const count = raw.count;
  if (typeof count !== 'number' || !Number.isInteger(count) || count < 1 || count > HISTORY_COUNT_MAX) {
    return null;
  }
  const firstAt = parseTimestamp(raw.firstAt);
  const lastAt = parseTimestamp(raw.lastAt);
  if (firstAt === null || lastAt === null || firstAt > lastAt) return null;

  return { word, cefr, gloss, count, firstAt, lastAt };
}

/**
 * Ngữ nghĩa gộp THUẦN: count cộng dồn; mốc đầu = min; mốc cuối =
 * max; ảnh chụp (cefr/gloss) lấy của phía có mốc cuối mới hơn —
 * hoà mốc thì lấy incoming (b). Câu upsert SQL bên dưới dùng đúng
 * ngữ nghĩa này (mọi biểu thức SET của Postgres đọc giá trị TRƯỚC
 * update của dòng nên CASE theo last_looked_at là nhất quán).
 */
export function mergeHistoryValues(
  existing: NormalizedHistoryItem,
  incoming: NormalizedHistoryItem,
): NormalizedHistoryItem {
  const newer = incoming.lastAt >= existing.lastAt ? incoming : existing;
  return {
    word: existing.word,
    cefr: newer.cefr,
    gloss: newer.gloss,
    count: existing.count + incoming.count,
    firstAt: Math.min(existing.firstAt, incoming.firstAt),
    lastAt: Math.max(existing.lastAt, incoming.lastAt),
  };
}

interface HistoryRow {
  word: string;
  cefr_level: string | null;
  gloss: string | null;
  lookup_count: number;
  first_looked_at: string | Date;
  last_looked_at: string | Date;
}

function rowToApiItem(row: HistoryRow): DictHistoryApiItem {
  return {
    word: row.word,
    cefr_level: row.cefr_level,
    gloss: row.gloss,
    count: row.lookup_count,
    first_looked_at: new Date(row.first_looked_at).toISOString(),
    last_looked_at: new Date(row.last_looked_at).toISOString(),
  };
}

const UPSERT_SQL = `
  INSERT INTO dictionary_lookup_history
    (profile_id, word, cefr_level, gloss, lookup_count, first_looked_at, last_looked_at)
  VALUES ($1, $2, $3, $4, $5, $6, $7)
  ON CONFLICT (profile_id, word) DO UPDATE SET
    lookup_count = dictionary_lookup_history.lookup_count + EXCLUDED.lookup_count,
    first_looked_at = LEAST(dictionary_lookup_history.first_looked_at, EXCLUDED.first_looked_at),
    cefr_level = CASE WHEN EXCLUDED.last_looked_at >= dictionary_lookup_history.last_looked_at
                      THEN EXCLUDED.cefr_level ELSE dictionary_lookup_history.cefr_level END,
    gloss = CASE WHEN EXCLUDED.last_looked_at >= dictionary_lookup_history.last_looked_at
                 THEN EXCLUDED.gloss ELSE dictionary_lookup_history.gloss END,
    last_looked_at = GREATEST(dictionary_lookup_history.last_looked_at, EXCLUDED.last_looked_at)
  RETURNING word, cefr_level, gloss, lookup_count, first_looked_at, last_looked_at
`;

type QueryFn = (sql: string, params: unknown[]) => Promise<{ rows: HistoryRow[] }>;

async function upsertWith(query: QueryFn, profileId: string, item: NormalizedHistoryItem): Promise<DictHistoryApiItem> {
  const { rows } = await query(UPSERT_SQL, [
    profileId,
    item.word,
    item.cefr,
    item.gloss,
    item.count,
    new Date(item.firstAt).toISOString(),
    new Date(item.lastAt).toISOString(),
  ]);
  return rowToApiItem(rows[0]);
}

async function listWith(
  query: QueryFn,
  profileId: string,
  sort: HistorySort,
  limit: number,
): Promise<DictHistoryApiItem[]> {
  const order =
    sort === 'frequent'
      ? 'lookup_count DESC, last_looked_at DESC'
      : 'last_looked_at DESC';
  const { rows } = await query(
    `SELECT word, cefr_level, gloss, lookup_count, first_looked_at, last_looked_at
       FROM dictionary_lookup_history
      WHERE profile_id = $1
      ORDER BY ${order}
      LIMIT $2`,
    [profileId, limit],
  );
  return rows.map(rowToApiItem);
}

/** Ghi MỘT lượt tra thành công (count +1, mốc do server gán). */
export async function recordHistoryItem(profileId: string, rawBody: unknown): Promise<HistoryServiceResult> {
  const item = parseHistoryItem(rawBody, { withCountAndTimestamps: false });
  if (!item) return validationError('Dữ liệu lượt tra không hợp lệ.');
  const saved = await upsertWith(pool.query.bind(pool) as QueryFn, profileId, item);
  return { status: 201, body: { item: saved } };
}

/** Đọc danh sách lịch sử của hồ sơ (sort + limit đã validate/kẹp). */
export async function getHistoryList(
  profileId: string,
  rawQuery: { sort?: unknown; limit?: unknown },
): Promise<HistoryServiceResult> {
  let sort: HistorySort = 'recent';
  if (rawQuery.sort !== undefined) {
    if (rawQuery.sort !== 'recent' && rawQuery.sort !== 'frequent') {
      return validationError('Tham số sort phải là "recent" hoặc "frequent".');
    }
    sort = rawQuery.sort;
  }

  let limit = HISTORY_LIST_DEFAULT_LIMIT;
  if (rawQuery.limit !== undefined) {
    const parsed = typeof rawQuery.limit === 'string' ? Number(rawQuery.limit) : NaN;
    if (!Number.isFinite(parsed)) return validationError('Tham số limit không hợp lệ.');
    limit = Math.min(HISTORY_LIST_MAX_LIMIT, Math.max(1, Math.floor(parsed)));
  }

  const items = await listWith(pool.query.bind(pool) as QueryFn, profileId, sort, limit);
  return { status: 200, body: { items } };
}

/** Xoá toàn bộ lịch sử của hồ sơ. */
export async function clearHistoryFor(profileId: string): Promise<HistoryServiceResult> {
  await pool.query('DELETE FROM dictionary_lookup_history WHERE profile_id = $1', [profileId]);
  return { status: 200, body: { cleared: true } };
}

/**
 * Gộp lịch sử khách (từ localStorage) vào tài khoản: validate toàn
 * batch trước, sau đó upsert từng mục trong MỘT transaction. Trả
 * kèm danh sách sau gộp (sort recent, limit mặc định) để FE dùng
 * luôn thay cho một vòng GET.
 */
export async function mergeHistoryItems(profileId: string, rawBody: unknown): Promise<HistoryServiceResult> {
  if (!isRecord(rawBody) || !Array.isArray(rawBody.items)) {
    return validationError('Dữ liệu gộp lịch sử không hợp lệ.');
  }
  if (rawBody.items.length > HISTORY_MERGE_MAX_ITEMS) {
    return validationError(`Một lần gộp tối đa ${HISTORY_MERGE_MAX_ITEMS} mục.`);
  }

  const parsed: NormalizedHistoryItem[] = [];
  for (const rawItem of rawBody.items) {
    const item = parseHistoryItem(rawItem, { withCountAndTimestamps: true });
    if (!item) return validationError('Có mục lịch sử không hợp lệ trong dữ liệu gộp.');
    parsed.push(item);
  }

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const query: QueryFn = (sql, params) => client.query(sql, params) as Promise<{ rows: HistoryRow[] }>;
    for (const item of parsed) {
      await upsertWith(query, profileId, item);
    }
    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }

  const items = await listWith(pool.query.bind(pool) as QueryFn, profileId, 'recent', HISTORY_LIST_DEFAULT_LIMIT);
  return { status: 200, body: { merged: parsed.length, items } };
}
