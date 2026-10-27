// @vitest-environment jsdom
/**
 * Test B8 (Đợt 3 chương trình 7/11) — cụm nửa vời quanh thẻ từ và
 * tra từ. Khoá hành vi:
 *
 *  1. Popup bài luyện (WordLookup, đúng đường PracticePage có ngữ
 *     cảnh): tra THÀNH CÔNG → ghi lịch sử qua POST
 *     /api/dictionary/history ĐÚNG 1 lần với {word, cefr, gloss}
 *     (cùng cơ chế/hợp đồng với trang Từ điển); đường ghi vết ôn
 *     cũ (POST /api/vocab/lookups) vẫn chạy nguyên.
 *  2. WordLookup KHÔNG ngữ cảnh (đường Thống kê/Sổ từ): vẫn ghi
 *     lịch sử — lịch sử không phụ thuộc ngữ cảnh bài.
 *  3. WordLookup của KHÁCH: ghi localStorage (luật khách hiện
 *     hành), KHÔNG gọi API lịch sử.
 *  4. Tra KHÔNG thấy → không ghi lịch sử ở cả hai popup.
 *  5. Popup trong game (WordPopup): hiện nút "Lưu từ này"; bấm →
 *     POST favorite cùng đường API như popup bài luyện → nút thành
 *     "Đã lưu"; đồng thời ghi lịch sử server 1 lần.
 *  6. WordPopup mở từ đã lưu (GET favorite trả saved=true) → nút
 *     hiện "Đã lưu" ngay, không cần bấm trước.
 *  7. Trạng thái audio TRUNG THỰC ở cả hai popup: từ không có
 *     audio_url → hiện "Chưa có audio"; từ có audio → KHÔNG hiện
 *     dòng đó và có nút phát âm.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

import { MemoryRouter, Route, Routes } from 'react-router-dom';
import WordLookup from '../../components/WordLookup';
import WordPopup from '../../components/dictionary/WordPopup';
import DictionaryPage from '../../pages/DictionaryPage';
import { AuthPromptProvider } from '../../components/authprompt/AuthPrompt';
import { useAuthStore } from '../../stores/useAuthStore';
import { clearSessionWordCache } from '../../hooks/useWordNavigation';
import { DICTIONARY_HISTORY_STORAGE_KEY } from '../../services/dictionaryHistory';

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

const VIVID_BODY = {
  word: 'vivid',
  phonetic: '/ˈvɪvɪd/',
  audio_url: 'https://example.org/vivid.mp3',
  definitions: [
    {
      pos: 'adjective',
      meaning_en: 'producing powerful feelings or strong, clear images in the mind',
      meaning_vi: 'sống động',
      example: null,
    },
  ],
  cefr_level: 'B2',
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
  body: any;
}

let fetchCalls: FetchCall[] = [];
let favoriteSaved = false;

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
        if (url.includes('word=vivid')) return respond(200, VIVID_BODY);
        return respond(404, {});
      }
      if (url.startsWith('/api/wordchain/words/search')) {
        return respond(200, { suggestions: [] });
      }
      if (url === '/api/vocab/lookups' && method === 'POST') {
        return respond(200, { queued: true, word: body?.word, saved: false });
      }
      if (url.includes('/favorite')) {
        if (method === 'GET') return respond(200, { saved: favoriteSaved });
        favoriteSaved = body?.saved === true;
        return respond(200, { saved: favoriteSaved });
      }
      if (url === '/api/dictionary/history' && method === 'POST') {
        return respond(201, { item: null });
      }
      if (url.startsWith('/api/dictionary/history') && method === 'GET') {
        return respond(200, { items: [] });
      }
      return respond(404, {});
    }),
  );
}

let container: HTMLDivElement;
let root: Root;

async function flush(times = 4) {
  for (let i = 0; i < times; i += 1) {
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
  }
}

async function renderWordLookup(props: Record<string, unknown>) {
  await act(async () => {
    root.render(
      createElement(WordLookup, {
        position: { x: 10, y: 10 },
        onClose: () => {},
        ...props,
      } as any),
    );
  });
  await flush();
}

async function renderWordPopup(word: string) {
  await act(async () => {
    root.render(
      createElement(WordPopup, {
        word,
        position: { x: 10, y: 10 },
        onClose: () => {},
      } as any),
    );
  });
  await flush();
}

function asGuest() {
  useAuthStore.setState({ account: null, isAuthenticated: false, isLoading: false });
}

function asLoggedIn() {
  useAuthStore.setState({
    account: { id: 'acc-b8-test', email: 'b8@example.com', displayName: 'B8' },
    isAuthenticated: true,
    isLoading: false,
  });
}

function historyPosts(): FetchCall[] {
  return fetchCalls.filter((c) => c.url === '/api/dictionary/history' && c.method === 'POST');
}

function findButtonByText(text: string): HTMLButtonElement | undefined {
  return Array.from(container.querySelectorAll('button')).find((b) =>
    b.textContent?.includes(text),
  ) as HTMLButtonElement | undefined;
}

beforeEach(() => {
  FakeAudio.instances = [];
  vi.stubGlobal('Audio', FakeAudio);
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  localStorage.clear();
  clearSessionWordCache();
  favoriteSaved = false;
  stubFetch();
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

describe('B8 — WordLookup (popup bài luyện) ghi lịch sử tra từ', () => {
  it('có ngữ cảnh bài: POST lịch sử đúng 1 lần {word, cefr, gloss}; đường ghi vết ôn cũ vẫn chạy', async () => {
    asLoggedIn();
    await renderWordLookup({
      word: 'serene',
      context: { articleId: 'article-1', segmentIndex: 2, sentence: 'A serene lake.' },
    });
    expect(container.textContent).toContain('yên bình');

    const posts = historyPosts();
    expect(posts).toHaveLength(1);
    expect(posts[0].body).toEqual({ word: 'serene', cefr: 'B1', gloss: 'yên bình' });

    const lookups = fetchCalls.filter(
      (c) => c.url === '/api/vocab/lookups' && c.method === 'POST',
    );
    expect(lookups).toHaveLength(1);
    expect(localStorage.getItem(DICTIONARY_HISTORY_STORAGE_KEY)).toBeNull();
  });

  it('không ngữ cảnh (Thống kê/Sổ từ): vẫn ghi lịch sử server đúng 1 lần', async () => {
    asLoggedIn();
    await renderWordLookup({ word: 'serene' });
    expect(container.textContent).toContain('yên bình');
    expect(historyPosts()).toHaveLength(1);
    expect(historyPosts()[0].body).toEqual({ word: 'serene', cefr: 'B1', gloss: 'yên bình' });
  });

  it('khách: ghi localStorage đúng 1 mục, KHÔNG gọi API lịch sử', async () => {
    asGuest();
    await renderWordLookup({
      word: 'serene',
      context: { articleId: 'article-1', segmentIndex: 0, sentence: 'A serene lake.' },
    });
    expect(container.textContent).toContain('yên bình');

    const raw = localStorage.getItem(DICTIONARY_HISTORY_STORAGE_KEY);
    const local = raw ? JSON.parse(raw) : [];
    expect(local).toHaveLength(1);
    expect(local[0].word).toBe('serene');
    expect(local[0].count).toBe(1);
    expect(local[0].cefr).toBe('B1');
    expect(local[0].gloss).toBe('yên bình');
    expect(historyPosts()).toHaveLength(0);
  });

  it('tra không thấy → không ghi lịch sử (server lẫn local)', async () => {
    asLoggedIn();
    await renderWordLookup({ word: 'zzzqx' });
    expect(container.textContent).toContain('Chưa có nghĩa của từ này');
    expect(historyPosts()).toHaveLength(0);
    expect(localStorage.getItem(DICTIONARY_HISTORY_STORAGE_KEY)).toBeNull();
  });
});

describe('B8 — WordPopup (popup trong game): Lưu + lịch sử + audio', () => {
  it('hiện nút Lưu; bấm → POST favorite {saved:true} → nút thành Đã lưu; ghi lịch sử 1 lần', async () => {
    asLoggedIn();
    await renderWordPopup('serene');
    expect(container.textContent).toContain('yên bình');

    const saveButton = findButtonByText('Lưu từ này');
    expect(saveButton).toBeTruthy();

    await act(async () => {
      saveButton!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    await flush(2);

    const favPosts = fetchCalls.filter(
      (c) => c.url.includes('/favorite') && c.method === 'POST',
    );
    expect(favPosts).toHaveLength(1);
    expect(favPosts[0].url).toContain('/api/vocab/words/serene/favorite');
    expect(favPosts[0].body).toEqual({ saved: true });
    expect(findButtonByText('Đã lưu — bấm để bỏ lưu')).toBeTruthy();

    const posts = historyPosts();
    expect(posts).toHaveLength(1);
    expect(posts[0].body).toEqual({ word: 'serene', cefr: 'B1', gloss: 'yên bình' });
  });

  it('từ đã lưu từ trước (GET favorite = true) → mở popup đã hiện Đã lưu', async () => {
    favoriteSaved = true;
    asLoggedIn();
    await renderWordPopup('serene');
    expect(container.textContent).toContain('yên bình');
    expect(findButtonByText('Đã lưu — bấm để bỏ lưu')).toBeTruthy();
  });

  it('tra không thấy trong game → không ghi lịch sử, không hiện nút Lưu', async () => {
    asLoggedIn();
    await renderWordPopup('zzzqx');
    expect(container.textContent).toContain('Chưa có nghĩa của từ');
    expect(historyPosts()).toHaveLength(0);
    expect(findButtonByText('Lưu từ này')).toBeUndefined();
  });
});

describe('B8 — trạng thái audio trung thực ở các popup', () => {
  it('WordLookup: từ không audio → hiện "Chưa có audio"; từ có audio → không hiện, có nút phát âm', async () => {
    asLoggedIn();
    await renderWordLookup({ word: 'serene' });
    expect(container.textContent).toContain('Chưa có audio cho từ này');
    expect(container.querySelector('button[aria-label="Phát âm: Phát âm"]')).toBeNull();

    clearSessionWordCache();
    await renderWordLookup({ word: 'vivid' });
    expect(container.textContent).toContain('sống động');
    expect(container.textContent).not.toContain('Chưa có audio');
    expect(container.querySelector('button[aria-label="Phát âm: Phát âm"]')).not.toBeNull();
  });

  it('DictionaryPage: từ không audio (audio_url=null) → hiện "Chưa có audio" thay cho nút nghe', async () => {
    asLoggedIn();
    await act(async () => {
      root.render(
        createElement(
          MemoryRouter,
          { initialEntries: ['/dictionary?word=serene'] },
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
    expect(container.textContent).toContain('yên bình');
    expect(container.textContent).toContain('Chưa có audio cho từ này');
    expect(container.querySelector('button[aria-label="Phát âm: Phát âm"]')).toBeNull();
  });

  it('WordPopup: từ không audio → hiện "Chưa có audio"; từ có audio → không hiện, có nút phát âm', async () => {
    asLoggedIn();
    await renderWordPopup('serene');
    expect(container.textContent).toContain('Chưa có audio cho từ này');
    expect(container.querySelector('button[aria-label="Phát âm"]')).toBeNull();

    act(() => root.unmount());
    root = createRoot(container);
    clearSessionWordCache();
    await renderWordPopup('vivid');
    expect(container.textContent).toContain('sống động');
    expect(container.textContent).not.toContain('Chưa có audio');
    expect(container.querySelector('button[aria-label="Phát âm"]')).not.toBeNull();
  });
});
