/**
 * Test tích hợp tầng socket cho ĐỢT B (rõ ràng trong game) — chạy
 * attachWordChainGame THẬT trên HTTP server tạm + socket.io-client THẬT,
 * chỉ mock DB (pool) và getTokenVersion, theo đúng mẫu harness của
 * game-socket-fixes.test.ts. Các mục được kiểm chứng:
 * - B-11: chủ phòng rời phòng chờ khi còn người → MỘT lần 'room:leave'
 *   là thoát hẳn: người rời nhận xác nhận 'room:left' và KHÔNG bị
 *   'room:state' sau-rời kéo lại (bản cũ phát 'room:state' tới cả
 *   người rời vì handler phát sóng trước socket.leave); người còn lại
 *   nhận 'room:state' đã trừ người rời + host mới.
 * - B-12: lần rời đó của host phát thêm 'room:host_transferred'
 *   { roomCode, previousHostId, newHostId } cho người còn lại; thành
 *   viên thường rời thì KHÔNG có sự kiện này.
 * - B-16: 'room:join' phân biệt mã lỗi — mã không tồn tại/đã đóng →
 *   ROOM_NOT_FOUND kèm thông báo nói đúng cả hai khả năng; phòng đủ
 *   5 người → ROOM_FULL.
 */
import { describe, it, expect, vi, beforeAll, afterAll, afterEach } from 'vitest';
import http from 'http';
import type { AddressInfo } from 'net';
import { io as ioClient, type Socket as ClientSocket } from 'socket.io-client';
import { attachWordChainGame } from '../../game/index';
import { stopQueueChecker } from '../../game/matchmaking';
import { getRoom, createRoom, removeRoom, joinRoom, startRoom } from '../../game/room';
import { startGame, abortGame, type GameCallbacks } from '../../game/game';
import { signToken } from '../../auth/jwt';

// ─── DB giả (chỉ cần resolve profile từ account) ────────────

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

/** Tạo phòng qua socket thật và cho khách vào — trả roomCode. */
async function setupRoom(hostAccount: string, guestAccount: string): Promise<{ roomCode: string; hostId: string; guestId: string; sHost: ClientSocket; sGuest: ClientSocket }> {
  const host = addAccount(hostAccount);
  const guest = addAccount(guestAccount);

  const sHost = await connectClient(hostAccount);
  register(sHost, 'Chủ Phòng B');
  const createdPromise = waitEvent<any>(sHost, 'room:created');
  sHost.emit('room:create', { userId: host.profileId });
  const created = await createdPromise;
  const roomCode = created.roomCode as string;

  const sGuest = await connectClient(guestAccount);
  register(sGuest, 'Khách Phòng B');
  const statePromise = waitEvent<any>(sGuest, 'room:state', 6_000, (s) => s.roomCode === roomCode);
  sGuest.emit('room:join', { userId: guest.profileId, roomCode });
  const state = await statePromise;
  expect(state.players).toHaveLength(2);
  expect(state.hostId).toBe(host.profileId);

  return { roomCode, hostId: host.profileId, guestId: guest.profileId, sHost, sGuest };
}

// ─── B-11 + B-12 ────────────────────────────────────────────

describe('Đợt B — B-11/B-12: chủ phòng rời phòng chờ khi còn người', () => {
  it('một lần room:leave: host nhận room:left, không bị room:state kéo lại; khách nhận room:state mới + room:host_transferred', async () => {
    const { roomCode, hostId, guestId, sHost, sGuest } = await setupRoom('acc-b-host', 'acc-b-guest');
    await sleep(150); // xả hết sự kiện của bước dựng phòng

    const hostLeftPromise = waitEvent<any>(sHost, 'room:left', 6_000, (d) => d.roomCode === roomCode);
    const hostStatesPromise = collectEvents<any>(sHost, 'room:state', 1_000);
    const guestStatePromise = waitEvent<any>(sGuest, 'room:state', 6_000,
      (s) => s.roomCode === roomCode && s.players.length === 1);
    const transferredPromise = waitEvent<any>(sGuest, 'room:host_transferred', 6_000,
      (d) => d.roomCode === roomCode);

    sHost.emit('room:leave', { roomCode });

    // Người rời: xác nhận rời phòng riêng cho chính họ.
    const left = await hostLeftPromise;
    expect(left.roomCode).toBe(roomCode);

    // Người còn lại: state mới — chỉ còn khách, host đã chuyển.
    const guestState = await guestStatePromise;
    expect(guestState.hostId).toBe(guestId);
    expect(guestState.players.map((p: any) => p.id)).toEqual([guestId]);

    // B-12: sự kiện chuyển chủ tường minh.
    const transferred = await transferredPromise;
    expect(transferred).toEqual({ roomCode, previousHostId: hostId, newHostId: guestId });

    // B-11 gốc lỗi: người rời KHÔNG nhận room:state nào sau khi rời
    // (chính sự kiện này kéo client về màn phòng chờ ở bản cũ).
    expect(await hostStatesPromise).toHaveLength(0);

    // Trạng thái server sau ĐÚNG một lần rời: phòng còn 1 người, host mới.
    const room = getRoom(roomCode);
    expect(room?.hostId).toBe(guestId);
    expect(room?.game.players.map(p => p.id)).toEqual([guestId]);
  }, 25_000);

  it('thành viên thường rời: host nhận room:state (host không đổi), KHÔNG có room:host_transferred', async () => {
    const { roomCode, hostId, guestId, sHost, sGuest } = await setupRoom('acc-b2-host', 'acc-b2-guest');
    await sleep(150);

    const guestLeftPromise = waitEvent<any>(sGuest, 'room:left', 6_000, (d) => d.roomCode === roomCode);
    const hostStatePromise = waitEvent<any>(sHost, 'room:state', 6_000,
      (s) => s.roomCode === roomCode && s.players.length === 1);
    const hostTransferredPromise = collectEvents<any>(sHost, 'room:host_transferred', 1_000);

    sGuest.emit('room:leave', { roomCode });

    await guestLeftPromise;
    const hostState = await hostStatePromise;
    expect(hostState.hostId).toBe(hostId);
    expect(hostState.players.map((p: any) => p.id)).toEqual([hostId]);
    expect(await hostTransferredPromise).toHaveLength(0);
    expect(getRoom(roomCode)?.game.players.map(p => p.id)).toEqual([hostId]);
    expect(guestId).not.toBe(hostId);
  }, 25_000);
});

// ─── B-16 ───────────────────────────────────────────────────

describe('Đợt B — B-16: mã lỗi room:join', () => {
  it('mã không tồn tại → ROOM_NOT_FOUND với thông báo nói cả khả năng đã đóng; phòng đầy → ROOM_FULL', async () => {
    const sixth = addAccount('acc-b16-sixth');
    const sSixth = await connectClient('acc-b16-sixth');
    register(sSixth, 'Người Thứ Sáu');

    // Mã chưa từng tồn tại: ROOM_NOT_FOUND (gộp ca đã đóng — server
    // không có tombstone để phân biệt, thông báo phải nói đúng).
    const notFoundPromise = waitEvent<any>(sSixth, 'error', 6_000, (e) => e.code === 'ROOM_NOT_FOUND');
    sSixth.emit('room:join', { userId: sixth.profileId, roomCode: 'ZZZZZZ' });
    const notFound = await notFoundPromise;
    expect(notFound.message).toContain('đã đóng');

    // Phòng đầy: tạo phòng ở tầng room (5 người) rồi join qua socket.
    const full = createRoom('b16-host', 'Host', '😀', 'sock-b16-0');
    joinRoom(full.code, 'b16-m1', 'M1', '😀', 'sock-b16-1');
    joinRoom(full.code, 'b16-m2', 'M2', '😀', 'sock-b16-2');
    joinRoom(full.code, 'b16-m3', 'M3', '😀', 'sock-b16-3');
    joinRoom(full.code, 'b16-m4', 'M4', '😀', 'sock-b16-4');

    const fullPromise = waitEvent<any>(sSixth, 'error', 6_000, (e) => e.code === 'ROOM_FULL');
    sSixth.emit('room:join', { userId: sixth.profileId, roomCode: full.code });
    const fullErr = await fullPromise;
    expect(fullErr.code).toBe('ROOM_FULL');

    removeRoom(full.code); // dọn phòng đầy khỏi store
  }, 25_000);

  it('tầng room: phòng đã bắt đầu → ROOM_IN_PROGRESS (mã riêng, khác NOT_FOUND/FULL)', () => {
    const room = createRoom('b16b-host', 'Host', '😀', 'sock-b16b-0');
    const started = startRoom(room.code, 'b16b-host');
    expect(started.error).toBeUndefined();
    // startRoom chỉ chuẩn bị (lấp bot + đăng ký) — cờ started do
    // startGame đặt, đúng luồng index.ts gọi khi host bấm bắt đầu.
    const noopCallbacks: GameCallbacks = {
      onTurnStart: () => {},
      onWordAccepted: () => {},
      onLifeLost: () => {},
      onPlayerEliminated: () => {},
      onHintReveal: () => {},
      onGameEnd: () => {},
    };
    startGame(started.game!, noopCallbacks);
    expect(joinRoom(room.code, 'b16b-late', 'Late', '😀', 'sock-b16b-1').error).toBe('ROOM_IN_PROGRESS');
    abortGame(started.game!); // dọn timer lượt/bot của ván vừa mở
    removeRoom(room.code);
  });
});
