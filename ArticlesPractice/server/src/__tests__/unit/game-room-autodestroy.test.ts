/**
 * Luật TỰ HUỶ PHÒNG KHI KHÔNG CÒN NGƯỜI THẬT HIỆN DIỆN (user chốt
 * 2026-10-28): "1 phòng nếu chỉ còn toàn bot và không còn user nào ở
 * lại xem phòng đó thì phòng đó sẽ tự hủy; phòng chỉ còn tồn tại nếu
 * ít nhất 2 người cùng chơi, 1 người xem 2 bot chơi, 1 người chơi
 * cùng 1 bot, ..."
 *
 * Diễn giải đã thi công:
 * - HIỆN DIỆN ≠ ĐANG CHƠI: người đã bị loại nhưng còn ở lại xem vẫn
 *   giữ phòng sống. Hiện diện chỉ mất khi rời hẳn — rời chủ động
 *   (hasLeft) hoặc mất kết nối đã hết ân hạn reconnect 15s.
 * - Điểm kiểm tra là destroyGame (game.ts) do tầng socket gọi sau
 *   mọi sự kiện thay đổi thành phần (room:leave / match:leave /
 *   ân hạn reconnect chốt qua onGraceExpired của handleDisconnect),
 *   với predicate hiện diện theo kết nối thật (còn socket HOẶC còn
 *   trong ân hạn). Huỷ = abortGame (dọn mọi timer) + onGameDestroyed
 *   — KHÔNG onGameEnd: không lưu trận, không tính RP cho ai.
 * - Ranked: onlyBotsRemainActive đã chốt ván CÓ kết quả ngay khi
 *   người thật đang-chơi cuối cùng rời/bị loại nên destroyGame ở đó
 *   là no-op (ván đã ended) — hành vi ranked không đổi.
 *
 * Phần A (engine, fake timers): destroyGame/hasPresentHuman +
 * onGraceExpired của handleDisconnect.
 * Phần B (socket thật, mẫu game-room-leave-resync.test.ts): phòng
 * riêng — người cuối rời chủ động → huỷ + không lưu; khán giả bị
 * loại ở lại xem → phòng sống, khán giả rời → huỷ; disconnect còn
 * ân hạn → sống + resync được; disconnect hết ân hạn → huỷ.
 */
import { describe, it, expect, vi, beforeAll, beforeEach, afterAll, afterEach } from 'vitest';
import http from 'http';
import type { AddressInfo } from 'net';
import { io as ioClient, type Socket as ClientSocket } from 'socket.io-client';
import { attachWordChainGame } from '../../game/index';
import { stopQueueChecker } from '../../game/matchmaking';
import { getRoom, getGameByMatchId, findActiveGameByUserId, removeRoom } from '../../game/room';
import {
  createGame,
  addPlayer,
  startGame,
  leaveMatch,
  eliminatePlayer,
  handleDisconnect,
  destroyGame,
  hasPresentHuman,
  abortGame,
  type GameCallbacks,
  type GameState,
  type MatchResult,
} from '../../game/game';
import { signToken } from '../../auth/jwt';

// ═══ Phần A — tầng engine ═══════════════════════════════════

function makeCapture() {
  const gameEnds: MatchResult[][] = [];
  const destroyed: string[] = [];
  const counts = { turnStarts: 0, lifeLost: 0, eliminated: 0 };
  const callbacks: GameCallbacks = {
    onTurnStart: () => { counts.turnStarts++; },
    onWordAccepted: () => {},
    onLifeLost: () => { counts.lifeLost++; },
    onPlayerEliminated: () => { counts.eliminated++; },
    onHintReveal: () => {},
    onGameEnd: (_game, results) => { gameEnds.push(results); },
    onGameDestroyed: (game) => { destroyed.push(game.matchId); },
  };
  return { callbacks, gameEnds, destroyed, counts };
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

describe('destroyGame / hasPresentHuman — engine (luật tự huỷ 28/10)', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it('không còn người hiện diện (predicate tầng socket báo vắng) → huỷ: ended, onGameDestroyed 1 lần, KHÔNG onGameEnd; gọi lại → false', () => {
    const { callbacks, gameEnds, destroyed } = makeCapture();
    const game = buildGame('custom_room', ['u1']);
    startGame(game, callbacks);

    expect(destroyGame(game, callbacks, () => false)).toBe(true);
    expect(game.ended).toBe(true);
    expect(destroyed).toEqual([game.matchId]);
    expect(gameEnds).toHaveLength(0);

    // Idempotent: ván đã huỷ/đã kết thúc → không huỷ lại, không phát lại.
    expect(destroyGame(game, callbacks, () => false)).toBe(false);
    expect(destroyed).toHaveLength(1);
  });

  it('predicate mặc định (mức roster): người chưa rời chủ động = còn hiện diện → KHÔNG huỷ; sau leaveMatch (hasLeft) → huỷ được', () => {
    const { callbacks, gameEnds, destroyed } = makeCapture();
    const game = buildGame('custom_room', ['u1']);
    startGame(game, callbacks);

    expect(hasPresentHuman(game)).toBe(true);
    expect(destroyGame(game, callbacks)).toBe(false);
    expect(game.ended).toBe(false);

    // leaveMatch ở tầng engine CHƯA huỷ ván (khoá cũ ở
    // game-solo-early-end.test.ts giữ nguyên) — huỷ là việc của
    // destroyGame do tầng socket gọi sau đó.
    expect(leaveMatch(game, 'u1', callbacks)).toBe(true);
    expect(game.ended).toBe(false);
    expect(gameEnds).toHaveLength(0);

    expect(hasPresentHuman(game)).toBe(false);
    expect(destroyGame(game, callbacks)).toBe(true);
    expect(destroyed).toEqual([game.matchId]);
    expect(gameEnds).toHaveLength(0);
  });

  it('khán giả ĐÃ BỊ LOẠI nhưng chưa rời → vẫn hiện diện, phòng KHÔNG huỷ (ca "1 người xem 2 bot chơi")', () => {
    const { callbacks } = makeCapture();
    const game = buildGame('custom_room', ['u1', 'u2']);
    startGame(game, callbacks);

    const notCurrent = game.players.find(p => !p.isBot && p.id !== game.currentPlayerId)!;
    expect(eliminatePlayer(game, notCurrent.id, callbacks)).toBe(true);
    expect(notCurrent.eliminated).toBe(true);

    // Cả hai người đều còn hiện diện (một đang chơi, một xem) → sống.
    expect(hasPresentHuman(game)).toBe(true);
    // Predicate theo kết nối: chỉ còn khán giả "đang nối" → vẫn sống.
    expect(hasPresentHuman(game, (p) => p.id === notCurrent.id && !p.hasLeft)).toBe(true);
    expect(destroyGame(game, callbacks, (p) => p.id === notCurrent.id && !p.hasLeft)).toBe(false);
    expect(game.ended).toBe(false);
  });

  it('bot không bao giờ tính là hiện diện: ván toàn bot → hasPresentHuman false dù predicate luôn true', () => {
    const { callbacks, destroyed } = makeCapture();
    const game = buildGame('custom_room', []);
    startGame(game, callbacks);

    expect(hasPresentHuman(game, () => true)).toBe(false);
    expect(destroyGame(game, callbacks, () => true)).toBe(true);
    expect(destroyed).toEqual([game.matchId]);
  });

  it('huỷ dọn sạch mọi timer: sau huỷ, thời gian trôi không phát thêm sự kiện lượt/mạng/loại nào và không kết ván', () => {
    const { callbacks, gameEnds, counts } = makeCapture();
    const game = buildGame('custom_room', ['u1']);
    startGame(game, callbacks);
    expect(game.turnTimer).not.toBeNull();

    expect(destroyGame(game, callbacks, () => false)).toBe(true);
    expect(game.turnTimer).toBeNull();
    expect(game.botTimer).toBeNull();

    const frozen = { ...counts };
    vi.advanceTimersByTime(180_000);
    expect(counts).toEqual(frozen);
    expect(gameEnds).toHaveLength(0);
  });

  it('ván chưa bắt đầu → không huỷ (phòng chờ do leaveRoom giải tán như cũ)', () => {
    const { callbacks, destroyed } = makeCapture();
    const game = buildGame('custom_room', ['u1']);
    expect(game.started).toBe(false);
    expect(destroyGame(game, callbacks, () => false)).toBe(false);
    expect(destroyed).toHaveLength(0);
  });

  it('ranked: người thật cuối cùng rời → onlyBotsRemainActive đã chốt ván CÓ kết quả; destroyGame sau đó no-op (không huỷ đè)', () => {
    const { callbacks, gameEnds, destroyed } = makeCapture();
    const game = buildGame('solo_rank', ['u1']);
    startGame(game, callbacks);

    expect(leaveMatch(game, 'u1', callbacks)).toBe(true);
    expect(game.ended).toBe(true);
    expect(gameEnds).toHaveLength(1);

    expect(destroyGame(game, callbacks, () => false)).toBe(false);
    expect(destroyed).toHaveLength(0);
  });
});

describe('handleDisconnect — onGraceExpired (điểm xét lại hiện diện khi ân hạn chốt)', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it('ân hạn chốt → loại người chơi TRƯỚC, onGraceExpired chạy SAU', () => {
    const { callbacks } = makeCapture();
    const game = buildGame('custom_room', ['u1', 'u2']);
    startGame(game, callbacks);
    const order: string[] = [];
    const spyCallbacks: GameCallbacks = {
      ...callbacks,
      onPlayerEliminated: (_g, playerId) => { order.push(`eliminated:${playerId}`); },
    };
    const notCurrent = game.players.find(p => !p.isBot && p.id !== game.currentPlayerId)!;

    handleDisconnect(game, notCurrent.id, spyCallbacks, undefined, (g, playerId) => {
      order.push(`graceExpired:${playerId}:${g === game}`);
    });
    vi.advanceTimersByTime(15_000);

    expect(order).toEqual([`eliminated:${notCurrent.id}`, `graceExpired:${notCurrent.id}:true`]);
  });

  it('guard chặn (đã reconnect bằng socket mới) → KHÔNG loại, KHÔNG chạy onGraceExpired', () => {
    const { callbacks, counts } = makeCapture();
    const game = buildGame('custom_room', ['u1', 'u2']);
    startGame(game, callbacks);
    let graceCalls = 0;
    const target = game.players.find(p => !p.isBot)!;

    handleDisconnect(game, target.id, callbacks, () => false, () => { graceCalls++; });
    vi.advanceTimersByTime(15_000);

    expect(counts.eliminated).toBe(0);
    expect(graceCalls).toBe(0);
    expect(game.players.find(p => p.id === target.id)!.eliminated).toBe(false);
  });

  it('khán giả ĐÃ BỊ LOẠI sẵn mất kết nối: eliminatePlayer no-op nhưng onGraceExpired VẪN chạy (để tầng socket huỷ phòng)', () => {
    const { callbacks } = makeCapture();
    const game = buildGame('custom_room', ['u1', 'u2']);
    startGame(game, callbacks);
    const spectator = game.players.find(p => !p.isBot && p.id !== game.currentPlayerId)!;
    expect(eliminatePlayer(game, spectator.id, callbacks)).toBe(true);

    let graceCalls = 0;
    handleDisconnect(game, spectator.id, callbacks, undefined, () => { graceCalls++; });
    vi.advanceTimersByTime(15_000);

    expect(graceCalls).toBe(1);
    expect(game.ended).toBe(false); // engine không tự huỷ — destroyGame do tầng socket quyết
  });
});

// ═══ Phần B — tầng socket thật ══════════════════════════════

const profilesByAccount = new Map<string, { profileId: string; rp: number }>();
let poolConnectCalls = 0;
const clientQueries: string[] = [];

vi.mock('../../db', () => ({
  pool: {
    query: vi.fn(async (sql: string, params: any[] = []) => {
      if (sql.includes('SELECT id FROM profiles WHERE account_id')) {
        const p = profilesByAccount.get(params[0]);
        return { rows: p ? [{ id: p.profileId }] : [] };
      }
      return { rows: [] };
    }),
    connect: vi.fn(async () => {
      poolConnectCalls++;
      return {
        query: vi.fn(async (sql: string) => {
          clientQueries.push(sql);
          return { rows: [] };
        }),
        release: vi.fn(),
      };
    }),
  },
}));

vi.mock('../../auth/tokenVersion', () => ({
  getTokenVersion: vi.fn(async () => 0),
}));

let httpServer: http.Server;
let port = 0;
const openSockets: ClientSocket[] = [];

function addAccount(accountId: string): { profileId: string; rp: number } {
  const profile = { profileId: `prof-${accountId}`, rp: 100 };
  profilesByAccount.set(accountId, profile);
  return profile;
}

function tokenFor(accountId: string): string {
  return signToken({ accountId, email: `${accountId}@example.com`, tv: 0 });
}

async function connectClient(accountId: string): Promise<ClientSocket> {
  const socket = ioClient(`http://127.0.0.1:${port}`, {
    auth: { token: tokenFor(accountId) },
    transports: ['websocket'],
    reconnection: false,
    forceNew: true,
  });
  openSockets.push(socket);
  await new Promise<void>((resolve, reject) => {
    socket.once('connect', () => resolve());
    socket.once('connect_error', (err) => reject(err));
  });
  return socket;
}

function register(socket: ClientSocket, displayName: string): void {
  socket.emit('user:register', { displayName, avatar: '😀' });
}

function waitEvent<T = any>(socket: ClientSocket, event: string, timeoutMs = 6_000, predicate?: (data: T) => boolean): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      socket.off(event, handler);
      reject(new Error(`Hết ${timeoutMs}ms chờ sự kiện '${event}'`));
    }, timeoutMs);
    const handler = (data: T) => {
      if (predicate && !predicate(data)) return;
      clearTimeout(timer);
      socket.off(event, handler);
      resolve(data);
    };
    socket.on(event, handler);
  });
}

function collectEvents<T = any>(socket: ClientSocket, event: string, windowMs: number): Promise<T[]> {
  return new Promise((resolve) => {
    const items: T[] = [];
    const handler = (data: T) => { items.push(data); };
    socket.on(event, handler);
    setTimeout(() => {
      socket.off(event, handler);
      resolve(items);
    }, windowMs);
  });
}

const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));

beforeAll(async () => {
  httpServer = http.createServer();
  attachWordChainGame(httpServer);
  await new Promise<void>((resolve) => httpServer.listen(0, '127.0.0.1', resolve));
  port = (httpServer.address() as AddressInfo).port;
});

afterEach(() => {
  while (openSockets.length) openSockets.pop()!.disconnect();
});

afterAll(async () => {
  stopQueueChecker();
  await new Promise<void>((resolve) => httpServer.close(() => resolve()));
});

interface RunningRoom {
  roomCode: string;
  matchId: string;
  game: GameState;
  members: Array<{ account: string; profileId: string; socket: ClientSocket }>;
}

/** Dựng phòng riêng ĐANG CHẠY với `accounts.length` người thật (bot lấp đầy 5 ghế khi start). */
async function setupRunningRoom(accounts: string[]): Promise<RunningRoom> {
  const members: RunningRoom['members'] = [];
  let roomCode = '';

  for (let i = 0; i < accounts.length; i++) {
    const profile = addAccount(accounts[i]);
    const socket = await connectClient(accounts[i]);
    // Tên hiển thị phải qua validateChatName phía server (không chứa
    // ký tự như '-' của account id) — dùng tên an toàn theo số thứ tự.
    register(socket, `Người Chơi ${i + 1}`);
    if (i === 0) {
      const createdPromise = waitEvent<any>(socket, 'room:created');
      socket.emit('room:create', { userId: profile.profileId });
      const created = await createdPromise;
      roomCode = created.roomCode as string;
    } else {
      const statePromise = waitEvent<any>(socket, 'room:state', 6_000, (s) => s.roomCode === roomCode);
      socket.emit('room:join', { userId: profile.profileId, roomCode });
      await statePromise;
    }
    members.push({ account: accounts[i], profileId: profile.profileId, socket });
  }

  const startPromises = members.map(m =>
    waitEvent<any>(m.socket, 'match:start', 6_000, (d) => d.mode === 'custom_room'));
  members[0].socket.emit('room:start', { roomCode });
  const starts = await Promise.all(startPromises);
  await sleep(100);

  const game = getRoom(roomCode)!.game;
  expect(game.started).toBe(true);
  expect(game.ended).toBe(false);
  expect(game.players.filter(p => !p.isBot)).toHaveLength(accounts.length);

  return { roomCode, matchId: starts[0].matchId as string, game, members };
}

function cleanupRoom(room: RunningRoom): void {
  abortGame(room.game);
  removeRoom(room.roomCode);
}

/** Khẳng định ván bị huỷ KHÔNG được lưu: saveMatchResult chỉ chạy qua onGameEnd và luôn mở pool.connect + INSERT game_sessions. */
function expectNoMatchSaved(connectCallsBefore: number): void {
  expect(poolConnectCalls).toBe(connectCallsBefore);
  expect(clientQueries.filter(q => q.includes('INSERT INTO game_sessions'))).toHaveLength(0);
}

describe('Tự huỷ phòng riêng — tầng socket (luật user chốt 28/10)', () => {
  it('(a) phòng 1 người + bot: người duy nhất rời chủ động → phòng huỷ ngay, gỡ khỏi registry, KHÔNG lưu trận', async () => {
    const room = await setupRunningRoom(['acc-ad-a-host']);
    const host = room.members[0];
    const connectCallsBefore = poolConnectCalls;
    try {
      const closedPromise = waitEvent<any>(host.socket, 'room:closed', 6_000,
        (d) => d.matchId === room.matchId);
      const matchEndsPromise = collectEvents<any>(host.socket, 'match:end', 1_000);

      host.socket.emit('room:leave', { roomCode: room.roomCode });

      const closed = await closedPromise;
      expect(closed.roomCode).toBe(room.roomCode);
      expect(closed.reason).toBe('NO_HUMANS_PRESENT');

      expect(room.game.ended).toBe(true);
      expect(getRoom(room.roomCode)).toBeUndefined();
      expect(getGameByMatchId(room.matchId)).toBeUndefined();
      expect(findActiveGameByUserId(host.profileId)).toBeUndefined();
      expect(await matchEndsPromise).toHaveLength(0);
      expectNoMatchSaved(connectCallsBefore);
    } finally {
      cleanupRoom(room);
    }
  }, 25_000);

  it('(b) khán giả bị loại ở lại xem → phòng SỐNG khi người đang chơi rời; khán giả rời nốt → phòng HUỶ', async () => {
    const room = await setupRunningRoom(['acc-ad-b-host', 'acc-ad-b-guest']);
    const connectCallsBefore = poolConnectCalls;
    try {
      const humans = room.members;
      const spectator = humans.find(h => h.profileId !== room.game.currentPlayerId)!;
      const active = humans.find(h => h.profileId !== spectator.profileId)!;
      const sSpectator = spectator.socket;
      const sActive = active.socket;

      // Dựng khán giả bằng eliminatePlayer THẬT (mẫu Việc 4): đã bị
      // loại, chưa rời — vẫn hiện diện nên phòng phải sống.
      const spectatorPlayer = room.game.players.find(p => p.id === spectator.profileId)!;
      expect(eliminatePlayer(room.game, spectator.profileId, {
        onTurnStart: () => {},
        onWordAccepted: () => {},
        onLifeLost: () => {},
        onPlayerEliminated: () => {},
        onHintReveal: () => {},
        onGameEnd: () => {},
      })).toBe(true);
      expect(spectatorPlayer.eliminated).toBe(true);
      expect(spectatorPlayer.hasLeft).toBe(false);

      const matchEnds: any[] = [];
      sSpectator.on('match:end', (d) => { matchEnds.push(d); });
      const closedEarlyPromise = collectEvents<any>(sSpectator, 'room:closed', 1_200);

      // Người đang chơi rời chủ động → còn khán giả xem bot đấu nhau.
      sActive.emit('room:leave', { roomCode: room.roomCode });
      await sleep(300);

      expect(room.game.ended).toBe(false);
      expect(getRoom(room.roomCode)).toBeDefined();
      expect(getGameByMatchId(room.matchId)).toBe(room.game);
      expect(findActiveGameByUserId(spectator.profileId)).toBe(room.game);
      expect(await closedEarlyPromise).toHaveLength(0);

      // Khán giả rời nốt → không còn người thật nào → huỷ ngay.
      const closedPromise = waitEvent<any>(sSpectator, 'room:closed', 6_000,
        (d) => d.matchId === room.matchId);
      sSpectator.emit('room:leave', { roomCode: room.roomCode });
      const closed = await closedPromise;
      expect(closed.reason).toBe('NO_HUMANS_PRESENT');

      expect(room.game.ended).toBe(true);
      expect(getRoom(room.roomCode)).toBeUndefined();
      expect(getGameByMatchId(room.matchId)).toBeUndefined();
      expect(matchEnds).toHaveLength(0);
      expectNoMatchSaved(connectCallsBefore);
    } finally {
      cleanupRoom(room);
    }
  }, 30_000);

  it('(c) người duy nhất disconnect rồi QUAY LẠI trong ân hạn → phòng KHÔNG huỷ, resync match:state bình thường', async () => {
    const room = await setupRunningRoom(['acc-ad-c-host']);
    const host = room.members[0];
    try {
      host.socket.disconnect();
      const idx = openSockets.indexOf(host.socket);
      if (idx >= 0) openSockets.splice(idx, 1);
      await sleep(800); // vẫn trong ân hạn 15s

      // Phòng còn nguyên trong lúc ân hạn.
      expect(room.game.ended).toBe(false);
      expect(getRoom(room.roomCode)).toBeDefined();

      const sNew = await connectClient(host.account);
      const statePromise = waitEvent<any>(sNew, 'match:state', 6_000,
        (d) => d.matchId === room.matchId);
      register(sNew, 'Người Quay Lại');
      const state = await statePromise;
      expect(state.matchId).toBe(room.matchId);

      expect(room.game.ended).toBe(false);
      expect(getGameByMatchId(room.matchId)).toBe(room.game);
      expect(findActiveGameByUserId(host.profileId)).toBe(room.game);
    } finally {
      cleanupRoom(room);
    }
  }, 25_000);

  it('(d) người duy nhất disconnect và KHÔNG quay lại: hết ân hạn 15s → phòng tự huỷ, không lưu trận', async () => {
    const room = await setupRunningRoom(['acc-ad-d-host']);
    const host = room.members[0];
    const connectCallsBefore = poolConnectCalls;
    try {
      host.socket.disconnect();
      const idx = openSockets.indexOf(host.socket);
      if (idx >= 0) openSockets.splice(idx, 1);

      await sleep(1_000); // trong ân hạn: phòng vẫn sống
      expect(room.game.ended).toBe(false);
      expect(getRoom(room.roomCode)).toBeDefined();

      await sleep(17_000); // qua mốc ân hạn 15s + dư địa xử lý
      expect(room.game.ended).toBe(true);
      expect(getRoom(room.roomCode)).toBeUndefined();
      expect(getGameByMatchId(room.matchId)).toBeUndefined();
      expect(findActiveGameByUserId(host.profileId)).toBeUndefined();
      expectNoMatchSaved(connectCallsBefore);
    } finally {
      cleanupRoom(room);
    }
  }, 60_000);
});
