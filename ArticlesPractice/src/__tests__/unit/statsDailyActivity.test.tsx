// @vitest-environment jsdom
/**
 * Test ĐỢT 3 — RÀ SOÁT UI/UX (P6) cho StatsPage: ô "Hoạt động
 * 7 ngày" dùng dữ liệu THẬT từ `dailyActivity` của
 * GET /api/practice/stats/summary (trước đợt này trang thật
 * không có biểu đồ chuỗi thời gian — chỉ bản xem trước của
 * khách có, bằng dữ liệu mẫu).
 *
 * Khoá 3 hành vi:
 *  1. Có dữ liệu → ô biểu đồ hiện; dữ liệu truyền xuống đúng
 *     (trong jsdom ParentSize đo khung 0 nên SVG không vẽ cột
 *     — dữ kiện được khoá qua danh sách sr-only: thứ + số phút
 *     từng ngày, cũng là đường công nghệ hỗ trợ đọc số liệu).
 *  2. Tài khoản 0 buổi → VẪN trạng thái trống như quyết định
 *     đã chốt, KHÔNG có ô biểu đồ (kể cả khi dailyActivity
 *     được trả kèm toàn 0).
 *  3. Response thiếu dailyActivity (hợp đồng cũ) → trang vẫn
 *     render bình thường, không ô biểu đồ, không sập.
 *
 * Mock fetch ở tầng HTTP như statsPageLayout.test.tsx: summary
 * trả fixture, mọi endpoint còn lại (panel AI, khối Bài tập)
 * trả 404 — ngoài phạm vi đợt này.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

import StatsPage from '../../pages/StatsPage';

const BASE_SUMMARY = {
  totalAttempts: 7,
  articlesPracticed: 3,
  averageAccuracy: 95.5,
  averageWpm: 38,
  totalDurationSeconds: 1500,
  totalWords: 640,
  correctWords: 612,
  wrongWords: 28,
  lastPracticedAt: '2026-11-15T09:16:00.000Z',
};

/** Tuần cố định T2 09/11/2026 → CN 15/11/2026 cho ánh xạ thứ tất định. */
const DAILY_ACTIVITY = [
  { date: '2026-11-09', minutes: 12 },
  { date: '2026-11-10', minutes: 0 },
  { date: '2026-11-11', minutes: 20 },
  { date: '2026-11-12', minutes: 8 },
  { date: '2026-11-13', minutes: 25 },
  { date: '2026-11-14', minutes: 30 },
  { date: '2026-11-15', minutes: 15 },
];

let summaryPayload: Record<string, unknown> = { ...BASE_SUMMARY, dailyActivity: DAILY_ACTIVITY };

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

function chartSection(): HTMLElement | null {
  return container.querySelector('section[aria-label="Hoạt động 7 ngày"]');
}

beforeEach(() => {
  summaryPayload = { ...BASE_SUMMARY, dailyActivity: DAILY_ACTIVITY };
  // ParentSize của visx (SampleWeekChart) `new ResizeObserver`
  // trong effect mà jsdom không có — mock tối thiểu như
  // guestExperience.test.tsx: không gọi callback → khung 0,
  // biểu đồ render khung trống; dữ kiện khoá qua sr-only.
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: unknown) => {
      const url = String(input);
      if (url.includes('/api/practice/stats/summary')) {
        return { ok: true, status: 200, json: async () => summaryPayload } as Response;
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

describe('StatsPage — ĐỢT 3 (P6): ô Hoạt động 7 ngày từ dailyActivity', () => {
  it('có dữ liệu → ô biểu đồ hiện và nhận đúng số phút từng ngày (qua danh sách sr-only)', async () => {
    await renderStats();

    const section = chartSection();
    expect(section).not.toBeNull();
    expect(section!.querySelector('h2')?.textContent).toContain('Hoạt động 7 ngày');

    // Khung biểu đồ visx dùng chung với bản xem trước có mặt.
    expect(section!.querySelector('svg')).not.toBeNull();

    // Dữ kiện từng ngày: thứ ánh xạ đúng từ ngày thật + số phút khớp fixture.
    const items = [...section!.querySelectorAll('ul.sr-only li')].map((li) => li.textContent);
    expect(items).toEqual([
      'Thứ hai: 12 phút',
      'Thứ ba: 0 phút',
      'Thứ tư: 20 phút',
      'Thứ năm: 8 phút',
      'Thứ sáu: 25 phút',
      'Thứ bảy: 30 phút',
      'Chủ nhật: 15 phút',
    ]);
  });

  it('0 buổi luyện → chỉ trạng thái trống như quyết định đã chốt, KHÔNG ô biểu đồ dù dailyActivity toàn 0', async () => {
    summaryPayload = {
      ...BASE_SUMMARY,
      totalAttempts: 0,
      articlesPracticed: 0,
      totalDurationSeconds: 0,
      totalWords: 0,
      correctWords: 0,
      wrongWords: 0,
      lastPracticedAt: null,
      dailyActivity: DAILY_ACTIVITY.map((d) => ({ ...d, minutes: 0 })),
    };
    await renderStats();

    expect(container.textContent).toContain('Chưa có buổi luyện nào');
    expect(chartSection()).toBeNull();
  });

  it('response thiếu dailyActivity (hợp đồng cũ) → trang render bình thường, không ô biểu đồ', async () => {
    summaryPayload = { ...BASE_SUMMARY };
    await renderStats();

    expect(container.textContent).toContain('Buổi đã luyện');
    expect(chartSection()).toBeNull();
  });
});
