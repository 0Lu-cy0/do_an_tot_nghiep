// @vitest-environment jsdom
/**
 * Test nút "＋ Từ điển của tôi" trên thẻ chi tiết trang Từ điển
 * (MY-DICTIONARY — vá điểm thiếu: thẻ chi tiết của DictionaryPage là
 * code render riêng nên trước đợt này không có nút như thẻ tra từ
 * WordLookup). Khoá hành vi:
 *
 *  1. Đã đăng nhập + tra thành công → nút hiện ngay dưới nút "Lưu từ
 *     này" (DX-03, giữ nguyên); khách thì ẩn hẳn.
 *  2. Bấm nút → bộ chọn danh sách (biến thể modal) liệt kê danh sách
 *     của user; chọn một danh sách → POST /api/word-lists/:id/words
 *     { word } đúng từ đang hiển thị và hiện phản hồi "Đã thêm …".
 *  3. Server trả added:false → phản hồi "đã có trong danh sách".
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

const LOOKUP_BODY = {
  word: 'resilient',
  phonetic: '/rɪˈzɪliənt/',
  audio_url: null,
  definitions: [
    {
      pos: 'adjective',
      meaning_en: 'able to recover quickly from problems',
      meaning_vi: 'kiên cường',
      example: null,
    },
  ],
  cefr_level: 'B2',
  source: 'kaikki+fvdp',
};

interface FetchCall {
  url: string;
  method: string;
  body: any;
}

let fetchCalls: FetchCall[] = [];
let addWordResponse: { status: number; payload: unknown } = {
  status: 201,
  payload: { added: true, word: 'resilient' },
};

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
        if (url.includes('word=resilient')) return respond(200, LOOKUP_BODY);
        return respond(404, {});
      }
      if (url.startsWith('/api/wordchain/words/search')) {
        return respond(200, { suggestions: [] });
      }
      if (url === '/api/word-lists' && method === 'GET') {
        return respond(200, {
          lists: [
            {
              id: 'list-1',
              name: 'Từ vựng IELTS',
              wordCount: 8,
              createdAt: '2026-11-01T00:00:00.000Z',
              updatedAt: '2026-11-03T00:00:00.000Z',
            },
          ],
        });
      }
      if (url === '/api/word-lists/list-1/words' && method === 'POST') {
        return respond(addWordResponse.status, addWordResponse.payload);
      }
      if (url.includes('/favorite')) {
        return respond(200, { saved: false });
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

function asGuest() {
  useAuthStore.setState({ account: null, isAuthenticated: false, isLoading: false });
}

function asLoggedIn() {
  useAuthStore.setState({
    account: { id: 'acc-dict-wl-test', email: 'demo@example.com', displayName: 'Demo' },
    isAuthenticated: true,
    isLoading: false,
  });
}

function addToListButton(): HTMLButtonElement | null {
  return container.querySelector('button[aria-label="Thêm vào từ điển của tôi"]');
}

function pickerDialog(): HTMLElement | null {
  // ĐỢT 3 — BIG UPDATE: bộ chọn danh sách (biến thể modal) nay là
  // Base UI Dialog — render qua Portal ở cuối <body> và mang tên
  // truy cập qua Dialog.Title (aria-labelledby) thay cho
  // aria-label cũ; trong các luồng test này nó là hộp thoại duy
  // nhất đang mở nên truy vấn theo role trên document là đủ.
  return document.querySelector('[role="dialog"]');
}

beforeEach(() => {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  localStorage.clear();
  clearSessionWordCache();
  addWordResponse = { status: 201, payload: { added: true, word: 'resilient' } };
  stubFetch();
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

describe('DictionaryPage — nút Từ điển của tôi trên thẻ chi tiết', () => {
  it('đã đăng nhập: nút hiện cùng thẻ chi tiết; khách: ẩn hẳn, nút Lưu giữ nguyên', async () => {
    asLoggedIn();
    await renderPage('/dictionary?word=resilient');
    expect(container.textContent).toContain('kiên cường');
    expect(addToListButton()).not.toBeNull();
    // Nút Lưu DX-03 vẫn còn nguyên trên cùng thẻ.
    const saveButton = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Lưu từ này'),
    );
    expect(saveButton).toBeTruthy();

    asGuest();
    await renderPage('/dictionary?word=resilient');
    expect(container.textContent).toContain('kiên cường');
    expect(addToListButton()).toBeNull();
  });

  it('chọn danh sách trong bộ chọn → POST thêm đúng từ đang hiển thị + phản hồi Đã thêm', async () => {
    asLoggedIn();
    await renderPage('/dictionary?word=resilient');
    await click(addToListButton()!);

    const dialog = pickerDialog();
    expect(dialog).not.toBeNull();
    const listButton = Array.from(dialog!.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Từ vựng IELTS'),
    );
    expect(listButton).toBeTruthy();
    await click(listButton!);

    const posts = fetchCalls.filter(
      (c) => c.url === '/api/word-lists/list-1/words' && c.method === 'POST',
    );
    expect(posts).toHaveLength(1);
    expect(posts[0].body).toEqual({ word: 'resilient' });
    expect(container.textContent).toContain(
      'Đã thêm “resilient” vào danh sách “Từ vựng IELTS”.',
    );
    // Chọn xong bộ chọn tự đóng.
    expect(pickerDialog()).toBeNull();
  });

  it('từ đã có trong danh sách → phản hồi trùng, không báo lỗi', async () => {
    addWordResponse = { status: 200, payload: { added: false, word: 'resilient' } };
    asLoggedIn();
    await renderPage('/dictionary?word=resilient');
    await click(addToListButton()!);

    const dialog = pickerDialog();
    expect(dialog).not.toBeNull();
    const listButton = Array.from(dialog!.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Từ vựng IELTS'),
    );
    await click(listButton!);
    expect(container.textContent).toContain(
      '“resilient” đã có trong danh sách “Từ vựng IELTS” rồi.',
    );
  });
});
