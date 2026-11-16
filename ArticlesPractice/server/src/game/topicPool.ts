/**
 * Pool chủ đề — pool từ theo chủ đề cho Phòng Nối Từ theo chủ đề
 * (WORDCHAIN-TOPIC-ROOMS-DESIGN.md mục 2–3).
 *
 * Theo đúng khuôn gradedPool.ts: loader bất đồng bộ lúc khởi động, nạp
 * hỏng/không có dữ liệu → pool không sẵn sàng và tầng socket từ chối
 * tạo phòng chủ đề một cách sạch (POOL_NOT_READY); hook test
 * `__setTopicPoolForTest` tiêm fixture không chạm DB.
 *
 * Nguồn dữ liệu (DB):
 * - `word_tags` với tag = `topic:<key>` (20 chủ đề đơn, tầng LÕI) —
 *   thẻ gắn trên lemma/headword.
 * - `word_forms` (form → lemma) giới hạn ở các lemma CÓ thẻ — vũ trụ
 *   chủ đề cho ván KHÔNG cấp: oracle NOT_LEMMA của ván chủ đề cần biết
 *   một chuỗi là form của lemma có thẻ nào.
 *
 * Phòng GỘP không phải thẻ dữ liệu: là HỢP TẬP (union) các thẻ thành
 * viên, tính ở server tại đây. Key phòng gộp (`topic-group:*`) chỉ
 * sống ở tầng game — không bao giờ nằm trong word_tags.
 */

import { pool as dbPool } from '../db';
import { getGradedPool, isGameWordString, type CefrLevel } from './gradedPool';
import { foldDiacritics } from './fold';

// ─── Danh sách lựa chọn phòng (mục 2 — hợp đồng BE/FE) ──────

export interface TopicRoomOption {
  key: string;
  label: string;
  /** Các thẻ đơn `topic:*` thành viên; phòng đơn = [chính nó]. */
  members: string[];
}

export const TOPIC_ROOM_OPTIONS: TopicRoomOption[] = [
  { key: 'topic:entertainment', label: 'Giải trí', members: ['topic:entertainment'] },
  { key: 'topic:sports', label: 'Thể thao', members: ['topic:sports'] },
  { key: 'topic:travel', label: 'Du lịch', members: ['topic:travel'] },
  { key: 'topic:emotions', label: 'Cảm xúc', members: ['topic:emotions'] },
  { key: 'topic:work', label: 'Công việc', members: ['topic:work'] },
  { key: 'topic:health', label: 'Sức khoẻ', members: ['topic:health'] },
  { key: 'topic:language', label: 'Ngôn ngữ', members: ['topic:language'] },
  { key: 'topic:animals', label: 'Động vật', members: ['topic:animals'] },
  { key: 'topic:food', label: 'Ẩm thực', members: ['topic:food'] },
  { key: 'topic:plants', label: 'Thực vật', members: ['topic:plants'] },
  {
    key: 'topic-group:natural-world',
    label: 'Thế giới tự nhiên (gộp)',
    members: ['topic:animals', 'topic:plants', 'topic:nature', 'topic:weather'],
  },
  {
    key: 'topic-group:daily-life',
    label: 'Đời sống hằng ngày (gộp)',
    members: ['topic:family', 'topic:education', 'topic:home', 'topic:clothing', 'topic:food'],
  },
  {
    key: 'topic-group:work-money',
    label: 'Công việc & Tiền bạc (gộp)',
    members: ['topic:work', 'topic:money'],
  },
  {
    key: 'topic-group:society-culture',
    label: 'Xã hội & Văn hoá (gộp)',
    members: ['topic:society', 'topic:entertainment'],
  },
];

const TOPIC_ROOM_KEYS = new Set(TOPIC_ROOM_OPTIONS.map(o => o.key));

export function isTopicRoomKey(value: unknown): value is string {
  return typeof value === 'string' && TOPIC_ROOM_KEYS.has(value);
}

/**
 * Chuẩn hoá key phòng chủ đề client gửi: thuộc đúng 14 lựa chọn thì
 * giữ, sai/vắng → null (= không chủ đề, tương thích ngược tuyệt đối).
 */
export function normalizeTopicRoomKey(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const value = raw.trim();
  return isTopicRoomKey(value) ? value : null;
}

/** Nhãn hiển thị của một lựa chọn phòng (dùng trong thông báo lỗi). */
export function getTopicRoomLabel(key: string | null | undefined): string | null {
  if (!key) return null;
  return TOPIC_ROOM_OPTIONS.find(o => o.key === key)?.label ?? null;
}

/** Alias ngắn của getTopicRoomLabel. */
export const topicRoomLabel = getTopicRoomLabel;

/** Định nghĩa một lựa chọn phòng theo key (null nếu không phải lựa chọn hợp lệ). */
export function getTopicRoomOption(key: string | null | undefined): TopicRoomOption | null {
  if (!key) return null;
  return TOPIC_ROOM_OPTIONS.find(o => o.key === key) ?? null;
}

// ─── Dữ liệu pool ───────────────────────────────────────────

export interface TopicPoolData {
  /** Lemma theo từng thẻ ĐƠN `topic:*`. */
  lemmasByTag: Map<string, Set<string>>;
  /** Tập lemma (hợp tập thành viên) theo từng KEY PHÒNG trong TOPIC_ROOM_OPTIONS. */
  lemmaSetByRoomKey: Map<string, Set<string>>;
  /** Mọi lemma có ít nhất một thẻ chủ đề. */
  allTaggedLemmas: Set<string>;
  /** form → các lemma CÓ THẺ mà form thuộc về (vũ trụ chủ đề, ván không cấp). */
  formLemmas: Map<string, Set<string>>;
  /**
   * Chỉ mục GẬP DẤU theo phòng (vá 2026-11-16): dạng đã gập → lemma
   * nguyên dạng trong tập phòng. Lemma từ điển giữ nguyên dạng gốc
   * ("café") trong khi nước nộp đã được vệ sinh thành dạng gập
   * ("cafe") — membership chủ đề phải đối chiếu qua chỉ mục này.
   * Hai lemma gập về cùng một dạng ("resume"/"résumé"): ưu tiên
   * lemma vốn đã là dạng gập đó (khớp chính xác), còn lại lấy lemma
   * đầu tiên theo thứ tự duyệt — membership chỉ cần TỒN TẠI là hợp
   * lệ, lemma thắng cuộc chỉ dùng cho hiển thị/gợi ý.
   */
  foldedLemmaByRoomKey: Map<string, Map<string, string>>;
  /** Chỉ mục GẬP DẤU của formLemmas: dạng form đã gập → các lemma có thẻ. */
  formLemmasFolded: Map<string, Set<string>>;
}

/** Builder thuần (test bằng fixture, không chạm DB) — cùng khuôn buildGradedPool. */
export function buildTopicPool(
  tagPairs: Iterable<readonly [string, string]>,
  formPairs: Iterable<readonly [string, string]>
): TopicPoolData {
  const lemmasByTag = new Map<string, Set<string>>();
  const allTaggedLemmas = new Set<string>();
  for (const [rawWord, rawTag] of tagPairs) {
    const word = rawWord.toLowerCase();
    const tag = rawTag.toLowerCase();
    if (!tag.startsWith('topic:')) continue;
    let set = lemmasByTag.get(tag);
    if (!set) {
      set = new Set();
      lemmasByTag.set(tag, set);
    }
    set.add(word);
    allTaggedLemmas.add(word);
  }

  const lemmaSetByRoomKey = new Map<string, Set<string>>();
  for (const option of TOPIC_ROOM_OPTIONS) {
    const union = new Set<string>();
    for (const member of option.members) {
      for (const lemma of lemmasByTag.get(member) ?? []) union.add(lemma);
    }
    lemmaSetByRoomKey.set(option.key, union);
  }

  const formLemmas = new Map<string, Set<string>>();
  for (const [rawForm, rawLemma] of formPairs) {
    const form = rawForm.toLowerCase();
    const lemma = rawLemma.toLowerCase();
    if (!allTaggedLemmas.has(lemma)) continue;
    if (form === lemma) continue;
    let set = formLemmas.get(form);
    if (!set) {
      set = new Set();
      formLemmas.set(form, set);
    }
    set.add(lemma);
  }

  // Chỉ mục gập dấu (2026-11-16): dựng từ các tập ĐÃ chốt ở trên.
  const foldedLemmaByRoomKey = new Map<string, Map<string, string>>();
  for (const [roomKey, set] of lemmaSetByRoomKey) {
    const folded = new Map<string, string>();
    for (const lemma of set) {
      const f = foldDiacritics(lemma);
      const existing = folded.get(f);
      // Ưu tiên lemma vốn đã là dạng gập (khớp chính xác "resume"
      // thắng "résumé" cho khoá "resume"); chưa có thì nhận lemma
      // đầu tiên — xem ghi chú ở TopicPoolData.
      if (existing === undefined || lemma === f) folded.set(f, lemma);
    }
    foldedLemmaByRoomKey.set(roomKey, folded);
  }
  const formLemmasFolded = new Map<string, Set<string>>();
  for (const [form, lemmas] of formLemmas) {
    const f = foldDiacritics(form);
    if (f === form) continue; // dạng không dấu: tra trực tiếp đã đủ
    let set = formLemmasFolded.get(f);
    if (!set) {
      set = new Set();
      formLemmasFolded.set(f, set);
    }
    for (const lemma of lemmas) set.add(lemma);
  }

  return { lemmasByTag, lemmaSetByRoomKey, allTaggedLemmas, formLemmas, foldedLemmaByRoomKey, formLemmasFolded };
}

// ─── Singleton + truy vấn runtime ───────────────────────────

let currentPool: TopicPoolData | null = null;
let loadPromise: Promise<boolean> | null = null;

export function getTopicPool(): TopicPoolData | null {
  return currentPool;
}

export function isTopicPoolReady(): boolean {
  return currentPool !== null;
}

/**
 * Hợp tập lemma của lựa chọn phòng. null = pool chưa sẵn sàng hoặc
 * key không phải lựa chọn phòng hợp lệ.
 */
export function getTopicLemmaSet(key: string | null | undefined): Set<string> | null {
  if (!currentPool || !key || !isTopicRoomKey(key)) return null;
  return currentPool.lemmaSetByRoomKey.get(key) ?? new Set<string>();
}

/**
 * Các lemma CÓ THẺ mà `word` là form của chúng (oracle NOT_LEMMA cho
 * ván chủ đề không cấp). null = pool chưa sẵn sàng; pool đã sẵn sàng
 * thì trả tập (rỗng khi word không là form của lemma có thẻ nào).
 * Tra thêm chỉ mục GẬP DẤU: nước nộp đã vệ sinh ("cafes") phải khớp
 * form nguyên dạng trong dữ liệu ("cafés").
 */
export function getTopicFormLemmas(word: string): Set<string> | null {
  if (!currentPool) return null;
  const lowered = word.toLowerCase();
  const direct = currentPool.formLemmas.get(lowered);
  if (direct) return direct;
  return currentPool.formLemmasFolded.get(foldDiacritics(lowered)) ?? new Set<string>();
}

/**
 * Lemma nguyên dạng trong tập của phòng mà dạng GẬP của nó bằng
 * `word` (đầu vào được gập tại đây nên truyền dạng gốc hay đã gập
 * đều được). null = pool chưa sẵn sàng / key không hợp lệ / không
 * lemma nào khớp. Dùng cho membership chủ đề của nước nộp đã gập:
 * "cafe" → "café" khi phòng có lemma "café" (vá 2026-11-16).
 */
export function resolveTopicLemma(key: string | null | undefined, word: string): string | null {
  if (!currentPool || !key || !isTopicRoomKey(key)) return null;
  const folded = currentPool.foldedLemmaByRoomKey.get(key);
  if (!folded) return null;
  return folded.get(foldDiacritics(word.toLowerCase())) ?? null;
}

/** Lemma chơi được của chủ đề: luật chuỗi game (2–24, [a-z]) và không kết thúc 'x' — parity với pool theo cấp. */
function isPlayableTopicLemma(w: string): boolean {
  return isGameWordString(w) && !w.endsWith('x');
}

/**
 * Lemma của chủ đề bắt đầu bằng `letter` (bot/gợi ý/hạt giống ván
 * không cấp): chỉ lemma chơi được (dài 2–24, KHÔNG kết thúc 'x').
 */
export function topicWordsStartingWith(key: string, letter: string): string[] {
  const set = getTopicLemmaSet(key);
  if (!set) return [];
  // Chữ yêu cầu có thể đến nguyên dạng có dấu (đầu vào ngoài
  // getLastLetter) — gập về chữ gốc như luật nộp từ (2026-11-16).
  const first = foldDiacritics(letter.toLowerCase());
  const out: string[] = [];
  for (const lemma of set) {
    if (lemma.charAt(0) === first && isPlayableTopicLemma(lemma)) out.push(lemma);
  }
  out.sort();
  return out;
}

/** Số lemma chơi được của chủ đề theo chữ đầu (bot chấm điểm nối tiếp trong vũ trụ chủ đề). */
export function topicStartCounts(key: string): Map<string, number> {
  const result = new Map<string, number>();
  const set = getTopicLemmaSet(key);
  if (!set) return result;
  for (const lemma of set) {
    if (!isPlayableTopicLemma(lemma)) continue;
    const letter = lemma.charAt(0);
    result.set(letter, (result.get(letter) ?? 0) + 1);
  }
  return result;
}

/**
 * Số entry lemma-only trong pool theo cấp (byCap[cap] của graded
 * pool) có lemma ∈ tập chủ đề — gác cổng tạo phòng (mục 4.4): phòng
 * chủ đề + cấp mà số này = 0 thì từ chối POOL_NOT_READY.
 */
export function countTopicPlayable(key: string, cap: CefrLevel): number {
  const topicSet = getTopicLemmaSet(key);
  if (!topicSet) return 0;
  const graded = getGradedPool();
  if (!graded) return 0;
  const letterMap = graded.byCap.get(cap);
  if (!letterMap) return 0;
  let n = 0;
  for (const bucket of letterMap.values()) {
    for (const entry of bucket) {
      if (entry.lemma !== entry.word) continue;
      if (topicSet.has(entry.lemma)) n++;
    }
  }
  return n;
}

// ─── Loader (DB) ────────────────────────────────────────────

async function loadTopicPool(): Promise<boolean> {
  try {
    const tagResult = await dbPool.query(
      "SELECT word, tag FROM word_tags WHERE tag LIKE 'topic:%'"
    );
    const tagPairs: Array<readonly [string, string]> = (
      tagResult.rows as Array<{ word: string; tag: string }>
    ).map(r => [r.word.toLowerCase(), r.tag.toLowerCase()] as const);

    const taggedLemmas = [...new Set(tagPairs.map(p => p[0]))];

    let formPairs: Array<readonly [string, string]> = [];
    if (taggedLemmas.length > 0) {
      const formResult = await dbPool.query(
        'SELECT form, lemma FROM word_forms WHERE lemma = ANY($1)',
        [taggedLemmas]
      );
      formPairs = (
        formResult.rows as Array<{ form: string; lemma: string }>
      ).map(r => [r.form.toLowerCase(), r.lemma.toLowerCase()] as const);
    }

    currentPool = buildTopicPool(tagPairs, formPairs);
    console.log(
      `[TopicPool] Đã nạp pool chủ đề (${currentPool.allTaggedLemmas.size} lemma có thẻ, ${currentPool.lemmasByTag.size} thẻ đơn)`
    );
    return true;
  } catch (err) {
    console.error(
      '[TopicPool] Nạp pool chủ đề thất bại — phòng theo chủ đề sẽ bị từ chối sạch (POOL_NOT_READY), các chế độ khác không ảnh hưởng:',
      (err as Error).message
    );
    currentPool = null;
    return false;
  }
}

/**
 * Đảm bảo quá trình nạp đang chạy/đã xong. Gọi lúc khởi động và gọi
 * lại khi có yêu cầu tạo phòng chủ đề mà pool chưa sẵn sàng. Không
 * bao giờ ném lỗi.
 */
export function ensureTopicPoolLoading(): Promise<boolean> {
  if (currentPool) return Promise.resolve(true);
  if (!loadPromise) {
    loadPromise = loadTopicPool().finally(() => {
      loadPromise = null;
    });
  }
  return loadPromise;
}

// ─── Hook cho test ──────────────────────────────────────────

export function __setTopicPoolForTest(data: TopicPoolData | null): void {
  currentPool = data;
}
