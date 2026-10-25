// @vitest-environment jsdom
/**
 * Test Pha 1 game Nối Từ THEO CẤP (frontend):
 *  - store: match:start/match:end mang dữ kiện cấp; word:accepted căn
 *    meta chuỗi (cấp/hiếm/phao/đoạn, hạt giống placeholder);
 *    word:rejected hai mã bị chặn → rejectedMeta + đếm lần trong lượt
 *    (reset ở turn:start); chain:broken → đoạn mới + banner;
 *    hint:reveal payload giàu → hintEntries + cờ học; tới lượt mình mà
 *    chữ mỏng (continuationCount ≤ 5) → tự xin gợi ý ĐÚNG một lần/lượt;
 *    POOL_NOT_READY ở hàng chờ Học từ mới → kéo về sảnh;
 *    joinVocabPractice gửi kèm levelCap; cấp nhớ theo tài khoản.
 *  - sảnh: chip A1–C1 (không C2) kèm số từ pool-info, chọn cấp lưu
 *    localStorage theo hồ sơ, nút bắt đầu gửi đúng cấp đã chọn, hộp
 *    thông báo POOL_NOT_READY có nút thử lại.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock('../../components/wordchain/ChatPanel', () => ({
  default: () => null,
}));

import {
  useWordChainStore,
  alignChainMeta,
  vocabLevelStorageKey,
} from '../../stores/wordChainStore';
import LobbyScreen from '../../components/wordchain/LobbyScreen';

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

const ME = { id: 'u1', displayName: 'Người Chơi', avatar: '😀', isBot: false, lives: 3, eliminated: false, wordsCount: 0 };
const BOT = { id: 'bot1', displayName: 'Bot', avatar: '🤖', isBot: true, lives: 3, eliminated: false, wordsCount: 0 };

function startGradedMatch(handlers: Map<string, Handler>) {
  fire(handlers, 'match:start', {
    matchId: 'm1',
    players: [ME, BOT],
    wordChain: [],
    mode: 'vocab_practice',
    levelCap: 'A2',
  });
}

describe('alignChainMeta', () => {
  it('căn theo chỉ số: giữ meta đã biết, chỉ số cuối dùng meta sự kiện, chỉ số lạ nhận placeholder', () => {
    const prev = [
      { word: 'apple', segment: 1, level: 'A1', rareConnection: false, viaLifeline: false },
    ];
    const next = alignChainMeta(prev, ['apple', 'elephant'], { segment: 1, level: 'A2', rareConnection: true, viaLifeline: false });
    expect(next).toHaveLength(2);
    expect(next[0]).toEqual(prev[0]);
    expect(next[1]).toEqual({ word: 'elephant', segment: 1, level: 'A2', rareConnection: true, viaLifeline: false, playerId: null });
  });

  it('hạt giống lần đầu lộ diện (không qua accepted) → placeholder đoạn mặc định, level null', () => {
    const next = alignChainMeta([], ['seed'], undefined, 1);
    expect(next[0]).toEqual({ word: 'seed', segment: 1, level: null, rareConnection: false, viaLifeline: false, playerId: null });
  });
});

describe('wordChainStore — ván theo cấp (Pha 1)', () => {
  let handlers: Map<string, Handler>;
  let emits: { event: string; data: any }[];

  beforeEach(() => {
    const fake = makeFakeSocket();
    handlers = fake.handlers;
    emits = fake.emits;
    localStorage.clear();
    useWordChainStore.setState({
      socket: fake.socket,
      user: { id: 'u1', displayName: 'Người Chơi', avatar: '😀' } as any,
      screen: 'lobby',
      matchId: null,
      gameMode: null,
      wordChain: [],
      chainMeta: [],
      levelCap: null,
      currentSegment: 1,
      chainBreaks: 0,
      continuationCount: null,
      blockedAttemptsThisTurn: 0,
      rejectedMeta: null,
      rejectedWord: null,
      rejectedCode: null,
      rejectionReason: null,
      pendingWord: null,
      pendingLifelineWord: null,
      lifelineArmed: false,
      lifelinesUsed: 0,
      hintWords: [],
      hintEntries: null,
      hintLearning: false,
      hintsUsed: 0,
      myLives: 3,
      chainBrokenNotice: null,
      playedWords: [],
      gradedStats: null,
      socketError: null,
      selectedVocabLevel: 'A2',
      eventFeed: null,
    });
    useWordChainStore.getState()._setupSocketListeners();
  });

  it("'match:start' có levelCap → ván có cấp; thiếu levelCap → ván luật cũ (null)", () => {
    startGradedMatch(handlers);
    expect(useWordChainStore.getState().levelCap).toBe('A2');

    fire(handlers, 'match:start', {
      matchId: 'm2', players: [ME, BOT], wordChain: [], mode: 'solo_rank',
    });
    expect(useWordChainStore.getState().levelCap).toBeNull();
  });

  it("'word:accepted' ván có cấp → chainMeta mang cấp/đoạn/hiếm; hạt giống ở chỉ số trước là placeholder", () => {
    startGradedMatch(handlers);
    fire(handlers, 'word:accepted', {
      matchId: 'm1', userId: 'bot1', word: 'ran', chain: ['river', 'ran'],
      segment: 1, level: 'A1', rareConnection: true,
    });
    const s = useWordChainStore.getState();
    expect(s.wordChain).toEqual(['river', 'ran']);
    expect(s.chainMeta).toHaveLength(2);
    // 'river' là hạt giống hệ thống gieo — chưa từng qua accepted.
    expect(s.chainMeta[0]).toMatchObject({ word: 'river', level: null, segment: 1 });
    expect(s.chainMeta[1]).toEqual({
      word: 'ran', segment: 1, level: 'A1', rareConnection: true, viaLifeline: false, playerId: 'bot1',
    });
    expect(s.currentSegment).toBe(1);
  });

  it("từ của mình nộp QUA PHAO được accepted → meta viaLifeline + lifelinesUsed tăng", () => {
    startGradedMatch(handlers);
    const store = useWordChainStore.getState();
    store.submitWordLifeline('zebra');
    // Đợt A: lifeline cũng gửi kèm turnId của lượt hiện tại (ở ca này
    // chưa có 'turn:start' mang turnId nên giá trị là null).
    expect(emits).toContainEqual({ event: 'word:lifeline', data: { matchId: 'm1', word: 'zebra', turnId: null } });
    fire(handlers, 'word:accepted', {
      matchId: 'm1', userId: 'u1', word: 'zebra', chain: ['apple', 'zebra'],
      segment: 1, level: 'A2', rareConnection: false,
    });
    const s = useWordChainStore.getState();
    expect(s.chainMeta[1].viaLifeline).toBe(true);
    expect(s.lifelinesUsed).toBe(1);
    expect(s.pendingLifelineWord).toBeNull();
  });

  it("'word:rejected' OUT_OF_LEVEL → rejectedMeta (cấp thật + nghĩa) và đếm lần bị chặn; mã trừ mạng KHÔNG đếm; turn:start reset", () => {
    startGradedMatch(handlers);
    fire(handlers, 'word:rejected', {
      matchId: 'm1', word: 'university', code: 'OUT_OF_LEVEL',
      message: 'Từ "university" thuộc cấp B2 — phòng này chỉ tới A2',
      wordLevel: 'B2', meaningVi: 'trường đại học',
    });
    let s = useWordChainStore.getState();
    expect(s.rejectedMeta).toEqual({ wordLevel: 'B2', meaningVi: 'trường đại học', viaLifeline: false });
    expect(s.blockedAttemptsThisTurn).toBe(1);

    fire(handlers, 'word:rejected', {
      matchId: 'm1', word: 'zzzz', code: 'NOT_IN_SYSTEM', message: 'Từ "zzzz" chưa có trong bộ từ của hệ thống',
    });
    s = useWordChainStore.getState();
    expect(s.blockedAttemptsThisTurn).toBe(2);
    expect(s.rejectedMeta?.wordLevel).toBeNull();

    fire(handlers, 'word:rejected', {
      matchId: 'm1', word: 'apple', code: 'WRONG_START_LETTER', message: 'Từ phải bắt đầu bằng "r"',
    });
    expect(useWordChainStore.getState().blockedAttemptsThisTurn).toBe(2);

    fire(handlers, 'turn:start', { matchId: 'm1', userId: 'bot1', deadline: 123, requiredLetter: 'e' });
    expect(useWordChainStore.getState().blockedAttemptsThisTurn).toBe(0);
  });

  it("'word:rejected' qua đường phao → rejectedMeta.viaLifeline = true", () => {
    startGradedMatch(handlers);
    fire(handlers, 'word:rejected', {
      matchId: 'm1', word: 'xyzq', code: 'NOT_IN_SYSTEM', message: 'không có', viaLifeline: true,
    });
    expect(useWordChainStore.getState().rejectedMeta?.viaLifeline).toBe(true);
  });

  it("'chain:broken' → đoạn mới, đếm đứt chuỗi, banner + chuỗi căn lại kèm hạt giống", () => {
    startGradedMatch(handlers);
    fire(handlers, 'word:accepted', {
      matchId: 'm1', userId: 'u1', word: 'box', chain: ['box'], segment: 1, level: 'A1', rareConnection: false,
    });
    fire(handlers, 'chain:broken', {
      matchId: 'm1', letter: 'x', segment: 2, seedWord: 'apple', chain: ['box', 'apple'],
    });
    const s = useWordChainStore.getState();
    expect(s.currentSegment).toBe(2);
    expect(s.chainBreaks).toBe(1);
    expect(s.wordChain).toEqual(['box', 'apple']);
    expect(s.requiredLetter).toBe('E');
    expect(s.chainMeta[1]).toMatchObject({ word: 'apple', segment: 2 });
    expect(s.chainBrokenNotice).toEqual({ letter: 'X', segment: 2, seedWord: 'apple' });
  });

  it("'hint:reveal' payload giàu (ván có cấp) → hintEntries + hintLearning; payload chuỗi (ván cũ) → hintWords", () => {
    startGradedMatch(handlers);
    fire(handlers, 'hint:reveal', {
      matchId: 'm1',
      words: [{ word: 'egg', meaningVi: 'quả trứng', phonetic: '/eɡ/' }],
      learningHint: true, continuationCount: 2,
    });
    let s = useWordChainStore.getState();
    expect(s.hintEntries).toEqual([{ word: 'egg', meaningVi: 'quả trứng', phonetic: '/eɡ/' }]);
    expect(s.hintLearning).toBe(true);
    expect(s.continuationCount).toBe(2);
    expect(s.hintsUsed).toBe(1);

    fire(handlers, 'hint:reveal', { matchId: 'm1', words: ['egg', 'elephant'] });
    s = useWordChainStore.getState();
    expect(s.hintWords).toEqual(['egg', 'elephant']);
    expect(s.hintEntries).toBeNull();
  });

  it("tới lượt mình + chữ mỏng (continuationCount ≤ 5) → tự xin gợi ý ĐÚNG một lần cho lượt đó", () => {
    startGradedMatch(handlers);
    fire(handlers, 'turn:start', {
      matchId: 'm1', userId: 'u1', deadline: 555, requiredLetter: 'x', continuationCount: 3,
    });
    const hintEmits = () => emits.filter((e) => e.event === 'hint:request');
    expect(hintEmits()).toHaveLength(1);
    // Resync cùng lượt (cùng deadline) không xin lại.
    fire(handlers, 'turn:start', {
      matchId: 'm1', userId: 'u1', deadline: 555, requiredLetter: 'x', continuationCount: 3,
    });
    expect(hintEmits()).toHaveLength(1);
    // Lượt mới (deadline khác) được xin lại.
    fire(handlers, 'turn:start', {
      matchId: 'm1', userId: 'u1', deadline: 777, requiredLetter: 'x', continuationCount: 2,
    });
    expect(hintEmits()).toHaveLength(2);
  });

  it("chữ KHÔNG mỏng hoặc không phải lượt mình → không tự xin gợi ý", () => {
    startGradedMatch(handlers);
    fire(handlers, 'turn:start', {
      matchId: 'm1', userId: 'u1', deadline: 555, requiredLetter: 'a', continuationCount: 40,
    });
    fire(handlers, 'turn:start', {
      matchId: 'm1', userId: 'bot1', deadline: 556, requiredLetter: 'x', continuationCount: 1,
    });
    expect(emits.filter((e) => e.event === 'hint:request')).toHaveLength(0);
    expect(useWordChainStore.getState().continuationCount).toBe(1);
  });

  it("'match:end' ván có cấp → playedWords + gradedStats cho màn kết quả", () => {
    startGradedMatch(handlers);
    fire(handlers, 'match:end', {
      results: [{ userId: 'u1', placement: 1, isBot: false, wordsCount: 3 }],
      wordChain: ['river', 'ran'],
      levelCap: 'A2',
      playedWords: [
        { word: 'river', level: 'A1', meaningVi: 'con sông', isNewForPlayer: true, viaLifeline: false, rareConnection: false, segment: 1 },
        { word: 'ran', level: 'A1', meaningVi: null, isNewForPlayer: false, viaLifeline: true, rareConnection: true, segment: 1 },
      ],
      gradedStats: { chainBreaks: 1, lifelinesUsed: 1, rareConnections: 1 },
    });
    const s = useWordChainStore.getState();
    expect(s.screen).toBe('results');
    expect(s.playedWords).toHaveLength(2);
    expect(s.playedWords[0].isNewForPlayer).toBe(true);
    expect(s.gradedStats).toEqual({ chainBreaks: 1, lifelinesUsed: 1, rareConnections: 1 });
    expect(s.levelCap).toBe('A2');
  });

  it("POOL_NOT_READY khi đang chờ ván theo cấp → kéo về sảnh (Học từ mới và — từ Pha 3 — cả Đấu hạng bracket)", () => {
    useWordChainStore.setState({ screen: 'queue', gameMode: 'vocab_practice' });
    fire(handlers, 'error', { code: 'POOL_NOT_READY', message: 'Bộ từ theo cấp đang được nạp' });
    let s = useWordChainStore.getState();
    expect(s.screen).toBe('lobby');
    expect(s.socketError?.code).toBe('POOL_NOT_READY');

    // Pha 1 ranked chưa theo cấp nên lỗi này giữ nguyên màn chờ; Pha 3
    // ranked LUÔN theo bracket nên server cũng từ chối bằng
    // POOL_NOT_READY → kéo về sảnh như vocab (xem wordChainGradedRank).
    useWordChainStore.setState({ screen: 'queue', gameMode: 'solo_rank', socketError: null });
    fire(handlers, 'error', { code: 'POOL_NOT_READY', message: 'Bộ từ theo cấp đang được nạp' });
    s = useWordChainStore.getState();
    expect(s.screen).toBe('lobby');
  });

  it("joinVocabPractice gửi kèm levelCap đã chọn; setVocabLevel lưu theo hồ sơ", () => {
    useWordChainStore.getState().setVocabLevel('B1');
    expect(localStorage.getItem(vocabLevelStorageKey('u1'))).toBe('B1');
    expect(useWordChainStore.getState().selectedVocabLevel).toBe('B1');

    useWordChainStore.getState().joinVocabPractice();
    expect(emits).toContainEqual({
      event: 'queue:join',
      data: { userId: 'u1', mode: 'vocab_practice', levelCap: 'B1' },
    });
    expect(useWordChainStore.getState().screen).toBe('queue');
  });

  it("patchChainWordLevel vá nhãn cấp còn thiếu cho MỌI vị trí của từ trong chuỗi", () => {
    startGradedMatch(handlers);
    fire(handlers, 'word:accepted', {
      matchId: 'm1', userId: 'bot1', word: 'ran', chain: ['river', 'ran'],
      segment: 1, level: 'A1', rareConnection: false,
    });
    useWordChainStore.getState().patchChainWordLevel('river', 'A1');
    expect(useWordChainStore.getState().chainMeta[0].level).toBe('A1');
  });

  it("'turn:start' lượt đầu kèm openingWord/openingLevel → dựng đầu chuỗi [hạt giống] kèm nhãn cấp; accepted sau đó GIỮ cấp hạt giống", () => {
    startGradedMatch(handlers);
    fire(handlers, 'turn:start', {
      matchId: 'm1', userId: 'u1', deadline: 999, requiredLetter: 'r',
      continuationCount: 120, openingWord: 'river', openingLevel: 'A1',
    });
    let s = useWordChainStore.getState();
    expect(s.wordChain).toEqual(['river']);
    expect(s.chainMeta).toEqual([
      { word: 'river', segment: 1, level: 'A1', rareConnection: false, viaLifeline: false, playerId: null },
    ]);

    // Trước đợt vá, hạt giống chỉ lộ diện ở 'word:accepted' đầu tiên
    // với placeholder cấp null. Nay meta đã biết ở turn:start được
    // alignChainMeta giữ nguyên khi chuỗi đầy đủ về.
    fire(handlers, 'word:accepted', {
      matchId: 'm1', userId: 'bot1', word: 'ran', chain: ['river', 'ran'],
      segment: 1, level: 'A1', rareConnection: false,
    });
    s = useWordChainStore.getState();
    expect(s.chainMeta[0]).toMatchObject({ word: 'river', level: 'A1' });
    expect(s.chainMeta[1]).toMatchObject({ word: 'ran', level: 'A1' });
  });

  it("openingWord bị BỎ QUA khi chuỗi local đã có từ (không ghi đè chuỗi đang chơi)", () => {
    startGradedMatch(handlers);
    fire(handlers, 'turn:start', {
      matchId: 'm1', userId: 'u1', deadline: 999, requiredLetter: 'r',
      continuationCount: 120, openingWord: 'river', openingLevel: 'A1',
    });
    // Lượt sau mà payload vẫn còn openingWord (server lạ/lỗi) → chuỗi
    // đang chơi giữ nguyên, không dựng lại từ đầu.
    fire(handlers, 'turn:start', {
      matchId: 'm1', userId: 'bot1', deadline: 1000, requiredLetter: 'n',
      openingWord: 'zebra', openingLevel: 'B2',
    });
    const s = useWordChainStore.getState();
    expect(s.wordChain).toEqual(['river']);
    expect(s.chainMeta[0]).toMatchObject({ word: 'river', level: 'A1' });
  });

  it("'match:state' kèm chainMeta → meta lấy nguyên từ server; KHÔNG kèm → đường placeholder như cũ", () => {
    startGradedMatch(handlers);
    fire(handlers, 'match:state', {
      matchId: 'm1', mode: 'vocab_practice', roomCode: null,
      wordChain: ['river', 'ran'],
      players: [ME, BOT],
      currentPlayerId: 'u1', deadline: 1234,
      requiredLetter: 'n', levelCap: 'A2', currentSegment: 1, chainBreaks: 0,
      chainMeta: [
        { level: 'A1', rareConnection: false, viaLifeline: false, segment: 1 },
        { level: 'A1', rareConnection: true, viaLifeline: true, segment: 1 },
      ],
    });
    let s = useWordChainStore.getState();
    expect(s.chainMeta).toEqual([
      { word: 'river', segment: 1, level: 'A1', rareConnection: false, viaLifeline: false, playerId: null },
      { word: 'ran', segment: 1, level: 'A1', rareConnection: true, viaLifeline: true, playerId: null },
    ]);

    // Snapshot KHÔNG kèm chainMeta (server cũ): chỉ số đã biết giữ
    // nguyên, chỉ số mới nhận placeholder cấp null như trước đợt vá.
    fire(handlers, 'match:state', {
      matchId: 'm1', mode: 'vocab_practice', roomCode: null,
      wordChain: ['river', 'ran', 'nap'],
      players: [ME, BOT],
      currentPlayerId: 'u1', deadline: 1235,
      requiredLetter: 'p', levelCap: 'A2', currentSegment: 1, chainBreaks: 0,
    });
    s = useWordChainStore.getState();
    expect(s.chainMeta[0]).toMatchObject({ word: 'river', level: 'A1' });
    expect(s.chainMeta[2]).toEqual({
      word: 'nap', segment: 1, level: null, rareConnection: false, viaLifeline: false, playerId: null,
    });
  });
});

describe('LobbyScreen — chọn cấp Học từ mới (Pha 1)', () => {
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
      user: {
        id: 'u1', displayName: 'Người Chơi', avatar: '😀',
        tier: 0, rankName: 'Sắt', rp: 0, progress: 0,
      } as any,
      screen: 'lobby',
      leaderboard: [],
      leaderboardError: null,
      selectedVocabLevel: 'A2',
      poolInfo: {
        ready: true,
        levels: [
          { level: 'A1', lemmas: 100, totalWithForms: 300, removedX: 1, playable: 1365 },
          { level: 'A2', lemmas: 200, totalWithForms: 700, removedX: 2, playable: 2842 },
          { level: 'B1', lemmas: 300, totalWithForms: 1200, removedX: 3, playable: 4519 },
          { level: 'B2', lemmas: 400, totalWithForms: 1800, removedX: 4, playable: 6905 },
          { level: 'C1', lemmas: 500, totalWithForms: 2200, removedX: 5, playable: 9122 },
        ],
      },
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

  // Pha 3: sảnh có HAI nhóm chip cấp (bracket Đấu hạng + Học từ mới)
  // nên helper phải khoanh đúng nhóm Học từ mới.
  const chipFor = (level: string) =>
    Array.from(
      container.querySelector('[aria-labelledby="vocab-level-label"]')?.querySelectorAll('button') ?? [],
    ).find(
      (b) => b.getAttribute('aria-pressed') !== null && b.textContent?.startsWith(level),
    );

  it('hiện chip A1–C1 kèm số từ chơi được, KHÔNG có chip C2; mặc định chọn A2', () => {
    for (const level of ['A1', 'A2', 'B1', 'B2', 'C1']) {
      expect(chipFor(level), `chip ${level}`).toBeDefined();
    }
    expect(chipFor('C2')).toBeUndefined();
    expect(chipFor('A2')?.getAttribute('aria-pressed')).toBe('true');
    expect(chipFor('A1')?.textContent).toContain((1365).toLocaleString('vi-VN'));
    expect(container.textContent).toContain('Mới bắt đầu? A1–A2. Khá vững? B1 trở lên.');
  });

  it('bấm chip B1 → store đổi cấp + lưu localStorage theo hồ sơ; nút bắt đầu gửi đúng cấp', () => {
    act(() => {
      chipFor('B1')?.click();
    });
    expect(useWordChainStore.getState().selectedVocabLevel).toBe('B1');
    expect(localStorage.getItem(vocabLevelStorageKey('u1'))).toBe('B1');
    expect(chipFor('B1')?.getAttribute('aria-pressed')).toBe('true');

    const startBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Bắt đầu học từ mới'),
    );
    act(() => {
      startBtn?.click();
    });
    expect(emits).toContainEqual({
      event: 'queue:join',
      data: { userId: 'u1', mode: 'vocab_practice', levelCap: 'B1' },
    });
  });

  it('POOL_NOT_READY → hộp thông báo thân thiện kèm nút Thử lại', () => {
    act(() => {
      useWordChainStore.setState({
        socketError: { code: 'POOL_NOT_READY', message: 'Bộ từ theo cấp đang được nạp, thử lại sau ít giây' },
      });
    });
    expect(container.textContent).toContain('đang được nạp trên máy chủ');
    const retryBtn = Array.from(container.querySelectorAll('button')).find(
      (b) => b.textContent === 'Thử lại',
    );
    expect(retryBtn).toBeDefined();
  });
});
