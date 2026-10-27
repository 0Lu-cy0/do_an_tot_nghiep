/**
 * Test hồi quy tầng socket cho VIỆC 4 (gói vá Nối Từ 27/10) — BUG:
 * người chơi phòng riêng ĐÃ BỊ LOẠI bấm "Về sảnh ngay" ('room:leave'),
 * về sảnh, chuyển tab khác rồi quay lại tab Nối Từ (FE mount lại →
 * socket mới → 'user:register') thì bị server phát 'match:state' kéo
 * TRỞ LẠI trận cũ (bot còn chơi) dù đã rời chủ động.
 *
 * Gốc rễ: performRoomLeave (game/index.ts) ở nhánh ván đang chạy gọi
 * thẳng eliminatePlayer — hàm này KHÔNG đặt cờ hasLeft và trả false
 * ngay với người đã bị loại sẵn, nên lần rời của họ không được ghi
 * nhận; findActiveGameByUserId (room.ts) chỉ loại trừ hasLeft=true
 * nên resync vẫn thấy họ trong trận. Vá: performRoomLeave đi qua
 * leaveMatch (đường rời chủ động duy nhất — đặt hasLeft trước, người
 * đã bị loại chỉ đánh dấu, không phát loại lần hai).
 *
 * Kịch bản (phòng riêng có ván đang chạy, 2 người thật + bot lấp đầy):
 * (a) người ĐÃ BỊ LOẠI emit 'room:leave' → register lại bằng socket
 *     mới cùng user → KHÔNG nhận 'match:state'/'room:state' nào của
 *     trận cũ; findActiveGameByUserId(leaver) = undefined trong khi
 *     người ở lại vẫn tra được ván (ván chưa kết thúc).
 * (b) người ĐANG CHƠI (chưa bị loại) emit 'room:leave' → cùng khẳng
 *     định như (a), và người còn lại vẫn nhận 'player:left'
 *     reason 'leave', ván tiếp tục (ended = false).
 * (c) cùng ca (a) nhưng rời qua 'match:leave' { matchId } — handler
 *     này uỷ quyền sang performRoomLeave cho ván có roomCode nên
 *     phải sạch cùng một cách.
 *
 * Điều kiện "đã bị loại" ở (a)/(c) được dựng bằng eliminatePlayer
 * THẬT của engine (callbacks no-op, loại người KHÔNG giữ lượt để
 * lượt hiện tại không đổi chủ) — tầng được kiểm chứng ở đây là
 * handler socket 'room:leave'/'match:leave' + resync register, còn
 * eliminatePlayer/leaveMatch ở tầng engine đã có game-events.test.ts.
 */
import { describe, it, expect, vi, beforeAll, afterAll, afterEach } from 'vitest';
import http from 'http';
import type { AddressInfo } from 'net';
import { io as ioClient, type Socket as ClientSocket } from 'socket.io-client';
import { attachWordChainGame } from '../../game/index';
import { stopQueueChecker } from '../../game/matchmaking';
import { getRoom, findActiveGameByUserId, removeRoom } from '../../game/room';
import { eliminatePlayer, abortGame, type GameCallbacks, type GameState } from '../../game/game';
import { signToken } from '../../auth/jwt';

// ─── DB giả (mẫu game-room-leave-b.test.ts) ─────────────────

const profilesByAccount = new Map<string, { profileId: string; rp: number }>();

vi.mock('../../db', () => ({
  pool: {
    query: vi.fn(async (sql: string, params: any[] = []) => {
      if (sql.includes('SELECT id FROM profiles WHERE account_id')) {
        const p = profilesByAccount.get(params[0]);
        return { rows: p ? [{ id: p.profileId }] : [] };
      }
      return { rows: [] };
    }),
    connect: vi.fn(async () => ({
      query: vi.fn(async () => ({ rows: [] })),
      release: vi.fn(),
    })),
  },
}));

vi.mock('../../auth/tokenVersion', () => ({
  getTokenVersion: vi.fn(async () => 0),
}));

// ─── Harness socket ─────────────────────────────────────────

let httpServer: http.Server;
let port = 0;
const openSockets: ClientSocket[] = [];

const noopCallbacks: GameCallbacks = {
  onTurnStart: () => {},
  onWordAccepted: () => {},
  onLifeLost: () => {},
  onPlayerEliminated: () => {},
  onHintReveal: () => {},
  onGameEnd: () => {},
};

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

// ─── Dựng phòng riêng ĐANG CHẠY ─────────────────────────────

interface RunningRoom {
  roomCode: string;
  matchId: string;
  game: GameState;
  host: { account: string; profileId: string; socket: ClientSocket };
  guest: { account: string; profileId: string; socket: ClientSocket };
}

async function setupRunningRoom(hostAccount: string, guestAccount: string): Promise<RunningRoom> {
  const hostProfile = addAccount(hostAccount);
  const guestProfile = addAccount(guestAccount);

  const sHost = await connectClient(hostAccount);
  register(sHost, 'Chủ Phòng 4');
  const createdPromise = waitEvent<any>(sHost, 'room:created');
  sHost.emit('room:create', { userId: hostProfile.profileId });
  const created = await createdPromise;
  const roomCode = created.roomCode as string;

  const sGuest = await connectClient(guestAccount);
  register(sGuest, 'Khách Phòng 4');
  const statePromise = waitEvent<any>(sGuest, 'room:state', 6_000, (s) => s.roomCode === roomCode);
  sGuest.emit('room:join', { userId: guestProfile.profileId, roomCode });
  await statePromise;

  const hostStartPromise = waitEvent<any>(sHost, 'match:start', 6_000, (d) => d.mode === 'custom_room');
  const guestStartPromise = waitEvent<any>(sGuest, 'match:start', 6_000, (d) => d.mode === 'custom_room');
  sHost.emit('room:start', { roomCode });
  const start = await guestStartPromise;
  await hostStartPromise;
  await sleep(100); // startGame đã chạy đồng bộ sau match:start — lượt đầu đã chốt

  const game = getRoom(roomCode)!.game;
  expect(game.started).toBe(true);
  expect(game.ended).toBe(false);
  expect(game.players.filter(p => !p.isBot)).toHaveLength(2);

  return {
    roomCode,
    matchId: start.matchId as string,
    game,
    host: { account: hostAccount, profileId: hostProfile.profileId, socket: sHost },
    guest: { account: guestAccount, profileId: guestProfile.profileId, socket: sGuest },
  };
}

/**
 * Chọn (đồng bộ, không await xen giữa để timer lượt không kịp cháy)
 * một người thật KHÔNG giữ lượt hiện tại làm người rời, người thật
 * còn lại làm người ở lại — loại người không giữ lượt không đổi chủ
 * lượt, ván tiếp tục nguyên vẹn cho các khẳng định phía sau.
 */
function pickLeaverAndStayer(room: RunningRoom) {
  const game = room.game;
  const humans = [room.host, room.guest];
  const leaver = humans.find(h => h.profileId !== game.currentPlayerId) ?? room.guest;
  const stayer = humans.find(h => h.profileId !== leaver.profileId)!;
  return { leaver, stayer };
}

function socketOf(room: RunningRoom, profileId: string): ClientSocket {
  return profileId === room.host.profileId ? room.host.socket : room.guest.socket;
}

/**
 * Mô phỏng FE quay lại tab Nối Từ: socket cũ ngắt hẳn (unmount),
 * socket MỚI cùng tài khoản nối + 'user:register' — khẳng định KHÔNG
 * có 'match:state'/'room:state' nào của trận cũ được phát cho socket
 * mới, và server không còn tra thấy ván cho người đã rời trong khi
 * vẫn tra thấy cho người ở lại.
 */
async function expectNoResyncAfterReregister(
  room: RunningRoom,
  leaver: { account: string; profileId: string },
  stayerProfileId: string,
): Promise<void> {
  const oldSocket = socketOf(room, leaver.profileId);
  oldSocket.disconnect();
  // Gỡ khỏi danh sách dọn dẹp để afterEach không disconnect lại.
  const idx = openSockets.indexOf(oldSocket);
  if (idx >= 0) openSockets.splice(idx, 1);
  await sleep(100);

  const sNew = await connectClient(leaver.account);
  const matchStatesPromise = collectEvents<any>(sNew, 'match:state', 900);
  const roomStatesPromise = collectEvents<any>(sNew, 'room:state', 900);
  register(sNew, 'Người Quay Lại');

  expect(await matchStatesPromise).toHaveLength(0);
  expect(await roomStatesPromise).toHaveLength(0);
  expect(findActiveGameByUserId(leaver.profileId)).toBeUndefined();
  expect(findActiveGameByUserId(stayerProfileId)).toBe(room.game);
  expect(room.game.ended).toBe(false);
}

function cleanupRoom(room: RunningRoom): void {
  abortGame(room.game); // dọn timer lượt/bot của ván còn đang chạy
  removeRoom(room.roomCode);
}

// ─── Kịch bản hồi quy ───────────────────────────────────────

describe('Việc 4 — rời phòng riêng giữa ván rồi quay lại không bị kéo vào trận cũ', () => {
  it('(a) người ĐÃ BỊ LOẠI emit room:leave → hasLeft được ghi, register lại không nhận match:state của trận cũ', async () => {
    const room = await setupRunningRoom('acc-v4a-host', 'acc-v4a-guest');
    try {
      const { leaver, stayer } = pickLeaverAndStayer(room);
      const sLeaver = socketOf(room, leaver.profileId);
      const sStayer = socketOf(room, stayer.profileId);
      const leaverPlayer = room.game.players.find(p => p.id === leaver.profileId)!;

      // Tiền điều kiện ca của user: đã bị loại sẵn (bằng eliminatePlayer
      // thật), CHƯA rời chủ động — resync lúc này vẫn thấy ván (khán giả).
      expect(eliminatePlayer(room.game, leaver.profileId, noopCallbacks)).toBe(true);
      expect(leaverPlayer.eliminated).toBe(true);
      expect(leaverPlayer.hasLeft).toBe(false);
      expect(findActiveGameByUserId(leaver.profileId)).toBe(room.game);

      const leftAckPromise = waitEvent<any>(sLeaver, 'room:left', 6_000, (d) => d.roomCode === room.roomCode);
      const stayerLeftPromise = waitEvent<any>(sStayer, 'player:left', 6_000,
        (d) => d.userId === leaver.profileId && d.reason === 'leave');
      const stayerEliminatedPromise = collectEvents<any>(sStayer, 'player:eliminated', 900);

      sLeaver.emit('room:leave', { roomCode: room.roomCode });

      await leftAckPromise;
      const stayerLeft = await stayerLeftPromise;
      expect(stayerLeft.matchId).toBe(room.matchId);

      // Cốt lõi của vá: lần rời này PHẢI được ghi nhận bằng hasLeft dù
      // người chơi đã bị loại sẵn — và không phát loại lần hai.
      expect(leaverPlayer.hasLeft).toBe(true);
      expect(leaverPlayer.eliminated).toBe(true);
      expect((await stayerEliminatedPromise).filter((d: any) => d.userId === leaver.profileId)).toHaveLength(0);
      expect(findActiveGameByUserId(leaver.profileId)).toBeUndefined();

      await expectNoResyncAfterReregister(room, leaver, stayer.profileId);
    } finally {
      cleanupRoom(room);
    }
  }, 25_000);

  it('(b) người ĐANG CHƠI emit room:leave → bị loại + hasLeft, người còn lại nhận player:left, ván tiếp tục, register lại không bị kéo về', async () => {
    const room = await setupRunningRoom('acc-v4b-host', 'acc-v4b-guest');
    try {
      const { leaver, stayer } = pickLeaverAndStayer(room);
      const sLeaver = socketOf(room, leaver.profileId);
      const sStayer = socketOf(room, stayer.profileId);
      const leaverPlayer = room.game.players.find(p => p.id === leaver.profileId)!;
      expect(leaverPlayer.eliminated).toBe(false);
      expect(leaverPlayer.hasLeft).toBe(false);

      const leftAckPromise = waitEvent<any>(sLeaver, 'room:left', 6_000, (d) => d.roomCode === room.roomCode);
      const stayerLeftPromise = waitEvent<any>(sStayer, 'player:left', 6_000,
        (d) => d.userId === leaver.profileId && d.reason === 'leave');

      sLeaver.emit('room:leave', { roomCode: room.roomCode });

      await leftAckPromise;
      const stayerLeft = await stayerLeftPromise;
      expect(stayerLeft.matchId).toBe(room.matchId);

      // Rời chủ động khi đang chơi: loại ngay + hasLeft; ván KHÔNG kết
      // thúc (còn người thật + bot đang chơi).
      expect(leaverPlayer.hasLeft).toBe(true);
      expect(leaverPlayer.eliminated).toBe(true);
      expect(room.game.ended).toBe(false);
      expect(findActiveGameByUserId(leaver.profileId)).toBeUndefined();
      expect(findActiveGameByUserId(stayer.profileId)).toBe(room.game);

      await expectNoResyncAfterReregister(room, leaver, stayer.profileId);
    } finally {
      cleanupRoom(room);
    }
  }, 25_000);

  it('(c) người ĐÃ BỊ LOẠI rời qua match:leave (uỷ quyền performRoomLeave) → cùng kết quả như room:leave', async () => {
    const room = await setupRunningRoom('acc-v4c-host', 'acc-v4c-guest');
    try {
      const { leaver, stayer } = pickLeaverAndStayer(room);
      const sLeaver = socketOf(room, leaver.profileId);
      const sStayer = socketOf(room, stayer.profileId);
      const leaverPlayer = room.game.players.find(p => p.id === leaver.profileId)!;

      expect(eliminatePlayer(room.game, leaver.profileId, noopCallbacks)).toBe(true);
      expect(leaverPlayer.eliminated).toBe(true);
      expect(leaverPlayer.hasLeft).toBe(false);

      const stayerLeftPromise = waitEvent<any>(sStayer, 'player:left', 6_000,
        (d) => d.userId === leaver.profileId && d.reason === 'leave');

      sLeaver.emit('match:leave', { matchId: room.matchId });

      const stayerLeft = await stayerLeftPromise;
      expect(stayerLeft.matchId).toBe(room.matchId);
      expect(leaverPlayer.hasLeft).toBe(true);
      expect(findActiveGameByUserId(leaver.profileId)).toBeUndefined();

      await expectNoResyncAfterReregister(room, leaver, stayer.profileId);
    } finally {
      cleanupRoom(room);
    }
  }, 25_000);
});
