/**
 * Test tích hợp tầng socket cho Phòng Nối Từ theo chủ đề
 * (WORDCHAIN-TOPIC-ROOMS-DESIGN mục 4.4): attachWordChainGame THẬT +
 * socket.io-client THẬT, mock DB theo mẫu game-graded-room-socket.test.ts.
 *
 * Hợp đồng kiểm chứng:
 * - 'room:create' kèm topic → 'room:created' / 'room:state' /
 *   'match:start' đều mang topicKey; hạt giống thuộc chủ đề.
 * - Ván có cấp + chủ đề qua socket: từ đúng cấp ngoài chủ đề →
 *   'word:rejected' NOT_IN_TOPIC, không có 'life:lost'; từ trong chủ
 *   đề sau đó vẫn được nhận.
 * - Gác cổng: chủ đề + cấp mà giao pool rỗng → lỗi POOL_NOT_READY,
 *   không có 'room:created'.
 * - topic sai (kể cả 'topic:science' — có thẻ nhưng không mở phòng)
 *   → chuẩn hoá null = phòng không chủ đề như cũ.
 * - Phòng không cấp + chủ đề qua socket: hạt giống thuộc chủ đề; từ
 *   thuộc chủ đề được nhận.
 *
 * Fixture: graded pool A1 chơi được ba/bc/da/cat/dog (thuộc animals)
 * + ab/bd/ca/de (ngoài chủ đề); fox thuộc chủ đề nhưng bị loại vì x.
 * Hạt giống có cấp + chủ đề tất định = 'bc' (xem game-topic-rooms);
 * hạt giống không cấp + chủ đề tất định = 'bird'.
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
import {
  buildTopicPool,
  __setTopicPoolForTest,
} from '../../game/topicPool';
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
      rows: ids.map(id => profileById(id)).filter((p): p is TestProfile => !!p)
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
      ['ab', 'A1'], ['ba', 'A1'], ['bc', 'A1'], ['bd', 'A1'],
      ['ca', 'A1'], ['da', 'A1'], ['de', 'A1'],
      ['cat', 'A1'], ['dog', 'A1'], ['fox', 'A1'],
      ['zebra', 'B2'],
    ]),
    new Map(),
    [['bas', 'ba']]
  ));
  // Đặt TRƯỚC attach: ensureTopicPoolLoading thấy pool đã có nên
  // không nạp lại từ DB giả (cùng kỷ luật với graded pool).
  __setTopicPoolForTest(buildTopicPool(
    [
      ['cat', 'topic:animals'], ['dog', 'topic:animals'],
      ['ba', 'topic:animals'], ['bc', 'topic:animals'], ['da', 'topic:animals'],
      ['fox', 'topic:animals'], ['bear', 'topic:animals'], ['bird', 'topic:animals'],
      ['rose', 'topic:plants'], ['oak', 'topic:plants'],
    ],
    [['cats', 'cat'], ['dogs', 'dog'], ['bas', 'ba']]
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
  __setTopicPoolForTest(null);
  await new Promise<void>((resolve) => httpServer.close(() => resolve()));
});

describe('Phòng chủ đề qua socket', () => {
  it('có cấp + chủ đề: created/state/start mang topicKey; ngoài chủ đề → NOT_IN_TOPIC không trừ mạng; trong chủ đề được nhận', async () => {
    const host = addAccount('acc-topic-host');
    const guest = addAccount('acc-topic-guest');

    const sHost = await connectClient('acc-topic-host');
    register(sHost, 'Chủ Phòng');
    const createdPromise = waitEvent<any>(sHost, 'room:created');
    sHost.emit('room:create', { userId: host.profileId, levelCap: 'A1', topic: 'topic:animals' });
    const created = await createdPromise;
    expect(created.levelCap).toBe('A1');
    expect(created.topicKey).toBe('topic:animals');

    const sGuest = await connectClient('acc-topic-guest');
    register(sGuest, 'Khách');
    const statePromise = waitEvent<any>(sGuest, 'room:state', 6_000,
      (d) => d.roomCode === created.roomCode && d.players.length === 2);
    sGuest.emit('room:join', { userId: guest.profileId, roomCode: created.roomCode });
    const state = await statePromise;
    expect(state.topicKey).toBe('topic:animals');

    const startPromise = waitEvent<any>(sGuest, 'match:start', 6_000,
      (d) => d.mode === 'custom_room');
    const firstTurnPromise = waitEvent<any>(sHost, 'turn:start', 6_000,
      (d) => d.userId === host.profileId);
    sHost.emit('room:start', { roomCode: created.roomCode });
    const start = await startPromise;
    expect(start.topicKey).toBe('topic:animals');
    const firstTurn = await firstTurnPromise;
    // Hạt giống thuộc chủ đề (tất định 'bc' theo fixture).
    expect(firstTurn.openingWord).toBe('bc');

    let hostLifeLost = false;
    sHost.on('life:lost', (d: any) => { if (d.userId === host.profileId) hostLifeLost = true; });
    const rejectedPromise = waitEvent<any>(sHost, 'word:rejected', 6_000,
      (d) => d.matchId === start.matchId);
    sHost.emit('word:submit', { matchId: start.matchId, word: 'ca' }); // A1 nhưng ngoài chủ đề
    const rejected = await rejectedPromise;
    expect(rejected.code).toBe('NOT_IN_TOPIC');
    expect(rejected.message).toContain('Động vật');
    expect(hostLifeLost).toBe(false);

    const acceptedPromise = waitEvent<any>(sHost, 'word:accepted', 6_000,
      (d) => d.matchId === start.matchId && d.word === 'cat');
    sHost.emit('word:submit', { matchId: start.matchId, word: 'cat' }); // chữ yêu cầu 'c', thuộc chủ đề
    const accepted = await acceptedPromise;
    expect(accepted.word).toBe('cat');
    expect(hostLifeLost).toBe(false);
  }, 25_000);

  it('gác cổng: chủ đề + cấp mà giao pool rỗng (plants ∩ pool cấp fixture = ∅) → POOL_NOT_READY, không tạo phòng', async () => {
    const a = addAccount('acc-topic-gate');
    const sA = await connectClient('acc-topic-gate');
    register(sA, 'Người Gác');
    let createdFired = false;
    sA.on('room:created', () => { createdFired = true; });
    const errPromise = waitEvent<any>(sA, 'error', 6_000, (d) => d.code === 'POOL_NOT_READY');
    sA.emit('room:create', { userId: a.profileId, levelCap: 'A1', topic: 'topic:plants' });
    const err = await errPromise;
    expect(err.code).toBe('POOL_NOT_READY');
    expect(createdFired).toBe(false);
  }, 20_000);

  it("topic không phải lựa chọn phòng ('topic:science' / rác) → chuẩn hoá null, phòng thường như cũ", async () => {
    const a = addAccount('acc-topic-bad');
    const sA = await connectClient('acc-topic-bad');
    register(sA, 'Người Sai');
    const createdPromise = waitEvent<any>(sA, 'room:created');
    sA.emit('room:create', { userId: a.profileId, topic: 'topic:science' });
    const created = await createdPromise;
    expect(created.topicKey).toBeNull();
    expect(created.levelCap).toBeNull();
  }, 20_000);

  it('không cấp + chủ đề: match:start mang topicKey, hạt giống thuộc chủ đề, từ thuộc chủ đề được nhận', async () => {
    const host = addAccount('acc-topic-free-host');
    const sHost = await connectClient('acc-topic-free-host');
    register(sHost, 'Chủ Tự Do');
    const createdPromise = waitEvent<any>(sHost, 'room:created');
    sHost.emit('room:create', { userId: host.profileId, topic: 'topic:animals' });
    const created = await createdPromise;
    expect(created.levelCap).toBeNull();
    expect(created.topicKey).toBe('topic:animals');

    const startPromise = waitEvent<any>(sHost, 'match:start', 6_000,
      (d) => d.mode === 'custom_room');
    const firstTurnPromise = waitEvent<any>(sHost, 'turn:start', 6_000,
      (d) => d.userId === host.profileId);
    sHost.emit('room:start', { roomCode: created.roomCode });
    const start = await startPromise;
    expect(start.topicKey).toBe('topic:animals');
    await firstTurnPromise;

    // Hạt giống không cấp tất định 'bird' (xem game-topic-rooms) → chữ yêu cầu 'd'.
    const acceptedPromise = waitEvent<any>(sHost, 'word:accepted', 6_000,
      (d) => d.matchId === start.matchId && d.word === 'dog');
    sHost.emit('word:submit', { matchId: start.matchId, word: 'dog' });
    const accepted = await acceptedPromise;
    expect(accepted.word).toBe('dog');
  }, 25_000);
});
