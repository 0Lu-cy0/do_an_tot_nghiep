// @vitest-environment jsdom
/**
 * Test Đợt B — SẢNH + PHÒNG RIÊNG game Nối Từ (frontend):
 *  - B-01: nhãn "Cấp đấu hạng" / "Cấp học từ" phân biệt + hai lựa
 *    chọn độc lập thật (đổi bracket không đổi cấp học từ).
 *  - B-02: thẻ Phòng riêng ở sảnh là KHỐI + nút CTA riêng (không còn
 *    là một nút khổng lồ), mô tả cách chơi bằng mã.
 *  - B-03: hộp xác nhận trước đấu hạng — chưa xác nhận thì CHƯA emit
 *    queue:join; nội dung RP/bracket/hàng chờ đúng số liệu server;
 *    QueueScreen ghi rõ hủy không phạt.
 *  - B-10: chủ phòng rời phòng chờ phải xác nhận (một mình → cảnh
 *    báo đóng phòng; còn người → nêu chuyển chủ cho người vào sớm
 *    nhất); người thường rời 1 chạm không hộp.
 *  - B-11: 'room:state' vọng lại sau khi mình rời (không còn mình
 *    trong danh sách) KHÔNG kéo mình về phòng — rời 1 lần là sạch.
 *  - B-12: 'room:host_transferred' → cập nhật host + thông báo
 *    "X đã rời — Y là chủ phòng mới"; chủ mới thấy nút Bắt đầu.
 *  - B-13: nút chép mã phòng ở phòng chờ + phản hồi "Đã chép mã".
 *  - B-14: nhãn tab/nút không trùng nhau ở màn Phòng riêng.
 *  - B-15: ô mã có label thật + hint + lý do nút mờ khi chưa đủ 6
 *    ký tự; gõ thường tự hoa hoá như hành vi thật.
 *  - B-16: lỗi vào phòng map theo MÃ server (ROOM_NOT_FOUND /
 *    ROOM_FULL / ROOM_IN_PROGRESS), mã lạ → message gốc.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

import { useWordChainStore } from '../../stores/wordChainStore';
import LobbyScreen from '../../components/wordchain/LobbyScreen';
import QueueScreen from '../../components/wordchain/QueueScreen';
import CustomRoomScreen, { roomJoinErrorText } from '../../components/wordchain/CustomRoomScreen';
import CustomLobbyScreen from '../../components/wordchain/CustomLobbyScreen';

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
    } as any,
  };
}

function fire(handlers: Map<string, Handler>, event: string, data: any) {
  const fn = handlers.get(event);
  expect(fn, `handler cho sự kiện ${event} phải tồn tại`).toBeDefined();
  fn!(data);
}

const POOL_INFO = {
  ready: true,
  levels: [
    { level: 'A1', lemmas: 100, totalWithForms: 300, removedX: 1, playable: 1365 },
    { level: 'A2', lemmas: 200, totalWithForms: 700, removedX: 2, playable: 2842 },
    { level: 'B1', lemmas: 300, totalWithForms: 1200, removedX: 3, playable: 4519 },
    { level: 'B2', lemmas: 400, totalWithForms: 1800, removedX: 4, playable: 6905 },
    { level: 'C1', lemmas: 500, totalWithForms: 2200, removedX: 5, playable: 9122 },
  ],
};

const USER = {
  id: 'u1', displayName: 'Người Chơi', avatar: '😀',
  tier: 0, rankName: 'Sắt', rp: 0, progress: 0,
} as any;

const HOST = { id: 'u1', displayName: 'Chủ Cũ', avatar: '😀', isBot: false, lives: 3 };
const GUEST = { id: 'u2', displayName: 'Người Hai', avatar: '🙂', isBot: false, lives: 3 };

// ─── Store: B-11 / B-12 ─────────────────────────────────────

describe('wordChainStore — rời phòng 1 lần sạch + chuyển chủ (Đợt B B-11/B-12)', () => {
  let handlers: Map<string, Handler>;
  let emits: { event: string; data: any }[];

  beforeEach(() => {
    const fake = makeFakeSocket();
    handlers = fake.handlers;
    emits = fake.emits;
    localStorage.clear();
    useWordChainStore.setState({
      socket: fake.socket,
      user: { id: 'u2', displayName: 'Người Hai', avatar: '🙂' } as any,
      screen: 'custom-lobby',
      roomCode: 'ABC123',
      roomPlayers: [HOST, GUEST] as any,
      isHost: false,
      roomHostId: 'u1',
      roomLevelCap: null,
      roomHostTransferNotice: null,
      socketError: null,
      poolInfo: null,
    });
    useWordChainStore.getState()._setupSocketListeners();
  });

  it('B-11: mình rời (leaveCustomRoom) rồi room:state vọng lại KHÔNG còn mình → ở yên sảnh sạch', () => {
    useWordChainStore.getState().leaveCustomRoom();
    let s = useWordChainStore.getState();
    expect(s.screen).toBe('lobby');
    expect(s.roomCode).toBeNull();
    expect(emits).toContainEqual({ event: 'room:leave', data: { roomCode: 'ABC123' } });

    // Server phát snapshot mới cho cả kênh phòng (gồm socket của
    // người vừa rời): danh sách đã trừ mình, host đã chuyển.
    fire(handlers, 'room:state', {
      roomCode: 'ABC123',
      hostId: 'u1',
      players: [HOST],
    });
    s = useWordChainStore.getState();
    expect(s.screen).toBe('lobby');
    expect(s.roomCode).toBeNull();
    expect(s.roomPlayers).toEqual([]);
  });

  it('B-11 đối chứng: room:state CÒN mình trong danh sách vẫn áp bình thường', () => {
    fire(handlers, 'room:state', {
      roomCode: 'ABC123',
      hostId: 'u1',
      players: [HOST, GUEST, { id: 'u3', displayName: 'Người Ba', avatar: '😎', isBot: false }],
    });
    const s = useWordChainStore.getState();
    expect(s.screen).toBe('custom-lobby');
    expect(s.roomPlayers).toHaveLength(3);
  });

  it('B-12: room:host_transferred → host mới + isHost + thông báo nêu đúng tên hai người', () => {
    fire(handlers, 'room:host_transferred', {
      roomCode: 'ABC123',
      previousHostId: 'u1',
      newHostId: 'u2',
    });
    const s = useWordChainStore.getState();
    expect(s.roomHostId).toBe('u2');
    expect(s.isHost).toBe(true);
    expect(s.roomHostTransferNotice).toEqual({
      previousHostName: 'Chủ Cũ',
      newHostName: 'Người Hai',
    });

    // room:state đi kèm sau đó giữ nguyên trạng thái chủ mới.
    fire(handlers, 'room:state', {
      roomCode: 'ABC123',
      hostId: 'u2',
      players: [GUEST],
    });
    expect(useWordChainStore.getState().isHost).toBe(true);
    expect(useWordChainStore.getState().screen).toBe('custom-lobby');
  });

  it('B-12: host_transferred của phòng KHÁC bị bỏ qua; của chính mình rời cũng không hiện thông báo', () => {
    fire(handlers, 'room:host_transferred', {
      roomCode: 'ZZZ999',
      previousHostId: 'u1',
      newHostId: 'u2',
    });
    expect(useWordChainStore.getState().roomHostTransferNotice).toBeNull();
    expect(useWordChainStore.getState().roomHostId).toBe('u1');

    fire(handlers, 'room:host_transferred', {
      roomCode: 'ABC123',
      previousHostId: 'u2',
      newHostId: 'u1',
    });
    expect(useWordChainStore.getState().roomHostTransferNotice).toBeNull();
  });
});

// ─── LobbyScreen: B-01 / B-02 / B-03 ────────────────────────

describe('LobbyScreen — phân biệt cấp, thẻ phòng riêng, xác nhận đấu hạng (Đợt B)', () => {
  let container: HTMLDivElement;
  let root: Root;
  let emits: { event: string; data: any }[];

  beforeEach(() => {
    localStorage.clear();
    const fake = makeFakeSocket();
    emits = fake.emits;
    useWordChainStore.setState({
      socket: fake.socket,
      connected: true,
      user: USER,
      screen: 'lobby',
      leaderboard: [],
      leaderboardError: null,
      selectedVocabLevel: 'A2',
      selectedRankLevel: 'A2',
      poolInfo: POOL_INFO,
      socketError: null,
    });
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    act(() => {
      root.render(createElement(LobbyScreen));
    });
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  // ĐỢT 3 — BIG UPDATE: hộp xác nhận đấu hạng nay là Base UI
  // Dialog — render qua Portal ở cuối <body>, nên các helper tìm
  // nút quét document (màn hình sảnh nằm trong container ⊂ body
  // nên vẫn tìm thấy như cũ) và khẳng định về nội dung hộp thoại
  // đọc qua document.body.
  const btnByText = (text: string) =>
    Array.from(document.querySelectorAll('button')).find((b) => b.textContent === text);
  const btnContaining = (text: string) =>
    Array.from(document.querySelectorAll('button')).find((b) => b.textContent?.includes(text));

  it('B-01: nhãn "Cấp đấu hạng" và "Cấp học từ" + chú thích độc lập; đổi bracket KHÔNG đổi cấp học từ', () => {
    expect(container.textContent).toContain('Cấp đấu hạng (bracket)');
    expect(container.textContent).toContain('Cấp học từ');
    expect(container.textContent).toContain('không đổi Cấp học từ');
    expect(container.textContent).toContain('không đổi Cấp đấu hạng');

    const rankGroup = container.querySelector('[aria-labelledby="rank-level-label"]');
    const b1Chip = Array.from(rankGroup?.querySelectorAll('button') ?? []).find((b) =>
      b.textContent?.startsWith('B1'),
    );
    act(() => {
      b1Chip?.click();
    });
    expect(useWordChainStore.getState().selectedRankLevel).toBe('B1');
    expect(useWordChainStore.getState().selectedVocabLevel).toBe('A2');
  });

  it('B-02: thẻ Vào phòng bằng mã có mô tả nhận mã + nút CTA riêng; bấm CTA chuyển màn hình ở tab join', () => {
    expect(container.textContent).toContain('gửi mã phòng cho bạn');
    const cta = btnByText('Nhập mã phòng');
    expect(cta).toBeDefined();
    act(() => {
      cta?.click();
    });
    expect(useWordChainStore.getState().screen).toBe('custom-room');
    expect(useWordChainStore.getState().customRoomTab).toBe('join');
  });

  it('B-03: bấm Bắt đầu đấu hạng chỉ mở hộp xác nhận (chưa emit); "Để sau" đóng, không emit', () => {
    act(() => {
      btnContaining('Bắt đầu đấu hạng')?.click();
    });
    expect(document.body.textContent).toContain('Vào đấu hạng · bracket A2?');
    // Nội dung trung thực theo server: bảng RP + sàn 0 + bracket
    // không đổi RP + hàng chờ bot lấp sau ~15s + hủy không phạt.
    expect(document.body.textContent).toContain('+30');
    expect(document.body.textContent).toContain('−15');
    expect(document.body.textContent).toContain('không bao giờ xuống dưới 0');
    expect(document.body.textContent).toContain('Bracket không đổi bảng RP');
    expect(document.body.textContent).toContain('bot sẽ lấp chỗ trống');
    expect(document.body.textContent).toContain('hủy không bị trừ RP');
    expect(emits.filter((e) => e.event === 'queue:join')).toHaveLength(0);

    act(() => {
      btnByText('Để sau')?.click();
    });
    expect(document.body.textContent).not.toContain('Vào đấu hạng · bracket A2?');
    expect(emits.filter((e) => e.event === 'queue:join')).toHaveLength(0);
    expect(useWordChainStore.getState().screen).toBe('lobby');
  });

  it('B-03: xác nhận "Vào đấu hạng" mới emit queue:join đúng bracket', () => {
    act(() => {
      btnContaining('Bắt đầu đấu hạng')?.click();
    });
    act(() => {
      btnByText('Vào đấu hạng')?.click();
    });
    expect(emits).toContainEqual({
      event: 'queue:join',
      data: { userId: 'u1', mode: 'solo_rank', levelCap: 'A2' },
    });
    expect(useWordChainStore.getState().screen).toBe('queue');
  });
});

// ─── QueueScreen: B-03 dòng hủy không phạt ──────────────────

describe('QueueScreen — hủy không phạt (Đợt B B-03)', () => {
  let container: HTMLDivElement;
  let root: Root;

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  function renderQueue(gameMode: string) {
    useWordChainStore.setState({ gameMode, selectedRankLevel: 'A2' } as any);
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    act(() => {
      root.render(createElement(QueueScreen));
    });
  }

  it('solo_rank: hiện dòng hủy không bị trừ RP hay phạt', () => {
    renderQueue('solo_rank');
    expect(container.textContent).toContain('Hủy lúc này không bị trừ RP hay phạt gì');
  });

  it('vocab_practice: KHÔNG hiện dòng RP (chế độ không tính RP)', () => {
    renderQueue('vocab_practice');
    expect(container.textContent).not.toContain('không bị trừ RP');
  });
});

// ─── CustomLobbyScreen: B-10 / B-12 / B-13 ──────────────────

describe('CustomLobbyScreen — xác nhận rời, banner chuyển chủ, chép mã (Đợt B)', () => {
  let container: HTMLDivElement;
  let root: Root;
  let emits: { event: string; data: any }[];

  function renderLobby(overrides: Record<string, any>) {
    const fake = makeFakeSocket();
    emits = fake.emits;
    useWordChainStore.setState({
      socket: fake.socket,
      connected: true,
      user: USER,
      screen: 'custom-lobby',
      roomCode: 'ABC123',
      roomPlayers: [HOST] as any,
      roomHostId: 'u1',
      isHost: true,
      roomLevelCap: null,
      roomHostTransferNotice: null,
      poolInfo: POOL_INFO,
      socketError: null,
      ...overrides,
    });
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    act(() => {
      root.render(createElement(CustomLobbyScreen));
    });
  }

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  // ĐỢT 3 — BIG UPDATE: hộp xác nhận rời phòng nay là Base UI
  // Dialog — render qua Portal ở cuối <body>: helper tìm nút và
  // khẳng định nội dung hộp thoại đi qua document.
  const btnByText = (text: string) =>
    Array.from(document.querySelectorAll('button')).find((b) => b.textContent === text);

  it('B-10: chủ phòng MỘT MÌNH bấm Rời phòng → hộp cảnh báo phòng sẽ đóng; Ở lại thì không emit', () => {
    renderLobby({});
    act(() => {
      btnByText('← Rời phòng')?.click();
    });
    expect(document.body.textContent).toContain('Rời phòng và đóng phòng?');
    expect(document.body.textContent).toContain('phòng sẽ đóng');
    expect(emits.filter((e) => e.event === 'room:leave')).toHaveLength(0);

    act(() => {
      btnByText('Ở lại')?.click();
    });
    expect(document.body.textContent).not.toContain('Rời phòng và đóng phòng?');
    expect(emits.filter((e) => e.event === 'room:leave')).toHaveLength(0);
    expect(useWordChainStore.getState().screen).toBe('custom-lobby');
  });

  it('B-10: chủ phòng xác nhận rời → emit room:leave 1 lần và về sảnh', () => {
    renderLobby({});
    act(() => {
      btnByText('← Rời phòng')?.click();
    });
    act(() => {
      btnByText('Rời phòng')?.click();
    });
    expect(emits.filter((e) => e.event === 'room:leave')).toHaveLength(1);
    expect(useWordChainStore.getState().screen).toBe('lobby');
    expect(useWordChainStore.getState().roomCode).toBeNull();
  });

  it('B-10: chủ phòng còn người khác → hộp nêu chuyển chủ cho người vào phòng sớm nhất', () => {
    renderLobby({ roomPlayers: [HOST, GUEST] as any });
    act(() => {
      btnByText('← Rời phòng')?.click();
    });
    expect(document.body.textContent).toContain('quyền chủ phòng sẽ chuyển cho người đã vào phòng sớm nhất');
    expect(emits.filter((e) => e.event === 'room:leave')).toHaveLength(0);
  });

  it('B-10: người KHÔNG phải chủ phòng rời 1 chạm — không hộp xác nhận', () => {
    renderLobby({
      user: { ...USER, id: 'u2', displayName: 'Người Hai' },
      roomPlayers: [HOST, GUEST] as any,
      isHost: false,
    });
    act(() => {
      btnByText('← Rời phòng')?.click();
    });
    expect(document.body.textContent).not.toContain('quyền chủ phòng sẽ chuyển');
    expect(emits.filter((e) => e.event === 'room:leave')).toHaveLength(1);
    expect(useWordChainStore.getState().screen).toBe('lobby');
  });

  it('B-12: banner "X đã rời — Y là chủ phòng mới"; chủ mới thấy nút Bắt đầu', () => {
    renderLobby({
      user: { ...USER, id: 'u2', displayName: 'Người Hai' },
      roomPlayers: [GUEST] as any,
      roomHostId: 'u2',
      isHost: true,
      roomHostTransferNotice: { previousHostName: 'Chủ Cũ', newHostName: 'Người Hai' },
    });
    expect(container.textContent).toContain('Chủ Cũ đã rời — Người Hai là chủ phòng mới');
    const startBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Bắt đầu ván đấu'),
    );
    expect(startBtn).toBeDefined();
  });

  it('B-13: bấm Chép mã phòng → clipboard nhận đúng mã + hiện "Đã chép mã"', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(window.navigator, 'clipboard', {
      value: { writeText },
      configurable: true,
    });
    renderLobby({});
    const copyBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Chép mã phòng'),
    );
    expect(copyBtn).toBeDefined();
    await act(async () => {
      copyBtn?.click();
    });
    expect(writeText).toHaveBeenCalledWith('ABC123');
    expect(container.textContent).toContain('Đã chép mã');
  });

  it('vá 27/10: hàng có/không huy hiệu "Chủ phòng" dùng CÙNG cấu trúc cột cố định (avatar w-8, tên flex-1 text-left, nhãn w-24 luôn render)', () => {
    renderLobby({ roomPlayers: [HOST, GUEST] as any, roomHostId: 'u1' });

    const rowFor = (name: string) =>
      Array.from(container.querySelectorAll('span')).find((s) => s.textContent === name)
        ?.parentElement;

    const hostRow = rowFor('Chủ Cũ');
    const guestRow = rowFor('Người Hai');
    expect(hostRow).toBeDefined();
    expect(guestRow).toBeDefined();

    for (const [row, badgeText] of [
      [hostRow, 'Chủ phòng'],
      [guestRow, ''],
    ] as const) {
      const cells = Array.from(row!.children);
      expect(cells).toHaveLength(3);
      // Cột avatar: bề rộng cố định, không co.
      expect(cells[0].className).toContain('w-8');
      expect(cells[0].className).toContain('shrink-0');
      // Cột tên: flex-1 nhưng căn trái + truncate — không còn bị
      // text-center của khối bọc ngoài / huy hiệu đẩy lệch trục.
      expect(cells[1].className).toContain('flex-1');
      expect(cells[1].className).toContain('min-w-0');
      expect(cells[1].className).toContain('truncate');
      expect(cells[1].className).toContain('text-left');
      // Cột nhãn: LUÔN có mặt với bề rộng cố định; chỉ chủ phòng
      // mới có pill bên trong.
      expect(cells[2].className).toContain('w-24');
      expect(cells[2].className).toContain('shrink-0');
      expect(cells[2].textContent).toBe(badgeText);
    }

    // Hàng chờ dùng cùng khung cột (avatar cố định + chữ text-left).
    const emptyRows = Array.from(container.querySelectorAll('span'))
      .filter((s) => s.textContent === 'Chờ người chơi...')
      .map((s) => s.parentElement);
    expect(emptyRows).toHaveLength(3);
    for (const row of emptyRows) {
      const cells = Array.from(row!.children);
      expect(cells).toHaveLength(3);
      expect(cells[0].className).toContain('w-8');
      expect(cells[1].className).toContain('text-left');
      expect(cells[2].className).toContain('w-24');
    }
  });
});

// ─── CustomRoomScreen: B-14 / B-15 / B-16 ───────────────────

describe('CustomRoomScreen — nhãn, ô mã, lỗi theo mã (Đợt B)', () => {
  let container: HTMLDivElement;
  let root: Root;

  function renderRoom(overrides: Record<string, any> = {}) {
    const fake = makeFakeSocket();
    useWordChainStore.setState({
      socket: fake.socket,
      connected: true,
      user: USER,
      screen: 'custom-room',
      // Tab nằm ở store (lối vào quyết định): khối test này vào màn
      // như qua thanh điều hướng nên bắt đầu ở tab Tạo phòng.
      customRoomTab: 'create',
      selectedRoomLevel: null,
      poolInfo: POOL_INFO,
      socketError: null,
      ...overrides,
    });
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    act(() => {
      root.render(createElement(CustomRoomScreen));
    });
  }

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  const btnByText = (text: string) =>
    Array.from(container.querySelectorAll('button')).find((b) => b.textContent === text);

  function typeCode(value: string) {
    const input = container.querySelector('input') as HTMLInputElement;
    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')!.set!;
    act(() => {
      setter.call(input, value);
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    return input;
  }

  it('B-14: tab "Tạo phòng"/"Có mã phòng", nút "Tạo phòng mới"/"Tham gia phòng" — không cặp nào trùng', () => {
    renderRoom();
    expect(btnByText('Tạo phòng')).toBeDefined();
    expect(btnByText('Có mã phòng')).toBeDefined();
    expect(btnByText('Tạo phòng mới')).toBeDefined();
    expect(btnByText('Vào phòng')).toBeUndefined();

    act(() => {
      btnByText('Có mã phòng')?.click();
    });
    expect(btnByText('Tham gia phòng')).toBeDefined();
    expect(btnByText('Vào phòng')).toBeUndefined();
  });

  it('B-15: label thật "Mã phòng (6 ký tự)" + hint hoa/thường + dán; gõ thường tự hoa hoá', () => {
    renderRoom();
    act(() => {
      btnByText('Có mã phòng')?.click();
    });
    const label = container.querySelector('label[for="join-room-code"]');
    expect(label?.textContent).toContain('Mã phòng (6 ký tự)');
    expect(container.textContent).toContain('Không phân biệt hoa/thường — dán mã vào cũng được');

    const input = typeCode('ab3');
    expect(input.value).toBe('AB3');
  });

  it('B-15: chưa đủ 6 ký tự → hiện lý do cạnh nút mờ; đủ 6 → nút sáng, hết lý do', () => {
    renderRoom();
    act(() => {
      btnByText('Có mã phòng')?.click();
    });
    typeCode('AB');
    expect(container.textContent).toContain('Nhập đủ 6 ký tự để vào phòng (đang có 2/6)');
    expect(btnByText('Tham gia phòng')?.hasAttribute('disabled')).toBe(true);

    typeCode('ABCDEF');
    expect(container.textContent).not.toContain('Nhập đủ 6 ký tự');
    expect(btnByText('Tham gia phòng')?.hasAttribute('disabled')).toBe(false);
  });

  it('B-16: roomJoinErrorText map đúng 3 mã server + fallback message gốc', () => {
    expect(roomJoinErrorText('ROOM_NOT_FOUND', 'Phòng không tồn tại')).toContain(
      'Không tìm thấy phòng với mã này',
    );
    expect(roomJoinErrorText('ROOM_FULL', 'Phòng đã đầy')).toContain('Phòng đã đầy (tối đa 5 người)');
    expect(roomJoinErrorText('ROOM_IN_PROGRESS', 'x')).toContain('đã bắt đầu ván');
    expect(roomJoinErrorText('NOT_REGISTERED', 'Vui lòng đăng ký trước')).toBe('Vui lòng đăng ký trước');
    expect(roomJoinErrorText(undefined, 'Lỗi lạ')).toBe('Lỗi lạ');
  });

  it('B-16: render lỗi ROOM_NOT_FOUND hiện câu "Không tìm thấy phòng với mã này…" thay câu chung của server', () => {
    renderRoom();
    act(() => {
      btnByText('Có mã phòng')?.click();
    });
    // Lỗi tới SAU khi đã ở tab join (luồng thật: bấm Tham gia phòng →
    // server trả error) — chuyển tab có chủ đích xoá lỗi cũ nên phải
    // đặt lỗi sau khi chuyển tab.
    act(() => {
      useWordChainStore.setState({
        socketError: { code: 'ROOM_NOT_FOUND', message: 'Phòng không tồn tại' },
      });
    });
    expect(container.textContent).toContain('Không tìm thấy phòng với mã này — kiểm tra lại mã');
    expect(container.textContent).not.toContain('Phòng không tồn tại');
  });
});
