// @vitest-environment jsdom
/**
 * Test STREAK (2026-11-20) cho StreakPanel ở trang Thống kê:
 *  1. Đủ dữ liệu → streak lớn + tổng ngày + dài nhất; hàng tuần
 *     7 ô với nhãn trạng thái đọc được (done/frozen/repaired/
 *     today/missed/future); ô đóng băng còn lại; dòng múi giờ
 *     03:00; khối Cách tính; tiến trình mốc tiếp theo.
 *  2. Có cửa sổ khôi phục → banner nêu streak vừa đứt, hạn chót
 *     và tiến độ đơn vị đã làm.
 *  3. Endpoint lỗi → trạng thái lỗi gọn + nút thử lại (không sập).
 * Mock fetch ở tầng HTTP; store streak reset trước mỗi ca.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

import StreakPanel from '../../components/StreakPanel';
import { useStreakStore } from '../../stores/useStreakStore';
import type { StreakStatus } from '../../services/streak';

/** Tuần cố định T2 09/11/2026 → CN 15/11/2026, hôm nay = T6 13/11. */
function streakFixture(overrides: Partial<StreakStatus> = {}): StreakStatus {
  return {
    currentStreak: 12,
    longestStreak: 21,
    totalDays: 40,
    freezesAvailable: 1,
    freezeCap: 2,
    todayCounted: false,
    unitsToday: 1,
    dailyTarget: 2,
    timezone: 'Asia/Ho_Chi_Minh',
    week: [
      { date: '2026-11-09', state: 'done' },
      { date: '2026-11-10', state: 'frozen' },
      { date: '2026-11-11', state: 'repaired' },
      { date: '2026-11-12', state: 'done' },
      { date: '2026-11-13', state: 'today' },
      { date: '2026-11-14', state: 'future' },
      { date: '2026-11-15', state: 'future' },
    ],
    repair: null,
    repairJustApplied: null,
    pendingMilestone: null,
    nextMilestone: 14,
    daysToNextMilestone: 2,
    ...overrides,
  };
}

let streakPayload: StreakStatus = streakFixture();
let streakOk = true;
let container: HTMLDivElement;
let root: Root;

async function flush() {
  await act(async () => {});
  await act(async () => {});
}

async function renderPanel() {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => {
    root.render(createElement(StreakPanel));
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

beforeEach(() => {
  streakPayload = streakFixture();
  streakOk = true;
  useStreakStore.setState({ status: null, loading: false, error: false });
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: unknown) => {
      const url = String(input);
      if (url === '/api/streak' && streakOk) {
        return { ok: true, status: 200, json: async () => streakPayload };
      }
      return { ok: false, status: 500, json: async () => ({ error: { code: 'INTERNAL_ERROR', message: 'boom' } }) };
    }),
  );
});

afterEach(async () => {
  await act(async () => {
    root.unmount();
  });
  container.remove();
  vi.unstubAllGlobals();
  useStreakStore.setState({ status: null, loading: false, error: false });
});

describe('StreakPanel', () => {
  it('hiển thị streak lớn, tổng ngày, dài nhất và hàng tuần 7 ô đúng trạng thái', async () => {
    await renderPanel();
    const text = container.textContent ?? '';
    expect(text).toContain('Chuỗi ngày học');
    expect(text).toContain('12');
    expect(text).toContain('40');
    expect(text).toContain('21');

    const cells = container.querySelectorAll('[role="listitem"]');
    expect(cells.length).toBe(7);
    const labels = Array.from(cells).map((c) => c.getAttribute('aria-label') ?? '');
    expect(labels[0]).toContain('đã hoàn thành ngày luyện');
    expect(labels[1]).toContain('đóng băng');
    expect(labels[2]).toContain('khôi phục');
    expect(labels[4]).toContain('hôm nay — chưa học');
    expect(labels[5]).toContain('chưa tới');

    const freezeRow = container.querySelector('[aria-label^="Còn "]');
    expect(freezeRow?.getAttribute('aria-label')).toBe('Còn 1 trên 2 ô đóng băng');
    expect(text).toContain('1/2');
    expect(text).toContain('Còn 2 ngày tới mốc 14 ngày');
    expect(text).toContain('Ngày luyện mới bắt đầu lúc 03:00 — múi giờ Asia/Ho_Chi_Minh');
    expect(text).toContain('Cách tính');
    expect(text).toContain('1/2 hoạt động');
  });

  it('có cửa sổ khôi phục: banner nêu streak vừa đứt và tiến độ đơn vị', async () => {
    streakPayload = streakFixture({
      currentStreak: 0,
      repair: {
        brokenStreak: 9,
        deadline: '2026-11-15T03:00:00.000Z',
        unitsDone: 1,
        unitsNeeded: 2,
      },
    });
    await renderPanel();
    const text = container.textContent ?? '';
    expect(text).toContain('Streak 9 ngày vừa đứt');
    expect(text).toContain('đã làm 1/2');
  });

  it('endpoint lỗi: hiện trạng thái lỗi gọn kèm nút thử lại', async () => {
    streakOk = false;
    await renderPanel();
    const text = container.textContent ?? '';
    expect(text).toContain('Không tải được chuỗi ngày học');
    const retry = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Thử lại'),
    );
    expect(retry).toBeTruthy();
  });

  it('HƯỚNG A: ô done dùng gradient, ô hôm nay đã học lấp gradient + lửa nhỏ', async () => {
    streakPayload = streakFixture({ todayCounted: true, unitsToday: 1 });
    await renderPanel();
    const cells = container.querySelectorAll('[role="listitem"]');
    expect(cells[0]?.className).toContain('linear-gradient');
    // Ô hôm nay (index 4): lấp đầy gradient, không còn animate-pulse, có lửa nhỏ.
    expect(cells[4]?.className).toContain('linear-gradient');
    expect(cells[4]?.className).not.toContain('animate-pulse');
    expect(cells[4]?.querySelector('svg')?.getAttribute('class')).toContain('lucide-flame');
  });

  it('HƯỚNG A: lửa panel tiến hoá theo cấp streak (cỡ + hào quang ở cấp cao nhất)', async () => {
    await renderPanel();
    // Fixture mặc định streak 12 → cấp 1 → 48px.
    let flame = container.querySelector('[data-testid="streak-panel-flame"]');
    expect(flame?.getAttribute('data-tier')).toBe('1');
    expect(flame?.getAttribute('width')).toBe('48');
  });

  it('HƯỚNG A: streak ≥ 100 — lửa cấp 3 cỡ 64 trong vòng hào quang', async () => {
    streakPayload = streakFixture({ currentStreak: 120, todayCounted: true });
    await renderPanel();
    const flame = container.querySelector('[data-testid="streak-panel-flame"]');
    expect(flame?.getAttribute('data-tier')).toBe('3');
    expect(flame?.getAttribute('width')).toBe('64');
    expect(flame?.parentElement?.className).toContain('rounded-full');
    expect(flame?.getAttribute('class')).toContain('streak-flame-glow-lg');
  });

  it('HƯỚNG A: thanh tiến trình mốc có transition width', async () => {
    await renderPanel();
    const bar = container.querySelector('[role="progressbar"] > div');
    expect(bar?.className).toContain('transition-[width]');
  });

  it('HƯỚNG A: tuần hoàn hảo 7/7 — các ô nối thành một dải liên tục', async () => {
    streakPayload = streakFixture({
      todayCounted: true,
      week: [
        { date: '2026-11-09', state: 'done' },
        { date: '2026-11-10', state: 'done' },
        { date: '2026-11-11', state: 'frozen' },
        { date: '2026-11-12', state: 'done' },
        { date: '2026-11-13', state: 'done' },
        { date: '2026-11-14', state: 'done' },
        { date: '2026-11-15', state: 'done' },
      ],
    });
    await renderPanel();
    const grid = container.querySelector('[aria-label="Tuần này"]');
    expect(grid?.className).toContain('gap-0');
    expect(grid?.className).not.toContain('gap-2');
    const cells = container.querySelectorAll('[role="listitem"]');
    expect(cells[0]?.className).toContain('rounded-l-xl');
    expect(cells[3]?.className).toContain('rounded-none');
    expect(cells[6]?.className).toContain('rounded-r-xl');
  });

  it('khối Cách tính mặc định thu gọn sau nút bấm, bấm thì mở ra', async () => {
    await renderPanel();
    const toggle = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Cách tính'),
    );
    expect(toggle).toBeTruthy();
    expect(toggle!.getAttribute('aria-expanded')).toBe('false');
    // Nội dung vẫn mount nhưng bọc hidden; dòng 03:00 nằm trong đó.
    const content = toggle!.parentElement!.querySelector('div');
    expect(content?.classList.contains('hidden')).toBe(true);
    expect(content?.textContent).toContain('Ngày luyện mới bắt đầu lúc 03:00');

    await click(toggle!);
    expect(toggle!.getAttribute('aria-expanded')).toBe('true');
    expect(content?.classList.contains('hidden')).toBe(false);
  });
});
