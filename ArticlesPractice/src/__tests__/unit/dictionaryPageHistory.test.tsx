// @vitest-environment jsdom
/**
 * Test trang Từ điển + lịch sử tra từ (đợt "Từ điển mở cho khách +
 * lịch sử tra từ", 2026-10-26). Khoá hành vi:
 *
 *  1. Khách mở thẳng /dictionary: KHÔNG bị đá về /login, thấy khối
 *     lịch sử trạng thái trống kèm dòng "lưu trên máy này".
 *  2. Khách tra THÀNH CÔNG → ghi vào localStorage đúng 1 mục
 *     (count 1, gloss = nghĩa Việt đầu tiên); KHÔNG gọi API lịch sử.
 *  3. Tra KHÔNG thấy (404) → không ghi gì.
 *  4. Đã đăng nhập tra thành công → POST /api/dictionary/history
 *     ĐÚNG 1 lần với {word, cefr, gloss}; localStorage không bị ghi.
 *  5. Đăng nhập mà local còn lịch sử khách → merge ĐÚNG 1 lần, bản
 *     local bị xoá, danh sách hiển thị lấy từ response của server.
 *  6. Khách bấm "Lưu từ này" → mở hộp thoại mời đăng nhập dùng
 *     chung (đợt TRẢI NGHIỆM KHÁCH 2026-10-26 — đổi hợp đồng có chủ
 *     đích: trước đây điều hướng thẳng /login); KHÔNG điều hướng
 *     /login và không gọi endpoint favorite nào.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

import DictionaryPage from '../../pages/DictionaryPage';
import { AuthPromptProvider } from '../../components/authprompt/AuthPrompt';
import { useAuthStore } from '../../stores/useAuthStore';
import { clearSessionWordCache } from '../../hooks/useWordNavigation';
import { DICTIONARY_HISTORY_STORAGE_KEY } from '../../services/dictionaryHistory';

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
let mergeResponseItems: unknown[] = [];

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
      if (url === '/api/dictionary/history/merge' && method === 'POST') {
        return respond(200, { merged: (body?.items ?? []).length, items: mergeResponseItems });
      }
      if (url.startsWith('/api/dictionary/history') && method === 'GET') {
        return respond(200, { items: [] });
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
      if (url.includes('/favorite')) {
        return respond(200, { saved: false });
      }
      return respond(404, {});
    }),
  );
}

let container: HTMLDivElement;
let root: Root;

/** Thăm dò vị trí hiện tại của router (pathname + state) qua DOM. */
function LocationProbe() {
  const location = useLocation();
  return createElement(
    'div',
    { 'data-testid': 'location-probe' },
    `${location.pathname}|${JSON.stringify(location.state ?? null)}`,
  );
}

function currentLocation(): { pathname: string; state: unknown } {
  const probe = container.querySelector('[data-testid="location-probe"]');
  const [pathname, stateJson] = (probe?.textContent ?? '').split('|');
  return { pathname, state: stateJson ? JSON.parse(stateJson) : null };
}

async function flush(times = 4) {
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
          createElement(Route, {
            path: '/login',
            element: createElement('div', null, 'TRANG ĐĂNG NHẬP'),
          }),
        ),
        createElement(LocationProbe),
      ),
    );
  });
  await flush();
}

function asGuest() {
  useAuthStore.setState({ account: null, isAuthenticated: false, isLoading: false });
}

function asLoggedIn() {
  useAuthStore.setState({
    account: { id: 'acc-dict-test', email: 'demo@example.com', displayName: 'Demo' },
    isAuthenticated: true,
    isLoading: false,
  });
}

function readLocal(): any[] {
  const raw = localStorage.getItem(DICTIONARY_HISTORY_STORAGE_KEY);
  return raw ? JSON.parse(raw) : [];
}

beforeEach(() => {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  localStorage.clear();
  clearSessionWordCache();
  mergeResponseItems = [];
  stubFetch();
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

describe('DictionaryPage — khách', () => {
  it('mở thẳng /dictionary không bị đá về /login, thấy khối lịch sử trống của khách', async () => {
    asGuest();
    await renderPage('/dictionary');
    expect(currentLocation().pathname).toBe('/dictionary');
    expect(container.textContent).toContain('Bạn chưa tra từ nào');
    expect(container.textContent).toContain('Lịch sử lưu trên máy này');
    expect(container.querySelector('#dictionary-search-input')).not.toBeNull();
  });

  it('tra thành công → ghi localStorage đúng 1 mục, không gọi API lịch sử', async () => {
    asGuest();
    await renderPage('/dictionary?word=resilient');
    expect(container.textContent).toContain('kiên cường');

    const local = readLocal();
    expect(local).toHaveLength(1);
    expect(local[0].word).toBe('resilient');
    expect(local[0].count).toBe(1);
    expect(local[0].cefr).toBe('B2');
    expect(local[0].gloss).toBe('kiên cường');

    expect(fetchCalls.some((c) => c.url.startsWith('/api/dictionary/history'))).toBe(false);
  });

  it('tra không thấy → không ghi lịch sử', async () => {
    asGuest();
    await renderPage('/dictionary?word=zzzqx');
    expect(container.textContent).toContain('Chưa tìm thấy từ');
    expect(readLocal()).toEqual([]);
  });

  it('bấm "Lưu từ này" → mở hộp thoại mời đăng nhập, KHÔNG đi /login; không gọi favorite', async () => {
    asGuest();
    await renderPage('/dictionary?word=resilient');
    expect(container.textContent).toContain('kiên cường');

    const saveButton = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Lưu từ này'),
    );
    expect(saveButton).toBeTruthy();
    await act(async () => {
      saveButton!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    await flush(2);

    // Hợp đồng mới (đợt trải nghiệm khách): hộp thoại dùng chung mở
    // ngay tại trang, trang vẫn ở /dictionary.
    // ĐỢT 3 — BIG UPDATE: hộp thoại mời đăng nhập (AuthPrompt)
    // nay là Base UI Dialog — render qua Portal ở cuối <body>,
    // nên truy vấn qua document thay vì container.
    const dialog = document.querySelector('[role="dialog"]');
    expect(dialog).not.toBeNull();
    expect(dialog!.textContent).toContain('Đăng nhập hoặc đăng ký để trải nghiệm đầy đủ nhé.');
    expect(currentLocation().pathname).toBe('/dictionary');
    expect(fetchCalls.some((c) => c.url.includes('/favorite'))).toBe(false);
  });
});

describe('DictionaryPage — đã đăng nhập', () => {
  it('tra thành công → POST lịch sử đúng 1 lần, localStorage không bị ghi', async () => {
    asLoggedIn();
    await renderPage('/dictionary?word=resilient');
    expect(container.textContent).toContain('kiên cường');

    const posts = fetchCalls.filter(
      (c) => c.url === '/api/dictionary/history' && c.method === 'POST',
    );
    expect(posts).toHaveLength(1);
    expect(posts[0].body).toEqual({ word: 'resilient', cefr: 'B2', gloss: 'kiên cường' });
    expect(readLocal()).toEqual([]);
  });

  it('local còn lịch sử khách → merge đúng 1 lần, xoá local, hiện danh sách từ server', async () => {
    const now = Date.now();
    localStorage.setItem(
      DICTIONARY_HISTORY_STORAGE_KEY,
      JSON.stringify([
        { word: 'journey', cefr: 'A2', gloss: 'hành trình', count: 2, firstAt: now - 10_000, lastAt: now - 5_000 },
      ]),
    );
    mergeResponseItems = [
      {
        word: 'journey',
        cefr_level: 'A2',
        gloss: 'hành trình (đã gộp)',
        count: 5,
        first_looked_at: new Date(now - 10_000).toISOString(),
        last_looked_at: new Date(now - 5_000).toISOString(),
      },
    ];

    asLoggedIn();
    await renderPage('/dictionary');

    const merges = fetchCalls.filter(
      (c) => c.url === '/api/dictionary/history/merge' && c.method === 'POST',
    );
    expect(merges).toHaveLength(1);
    expect(merges[0].body.items).toHaveLength(1);
    expect(merges[0].body.items[0].word).toBe('journey');
    expect(merges[0].body.items[0].count).toBe(2);

    expect(localStorage.getItem(DICTIONARY_HISTORY_STORAGE_KEY)).toBeNull();

    // DICTIONARY-LAYOUT (2026-11-04): danh sách lịch sử không còn
    // bung sẵn trên trang — nó nằm trong panel của toggle "Lịch sử
    // tra từ". Mở đúng toggle trước rồi mới khẳng định nội dung như
    // cũ (mọi khẳng định bên dưới giữ nguyên, không nới lỏng).
    const historyToggle = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Lịch sử tra từ'),
    );
    expect(historyToggle).toBeTruthy();
    await act(async () => {
      historyToggle!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    await flush();

    expect(container.textContent).toContain('Lịch sử tra từ');
    expect(container.textContent).toContain('journey');
    expect(container.textContent).toContain('hành trình (đã gộp)');
    expect(container.textContent).toContain('×5');
  });
});
