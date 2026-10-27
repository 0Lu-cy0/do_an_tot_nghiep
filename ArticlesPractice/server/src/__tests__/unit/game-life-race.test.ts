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
 *  2. Hết giờ TRƯỚC (trừ đúng 1, reason 'timeout') → lượt CHUYỂN
 *     ngay sang người kế tiếp (luật mới user chốt 27/10, thay FR-05
 *     ở nhánh timeout: hết giờ không còn lượt thử lại). Từ nộp muộn
 *     của người vừa bị trừ không được nhận ở lượt của người khác;
 *     tổng trừ vẫn đúng 1.
 *  3. Các lượt hết giờ nối nhau LUÂN PHIÊN giữa hai người (mỗi lần
 *     timeout chuyển lượt): u1 bị trừ ở hai lượt của chính mình xen
 *     giữa một lượt timeout của u2 → u1 trừ đúng 2 mạng qua HAI sự
 *     kiện life:lost riêng biệt, 3 → 1. Đây là cơ chế đủ để giải
 *     thích quan sát live mà không cần lỗi trừ trùng.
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

  it('ca 2 (luật mới 27/10): hết giờ trước (trừ đúng 1) → lượt chuyển sang u2, từ nộp muộn của u1 bị từ chối, tổng vẫn trừ 1', () => {
    const cap = makeCapture();
    const game = makeGame(cap.callbacks);
    const word = validWordFor(game);

    // Đúng 10s: timer lượt đầu cháy. Đợt A: phạt của NGƯỜI THẬT bị
    // hoãn qua cửa sổ ân hạn 1500ms (TIMEOUT_GRACE_MS) — phải cho cả
    // cửa sổ trôi qua thì phạt 'timeout' mới áp.
    vi.advanceTimersByTime(10_000);
    vi.advanceTimersByTime(1_500);
    expect(cap.lifeLost).toEqual([
      { playerId: 'u1', livesRemaining: 2, reason: 'timeout' },
    ]);
    // Luật mới 27/10 (thay FR-05 ở nhánh timeout): hết giờ là QUA
    // LƯỢT — u2 giữ lượt ngay (deadline mới), chuỗi/chữ yêu cầu chưa đổi.
    expect(getCurrentPlayer(game)?.id).toBe('u2');

    // Từ "nộp muộn" của u1 tới sau khi đã bị trừ: không còn lượt thử
    // lại để rơi vào — bị từ chối ở lượt của u2, server vẫn chỉ trừ
    // đúng 1 mạng cho lượt đã hết giờ.
    const lateRes = submitWord(game, 'u1', word, cap.callbacks);
    expect(lateRes.valid).toBe(false);
    expect(lateRes.code).toBe('NOT_YOUR_TURN');
    expect(game.wordChain).not.toContain(word);
    expect(cap.lifeLost).toHaveLength(1);
    expect(game.players.find((p) => p.id === 'u1')?.lives).toBe(2);

    // Cùng từ đó (chữ yêu cầu giữ nguyên vì chuỗi chưa đổi) do u2 —
    // người đang giữ lượt — nộp thì được chấp nhận bình thường.
    const res = submitWord(game, 'u2', word, cap.callbacks);
    expect(res.valid).toBe(true);
    expect(game.wordChain).toContain(word);
    expect(cap.lifeLost).toHaveLength(1);
  });

  it('ca 3 (luật mới 27/10): timeout luân phiên u1 → u2 → u1, u1 bị trừ từ 3 → 1 qua hai sự kiện riêng (đủ giải thích quan sát live)', () => {
    const cap = makeCapture();
    const game = makeGame(cap.callbacks);

    // Đợt A: mỗi lần hết giờ của người thật gồm 10s lượt + 1500ms ân
    // hạn hoãn phạt (TIMEOUT_GRACE_MS) rồi mới áp phạt. Luật mới
    // 27/10: mỗi lần phạt timeout CHUYỂN lượt cho người kế tiếp, nên
    // các lần timeout nối nhau luân phiên giữa u1 và u2.
    vi.advanceTimersByTime(10_000); // timer cháy lượt u1 → pending-timeout
    vi.advanceTimersByTime(1_500);  // hết ân hạn → phạt u1 lần 1 → chuyển lượt u2
    vi.advanceTimersByTime(10_000); // timer cháy lượt u2 → pending-timeout
    vi.advanceTimersByTime(1_500);  // hết ân hạn → phạt u2 → chuyển lượt về u1
    vi.advanceTimersByTime(10_000); // timer cháy lượt u1 (lần 2) → pending-timeout
    vi.advanceTimersByTime(1_500);  // hết ân hạn → phạt u1 lần 2 → chuyển lượt u2

    expect(cap.lifeLost).toEqual([
      { playerId: 'u1', livesRemaining: 2, reason: 'timeout' },
      { playerId: 'u2', livesRemaining: 2, reason: 'timeout' },
      { playerId: 'u1', livesRemaining: 1, reason: 'timeout' },
    ]);
    expect(game.players.find((p) => p.id === 'u1')?.lives).toBe(1);
    expect(game.players.find((p) => p.id === 'u2')?.lives).toBe(2);
    // Chuỗi lượt mở: u1 (mở đầu) → u2 → u1 → u2 — mỗi timeout mở
    // đúng một lượt mới cho NGƯỜI KẾ TIẾP, không ai giữ lượt hai lần liền.
    expect(cap.turns).toEqual(['u1', 'u2', 'u1', 'u2']);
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
