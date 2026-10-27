/**
 * Đợt A (audit WORD-CHAIN-UX 2026-10-25, A-01/A-02/A-03 phía server):
 * công bằng ván đấu quanh hết giờ — phạt timeout của NGƯỜI THẬT bị hoãn
 * qua cửa sổ ân hạn đường truyền TIMEOUT_GRACE_MS (1500ms), submit mang
 * turnId được đối chiếu với lượt hiện tại / pending-timeout, và tạm
 * dừng đồng hồ ở vocab_practice.
 *
 *  (a) submit mang turnId của lượt vừa cháy timer, tới TRONG ân hạn →
 *      được nhận như thuộc lượt đó, KHÔNG life:lost.
 *  (b) submit mang turnId cũ SAU khi phạt đã áp → STALE_TURN, không
 *      đổi chuỗi/mạng, không tính blocked attempt.
 *  (c) hết ân hạn mà không có submit → trừ đúng 1 mạng 'timeout'.
 *  (d) pause ở vocab_practice đóng băng remainingMs, resume giữ đúng
 *      turnId; tự resume sau 60s; pause ở solo_rank bị bỏ qua.
 *  (e) submit KHÔNG mang turnId (client cũ): hết giờ + hết ân hạn →
 *      phạt áp và lượt CHUYỂN cho người kế tiếp (luật mới 27/10); người
 *      kế tiếp nộp không turnId vẫn được nhận như thường, còn người vừa
 *      bị timeout nộp không turnId thì bị NOT_YOUR_TURN.
 *  (f) luật mới 27/10 (thay FR-05 ở nhánh timeout): timeout còn mạng →
 *      lượt thuộc người kế tiếp CHƯA BỊ LOẠI, chữ yêu cầu giữ nguyên,
 *      turnId tăng, người bị timeout chỉ mất đúng 1 mạng.
 *  (g) phạm vi chốt 27/10: nộp từ SAI (reason 'invalid_word') còn mạng
 *      vẫn giữ FR-05 — thử lại CÙNG người, cùng chữ yêu cầu.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
  createGame,
  addPlayer,
  startGame,
  submitWord,
  pauseTurn,
  resumeTurn,
  getRequiredLetter,
  getCurrentPlayer,
  TIMEOUT_GRACE_MS,
  type GameCallbacks,
  type GameState,
  type LifeLostReason,
} from '../../game/game';
import { findWordsStartingWith } from '../../game/words';

interface LifeLost {
  playerId: string;
  livesRemaining: number;
  reason: LifeLostReason;
  turnId: number;
}

interface TurnStart {
  playerId: string;
  deadline: number;
  turnId: number;
  resumed: boolean;
}

interface TurnPaused {
  playerId: string;
  turnId: number;
  remainingMs: number;
}

function makeCapture() {
  const lifeLost: LifeLost[] = [];
  const accepted: string[] = [];
  const turns: TurnStart[] = [];
  const paused: TurnPaused[] = [];
  const callbacks: GameCallbacks = {
    onTurnStart: (game, playerId, deadline, opts) => {
      turns.push({ playerId, deadline, turnId: game.currentTurnId, resumed: opts?.resumed ?? false });
    },
    onWordAccepted: (_game, _playerId, word) => {
      accepted.push(word);
    },
    onLifeLost: (game, playerId, livesRemaining, reason) => {
      lifeLost.push({ playerId, livesRemaining, reason, turnId: game.currentTurnId });
    },
    onPlayerEliminated: () => {},
    onHintReveal: () => {},
    onGameEnd: () => {},
    onTurnPaused: (_game, playerId, turnId, remainingMs) => {
      paused.push({ playerId, turnId, remainingMs });
    },
  };
  return { lifeLost, accepted, turns, paused, callbacks };
}

/** Hai NGƯỜI THẬT (không bot) ở solo_rank — 10s/lượt. */
function makeSoloGame(callbacks: GameCallbacks): GameState {
  const game = createGame('solo_rank');
  addPlayer(game, 'u1', 'An', '😀', false, 's1');
  addPlayer(game, 'u2', 'Bình', '😀', false, 's2');
  startGame(game, callbacks);
  return game;
}

/** Ba NGƯỜI THẬT ở solo_rank — dùng cho ca chuyển lượt bỏ qua người đã bị loại. */
function makeThreePlayerGame(callbacks: GameCallbacks): GameState {
  const game = createGame('solo_rank');
  addPlayer(game, 'u1', 'An', '😀', false, 's1');
  addPlayer(game, 'u2', 'Bình', '😀', false, 's2');
  addPlayer(game, 'u3', 'Chi', '😀', false, 's3');
  startGame(game, callbacks);
  return game;
}

/** vocab_practice (15s/lượt, luật cũ không cấp): 1 người thật + 1 bot. */
function makeVocabGame(callbacks: GameCallbacks): GameState {
  const game = createGame('vocab_practice');
  addPlayer(game, 'u1', 'An', '😀', false, 's1');
  addPlayer(game, 'b1', 'Bot', '🤖', true);
  startGame(game, callbacks);
  return game;
}

function validWordFor(game: GameState): string {
  const required = getRequiredLetter(game)!;
  const word = findWordsStartingWith(required, false).find(
    (w) => w.length >= 2 && w.length <= 24 && !game.usedWords.has(w),
  );
  expect(word).toBeTruthy();
  return word!;
}

const T0 = 5_000_000;

describe('Đợt A — ân hạn phạt timeout + turnId + pause', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(T0);
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('(a) submit turnId của lượt vừa hết giờ nhưng trong ân hạn → được nhận, KHÔNG life:lost', () => {
    const cap = makeCapture();
    const game = makeSoloGame(cap.callbacks);
    const turnId = game.currentTurnId;
    const word = validWordFor(game);

    // Timer lượt cháy: phạt CHƯA áp, chỉ có pending-timeout.
    vi.advanceTimersByTime(10_000);
    expect(cap.lifeLost).toHaveLength(0);
    expect(game.pendingTimeout?.turnId).toBe(turnId);
    expect(game.pendingTimeout?.playerId).toBe('u1');

    // 1000ms sau (trong ân hạn 1500ms, đã quá deadline gốc + ân hạn
    // 250ms của WC-13): submit mang turnId của lượt đó vẫn qua cổng.
    vi.advanceTimersByTime(1_000);
    const res = submitWord(game, 'u1', word, cap.callbacks, { turnId });
    expect(res.valid).toBe(true);
    expect(game.wordChain).toContain(word);

    // Pending đã bị huỷ bởi acceptWord: cho thời gian chạy tiếp qua
    // mốc áp phạt cũ — không có life:lost nào, mạng nguyên 3.
    vi.advanceTimersByTime(2_000);
    expect(cap.lifeLost).toHaveLength(0);
    expect(game.players.find((p) => p.id === 'u1')?.lives).toBe(3);
    expect(game.pendingTimeout).toBeNull();
    // Lượt đã chuyển cho u2 như một lần nối thành công bình thường.
    expect(getCurrentPlayer(game)?.id).toBe('u2');
  });

  it('(b) submit turnId cũ sau khi phạt đã áp → STALE_TURN, không đổi chuỗi/mạng', () => {
    const cap = makeCapture();
    const game = makeSoloGame(cap.callbacks);
    const staleTurnId = game.currentTurnId;

    // Hết lượt + hết ân hạn: phạt áp đúng 1 và lượt CHUYỂN cho u2 với
    // turnId mới (luật mới 27/10 thay FR-05 ở nhánh timeout — không còn
    // lượt thử lại cho cùng người).
    vi.advanceTimersByTime(10_000 + TIMEOUT_GRACE_MS);
    expect(cap.lifeLost).toEqual([
      { playerId: 'u1', livesRemaining: 2, reason: 'timeout', turnId: staleTurnId },
    ]);
    expect(game.currentTurnId).toBe(staleTurnId + 1);

    const chainLengthBefore = game.wordChain.length;
    const word = validWordFor(game);
    const res = submitWord(game, 'u1', word, cap.callbacks, { turnId: staleTurnId });

    expect(res.valid).toBe(false);
    expect(res.code).toBe('STALE_TURN');
    expect(game.wordChain).toHaveLength(chainLengthBefore);
    expect(game.usedWords.has(word)).toBe(false);
    expect(game.blockedAttempts).toBe(0);
    expect(cap.lifeLost).toHaveLength(1);
    expect(game.players.find((p) => p.id === 'u1')?.lives).toBe(2);
    // Lượt hiện tại thuộc về u2 (người kế tiếp), không phải lượt thử
    // lại của u1.
    expect(getCurrentPlayer(game)?.id).toBe('u2');
  });

  it('(c) hết ân hạn không submit → trừ đúng 1 mạng timeout', () => {
    const cap = makeCapture();
    const game = makeSoloGame(cap.callbacks);

    vi.advanceTimersByTime(10_000);
    expect(cap.lifeLost).toHaveLength(0);
    expect(game.pendingTimeout).not.toBeNull();

    vi.advanceTimersByTime(TIMEOUT_GRACE_MS - 1);
    expect(cap.lifeLost).toHaveLength(0);

    vi.advanceTimersByTime(1);
    expect(cap.lifeLost).toEqual([
      { playerId: 'u1', livesRemaining: 2, reason: 'timeout', turnId: 1 },
    ]);
    expect(game.pendingTimeout).toBeNull();
    expect(game.players.find((p) => p.id === 'u1')?.lives).toBe(2);
    // Luật mới 27/10: phạt áp xong là chuyển lượt ngay cho u2.
    expect(getCurrentPlayer(game)?.id).toBe('u2');
  });

  it('(d) pause ở vocab_practice giữ nguyên remaining và resume đúng turnId', () => {
    const cap = makeCapture();
    const game = makeVocabGame(cap.callbacks);
    const turnId = game.currentTurnId;
    expect(game.turnDeadline).toBe(T0 + 15_000);

    vi.advanceTimersByTime(6_000); // còn 9s của lượt
    const pauseRes = pauseTurn(game, 'u1', cap.callbacks);
    expect(pauseRes).toEqual({ success: true, turnId, remainingMs: 9_000 });
    expect(cap.paused).toEqual([{ playerId: 'u1', turnId, remainingMs: 9_000 }]);

    // 30s trôi trong lúc pause (đã quá deadline gốc): không phạt,
    // không đổi lượt, không đổi turnId.
    vi.advanceTimersByTime(30_000);
    expect(cap.lifeLost).toHaveLength(0);
    expect(game.currentTurnId).toBe(turnId);
    expect(getCurrentPlayer(game)?.id).toBe('u1');

    // Resume: turn:start phát lại CÙNG turnId, deadline = now + 9000.
    const resumeRes = resumeTurn(game, 'u1', cap.callbacks);
    expect(resumeRes.success).toBe(true);
    expect(game.pausedTurn).toBeNull();
    expect(game.turnDeadline).toBe(T0 + 36_000 + 9_000);
    const lastTurn = cap.turns[cap.turns.length - 1];
    expect(lastTurn).toEqual({
      playerId: 'u1',
      deadline: T0 + 45_000,
      turnId,
      resumed: true,
    });

    // Đồng hồ chạy tiếp đúng phần còn lại: 9s → timer cháy (pending),
    // +1500ms ân hạn → phạt timeout đúng 1 lần.
    vi.advanceTimersByTime(9_000);
    expect(cap.lifeLost).toHaveLength(0);
    vi.advanceTimersByTime(TIMEOUT_GRACE_MS);
    expect(cap.lifeLost).toEqual([
      { playerId: 'u1', livesRemaining: 2, reason: 'timeout', turnId },
    ]);
  });

  it('(d2) pause tự resume sau 60s với remaining đã đóng băng', () => {
    const cap = makeCapture();
    const game = makeVocabGame(cap.callbacks);

    vi.advanceTimersByTime(5_000); // còn 10s
    expect(pauseTurn(game, 'u1', cap.callbacks).success).toBe(true);

    vi.advanceTimersByTime(60_000); // trần pause → tự resume
    expect(game.pausedTurn).toBeNull();
    expect(cap.lifeLost).toHaveLength(0);
    const lastTurn = cap.turns[cap.turns.length - 1];
    expect(lastTurn.resumed).toBe(true);
    expect(lastTurn.turnId).toBe(1);
    expect(game.turnDeadline).toBe(T0 + 5_000 + 60_000 + 10_000);
  });

  it('(d3) pause ở solo_rank bị bỏ qua lặng', () => {
    const cap = makeCapture();
    const game = makeSoloGame(cap.callbacks);

    const res = pauseTurn(game, 'u1', cap.callbacks);
    expect(res.success).toBe(false);
    expect(game.pausedTurn).toBeNull();
    expect(cap.paused).toHaveLength(0);

    // Đồng hồ vẫn chạy như thường: hết lượt + ân hạn → phạt timeout.
    vi.advanceTimersByTime(10_000 + TIMEOUT_GRACE_MS);
    expect(cap.lifeLost).toEqual([
      { playerId: 'u1', livesRemaining: 2, reason: 'timeout', turnId: 1 },
    ]);
  });

  it('(e) submit không turnId sau khi phạt timeout đã áp: lượt đã chuyển — u1 bị NOT_YOUR_TURN, u2 (client cũ) vẫn nộp được', () => {
    const cap = makeCapture();
    const game = makeSoloGame(cap.callbacks);
    const word = validWordFor(game);

    vi.advanceTimersByTime(10_000 + TIMEOUT_GRACE_MS);
    expect(cap.lifeLost).toHaveLength(1);
    // Luật mới 27/10: không còn lượt thử lại — lượt thuộc về u2.
    expect(getCurrentPlayer(game)?.id).toBe('u2');

    // Client cũ (không turnId) của u1: không có STALE_TURN, nhưng
    // cũng không còn lượt thử lại để vào — bị chặn NOT_YOUR_TURN,
    // không đổi chuỗi/mạng.
    const lateRes = submitWord(game, 'u1', word, cap.callbacks);
    expect(lateRes.valid).toBe(false);
    expect(lateRes.code).toBe('NOT_YOUR_TURN');
    expect(game.wordChain).not.toContain(word);
    expect(cap.lifeLost).toHaveLength(1);
    expect(game.players.find((p) => p.id === 'u1')?.lives).toBe(2);

    // Người đang giữ lượt (u2) nộp không turnId vẫn được nhận như
    // thường — hành vi client cũ ở đúng lượt mình không đổi.
    const res = submitWord(game, 'u2', word, cap.callbacks);
    expect(res.valid).toBe(true);
    expect(game.wordChain).toContain(word);
    expect(cap.lifeLost).toHaveLength(1);
  });

  it('(e2) submit không turnId trước deadline vẫn được nhận như thường', () => {
    const cap = makeCapture();
    const game = makeSoloGame(cap.callbacks);
    const word = validWordFor(game);

    vi.advanceTimersByTime(3_000);
    const res = submitWord(game, 'u1', word, cap.callbacks);
    expect(res.valid).toBe(true);
    expect(cap.lifeLost).toHaveLength(0);
  });

  it('(f) luật mới 27/10: timeout còn mạng → chuyển lượt cho người kế tiếp CHƯA BỊ LOẠI, chữ yêu cầu giữ nguyên, turnId tăng, chỉ mất đúng 1 mạng', () => {
    const cap = makeCapture();
    const game = makeThreePlayerGame(cap.callbacks);
    // u2 đã bị loại từ trước → advanceTurn phải bỏ qua ghế của u2.
    const u2 = game.players.find((p) => p.id === 'u2')!;
    u2.eliminated = true;
    u2.lives = 0;

    const turnIdBefore = game.currentTurnId;
    const requiredBefore = getRequiredLetter(game);
    const chainLengthBefore = game.wordChain.length;
    expect(getCurrentPlayer(game)?.id).toBe('u1');
    expect(requiredBefore).toBeTruthy();

    vi.advanceTimersByTime(10_000 + TIMEOUT_GRACE_MS);

    expect(cap.lifeLost).toEqual([
      { playerId: 'u1', livesRemaining: 2, reason: 'timeout', turnId: turnIdBefore },
    ]);
    // Người bị timeout chỉ mất đúng 1 mạng (3 → 2), người khác nguyên mạng.
    expect(game.players.find((p) => p.id === 'u1')?.lives).toBe(2);
    expect(game.players.find((p) => p.id === 'u3')?.lives).toBe(3);
    // Lượt thuộc về u3 — người chưa bị loại kế tiếp theo thứ tự ghế
    // (bỏ qua u2 đã bị loại), KHÔNG dừng lại ở u1.
    expect(getCurrentPlayer(game)?.id).toBe('u3');
    expect(cap.turns[cap.turns.length - 1]?.playerId).toBe('u3');
    // turnId tăng đúng 1 và chuỗi không có từ mới → chữ yêu cầu giữ nguyên.
    expect(game.currentTurnId).toBe(turnIdBefore + 1);
    expect(game.wordChain).toHaveLength(chainLengthBefore);
    expect(getRequiredLetter(game)).toBe(requiredBefore);
  });

  it('(g) phạm vi chốt 27/10: nộp từ sai (invalid_word) còn mạng → vẫn thử lại CÙNG người, cùng chữ (FR-05 giữ nguyên)', () => {
    const cap = makeCapture();
    const game = makeSoloGame(cap.callbacks);
    const requiredBefore = getRequiredLetter(game);
    const turnIdBefore = game.currentTurnId;

    // Từ không có trong từ điển → loseLife('invalid_word').
    const res = submitWord(game, 'u1', 'zzqqxw', cap.callbacks);
    expect(res.valid).toBe(false);
    expect(res.code).toBe('NOT_IN_DICTIONARY');
    expect(cap.lifeLost).toEqual([
      { playerId: 'u1', livesRemaining: 2, reason: 'invalid_word', turnId: turnIdBefore },
    ]);
    expect(game.players.find((p) => p.id === 'u1')?.lives).toBe(2);
    // Khác hẳn nhánh timeout: lượt VẪN ở u1 (turnId mới cho lượt thử
    // lại), chữ yêu cầu không đổi, u2 chưa được chạm lượt.
    expect(getCurrentPlayer(game)?.id).toBe('u1');
    expect(game.currentTurnId).toBe(turnIdBefore + 1);
    expect(getRequiredLetter(game)).toBe(requiredBefore);
  });
});
