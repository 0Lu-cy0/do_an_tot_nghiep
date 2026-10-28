/**
 * Daily Chain — seed tất định theo (ngày Việt Nam, cấp) — Đợt 2, mục 5b.
 *
 * Cùng (ngày, cấp) luôn ra cùng từ mở đầu trên mọi lần chạy / mọi máy
 * chủ, không cần lưu DB: PRNG mulberry32 gieo từ hash FNV-1a của
 * `articlespractice-daily:${dateKey}:${level}` xáo trộn tất định danh
 * sách ứng viên, rồi từng ứng viên được KIỂM CHỨNG ĐƯỜNG ĐI bằng DFS
 * trên đồ thị chữ của pool (tồn tại một chuỗi ≥ DAILY_MIN_CHAIN từ nối
 * tiếp sau từ mở đầu). Kiểm chứng chứng minh TỒN TẠI một đường đi dài —
 * không đảm bảo mọi đường chơi của người chơi đều dài (đúng mức bảo
 * đảm của báo cáo nghiên cứu).
 *
 * Lui dần khi không ứng viên nào đạt ngưỡng: hạ ngưỡng đường đi xuống
 * 15; vẫn không có → lấy ứng viên "giàu" nhất theo số nối tiếp còn lại
 * của chữ kết thúc (khuôn pickRichSeed). Pool chưa sẵn sàng → null
 * (caller phát POOL_NOT_READY như các đường có cấp khác).
 */

import {
  getGradedPool,
  isGradedPoolReady,
  poolEntriesFor,
  continuationMapFor,
  RICH_SEED_MIN_CONTINUATIONS,
  type CefrLevel,
  type PoolEntry,
} from './gradedPool';

// ─── Ngày Daily theo giờ Việt Nam ───────────────────────────

export const DAILY_EPOCH = '2026-10-28';

/** Ngưỡng đường đi dài phải kiểm chứng được cho từ mở đầu (mục 5b). */
export const DAILY_MIN_CHAIN = 30;
/** Ngưỡng lui khi không ứng viên nào đạt DAILY_MIN_CHAIN. */
const DAILY_FALLBACK_CHAIN = 15;
/** Trần nút DFS cho MỘT lần kiểm chứng — chống bùng nổ tổ hợp trên pool lớn. */
const DFS_NODE_BUDGET = 60_000;

const vnDateFormatter = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Ho_Chi_Minh',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

/**
 * Khoá ngày 'YYYY-MM-DD' theo giờ Việt Nam (Asia/Ho_Chi_Minh) của một
 * mốc thời gian. Dùng formatToParts để không phụ thuộc định dạng chuỗi
 * của locale (en-CA thường cho sẵn YYYY-MM-DD nhưng không cam kết).
 */
export function vnDateKey(now: Date = new Date()): string {
  const parts = vnDateFormatter.formatToParts(now);
  const get = (type: string) => parts.find(p => p.type === type)?.value ?? '';
  return `${get('year')}-${get('month')}-${get('day')}`;
}

function dateKeyToUtcMs(dateKey: string): number {
  const [y, m, d] = dateKey.split('-').map(Number);
  return Date.UTC(y, (m ?? 1) - 1, d ?? 1);
}

/** Số thứ tự ngày Daily: epoch = ngày 1, mỗi ngày sau +1 (trừ ngày theo UTC trên chuỗi key). */
export function dailyDayNumber(dateKey: string): number {
  const MS_PER_DAY = 86_400_000;
  return Math.round((dateKeyToUtcMs(dateKey) - dateKeyToUtcMs(DAILY_EPOCH)) / MS_PER_DAY) + 1;
}

// ─── PRNG tất định: FNV-1a + mulberry32 ─────────────────────

/** Hash FNV-1a 32-bit của một chuỗi (tất định giữa mọi máy chủ). */
export function fnv1aHash(input: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

/** PRNG mulberry32: cùng seed → cùng dãy số giả ngẫu nhiên. */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function deterministicShuffle<T>(items: T[], rng: () => number): T[] {
  const arr = [...items];
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

// ─── Kiểm chứng đường đi (DFS trên đồ thị chữ) ──────────────

interface LetterGraph {
  byLetter: Map<string, PoolEntry[]>;
}

/** Dựng đồ thị chữ của pool một cấp từ poolEntriesFor (lemma-only như tầng chọn từ). */
function buildLetterGraph(level: CefrLevel): LetterGraph {
  const byLetter = new Map<string, PoolEntry[]>();
  for (let c = 97; c <= 122; c++) {
    const letter = String.fromCharCode(c);
    const entries = poolEntriesFor(level, letter);
    if (entries.length > 0) byLetter.set(letter, entries);
  }
  return { byLetter };
}

function endLetter(word: string): string {
  return word.charAt(word.length - 1);
}

/**
 * DFS tìm một chuỗi đúng `target` từ nối tiếp sau `startWord` (không
 * lặp từ). Thứ tự thử ứng viên theo Warnsdorff: ưu tiên từ mà chữ kết
 * thúc của nó còn ÍT nối tiếp chưa dùng nhất trước — đường hẹp được
 * dùng sớm nên dễ dệt thành chuỗi dài thay vì kẹt ở vùng giàu. Ngân
 * sách nút có trần (DFS_NODE_BUDGET): hết ngân sách → coi như không
 * kiểm chứng được (false), caller lui sang ứng viên/ngưỡng khác.
 */
function dfsFindsChain(graph: LetterGraph, startWord: string, target: number): boolean {
  if (target <= 0) return true;
  const used = new Set<string>([startWord]);
  let budget = DFS_NODE_BUDGET;

  const onwardCount = (word: string, usedSet: Set<string>): number => {
    const bucket = graph.byLetter.get(endLetter(word)) ?? [];
    let n = 0;
    for (const e of bucket) if (!usedSet.has(e.word)) n++;
    return n;
  };

  const dfs = (letter: string, depth: number): boolean => {
    if (depth >= target) return true;
    if (budget-- <= 0) return false;
    const candidates = (graph.byLetter.get(letter) ?? []).filter(e => !used.has(e.word));
    candidates.sort((a, b) => onwardCount(a.word, used) - onwardCount(b.word, used));
    for (const cand of candidates) {
      if (budget <= 0) return false;
      used.add(cand.word);
      if (dfs(endLetter(cand.word), depth + 1)) return true;
      used.delete(cand.word);
    }
    return false;
  };

  return dfs(endLetter(startWord), 0);
}

/**
 * Kiểm chứng công khai cho test/tầng khác: pool cấp `level` có tồn tại
 * một chuỗi ≥ `target` từ nối tiếp sau `startWord` hay không.
 * Pool chưa sẵn sàng → false.
 */
export function hasChainOfLength(level: CefrLevel, startWord: string, target: number): boolean {
  if (!isGradedPoolReady()) return false;
  return dfsFindsChain(buildLetterGraph(level), startWord, target);
}

// ─── Chọn seed ───────────────────────────────────────────────

const seedCache = new Map<string, PoolEntry>();

/** Xoá cache seed — hook cho test (pool fixture thay đổi giữa các test). */
export function __clearDailySeedCacheForTest(): void {
  seedCache.clear();
}

/**
 * Từ mở đầu tất định của Daily (level, dateKey) — xem đầu file.
 * Trả PoolEntry của từ mở đầu, hoặc null khi pool chưa sẵn sàng / pool
 * rỗng hẳn (không còn từ lemma nào chơi được ở cấp này).
 */
export function getDailySeed(level: CefrLevel, dateKey: string): PoolEntry | null {
  const cacheKey = `${dateKey}:${level}`;
  const cached = seedCache.get(cacheKey);
  if (cached) return cached;

  const pool = getGradedPool();
  if (!pool || !isGradedPoolReady()) return null;

  const graph = buildLetterGraph(level);
  const allEntries: PoolEntry[] = [];
  for (const bucket of graph.byLetter.values()) allEntries.push(...bucket);
  if (allEntries.length === 0) return null;

  const startCounts = pool.startCounts.get(level);
  const rng = mulberry32(fnv1aHash(`articlespractice-daily:${dateKey}:${level}`));

  // 1) Ứng viên vùng giàu: lemma dài 3–10, chữ kết thúc có số nối tiếp
  // TĨNH ≥ RICH_SEED_MIN_CONTINUATIONS — xáo trộn tất định bằng PRNG.
  // Pool nhỏ (fixture/test) không có vùng giàu → xét mọi lemma dài 3–10
  // (rồi vẫn qua cùng kiểm chứng đường đi + các bậc lui ở dưới).
  const lengthOk = allEntries.filter(e => e.word.length >= 3 && e.word.length <= 10);
  const rich = lengthOk.filter(
    e => (startCounts?.get(endLetter(e.word)) ?? 0) >= RICH_SEED_MIN_CONTINUATIONS
  );
  const candidatePool = rich.length > 0 ? rich : lengthOk.length > 0 ? lengthOk : allEntries;
  const candidates = deterministicShuffle(candidatePool, rng);

  // 2) Kiểm chứng đường đi ≥ DAILY_MIN_CHAIN; đạt ở ứng viên đầu tiên → chốt.
  for (const cand of candidates) {
    if (dfsFindsChain(graph, cand.word, DAILY_MIN_CHAIN)) {
      seedCache.set(cacheKey, cand);
      return cand;
    }
  }

  // 3a) Lui ngưỡng: ≥ DAILY_FALLBACK_CHAIN.
  for (const cand of candidates) {
    if (dfsFindsChain(graph, cand.word, DAILY_FALLBACK_CHAIN)) {
      seedCache.set(cacheKey, cand);
      return cand;
    }
  }

  // 3b) Lui cuối: ứng viên "giàu" nhất theo số nối tiếp CÒN LẠI của chữ
  // kết thúc (khuôn pickRichSeed) — hoà thì giữ thứ tự xáo trộn tất
  // định ở trên (ứng viên đứng trước thắng), nên kết quả vẫn tất định.
  const remaining = continuationMapFor(level, new Set<string>());
  let best: PoolEntry | null = null;
  let bestScore = -1;
  for (const cand of candidates) {
    const score = remaining.get(endLetter(cand.word)) ?? 0;
    if (score > bestScore) {
      bestScore = score;
      best = cand;
    }
  }
  if (best) seedCache.set(cacheKey, best);
  return best;
}
