// @vitest-environment jsdom
/**
 * Test khoá C-01 (audit 2026-10-25, mức nặng về dữ liệu học): nhảy câu
 * bằng thanh trượt KHÔNG được làm tăng TIẾN ĐỘ ĐÃ LƯU.
 *
 * Cơ chế trước khi sửa: buildProgress lấy thẳng vị trí gõ hiện tại
 * (segmentIndex/wordIndex) làm tiến độ lưu, và jumpToSegment gọi
 * saveCurrentProgress() ngay sau khi nhảy — tua tới câu 29/39 là bản
 * lưu vọt tới 28/39 dù chưa gõ chữ nào, lần mở sau còn đánh dấu mọi
 * câu trước mốc đó là đã học xong.
 *
 * Hành vi khoá ở đây:
 *  1. Gõ xong câu thật → tiến độ lưu tăng đúng tới câu tiếp theo.
 *  2. Seek nhảy xa (jumpToSegment, đường mà player gọi khi tua) →
 *     tiến độ lưu KHÔNG đổi, kể cả bản lưu ghi lúc rời trang (unmount
 *     dùng saveProgressImmediate qua cùng buildProgress).
 *  3. Nhảy xa rồi gõ trọn câu ở đích nhảy: phần gõ đó nằm sau khoảng
 *     trống chưa học nên tiến độ lưu vẫn không vọt qua khoảng trống.
 *  4. Nhảy LÙI về câu đã xong (C-07) → tiến độ đã lưu không bị phá.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { useTypingEngine } from '../../hooks/useTypingEngine';
import type { Progress, Segment } from '../../types';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

type Engine = ReturnType<typeof useTypingEngine>;

// 5 câu × 2 từ — đủ để nhảy xa mà không chạm cuối bài.
const TEXTS = ['Alpha beta', 'Gamma delta', 'Epsilon zeta', 'Eta theta', 'Iota kappa'];
const ALL_WORDS: Array<[string, string]> = [
  ['Alpha', 'beta'],
  ['Gamma', 'delta'],
  ['Epsilon', 'zeta'],
  ['Eta', 'theta'],
  ['Iota', 'kappa'],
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
let articleId: string;
let articleSeq = 0;

function mountEngine() {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  articleId = `c01-test-${++articleSeq}`;
  const segments = makeSegments();
  function Harness() {
    engine = useTypingEngine({
      segments,
      articleId,
      onComplete: vi.fn(),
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

/** Gỡ engine (kích hoạt bản lưu lúc rời trang) rồi đọc tiến độ đã lưu. */
function unmountAndReadSaved(): Progress | null {
  act(() => {
    root.unmount();
  });
  container.remove();
  const raw = localStorage.getItem(`practice_progress_${articleId}`);
  return raw ? (JSON.parse(raw) as Progress) : null;
}

function press(key: string) {
  act(() => {
    window.dispatchEvent(new KeyboardEvent('keydown', { key }));
  });
}

function typeText(text: string) {
  for (const ch of text) press(ch);
}

function typeSentence([first, second]: [string, string]) {
  typeText(first);
  press(' ');
  typeText(second);
}

function jump(targetIdx: number) {
  act(() => {
    engine.jumpToSegment(targetIdx);
  });
}

beforeEach(() => {
  localStorage.clear();
  mountEngine();
});

afterEach(() => {
  localStorage.clear();
});

describe('C-01 — tiến độ đã lưu chỉ tăng theo câu gõ xong thật', () => {
  it('gõ hoàn thành câu → tiến độ lưu tăng đúng tới câu tiếp theo', () => {
    typeSentence(ALL_WORDS[0]);
    expect(engine.segmentIndex).toBe(1);

    const saved = unmountAndReadSaved();
    expect(saved).not.toBeNull();
    expect(saved!.segmentIndex).toBe(1);
    expect(saved!.wordIndex).toBe(0);
    expect(saved!.stats.correct).toBe(2);
    expect(saved!.stats.wrong).toBe(0);
  });

  it('seek nhảy xa → tiến độ lưu không đổi (vẫn ở mốc câu đã gõ xong)', () => {
    typeSentence(ALL_WORDS[0]);
    expect(engine.segmentIndex).toBe(1);

    // Đường seek của player: tua tới câu 4 (index 3) khi chưa gõ gì thêm.
    jump(3);
    expect(engine.segmentIndex).toBe(3);

    const saved = unmountAndReadSaved();
    expect(saved).not.toBeNull();
    // Trước khi sửa, bản lưu ở đây là segmentIndex 3 (mốc nhảy).
    expect(saved!.segmentIndex).toBe(1);
    expect(saved!.stats.correct).toBe(2);
  });

  it('seek từ đầu bài (chưa gõ gì) → bản lưu vẫn ở câu đầu, không vọt theo mốc nhảy', () => {
    jump(4);
    expect(engine.segmentIndex).toBe(4);

    const saved = unmountAndReadSaved();
    expect(saved).not.toBeNull();
    expect(saved!.segmentIndex).toBe(0);
    expect(saved!.stats.correct).toBe(0);
    expect(saved!.stats.wrong).toBe(0);
  });

  it('nhảy xa rồi gõ trọn câu ở đích: tiến độ lưu vẫn không vọt qua khoảng trống chưa học', () => {
    typeSentence(ALL_WORDS[0]);
    jump(3);
    typeSentence(ALL_WORDS[3]);
    expect(engine.segmentIndex).toBe(4);

    const saved = unmountAndReadSaved();
    expect(saved).not.toBeNull();
    // Câu 1-2 chưa hề gõ: mốc lưu dừng ở câu 1, và 2 từ gõ ở câu 3
    // không lọt vào thống kê của bản lưu (tránh tính trùng khi khôi
    // phục rồi gõ lại qua khoảng trống).
    expect(saved!.segmentIndex).toBe(1);
    expect(saved!.stats.correct).toBe(2);
  });

  it('nhảy lùi về câu đã xong (C-07) → tiến độ đã lưu không bị phá', () => {
    typeSentence(ALL_WORDS[0]);
    typeSentence(ALL_WORDS[1]);
    expect(engine.segmentIndex).toBe(2);

    jump(0);
    expect(engine.segmentIndex).toBe(0);

    const saved = unmountAndReadSaved();
    expect(saved).not.toBeNull();
    expect(saved!.segmentIndex).toBe(2);
    expect(saved!.stats.correct).toBe(4);
  });
});
