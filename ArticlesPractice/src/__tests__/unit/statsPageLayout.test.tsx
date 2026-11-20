// @vitest-environment jsdom
/**
 * Test bố cục STATS-LAYOUT (2026-11-05, user duyệt Cách 1) của
 * StatsPage — gom theo khuôn DICTIONARY-LAYOUT / LEARN-LAYOUT:
 *
 *  1. Tám chỉ số của cùng một hoạt động luyện gõ (trước đây bị
 *     lưới bento xẻ làm hai hàng quanh panel AI) nay nằm trong
 *     CÙNG MỘT thẻ dải chỉ số, mỗi nhãn đúng một lần, kèm giá
 *     trị; "Lần luyện gần nhất" là dòng chân thẻ.
 *  2. Panel AI (ErrorDiagnosisPanel — KHÔNG sửa nội bộ) thành
 *     khối thu/mở được: mặc định MỞ; bấm nút chevron thu gọn
 *     thì panel vẫn mount nhưng bọc `hidden` và một thanh nút
 *     một dòng hiện thay; bấm thanh thì mở lại.
 *
 * Mock fetch ở tầng HTTP như appLayout.test.tsx: summary trả
 * fixture, mọi endpoint còn lại (panel AI, khối Bài tập) trả
 * 404 — panel vào trạng thái lỗi nhưng vẫn mount, khối Bài
 * tập tự ẩn; cả hai đều ngoài phạm vi đợt này.
 *
 * Bổ sung STATS-DASHBOARD (2026-11-05, Cách A): dưới dải chỉ
 * số là lưới dashboard lg:grid-cols-12 — cột AI span 8 + cột
 * Bài tập span 4 bám cuộn khi có phiên bài tập (test d);
 * không có phiên bài tập thì cột phải ẩn và cột AI span 12
 * (test e). Ô neo lg:h-[30rem] đã bỏ.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

import StatsPage from '../../pages/StatsPage';

const SUMMARY = {
  totalAttempts: 7,
  articlesPracticed: 3,
  averageAccuracy: 95.5,
  averageWpm: 38,
  totalDurationSeconds: 1500,
  totalWords: 640,
  correctWords: 612,
  wrongWords: 28,
  lastPracticedAt: '2026-11-05T09:16:00.000Z',
};

/** 8 chỉ số theo đúng thứ tự trong thẻ dải + giá trị đã format. */
const METRICS: Array<[string, string]> = [
  ['Buổi đã luyện', '7'],
  ['Độ chính xác trung bình', '95.5%'],
  ['Tốc độ trung bình', '38 WPM'],
  ['Tổng thời gian luyện', '25 phút'],
  ['Bài đã luyện', '3'],
  ['Tổng từ đã gõ', '640'],
  ['Từ đúng', '612'],
  ['Từ sai', '28'],
];

let container: HTMLDivElement;
let root: Root;

async function flush() {
  await act(async () => {});
  await act(async () => {});
}

async function renderStats() {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => {
    root.render(createElement(MemoryRouter, null, createElement(StatsPage)));
  });
  await flush();
  return container;
}

async function click(el: HTMLElement) {
  await act(async () => {
    el.click();
  });
  await flush();
}

/** Phần tử lá (không có con) có text đúng bằng `text`. */
function leafWith(text: string): HTMLElement[] {
  return [...container.querySelectorAll('div, span')].filter(
    (el) => el.childElementCount === 0 && el.textContent?.trim() === text,
  ) as HTMLElement[];
}

/** Thẻ dải chỉ số: thẻ cha trực tiếp của lưới chứa 8 ô.
 *  STATS-TOPGRID (2026-11-20): thẻ nằm trong cột phải span 5 của
 *  lưới dashboard hai cột nên lưới trong chỉ còn 2 cột ở mọi cỡ
 *  (bỏ md:grid-cols-4) — định vị bằng cặp grid-cols-2 + gap-y-5. */
function stripCard(): HTMLElement {
  const grid = [...container.querySelectorAll('div')].find((d) => {
    const tokens = (d.className ?? '').split(/\s+/);
    return tokens.includes('grid-cols-2') && tokens.includes('gap-y-5');
  });
  if (!grid?.parentElement) throw new Error('Không thấy thẻ dải chỉ số');
  return grid.parentElement as HTMLElement;
}

/** Khung bọc panel AI (STATS-DASHBOARD: bám data-testid ổn
 *  định thay cho class ô neo chiều cao cũ lg:h-[30rem] — ô neo
 *  đã bị bỏ, panel chảy tự nhiên trong cột trái của lưới). */
function panelAnchor(): HTMLElement {
  const anchor = container.querySelector('[data-testid="ai-panel-wrap"]');
  if (!anchor) throw new Error('Không thấy khung bọc panel AI');
  return anchor as HTMLElement;
}

/** Khung bọc panel — phần tử nhận class `hidden` khi thu gọn. */
function panelWrap(): HTMLElement {
  return panelAnchor().parentElement as HTMLElement;
}

function collapseButton(): HTMLButtonElement | null {
  return container.querySelector('button[aria-label="Thu gọn panel AI nhận xét"]');
}

function classTokens(el: Element): string[] {
  return (el.className ?? '').split(/\s+/);
}

/** Cột AI trong lưới dashboard: khung panel → div bọc hidden → cột. */
function aiColumn(): HTMLElement {
  const col = panelAnchor().parentElement?.parentElement;
  if (!col) throw new Error('Không thấy cột AI trong lưới dashboard');
  return col as HTMLElement;
}

function stripButton(): HTMLButtonElement | null {
  return (
    ([...container.querySelectorAll('button')].find((b) =>
      b.textContent?.includes('Đã thu gọn — bấm để xem chẩn đoán'),
    ) as HTMLButtonElement) ?? null
  );
}

/** Fixture khối Bài tập cho test lưới dashboard: null = endpoint
 *  bài tập trả 404 như mock mặc định (khối tự ẩn). */
let exerciseStatsPayload: Record<string, unknown> | null = null;

const EXERCISE_STATS = {
  sessions: 2,
  totalQuestions: 10,
  correctAnswers: 9,
  accuracy: 90,
  byKind: { 'word-order': { total: 10, correct: 9 } },
};

beforeEach(() => {
  exerciseStatsPayload = null;
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: unknown) => {
      const url = String(input);
      if (url.includes('/api/practice/stats/summary')) {
        return {
          ok: true,
          status: 200,
          json: async () => SUMMARY,
        } as Response;
      }
      if (url.includes('/api/practice/stats/exercises') && exerciseStatsPayload) {
        return {
          ok: true,
          status: 200,
          json: async () => exerciseStatsPayload,
        } as Response;
      }
      return { ok: false, status: 404, json: async () => ({}) } as Response;
    }),
  );
});

afterEach(() => {
  act(() => {
    root?.unmount();
  });
  container?.remove();
  vi.unstubAllGlobals();
});

describe('StatsPage — STATS-LAYOUT dải chỉ số hợp nhất + panel AI thu/mở', () => {
  it('8 chỉ số nằm trong CÙNG một thẻ dải, mỗi nhãn đúng 1 lần, kèm giá trị mẫu và dòng chân thẻ', async () => {
    await renderStats();

    const card = stripCard();
    const cardTokens = (card.className ?? '').split(/\s+/);
    expect(cardTokens).toContain('rounded-2xl');
    expect(cardTokens).toContain('p-5');

    for (const [label, value] of METRICS) {
      // Nhãn xuất hiện đúng một lần trên toàn trang (bất biến cũ).
      const leaves = leafWith(label);
      expect(leaves).toHaveLength(1);
      // Nhãn nằm trong thẻ dải, và ô của nó chứa đúng giá trị.
      expect(card.contains(leaves[0])).toBe(true);
      expect(leaves[0].parentElement?.textContent).toContain(value);
    }

    // Dòng chân thẻ: lần luyện gần nhất nằm trong cùng thẻ dải.
    expect(card.textContent).toContain('Lần luyện gần nhất:');
  });

  it('STATS-TOPGRID: panel streak ở cột trái lg:col-span-7, thẻ chỉ số ở cột phải lg:col-span-5 cùng một lưới lg:grid-cols-12', async () => {
    await renderStats();

    const panel = container.querySelector('#streak-panel');
    expect(panel).not.toBeNull();
    const leftCell = panel!.parentElement!;
    expect((leftCell.className ?? '').split(/\s+/)).toContain('lg:col-span-7');
    const grid = leftCell.parentElement!;
    const gridTokens = (grid.className ?? '').split(/\s+/);
    expect(gridTokens).toContain('grid');
    expect(gridTokens).toContain('lg:grid-cols-12');

    // Thẻ dải chỉ số nằm trong cột phải span 5 của CÙNG lưới đó.
    let el: HTMLElement | null = stripCard();
    let rightCol: HTMLElement | null = null;
    while (el && el !== grid) {
      if ((el.className ?? '').split(/\s+/).includes('lg:col-span-5')) {
        rightCol = el;
        break;
      }
      el = el.parentElement;
    }
    expect(rightCol).not.toBeNull();
    expect(rightCol!.parentElement).toBe(grid);
  });

  it('mặc định panel AI MỞ: khung panel không hidden, có nút thu gọn, không có thanh thu gọn', async () => {
    await renderStats();

    expect(panelWrap().classList.contains('hidden')).toBe(false);
    expect(panelAnchor().querySelector('section')).not.toBeNull();
    expect(collapseButton()).not.toBeNull();
    expect(stripButton()).toBeNull();
  });

  it('thu gọn → panel vẫn mount nhưng bọc hidden + thanh một dòng hiện; bấm thanh → mở lại', async () => {
    await renderStats();

    await click(collapseButton()!);

    // Panel vẫn còn nguyên trong DOM, chỉ bị bọc hidden.
    expect(panelWrap().classList.contains('hidden')).toBe(true);
    expect(panelAnchor().querySelector('section')).not.toBeNull();
    expect(collapseButton()).toBeNull();

    // Thanh thu gọn một dòng: trái là tên panel, phải là dòng phụ.
    const strip = stripButton();
    expect(strip).not.toBeNull();
    expect(strip!.textContent).toContain('AI nhận xét lỗi gõ');

    await click(strip!);

    expect(panelWrap().classList.contains('hidden')).toBe(false);
    expect(panelAnchor().querySelector('section')).not.toBeNull();
    expect(collapseButton()).not.toBeNull();
    expect(stripButton()).toBeNull();
  });

  it('(d) có phiên bài tập: section Bài tập nằm trong cột lg:col-span-4 cùng lưới lg:grid-cols-12 với cột AI lg:col-span-8', async () => {
    exerciseStatsPayload = EXERCISE_STATS;
    await renderStats();

    const section = container.querySelector('section[aria-label="Thống kê bài tập"]');
    expect(section).not.toBeNull();

    // Cột phải bọc section: span 4 + bám cuộn ở ≥lg.
    const rightCol = section!.parentElement as HTMLElement;
    expect(classTokens(rightCol)).toContain('lg:col-span-4');
    expect(classTokens(rightCol)).toContain('lg:sticky');
    expect(classTokens(rightCol)).toContain('lg:top-24');
    expect(rightCol.classList.contains('hidden')).toBe(false);

    // Cùng một lưới dashboard 12 cột với cột trái.
    const grid = rightCol.parentElement as HTMLElement;
    expect(classTokens(grid)).toContain('grid');
    expect(classTokens(grid)).toContain('lg:grid-cols-12');
    expect(grid.contains(aiColumn())).toBe(true);
    expect(classTokens(aiColumn())).toContain('lg:col-span-8');
  });

  it('(e) không có phiên bài tập (404): không có section Bài tập và cột AI là lg:col-span-12', async () => {
    await renderStats();

    expect(container.querySelector('section[aria-label="Thống kê bài tập"]')).toBeNull();
    expect(classTokens(aiColumn())).toContain('lg:col-span-12');
    expect(classTokens(aiColumn())).not.toContain('lg:col-span-8');
  });
});
