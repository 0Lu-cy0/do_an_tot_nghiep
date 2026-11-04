// @vitest-environment jsdom
/**
 * Test bố cục mới của trang Từ điển (DICTIONARY-LAYOUT, user duyệt
 * Cách 1 — 2026-11-04): kết quả tra là vùng chính duy nhất; ba mục
 * phụ (Duyệt theo cấp độ / Từ điển của tôi / Lịch sử tra từ) thành
 * hàng toggle accordion ngay dưới ô tra, mặc định đóng hết, panel
 * luôn mount nhưng ẩn bằng `hidden`; thêm dải chip "Đã tra gần đây"
 * để tra lại một chạm. Khoá hành vi:
 *
 *  1. Mặc định: 3 nút toggle hiện (aria-expanded=false), cả 3 panel
 *     ẩn, chưa có thẻ kết quả.
 *  2. Accordion: mở "Từ điển của tôi" → panel hiện; bấm lại → ẩn;
 *     đang mở mine mà bấm "Duyệt theo cấp độ" → mine đóng, browse
 *     hiện (mỗi lúc một panel).
 *  3. Tra một từ qua form khi đang mở panel → panel đóng hết, thẻ
 *     kết quả xuất hiện, và trong DOM form tìm kiếm đứng trước thẻ
 *     kết quả (kết quả không còn nằm tít cuối trang).
 *  4. Có sẵn lịch sử → dải chip "Đã tra gần đây" hiện; bấm một chip
 *     → tra lại từ đó (thẻ kết quả hiện, panel vẫn đóng).
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, Route, Routes } from 'react-router-dom';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

import DictionaryPage from '../../pages/DictionaryPage';
import { AuthPromptProvider } from '../../components/authprompt/AuthPrompt';
import { useAuthStore } from '../../stores/useAuthStore';
import { clearSessionWordCache } from '../../hooks/useWordNavigation';
import { DICTIONARY_HISTORY_STORAGE_KEY } from '../../services/dictionaryHistory';

const LOOKUP_BY_WORD: Record<string, { phonetic: string; gloss: string; cefr: string }> = {
  resilient: { phonetic: '/rɪˈzɪliənt/', gloss: 'kiên cường', cefr: 'B2' },
  journey: { phonetic: '/ˈdʒɜːni/', gloss: 'hành trình', cefr: 'A2' },
};

interface FetchCall {
  url: string;
  method: string;
  body: any;
}

let fetchCalls: FetchCall[] = [];

function stubFetch() {
  fetchCalls = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (rawUrl: unknown, opts?: { method?: string; body?: string }) => {
      const url = String(rawUrl);
      const method = opts?.method ?? 'GET';
      const body = opts?.body ? JSON.parse(opts.body) : undefined;
      fetchCalls.push({ url, method, body });

      const respond = (status: number, payload: unknown) => ({
        status,
        ok: status >= 200 && status < 300,
        json: async () => payload,
      });

      if (url.startsWith('/api/wordchain/words/lookup')) {
        const word = new URLSearchParams(url.split('?')[1] ?? '').get('word') ?? '';
        const info = LOOKUP_BY_WORD[word];
        if (!info) return respond(404, {});
        return respond(200, {
          word,
          phonetic: info.phonetic,
          audio_url: null,
          definitions: [
            {
              pos: 'adjective',
              meaning_en: 'sample meaning',
              meaning_vi: info.gloss,
              example: null,
            },
          ],
          cefr_level: info.cefr,
          source: 'kaikki+fvdp',
        });
      }
      if (url.startsWith('/api/wordchain/words/search')) {
        return respond(200, { suggestions: [] });
      }
      if (url === '/api/dictionary/history/merge' && method === 'POST') {
        // Gộp lịch sử khách (gieo ở localStorage) lên server: trả về
        // đúng các mục đã gộp theo hình dạng item của server.
        const items = (body?.items ?? []).map((it: any) => ({
          word: it.word,
          cefr_level: it.cefr ?? null,
          gloss: it.gloss ?? null,
          count: it.count ?? 1,
          first_looked_at: new Date(it.firstAt ?? Date.now()).toISOString(),
          last_looked_at: new Date(it.lastAt ?? Date.now()).toISOString(),
        }));
        return respond(200, { items });
      }
      if (url === '/api/dictionary/history' && method === 'POST') {
        return respond(201, {
          item: {
            word: body?.word,
            cefr_level: body?.cefr ?? null,
            gloss: body?.gloss ?? null,
            count: 1,
            first_looked_at: new Date().toISOString(),
            last_looked_at: new Date().toISOString(),
          },
        });
      }
      if (url.startsWith('/api/dictionary/history')) {
        return respond(200, { items: [] });
      }
      if (url === '/api/word-lists' && method === 'GET') {
        return respond(200, { lists: [] });
      }
      if (url.includes('/favorite')) {
        return respond(200, { saved: false });
      }
      return respond(404, {});
    }),
  );
}

let container: HTMLDivElement;
let root: Root;

async function flush(times = 6) {
  for (let i = 0; i < times; i += 1) {
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
  }
}

async function renderPage(url: string) {
  await act(async () => {
    root.render(
      createElement(
        MemoryRouter,
        { initialEntries: [url] },
        createElement(
          Routes,
          null,
          createElement(Route, {
            path: '/dictionary',
            element: createElement(AuthPromptProvider, null, createElement(DictionaryPage)),
          }),
        ),
      ),
    );
  });
  await flush();
}

async function click(el: HTMLElement) {
  await act(async () => {
    el.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  });
  await flush();
}

function asLoggedIn() {
  useAuthStore.setState({
    account: { id: 'acc-dict-layout-test', email: 'demo@example.com', displayName: 'Demo' },
    isAuthenticated: true,
    isLoading: false,
  });
}

/** Nút toggle của hàng accordion (phân biệt bằng aria-controls). */
function toggleButton(label: string): HTMLButtonElement | null {
  return (
    Array.from(container.querySelectorAll('button')).find(
      (b) =>
        b.textContent?.includes(label) &&
        (b.getAttribute('aria-controls') ?? '').startsWith('dictionary-panel-'),
    ) ?? null
  );
}

function panel(id: string): HTMLElement | null {
  return container.querySelector(`#dictionary-panel-${id}`);
}

function panelHidden(id: string): boolean {
  return panel(id)?.classList.contains('hidden') ?? false;
}

/** Section HIỂN THỊ (không nằm trong panel đang ẩn) chứa text —
 *  panel luôn mount nên cùng một chữ (vd nghĩa của từ vừa tra, do
 *  mục Lịch sử trong panel cũng chứa) có thể xuất hiện ở bản ẩn;
 *  thẻ kết quả thật là bản không bị .hidden bao quanh. */
function visibleSectionWith(text: string): HTMLElement | undefined {
  return Array.from(container.querySelectorAll('section')).find(
    (s) => s.textContent?.includes(text) && s.closest('.hidden') === null,
  );
}

beforeEach(() => {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  localStorage.clear();
  clearSessionWordCache();
  stubFetch();
  // jsdom chưa cài scrollIntoView — trang gọi nó sau mỗi lượt tra.
  (window.HTMLElement.prototype as unknown as { scrollIntoView: unknown }).scrollIntoView =
    vi.fn();
  asLoggedIn();
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

describe('DictionaryPage — bố cục toggle (DICTIONARY-LAYOUT)', () => {
  it('mặc định: 3 nút toggle hiện, cả 3 panel ẩn, chưa có kết quả', async () => {
    await renderPage('/dictionary');

    for (const label of ['Duyệt theo cấp độ', 'Từ điển của tôi', 'Lịch sử tra từ']) {
      const toggle = toggleButton(label);
      expect(toggle).not.toBeNull();
      expect(toggle!.getAttribute('aria-expanded')).toBe('false');
    }
    expect(panelHidden('browse')).toBe(true);
    expect(panelHidden('mine')).toBe(true);
    expect(panelHidden('history')).toBe(true);
    // Chưa tra: không có thẻ kết quả nào (không từ nào có nghĩa mẫu).
    expect(container.textContent).not.toContain('kiên cường');
    expect(container.querySelector('#dictionary-search-input')).not.toBeNull();
  });

  it('accordion: mở mine → hiện; bấm lại → ẩn; mở browse khi mine đang mở → mine đóng', async () => {
    await renderPage('/dictionary');

    const mineToggle = toggleButton('Từ điển của tôi')!;
    await click(mineToggle);
    expect(panelHidden('mine')).toBe(false);
    expect(mineToggle.getAttribute('aria-expanded')).toBe('true');
    expect(panelHidden('browse')).toBe(true);
    expect(panelHidden('history')).toBe(true);

    await click(mineToggle);
    expect(panelHidden('mine')).toBe(true);
    expect(mineToggle.getAttribute('aria-expanded')).toBe('false');

    await click(mineToggle);
    expect(panelHidden('mine')).toBe(false);
    await click(toggleButton('Duyệt theo cấp độ')!);
    expect(panelHidden('mine')).toBe(true);
    expect(panelHidden('browse')).toBe(false);
    expect(toggleButton('Duyệt theo cấp độ')!.getAttribute('aria-expanded')).toBe('true');
  });

  it('tra qua form: panel đang mở đóng hết, kết quả xuất hiện và đứng sau form trong DOM', async () => {
    await renderPage('/dictionary');
    await click(toggleButton('Từ điển của tôi')!);
    expect(panelHidden('mine')).toBe(false);

    const input = container.querySelector<HTMLInputElement>('#dictionary-search-input')!;
    const setValue = Object.getOwnPropertyDescriptor(
      window.HTMLInputElement.prototype,
      'value',
    )?.set;
    await act(async () => {
      setValue?.call(input, 'resilient');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    const form = container.querySelector('form[role="search"]')!;
    await act(async () => {
      form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });
    await flush();

    expect(panelHidden('mine')).toBe(true);
    expect(panelHidden('browse')).toBe(true);
    expect(panelHidden('history')).toBe(true);

    // Thẻ kết quả: section hiển thị chứa nghĩa của từ vừa tra, và
    // form tìm kiếm đứng TRƯỚC nó trong DOM.
    const resultSection = visibleSectionWith('kiên cường');
    expect(resultSection).toBeTruthy();
    const order = form.compareDocumentPosition(resultSection!);
    expect(order & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('có lịch sử: dải chip "Đã tra gần đây" hiện; bấm chip → tra lại từ đó', async () => {
    const now = Date.now();
    localStorage.setItem(
      DICTIONARY_HISTORY_STORAGE_KEY,
      JSON.stringify([
        {
          word: 'journey',
          cefr: 'A2',
          gloss: 'hành trình',
          count: 2,
          firstAt: now - 10_000,
          lastAt: now - 5_000,
        },
      ]),
    );
    await renderPage('/dictionary');

    const strip = container.querySelector('[aria-label="Đã tra gần đây"]');
    expect(strip).not.toBeNull();
    const chip = Array.from(strip!.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('journey'),
    );
    expect(chip).toBeTruthy();

    await click(chip!);
    // Thẻ kết quả của journey hiện (phiên âm chỉ có ở thẻ kết quả),
    // panel Lịch sử vẫn đóng — tra lại không cần mở panel.
    const resultSection = visibleSectionWith('/ˈdʒɜːni/');
    expect(resultSection).toBeTruthy();
    expect(panelHidden('history')).toBe(true);
  });
});
