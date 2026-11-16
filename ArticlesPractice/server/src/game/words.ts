/**
 * Word list loader for Word Chain (đã gộp vào server chính)
 * Loads words.txt and words-common.txt into memory Sets for fast lookup
 *
 * Trước đây file này thuộc game-server chạy bằng Bun và dùng import.meta.dir
 * (API riêng của Bun) để tìm thư mục data. Nay chạy trên Node nên resolve
 * đường dẫn theo đúng tiền lệ của src/db/migrate.ts: dựa vào __dirname kèm
 * danh sách đường dẫn phòng hờ.
 */

import { readFileSync, existsSync } from 'fs';
import { join } from 'path';
import { foldDiacritics } from './fold';

/**
 * Tìm thư mục chứa dữ liệu từ điển (words.txt, words-common.txt).
 * - Dev (ts-node/tsx): mã chạy từ src/game nên data nằm ngay cạnh: src/game/data.
 * - Production (tsc): mã đã biên dịch nằm ở dist/game; scripts/copy-sql.mjs
 *   copy data/*.txt sang dist/game/data trong bước build.
 * - Phòng hờ (chạy từ thư mục gốc dự án / cấu trúc lạ): thử thêm các đường
 *   dẫn tương đối phổ biến trước khi bỏ cuộc, giống migrate.ts.
 */
function resolveDataDir(): string {
  const candidates = [
    join(__dirname, 'data'),
    join(__dirname, '..', '..', 'src', 'game', 'data'),
    join(process.cwd(), 'src', 'game', 'data'),
    join(process.cwd(), 'server', 'src', 'game', 'data'),
  ];
  for (const dir of candidates) {
    if (existsSync(join(dir, 'words.txt'))) {
      return dir;
    }
  }
  // Không thấy ở đâu: trả về ứng viên đầu tiên để lỗi đọc file trong loadFile
  // (đã được catch) hiển thị đúng đường dẫn mong đợi nhất.
  return candidates[0];
}

const DATA_DIR = resolveDataDir();

let fullWordSet: Set<string> | null = null;
let commonWordSet: Set<string> | null = null;

function loadFile(filename: string): Set<string> {
  const filePath = join(DATA_DIR, filename);
  try {
    const content = readFileSync(filePath, 'utf8');
    const words = content
      .split('\n')
      .map(w => w.trim().toLowerCase())
      .filter(w => w.length >= 2 && /^[a-z]+$/.test(w));
    console.log(`[Words] Loaded ${words.length} words from ${filename}`);
    return new Set(words);
  } catch (err) {
    console.error(`[Words] Failed to load ${filename}:`, (err as Error).message);
    return new Set();
  }
}

/**
 * Get the full word set (all valid English words)
 */
export function getFullWordSet(): Set<string> {
  if (!fullWordSet) {
    fullWordSet = loadFile('words.txt');
  }
  return fullWordSet;
}

/**
 * Get common words set (used by bots for more natural play)
 */
export function getCommonWordSet(): Set<string> {
  if (!commonWordSet) {
    commonWordSet = loadFile('words-common.txt');
  }
  return commonWordSet;
}

/**
 * Check if a word is valid (exists in the full wordlist)
 * Đối chiếu theo dạng GẬP DẤU (2026-11-16): "café" hợp lệ khi danh
 * sách có "cafe" — danh sách words.txt thuần ASCII nên gập là đủ.
 */
export function isValidWord(word: string): boolean {
  return getFullWordSet().has(foldDiacritics(word.toLowerCase()));
}

// ─── WC-16: chỉ mục theo chữ cái đầu, dựng 1 lần cho mỗi bộ từ ───
// Trước đây mỗi lần gọi findWordsStartingWith (mỗi lượt bot + mỗi hint) lại quét
// toàn bộ Set hàng trăm nghìn từ trên event loop duy nhất, làm trễ timer mọi trận.
const wordIndexCache = new Map<Set<string>, Map<string, string[]>>();

function getWordIndex(wordSet: Set<string>): Map<string, string[]> {
  let index = wordIndexCache.get(wordSet);
  if (!index) {
    index = new Map();
    for (const word of wordSet) {
      const letter = word.charAt(0);
      const bucket = index.get(letter);
      if (bucket) bucket.push(word);
      else index.set(letter, [word]);
    }
    wordIndexCache.set(wordSet, index);
  }
  return index;
}

/**
 * Find words that start with a specific letter
 * Used for hint generation and bot word selection
 * Trả về BẢN SAO của bucket để caller sort/filter tuỳ ý không phá chỉ mục.
 */
export function findWordsStartingWith(letter: string, useCommon: boolean = false): string[] {
  const wordSet = useCommon ? getCommonWordSet() : getFullWordSet();
  // Chữ yêu cầu đi qua gập dấu: "é" (nếu lọt từ đường ngoài) → "e".
  const bucket = getWordIndex(wordSet).get(foldDiacritics(letter.toLowerCase()));
  return bucket ? [...bucket] : [];
}

/**
 * Preload both word sets into memory at startup
 */
export function preloadWords(): void {
  getFullWordSet();
  getCommonWordSet();
}
