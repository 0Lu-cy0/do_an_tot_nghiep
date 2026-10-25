// @vitest-environment jsdom
/**
 * Test khoá Đợt C cho cụm player/trang luyện tập (trừ C-01 ở file riêng):
 *  - C-09: thanh tiến độ KÉO (pointerdown + move) cũng seek như bấm.
 *  - C-03: nút âm lượng mang nhãn đúng hành vi thật ("Điều chỉnh âm
 *    lượng", mở thanh trượt) — không còn nhãn "Tắt tiếng" giả.
 *  - C-02: câu đã hoàn thành hiển thị sạch (văn bản gốc, không chữ đỏ),
 *    trong khi câu đang gõ vẫn báo đỏ ký tự sai như cũ.
 *  - C-07: câu đã hoàn thành có nút "Gõ lại câu này" gọi jump đúng câu.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import AudioPlayer from '../../components/AudioPlayer';
import TypingArea from '../../components/TypingArea';
import type { Segment, Word } from '../../types';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;

function mount(node: React.ReactElement) {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => {
    root.render(createElement(() => node));
  });
}

function fire(el: Element, type: string, init: MouseEventInit = {}) {
  act(() => {
    el.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, ...init }));
  });
}

beforeEach(() => {
  // jsdom không cài scrollIntoView — TypingArea gọi nó cho từ đang gõ.
  (window.HTMLElement.prototype as unknown as { scrollIntoView: () => void }).scrollIntoView = () => {};
});

afterEach(() => {
  act(() => {
    root.unmount();
  });
  container.remove();
});

// ─── AudioPlayer ───

function audioPlayerProps(onSeek: (f: number) => void, onVolumeChange = vi.fn()) {
  return {
    isPlaying: false,
    speed: 1,
    volume: 80,
    currentTime: 20,
    duration: 100,
    progress: 0.2,
    onPlayPause: vi.fn(),
    onReplay: vi.fn(),
    onSpeedChange: vi.fn(),
    onVolumeChange,
    onSeek,
    audioMode: 'continuous' as const,
    onAudioModeChange: vi.fn(),
    segmentIndex: 0,
    totalSegments: 5,
  };
}

describe('C-09 — kéo thanh tiến độ để tua', () => {
  it('pointerdown + pointermove seek theo vị trí kéo; thả ra thì dừng; click sau kéo không seek trùng', () => {
    const onSeek = vi.fn();
    mount(createElement(AudioPlayer, audioPlayerProps(onSeek)));
    const bar = container.querySelector('[role="slider"]')!;
    (bar as HTMLElement).getBoundingClientRect = () =>
      ({ left: 0, top: 0, width: 200, height: 44, right: 200, bottom: 44, x: 0, y: 0, toJSON: () => {} }) as DOMRect;

    fire(bar, 'pointerdown', { clientX: 50 });
    expect(onSeek).toHaveBeenCalledTimes(1);
    expect(onSeek).toHaveBeenLastCalledWith(0.25);

    fire(bar, 'pointermove', { clientX: 150 });
    expect(onSeek).toHaveBeenCalledTimes(2);
    expect(onSeek).toHaveBeenLastCalledWith(0.75);

    fire(bar, 'pointerup', { clientX: 150 });
    fire(bar, 'pointermove', { clientX: 20 });
    expect(onSeek).toHaveBeenCalledTimes(2);

    // Click chốt sau lần kéo: không seek lại cùng vị trí.
    fire(bar, 'click', { clientX: 150 });
    expect(onSeek).toHaveBeenCalledTimes(2);

    // Click thường (không kéo trước) vẫn seek như cũ.
    fire(bar, 'click', { clientX: 100 });
    expect(onSeek).toHaveBeenCalledTimes(3);
    expect(onSeek).toHaveBeenLastCalledWith(0.5);
  });
});

describe('C-03 — nhãn nút âm lượng khớp hành vi', () => {
  it('nút mang nhãn "Điều chỉnh âm lượng" (không còn "Tắt tiếng") và bấm vào mở thanh trượt', () => {
    mount(createElement(AudioPlayer, audioPlayerProps(vi.fn())));
    expect(container.querySelector('[aria-label="Tắt tiếng"]')).toBeNull();
    const btn = container.querySelector('[aria-label="Điều chỉnh âm lượng"]')!;
    expect(btn).not.toBeNull();
    expect(btn.getAttribute('aria-expanded')).toBe('false');
    expect(container.querySelector('input[type="range"]')).toBeNull();

    fire(btn, 'click');
    expect(btn.getAttribute('aria-expanded')).toBe('true');
    const slider = container.querySelector('input[type="range"]')!;
    expect(slider).not.toBeNull();
    expect(slider.getAttribute('aria-label')).toBe('Điều chỉnh âm lượng');
  });
});

// ─── TypingArea / TypingWord ───

function makeWord(id: string, word: string, input: string, nextSpace = true): Word {
  return { id, raw: word, word, type: 'word', input, status: 'pending', nextSpace };
}

function makeSegments(): Segment[] {
  return [
    {
      id: 'seg-0', startTime: 0, endTime: 8, text: 'Alpha beta', translation: '',
      words: [makeWord('w-seg-0-0', 'Alpha', 'Alphz'), makeWord('w-seg-0-1', 'beta', 'beta', false)],
    },
    {
      id: 'seg-1', startTime: 10, endTime: 18, text: 'Gamma delta', translation: '',
      words: [makeWord('w-seg-1-0', 'Gamma', 'Gammx'), makeWord('w-seg-1-1', 'delta', '', false)],
    },
  ];
}

function typingAreaProps(onJumpToSegment = vi.fn()) {
  return {
    segments: makeSegments(),
    segmentIndex: 1,
    wordIndex: 0,
    charIndex: 5,
    isSpace: false,
    isEnd: false,
    mode: 'follow' as const,
    showTranslation: false,
    onWordClick: vi.fn(),
    allowHoverTip: false,
    onJumpToSegment,
  };
}

describe('C-02 — câu đã hoàn thành hiển thị theo văn bản gốc, vị trí sai vẫn đánh dấu', () => {
  it('từ sai của câu đã xong render theo văn bản gốc và vị trí ký tự sai mang lớp đỏ; câu đang gõ vẫn báo đỏ', () => {
    mount(createElement(TypingArea, typingAreaProps()));
    const segments = container.querySelectorAll('.segment');
    expect(segments.length).toBe(2);
    // Câu 0 đã xong: "Alphz" (sai ký tự cuối) hiện theo văn bản gốc
    // "Alpha" — không trưng ký tự đã gõ sai — NHƯNG vị trí sai vẫn
    // được đánh dấu đỏ. (Bản C-02 gốc nuốt cả dấu lỗi; user báo lỗi
    // 2026-10-25: vì chốt từ cuối câu và chuyển câu xảy ra trong cùng
    // một commit, ký tự cuối gõ sai không bao giờ hiện đỏ — hành vi
    // đó nay bị đảo lại, chỉ giữ phần "hiển thị văn bản gốc".)
    expect(segments[0].textContent).toContain('Alpha');
    expect(segments[0].textContent).not.toContain('Alphz');
    const wrongSpans = Array.from(segments[0].querySelectorAll('span'))
      .filter(s => s.className.includes('text-red-400'))
      .map(s => s.textContent);
    expect(wrongSpans).toEqual(['a']);
    // Câu 1 đang gõ: ký tự sai của "Gammx" vẫn báo đỏ như cũ.
    expect(segments[1].innerHTML).toContain('text-red-400');
  });
});

describe('C-07 — quay lại câu đã hoàn thành', () => {
  it('câu đã xong có nút "Gõ lại câu này" và bấm gọi jump về đúng câu đó', () => {
    const onJumpToSegment = vi.fn();
    mount(createElement(TypingArea, typingAreaProps(onJumpToSegment)));
    const btn = container.querySelector('[aria-label="Quay lại câu 1 để gõ lại"]')!;
    expect(btn).not.toBeNull();
    fire(btn, 'click');
    expect(onJumpToSegment).toHaveBeenCalledTimes(1);
    expect(onJumpToSegment).toHaveBeenCalledWith(0);
  });
});
