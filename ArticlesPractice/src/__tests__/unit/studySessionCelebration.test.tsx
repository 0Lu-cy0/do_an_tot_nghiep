// @vitest-environment jsdom
/**
 * Test ĂN MỪNG ĐỢT 2 — Bề mặt B Học từ (thiết kế B1, 2026-11-17):
 *
 * 1. Hàm thuần cổng: studySummaryCelebrationTier (sạch → 2, có
 *    sai → 1) + shouldBurstForFeedback (chỉ mastered ngoài vòng
 *    làm lại mới bắn hạt).
 * 2. Xong một từ thường → CHỈ micro-pop banner feedback (một
 *    animation scale trên chính banner, không overlay hạt).
 * 3. Mastered → bắn hạt tầng 1 từ banner (12 hạt + 1 vòng);
 *    mastered ở vòng làm lại → không hạt, vẫn micro-pop; mastered
 *    là từ cuối phiên → không hạt ở banner (tổng kết bao trọn).
 * 4. Tổng kết phiên: phiên có sai → tầng 1 không tiếng; phiên
 *    sạch → tầng 2 + tiếng ăn mừng qua kênh hiệu ứng; mở lại
 *    phiên đã completed từ trước → không bắn, không tiếng; phiên
 *    đã bắn rồi thì re-render không bắn lại.
 * 5. prefers-reduced-motion → không pop, không hạt.
 *
 * Khuôn theo studySessionAdvancePause.test.tsx (mock service
 * vocab + seed store trực tiếp) và celebrationBurst.test.tsx
 * (stub WAAPI + mock keySound/AudioContext để nghe tiếng).
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';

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

const soundBuffers = vi.hoisted(() => ({
  CELEB: { kind: 'celebration' } as unknown as AudioBuffer,
}));

vi.mock('../../utils/keySound', () => ({
  generateKeyClickBuffer: vi.fn(() => ({}) as AudioBuffer),
  generateBeepBuffer: vi.fn(() => ({}) as AudioBuffer),
  generateChimeBuffer: vi.fn(() => ({}) as AudioBuffer),
  generateCelebrationBuffer: vi.fn(() => soundBuffers.CELEB),
  playBufferWithGain: vi.fn(),
}));

class FakeAudioContext {
  state = 'running';
  sampleRate = 44100;
  resume = vi.fn(async () => undefined);
  close = vi.fn(async () => undefined);
}
vi.stubGlobal('AudioContext', FakeAudioContext);

import * as keySound from '../../utils/keySound';
import { useVocabStore } from '../../stores/useVocabStore';
import type { StageFeedback } from '../../stores/useVocabStore';
import { useSettingsStore } from '../../hooks/useSettings';
import StudySession, {
  shouldBurstForFeedback,
  studySummaryCelebrationTier,
} from '../../components/vocab/StudySession';
import type {
  VocabSessionInfo,
  VocabSessionItem,
  VocabSettings,
} from '../../services/vocab';

const playSpy = keySound.playBufferWithGain as unknown as ReturnType<typeof vi.fn>;

const BASE_SETTINGS: VocabSettings = {
  newPerDay: 15,
  reviewRatio: 2,
  easyMaxWrong: 0,
  goodMaxWrong: 3,
  hardMaxWrong: 6,
  cefrLevels: ['A1', 'A2'],
  currentLevel: null,
  effectiveLevel: 'A2',
  levelSource: 'default',
  fillReviewEnabled: false,
  advanceDelayMs: 1000,
  advanceManual: false,
};

function makeItem(overrides: Partial<VocabSessionItem> = {}): VocabSessionItem {
  return {
    id: 'item-1',
    word: 'simmer',
    kind: 'new',
    position: 0,
    stage: 'follow',
    stages: ['follow', 'listen'],
    status: 'in_progress',
    isRetry: false,
    wrongTimes: 0,
    durationMs: 0,
    grade: null,
    sentence: null,
    articleId: null,
    card: {
      word: 'simmer',
      phonetic: '/ˈsɪmə/',
      audioUrl: null,
      definitions: [
        { pos: 'verb', meaning_en: 'cook gently', meaning_vi: 'ninh nhỏ lửa', example: null },
      ],
      cefr_level: 'B2',
      family_root: null,
      forms: [],
      tags: [],
    },
    ...overrides,
  };
}

function makeSession(status: string): VocabSessionInfo {
  return {
    id: 'sess-1',
    studyDate: '2026-11-17',
    status,
    newQuota: 15,
    reviewQuota: 30,
    totalItems: 2,
    currentPosition: 0,
  };
}

function makeFeedback(overrides: Partial<StageFeedback> = {}): StageFeedback {
  return {
    itemId: 'item-1',
    word: 'simmer',
    grade: 3,
    gradeLabel: 'Tốt',
    nextDueAt: null,
    filteredWrong: 0,
    mastered: false,
    ...overrides,
  };
}

/* ---------- WAAPI stub (ghi lại target + keyframes) ---------- */

interface AnimateCall {
  target: unknown;
  keyframes: unknown;
}
let animateCalls: AnimateCall[] = [];
let pendingResolvers: Array<() => void> = [];
const originalAnimate = HTMLElement.prototype.animate;

function installAnimateStub() {
  animateCalls = [];
  pendingResolvers = [];
  HTMLElement.prototype.animate = function (this: HTMLElement, keyframes: unknown) {
    animateCalls.push({ target: this, keyframes });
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

function seedStore(patch: Record<string, unknown>) {
  useVocabStore.setState({
    session: makeSession('in_progress'),
    items: [],
    settings: BASE_SETTINGS,
    loading: false,
    error: null,
    submitting: false,
    stageWrong: 0,
    stageStartedAt: null,
    stageEndedAt: null,
    feedback: null,
    ...patch,
  } as never);
}

async function mountSession(patch: Record<string, unknown>) {
  seedStore(patch);
  await act(async () => {
    root.render(
      createElement(MemoryRouter, null, createElement(StudySession, { sessionId: 'sess-1' }))
    );
  });
}

async function updateStore(patch: Record<string, unknown>) {
  await act(async () => {
    useVocabStore.setState(patch as never);
  });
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
function bannerEl(): HTMLElement | null {
  return container.querySelector('[role="status"]');
}
function bannerPopCalls(): AnimateCall[] {
  const banner = bannerEl();
  return animateCalls.filter((c) => c.target === banner);
}

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  installAnimateStub();
  stubMatchMedia(false);
  document.documentElement.removeAttribute('data-theme');
  // Kênh hiệu ứng BẬT (để nghe được tiếng ăn mừng ở ca phiên
  // sạch); tiếng phím tắt để các stage không phát click.
  const currentSettings = useSettingsStore.getState().settings;
  useSettingsStore.setState({
    settings: { ...currentSettings, keyboardSoundEnabled: false, effectsEnabled: true },
  });
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(async () => {
  resolveAllAnimations();
  await act(async () => {
    root.unmount();
  });
  container.remove();
  document.querySelectorAll('[data-celebration-overlay]').forEach((el) => el.remove());
  HTMLElement.prototype.animate = originalAnimate;
  document.documentElement.removeAttribute('data-theme');
});

/* ---------- Hàm thuần cổng ---------- */

describe('cổng ăn mừng Học từ — hàm thuần', () => {
  it('studySummaryCelebrationTier: 0 sai → tầng 2; có sai → tầng 1', () => {
    expect(studySummaryCelebrationTier(0)).toBe(2);
    expect(studySummaryCelebrationTier(1)).toBe(1);
    expect(studySummaryCelebrationTier(7)).toBe(1);
  });

  it('shouldBurstForFeedback: chỉ mastered ngoài vòng làm lại', () => {
    const normal = makeItem({ id: 'item-1', status: 'done' });
    const retry = makeItem({ id: 'item-1', status: 'done', isRetry: true });
    expect(shouldBurstForFeedback(null, [normal])).toBe(false);
    expect(shouldBurstForFeedback(makeFeedback({ mastered: false }), [normal])).toBe(false);
    expect(shouldBurstForFeedback(makeFeedback({ mastered: true }), [normal])).toBe(true);
    expect(shouldBurstForFeedback(makeFeedback({ mastered: true }), [retry])).toBe(false);
    // Item không còn trong danh sách: không chặn một mastered thật.
    expect(shouldBurstForFeedback(makeFeedback({ mastered: true }), [])).toBe(true);
  });
});

/* ---------- Micro-pop + cổng mastered ở banner ---------- */

describe('StudySession — khoảnh khắc xong một từ', () => {
  const twoItems = () => [
    makeItem({ id: 'item-1', position: 0 }),
    makeItem({ id: 'item-2', word: 'harvest', position: 1, status: 'pending' }),
  ];

  it('từ thường: chỉ micro-pop banner (scale), không bắn hạt', async () => {
    await mountSession({ items: twoItems() });
    const callsBefore = animateCalls.length;

    await updateStore({
      items: [
        makeItem({ id: 'item-1', position: 0, status: 'done', grade: 3 }),
        makeItem({ id: 'item-2', word: 'harvest', position: 1, status: 'in_progress' }),
      ],
      feedback: makeFeedback({ mastered: false }),
    });

    expect(bannerEl()).not.toBeNull();
    expect(overlay()).toBeNull();
    const pops = bannerPopCalls();
    expect(pops).toHaveLength(1);
    expect(JSON.stringify(pops[0].keyframes)).toContain('scale(0.98)');
    // Không animation nào khác ngoài cú pop của banner.
    expect(animateCalls.length).toBe(callsBefore + 1);
  });

  it('mastered: bắn hạt tầng 1 từ banner (12 hạt + 1 vòng), kèm micro-pop', async () => {
    await mountSession({ items: twoItems() });

    await updateStore({
      items: [
        makeItem({ id: 'item-1', position: 0, status: 'done', grade: 4 }),
        makeItem({ id: 'item-2', word: 'harvest', position: 1, status: 'in_progress' }),
      ],
      feedback: makeFeedback({ mastered: true, grade: 4, gradeLabel: 'Dễ' }),
    });

    expect(overlay()).not.toBeNull();
    expect(particleCount()).toBe(12);
    expect(ringCount()).toBe(1);
    expect(bannerPopCalls()).toHaveLength(1);
  });

  it('mastered ở vòng làm lại: không bắn hạt, vẫn micro-pop', async () => {
    await mountSession({
      items: [
        makeItem({ id: 'item-1', position: 0, isRetry: true }),
        makeItem({ id: 'item-2', word: 'harvest', position: 1, status: 'pending', isRetry: true }),
      ],
    });

    await updateStore({
      items: [
        makeItem({ id: 'item-1', position: 0, status: 'done', isRetry: true }),
        makeItem({ id: 'item-2', word: 'harvest', position: 1, status: 'in_progress', isRetry: true }),
      ],
      feedback: makeFeedback({ mastered: true }),
    });

    expect(bannerEl()).not.toBeNull();
    expect(overlay()).toBeNull();
    expect(bannerPopCalls()).toHaveLength(1);
  });

  it('mastered là từ cuối phiên: không bắn ở banner (tổng kết bao trọn)', async () => {
    await mountSession({ items: [makeItem({ id: 'item-1', position: 0 })] });

    await updateStore({
      items: [makeItem({ id: 'item-1', position: 0, status: 'done', grade: 4 })],
      feedback: makeFeedback({ mastered: true, grade: 4, gradeLabel: 'Dễ' }),
    });

    expect(bannerEl()).not.toBeNull();
    expect(overlay()).toBeNull();
  });

  it('prefers-reduced-motion: không micro-pop, không bắn hạt', async () => {
    await mountSession({ items: twoItems() });
    stubMatchMedia(true);
    const callsBefore = animateCalls.length;

    await updateStore({
      items: [
        makeItem({ id: 'item-1', position: 0, status: 'done', grade: 4 }),
        makeItem({ id: 'item-2', word: 'harvest', position: 1, status: 'in_progress' }),
      ],
      feedback: makeFeedback({ mastered: true, grade: 4, gradeLabel: 'Dễ' }),
    });

    expect(bannerEl()).not.toBeNull();
    expect(overlay()).toBeNull();
    expect(animateCalls.length).toBe(callsBefore);
  });
});

/* ---------- Tổng kết phiên ---------- */

describe('StudySession — khoảnh khắc tổng kết phiên', () => {
  const doneItems = (wrong1: number, wrong2: number) => [
    makeItem({ id: 'item-1', position: 0, status: 'done', grade: 3, wrongTimes: wrong1 }),
    makeItem({
      id: 'item-2',
      word: 'harvest',
      position: 1,
      status: 'done',
      grade: 3,
      wrongTimes: wrong2,
    }),
  ];

  it('phiên có sai: bắn tầng 1 (12 hạt), KHÔNG phát tiếng ăn mừng', async () => {
    await mountSession({
      items: [
        makeItem({ id: 'item-1', position: 0, status: 'done', grade: 2, wrongTimes: 2 }),
        makeItem({ id: 'item-2', word: 'harvest', position: 1 }),
      ],
    });

    await updateStore({
      session: makeSession('completed'),
      items: doneItems(2, 0),
    });

    expect(overlay()).not.toBeNull();
    expect(particleCount()).toBe(12);
    expect(ringCount()).toBe(1);
    expect(playSpy).not.toHaveBeenCalled();
  });

  it('phiên sạch 0 sai: bắn tầng 2 (26 hạt) + tiếng ăn mừng qua kênh hiệu ứng', async () => {
    await mountSession({
      items: [
        makeItem({ id: 'item-1', position: 0, status: 'done', grade: 4, wrongTimes: 0 }),
        makeItem({ id: 'item-2', word: 'harvest', position: 1 }),
      ],
    });

    await updateStore({
      session: makeSession('completed'),
      items: doneItems(0, 0),
    });

    expect(overlay()).not.toBeNull();
    expect(particleCount()).toBe(26);
    expect(ringCount()).toBe(2);
    expect(playSpy).toHaveBeenCalledTimes(1);
    expect(playSpy.mock.calls[0]?.[1]).toBe(soundBuffers.CELEB);

    // Đã bắn rồi: store đổi (object phiên mới, vẫn completed)
    // không bắn lại, không kêu lại.
    await act(async () => {
      resolveAllAnimations();
    });
    expect(overlay()).toBeNull();
    await updateStore({ session: { ...makeSession('completed'), currentPosition: 2 } });
    expect(overlay()).toBeNull();
    expect(playSpy).toHaveBeenCalledTimes(1);
  });

  it('mở lại phiên đã completed từ trước: không bắn hạt, không tiếng', async () => {
    await mountSession({
      session: makeSession('completed'),
      items: doneItems(0, 0),
    });

    expect(container.textContent).toContain('Hoàn thành phiên học');
    expect(overlay()).toBeNull();
    expect(particleCount()).toBe(0);
    expect(playSpy).not.toHaveBeenCalled();
  });
});
