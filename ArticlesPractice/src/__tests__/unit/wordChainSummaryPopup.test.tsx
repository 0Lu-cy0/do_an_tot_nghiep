// @vitest-environment jsdom
/**
 * Test sửa lỗi live 2026-10-28 — popup tra nghĩa ở màn TỔNG KẾT
 * Nối Từ (và các bề mặt xem lại chuỗi ngoài trận):
 *
 * Gốc lỗi: trong trận, GameScreen truyền onOpenWordPopup vào
 * WordChainDisplay nên chip bấm được; ở ResultsScreen prop này
 * không được truyền, danh sách "Từ đã gặp"/"Từ bị chặn" là <span>
 * tĩnh, và nhánh chip thường (không chainMeta) của
 * WordChainDisplay vốn render <span> vô điều kiện — bấm vào từ
 * không mở được WordPopup. ProfileScreen (xem lại Daily) cùng thiếu.
 *
 * Khoá hành vi:
 *  (a) WordChainDisplay chuỗi thường: có onOpenWordPopup → chip là
 *      <button>, click gọi handler đúng từ + anchor; không prop →
 *      không có button nào.
 *  (b) ResultsScreen (ván có cấp): click chip trong "Chuỗi từ" →
 *      WordPopup hiện đúng từ; click từ trong "Từ đã gặp trong ván"
 *      và "Từ bị chặn trong ván" → popup hiện; đóng popup được.
 *  (c) ProfileScreen mục Daily: mở ngày đã chơi, click chip trong
 *      chuỗi xem lại → popup hiện.
 *
 * Tra từ được stub ở tầng fetch (đúng mẫu dictionaryPopupB8):
 * endpoint lookup trả thân từ điển thật để WordPopup vào success.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, Route, Routes } from 'react-router-dom';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

import WordChainDisplay from '../../components/wordchain/WordChainDisplay';
import ResultsScreen from '../../components/wordchain/ResultsScreen';
import ProfileScreen from '../../components/wordchain/ProfileScreen';
import { useWordChainStore } from '../../stores/wordChainStore';
import { useAuthStore } from '../../stores/useAuthStore';
import { clearSessionWordCache } from '../../hooks/useWordNavigation';

const USER = {
  id: 'u1', displayName: 'Người Chơi', avatar: '😀',
  rp: 0, tier: 'Đồng', level: 4, rankName: 'Đồng IV', progress: 0,
  wins: 0, bestStreak: 0, totalWords: 0,
} as any;

const LOOKUP_BODIES: Record<string, unknown> = {
  apple: {
    word: 'apple', phonetic: '/ˈæp.əl/', audio_url: null,
    definitions: [{ pos: 'noun', meaning_en: 'a round fruit', meaning_vi: 'quả táo', example: null }],
    cefr_level: 'A1', source: 'test',
  },
  egg: {
    word: 'egg', phonetic: '/eɡ/', audio_url: null,
    definitions: [{ pos: 'noun', meaning_en: 'an oval object laid by a bird', meaning_vi: 'quả trứng', example: null }],
    cefr_level: 'A1', source: 'test',
  },
  dog: {
    word: 'dog', phonetic: '/dɒɡ/', audio_url: null,
    definitions: [{ pos: 'noun', meaning_en: 'a domestic animal', meaning_vi: 'con chó', example: null }],
    cefr_level: 'A1', source: 'test',
  },
  walked: {
    word: 'walked', phonetic: '/wɔːkt/', audio_url: null,
    definitions: [{ pos: 'verb', meaning_en: 'past of walk', meaning_vi: 'đã đi bộ', example: null }],
    cefr_level: 'A1', source: 'test',
  },
};

function stubFetch() {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (rawUrl: unknown) => {
      const url = String(rawUrl);
      const respond = (status: number, payload: unknown) => ({
        status,
        ok: status >= 200 && status < 300,
        json: async () => payload,
      });
      if (url.startsWith('/api/wordchain/words/lookup')) {
        const word = new URLSearchParams(url.split('?')[1] ?? '').get('word') ?? '';
        const body = LOOKUP_BODIES[word];
        return body ? respond(200, body) : respond(404, {});
      }
      if (url === '/api/wordchain/daily/me') {
        return respond(200, {
          streak: { current: 1, longest: 1, playedToday: true },
          days: [{ dateKey: '2026-10-28', level: 'A2', attempts: 1, bestChainLength: 2 }],
        });
      }
      if (url.startsWith('/api/wordchain/daily/2026-10-28')) {
        return respond(200, {
          dateKey: '2026-10-28',
          dayNumber: 1,
          levels: [
            {
              level: 'A2',
              startWord: 'apple',
              attempts: [
                {
                  chainLength: 2, totalWords: 2, rareConnections: 0, lifelinesUsed: 0,
                  durationMs: 60_000, wordChain: ['apple', 'egg'],
                  createdAt: '2026-10-28T03:00:00.000Z',
                },
              ],
            },
          ],
        });
      }
      if (url.startsWith('/api/wordchain/leaderboard/week')) {
        return respond(200, {
          week: { which: 'current', startKey: '2026-10-26', endKey: '2026-11-01' },
          totalPlayers: 0, entries: [], me: null,
        });
      }
      if (url === '/api/dictionary/history') return respond(201, { item: null });
      return respond(404, {});
    }),
  );
}

let container: HTMLDivElement;
let root: Root;

async function flush(times = 5) {
  for (let i = 0; i < times; i += 1) {
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
  }
}

function mount(el: React.ReactElement) {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => {
    root.render(el);
  });
  return container;
}

async function click(el: Element) {
  await act(async () => {
    el.dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: 120, clientY: 80 } as MouseEventInit));
  });
  await flush();
}

function buttonByAria(el: HTMLElement, label: string): HTMLButtonElement | undefined {
  return Array.from(el.querySelectorAll('button')).find(
    (b) => b.getAttribute('aria-label') === label,
  ) as HTMLButtonElement | undefined;
}

beforeEach(() => {
  localStorage.clear();
  clearSessionWordCache();
  useAuthStore.setState({ account: null, isAuthenticated: false, isLoading: false });
  stubFetch();
});

afterEach(() => {
  act(() => root?.unmount());
  container?.remove();
  vi.unstubAllGlobals();
});

// ─── (a) WordChainDisplay — nhánh chip thường ───────────────

describe('WordChainDisplay — chip thường (không chainMeta) mở popup', () => {
  it('có onOpenWordPopup → chip là button; click gọi handler đúng từ + anchor click', async () => {
    const handler = vi.fn();
    useWordChainStore.setState({ players: [], chainMeta: [] } as any);
    const el = mount(
      createElement(WordChainDisplay, { chain: ['apple', 'egg'], onOpenWordPopup: handler }),
    );

    const chip = buttonByAria(el, 'Từ egg. Bấm để xem nghĩa.');
    expect(chip, 'chip thường phải thành button khi có onOpenWordPopup').toBeDefined();
    expect(chip!.className).toContain('cursor-pointer');

    await click(chip!);
    expect(handler).toHaveBeenCalledTimes(1);
    expect(handler).toHaveBeenCalledWith('egg', { x: 120, y: 80 });
  });

  it('KHÔNG có onOpenWordPopup → không có button nào, chip giữ dạng tĩnh', () => {
    useWordChainStore.setState({ players: [], chainMeta: [] } as any);
    const el = mount(createElement(WordChainDisplay, { chain: ['apple', 'egg'] }));
    expect(el.querySelectorAll('button')).toHaveLength(0);
    expect(el.textContent).toContain('apple');
    expect(el.textContent).toContain('egg');
  });
});

// ─── (b) ResultsScreen ──────────────────────────────────────

describe('ResultsScreen — bấm từ ở màn tổng kết mở WordPopup', () => {
  function renderResults() {
    useWordChainStore.setState({
      user: USER,
      results: [{ userId: 'u1', isBot: false, placement: 1, wordsCount: 2 }],
      resultWordChain: ['apple', 'egg'],
      gameMode: 'vocab_practice',
      players: [],
      levelCap: 'A2',
      chainMeta: [
        { word: 'apple', level: 'A1', viaLifeline: false, rareConnection: false, segment: 1 },
        { word: 'egg', level: 'A1', viaLifeline: false, rareConnection: false, segment: 1 },
      ],
      gradedStats: { chainBreaks: 0, lifelinesUsed: 0, rareConnections: 0, botThinEndings: 0 },
      playedWords: [
        { word: 'dog', level: 'A1', meaningVi: 'con chó', isNewForPlayer: true, viaLifeline: false, rareConnection: false, segment: 1 },
      ],
      myBlockedWords: [{ word: 'walked', code: 'NOT_LEMMA', lemma: 'walk' }],
      activeDaily: null,
      dailyInfo: null,
      resultDurationMs: null,
      challenge: null,
    } as any);
    return mount(
      createElement(
        MemoryRouter,
        { initialEntries: ['/'] },
        createElement(
          Routes,
          null,
          createElement(Route, { path: '/', element: createElement(ResultsScreen) }),
        ),
      ),
    );
  }

  it('click chip trong "Chuỗi từ" → WordPopup hiện đúng từ + nghĩa; đóng popup được', async () => {
    const el = renderResults();
    const chip = buttonByAria(el, 'Từ egg, cấp A1. Bấm để xem nghĩa.');
    expect(chip, 'chip chuỗi ở màn tổng kết phải bấm được').toBeDefined();

    await click(chip!);
    const popup = el.querySelector('[data-word-popup="egg"]');
    expect(popup, 'WordPopup của "egg" phải xuất hiện').not.toBeNull();
    expect(el.textContent).toContain('quả trứng');

    const closeBtn = Array.from(el.querySelectorAll('button')).find(
      (b) => b.getAttribute('aria-label') === 'Đóng tra từ',
    );
    expect(closeBtn).toBeDefined();
    await click(closeBtn!);
    expect(el.querySelector('[data-word-popup="egg"]')).toBeNull();
  });

  it('click từ trong "Từ đã gặp trong ván" → popup hiện đúng từ đó', async () => {
    const el = renderResults();
    expect(el.textContent).toContain('Từ đã gặp trong ván (1)');
    const wordBtn = buttonByAria(el, 'Từ dog. Bấm để xem nghĩa.');
    expect(wordBtn, 'từ đã gặp phải là button bấm được').toBeDefined();

    await click(wordBtn!);
    expect(el.querySelector('[data-word-popup="dog"]')).not.toBeNull();
    expect(el.textContent).toContain('con chó');
  });

  it('click từ trong "Từ bị chặn trong ván" → popup hiện; dòng "→ dạng gốc" giữ nguyên', async () => {
    const el = renderResults();
    expect(el.textContent).toContain('Từ bị chặn trong ván (1)');
    expect(el.textContent).toContain('→ dạng gốc: walk');
    const wordBtn = buttonByAria(el, 'Từ walked. Bấm để xem nghĩa.');
    expect(wordBtn, 'từ bị chặn phải là button bấm được').toBeDefined();

    await click(wordBtn!);
    expect(el.querySelector('[data-word-popup="walked"]')).not.toBeNull();
    expect(el.textContent).toContain('đã đi bộ');
  });
});

// ─── (c) ProfileScreen — xem lại Daily ──────────────────────

describe('ProfileScreen — xem lại Daily: bấm chip trong chuỗi mở WordPopup', () => {
  it('mở ngày đã chơi → click chip chuỗi xem lại → popup hiện đúng từ', async () => {
    useWordChainStore.setState({
      user: USER,
      matchHistory: [],
      leaderboard: [],
      leaderboardError: null,
      myRank: null,
      players: [],
      chainMeta: [],
      loadUser: vi.fn(),
      loadLeaderboard: vi.fn(),
    } as any);
    const el = mount(createElement(MemoryRouter, null, createElement(ProfileScreen)));
    await flush();

    const dayToggle = Array.from(el.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Xem lại'),
    );
    expect(dayToggle, 'phải có nút Xem lại của ngày Daily đã chơi').toBeDefined();
    await click(dayToggle!);
    expect(el.textContent).toContain('từ mở đầu: apple');

    const chip = buttonByAria(el, 'Từ egg. Bấm để xem nghĩa.');
    expect(chip, 'chip chuỗi Daily xem lại phải bấm được').toBeDefined();
    await click(chip!);
    expect(el.querySelector('[data-word-popup="egg"]')).not.toBeNull();
    expect(el.textContent).toContain('quả trứng');
  });
});
