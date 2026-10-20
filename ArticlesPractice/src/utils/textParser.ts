import type { Word, WordType } from '../types';

let idCounter = 0;

/**
 * Parse a sentence string into an array of Word objects.
 *
 * Ported from TypeWords' parseSentence() in article.ts.
 * Handles: currency+numbers, decimals/percentages, abbreviations (U.S., e.g.),
 * contractions (it's, we'll, mother-in-law), and punctuation symbols.
 */
export function parseText(sentence: string): Word[] {
  // Normalize smart quotes to straight quotes
  sentence = sentence
    .replace(/[\u2018\u2019\u201A\u201B]/g, "'")
    .replace(/[\u201C\u201D\u201E\u201F]/g, '"');

  const len = sentence.length;
  const tokens: Array<{ word: string; start: number; end: number; type: WordType }> = [];
  let i = 0;

  while (i < len) {
    const ch = sentence[i];

    // Skip whitespace
    if (/\s/.test(ch)) {
      i++;
      continue;
    }

    const rest = sentence.slice(i);
    let m: RegExpMatchArray | null;

    // 1) Currency + number ($1,000.50, ¥200, €100.5)
    m = rest.match(/^[$¥€£]\d{1,3}(?:,\d{3})*(?:\.\d+)?%?/);
    if (m) {
      tokens.push({ word: m[0], start: i, end: i + m[0].length, type: 'number' });
      i += m[0].length;
      continue;
    }

    // 2) Number/decimal/percentage (100%, 3.14, 1,000.00)
    m = rest.match(/^\d{1,3}(?:,\d{3})*(?:\.\d+)?%?/);
    if (m) {
      tokens.push({ word: m[0], start: i, end: i + m[0].length, type: 'number' });
      i += m[0].length;
      continue;
    }

    // 3) Dotted abbreviations (U.S., U.S.A., e.g., i.e., Ph.D.)
    m = rest.match(/^[A-Za-z]+(?:\.[A-Za-z]+)+\.?/);
    if (m) {
      tokens.push({ word: m[0], start: i, end: i + m[0].length, type: 'word' });
      i += m[0].length;
      continue;
    }

    // 4) Word (with apostrophes/hyphens: it's, o'clock, mother-in-law)
    m = rest.match(/^[A-Za-z0-9]+(?:['\-][A-Za-z0-9]+)*/);
    if (m) {
      tokens.push({ word: m[0], start: i, end: i + m[0].length, type: 'word' });
      i += m[0].length;
      continue;
    }

    // 5) Symbol — single non-word non-space character
    if (/[^\w\s]/.test(ch)) {
      tokens.push({ word: ch, start: i, end: i + 1, type: 'symbol' });
      i += 1;
      continue;
    }

    // 6) Fallback: treat current character as symbol
    tokens.push({ word: ch, start: i, end: i + 1, type: 'symbol' });
    i += 1;
  }

  // Calculate nextSpace: check if there's whitespace between current token's end and next token's start
  const result: Word[] = tokens.map((t, idx) => {
    const next = tokens[idx + 1];
    const between = next ? sentence.slice(t.end, next.start) : sentence.slice(t.end);
    const nextSpace = /\s/.test(between);

    idCounter++;
    return {
      id: `w-${idCounter}`,
      raw: t.word,
      word: t.word,
      type: t.type,
      input: '',
      status: 'pending' as const,
      nextSpace,
    };
  });

  return result;
}

/**
 * Check if a word should be auto-skipped (symbols and numbers).
 */
export function shouldAutoSkip(word: Word): boolean {
  return word.type === 'symbol' || word.type === 'number';
}

/**
 * Reset the ID counter (useful for testing).
 */
export function resetIdCounter(): void {
  idCounter = 0;
}
