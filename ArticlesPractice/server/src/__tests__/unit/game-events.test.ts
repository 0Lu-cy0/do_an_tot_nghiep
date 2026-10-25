/**
 * Đợt 2 — hợp đồng sự kiện game (P1-11, P1-14):
 * - submitWord trả kèm MÃ từ chối cho mọi nhánh (tầng socket phát
 *   'word:rejected' { code, message } chỉ tới người nộp).
 * - onLifeLost kèm reason: 'invalid_word' khi nộp từ sai, 'timeout' khi
 *   hết giờ lượt.
 * - eliminatePlayer (tách từ handleDisconnect) + handleDisconnect vẫn
 *   loại người chơi sau ân hạn 15s.
 * - leaveRoom: rời phòng chờ gỡ ghế thật, chuyển host, giải tán phòng
 *   trống; phòng không tồn tại / không phải thành viên → mã lỗi rõ ràng.
 * - leaveMatch (P2-13 bổ sung): rời ván hàng đợi chủ động → loại ngay +
 *   hasLeft; resync (findActiveGameByUserId) không kéo người đã rời lại.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
  createGame,
  addPlayer,
  startGame,
  submitWord,
  getCurrentPlayer,
  eliminatePlayer,
  handleDisconnect,
  leaveMatch,
  hasPlayerLeft,
  type GameCallbacks,
  type GameState,
  type LifeLostReason,
} from '../../game/game';
import { findWordsStartingWith, isValidWord } from '../../game/words';
import { createRoom, joinRoom, leaveRoom, getRoom, findActiveGameByUserId, registerGame, unregisterGame } from '../../game/room';

interface Captured {
  lifeLost: { playerId: string; lives: number; reason: LifeLostReason }[];
  eliminated: string[];
  accepted: string[];
  ended: boolean;
}

function makeCallbacks(): { calls: Captured; callbacks: GameCallbacks } {
  const calls: Captured = { lifeLost: [], eliminated: [], accepted: [], ended: false };
  const callbacks: GameCallbacks = {
    onTurnStart: () => {},
    onWordAccepted: (_game, _playerId, word) => { calls.accepted.push(word); },
    onLifeLost: (_game, playerId, lives, reason) => { calls.lifeLost.push({ playerId, lives, reason }); },
    onPlayerEliminated: (_game, playerId) => { calls.eliminated.push(playerId); },
    onHintReveal: () => {},
    onGameEnd: () => { calls.ended = true; },
  };
  return { calls, callbacks };
}

function makeGame(playerCount = 2): { game: GameState; calls: Captured; callbacks: GameCallbacks } {
  const { calls, callbacks } = makeCallbacks();
  const game = createGame('solo_rank');
  addPlayer(game, 'u1', 'An', '😀', false, 's1');
  addPlayer(game, 'u2', 'Bình', '😀', false, 's2');
  if (playerCount >= 3) addPlayer(game, 'u3', 'Chi', '😀', false, 's3');
  startGame(game, callbacks);
  return { game, calls, callbacks };
}

function currentId(game: GameState): string {
  const p = getCurrentPlayer(game);
  if (!p) throw new Error('Không có người giữ lượt');
  return p.id;
}

function requiredLetterOf(game: GameState): string {
  const last = game.wordChain[game.wordChain.length - 1];
  return last.charAt(last.length - 1);
}

describe('submitWord — mã từ chối (word:rejected)', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it('nộp khi chưa tới lượt → NOT_YOUR_TURN, không trừ mạng', () => {
    const { game, calls, callbacks } = makeGame();
    const notCurrent = game.players.find(p => p.id !== currentId(game))!;
    const res = submitWord(game, notCurrent.id, 'apple', callbacks);
    expect(res.valid).toBe(false);
    expect(res.code).toBe('NOT_YOUR_TURN');
    expect(res.error).toBe('Không phải lượt của bạn');
    expect(calls.lifeLost).toHaveLength(0);
  });

  it('từ quá ngắn → INVALID_LENGTH, trừ mạng với reason invalid_word', () => {
    const { game, calls, callbacks } = makeGame();
    const me = currentId(game);
    const res = submitWord(game, me, 'a', callbacks);
    expect(res.valid).toBe(false);
    expect(res.code).toBe('INVALID_LENGTH');
    expect(calls.lifeLost).toEqual([{ playerId: me, lives: 2, reason: 'invalid_word' }]);
  });

  it('từ không có trong từ điển → NOT_IN_DICTIONARY', () => {
    const { game, callbacks } = makeGame();
    const res = submitWord(game, currentId(game), 'zzqqxw', callbacks);
    expect(res.valid).toBe(false);
    expect(res.code).toBe('NOT_IN_DICTIONARY');
    expect(res.error).toBe('Từ không có trong từ điển');
  });

  it('từ có thật nhưng sai chữ cái đầu → WRONG_START_LETTER', () => {
    const { game, callbacks } = makeGame();
    const required = requiredLetterOf(game);
    const candidate = ['apple', 'banana', 'cherry', 'dog', 'elephant', 'fish', 'grape', 'house']
      .find(w => isValidWord(w) && w.charAt(0) !== required);
    expect(candidate).toBeTruthy();
    const res = submitWord(game, currentId(game), candidate!, callbacks);
    expect(res.valid).toBe(false);
    expect(res.code).toBe('WRONG_START_LETTER');
  });

  it('nộp lại từ đã dùng (và khớp chữ cái yêu cầu) → ALREADY_USED', () => {
    const { game, calls, callbacks } = makeGame();
    const startWord = game.wordChain[game.wordChain.length - 1];
    const required = requiredLetterOf(game);
    // Tìm một từ hợp lệ bắt đầu bằng chữ yêu cầu và KẾT THÚC bằng chữ cái
    // đầu của từ mở đầu — sau khi nối từ đó, chữ yêu cầu quay về chữ đầu
    // của từ mở đầu, nên nộp lại từ mở đầu sẽ chạm nhánh "đã sử dụng".
    const bridge = findWordsStartingWith(required)
      .find(w => w !== startWord && w.length >= 3 && w.endsWith(startWord.charAt(0)));
    expect(bridge).toBeTruthy();

    const first = submitWord(game, currentId(game), bridge!, callbacks);
    expect(first.valid).toBe(true);
    expect(calls.accepted).toEqual([bridge]);

    const res = submitWord(game, currentId(game), startWord, callbacks);
    expect(res.valid).toBe(false);
    expect(res.code).toBe('ALREADY_USED');
    expect(res.error).toBe('Từ đã được sử dụng');
  });

  it('quá hạn lượt (WC-13) → TURN_EXPIRED, KHÔNG trừ mạng', () => {
    const { game, calls, callbacks } = makeGame();
    game.turnDeadline = Date.now() - 1000;
    const res = submitWord(game, currentId(game), 'apple', callbacks);
    expect(res.valid).toBe(false);
    expect(res.code).toBe('TURN_EXPIRED');
    expect(calls.lifeLost).toHaveLength(0);
  });

  it('ván đã kết thúc → GAME_ENDED', () => {
    const { game, callbacks } = makeGame();
    game.ended = true;
    const res = submitWord(game, currentId(game), 'apple', callbacks);
    expect(res.valid).toBe(false);
    expect(res.code).toBe('GAME_ENDED');
  });

  it('từ hợp lệ → valid, không có code lỗi', () => {
    const { game, callbacks } = makeGame();
    const required = requiredLetterOf(game);
    const startWord = game.wordChain[game.wordChain.length - 1];
    const word = findWordsStartingWith(required).find(w => w !== startWord && w.length >= 3);
    expect(word).toBeTruthy();
    const res = submitWord(game, currentId(game), word!, callbacks);
    expect(res.valid).toBe(true);
    expect(res.code).toBeUndefined();
  });
});

describe('onLifeLost — reason timeout vs invalid_word', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it('hết giờ lượt → onLifeLost với reason timeout', () => {
    const { game, calls } = makeGame();
    const first = currentId(game);
    // Đợt A: turn timer cháy chỉ đặt pending-timeout (ân hạn 1500ms
    // cho người thật) — onLifeLost 'timeout' phát khi hết ân hạn.
    vi.advanceTimersByTime(10_000);
    vi.advanceTimersByTime(1_500);
    expect(calls.lifeLost).toEqual([{ playerId: first, lives: 2, reason: 'timeout' }]);
  });
});

describe('eliminatePlayer + handleDisconnect', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it('loại người đang giữ lượt → phát eliminated và chuyển lượt cho người kế', () => {
    const { game, calls, callbacks } = makeGame(3);
    const current = currentId(game);
    expect(eliminatePlayer(game, current, callbacks)).toBe(true);
    expect(calls.eliminated).toEqual([current]);
    expect(currentId(game)).not.toBe(current);
    // Loại lại lần nữa: không còn tác dụng
    expect(eliminatePlayer(game, current, callbacks)).toBe(false);
  });

  it('handleDisconnect vẫn loại người chơi sau ân hạn 15s', () => {
    const { game, calls, callbacks } = makeGame(3);
    const notCurrent = game.players.find(p => p.id !== currentId(game))!;
    handleDisconnect(game, notCurrent.id, callbacks);
    vi.advanceTimersByTime(15_000);
    expect(calls.eliminated).toContain(notCurrent.id);
  });
});

describe('leaveMatch — rời ván hàng đợi chủ động (P2-13 bổ sung server)', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it('rời khi đang giữ lượt → loại ngay, đánh dấu hasLeft, lượt chuyển cho người kế', () => {
    const { game, calls, callbacks } = makeGame(3);
    const current = currentId(game);
    expect(leaveMatch(game, current, callbacks)).toBe(true);
    expect(calls.eliminated).toEqual([current]);
    const leaver = game.players.find(p => p.id === current)!;
    expect(leaver.eliminated).toBe(true);
    expect(leaver.lives).toBe(0);
    expect(hasPlayerLeft(game, current)).toBe(true);
    expect(currentId(game)).not.toBe(current);
    expect(game.ended).toBe(false);
  });

  it('rời khi KHÔNG giữ lượt → loại ngay, người giữ lượt và ván không đổi', () => {
    const { game, calls, callbacks } = makeGame(3);
    const currentBefore = currentId(game);
    const notCurrent = game.players.find(p => p.id !== currentBefore)!;
    expect(leaveMatch(game, notCurrent.id, callbacks)).toBe(true);
    expect(calls.eliminated).toEqual([notCurrent.id]);
    expect(hasPlayerLeft(game, notCurrent.id)).toBe(true);
    expect(currentId(game)).toBe(currentBefore);
    expect(game.ended).toBe(false);
  });

  it('rời làm chỉ còn 1 người đang chơi → ván kết thúc, người còn lại hạng 1', () => {
    const { game, calls, callbacks } = makeGame(2);
    const leaver = game.players[0];
    const winner = game.players[1];
    expect(leaveMatch(game, leaver.id, callbacks)).toBe(true);
    expect(game.ended).toBe(true);
    expect(calls.ended).toBe(true);
    expect(leaver.placement).toBe(2);
    expect(winner.placement).toBe(1);
  });

  it('người đã bị loại từ trước rời sớm → vẫn đánh dấu hasLeft, KHÔNG phát eliminated lần hai', () => {
    const { game, calls, callbacks } = makeGame(3);
    const notCurrent = game.players.find(p => p.id !== currentId(game))!;
    expect(eliminatePlayer(game, notCurrent.id, callbacks)).toBe(true);
    expect(calls.eliminated).toEqual([notCurrent.id]);
    expect(leaveMatch(game, notCurrent.id, callbacks)).toBe(true);
    expect(hasPlayerLeft(game, notCurrent.id)).toBe(true);
    expect(calls.eliminated).toEqual([notCurrent.id]); // vẫn đúng 1 lần
  });

  it('rời lần hai → false (idempotent); người ngoài ván → false', () => {
    const { game, callbacks } = makeGame(3);
    const me = game.players[0].id;
    expect(leaveMatch(game, me, callbacks)).toBe(true);
    expect(leaveMatch(game, me, callbacks)).toBe(false);
    expect(leaveMatch(game, 'outsider', callbacks)).toBe(false);
  });

  it('resync: findActiveGameByUserId KHÔNG trả ván cho người đã rời, vẫn trả cho người ở lại', () => {
    const { game, callbacks } = makeGame(3);
    const leaver = game.players[0];
    const stayer = game.players[1];
    registerGame(game);
    try {
      expect(findActiveGameByUserId(leaver.id)).toBe(game);
      expect(leaveMatch(game, leaver.id, callbacks)).toBe(true);
      expect(findActiveGameByUserId(leaver.id)).toBeUndefined();
      expect(findActiveGameByUserId(stayer.id)).toBe(game);
    } finally {
      unregisterGame(game.matchId);
    }
  });
});

describe('leaveRoom — rời phòng riêng (P1-14)', () => {
  it('thành viên rời → gỡ khỏi danh sách, host giữ nguyên', () => {
    const room = createRoom('host1', 'Host', '😀', 'sock1');
    joinRoom(room.code, 'mem1', 'Mem', '😀', 'sock2');

    const res = leaveRoom(room.code, 'mem1');
    expect(res.error).toBeUndefined();
    expect(res.dissolved).toBeFalsy();
    const after = getRoom(room.code);
    expect(after?.hostId).toBe('host1');
    expect(after?.game.players.map(p => p.id)).toEqual(['host1']);
  });

  it('chủ phòng rời → host chuyển cho người còn lại đầu tiên', () => {
    const room = createRoom('host1', 'Host', '😀', 'sock1');
    joinRoom(room.code, 'mem1', 'Mem', '😀', 'sock2');
    joinRoom(room.code, 'mem2', 'Mem2', '😀', 'sock3');

    const res = leaveRoom(room.code, 'host1');
    expect(res.newHostId).toBe('mem1');
    expect(getRoom(room.code)?.hostId).toBe('mem1');
  });

  it('người cuối cùng rời → phòng giải tán', () => {
    const room = createRoom('host1', 'Host', '😀', 'sock1');
    const res = leaveRoom(room.code, 'host1');
    expect(res.dissolved).toBe(true);
    expect(getRoom(room.code)).toBeUndefined();
  });

  it('phòng không tồn tại → ROOM_NOT_FOUND; không phải thành viên → NOT_IN_ROOM', () => {
    expect(leaveRoom('ZZZZZZ', 'anyone').error).toBe('ROOM_NOT_FOUND');
    const room = createRoom('host1', 'Host', '😀', 'sock1');
    expect(leaveRoom(room.code, 'outsider').error).toBe('NOT_IN_ROOM');
    leaveRoom(room.code, 'host1'); // dọn dẹp
  });
});
