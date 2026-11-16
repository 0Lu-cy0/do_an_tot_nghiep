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
 * Thu gọn chrome + rail trang luyện (2026-11-04, user yêu cầu +
 * các lượt phản hồi cùng ngày): hành động toggleChrome (mặc định
 * F2) + MỘT nút toggle fixed duy nhất cho chrome; rail có công
 * tắc RIÊNG tách khỏi chrome (nút trên rail + hành động
 * toggleRail, mặc định chưa gán). Khoá các khẳng định:
 *  7. Ban đầu: wrapper (vỏ shell) mở, rail phiên hiện, nút toggle
 *     chrome ở trạng thái "Thu gọn thanh công cụ" với class fixed.
 *  8. F2 → CHỈ thu gọn chrome, CÓ animation: wrapper KHÔNG rời
 *     DOM — vỏ shell về max-height 0; CÙNG MỘT nút toggle (cùng
 *     phần tử) chỉ lật aria-label sang "Hiện thanh công cụ"; ký
 *     tự không vào engine. Rail VẪN HIỆN nguyên (đã tách riêng).
 *     F2 lần nữa → chrome trở lại.
 *  9. Bấm nút toggle chrome → thu gọn; bấm lại CHÍNH nút đó → mở
 *     ra (không còn chip riêng ở vị trí khác); rail không đổi.
 * 10. Rail neo theo mép sân khấu đo thật: style left = right của
 *     <main> + 32 (jsdom đo mọi rect = 0 → left '32px').
 * 11. Nút "Ẩn thanh phiên" ở góc trên-phải bên trong rail → rail
 *     mờ ẩn (chrome còn nguyên), nút thay bằng mấu "Hiện thanh
 *     phiên" ở đúng vị trí rail; bấm mấu → rail hiện lại.
 * 12. toggleRail đã gán (F3) → ẩn/hiện rail độc lập, không lọt
 *     ký tự vào engine, chrome không đổi.
 * 13. Ô "Từ đã gõ sai": hơn 8 từ sai → MỌI từ đều có trong DOM,
 *     vùng danh sách cao cố định + cuộn bên trong
 *     (overflow-y-auto), chân ô ghi tổng số từ sai của phiên.
 * 14. PRACTICE-RAIL-WIDTH (2026-11-04): cổng rail hạ 1920 →
 *     1400 (class max-[1399px]:hidden trên rail + nút Ẩn + mấu
 *     Hiện, thay max-[1919px]:hidden); khoảng 1400–1919 vùng
 *     nội dung tự chừa 264px ở mép phải (pr-[264px] trên div
 *     gốc .app và trên thanh player fixed ở đáy); ≥1920 và
 *     <1400 KHÔNG chừa; thu rail ở 1500 không làm mất dải
 *     chừa (chừa chỗ không phụ thuộc railCollapsed). jsdom
 *     không áp CSS nên "rail ẩn" ở 1399 được khẳng định qua
 *     class cổng, đúng cách các test cũ đối xử với cổng 1919.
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

  it('F2 (mặc định) CHỈ thu gọn chrome có animation (shell max-height 0, cùng một nút lật nhãn); rail VẪN HIỆN; F2 lần nữa khôi phục', async () => {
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
    // Rail đã TÁCH RIÊNG (2026-11-04): F2 không động vào rail —
    // rail vẫn hiện nguyên, không mờ ẩn, không aria-hidden.
    expect(rail()).not.toBeNull();
    expect(rail()!.className).not.toContain('opacity-0');
    expect(rail()!.className).not.toContain('pointer-events-none');
    expect(rail()!.getAttribute('aria-hidden')).toBeNull();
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
    expect(toggleBtn()).toBe(btnBefore);
    expect(toggleBtn()!.getAttribute('aria-label')).toBe('Thu gọn thanh công cụ');
  });

  it('bấm nút toggle chrome thu gọn, bấm lại chính nút đó mở ra; rail không đổi', async () => {
    seedSettings({ shortcuts: shortcutsWith({}) });
    await mountPage();

    const btn = toggleBtn()!;
    expect(btn).not.toBeNull();

    click(btn);
    expect((shell() as HTMLElement).style.maxHeight).toBe('0px');
    expect(rail()!.className).not.toContain('opacity-0');
    expect(toggleBtn()).toBe(btn);
    expect(btn.getAttribute('aria-label')).toBe('Hiện thanh công cụ');

    click(btn);
    expect((shell() as HTMLElement).style.maxHeight).not.toBe('0px');
    expect(rail()!.className).not.toContain('opacity-0');
    expect(btn.getAttribute('aria-label')).toBe('Thu gọn thanh công cụ');
  });
});

describe('PracticePage — rail có công tắc riêng (toggleRail)', () => {
  const rail = () => container.querySelector('aside[aria-label="Thông tin phiên luyện"]');
  const shell = () => container.querySelector('[data-chrome-shell]');
  const railHideBtn = () => container.querySelector('button[aria-label="Ẩn thanh phiên"]');
  const railShowBtn = () => container.querySelector('button[aria-label="Hiện thanh phiên"]');

  function click(el: Element) {
    act(() => {
      (el as HTMLElement).click();
    });
  }

  it('nút Ẩn trên rail → rail mờ ẩn, chrome còn nguyên; mấu Hiện ở đúng vị trí rail → mở lại', async () => {
    seedSettings({ shortcuts: shortcutsWith({}) });
    await mountPage();

    const railEl = rail() as HTMLElement;
    expect(railEl).not.toBeNull();
    expect(railEl.className).not.toContain('opacity-0');
    // Ban đầu: có nút ẩn ở góc trên-phải BÊN TRONG rail (left =
    // mép trái rail + 224 − 40, top = đỉnh rail + 8), chưa có mấu hiện.
    const hideBtn = railHideBtn() as HTMLElement;
    expect(hideBtn).not.toBeNull();
    expect(railShowBtn()).toBeNull();
    expect(parseInt(hideBtn.style.left, 10)).toBe(parseInt(railEl.style.left, 10) + 224 - 40);
    expect(parseInt(hideBtn.style.top, 10)).toBe(parseInt(railEl.style.top, 10) + 8);

    click(hideBtn);

    // Rail ở lại DOM nhưng trong suốt + không tương tác + aria-hidden…
    expect(rail()).not.toBeNull();
    expect(rail()!.className).toContain('opacity-0');
    expect(rail()!.className).toContain('pointer-events-none');
    expect(rail()!.getAttribute('aria-hidden')).toBe('true');
    // …trong khi chrome KHÔNG bị thu (công tắc độc lập).
    expect((shell() as HTMLElement).style.maxHeight).not.toBe('0px');
    // Nút ẩn biến mất, mấu hiện đứng ĐÚNG vị trí rail (left/top của rail).
    expect(railHideBtn()).toBeNull();
    const showBtn = railShowBtn() as HTMLElement;
    expect(showBtn).not.toBeNull();
    expect(showBtn.style.left).toBe(railEl.style.left);
    expect(showBtn.style.top).toBe(railEl.style.top);

    click(showBtn);

    expect(rail()!.className).not.toContain('opacity-0');
    expect(rail()!.getAttribute('aria-hidden')).toBeNull();
    expect(railShowBtn()).toBeNull();
    expect(railHideBtn()).not.toBeNull();
  });

  it('toggleRail đã gán (F3) → ẩn/hiện rail độc lập, không lọt ký tự vào engine', async () => {
    seedSettings({ shortcuts: shortcutsWith({ toggleRail: 'F3' }) });
    await mountPage();

    fireKey({ key: 'F3', code: 'F3' });

    expect(rail()!.className).toContain('opacity-0');
    expect(rail()!.getAttribute('aria-hidden')).toBe('true');
    expect((shell() as HTMLElement).style.maxHeight).not.toBe('0px');
    expect(wrongSpan()).toBeNull();
    expect(correctSpan()).toBeNull();

    fireKey({ key: 'F3', code: 'F3' });

    expect(rail()!.className).not.toContain('opacity-0');
    expect(rail()!.getAttribute('aria-hidden')).toBeNull();
  });
});

describe('PracticePage — ô "Từ đã gõ sai" cuộn bên trong, không cắt cứng 8 từ', () => {
  const LONG_ARTICLE = {
    title: 'Bài kiểm tra từ sai',
    audioUrl: '/api/audio/wrong-words-test.mp3',
    difficulty: null,
    segments: [
      {
        id: 'w1',
        startTime: 0,
        endTime: 30,
        text: 'one two three four five six seven eight nine ten eleven',
        translation: '',
      },
      { id: 'w2', startTime: 30, endTime: 35, text: 'tail end', translation: '' },
    ],
  };
  const WORDS = ['one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten'];

  function stubLongArticle() {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: unknown) => {
        const url = String(input);
        if (url.includes('/api/practice/') && !url.includes('/attempts')) {
          const id = decodeURIComponent(url.split('/api/practice/')[1]);
          return { ok: true, json: async () => ({ ...LONG_ARTICLE, id }) };
        }
        return { ok: true, json: async () => ({}) };
      }),
    );
  }

  function typeKey(ch: string) {
    fireKey({ key: ch, code: ch === ' ' ? 'Space' : `Key${ch.toUpperCase()}` });
  }

  /** Gõ sai ký tự đầu ('x') rồi gõ đúng phần còn lại + Space chốt từ sai. */
  function typeWrongWord(word: string) {
    typeKey('x');
    for (const ch of word.slice(1)) typeKey(ch);
    typeKey(' ');
  }

  it('10 từ sai → cả 10 từ trong DOM (không cắt ở 8), vùng danh sách cuộn trong ô, chân ô ghi tổng', async () => {
    seedSettings({ shortcuts: shortcutsWith({}) });
    stubLongArticle();
    await mountPage();

    for (const word of WORDS) typeWrongWord(word);

    const list = container.querySelector('[data-wrong-words-scroll]');
    expect(list).not.toBeNull();
    // Cao cố định ~8 dòng + cuộn bên trong — thẻ không dài ra.
    expect(list!.className).toContain('overflow-y-auto');
    expect(list!.className).toContain('max-h-[12.625rem]');
    // Mọi từ sai đều có mặt (bản cũ slice(-8) chỉ còn 8), gần
    // nhất (ten) đứng đầu.
    const items = Array.from(list!.querySelectorAll('li')).map((li) => li.textContent);
    expect(items).toHaveLength(10);
    expect(new Set(items)).toEqual(new Set(WORDS));
    expect(items[0]).toBe('ten');
    // Chân ô nói thật theo hành vi mới; dòng chữ cũ biến mất.
    const aside = container.querySelector('aside[aria-label="Thông tin phiên luyện"]');
    expect(aside!.textContent).toContain('tổng 10 từ sai trong phiên này');
    expect(aside!.textContent).not.toContain('Tối đa 8 từ gần nhất');
  });
});

describe('PracticePage — rail từ 1400px + sân khấu tự chừa chỗ (PRACTICE-RAIL-WIDTH)', () => {
  const rail = () => container.querySelector('aside[aria-label="Thông tin phiên luyện"]');
  const appRoot = () => container.querySelector('.app');
  const playerBar = () => container.querySelector('div.fixed.bottom-0');
  const railHideBtn = () => container.querySelector('button[aria-label="Ẩn thanh phiên"]');
  const railShowBtn = () => container.querySelector('button[aria-label="Hiện thanh phiên"]');

  function click(el: Element) {
    act(() => {
      (el as HTMLElement).click();
    });
  }

  // Trang đọc window.innerWidth trong effect đo (chạy lúc
  // mount) → đặt bề ngang TRƯỚC khi mount là đủ. jsdom cho
  // phép override innerWidth bằng defineProperty.
  function setViewportWidth(px: number) {
    Object.defineProperty(window, 'innerWidth', {
      value: px,
      configurable: true,
    });
  }

  afterEach(() => {
    setViewportWidth(1024);
  });

  it('cửa sổ 1500: rail hiện với cổng 1400 mới, nội dung chừa 264px ở mép phải', async () => {
    setViewportWidth(1500);
    seedSettings({ shortcuts: shortcutsWith({}) });
    await mountPage();

    const railEl = rail() as HTMLElement;
    expect(railEl).not.toBeNull();
    expect(railEl.className).not.toContain('opacity-0');
    // Cổng mới 1400 thay cổng cũ 1920 — trên rail VÀ nút Ẩn.
    expect(railEl.className).toContain('max-[1399px]:hidden');
    expect(railEl.className).not.toContain('max-[1919px]:hidden');
    expect(railHideBtn()).not.toBeNull();
    expect(railHideBtn()!.className).toContain('max-[1399px]:hidden');
    // Vị trí rail vẫn = mép phải sân khấu đo thật + 32 (mọi
    // rect trong jsdom = 0 nên left là '32px') — không đổi
    // công thức neo.
    expect(railEl.style.left).toBe('32px');
    // Dải chừa 264px (= 32 khe + 224 rail + 8 thở): áp trên
    // div gốc .app (mọi khối trong dòng chảy cùng lùi mép
    // phải) và trên chính thanh player fixed ở đáy.
    expect(appRoot()).not.toBeNull();
    expect(appRoot()!.className).toContain('pr-[264px]');
    expect(playerBar()).not.toBeNull();
    expect(playerBar()!.className).toContain('pr-[264px]');
  });

  it('cửa sổ 1399: rail bị cổng 1400 chặn, không chừa chỗ', async () => {
    setViewportWidth(1399);
    seedSettings({ shortcuts: shortcutsWith({}) });
    await mountPage();

    // jsdom không áp CSS nên aside vẫn ở trong DOM — "ẩn" ở
    // bề ngang này là mang class cổng max-[1399px]:hidden.
    const railEl = rail() as HTMLElement;
    expect(railEl).not.toBeNull();
    expect(railEl.className).toContain('max-[1399px]:hidden');
    expect(railEl.className).not.toContain('max-[1919px]:hidden');
    expect(appRoot()!.className).not.toContain('pr-[264px]');
    expect(playerBar()).not.toBeNull();
    expect(playerBar()!.className).not.toContain('pr-[264px]');
  });

  it('cửa sổ 1920: rail hiện, KHÔNG chừa chỗ (giữ nguyên hệt bản cũ)', async () => {
    setViewportWidth(1920);
    seedSettings({ shortcuts: shortcutsWith({}) });
    await mountPage();

    const railEl = rail() as HTMLElement;
    expect(railEl).not.toBeNull();
    expect(railEl.className).not.toContain('opacity-0');
    expect(railEl.className).toContain('max-[1399px]:hidden');
    expect(railEl.style.left).toBe('32px');
    expect(appRoot()!.className).not.toContain('pr-[264px]');
    expect(playerBar()!.className).not.toContain('pr-[264px]');
  });

  it('cửa sổ 1500 + thu rail: dải chừa 264px VẪN giữ, mấu Hiện đứng trong dải đã chừa', async () => {
    setViewportWidth(1500);
    seedSettings({ shortcuts: shortcutsWith({}) });
    await mountPage();

    click(railHideBtn()!);

    expect(rail()!.className).toContain('opacity-0');
    expect(rail()!.getAttribute('aria-hidden')).toBe('true');
    // Chừa chỗ KHÔNG phụ thuộc railCollapsed — thu rail thì
    // sân khấu không nhảy bề ngang, dải chừa vẫn nguyên.
    expect(appRoot()!.className).toContain('pr-[264px]');
    expect(playerBar()!.className).toContain('pr-[264px]');
    // Mấu Hiện mang cùng cổng 1400 và đứng đúng vị trí rail
    // (tức trong dải 264px đã chừa ở mép phải).
    const showBtn = railShowBtn() as HTMLElement;
    expect(showBtn).not.toBeNull();
    expect(showBtn.className).toContain('max-[1399px]:hidden');
    expect(showBtn.style.left).toBe((rail() as HTMLElement).style.left);
    expect(showBtn.style.top).toBe((rail() as HTMLElement).style.top);
  });
});

describe('PracticePage — màn kết quả ẩn thanh công cụ phiên (vá 2026-11-16)', () => {
  // Khẳng định khoanh trong VỎ CHROME (data-chrome-shell: AppHeader +
  // toolbar): trang còn một panel Cài đặt luyện tập có các nút trùng
  // nhãn ("Gõ theo") nằm ngoài vỏ — không thuộc lỗi này.
  const shell = () => container.querySelector('[data-chrome-shell]');
  const shellButton = (label: string) =>
    Array.from(shell()?.querySelectorAll('button') ?? []).find((b) =>
      (b.textContent ?? '').includes(label),
    );
  const anyButton = (label: string) =>
    Array.from(container.querySelectorAll('button')).find((b) =>
      (b.textContent ?? '').includes(label),
    );

  function typeText(textToType: string) {
    for (const ch of textToType) {
      fireKey({ key: ch, code: ch === ' ' ? 'Space' : `Key${ch.toUpperCase()}` });
    }
  }

  it('đang luyện có đủ nút phiên; hoàn thành → toolbar biến mất và "Hoàn thành!" hiện; Luyện lại → toolbar trở lại', async () => {
    // effectsEnabled tắt để chuông hoàn thành (kênh hiệu ứng) không
    // chạm WebAudio trong jsdom — không liên quan tới cổng toolbar.
    seedSettings({ shortcuts: shortcutsWith({}), effectsEnabled: false });
    await mountPage();

    // Đang luyện: các nút của thanh công cụ phiên có mặt trong vỏ.
    expect(shellButton('Gõ theo')).toBeTruthy();
    expect(shellButton('Nghe chép')).toBeTruthy();
    expect(shellButton('Dấu câu:')).toBeTruthy();

    // Gõ đúng trọn hai câu của bài mặc định trong harness
    // ("Alpha beta" / "Gamma delta", Space chốt từng từ).
    typeText('Alpha beta ');
    typeText('Gamma delta ');

    // Màn kết quả: StatsPanel hiện; vỏ chrome còn (AppHeader giữ
    // nguyên) nhưng thanh công cụ phiên đã rời DOM.
    expect(container.textContent).toContain('Hoàn thành!');
    expect(shell()).not.toBeNull();
    expect(shellButton('Gõ theo')).toBeUndefined();
    expect(shellButton('Nghe chép')).toBeUndefined();
    expect(shellButton('Dấu câu:')).toBeUndefined();

    // Luyện lại từ StatsPanel → stats được xoá → toolbar trở lại.
    const restartBtn = anyButton('Luyện lại');
    expect(restartBtn).toBeTruthy();
    act(() => {
      (restartBtn as HTMLElement).click();
    });
    expect(container.textContent).not.toContain('Hoàn thành!');
    expect(shellButton('Nghe chép')).toBeTruthy();
    expect(shellButton('Dấu câu:')).toBeTruthy();
  });
});
