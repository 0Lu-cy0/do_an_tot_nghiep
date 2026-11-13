// @vitest-environment jsdom
/**
 * Test đợt ÁP KHUYẾN NGHỊ NGHIÊN CỨU vào Nối Từ — phần FE của Worker B:
 *  - Mục 1: rejectionReasons đủ 9 mã (7 luật từ + 2 phao), mỗi mã có
 *    title/explanation/example; chữ khớp luật thật (bộ đếm chặn 3 lần
 *    đầu không trừ mạng / lần 4 trừ mạng cho OUT_OF_LEVEL, NOT_IN_SYSTEM,
 *    NOT_LEMMA ở ván có cấp; NOT_LEMMA chỉ dạng gốc + gợi ý dạng gốc).
 *  - Mục 1: GameScreen hiện dòng 💡 giải thích theo rejectedCode, NGOẠI
 *    TRỪ OUT_OF_LEVEL (đã có khối bài học riêng; OUT_OF_LEVEL nay chỉ
 *    thêm dòng 💡 liên kết Từ điển theo cấp phòng — xem các ca
 *    "bóng đèn OUT_OF_LEVEL" ở dưới).
 *  - Mục 2: store pace — createCustomRoom gửi turnPace đã chọn;
 *    selectedRoomPace nhớ theo tài khoản; room:state/room:created nhận
 *    roomTurnPace, thiếu/sai → 'standard'.
 *  - Mục 2/4: CustomRoomScreen chip nhịp + công tắc bot hunter;
 *    CustomLobbyScreen nhãn nhịp + chip hồ sơ bot; GameScreen nhãn
 *    nhịp phòng riêng + chip hồ sơ bot.
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

import {
  useWordChainStore,
  roomPaceStorageKey,
  botProfileInfo,
} from '../../stores/wordChainStore';
import {
  REJECTION_REASONS,
  WORD_REJECTION_CODES,
  getRejectionReason,
} from '../../components/wordchain/rejectionReasons';
import CustomRoomScreen from '../../components/wordchain/CustomRoomScreen';
import CustomLobbyScreen from '../../components/wordchain/CustomLobbyScreen';
import GameScreen from '../../components/wordchain/GameScreen';

type Handler = (data: any) => void;

function makeFakeSocket() {
  const handlers = new Map<string, Handler>();
  const emits: { event: string; data: any }[] = [];
  return {
    handlers,
    emits,
    socket: {
      on: (event: string, fn: Handler) => {
        handlers.set(event, fn);
      },
      emit: (event: string, data: any) => {
        emits.push({ event, data });
      },
      connected: true,
    } as any,
  };
}

function fire(handlers: Map<string, Handler>, event: string, data: any) {
  const fn = handlers.get(event);
  expect(fn, `handler cho sự kiện ${event} phải tồn tại`).toBeDefined();
  fn!(data);
}

const USER = {
  id: 'u1', displayName: 'Người Chơi', avatar: '😀',
  rp: 0, tier: 'Đồng', level: 4, rankName: 'Đồng IV', progress: 0,
  wins: 0, bestStreak: 0, totalWords: 0,
} as any;

// ─── Mục 1: rejectionReasons ────────────────────────────────

describe('rejectionReasons — Mục 1: đủ mã + chữ khớp luật thật', () => {
  it('có đủ 7 mã luật từ + 2 mã phao, mỗi mã đủ title/explanation/example', () => {
    expect(WORD_REJECTION_CODES).toHaveLength(7);
    for (const code of [...WORD_REJECTION_CODES, 'LIFELINE_UNAVAILABLE', 'LIFELINE_EXHAUSTED']) {
      const info = REJECTION_REASONS[code];
      expect(info, `mã ${code} phải có trong map`).toBeDefined();
      expect(info.title.length).toBeGreaterThan(0);
      expect(info.explanation.length).toBeGreaterThan(0);
      expect(info.example.length).toBeGreaterThan(0);
      expect(getRejectionReason(code)).toBe(info);
    }
    expect(getRejectionReason(null)).toBeNull();
    expect(getRejectionReason('MA_KHONG_CO')).toBeNull();
  });

  it('OUT_OF_LEVEL / NOT_IN_SYSTEM / NOT_LEMMA: nói đúng bộ đếm chặn — 3 lần đầu không trừ mạng, lần 4 trừ mạng', () => {
    for (const code of ['OUT_OF_LEVEL', 'NOT_IN_SYSTEM', 'NOT_LEMMA']) {
      const text = REJECTION_REASONS[code].explanation;
      expect(text, code).toContain('3 lần');
      expect(text, code).toContain('lần');
      expect(text, code).toContain('trừ');
      // Không được tuyên bố trái luật: bị chặn "luôn trừ mạng ngay".
      expect(text, code).not.toContain('trừ mạng ngay ở ván có cấp');
    }
    expect(REJECTION_REASONS.OUT_OF_LEVEL.explanation).toContain('cấp cao hơn cấp phòng');
    expect(REJECTION_REASONS.NOT_IN_SYSTEM.explanation).toContain('bộ từ vựng theo cấp');
  });

  it('NOT_LEMMA: chỉ dạng gốc — số nhiều/thì/-ing bị chặn, có gợi ý dạng gốc; ván thường trừ mạng', () => {
    const info = REJECTION_REASONS.NOT_LEMMA;
    expect(info.explanation).toContain('dạng gốc');
    expect(info.explanation).toContain('số nhiều');
    expect(info.explanation).toContain('-ing');
    expect(info.explanation).toContain('gợi ý dạng gốc');
    expect(info.example).toContain('cat');
    // Ván thường NOT_LEMMA trừ mạng như NOT_IN_DICTIONARY (game.ts).
    expect(info.explanation).toContain('ván thường');
  });

  it('các mã trừ mạng nói rõ mất mạng; INVALID_LENGTH nói đúng 2–24 ký tự', () => {
    expect(REJECTION_REASONS.INVALID_LENGTH.explanation).toContain('2 đến 24');
    expect(REJECTION_REASONS.WRONG_START_LETTER.explanation).toContain('chữ cái cuối');
    expect(REJECTION_REASONS.ALREADY_USED.explanation).toContain('một lần');
  });
});

// ─── Mục 2 + 4: store pace / hunter ─────────────────────────

describe('wordChainStore — Mục 2 pace + Mục 4 hunter', () => {
  let handlers: Map<string, Handler>;
  let emits: { event: string; data: any }[];

  beforeEach(() => {
    const fake = makeFakeSocket();
    handlers = fake.handlers;
    emits = fake.emits;
    localStorage.clear();
    useWordChainStore.setState({
      socket: fake.socket,
      user: { id: 'u1', displayName: 'Người Chơi', avatar: '😀' } as any,
      screen: 'custom-room',
      roomCode: null,
      roomPlayers: [],
      isHost: false,
      roomHostId: null,
      selectedRoomLevel: null,
      selectedRoomPace: 'standard',
      roomTurnPace: 'standard',
      roomBotHunter: false,
      roomLevelCap: null,
      socketError: null,
      poolInfo: null,
    });
    useWordChainStore.getState()._setupSocketListeners();
  });

  it('createCustomRoom gửi turnPace đã chọn; botHunter chỉ gửi khi bật', () => {
    useWordChainStore.setState({ selectedRoomPace: 'relaxed' });
    useWordChainStore.getState().createCustomRoom();
    expect(emits).toContainEqual({
      event: 'room:create',
      data: { userId: 'u1', turnPace: 'relaxed' },
    });
    expect(emits[0].data).not.toHaveProperty('botHunter');

    emits.length = 0;
    useWordChainStore.setState({ selectedRoomPace: 'fast', roomBotHunter: true });
    useWordChainStore.getState().createCustomRoom();
    expect(emits).toContainEqual({
      event: 'room:create',
      data: { userId: 'u1', turnPace: 'fast', botHunter: true },
    });
  });

  it('setRoomPace nhớ theo tài khoản; _applyProfile đọc lại; giá trị rác → standard', () => {
    useWordChainStore.getState().setRoomPace('relaxed');
    expect(localStorage.getItem(roomPaceStorageKey('u1'))).toBe('relaxed');

    localStorage.setItem(roomPaceStorageKey('u9'), 'fast');
    useWordChainStore.getState()._applyProfile(
      { id: 'u9', displayName: 'Chín', avatar: '😀', rp: 0, tier: 0, level: 1, rankName: 'Sắt', progress: 0, wins: 0, bestStreak: 0, totalWords: 0, matchHistory: [] },
      { goToLobby: false, manageSocket: false },
    );
    expect(useWordChainStore.getState().selectedRoomPace).toBe('fast');

    localStorage.setItem(roomPaceStorageKey('u8'), 'turbo');
    useWordChainStore.getState()._applyProfile(
      { id: 'u8', displayName: 'Tám', avatar: '😀', rp: 0, tier: 0, level: 1, rankName: 'Sắt', progress: 0, wins: 0, bestStreak: 0, totalWords: 0, matchHistory: [] },
      { goToLobby: false, manageSocket: false },
    );
    expect(useWordChainStore.getState().selectedRoomPace).toBe('standard');
  });

  it("'room:state' / 'room:created' mang turnPace → roomTurnPace; thiếu/sai → 'standard'", () => {
    fire(handlers, 'room:created', {
      roomCode: 'ABC123',
      hostId: 'u1',
      turnPace: 'relaxed',
      players: [{ id: 'u1', displayName: 'Người Chơi', avatar: '😀', isBot: false }],
    });
    expect(useWordChainStore.getState().roomTurnPace).toBe('relaxed');

    fire(handlers, 'room:state', {
      roomCode: 'ABC123',
      hostId: 'u1',
      turnPace: 'fast',
      players: [{ id: 'u1', displayName: 'Người Chơi', avatar: '😀', isBot: false }],
    });
    expect(useWordChainStore.getState().roomTurnPace).toBe('fast');

    fire(handlers, 'room:state', {
      roomCode: 'ABC123',
      hostId: 'u1',
      players: [{ id: 'u1', displayName: 'Người Chơi', avatar: '😀', isBot: false }],
    });
    expect(useWordChainStore.getState().roomTurnPace).toBe('standard');
  });

  it('botProfileInfo: map đúng 3 hồ sơ + null cho người thật/mã lạ', () => {
    expect(botProfileInfo('opener')?.label).toBe('Mở đường');
    expect(botProfileInfo('balanced')?.label).toBe('Cân bằng');
    expect(botProfileInfo('hunter')?.label).toBe('Săn chữ khó');
    expect(botProfileInfo(null)).toBeNull();
    expect(botProfileInfo('khong-co')).toBeNull();
  });
});

// ─── Component: CustomRoomScreen / CustomLobbyScreen / GameScreen ──

describe('Component — Mục 2/4 hiển thị', () => {
  let container: HTMLDivElement;
  let root: Root;
  let emits: { event: string; data: any }[];

  function mount(el: React.ReactElement) {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    act(() => {
      root.render(el);
    });
    return container;
  }

  beforeEach(() => {
    localStorage.clear();
    const fake = makeFakeSocket();
    emits = fake.emits;
    useWordChainStore.setState({
      socket: fake.socket,
      connected: true,
      user: USER,
      poolInfo: null,
      socketError: null,
      selectedRoomLevel: null,
      selectedRoomPace: 'standard',
      roomBotHunter: false,
      roomTurnPace: 'standard',
    } as any);
  });

  afterEach(() => {
    act(() => root?.unmount());
    container?.remove();
  });

  it('CustomRoomScreen: 3 chip nhịp, mặc định Chuẩn 15s; bấm Thư giãn đổi store + ghi chú Đấu hạng luôn 10 giây', () => {
    const el = mount(createElement(CustomRoomScreen));
    const chipFor = (label: string) =>
      Array.from(el.querySelectorAll('button')).find(
        (b) => b.getAttribute('aria-pressed') !== null && b.textContent?.startsWith(label),
      );
    expect(chipFor('Thư giãn 30s')?.getAttribute('aria-pressed')).toBe('false');
    expect(chipFor('Chuẩn 15s')?.getAttribute('aria-pressed')).toBe('true');
    expect(chipFor('Nhanh 10s')?.getAttribute('aria-pressed')).toBe('false');
    expect(el.textContent).toContain('Đấu hạng luôn 10 giây');

    act(() => {
      chipFor('Thư giãn 30s')?.click();
    });
    expect(useWordChainStore.getState().selectedRoomPace).toBe('relaxed');
    expect(localStorage.getItem(roomPaceStorageKey('u1'))).toBe('relaxed');
  });

  it('CustomRoomScreen: công tắc Bot săn chữ khó mặc định tắt; bật → tạo phòng gửi botHunter: true', () => {
    const el = mount(createElement(CustomRoomScreen));
    const toggle = Array.from(el.querySelectorAll('button')).find(
      (b) => b.getAttribute('role') === 'switch',
    );
    expect(toggle, 'phải có công tắc bot hunter').toBeDefined();
    expect(toggle?.getAttribute('aria-checked')).toBe('false');
    expect(el.textContent).toContain('Bot săn chữ khó');
    expect(el.textContent).toContain('chữ ít đường nối tiếp');

    // ĐỢT 3 — BIG UPDATE: công tắc nay là Base UI Switch — nó
    // uỷ quyền bật/tắt cho input checkbox ẩn đi kèm (click vào
    // nút được chuyển tiếp tới input). jsdom không chạy
    // activation behavior cho click chuyển tiếp đó nên test bấm
    // thẳng vào input ẩn của công tắc; khẳng định về store giữ
    // nguyên.
    const switchInput = toggle?.parentElement?.querySelector('input[type="checkbox"]');
    expect(switchInput, 'phải có input ẩn của công tắc').toBeDefined();
    act(() => {
      (switchInput as HTMLInputElement).click();
    });
    expect(useWordChainStore.getState().roomBotHunter).toBe(true);

    const createBtn = Array.from(el.querySelectorAll('button')).find(
      (b) => b.textContent === 'Tạo phòng mới',
    );
    act(() => {
      createBtn?.click();
    });
    expect(emits).toContainEqual({
      event: 'room:create',
      data: { userId: 'u1', turnPace: 'standard', botHunter: true },
    });
  });

  it('CustomLobbyScreen: hiện nhãn nhịp cạnh cấp + chip hồ sơ bot cạnh tên bot', () => {
    useWordChainStore.setState({
      screen: 'custom-lobby',
      roomCode: 'ABC123',
      roomPlayers: [
        { id: 'u1', displayName: 'Người Chơi', avatar: '😀', isBot: false, lives: 3 },
        { id: 'b1', displayName: 'Bot Một', avatar: '🤖', isBot: true, lives: 3, botProfile: 'hunter' },
      ],
      roomHostId: 'u1',
      isHost: true,
      roomLevelCap: 'A2',
      roomTurnPace: 'relaxed',
      roomHostTransferNotice: null,
    } as any);
    const el = mount(createElement(CustomLobbyScreen));
    expect(el.textContent).toContain('Nhịp: Thư giãn 30s/lượt');
    expect(el.textContent).toContain('Săn chữ khó');
    const chip = Array.from(el.querySelectorAll('span')).find((s) => s.textContent === 'Săn chữ khó');
    expect(chip?.getAttribute('title')).toContain('ít từ nối tiếp');
  });

  function renderGame(overrides: Record<string, any> = {}) {
    useWordChainStore.setState({
      user: USER,
      screen: 'game',
      matchId: 'm1',
      roomCode: 'ABC123',
      gameMode: 'custom_room',
      levelCap: null,
      roomTurnPace: 'fast',
      players: [
        { id: 'u1', displayName: 'Người Chơi', avatar: '😀', isBot: false, lives: 3 },
        { id: 'b1', displayName: 'Bot Một', avatar: '🤖', isBot: true, lives: 3, botProfile: 'opener' },
      ],
      presenceByPlayer: {},
      wordChain: ['apple'],
      chainMeta: [],
      currentSegment: 1,
      chainBreaks: 0,
      continuationCount: null,
      currentTurnUserId: 'u1',
      turnDeadline: Date.now() + 10_000,
      turnDurationMs: 10_000,
      serverClockOffsetMs: 0,
      requiredLetter: 'E',
      myLives: 3,
      hintsUsed: 0,
      hintWords: [],
      hintEntries: null,
      hintLearning: false,
      lifelineArmed: false,
      lifelinesUsed: 0,
      pendingWord: null,
      rejectedWord: null,
      rejectedCode: null,
      rejectionReason: null,
      rejectedMeta: null,
      blockedAttemptsThisTurn: 0,
      socketError: null,
      eventFeed: null,
      eventFeedKind: null,
      chainBrokenNotice: null,
      turnPaused: false,
      pausedRemainingMs: null,
      ...overrides,
    } as any);
    return mount(createElement(GameScreen));
  }

  it('GameScreen: nhãn nhịp phòng riêng cạnh đồng hồ + chip hồ sơ bot cạnh tên bot', () => {
    const el = renderGame();
    expect(el.textContent).toContain('Nhịp: Nhanh 10s/lượt');
    expect(el.textContent).toContain('Mở đường');
  });

  it('GameScreen: hiện dòng 💡 cho NOT_IN_DICTIONARY theo rejectionReasons', () => {
    const el = renderGame({
      levelCap: null,
      rejectedWord: 'blorple',
      rejectedCode: 'NOT_IN_DICTIONARY',
      rejectionReason: 'Từ không có trong từ điển',
    });
    expect(el.textContent).toContain('💡');
    expect(el.textContent).toContain(REJECTION_REASONS.NOT_IN_DICTIONARY.explanation);
  });

  it('GameScreen: OUT_OF_LEVEL KHÔNG hiện dòng 💡 giải thích trùng (đã có khối bài học cấp + nghĩa)', () => {
    const el = renderGame({
      levelCap: 'A1',
      rejectedWord: 'university',
      rejectedCode: 'OUT_OF_LEVEL',
      rejectionReason: 'Từ "university" thuộc cấp B2 — cao hơn cấp A1 của phòng này',
      rejectedMeta: { wordLevel: 'B2', meaningVi: 'trường đại học', viaLifeline: false },
      blockedAttemptsThisTurn: 1,
    });
    expect(el.textContent).toContain('thuộc cấp B2');
    expect(el.textContent).toContain('trường đại học');
    // Dòng 💡 giải thích của rejectionReasons vẫn bị loại cho
    // OUT_OF_LEVEL (tránh trùng khối bài học) — dòng 💡 duy nhất được
    // phép là liên kết Từ điển theo cấp phòng (ca riêng ở dưới).
    expect(el.textContent).not.toContain(REJECTION_REASONS.OUT_OF_LEVEL.explanation);
    expect(el.textContent).not.toContain(REJECTION_REASONS.OUT_OF_LEVEL.example);
  });

  it('GameScreen: NOT_IN_SYSTEM ở ván có cấp hiện dòng 💡 trong panel bị chặn', () => {
    const el = renderGame({
      levelCap: 'A2',
      rejectedWord: 'blorple',
      rejectedCode: 'NOT_IN_SYSTEM',
      rejectionReason: 'Hệ thống chưa có từ này trong bộ từ vựng theo cấp',
      rejectedMeta: { wordLevel: null, meaningVi: null, viaLifeline: false },
      blockedAttemptsThisTurn: 1,
    });
    expect(el.textContent).toContain('💡');
    expect(el.textContent).toContain(REJECTION_REASONS.NOT_IN_SYSTEM.explanation);
  });

  // ─── Bóng đèn OUT_OF_LEVEL (DICTIONARY-BROWSE-DESIGN mục 6) ──
  function dictionaryLevelLink(el: HTMLElement) {
    return Array.from(el.querySelectorAll('a')).find((a) =>
      (a.getAttribute('href') ?? '').startsWith('/dictionary?level='),
    );
  }

  it('GameScreen bóng đèn: OUT_OF_LEVEL ở ván có cấp → panel có link Từ điển theo cấp phòng, mở tab mới', () => {
    const el = renderGame({
      levelCap: 'B1',
      rejectedWord: 'university',
      rejectedCode: 'OUT_OF_LEVEL',
      rejectionReason: 'Từ "university" thuộc cấp B2 — cao hơn cấp B1 của phòng này',
      rejectedMeta: { wordLevel: 'B2', meaningVi: 'trường đại học', viaLifeline: false },
      blockedAttemptsThisTurn: 1,
    });
    expect(el.textContent).toContain('💡 Duyệt các từ đúng cấp phòng trong Từ điển:');
    const link = dictionaryLevelLink(el);
    expect(link, 'panel OUT_OF_LEVEL phải có link duyệt từ theo cấp').toBeDefined();
    expect(link?.getAttribute('href')).toBe('/dictionary?level=B1');
    expect(link?.getAttribute('target')).toBe('_blank');
    expect(link?.getAttribute('rel')).toBe('noopener noreferrer');
    expect(link?.textContent).toContain('Duyệt từ cấp B1 trong Từ điển');
  });

  it('GameScreen bóng đèn: NOT_IN_SYSTEM / NOT_LEMMA ở ván có cấp → KHÔNG có link Từ điển theo cấp', () => {
    const elSystem = renderGame({
      levelCap: 'A2',
      rejectedWord: 'blorple',
      rejectedCode: 'NOT_IN_SYSTEM',
      rejectionReason: 'Hệ thống chưa có từ này trong bộ từ vựng theo cấp',
      rejectedMeta: { wordLevel: null, meaningVi: null, viaLifeline: false },
      blockedAttemptsThisTurn: 1,
    });
    expect(dictionaryLevelLink(elSystem)).toBeUndefined();
    act(() => root?.unmount());
    container?.remove();

    const elLemma = renderGame({
      levelCap: 'A2',
      rejectedWord: 'cats',
      rejectedCode: 'NOT_LEMMA',
      rejectionReason: 'Chỉ nộp dạng gốc — hãy nộp "cat"',
      rejectedMeta: { wordLevel: null, meaningVi: null, viaLifeline: false },
      blockedAttemptsThisTurn: 1,
    });
    expect(dictionaryLevelLink(elLemma)).toBeUndefined();
  });

  it('GameScreen bóng đèn: ván thường (không cấp) bị từ chối → KHÔNG có link Từ điển theo cấp', () => {
    const el = renderGame({
      levelCap: null,
      rejectedWord: 'blorple',
      rejectedCode: 'NOT_IN_DICTIONARY',
      rejectionReason: 'Từ không có trong từ điển',
    });
    expect(dictionaryLevelLink(el)).toBeUndefined();
  });
});
