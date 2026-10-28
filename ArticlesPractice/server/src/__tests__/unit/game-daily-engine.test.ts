/**
 * Đợt 2 (mục 5) — engine của mode daily_chain (ván SOLO THẬT):
 * - createGame: turnTimeMs 30_000, turnPace null, 3 field daily mặc
 *   định null / nhận qua opts.
 * - startGame gieo ĐÚNG startWordOverride thay đường chọn hạt giống.
 * - Cổng solo ở startNextTurn + advanceTurn: ván 1 người chạy được
 *   nhiều lượt liên tiếp (nộp đúng qua advanceTurn; nộp sai còn mạng
 *   qua startNextTurn) — không kết ván oan.
 * - Hết 3 mạng → kết ván, results đúng 1 dòng placement 1.
 * - Timeout còn mạng → giữ lượt người chơi duy nhất (không kết ván).
 * - createDailyGame (matchmaking): đúng 1 người thật, không bot, có
 *   đăng ký ván, KHÔNG tự startGame.
 *
 * Pool fixture qua __setGradedPoolForTest; fake timers như
 * game-graded-play.test.ts để timer lượt không tự cháy ngoài kịch bản.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
  createGame,
  addPlayer,
  startGame,
  submitWord,
  getCurrentPlayer,
  type GameCallbacks,
  type MatchResult,
} from '../../game/game';
import { createDailyGame } from '../../game/matchmaking';
import { getGameByMatchId, unregisterGame } from '../../game/room';
import {
  buildGradedPool,
  __setGradedPoolForTest,
  type CefrLevel,
} from '../../game/gradedPool';

// Pool luân phiên a/b: 26 từ a→b + 26 từ b→a — chuỗi luân phiên dài
// hàng chục lượt cho một người chơi duy nhất.
function buildAlternatingPool() {
  const allow = new Map<string, CefrLevel>();
  for (const mid of 'abcdefghijklmnopqrstuvwxyz') {
    allow.set(`a${mid}b`, 'A1');
    allow.set(`b${mid}a`, 'A1');
  }
  return buildGradedPool(allow, new Map(), []);
}

interface Capture {
  callbacks: GameCallbacks;
  turnStarts: string[];
  endResults: MatchResult[] | null;
}

function makeCapture(): Capture {
  const cap: Capture = {
    turnStarts: [],
    endResults: null,
    callbacks: {
      onTurnStart: (_game, playerId) => { cap.turnStarts.push(playerId); },
      onWordAccepted: () => {},
      onLifeLost: () => {},
      onPlayerEliminated: () => {},
      onHintReveal: () => {},
      onGameEnd: (_game, results) => { cap.endResults = results; },
    },
  };
  return cap;
}

function makeDailyGame(cap: Capture, startWord = 'aab') {
  const game = createGame('daily_chain', undefined, 'A1', {
    startWordOverride: startWord,
    dailyDateKey: '2026-10-28',
    challengeId: null,
  });
  addPlayer(game, 'u1', 'Một Mình', '😀', false, 's1');
  return game;
}

/** Từ luân phiên hợp lệ tiếp theo cho lượt thứ n (0-based) sau hạt giống 'aab'. */
function nextWord(game: { usedWords: Set<string>; wordChain: string[] }): string {
  const last = game.wordChain[game.wordChain.length - 1];
  const letter = last.charAt(last.length - 1);
  for (const mid of 'abcdefghijklmnopqrstuvwxyz') {
    const w = letter === 'b' ? `b${mid}a` : `a${mid}b`;
    if (!game.usedWords.has(w)) return w;
  }
  throw new Error('hết từ luân phiên trong fixture');
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(1_000_000);
  __setGradedPoolForTest(buildAlternatingPool());
});

afterEach(() => {
  vi.useRealTimers();
  __setGradedPoolForTest(null);
});

describe('createGame daily_chain', () => {
  it('nhịp 30_000 với turnPace null; 3 field daily mặc định null', () => {
    const game = createGame('daily_chain', undefined, 'A2');
    expect(game.turnTimeMs).toBe(30_000);
    expect(game.turnPace).toBeNull();
    expect(game.startWordOverride).toBeNull();
    expect(game.dailyDateKey).toBeNull();
    expect(game.challengeId).toBeNull();
  });

  it('nhận startWordOverride / dailyDateKey / challengeId qua opts', () => {
    const game = createGame('daily_chain', undefined, 'B1', {
      startWordOverride: 'aab', dailyDateKey: '2026-10-28', challengeId: 'ch-1',
    });
    expect(game.startWordOverride).toBe('aab');
    expect(game.dailyDateKey).toBe('2026-10-28');
    expect(game.challengeId).toBe('ch-1');
  });

  it('mode khác không đổi: solo_rank vẫn 10_000, vocab vẫn 15_000, field daily vẫn null', () => {
    expect(createGame('solo_rank', undefined, 'A2').turnTimeMs).toBe(10_000);
    expect(createGame('vocab_practice', undefined, 'A2').turnTimeMs).toBe(15_000);
    expect(createGame('solo_rank', undefined, 'A2').startWordOverride).toBeNull();
  });
});

describe('ván daily_chain chạy solo', () => {
  it('startGame gieo ĐÚNG startWordOverride làm từ mở đầu', () => {
    const cap = makeCapture();
    const game = makeDailyGame(cap, 'bza');
    startGame(game, cap.callbacks);
    expect(game.wordChain).toEqual(['bza']);
    expect(game.chainMeta[0]).toMatchObject({ playerId: null, segment: 1 });
    expect(getCurrentPlayer(game)?.id).toBe('u1');
  });

  it('1 người nộp đúng nhiều lượt liên tiếp: không kết ván, lượt luôn quay về người duy nhất', () => {
    const cap = makeCapture();
    const game = makeDailyGame(cap);
    startGame(game, cap.callbacks);

    for (let i = 0; i < 12; i++) {
      const r = submitWord(game, 'u1', nextWord(game), cap.callbacks);
      expect(r.valid).toBe(true);
      expect(game.ended).toBe(false);
      expect(getCurrentPlayer(game)?.id).toBe('u1');
    }
    expect(game.players[0].wordsCount).toBe(12);
    expect(cap.endResults).toBeNull();
    // Mỗi lượt đều phát turn:start cho chính người chơi duy nhất.
    expect(cap.turnStarts.length).toBeGreaterThanOrEqual(13);
    expect(cap.turnStarts.every(id => id === 'u1')).toBe(true);
  });

  it('hết 3 mạng → kết ván + results đúng 1 dòng placement 1', () => {
    const cap = makeCapture();
    const game = makeDailyGame(cap);
    startGame(game, cap.callbacks);

    // Hạt giống 'aab' kết thúc 'b'; nộp 'acb' (bắt đầu 'a') → WRONG_START_LETTER, trừ mạng.
    for (let i = 0; i < 2; i++) {
      expect(submitWord(game, 'u1', 'acb', cap.callbacks).code).toBe('WRONG_START_LETTER');
      expect(game.ended).toBe(false); // còn mạng: startNextTurn không kết ván solo oan
      expect(getCurrentPlayer(game)?.id).toBe('u1');
    }
    expect(game.players[0].lives).toBe(1);
    expect(submitWord(game, 'u1', 'acb', cap.callbacks).code).toBe('WRONG_START_LETTER');
    expect(game.players[0].lives).toBe(0);
    expect(game.ended).toBe(true);
    expect(cap.endResults).toHaveLength(1);
    expect(cap.endResults![0]).toMatchObject({ userId: 'u1', placement: 1, isBot: false });
  });

  it('timeout còn mạng → trừ 1 mạng nhưng GIỮ lượt người chơi duy nhất, ván chạy tiếp', () => {
    const cap = makeCapture();
    const game = makeDailyGame(cap);
    startGame(game, cap.callbacks);
    const turnIdBefore = game.currentTurnId;

    // Đốt đồng hồ lượt (30s) → phạt timeout của người thật bị hoãn
    // TIMEOUT_GRACE_MS (1,5s) rồi mới áp: trừ mạng + advanceTurn.
    vi.advanceTimersByTime(30_000);
    expect(game.players[0].lives).toBe(3); // đang trong cửa sổ ân hạn
    vi.advanceTimersByTime(1_500);

    expect(game.players[0].lives).toBe(2);
    expect(game.ended).toBe(false); // advanceTurn không kết ván solo oan
    expect(getCurrentPlayer(game)?.id).toBe('u1');
    expect(game.currentTurnId).toBeGreaterThan(turnIdBefore); // lượt mới đã bắt đầu

    // Ván vẫn chơi tiếp được sau timeout.
    const r = submitWord(game, 'u1', nextWord(game), cap.callbacks);
    expect(r.valid).toBe(true);
  });
});

describe('createDailyGame (matchmaking)', () => {
  it('đúng 1 người thật, không bot, đăng ký ván, chưa startGame, mang đủ field daily', () => {
    const game = createDailyGame('u-daily', 'Daily thủ', '😀', 'sock-1', 'A1', 'aab', {
      dateKey: '2026-10-28', challengeId: 'ch-9',
    });
    try {
      expect(game.mode).toBe('daily_chain');
      expect(game.players).toHaveLength(1);
      expect(game.players[0]).toMatchObject({ id: 'u-daily', isBot: false });
      expect(game.started).toBe(false);
      expect(game.startWordOverride).toBe('aab');
      expect(game.dailyDateKey).toBe('2026-10-28');
      expect(game.challengeId).toBe('ch-9');
      expect(game.levelCap).toBe('A1');
      expect(getGameByMatchId(game.matchId)).toBe(game);
    } finally {
      unregisterGame(game.matchId);
    }
  });
});
