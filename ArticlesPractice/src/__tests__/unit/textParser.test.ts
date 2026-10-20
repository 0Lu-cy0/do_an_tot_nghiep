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
});
