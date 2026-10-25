/**
 * Test tích hợp tầng socket cho ĐỢT VÁ HẠT GIỐNG của game theo cấp —
 * chạy attachWordChainGame THẬT trên HTTP server tạm + socket.io-client
 * THẬT, mock DB theo đúng mẫu của game-socket-fixes.test.ts. Pool theo
 * cấp được tiêm bằng fixture tất định QUA __setGradedPoolForTest TRƯỚC
 * khi attach (ensureGradedPoolLoading thấy pool đã có nên không nạp đè):
 *
 * - Ván CÓ cấp: 'turn:start' lượt ĐẦU TIÊN kèm openingWord/openingLevel
 *   (từ mở đầu + cấp của nó) — vì 'match:start' phát trước khi startGame
 *   chèn hạt giống, đây là đường duy nhất để FE dựng đầu chuỗi kèm
 *   nhãn cấp ngay từ đầu ván. Lượt thứ hai KHÔNG còn hai trường này.
 * - Ván CÓ cấp: resync 'match:state' kèm chainMeta ĐẦY ĐỦ song song
 *   wordChain (hạt giống cũng có cấp, không còn placeholder null).
 * - Ván LUẬT CŨ (phòng riêng): 'turn:start' không có opening*,
 *   'match:state' không có chainMeta — hợp đồng cộng-thêm không rò
 *   sang ván không có cấp.
 *
 * Fixture pool A1: ab ba bc ca. Hạt giống tất định: chữ kết thúc của
 * 'ab' là 'b' còn 2 từ nối tiếp (ba, bc) — cao nhất trong pool nên
 * pickRichSeed (đường lui khi không có vùng giàu ≥100) luôn chọn 'ab'.
 * Nộp tiếp 'ba' là nối chữ hiếm (chữ yêu cầu 'b' còn 2 nối tiếp ≤ 5,
 * người thật tự nối, không gợi ý/phao) → chainMeta của 'ba' mang
 * rareConnection: true.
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

// ─── DB giả (cùng mẫu game-socket-fixes.test.ts) ────────────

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
  // Tiêm pool fixture TRƯỚC khi attach: loader boot thấy pool đã sẵn
  // sàng thì không nạp từ DB giả (đang rỗng) đè lên.
  __setGradedPoolForTest(buildGradedPool(
    new Map<string, CefrLevel>([['ab', 'A1'], ['ba', 'A1'], ['bc', 'A1'], ['ca', 'A1']]),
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

/** Vào một ván Học từ mới cấp A1 bằng fixture và trả về socket + match:start.
 *  Bộ chờ 'turn:start' lượt đầu được đăng ký TRƯỚC khi emit queue:join —
 *  sự kiện này phát ngay sau 'match:start' trên cùng socket, chờ sau mới
 *  đăng ký là có thể lỡ. */
async function joinGradedGame(accountId: string, displayName: string) {
  const profile = addAccount(accountId);
  const socket = await connectClient(accountId);
  register(socket, displayName);
  const startPromise = waitEvent<any>(socket, 'match:start');
  const firstTurnPromise = waitEvent<any>(socket, 'turn:start');
  socket.emit('queue:join', { userId: profile.profileId, mode: 'vocab_practice', levelCap: 'A1' });
  const start = await startPromise;
  expect(start.levelCap).toBe('A1');
  return { profile, socket, start, firstTurnPromise };
}

// ─── Vá hạt giống — ván CÓ cấp ──────────────────────────────

describe('vá hạt giống — turn:start lượt đầu kèm openingWord/openingLevel', () => {
  it('lượt đầu: openingWord = hạt giống + openingLevel = cấp của nó; lượt hai: không còn hai trường', async () => {
    const { profile, socket, start, firstTurnPromise } = await joinGradedGame('acc-seed-open', 'Người Seed');

    const firstTurn = await firstTurnPromise;
    expect(firstTurn.matchId).toBe(start.matchId);
    expect(firstTurn.userId).toBe(profile.profileId);
    expect(firstTurn.openingWord).toBe('ab');
    expect(firstTurn.openingLevel).toBe('A1');

    // Nộp 'ba' (bắt đầu bằng 'b' — chữ cuối của hạt giống 'ab') →
    // lượt kế của bot: payload KHÔNG còn trường mở đầu.
    const secondTurnPromise = waitEvent<any>(socket, 'turn:start', 6_000,
      (d) => d.matchId === start.matchId && d.userId !== profile.profileId);
    socket.emit('word:submit', { matchId: start.matchId, word: 'ba' });
    const secondTurn = await secondTurnPromise;
    expect(secondTurn).not.toHaveProperty('openingWord');
    expect(secondTurn).not.toHaveProperty('openingLevel');
  }, 20_000);
});

describe('vá hạt giống — match:state khi resync kèm chainMeta đầy đủ', () => {
  it('chainMeta song song wordChain: hạt giống có cấp A1, từ nối hiếm mang rareConnection', async () => {
    const { profile, socket, start } = await joinGradedGame('acc-seed-state', 'Người State');

    // Chơi 'ba' để chuỗi có 2 phần tử: hạt giống + từ được chấp nhận.
    const acceptedPromise = waitEvent<any>(socket, 'word:accepted', 6_000,
      (d) => d.matchId === start.matchId);
    socket.emit('word:submit', { matchId: start.matchId, word: 'ba' });
    await acceptedPromise;

    // Socket mới cùng tài khoản → register → resync snapshot.
    const s2 = await connectClient('acc-seed-state');
    const statePromise = waitEvent<any>(s2, 'match:state', 6_000,
      (d) => d.matchId === start.matchId);
    register(s2, 'Người State');
    const state = await statePromise;

    expect(state.wordChain[0]).toBe('ab');
    expect(state.wordChain[1]).toBe('ba');
    expect(Array.isArray(state.chainMeta)).toBe(true);
    expect(state.chainMeta).toHaveLength(state.wordChain.length);
    // Hạt giống: trước đợt vá resync chỉ dựng được placeholder cấp null.
    expect(state.chainMeta[0]).toEqual({
      level: 'A1', rareConnection: false, viaLifeline: false, segment: 1, playerId: null,
    });
    // 'ba': người thật tự nối vào chữ 'b' còn 2 nối tiếp (≤ 5) → hiếm.
    // B-26: chainMeta kèm playerId của người đã nộp từ đó.
    expect(state.chainMeta[1]).toEqual({
      level: 'A1', rareConnection: true, viaLifeline: false, segment: 1, playerId: profile.profileId,
    });
  }, 20_000);
});

// ─── Vá hạt giống — ván LUẬT CŨ không thêm trường ───────────

describe('vá hạt giống — ván luật cũ (phòng riêng) giữ nguyên hợp đồng cũ', () => {
  it("turn:start không có opening*; match:state không có chainMeta", async () => {
    const host = addAccount('acc-seed-host');
    const guest = addAccount('acc-seed-guest');

    const sHost = await connectClient('acc-seed-host');
    register(sHost, 'Chủ Phòng');
    const createdPromise = waitEvent<any>(sHost, 'room:created');
    sHost.emit('room:create', { userId: host.profileId });
    const created = await createdPromise;

    const sGuest = await connectClient('acc-seed-guest');
    register(sGuest, 'Khách');
    const joinedPromise = waitEvent<any>(sHost, 'room:state', 6_000,
      (d) => d.roomCode === created.roomCode && d.players.length === 2);
    sGuest.emit('room:join', { userId: guest.profileId, roomCode: created.roomCode });
    await joinedPromise;

    const turnPromise = waitEvent<any>(sHost, 'turn:start');
    sHost.emit('room:start', { roomCode: created.roomCode });
    const turn = await turnPromise;
    expect(turn).not.toHaveProperty('openingWord');
    expect(turn).not.toHaveProperty('openingLevel');

    // Resync của chủ phòng giữa ván → snapshot không kèm chainMeta.
    const sHost2 = await connectClient('acc-seed-host');
    const statePromise = waitEvent<any>(sHost2, 'match:state', 6_000,
      (d) => d.matchId === turn.matchId);
    register(sHost2, 'Chủ Phòng');
    const state = await statePromise;
    expect(state).not.toHaveProperty('chainMeta');
  }, 20_000);
});
