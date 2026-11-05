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

/** Thẻ dải chỉ số: thẻ cha trực tiếp của lưới 2/4 cột chứa 8 ô. */
function stripCard(): HTMLElement {
  const grid = [...container.querySelectorAll('div')].find((d) => {
    const tokens = (d.className ?? '').split(/\s+/);
    return tokens.includes('grid-cols-2') && tokens.includes('md:grid-cols-4');
  });
  if (!grid?.parentElement) throw new Error('Không thấy thẻ dải chỉ số');
  return grid.parentElement as HTMLElement;
}

/** Ô neo của panel AI (giữ diện tích cố định ở ≥lg). */
function panelAnchor(): HTMLElement {
  const anchor = [...container.querySelectorAll('div')].find((d) =>
    (d.className ?? '').includes('lg:h-[30rem]'),
  );
  if (!anchor) throw new Error('Không thấy ô neo panel AI');
  return anchor as HTMLElement;
}

/** Khung bọc panel — phần tử nhận class `hidden` khi thu gọn. */
function panelWrap(): HTMLElement {
  return panelAnchor().parentElement as HTMLElement;
}

function collapseButton(): HTMLButtonElement | null {
  return container.querySelector('button[aria-label="Thu gọn panel AI nhận xét"]');
}

function stripButton(): HTMLButtonElement | null {
  return (
    ([...container.querySelectorAll('button')].find((b) =>
      b.textContent?.includes('Đã thu gọn — bấm để xem chẩn đoán'),
    ) as HTMLButtonElement) ?? null
  );
}

beforeEach(() => {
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
});
