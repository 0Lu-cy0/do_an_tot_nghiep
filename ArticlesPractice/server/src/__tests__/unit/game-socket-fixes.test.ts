/**
 * Test tích hợp tầng socket cho đợt sửa theo rà soát game 2026-10-23 —
 * chạy attachWordChainGame THẬT trên HTTP server tạm + socket.io-client
 * THẬT, chỉ mock DB (pool) và getTokenVersion theo đúng mẫu DB giả của
 * gating.test.ts. Các mục được kiểm chứng end-to-end ở tầng handler:
 * - N-1: socket mới register thay thế socket cũ → sau 15s ân hạn, người
 *   chơi KHÔNG bị loại oan (chờ thật qua mốc 15s).
 * - N-2: 'match:end' của Đấu hạng đơn mang rpBefore/rpDelta/rpAfter
 *   đúng số liệu DB + bảng delta.
 * - T-2: 'queue:leave' ở Học từ mới huỷ hẳn ván — reconnect không bị
 *   resync kéo lại, ván không được lưu.
 * - T-3: reconnect khi đang ở phòng chờ → socket mới nhận 'room:state'
 *   và nghe được các phát sóng phòng tiếp theo.
 * - T-4: flood chat bị chặn ở 5 tin/5s + có lỗi CHAT_RATE_LIMITED.
 * - T-5: 'match:state' khi resync mang hintsUsed của chính người chơi.
 * - T-6: socket cũ nhận 'session:replaced'; client tôn trọng sự kiện
 *   đó (ngắt hẳn) thì socket mới giữ phiên ổn định, không bị đá ngược.
 * - B15: 'match:state' khi resync mang pausedTurn của lượt đang pause
 *   ở vocab_practice (null khi không pause).
 */
import { describe, it, expect, vi, beforeAll, afterAll, afterEach } from 'vitest';
import http from 'http';
import type { AddressInfo } from 'net';
import { io as ioClient, type Socket as ClientSocket } from 'socket.io-client';
import { attachWordChainGame } from '../../game/index';
import { stopQueueChecker } from '../../game/matchmaking';
import { signToken } from '../../auth/jwt';

// ─── DB giả ─────────────────────────────────────────────────

interface TestProfile { profileId: string; rp: number }

const profilesByAccount = new Map<string, TestProfile>();
const savedSessionIds: string[] = [];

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
  if (sql.includes('SELECT word FROM word_definitions')) {
    return { rows: [] };
  }
  return { rows: [] };
}

function routeClientQuery(sql: string, params: any[] = []): { rows: any[] } {
  if (sql.includes('INSERT INTO game_sessions')) {
    const matchId = params[0] as string;
    if (savedSessionIds.includes(matchId)) return { rows: [] }; // ON CONFLICT DO NOTHING
    savedSessionIds.push(matchId);
    return { rows: [{ id: matchId }] };
  }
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

async function connectClient(accountId: string, opts: { reconnection?: boolean } = {}): Promise<ClientSocket> {
  const socket = ioClient(`http://127.0.0.1:${port}`, {
    auth: { token: tokenFor(accountId) },
    transports: ['websocket'],
    reconnection: opts.reconnection ?? false,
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

/** Thu thập mọi lần xuất hiện của một sự kiện trong cửa sổ thời gian. */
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

// ─── T-5 + luồng vocab cơ bản ───────────────────────────────

describe('T-5 — match:state khi resync mang hintsUsed của chính người chơi', () => {
  it('dùng 1 gợi ý → reconnect → snapshot báo hintsUsed = 1', async () => {
    const profile = addAccount('acc-t5', 100);
    const s1 = await connectClient('acc-t5');
    register(s1, 'Người T5');

    const startPromise = waitEvent<any>(s1, 'match:start');
    s1.emit('queue:join', { userId: profile.profileId, mode: 'vocab_practice' });
    const start = await startPromise;
    expect(start.mode).toBe('vocab_practice');

    // Lượt đầu của ván vocab thuộc về người chơi (ghế đầu) — xin gợi ý.
    const hintPromise = waitEvent<any>(s1, 'hint:reveal');
    s1.emit('hint:request', { matchId: start.matchId });
    await hintPromise;

    // Socket mới cùng tài khoản → register → resync snapshot.
    const s2 = await connectClient('acc-t5');
    const statePromise = waitEvent<any>(s2, 'match:state');
    register(s2, 'Người T5');
    const state = await statePromise;
    expect(state.matchId).toBe(start.matchId);
    expect(state.hintsUsed).toBe(1);
  }, 20_000);
});

// ─── B15: resync đúng lúc pause ────────────────────────────
// Snapshot 'match:state' phải mang trạng thái pause của lượt hiện tại
// (trước đây không mang → sau F5, FE nhận deadline cũ đã qua trong khi
// server vẫn đóng băng lượt). Trường cộng thêm: pausedTurn =
// { playerId, turnId, remainingMs } khi đang pause, null khi không.

describe('B15 — match:state khi resync mang pausedTurn của lượt đang pause', () => {
  it('pause một lượt vocab_practice rồi register lại → snapshot chứa pausedTurn đúng', async () => {
    const profile = addAccount('acc-b15-paused', 100);
    const s1 = await connectClient('acc-b15-paused');
    register(s1, 'Người B15 Pause');

    const startPromise = waitEvent<any>(s1, 'match:start');
    s1.emit('queue:join', { userId: profile.profileId, mode: 'vocab_practice' });
    const start = await startPromise;
    expect(start.mode).toBe('vocab_practice');

    // Pause lượt hiện tại (lượt đầu thuộc về người chơi) và chờ xác
    // nhận 'turn:paused' — remainingMs/turnId trong sự kiện này chính
    // là giá trị đã đóng băng phía server.
    const pausedPromise = waitEvent<any>(s1, 'turn:paused');
    s1.emit('turn:pause', { matchId: start.matchId });
    const paused = await pausedPromise;
    expect(typeof paused.turnId).toBe('number');
    expect(typeof paused.remainingMs).toBe('number');

    // Socket mới cùng tài khoản → register → resync snapshot.
    const s2 = await connectClient('acc-b15-paused');
    const statePromise = waitEvent<any>(s2, 'match:state');
    register(s2, 'Người B15 Pause');
    const state = await statePromise;
    expect(state.matchId).toBe(start.matchId);
    expect(state.turnId).toBe(paused.turnId);
    expect(state.pausedTurn).toEqual({
      playerId: profile.profileId,
      turnId: paused.turnId,
      remainingMs: paused.remainingMs,
    });
  }, 20_000);

  it('không pause → snapshot mang pausedTurn = null', async () => {
    const profile = addAccount('acc-b15-unpaused', 100);
    const s1 = await connectClient('acc-b15-unpaused');
    register(s1, 'Người B15 Thường');

    const startPromise = waitEvent<any>(s1, 'match:start');
    s1.emit('queue:join', { userId: profile.profileId, mode: 'vocab_practice' });
    const start = await startPromise;

    const s2 = await connectClient('acc-b15-unpaused');
    const statePromise = waitEvent<any>(s2, 'match:state');
    register(s2, 'Người B15 Thường');
    const state = await statePromise;
    expect(state.matchId).toBe(start.matchId);
    expect(state.pausedTurn).toBeNull();
  }, 20_000);
});

// ─── T-2 ────────────────────────────────────────────────────

describe('T-2 — queue:leave huỷ hẳn ván Học từ mới', () => {
  it('huỷ ở màn chờ → reconnect không bị kéo lại ván, ván không được lưu', async () => {
    const profile = addAccount('acc-t2', 100);
    const s1 = await connectClient('acc-t2');
    register(s1, 'Người T2');

    const startPromise = waitEvent<any>(s1, 'match:start');
    s1.emit('queue:join', { userId: profile.profileId, mode: 'vocab_practice' });
    const start = await startPromise;

    s1.emit('queue:leave');
    await sleep(300);
    s1.disconnect();
    await sleep(100);

    // Reconnect + register: nếu ván chưa bị huỷ thật, server sẽ resync
    // bằng 'match:state' gần như ngay lập tức.
    const s2 = await connectClient('acc-t2');
    const statesPromise = collectEvents<any>(s2, 'match:state', 1_200);
    register(s2, 'Người T2');
    const states = await statesPromise;
    expect(states).toHaveLength(0);

    // Ván bị huỷ không được lưu như một ván hoàn thành.
    expect(savedSessionIds).not.toContain(start.matchId);
  }, 20_000);
});

// ─── N-1 ────────────────────────────────────────────────────

describe('N-1 — reconnect thắng cuộc đua không bị loại oan sau 15s', () => {
  it('socket mới thay thế → qua mốc 15s vẫn ở trong ván (không player:eliminated)', async () => {
    const profile = addAccount('acc-n1', 100);
    const s1 = await connectClient('acc-n1');
    register(s1, 'Người N1');

    const startPromise = waitEvent<any>(s1, 'match:start');
    s1.emit('queue:join', { userId: profile.profileId, mode: 'vocab_practice' });
    await startPromise;

    // Socket mới cùng tài khoản register → đá socket cũ (cuộc đua mà
    // bản cũ thua: disconnect của socket cũ đặt timer loại vô điều kiện).
    const s2 = await connectClient('acc-n1');
    const statePromise = waitEvent<any>(s2, 'match:state');
    register(s2, 'Người N1');
    const state = await statePromise;
    expect(state.players.some((p: any) => p.id === profile.profileId)).toBe(true);

    // Chờ qua mốc ân hạn 15s: bản lỗi phát 'player:eliminated' cho
    // chính người chơi này; bản sửa thì không (mất 1 mạng vì hết giờ
    // lượt đầu là hợp lệ — chỉ kiểm tra không bị LOẠI).
    const eliminated = await collectEvents<any>(s2, 'player:eliminated', 17_000);
    expect(eliminated.filter((e: any) => e.userId === profile.profileId)).toHaveLength(0);
    const me = state.players.find((p: any) => p.id === profile.profileId);
    expect(me.eliminated).toBe(false);
  }, 30_000);
});

// ─── T-6 ────────────────────────────────────────────────────

describe('T-6 — session:replaced: socket cũ được báo và dừng hẳn, socket mới giữ phiên', () => {
  it('socket cũ nhận session:replaced; client ngắt hẳn theo sự kiện → socket mới không bị đá ngược', async () => {
    addAccount('acc-t6', 100);
    const s1 = await connectClient('acc-t6', { reconnection: true });
    register(s1, 'Người T6');

    // Mô phỏng FE bản mới: nhận 'session:replaced' là ngắt hẳn phía
    // client (socket.io-client khi đó không tự reconnect tranh lại).
    const replacedPromise = waitEvent<any>(s1, 'session:replaced');
    s1.on('session:replaced', () => { s1.disconnect(); });

    const s2 = await connectClient('acc-t6');
    register(s2, 'Người T6');

    const replaced = await replacedPromise;
    expect(typeof replaced.message).toBe('string');

    // Trong cửa sổ đủ cho vài vòng reconnect (mặc định bắt đầu ~1s),
    // socket mới không hề bị thay thế ngược và vẫn dùng được phiên
    // (chat toàn cục gửi/nhận được).
    const s2ReplacedPromise = collectEvents<any>(s2, 'session:replaced', 3_500);
    const chatPromise = waitEvent<any>(s2, 'chat:message', 3_000, (m) => m.message === 'phien on dinh');
    s2.emit('chat:send', { channel: 'global', message: 'phien on dinh' });
    await chatPromise;
    expect(await s2ReplacedPromise).toHaveLength(0);
    expect(s2.connected).toBe(true);
    expect(s1.connected).toBe(false);
  }, 20_000);
});

// ─── T-3 ────────────────────────────────────────────────────

describe('T-3 — reconnect ở phòng chờ: nối lại kênh phòng + nhận room:state', () => {
  it('socket mới của khách nhận room:state ngay và nghe được phát sóng phòng sau đó', async () => {
    const host = addAccount('acc-t3-host', 100);
    const guest = addAccount('acc-t3-guest', 100);
    addAccount('acc-t3-third', 100);

    const sHost = await connectClient('acc-t3-host');
    register(sHost, 'Chủ Phòng');
    const createdPromise = waitEvent<any>(sHost, 'room:created');
    sHost.emit('room:create', { userId: host.profileId });
    const created = await createdPromise;
    const roomCode = created.roomCode as string;

    const sGuest = await connectClient('acc-t3-guest');
    register(sGuest, 'Khách Phòng');
    const guestStatePromise = waitEvent<any>(sGuest, 'room:state');
    sGuest.emit('room:join', { userId: guest.profileId, roomCode });
    const guestState = await guestStatePromise;
    expect(guestState.players).toHaveLength(2);

    // Khách chớp mạng: socket mới cùng tài khoản register → phải nhận
    // lại room:state của phòng chờ (bản cũ: không join lại kênh phòng,
    // không snapshot — màn hình đóng băng).
    const sGuest2 = await connectClient('acc-t3-guest');
    const resyncPromise = waitEvent<any>(sGuest2, 'room:state', 6_000, (s) => s.roomCode === roomCode);
    register(sGuest2, 'Khách Phòng');
    const resynced = await resyncPromise;
    expect(resynced.hostId).toBe(host.profileId);
    expect(resynced.players.map((p: any) => p.id)).toContain(guest.profileId);

    // Người thứ ba vào phòng → phát sóng room:state phải tới được
    // socket mới của khách (bằng chứng đã join lại kênh phòng thật).
    const sThird = await connectClient('acc-t3-third');
    register(sThird, 'Người Thứ Ba');
    const broadcastPromise = waitEvent<any>(sGuest2, 'room:state', 6_000, (s) => s.players.length === 3);
    sThird.emit('room:join', { userId: 'prof-acc-t3-third', roomCode });
    const broadcast = await broadcastPromise;
    expect(broadcast.players).toHaveLength(3);
  }, 25_000);
});

// ─── T-4 ────────────────────────────────────────────────────

describe('T-4 — rate limit chat phía server', () => {
  it('flood 7 tin liên tục: chỉ 5 tin được phát, người gửi nhận lỗi CHAT_RATE_LIMITED', async () => {
    addAccount('acc-t4-sender', 100);
    addAccount('acc-t4-receiver', 100);
    const sender = await connectClient('acc-t4-sender');
    register(sender, 'Người Gửi');
    const receiver = await connectClient('acc-t4-receiver');
    register(receiver, 'Người Nhận');

    const messagesPromise = collectEvents<any>(receiver, 'chat:message', 1_500);
    const errorsPromise = collectEvents<any>(sender, 'error', 1_500);
    for (let i = 0; i < 7; i++) {
      sender.emit('chat:send', { channel: 'global', message: `tin so ${i}` });
    }
    const messages = await messagesPromise;
    const floodFromSender = messages.filter((m) => m.from.displayName === 'Người Gửi');
    expect(floodFromSender).toHaveLength(5);

    const errors = await errorsPromise;
    expect(errors.some((e) => e.code === 'CHAT_RATE_LIMITED')).toBe(true);
  }, 20_000);
});

// ─── N-2 ────────────────────────────────────────────────────

describe('N-2 — match:end của Đấu hạng đơn mang RP đúng', () => {
  it('payload có rpBefore/rpDelta/rpAfter khớp DB và bảng delta theo placement', async () => {
    const accounts = ['acc-r1', 'acc-r2', 'acc-r3', 'acc-r4', 'acc-r5'];
    const profiles = accounts.map((a, i) => addAccount(a, i === 0 ? 100 : 200));

    const sockets: ClientSocket[] = [];
    for (let i = 0; i < 5; i++) {
      const s = await connectClient(accounts[i]);
      register(s, `Hạng ${i + 1}`);
      sockets.push(s);
    }

    const startPromise = waitEvent<any>(sockets[0], 'match:start', 10_000);
    for (let i = 0; i < 5; i++) {
      sockets[i].emit('queue:join', { userId: profiles[i].profileId, mode: 'solo_rank' });
    }
    const start = await startPromise;
    expect(start.mode).toBe('solo_rank');

    // Bốn người rời ván lần lượt (có giãn cách để thứ tự loại xác
    // định): người rời đầu → hạng 5, tiếp theo 4, 3, 2; người ở lại
    // thắng (hạng 1). Người ở lại nhận match:end với đủ RP mọi người.
    const endPromise = waitEvent<any>(sockets[0], 'match:end', 10_000);
    for (let i = 1; i < 5; i++) {
      sockets[i].emit('match:leave', { matchId: start.matchId });
      await sleep(60);
    }
    const end = await endPromise;
    const byId = new Map<string, any>(end.results.map((r: any) => [r.userId, r]));

    // Người thắng: RP 100 → +30 → 130.
    expect(byId.get(profiles[0].profileId)).toMatchObject({ placement: 1, rpBefore: 100, rpDelta: 30, rpAfter: 130 });
    // Người rời đầu tiên: hạng 5 → −15: 200 → 185.
    expect(byId.get(profiles[1].profileId)).toMatchObject({ placement: 5, rpBefore: 200, rpDelta: -15, rpAfter: 185 });
    // Người rời cuối: hạng 2 → +15: 200 → 215.
    expect(byId.get(profiles[4].profileId)).toMatchObject({ placement: 2, rpBefore: 200, rpDelta: 15, rpAfter: 215 });
    // Mọi người thật đều có đủ ba trường; rpBefore + rpDelta = rpAfter.
    for (const p of profiles) {
      const r = byId.get(p.profileId);
      expect(r.rpBefore + r.rpDelta).toBe(r.rpAfter);
    }
  }, 30_000);
});
