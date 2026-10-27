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

// ─── Đội 8 (2026-10-24): sendChat không nuốt tin khi chưa kết nối ───
// Đúng phát hiện H-6 của bản rà soát: trước đây sendChat không kiểm
// tra socket.connected (chưa có socket thì return lặng) và ChatPanel
// xoá ô nhập ngay sau khi gọi gửi → tin gửi lúc mất kết nối biến mất
// mà người gửi tưởng đã gửi. Nay sendChat:
//  - chưa kết nối → KHÔNG emit, đặt socketError mã NOT_CONNECTED
//    (kênh lỗi hiện hữu của store) và trả false — ChatPanel dựa vào
//    false này để GIỮ LẠI nội dung ô nhập cho người dùng gửi lại;
//  - đã kết nối → emit 'chat:send' đúng payload/kênh như cũ, trả true.

describe('wordChainStore — sendChat theo trạng thái kết nối (H-6)', () => {
  type EmitCall = { event: string; payload: any };
  let emitCalls: EmitCall[];

  function setFakeSocket(connected: boolean | null) {
    emitCalls = [];
    if (connected === null) {
      useWordChainStore.setState({ socket: null, socketError: null });
      return;
    }
    const fakeSocket = {
      connected,
      on: () => undefined,
      emit: (event: string, payload: any) => {
        emitCalls.push({ event, payload });
      },
    } as any;
    useWordChainStore.setState({ socket: fakeSocket, socketError: null });
  }

  beforeEach(() => {
    useWordChainStore.setState({ socket: null, socketError: null });
  });

  it('chưa có socket → không emit được, trả false, socketError NOT_CONNECTED (nơi gọi giữ nội dung)', () => {
    setFakeSocket(null);
    const ok = useWordChainStore.getState().sendChat('global', 'xin chào');
    expect(ok).toBe(false);
    const s = useWordChainStore.getState();
    expect(s.socketError?.code).toBe('NOT_CONNECTED');
    expect(s.socketError?.message).toContain('Chưa kết nối');
  });

  it('socket có nhưng chưa kết nối (connected=false) → KHÔNG emit, trả false, có lỗi', () => {
    setFakeSocket(false);
    const ok = useWordChainStore.getState().sendChat('room', 'đợi tui với', 'ABC123', 'm1');
    expect(ok).toBe(false);
    expect(emitCalls).toHaveLength(0);
    expect(useWordChainStore.getState().socketError?.code).toBe('NOT_CONNECTED');
  });

  it("đã kết nối, kênh global → emit 'chat:send' đúng payload như cũ, trả true, không đặt lỗi", () => {
    setFakeSocket(true);
    const ok = useWordChainStore.getState().sendChat('global', 'hello');
    expect(ok).toBe(true);
    expect(emitCalls).toHaveLength(1);
    expect(emitCalls[0].event).toBe('chat:send');
    expect(emitCalls[0].payload).toEqual({
      channel: 'global',
      roomCode: undefined,
      matchId: undefined,
      message: 'hello',
    });
    expect(useWordChainStore.getState().socketError).toBeNull();
  });

  it("đã kết nối, kênh room kèm roomCode + matchId → emit đúng kênh phòng/trận như cũ, trả true", () => {
    setFakeSocket(true);
    const ok = useWordChainStore.getState().sendChat('room', 'gg', 'XYZ789', 'm42');
    expect(ok).toBe(true);
    expect(emitCalls).toHaveLength(1);
    expect(emitCalls[0].event).toBe('chat:send');
    expect(emitCalls[0].payload).toEqual({
      channel: 'room',
      roomCode: 'XYZ789',
      matchId: 'm42',
      message: 'gg',
    });
    expect(useWordChainStore.getState().socketError).toBeNull();
  });
});

// ─── Tự khép lượt khi 'word:accepted' là từ của chính mình ────
// Server phát 'word:accepted' TRƯỚC 'turn:start' của lượt kế. Trước
// đây handler chỉ cập nhật chuỗi/chữ cái mà không khép lượt → một
// khung hình lẫn trạng thái (currentTurnUserId vẫn là mình +
// turnDeadline CŨ + chữ cái đã MỚI) làm khung "Lượt của bạn!" chớp
// với số giây của lượt đã qua sau mỗi lần nộp từ. Nay: từ của mình
// được chấp nhận → currentTurnUserId=null, turnDeadline=0 (trung
// tính) ngay, chờ 'turn:start'/'match:end'/'match:state' ghi đè.

describe("wordChainStore — 'word:accepted' của mình tự khép lượt (chớp 'Lượt của bạn!')", () => {
  let handlers: Map<string, Handler>;

  beforeEach(() => {
    const fake = makeFakeSocket();
    handlers = fake.handlers;
    useWordChainStore.setState({
      socket: fake.socket,
      user: { id: 'u1' } as any,
      screen: 'game',
      matchId: 'm1',
      wordChain: ['river', 'ran'],
      players: [
        { id: 'u1', displayName: 'Mình', avatar: '😀', isBot: false, lives: 3, eliminated: false, wordsCount: 1 },
        { id: 'u2', displayName: 'Bot', avatar: '🤖', isBot: true, lives: 3, eliminated: false, wordsCount: 1 },
      ] as any,
      currentTurnUserId: 'u1',
      turnDeadline: 2_000_000,
      requiredLetter: 'N',
      pendingWord: null,
      hintWords: [],
      presenceByPlayer: {},
      results: [],
      resultWordChain: [],
    });
    useWordChainStore.getState()._setupSocketListeners();
  });

  it("ca chính: từ của mình được chấp nhận → hết lượt ngay (null/0) dù 'turn:start' chưa tới; 'turn:start' sau đó ghi đè bình thường", () => {
    useWordChainStore.setState({ pendingWord: 'nut' });
    fire(handlers, 'word:accepted', {
      matchId: 'm1',
      userId: 'u1',
      word: 'nut',
      chain: ['river', 'ran', 'nut'],
    });
    const s = useWordChainStore.getState();
    // Đã khép lượt: GameScreen suy isMyTurn=false, GameTimer về trung
    // tính — nhưng chuỗi + chữ cái mới phải cập nhật như cũ.
    expect(s.currentTurnUserId).toBeNull();
    expect(s.turnDeadline).toBe(0);
    expect(s.wordChain).toEqual(['river', 'ran', 'nut']);
    expect(s.requiredLetter).toBe('T');
    expect(s.pendingWord).toBeNull();

    fire(handlers, 'turn:start', {
      matchId: 'm1',
      userId: 'u2',
      deadline: 3_000_000,
      requiredLetter: 't',
    });
    const s2 = useWordChainStore.getState();
    expect(s2.currentTurnUserId).toBe('u2');
    expect(s2.turnDeadline).toBe(3_000_000);
    expect(s2.requiredLetter).toBe('T');
  });

  it("từ của NGƯỜI KHÁC được chấp nhận → KHÔNG khép lượt hiện tại (giữ nguyên hành vi cũ)", () => {
    useWordChainStore.setState({ currentTurnUserId: 'u2', turnDeadline: 2_500_000 });
    fire(handlers, 'word:accepted', {
      matchId: 'm1',
      userId: 'u2',
      word: 'nut',
      chain: ['river', 'ran', 'nut'],
    });
    const s = useWordChainStore.getState();
    expect(s.currentTurnUserId).toBe('u2');
    expect(s.turnDeadline).toBe(2_500_000);
    expect(s.wordChain).toEqual(['river', 'ran', 'nut']);
  });

  it("ca biên (a): từ chấp nhận là từ kết thúc ván → 'match:end' tới thay 'turn:start', store về màn kết quả đúng, không kẹt trung tính", () => {
    useWordChainStore.setState({ pendingWord: 'nut' });
    fire(handlers, 'word:accepted', {
      matchId: 'm1',
      userId: 'u1',
      word: 'nut',
      chain: ['river', 'ran', 'nut'],
    });
    expect(useWordChainStore.getState().currentTurnUserId).toBeNull();

    fire(handlers, 'match:end', {
      results: [
        { userId: 'u1', isBot: false, placement: 1, wordsCount: 2 },
        { userId: 'u2', isBot: true, placement: 2, wordsCount: 1 },
      ],
      wordChain: ['river', 'ran', 'nut'],
    });
    const s = useWordChainStore.getState();
    expect(s.screen).toBe('results');
    expect(s.results).toHaveLength(2);
    expect(s.results[0].placement).toBe(1);
    expect(s.resultWordChain).toEqual(['river', 'ran', 'nut']);
    expect(s.pendingWord).toBeNull();
  });

  it("ca biên (b): resync 'match:state' sau nhịp trung tính → ghi đè lượt/deadline theo snapshot, không giữ null/0", () => {
    fire(handlers, 'word:accepted', {
      matchId: 'm1',
      userId: 'u1',
      word: 'nut',
      chain: ['river', 'ran', 'nut'],
    });
    expect(useWordChainStore.getState().currentTurnUserId).toBeNull();
    expect(useWordChainStore.getState().turnDeadline).toBe(0);

    fire(handlers, 'match:state', {
      matchId: 'm1',
      mode: 'solo_rank',
      roomCode: null,
      wordChain: ['river', 'ran', 'nut'],
      players: [
        { id: 'u1', displayName: 'Mình', avatar: '😀', isBot: false, lives: 3, eliminated: false, wordsCount: 2 },
        { id: 'u2', displayName: 'Bot', avatar: '🤖', isBot: true, lives: 3, eliminated: false, wordsCount: 1 },
      ],
      currentPlayerId: 'u2',
      deadline: 4_000_000,
      requiredLetter: 't',
    });
    const s = useWordChainStore.getState();
    expect(s.screen).toBe('game');
    expect(s.currentTurnUserId).toBe('u2');
    expect(s.turnDeadline).toBe(4_000_000);
    expect(s.requiredLetter).toBe('T');
  });
});

// ─── Đợt A (2026-10-25): công bằng ván đấu phía FE ──────────
// Hợp đồng mới với server: 'turn:start' kèm turnId (+ resumed:true
// khi phát lại sau pause), client nộp từ kèm turnId, server bác từ
// của lượt cũ bằng STALE_TURN, 'life:lost' kèm turnId, và pause chỉ
// ở ván luyện bot qua 'turn:pause'/'turn:resume'/'turn:paused'.

describe('wordChainStore — Đợt A: turnId, STALE_TURN, vòng đời banner hết giờ, pause', () => {
  type EmitCall = { event: string; payload: any };
  let handlers: Map<string, Handler>;
  let emitCalls: EmitCall[];

  beforeEach(() => {
    handlers = new Map<string, Handler>();
    emitCalls = [];
    const fakeSocket = {
      on: (event: string, fn: Handler) => { handlers.set(event, fn); },
      emit: (event: string, payload: any) => { emitCalls.push({ event, payload }); },
      connected: true,
    } as any;
    useWordChainStore.setState({
      socket: fakeSocket,
      user: { id: 'u1' } as any,
      screen: 'game',
      matchId: 'm1',
      gameMode: 'vocab_practice',
      players: [
        { id: 'u1', displayName: 'Mình', avatar: '😀', isBot: false, lives: 3 },
        { id: 'u2', displayName: 'Bot', avatar: '🤖', isBot: true, lives: 3 },
      ] as any,
      wordChain: [],
      chainMeta: [],
      currentSegment: 1,
      currentTurnUserId: 'u1',
      currentTurnId: null,
      turnDeadline: 0,
      turnPaused: false,
      pausedRemainingMs: null,
      timeoutRuleExplained: false,
      lastAcceptedWord: null,
      lastAcceptedTurnId: null,
      requiredLetter: '',
      pendingWord: null,
      pendingLifelineWord: null,
      rejectedWord: null,
      rejectedCode: null,
      rejectionReason: null,
      rejectedMeta: null,
      blockedAttemptsThisTurn: 0,
      hintWords: [],
      hintEntries: null,
      hintLearning: false,
      hintsUsed: 0,
      myLives: 3,
      eventFeed: null,
      eventFeedKind: null,
      presenceByPlayer: {},
      levelCap: null,
    });
    useWordChainStore.getState()._setupSocketListeners();
  });

  it("'turn:start' lưu currentTurnId; submitWord và submitWordLifeline đều gửi kèm turnId đó", () => {
    fire(handlers, 'turn:start', { matchId: 'm1', userId: 'u1', deadline: 2_000_000, turnId: 7, requiredLetter: 'a' });
    expect(useWordChainStore.getState().currentTurnId).toBe(7);

    useWordChainStore.getState().submitWord('apple');
    expect(emitCalls).toContainEqual({ event: 'word:submit', payload: { matchId: 'm1', word: 'apple', turnId: 7 } });

    useWordChainStore.getState().submitWordLifeline('zebra');
    expect(emitCalls).toContainEqual({ event: 'word:lifeline', payload: { matchId: 'm1', word: 'zebra', turnId: 7 } });
  });

  it("'turn:start' resumed:true (cùng turnId) → KHÔNG reset bộ đếm bị chặn / gợi ý của lượt", () => {
    fire(handlers, 'turn:start', { matchId: 'm1', userId: 'u1', deadline: 2_000_000, turnId: 5, requiredLetter: 'a' });
    useWordChainStore.setState({
      blockedAttemptsThisTurn: 2,
      hintWords: ['apple'],
      hintEntries: [{ word: 'apple', meaningVi: 'quả táo', phonetic: null }],
    });
    fire(handlers, 'turn:start', { matchId: 'm1', userId: 'u1', deadline: 3_000_000, turnId: 5, resumed: true, requiredLetter: 'a' });
    const s = useWordChainStore.getState();
    expect(s.currentTurnId).toBe(5);
    expect(s.turnDeadline).toBe(3_000_000);
    expect(s.blockedAttemptsThisTurn).toBe(2);
    expect(s.hintWords).toEqual(['apple']);
    expect(s.hintEntries).toEqual([{ word: 'apple', meaningVi: 'quả táo', phonetic: null }]);
  });

  it("STALE_TURN → feed 'gửi quá muộn' tử tế, KHÔNG thành lỗi từ chối/trừ mạng", () => {
    useWordChainStore.setState({ pendingWord: 'apple' });
    fire(handlers, 'word:rejected', { code: 'STALE_TURN', word: 'apple', message: 'stale' });
    const s = useWordChainStore.getState();
    expect(s.eventFeed).toBe('Từ gửi quá muộn — lượt đã qua, hãy nộp lại ở lượt mới.');
    expect(s.rejectedWord).toBeNull();
    expect(s.rejectedCode).toBeNull();
    expect(s.rejectionReason).toBeNull();
    expect(s.pendingWord).toBeNull();
    expect(s.blockedAttemptsThisTurn).toBe(0);
  });

  it("banner hết giờ bị xoá khi 'turn:start' của lượt mới tới", () => {
    fire(handlers, 'life:lost', { userId: 'u1', livesRemaining: 2, reason: 'timeout', turnId: 3 });
    expect(useWordChainStore.getState().eventFeed).toContain('Hết giờ');
    expect(useWordChainStore.getState().eventFeedKind).toBe('timeout');

    fire(handlers, 'turn:start', { matchId: 'm1', userId: 'u1', deadline: 3_000_000, turnId: 4, requiredLetter: 'a' });
    const s = useWordChainStore.getState();
    expect(s.eventFeed).toBeNull();
    expect(s.eventFeedKind).toBeNull();
  });

  it("banner hết giờ bị xoá khi từ của chính mình được 'word:accepted' sau đó", () => {
    fire(handlers, 'life:lost', { userId: 'u1', livesRemaining: 2, reason: 'timeout', turnId: 3 });
    expect(useWordChainStore.getState().eventFeedKind).toBe('timeout');

    fire(handlers, 'word:accepted', { matchId: 'm1', userId: 'u1', word: 'sun', chain: ['sun'] });
    const s = useWordChainStore.getState();
    expect(s.eventFeed).toBeNull();
    expect(s.eventFeedKind).toBeNull();
  });

  // Luật mới 27/10 (thay luật thử lại khi timeout): lần hết giờ đầu kèm
  // câu giải thích chuyển lượt — lần sau chỉ còn câu ngắn.
  it('lần hết giờ đầu của mình kèm giải thích luật chuyển lượt — lần sau chỉ còn câu ngắn', () => {
    fire(handlers, 'life:lost', { userId: 'u1', livesRemaining: 2, reason: 'timeout', turnId: 3 });
    expect(useWordChainStore.getState().eventFeed).toBe('Hết giờ — mất 1 mạng. Lượt chuyển cho người chơi tiếp theo, chữ cái yêu cầu giữ nguyên.');
    expect(useWordChainStore.getState().timeoutRuleExplained).toBe(true);

    fire(handlers, 'life:lost', { userId: 'u1', livesRemaining: 1, reason: 'timeout', turnId: 4 });
    expect(useWordChainStore.getState().eventFeed).toBe('Hết giờ — bạn mất 1 mạng');
  });

  it("chặn hậu kỳ: 'life:lost' timeout trùng turnId mà từ của mình vừa accepted → không hiện banner hết giờ", () => {
    fire(handlers, 'turn:start', { matchId: 'm1', userId: 'u1', deadline: 2_000_000, turnId: 9, requiredLetter: 't' });
    fire(handlers, 'word:accepted', { matchId: 'm1', userId: 'u1', word: 'table', chain: ['table'] });
    expect(useWordChainStore.getState().lastAcceptedTurnId).toBe(9);
    expect(useWordChainStore.getState().eventFeed).toBeNull();

    fire(handlers, 'life:lost', { userId: 'u1', livesRemaining: 2, reason: 'timeout', turnId: 9 });
    const s = useWordChainStore.getState();
    expect(s.eventFeed).toBeNull();
    // Số mạng vẫn theo server (chỉ ức chế hiển thị) — ghi rõ để không
    // ai tưởng lớp hậu kỳ này tự hoàn mạng.
    expect(s.myLives).toBe(2);
  });

  it("'turn:paused' → turnPaused + pausedRemainingMs đứng yên; 'turn:start' resumed xoá trạng thái paused", () => {
    fire(handlers, 'turn:start', { matchId: 'm1', userId: 'u1', deadline: 2_000_000, turnId: 5, requiredLetter: 'a' });
    fire(handlers, 'turn:paused', { matchId: 'm1', turnId: 5, remainingMs: 4200 });
    let s = useWordChainStore.getState();
    expect(s.turnPaused).toBe(true);
    expect(s.pausedRemainingMs).toBe(4200);

    fire(handlers, 'turn:start', { matchId: 'm1', userId: 'u1', deadline: 3_000_000, turnId: 5, resumed: true, requiredLetter: 'a' });
    s = useWordChainStore.getState();
    expect(s.turnPaused).toBe(false);
    expect(s.pausedRemainingMs).toBeNull();
  });

  it("pauseTurn chỉ emit ở ván luyện bot khi đang là lượt của mình; resumeTurn emit ở luyện bot", () => {
    useWordChainStore.getState().pauseTurn();
    expect(emitCalls).toContainEqual({ event: 'turn:pause', payload: { matchId: 'm1' } });
    useWordChainStore.getState().resumeTurn();
    expect(emitCalls).toContainEqual({ event: 'turn:resume', payload: { matchId: 'm1' } });

    emitCalls = [];
    useWordChainStore.setState({ gameMode: 'solo_rank' });
    useWordChainStore.getState().pauseTurn();
    useWordChainStore.getState().resumeTurn();
    expect(emitCalls).toHaveLength(0);
  });

  it("B-19: feed mất mạng của NGƯỜI KHÁC (kind 'life_lost') bị xoá khi 'turn:start' kế tiếp tới — không bám sang lượt sau", () => {
    fire(handlers, 'life:lost', { userId: 'u2', livesRemaining: 2, reason: 'invalid_word', turnId: 3 });
    let s = useWordChainStore.getState();
    expect(s.eventFeedKind).toBe('life_lost');
    expect(s.eventFeed).toContain('mất 1 mạng');

    fire(handlers, 'turn:start', { matchId: 'm1', userId: 'u1', deadline: 3_000_000, turnId: 4, requiredLetter: 'a' });
    s = useWordChainStore.getState();
    expect(s.eventFeed).toBeNull();
    expect(s.eventFeedKind).toBeNull();
  });

  it("B-19: bot mất mạng theo 'invalid_word' → feed nói 'không tìm được từ' (server không có từ đã nộp của bot)", () => {
    fire(handlers, 'life:lost', { userId: 'u2', livesRemaining: 2, reason: 'invalid_word', turnId: 3 });
    const s = useWordChainStore.getState();
    expect(s.eventFeed).toBe('Bot không tìm được từ — mất 1 mạng');
  });

  it("B-26: 'word:accepted' ghi playerId vào chainMeta của từ vừa nối", () => {
    fire(handlers, 'turn:start', { matchId: 'm1', userId: 'u2', deadline: 2_000_000, turnId: 3, requiredLetter: 'a' });
    fire(handlers, 'word:accepted', { matchId: 'm1', userId: 'u2', word: 'apple', chain: ['apple'] });
    const s = useWordChainStore.getState();
    expect(s.chainMeta).toHaveLength(1);
    expect(s.chainMeta[0].playerId).toBe('u2');
  });
});

// ─── B15 (Đợt 2): resync 'match:state' khôi phục trạng thái pause ──
// Snapshot nay mang pausedTurn (server cộng thêm): reconnect/F5 đúng
// lúc lượt đang pause ở vocab_practice → store phải vào lại trạng
// thái đóng băng (turnPaused + pausedRemainingMs) thay vì đếm theo
// deadline cũ đã qua. Snapshot không pause là nguồn sự thật hiện
// tại → xoá trạng thái pause cũ, tránh pause ma sau reconnect thường.

describe('wordChainStore — B15: resync match:state khôi phục / xoá trạng thái pause', () => {
  let handlers: Map<string, Handler>;

  beforeEach(() => {
    const fake = makeFakeSocket();
    handlers = fake.handlers;
    useWordChainStore.setState({
      socket: fake.socket,
      user: { id: 'u1' } as any,
      screen: 'game',
      matchId: 'm1',
      gameMode: 'vocab_practice',
      wordChain: ['apple'],
      chainMeta: [],
      currentSegment: 1,
      players: [
        { id: 'u1', displayName: 'Mình', avatar: '😀', isBot: false, lives: 3, eliminated: false, wordsCount: 0 },
      ] as any,
      currentTurnUserId: 'u1',
      currentTurnId: 5,
      turnDeadline: 0,
      turnPaused: false,
      pausedRemainingMs: null,
      requiredLetter: '',
      hintWords: [],
      presenceByPlayer: {},
    });
    useWordChainStore.getState()._setupSocketListeners();
  });

  function snapshotWith(pausedTurn: any, turnId: number) {
    return {
      matchId: 'm1',
      mode: 'vocab_practice',
      roomCode: null,
      wordChain: ['apple'],
      players: [{ id: 'u1', displayName: 'Mình', avatar: '😀', isBot: false, lives: 3, eliminated: false, wordsCount: 0 }],
      currentPlayerId: 'u1',
      // Deadline cũ đã qua — đúng hình dạng khoảng mù khi server đang
      // đóng băng lượt; FE phải hiển thị theo pausedRemainingMs.
      deadline: 1_000,
      turnId,
      pausedTurn,
      requiredLetter: 'e',
    };
  }

  it('resync có pausedTurn khớp turnId của snapshot → store vào trạng thái paused đúng', () => {
    fire(handlers, 'match:state', snapshotWith({ playerId: 'u1', turnId: 5, remainingMs: 4200 }, 5));
    const s = useWordChainStore.getState();
    expect(s.turnPaused).toBe(true);
    expect(s.pausedRemainingMs).toBe(4200);
    expect(s.currentTurnId).toBe(5);
  });

  it('snapshot pausedTurn=null → xoá trạng thái paused cũ (không còn pause ma)', () => {
    useWordChainStore.setState({ turnPaused: true, pausedRemainingMs: 9999 });
    fire(handlers, 'match:state', snapshotWith(null, 6));
    const s = useWordChainStore.getState();
    expect(s.turnPaused).toBe(false);
    expect(s.pausedRemainingMs).toBeNull();
  });

  it('snapshot KHÔNG mang pausedTurn (server cũ) → cũng xoá trạng thái paused cũ', () => {
    useWordChainStore.setState({ turnPaused: true, pausedRemainingMs: 9999 });
    const snap: any = snapshotWith(null, 6);
    delete snap.pausedTurn;
    fire(handlers, 'match:state', snap);
    const s = useWordChainStore.getState();
    expect(s.turnPaused).toBe(false);
    expect(s.pausedRemainingMs).toBeNull();
  });

  it('pausedTurn lệch turnId của snapshot → KHÔNG khôi phục pause (dữ kiện cũ, bỏ qua)', () => {
    fire(handlers, 'match:state', snapshotWith({ playerId: 'u1', turnId: 4, remainingMs: 4200 }, 5));
    const s = useWordChainStore.getState();
    expect(s.turnPaused).toBe(false);
    expect(s.pausedRemainingMs).toBeNull();
    expect(s.currentTurnId).toBe(5);
  });
});
