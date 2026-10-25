// @vitest-environment jsdom
/**
 * Test tái hiện báo lỗi của user (2026-10-25): ký tự CHỮ cuối cùng của
 * từ cuối câu không được chấm — gõ chữ nào vào vị trí đó cũng được
 * tính đúng và câu hoàn thành ngay. Ví dụ từ "fruit" cuối câu
 * "the air smells like fresh bread and fruit.": gõ đúng f-r-u-i rồi
 * gõ SAI ký tự cuối (thay vì 't') vẫn không bị báo sai.
 *
 * Các khẳng định dưới đây mô tả hành vi ĐÚNG phải có: ký tự cuối của
 * từ cuối câu phải được chấm như mọi ký tự khác.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { useTypingEngine } from '../../hooks/useTypingEngine';
import type { Segment, Stats } from '../../types';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

type Engine = ReturnType<typeof useTypingEngine>;

const SENT_A = 'the air smells like fresh bread and fruit.';
const SENT_B = 'First, I go to the fruit section.';

let container: HTMLDivElement;
let root: Root;
let engine: Engine;
let completedStats: Stats | null;
let onWrongKey: ReturnType<typeof vi.fn>;
let onCorrectKey: ReturnType<typeof vi.fn>;
let articleSeq = 0;

function makeSegments(texts: string[]): Segment[] {
  return texts.map((text, i) => ({
    id: `seg-${i}`,
    startTime: i * 10,
    endTime: i * 10 + 8,
    text,
    translation: '',
    words: [],
  }));
}

function mountEngine(texts: string[], opts: { punctuationMode?: boolean } = {}) {
  completedStats = null;
  onWrongKey = vi.fn();
  onCorrectKey = vi.fn();
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  const segments = makeSegments(texts);
  const articleId = `lastchar-test-${++articleSeq}`;
  function Harness() {
    engine = useTypingEngine({
      segments,
      articleId,
      punctuationMode: opts.punctuationMode ?? false,
      onComplete: (s: Stats) => { completedStats = s; },
      onSegmentChange: vi.fn(),
      onCorrectKey,
      onWrongKey,
    });
    return null;
  }
  act(() => {
    root.render(createElement(Harness));
  });
}

function unmountEngine() {
  act(() => {
    root.unmount();
  });
  container.remove();
}

function press(key: string) {
  act(() => {
    window.dispatchEvent(new KeyboardEvent('keydown', { key }));
  });
}

function typeText(text: string) {
  for (const ch of text) press(ch);
}

/** Gõ toàn bộ câu A trừ ký tự cuối của từ cuối ("fruit" thiếu 't'). */
function typeSentenceAUpToLastChar() {
  typeText('the'); press(' ');
  typeText('air'); press(' ');
  typeText('smells'); press(' ');
  typeText('like'); press(' ');
  typeText('fresh'); press(' ');
  typeText('bread'); press(' ');
  typeText('and'); press(' ');
  typeText('frui');
}

function wordAt(si: number, wi: number) {
  return engine.segments[si].words[wi];
}

/** Tìm token theo nội dung trong một segment. */
function findWord(si: number, text: string) {
  return engine.segments[si].words.find(w => w.word === text);
}

beforeEach(() => {
  localStorage.clear();
});

afterEach(() => {
  unmountEngine();
  localStorage.clear();
});

describe('Ký tự cuối của từ cuối câu — chế độ TẮT dấu câu (mặc định)', () => {
  it('gõ SAI ký tự cuối của "fruit" → từ phải bị chấm SAI và có tín hiệu phím sai', () => {
    mountEngine([SENT_A, SENT_B]);

    typeSentenceAUpToLastChar();
    expect(engine.currentWord?.word).toBe('fruit');
    expect(engine.charIndex).toBe(4);

    onWrongKey.mockClear();
    press('x'); // sai: ký tự đúng phải là 't'

    const fruit = findWord(0, 'fruit');
    expect(fruit?.status).toBe('wrong');
    expect(fruit?.input).toBe('fruix');
    expect(onWrongKey).toHaveBeenCalled();
    expect(engine.wrongWordsSet.has('fruit')).toBe(true);
  });

  it('đối chứng: gõ ĐÚNG ký tự cuối của "fruit" → từ chấm đúng', () => {
    mountEngine([SENT_A, SENT_B]);

    typeSentenceAUpToLastChar();
    press('t');

    const fruit = findWord(0, 'fruit');
    expect(fruit?.status).toBe('correct');
    expect(engine.wrongWordsSet.has('fruit')).toBe(false);
  });

  it('gõ SAI ký tự cuối của từ cuối BÀI → thống kê cuối bài phải ghi 1 từ sai', () => {
    mountEngine([SENT_A]);

    typeSentenceAUpToLastChar();
    press('x'); // sai ký tự cuối của từ cuối cùng trong bài

    expect(engine.isEnd).toBe(true);
    expect(completedStats).not.toBeNull();
    expect(completedStats!.wrongWords).toBe(1);
    expect(completedStats!.correctWords).toBe(7); // the air smells like fresh bread and
    expect(completedStats!.accuracy).toBeLessThan(100);
  });

  it('từ MỘT ký tự ở cuối câu: gõ sai ký tự duy nhất → từ chấm sai', () => {
    mountEngine(['I am a.']);

    typeText('I'); press(' ');
    typeText('am'); press(' ');
    press('x'); // từ "a": gõ 'x' thay vì 'a'

    const a = findWord(0, 'a');
    expect(a?.status).toBe('wrong');
    expect(engine.isEnd).toBe(true);
    expect(completedStats!.wrongWords).toBe(1);
  });
});

describe('Ký tự cuối của từ cuối câu — chế độ BẬT dấu câu', () => {
  it('gõ SAI ký tự chữ cuối của token "fruit." (vị trí của t) rồi gõ đúng "." → từ phải chấm SAI', () => {
    mountEngine([SENT_A], { punctuationMode: true });

    typeText('the'); press(' ');
    typeText('air'); press(' ');
    typeText('smells'); press(' ');
    typeText('like'); press(' ');
    typeText('fresh'); press(' ');
    typeText('bread'); press(' ');
    typeText('and'); press(' ');
    typeText('frui');

    expect(engine.currentWord?.word).toBe('fruit.');
    press('x'); // sai ở vị trí 't'
    press('.'); // đúng dấu câu cuối

    const fruit = findWord(0, 'fruit.');
    expect(fruit?.status).toBe('wrong');
    expect(completedStats!.wrongWords).toBe(1);
  });
});
