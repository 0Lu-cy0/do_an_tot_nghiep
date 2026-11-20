// @vitest-environment jsdom
/**
 * Test STREAK (2026-11-20) cho StreakChip trên AppTopBar:
 *  1. Chuỗi đang sống → lửa + số ngày, aria-label nêu rõ số ngày.
 *  2. Streak 0 + hôm nay chưa học → chip hiện lặng lẽ: KHÔNG số.
 *  3. Chưa đăng nhập → không chip.
 * Mock fetch ở tầng HTTP như các test trang hiện hành; store
 * streak được reset trước mỗi test để không rò đệm giữa các ca.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

import StreakChip from '../../components/StreakChip';
import { useAuthStore, type Account } from '../../stores/useAuthStore';
import { useStreakStore } from '../../stores/useStreakStore';
import type { StreakStatus } from '../../services/streak';

const ACCOUNT: Account = {
  id: 'acc-streak-1',
  email: 'streak@example.com',
  displayName: 'Streak Tester',
  avatar: '👤',
  emailVerified: true,
};

function streakFixture(overrides: Partial<StreakStatus> = {}): StreakStatus {
  return {
    currentStreak: 5,
    longestStreak: 9,
    totalDays: 12,
    freezesAvailable: 2,
    freezeCap: 2,
    todayCounted: true,
    unitsToday: 1,
    dailyTarget: 2,
    timezone: 'Asia/Ho_Chi_Minh',
    week: [],
    repair: null,
    repairJustApplied: null,
    pendingMilestone: null,
    nextMilestone: 7,
    daysToNextMilestone: 2,
    ...overrides,
  };
}

let streakPayload: StreakStatus = streakFixture();
let container: HTMLDivElement;
let root: Root;

async function flush() {
  await act(async () => {});
  await act(async () => {});
}

async function renderChip() {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => {
    root.render(createElement(MemoryRouter, null, createElement(StreakChip)));
  });
  await flush();
  return container;
}

function chip(): HTMLElement | null {
  return container.querySelector('[data-testid="streak-chip"]');
}

beforeEach(() => {
  streakPayload = streakFixture();
  useStreakStore.setState({ status: null, loading: false, error: false });
  useAuthStore.setState({ account: ACCOUNT, isAuthenticated: true, isLoading: false });
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: unknown) => {
      const url = String(input);
      if (url === '/api/streak') {
        return { ok: true, status: 200, json: async () => streakPayload };
      }
      return { ok: false, status: 404, json: async () => ({ error: { code: 'NOT_FOUND', message: 'not found' } }) };
    }),
  );
});

afterEach(async () => {
  await act(async () => {
    root.unmount();
  });
  container.remove();
  vi.unstubAllGlobals();
  useAuthStore.setState({ account: null, isAuthenticated: false, isLoading: false });
  useStreakStore.setState({ status: null, loading: false, error: false });
});

describe('StreakChip', () => {
  it('chuỗi đang sống: hiện số ngày và aria-label đầy đủ', async () => {
    await renderChip();
    const el = chip();
    expect(el).not.toBeNull();
    expect(el?.textContent).toContain('5');
    expect(el?.getAttribute('aria-label')).toContain('5 ngày');
    expect(el?.getAttribute('href')).toBe('/stats#streak-panel');
  });

  it('streak 0 và hôm nay chưa học: chip xám lặng lẽ, không hiện số', async () => {
    streakPayload = streakFixture({ currentStreak: 0, todayCounted: false, unitsToday: 0 });
    await renderChip();
    const el = chip();
    expect(el).not.toBeNull();
    expect(el?.textContent?.trim()).toBe('');
    expect(el?.getAttribute('aria-label')).toContain('chưa bắt đầu');
  });

  it('chưa đăng nhập: không render chip', async () => {
    useAuthStore.setState({ account: null, isAuthenticated: false, isLoading: false });
    await renderChip();
    expect(chip()).toBeNull();
  });

  it('HƯỚNG A: hôm nay ĐÃ học — lửa bật (persimmon + breathe + glow), aria-label nêu đã học', async () => {
    streakPayload = streakFixture({ currentStreak: 5, todayCounted: true, unitsToday: 1 });
    await renderChip();
    const el = chip();
    expect(el).not.toBeNull();
    const flame = el?.querySelector('svg');
    expect(flame?.getAttribute('class')).toContain('text-[var(--accent)]');
    expect(flame?.getAttribute('class')).toContain('streak-flame-breathe');
    expect(flame?.getAttribute('class')).toContain('streak-flame-glow');
    expect(flame?.getAttribute('fill')).toBe('currentColor');
    expect(el?.getAttribute('aria-label')).toContain('hôm nay đã học');
  });

  it('HƯỚNG A: chuỗi còn sống nhưng hôm nay CHƯA học — lửa xám chưa thắp, số vẫn hiện', async () => {
    streakPayload = streakFixture({ currentStreak: 5, todayCounted: false, unitsToday: 0 });
    await renderChip();
    const el = chip();
    expect(el).not.toBeNull();
    // Số streak vẫn hiện (tài sản còn đó) dù lửa chưa thắp hôm nay.
    expect(el?.textContent).toContain('5');
    const flame = el?.querySelector('svg');
    expect(flame?.getAttribute('class')).toContain('text-gray-500');
    expect(flame?.getAttribute('class')).not.toContain('streak-flame-breathe');
    expect(flame?.getAttribute('fill')).toBe('none');
    expect(el?.getAttribute('aria-label')).toContain('hôm nay chưa học');
  });
});
