// @vitest-environment jsdom
/**
 * Test Pha 3 game Nối Từ — ĐẤU HẠNG BRACKETS (frontend):
 *  - store: joinSoloQueue gửi kèm bracket đã chọn; setRankLevel nhớ
 *    theo tài khoản qua localStorage (mặc định A2); retryLastGradedJoin
 *    thử lại đúng chế độ; POOL_NOT_READY kéo cả hàng đợi ranked về sảnh;
 *    ván ranked KHÔNG tự xin gợi ý khi chữ mỏng (chế độ học vẫn tự xin).
 *  - LobbyScreen: thẻ Đấu hạng là khối chứa chip bracket A1–C1 (không
 *    C2) kèm số từ pool + dòng hướng dẫn bracket/RP chung; bấm chip đổi
 *    store; nút bắt đầu mang bracket đã chọn.
 *  - QueueScreen: hiện bracket đang chờ ở chế độ solo_rank.
 *  - GameScreen: ván ranked — thanh chỉ báo ghi "Bracket cấp", nút phao
 *    hiện "(còn 1)" và khoá sau khi dùng hết; ván học giữ nhãn cũ.
 *  - ResultsScreen: khối tổng kết học ghi "bracket cấp X" cho ván
 *    ranked, "phòng cấp X" cho các chế độ khác.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

import {
  useWordChainStore,
  rankLevelStorageKey,
} from '../../stores/wordChainStore';
import LobbyScreen from '../../components/wordchain/LobbyScreen';
import QueueScreen from '../../components/wordchain/QueueScreen';
import GameScreen from '../../components/wordchain/GameScreen';
import ResultsScreen from '../../components/wordchain/ResultsScreen';

type Handler = (data: any) => void;

function makeFakeSocket() {
  const handlers = new Map<string, Handler>();
  const emits: { event: string; data: any }[] = [];
  return {
    handlers,
    emits,
    socket: {
      on: (event: string, fn: Handler) => {
        handlers.set(event, fn);
      },
      emit: (event: string, data: any) => {
        emits.push({ event, data });
      },
    } as any,
  };
}

function fire(handlers: Map<string, Handler>, event: string, data: any) {
  const fn = handlers.get(event);
  expect(fn, `handler cho sự kiện ${event} phải tồn tại`).toBeDefined();
  fn!(data);
}

const POOL_INFO = {
  ready: true,
  levels: [
    { level: 'A1', lemmas: 100, totalWithForms: 300, removedX: 1, playable: 1365 },
    { level: 'A2', lemmas: 200, totalWithForms: 700, removedX: 2, playable: 2842 },
    { level: 'B1', lemmas: 300, totalWithForms: 1200, removedX: 3, playable: 4519 },
    { level: 'B2', lemmas: 400, totalWithForms: 1800, removedX: 4, playable: 6905 },
    { level: 'C1', lemmas: 500, totalWithForms: 2200, removedX: 5, playable: 9122 },
  ],
};

const USER = {
  id: 'u1', displayName: 'Người Chơi', avatar: '😀',
  tier: 0, rankName: 'Sắt', rp: 0, progress: 0,
} as any;

// ─── Store ──────────────────────────────────────────────────

describe('wordChainStore — đấu hạng brackets (Pha 3)', () => {
  let handlers: Map<string, Handler>;
  let emits: { event: string; data: any }[];

  beforeEach(() => {
    const fake = makeFakeSocket();
    handlers = fake.handlers;
    emits = fake.emits;
    localStorage.clear();
    useWordChainStore.setState({
      socket: fake.socket,
      user: USER,
      screen: 'lobby',
      gameMode: null,
      selectedRankLevel: 'A2',
      selectedVocabLevel: 'A2',
      lastGradedJoinMode: null,
      socketError: null,
      levelCap: null,
      matchId: null,
      hintsUsed: 0,
      myLives: 3,
    });
    useWordChainStore.getState()._setupSocketListeners();
  });

  it('joinSoloQueue gửi kèm bracket đã chọn + ghi nhớ chế độ vào ván gần nhất', () => {
    useWordChainStore.setState({ selectedRankLevel: 'B1' });
    useWordChainStore.getState().joinSoloQueue();
    expect(emits).toContainEqual({
      event: 'queue:join',
      data: { userId: 'u1', mode: 'solo_rank', levelCap: 'B1' },
    });
    const s = useWordChainStore.getState();
    expect(s.screen).toBe('queue');
    expect(s.gameMode).toBe('solo_rank');
    expect(s.lastGradedJoinMode).toBe('solo_rank');
  });

  it('setRankLevel lưu localStorage theo hồ sơ; _applyProfile đọc lại đúng; rác → A2', () => {
    useWordChainStore.getState().setRankLevel('C1');
    expect(localStorage.getItem(rankLevelStorageKey('u1'))).toBe('C1');

    localStorage.setItem(rankLevelStorageKey('u9'), 'B2');
    useWordChainStore.getState()._applyProfile(
      { id: 'u9', displayName: 'Chín', avatar: '😀', rp: 0, tier: 0, level: 1, rankName: 'Sắt', progress: 0, wins: 0, bestStreak: 0, totalWords: 0, matchHistory: [] },
      { goToLobby: false, manageSocket: false }
    );
    expect(useWordChainStore.getState().selectedRankLevel).toBe('B2');

    localStorage.setItem(rankLevelStorageKey('u7'), 'C2');
    useWordChainStore.getState()._applyProfile(
      { id: 'u7', displayName: 'Bảy', avatar: '😀', rp: 0, tier: 0, level: 1, rankName: 'Sắt', progress: 0, wins: 0, bestStreak: 0, totalWords: 0, matchHistory: [] },
      { goToLobby: false, manageSocket: false }
    );
    expect(useWordChainStore.getState().selectedRankLevel).toBe('A2');
  });

  it('retryLastGradedJoin thử lại ĐÚNG chế độ vừa vào (ranked → ranked, vocab → vocab)', () => {
    useWordChainStore.setState({ lastGradedJoinMode: 'solo_rank', selectedRankLevel: 'A1' });
    useWordChainStore.getState().retryLastGradedJoin();
    expect(emits).toContainEqual({
      event: 'queue:join',
      data: { userId: 'u1', mode: 'solo_rank', levelCap: 'A1' },
    });

    emits.length = 0;
    useWordChainStore.setState({ lastGradedJoinMode: 'vocab_practice', selectedVocabLevel: 'B2' });
    useWordChainStore.getState().retryLastGradedJoin();
    expect(emits).toContainEqual({
      event: 'queue:join',
      data: { userId: 'u1', mode: 'vocab_practice', levelCap: 'B2' },
    });
  });

  it('POOL_NOT_READY khi đang chờ ranked → kéo về sảnh như đường vocab', () => {
    useWordChainStore.setState({ screen: 'queue', gameMode: 'solo_rank' });
    fire(handlers, 'error', { code: 'POOL_NOT_READY', message: 'Bộ từ theo cấp đang được nạp' });
    const s = useWordChainStore.getState();
    expect(s.screen).toBe('lobby');
    expect(s.socketError?.code).toBe('POOL_NOT_READY');
  });

  it('tự gợi ý khi chữ mỏng: ranked KHÔNG tự xin, chế độ học VẪN tự xin', () => {
    useWordChainStore.setState({
      screen: 'game',
      matchId: 'm-rank',
      levelCap: 'A1',
      gameMode: 'solo_rank',
    });
    fire(handlers, 'turn:start', {
      matchId: 'm-rank', userId: 'u1', deadline: 9_000_001,
      requiredLetter: 'B', continuationCount: 3,
    });
    expect(emits.filter((e) => e.event === 'hint:request')).toHaveLength(0);

    useWordChainStore.setState({ gameMode: 'vocab_practice', matchId: 'm-vocab' });
    fire(handlers, 'turn:start', {
      matchId: 'm-vocab', userId: 'u1', deadline: 9_000_002,
      requiredLetter: 'B', continuationCount: 3,
    });
    expect(emits.filter((e) => e.event === 'hint:request')).toHaveLength(1);
  });
});

// ─── LobbyScreen — thẻ Đấu hạng chọn bracket ────────────────

describe('LobbyScreen — chọn bracket Đấu hạng (Pha 3)', () => {
  let container: HTMLDivElement;
  let root: Root;
  let emits: { event: string; data: any }[];

  beforeEach(() => {
    localStorage.clear();
    const fake = makeFakeSocket();
    emits = fake.emits;
    useWordChainStore.setState({
      socket: fake.socket,
      connected: true,
      user: USER,
      screen: 'lobby',
      leaderboard: [],
      leaderboardError: null,
      selectedVocabLevel: 'A2',
      selectedRankLevel: 'A2',
      poolInfo: POOL_INFO,
      socketError: null,
    });
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    act(() => {
      root.render(createElement(LobbyScreen));
    });
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  const rankGroup = () => container.querySelector('[aria-labelledby="rank-level-label"]');
  const rankChipFor = (level: string) =>
    Array.from(rankGroup()?.querySelectorAll('button') ?? []).find(
      (b) => b.getAttribute('aria-pressed') !== null && b.textContent?.startsWith(level),
    );

  it('thẻ Đấu hạng hiện chip bracket A1–C1 kèm số từ, KHÔNG chip C2, mặc định A2 + dòng hướng dẫn bracket/RP chung', () => {
    for (const level of ['A1', 'A2', 'B1', 'B2', 'C1']) {
      expect(rankChipFor(level), `chip bracket ${level}`).toBeDefined();
    }
    expect(rankChipFor('C2')).toBeUndefined();
    expect(rankChipFor('A2')?.getAttribute('aria-pressed')).toBe('true');
    expect(rankChipFor('B1')?.textContent).toContain((4519).toLocaleString('vi-VN'));
    expect(container.textContent).toContain('Chỉ ghép với người cùng bracket');
    expect(container.textContent).toContain('RP tính chung một thang cho mọi bracket');
  });

  it('bấm chip bracket B1 → store đổi + lưu localStorage; bắt đầu qua hộp xác nhận (Đợt B B-03) mới gửi queue:join bracket B1', () => {
    act(() => {
      rankChipFor('B1')?.click();
    });
    expect(useWordChainStore.getState().selectedRankLevel).toBe('B1');
    expect(localStorage.getItem(rankLevelStorageKey('u1'))).toBe('B1');
    expect(rankChipFor('B1')?.getAttribute('aria-pressed')).toBe('true');

    const startBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Bắt đầu đấu hạng · bracket B1'),
    );
    expect(startBtn).toBeDefined();
    act(() => {
      startBtn?.click();
    });
    // Đợt B (B-03): bấm bắt đầu chỉ MỞ hộp xác nhận — chưa emit.
    expect(emits.filter((e) => e.event === 'queue:join')).toHaveLength(0);
    // ĐỢT 3 — BIG UPDATE: hộp xác nhận nay là Base UI Dialog —
    // render qua Portal ở cuối <body>, nên tìm nút qua document.
    const confirmBtn = Array.from(document.querySelectorAll('button')).find(
      (b) => b.textContent === 'Vào đấu hạng',
    );
    expect(confirmBtn).toBeDefined();
    act(() => {
      confirmBtn?.click();
    });
    expect(emits).toContainEqual({
      event: 'queue:join',
      data: { userId: 'u1', mode: 'solo_rank', levelCap: 'B1' },
    });
  });
});

// ─── QueueScreen — hiện bracket đang chờ ────────────────────

describe('QueueScreen — bracket đang chờ (Pha 3)', () => {
  let container: HTMLDivElement;
  let root: Root;

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  function renderQueue(gameMode: string) {
    useWordChainStore.setState({ gameMode, selectedRankLevel: 'B1' } as any);
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    act(() => {
      root.render(createElement(QueueScreen));
    });
  }

  it('solo_rank: hiện dòng bracket cấp đã chọn + bot lấp trong bracket', () => {
    renderQueue('solo_rank');
    expect(container.textContent).toContain('Bracket cấp B1');
    expect(container.textContent).toContain('chỉ ghép với người chơi cùng bracket');
    expect(container.textContent).toContain('bot cũng chơi trong bracket này');
  });

  it('vocab_practice: KHÔNG hiện dòng bracket', () => {
    renderQueue('vocab_practice');
    expect(container.textContent).not.toContain('Bracket cấp');
  });
});

// ─── GameScreen — phao ranked + nhãn bracket ────────────────

describe('GameScreen — ván theo bracket (Pha 3)', () => {
  let container: HTMLDivElement;
  let root: Root;

  function renderGame(overrides: Record<string, any>) {
    useWordChainStore.setState({
      socket: makeFakeSocket().socket,
      connected: true,
      user: USER,
      screen: 'game',
      matchId: 'm1',
      gameMode: 'solo_rank',
      levelCap: 'B1',
      players: [
        { id: 'u1', displayName: 'Người Chơi', avatar: '😀', isBot: false, lives: 3 },
        { id: 'b1', displayName: 'Bot', avatar: '🤖', isBot: true, lives: 3 },
      ],
      wordChain: ['ab'],
      chainMeta: [
        { word: 'ab', level: 'A1', viaLifeline: false, rareConnection: false, segment: 1 },
      ],
      currentTurnUserId: 'u1',
      turnDeadline: Date.now() + 10_000,
      turnDurationMs: 10_000,
      requiredLetter: 'B',
      myLives: 3,
      hintsUsed: 0,
      hintWords: [],
      hintEntries: null,
      lifelineArmed: false,
      lifelinesUsed: 0,
      ...overrides,
    } as any);
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    act(() => {
      root.render(createElement(GameScreen));
    });
  }

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  const lifelineBtn = () =>
    Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Phao đổi chữ'),
    );

  it('ranked: thanh chỉ báo ghi "Bracket cấp B1"; nút phao hiện "(còn 1)" và bấm được', () => {
    renderGame({});
    expect(container.textContent).toContain('Bracket cấp B1');
    const btn = lifelineBtn();
    expect(btn?.textContent).toContain('(còn 1)');
    expect(btn?.hasAttribute('disabled')).toBe(false);
  });

  it('ranked đã dùng hết phao: nút hiện "(còn 0)" và bị khoá', () => {
    renderGame({ lifelinesUsed: 1 });
    const btn = lifelineBtn();
    expect(btn?.textContent).toContain('(còn 0)');
    expect(btn?.hasAttribute('disabled')).toBe(true);
  });

  it('ván học (vocab): giữ nhãn "Phòng cấp" + phao "(đã dùng N)" không giới hạn', () => {
    renderGame({ gameMode: 'vocab_practice', lifelinesUsed: 2 });
    expect(container.textContent).toContain('Phòng cấp B1');
    const btn = lifelineBtn();
    expect(btn?.textContent).toContain('(đã dùng 2)');
    expect(btn?.hasAttribute('disabled')).toBe(false);
  });
});

// ─── ResultsScreen — bracket của ván ────────────────────────

describe('ResultsScreen — tổng kết theo bracket (Pha 3)', () => {
  let container: HTMLDivElement;
  let root: Root;

  function renderResults(gameMode: string) {
    useWordChainStore.setState({
      user: USER,
      results: [1, 2, 3, 4, 5].map((placement) =>
        placement === 1
          ? { userId: 'u1', isBot: false, placement, wordsCount: 5, rpBefore: 100, rpDelta: 30, rpAfter: 130, rpDeltaNominal: 30 }
          : { userId: `bot-${placement}`, isBot: true, placement, wordsCount: 5 },
      ) as any,
      resultWordChain: ['ab', 'ba'],
      chainMeta: [],
      gameMode,
      players: [],
      levelCap: 'B1',
      gradedStats: { chainBreaks: 1, lifelinesUsed: 1, rareConnections: 2 },
      playedWords: [
        { word: 'ab', level: 'A1', meaningVi: null, isNewForPlayer: true, viaLifeline: false, rareConnection: false, segment: 1 },
      ],
    } as any);
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    act(() => {
      // LÝ DO SỬA TEST CŨ (đợt cầu nối FSRS mục 3): ResultsScreen
      // nay dùng useNavigate cho nút ôn FSRS nên phải render
      // trong Router — bọc MemoryRouter, nội dung kiểm tra
      // (chữ bracket/phòng cấp) không đổi.
      root.render(createElement(MemoryRouter, null, createElement(ResultsScreen)));
    });
  }

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  it('ván ranked: khối tổng kết ghi "bracket cấp B1"', () => {
    renderResults('solo_rank');
    expect(container.textContent).toContain('Tổng kết học từ — bracket cấp B1');
  });

  it('ván phòng riêng: giữ chữ "phòng cấp B1"', () => {
    renderResults('custom_room');
    expect(container.textContent).toContain('Tổng kết học từ — phòng cấp B1');
  });
});
