// @vitest-environment jsdom
/**
 * Test khoá cho jumpToSegment của useTypingEngine (nợ kỹ thuật từ Đợt 3).
 *
 * P1-5 (Đợt 3) làm thật đồng bộ seek ↔ vị trí gõ nhưng không có test tự
 * động — các ca biên chỉ được kiểm chứng bằng đọc code. File này khoá lại
 * đúng các ca đó bằng cách render hook thật trong jsdom (môi trường jsdom
 * CHỈ áp cho file này qua docblock ở dòng 1; toàn bộ test còn lại vẫn
 * chạy node env như cũ) và gõ phím thật qua sự kiện keydown trên window:
 *
 *  1. Nhảy tới chính câu hiện tại (và nhảy ra ngoài phạm vi) là no-op.
 *  2. Nhảy TIẾN khi đang chờ Space: từ vừa gõ xong GIỮ điểm; các từ/câu
 *     bị bỏ qua thành 'skipped' và KHÔNG tính vào thống kê cuối buổi.
 *  3. Nhảy LÙI: xoá sạch từ câu đích trở đi; gõ lại từ đầu thì điểm chỉ
 *     tính đúng một lần (không nhân đôi phần đã gõ trước lần nhảy).
 *  4. Nhảy TIẾN giữa từ đang gõ dở: từ dở thành 'skipped', không tính điểm.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { useTypingEngine } from '../../hooks/useTypingEngine';
import type { Segment, Stats } from '../../types';

// React 18 yêu cầu cờ này để act() hoạt động ngoài react-dom/test-utils.
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

type Engine = ReturnType<typeof useTypingEngine>;

// 4 câu × 2 từ gõ được — đủ ngắn để gõ trọn bài trong test, đủ dài để
// nhảy tiến/lùi qua nhiều câu.
const TEXTS = ['Alpha beta', 'Gamma delta', 'Epsilon zeta', 'Eta theta'];
const ALL_WORDS: Array<[string, string]> = [
  ['Alpha', 'beta'],
  ['Gamma', 'delta'],
  ['Epsilon', 'zeta'],
  ['Eta', 'theta'],
];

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

let container: HTMLDivElement;
let root: Root;
let engine: Engine;
let onComplete: ReturnType<typeof vi.fn>;
let articleSeq = 0;

function mountEngine() {
  onComplete = vi.fn();
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  const segments = makeSegments();
  const articleId = `jump-test-${++articleSeq}`;
  function Harness() {
    engine = useTypingEngine({
      segments,
      articleId,
      onComplete,
      onSegmentChange: vi.fn(),
      onCorrectKey: vi.fn(),
      onWrongKey: vi.fn(),
    });
    return null;
  }
  act(() => {
    root.render(createElement(Harness));
  });
}

function press(key: string) {
  act(() => {
    window.dispatchEvent(new KeyboardEvent('keydown', { key }));
  });
}

function typeText(text: string) {
  for (const ch of text) press(ch);
}

/** Gõ một từ rồi bấm Space (chỉ dùng cho từ có nextSpace = true). */
function typeWordAndSpace(word: string) {
  typeText(word);
  press(' ');
}

/** Gõ trọn một câu 2 từ (từ cuối câu không cần Space — engine tự qua câu). */
function typeSentence([first, second]: [string, string]) {
  typeWordAndSpace(first);
  typeText(second);
}

function jump(targetIdx: number) {
  act(() => {
    engine.jumpToSegment(targetIdx);
  });
}

function lastStats(): Stats {
  expect(onComplete).toHaveBeenCalledTimes(1);
  return onComplete.mock.calls[0][0] as Stats;
}

beforeEach(() => {
  localStorage.clear();
  mountEngine();
});

afterEach(() => {
  act(() => {
    root.unmount();
  });
  container.remove();
  localStorage.clear();
});

describe('useTypingEngine.jumpToSegment', () => {
  it('nhảy tới câu hiện tại hoặc ra ngoài phạm vi là no-op', () => {
    typeText('Al');
    expect(engine.segmentIndex).toBe(0);
    expect(engine.charIndex).toBe(2);
    expect(engine.segments[0].words[0].input).toBe('Al');
    expect(engine.segments[0].words[0].status).toBe('pending');

    jump(0);
    jump(99);
    jump(-1);

    // Trạng thái không đổi một chút nào sau cả ba lần nhảy vô hiệu.
    expect(engine.segmentIndex).toBe(0);
    expect(engine.wordIndex).toBe(0);
    expect(engine.charIndex).toBe(2);
    expect(engine.segments[0].words[0].input).toBe('Al');
    expect(engine.segments[0].words[0].status).toBe('pending');
    expect(onComplete).not.toHaveBeenCalled();

    // Và engine vẫn gõ tiếp bình thường từ đúng vị trí cũ.
    typeText('pha');
    expect(engine.segments[0].words[0].status).toBe('correct');
    expect(engine.isSpace).toBe(true);
  });

  it('nhảy tiến khi đang chờ Space: giữ điểm từ vừa gõ, phần bỏ qua thành skipped và không tính thống kê', () => {
    // Gõ xong "Alpha" (đã chốt điểm, đang chờ Space) rồi tua thẳng sang câu 2.
    typeText('Alpha');
    expect(engine.isSpace).toBe(true);
    expect(engine.segments[0].words[0].status).toBe('correct');

    jump(2);

    expect(engine.segmentIndex).toBe(2);
    expect(engine.wordIndex).toBe(0);
    // Từ chờ Space giữ nguyên điểm đã chốt…
    expect(engine.segments[0].words[0].status).toBe('correct');
    expect(engine.segments[0].words[0].input).toBe('Alpha');
    // …phần còn lại của câu 0 và toàn bộ câu 1 thành skipped.
    expect(engine.segments[0].words[1].status).toBe('skipped');
    expect(engine.segments[1].words.map(w => w.status)).toEqual(['skipped', 'skipped']);

    // Gõ nốt câu 2 và 3 để kết thúc buổi.
    typeSentence(ALL_WORDS[2]);
    typeSentence(ALL_WORDS[3]);
    expect(engine.isEnd).toBe(true);

    // Thống kê: Alpha (giữ điểm) + 4 từ gõ thật = 5. 3 từ skipped
    // (beta, Gamma, delta) không được tính vào tổng.
    const stats = lastStats();
    expect(stats.totalWords).toBe(5);
    expect(stats.correctWords).toBe(5);
    expect(stats.wrongWords).toBe(0);
    expect(stats.accuracy).toBe(100);
  });

  it('nhảy tiến giữa từ đang gõ dở: từ dở thành skipped, không tính điểm', () => {
    typeText('Al');
    jump(1);

    expect(engine.segmentIndex).toBe(1);
    expect(engine.segments[0].words[0].status).toBe('skipped');
    // Từ bị bỏ qua được lấp input đầy đủ như skipSentence (không tính điểm).
    expect(engine.segments[0].words[0].input).toBe('Alpha');
    expect(engine.segments[0].words[1].status).toBe('skipped');

    typeSentence(ALL_WORDS[1]);
    typeSentence(ALL_WORDS[2]);
    typeSentence(ALL_WORDS[3]);
    expect(engine.isEnd).toBe(true);

    const stats = lastStats();
    expect(stats.totalWords).toBe(6);
    expect(stats.correctWords).toBe(6);
    expect(stats.wrongWords).toBe(0);
  });

  it('nhảy lùi xoá sạch từ câu đích trở đi và điểm chỉ tính lại đúng một lần', () => {
    // Học qua câu 0 và từ đầu câu 1 (3 từ đã chốt điểm).
    typeSentence(ALL_WORDS[0]);
    typeWordAndSpace('Gamma');
    expect(engine.segmentIndex).toBe(1);
    expect(engine.wordIndex).toBe(1);

    jump(0);

    expect(engine.segmentIndex).toBe(0);
    expect(engine.wordIndex).toBe(0);
    expect(engine.charIndex).toBe(0);
    // Mọi từ từ câu đích trở đi bị xoá sạch để gõ lại từ đầu.
    for (const seg of engine.segments) {
      for (const w of seg.words) {
        expect(w.input).toBe('');
        expect(w.status).toBe('pending');
      }
    }

    // Gõ lại toàn bài: nếu lần nhảy lùi không trừ điểm cũ, tổng sẽ là
    // 8 + 3 = 11 thay vì 8.
    for (const pair of ALL_WORDS) typeSentence(pair);
    expect(engine.isEnd).toBe(true);

    const stats = lastStats();
    expect(stats.totalWords).toBe(8);
    expect(stats.correctWords).toBe(8);
    expect(stats.wrongWords).toBe(0);
    expect(stats.accuracy).toBe(100);
  });
});
