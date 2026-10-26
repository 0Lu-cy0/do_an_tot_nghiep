// @vitest-environment jsdom
/**
 * Test khoá cho option `isReservedChord` của useTypingEngine (vá
 * 2026-10-26 sau kiểm chứng trực quan đợt phím tắt tự sửa):
 *
 * Trang luyện khai báo các tổ hợp ĐÃ GÁN cho hành động điều khiển
 * (bảng phím tắt người dùng) → engine phải NHƯỜNG HẲN: không gõ,
 * không đụng state. Đây là điểm chốt cho lỗi Shift+K (gán Phát/dừng)
 * bị nuốt thành ký tự gõ đỏ — hai listener cùng trên window chạy
 * theo thứ tự đăng ký nên trang không tự chặn được ở phía trang.
 *
 *  1. Có khai báo: Shift+K (đã gán) không gõ; phím thường ngay sau
 *     đó vẫn gõ bình thường.
 *  2. Có khai báo: Shift+A (chưa gán) vẫn gõ chữ hoa bình thường —
 *     predicate chỉ chặn đúng tổ hợp đã gán.
 *  3. KHÔNG khai báo (trang Học từ dùng engine mà không truyền):
 *     Shift+K gõ như ký tự thường — hành vi cũ giữ nguyên tuyệt đối.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { useTypingEngine } from '../../hooks/useTypingEngine';
import {
  DEFAULT_SHORTCUTS,
  SHORTCUT_ACTION_IDS,
  chordFromEvent,
} from '../../utils/shortcuts';
import type { Segment, ShortcutMap } from '../../types';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

type Engine = ReturnType<typeof useTypingEngine>;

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

/** Bảng gán giống hệt cách PracticePage khai báo: playPause = Shift+K. */
const SHORTCUTS: ShortcutMap = { ...DEFAULT_SHORTCUTS, playPause: 'Shift+K' };
const isReservedChord = (e: KeyboardEvent): boolean => {
  const chord = chordFromEvent(e);
  return !!chord && SHORTCUT_ACTION_IDS.some((id) => SHORTCUTS[id] === chord);
};

let container: HTMLDivElement;
let root: Root;
let engine: Engine;
let articleSeq = 0;

function mountEngine(withReserved: boolean) {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  const segments = makeSegments();
  const articleId = `reserved-test-${++articleSeq}`;
  function Harness() {
    engine = useTypingEngine({
      segments,
      articleId,
      onComplete: vi.fn(),
      onSegmentChange: vi.fn(),
      onCorrectKey: vi.fn(),
      onWrongKey: vi.fn(),
      ...(withReserved ? { isReservedChord } : {}),
    });
    return null;
  }
  act(() => {
    root.render(createElement(Harness));
  });
}

function press(init: KeyboardEventInit) {
  act(() => {
    window.dispatchEvent(new KeyboardEvent('keydown', init));
  });
}

beforeEach(() => {
  localStorage.clear();
});

afterEach(() => {
  act(() => {
    root.unmount();
  });
  container.remove();
  localStorage.clear();
});

describe('useTypingEngine.isReservedChord — engine nhường tổ hợp đã gán', () => {
  it('có khai báo: Shift+K (đã gán) không gõ; phím thường sau đó vẫn gõ', () => {
    mountEngine(true);
    press({ key: 'K', code: 'KeyK', shiftKey: true });
    expect(engine.currentWord?.input).toBe('');
    expect(engine.charIndex).toBe(0);

    press({ key: 'A', code: 'KeyA' });
    expect(engine.currentWord?.input).toBe('A');
  });

  it('có khai báo: Shift+A (chưa gán) vẫn gõ chữ hoa bình thường', () => {
    mountEngine(true);
    press({ key: 'A', code: 'KeyA', shiftKey: true });
    expect(engine.currentWord?.input).toBe('A');
  });

  it('không khai báo: Shift+K gõ như ký tự thường (hành vi cũ giữ nguyên)', () => {
    mountEngine(false);
    press({ key: 'K', code: 'KeyK', shiftKey: true });
    expect(engine.currentWord?.input).toBe('K');
  });
});
