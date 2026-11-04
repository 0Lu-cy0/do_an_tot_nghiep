/**
 * Service tra từ — nguồn dữ liệu duy nhất cho WordLookup (Luyện tập)
 * và WordPopup (Word Chain): backend
 * GET /api/wordchain/words/lookup?word=<từ> (route gốc của WordPopup,
 * đã mở rộng thêm trường CEFR/gia đình từ/biến hình — xem
 * dictionary-data/design/API-CONTRACT-FINAL.md).
 *
 * Trước đây WordLookup gọi thẳng api.dictionaryapi.dev từ trình duyệt
 * (không nghĩa Việt, không CEFR/gia đình từ). Sau đợt nạp bộ dữ liệu
 * tự xây, frontend chỉ tra backend của dự án: từ thuộc bộ dữ liệu
 * được trả từ DB nội bộ, không phát request ra API ngoài
 * (TEST-PLAN: DICT-01, cổng "0 request ra api.dictionaryapi.dev").
 */

import type { CefrLevel, WordLookupResult } from '../types';
import { isCefrLevel, normalizeLookupResponse, normalizeLookupToken } from '../utils/dictionaryLookup';

export type LookupOutcome =
  | { status: 'success'; result: WordLookupResult }
  | { status: 'notfound' }
  | { status: 'error'; message: string };

export async function lookupWord(word: string): Promise<LookupOutcome> {
  // Chuẩn hoá token bấm-từ-bài tại cửa ngõ dùng chung: cắt dấu câu
  // bao quanh ("friends." → "friends") để mọi nơi gọi đều hưởng.
  // Token không còn ký tự chữ nào (bấm trúng dấu câu) → trạng thái
  // "chưa có nghĩa" ngay, không tốn một vòng gọi API vô ích.
  const token = normalizeLookupToken(word);
  if (!token) {
    return { status: 'notfound' };
  }

  let res: Response;
  try {
    // Endpoint bắt buộc xác thực tài khoản (authenticateProfile qua
    // cookie JWT). credentials:'include' để gửi cookie như mọi lời gọi
    // API khác của app.
    res = await fetch(
      `/api/wordchain/words/lookup?word=${encodeURIComponent(token)}`,
      { credentials: 'include' },
    );
  } catch {
    return { status: 'error', message: 'Không thể kết nối' };
  }

  // 404 = chưa có nghĩa; 422 (token server không nhận dạng được từ)
  // cũng thuộc nhóm "không tra được từ này" — KHÔNG phải lỗi kết nối,
  // không được hiện nhãn lỗi hệ thống cho người dùng.
  if (res.status === 404 || res.status === 422) {
    return { status: 'notfound' };
  }
  if (res.status === 429) {
    return { status: 'error', message: 'Quá nhiều yêu cầu, thử lại sau' };
  }
  if (!res.ok) {
    return { status: 'error', message: 'Lỗi tra từ điển' };
  }

  try {
    const raw: unknown = await res.json();
    const result = normalizeLookupResponse(raw, token);
    if (!result) {
      return { status: 'notfound' };
    }
    return { status: 'success', result };
  } catch {
    return { status: 'error', message: 'Lỗi tra từ điển' };
  }
}

// ========================
// Gợi ý theo tiền tố (trang Từ điển)
// ========================

export interface WordSuggestion {
  word: string;
  cefr_level: CefrLevel | null;
}

/**
 * Gợi ý headword theo tiền tố cho ô tìm kiếm của trang Từ điển —
 * GET /api/wordchain/words/search?q= (chỉ đọc kho nội bộ phía server).
 * Mọi trục trặc (mạng, phiên, phản hồi lạ) đều hạ cấp thành danh sách
 * rỗng: hộp gợi ý là phụ trợ, người dùng vẫn tra thẳng được bằng nút
 * Tra từ. Dưới 2 ký tự thì không gọi — gợi ý quá rộng không hữu ích.
 */
// ========================
// Duyệt từ theo cấp độ / thẻ (trang Từ điển)
// ========================

/**
 * Cấp CEFR của endpoint duyệt — gồm cả C2. Type `CefrLevel` dùng
 * chung của app hiện chỉ tới C1 (thang huy hiệu popup), còn kho từ
 * điển có từ C2 nên khối duyệt tự khai báo thang đầy đủ ở đây.
 */
export type BrowseLevel = 'A1' | 'A2' | 'B1' | 'B2' | 'C1' | 'C2';

export const BROWSE_LEVELS: readonly BrowseLevel[] = ['A1', 'A2', 'B1', 'B2', 'C1', 'C2'];

export function isBrowseLevel(value: unknown): value is BrowseLevel {
  return typeof value === 'string' && (BROWSE_LEVELS as readonly string[]).includes(value);
}

export interface BrowseParams {
  level?: BrowseLevel | null;
  tag?: string | null;
  /** Tiền tố tìm-trong-tập (server chuẩn hoá như ô gợi ý). */
  q?: string;
  hasAudio?: boolean;
  includeEstimated?: boolean;
  limit?: number;
  /** Từ cuối của trang trước (keyset); null/undefined = trang đầu. */
  cursor?: string | null;
}

export interface BrowseWordItem {
  word: string;
  phonetic: string | null;
  audioUrl: string | null;
  /** Hệ số cân bằng âm lượng của audioUrl (server trả `audioGain`,
   *  đợt cân bằng loudness 2026-11-04): 1 = nguyên mức, < 1 = hạ
   *  xuống khi phát. Payload cũ thiếu -> chuẩn hoá về 1. */
  audioGain: number;
  meaningVi: string | null;
  cefrLevel: BrowseLevel | null;
  cefrSuggested: boolean;
  levelInherited: boolean;
}

export interface BrowseTag {
  key: string;
  label: string;
  description: string;
  wordCount: number;
}

export interface BrowseLevelFacet {
  level: BrowseLevel;
  count: number;
}

export interface BrowseResult {
  items: BrowseWordItem[];
  total: number;
  nextCursor: string | null;
  facets: { levels: BrowseLevelFacet[] };
  tags: BrowseTag[];
}

function asNullableString(value: unknown): string | null {
  return typeof value === 'string' && value !== '' ? value : null;
}

function asCount(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : 0;
}

/** Hệ số cân bằng âm lượng: chỉ số hữu hạn thuộc (0, 1] mới có hiệu lực, còn lại -> 1. */
function asGain(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 && value <= 1
    ? value
    : 1;
}

/**
 * Duyệt kho từ theo cấp/thẻ/tiền tố/audio —
 * GET /api/wordchain/words/browse (hợp đồng: DICTIONARY-BROWSE-DESIGN
 * mục 3.4). Server trả items/facets/tags đã camelCase theo hợp đồng;
 * hàm này vẫn chuẩn hoá phòng thủ (chấp cả snake_case cho từng
 * trường) và hạ cấp MỌI lỗi (mạng, HTTP — kể cả 422 tham số sai,
 * shape lạ) thành null như mẫu fail-soft của searchWordSuggestions:
 * khối duyệt hiện trạng thái lỗi nhẹ có nút thử lại, không sập trang.
 * Riêng 422 do `tag` lạ được component xử lý bằng cách bỏ chọn thẻ
 * rồi tải lại (xem DictionaryBrowse).
 */
export async function browseWords(params: BrowseParams): Promise<BrowseResult | null> {
  const query = new URLSearchParams();
  if (params.level) query.set('level', params.level);
  if (params.tag) query.set('tag', params.tag);
  const q = params.q?.trim();
  if (q) query.set('q', q);
  if (params.hasAudio) query.set('hasAudio', '1');
  if (params.includeEstimated) query.set('includeEstimated', '1');
  if (typeof params.limit === 'number') query.set('limit', String(params.limit));
  if (params.cursor) query.set('cursor', params.cursor);

  let res: Response;
  try {
    res = await fetch(`/api/wordchain/words/browse?${query.toString()}`, {
      credentials: 'include',
    });
  } catch {
    return null;
  }
  if (!res.ok) return null;

  try {
    const raw: unknown = await res.json();
    if (!raw || typeof raw !== 'object') return null;
    const body = raw as Record<string, unknown>;
    if (!Array.isArray(body.items)) return null;

    const items: BrowseWordItem[] = [];
    for (const entry of body.items) {
      if (!entry || typeof entry !== 'object') continue;
      const item = entry as Record<string, unknown>;
      if (typeof item.word !== 'string' || item.word === '') continue;
      const levelRaw = item.cefrLevel ?? item.cefr_level;
      items.push({
        word: item.word,
        phonetic: asNullableString(item.phonetic),
        audioUrl: asNullableString(item.audioUrl ?? item.audio_url),
        audioGain: asGain(item.audioGain ?? item.audio_gain),
        meaningVi: asNullableString(item.meaningVi ?? item.meaning_vi),
        cefrLevel: isBrowseLevel(levelRaw) ? levelRaw : null,
        cefrSuggested: (item.cefrSuggested ?? item.cefr_suggested) === true,
        levelInherited: (item.levelInherited ?? item.level_inherited) === true,
      });
    }

    const facetsRaw =
      body.facets && typeof body.facets === 'object'
        ? (body.facets as Record<string, unknown>)
        : {};
    const levelsRaw = Array.isArray(facetsRaw.levels) ? facetsRaw.levels : [];
    const levels: BrowseLevelFacet[] = [];
    for (const entry of levelsRaw) {
      if (!entry || typeof entry !== 'object') continue;
      const facet = entry as Record<string, unknown>;
      if (!isBrowseLevel(facet.level)) continue;
      levels.push({ level: facet.level, count: asCount(facet.count) });
    }

    const tagsRaw = Array.isArray(body.tags) ? body.tags : [];
    const tags: BrowseTag[] = [];
    for (const entry of tagsRaw) {
      if (!entry || typeof entry !== 'object') continue;
      const tag = entry as Record<string, unknown>;
      if (typeof tag.key !== 'string' || tag.key === '') continue;
      tags.push({
        key: tag.key,
        label: typeof tag.label === 'string' ? tag.label : tag.key,
        description: typeof tag.description === 'string' ? tag.description : '',
        wordCount: asCount(tag.wordCount ?? tag.word_count),
      });
    }

    return {
      items,
      total: asCount(body.total),
      nextCursor: asNullableString(body.nextCursor ?? body.next_cursor),
      facets: { levels },
      tags,
    };
  } catch {
    return null;
  }
}

export async function searchWordSuggestions(prefix: string): Promise<WordSuggestion[]> {
  const q = prefix.trim().toLowerCase();
  if (q.length < 2) return [];

  let res: Response;
  try {
    res = await fetch(`/api/wordchain/words/search?q=${encodeURIComponent(q)}`, {
      credentials: 'include',
    });
  } catch {
    return [];
  }
  if (!res.ok) return [];

  try {
    const raw: unknown = await res.json();
    const list = (raw as { suggestions?: unknown } | null)?.suggestions;
    if (!Array.isArray(list)) return [];
    return list
      .filter(
        (item): item is { word: string; cefr_level?: unknown } =>
          typeof item === 'object' &&
          item !== null &&
          typeof (item as { word?: unknown }).word === 'string' &&
          (item as { word: string }).word !== '',
      )
      .map((item) => ({
        word: item.word,
        cefr_level: isCefrLevel(item.cefr_level) ? item.cefr_level : null,
      }));
  } catch {
    return [];
  }
}
