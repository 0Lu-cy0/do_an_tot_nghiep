// @vitest-environment jsdom
/**
 * Test bố cục đợt APP-LAYOUT 2026-10-26 (nới khung + cân cột):
 *
 *  1. LearnPage: thẻ "Cài đặt nhanh" nằm CÙNG cột (cùng phần tử
 *     cha trực tiếp) với thẻ "Hôm nay" ở cột trái; thẻ "Nguồn từ
 *     cho phiên mới" ở cột riêng bên phải — trước đây Cài đặt
 *     nhanh nằm dưới Nguồn từ, cột trái để lại hố trống ~500px.
 *  2. ListPage: lưới thẻ có bậc 2xl 4 cột; mỗi thẻ là flex-col
 *     h-full, nút "Luyện tập" được ghim đáy bằng mt-auto và mọi
 *     thẻ (kể cả "chưa học") đều có vùng trạng thái dự trữ
 *     min-h — khoá phần LỚP BỐ CỤC, logic tiến trình từ API do
 *     listPageProgressStatus.test.tsx khoá riêng.
 *  3. StatsPage: banner độ chính xác dạng hàng ngang chứa luôn
 *     4 số tổng quan (buổi/bài/WPM/thời gian) và mỗi nhãn chỉ
 *     xuất hiện ĐÚNG một lần trên trang (hàng thẻ tổng quan cũ
 *     đã bỏ, không trùng lặp).
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, Routes, Route } from 'react-router-dom';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock('../../services/vocab', () => {
  class VocabApiError extends Error {
    status: number;
    code: string;
    constructor(status: number, code: string, message: string) {
      super(message);
      this.name = 'VocabApiError';
      this.status = status;
      this.code = code;
    }
  }
  return {
    VocabApiError,
    getToday: vi.fn(),
    getStats: vi.fn(),
    getProgress: vi.fn(),
    getTags: vi.fn(),
    getVocabSettings: vi.fn(),
    updateVocabSettings: vi.fn(),
    createSession: vi.fn(),
    getSession: vi.fn(),
    submitItemResult: vi.fn(),
    completeSession: vi.fn(),
    abandonSession: vi.fn(),
  };
});

import * as vocabApi from '../../services/vocab';
import LearnPage from '../../pages/LearnPage';
import ListPage from '../../pages/ListPage';
import StatsPage from '../../pages/StatsPage';
import { useVocabStore } from '../../stores/useVocabStore';

const api = vocabApi as unknown as Record<string, ReturnType<typeof vi.fn>>;

let container: HTMLDivElement;
let root: Root;

function mount(node: React.ReactNode) {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  return act(async () => {
    root.render(node as React.ReactElement);
  });
}

afterEach(async () => {
  await act(async () => {
    root?.unmount();
  });
  container?.remove();
  vi.unstubAllGlobals();
});

describe('APP-LAYOUT — LearnPage cân cột', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useVocabStore.setState({
      today: null,
      settings: null,
      stats: null,
      progress: null,
      tagCatalog: null,
      tagCatalogStatus: 'idle',
      selectedTags: [],
      session: null,
      items: [],
      stageWrong: 0,
      stageStartedAt: null,
      feedback: null,
      submitting: false,
      loading: false,
      error: null,
    });
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({ ok: true, json: async () => [] })),
    );
    api.getVocabSettings.mockResolvedValue({
      newPerDay: 15,
      reviewRatio: 2,
      easyMaxWrong: 0,
      goodMaxWrong: 3,
      hardMaxWrong: 6,
      cefrLevels: ['A1', 'A2'],
    });
    api.getTags.mockResolvedValue({ tags: [] });
    api.getProgress.mockResolvedValue(null);
    api.getStats.mockResolvedValue(null);
    api.getToday.mockResolvedValue({
      date: '2026-10-26',
      openSession: null,
      dueCount: 3,
      lookupPending: 0,
      todaySession: null,
      counts: { learning: 40, mastered: 3, saved: 5, wrong: 7 },
    });
  });

  it('Cài đặt nhanh cùng cột với Hôm nay; Nguồn từ ở cột riêng', async () => {
    await mount(
      createElement(
        MemoryRouter,
        { initialEntries: ['/learn'] },
        createElement(
          Routes,
          null,
          createElement(Route, { path: '/learn', element: createElement(LearnPage) }),
        ),
      ),
    );
    await act(async () => {});

    const today = container.querySelector('section[aria-label="Hôm nay"]');
    const quick = container.querySelector('section[aria-label="Cài đặt nhanh"]');
    const source = container.querySelector('section[aria-label="Nguồn từ cho phiên mới"]');
    expect(today).not.toBeNull();
    expect(quick).not.toBeNull();
    expect(source).not.toBeNull();
    // Cùng phần tử cha trực tiếp = cùng cột trái.
    expect(quick!.parentElement).toBe(today!.parentElement);
    // Nguồn từ ở cột khác.
    expect(source!.parentElement).not.toBe(today!.parentElement);
  });
});

describe('APP-LAYOUT — ListPage lưới + thẻ đều nhau', () => {
  const ARTICLES = [
    {
      id: 'a1',
      title: 'Bài đang học dở',
      createdAt: '2026-10-23T00:00:00.000Z',
      segmentCount: 37,
      durationSeconds: 101,
      difficulty: null,
      progress: { segmentIndex: 12, completed: false },
    },
    {
      id: 'a2',
      title: 'Bài chưa học',
      createdAt: '2026-10-21T00:00:00.000Z',
      segmentCount: 10,
      durationSeconds: 30,
      difficulty: null,
      progress: null,
    },
  ];

  beforeEach(() => {
    localStorage.clear();
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: unknown) => {
        const url = String(input);
        if (url.includes('/api/practice/next-suggestion')) {
          return { ok: true, status: 200, json: async () => [] } as Response;
        }
        if (url.endsWith('/api/practice')) {
          return { ok: true, status: 200, json: async () => ARTICLES } as Response;
        }
        return { ok: false, status: 404, json: async () => ({}) } as Response;
      }),
    );
  });

  it('lưới có bậc 2xl 4 cột; thẻ flex-col h-full, nút ghim đáy, vùng trạng thái dự trữ', async () => {
    await mount(
      createElement(MemoryRouter, null, createElement(ListPage)),
    );
    await act(async () => {});

    const cards = [...container.querySelectorAll('article')];
    expect(cards.length).toBe(2);
    const grid = cards[0].parentElement;
    expect(grid?.className).toContain('2xl:grid-cols-4');
    expect(grid?.className).toContain('xl:grid-cols-3');

    for (const card of cards) {
      expect(card.className).toContain('flex');
      expect(card.className).toContain('h-full');
      expect(card.className).toContain('flex-col');
      // Vùng trạng thái dự trữ chiều cao tối thiểu có ở mọi thẻ.
      expect(card.querySelector('[class*="min-h-[2.75rem]"]')).not.toBeNull();
      // Nút Luyện tập nằm trong khối mt-auto (ghim đáy thẻ).
      const btn = [...card.querySelectorAll('button')].find(
        (b) => b.textContent?.trim() === 'Luyện tập',
      );
      expect(btn).toBeDefined();
      expect(btn!.parentElement?.className).toContain('mt-auto');
    }
  });
});

describe('APP-LAYOUT — StatsPage banner hàng ngang', () => {
  beforeEach(() => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: unknown) => {
        const url = String(input);
        if (url.includes('/api/practice/stats/summary')) {
          return {
            ok: true,
            status: 200,
            json: async () => ({
              totalAttempts: 12,
              articlesPracticed: 5,
              averageAccuracy: 91.8,
              averageWpm: 42,
              totalDurationSeconds: 3661,
              totalWords: 1000,
              correctWords: 918,
              wrongWords: 82,
              lastPracticedAt: '2026-10-26T10:00:00.000Z',
            }),
          } as Response;
        }
        return { ok: false, status: 404, json: async () => ({}) } as Response;
      }),
    );
  });

  it('4 số tổng quan nằm trong banner độ chính xác và không trùng lặp ở hàng thẻ cũ', async () => {
    await mount(
      createElement(MemoryRouter, null, createElement(StatsPage)),
    );
    await act(async () => {});

    const accuracy = [...container.querySelectorAll('div')].find(
      (d) => d.textContent?.trim() === '91,8%' || d.textContent?.trim() === '91.8%',
    );
    expect(accuracy).toBeDefined();
    // Leo lên khối banner: phần tử tổ tiên đầu tiên chứa CẢ nhãn
    // "Độ chính xác trung bình" LẪN các số tổng quan dàn bên phải.
    let banner: HTMLElement | null = accuracy!.parentElement as HTMLElement;
    while (
      banner &&
      !(
        banner.textContent?.includes('Độ chính xác trung bình') &&
        banner.textContent?.includes('Buổi đã luyện')
      )
    ) {
      banner = banner.parentElement as HTMLElement;
    }
    expect(banner).not.toBeNull();
    for (const label of ['Buổi đã luyện', 'Bài đã luyện', 'Tốc độ trung bình', 'Tổng thời gian luyện']) {
      expect(banner!.textContent).toContain(label);
      // Mỗi nhãn chỉ xuất hiện đúng một lần trên toàn trang.
      const exact = [...container.querySelectorAll('dt, div')].filter(
        (el) => el.childElementCount === 0 && el.textContent?.trim() === label,
      );
      expect(exact.length).toBe(1);
    }
  });
});
