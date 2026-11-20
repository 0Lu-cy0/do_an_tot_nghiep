// @vitest-environment jsdom
/**
 * Test STREAK HƯỚNG A (2026-11-20) cho "khoảnh khắc streak tăng"
 * trong StreakMilestoneCelebration:
 *  1. Ngày thường, hoạt động đầu tiên làm hôm nay được tính →
 *     dòng khoảnh khắc hiện (lửa pop + số count-up) + burst
 *     tầng 1 (12 hạt). matchMedia reduced-motion ở ca này để
 *     count-up nhảy thẳng số cuối cho khẳng định tất định —
 *     burst bị cổng reduced-motion chặn đúng luật (ca riêng
 *     kiểm burst với reduced-motion TẮT).
 *  2. Hoạt động thứ 2+ trong ngày → không dòng, không burst.
 *  3. Chạm cột mốc → chỉ ăn mừng mốc, không bắn chồng khoảnh
 *     khắc ngày thường.
 *  4. Reduced-motion tắt: burst tầng 1 bắn thật (12 hạt + 1 vòng).
 * WAAPI stub theo khuôn celebrationBurst.test.tsx.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, createElement, useRef } from 'react';
import type { RefObject } from 'react';
import { createRoot, type Root } from 'react-dom/client';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock('../../hooks/useKeyboardSound', () => ({
  useKeyboardSound: () => ({ playCelebrationSound: vi.fn() }),
}));

import StreakMilestoneCelebration from '../../components/StreakMilestoneCelebration';
import { useAuthStore, type Account } from '../../stores/useAuthStore';
import { useStreakStore } from '../../stores/useStreakStore';
import type { StreakStatus } from '../../services/streak';

const ACCOUNT: Account = {
  id: 'acc-day-moment',
  email: 'day@example.com',
  displayName: 'Day Tester',
  avatar: '👤',
  emailVerified: true,
};

function fixture(overrides: Partial<StreakStatus> = {}): StreakStatus {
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

/* ---------- WAAPI + matchMedia stubs ---------- */

let pendingResolvers: Array<() => void> = [];
const originalAnimate = HTMLElement.prototype.animate;

function installAnimateStub() {
  pendingResolvers = [];
  HTMLElement.prototype.animate = function () {
    let resolve!: () => void;
    const finished = new Promise<void>((res) => {
      resolve = res;
      pendingResolvers.push(res);
    });
    return {
      finished,
      cancel: () => {},
      pause: () => {},
      play: () => {},
    } as unknown as Animation;
  } as typeof HTMLElement.prototype.animate;
}

function stubMatchMedia(reducedMotion: boolean) {
  window.matchMedia = vi.fn((query: string) => ({
    matches: reducedMotion && query.includes('prefers-reduced-motion'),
    media: query,
    onchange: null,
    addEventListener: () => {},
    removeEventListener: () => {},
    addListener: () => {},
    removeListener: () => {},
    dispatchEvent: () => false,
  })) as unknown as typeof window.matchMedia;
}

/* ---------- Harness ---------- */

let nextPayload: StreakStatus = fixture();
let container: HTMLDivElement;
let root: Root;

function Harness() {
  const originRef: RefObject<HTMLDivElement | null> = useRef<HTMLDivElement>(null);
  return createElement(
    'div',
    null,
    createElement('div', { ref: originRef }, 'neo'),
    createElement(StreakMilestoneCelebration, { active: true, originRef }),
  );
}

async function flush() {
  await act(async () => {});
  await act(async () => {});
}

async function renderHarness() {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => {
    root.render(createElement(Harness));
  });
  await flush();
  return container;
}

function burstParticles(): number {
  return document.querySelectorAll('[data-celebration-particle]').length;
}

function burstRings(): number {
  return document.querySelectorAll('[data-celebration-ring]').length;
}

beforeEach(() => {
  nextPayload = fixture();
  installAnimateStub();
  stubMatchMedia(true);
  useStreakStore.setState({ status: null, previousStatus: null, loading: false, error: false });
  useAuthStore.setState({ account: ACCOUNT, isAuthenticated: true, isLoading: false });
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => nextPayload,
    })),
  );
});

afterEach(async () => {
  await act(async () => {
    root.unmount();
  });
  container.remove();
  document.querySelectorAll('[data-celebration-overlay]').forEach((el) => el.remove());
  HTMLElement.prototype.animate = originalAnimate;
  vi.unstubAllGlobals();
  useAuthStore.setState({ account: null, isAuthenticated: false, isLoading: false });
  useStreakStore.setState({ status: null, previousStatus: null, loading: false, error: false });
});

describe('StreakMilestoneCelebration — khoảnh khắc streak tăng (Hướng A)', () => {
  it('ngày thường, hoạt động đầu tiên tính ngày: dòng khoảnh khắc + count-up nhảy thẳng khi reduced-motion', async () => {
    useStreakStore.setState({
      status: fixture({ currentStreak: 4, todayCounted: false, unitsToday: 0 }),
    });
    nextPayload = fixture({ currentStreak: 5, todayCounted: true, unitsToday: 1 });
    await renderHarness();
    const text = container.textContent ?? '';
    expect(text).toContain('hôm nay đã được tính');
    expect(text).toContain('5');
    expect(text).not.toContain('Cột mốc mới');
    // Lửa của dòng khoảnh khắc mang class pop một lần.
    const popFlame = container.querySelector('.streak-flame-pop svg');
    expect(popFlame).not.toBeNull();
    // Reduced-motion: CelebrationBurst bị chặn hoàn toàn (đúng luật).
    expect(burstParticles()).toBe(0);
  });

  it('hoạt động thứ 2+ trong ngày: không dòng khoảnh khắc, không burst', async () => {
    stubMatchMedia(false);
    useStreakStore.setState({
      status: fixture({ currentStreak: 5, todayCounted: true, unitsToday: 1 }),
    });
    nextPayload = fixture({ currentStreak: 5, todayCounted: true, unitsToday: 2 });
    await renderHarness();
    const text = container.textContent ?? '';
    expect(text).not.toContain('hôm nay đã được tính');
    expect(text).not.toContain('Cột mốc mới');
    expect(burstParticles()).toBe(0);
  });

  it('chạm cột mốc: chỉ ăn mừng mốc, không bắn chồng khoảnh khắc ngày thường', async () => {
    useStreakStore.setState({
      status: fixture({ currentStreak: 6, todayCounted: false, unitsToday: 0 }),
    });
    nextPayload = fixture({ currentStreak: 7, todayCounted: true, unitsToday: 1, pendingMilestone: 7 });
    await renderHarness();
    const text = container.textContent ?? '';
    expect(text).toContain('Cột mốc mới: chuỗi 7 ngày!');
    expect(text).not.toContain('hôm nay đã được tính');
  });

  it('reduced-motion TẮT: khoảnh khắc ngày thường bắn burst tầng 1 (12 hạt + 1 vòng)', async () => {
    stubMatchMedia(false);
    useStreakStore.setState({
      status: fixture({ currentStreak: 4, todayCounted: false, unitsToday: 0 }),
    });
    nextPayload = fixture({ currentStreak: 5, todayCounted: true, unitsToday: 1 });
    await renderHarness();
    expect(container.textContent ?? '').toContain('hôm nay đã được tính');
    expect(burstParticles()).toBe(12);
    expect(burstRings()).toBe(1);
  });
});
