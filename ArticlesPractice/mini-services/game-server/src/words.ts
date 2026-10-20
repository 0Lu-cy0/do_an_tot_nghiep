/**
 * Word list loader for game-server
 * Loads words.txt and words-common.txt into memory Sets for fast lookup
 */

import { readFileSync } from 'fs';
import { join } from 'path';

let fullWordSet: Set<string> | null = null;
let commonWordSet: Set<string> | null = null;

function loadFile(filename: string): Set<string> {
  const filePath = join(import.meta.dir, '..', 'data', filename);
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
 */
export function isValidWord(word: string): boolean {
  return getFullWordSet().has(word.toLowerCase());
}

/**
 * Find words that start with a specific letter
 * Used for hint generation and bot word selection
 */
export function findWordsStartingWith(letter: string, useCommon: boolean = false): string[] {
  const wordSet = useCommon ? getCommonWordSet() : getFullWordSet();
  const results: string[] = [];
  const lowerLetter = letter.toLowerCase();

  for (const word of wordSet) {
    if (word.startsWith(lowerLetter)) {
      results.push(word);
    }
  }

  return results;
}

/**
 * Preload both word sets into memory at startup
 */
export function preloadWords(): void {
  getFullWordSet();
  getCommonWordSet();
}
