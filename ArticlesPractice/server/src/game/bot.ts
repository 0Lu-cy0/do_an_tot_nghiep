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
import { topicWordsStartingWith, topicStartCounts } from './topicPool';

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

/**
 * Hồ sơ bot CÔNG KHAI (đợt áp khuyến nghị nghiên cứu, mục 4): chỉ thay
 * TẦNG ƯU TIÊN chọn từ của bot — không thay tầng hợp lệ (cùng pool,
 * cùng luật chỉ dạng gốc, cùng chống lặp usedWords ở mọi hồ sơ).
 * - 'opener' (Mở đường): ưu tiên để lại chữ có NHIỀU nối tiếp cho người sau.
 * - 'balanced' (Cân bằng): hành vi chọn từ HIỆN TẠI nguyên văn.
 * - 'hunter' (Săn chữ khó): ưu tiên để lại chữ có ÍT nối tiếp nhất.
 */
export type BotProfile = 'opener' | 'balanced' | 'hunter';

export interface BotPlayer {
  id: string;
  displayName: string;
  avatar: string;
  isBot: true;
  profile: BotProfile;
}

/**
 * Create a new bot player with a unique name
 * `profile` mặc định 'balanced' — tương thích ngược với mọi điểm gọi cũ.
 */
export function createBot(profile: BotProfile = 'balanced'): BotPlayer {
  const idx = botCounter % BOT_NAMES.length;
  botCounter++;
  return {
    id: `bot_${Date.now()}_${botCounter}`,
    displayName: BOT_NAMES[idx],
    avatar: BOT_AVATARS[idx % BOT_AVATARS.length],
    isBot: true,
    profile,
  };
}

/**
 * Gán hồ sơ bot theo ngữ cảnh ván (mục 4 — hàm DUY NHẤT quyết định việc
 * này, mọi điểm tạo bot đều đi qua đây):
 * - vocab_practice → 'opener' (môi trường học: bot mở đường cho người học).
 * - solo_rank → 'hunter' (đấu hạng: bot lấp chỗ được phép săn chữ khó,
 *   áp đồng đều cho mọi bot trong ván ranked).
 * - custom_room → 'hunter' khi chủ phòng bật tuỳ chọn "Bot săn chữ khó"
 *   (game.botHunterEnabled), ngoài ra 'balanced'.
 * Mode lạ → 'balanced' (hành vi hiện tại, an toàn nhất).
 */
export function botProfileForContext(
  mode: string,
  opts?: { hunterEnabled?: boolean }
): BotProfile {
  if (mode === 'vocab_practice') return 'opener';
  if (mode === 'solo_rank') return 'hunter';
  if (mode === 'custom_room') return opts?.hunterEnabled ? 'hunter' : 'balanced';
  return 'balanced';
}

/**
 * Bot selects a word that starts with the given letter
 * Uses common words for more natural play
 * Avoids words already used in the chain
 * 
 * @returns chosen word, or null if no valid word found (bot loses a life)
 */
export function botSelectWord(lastLetter: string, usedWords: Set<string>, profile?: BotProfile, topicKey?: string): string | null {
  // Phòng chủ đề KHÔNG cấp (thiết kế mục 4.3): vũ trụ là chủ đề —
  // ứng viên = lemma chủ đề bắt đầu bằng chữ yêu cầu (đã lemma-only +
  // không-x sẵn qua topicWordsStartingWith), lọc đã dùng + dài 2–15.
  if (topicKey) {
    const available = topicWordsStartingWith(topicKey, lastLetter)
      .filter(w => !usedWords.has(w) && w.length >= 2 && w.length <= 15);
    if (available.length === 0) return null;
    if (profile === 'opener' || profile === 'hunter') {
      return pickByTopicContinuationProfile(available, usedWords, profile, topicKey);
    }
    // balanced/không truyền: như hành vi cũ — ưu tiên từ dài 4–8.
    const preferred = available.filter(w => w.length >= 4 && w.length <= 8);
    const pool = preferred.length > 0 ? preferred : available;
    return pool[Math.floor(Math.random() * pool.length)];
  }

  const candidates = findWordsStartingWith(lastLetter, true); // use common words

  // Filter out already used words (+ form thuần theo luật chỉ dạng gốc)
  const available = candidates.filter(w => !usedWords.has(w) && w.length >= 2 && w.length <= 15 && isLemmaFormOk(w));

  if (available.length === 0) {
    // Fallback: try full wordlist
    const allCandidates = findWordsStartingWith(lastLetter, false);
    const allAvailable = allCandidates.filter(w => !usedWords.has(w) && w.length >= 2 && w.length <= 15 && isLemmaFormOk(w));
    if (allAvailable.length === 0) return null;
    // Hồ sơ opener/hunter chấm điểm trên CÙNG tập fallback này (mục 4).
    if (profile === 'opener' || profile === 'hunter') {
      return pickByContinuationProfile(allAvailable, usedWords, profile);
    }
    return allAvailable[Math.floor(Math.random() * allAvailable.length)];
  }

  // Hồ sơ opener/hunter (mục 4): chấm điểm nối tiếp trên CÙNG tập ứng
  // viên hiện tại (phổ thông trước — chính `available` này), KHÔNG qua
  // bộ lọc ưu tiên dài 4–8 của nhánh balanced ở dưới.
  if (profile === 'opener' || profile === 'hunter') {
    return pickByContinuationProfile(available, usedWords, profile);
  }

  // profile undefined/'balanced' = hành vi HIỆN TẠI NGUYÊN VĂN:
  // Prefer medium-length words (4-8 chars) for more natural play
  const preferred = available.filter(w => w.length >= 4 && w.length <= 8);
  const pool = preferred.length > 0 ? preferred : available;

  return pool[Math.floor(Math.random() * pool.length)];
}

/**
 * Chấm điểm nối tiếp cho ván thường (mục 4): điểm của một ứng viên =
 * số từ CHƯA DÙNG trong KHO ĐẦY ĐỦ bắt đầu bằng chữ kết thúc của ứng
 * viên. Hiệu quả: chỉ đếm theo từng chữ kết thúc PHÂN BIỆT (≤ 26 chữ)
 * — mỗi chữ quét bucket của nó đúng một lượt qua findWordsStartingWith
 * (chỉ mục theo chữ đầu đã dựng sẵn trong words.ts), không quét kho
 * theo từng ứng viên. Một lượt bot vì thế tốn tối đa ~26 lần quét
 * bucket, không chậm thấy rõ so với một lần chọn ngẫu nhiên.
 * - opener: ngẫu nhiên trong nhóm 25% điểm CAO nhất.
 * - hunter: ngẫu nhiên trong nhóm 25% điểm THẤP nhất — 0 nối tiếp vẫn
 *   được phép (từ hợp lệ làm đứt đường người sau là đúng bản chất hunter).
 */
function pickByContinuationProfile(
  pool: string[],
  usedWords: Set<string>,
  profile: 'opener' | 'hunter'
): string {
  const countByEndLetter = new Map<string, number>();
  const scoreOf = (word: string): number => {
    const endLetter = word.charAt(word.length - 1);
    let count = countByEndLetter.get(endLetter);
    if (count === undefined) {
      count = findWordsStartingWith(endLetter, false).filter(w => !usedWords.has(w)).length;
      countByEndLetter.set(endLetter, count);
    }
    return count;
  };

  const scored = pool
    .map(word => ({ word, score: scoreOf(word) }))
    .sort((a, b) => (profile === 'opener' ? b.score - a.score : a.score - b.score));
  const groupCount = Math.max(1, Math.ceil(scored.length * 0.25));
  const pick = scored[Math.floor(Math.random() * Math.min(groupCount, scored.length))];
  return pick.word;
}

/**
 * Chấm điểm nối tiếp TRONG vũ trụ chủ đề (mục 4.3): điểm của một ứng
 * viên = số lemma chủ đề CHƯA DÙNG bắt đầu bằng chữ kết thúc của ứng
 * viên — nền là topicStartCounts (số lemma chủ đề theo chữ đầu) trừ
 * các từ đã dùng bắt đầu bằng chữ đó; tương đương đếm lại bucket chủ
 * đề theo usedWords như pickByContinuationProfile nhưng trên bucket
 * chủ đề (topicWordsStartingWith), không phải kho words.txt.
 * - opener: ngẫu nhiên trong nhóm 25% điểm CAO nhất.
 * - hunter: ngẫu nhiên trong nhóm 25% điểm THẤP nhất.
 */
function pickByTopicContinuationProfile(
  pool: string[],
  usedWords: Set<string>,
  profile: 'opener' | 'hunter',
  topicKey: string
): string {
  const startCounts = topicStartCounts(topicKey);
  // Số đã dùng theo chữ đầu, đếm lại theo usedWords như hàm ván thường
  // (mọi từ trong usedWords của ván chủ đề đều thuộc bucket chủ đề).
  const usedByLetter = new Map<string, number>();
  for (const w of usedWords) {
    const letter = w.charAt(0);
    usedByLetter.set(letter, (usedByLetter.get(letter) ?? 0) + 1);
  }
  const scoreOf = (word: string): number => {
    const endLetter = word.charAt(word.length - 1);
    return Math.max(0, (startCounts.get(endLetter) ?? 0) - (usedByLetter.get(endLetter) ?? 0));
  };

  const scored = pool
    .map(word => ({ word, score: scoreOf(word) }))
    .sort((a, b) => (profile === 'opener' ? b.score - a.score : a.score - b.score));
  const groupCount = Math.max(1, Math.ceil(scored.length * 0.25));
  const pick = scored[Math.floor(Math.random() * Math.min(groupCount, scored.length))];
  return pick.word;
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
  segmentLength: number,
  profile?: BotProfile,
  lemmaFilter?: Set<string>
): string | null {
  if (!getGradedPool()) return null;

  let candidates = poolEntriesFor(levelCap, lastLetter, lemmaFilter).filter(e => !usedWords.has(e.word));
  if (candidates.length === 0) return null;

  // Điểm nối tiếp của chữ kết thúc từng ứng viên (quét pool một lượt)
  const remaining = continuationMapFor(levelCap, usedWords, lemmaFilter);
  const endScore = (word: string): number =>
    remaining.get(word.charAt(word.length - 1)) ?? 0;

  // Hồ sơ 'hunter' (mục 4): BỎ tầng thân thuộc (từ cấp thấp hơn) và BỎ
  // cấm chữ mỏng đầu đoạn — chọn ngẫu nhiên trong nhóm 25% điểm nối
  // tiếp THẤP nhất. Tầng hợp lệ không đổi: ứng viên vẫn chỉ từ
  // poolEntriesFor (lemma-only, đúng cấp phòng, chưa dùng).
  if (profile === 'hunter') {
    const scored = candidates
      .map(e => ({ word: e.word, score: endScore(e.word) }))
      .sort((a, b) => a.score - b.score);
    const lowCount = Math.max(1, Math.ceil(scored.length * 0.25));
    const pick = scored[Math.floor(Math.random() * Math.min(lowCount, scored.length))];
    return pick.word;
  }

  // Tầng thân thuộc: từ cấp thấp hơn cấp phòng
  const capIdx = levelIndex(levelCap);
  const gentler = candidates.filter(e => levelIndex(e.level) < capIdx);
  if (gentler.length > 0) candidates = gentler;

  // Cấm chữ mỏng ở đầu đoạn
  if (segmentLength <= BOT_EARLY_SEGMENT_MOVES) {
    const safe = candidates.filter(e => endScore(e.word) > BOT_THIN_ENDING_THRESHOLD);
    if (safe.length > 0) candidates = safe;
  }

  // Ưu tiên điểm nối tiếp cao: ngẫu nhiên trong nhóm điểm cao nhất —
  // 'balanced'/undefined giữ nguyên văn nhóm 25% như trước đây; 'opener'
  // thu hẹp còn nhóm 10% cao nhất (cùng bộ lọc ở trên, mở đường mạnh hơn).
  const topRatio = profile === 'opener' ? 0.10 : 0.25;
  const scored = candidates
    .map(e => ({ word: e.word, score: endScore(e.word) }))
    .sort((a, b) => b.score - a.score);
  const topCount = Math.max(1, Math.ceil(scored.length * topRatio));
  const pick = scored[Math.floor(Math.random() * Math.min(topCount, scored.length))];
  return pick.word;
}
