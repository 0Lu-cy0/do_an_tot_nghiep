// @vitest-environment jsdom
/**
 * Test Đợt 2 (FE — Worker C): Daily Chain + thẻ chia sẻ + thách đấu
 * + rematch, theo WORDCHAIN-APPLY-DESIGN.md Mục 5.6/6/7/8:
 *
 *  - shareCard: định dạng 4 dòng khoá cứng; thanh ▓ trần 20; thẻ
 *    KHÔNG chứa từ đã chơi nào ngoài từ mở đầu của seed.
 *  - store: startDaily phát 'daily:start' { levelCap }; startChallenge
 *    phát 'challenge:start' { challengeId }; 'match:start' có khối
 *    daily → activeDaily được set (ván thường → null); lỗi
 *    ALREADY_IN_GAME / CHALLENGE_NOT_FOUND đi qua socketError và kéo
 *    khỏi màn chờ.
 *  - ResultsScreen khối Daily: hiện Daily #N + số liệu + kỷ lục hôm
 *    nay + thẻ chia sẻ; ẨN header "Chiến thắng!/Hạng" và banner
 *    người thắng của ván nhiều người.
 *  - ChallengeScreen: trạng thái chưa chơi / đã chơi; chuỗi của một
 *    lượt CHỈ hiện khi endpoint kèm wordChain cho lượt đó (quy tắc
 *    chống lộ đáp án nằm ở dữ liệu trả về).
 *  - GameScreen ván Daily 1 người: render được với danh sách đúng
 *    1 người chơi (không bot) + nhãn "Daily #N · cấp X".
 */
import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { buildDailyShareCard } from '../../components/wordchain/shareCard';
import ChallengeScreen, {
  sortChallengeAttempts,
} from '../../components/wordchain/ChallengeScreen';
import ResultsScreen from '../../components/wordchain/ResultsScreen';
import GameScreen from '../../components/wordchain/GameScreen';
import { useWordChainStore } from '../../stores/wordChainStore';
import type { ChallengeDetail } from '../../services/wordchainDaily';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const USER = {
  id: 'u1', displayName: 'Người Chơi', avatar: '😀',
  rp: 0, tier: 'Đồng', level: 4, rankName: 'Đồng IV', progress: 0,
  wins: 0, bestStreak: 0, totalWords: 0,
} as any;

// ─── shareCard ──────────────────────────────────────────────

describe('buildDailyShareCard — thẻ chia sẻ Daily (Mục 6)', () => {
  it('định dạng chính xác theo mẫu khoá trong thiết kế', () => {
    const card = buildDailyShareCard({
      dayNumber: 12,
      level: 'B1',
      chainLength: 14,
      rareConnections: 2,
      lifelinesUsed: 0,
      startWord: 'apple',
    });
    expect(card).toBe(
      [
        'Nối Từ ArticlesPractice — Daily #12',
        'Cấp B1 · Chuỗi 14 · Nối hiếm 2 · Phao 0',
        '▓▓▓▓▓▓▓▓▓▓▓▓▓▓ (14 từ)',
        'Từ mở đầu: apple',
      ].join('\n'),
    );
  });

  it('thanh ▓ bị trần ở 20 dù chuỗi dài hơn', () => {
    const card = buildDailyShareCard({
      dayNumber: 3,
      level: 'A2',
      chainLength: 35,
      rareConnections: 1,
      lifelinesUsed: 1,
      startWord: 'river',
    });
    const barLine = card.split('\n')[2];
    expect(barLine).toBe(`${'▓'.repeat(20)} (35 từ)`);
  });

  it('chuỗi 0 từ: dòng thanh không có khoảng trắng thừa ở đầu', () => {
    const card = buildDailyShareCard({
      dayNumber: 1,
      level: 'A1',
      chainLength: 0,
      rareConnections: 0,
      lifelinesUsed: 0,
      startWord: 'cat',
    });
    expect(card.split('\n')[2]).toBe('(0 từ)');
  });

  it('KHÔNG chứa từ đã chơi nào ngoài từ mở đầu (chống lộ đáp án)', () => {
    // Hàm cố ý không nhận chuỗi đã chơi — kiểm chứng bề mặt: với
    // một đường đi giả định, không từ nào của đường đi (trừ seed)
    // xuất hiện trong thẻ.
    const playedChain = ['apple', 'elephant', 'tiger', 'rabbit'];
    const card = buildDailyShareCard({
      dayNumber: 12,
      level: 'B1',
      chainLength: playedChain.length,
      rareConnections: 0,
      lifelinesUsed: 0,
      startWord: 'apple',
    });
    for (const word of playedChain.slice(1)) {
      expect(card).not.toContain(word);
    }
    expect(card).toContain('Từ mở đầu: apple');
  });
});

// ─── sortChallengeAttempts ──────────────────────────────────

describe('sortChallengeAttempts — bảng thách đấu (Mục 7)', () => {
  const attempt = (profileId: string, chainLength: number, createdAt: string) => ({
    profileId,
    displayName: profileId,
    avatar: '😀',
    chainLength,
    totalWords: chainLength + 1,
    rareConnections: 0,
    lifelinesUsed: 0,
    durationMs: 60_000,
    createdAt,
  });

  it('chuỗi giảm dần; hoà chuỗi thì lượt sớm hơn đứng trước; không sửa mảng gốc', () => {
    const input = [
      attempt('b', 10, '2026-10-28T02:00:00.000Z'),
      attempt('a', 12, '2026-10-28T03:00:00.000Z'),
      attempt('c', 10, '2026-10-28T01:00:00.000Z'),
    ];
    const sorted = sortChallengeAttempts(input as any);
    expect(sorted.map((a) => a.profileId)).toEqual(['a', 'c', 'b']);
    expect(input.map((a) => a.profileId)).toEqual(['b', 'a', 'c']);
  });
});

// ─── store: socket Daily/Challenge ──────────────────────────

type Handler = (data: any) => void;

function makeFakeSocket() {
  const handlers = new Map<string, Handler>();
  const emitted: Array<{ event: string; payload: any }> = [];
  const socket = {
    on: (event: string, fn: Handler) => {
      handlers.set(event, fn);
    },
    emit: (event: string, payload: any) => {
      emitted.push({ event, payload });
    },
    connected: true,
  } as any;
  return { handlers, emitted, socket };
}

function fire(handlers: Map<string, Handler>, event: string, data: any) {
  const fn = handlers.get(event);
  expect(fn, `handler cho sự kiện ${event} phải tồn tại`).toBeDefined();
  fn!(data);
}

describe('wordChainStore — Daily/Challenge (Mục 5.6)', () => {
  let fake: ReturnType<typeof makeFakeSocket>;

  beforeEach(() => {
    fake = makeFakeSocket();
    useWordChainStore.setState({
      socket: fake.socket,
      user: USER,
      screen: 'lobby',
      gameMode: null,
      socketError: null,
      activeDaily: null,
      pendingChallengeId: null,
      selectedDailyLevel: 'A2',
    });
    useWordChainStore.getState()._setupSocketListeners();
  });

  it("startDaily phát 'daily:start' đúng payload { levelCap } và qua màn chờ", () => {
    useWordChainStore.getState().startDaily('B1');
    expect(fake.emitted).toEqual([{ event: 'daily:start', payload: { levelCap: 'B1' } }]);
    const s = useWordChainStore.getState();
    expect(s.screen).toBe('queue');
    expect(s.gameMode).toBe('daily_chain');
  });

  it('startDaily() không đối số dùng selectedDailyLevel đã chọn ở sảnh', () => {
    useWordChainStore.setState({ selectedDailyLevel: 'C1' });
    useWordChainStore.getState().startDaily();
    expect(fake.emitted).toEqual([{ event: 'daily:start', payload: { levelCap: 'C1' } }]);
  });

  it("startChallenge phát 'challenge:start' đúng payload { challengeId }", () => {
    useWordChainStore.getState().startChallenge('ch-123');
    expect(fake.emitted).toEqual([
      { event: 'challenge:start', payload: { challengeId: 'ch-123' } },
    ]);
    const s = useWordChainStore.getState();
    expect(s.screen).toBe('queue');
    expect(s.gameMode).toBe('daily_chain');
    expect(s.pendingChallengeId).toBe('ch-123');
  });

  it("'match:start' có khối daily → activeDaily được set đầy đủ", () => {
    fire(fake.handlers, 'match:start', {
      matchId: 'm-daily',
      mode: 'daily_chain',
      players: [{ id: 'u1', displayName: 'Người Chơi', avatar: '😀', isBot: false, lives: 3 }],
      wordChain: [],
      levelCap: 'B1',
      daily: { dateKey: '2026-10-28', dayNumber: 1, challengeId: null, startWord: 'apple' },
    });
    const s = useWordChainStore.getState();
    expect(s.screen).toBe('game');
    expect(s.gameMode).toBe('daily_chain');
    expect(s.activeDaily).toEqual({
      dateKey: '2026-10-28',
      dayNumber: 1,
      challengeId: null,
      startWord: 'apple',
    });
    expect(s.matchStartedAt).not.toBeNull();
  });

  it("resync 'match:state' mang khối daily → khôi phục activeDaily (ván Daily sau F5/reconnect)", () => {
    // Tình huống F5 giữa ván Daily: store khởi động lại, activeDaily
    // đang null — snapshot resync là nguồn duy nhất còn ngữ cảnh
    // Daily cho nhãn trong ván + màn kết quả sau đó.
    useWordChainStore.setState({ activeDaily: null, screen: 'lobby' });
    fire(fake.handlers, 'match:state', {
      matchId: 'm-daily',
      mode: 'daily_chain',
      roomCode: null,
      wordChain: ['apple', 'elephant'],
      players: [
        { id: 'u1', displayName: 'Người Chơi', avatar: '😀', isBot: false, lives: 2, eliminated: false, wordsCount: 1 },
      ],
      currentPlayerId: 'u1',
      deadline: 3_000_000,
      levelCap: 'B1',
      daily: { dateKey: '2026-10-28', dayNumber: 12, challengeId: 'ch-9', startWord: 'apple' },
    });
    const s = useWordChainStore.getState();
    expect(s.screen).toBe('game');
    expect(s.gameMode).toBe('daily_chain');
    expect(s.activeDaily).toEqual({
      dateKey: '2026-10-28',
      dayNumber: 12,
      challengeId: 'ch-9',
      startWord: 'apple',
    });
  });

  it("resync 'match:state' KHÔNG kèm khối daily (server cũ) → giữ nguyên activeDaily hiện có", () => {
    const existing = {
      dateKey: '2026-10-28', dayNumber: 12, challengeId: null, startWord: 'apple',
    };
    useWordChainStore.setState({ activeDaily: existing });
    fire(fake.handlers, 'match:state', {
      matchId: 'm-daily',
      mode: 'daily_chain',
      roomCode: null,
      wordChain: ['apple'],
      players: [
        { id: 'u1', displayName: 'Người Chơi', avatar: '😀', isBot: false, lives: 3, eliminated: false, wordsCount: 0 },
      ],
      currentPlayerId: 'u1',
      deadline: 3_000_000,
      levelCap: 'B1',
    });
    expect(useWordChainStore.getState().activeDaily).toEqual(existing);
  });

  it("'match:start' của ván thường → activeDaily = null (không rò ngữ cảnh Daily)", () => {
    useWordChainStore.setState({
      activeDaily: { dateKey: '2026-10-28', dayNumber: 1, challengeId: null, startWord: 'apple' },
    });
    fire(fake.handlers, 'match:start', {
      matchId: 'm-rank',
      mode: 'solo_rank',
      players: [],
      wordChain: [],
    });
    expect(useWordChainStore.getState().activeDaily).toBeNull();
  });

  it("lỗi ALREADY_IN_GAME hiển thị qua socketError và kéo khỏi màn chờ về sảnh", () => {
    useWordChainStore.setState({ screen: 'queue' });
    fire(fake.handlers, 'error', {
      code: 'ALREADY_IN_GAME',
      message: 'Bạn đang có một ván chưa kết thúc.',
    });
    const s = useWordChainStore.getState();
    expect(s.socketError).toEqual({
      code: 'ALREADY_IN_GAME',
      message: 'Bạn đang có một ván chưa kết thúc.',
    });
    expect(s.screen).toBe('lobby');
  });

  it('lỗi CHALLENGE_NOT_FOUND → socketError + về màn thử thách (còn pendingChallengeId)', () => {
    useWordChainStore.setState({ screen: 'queue', pendingChallengeId: 'ch-missing' });
    fire(fake.handlers, 'error', {
      code: 'CHALLENGE_NOT_FOUND',
      message: 'Không tìm thấy thử thách.',
    });
    const s = useWordChainStore.getState();
    expect(s.socketError?.code).toBe('CHALLENGE_NOT_FOUND');
    expect(s.screen).toBe('challenge');
  });

  it("'match:end' của ván daily_chain → nạp lại dailyInfo (kỷ lục hôm nay)", async () => {
    const loadDailyToday = vi.fn().mockResolvedValue(undefined);
    useWordChainStore.setState({
      screen: 'game',
      gameMode: 'daily_chain',
      activeDaily: { dateKey: '2026-10-28', dayNumber: 1, challengeId: null, startWord: 'apple' },
      pendingChallengeId: null,
      matchStartedAt: Date.now() - 5_000,
      loadDailyToday,
    });
    fire(fake.handlers, 'match:end', {
      results: [{ userId: 'u1', isBot: false, placement: 1, wordsCount: 9 }],
      wordChain: ['apple'],
    });
    expect(loadDailyToday).toHaveBeenCalledTimes(1);
    const s = useWordChainStore.getState();
    expect(s.screen).toBe('results');
    expect(s.resultDurationMs).not.toBeNull();
    expect(s.resultDurationMs!).toBeGreaterThanOrEqual(4_000);
  });
});

// ─── Render helpers ─────────────────────────────────────────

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
  vi.restoreAllMocks();
});

// ─── ResultsScreen khối Daily ───────────────────────────────

describe('ResultsScreen — khối Daily (Mục 6)', () => {
  function renderDailyResults() {
    useWordChainStore.setState({
      user: USER,
      screen: 'results',
      gameMode: 'daily_chain',
      levelCap: 'B1',
      results: [{ userId: 'u1', isBot: false, placement: 1, wordsCount: 14 }],
      resultWordChain: ['apple', 'elephant'],
      players: [{ id: 'u1', displayName: 'Người Chơi', avatar: '😀', isBot: false, lives: 1 }],
      playedWords: [],
      gradedStats: { chainBreaks: 0, lifelinesUsed: 1, rareConnections: 2, botThinEndings: 0 },
      myBlockedWords: [],
      activeDaily: { dateKey: '2026-10-28', dayNumber: 12, challengeId: null, startWord: 'apple' },
      dailyInfo: {
        dateKey: '2026-10-28',
        dayNumber: 12,
        streak: { current: 3, longest: 5, playedToday: true },
        levels: [
          {
            level: 'B1',
            startWord: 'apple',
            myBest: { chainLength: 14, totalWords: 15, rareConnections: 2, lifelinesUsed: 1, attempts: 2 },
          },
        ],
      } as any,
      resultDurationMs: 125_000,
      challenge: null,
    });
    return mount(createElement(MemoryRouter, null, createElement(ResultsScreen)));
  }

  it('hiện tiêu đề Daily + số liệu lượt + kỷ lục hôm nay + thẻ chia sẻ đúng định dạng', () => {
    const el = renderDailyResults();
    expect(el.textContent).toContain('Daily #12 · cấp B1');
    expect(el.textContent).toContain('Chuỗi 14 từ');
    expect(el.textContent).toContain('Kỷ lục hôm nay của bạn: 14');
    expect(el.textContent).toContain('Thời lượng 2:05');
    expect(el.textContent).toContain('Nối Từ ArticlesPractice — Daily #12');
    expect(el.textContent).toContain('Cấp B1 · Chuỗi 14 · Nối hiếm 2 · Phao 1');
    expect(el.textContent).toContain('Từ mở đầu: apple');
    // Nút thách đấu + rematch cùng seed có mặt.
    expect(el.textContent).toContain('Thách bạn');
    expect(el.textContent).toContain('Chơi lại cùng seed');
  });

  it('ẨN header thắng/hạng và banner người thắng của ván nhiều người', () => {
    const el = renderDailyResults();
    expect(el.textContent).not.toContain('Chiến thắng!');
    expect(el.textContent).not.toContain('Người thắng:');
  });
});

// ─── ChallengeScreen ────────────────────────────────────────

const CHALLENGE_BASE: ChallengeDetail = {
  id: 'ch-1',
  dateKey: '2026-10-28',
  dayNumber: 12,
  level: 'B1',
  startWord: 'apple',
  creator: { id: 'u2', displayName: 'Người Thách', avatar: '🦊' },
  creatorDailyBest: {
    chainLength: 14, totalWords: 15, rareConnections: 2, lifelinesUsed: 1, attempts: 2,
  },
  viewerHasPlayed: false,
  attempts: [],
};

describe('ChallengeScreen (Mục 7)', () => {
  function renderChallenge(challenge: ChallengeDetail) {
    useWordChainStore.setState({
      user: USER,
      screen: 'challenge',
      challenge,
      challengeError: null,
      // Chặn effect nạp lại ghi đè dữ liệu test bằng fetch thật.
      pendingChallengeId: null,
      socketError: null,
      connected: true,
    });
    return mount(createElement(MemoryRouter, null, createElement(ChallengeScreen)));
  }

  it('chưa chơi: hiện lời mời + nút "Nhận thách đấu" + kỷ lục của người thách', () => {
    const el = renderChallenge({ ...CHALLENGE_BASE });
    expect(el.textContent).toContain('Người Thách thách bạn nối từ!');
    expect(el.textContent).toContain('Daily #12');
    expect(el.textContent).toContain('Bạn chưa chơi thử thách này');
    expect(el.textContent).toContain('Nhận thách đấu');
    expect(el.textContent).toContain('Kỷ lục Daily của Người Thách');
  });

  it('đã chơi: nút chuyển thành "Chơi lại thử thách" và báo số lượt của mình', () => {
    const el = renderChallenge({
      ...CHALLENGE_BASE,
      viewerHasPlayed: true,
      attempts: [
        {
          profileId: 'u1', displayName: 'Người Chơi', avatar: '😀',
          chainLength: 9, totalWords: 10, rareConnections: 0, lifelinesUsed: 0,
          durationMs: 90_000, createdAt: '2026-10-28T03:00:00.000Z',
          wordChain: ['apple', 'elephant'],
        },
      ],
    });
    expect(el.textContent).toContain('Bạn đã có 1 lượt trong thử thách này');
    expect(el.textContent).toContain('Chơi lại thử thách');
  });

  it('chuỗi người khác bị ẨN khi endpoint không kèm wordChain; chuỗi được kèm thì xem được', () => {
    const el = renderChallenge({
      ...CHALLENGE_BASE,
      viewerHasPlayed: true,
      attempts: [
        {
          profileId: 'u1', displayName: 'Người Chơi', avatar: '😀',
          chainLength: 9, totalWords: 10, rareConnections: 0, lifelinesUsed: 0,
          durationMs: 90_000, createdAt: '2026-10-28T03:00:00.000Z',
          wordChain: ['apple', 'elephant'],
        },
        {
          // Lượt của người khác KHÔNG kèm wordChain (endpoint giấu
          // đáp án) — FE không được tự hiển thị chuỗi nào cho lượt này.
          profileId: 'u2', displayName: 'Người Thách', avatar: '🦊',
          chainLength: 14, totalWords: 15, rareConnections: 2, lifelinesUsed: 1,
          durationMs: 120_000, createdAt: '2026-10-28T02:00:00.000Z',
        },
      ],
    });
    // Đúng MỘT nút xem chuỗi (cho lượt được kèm wordChain).
    const viewButtons = Array.from(el.querySelectorAll('button')).filter(
      (b) => b.textContent === 'Xem chuỗi',
    );
    expect(viewButtons).toHaveLength(1);
    // Chuỗi chưa mở thì chưa lộ trong DOM.
    expect(el.textContent).not.toContain('elephant');
    // Mở xem chuỗi của lượt được phép → chuỗi hiện.
    act(() => {
      viewButtons[0].dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    expect(el.textContent).toContain('apple → elephant');
  });
});

// ─── GameScreen ván Daily 1 người ───────────────────────────

describe('GameScreen — ván Daily solo (Mục 5/6)', () => {
  it('render với đúng 1 người chơi (không bot) + nhãn "Daily #N · cấp X"', () => {
    useWordChainStore.setState({
      user: USER,
      screen: 'game',
      matchId: 'm-daily',
      roomCode: null,
      gameMode: 'daily_chain',
      levelCap: 'B1',
      activeDaily: { dateKey: '2026-10-28', dayNumber: 12, challengeId: null, startWord: 'apple' },
      players: [
        { id: 'u1', displayName: 'Người Chơi', avatar: '😀', isBot: false, lives: 3 },
      ],
      presenceByPlayer: {},
      wordChain: ['apple'],
      chainMeta: [
        { word: 'apple', segment: 1, level: 'A1', rareConnection: false, viaLifeline: false },
      ],
      currentSegment: 1,
      chainBreaks: 0,
      currentTurnUserId: 'u1',
      turnDeadline: Date.now() + 30_000,
      turnDurationMs: 30_000,
      requiredLetter: 'E',
      myLives: 3,
      hintsUsed: 0,
      hintWords: [],
      roomTurnPace: 'standard',
    });
    const el = mount(createElement(MemoryRouter, null, createElement(GameScreen)));
    expect(el.textContent).toContain('Daily Chain');
    expect(el.textContent).toContain('Daily #12 · cấp B1');
    expect(el.textContent).toContain('Người Chơi');
    expect(el.textContent).not.toContain('Phòng riêng');
  });
});
