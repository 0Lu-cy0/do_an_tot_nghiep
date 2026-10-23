/**
 * Test cho đợt sửa theo rà soát game 2026-10-23 (phần tầng logic):
 * - N-1: handleDisconnect với guard — timer cháy mà người chơi đã có
 *   socket mới register thay thế thì KHÔNG loại; mất kết nối thật (guard
 *   cho phép) vẫn loại sau 15s như cũ.
 * - T-2: abortGame huỷ ván hẳn — ended, dọn timer, không onGameEnd.
 * - T-4: checkChatRateLimit — cửa sổ trượt 5 tin/5s theo user, kết cục
 *   'limited-notify' tối đa 1 lần mỗi cửa sổ.
 * - N-2: withRpPreview — gắn rpBefore/rpDelta/rpAfter cho solo_rank
 *   bằng đúng công thức save trận dùng; mode khác/bot/không rõ RP → null.
 * - T-1: words-common.txt dựng lại từ dataset CEFR — phủ mọi chữ cái
 *   đầu (trừ 'x': dataset chỉ có "x-ray" có gạch nối, không dùng được),
 *   mọi từ đều hợp lệ trong từ điển đầy đủ, bot chọn được từ thông
 *   dụng cho các chữ cái phổ biến.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
  createGame,
  addPlayer,
  startGame,
  abortGame,
  handleDisconnect,
  type GameCallbacks,
  type GameState,
} from '../../game/game';
import { checkChatRateLimit, resetChatRateLimit, CHAT_RATE_MAX, CHAT_RATE_WINDOW_MS } from '../../game/chat';
import { getCommonWordSet, isValidWord } from '../../game/words';
import { botSelectWord } from '../../game/bot';
import { withRpPreview } from '../../routes/wordchain/rank-system';

function makeCallbacks() {
  const calls = { eliminated: [] as string[], ended: false };
  const callbacks: GameCallbacks = {
    onTurnStart: () => {},
    onWordAccepted: () => {},
    onLifeLost: () => {},
    onPlayerEliminated: (_game, playerId) => { calls.eliminated.push(playerId); },
    onHintReveal: () => {},
    onGameEnd: () => { calls.ended = true; },
  };
  return { calls, callbacks };
}

function makeGame(): { game: GameState; calls: ReturnType<typeof makeCallbacks>['calls']; callbacks: GameCallbacks } {
  const { calls, callbacks } = makeCallbacks();
  const game = createGame('solo_rank');
  addPlayer(game, 'u1', 'An', '😀', false, 's1');
  addPlayer(game, 'u2', 'Bình', '😀', false, 's2');
  startGame(game, callbacks);
  return { game, calls, callbacks };
}

// ─── N-1 ────────────────────────────────────────────────────

describe('N-1 — handleDisconnect với guard thay thế socket', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it('guard báo "đã có socket hiện hành" → timer cháy KHÔNG loại người chơi', () => {
    const { game, calls, callbacks } = makeGame();
    // Mô phỏng cuộc đua reconnect: disconnect của socket cũ đặt timer
    // SAU khi register của socket mới đã gắn lại socket cho người chơi.
    handleDisconnect(game, 'u1', callbacks, () => false);
    vi.advanceTimersByTime(15_000);
    expect(calls.eliminated).not.toContain('u1');
    expect(game.players.find(p => p.id === 'u1')!.eliminated).toBe(false);
  });

  it('guard cho phép (mất kết nối thật, không socket nào thay) → vẫn loại sau 15s', () => {
    const { game, calls, callbacks } = makeGame();
    handleDisconnect(game, 'u1', callbacks, () => true);
    vi.advanceTimersByTime(14_999);
    expect(calls.eliminated).not.toContain('u1');
    vi.advanceTimersByTime(1);
    expect(calls.eliminated).toContain('u1');
  });

  it('không truyền guard → hành vi cũ: loại sau 15s', () => {
    const { game, calls, callbacks } = makeGame();
    handleDisconnect(game, 'u1', callbacks);
    vi.advanceTimersByTime(15_000);
    expect(calls.eliminated).toContain('u1');
  });
});

// ─── T-2 ────────────────────────────────────────────────────

describe('T-2 — abortGame huỷ ván hẳn', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it('abort ván đang chạy: ended=true, không onGameEnd, không sự kiện nào chạy tiếp theo thời gian', () => {
    const { game, calls, callbacks } = makeGame();
    expect(abortGame(game)).toBe(true);
    expect(game.ended).toBe(true);
    // Đẩy thời gian qua nhiều lượt: timer lượt/bot đã bị dọn nên không
    // còn loại ai, không kết ván theo đường thường.
    vi.advanceTimersByTime(120_000);
    expect(calls.ended).toBe(false);
    expect(calls.eliminated).toHaveLength(0);
    // Abort lần hai: ván đã kết thúc → false, không đổi trạng thái.
    expect(abortGame(game)).toBe(false);
    void callbacks;
  });
});

// ─── T-4 ────────────────────────────────────────────────────

describe('T-4 — checkChatRateLimit', () => {
  beforeEach(() => { resetChatRateLimit(); });

  it(`tối đa ${CHAT_RATE_MAX} tin mỗi cửa sổ ${CHAT_RATE_WINDOW_MS}ms cho một user`, () => {
    const t0 = 1_000_000;
    for (let i = 0; i < CHAT_RATE_MAX; i++) {
      expect(checkChatRateLimit('u-chat', t0 + i * 100)).toBe('ok');
    }
    // Tin thứ 6 trong cùng cửa sổ: bị chặn + được báo lỗi 1 lần.
    expect(checkChatRateLimit('u-chat', t0 + 600)).toBe('limited-notify');
    // Các tin flood tiếp theo trong cùng cửa sổ: chặn lặng (không bão lỗi).
    expect(checkChatRateLimit('u-chat', t0 + 700)).toBe('limited-silent');
    expect(checkChatRateLimit('u-chat', t0 + 800)).toBe('limited-silent');
  });

  it('hết cửa sổ trượt thì gửi lại được và được báo lỗi lại khi flood tiếp', () => {
    const t0 = 2_000_000;
    for (let i = 0; i < CHAT_RATE_MAX; i++) checkChatRateLimit('u-chat', t0 + i);
    expect(checkChatRateLimit('u-chat', t0 + 10)).toBe('limited-notify');
    const t1 = t0 + CHAT_RATE_WINDOW_MS + 1;
    expect(checkChatRateLimit('u-chat', t1)).toBe('ok');
  });

  it('giới hạn tính riêng theo từng user', () => {
    const t0 = 3_000_000;
    for (let i = 0; i < CHAT_RATE_MAX; i++) checkChatRateLimit('u-a', t0 + i);
    expect(checkChatRateLimit('u-a', t0 + 10)).toBe('limited-notify');
    expect(checkChatRateLimit('u-b', t0 + 10)).toBe('ok');
  });
});

// ─── N-2 ────────────────────────────────────────────────────

describe('N-2 — withRpPreview cho payload match:end', () => {
  const base = [
    { userId: 'p1', isBot: false, placement: 1, wordsCount: 9 },
    { userId: 'p2', isBot: false, placement: 5, wordsCount: 1 },
    { userId: 'bot_1', isBot: true, placement: 3, wordsCount: 4 },
  ];

  it('solo_rank: RP tính đúng theo bảng delta, khớp công thức lưu trận', () => {
    const rp = new Map([['p1', 100], ['p2', 200]]);
    const out = withRpPreview(base, 'solo_rank', rp);
    expect(out[0]).toMatchObject({ rpBefore: 100, rpDelta: 30, rpAfter: 130 });
    expect(out[1]).toMatchObject({ rpBefore: 200, rpDelta: -15, rpAfter: 185 });
    // Bot không có RP.
    expect(out[2]).toMatchObject({ rpBefore: null, rpDelta: null, rpAfter: null });
  });

  it('RP chạm sàn 0: delta là thay đổi THỰC TẾ (rpBefore + rpDelta = rpAfter)', () => {
    const rp = new Map([['p2', 10]]);
    // Truyền ĐỦ results của trận (base có 2 người thật → bảng chuẩn):
    // withRpPreview chọn bảng theo thành phần của CẢ mảng results —
    // truyền lát cắt chỉ-một-người-thật sẽ bị hiểu là ván toàn bot
    // (bảng nhẹ tay) và làm sai chính ca sàn 0 của bảng chuẩn này.
    const out = withRpPreview(base, 'solo_rank', rp);
    expect(out[1]).toMatchObject({ rpBefore: 10, rpDelta: -10, rpAfter: 0 });
  });

  it('chế độ không tính RP (vocab/custom) → mọi trường null kể cả người thật', () => {
    const rp = new Map([['p1', 100], ['p2', 200]]);
    for (const mode of ['vocab_practice', 'custom_room']) {
      const out = withRpPreview(base, mode, rp);
      for (const r of out) {
        expect(r.rpBefore).toBeNull();
        expect(r.rpDelta).toBeNull();
        expect(r.rpAfter).toBeNull();
      }
    }
  });

  it('người thật không đọc được RP từ DB → null thay vì số bịa', () => {
    const out = withRpPreview(base, 'solo_rank', new Map());
    expect(out[0].rpBefore).toBeNull();
    expect(out[0].rpDelta).toBeNull();
    expect(out[0].rpAfter).toBeNull();
  });

  it('giữ nguyên các trường gốc của kết quả', () => {
    const out = withRpPreview(base, 'solo_rank', new Map([['p1', 0]]));
    expect(out[0]).toMatchObject({ userId: 'p1', isBot: false, placement: 1, wordsCount: 9, rpBefore: 0, rpDelta: 30, rpAfter: 30 });
  });
});

// ─── T-1 ────────────────────────────────────────────────────

describe('T-1 — words-common.txt dựng từ dataset CEFR', () => {
  const common = getCommonWordSet();

  it('có vài nghìn từ, không còn là lát cắt chữ "a"', () => {
    expect(common.size).toBeGreaterThan(3_000);
    const aWords = [...common].filter(w => w.startsWith('a')).length;
    expect(aWords / common.size).toBeLessThan(0.15);
  });

  it('phủ mọi chữ cái đầu với ít nhất 5 từ — trừ "x" (dataset chỉ có "x-ray")', () => {
    const counts = new Map<string, number>();
    for (const w of common) counts.set(w[0], (counts.get(w[0]) ?? 0) + 1);
    for (const ch of 'abcdefghijklmnopqrstuvwxyz') {
      if (ch === 'x') continue;
      expect(counts.get(ch) ?? 0, `chữ cái ${ch}`).toBeGreaterThanOrEqual(5);
    }
  });

  it('mọi từ thông dụng đều hợp lệ trong từ điển đầy đủ (bot nộp không bị từ chối)', () => {
    for (const w of common) {
      expect(isValidWord(w), `từ ${w}`).toBe(true);
    }
  });

  it('bot chọn được từ thông dụng cho các chữ cái phổ biến', () => {
    for (const letter of ['e', 't', 's', 'r', 'n']) {
      const word = botSelectWord(letter, new Set());
      expect(word, `chữ ${letter}`).not.toBeNull();
      expect(word!.startsWith(letter)).toBe(true);
      expect(common.has(word!)).toBe(true);
    }
  });
});
