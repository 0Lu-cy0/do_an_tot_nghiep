/**
 * Hợp đồng dữ kiện lượt chơi mà tầng socket (index.ts) gửi kèm các sự
 * kiện 'turn:start'/'match:state' sau đợt sửa hai lỗi hiển thị:
 *  - 'turnDurationMs' lấy từ getTurnTime(mode) — phải khớp đúng độ
 *    lệch deadline − thời điểm bắt đầu lượt mà startNextTurn đặt.
 *  - 'requiredLetter' lấy từ getRequiredLetter(game) — phải là chữ
 *    cuối của từ cuối chuỗi TẠI THỜI ĐIỂM onTurnStart chạy, kể cả lượt
 *    đầu tiên (khi wordChain phía client còn rỗng vì 'match:start'
 *    phát trước startGame — gốc lỗi placeholder `bắt đầu bằng ""`).
 *  - Deadline luôn = now + thời lượng lượt cho MỌI loại lượt (người
 *    thật lẫn bot) — không có nhịp riêng nào thổi phồng lên 96s; số
 *    96s phía client thuần do lệch đồng hồ máy khách, nay FE xử lý
 *    bằng serverNow + kẹp hiển thị.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
  createGame,
  addPlayer,
  startGame,
  submitWord,
  getTurnTime,
  getRequiredLetter,
  getCurrentPlayer,
  type GameCallbacks,
  type GameState,
} from '../../game/game';
import { findWordsStartingWith } from '../../game/words';

interface TurnStart {
  playerId: string;
  deadline: number;
  game: GameState;
}

function makeCapture() {
  const turns: TurnStart[] = [];
  const callbacks: GameCallbacks = {
    onTurnStart: (game, playerId, deadline) => {
      turns.push({ playerId, deadline, game });
    },
    onWordAccepted: () => {},
    onLifeLost: () => {},
    onPlayerEliminated: () => {},
    onHintReveal: () => {},
    onGameEnd: () => {},
  };
  return { turns, callbacks };
}

describe('dữ kiện lượt chơi cho sự kiện socket (turnDurationMs / requiredLetter / deadline)', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(1_000_000);
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('getTurnTime: solo 10s, vocab 15s, custom mặc định 15s', () => {
    expect(getTurnTime('solo_rank')).toBe(10_000);
    // LÝ DO SỬA TEST (đợt áp khuyến nghị, mục 2): mặc định phòng riêng
    // đổi CÓ CHỦ ĐÍCH từ 10s lên 15s ('standard'); nhịp cũ 10s thành
    // lựa chọn 'fast'. getTurnTime('custom_room') vì thế trả 15_000
    // thay cho 10_000 như trước đợt này.
    expect(getTurnTime('custom_room')).toBe(15_000);
    expect(getTurnTime('custom_room', 'fast')).toBe(10_000);
    expect(getTurnTime('custom_room', 'relaxed')).toBe(30_000);
    expect(getTurnTime('vocab_practice')).toBe(15_000);
  });

  it('lượt đầu (solo): deadline = now + 10s đúng; requiredLetter = chữ cuối của từ mở đầu', () => {
    const { turns, callbacks } = makeCapture();
    const game = createGame('solo_rank');
    addPlayer(game, 'u1', 'An', '😀', false, 's1');
    addPlayer(game, 'u2', 'Bình', '😀', true, 's2'); // bot — cùng nhịp deadline
    startGame(game, callbacks);

    expect(turns).toHaveLength(1);
    expect(turns[0].deadline).toBe(1_000_000 + 10_000);
    expect(turns[0].deadline - Date.now()).toBe(getTurnTime(game.mode));

    // Từ mở đầu đã nằm trong chain tại thời điểm onTurnStart chạy →
    // chữ cái server gửi kèm luôn có thật ngay từ lượt đầu.
    expect(game.wordChain).toHaveLength(1);
    const seed = game.wordChain[0];
    expect(getRequiredLetter(game)).toBe(seed.charAt(seed.length - 1));
  });

  it('lượt đầu (vocab): deadline = now + 15s', () => {
    const { turns, callbacks } = makeCapture();
    const game = createGame('vocab_practice');
    addPlayer(game, 'u1', 'An', '😀', false, 's1');
    addPlayer(game, 'bot1', 'Bot', '🤖', true, 's2');
    startGame(game, callbacks);

    expect(turns).toHaveLength(1);
    expect(turns[0].deadline).toBe(1_000_000 + 15_000);
  });

  it('sau khi một từ được chấp nhận: lượt kế tiếp mang requiredLetter = chữ cuối của từ vừa nối', () => {
    const { turns, callbacks } = makeCapture();
    const game = createGame('solo_rank');
    addPlayer(game, 'u1', 'An', '😀', false, 's1');
    addPlayer(game, 'u2', 'Bình', '😀', false, 's2');
    startGame(game, callbacks);

    const required = getRequiredLetter(game)!;
    const candidate = findWordsStartingWith(required, false).find(
      (w) => w.length >= 2 && w.length <= 24 && !game.usedWords.has(w),
    );
    expect(candidate).toBeTruthy();

    const current = getCurrentPlayer(game)!;
    const res = submitWord(game, current.id, candidate!, callbacks);
    expect(res.valid).toBe(true);

    expect(turns.length).toBeGreaterThanOrEqual(2);
    const next = turns[turns.length - 1];
    // Deadline của lượt mới vẫn đúng nhịp 10s tính từ "now" giả lập.
    expect(next.deadline).toBe(Date.now() + 10_000);
    expect(getRequiredLetter(game)).toBe(
      candidate!.charAt(candidate!.length - 1),
    );
  });

  it('chuỗi rỗng (game chưa start) → getRequiredLetter = null, tầng socket gửi null thay vì chuỗi rỗng', () => {
    const game = createGame('solo_rank');
    expect(getRequiredLetter(game)).toBeNull();
  });
});
