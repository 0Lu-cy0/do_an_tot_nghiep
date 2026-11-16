// @vitest-environment jsdom
/**
 * Test Đợt 3 gói hiệu ứng ăn mừng (2026-11-17) — Bề mặt C Nối Từ:
 *
 * 1. Hàm thuần wordChainCelebrationTier trên toàn ma trận chế độ
 *    (solo_rank / vocab_practice / daily_chain / custom_room) ×
 *    kết cục: thắng (gồm hoà hạng nhất = placement 1), kỷ lục
 *    Daily, ≥2 nối hiếm, hạng 2, thua trắng, khán giả.
 * 2. Cổng ở ResultsScreen (store thật như resultsScreenRp.test):
 *    thắng ván → bắn tầng 2 + tiếng ăn mừng qua kênh hiệu ứng;
 *    hạng 2 → tầng 1 không tiếng; thua → không bắn; quay lại màn
 *    kết quả của cùng một ván (remount) → không bắn lại; ván mới
 *    (matchId mới) → bắn theo kết cục ván đó; Daily chờ dailyInfo
 *    nạp xong mới chốt phán quyết kỷ lục.
 * 3. C1 phụ: chip nối hiếm của CHÍNH người xem ở tổng kết chuỗi
 *    có vòng pulse; chip nối hiếm của người khác thì không.
 *
 * WAAPI stub cùng khuôn celebrationBurst.test.tsx.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';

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

class FakeAudioContext {
  state = 'running';
  sampleRate = 44100;
  resume = vi.fn(async () => undefined);
  close = vi.fn(async () => undefined);
}
vi.stubGlobal('AudioContext', FakeAudioContext);

import * as keySound from '../../utils/keySound';
import ResultsScreen, {
  wordChainCelebrationTier,
} from '../../components/wordchain/ResultsScreen';
import {
  useWordChainStore,
  type ChainWordMeta,
  type MatchResult,
} from '../../stores/wordChainStore';
import { useSettingsStore } from '../../hooks/useSettings';
import type { DailyTodayResponse } from '../../services/wordchainDaily';

/* ---------- WAAPI stub (khuôn celebrationBurst.test) ---------- */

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

/* ---------- Seed store + render ---------- */

const USER = {
  id: 'u1',
  displayName: 'Người Chơi',
  avatar: '😀',
  rp: 120,
  tier: 'Đồng',
  level: 4,
  rankName: 'Đồng IV',
  progress: 0,
  wins: 0,
  bestStreak: 0,
  totalWords: 0,
};

let container: HTMLDivElement;
let root: Root | null = null;

function botResults(myResult: MatchResult): MatchResult[] {
  return [1, 2, 3, 4]
    .filter((p) => p !== myResult.placement)
    .map((placement) => ({
      userId: `bot-${placement}`,
      isBot: true,
      placement,
      wordsCount: 5,
    }));
}

function seedBase(overrides: Record<string, unknown>) {
  const seed = {
    user: USER,
    players: [],
    results: [],
    resultWordChain: ['apple', 'elephant', 'tiger'],
    gameMode: null,
    matchId: null,
    levelCap: null,
    chainMeta: [],
    playedWords: [],
    gradedStats: null,
    myBlockedWords: [],
    activeDaily: null,
    dailyInfo: null,
    resultDurationMs: null,
    challenge: null,
    ...overrides,
  };
  // setState của zustand nhận Partial<WordChainState> (interface
  // không export) — seed gồm mặc định + overrides theo từng ca;
  // các giá trị có kiểu riêng (MatchResult, DailyTodayResponse…)
  // đã được chú thích tại nơi khai báo.
  useWordChainStore.setState(
    seed as unknown as Parameters<typeof useWordChainStore.setState>[0],
  );
}

function renderResults() {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => {
    root!.render(createElement(MemoryRouter, null, createElement(ResultsScreen)));
  });
}

function unmountResults() {
  if (root) {
    act(() => {
      root!.unmount();
    });
    root = null;
  }
  container?.remove();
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

const playSpy = keySound.playBufferWithGain as unknown as ReturnType<typeof vi.fn>;

beforeEach(() => {
  installAnimateStub();
  stubMatchMedia(false);
  vi.clearAllMocks();
  useSettingsStore.getState().updateSettings({ effectsEnabled: true });
  document.documentElement.removeAttribute('data-theme');
});

afterEach(() => {
  resolveAllAnimations();
  unmountResults();
  document.querySelectorAll('[data-celebration-overlay]').forEach((el) => el.remove());
  HTMLElement.prototype.animate = originalAnimate;
  document.documentElement.removeAttribute('data-theme');
});

/* ---------- 1. Ma trận suy tầng thuần ---------- */

describe('wordChainCelebrationTier — ma trận chế độ × kết cục', () => {
  const tier = wordChainCelebrationTier;

  it('solo_rank: thắng → 2; hoà hạng nhất (placement 1) → 2; hạng 2 → 1', () => {
    expect(tier({ gameMode: 'solo_rank', myPlacement: 1, isDailyRecord: false, myRareConnections: 0 })).toBe(2);
    // Hoà hạng nhất: server chốt placement 1 cho mọi người đồng
    // hạng đầu — cùng một tín hiệu placement === 1.
    expect(tier({ gameMode: 'solo_rank', myPlacement: 1, isDailyRecord: false, myRareConnections: 3 })).toBe(2);
    expect(tier({ gameMode: 'solo_rank', myPlacement: 2, isDailyRecord: false, myRareConnections: 0 })).toBe(1);
  });

  it('solo_rank: hạng thấp + ≥2 nối hiếm → 1; hạng thấp + <2 nối hiếm → 0 (thua trắng)', () => {
    expect(tier({ gameMode: 'solo_rank', myPlacement: 3, isDailyRecord: false, myRareConnections: 2 })).toBe(1);
    expect(tier({ gameMode: 'solo_rank', myPlacement: 4, isDailyRecord: false, myRareConnections: 1 })).toBe(0);
    expect(tier({ gameMode: 'solo_rank', myPlacement: 4, isDailyRecord: false, myRareConnections: 0 })).toBe(0);
  });

  it('vocab_practice: hạng 1 → 2; hạng 2 → 1; ≥2 nối hiếm → 1; còn lại → 0', () => {
    expect(tier({ gameMode: 'vocab_practice', myPlacement: 1, isDailyRecord: false, myRareConnections: 0 })).toBe(2);
    expect(tier({ gameMode: 'vocab_practice', myPlacement: 2, isDailyRecord: false, myRareConnections: 0 })).toBe(1);
    expect(tier({ gameMode: 'vocab_practice', myPlacement: 5, isDailyRecord: false, myRareConnections: 2 })).toBe(1);
    expect(tier({ gameMode: 'vocab_practice', myPlacement: 5, isDailyRecord: false, myRareConnections: 0 })).toBe(0);
  });

  it('custom_room: thắng → 2; hạng 2 → 1; ≥2 nối hiếm → 1; thua trắng → 0', () => {
    expect(tier({ gameMode: 'custom_room', myPlacement: 1, isDailyRecord: false, myRareConnections: 0 })).toBe(2);
    expect(tier({ gameMode: 'custom_room', myPlacement: 2, isDailyRecord: false, myRareConnections: 0 })).toBe(1);
    expect(tier({ gameMode: 'custom_room', myPlacement: 3, isDailyRecord: false, myRareConnections: 4 })).toBe(1);
    expect(tier({ gameMode: 'custom_room', myPlacement: 3, isDailyRecord: false, myRareConnections: 0 })).toBe(0);
  });

  it('daily_chain: kỷ lục ngày → 2; không kỷ lục + ≥2 nối hiếm → 1; không kỷ lục + ít nối hiếm → 0', () => {
    expect(tier({ gameMode: 'daily_chain', myPlacement: 1, isDailyRecord: true, myRareConnections: 0 })).toBe(2);
    expect(tier({ gameMode: 'daily_chain', myPlacement: 1, isDailyRecord: false, myRareConnections: 2 })).toBe(1);
    expect(tier({ gameMode: 'daily_chain', myPlacement: 1, isDailyRecord: false, myRareConnections: 0 })).toBe(0);
  });

  it('daily_chain: placement 1 KHÔNG tự lên tầng 2 khi không phải kỷ lục (ván solo)', () => {
    expect(tier({ gameMode: 'daily_chain', myPlacement: 1, isDailyRecord: false, myRareConnections: 1 })).toBe(0);
  });

  it('khán giả (myPlacement null) → 0 ở mọi chế độ', () => {
    for (const gameMode of ['solo_rank', 'vocab_practice', 'daily_chain', 'custom_room', null]) {
      expect(
        tier({ gameMode, myPlacement: null, isDailyRecord: true, myRareConnections: 9 }),
      ).toBe(0);
    }
  });
});

/* ---------- 2. Cổng ở ResultsScreen ---------- */

describe('ResultsScreen — cổng ăn mừng Đợt 3', () => {
  it('thắng ván ranked → bắn tầng 2 (26 hạt + 2 vòng) + tiếng ăn mừng qua kênh hiệu ứng', () => {
    const myResult: MatchResult = {
      userId: 'u1', isBot: false, placement: 1, wordsCount: 9,
      rpBefore: 100, rpDelta: 20, rpAfter: 120, rareConnections: 0,
    };
    seedBase({
      gameMode: 'solo_rank',
      matchId: 'm-win-ranked',
      results: [myResult, ...botResults(myResult)],
    });
    renderResults();
    expect(overlay()).not.toBeNull();
    expect(particleCount()).toBe(26);
    expect(ringCount()).toBe(2);
    expect(playSpy).toHaveBeenCalledTimes(1);
    expect(playSpy.mock.calls[0]?.[1]).toBe(soundBuffers.CELEB);
  });

  it('hạng 2 ranked → bắn tầng 1 (12 hạt + 1 vòng), KHÔNG tiếng ăn mừng', () => {
    const myResult: MatchResult = {
      userId: 'u1', isBot: false, placement: 2, wordsCount: 7,
      rpBefore: 100, rpDelta: 5, rpAfter: 105, rareConnections: 0,
    };
    seedBase({
      gameMode: 'solo_rank',
      matchId: 'm-second-ranked',
      results: [myResult, ...botResults(myResult)],
    });
    renderResults();
    expect(particleCount()).toBe(12);
    expect(ringCount()).toBe(1);
    expect(playSpy).not.toHaveBeenCalled();
  });

  it('thua trắng (hạng 4, 0 nối hiếm) → không bắn, không tiếng', () => {
    const myResult: MatchResult = {
      userId: 'u1', isBot: false, placement: 4, wordsCount: 2,
      rpBefore: 100, rpDelta: -10, rpAfter: 90, rareConnections: 0,
    };
    seedBase({
      gameMode: 'solo_rank',
      matchId: 'm-lose-ranked',
      results: [myResult, ...botResults(myResult)],
    });
    renderResults();
    expect(overlay()).toBeNull();
    expect(playSpy).not.toHaveBeenCalled();
  });

  it('hạng 3 nhưng ≥2 nối hiếm (tín hiệu gradedStats) → bắn tầng 1', () => {
    const myResult: MatchResult = {
      userId: 'u1', isBot: false, placement: 3, wordsCount: 8,
    };
    seedBase({
      gameMode: 'vocab_practice',
      matchId: 'm-rare-vocab',
      levelCap: 'B1',
      results: [myResult, ...botResults(myResult)],
      gradedStats: { chainBreaks: 1, lifelinesUsed: 0, rareConnections: 2, botThinEndings: 0 },
    });
    renderResults();
    expect(particleCount()).toBe(12);
    expect(playSpy).not.toHaveBeenCalled();
  });

  it('quay lại màn kết quả của CÙNG ván (remount) → không bắn lại; ván MỚI thắng → bắn tiếp', () => {
    const win: MatchResult = {
      userId: 'u1', isBot: false, placement: 1, wordsCount: 9,
      rpBefore: 100, rpDelta: 20, rpAfter: 120, rareConnections: 0,
    };
    seedBase({
      gameMode: 'solo_rank',
      matchId: 'm-rematch-guard',
      results: [win, ...botResults(win)],
    });
    renderResults();
    expect(particleCount()).toBe(26);
    resolveAllAnimations();
    unmountResults();
    expect(overlay()).toBeNull();

    // Remount với đúng trạng thái của ván cũ (chuyển màn rồi quay
    // lại) — Set gác ở mức module chặn bắn lại.
    renderResults();
    expect(overlay()).toBeNull();
    expect(particleCount()).toBe(0);
    unmountResults();

    // Ván mới (matchId mới) thắng → ăn mừng theo kết cục ván đó.
    seedBase({
      gameMode: 'solo_rank',
      matchId: 'm-rematch-guard-2',
      results: [win, ...botResults(win)],
    });
    renderResults();
    expect(particleCount()).toBe(26);
  });

  it('Daily kỷ lục: chờ dailyInfo nạp xong mới bắn tầng 2', () => {
    const myResult: MatchResult = {
      userId: 'u1', isBot: false, placement: 1, wordsCount: 7,
    };
    const dailyInfo: DailyTodayResponse = {
      dateKey: '2026-11-17',
      dayNumber: 12,
      streak: { current: 3, longest: 5 },
      levels: [
        {
          level: 'B1',
          startWord: 'apple',
          myBest: { chainLength: 7, totalWords: 7, rareConnections: 0, lifelinesUsed: 1, attempts: 2 },
        },
      ],
    };
    seedBase({
      gameMode: 'daily_chain',
      matchId: 'm-daily-record',
      levelCap: 'B1',
      results: [myResult],
      activeDaily: { dateKey: '2026-11-17', dayNumber: 12, challengeId: null, startWord: 'apple' },
      dailyInfo: null,
      gradedStats: { chainBreaks: 0, lifelinesUsed: 1, rareConnections: 0, botThinEndings: 0 },
    });
    renderResults();
    // dailyInfo chưa nạp → phán quyết kỷ lục chưa chốt → chưa bắn.
    expect(overlay()).toBeNull();

    act(() => {
      useWordChainStore.setState({ dailyInfo });
    });
    expect(particleCount()).toBe(26);
    expect(playSpy).toHaveBeenCalledTimes(1);
    expect(playSpy.mock.calls[0]?.[1]).toBe(soundBuffers.CELEB);
  });

  it('Daily KHÔNG kỷ lục (chuỗi ngắn hơn kỷ lục hôm nay) → không bắn', () => {
    const myResult: MatchResult = {
      userId: 'u1', isBot: false, placement: 1, wordsCount: 4,
    };
    seedBase({
      gameMode: 'daily_chain',
      matchId: 'm-daily-norecord',
      levelCap: 'B1',
      results: [myResult],
      activeDaily: { dateKey: '2026-11-17', dayNumber: 12, challengeId: null, startWord: 'apple' },
      dailyInfo: {
        dateKey: '2026-11-17',
        dayNumber: 12,
        streak: { current: 3, longest: 5 },
        levels: [
          {
            level: 'B1',
            startWord: 'apple',
            myBest: { chainLength: 9, totalWords: 9, rareConnections: 0, lifelinesUsed: 0, attempts: 1 },
          },
        ],
      } as DailyTodayResponse,
      gradedStats: { chainBreaks: 0, lifelinesUsed: 0, rareConnections: 1, botThinEndings: 0 },
    });
    renderResults();
    expect(overlay()).toBeNull();
    expect(playSpy).not.toHaveBeenCalled();
  });
});

/* ---------- 3. C1 phụ: pulse chip nối hiếm ---------- */

describe('ResultsScreen — nhịp sáng chip nối hiếm của chính người xem', () => {
  it('chip nối hiếm của mình có vòng pulse; của người khác thì không', () => {
    const myResult: MatchResult = {
      userId: 'u1', isBot: false, placement: 1, wordsCount: 9,
      rpBefore: 100, rpDelta: 20, rpAfter: 120, rareConnections: 1,
    };
    const chainMeta: ChainWordMeta[] = [
      { word: 'apple', segment: 1, level: 'B1', rareConnection: false, viaLifeline: false, playerId: null },
      { word: 'elephant', segment: 1, level: 'B1', rareConnection: true, viaLifeline: false, playerId: 'u1' },
      { word: 'tiger', segment: 1, level: 'B1', rareConnection: true, viaLifeline: false, playerId: 'bot-2' },
    ];
    seedBase({
      gameMode: 'solo_rank',
      matchId: 'm-rare-pulse',
      levelCap: 'B1',
      results: [myResult, ...botResults(myResult)],
      chainMeta,
    });
    renderResults();
    const rings = container.querySelectorAll('[data-rare-pulse-ring]');
    expect(rings.length).toBe(1);
  });
});
