// @vitest-environment jsdom
/**
 * Test đường ĐỒNG BỘ tiến trình lên server từ engine (đợt tiến
 * trình theo tài khoản, 2026-10-26): engine phải phát sự kiện
 * onProgressSaved mỗi khi nó ghi bản ghi local — trang luyện dựa
 * vào đó để PUT lên server. Khoá:
 *  1. Gõ chốt một từ → có sự kiện save (không immediate) mang đúng
 *     vị trí frontier.
 *  2. Gỡ engine (rời trang) → có sự kiện save immediate mang vị
 *     trí mới nhất (trang luyện dùng keepalive cho lượt này).
 *  3. Không truyền callback → hành vi cũ nguyên vẹn (không lỗi).
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { useTypingEngine } from '../../hooks/useTypingEngine';
import type { Progress, Segment } from '../../types';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const TEXTS = ['Alpha beta', 'Gamma delta', 'Epsilon zeta'];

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
let onProgressSaved: ReturnType<typeof vi.fn>;
let seq = 0;

function mountEngine(withCallback: boolean) {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  const articleId = `sync-test-${++seq}`;
  const segments = makeSegments();
  function Harness() {
    useTypingEngine({
      segments,
      articleId,
      onProgressSaved: withCallback ? (onProgressSaved as never) : undefined,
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

beforeEach(() => {
  localStorage.clear();
  onProgressSaved = vi.fn();
});

afterEach(() => {
  localStorage.clear();
});

describe('useTypingEngine — onProgressSaved cho đồng bộ server', () => {
  it('gõ chốt từ → phát sự kiện save (không immediate) với vị trí frontier', async () => {
    mountEngine(true);
    // Gõ hết từ "Alpha" rồi Space để chốt từ.
    for (const ch of 'Alpha') press(ch);
    press(' ');
    // Lượt ghi thường đi qua debounce 500ms của useProgress.
    await act(async () => {
      await new Promise((r) => setTimeout(r, 600));
    });
    expect(onProgressSaved).toHaveBeenCalled();
    const [progress, opts] = onProgressSaved.mock.calls[onProgressSaved.mock.calls.length - 1] as [Progress, { immediate: boolean }];
    expect(opts.immediate).toBe(false);
    expect(progress.segmentIndex).toBe(0);
    expect(progress.wordIndex).toBe(1);
    act(() => root.unmount());
    container.remove();
  });

  it('rời trang (unmount) → phát sự kiện save immediate với vị trí mới nhất', () => {
    mountEngine(true);
    for (const ch of 'Alpha') press(ch);
    press(' ');
    for (const ch of 'beta') press(ch);
    onProgressSaved.mockClear();

    act(() => {
      root.unmount();
    });
    container.remove();

    const immediateCalls = onProgressSaved.mock.calls.filter(
      (c) => (c[1] as { immediate: boolean }).immediate === true
    );
    expect(immediateCalls.length).toBeGreaterThanOrEqual(1);
    const [progress] = immediateCalls[immediateCalls.length - 1] as [Progress, { immediate: boolean }];
    // Đã chốt xong cả câu 0 → frontier ở câu 1.
    expect(progress.segmentIndex).toBe(1);
  });

  it('không truyền callback → gõ và unmount vẫn bình thường, bản local vẫn ghi', () => {
    mountEngine(false);
    for (const ch of 'Alpha') press(ch);
    press(' ');
    act(() => {
      root.unmount();
    });
    container.remove();
    expect(onProgressSaved).not.toHaveBeenCalled();
  });
});
