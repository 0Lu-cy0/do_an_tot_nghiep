/**
 * Word lists — MY-DICTIONARY (2026-11-04): "Từ điển của tôi",
 * danh sách từ cá nhân của người học. Thiết kế:
 * MY-DICTIONARY-DESIGN.md (Cách 1).
 *
 * Nguyên tắc như vocab/vocabSessions: mọi hàm trả
 * { status, body }; danh tính chỉ từ authenticateProfile
 * (profileId) — danh sách không thuộc profile luôn là 404
 * (không lộ tồn tại của người khác). Từ lưu trong danh sách
 * LUÔN là headword: thêm-tay đi qua normalizeLookupToken +
 * mapWordsToHeadwords (cùng cơ chế drill TT-02), thêm-cả-tập
 * resolve bằng đúng logic lọc của browse từ điển
 * (resolveBrowseFilterHeadwords — không viết lại điều kiện lọc).
 */

import { randomUUID as uuidv4 } from 'node:crypto';
import { pool } from '../db';
import { errorResult, type VocabServiceResult } from './vocab';
import { mapWordsToHeadwords } from './vocabSessions';
import { normalizeLookupToken } from '../routes/wordchain/validation';
import {
  resolveBrowseFilterHeadwords,
  BROWSE_FILTER_MAX_WORDS,
} from '../routes/wordchain/dictionary';
import { audioGainFor } from '../data/audioGains';

/** Trần danh sách theo profile (hợp đồng MY-DICTIONARY). */
export const WORD_LIST_LIMIT = 50;
/** Tên danh sách: trim, 1–60 ký tự. */
export const WORD_LIST_NAME_MAX = 60;

const WORDS_DEFAULT_LIMIT = 50;
const WORDS_MAX_LIMIT = 100;

// ─── Tiện ích chung ──────────────────────────────────────────

function stringOrNull(value: unknown): string | null {
  return typeof value === 'string' && value !== '' ? value : null;
}

/** Validate tên danh sách từ body: trả tên đã trim hoặc lỗi 422. */
function validateListName(
  body: unknown,
): { ok: true; name: string } | { ok: false; result: VocabServiceResult } {
  const raw =
    body && typeof body === 'object' ? (body as Record<string, unknown>).name : undefined;
  if (typeof raw !== 'string') {
    return {
      ok: false,
      result: errorResult(422, 'VALIDATION_ERROR', 'Tên danh sách phải là chuỗi ký tự'),
    };
  }
  const name = raw.trim();
  if (name.length === 0) {
    return {
      ok: false,
      result: errorResult(422, 'VALIDATION_ERROR', 'Tên danh sách không được để trống'),
    };
  }
  if (name.length > WORD_LIST_NAME_MAX) {
    return {
      ok: false,
      result: errorResult(
        422,
        'VALIDATION_ERROR',
        `Tên danh sách tối đa ${WORD_LIST_NAME_MAX} ký tự`,
      ),
    };
  }
  return { ok: true, name };
}

interface OwnedListRow {
  id: string;
  name: string;
}

/** Đọc danh sách thuộc profile; không có / không phải chủ → null (route ánh xạ 404). */
async function loadOwnedList(
  profileId: string,
  listId: string,
): Promise<OwnedListRow | null> {
  const res = await pool.query(
    `SELECT id, name FROM word_lists WHERE id = $1 AND profile_id = $2`,
    [listId, profileId],
  );
  return res.rows.length > 0 ? (res.rows[0] as OwnedListRow) : null;
}

function listNotFound(): VocabServiceResult {
  return errorResult(404, 'NOT_FOUND', 'Không tìm thấy danh sách');
}

/** Danh sách vừa đổi nội dung → updated_at = now() để sắp xếp "vừa dùng" lên đầu. */
async function touchList(listId: string): Promise<void> {
  await pool.query(`UPDATE word_lists SET updated_at = now() WHERE id = $1`, [listId]);
}

function listDto(row: any) {
  return {
    id: row.id,
    name: row.name,
    wordCount: Number(row.word_count ?? 0) || 0,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

// ─── CRUD danh sách ──────────────────────────────────────────

export async function listLists(profileId: string): Promise<VocabServiceResult> {
  try {
    const res = await pool.query(
      `SELECT wl.id, wl.name, wl.created_at, wl.updated_at,
              COUNT(wli.word)::int AS word_count
         FROM word_lists wl
         LEFT JOIN word_list_items wli ON wli.list_id = wl.id
        WHERE wl.profile_id = $1
        GROUP BY wl.id
        ORDER BY wl.updated_at DESC, wl.created_at DESC`,
      [profileId],
    );
    return { status: 200, body: { lists: res.rows.map(listDto) } };
  } catch (err) {
    console.error('[WordLists] listLists error:', err);
    return errorResult(500, 'INTERNAL_ERROR', 'Lỗi máy chủ nội bộ');
  }
}

export async function createList(
  profileId: string,
  body: unknown,
): Promise<VocabServiceResult> {
  const validated = validateListName(body);
  if (!validated.ok) return validated.result;
  try {
    const countRes = await pool.query(
      `SELECT COUNT(*)::int AS n FROM word_lists WHERE profile_id = $1`,
      [profileId],
    );
    if ((countRes.rows[0].n as number) >= WORD_LIST_LIMIT) {
      return errorResult(
        422,
        'LIST_LIMIT',
        `Mỗi tài khoản tối đa ${WORD_LIST_LIMIT} danh sách từ`,
      );
    }
    const id = uuidv4();
    const res = await pool.query(
      `INSERT INTO word_lists (id, profile_id, name)
       VALUES ($1, $2, $3)
       RETURNING id, name, created_at, updated_at, 0::int AS word_count`,
      [id, profileId, validated.name],
    );
    return { status: 201, body: { list: listDto(res.rows[0]) } };
  } catch (err) {
    console.error('[WordLists] createList error:', err);
    return errorResult(500, 'INTERNAL_ERROR', 'Lỗi máy chủ nội bộ');
  }
}

export async function renameList(
  profileId: string,
  listId: string,
  body: unknown,
): Promise<VocabServiceResult> {
  const validated = validateListName(body);
  if (!validated.ok) return validated.result;
  try {
    const owned = await loadOwnedList(profileId, listId);
    if (!owned) return listNotFound();
    const res = await pool.query(
      `UPDATE word_lists SET name = $1, updated_at = now()
        WHERE id = $2 AND profile_id = $3
        RETURNING id, name, created_at, updated_at,
          (SELECT COUNT(*)::int FROM word_list_items WHERE list_id = word_lists.id) AS word_count`,
      [validated.name, listId, profileId],
    );
    return { status: 200, body: { list: listDto(res.rows[0]) } };
  } catch (err) {
    console.error('[WordLists] renameList error:', err);
    return errorResult(500, 'INTERNAL_ERROR', 'Lỗi máy chủ nội bộ');
  }
}

export async function deleteList(
  profileId: string,
  listId: string,
): Promise<VocabServiceResult> {
  try {
    const res = await pool.query(
      `DELETE FROM word_lists WHERE id = $1 AND profile_id = $2`,
      [listId, profileId],
    );
    if ((res.rowCount ?? 0) === 0) return listNotFound();
    return { status: 200, body: { deleted: true } };
  } catch (err) {
    console.error('[WordLists] deleteList error:', err);
    return errorResult(500, 'INTERNAL_ERROR', 'Lỗi máy chủ nội bộ');
  }
}

// ─── Từ trong danh sách ──────────────────────────────────────

export async function listWords(
  profileId: string,
  listId: string,
  query: unknown,
): Promise<VocabServiceResult> {
  try {
    const owned = await loadOwnedList(profileId, listId);
    if (!owned) return listNotFound();

    const q: Record<string, unknown> =
      query && typeof query === 'object' ? (query as Record<string, unknown>) : {};
    let limit = WORDS_DEFAULT_LIMIT;
    if (q.limit !== undefined && q.limit !== null && q.limit !== '') {
      const parsed = typeof q.limit === 'number' ? q.limit : Number(q.limit);
      if (Number.isFinite(parsed)) {
        limit = Math.min(WORDS_MAX_LIMIT, Math.max(1, Math.floor(parsed)));
      }
    }
    let cursor: string | null = null;
    if (typeof q.cursor === 'string') {
      const trimmed = q.cursor.trim().toLowerCase();
      if (trimmed.length > 0 && trimmed.length <= 128) cursor = trimmed;
    }

    const values: unknown[] = [listId];
    let cursorClause = '';
    if (cursor) {
      values.push(cursor);
      cursorClause = ` AND wli.word > $${values.length}`;
    }
    values.push(limit + 1);
    const res = await pool.query(
      `SELECT wli.word, wd.phonetic, wd.audio_url,
              (SELECT d ->> 'meaning_vi'
                 FROM jsonb_array_elements(wd.definitions) AS d
                WHERE NULLIF(d ->> 'meaning_vi', '') IS NOT NULL
                LIMIT 1) AS meaning_vi,
              wd.cefr_level
         FROM word_list_items wli
         LEFT JOIN word_definitions wd ON wd.word = wli.word
        WHERE wli.list_id = $1${cursorClause}
        ORDER BY wli.word ASC
        LIMIT $${values.length}`,
      values,
    );
    const rows: any[] = Array.isArray(res.rows) ? res.rows : [];
    const hasMore = rows.length > limit;
    const pageRows = hasMore ? rows.slice(0, limit) : rows;
    const words = pageRows
      .filter((r: any) => r && typeof r.word === 'string' && r.word !== '')
      .map((r: any) => {
        const audioUrl = stringOrNull(r.audio_url);
        return {
          word: r.word as string,
          phonetic: stringOrNull(r.phonetic),
          glossVi: stringOrNull(r.meaning_vi),
          cefrLevel: stringOrNull(r.cefr_level),
          audioUrl,
          audioGain: audioGainFor(audioUrl),
        };
      });
    const nextCursor =
      hasMore && words.length > 0 ? words[words.length - 1].word : null;
    return { status: 200, body: { words, nextCursor } };
  } catch (err) {
    console.error('[WordLists] listWords error:', err);
    return errorResult(500, 'INTERNAL_ERROR', 'Lỗi máy chủ nội bộ');
  }
}

export async function addWord(
  profileId: string,
  listId: string,
  body: unknown,
): Promise<VocabServiceResult> {
  try {
    const owned = await loadOwnedList(profileId, listId);
    if (!owned) return listNotFound();

    const raw =
      body && typeof body === 'object' ? (body as Record<string, unknown>).word : undefined;
    const normalized = normalizeLookupToken(raw);
    if (!normalized.ok) {
      return errorResult(422, 'WORD_NOT_FOUND', 'Từ không có trong từ điển');
    }
    // Ánh xạ về headword bằng đúng cơ chế của đường drill
    // (headword thắng → biến hình qua word_forms): ứng viên đầu
    // tiên của normalizeLookupToken resolve được là từ được thêm.
    const headwords = await mapWordsToHeadwords(pool, normalized.candidates);
    if (headwords.length === 0) {
      return errorResult(422, 'WORD_NOT_FOUND', 'Từ không có trong từ điển');
    }
    const headword = headwords[0];

    const res = await pool.query(
      `INSERT INTO word_list_items (list_id, word) VALUES ($1, $2)
       ON CONFLICT DO NOTHING
       RETURNING word`,
      [listId, headword],
    );
    if ((res.rowCount ?? 0) === 0) {
      return { status: 200, body: { added: false, word: headword } };
    }
    await touchList(listId);
    return { status: 201, body: { added: true, word: headword } };
  } catch (err) {
    console.error('[WordLists] addWord error:', err);
    return errorResult(500, 'INTERNAL_ERROR', 'Lỗi máy chủ nội bộ');
  }
}

export async function addWordsFromFilter(
  profileId: string,
  listId: string,
  body: unknown,
): Promise<VocabServiceResult> {
  try {
    const owned = await loadOwnedList(profileId, listId);
    if (!owned) return listNotFound();

    // Resolve bằng ĐÚNG logic lọc của browse (hàm dùng chung
    // trong routes/wordchain/dictionary): level/tag sai → ném
    // 422 VALIDATION_ERROR như endpoint duyệt.
    let resolved: { words: string[]; matched: number };
    try {
      resolved = await resolveBrowseFilterHeadwords(body, BROWSE_FILTER_MAX_WORDS);
    } catch (err) {
      if ((err as any)?.code === 'VALIDATION_ERROR') {
        return errorResult(422, 'VALIDATION_ERROR', (err as Error).message);
      }
      throw err;
    }

    // Chèn theo lô, bỏ qua trùng bằng ON CONFLICT DO NOTHING —
    // rowCount của RETURNING là số từ THẬT SỰ thêm mới.
    let added = 0;
    const CHUNK = 1000;
    for (let i = 0; i < resolved.words.length; i += CHUNK) {
      const chunk = resolved.words.slice(i, i + CHUNK);
      const res = await pool.query(
        `INSERT INTO word_list_items (list_id, word)
         SELECT $1, unnest($2::text[])
         ON CONFLICT DO NOTHING
         RETURNING word`,
        [listId, chunk],
      );
      added += res.rowCount ?? 0;
    }
    if (added > 0) await touchList(listId);

    const totalRes = await pool.query(
      `SELECT COUNT(*)::int AS n FROM word_list_items WHERE list_id = $1`,
      [listId],
    );
    return {
      status: 200,
      body: { added, matched: resolved.matched, total: totalRes.rows[0].n as number },
    };
  } catch (err) {
    console.error('[WordLists] addWordsFromFilter error:', err);
    return errorResult(500, 'INTERNAL_ERROR', 'Lỗi máy chủ nội bộ');
  }
}

export async function removeWord(
  profileId: string,
  listId: string,
  rawWord: string,
): Promise<VocabServiceResult> {
  try {
    const owned = await loadOwnedList(profileId, listId);
    if (!owned) return listNotFound();

    // Từ trong danh sách luôn là headword đã chuẩn hoá; đường
    // dẫn chỉ cần trim + thường hoá (+ rút gọn qua
    // normalizeLookupToken khi hợp lệ để khớp cách thêm-tay).
    const normalized = normalizeLookupToken(rawWord);
    const word = normalized.ok ? normalized.candidates[0] : rawWord.trim().toLowerCase();

    const res = await pool.query(
      `DELETE FROM word_list_items WHERE list_id = $1 AND word = $2`,
      [listId, word],
    );
    if ((res.rowCount ?? 0) === 0) {
      return errorResult(404, 'NOT_FOUND', 'Từ không có trong danh sách');
    }
    await touchList(listId);
    return { status: 200, body: { removed: true, word } };
  } catch (err) {
    console.error('[WordLists] removeWord error:', err);
    return errorResult(500, 'INTERNAL_ERROR', 'Lỗi máy chủ nội bộ');
  }
}
