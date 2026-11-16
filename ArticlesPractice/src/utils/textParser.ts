import type { Word, WordType } from '../types';

/**
 * Parse a sentence string into an array of Word objects.
 *
 * Ported from TypeWords' parseSentence() in article.ts.
 * Handles: currency+numbers, decimals/percentages, abbreviations (U.S., e.g.),
 * contractions (it's, we'll, mother-in-law), and punctuation symbols.
 *
 * FE-07: word matching uses Unicode property escapes (\p{L}/\p{M}) instead of
 * ASCII-only [A-Za-z], so accented letters (café, naïve) and Vietnamese words
 * (Xin chào) stay single `word` tokens instead of being split into symbols
 * that get auto-skipped.
 *
 * FE-17: word ids are deterministic — derived from the token position
 * (optionally prefixed per segment) instead of a module-global counter that
 * changed on every re-parse and churned React keys.
 */
export interface ParseTextOptions {
  /**
   * PM-01 (công tắc "Gõ cả dấu câu"): khi bật, dấu câu câu cú ở cuối từ
   * được gộp vào token của từ đứng trước để người học phải gõ đủ.
   * Mặc định tắt = hành vi cũ (dấu câu là token symbol bị auto-skip).
   */
  punctuationMode?: boolean;
}

/**
 * Dấu câu câu cú được gộp khi bật chế độ gõ dấu câu: , . ? ! : ; và
 * ngoặc kép đóng. Ngoặc kép chỉ gộp khi dính liền cuối từ (đúng vị trí
 * của ngoặc đóng); ngoặc mở đứng sau khoảng trắng vẫn là symbol riêng
 * và tiếp tục được auto-skip ở cả hai chế độ — quyết định PM-01.
 * Export để extractWordErrors (TT-02) bóc đúng cùng một tập ký tự khi
 * làm khoá lỗi — một nguồn sự thật duy nhất cho "dấu câu gộp".
 */
export const SENTENCE_PUNCTUATION = new Set([',', '.', '?', '!', ':', ';', '"']);

type RawToken = { word: string; start: number; end: number; type: WordType };

/**
 * Gộp các token symbol thuộc SENTENCE_PUNCTUATION vào token `word` đứng
 * ngay trước khi chúng dính liền (start === end của từ trước, tức không
 * có khoảng trắng ở giữa). Nhiều dấu liên tiếp ("...", '."') gộp lần
 * lượt vì end của từ được kéo dài sau mỗi lần gộp. Token number và các
 * symbol còn lại ($, %, ngoặc đơn...) không bao giờ bị gộp.
 */
function mergeSentencePunctuation(tokens: RawToken[]): RawToken[] {
  const merged: RawToken[] = [];
  for (const t of tokens) {
    const prev = merged[merged.length - 1];
    if (
      t.type === 'symbol'
      && SENTENCE_PUNCTUATION.has(t.word)
      && prev
      && prev.type === 'word'
      && t.start === prev.end
    ) {
      prev.word += t.word;
      prev.end = t.end;
    } else {
      merged.push({ ...t });
    }
  }
  return merged;
}

export function parseText(sentence: string, idPrefix = 'text', options: ParseTextOptions = {}): Word[] {
  // NFC (đợt vá gập dấu 2026-11-16): chuẩn hoá về dạng dựng sẵn để
  // một ký tự có dấu LUÔN là một đơn vị mã duy nhất ("é" = U+00E9).
  // Văn bản nguồn dạng NFD ("e" + dấu kết hợp) sẽ cho token dài hơn
  // số phím người học gõ — engine đếm theo vị trí ký tự nên từ không
  // bao giờ chốt được dù phép chấm đã gập dấu. Mặt chữ hiển thị
  // không đổi (NFC/NFD đồng dạng trực quan).
  sentence = sentence.normalize('NFC');
  // Normalize smart quotes to straight quotes
  sentence = sentence
    .replace(/[‘’‚‛]/g, "'")
    .replace(/[“”„‟]/g, '"');

  const len = sentence.length;
  const tokens: RawToken[] = [];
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

    // 3) Dotted abbreviations (U.S., U.S.A., e.g., i.e., Ph.D.) — Unicode letters
    m = rest.match(/^[\p{L}]+(?:\.[\p{L}]+)+\.?/u);
    if (m) {
      tokens.push({ word: m[0], start: i, end: i + m[0].length, type: 'word' });
      i += m[0].length;
      continue;
    }

    // 4) Word (letters incl. accents/combining marks + digits,
    //    with apostrophes/hyphens: it's, o'clock, mother-in-law, café, chào)
    m = rest.match(/^[\p{L}\p{M}0-9]+(?:['\-][\p{L}\p{M}0-9]+)*/u);
    if (m) {
      tokens.push({ word: m[0], start: i, end: i + m[0].length, type: 'word' });
      i += m[0].length;
      continue;
    }

    // 5) Symbol — a single character (code-point aware so surrogate pairs
    //    such as emoji are not split in half) that is not a letter/number/space
    const cp = sentence.codePointAt(i);
    const fullChar = cp !== undefined ? String.fromCodePoint(cp) : ch;
    if (/[^\p{L}\p{M}\p{N}\s]/u.test(fullChar)) {
      tokens.push({ word: fullChar, start: i, end: i + fullChar.length, type: 'symbol' });
      i += fullChar.length;
      continue;
    }

    // 6) Fallback: treat current character (code point) as symbol
    tokens.push({ word: fullChar, start: i, end: i + fullChar.length, type: 'symbol' });
    i += fullChar.length;
  }

  // PM-01: gộp dấu câu câu cú vào từ đứng trước TRƯỚC khi tính
  // nextSpace, để khoảng trắng sau cụm "từ + dấu câu" thuộc về token đã
  // gộp (từ "exits," có nextSpace = true như một từ bình thường).
  const finalTokens = options.punctuationMode ? mergeSentencePunctuation(tokens) : tokens;

  // Calculate nextSpace: check if there's whitespace between current token's end and next token's start
  const result: Word[] = finalTokens.map((t, idx) => {
    const next = finalTokens[idx + 1];
    const between = next ? sentence.slice(t.end, next.start) : sentence.slice(t.end);
    const nextSpace = /\s/.test(between);

    return {
      id: `w-${idPrefix}-${idx}`,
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
 * @deprecated IDs are now deterministic (see parseText); kept as a no-op so
 * existing imports/tests do not break.
 */
export function resetIdCounter(): void {
  // No global counter anymore — nothing to reset.
}
