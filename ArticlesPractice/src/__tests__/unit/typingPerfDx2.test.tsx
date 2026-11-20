// @vitest-environment jsdom
/**
 * ĐX-2 (rà soát gõ đoạn văn 2026-11-20) — khoá các tối ưu hiệu năng
 * mỗi phím gõ ở trang Practice:
 *
 *  1. TypingWord có React.memo THẬT: component cha render lại với
 *     props y hệt (cùng object word) thì thân TypingWord KHÔNG chạy
 *     lại. Đo bằng getter đếm số lần đọc `word.input` — thân
 *     component đọc trường này ở mọi lần render (mảng deps của
 *     useMemo + isCompleted), memo bỏ qua thì số lần đọc đứng yên.
 *  2. TypingArea: các block câu không phải câu hiện tại KHÔNG render
 *     lại khi TypingArea render lại (đổi allowHoverTip) hay khi câu
 *     hiện tại tiến thêm một từ (segments mới theo đúng cách engine
 *     sao chép theo đường đi). Đo bằng getter đếm số lần đọc
 *     `segment.words` — thân block câu đọc trường này ở mọi lần
 *     render (map qua các ô từ).
 *  3. Engine: listener keydown chỉ đăng ký ĐÚNG MỘT lần dù nơi gọi
 *     truyền callback âm thanh/onSegmentChange mới mỗi render (arrow
 *     nội tuyến ở trang Practice), và lời gọi luôn tới callback MỚI
 *     NHẤT (ref trung gian). Kèm: engine phơi correctCount/
 *     wrongCount khớp bộ đếm chốt điểm sau khi gõ thật.
 */
import { describe, it, expect, vi, beforeEach, afterEach, type MockInstance } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// jsdom không cài scrollIntoView — TypingArea gọi nó cho từ active.
(window.HTMLElement.prototype as unknown as { scrollIntoView: () => void }).scrollIntoView = () => {};

import TypingArea from '../../components/TypingArea';
import TypingWord from '../../components/TypingWord';
import { useTypingEngine } from '../../hooks/useTypingEngine';
import type { Segment, Word } from '../../types';

let container: HTMLDivElement;
let root: Root;

function mount(node: React.ReactElement) {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => {
    root.render(node);
  });
}

function rerender(node: React.ReactElement) {
  act(() => {
    root.render(node);
  });
}

function unmount() {
  act(() => {
    root.unmount();
  });
  container.remove();
}

function makeWord(id: string, text: string, input: string): Word {
  return {
    id,
    raw: text,
    word: text,
    type: 'word',
    input,
    status: 'pending',
    nextSpace: true,
  };
}

/** Bọc một Word bằng getter đếm số lần đọc trường `input`. */
function countingWord(id: string, text: string, input: string) {
  const word = makeWord(id, text, input);
  let reads = 0;
  Object.defineProperty(word, 'input', {
    configurable: true,
    enumerable: true,
    get: () => {
      reads += 1;
      return input;
    },
  });
  return { word, reads: () => reads };
}

/** Bọc một Segment bằng getter đếm số lần đọc trường `words`. */
function countingSegment(id: string, text: string, words: Word[]) {
  const segment: Segment = {
    id,
    startTime: 0,
    endTime: 5,
    text,
    translation: '',
    words,
  };
  let reads = 0;
  Object.defineProperty(segment, 'words', {
    configurable: true,
    enumerable: true,
    get: () => {
      reads += 1;
      return words;
    },
  });
  return { segment, reads: () => reads };
}

describe('ĐX-2 — TypingWord memo', () => {
  afterEach(() => unmount());

  it('cha render lại với props y hệt thì thân TypingWord không chạy lại; đổi input thì chạy và cập nhật DOM', () => {
    const probe = countingWord('w1', 'hello', 'he');
    const node = (tick: number) =>
      createElement(
        'div',
        null,
        createElement('span', { key: 'tick' }, tick),
        createElement(TypingWord, {
          key: 'tw',
          word: probe.word,
          isActive: false,
          isDictation: false,
        })
      );

    mount(node(0));
    const baseline = probe.reads();
    expect(baseline).toBeGreaterThan(0);

    // Cha render lại (tick đổi) nhưng props của TypingWord giữ nguyên
    // từng identity — memo phải bỏ qua, số lần đọc input đứng yên.
    rerender(node(1));
    rerender(node(2));
    expect(probe.reads()).toBe(baseline);

    // Đổi input thật (object word mới): component chạy lại và DOM đổi.
    const probe2 = countingWord('w1', 'hello', 'hel');
    rerender(
      createElement(
        'div',
        null,
        createElement('span', { key: 'tick' }, 3),
        createElement(TypingWord, {
          key: 'tw',
          word: probe2.word,
          isActive: false,
          isDictation: false,
        })
      )
    );
    expect(probe2.reads()).toBeGreaterThan(0);
    expect(container.textContent).toContain('hel');
  });
});

describe('ĐX-2 — TypingArea memo hoá theo câu', () => {
  afterEach(() => unmount());

  it('block câu ngoài câu hiện tại không render lại khi TypingArea render lại hay câu hiện tại tiến từ', () => {
    const seg0Words = [makeWord('a1', 'Alpha', ''), makeWord('a2', 'beta', '')];
    const seg0 = countingSegment('seg-0', 'Alpha beta', seg0Words);
    const seg1 = countingSegment('seg-1', 'Gamma delta', [
      makeWord('b1', 'Gamma', ''),
      makeWord('b2', 'delta', ''),
    ]);
    const seg2 = countingSegment('seg-2', 'Epsilon zeta', [
      makeWord('c1', 'Epsilon', ''),
      makeWord('c2', 'zeta', ''),
    ]);
    const onWordClick = vi.fn();
    const baseProps = {
      segmentIndex: 0,
      wordIndex: 0,
      charIndex: 0,
      isSpace: false,
      isEnd: false,
      mode: 'follow' as const,
      showTranslation: false,
      onWordClick,
    };
    const node = (segments: Segment[], allowHoverTip: boolean, wordIndex = 0) =>
      createElement(TypingArea, { ...baseProps, segments, allowHoverTip, wordIndex });

    mount(node([seg0.segment, seg1.segment, seg2.segment], false));
    const seg1Baseline = seg1.reads();
    const seg2Baseline = seg2.reads();
    expect(seg1Baseline).toBeGreaterThan(0);
    expect(seg2Baseline).toBeGreaterThan(0);

    // TypingArea render lại vì lý do ngoài luồng gõ (allowHoverTip đổi
    // class ở div gốc, KHÔNG đi vào props của block câu): cả hai block
    // câu sắp tới phải được memo bỏ qua.
    rerender(node([seg0.segment, seg1.segment, seg2.segment], true));
    expect(seg1.reads()).toBe(seg1Baseline);
    expect(seg2.reads()).toBe(seg2Baseline);

    // Câu hiện tại tiến thêm một từ: engine tạo segments MỚI với câu
    // hiện tại là object mới, các câu khác giữ nguyên identity. Hai
    // block câu sắp tới vẫn phải đứng yên.
    const seg0Next = countingSegment('seg-0', 'Alpha beta', [
      makeWord('a1', 'Alpha', 'Alpha'),
      makeWord('a2', 'beta', ''),
    ]);
    rerender(node([seg0Next.segment, seg1.segment, seg2.segment], true, 1));
    expect(seg1.reads()).toBe(seg1Baseline);
    expect(seg2.reads()).toBe(seg2Baseline);
  });
});

describe('ĐX-2 — engine: listener keydown đăng ký một lần + callback mới nhất + bộ đếm phơi ra', () => {
  type Engine = ReturnType<typeof useTypingEngine>;
  let engine: Engine;
  // Kiểu spy ghi tường minh theo chữ ký add/removeEventListener của
  // window: ReturnType<typeof vi.spyOn> suy ra MockInstance tổng
  // quát không khớp chữ ký nạp chồng của window (lỗi TS2322 khi
  // build tsc -b — vitest chạy được vì nó không kiểm tra kiểu).
  let addSpy: MockInstance<
    (type: string, listener: EventListenerOrEventListenerObject, options?: boolean | AddEventListenerOptions) => void
  >;
  let removeSpy: MockInstance<
    (type: string, listener: EventListenerOrEventListenerObject, options?: boolean | EventListenerOptions) => void
  >;

  const TEXTS = ['Alpha beta', 'Gamma delta'];

  function makeSegments(): Segment[] {
    return TEXTS.map((text, i) => ({
      id: `seg-${i}`,
      startTime: i * 10,
      endTime: i * 10 + 8,
      text,
      translation: '',
      words: [],
    }));
  }

  function press(key: string) {
    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
    });
  }

  beforeEach(() => {
    addSpy = vi.spyOn(window, 'addEventListener');
    removeSpy = vi.spyOn(window, 'removeEventListener');
  });

  afterEach(() => {
    unmount();
    addSpy.mockRestore();
    removeSpy.mockRestore();
  });

  it('render lại nhiều lần với callback mới vẫn một listener; phím đúng gọi callback bản mới nhất; bộ đếm khớp', () => {
    const segments = makeSegments();
    const calls: number[] = [];
    // Harness cố ý tạo options MỚI (arrow nội tuyến mới) ở mỗi render —
    // đúng cách trang Practice truyền callback âm thanh xuống engine.
    function Harness({ version }: { version: number }) {
      engine = useTypingEngine({
        segments,
        articleId: 'dx2-listener-test',
        onCorrectKey: () => {
          calls.push(version);
        },
        onWrongKey: vi.fn(),
        onNeutralKey: vi.fn(),
        onSegmentChange: vi.fn(),
      });
      return null;
    }

    mount(createElement(Harness, { version: 1 }));
    rerender(createElement(Harness, { version: 2 }));
    rerender(createElement(Harness, { version: 3 }));

    const keydownAdds = () =>
      addSpy.mock.calls.filter((c: unknown[]) => c[0] === 'keydown').length;
    const keydownRemoves = () =>
      removeSpy.mock.calls.filter((c: unknown[]) => c[0] === 'keydown').length;

    expect(keydownAdds()).toBe(1);
    expect(keydownRemoves()).toBe(0);

    // Gõ đúng một ký tự: tiếng phím phải phát qua callback của bản
    // render MỚI NHẤT (version 3), không phải bản đầu (ref trung gian
    // luôn trỏ bản mới).
    press('A');
    expect(calls).toEqual([3]);

    // Gõ trọn từ "Alpha" + Space chốt từ → bộ đếm phơi ra khớp 1 đúng.
    for (const ch of 'lpha') press(ch);
    press(' ');
    expect(engine.correctCount).toBe(1);
    expect(engine.wrongCount).toBe(0);

    // Gõ sai trọn từ "beta" (gõ 'x' thay 'b' rồi gõ hết độ dài từ) →
    // chốt sai: bộ đếm khớp 1 đúng / 1 sai, từ vào wrongWordsSet.
    for (const ch of 'xeta') press(ch);
    expect(engine.correctCount).toBe(1);
    expect(engine.wrongCount).toBe(1);
    expect(Array.from(engine.wrongWordsSet)).toEqual(['beta']);

    // Listener vẫn là đúng một bản duy nhất sau suốt phiên gõ.
    expect(keydownAdds()).toBe(1);
    expect(keydownRemoves()).toBe(0);
  });
});
