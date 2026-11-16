// @vitest-environment jsdom
/**
 * Test Đợt 1 gói hiệu ứng ăn mừng (2026-11-17):
 *
 * 1. Helper CelebrationBurst: bắn đúng số hạt/vòng theo tầng
 *    (tầng 1 = 12 hạt + 1 vòng, tầng 2 = 26 hạt + 2 vòng), tự gỡ
 *    overlay khi animation kết thúc, KHÔNG bắn khi
 *    prefers-reduced-motion, không bắn lại với cùng fireKey,
 *    bắn tiếp khi fireKey đổi, hạt vuông ở neo / tròn ở classic.
 * 2. Cổng tầng ở StatsPanel qua hàm thuần celebrationTierForAccuracy
 *    + cờ justCompleted: mở lại bài đã hoàn thành (justCompleted
 *    = false) thì accuracy 100 cũng không bắn; <90% không bắn.
 * 3. Âm thanh: useKeyboardSound.playCelebrationSound đi qua kênh
 *    hiệu ứng (tắt effectsEnabled thì im), buffer riêng khác
 *    chuông hoàn thành.
 *
 * WAAPI được stub ở HTMLElement.prototype.animate với finished
 * kiểm soát được — cùng tinh thần khuôn theme.test.tsx (stub
 * animate + matchMedia trên window).
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, createElement, useRef } from 'react';
import type { RefObject } from 'react';
import { createRoot, type Root } from 'react-dom/client';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const soundBuffers = vi.hoisted(() => ({
  CHIME: { kind: 'chime' } as unknown as AudioBuffer,
  CELEB: { kind: 'celebration' } as unknown as AudioBuffer,
}));

vi.mock('../../utils/keySound', () => ({
  generateKeyClickBuffer: vi.fn(() => ({}) as AudioBuffer),
  generateBeepBuffer: vi.fn(() => ({}) as AudioBuffer),
  generateChimeBuffer: vi.fn(() => soundBuffers.CHIME),
  generateCelebrationBuffer: vi.fn(() => soundBuffers.CELEB),
  playBufferWithGain: vi.fn(),
}));

// WordLookup không thuộc phạm vi test này — mock về null để cây
// StatsPanel nhẹ và không kéo theo tầng tra từ điển.
vi.mock('../../components/WordLookup', () => ({ default: () => null }));

class FakeAudioContext {
  state = 'running';
  sampleRate = 44100;
  resume = vi.fn(async () => undefined);
  close = vi.fn(async () => undefined);
}
vi.stubGlobal('AudioContext', FakeAudioContext);

import * as keySound from '../../utils/keySound';
import CelebrationBurst, {
  celebrationTierForAccuracy,
  type CelebrationTier,
} from '../../components/ui/CelebrationBurst';
import StatsPanel from '../../components/StatsPanel';
import { useKeyboardSound } from '../../hooks/useKeyboardSound';
import { useSettingsStore } from '../../hooks/useSettings';
import type { Stats } from '../../types';

/* ---------- WAAPI stub ---------- */

let pendingResolvers: Array<() => void> = [];
let animateCallCount = 0;
const originalAnimate = HTMLElement.prototype.animate;

function installAnimateStub() {
  pendingResolvers = [];
  animateCallCount = 0;
  HTMLElement.prototype.animate = function () {
    animateCallCount += 1;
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

function resolveAllAnimations() {
  const resolvers = pendingResolvers;
  pendingResolvers = [];
  resolvers.forEach((r) => r());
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

/* ---------- Render helpers ---------- */

let container: HTMLDivElement;
let root: Root;

async function mount(element: React.ReactNode) {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => {
    root.render(element);
  });
}

async function rerender(element: React.ReactNode) {
  await act(async () => {
    root.render(element);
  });
}

async function settleAnimations() {
  await act(async () => {
    resolveAllAnimations();
  });
}

function BurstHost({ fireKey, tier }: { fireKey: string | null; tier: CelebrationTier }) {
  const originRef = useRef<HTMLDivElement>(null);
  return createElement(
    'div',
    null,
    createElement('div', { ref: originRef }, 'Độ chính xác'),
    createElement(CelebrationBurst, { fireKey, originRef, tier }),
  );
}

function overlay(): HTMLElement | null {
  return document.querySelector('[data-celebration-overlay]');
}
function particleCount(): number {
  return document.querySelectorAll('[data-celebration-particle]').length;
}
function ringCount(): number {
  return document.querySelectorAll('[data-celebration-ring]').length;
}

function makeStats(accuracy: number): Stats {
  return {
    accuracy,
    totalWords: 20,
    correctWords: Math.round((accuracy / 100) * 20),
    wrongWords: 20 - Math.round((accuracy / 100) * 20),
    timeSpent: 95,
    wordsPerMinute: 12,
  } as Stats;
}

beforeEach(() => {
  installAnimateStub();
  stubMatchMedia(false);
  document.documentElement.removeAttribute('data-theme');
});

afterEach(async () => {
  resolveAllAnimations();
  if (root) {
    await act(async () => {
      root.unmount();
    });
  }
  container?.remove();
  document.querySelectorAll('[data-celebration-overlay]').forEach((el) => el.remove());
  HTMLElement.prototype.animate = originalAnimate;
  document.documentElement.removeAttribute('data-theme');
});

/* ---------- Helper ---------- */

describe('CelebrationBurst — helper dùng chung', () => {
  it('tầng 1: bắn 12 hạt + 1 vòng trong overlay không chặn chuột', async () => {
    await mount(createElement(BurstHost, { fireKey: 'done-1', tier: 1 }));
    expect(overlay()).not.toBeNull();
    expect(overlay()?.getAttribute('aria-hidden')).toBe('true');
    expect(overlay()?.style.pointerEvents).toBe('none');
    expect(particleCount()).toBe(12);
    expect(ringCount()).toBe(1);
  });

  it('tầng 2: bắn 26 hạt + 2 vòng', async () => {
    await mount(createElement(BurstHost, { fireKey: 'done-2', tier: 2 }));
    expect(particleCount()).toBe(26);
    expect(ringCount()).toBe(2);
  });

  it('tự gỡ sạch overlay khi mọi animation kết thúc', async () => {
    await mount(createElement(BurstHost, { fireKey: 'done-3', tier: 2 }));
    expect(overlay()).not.toBeNull();
    await settleAnimations();
    expect(overlay()).toBeNull();
    expect(particleCount()).toBe(0);
  });

  it('prefers-reduced-motion → không bắn, không gọi animate', async () => {
    stubMatchMedia(true);
    await mount(createElement(BurstHost, { fireKey: 'done-4', tier: 2 }));
    expect(overlay()).toBeNull();
    expect(animateCallCount).toBe(0);
  });

  it('fireKey null → không bắn', async () => {
    await mount(createElement(BurstHost, { fireKey: null, tier: 2 }));
    expect(overlay()).toBeNull();
    expect(animateCallCount).toBe(0);
  });

  it('cùng fireKey re-render không bắn lại; đổi fireKey thì bắn lần mới', async () => {
    await mount(createElement(BurstHost, { fireKey: 'same', tier: 1 }));
    await settleAnimations();
    expect(overlay()).toBeNull();
    const callsAfterFirst = animateCallCount;

    await rerender(createElement(BurstHost, { fireKey: 'same', tier: 1 }));
    expect(overlay()).toBeNull();
    expect(animateCallCount).toBe(callsAfterFirst);

    await rerender(createElement(BurstHost, { fireKey: 'another', tier: 1 }));
    expect(overlay()).not.toBeNull();
    expect(particleCount()).toBe(12);
  });

  it('theme neo → hạt vuông cạnh cứng; classic → hạt tròn mềm', async () => {
    document.documentElement.setAttribute('data-theme', 'neo');
    await mount(createElement(BurstHost, { fireKey: 'neo-1', tier: 1 }));
    const neoParticle = document.querySelector('[data-celebration-particle]') as HTMLElement;
    expect(neoParticle.style.borderRadius).toBe('2px');
    await settleAnimations();

    document.documentElement.removeAttribute('data-theme');
    await rerender(createElement(BurstHost, { fireKey: 'classic-1', tier: 1 }));
    const classicParticle = document.querySelector('[data-celebration-particle]') as HTMLElement;
    expect(classicParticle.style.borderRadius).toBe('50%');
  });
});

/* ---------- Phân tầng + cổng justCompleted ở StatsPanel ---------- */

describe('celebrationTierForAccuracy — hàm suy tầng thuần', () => {
  it('100 → 2; 90–99 → 1; dưới 90 → 0', () => {
    expect(celebrationTierForAccuracy(100)).toBe(2);
    expect(celebrationTierForAccuracy(99)).toBe(1);
    expect(celebrationTierForAccuracy(90)).toBe(1);
    expect(celebrationTierForAccuracy(89)).toBe(0);
    expect(celebrationTierForAccuracy(0)).toBe(0);
  });
});

describe('StatsPanel — cổng ăn mừng bề mặt A', () => {
  function panel(accuracy: number, justCompleted: boolean) {
    return createElement(StatsPanel, {
      stats: makeStats(accuracy),
      wrongWords: [],
      justCompleted,
      onRestart: () => {},
      onChooseAnother: () => {},
    });
  }

  it('vừa hoàn thành + 100% → bắn tầng 2 (26 hạt)', async () => {
    await mount(panel(100, true));
    expect(particleCount()).toBe(26);
    expect(ringCount()).toBe(2);
  });

  it('vừa hoàn thành + 95% → bắn tầng 1 (12 hạt)', async () => {
    await mount(panel(95, true));
    expect(particleCount()).toBe(12);
    expect(ringCount()).toBe(1);
  });

  it('vừa hoàn thành + 85% → không bắn', async () => {
    await mount(panel(85, true));
    expect(overlay()).toBeNull();
  });

  it('mở lại bài đã hoàn thành (justCompleted = false) + 100% → không bắn lại', async () => {
    await mount(panel(100, false));
    expect(overlay()).toBeNull();
    expect(particleCount()).toBe(0);
  });
});

/* ---------- Âm thanh ăn mừng qua kênh hiệu ứng ---------- */

describe('useKeyboardSound.playCelebrationSound — kênh hiệu ứng', () => {
  const playSpy = keySound.playBufferWithGain as unknown as ReturnType<typeof vi.fn>;
  let soundApi: ReturnType<typeof useKeyboardSound> | null = null;

  function SoundProbe() {
    soundApi = useKeyboardSound();
    return null;
  }

  beforeEach(() => {
    vi.clearAllMocks();
    soundApi = null;
  });

  it('phát đúng buffer ăn mừng (khác chuông hoàn thành) khi hiệu ứng đang bật', async () => {
    useSettingsStore.getState().updateSettings({ effectsEnabled: true });
    await mount(createElement(SoundProbe));
    act(() => {
      soundApi?.playCelebrationSound();
    });
    expect(playSpy).toHaveBeenCalledTimes(1);
    expect(playSpy.mock.calls[0]?.[1]).toBe(soundBuffers.CELEB);
  });

  it('tắt kênh hiệu ứng trong Cài đặt → im lặng như các hiệu ứng khác', async () => {
    useSettingsStore.getState().updateSettings({ effectsEnabled: false });
    await mount(createElement(SoundProbe));
    act(() => {
      soundApi?.playCelebrationSound();
    });
    expect(playSpy).not.toHaveBeenCalled();
  });

  it('chuông hoàn thành thường vẫn dùng buffer chuông như cũ', async () => {
    useSettingsStore.getState().updateSettings({ effectsEnabled: true });
    await mount(createElement(SoundProbe));
    act(() => {
      soundApi?.playCompleteChime();
    });
    expect(playSpy).toHaveBeenCalledTimes(1);
    expect(playSpy.mock.calls[0]?.[1]).toBe(soundBuffers.CHIME);
  });
});
