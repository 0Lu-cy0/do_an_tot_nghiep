// @vitest-environment jsdom
/**
 * Test PERF preload phát âm từ (đợt tối ưu hiệu năng 2026-10-26):
 *
 * Khi thẻ kết quả từ điển (DictionaryPage) hiển thị với audio_url,
 * một Audio element phải được tạo SẴN với preload='auto' + src đúng
 * TRƯỚC khi người dùng bấm; cú bấm phát phải gọi play() trên CHÍNH
 * element đã preload đó (không tạo element mới lạnh tại cú bấm).
 *
 * Khuôn mock Audio theo useAudioModeSwitchC10.test.ts: class giả ghi
 * lại mọi instance qua vi.stubGlobal('Audio', ...).
 *
 * Phạm vi: khẳng định tự động ở DictionaryPage (điểm có khuôn harness
 * sẵn từ dictionaryPageHistory.test.tsx). Hai điểm còn lại dùng cùng
 * một mẫu code — WordLookup.PronunciationButton và WordPopup.playAudio
 * — kiểm bằng vòng trực quan khi kiểm chứng live.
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

const AUDIO_URL = 'https://example.org/resilient.mp3';

const LOOKUP_BODY = {
  word: 'resilient',
  phonetic: '/rɪˈzɪliənt/',
  audio_url: AUDIO_URL,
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

function stubFetch() {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (rawUrl: unknown, opts?: { method?: string }) => {
      const url = String(rawUrl);
      const method = opts?.method ?? 'GET';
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
      if (url.startsWith('/api/dictionary/history') && method === 'GET') {
        return respond(200, { items: [] });
      }
      if (url === '/api/dictionary/history' && method === 'POST') {
        return respond(201, { item: null });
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
        ),
      ),
    );
  });
  await flush();
}

beforeEach(() => {
  FakeAudio.instances = [];
  vi.stubGlobal('Audio', FakeAudio);
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  localStorage.clear();
  clearSessionWordCache();
  useAuthStore.setState({ account: null, isAuthenticated: false, isLoading: false });
  stubFetch();
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

describe('DictionaryPage — preload phát âm (PERF)', () => {
  it('thẻ kết quả hiển thị → Audio preload=auto + src đúng đã tạo TRƯỚC khi bấm; bấm → play trên chính element đó, không tạo mới', async () => {
    await renderPage('/dictionary?word=resilient');
    expect(container.textContent).toContain('kiên cường');

    // Trước khi bấm: đã có đúng 1 element được preload với src đúng.
    expect(FakeAudio.instances).toHaveLength(1);
    const preloaded = FakeAudio.instances[0];
    expect(preloaded.src).toBe(AUDIO_URL);
    expect(preloaded.preload).toBe('auto');
    expect(preloaded.play).not.toHaveBeenCalled();

    const playButton = container.querySelector('button[aria-label="Phát âm: Phát âm"]');
    expect(playButton).not.toBeNull();

    // Đặt currentTime lệch để khẳng định cú bấm reset về 0 trên element cũ.
    preloaded.currentTime = 3;
    await act(async () => {
      playButton!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    await flush(2);

    // Không tạo element mới; play gọi trên element đã preload, từ đầu.
    expect(FakeAudio.instances).toHaveLength(1);
    expect(preloaded.play).toHaveBeenCalledTimes(1);
    expect(preloaded.currentTime).toBe(0);
    // Callbacks hiện có vẫn được gắn tại lúc phát.
    expect(typeof preloaded.onended).toBe('function');
    expect(typeof preloaded.onerror).toBe('function');
  });
});
