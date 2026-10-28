/**
 * Test tích hợp tầng socket cho đợt áp khuyến nghị — MỤC 2 (nhịp phòng
 * riêng) + MỤC 4 (hồ sơ bot công khai), theo khuôn
 * game-graded-room-socket.test.ts (attachWordChainGame THẬT +
 * socket.io-client THẬT, DB giả):
 * - 'room:create' kèm turnPace 'relaxed' + botHunter true →
 *   'room:created' và 'room:state' (cho người vào sau) đều mang
 *   turnPace/botHunterEnabled đã chốt; người thật botProfile null.
 * - turnPace sai ('turbo') hoặc vắng mặt → chuẩn hoá 'standard'.
 * - 'room:start' → 'match:start' mang turnPace + botProfile của bot
 *   lấp chỗ ('hunter' khi bật cờ, 'balanced' mặc định); 'turn:start'
 *   mang turnDurationMs đúng theo nhịp đã chốt (server là nguồn sự
 *   thật): relaxed 30_000 ở payload phòng, fast 10_000 và mặc định
 *   standard 15_000 ở ván thật đã bắt đầu.
 */
import { describe, it, expect, vi, beforeAll, afterAll, afterEach } from 'vitest';
import http from 'http';
import type { AddressInfo } from 'net';
import { io as ioClient, type Socket as ClientSocket } from 'socket.io-client';
import { attachWordChainGame } from '../../game/index';
import { stopQueueChecker } from '../../game/matchmaking';
import {
  buildGradedPool,
  __setGradedPoolForTest,
  type CefrLevel,
} from '../../game/gradedPool';
import { signToken } from '../../auth/jwt';

// ─── DB giả (mẫu game-graded-room-socket.test.ts) ───────────

interface TestProfile { profileId: string; rp: number }

const profilesByAccount = new Map<string, TestProfile>();

function profileById(profileId: string): TestProfile | undefined {
  for (const p of profilesByAccount.values()) if (p.profileId === profileId) return p;
  return undefined;
}

function routePoolQuery(sql: string, params: any[] = []): { rows: any[] } {
  if (sql.includes('SELECT id FROM profiles WHERE account_id')) {
    const p = profilesByAccount.get(params[0]);
    return { rows: p ? [{ id: p.profileId }] : [] };
  }
  if (sql.includes('SELECT id, rp FROM profiles WHERE id = ANY')) {
    const ids = params[0] as string[];
    return {
      rows: ids
        .map(id => profileById(id))
        .filter((p): p is TestProfile => !!p)
        .map(p => ({ id: p.profileId, rp: p.rp })),
    };
  }
  if (sql.includes('SELECT profile_id, word FROM user_vocabularies WHERE profile_id = ANY')) {
    return { rows: [] };
  }
  if (sql.includes('SELECT word FROM user_vocabularies WHERE profile_id')) {
    return { rows: [] };
  }
  return { rows: [] };
}

function routeClientQuery(sql: string, params: any[] = []): { rows: any[] } {
  if (sql.includes('SELECT id FROM profiles WHERE id = ANY')) {
    const ids = params[0] as string[];
    return { rows: ids.filter(id => profileById(id)).map(id => ({ id })) };
  }
  if (sql.includes('SELECT rp, wins, best_streak, total_words FROM profiles')) {
    const p = profileById(params[0]);
    return { rows: p ? [{ rp: p.rp, wins: 0, best_streak: 0, total_words: 0 }] : [] };
  }
  return { rows: [] };
}

vi.mock('../../db', () => ({
  pool: {
    query: vi.fn(async (sql: string, params?: any[]) => routePoolQuery(sql, params)),
    connect: vi.fn(async () => ({
      query: vi.fn(async (sql: string, params?: any[]) => routeClientQuery(sql, params)),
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

function addAccount(accountId: string, rp = 100): TestProfile {
  const profile: TestProfile = { profileId: `prof-${accountId}`, rp };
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

beforeAll(async () => {
  __setGradedPoolForTest(buildGradedPool(
    new Map<string, CefrLevel>([
      ['ab', 'A1'], ['ba', 'A1'], ['bc', 'A1'], ['ca', 'A1'],
      ['de', 'A1'], ['ef', 'A1'], ['fd', 'A1'],
    ]),
    new Map(),
    []
  ));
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
  __setGradedPoolForTest(null);
  await new Promise<void>((resolve) => httpServer.close(() => resolve()));
});

// ─── Mục 2 + 4 qua socket ───────────────────────────────────

describe('Mục 2+4 — nhịp phòng riêng + hồ sơ bot qua socket', () => {
  it("room:create turnPace 'relaxed' + botHunter → created/state mang cấu hình đã chốt, người thật botProfile null", async () => {
    const host = addAccount('acc-pace-host');
    const guest = addAccount('acc-pace-guest');

    const sHost = await connectClient('acc-pace-host');
    register(sHost, 'Chủ Nhịp Chậm');
    const createdPromise = waitEvent<any>(sHost, 'room:created');
    sHost.emit('room:create', { userId: host.profileId, turnPace: 'relaxed', botHunter: true });
    const created = await createdPromise;
    expect(created.turnPace).toBe('relaxed');
    expect(created.botHunterEnabled).toBe(true);
    expect(created.players[0].botProfile).toBeNull();

    const sGuest = await connectClient('acc-pace-guest');
    register(sGuest, 'Khách');
    const statePromise = waitEvent<any>(sGuest, 'room:state', 6_000,
      (d) => d.roomCode === created.roomCode && d.players.length === 2);
    sGuest.emit('room:join', { userId: guest.profileId, roomCode: created.roomCode });
    const state = await statePromise;
    expect(state.turnPace).toBe('relaxed');
    expect(state.botHunterEnabled).toBe(true);
    expect(state.players.every((p: any) => p.botProfile === null)).toBe(true);
  }, 25_000);

  it("turnPace sai ('turbo') hoặc vắng mặt → chuẩn hoá về 'standard', botHunter mặc định tắt", async () => {
    const a = addAccount('acc-pace-bogus');
    const sA = await connectClient('acc-pace-bogus');
    register(sA, 'Người Gửi Rác');
    const bogusPromise = waitEvent<any>(sA, 'room:created');
    sA.emit('room:create', { userId: a.profileId, turnPace: 'turbo' });
    const bogus = await bogusPromise;
    expect(bogus.turnPace).toBe('standard');
    expect(bogus.botHunterEnabled).toBe(false);

    const b = addAccount('acc-pace-absent');
    const sB = await connectClient('acc-pace-absent');
    register(sB, 'Người Không Gửi');
    const absentPromise = waitEvent<any>(sB, 'room:created');
    sB.emit('room:create', { userId: b.profileId });
    const absent = await absentPromise;
    expect(absent.turnPace).toBe('standard');
  }, 25_000);

  it("room:start với botHunter → match:start bot đều 'hunter' + turnPace 'fast'; turn:start turnDurationMs 10_000", async () => {
    const host = addAccount('acc-pace-hunter');
    const sHost = await connectClient('acc-pace-hunter');
    register(sHost, 'Chủ Săn');
    const createdPromise = waitEvent<any>(sHost, 'room:created');
    sHost.emit('room:create', { userId: host.profileId, turnPace: 'fast', botHunter: true });
    const created = await createdPromise;

    const startPromise = waitEvent<any>(sHost, 'match:start', 6_000,
      (d) => d.mode === 'custom_room');
    const turnPromise = waitEvent<any>(sHost, 'turn:start', 6_000,
      (d) => d.userId === host.profileId);
    sHost.emit('room:start', { roomCode: created.roomCode });
    const start = await startPromise;
    expect(start.turnPace).toBe('fast');
    const bots = start.players.filter((p: any) => p.isBot);
    expect(bots.length).toBeGreaterThan(0);
    expect(bots.every((p: any) => p.botProfile === 'hunter')).toBe(true);
    expect(start.players.find((p: any) => !p.isBot)?.botProfile).toBeNull();

    const turn = await turnPromise;
    expect(turn.turnDurationMs).toBe(10_000);
  }, 25_000);

  it("room:start mặc định → bot 'balanced', turn:start turnDurationMs 15_000 (mặc định standard mới)", async () => {
    const host = addAccount('acc-pace-default');
    const sHost = await connectClient('acc-pace-default');
    register(sHost, 'Chủ Mặc Định');
    const createdPromise = waitEvent<any>(sHost, 'room:created');
    sHost.emit('room:create', { userId: host.profileId });
    const created = await createdPromise;
    expect(created.turnPace).toBe('standard');

    const startPromise = waitEvent<any>(sHost, 'match:start', 6_000,
      (d) => d.mode === 'custom_room');
    const turnPromise = waitEvent<any>(sHost, 'turn:start', 6_000,
      (d) => d.userId === host.profileId);
    sHost.emit('room:start', { roomCode: created.roomCode });
    const start = await startPromise;
    expect(start.turnPace).toBe('standard');
    const bots = start.players.filter((p: any) => p.isBot);
    expect(bots.length).toBeGreaterThan(0);
    expect(bots.every((p: any) => p.botProfile === 'balanced')).toBe(true);

    const turn = await turnPromise;
    expect(turn.turnDurationMs).toBe(15_000);
  }, 25_000);
});
