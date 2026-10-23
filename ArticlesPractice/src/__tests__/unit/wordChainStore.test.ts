/**
 * Test khoá đường đặt chữ cái bắt buộc (requiredLetter) + dữ kiện đồng
 * hồ lượt trong wordChainStore (lỗi placeholder `bắt đầu bằng ""`).
 *
 * Gốc lỗi: server phát 'match:start' với wordChain RỖNG (sự kiện phát
 * trước khi startGame chèn từ mở đầu) và component tự suy chữ cái từ
 * wordChain → lượt đầu tiên chữ cái là ''. Nay store là nguồn duy nhất
 * và luôn lấy từ dữ liệu server:
 *  - 'turn:start' kèm trường requiredLetter (kể cả lượt đầu, chain rỗng);
 *  - 'word:accepted' mang chuỗi đầy đủ;
 *  - 'match:state' (resync/reconnect) kèm requiredLetter trong snapshot,
 *    server cũ thiếu trường thì suy từ chính snapshot chain;
 *  - 'match:start' phải xoá chữ cái của trận trước.
 * Kèm theo: turnDurationMs + serverClockOffsetMs được ghi từ cùng các
 * sự kiện đó để GameTimer kẹp/hiệu chỉnh đồng hồ.
 */
import { describe, it, expect, beforeEach } from 'vitest';
import { useWordChainStore, lastLetterOfChain } from '../../stores/wordChainStore';

type Handler = (data: any) => void;

function makeFakeSocket() {
  const handlers = new Map<string, Handler>();
  return {
    handlers,
    socket: {
      on: (event: string, fn: Handler) => {
        handlers.set(event, fn);
      },
      emit: () => undefined,
    } as any,
  };
}

function fire(handlers: Map<string, Handler>, event: string, data: any) {
  const fn = handlers.get(event);
  expect(fn, `handler cho sự kiện ${event} phải tồn tại`).toBeDefined();
  fn!(data);
}

describe('lastLetterOfChain', () => {
  it('chuỗi rỗng → "", từ cuối quyết định chữ, viết hoa', () => {
    expect(lastLetterOfChain([])).toBe('');
    expect(lastLetterOfChain(['river'])).toBe('R');
    expect(lastLetterOfChain(['river', 'ran', 'nut'])).toBe('T');
  });
});

describe('wordChainStore — requiredLetter & dữ kiện đồng hồ từ sự kiện server', () => {
  let handlers: Map<string, Handler>;

  beforeEach(() => {
    const fake = makeFakeSocket();
    handlers = fake.handlers;
    useWordChainStore.setState({
      socket: fake.socket,
      user: { id: 'u1' } as any,
      wordChain: [],
      currentTurnUserId: null,
      turnDeadline: 0,
      requiredLetter: '',
      turnDurationMs: 0,
      serverClockOffsetMs: 0,
      pendingWord: null,
      hintWords: [],
      presenceByPlayer: {},
    });
    useWordChainStore.getState()._setupSocketListeners();
  });

  it("lượt ĐẦU: 'turn:start' kèm requiredLetter → chữ cái đúng dù wordChain còn rỗng", () => {
    // Đúng hình dạng lỗi gốc: match:start đã set wordChain = [] và từ
    // mở đầu không bao giờ tới qua chain; turn:start là nơi chữ cái về.
    fire(handlers, 'turn:start', {
      matchId: 'm1',
      userId: 'u1',
      deadline: 2_000_000,
      turnDurationMs: 10_000,
      serverNow: 1_990_000,
      requiredLetter: 'e',
    });
    const s = useWordChainStore.getState();
    expect(s.requiredLetter).toBe('E');
    expect(s.currentTurnUserId).toBe('u1');
    expect(s.turnDeadline).toBe(2_000_000);
    expect(s.turnDurationMs).toBe(10_000);
    // offset = serverNow − Date.now() tại lúc nhận (xấp xỉ 1_990_000 − now)
    expect(Math.abs(s.serverClockOffsetMs - (1_990_000 - Date.now()))).toBeLessThan(1_000);
  });

  it("'turn:start' từ server CŨ (không kèm trường mới) → fallback suy từ chain hiện có, giữ nguyên duration/offset cũ", () => {
    useWordChainStore.setState({ wordChain: ['river'], turnDurationMs: 15_000, serverClockOffsetMs: 123 });
    fire(handlers, 'turn:start', { matchId: 'm1', userId: 'u2', deadline: 2_000_000 });
    const s = useWordChainStore.getState();
    expect(s.requiredLetter).toBe('R');
    expect(s.turnDurationMs).toBe(15_000);
    expect(s.serverClockOffsetMs).toBe(123);
  });

  it("'word:accepted' → chữ cái cập nhật theo từ cuối của chuỗi server gửi", () => {
    fire(handlers, 'word:accepted', {
      matchId: 'm1',
      userId: 'u2',
      word: 'ran',
      chain: ['river', 'ran'],
    });
    const s = useWordChainStore.getState();
    expect(s.wordChain).toEqual(['river', 'ran']);
    expect(s.requiredLetter).toBe('N');
  });

  it("resync 'match:state' kèm requiredLetter → chữ cái + deadline + duration + offset đều được đặt lại", () => {
    fire(handlers, 'match:state', {
      matchId: 'm1',
      mode: 'vocab_practice',
      roomCode: null,
      wordChain: ['apple', 'elephant'],
      players: [{ id: 'u1', displayName: 'A', avatar: '😀', isBot: false, lives: 2, eliminated: false, wordsCount: 1 }],
      currentPlayerId: 'u1',
      deadline: 3_000_000,
      requiredLetter: 't',
      turnDurationMs: 15_000,
      serverNow: 2_995_000,
    });
    const s = useWordChainStore.getState();
    expect(s.requiredLetter).toBe('T');
    expect(s.currentTurnUserId).toBe('u1');
    expect(s.turnDeadline).toBe(3_000_000);
    expect(s.turnDurationMs).toBe(15_000);
    expect(s.myLives).toBe(2);
    expect(Math.abs(s.serverClockOffsetMs - (2_995_000 - Date.now()))).toBeLessThan(1_000);
  });

  it("resync 'match:state' từ server CŨ (thiếu requiredLetter) → suy từ snapshot chain đầy đủ", () => {
    fire(handlers, 'match:state', {
      matchId: 'm1',
      mode: 'solo_rank',
      roomCode: null,
      wordChain: ['sun'],
      players: [],
      currentPlayerId: 'u2',
      deadline: 3_000_000,
    });
    expect(useWordChainStore.getState().requiredLetter).toBe('N');
  });

  it("'match:start' → xoá chữ cái/lượt của trận trước, chờ 'turn:start' đặt lại", () => {
    useWordChainStore.setState({
      requiredLetter: 'Z',
      currentTurnUserId: 'u9',
      turnDeadline: 9_999_999,
      turnDurationMs: 15_000,
    });
    fire(handlers, 'match:start', {
      matchId: 'm2',
      players: [],
      wordChain: [],
      mode: 'solo_rank',
    });
    const s = useWordChainStore.getState();
    expect(s.requiredLetter).toBe('');
    expect(s.currentTurnUserId).toBeNull();
    expect(s.turnDeadline).toBe(0);
    expect(s.turnDurationMs).toBe(0);
  });
});

// ─── Đợt sửa theo rà soát 2026-10-23 (FE) ───────────────────
// T-5: 'match:state' mang hintsUsed → store khôi phục đúng số gợi ý
// đã dùng sau reconnect/F5 (trước đây luôn về 0, nút Gợi ý hiện lại
// "(3 lần còn)" sai thực tế).
// T-6: 'session:replaced' → bật cờ sessionReplaced, hạ connected ngay
// và ngắt socket phía client để không tự reconnect đá ngược tab mới.

describe('wordChainStore — T-5 hintsUsed khi resync & T-6 session:replaced', () => {
  let handlers: Map<string, Handler>;
  let disconnectCalls: number;

  beforeEach(() => {
    disconnectCalls = 0;
    handlers = new Map<string, Handler>();
    const fakeSocket = {
      on: (event: string, fn: Handler) => { handlers.set(event, fn); },
      emit: () => undefined,
      disconnect: () => { disconnectCalls++; },
    } as any;
    useWordChainStore.setState({
      socket: fakeSocket,
      user: { id: 'u1' } as any,
      hintsUsed: 0,
      sessionReplaced: false,
      connected: true,
    });
    useWordChainStore.getState()._setupSocketListeners();
  });

  it("T-5: 'match:state' kèm hintsUsed → khôi phục đúng số gợi ý đã dùng", () => {
    fire(handlers, 'match:state', {
      matchId: 'm1',
      mode: 'vocab_practice',
      roomCode: null,
      wordChain: ['apple'],
      players: [{ id: 'u1', displayName: 'A', avatar: '😀', isBot: false, lives: 3, eliminated: false, wordsCount: 0 }],
      currentPlayerId: 'u1',
      deadline: 3_000_000,
      hintsUsed: 2,
    });
    expect(useWordChainStore.getState().hintsUsed).toBe(2);
  });

  it("T-5: 'match:state' từ server CŨ (thiếu hintsUsed) → giữ nguyên số hiện tại", () => {
    useWordChainStore.setState({ hintsUsed: 1 });
    fire(handlers, 'match:state', {
      matchId: 'm1',
      mode: 'solo_rank',
      roomCode: null,
      wordChain: ['sun'],
      players: [],
      currentPlayerId: 'u2',
      deadline: 3_000_000,
    });
    expect(useWordChainStore.getState().hintsUsed).toBe(1);
  });

  it("T-6: 'session:replaced' → sessionReplaced=true, connected=false, socket bị ngắt phía client", () => {
    fire(handlers, 'session:replaced', { message: 'Game đã được mở ở tab/phiên khác.' });
    const s = useWordChainStore.getState();
    expect(s.sessionReplaced).toBe(true);
    expect(s.connected).toBe(false);
    expect(disconnectCalls).toBe(1);
  });
});
