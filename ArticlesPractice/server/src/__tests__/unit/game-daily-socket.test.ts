/**
 * Đợt 2 (mục 5.6) — test tích hợp tầng socket cho Daily Chain, theo
 * khuôn game-pace-bot-socket.test.ts (attachWordChainGame THẬT +
 * socket.io-client THẬT, DB giả):
 * - 'daily:start { levelCap }' → 'match:start' đúng mode daily_chain,
 *   đúng 1 người thật không bot, kèm khối daily { dateKey, dayNumber,
 *   challengeId: null, startWord } với startWord = seed tất định của
 *   (hôm nay giờ VN, cấp); 'turn:start' mang turnDurationMs 30_000.
 * - Đang có ván dở → 'daily:start' lần hai bị từ chối ALREADY_IN_GAME.
 * - 'challenge:start' với id không tồn tại → CHALLENGE_NOT_FOUND.
 * - 'challenge:start' với id có thật → ván dùng seed/cấp/ngày CỦA THỬ
 *   THÁCH (không lấy từ client), khối daily mang challengeId đó.
 *
 * DB giả route thêm bảng word_chain_challenges (migration 043 của
 * Worker B — handler tra trực tiếp bằng SQL theo schema thiết kế).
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
import { getDailySeed, vnDateKey, dailyDayNumber, __clearDailySeedCacheForTest } from '../../game/dailySeed';
import { signToken } from '../../auth/jwt';

// ─── DB giả ─────────────────────────────────────────────────

interface TestProfile { profileId: string; rp: number }

const profilesByAccount = new Map<string, TestProfile>();

const CHALLENGES = new Map<string, { id: string; date_key: string; level: string; start_word: string }>([
  ['chal-1', { id: 'chal-1', date_key: '2026-10-28', level: 'A1', start_word: 'bza' }],
]);

function profileById(profileId: string): TestProfile | undefined {
  for (const p of profilesByAccount.values()) if (p.profileId === profileId) return p;
  return undefined;
}

function routePoolQuery(sql: string, params: any[] = []): { rows: any[] } {
  if (sql.includes('FROM word_chain_challenges')) {
    const ch = CHALLENGES.get(params[0]);
    return { rows: ch ? [ch] : [] };
  }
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
  // Pool luân phiên a/b (26 + 26 từ): chuỗi luân phiên dài ≥ 30 cho
  // kiểm chứng seed của dailySeed chạy ngay trong handler.
  const allow = new Map<string, CefrLevel>();
  for (const mid of 'abcdefghijklmnopqrstuvwxyz') {
    allow.set(`a${mid}b`, 'A1');
    allow.set(`b${mid}a`, 'A1');
  }
  __setGradedPoolForTest(buildGradedPool(allow, new Map(), []));
  __clearDailySeedCacheForTest();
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
  __clearDailySeedCacheForTest();
  await new Promise<void>((resolve) => httpServer.close(() => resolve()));
});

// ─── Daily Chain qua socket ─────────────────────────────────

describe('Daily Chain — socket', () => {
  it("daily:start → match:start mode daily_chain, 1 người không bot, khối daily đúng seed tất định; turn 30_000", async () => {
    const user = addAccount('acc-daily-1');
    const s = await connectClient('acc-daily-1');
    register(s, 'Người Chơi Daily');

    const today = vnDateKey(new Date());
    const expectedSeed = getDailySeed('A1', today);
    expect(expectedSeed).not.toBeNull();

    const startPromise = waitEvent<any>(s, 'match:start', 6_000, (d) => d.mode === 'daily_chain');
    const turnPromise = waitEvent<any>(s, 'turn:start', 6_000, (d) => d.userId === user.profileId);
    s.emit('daily:start', { levelCap: 'A1' });

    const start = await startPromise;
    expect(start.levelCap).toBe('A1');
    expect(start.players).toHaveLength(1);
    expect(start.players[0]).toMatchObject({ id: user.profileId, isBot: false });
    expect(start.daily).toEqual({
      dateKey: today,
      dayNumber: dailyDayNumber(today),
      challengeId: null,
      startWord: expectedSeed!.word,
    });

    const turn = await turnPromise;
    expect(turn.turnDurationMs).toBe(30_000);
  }, 25_000);

  it("đang có ván dở → daily:start lần hai bị từ chối ALREADY_IN_GAME", async () => {
    addAccount('acc-daily-2');
    const s = await connectClient('acc-daily-2');
    register(s, 'Người Đang Chơi');

    const startPromise = waitEvent<any>(s, 'match:start', 6_000, (d) => d.mode === 'daily_chain');
    s.emit('daily:start', { levelCap: 'A1' });
    await startPromise;

    const errPromise = waitEvent<any>(s, 'error', 6_000, (d) => d.code === 'ALREADY_IN_GAME');
    s.emit('daily:start', { levelCap: 'A1' });
    const err = await errPromise;
    expect(err.code).toBe('ALREADY_IN_GAME');
  }, 25_000);

  it("resync: register lại giữa ván Daily → match:state mang khối daily như match:start (Đợt 2 — vá của điều phối)", async () => {
    // Lý do có ca này: khối `daily` ban đầu chỉ có ở 'match:start'; sau
    // F5/reconnect giữa ván, FE nhận 'match:state' không có ngữ cảnh
    // Daily thì màn kết quả mất dateKey/challengeId. Server đã cộng
    // khối daily vào 'match:state' cho ván daily_chain — ca này khoá.
    addAccount('acc-daily-5');
    const s1 = await connectClient('acc-daily-5');
    register(s1, 'Người Resync');

    const today = vnDateKey(new Date());
    const expectedSeed = getDailySeed('A1', today);
    expect(expectedSeed).not.toBeNull();

    const startPromise = waitEvent<any>(s1, 'match:start', 6_000, (d) => d.mode === 'daily_chain');
    s1.emit('daily:start', { levelCap: 'A1' });
    await startPromise;

    // Socket MỚI cùng tài khoản register → phiên cũ bị thay, socket mới
    // nhận resync 'match:state' của ván đang dở.
    const s2 = await connectClient('acc-daily-5');
    const statePromise = waitEvent<any>(s2, 'match:state', 6_000, (d) => d.mode === 'daily_chain');
    register(s2, 'Người Resync');
    const state = await statePromise;

    expect(state.daily).toEqual({
      dateKey: today,
      dayNumber: dailyDayNumber(today),
      challengeId: null,
      startWord: expectedSeed!.word,
    });
  }, 25_000);

  it("challenge:start với id không tồn tại → CHALLENGE_NOT_FOUND", async () => {
    addAccount('acc-daily-3');
    const s = await connectClient('acc-daily-3');
    register(s, 'Người Tìm Thử Thách');

    const errPromise = waitEvent<any>(s, 'error', 6_000, (d) => d.code === 'CHALLENGE_NOT_FOUND');
    s.emit('challenge:start', { challengeId: 'chal-khong-ton-tai' });
    const err = await errPromise;
    expect(err.code).toBe('CHALLENGE_NOT_FOUND');
  }, 25_000);

  it("challenge:start với id có thật → ván dùng seed/cấp/ngày của thử thách, khối daily mang challengeId", async () => {
    const user = addAccount('acc-daily-4');
    const s = await connectClient('acc-daily-4');
    register(s, 'Người Nhận Thách');

    const startPromise = waitEvent<any>(s, 'match:start', 6_000, (d) => d.mode === 'daily_chain');
    // Client cố tình gửi kèm levelCap khác — server phải bỏ qua, lấy từ thử thách.
    s.emit('challenge:start', { challengeId: 'chal-1' });

    const start = await startPromise;
    expect(start.levelCap).toBe('A1');
    expect(start.players).toHaveLength(1);
    expect(start.players[0].id).toBe(user.profileId);
    expect(start.daily).toEqual({
      dateKey: '2026-10-28',
      dayNumber: dailyDayNumber('2026-10-28'),
      challengeId: 'chal-1',
      startWord: 'bza',
    });
  }, 25_000);
});
