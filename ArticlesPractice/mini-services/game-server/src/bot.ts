/**
 * Bot AI for Word Chain game-server
 * Bots fill empty slots when matches start
 * They select words from common wordlist with realistic timing
 */

import { findWordsStartingWith } from './words';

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

  // Filter out already used words
  const available = candidates.filter(w => !usedWords.has(w) && w.length >= 2 && w.length <= 15);

  if (available.length === 0) {
    // Fallback: try full wordlist
    const allCandidates = findWordsStartingWith(lastLetter, false);
    const allAvailable = allCandidates.filter(w => !usedWords.has(w) && w.length >= 2 && w.length <= 15);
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
