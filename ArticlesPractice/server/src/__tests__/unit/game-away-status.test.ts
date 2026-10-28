/**
 * Test tầng socket cho trạng thái "Đang bận" (away) của game Nối Từ.
 *
 * Hợp đồng đã chốt:
 * - Client → server: 'player:away' { matchId, away }.
 * - Server → cả phòng trận (kênh `match:${matchId}`, GỒM cả người
 *   gửi): 'player:away' { matchId, userId, away }.
 * - Snapshot 'match:state' (resync sau user:register): mỗi phần tử
 *   players có thêm trường away: boolean.
 * - Trạng thái này THUẦN HIỂN THỊ: engine/luật/timer không đọc nó —
 *   đồng hồ vẫn chạy, hết giờ vẫn trừ mạng như thường khi đang away.
 *
 * Kịch bản (phòng riêng 2 người thật, phòng lấp bot tới 5):
 * (a) A báo away:true → B nhận 'player:away' { userId: A, away: true };
 *     A cũng nhận bản echo của chính mình.
 * (b) A báo lại away:true → B KHÔNG nhận thêm bản nào (khử trùng lặp
 *     phía server).
 * (c) A báo away:false → B nhận { away: false }.
 * (d) Snapshot: B đang away:true; A (đã đặt away:true) ngắt kết nối
 *     rồi nối lại + user:register → 'match:state' cho thấy player của
 *     B away === true và player của chính A away === false (disconnect
 *     phải xoá cờ của A).
 * (e) LUẬT KHÔNG ĐỔI: phòng riêng nhịp 'fast' (10s/lượt) — người thật
 *     đang giữ lượt báo away:true rồi KHÔNG nộp từ → cả phòng vẫn nhận
 *     'life:lost' { userId: người đó, reason: 'timeout' } và lượt
 *     chuyển sang người khác.
 * (f) 'player:away' với matchId không tồn tại → không crash, B không
 *     nhận gì, và đường báo away hợp lệ sau đó vẫn hoạt động.
 *
 * Harness socket thật bám mẫu game-room-leave-resync.test.ts.
 */
import { describe, it, expect, vi, beforeAll, afterAll, afterEach } from 'vitest';
import http from 'http';
import type { AddressInfo } from 'net';
import { io as ioClient, type Socket as ClientSocket } from 'socket.io-client';
import { attachWordChainGame } from '../../game/index';
import { stopQueueChecker } from '../../game/matchmaking';
import { getRoom, removeRoom } from '../../game/room';
import { abortGame, type GameState } from '../../game/game';
import { signToken } from '../../auth/jwt';

// ─── DB giả (mẫu game-room-leave-resync.test.ts) ────────────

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

async function setupRunningRoom(
  hostAccount: string,
  guestAccount: string,
  opts?: { turnPace?: string },
): Promise<RunningRoom> {
  const hostProfile = addAccount(hostAccount);
  const guestProfile = addAccount(guestAccount);

  const sHost = await connectClient(hostAccount);
  register(sHost, 'Chủ Phòng Away');
  const createdPromise = waitEvent<any>(sHost, 'room:created');
  sHost.emit('room:create', {
    userId: hostProfile.profileId,
    ...(opts?.turnPace ? { turnPace: opts.turnPace } : {}),
  });
  const created = await createdPromise;
  const roomCode = created.roomCode as string;

  const sGuest = await connectClient(guestAccount);
  register(sGuest, 'Khách Phòng Away');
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
  expect(game.players).toHaveLength(5); // phòng lấp bot tới 5
  // Tiền điều kiện: mọi người chơi khởi tạo away === false.
  expect(game.players.every(p => p.away === false)).toBe(true);

  return {
    roomCode,
    matchId: start.matchId as string,
    game,
    host: { account: hostAccount, profileId: hostProfile.profileId, socket: sHost },
    guest: { account: guestAccount, profileId: guestProfile.profileId, socket: sGuest },
  };
}

function cleanupRoom(room: RunningRoom): void {
  abortGame(room.game); // dọn timer lượt/bot của ván còn đang chạy
  removeRoom(room.roomCode);
}

// ─── Kịch bản ───────────────────────────────────────────────

describe('Trạng thái "Đang bận" (player:away) — tầng socket', () => {
  it('(a)+(b)+(c) báo away phát cho cả phòng gồm người gửi, khử trùng lặp, tắt cờ báo lại', async () => {
    const room = await setupRunningRoom('acc-away-abc-host', 'acc-away-abc-guest');
    try {
      const a = room.host;
      const b = room.guest;

      // (a) A báo away:true → B nhận, A nhận echo của chính mình.
      const bAwayPromise = waitEvent<any>(b.socket, 'player:away', 6_000,
        (d) => d.userId === a.profileId);
      const aEchoPromise = waitEvent<any>(a.socket, 'player:away', 6_000,
        (d) => d.userId === a.profileId);
      a.socket.emit('player:away', { matchId: room.matchId, away: true });

      const bAway = await bAwayPromise;
      expect(bAway).toEqual({ matchId: room.matchId, userId: a.profileId, away: true });
      const aEcho = await aEchoPromise;
      expect(aEcho).toEqual({ matchId: room.matchId, userId: a.profileId, away: true });
      expect(room.game.players.find(p => p.id === a.profileId)!.away).toBe(true);

      // (b) A báo lại away:true lần nữa → B KHÔNG nhận thêm bản nào.
      const dupPromise = collectEvents<any>(b.socket, 'player:away', 800);
      a.socket.emit('player:away', { matchId: room.matchId, away: true });
      expect(await dupPromise).toHaveLength(0);
      expect(room.game.players.find(p => p.id === a.profileId)!.away).toBe(true);

      // (c) A báo away:false → B nhận { away: false }.
      const bBackPromise = waitEvent<any>(b.socket, 'player:away', 6_000,
        (d) => d.userId === a.profileId);
      a.socket.emit('player:away', { matchId: room.matchId, away: false });
      const bBack = await bBackPromise;
      expect(bBack).toEqual({ matchId: room.matchId, userId: a.profileId, away: false });
      expect(room.game.players.find(p => p.id === a.profileId)!.away).toBe(false);
    } finally {
      cleanupRoom(room);
    }
  }, 25_000);

  it('(d) match:state khi reconnect mang away của cả phòng; disconnect xoá cờ của người ngắt', async () => {
    const room = await setupRunningRoom('acc-away-d-host', 'acc-away-d-guest');
    try {
      const a = room.host;
      const b = room.guest;

      // B đặt away:true (A chứng kiến sự kiện để chắc server đã ghi).
      const aSeesBPromise = waitEvent<any>(a.socket, 'player:away', 6_000,
        (d) => d.userId === b.profileId);
      b.socket.emit('player:away', { matchId: room.matchId, away: true });
      await aSeesBPromise;

      // A cũng đặt away:true TRƯỚC khi ngắt kết nối.
      const bSeesAPromise = waitEvent<any>(b.socket, 'player:away', 6_000,
        (d) => d.userId === a.profileId);
      a.socket.emit('player:away', { matchId: room.matchId, away: true });
      await bSeesAPromise;
      expect(room.game.players.find(p => p.id === a.profileId)!.away).toBe(true);
      expect(room.game.players.find(p => p.id === b.profileId)!.away).toBe(true);

      // A ngắt kết nối hẳn → disconnect phía server phải xoá cờ của A
      // (cờ của B giữ nguyên).
      a.socket.disconnect();
      const idx = openSockets.indexOf(a.socket);
      if (idx >= 0) openSockets.splice(idx, 1);
      await sleep(600);
      expect(room.game.players.find(p => p.id === a.profileId)!.away).toBe(false);
      expect(room.game.players.find(p => p.id === b.profileId)!.away).toBe(true);

      // A nối lại bằng socket mới + user:register → nhận 'match:state'
      // với B away === true và chính A away === false.
      const sNew = await connectClient(a.account);
      const statePromise = waitEvent<any>(sNew, 'match:state', 6_000,
        (d) => d.matchId === room.matchId);
      register(sNew, 'Chủ Phòng Away');
      const state = await statePromise;

      const stateB = state.players.find((p: any) => p.id === b.profileId);
      const stateA = state.players.find((p: any) => p.id === a.profileId);
      expect(stateB).toBeDefined();
      expect(stateB.away).toBe(true);
      expect(stateA).toBeDefined();
      expect(stateA.away).toBe(false);
      // Mọi phần tử players đều mang trường away dạng boolean.
      expect(state.players.every((p: any) => typeof p.away === 'boolean')).toBe(true);
    } finally {
      cleanupRoom(room);
    }
  }, 25_000);

  it('(e) LUẬT KHÔNG ĐỔI: người giữ lượt đang away vẫn bị trừ mạng timeout và lượt chuyển đi', async () => {
    const room = await setupRunningRoom('acc-away-e-host', 'acc-away-e-guest', { turnPace: 'fast' });
    try {
      // Nhịp 'fast' đã chốt vào ván: 10s/lượt (turnTimeMs là nguồn sự thật).
      expect(room.game.turnPace).toBe('fast');
      expect(room.game.turnTimeMs).toBe(10_000);

      const humans = [room.host, room.guest];
      const humanIds = humans.map(h => h.profileId);

      // Xác định người giữ lượt hiện tại là NGƯỜI THẬT: nếu lượt hiện
      // tại là của bot thì chờ 'turn:start' của một người thật (bot nộp
      // từ nhanh nên lượt luân chuyển tới người thật trong ít giây).
      let holderId: string;
      if (room.game.currentPlayerId && humanIds.includes(room.game.currentPlayerId)) {
        holderId = room.game.currentPlayerId;
      } else {
        const turn = await waitEvent<any>(room.host.socket, 'turn:start', 20_000,
          (d) => humanIds.includes(d.userId));
        holderId = turn.userId as string;
      }
      const holder = humans.find(h => h.profileId === holderId)!;
      const observer = humans.find(h => h.profileId !== holderId)!;

      // Người giữ lượt báo away:true (người còn lại chứng kiến để chắc
      // server đã ghi cờ) rồi KHÔNG nộp từ nào.
      const awayPromise = waitEvent<any>(observer.socket, 'player:away', 6_000,
        (d) => d.userId === holderId && d.away === true);
      holder.socket.emit('player:away', { matchId: room.matchId, away: true });
      await awayPromise;
      expect(room.game.players.find(p => p.id === holderId)!.away).toBe(true);

      // Đồng hồ vẫn chạy bất chấp away: sau deadline + ân hạn
      // TIMEOUT_GRACE_MS (1500ms), cả phòng vẫn nhận 'life:lost'
      // reason 'timeout' của người giữ lượt và lượt chuyển sang
      // người khác ('turn:start' với userId khác).
      const lifeLostPromise = waitEvent<any>(observer.socket, 'life:lost', 25_000,
        (d) => d.userId === holderId && d.reason === 'timeout');
      const nextTurnPromise = waitEvent<any>(observer.socket, 'turn:start', 25_000,
        (d) => d.userId !== holderId);
      const lifeLost = await lifeLostPromise;
      expect(lifeLost.matchId).toBe(room.matchId);
      const nextTurn = await nextTurnPromise;
      expect(nextTurn.userId).not.toBe(holderId);
    } finally {
      cleanupRoom(room);
    }
  }, 45_000);

  it('(f) player:away với matchId không tồn tại → không crash, không ai nhận gì, đường hợp lệ vẫn chạy', async () => {
    const room = await setupRunningRoom('acc-away-f-host', 'acc-away-f-guest');
    try {
      const a = room.host;
      const b = room.guest;

      const bEventsPromise = collectEvents<any>(b.socket, 'player:away', 800);
      const aEventsPromise = collectEvents<any>(a.socket, 'player:away', 800);
      a.socket.emit('player:away', { matchId: 'match-khong-ton-tai-away', away: true });
      expect(await bEventsPromise).toHaveLength(0);
      expect(await aEventsPromise).toHaveLength(0);
      expect(room.game.players.every(p => p.away === false)).toBe(true);

      // Không crash: ngay sau đó một báo away hợp lệ vẫn tới được B.
      const bAwayPromise = waitEvent<any>(b.socket, 'player:away', 6_000,
        (d) => d.userId === a.profileId);
      a.socket.emit('player:away', { matchId: room.matchId, away: true });
      const bAway = await bAwayPromise;
      expect(bAway).toEqual({ matchId: room.matchId, userId: a.profileId, away: true });
    } finally {
      cleanupRoom(room);
    }
  }, 25_000);
});
