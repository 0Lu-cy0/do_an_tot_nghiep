/**
 * Điều tra bất thường (b) — kiểm thử live 2026-10-24 (ván Học từ mới):
 * người chơi nộp "nose" ĐƯỢC chấp nhận, ngay sau đó thấy thông báo
 * "Hết giờ — bạn mất 1 mạng" và số mạng đọc được giảm 3 → 1. Câu hỏi:
 * server có đường nào trừ 2 mạng cho MỘT nguyên nhân, hoặc trừ mạng
 * SAU khi từ đã được chấp nhận trong CÙNG một lượt, hay không?
 *
 * Các ca dưới đây khoá cơ chế thật của game.ts (fake timers, hai
 * người thật để bot không chen vào):
 *  1. Nộp từ TRƯỚC deadline → timer của lượt đó bị huỷ: thời gian
 *     trôi qua deadline cũ KHÔNG trừ mạng.
 *  2. Hết giờ TRƯỚC (trừ đúng 1, reason 'timeout') → từ nộp muộn
 *     rơi vào lượt THỬ LẠI (FR-05: hết giờ không qua lượt, người
 *     chơi nhận lượt mới với timer mới) và được chấp nhận ở đó:
 *     tổng trừ vẫn đúng 1 — lần trừ KHÔNG thuộc cùng lượt với lần
 *     chấp nhận, dù người chơi cảm nhận như "vừa nối được vừa bị
 *     báo hết giờ".
 *  3. Hai lượt hết giờ LIÊN TIẾP (người chơi chậm/chờ lâu — đúng
 *     nhịp thao tác rời rạc của tác nhân kiểm thử): trừ đúng 2 mạng
 *     qua HAI sự kiện life:lost riêng biệt, 3 → 1. Đây là cơ chế đủ
 *     để giải thích quan sát live mà không cần lỗi trừ trùng.
 *  4. Ân hạn 250ms (WC-13): nộp trong ân hạn → chấp nhận, timer bị
 *     huỷ, không trừ; nộp NGOÀI ân hạn → TURN_EXPIRED và KHÔNG trừ
 *     (việc trừ thuộc về timer của lượt đó, cháy sau đó đúng 1 lần).
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
  createGame,
  addPlayer,
  startGame,
  submitWord,
  getRequiredLetter,
  getCurrentPlayer,
  type GameCallbacks,
  type GameState,
  type LifeLostReason,
} from '../../game/game';
import { findWordsStartingWith } from '../../game/words';

interface LifeLost {
  playerId: string;
  livesRemaining: number;
  reason: LifeLostReason;
}

function makeCapture() {
  const lifeLost: LifeLost[] = [];
  const accepted: string[] = [];
  const turns: string[] = [];
  const callbacks: GameCallbacks = {
    onTurnStart: (_game, playerId) => {
      turns.push(playerId);
    },
    onWordAccepted: (_game, _playerId, word) => {
      accepted.push(word);
    },
    onLifeLost: (_game, playerId, livesRemaining, reason) => {
      lifeLost.push({ playerId, livesRemaining, reason });
    },
    onPlayerEliminated: () => {},
    onHintReveal: () => {},
    onGameEnd: () => {},
  };
  return { lifeLost, accepted, turns, callbacks };
}

/** Hai NGƯỜI THẬT (không bot) — lượt luân phiên u1/u2, không bot timer. */
function makeGame(callbacks: GameCallbacks): GameState {
  const game = createGame('solo_rank'); // 10s/lượt — nhịp nhanh để test gọn
  addPlayer(game, 'u1', 'An', '😀', false, 's1');
  addPlayer(game, 'u2', 'Bình', '😀', false, 's2');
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

describe('bất thường (b): trừ mạng quanh một lần nộp từ', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(T0);
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('ca 1: nộp trước deadline → qua deadline cũ không mất mạng (timer đã huỷ)', () => {
    const cap = makeCapture();
    const game = makeGame(cap.callbacks);
    expect(getCurrentPlayer(game)?.id).toBe('u1');

    // 9s trôi — vẫn trong lượt u1 (deadline T0+10s).
    vi.advanceTimersByTime(9_000);
    const res = submitWord(game, 'u1', validWordFor(game), cap.callbacks);
    expect(res.valid).toBe(true);

    // Trôi tiếp 2s: đã qua deadline của lượt u1 (T0+10s) nhưng chưa
    // tới deadline lượt u2 (T0+19s). Timer mồ côi của lượt u1 — nếu
    // còn tồn tại — sẽ cháy trong khoảng này.
    vi.advanceTimersByTime(2_000);

    expect(cap.lifeLost).toHaveLength(0);
    expect(game.players.find((p) => p.id === 'u1')?.lives).toBe(3);
  });

  it('ca 2: hết giờ trước (trừ đúng 1) → từ nộp muộn được chấp nhận ở lượt thử lại, tổng vẫn trừ 1', () => {
    const cap = makeCapture();
    const game = makeGame(cap.callbacks);
    const word = validWordFor(game);

    // Đúng 10s: timer lượt đầu cháy. Đợt A: phạt của NGƯỜI THẬT bị
    // hoãn qua cửa sổ ân hạn 1500ms (TIMEOUT_GRACE_MS) — phải cho cả
    // cửa sổ trôi qua thì phạt 'timeout' mới áp và lượt thử lại mới mở.
    vi.advanceTimersByTime(10_000);
    vi.advanceTimersByTime(1_500);
    expect(cap.lifeLost).toEqual([
      { playerId: 'u1', livesRemaining: 2, reason: 'timeout' },
    ]);
    // FR-05: hết giờ KHÔNG qua lượt — u1 nhận lượt thử lại ngay
    // (turn:start phát lại cho u1, deadline mới T0+20s), chuỗi chưa đổi.
    expect(getCurrentPlayer(game)?.id).toBe('u1');

    // Từ "nộp muộn" tới sau khi đã bị trừ: nó thuộc về lượt thử lại
    // và được chấp nhận ở đó — người chơi thấy CẢ hai sự kiện quanh
    // một lần bấm gửi, nhưng server chỉ trừ đúng 1 mạng, cho lượt đã
    // hết giờ, không phải cho lượt mà từ được chấp nhận.
    const res = submitWord(game, 'u1', word, cap.callbacks);
    expect(res.valid).toBe(true);
    expect(game.wordChain).toContain(word);
    expect(cap.lifeLost).toHaveLength(1);
    expect(game.players.find((p) => p.id === 'u1')?.lives).toBe(2);
  });

  it('ca 3: hai lượt hết giờ liên tiếp → 3 → 1 qua hai sự kiện riêng (đủ giải thích quan sát live)', () => {
    const cap = makeCapture();
    const game = makeGame(cap.callbacks);

    // Đợt A: mỗi lần hết giờ của người thật gồm 10s lượt + 1500ms ân
    // hạn hoãn phạt (TIMEOUT_GRACE_MS) rồi mới áp phạt và mở lượt thử lại.
    vi.advanceTimersByTime(10_000); // timer cháy lần 1 → pending-timeout
    vi.advanceTimersByTime(1_500);  // hết ân hạn → phạt lần 1 → lượt thử lại của u1
    vi.advanceTimersByTime(10_000); // timer cháy lần 2 → pending-timeout
    vi.advanceTimersByTime(1_500);  // hết ân hạn → phạt lần 2 → lượt thử lại nữa

    expect(cap.lifeLost).toEqual([
      { playerId: 'u1', livesRemaining: 2, reason: 'timeout' },
      { playerId: 'u1', livesRemaining: 1, reason: 'timeout' },
    ]);
    expect(game.players.find((p) => p.id === 'u1')?.lives).toBe(1);
    // Mỗi lần hết giờ là một turn:start mới cho chính u1 (cộng lượt mở đầu).
    expect(cap.turns.filter((id) => id === 'u1')).toHaveLength(3);
  });

  it('ca 4a: nộp trong ân hạn 250ms sau deadline → chấp nhận, không trừ, timer bị huỷ', () => {
    const cap = makeCapture();
    const game = makeGame(cap.callbacks);
    const word = validWordFor(game);

    // Đồng hồ nhảy tới deadline+100ms NHƯNG timer chưa chạy (mô phỏng
    // handler socket được xử lý trước callback timer trong event loop).
    vi.setSystemTime(T0 + 10_100);
    const res = submitWord(game, 'u1', word, cap.callbacks);
    expect(res.valid).toBe(true);

    // Timer cũ đã bị huỷ ở đường chấp nhận: cho thời gian chạy tiếp
    // trong lượt của u2 (deadline mới T0+20,1s) — không gì cháy.
    vi.advanceTimersByTime(5_000);
    expect(cap.lifeLost).toHaveLength(0);
    expect(game.players.find((p) => p.id === 'u1')?.lives).toBe(3);
  });

  it('ca 4b: nộp ngoài ân hạn → TURN_EXPIRED không trừ; timer cháy sau đó mới trừ đúng 1', () => {
    const cap = makeCapture();
    const game = makeGame(cap.callbacks);
    const word = validWordFor(game);

    vi.setSystemTime(T0 + 10_300); // quá deadline + 250ms ân hạn
    const res = submitWord(game, 'u1', word, cap.callbacks);
    expect(res.valid).toBe(false);
    expect(res.code).toBe('TURN_EXPIRED');
    expect(cap.lifeLost).toHaveLength(0);
    expect(game.players.find((p) => p.id === 'u1')?.lives).toBe(3);

    // Việc trừ mạng thuộc về turn timer của đúng lượt đó — khi nó
    // cháy: đúng 1 lần, reason 'timeout'. (Lưu ý ngữ nghĩa fake
    // timers: setSystemTime dời mốc cháy của timer đang treo theo
    // đúng độ lệch, nên phải cho tick chạy đủ 10s của lượt.)
    // Đợt A: timer cháy chỉ đặt pending-timeout; phạt áp sau khi cửa
    // sổ ân hạn 1500ms trôi qua mà không có submit kịp lúc.
    vi.advanceTimersByTime(10_000);
    vi.advanceTimersByTime(1_500);
    expect(cap.lifeLost).toEqual([
      { playerId: 'u1', livesRemaining: 2, reason: 'timeout' },
    ]);
  });
});
