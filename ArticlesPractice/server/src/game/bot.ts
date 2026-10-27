/**
 * Bot AI for Word Chain game-server
 * Bots fill empty slots when matches start
 * They select words from common wordlist with realistic timing
 */

import { findWordsStartingWith } from './words';
import {
  getGradedPool,
  poolEntriesFor,
  continuationMapFor,
  lookupSystemWord,
  levelIndex,
  type CefrLevel,
} from './gradedPool';

/**
 * Luật CHỈ DẠNG GỐC (user chốt 27/10) cho bot ván thường: ứng viên là form
 * thuần của một headword khác (oracle lookupSystemWord cho entry.lemma
 * khác chính chuỗi) thì bị loại. Pool chưa nạp → lookup trả null → giữ
 * ứng viên (hành vi cũ). Song thân phận (lemma độc lập) được giữ.
 */
function isLemmaFormOk(word: string): boolean {
  const entry = lookupSystemWord(word);
  return !entry || entry.lemma === word;
}

// Bot name pool
const BOT_NAMES = [
  'Bot Tí', 'Bot Tèo', 'Bot Mập', 'Bot Lùn', 'Bot Nhanh',
  'Bot Thông', 'Bot Giỏi', 'Bot Vui', 'Bot Xinh', 'Bot Cute',
  'Bot Alpha', 'Bot Beta', 'Bot Gamma', 'Bot Delta', 'Bot Omega',
];

const BOT_AVATARS = ['🤖', '🐱', '🐶', '🐻', '🦊', '🐼', '🐨', '🐯', '🦁', '🐸'];

let botCounter = 0;

export interface BotPlayer {
  id: string;
  displayName: string;
  avatar: string;
  isBot: true;
}

/**
 * Create a new bot player with a unique name
 */
export function createBot(): BotPlayer {
  const idx = botCounter % BOT_NAMES.length;
  botCounter++;
  return {
    id: `bot_${Date.now()}_${botCounter}`,
    displayName: BOT_NAMES[idx],
    avatar: BOT_AVATARS[idx % BOT_AVATARS.length],
    isBot: true,
  };
}

/**
 * Bot selects a word that starts with the given letter
 * Uses common words for more natural play
 * Avoids words already used in the chain
 * 
 * @returns chosen word, or null if no valid word found (bot loses a life)
 */
export function botSelectWord(lastLetter: string, usedWords: Set<string>): string | null {
  const candidates = findWordsStartingWith(lastLetter, true); // use common words

  // Filter out already used words (+ form thuần theo luật chỉ dạng gốc)
  const available = candidates.filter(w => !usedWords.has(w) && w.length >= 2 && w.length <= 15 && isLemmaFormOk(w));

  if (available.length === 0) {
    // Fallback: try full wordlist
    const allCandidates = findWordsStartingWith(lastLetter, false);
    const allAvailable = allCandidates.filter(w => !usedWords.has(w) && w.length >= 2 && w.length <= 15 && isLemmaFormOk(w));
    if (allAvailable.length === 0) return null;
    return allAvailable[Math.floor(Math.random() * allAvailable.length)];
  }

  // Prefer medium-length words (4-8 chars) for more natural play
  const preferred = available.filter(w => w.length >= 4 && w.length <= 8);
  const pool = preferred.length > 0 ? preferred : available;

  return pool[Math.floor(Math.random() * pool.length)];
}

/**
 * Get a realistic delay for bot response (1.5s - 5s)
 * Better bots respond faster
 */
export function getBotDelay(): number {
  return 1500 + Math.floor(Math.random() * 3500);
}

/**
 * Decide if bot should intentionally fail (for realism)
 * ~5% chance of failing
 */
export function shouldBotFail(): boolean {
  return Math.random() < 0.05;
}

// ─── Bot ở ván có cấp CEFR (Pha 1 game theo cấp) ────────────

/** Ngưỡng chữ mỏng cho bot ở đầu đoạn: cấm ra từ kết thúc bằng chữ còn ≤ ngưỡng này từ nối tiếp. */
const BOT_THIN_ENDING_THRESHOLD = 50;
/** Số lượt đầu của mỗi đoạn áp dụng cấm chữ mỏng. */
const BOT_EARLY_SEGMENT_MOVES = 10;

/**
 * Độ trễ trả lời của bot theo cấp phòng: phòng cấp thấp (A1/A2) nới
 * 2,5–6 giây để người mới theo kịp nhịp học (§4.4); B1 trở lên giữ nhịp
 * cũ 1,5–5 giây.
 */
export function getGradedBotDelay(levelCap: CefrLevel): number {
  if (levelCap === 'A1' || levelCap === 'A2') {
    return 2500 + Math.floor(Math.random() * 3500);
  }
  return getBotDelay();
}

/**
 * Bot chọn từ ở ván có cấp: CHỈ từ trong pool của cấp phòng, bắt đầu
 * bằng chữ yêu cầu, chưa dùng. poolEntriesFor/continuationMapFor đã lọc
 * lemma-only (luật chỉ dạng gốc 27/10) nên bot graded không bao giờ ra
 * form thuần. Độ khó theo cấp (§4.4):
 * - Ưu tiên từ có cấp THẤP hơn cấp phòng (vốn từ thân thuộc hơn với
 *   người chơi ở cấp phòng) khi có ứng viên như vậy.
 * - 10 lượt đầu của đoạn hiện tại: CẤM ra từ kết thúc bằng chữ mà số nối
 *   tiếp còn lại trong pool ≤ 50 (phòng ngừa chữ chết lớp 1 — bot không
 *   được đẩy người chơi vào thế bí sớm); nếu mọi ứng viên đều phạm cấm
 *   thì bỏ cấm (thà chơi tiếp còn hơn bot tự thua oan).
 * - Sau đó: ưu tiên từ có điểm nối tiếp (số từ chưa dùng bắt đầu bằng
 *   chữ kết thúc) cao — chọn ngẫu nhiên trong nhóm 25% điểm cao nhất
 *   để ván không đoán trước được.
 *
 * @returns từ đã chọn, hoặc null khi pool không còn từ hợp lệ (bot mất mạng như luật cũ)
 */
export function botSelectGradedWord(
  levelCap: CefrLevel,
  lastLetter: string,
  usedWords: Set<string>,
  segmentLength: number
): string | null {
  if (!getGradedPool()) return null;

  let candidates = poolEntriesFor(levelCap, lastLetter).filter(e => !usedWords.has(e.word));
  if (candidates.length === 0) return null;

  // Tầng thân thuộc: từ cấp thấp hơn cấp phòng
  const capIdx = levelIndex(levelCap);
  const gentler = candidates.filter(e => levelIndex(e.level) < capIdx);
  if (gentler.length > 0) candidates = gentler;

  // Điểm nối tiếp của chữ kết thúc từng ứng viên (quét pool một lượt)
  const remaining = continuationMapFor(levelCap, usedWords);
  const endScore = (word: string): number =>
    remaining.get(word.charAt(word.length - 1)) ?? 0;

  // Cấm chữ mỏng ở đầu đoạn
  if (segmentLength <= BOT_EARLY_SEGMENT_MOVES) {
    const safe = candidates.filter(e => endScore(e.word) > BOT_THIN_ENDING_THRESHOLD);
    if (safe.length > 0) candidates = safe;
  }

  // Ưu tiên điểm nối tiếp cao: ngẫu nhiên trong nhóm 25% cao nhất
  const scored = candidates
    .map(e => ({ word: e.word, score: endScore(e.word) }))
    .sort((a, b) => b.score - a.score);
  const topCount = Math.max(1, Math.ceil(scored.length * 0.25));
  const pick = scored[Math.floor(Math.random() * Math.min(topCount, scored.length))];
  return pick.word;
}
