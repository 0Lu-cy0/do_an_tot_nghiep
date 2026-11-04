// @vitest-environment jsdom
/**
 * Test khoá hồi quy cho lỗi phím tắt tự sửa bị engine gõ nuốt
 * (kiểm chứng trực quan trên live 2026-10-26, vá cùng ngày):
 *
 * Gán Shift+K cho "Phát / dừng audio" trong Cài đặt thì gán được,
 * nhưng ở trang luyện chế độ Gõ theo, Shift+K chỉ gõ ra ký tự "k"
 * đỏ — hành động không chạy. Gốc rễ: listener engine đăng ký trên
 * window TRƯỚC handler trang; engine không tự bỏ qua Shift (chỉ
 * Ctrl/Meta/Alt + phím tên mới được bỏ qua/nhường) nên chốt ký tự
 * trước khi handler trang kịp preventDefault. Vá: engine nhường
 * hẳn các tổ hợp trang khai báo qua `isReservedChord` (PracticePage
 * truyền bảng settings.shortcuts vào).
 *
 * File này render PracticePage THẬT (fetch + router mock) và bắn
 * keydown thật, khoá các trường hợp biên của bản vá:
 *  1. Shift+K ĐÃ GÁN → hành động chạy (audio.play được gọi), ký tự
 *     KHÔNG vào engine (không span đúng/sai nào xuất hiện).
 *  2. Shift+K CHƯA GÁN → gõ như ký tự thường (sai → span đỏ "K").
 *  3. Shift+A CHƯA GÁN → gõ chữ hoa đúng bình thường (span xanh).
 *  4. Tab (mặc định, nghe lại) → chạy như cũ, không gõ.
 *  5. Escape (mặc định, Nghe chép) → hiện gợi ý như cũ, không gõ.
 *  6. Ctrl+K / Alt+K ĐÃ GÁN → chạy, không gõ (giữ nguyên như cũ:
 *     engine vốn đã bỏ qua hai lớp modifier này).
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
import PracticePage from '../../pages/PracticePage';
import { useSettingsStore, DEFAULT_SETTINGS } from '../../hooks/useSettings';
import { DEFAULT_SHORTCUTS } from '../../utils/shortcuts';
import type { AppSettings, ShortcutMap } from '../../types';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const ARTICLE = {
  title: 'Bài kiểm tra phím tắt',
  audioUrl: '/api/audio/shortcut-test.mp3',
  difficulty: null,
  segments: [
    { id: 's1', startTime: 0, endTime: 5, text: 'Alpha beta', translation: '' },
    { id: 's2', startTime: 5, endTime: 10, text: 'Gamma delta', translation: '' },
  ],
};

let container: HTMLDivElement;
let root: Root;
let playSpy: ReturnType<typeof vi.fn>;
let articleSeq = 0;

function seedSettings(partial: Partial<AppSettings>) {
  useSettingsStore.setState({
    settings: {
      ...DEFAULT_SETTINGS,
      // Tắt tiếng phím để lượt gõ trong test không chạm WebAudio
      // (jsdom không có AudioContext); không liên quan tới bản vá.
      keyboardSoundEnabled: false,
      ...partial,
    },
  });
}

function shortcutsWith(partial: Partial<ShortcutMap>): ShortcutMap {
  return { ...DEFAULT_SHORTCUTS, ...partial };
}

async function mountPage() {
  const articleId = `shortcut-yield-${++articleSeq}`;
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => {
    root.render(
      createElement(
        MemoryRouter,
        { initialEntries: [`/practice/${articleId}`] },
        createElement(
          Routes,
          null,
          createElement(Route, {
            path: '/practice/:articleId',
            element: createElement(PracticePage),
          }),
        ),
      ),
    );
  });
  // fetch bài + effect nạp audio/engine là bất đồng bộ — chờ vùng gõ
  // xuất hiện (cùng mẫu chờ trong practiceListBatchC).
  for (let i = 0; i < 30 && !container.querySelector('.typing-word'); i++) {
    await act(async () => {});
  }
  expect(container.querySelector('.typing-word')).not.toBeNull();
  // Mở bài có thể tự phát/gọi play một lần — mốc đo của test bắt đầu
  // từ sau khi trang đã ổn định.
  playSpy.mockClear();
}

function fireKey(init: KeyboardEventInit) {
  act(() => {
    document.body.dispatchEvent(
      new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init }),
    );
  });
}

const activeWord = () => container.querySelector('.active-word .typing-word');
const wrongSpan = () => activeWord()?.querySelector('span[class*="text-red-400"]') ?? null;
const correctSpan = () => activeWord()?.querySelector('span[class*="text-emerald-400"]') ?? null;

beforeEach(() => {
  localStorage.clear();
  (window.HTMLElement.prototype as unknown as { scrollIntoView: () => void }).scrollIntoView = () => {};
  // jsdom không có ResizeObserver — trang dùng nó đo chiều cao thanh
  // player dính; stub no-op là đủ cho các khẳng định về phím.
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  playSpy = vi
    .spyOn(window.HTMLMediaElement.prototype, 'play')
    .mockImplementation(() => Promise.resolve()) as unknown as ReturnType<typeof vi.fn>;
  vi.spyOn(window.HTMLMediaElement.prototype, 'pause').mockImplementation(() => undefined);
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: unknown) => {
      const url = String(input);
      if (url.includes('/api/practice/') && !url.includes('/attempts')) {
        const id = decodeURIComponent(url.split('/api/practice/')[1]);
        return { ok: true, json: async () => ({ ...ARTICLE, id }) };
      }
      return { ok: true, json: async () => ({}) };
    }),
  );
});

afterEach(() => {
  act(() => {
    root.unmount();
  });
  container.remove();
  localStorage.clear();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('PracticePage — phím tắt đã gán không bị engine gõ nuốt', () => {
  it('Shift+K đã gán Phát/dừng → audio chạy, ký tự không vào engine', async () => {
    seedSettings({ shortcuts: shortcutsWith({ playPause: 'Shift+K' }) });
    await mountPage();

    fireKey({ key: 'K', code: 'KeyK', shiftKey: true });

    expect(playSpy).toHaveBeenCalled();
    expect(wrongSpan()).toBeNull();
    expect(correctSpan()).toBeNull();
    expect(activeWord()?.textContent).toContain('Alpha');
  });

  it('Shift+K chưa gán → gõ như ký tự thường (sai → đỏ)', async () => {
    seedSettings({ shortcuts: shortcutsWith({}) });
    await mountPage();

    fireKey({ key: 'K', code: 'KeyK', shiftKey: true });

    expect(playSpy).not.toHaveBeenCalled();
    expect(wrongSpan()?.textContent).toBe('K');
  });

  it('Shift+A chưa gán → gõ chữ hoa đúng bình thường', async () => {
    seedSettings({ shortcuts: shortcutsWith({}) });
    await mountPage();

    fireKey({ key: 'A', code: 'KeyA', shiftKey: true });

    expect(correctSpan()?.textContent).toBe('A');
    expect(wrongSpan()).toBeNull();
  });

  it('Tab (mặc định — nghe lại câu) → chạy như cũ, không gõ', async () => {
    seedSettings({ shortcuts: shortcutsWith({}) });
    await mountPage();

    fireKey({ key: 'Tab', code: 'Tab' });

    expect(playSpy).toHaveBeenCalled();
    expect(wrongSpan()).toBeNull();
    expect(correctSpan()).toBeNull();
  });

  it('Escape (mặc định — gợi ý ở Nghe chép) → hiện gợi ý, không gõ', async () => {
    seedSettings({ shortcuts: shortcutsWith({}), defaultMode: 'dictation' });
    await mountPage();

    fireKey({ key: 'Escape', code: 'Escape' });

    expect(container.textContent).toContain('Đang hiện gợi ý');
    expect(wrongSpan()).toBeNull();
  });

  it('Ctrl+K đã gán Phát/dừng → chạy, không gõ (giữ nguyên như cũ)', async () => {
    seedSettings({ shortcuts: shortcutsWith({ playPause: 'Ctrl+K' }) });
    await mountPage();

    fireKey({ key: 'k', code: 'KeyK', ctrlKey: true });

    expect(playSpy).toHaveBeenCalled();
    expect(wrongSpan()).toBeNull();
    expect(correctSpan()).toBeNull();
  });

  it('Alt+K đã gán Phát/dừng → chạy, không gõ (giữ nguyên như cũ)', async () => {
    seedSettings({ shortcuts: shortcutsWith({ playPause: 'Alt+K' }) });
    await mountPage();

    fireKey({ key: 'k', code: 'KeyK', altKey: true });

    expect(playSpy).toHaveBeenCalled();
    expect(wrongSpan()).toBeNull();
    expect(correctSpan()).toBeNull();
  });
});

/**
 * Thu gọn chrome trang luyện (2026-11-04, user yêu cầu + hai lượt
 * phản hồi cùng ngày): hành động toggleChrome (mặc định F2) + MỘT
 * nút toggle fixed duy nhất. Khoá các khẳng định:
 *  7. Ban đầu: wrapper (vỏ shell) mở, rail phiên hiện, nút toggle
 *     ở trạng thái "Thu gọn thanh công cụ" với class fixed.
 *  8. F2 → thu gọn CÓ animation: wrapper KHÔNG rời DOM — vỏ shell
 *     về max-height 0; rail ở lại DOM nhưng trong suốt + không
 *     tương tác + aria-hidden; CÙNG MỘT nút toggle (cùng phần tử)
 *     chỉ lật aria-label sang "Hiện thanh công cụ"; ký tự không
 *     vào engine. F2 lần nữa → mọi thứ trở lại.
 *  9. Bấm nút toggle → thu gọn; bấm lại CHÍNH nút đó → mở ra
 *     (không còn chip riêng ở vị trí khác).
 * 10. Rail neo theo mép sân khấu đo thật: style left = right của
 *     <main> + 32 (jsdom đo mọi rect = 0 → left '32px').
 */
describe('PracticePage — thu gọn chrome (toggleChrome)', () => {
  const toggleBtn = () =>
    container.querySelector(
      'button[aria-label="Thu gọn thanh công cụ"], button[aria-label="Hiện thanh công cụ"]',
    );
  const rail = () => container.querySelector('aside[aria-label="Thông tin phiên luyện"]');
  const shell = () => container.querySelector('[data-chrome-shell]');

  function click(el: Element) {
    act(() => {
      (el as HTMLElement).click();
    });
  }

  it('F2 (mặc định) thu gọn có animation (shell max-height 0, rail mờ ẩn, cùng một nút lật nhãn); F2 lần nữa khôi phục', async () => {
    seedSettings({ shortcuts: shortcutsWith({}) });
    await mountPage();

    const btnBefore = toggleBtn();
    expect(btnBefore).not.toBeNull();
    expect(btnBefore!.getAttribute('aria-label')).toBe('Thu gọn thanh công cụ');
    expect((btnBefore as HTMLElement).className).toContain('fixed');
    expect(shell()).not.toBeNull();
    expect((shell() as HTMLElement).style.maxHeight).not.toBe('0px');
    expect(rail()).not.toBeNull();
    expect(rail()!.className).not.toContain('opacity-0');
    // Neo ngang rail: left = mép phải sân khấu đo thật + 32px
    // (mọi rect trong jsdom = 0 nên left là '32px').
    expect((rail() as HTMLElement).style.left).toBe('32px');

    fireKey({ key: 'F2', code: 'F2' });

    // Wrapper ở LẠI DOM — vỏ shell thu về max-height 0 (cảm giác
    // thu gọn), không cắt cảnh rời DOM như bản đầu.
    expect(shell()).not.toBeNull();
    expect((shell() as HTMLElement).style.maxHeight).toBe('0px');
    // Rail ở lại DOM nhưng trong suốt + không tương tác + aria-hidden.
    expect(rail()).not.toBeNull();
    expect(rail()!.className).toContain('opacity-0');
    expect(rail()!.className).toContain('pointer-events-none');
    expect(rail()!.getAttribute('aria-hidden')).toBe('true');
    // CÙNG MỘT nút toggle — cùng phần tử DOM, chỉ lật aria-label.
    const btnAfter = toggleBtn();
    expect(btnAfter).toBe(btnBefore);
    expect(btnAfter!.getAttribute('aria-label')).toBe('Hiện thanh công cụ');
    // F2 là phím tắt trang — không được lọt vào engine thành ký tự.
    expect(wrongSpan()).toBeNull();
    expect(correctSpan()).toBeNull();

    fireKey({ key: 'F2', code: 'F2' });

    expect((shell() as HTMLElement).style.maxHeight).not.toBe('0px');
    expect(rail()).not.toBeNull();
    expect(rail()!.className).not.toContain('opacity-0');
    expect(rail()!.getAttribute('aria-hidden')).toBeNull();
    expect(toggleBtn()).toBe(btnBefore);
    expect(toggleBtn()!.getAttribute('aria-label')).toBe('Thu gọn thanh công cụ');
  });

  it('bấm nút toggle thu gọn, bấm lại chính nút đó mở ra', async () => {
    seedSettings({ shortcuts: shortcutsWith({}) });
    await mountPage();

    const btn = toggleBtn()!;
    expect(btn).not.toBeNull();

    click(btn);
    expect((shell() as HTMLElement).style.maxHeight).toBe('0px');
    expect(rail()!.className).toContain('opacity-0');
    expect(toggleBtn()).toBe(btn);
    expect(btn.getAttribute('aria-label')).toBe('Hiện thanh công cụ');

    click(btn);
    expect((shell() as HTMLElement).style.maxHeight).not.toBe('0px');
    expect(rail()!.className).not.toContain('opacity-0');
    expect(btn.getAttribute('aria-label')).toBe('Thu gọn thanh công cụ');
  });
});
