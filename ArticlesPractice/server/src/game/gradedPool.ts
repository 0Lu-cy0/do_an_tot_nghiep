/**
 * Graded pool — pool từ theo cấp CEFR cho game Nối Từ (Pha 0, game theo cấp)
 *
 * Nguồn sự thật về từ cho các ván CÓ cấp (vocab_practice Pha 1):
 * - ALLOWLIST: bộ gốc 7.803 từ khung CEFR-J/Octanove, đóng gói tại
 *   data/cefr-allowlist.json (word → cấp chuẩn). Lô mở rộng 6.798 từ KHÔNG
 *   được dùng: cấp của chúng là gợi ý máy chưa chuẩn hoá (xem
 *   GAME-CAP-DO-THIET-KE.md §4.8) — đưa vào sẽ phá cam kết "phòng cấp nào
 *   từ cấp đó".
 * - Nghĩa Việt + phiên âm + ánh xạ form → lemma: lấy từ DB
 *   (word_definitions / word_forms) lúc nạp, nối với allowlist.
 *
 * Quy tắc cấp hiệu lực (STRICT — quyết định chốt #4, đã đối chiếu số đo
 * phụ lục của bản thiết kế: pool luỹ tiến strict 3.731 / 7.515 / 13.671 /
 * 20.194 / 22.355):
 * - Chuỗi là lemma trong allowlist → cấp của chính lemma đó (lemma là cách
 *   hiểu có thẩm quyền). Đây là ca "form trùng lemma cấp cao": chuỗi vốn là
 *   form của một lemma thấp hơn nhưng bản thân là lemma cấp cao thì tính
 *   theo cấp cao — và ngược lại, lemma cấp thấp vẫn giữ cấp thấp dù là form
 *   của lemma cấp cao hơn (vd "interesting" là lemma A1).
 * - Chuỗi chỉ là form → cấp của lemma THẤP NHẤT mà nó là form; lemma hiển
 *   thị là lemma đó.
 *
 * Từ kết thúc bằng 'x' bị LOẠI khỏi pool chơi được ở mọi cấp (chốt #5):
 * chữ x có 0 từ nối tiếp trong hệ thống ở mọi cấp — giữ lại chỉ tạo bẫy
 * chắc chắn thua cho người kế tiếp. Chuỗi x vẫn nằm trong `system` để
 * tầng kiểm từ phân biệt được "có trong hệ thống nhưng bị loại vì x" khi
 * ghi log/thống kê qua pool-info (removedX).
 *
 * Loader chạy bất đồng bộ lúc server khởi động. Nạp hỏng/không có dữ
 * liệu → pool không sẵn sàng: game theo cấp từ chối tạo ván một cách
 * sạch (mã POOL_NOT_READY ở tầng socket), các chế độ cũ không bị ảnh
 * hưởng. Không bao giờ ném lỗi ra ngoài đường khởi động.
 *
 * Luật CHỈ DẠNG GỐC (user chốt 27/10): chỉ lemma mới chơi được. Tầng
 * nộp từ (game.ts checkSystemWord / nhánh ván thường) chặn form thuần
 * bằng mã NOT_LEMMA dựa trên dữ kiện entry.lemma !== entry.word của
 * `system` (giữ nguyên đầy đủ để phân biệt song thân phận: chuỗi vừa là
 * lemma độc lập vừa là form của từ khác có entry.lemma === chính nó —
 * buildGradedPool đã cho lemma quyền thẩm quyền — nên được chấp nhận).
 * Tầng CHỌN từ (poolEntriesFor / continuationMapFor / pickRichSeed ở
 * dưới) lọc lemma-only để bot/gợi ý/hạt giống/đếm nối tiếp chỉ thấy từ
 * thật sự chơi được; thống kê levelStats/startCounts giữ nguyên.
 */

import { readFileSync, existsSync } from 'fs';
import { join } from 'path';
import { pool as dbPool } from '../db';
import { foldDiacritics } from './fold';

// ─── Types ──────────────────────────────────────────────────

export type CefrLevel = 'A1' | 'A2' | 'B1' | 'B2' | 'C1';

export const CEFR_LEVELS: CefrLevel[] = ['A1', 'A2', 'B1', 'B2', 'C1'];

const LEVEL_INDEX: Record<CefrLevel, number> = { A1: 0, A2: 1, B1: 2, B2: 3, C1: 4 };

export function levelIndex(level: CefrLevel): number {
  return LEVEL_INDEX[level];
}

export function isCefrLevel(value: unknown): value is CefrLevel {
  return typeof value === 'string' && (CEFR_LEVELS as string[]).includes(value);
}

export interface PoolEntry {
  word: string;
  /** Lemma đại diện: chính từ (nếu là lemma) hoặc lemma cấp thấp nhất mà từ là form. */
  lemma: string;
  /** Cấp hiệu lực (strict) của chuỗi này. */
  level: CefrLevel;
  meaningVi: string | null;
  phonetic: string | null;
}

export interface GradedLevelStats {
  level: CefrLevel;
  /** Số lemma hợp lệ có cấp ≤ cấp này (luỹ tiến). */
  lemmas: number;
  /** Tổng chuỗi chơi được theo luật strict TRƯỚC khi loại từ kết thúc x (luỹ tiến, gồm forms). */
  totalWithForms: number;
  /** Số chuỗi bị loại vì kết thúc bằng 'x' ở mức luỹ tiến này. */
  removedX: number;
  /** Số chuỗi thật sự chơi được = totalWithForms − removedX. */
  playable: number;
}

export interface GradedPoolData {
  /** Mọi chuỗi hệ thống biết (đã strict), KỂ CẢ từ kết thúc x. */
  system: Map<string, PoolEntry>;
  /** Pool chơi được theo cấp phòng luỹ tiến × chữ cái đầu (đã loại x). */
  byCap: Map<CefrLevel, Map<string, PoolEntry[]>>;
  /** Số chuỗi bắt đầu theo từng chữ trong pool chơi được của mỗi cấp (tĩnh, chưa trừ đã dùng). */
  startCounts: Map<CefrLevel, Map<string, number>>;
  levelStats: GradedLevelStats[];
  /** Lemma hợp lệ theo TỪNG cấp riêng (không luỹ tiến) — đối chiếu phụ lục: 1054/1197/2097/2356/900. */
  lemmaCounts: Record<CefrLevel, number>;
}

export interface DefinitionInfo {
  phonetic: string | null;
  meaningVi: string | null;
}

/** Ngưỡng "vùng giàu" cho hạt giống mở ván / gieo lại sau đứt chuỗi (thiết kế §4.5 lớp 1). */
export const RICH_SEED_MIN_CONTINUATIONS = 100;

// ─── Builder thuần (test bằng fixture, không chạm DB) ───────

const WORD_LAW = /^[a-z]+$/;

/** Luật chuỗi chơi được của game: chỉ [a-z], dài 2–24 (nhất quán words.ts / submitWord). */
export function isGameWordString(w: string): boolean {
  return WORD_LAW.test(w) && w.length >= 2 && w.length <= 24;
}

export function buildGradedPool(
  allowlist: Map<string, CefrLevel>,
  definitions: Map<string, DefinitionInfo>,
  formPairs: Iterable<readonly [string, string]>
): GradedPoolData {
  // 1) Lemma hợp lệ theo luật game
  const validLemmas = new Map<string, CefrLevel>();
  const lemmaCounts: Record<CefrLevel, number> = { A1: 0, A2: 0, B1: 0, B2: 0, C1: 0 };
  for (const [word, level] of allowlist) {
    if (isGameWordString(word)) {
      validLemmas.set(word, level);
      lemmaCounts[level]++;
    }
  }

  // 2) form → các lemma (chỉ nhận form mà lemma thuộc allowlist hợp lệ)
  // Loại dạng "+s" sai chính tả sau âm xuýt: Kaikki/Wiktionary ghi cả plural
  // hiếm (vd "sandwichs" với tags [plural, rare]) mà bộ lọc tags của pipeline
  // word-forms không loại tag 'rare', nên nó lọt vào word_forms. Chỉ loại khi
  // chính dữ liệu có dạng đúng "+es" cho cùng lemma (vd "sandwiches") — tiêu
  // chí cơ học, không đoán luật: dạng như "stomachs" (không có "stomaches"
  // trong dữ liệu) vẫn được giữ.
  const pairSet = new Set<string>();
  const pairList: Array<readonly [string, string]> = [];
  for (const pair of formPairs) {
    pairList.push(pair);
    pairSet.add(`${pair[0]}\0${pair[1]}`);
  }
  const isBadSibilantPlural = (form: string, lemma: string): boolean =>
    form === `${lemma}s` &&
    /(?:s|x|z|ch|sh)$/.test(lemma) &&
    pairSet.has(`${lemma}es\0${lemma}`);
  const formLemmas = new Map<string, Set<string>>();
  for (const [form, lemma] of pairList) {
    if (!validLemmas.has(lemma)) continue;
    if (!isGameWordString(form) || form === lemma) continue;
    if (isBadSibilantPlural(form, lemma)) continue;
    let set = formLemmas.get(form);
    if (!set) {
      set = new Set();
      formLemmas.set(form, set);
    }
    set.add(lemma);
  }

  // 3) Chỉ mục hệ thống với cấp hiệu lực strict
  const system = new Map<string, PoolEntry>();
  const makeEntry = (word: string, lemma: string, level: CefrLevel): PoolEntry => {
    const own = definitions.get(word);
    const viaLemma = lemma !== word ? definitions.get(lemma) : undefined;
    return {
      word,
      lemma,
      level,
      // Nghĩa: ưu tiên định nghĩa của chính chuỗi, thiếu thì lấy của lemma.
      meaningVi: own?.meaningVi ?? viaLemma?.meaningVi ?? null,
      // Phiên âm chỉ lấy của chính chuỗi (phiên âm của lemma không đúng cho form).
      phonetic: own?.phonetic ?? null,
    };
  };

  for (const [word, level] of validLemmas) {
    system.set(word, makeEntry(word, word, level));
  }
  for (const [form, lemmas] of formLemmas) {
    if (system.has(form)) continue; // lemma có thẩm quyền — bỏ qua cách hiểu form
    let best: string | null = null;
    for (const lemma of lemmas) {
      if (best === null) {
        best = lemma;
        continue;
      }
      const d = LEVEL_INDEX[validLemmas.get(lemma)!] - LEVEL_INDEX[validLemmas.get(best)!];
      if (d < 0 || (d === 0 && lemma < best)) best = lemma;
    }
    system.set(form, makeEntry(form, best!, validLemmas.get(best!)!));
  }

  // 4) Pool chơi được theo cấp luỹ tiến + thống kê
  const byCap = new Map<CefrLevel, Map<string, PoolEntry[]>>();
  const startCounts = new Map<CefrLevel, Map<string, number>>();
  const levelStats: GradedLevelStats[] = [];

  for (const cap of CEFR_LEVELS) {
    const capIdx = LEVEL_INDEX[cap];
    const letterMap = new Map<string, PoolEntry[]>();
    const counts = new Map<string, number>();
    let lemmasCum = 0;
    let total = 0;
    let removedX = 0;

    for (const level of validLemmas.values()) {
      if (LEVEL_INDEX[level] <= capIdx) lemmasCum++;
    }
    for (const entry of system.values()) {
      if (LEVEL_INDEX[entry.level] > capIdx) continue;
      total++;
      if (entry.word.endsWith('x')) {
        removedX++;
        continue;
      }
      const letter = entry.word.charAt(0);
      const bucket = letterMap.get(letter);
      if (bucket) bucket.push(entry);
      else letterMap.set(letter, [entry]);
      counts.set(letter, (counts.get(letter) ?? 0) + 1);
    }

    byCap.set(cap, letterMap);
    startCounts.set(cap, counts);
    levelStats.push({
      level: cap,
      lemmas: lemmasCum,
      totalWithForms: total,
      removedX,
      playable: total - removedX,
    });
  }

  return { system, byCap, startCounts, levelStats, lemmaCounts };
}

// ─── Singleton + truy vấn runtime ───────────────────────────

let currentPool: GradedPoolData | null = null;
let loadPromise: Promise<boolean> | null = null;

export function getGradedPool(): GradedPoolData | null {
  return currentPool;
}

export function isGradedPoolReady(): boolean {
  return currentPool !== null;
}

/**
 * Chỉ mục GẬP DẤU của `system`, dựng lười một lần cho mỗi pool
 * (WeakMap theo chính đối tượng pool — pool test thay mới thì chỉ
 * mục tự dựng lại). Hai chuỗi gập về cùng một dạng: giữ entry gặp
 * đầu tiên (membership chỉ cần tồn tại; xem resolveTopicLemma).
 */
const foldedSystemCache = new WeakMap<GradedPoolData, Map<string, PoolEntry>>();

function foldedSystemIndex(data: GradedPoolData): Map<string, PoolEntry> {
  let index = foldedSystemCache.get(data);
  if (!index) {
    index = new Map();
    for (const [word, entry] of data.system) {
      const folded = foldDiacritics(word);
      if (!index.has(folded)) index.set(folded, entry);
    }
    foldedSystemCache.set(data, index);
  }
  return index;
}

/**
 * Tra một chuỗi trong hệ thống (đã strict, gồm cả từ kết thúc x).
 * null = hệ thống không biết chuỗi này.
 * Tra thẳng trước; trượt thì tra theo dạng GẬP DẤU (vá 2026-11-16):
 * nước nộp đã gập ("cafe") khớp headword nguyên dạng ("café") nếu
 * dữ liệu hệ thống có từ có dấu. Dữ liệu hiện tại (allowlist CEFR +
 * luật chuỗi game [a-z]) thuần ASCII nên đường gập là lớp bảo hiểm
 * không đổi hành vi — nó chỉ có tác dụng khi dữ liệu đổi.
 */
export function lookupSystemWord(word: string): PoolEntry | null {
  if (!currentPool) return null;
  const direct = currentPool.system.get(word);
  if (direct) return direct;
  return foldedSystemIndex(currentPool).get(foldDiacritics(word)) ?? null;
}

/**
 * Các mục pool chơi được của cấp phòng bắt đầu bằng `letter`.
 * Luật CHỈ DẠNG GỐC (user chốt 27/10): chỉ lemma (entry.lemma === entry.word)
 * mới chơi được — dạng biến thể (form thuần) bị lọc TẠI ĐÂY để bot, gợi ý và
 * đếm nối tiếp không bao giờ chạm tới chúng. `system`/`byCap`/`levelStats`
 * giữ nguyên (pool-info giữ nguyên số liệu); lọc chỉ ở tầng chọn từ này.
 * Trả mảng mới sau lọc — caller không sửa.
 */
export function poolEntriesFor(cap: CefrLevel, letter: string, lemmaFilter?: Set<string>): PoolEntry[] {
  if (!currentPool) return [];
  // Khoá bucket theo chữ ĐÃ GẬP (2026-11-16): chữ yêu cầu từ
  // getLastLetter vốn đã gập; gập tại đây nữa để mọi caller khác
  // (bot chấm ứng viên bằng chữ cuối nguyên dạng) cũng nhất quán.
  const bucket = currentPool.byCap.get(cap)?.get(foldDiacritics(letter.toLowerCase())) ?? [];
  return bucket.filter(e => e.lemma === e.word && (!lemmaFilter || lemmaFilter.has(e.lemma)));
}

/** Số từ nối tiếp CHƯA DÙNG bắt đầu bằng `letter` trong pool của cấp phòng. */
export function countContinuations(cap: CefrLevel, letter: string, usedWords: Set<string>, lemmaFilter?: Set<string>): number {
  const bucket = poolEntriesFor(cap, letter, lemmaFilter);
  let n = 0;
  for (const entry of bucket) {
    if (!usedWords.has(entry.word)) n++;
  }
  return n;
}

/** Bản đồ số nối tiếp chưa dùng cho MỌI chữ — quét một lượt, dùng cho bot chấm điểm nhiều ứng viên. */
export function continuationMapFor(cap: CefrLevel, usedWords: Set<string>, lemmaFilter?: Set<string>): Map<string, number> {
  const result = new Map<string, number>();
  if (!currentPool) return result;
  const letterMap = currentPool.byCap.get(cap);
  if (!letterMap) return result;
  for (const [letter, bucket] of letterMap) {
    let n = 0;
    for (const entry of bucket) {
      // Luật chỉ dạng gốc: form thuần không tính là nối tiếp chơi được.
      if (entry.lemma !== entry.word) continue;
      if (lemmaFilter && !lemmaFilter.has(entry.lemma)) continue;
      if (!usedWords.has(entry.word)) n++;
    }
    result.set(letter, n);
  }
  return result;
}

/**
 * Chọn hạt giống từ "vùng giàu": từ thuộc pool (chưa dùng) mà chữ kết thúc
 * có ≥ RICH_SEED_MIN_CONTINUATIONS từ nối tiếp trong pool của cấp phòng.
 * Pool nhỏ (fixture/test) không có vùng giàu → lui về nhóm từ có số nối
 * tiếp của chữ kết thúc cao nhất. null khi pool cạn hẳn.
 */
export function pickRichSeed(cap: CefrLevel, usedWords: Set<string>, lemmaFilter?: Set<string>): PoolEntry | null {
  if (!currentPool) return null;
  const letterMap = currentPool.byCap.get(cap);
  const counts = currentPool.startCounts.get(cap);
  if (!letterMap || !counts) return null;

  const unused: PoolEntry[] = [];
  for (const bucket of letterMap.values()) {
    for (const entry of bucket) {
      // Luật chỉ dạng gốc: hạt giống chỉ gieo lemma, không gieo form thuần.
      if (entry.lemma !== entry.word) continue;
      if (lemmaFilter && !lemmaFilter.has(entry.lemma)) continue;
      if (!usedWords.has(entry.word)) unused.push(entry);
    }
  }
  if (unused.length === 0) return null;

  // Khi có bộ lọc (phòng chủ đề): điểm "vùng giàu" tính TRÊN TẬP ĐÃ LỌC —
  // số lemma chơi được (đã lọc) bắt đầu bằng từng chữ, thay cho startCounts
  // tĩnh toàn pool (vốn gồm cả forms). Không truyền bộ lọc → hành vi cũ
  // nguyên văn: endScore đọc startCounts tĩnh như trước.
  let filteredCounts: Map<string, number> | null = null;
  if (lemmaFilter) {
    filteredCounts = new Map<string, number>();
    for (const bucket of letterMap.values()) {
      for (const entry of bucket) {
        if (entry.lemma !== entry.word) continue;
        if (!lemmaFilter.has(entry.lemma)) continue;
        const letter = entry.word.charAt(0);
        filteredCounts.set(letter, (filteredCounts.get(letter) ?? 0) + 1);
      }
    }
  }
  const endScore = (e: PoolEntry): number =>
    (filteredCounts ?? counts).get(e.word.charAt(e.word.length - 1)) ?? 0;
  const endRemaining = (e: PoolEntry): number =>
    countContinuations(cap, e.word.charAt(e.word.length - 1), usedWords, lemmaFilter);

  // Ưu tiên vùng giàu mà chữ kết thúc CÒN từ nối tiếp chưa dùng (tránh gieo
  // xong lại đứt chuỗi ngay ở lượt kế vì 100+ từ bắt đầu bằng chữ đó đã dùng hết).
  const rich = unused.filter(e => endScore(e) >= RICH_SEED_MIN_CONTINUATIONS);
  const richAlive = rich.filter(e => endRemaining(e) > 0);
  if (richAlive.length > 0) {
    return richAlive[Math.floor(Math.random() * richAlive.length)];
  }
  if (rich.length > 0) {
    return rich[Math.floor(Math.random() * rich.length)];
  }
  const maxScore = Math.max(...unused.map(endRemaining));
  const best = unused.filter(e => endRemaining(e) === maxScore);
  return best[Math.floor(Math.random() * best.length)];
}

// ─── Loader (DB + file allowlist) ───────────────────────────

function resolveAllowlistPath(): string {
  const candidates = [
    join(__dirname, 'data', 'cefr-allowlist.json'),
    join(__dirname, '..', '..', 'src', 'game', 'data', 'cefr-allowlist.json'),
    join(process.cwd(), 'src', 'game', 'data', 'cefr-allowlist.json'),
    join(process.cwd(), 'server', 'src', 'game', 'data', 'cefr-allowlist.json'),
  ];
  for (const p of candidates) {
    if (existsSync(p)) return p;
  }
  return candidates[0];
}

function firstMeaningVi(definitions: unknown): string | null {
  if (!Array.isArray(definitions)) return null;
  for (const d of definitions) {
    const mv = (d as { meaning_vi?: unknown })?.meaning_vi;
    if (typeof mv === 'string' && mv.trim() !== '') return mv;
  }
  return null;
}

async function loadGradedPool(): Promise<boolean> {
  try {
    const raw = readFileSync(resolveAllowlistPath(), 'utf8');
    const parsed = JSON.parse(raw) as { words?: Record<string, string> };
    const allowlist = new Map<string, CefrLevel>();
    for (const [word, level] of Object.entries(parsed.words ?? {})) {
      if (isCefrLevel(level)) allowlist.set(word.toLowerCase(), level);
    }
    if (allowlist.size === 0) {
      throw new Error('allowlist rỗng hoặc sai định dạng');
    }
    const lemmaWords = [...allowlist.keys()];

    // Nghĩa + phiên âm của các lemma
    const definitions = new Map<string, DefinitionInfo>();
    const defResult = await dbPool.query(
      'SELECT word, phonetic, definitions FROM word_definitions WHERE word = ANY($1)',
      [lemmaWords]
    );
    for (const row of defResult.rows as Array<{ word: string; phonetic: string | null; definitions: unknown }>) {
      definitions.set(row.word, {
        phonetic: row.phonetic ?? null,
        meaningVi: firstMeaningVi(row.definitions),
      });
    }

    // Ánh xạ form → lemma (chỉ forms mà lemma thuộc allowlist)
    const formResult = await dbPool.query(
      'SELECT DISTINCT form, lemma FROM word_forms WHERE lemma = ANY($1)',
      [lemmaWords]
    );
    const pairs: Array<readonly [string, string]> = (
      formResult.rows as Array<{ form: string; lemma: string }>
    ).map(r => [r.form.toLowerCase(), r.lemma.toLowerCase()] as const);

    // Định nghĩa riêng của các chuỗi form (nếu có dòng riêng trong từ điển)
    const formStrings = [...new Set(pairs.map(p => p[0]))].filter(f => !definitions.has(f));
    if (formStrings.length > 0) {
      const formDefResult = await dbPool.query(
        'SELECT word, phonetic, definitions FROM word_definitions WHERE word = ANY($1)',
        [formStrings]
      );
      for (const row of formDefResult.rows as Array<{ word: string; phonetic: string | null; definitions: unknown }>) {
        definitions.set(row.word, {
          phonetic: row.phonetic ?? null,
          meaningVi: firstMeaningVi(row.definitions),
        });
      }
    }

    currentPool = buildGradedPool(allowlist, definitions, pairs);
    const summary = currentPool.levelStats
      .map(s => `${s.level}:${s.playable}`)
      .join(' ');
    console.log(`[GradedPool] Đã nạp pool theo cấp (từ chơi được theo cấp phòng — ${summary})`);
    return true;
  } catch (err) {
    console.error(
      '[GradedPool] Nạp pool theo cấp thất bại — ván theo cấp sẽ bị từ chối sạch (POOL_NOT_READY), các chế độ cũ không ảnh hưởng:',
      (err as Error).message
    );
    currentPool = null;
    return false;
  }
}

/**
 * Đảm bảo quá trình nạp đang chạy/đã xong. Gọi lúc khởi động và gọi lại
 * khi có yêu cầu tạo ván mà pool chưa sẵn sàng (DB có thể chỉ sẵn sàng
 * sau lúc boot). Không bao giờ ném lỗi.
 */
export function ensureGradedPoolLoading(): Promise<boolean> {
  if (currentPool) return Promise.resolve(true);
  if (!loadPromise) {
    loadPromise = loadGradedPool().finally(() => {
      loadPromise = null;
    });
  }
  return loadPromise;
}

// ─── Hook cho test ──────────────────────────────────────────

export function __setGradedPoolForTest(data: GradedPoolData | null): void {
  currentPool = data;
}
