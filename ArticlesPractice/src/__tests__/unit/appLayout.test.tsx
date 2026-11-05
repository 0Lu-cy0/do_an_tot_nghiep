// @vitest-environment jsdom
/**
 * Test bố cục đợt APP-LAYOUT 2026-10-26 (nới khung + cân cột):
 *
 *  1. LearnPage: bố cục của đợt LEARN-LAYOUT (user duyệt
 *     Cách 1, 2026-11-04 — thay hợp đồng 2 cột chủ chốt
 *     2026-10-27): thẻ hero "Hôm nay" đã gộp thông tin Đến
 *     hạn ôn (xoá hẳn thẻ Đến hạn ôn độc lập + nút trùng)
 *     → hàng toggle 3 mục phụ (Nguồn từ / Cài đặt nhanh /
 *     Tiến độ & thói quen) → vùng panel luôn mount, inactive
 *     ẩn bằng `hidden`. Lý do đổi: gom có logic — trang cũ
 *     dài, hai nút chính trùng hành động, mục phụ chiếm mặt
 *     tiền thường trực. Bổ sung 23:25 cùng ngày (user duyệt
 *     Cách 1): ở ≥lg vùng nội dung là lưới cột chính 8/12 +
 *     cột hông phải 4/12 chứa Sổ từ trong khung sticky
 *     top-24; dưới lg là một cột theo thứ tự DOM Hôm nay →
 *     Sổ từ → toggle → panel.
 *  2. ListPage: lưới thẻ — bậc 2xl 4 cột của APP-LAYOUT đã được
 *     Da-4 chặng 1 (7.3b) thay bằng auto-fill minmax(280px,1fr)
 *     (vòng 2 thẻ gần vuông 2026-10-27 nâng từ 240px lên 280px)
 *     để số cột theo bề rộng cột chính thật khi có ContextRail;
 *     mỗi thẻ là flex-col h-full, nút "Luyện tập" được ghim đáy
 *     bằng mt-auto và mọi thẻ (kể cả "chưa học") đều có vùng
 *     trạng thái dự trữ min-h — khoá phần LỚP BỐ CỤC, logic tiến
 *     trình từ API do listPageProgressStatus.test.tsx khoá riêng.
 *  3. StatsPage: dải chỉ số hợp nhất (STATS-LAYOUT
 *     2026-11-05, user duyệt Cách 1 — thay lưới bento Da-4
 *     chặng 2): cả 8 số tổng quan nằm trong CÙNG một thẻ dải
 *     và mỗi nhãn vẫn chỉ xuất hiện ĐÚNG một lần trên trang
 *     (không số nào hiện trùng hai lần).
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

describe('LEARN-LAYOUT — LearnPage cột chính + cột hông Sổ từ', () => {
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

  it('hero gộp → Sổ từ trong khung hông sticky → toggle + 3 panel; không còn thẻ Đến hạn ôn, cột chủ span 7/5 hay order-*', async () => {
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
    const books = container.querySelector('section[aria-label="Các sổ từ"]');
    const habits = container.querySelector('section[aria-label="Thói quen học"]');
    const progressMap = container.querySelector('section[aria-label="Bản đồ tiến độ"]');
    expect(today).not.toBeNull();
    expect(quick).not.toBeNull();
    expect(source).not.toBeNull();
    expect(books).not.toBeNull();
    expect(habits).not.toBeNull();
    expect(progressMap).not.toBeNull();
    // Thẻ "Đến hạn ôn" độc lập đã bị xoá hẳn — số từ đến hạn
    // (fixture: 3) nay là chỉ số trong hero đã gộp.
    expect(container.querySelector('section[aria-label="Đến hạn ôn"]')).toBeNull();
    expect(today!.textContent).toContain('Đến hạn ôn hôm nay');
    expect(today!.textContent).toContain('3 từ');

    // Thứ tự DOM (thứ tự hiển thị ở mobile): Hôm nay → Sổ từ →
    // Nguồn từ → Cài đặt nhanh → Bản đồ tiến độ → Thói quen.
    const sections = [...container.querySelectorAll('section')];
    const idx = (el: Element | null) => sections.indexOf(el as HTMLElement);
    expect(idx(today)).toBeLessThan(idx(books));
    expect(idx(books)).toBeLessThan(idx(source));
    expect(idx(source)).toBeLessThan(idx(quick));
    expect(idx(quick)).toBeLessThan(idx(progressMap));
    expect(idx(progressMap)).toBeLessThan(idx(habits));

    // Cấu trúc vùng nội dung: ở mobile là flex một cột; ở ≥lg
    // là lưới 12 cột gồm CỘT CHÍNH 8/12 (hero là con trực tiếp,
    // mang lg:col-span-8) + CỘT HÔNG 4/12 — khác lưới 2 cột chủ
    // 27/10 ở chỗ không còn div cột chủ span 7/5 và Sổ từ không
    // nằm trong cột chính mà trong khung hông riêng.
    const stack = today!.parentElement;
    expect(stack!.className).toContain('flex-col');
    expect(stack!.className).toContain('lg:grid-cols-12');
    expect((today!.className ?? '').split(/\s+/)).toContain('lg:col-span-8');

    // Sổ từ nằm trong khung cột hông sticky (con trực tiếp của
    // vùng nội dung, bắc sang cột 9–12), không còn là con trực
    // tiếp dạng dải ngang của cột chính.
    const rail = books!.parentElement;
    expect(rail).not.toBe(stack);
    expect(rail!.parentElement).toBe(stack);
    const railTokens = (rail?.className ?? '').split(/\s+/);
    expect(railTokens).toContain('lg:col-span-4');
    expect(railTokens).toContain('lg:col-start-9');
    expect(railTokens).toContain('lg:sticky');
    expect(railTokens).toContain('lg:top-24');

    expect(source!.parentElement?.id).toBe('learn-panel-sources');
    expect(quick!.parentElement?.id).toBe('learn-panel-quick');
    expect(progressMap!.parentElement?.id).toBe('learn-panel-progress');
    expect(habits!.parentElement?.id).toBe('learn-panel-progress');
    expect(source!.parentElement!.parentElement).toBe(stack);
    expect(quick!.parentElement!.parentElement).toBe(stack);
    expect(progressMap!.parentElement!.parentElement).toBe(stack);
    for (const s of sections) {
      // Kiểm theo TOKEN class (không dùng toContain('order-')
      // vì chuỗi đó nằm trong chính 'border-'). Hợp đồng mới
      // cấm span 7/5 của 2 cột chủ cũ và order-*; span 8 của
      // cột chính hiện tại là hợp lệ nên không cấm col-span
      // nói chung nữa.
      const tokens = s.className.split(/\s+/);
      expect(tokens).not.toContain('lg:col-span-7');
      expect(tokens).not.toContain('lg:col-span-5');
      expect(tokens.some((t) => t.startsWith('order-'))).toBe(false);
    }

    // Trạng thái panel theo fixture (chưa có phiên, chưa xong
    // phiên hôm nay → sources TỰ MỞ; quick/progress đóng nhưng
    // vẫn mount trong DOM).
    expect(source!.parentElement!.className).not.toContain('hidden');
    expect(quick!.parentElement!.className).toContain('hidden');
    expect(progressMap!.parentElement!.className).toContain('hidden');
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

  it('lưới thẻ auto-fill theo bề rộng cột chính; thẻ flex-col h-full, nút ghim đáy, vùng trạng thái dự trữ', async () => {
    await mount(
      createElement(MemoryRouter, null, createElement(ListPage)),
    );
    await act(async () => {});

    const cards = [...container.querySelectorAll('article')];
    expect(cards.length).toBe(2);
    const grid = cards[0].parentElement;
    // Da-4 chặng 1 (7.3b): bỏ bậc viewport cố định xl:3/2xl:4 —
    // ContextRail 320px thu hẹp cột chính ở ≥xl, giữ bậc cũ sẽ
    // cho thẻ ~200px (nav trái + rail). Auto-fill minmax cho số
    // cột đúng ở mọi tổ hợp rail/nav; gap vẫn 16px (H1).
    // Vòng 2 thẻ gần vuông (2026-10-27): cột tối thiểu 240px →
    // 280px để thẻ ngang hơn (tỉ lệ cao/ngang ≤1,10) và hàng nút
    // đủ chỗ cho nhãn "Luyện tập" một dòng — ý đồ "auto-fill
    // theo bề rộng cột chính" giữ nguyên, chỉ đổi giá trị.
    expect(grid?.className).toContain(
      'grid-cols-[repeat(auto-fill,minmax(min(100%,280px),1fr))]',
    );
    expect(grid?.className).toContain('gap-4');

    for (const card of cards) {
      expect(card.className).toContain('flex');
      expect(card.className).toContain('h-full');
      expect(card.className).toContain('flex-col');
      // Vùng trạng thái dự trữ chiều cao tối thiểu có ở mọi thẻ.
      // Thẻ gần vuông (2026-10-27): chiều dự trữ giảm 2.75rem →
      // 2rem vì trạng thái nay là nhãn một hàng + thanh h-1 (ý đồ
      // "mọi thẻ đều có vùng dự trữ" giữ nguyên, chỉ đổi giá trị).
      expect(card.querySelector('[class*="min-h-[2rem]"]')).not.toBeNull();
      // Nút Luyện tập nằm trong khối mt-auto (ghim đáy thẻ).
      const btn = [...card.querySelectorAll('button')].find(
        (b) => b.textContent?.trim() === 'Luyện tập',
      );
      expect(btn).toBeDefined();
      expect(btn!.parentElement?.className).toContain('mt-auto');
    }
  });
});

describe('STATS-LAYOUT — StatsPage dải chỉ số hợp nhất', () => {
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

  it('4 số tổng quan nằm trong cùng thẻ dải với độ chính xác và không trùng lặp trên trang', async () => {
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
