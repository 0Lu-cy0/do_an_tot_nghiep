/**
 * Test tích hợp tầng socket cho PHA 2 — PHÒNG RIÊNG THEO CẤP
 * (GAME-CAP-DO-THIET-KE §4.7/§5): chạy attachWordChainGame THẬT +
 * socket.io-client THẬT, mock DB theo mẫu game-graded-seed-sync.test.ts.
 *
 * Hợp đồng kiểm chứng:
 * - 'room:create' kèm levelCap → 'room:created' mang levelCap; người
 *   thứ hai vào phòng nhận 'room:state' kèm levelCap (thấy trần cấp ở
 *   phòng chờ); 'room:start' → 'match:start' mang levelCap + mode
 *   custom_room.
 * - Trong ván phòng riêng có cấp: nộp từ ngoài cấp → 'word:rejected'
 *   OUT_OF_LEVEL kèm wordLevel + meaningVi (bài học), KHÔNG có
 *   'life:lost' cho lần nộp đó — sau đó nộp từ đúng cấp vẫn được nhận.
 * - levelCap lạ ('C2' — cấp ẩn, hay rác) qua room:create → chuẩn hoá
 *   về A2 như queue:join Pha 1.
 * - 'room:create' KHÔNG kèm levelCap → phòng luật cũ: room:created và
 *   match:start đều mang levelCap null.
 *
 * Pool fixture: A1 chơi được ab ba bc ca de ef fd qa qe (+ form bas);
 * 'box' A1 loại vì kết thúc x; 'zebra' B2 có nghĩa Việt 'ngựa vằn'.
 * Hạt giống tất định = 'ab' (chữ cuối 'b' có 2 nối tiếp — cao nhất).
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

// ─── DB giả (mẫu game-graded-seed-sync.test.ts) ─────────────

interface TestProfile { profileId: string; rp: number }

const profilesByAccount = new Map<string, TestProfile>();
/** Từ đã gặp theo profile — nguồn cho snapshot ở room:start. */
const knownWordsByProfile = new Map<string, string[]>();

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
    const ids = params[0] as string[];
    const rows: Array<{ profile_id: string; word: string }> = [];
    for (const id of ids) {
      for (const word of knownWordsByProfile.get(id) ?? []) {
        rows.push({ profile_id: id, word });
      }
    }
    return { rows };
  }
  if (sql.includes('SELECT word FROM user_vocabularies WHERE profile_id')) {
    return { rows: (knownWordsByProfile.get(params[0]) ?? []).map(word => ({ word })) };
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
      ['qa', 'A1'], ['qe', 'A1'],
      ['box', 'A1'],
      ['zebra', 'B2'],
    ]),
    new Map([
      ['zebra', { phonetic: '/ˈziː.brə/', meaningVi: 'ngựa vằn' }],
    ]),
    [['bas', 'ba']]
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

// ─── Phòng riêng CÓ cấp: hợp đồng sự kiện + gác cổng ───────

describe('Pha 2 — phòng riêng theo cấp qua socket', () => {
  it('room:create có cấp → created/state/start đều mang levelCap; nộp ngoài cấp bị chặn không trừ mạng', async () => {
    const host = addAccount('acc-room-host');
    const guest = addAccount('acc-room-guest');
    knownWordsByProfile.set(guest.profileId, ['ba']);

    const sHost = await connectClient('acc-room-host');
    register(sHost, 'Chủ Phòng');
    const createdPromise = waitEvent<any>(sHost, 'room:created');
    sHost.emit('room:create', { userId: host.profileId, levelCap: 'A1' });
    const created = await createdPromise;
    expect(created.levelCap).toBe('A1');
    expect(created.roomCode).toBeTruthy();

    const sGuest = await connectClient('acc-room-guest');
    register(sGuest, 'Khách');
    const statePromise = waitEvent<any>(sGuest, 'room:state', 6_000,
      (d) => d.roomCode === created.roomCode && d.players.length === 2);
    sGuest.emit('room:join', { userId: guest.profileId, roomCode: created.roomCode });
    const state = await statePromise;
    expect(state.levelCap).toBe('A1');

    const startPromise = waitEvent<any>(sGuest, 'match:start', 6_000,
      (d) => d.mode === 'custom_room');
    const firstTurnPromise = waitEvent<any>(sHost, 'turn:start', 6_000,
      (d) => d.userId === host.profileId);
    sHost.emit('room:start', { roomCode: created.roomCode });
    const start = await startPromise;
    expect(start.levelCap).toBe('A1');
    const firstTurn = await firstTurnPromise;
    expect(firstTurn.openingWord).toBe('ab');
    expect(firstTurn.openingLevel).toBe('A1');

    // Lượt của chủ phòng: nộp 'zebra' (B2) → OUT_OF_LEVEL kèm bài học,
    // và TUYỆT ĐỐI không có life:lost cho chủ phòng vì lần nộp này.
    let hostLifeLost = false;
    sHost.on('life:lost', (d: any) => {
      if (d.userId === host.profileId) hostLifeLost = true;
    });
    const rejectedPromise = waitEvent<any>(sHost, 'word:rejected', 6_000,
      (d) => d.matchId === start.matchId);
    sHost.emit('word:submit', { matchId: start.matchId, word: 'zebra' });
    const rejected = await rejectedPromise;
    expect(rejected.code).toBe('OUT_OF_LEVEL');
    expect(rejected.wordLevel).toBe('B2');
    expect(rejected.meaningVi).toBe('ngựa vằn');
    expect(hostLifeLost).toBe(false);

    // Vẫn là lượt của chủ phòng (bị chặn không qua lượt): nộp 'ba'
    // đúng cấp → được nhận.
    const acceptedPromise = waitEvent<any>(sHost, 'word:accepted', 6_000,
      (d) => d.matchId === start.matchId && d.word === 'ba');
    sHost.emit('word:submit', { matchId: start.matchId, word: 'ba' });
    const accepted = await acceptedPromise;
    expect(accepted.level).toBe('A1');
    expect(hostLifeLost).toBe(false);
  }, 25_000);

  it("levelCap lạ qua room:create ('C2' ẩn / rác) → chuẩn hoá về A2 như Pha 1", async () => {
    const a = addAccount('acc-room-c2');
    const sA = await connectClient('acc-room-c2');
    register(sA, 'Người C2');
    const createdPromise = waitEvent<any>(sA, 'room:created');
    sA.emit('room:create', { userId: a.profileId, levelCap: 'C2' });
    const created = await createdPromise;
    expect(created.levelCap).toBe('A2');
  }, 20_000);

  it('room:create KHÔNG kèm levelCap → phòng luật cũ: created + match:start mang levelCap null', async () => {
    const host = addAccount('acc-room-classic');
    const sHost = await connectClient('acc-room-classic');
    register(sHost, 'Chủ Cổ Điển');
    const createdPromise = waitEvent<any>(sHost, 'room:created');
    sHost.emit('room:create', { userId: host.profileId });
    const created = await createdPromise;
    expect(created.levelCap).toBeNull();

    const startPromise = waitEvent<any>(sHost, 'match:start', 6_000,
      (d) => d.mode === 'custom_room');
    sHost.emit('room:start', { roomCode: created.roomCode });
    const start = await startPromise;
    expect(start.levelCap).toBeNull();
  }, 20_000);
});
