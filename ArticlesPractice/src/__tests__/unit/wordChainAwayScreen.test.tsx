// @vitest-environment jsdom
/**
 * Test trạng thái "đang bận" (away) ở GameScreen:
 *  - thẻ người thật away hiện chữ "Đang bận" + mờ thẻ (opacity-60);
 *  - bot không bao giờ hiện "Đang bận" dù store có cờ;
 *  - ưu tiên hiển thị: mất kết nối thắng đang bận;
 *  - tín hiệu ẩn tab (visibilitychange) và blur/focus cửa sổ báo
 *    'player:away' qua setMyAway tới fake socket ghi emit.
 */
import { describe, it, expect, afterEach } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { useWordChainStore } from '../../stores/wordChainStore';
import GameScreen from '../../components/wordchain/GameScreen';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const USER = {
  id: 'u1', displayName: 'Người Chơi', avatar: '😀',
  rp: 0, tier: 'Đồng', level: 4, rankName: 'Đồng IV', progress: 0,
  wins: 0, bestStreak: 0, totalWords: 0,
} as any;

type EmitCall = { event: string; payload: any };
let emitCalls: EmitCall[] = [];

function makeFakeSocket() {
  emitCalls = [];
  return {
    on: () => undefined,
    emit: (event: string, payload: any) => {
      emitCalls.push({ event, payload });
    },
    connected: true,
  } as any;
}

let container: HTMLDivElement;
let root: Root;

function mount(el: React.ReactElement) {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => {
    root.render(el);
  });
  return container;
}

afterEach(() => {
  act(() => {
    root?.unmount();
  });
  container?.remove();
  // Khôi phục document.hidden sau mỗi test (test d ghi đè nó).
  Object.defineProperty(document, 'hidden', { value: false, configurable: true });
});

function renderGame(overrides: Record<string, any> = {}) {
  const fakeSocket = makeFakeSocket();
  useWordChainStore.setState({
    user: USER,
    screen: 'game',
    socket: fakeSocket,
    matchId: 'm1',
    connected: true,
    roomCode: null,
    gameMode: 'vocab_practice',
    levelCap: 'A2',
    players: [
      { id: 'u1', displayName: 'Người Chơi', avatar: '😀', isBot: false, lives: 3 },
      { id: 'u2', displayName: 'Bạn Hai', avatar: '🙂', isBot: false, lives: 3 },
      { id: 'b1', displayName: 'Bot Một', avatar: '🤖', isBot: true, lives: 3 },
    ],
    presenceByPlayer: {},
    awayByPlayer: {},
    wordChain: ['apple'],
    chainMeta: [
      { word: 'apple', level: 'A1', viaLifeline: false, rareConnection: false, segment: 1 },
    ],
    currentSegment: 1,
    chainBreaks: 0,
    continuationCount: null,
    currentTurnUserId: 'u1',
    turnDeadline: Date.now() + 10_000,
    turnDurationMs: 15_000,
    serverClockOffsetMs: 0,
    requiredLetter: 'E',
    myLives: 3,
    hintsUsed: 0,
    hintWords: [],
    hintEntries: null,
    hintLearning: false,
    lifelineArmed: false,
    lifelinesUsed: 0,
    pendingWord: null,
    rejectedWord: null,
    rejectedCode: null,
    rejectionReason: null,
    rejectedMeta: null,
    blockedAttemptsThisTurn: 0,
    socketError: null,
    eventFeed: null,
    eventFeedKind: null,
    chainBrokenNotice: null,
    turnPaused: false,
    pausedRemainingMs: null,
    ...overrides,
  } as any);
  return mount(createElement(GameScreen));
}

function findCard(el: HTMLElement, displayName: string) {
  return Array.from(el.querySelectorAll('div')).find(
    (d) => typeof d.className === 'string' && d.className.includes('flex-shrink-0') && d.textContent?.includes(displayName),
  );
}

describe('GameScreen — trạng thái "đang bận" (away)', () => {
  it('a. người thật away → thẻ hiện "Đang bận" + opacity-60; thẻ của mình không có', () => {
    const el = renderGame({ awayByPlayer: { u2: true } });
    const cardU2 = findCard(el, 'Bạn Hai');
    expect(cardU2, 'phải tìm thấy thẻ của u2').toBeDefined();
    expect(cardU2!.textContent).toContain('Đang bận');
    expect(cardU2!.className).toContain('opacity-60');

    const cardU1 = findCard(el, 'Người Chơi');
    expect(cardU1, 'phải tìm thấy thẻ của mình').toBeDefined();
    expect(cardU1!.textContent).not.toContain('Đang bận');
  });

  it('b. bot dù có cờ away trong store → không hiện "Đang bận"', () => {
    const el = renderGame({ awayByPlayer: { b1: true } });
    const cardBot = findCard(el, 'Bot Một');
    expect(cardBot, 'phải tìm thấy thẻ của bot').toBeDefined();
    expect(cardBot!.textContent).not.toContain('Đang bận');
    expect(el.textContent).not.toContain('Đang bận');
  });

  it('c. vừa away vừa mất kết nối → hiện "Đang mất kết nối", KHÔNG hiện "Đang bận"', () => {
    const el = renderGame({
      awayByPlayer: { u2: true },
      presenceByPlayer: { u2: 'disconnected' },
    });
    const cardU2 = findCard(el, 'Bạn Hai');
    expect(cardU2, 'phải tìm thấy thẻ của u2').toBeDefined();
    expect(cardU2!.textContent).toContain('Đang mất kết nối');
    expect(cardU2!.textContent).not.toContain('Đang bận');
  });

  it('d. ẩn tab / blur cửa sổ → emit player:away true; hiện lại / focus → emit false', () => {
    renderGame();
    // Bỏ qua các emit lúc mount (report ban đầu + reconnect).
    emitCalls.length = 0;

    Object.defineProperty(document, 'hidden', { value: true, configurable: true });
    act(() => {
      document.dispatchEvent(new Event('visibilitychange'));
    });
    expect(emitCalls).toContainEqual({ event: 'player:away', payload: { matchId: 'm1', away: true } });

    emitCalls.length = 0;
    Object.defineProperty(document, 'hidden', { value: false, configurable: true });
    act(() => {
      document.dispatchEvent(new Event('visibilitychange'));
    });
    expect(emitCalls).toContainEqual({ event: 'player:away', payload: { matchId: 'm1', away: false } });

    emitCalls.length = 0;
    act(() => {
      window.dispatchEvent(new Event('blur'));
    });
    expect(emitCalls).toContainEqual({ event: 'player:away', payload: { matchId: 'm1', away: true } });

    emitCalls.length = 0;
    act(() => {
      window.dispatchEvent(new Event('focus'));
    });
    expect(emitCalls).toContainEqual({ event: 'player:away', payload: { matchId: 'm1', away: false } });

    Object.defineProperty(document, 'hidden', { value: false, configurable: true });
  });
});
