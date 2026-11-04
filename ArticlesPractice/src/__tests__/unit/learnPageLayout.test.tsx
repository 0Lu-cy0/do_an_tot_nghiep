// @vitest-environment jsdom
/**
 * Test bố cục LEARN-LAYOUT (2026-11-04, user duyệt Cách 1) của
 * LearnPage — gom CÓ LOGIC:
 *
 *  1. Thẻ "Đến hạn ôn" độc lập bị xoá: số từ đến hạn là thông tin
 *     nằm trong thẻ hero "Hôm nay" đã gộp, và trên trang chỉ còn
 *     ĐÚNG MỘT nút hành động chính cho mỗi trạng thái (không còn
 *     nút "Học tiếp phiên đang mở" trùng với nút Học tiếp của hero).
 *  2. Ba mục phụ (Nguồn từ / Cài đặt nhanh / Tiến độ & thói quen)
 *     gói vào hàng toggle accordion — panel luôn mount nhưng ẩn
 *     bằng `hidden`, mỗi lúc chỉ mở một panel.
 *  3. Logic tự mở: panel Nguồn từ TỰ MỞ đúng một lần khi today
 *     nạp xong ở trạng thái sắp bắt đầu phiên chính (chưa có
 *     phiên mở, chưa xong phiên hôm nay); có phiên đang mở hoặc
 *     đã xong phiên hôm nay thì giữ đóng; thao tác thủ công của
 *     người dùng sau đó không bị ghi đè.
 *  4. Sổ từ luôn hiện đủ 4 ô — bổ sung 23:25: ở ≥lg Sổ từ nằm
 *     trong CỘT HÔNG PHẢI (khung lg:col-span-4 + sticky top-24,
 *     ô xếp lg:grid-cols-2), cột chính (hero) là lg:col-span-8;
 *     dưới lg thứ tự DOM/thị giác là Hôm nay → Sổ từ → toggle
 *     và lưới ô là grid-cols-2 sm:grid-cols-4 lg:grid-cols-2.
 *
 * Khuôn mock/fixture dùng lại của learnPage.test.ts (mock service
 * vocab ở tầng API + store thật).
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
import { useVocabStore } from '../../stores/useVocabStore';

const api = vocabApi as unknown as Record<string, ReturnType<typeof vi.fn>>;

const SETTINGS = {
  newPerDay: 15,
  reviewRatio: 2,
  easyMaxWrong: 0,
  goodMaxWrong: 3,
  hardMaxWrong: 6,
  cefrLevels: ['A1', 'A2', 'B1', 'B2', 'C1'],
};

const PROGRESS = {
  levels: [
    { level: 'A1', total: 1077, seen: 100, learning: 80, mastered: 20, due: 3 },
    { level: 'A2', total: 1243, seen: 40, learning: 35, mastered: 5, due: 0 },
  ],
  totals: { seen: 140, mastered: 25, dueToday: 3 },
  weekActivity: [
    { date: '2026-10-18', itemsDone: 0, sessions: 0 },
    { date: '2026-10-19', itemsDone: 12, sessions: 1 },
  ],
};

const COUNTS = { learning: 40, mastered: 3, saved: 5, wrong: 7 };

const TODAY_OPEN_SESSION = {
  date: '2026-10-24',
  openSession: { id: 'sess-9', status: 'in_progress', doneItems: 6, totalItems: 18, currentPosition: 6 },
  dueCount: 2,
  lookupPending: 0,
  todaySession: null,
  counts: COUNTS,
};

const TODAY_FRESH = {
  date: '2026-10-24',
  openSession: null,
  dueCount: 5,
  lookupPending: 0,
  todaySession: null,
  counts: COUNTS,
};

const TODAY_DONE = {
  date: '2026-10-24',
  openSession: null,
  dueCount: 0,
  lookupPending: 0,
  todaySession: { id: 'sess-done', status: 'completed' },
  counts: COUNTS,
};

let container: HTMLDivElement;
let root: Root;

async function flush() {
  await act(async () => {});
  await act(async () => {});
}

async function renderLearn() {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => {
    root.render(
      createElement(
        MemoryRouter,
        { initialEntries: ['/learn'] },
        createElement(
          Routes,
          null,
          createElement(Route, { path: '/learn', element: createElement(LearnPage) }),
          createElement(Route, {
            path: '/learn/session/:sessionId',
            element: createElement('div', null, 'TRANG PHIÊN HỌC'),
          })
        )
      )
    );
  });
  // Xả các promise load của store + effect tự mở panel một lần.
  await flush();
  return container;
}

async function click(el: HTMLElement) {
  await act(async () => {
    el.click();
  });
  await flush();
}

/** Nút toggle của hàng accordion (phân biệt bằng aria-controls). */
function toggleButton(label: string): HTMLButtonElement {
  const btn = [...container.querySelectorAll('button')].find(
    (b) =>
      b.textContent?.includes(label) &&
      (b.getAttribute('aria-controls') ?? '').startsWith('learn-panel-')
  );
  if (!btn) throw new Error(`Không thấy nút toggle "${label}"`);
  return btn as HTMLButtonElement;
}

function panel(id: string): HTMLElement | null {
  return container.querySelector(`#learn-panel-${id}`);
}

function panelHidden(id: string): boolean {
  return panel(id)?.classList.contains('hidden') ?? false;
}

function buttonsWith(text: string): HTMLButtonElement[] {
  return [...container.querySelectorAll('button')].filter((b) =>
    b.textContent?.includes(text)
  ) as HTMLButtonElement[];
}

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
    vi.fn(async () => ({ ok: true, json: async () => [] }))
  );
  api.getVocabSettings.mockResolvedValue(SETTINGS);
  api.getTags.mockResolvedValue({ tags: [] });
  api.getProgress.mockResolvedValue(PROGRESS);
  api.getStats.mockResolvedValue({
    todayMs: 300000,
    totalMs: 3600000,
    totalDays: 4,
    week: [{ date: '2026-10-24', ms: 300000 }],
  });
});

afterEach(() => {
  act(() => {
    root?.unmount();
  });
  container?.remove();
  vi.unstubAllGlobals();
});

describe('LearnPage — LEARN-LAYOUT hero gộp + toggle', () => {
  it('có phiên đang mở: hero hiện dòng Đến hạn ôn, đúng MỘT nút Học tiếp, panel Nguồn từ đóng, Sổ từ đủ 4 ô', async () => {
    api.getToday.mockResolvedValue(TODAY_OPEN_SESSION);

    await renderLearn();

    // Không còn thẻ "Đến hạn ôn" độc lập trên trang.
    expect(container.querySelector('section[aria-label="Đến hạn ôn"]')).toBeNull();

    // Hero đã gộp: tiến độ + dòng thông tin đến hạn mới.
    const hero = container.querySelector('section[aria-label="Hôm nay"]');
    expect(hero).not.toBeNull();
    expect(hero!.textContent).toContain('đã xong 6/18 từ');
    expect(hero!.textContent).toContain('Đến hạn ôn:');
    expect(hero!.textContent).toContain('2 từ');

    // Một nút hành động duy nhất cho học tiếp (nút trùng
    // "Học tiếp phiên đang mở" của thẻ cũ đã bị xoá).
    const resumeButtons = buttonsWith('Học tiếp');
    expect(resumeButtons).toHaveLength(1);
    expect(resumeButtons[0].textContent).toContain('Học tiếp tại từ số 7');
    expect(buttonsWith('Học tiếp phiên đang mở')).toHaveLength(0);

    // Đang học dở → nguồn từ KHÔNG tự mở; cả 3 panel đều đóng.
    expect(panelHidden('sources')).toBe(true);
    expect(panelHidden('quick')).toBe(true);
    expect(panelHidden('progress')).toBe(true);
    for (const label of ['Nguồn từ phiên mới', 'Cài đặt nhanh', 'Tiến độ & thói quen']) {
      expect(toggleButton(label).getAttribute('aria-expanded')).toBe('false');
    }

    // Sổ từ: luôn hiện, đủ 4 ô kèm số đếm.
    const books = container.querySelector('section[aria-label="Các sổ từ"]');
    expect(books).not.toBeNull();
    expect(books!.closest('.hidden')).toBeNull();
    for (const label of ['Đang học', 'Từ hay sai', 'Đã lưu', 'Đã thuộc']) {
      expect(books!.textContent).toContain(label);
    }
    expect(books!.textContent).toContain('40');
    expect(books!.textContent).toContain('7');
    expect(books!.textContent).toContain('5');
    expect(books!.textContent).toContain('3');
    const grid = books!.querySelector('.grid');
    const gridTokens = (grid?.className ?? '').split(/\s+/);
    expect(gridTokens).toContain('grid-cols-2');
    expect(gridTokens).toContain('sm:grid-cols-4');
    expect(gridTokens).toContain('lg:grid-cols-2');

    // Bổ sung 23:25: Sổ từ nằm trong cột hông phải sticky, cột
    // chính (hero) chiếm 8/12 ở ≥lg.
    const rail = books!.parentElement;
    expect(rail).not.toBeNull();
    const railTokens = (rail?.className ?? '').split(/\s+/);
    expect(railTokens).toContain('lg:col-span-4');
    expect(railTokens).toContain('lg:col-start-9');
    expect(railTokens).toContain('lg:sticky');
    expect(railTokens).toContain('lg:top-24');
    expect((hero!.className ?? '').split(/\s+/)).toContain('lg:col-span-8');

    // Thứ tự DOM (= thứ tự hiển thị dưới lg): Hôm nay → Sổ từ →
    // panel Nguồn từ.
    const sections = [...container.querySelectorAll('section')];
    const source = container.querySelector('section[aria-label="Nguồn từ cho phiên mới"]');
    expect(sections.indexOf(hero as HTMLElement)).toBeLessThan(sections.indexOf(books as HTMLElement));
    expect(sections.indexOf(books as HTMLElement)).toBeLessThan(sections.indexOf(source as HTMLElement));
  });

  it('chưa có phiên + chưa xong phiên hôm nay: panel Nguồn từ TỰ MỞ, hero hiện đủ 2 ô chỉ số', async () => {
    api.getToday.mockResolvedValue(TODAY_FRESH);

    await renderLearn();

    // Tự mở đúng panel sources, hai panel còn lại đóng.
    expect(panelHidden('sources')).toBe(false);
    expect(toggleButton('Nguồn từ phiên mới').getAttribute('aria-expanded')).toBe('true');
    expect(panelHidden('quick')).toBe(true);
    expect(panelHidden('progress')).toBe(true);

    // Hero: lưới 2 ô chỉ số — liều từ mới + đến hạn ôn hôm nay.
    const hero = container.querySelector('section[aria-label="Hôm nay"]');
    expect(hero).not.toBeNull();
    const statLabels = [...hero!.querySelectorAll('dt')].map((d) => d.textContent);
    expect(statLabels).toEqual(['Liều từ mới / ngày', 'Đến hạn ôn hôm nay']);
    expect(hero!.textContent).toContain('5 từ');

    // Vẫn chỉ một nút bắt đầu phiên trên trang.
    expect(buttonsWith('Bắt đầu phiên học')).toHaveLength(1);
    expect(buttonsWith('Bắt đầu ôn ngay')).toHaveLength(0);
  });

  it('đã xong phiên hôm nay: panel Nguồn từ đóng mặc định, "Học thêm phiên phụ" là nút bắt đầu duy nhất', async () => {
    api.getToday.mockResolvedValue(TODAY_DONE);

    await renderLearn();

    expect(panelHidden('sources')).toBe(true);
    expect(toggleButton('Nguồn từ phiên mới').getAttribute('aria-expanded')).toBe('false');
    expect(panelHidden('quick')).toBe(true);
    expect(panelHidden('progress')).toBe(true);

    const hero = container.querySelector('section[aria-label="Hôm nay"]');
    expect(hero!.textContent).toContain('Bạn đã hoàn thành phiên hôm nay');
    expect(buttonsWith('Học thêm phiên phụ')).toHaveLength(1);
    expect(buttonsWith('Bắt đầu phiên học')).toHaveLength(0);
  });

  it('accordion: mở Cài đặt nhanh → panel khác đóng; bấm lại → đóng; đóng thủ công panel tự mở không bị mở lại', async () => {
    api.getToday.mockResolvedValue(TODAY_FRESH);

    await renderLearn();
    // Tiền điều kiện: sources đang tự mở.
    expect(panelHidden('sources')).toBe(false);

    // Mở quick → sources tự đóng (mỗi lúc một panel).
    await click(toggleButton('Cài đặt nhanh'));
    expect(panelHidden('quick')).toBe(false);
    expect(toggleButton('Cài đặt nhanh').getAttribute('aria-expanded')).toBe('true');
    expect(panelHidden('sources')).toBe(true);
    expect(panelHidden('progress')).toBe(true);

    // Bấm lại quick → đóng hết.
    await click(toggleButton('Cài đặt nhanh'));
    expect(panelHidden('quick')).toBe(true);
    expect(toggleButton('Cài đặt nhanh').getAttribute('aria-expanded')).toBe('false');

    // Mở sources thủ công rồi đóng thủ công: logic tự mở một
    // lần KHÔNG được mở lại panel sau thao tác của người dùng.
    await click(toggleButton('Nguồn từ phiên mới'));
    expect(panelHidden('sources')).toBe(false);
    await click(toggleButton('Nguồn từ phiên mới'));
    expect(panelHidden('sources')).toBe(true);
    await flush();
    expect(panelHidden('sources')).toBe(true);
  });
});
