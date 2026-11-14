// @vitest-environment jsdom
/**
 * Test nút "＋ Từ điển của tôi" trên thẻ tra từ WordLookup
 * (MY-DICTIONARY). Khoá hành vi:
 *
 *  1. Đã đăng nhập + tra thành công → nút hiện ở thân thẻ, ngay
 *     dưới hàng phát âm (dời khỏi header 2026-11-14 — pill ở header
 *     chen chỗ khiến tiêu đề từ dài bị truncate cắt chữ); khách thì
 *     ẩn hẳn. Sao DX-03 ở header giữ nguyên hành vi (vẫn POST
 *     favorite như cũ).
 *  2. Bấm nút → bộ chọn danh sách phủ trong khung popup; chọn một
 *     danh sách → POST /api/word-lists/:id/words { word } và hiện
 *     phản hồi "Đã thêm … vào danh sách …".
 *  3. Server trả added:false → phản hồi "đã có trong danh sách".
 *  4. Escape khi bộ chọn đang mở chỉ đóng bộ chọn, KHÔNG đóng
 *     popup; Escape lần nữa mới đóng popup.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

import WordLookup from '../../components/WordLookup';
import { useAuthStore } from '../../stores/useAuthStore';
import { DEFAULT_SETTINGS, useSettingsStore } from '../../hooks/useSettings';
import { clearSessionWordCache } from '../../hooks/useWordNavigation';

const SERENE_BODY = {
  word: 'serene',
  phonetic: '/sɪˈriːn/',
  audio_url: null,
  definitions: [
    {
      pos: 'adjective',
      meaning_en: 'calm and peaceful',
      meaning_vi: 'yên bình',
      example: null,
    },
  ],
  cefr_level: 'B1',
  source: 'kaikki+fvdp',
};

class FakeAudio {
  static instances: FakeAudio[] = [];
  src: string;
  preload = '';
  currentTime = 0;
  volume = 1;
  playbackRate = 1;
  onended: (() => void) | null = null;
  onerror: (() => void) | null = null;
  play = vi.fn(() => Promise.resolve());
  pause = vi.fn(() => {});

  constructor(src?: string) {
    this.src = src ?? '';
    FakeAudio.instances.push(this);
  }
}

interface FetchCall {
  url: string;
  method: string;
  body: unknown;
}

let fetchCalls: FetchCall[] = [];
let addWordResponse: { status: number; payload: unknown } = {
  status: 201,
  payload: { added: true, word: 'serene' },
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
        if (url.includes('word=serene')) return respond(200, SERENE_BODY);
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
        if (method === 'GET') return respond(200, { saved: false });
        return respond(200, { saved: body?.saved === true });
      }
      if (url.startsWith('/api/dictionary/history')) {
        if (method === 'POST') return respond(201, { item: null });
        return respond(200, { items: [] });
      }
      return respond(404, {});
    }),
  );
}

let container: HTMLDivElement;
let root: Root;
let onClose: ReturnType<typeof vi.fn>;

async function flush(times = 6) {
  for (let i = 0; i < times; i += 1) {
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
  }
}

async function renderLookup() {
  await act(async () => {
    root.render(
      createElement(WordLookup, {
        word: 'serene',
        position: { x: 10, y: 10 },
        onClose,
      }),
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
    account: { id: 'acc-wl-test', email: 'demo@example.com', displayName: 'Demo' },
    isAuthenticated: true,
    isLoading: false,
  });
}

function addToListButton(): HTMLButtonElement | null {
  return container.querySelector('button[aria-label="Thêm vào từ điển của tôi"]');
}

beforeEach(() => {
  FakeAudio.instances = [];
  vi.stubGlobal('Audio', FakeAudio);
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  localStorage.clear();
  clearSessionWordCache();
  onClose = vi.fn();
  addWordResponse = { status: 201, payload: { added: true, word: 'serene' } };
  stubFetch();
  useSettingsStore.setState({ settings: { ...DEFAULT_SETTINGS } });
  asLoggedIn();
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

describe('WordLookup — nút Từ điển của tôi', () => {
  it('đã đăng nhập: nút hiện ở thân thẻ; khách: ẩn hẳn', async () => {
    await renderLookup();
    expect(container.textContent).toContain('yên bình');
    expect(addToListButton()).not.toBeNull();
    // Sao DX-03 trên header vẫn còn nguyên.
    expect(container.querySelector('button[aria-label="Lưu từ này"]')).not.toBeNull();

    await act(async () => {
      asGuest();
    });
    await renderLookup();
    expect(addToListButton()).toBeNull();
  });

  it('chọn danh sách trong bộ chọn → POST thêm từ + phản hồi Đã thêm', async () => {
    await renderLookup();
    await click(addToListButton()!);
    // Bộ chọn phủ trong popup, liệt kê danh sách của user.
    expect(container.textContent).toContain('Từ vựng IELTS');
    const listButton = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Từ vựng IELTS'),
    )!;
    await click(listButton);

    const posts = fetchCalls.filter(
      (c) => c.url === '/api/word-lists/list-1/words' && c.method === 'POST',
    );
    expect(posts).toHaveLength(1);
    expect(posts[0].body).toEqual({ word: 'serene' });
    expect(container.textContent).toContain('Đã thêm “serene” vào danh sách “Từ vựng IELTS”.');
  });

  it('từ đã có trong danh sách → phản hồi trùng, không báo lỗi', async () => {
    addWordResponse = { status: 200, payload: { added: false, word: 'serene' } };
    await renderLookup();
    await click(addToListButton()!);
    const listButton = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Từ vựng IELTS'),
    )!;
    await click(listButton);
    expect(container.textContent).toContain(
      '“serene” đã có trong danh sách “Từ vựng IELTS” rồi.',
    );
  });

  it('Escape khi bộ chọn mở chỉ đóng bộ chọn; Escape lần nữa đóng popup', async () => {
    await renderLookup();
    await click(addToListButton()!);
    expect(container.textContent).toContain('Thêm vào danh sách');

    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    await flush();
    expect(onClose).not.toHaveBeenCalled();
    expect(container.textContent).not.toContain('Thêm vào danh sách');
    // Popup vẫn còn nguyên.
    expect(container.textContent).toContain('yên bình');

    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    await flush();
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
