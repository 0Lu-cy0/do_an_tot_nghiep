/**
 * Chốt ván sớm ở solo_rank khi hết người thật active (điểm yếu cấu
 * trúc từ điều tra Đội 17): trước đây người thật duy nhất bị loại
 * xong, 4 bot còn lại vẫn tự đấu nhau vài phút (delay 1,5–5s/lượt)
 * mới tới onGameEnd — backend restart/deploy/ngủ (Render free) đúng
 * khoảng đó là ván mất trắng: không lưu, không điểm.
 *
 * Hành vi khoá ở đây (game.ts — onlyBotsRemainActive):
 *  1. Solo 1 người + 4 bot, người hết mạng (loseLife) → ván kết thúc
 *     NGAY, onGameEnd đúng 1 lần, placement là hoán vị 1..5, người
 *     bị loại giữ hạng theo thứ tự bị loại (5), bot còn sống nhận các
 *     hạng đầu qua phép xếp hạng sẵn có của endGame.
 *  2. Cùng kết quả khi người rời ván chủ động (leaveMatch) hoặc bị
 *     loại cưỡng bức (eliminatePlayer — đường hết ân hạn reconnect).
 *  3. Solo còn ≥2 người thật: loại 1 người KHÔNG kết thúc ván; chỉ
 *     khi người thật cuối cùng rời đi ván mới chốt.
 *  4. custom_room / vocab_practice: KHÔNG áp dụng — hết người thật
 *     ván vẫn chạy như cũ (phòng riêng còn người xem/người quay lại;
 *     vocab huỷ qua abortGame T-2).
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
  createGame,
  addPlayer,
  startGame,
  submitWord,
  leaveMatch,
  eliminatePlayer,
  type GameCallbacks,
  type GameState,
  type MatchResult,
} from '../../game/game';

function makeCapture() {
  const gameEnds: MatchResult[][] = [];
  const eliminated: Array<{ playerId: string; placement: number }> = [];
  const callbacks: GameCallbacks = {
    onTurnStart: () => {},
    onWordAccepted: () => {},
    onLifeLost: () => {},
    onPlayerEliminated: (_game, playerId, placement) => {
      eliminated.push({ playerId, placement });
    },
    onHintReveal: () => {},
    onGameEnd: (_game, results) => {
      gameEnds.push(results);
    },
  };
  return { callbacks, gameEnds, eliminated };
}

/** Dựng ván 5 ghế: người thật theo danh sách id cho trước + bot lấp đầy. */
function buildGame(mode: GameState['mode'], humanIds: string[]): GameState {
  const game = createGame(mode);
  for (const id of humanIds) {
    addPlayer(game, id, `Người ${id}`, '🙂', false, `sock-${id}`);
  }
  for (let i = humanIds.length; i < 5; i++) {
    addPlayer(game, `bot-${i}`, `Bot ${i}`, '🤖', true);
  }
  return game;
}

function placementsOf(results: MatchResult[]): number[] {
  return results.map(r => r.placement).sort((a, b) => a - b);
}

describe('Solo rank — chốt ván sớm khi chỉ còn bot', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('người duy nhất hết mạng → ván kết thúc ngay, onGameEnd 1 lần, placement 1..5 đủ cả 5 người', () => {
    const { callbacks, gameEnds } = makeCapture();
    const game = buildGame('solo_rank', ['u1']);
    const human = game.players.find(p => p.id === 'u1')!;
    human.lives = 1; // chỉ còn 1 mạng: một lần nộp sai là bị loại

    startGame(game, callbacks);
    // Lượt đầu là của người chơi ghế đầu (u1) — nộp từ không có trong
    // từ điển để mất nốt mạng cuối.
    const res = submitWord(game, 'u1', 'qqzzxx', callbacks);
    expect(res.valid).toBe(false);
    expect(res.code).toBe('NOT_IN_DICTIONARY');

    expect(game.ended).toBe(true);
    expect(gameEnds).toHaveLength(1);
    const results = gameEnds[0];
    expect(results).toHaveLength(5);
    expect(placementsOf(results)).toEqual([1, 2, 3, 4, 5]);
    // Người bị loại trước giữ hạng theo thứ tự bị loại: cuối bảng.
    expect(results.find(r => r.userId === 'u1')?.placement).toBe(5);
    // 4 bot còn sống chiếm các hạng 1..4.
    expect(results.filter(r => r.isBot).map(r => r.placement).sort((a, b) => a - b)).toEqual([1, 2, 3, 4]);
  });

  it('người duy nhất rời ván chủ động (leaveMatch) → chốt ván ngay', () => {
    const { callbacks, gameEnds } = makeCapture();
    const game = buildGame('solo_rank', ['u1']);
    startGame(game, callbacks);

    expect(leaveMatch(game, 'u1', callbacks)).toBe(true);

    expect(game.ended).toBe(true);
    expect(gameEnds).toHaveLength(1);
    expect(placementsOf(gameEnds[0])).toEqual([1, 2, 3, 4, 5]);
    expect(gameEnds[0].find(r => r.userId === 'u1')?.placement).toBe(5);
  });

  it('người duy nhất bị loại cưỡng bức (eliminatePlayer — đường hết ân hạn reconnect) → chốt ván ngay', () => {
    const { callbacks, gameEnds } = makeCapture();
    const game = buildGame('solo_rank', ['u1']);
    startGame(game, callbacks);

    expect(eliminatePlayer(game, 'u1', callbacks)).toBe(true);

    expect(game.ended).toBe(true);
    expect(gameEnds).toHaveLength(1);
    expect(placementsOf(gameEnds[0])).toEqual([1, 2, 3, 4, 5]);
  });

  it('còn 2 người thật: loại 1 người KHÔNG kết thúc ván; người cuối cùng rời mới chốt', () => {
    const { callbacks, gameEnds } = makeCapture();
    const game = buildGame('solo_rank', ['u1', 'u2']);
    startGame(game, callbacks);

    expect(eliminatePlayer(game, 'u1', callbacks)).toBe(true);
    expect(game.ended).toBe(false);
    expect(gameEnds).toHaveLength(0);

    expect(eliminatePlayer(game, 'u2', callbacks)).toBe(true);
    expect(game.ended).toBe(true);
    expect(gameEnds).toHaveLength(1);
    const results = gameEnds[0];
    expect(placementsOf(results)).toEqual([1, 2, 3, 4, 5]);
    // Thứ tự bị loại giữ nguyên: u1 loại trước (hạng 5), u2 sau (hạng 4).
    expect(results.find(r => r.userId === 'u1')?.placement).toBe(5);
    expect(results.find(r => r.userId === 'u2')?.placement).toBe(4);
  });

  it('custom_room: hết người thật KHÔNG chốt ván sớm', () => {
    const { callbacks, gameEnds } = makeCapture();
    const game = buildGame('custom_room', ['u1']);
    startGame(game, callbacks);

    expect(leaveMatch(game, 'u1', callbacks)).toBe(true);
    expect(game.ended).toBe(false);
    expect(gameEnds).toHaveLength(0);
  });

  it('vocab_practice: hết người thật KHÔNG chốt ván sớm (huỷ ván đi đường abortGame riêng)', () => {
    const { callbacks, gameEnds } = makeCapture();
    const game = buildGame('vocab_practice', ['u1']);
    startGame(game, callbacks);

    expect(eliminatePlayer(game, 'u1', callbacks)).toBe(true);
    expect(game.ended).toBe(false);
    expect(gameEnds).toHaveLength(0);
  });
});
