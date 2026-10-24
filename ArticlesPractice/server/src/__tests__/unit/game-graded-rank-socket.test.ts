/**
 * Test tích hợp tầng socket cho PHA 3 — ĐẤU HẠNG BRACKETS
 * (GAME-CAP-DO-THIET-KE §4.7/§5 + §6 câu 3/5): chạy attachWordChainGame
 * THẬT + socket.io-client THẬT, mock DB theo mẫu
 * game-graded-room-socket.test.ts.
 *
 * Hợp đồng kiểm chứng:
 * - 5 client 'queue:join' { mode: 'solo_rank', levelCap: 'B1' } →
 *   'match:start' mode solo_rank mang levelCap 'B1', đủ 5 người thật.
 * - Trong ván bracket: nộp từ ngoài bracket → 'word:rejected'
 *   OUT_OF_LEVEL kèm bài học, KHÔNG 'life:lost'; phao qua
 *   'word:lifeline' được nhận (đường socket của trần phao ranked —
 *   giới hạn 1 lần kiểm ở tầng unit game-graded-rank.test.ts).
 * - KHÔNG ghép chéo bracket: 4 client A1 + 1 client C1 không mở ván
 *   nào; client A1 thứ 5 vào → ván A1 mở đúng 5 người A1, client C1
 *   vẫn ở trong hàng đợi.
 * - 'queue:join' ranked khi pool theo cấp chưa sẵn sàng → 'error'
 *   POOL_NOT_READY, không vào hàng đợi (như đường vocab Pha 1).
 *
 * Pool fixture: A1 chơi được ab ba bc ca de ef fd qa qe (+ form bas);
 * 'box' A1 loại vì kết thúc x; 'zebra' B2 có nghĩa Việt 'ngựa vằn'.
 * Bracket B1 dùng pool luỹ tiến (= A1 trong fixture này).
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

function fixturePool() {
  return buildGradedPool(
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
  );
}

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

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

beforeAll(async () => {
  __setGradedPoolForTest(fixturePool());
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

// ─── Đấu hạng bracket qua socket ────────────────────────────

describe('Pha 3 — đấu hạng brackets qua socket', () => {
  it('5 client cùng bracket B1 → match:start levelCap B1; chặn OUT_OF_LEVEL không trừ mạng; phao qua socket được nhận', async () => {
    const accounts = ['acc-rk-1', 'acc-rk-2', 'acc-rk-3', 'acc-rk-4', 'acc-rk-5'];
    const profiles = accounts.map((a) => addAccount(a));
    const sockets: ClientSocket[] = [];
    for (let i = 0; i < 5; i++) {
      const s = await connectClient(accounts[i]);
      register(s, `Hạng ${i + 1}`);
      sockets.push(s);
    }

    const startPromise = waitEvent<any>(sockets[0], 'match:start', 10_000,
      (d) => d.mode === 'solo_rank');
    const firstTurnPromise = waitEvent<any>(sockets[0], 'turn:start', 10_000);
    for (let i = 0; i < 5; i++) {
      sockets[i].emit('queue:join', { userId: profiles[i].profileId, mode: 'solo_rank', levelCap: 'B1' });
      await sleep(30);
    }
    const start = await startPromise;
    expect(start.levelCap).toBe('B1');
    expect(start.players).toHaveLength(5);
    expect(start.players.every((p: any) => !p.isBot)).toBe(true);

    const firstTurn = await firstTurnPromise;
    const currentIdx = profiles.findIndex((p) => p.profileId === firstTurn.userId);
    expect(currentIdx).toBeGreaterThanOrEqual(0);
    const currentSocket = sockets[currentIdx];
    const currentProfile = profiles[currentIdx];

    let currentLifeLost = false;
    for (const s of sockets) {
      s.on('life:lost', (d: any) => {
        if (d.userId === currentProfile.profileId) currentLifeLost = true;
      });
    }

    // Nộp 'zebra' (B2) vào bracket B1 → OUT_OF_LEVEL kèm bài học.
    const rejectedPromise = waitEvent<any>(currentSocket, 'word:rejected', 6_000,
      (d) => d.matchId === start.matchId);
    currentSocket.emit('word:submit', { matchId: start.matchId, word: 'zebra' });
    const rejected = await rejectedPromise;
    expect(rejected.code).toBe('OUT_OF_LEVEL');
    expect(rejected.wordLevel).toBe('B2');
    expect(rejected.meaningVi).toBe('ngựa vằn');
    expect(currentLifeLost).toBe(false);

    // Phao đổi chữ qua socket: nộp 'qa' (trong pool, bỏ qua chữ đầu).
    const acceptedPromise = waitEvent<any>(currentSocket, 'word:accepted', 6_000,
      (d) => d.matchId === start.matchId && d.word === 'qa');
    currentSocket.emit('word:lifeline', { matchId: start.matchId, word: 'qa' });
    await acceptedPromise;
    expect(currentLifeLost).toBe(false);
  }, 30_000);

  it('KHÔNG ghép chéo bracket: 4 A1 + 1 C1 không mở ván; A1 thứ 5 vào → ván A1 mở, C1 vẫn chờ', async () => {
    const a1Accounts = ['acc-xb-1', 'acc-xb-2', 'acc-xb-3', 'acc-xb-4'];
    const a1Profiles = a1Accounts.map((a) => addAccount(a));
    const c1Profile = addAccount('acc-xb-c1');

    const startedOn = new Map<string, any>();
    const watch = (s: ClientSocket, key: string) => {
      s.on('match:start', (d: any) => startedOn.set(key, d));
    };

    const a1Sockets: ClientSocket[] = [];
    for (let i = 0; i < 4; i++) {
      const s = await connectClient(a1Accounts[i]);
      register(s, `A1-${i + 1}`);
      watch(s, a1Accounts[i]);
      a1Sockets.push(s);
    }
    const c1Socket = await connectClient('acc-xb-c1');
    register(c1Socket, 'C1-1');
    watch(c1Socket, 'acc-xb-c1');

    for (let i = 0; i < 4; i++) {
      a1Sockets[i].emit('queue:join', { userId: a1Profiles[i].profileId, mode: 'solo_rank', levelCap: 'A1' });
    }
    c1Socket.emit('queue:join', { userId: c1Profile.profileId, mode: 'solo_rank', levelCap: 'C1' });

    // Qua ít nhất một lượt quét hàng đợi (2s) mà chưa bracket nào đủ
    // điều kiện → không ván nào được mở, không ai bị kéo chéo bracket.
    await sleep(3_500);
    expect(startedOn.size).toBe(0);

    // Client A1 thứ 5 vào → bracket A1 đủ 5 → ván mở đúng 5 người A1.
    const p5 = addAccount('acc-xb-5');
    const s5 = await connectClient('acc-xb-5');
    register(s5, 'A1-5');
    const startPromise = waitEvent<any>(s5, 'match:start', 10_000,
      (d) => d.mode === 'solo_rank');
    s5.emit('queue:join', { userId: p5.profileId, mode: 'solo_rank', levelCap: 'A1' });
    const start = await startPromise;
    expect(start.levelCap).toBe('A1');
    const ids = start.players.map((p: any) => p.id).sort();
    const expected = [...a1Profiles.map((p) => p.profileId), p5.profileId].sort();
    expect(ids).toEqual(expected);

    // Client C1 vẫn ở trong hàng đợi, chưa nhận match:start nào.
    await sleep(500);
    expect(startedOn.has('acc-xb-c1')).toBe(false);
    c1Socket.emit('queue:leave');
  }, 30_000);

  // Chạy CUỐI file: ca này gỡ pool fixture và kích hoạt nạp pool thật
  // (mock DB) ở handler — không ca nào sau nó cần fixture nữa.
  it("queue:join ranked khi pool chưa sẵn sàng → error POOL_NOT_READY", async () => {
    __setGradedPoolForTest(null);
    try {
      const profile = addAccount('acc-rk-nopool');
      const s = await connectClient('acc-rk-nopool');
      register(s, 'Chưa Pool');
      const errPromise = waitEvent<any>(s, 'error', 6_000,
        (d) => d.code === 'POOL_NOT_READY');
      s.emit('queue:join', { userId: profile.profileId, mode: 'solo_rank', levelCap: 'A1' });
      const err = await errPromise;
      expect(err.code).toBe('POOL_NOT_READY');
    } finally {
      __setGradedPoolForTest(fixturePool());
    }
  }, 20_000);
});
