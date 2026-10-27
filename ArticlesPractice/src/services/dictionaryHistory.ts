/**
 * Lịch sử tra từ — tầng client (đợt "Từ điển mở cho khách + lịch sử
 * tra từ", user duyệt 2026-10-26).
 *
 * Hai tầng lưu:
 * - KHÁCH: localStorage khoá `app:dictionaryHistory`, trần 50 mục —
 *   mỗi mục đủ dữ kiện để vẽ danh sách mà không cần gọi API.
 * - ĐĂNG NHẬP: server (bảng dictionary_lookup_history, migration
 *   034) qua /api/dictionary/history*; khi đăng nhập mà local còn
 *   mục thì GỘP một lần qua /history/merge rồi xoá bản local.
 *
 * Kiểu dùng chung phía client: mốc thời gian là ms epoch; ranh giới
 * server (ISO) được chuyển đổi ngay tại đây. Mọi hàm server đều nuốt
 * lỗi có kiểm soát (ghi lịch sử là việc nền — hỏng không được phá
 * trải nghiệm tra từ), RIÊNG merge trả null khi lỗi để caller GIỮ
 * bản local và thử lại lần sau.
 */

export interface DictHistoryItem {
  word: string;
  cefr: string | null;
  gloss: string | null;
  count: number;
  firstAt: number;
  lastAt: number;
}

export type DictHistorySort = 'recent' | 'frequent';

export const DICTIONARY_HISTORY_STORAGE_KEY = 'app:dictionaryHistory';
export const LOCAL_HISTORY_MAX_ITEMS = 50;
/** Số mục hiển thị trong khối lịch sử ở trang Từ điển. */
export const HISTORY_DISPLAY_LIMIT = 12;

const CEFR_LEVELS = new Set(['A1', 'A2', 'B1', 'B2', 'C1', 'C2']);
const WORD_MAX_LENGTH = 64;
const GLOSS_MAX_LENGTH = 300;

// ─── Chuẩn hoá / kiểm tra một mục ──────────────────────────────

function normalizeWord(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const word = raw.trim().toLowerCase();
  if (word.length === 0 || word.length > WORD_MAX_LENGTH) return null;
  if (!/[a-z]/.test(word)) return null;
  return word;
}

function normalizeCefr(raw: unknown): string | null {
  return typeof raw === 'string' && CEFR_LEVELS.has(raw) ? raw : null;
}

function normalizeGloss(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  return trimmed === '' ? null : trimmed.slice(0, GLOSS_MAX_LENGTH);
}

/** Kiểm tra + chuẩn hoá một mục thô (từ localStorage hoặc payload). */
export function normalizeHistoryItem(raw: unknown): DictHistoryItem | null {
  if (!raw || typeof raw !== 'object') return null;
  const rec = raw as Record<string, unknown>;
  const word = normalizeWord(rec.word);
  if (!word) return null;
  const count =
    typeof rec.count === 'number' && Number.isInteger(rec.count) && rec.count >= 1
      ? rec.count
      : null;
  const firstAt =
    typeof rec.firstAt === 'number' && Number.isFinite(rec.firstAt) && rec.firstAt > 0
      ? rec.firstAt
      : null;
  const lastAt =
    typeof rec.lastAt === 'number' && Number.isFinite(rec.lastAt) && rec.lastAt > 0
      ? rec.lastAt
      : null;
  if (count === null || firstAt === null || lastAt === null || firstAt > lastAt) return null;
  return {
    word,
    cefr: normalizeCefr(rec.cefr),
    gloss: normalizeGloss(rec.gloss),
    count,
    firstAt,
    lastAt,
  };
}

// ─── Sắp xếp ───────────────────────────────────────────────────

export function sortHistoryItems(items: DictHistoryItem[], sort: DictHistorySort): DictHistoryItem[] {
  const copy = [...items];
  if (sort === 'frequent') {
    copy.sort((a, b) => b.count - a.count || b.lastAt - a.lastAt);
  } else {
    copy.sort((a, b) => b.lastAt - a.lastAt);
  }
  return copy;
}

// ─── Tầng local (khách) ────────────────────────────────────────

export function readLocalHistory(): DictHistoryItem[] {
  try {
    const raw = localStorage.getItem(DICTIONARY_HISTORY_STORAGE_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const items = parsed
      .map((entry) => normalizeHistoryItem(entry))
      .filter((entry): entry is DictHistoryItem => entry !== null);
    // Gộp phòng thủ nếu dữ liệu cũ lỡ trùng từ.
    const byWord = new Map<string, DictHistoryItem>();
    for (const item of items) {
      const existing = byWord.get(item.word);
      if (!existing) {
        byWord.set(item.word, item);
      } else {
        const newer = item.lastAt >= existing.lastAt ? item : existing;
        byWord.set(item.word, {
          word: item.word,
          cefr: newer.cefr,
          gloss: newer.gloss,
          count: existing.count + item.count,
          firstAt: Math.min(existing.firstAt, item.firstAt),
          lastAt: Math.max(existing.lastAt, item.lastAt),
        });
      }
    }
    return sortHistoryItems([...byWord.values()], 'recent').slice(0, LOCAL_HISTORY_MAX_ITEMS);
  } catch {
    return [];
  }
}

export function writeLocalHistory(items: DictHistoryItem[]): void {
  try {
    localStorage.setItem(
      DICTIONARY_HISTORY_STORAGE_KEY,
      JSON.stringify(sortHistoryItems(items, 'recent').slice(0, LOCAL_HISTORY_MAX_ITEMS)),
    );
  } catch {
    // localStorage đầy/không khả dụng (chế độ riêng tư…) — lịch sử
    // chỉ là tiện ích, bỏ qua lặng lẽ.
  }
}

export function clearLocalHistory(): void {
  try {
    localStorage.removeItem(DICTIONARY_HISTORY_STORAGE_KEY);
  } catch {
    // Bỏ qua — xem writeLocalHistory.
  }
}

/**
 * Ghi một lượt tra THÀNH CÔNG vào tầng local: từ đã có thì count +1,
 * đẩy lên đầu (lastAt = now), firstAt giữ nguyên, ảnh chụp cefr/gloss
 * lấy bản mới nhất; từ mới thì thêm với count 1. Trả danh sách sau ghi.
 */
export function recordLocalLookup(
  word: string,
  cefr: string | null,
  gloss: string | null,
  now: number = Date.now(),
): DictHistoryItem[] {
  const normalized = normalizeWord(word);
  if (!normalized) return readLocalHistory();
  const items = readLocalHistory();
  const index = items.findIndex((item) => item.word === normalized);
  if (index >= 0) {
    const existing = items[index];
    items[index] = {
      ...existing,
      cefr: normalizeCefr(cefr),
      gloss: normalizeGloss(gloss),
      count: existing.count + 1,
      lastAt: now,
    };
  } else {
    items.push({
      word: normalized,
      cefr: normalizeCefr(cefr),
      gloss: normalizeGloss(gloss),
      count: 1,
      firstAt: now,
      lastAt: now,
    });
  }
  const sorted = sortHistoryItems(items, 'recent').slice(0, LOCAL_HISTORY_MAX_ITEMS);
  writeLocalHistory(sorted);
  return sorted;
}

// ─── Tầng server (đăng nhập) ───────────────────────────────────

interface ServerHistoryItem {
  word: string;
  cefr_level: string | null;
  gloss: string | null;
  count: number;
  first_looked_at: string;
  last_looked_at: string;
}

function fromServerItem(raw: unknown): DictHistoryItem | null {
  if (!raw || typeof raw !== 'object') return null;
  const rec = raw as Partial<ServerHistoryItem>;
  const firstAt = typeof rec.first_looked_at === 'string' ? Date.parse(rec.first_looked_at) : NaN;
  const lastAt = typeof rec.last_looked_at === 'string' ? Date.parse(rec.last_looked_at) : NaN;
  return normalizeHistoryItem({
    word: rec.word,
    cefr: rec.cefr_level ?? null,
    gloss: rec.gloss ?? null,
    count: rec.count,
    firstAt,
    lastAt,
  });
}

function parseServerItems(body: unknown): DictHistoryItem[] | null {
  if (!body || typeof body !== 'object') return null;
  const items = (body as { items?: unknown }).items;
  if (!Array.isArray(items)) return null;
  return items
    .map((entry) => fromServerItem(entry))
    .filter((entry): entry is DictHistoryItem => entry !== null);
}

/** Ghi 1 lượt tra thành công lên server. Trả true khi server nhận. */
export async function recordServerLookup(
  word: string,
  cefr: string | null,
  gloss: string | null,
): Promise<boolean> {
  try {
    const res = await fetch('/api/dictionary/history', {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ word, cefr, gloss }),
    });
    return res.ok;
  } catch {
    return false;
  }
}

/** Đọc danh sách lịch sử từ server; null khi đọc thất bại. */
export async function fetchServerHistory(
  sort: DictHistorySort,
  limit: number = HISTORY_DISPLAY_LIMIT,
): Promise<DictHistoryItem[] | null> {
  try {
    const res = await fetch(
      `/api/dictionary/history?sort=${encodeURIComponent(sort)}&limit=${limit}`,
      { credentials: 'include' },
    );
    if (!res.ok) return null;
    return parseServerItems(await res.json());
  } catch {
    return null;
  }
}

/** Xoá toàn bộ lịch sử trên server. Trả true khi server xác nhận. */
export async function clearServerHistory(): Promise<boolean> {
  try {
    const res = await fetch('/api/dictionary/history', {
      method: 'DELETE',
      credentials: 'include',
    });
    return res.ok;
  } catch {
    return false;
  }
}

/**
 * Gộp lịch sử khách (local) vào tài khoản. Thành công → trả danh sách
 * sau gộp (sort recent) từ server; thất bại → null (caller PHẢI giữ
 * nguyên bản local để lần sau thử lại).
 */
export async function mergeServerHistory(
  items: DictHistoryItem[],
): Promise<DictHistoryItem[] | null> {
  if (items.length === 0) return [];
  try {
    const res = await fetch('/api/dictionary/history/merge', {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        items: items.map((item) => ({
          word: item.word,
          cefr: item.cefr,
          gloss: item.gloss,
          count: item.count,
          firstAt: item.firstAt,
          lastAt: item.lastAt,
        })),
      }),
    });
    if (!res.ok) return null;
    return parseServerItems(await res.json());
  } catch {
    return null;
  }
}

// ─── Điểm ghi DÙNG CHUNG cho mọi điểm tra (B8 — Đợt 3) ───────

/**
 * Ảnh chụp gloss cho một lượt ghi lịch sử, trích từ định nghĩa của
 * kết quả tra: ưu tiên nghĩa Việt đầu tiên, thiếu thì lấy nghĩa Anh
 * đầu tiên, cắt 200 ký tự — đúng luật trang Từ điển đang dùng.
 */
export function glossFromDefinitions(
  definitions: Array<{ meaning_vi: string | null; meaning_en: string }> | undefined,
): string | null {
  if (!definitions || definitions.length === 0) return null;
  const raw =
    definitions.find((d) => d.meaning_vi)?.meaning_vi ?? definitions[0].meaning_en ?? null;
  return raw ? raw.slice(0, 200) : null;
}

/**
 * Ghi một lượt tra THÀNH CÔNG từ BẤT KỲ điểm tra nào (trang Từ
 * điển qua useDictionaryHistory, popup WordLookup trong bài luyện/
 * sổ từ/thống kê, popup WordPopup trong game Nối Từ) vào ĐÚNG cơ
 * chế lịch sử của trang Từ điển: đã đăng nhập → server (bảng
 * dictionary_lookup_history — luật gộp/trần sẵn có của
 * recordHistoryItem phía server, không đổi hợp đồng); khách →
 * localStorage (để gộp lên server khi đăng nhập). Đây là việc nền:
 * cả hai tầng đều nuốt lỗi có kiểm soát nên không chặn luồng tra.
 */
export function recordDictionaryLookup(
  word: string,
  cefr: string | null,
  gloss: string | null,
  isLoggedIn: boolean,
): void {
  if (isLoggedIn) {
    void recordServerLookup(word, cefr, gloss);
  } else {
    recordLocalLookup(word, cefr, gloss);
  }
}

// ─── Thời gian tương đối ───────────────────────────────────────

/**
 * "vừa xong" / "N phút trước" / "N giờ trước" / "N ngày trước";
 * quá 30 ngày thì hiện ngày tuyệt đối dd/mm/yyyy.
 */
export function formatRelativeTime(ts: number, now: number = Date.now()): string {
  const diffMs = Math.max(0, now - ts);
  const minutes = Math.floor(diffMs / 60_000);
  if (minutes < 1) return 'vừa xong';
  if (minutes < 60) return `${minutes} phút trước`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} giờ trước`;
  const days = Math.floor(hours / 24);
  if (days <= 30) return `${days} ngày trước`;
  const date = new Date(ts);
  const dd = String(date.getDate()).padStart(2, '0');
  const mm = String(date.getMonth() + 1).padStart(2, '0');
  return `${dd}/${mm}/${date.getFullYear()}`;
}
