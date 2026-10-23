import { describe, it, expect, beforeEach } from 'vitest';
import { parseText, shouldAutoSkip, resetIdCounter } from '../../utils/textParser';

describe('textParser', () => {
  beforeEach(() => {
    resetIdCounter();
  });

  it('should parse simple sentences into words', () => {
    const sentence = 'Hello world';
    const words = parseText(sentence);

    expect(words).toHaveLength(2);
    expect(words[0].word).toBe('Hello');
    expect(words[0].type).toBe('word');
    expect(words[0].nextSpace).toBe(true);

    expect(words[1].word).toBe('world');
    expect(words[1].type).toBe('word');
    expect(words[1].nextSpace).toBe(false);
  });

  it('should handle currency and decimals', () => {
    const sentence = 'It costs $10.50 today.';
    const words = parseText(sentence);

    expect(words.find(w => w.word === '$10.50')).toBeDefined();
    const costWord = words.find(w => w.word === '$10.50')!;
    expect(costWord.type).toBe('number');
  });

  it('should handle dotted abbreviations', () => {
    const sentence = 'I live in the U.S.A.';
    const words = parseText(sentence);

    const usaWord = words.find(w => w.word === 'U.S.A.');
    expect(usaWord).toBeDefined();
    expect(usaWord!.type).toBe('word');
  });

  it('should correctly determine auto-skip for symbols and numbers', () => {
    const words = parseText('Hello 123 !');
    expect(words).toHaveLength(3);

    expect(shouldAutoSkip(words[0])).toBe(false); // Hello (word)
    expect(shouldAutoSkip(words[1])).toBe(true);  // 123 (number)
    expect(shouldAutoSkip(words[2])).toBe(true);  // ! (symbol)
  });

  // FE-07: Unicode words must stay single `word` tokens, not be split into
  // auto-skipped symbols.
  it('should keep accented words as single words (café, naïve, résumé)', () => {
    const words = parseText('Café naïve résumé');
    expect(words.map(w => w.word)).toEqual(['Café', 'naïve', 'résumé']);
    expect(words.every(w => w.type === 'word')).toBe(true);
    expect(words.some(w => shouldAutoSkip(w))).toBe(false);
  });

  it('should parse Vietnamese sentences into words', () => {
    const words = parseText('Xin chào thế giới');
    expect(words.map(w => w.word)).toEqual(['Xin', 'chào', 'thế', 'giới']);
    expect(words.every(w => w.type === 'word')).toBe(true);
    expect(words.some(w => shouldAutoSkip(w))).toBe(false);
  });

  it('should handle apostrophes in accented/French words', () => {
    const words = parseText("l'amour");
    expect(words).toHaveLength(1);
    expect(words[0].word).toBe("l'amour");
    expect(words[0].type).toBe('word');
  });

  // FE-17: ids are deterministic across re-parses (stable React keys)
  it('should generate deterministic ids', () => {
    const a = parseText('Hello world');
    const b = parseText('Hello world');
    expect(a.map(w => w.id)).toEqual(b.map(w => w.id));

    const withPrefix = parseText('Hello world', 'seg-1');
    expect(withPrefix[0].id).toBe('w-seg-1-0');
    expect(withPrefix[1].id).toBe('w-seg-1-1');
  });
});

// PM-01: chế độ "Gõ cả dấu câu" (punctuationMode) — dấu câu câu cú ở
// cuối từ được gộp vào token của từ đứng trước; mặc định tắt giữ
// nguyên hành vi auto-skip cũ.
describe('textParser — punctuationMode (PM-01)', () => {
  const SENTENCE = 'He exits, then returns home.';

  it('mặc định (không truyền options): dấu phẩy vẫn là token symbol riêng, bị auto-skip', () => {
    const words = parseText(SENTENCE);
    expect(words.map(w => w.word)).toEqual(['He', 'exits', ',', 'then', 'returns', 'home', '.']);
    const comma = words.find(w => w.word === ',')!;
    expect(comma.type).toBe('symbol');
    expect(shouldAutoSkip(comma)).toBe(true);
  });

  it('bật: dấu phẩy và dấu chấm cuối câu gộp vào từ đứng trước', () => {
    const words = parseText(SENTENCE, 'text', { punctuationMode: true });
    expect(words.map(w => w.word)).toEqual(['He', 'exits,', 'then', 'returns', 'home.']);
    expect(words.every(w => w.type === 'word')).toBe(true);
    expect(words.some(w => shouldAutoSkip(w))).toBe(false);
    // nextSpace tính trên token đã gộp: "exits," vẫn chờ Space như từ thường
    expect(words[1].nextSpace).toBe(true);
    expect(words[4].nextSpace).toBe(false);
  });

  it('bật: gộp đủ bộ dấu câu câu cú , . ? ! : ;', () => {
    const words = parseText('Note: bring pens; really? Yes! Done.', 'text', { punctuationMode: true });
    expect(words.map(w => w.word)).toEqual(['Note:', 'bring', 'pens;', 'really?', 'Yes!', 'Done.']);
  });

  it('bật: ngoặc kép ĐÓNG gộp vào từ, ngoặc kép MỞ vẫn là symbol auto-skip', () => {
    const words = parseText('He said "hi" loudly.', 'text', { punctuationMode: true });
    expect(words.map(w => w.word)).toEqual(['He', 'said', '"', 'hi"', 'loudly.']);
    const openQuote = words.find(w => w.word === '"')!;
    expect(openQuote.type).toBe('symbol');
    expect(shouldAutoSkip(openQuote)).toBe(true);
    expect(words.find(w => w.word === 'hi"')!.type).toBe('word');
  });

  it('bật: nhiều dấu liên tiếp gộp hết ("..." và \'."\')', () => {
    const dots = parseText('Wait...', 'text', { punctuationMode: true });
    expect(dots.map(w => w.word)).toEqual(['Wait...']);

    const quoted = parseText('He left."', 'text', { punctuationMode: true });
    expect(quoted.map(w => w.word)).toEqual(['He', 'left."']);
  });

  it('cả hai chế độ: số và ký hiệu thuần KHÔNG bị gộp, giữ auto-skip', () => {
    for (const punctuationMode of [false, true]) {
      const words = parseText('He has 1,000 points and $5 today.', 'text', { punctuationMode });
      const thousand = words.find(w => w.word === '1,000')!;
      expect(thousand.type).toBe('number');
      expect(shouldAutoSkip(thousand)).toBe(true);
      const money = words.find(w => w.word === '$5')!;
      expect(money.type).toBe('number');
      expect(shouldAutoSkip(money)).toBe(true);
    }
  });

  it('bật: viết tắt có dấu chấm bên trong (U.S.) vẫn là một token như cũ', () => {
    const words = parseText('I live in the U.S.', 'text', { punctuationMode: true });
    const usa = words.find(w => w.word === 'U.S.');
    expect(usa).toBeDefined();
    expect(usa!.type).toBe('word');
  });

  it('bật: dấu câu không dính liền từ (đứng sau khoảng trắng) không bị gộp', () => {
    const words = parseText('Hello , world', 'text', { punctuationMode: true });
    expect(words.map(w => w.word)).toEqual(['Hello', ',', 'world']);
    expect(words[1].type).toBe('symbol');
  });
});
