// @vitest-environment jsdom
/**
 * Test đợt PHÒNG NỐI TỪ THEO CHỦ ĐỀ (frontend) — thiết kế
 * WORDCHAIN-TOPIC-ROOMS-DESIGN.md mục 2 (hợp đồng key/nhãn) + mục 6:
 *  - topicRooms.ts: đúng 14 lựa chọn (10 đơn + 4 gộp), key/nhãn khớp
 *    bảng thiết kế tuyệt đối; hàm tra nhãn + validate key.
 *  - rejectionReasons: có NOT_IN_TOPIC (bảng 7 mã luật ở sảnh KHÔNG
 *    đổi — test cũ wordChainApplyResearch khoá độ dài 7).
 *  - store: selectedRoomTopic nhớ theo tài khoản; createCustomRoom
 *    chỉ gửi topic khi đã chọn; roomTopicKey nạp từ room:created /
 *    room:state / match:start (thiếu/sai → null; match:start thiếu
 *    trường thì giữ giá trị từ phòng chờ).
 *  - CustomRoomScreen: đủ chip "Không" + 10 đơn + 4 gộp, chọn được.
 *  - CustomLobbyScreen: chip nhãn chủ đề khi phòng có chủ đề.
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

import {
  useWordChainStore,
  roomTopicStorageKey,
} from '../../stores/wordChainStore';
import {
  TOPIC_ROOM_OPTIONS,
  SINGLE_TOPIC_ROOM_OPTIONS,
  GROUP_TOPIC_ROOM_OPTIONS,
  isTopicRoomKey,
  topicRoomLabel,
} from '../../components/wordchain/topicRooms';
import {
  REJECTION_REASONS,
  WORD_REJECTION_CODES,
  getRejectionReason,
} from '../../components/wordchain/rejectionReasons';
import CustomRoomScreen from '../../components/wordchain/CustomRoomScreen';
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

// ─── Module tĩnh topicRooms ─────────────────────────────────

describe('topicRooms — danh sách tĩnh 14 lựa chọn (mục 2 thiết kế)', () => {
  it('đúng 14 lựa chọn: 10 đơn + 4 gộp, key/nhãn khớp bảng thiết kế', () => {
    expect(TOPIC_ROOM_OPTIONS).toHaveLength(14);
    expect(SINGLE_TOPIC_ROOM_OPTIONS).toHaveLength(10);
    expect(GROUP_TOPIC_ROOM_OPTIONS).toHaveLength(4);
    expect(TOPIC_ROOM_OPTIONS.map((o) => [o.key, o.label])).toEqual([
      ['topic:entertainment', 'Giải trí'],
      ['topic:sports', 'Thể thao'],
      ['topic:travel', 'Du lịch'],
      ['topic:emotions', 'Cảm xúc'],
      ['topic:work', 'Công việc'],
      ['topic:health', 'Sức khoẻ'],
      ['topic:language', 'Ngôn ngữ'],
      ['topic:animals', 'Động vật'],
      ['topic:food', 'Ẩm thực'],
      ['topic:plants', 'Thực vật'],
      ['topic-group:natural-world', 'Thế giới tự nhiên (gộp)'],
      ['topic-group:daily-life', 'Đời sống hằng ngày (gộp)'],
      ['topic-group:work-money', 'Công việc & Tiền bạc (gộp)'],
      ['topic-group:society-culture', 'Xã hội & Văn hoá (gộp)'],
    ]);
  });

  it('isTopicRoomKey chỉ nhận 14 key tĩnh — science/technology và chủ đề chỉ-gộp KHÔNG mở phòng đơn', () => {
    expect(isTopicRoomKey('topic:animals')).toBe(true);
    expect(isTopicRoomKey('topic-group:work-money')).toBe(true);
    // Có thẻ dữ liệu + catalog Học từ nhưng không mở phòng (thiết kế mục 2).
    expect(isTopicRoomKey('topic:science')).toBe(false);
    expect(isTopicRoomKey('topic:technology')).toBe(false);
    expect(isTopicRoomKey('topic:family')).toBe(false);
    expect(isTopicRoomKey('topic:animals ')).toBe(false);
    expect(isTopicRoomKey(null)).toBe(false);
    expect(isTopicRoomKey(undefined)).toBe(false);
    expect(isTopicRoomKey(42)).toBe(false);
  });

  it('topicRoomLabel tra nhãn theo key; key lạ/thiếu → null', () => {
    expect(topicRoomLabel('topic:food')).toBe('Ẩm thực');
    expect(topicRoomLabel('topic-group:daily-life')).toBe('Đời sống hằng ngày (gộp)');
    expect(topicRoomLabel('topic:science')).toBeNull();
    expect(topicRoomLabel(null)).toBeNull();
    expect(topicRoomLabel(undefined)).toBeNull();
  });
});

// ─── rejectionReasons ───────────────────────────────────────

describe('rejectionReasons — NOT_IN_TOPIC', () => {
  it('có NOT_IN_TOPIC đủ title/explanation/example, văn phong tiếng Việt', () => {
    const info = REJECTION_REASONS.NOT_IN_TOPIC;
    expect(info).toBeDefined();
    expect(info.title).toContain('chủ đề');
    expect(info.explanation).toContain('chỉ tính từ thuộc chủ đề của phòng');
    expect(info.example).toContain('Ví dụ:');
    expect(getRejectionReason('NOT_IN_TOPIC')).toEqual(info);
  });

  it('bảng mã luật ở sảnh giữ nguyên 7 mã (NOT_IN_TOPIC không chen vào WORD_REJECTION_CODES)', () => {
    expect(WORD_REJECTION_CODES).toHaveLength(7);
    expect(WORD_REJECTION_CODES).not.toContain('NOT_IN_TOPIC');
  });
});

// ─── Store ──────────────────────────────────────────────────

describe('wordChainStore — phòng theo chủ đề', () => {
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
      selectedRoomTopic: null,
      roomLevelCap: null,
      roomTurnPace: 'standard',
      roomTopicKey: null,
      roomBotHunter: false,
      socketError: null,
      poolInfo: null,
    });
    useWordChainStore.getState()._setupSocketListeners();
  });

  it('setSelectedRoomTopic lưu localStorage theo hồ sơ; key lạ → null; _applyProfile đọc lại đúng', () => {
    useWordChainStore.getState().setSelectedRoomTopic('topic:travel');
    expect(useWordChainStore.getState().selectedRoomTopic).toBe('topic:travel');
    expect(localStorage.getItem(roomTopicStorageKey('u1'))).toBe('topic:travel');

    useWordChainStore.getState().setSelectedRoomTopic('topic:science');
    expect(useWordChainStore.getState().selectedRoomTopic).toBeNull();
    expect(localStorage.getItem(roomTopicStorageKey('u1'))).toBe('none');

    useWordChainStore.getState().setSelectedRoomTopic(null);
    expect(useWordChainStore.getState().selectedRoomTopic).toBeNull();

    localStorage.setItem(roomTopicStorageKey('u9'), 'topic-group:natural-world');
    useWordChainStore.getState()._applyProfile(
      { id: 'u9', displayName: 'Chín', avatar: '😀', rp: 0, tier: 0, level: 1, rankName: 'Sắt', progress: 0, wins: 0, bestStreak: 0, totalWords: 0, matchHistory: [] },
      { goToLobby: false, manageSocket: false }
    );
    expect(useWordChainStore.getState().selectedRoomTopic).toBe('topic-group:natural-world');

    // Giá trị rác trong localStorage → null (Không).
    localStorage.setItem(roomTopicStorageKey('u8'), 'topic:khong-ton-tai');
    useWordChainStore.getState()._applyProfile(
      { id: 'u8', displayName: 'Tám', avatar: '😀', rp: 0, tier: 0, level: 1, rankName: 'Sắt', progress: 0, wins: 0, bestStreak: 0, totalWords: 0, matchHistory: [] },
      { goToLobby: false, manageSocket: false }
    );
    expect(useWordChainStore.getState().selectedRoomTopic).toBeNull();
  });

  it('createCustomRoom CÓ chọn chủ đề → gửi kèm topic; KHÔNG → không gửi trường topic', () => {
    useWordChainStore.setState({ selectedRoomTopic: 'topic:animals' });
    useWordChainStore.getState().createCustomRoom();
    expect(emits).toContainEqual({
      event: 'room:create',
      data: { userId: 'u1', turnPace: 'standard', topic: 'topic:animals' },
    });

    emits.length = 0;
    useWordChainStore.setState({ selectedRoomTopic: null });
    useWordChainStore.getState().createCustomRoom();
    expect(emits).toHaveLength(1);
    expect(emits[0].event).toBe('room:create');
    expect(emits[0].data).toEqual({ userId: 'u1', turnPace: 'standard' });
    expect(emits[0].data).not.toHaveProperty('topic');
  });

  it("'room:created' / 'room:state' mang topicKey → roomTopicKey; sai/thiếu → null", () => {
    const players = [{ id: 'u1', displayName: 'Người Chơi', avatar: '😀', isBot: false }];
    fire(handlers, 'room:created', {
      roomCode: 'ABC123',
      hostId: 'u1',
      topicKey: 'topic:food',
      players,
    });
    expect(useWordChainStore.getState().roomTopicKey).toBe('topic:food');
    expect(useWordChainStore.getState().screen).toBe('custom-lobby');

    fire(handlers, 'room:state', {
      roomCode: 'ABC123',
      hostId: 'u1',
      topicKey: 'topic:science',
      players,
    });
    expect(useWordChainStore.getState().roomTopicKey).toBeNull();

    fire(handlers, 'room:state', {
      roomCode: 'ABC123',
      hostId: 'u1',
      topicKey: 'topic-group:daily-life',
      players,
    });
    expect(useWordChainStore.getState().roomTopicKey).toBe('topic-group:daily-life');

    fire(handlers, 'room:state', { roomCode: 'ABC123', hostId: 'u1', players });
    expect(useWordChainStore.getState().roomTopicKey).toBeNull();
  });

  it("'match:start' mang topicKey → chốt roomTopicKey; THIẾU trường → giữ roomTopicKey từ phòng chờ", () => {
    useWordChainStore.setState({ roomTopicKey: 'topic:sports' });
    fire(handlers, 'match:start', {
      matchId: 'm1',
      mode: 'custom_room',
      players: [],
      wordChain: [],
      // server cũ / payload chưa có topicKey — phòng riêng đã qua
      // room:state nên nhãn chủ đề phải còn nguyên khi vào ván.
    });
    expect(useWordChainStore.getState().roomTopicKey).toBe('topic:sports');
    expect(useWordChainStore.getState().screen).toBe('game');

    fire(handlers, 'match:start', {
      matchId: 'm2',
      mode: 'custom_room',
      players: [],
      wordChain: [],
      topicKey: 'topic:health',
    });
    expect(useWordChainStore.getState().roomTopicKey).toBe('topic:health');
  });

  it('leaveCustomRoom dọn roomTopicKey', () => {
    useWordChainStore.setState({ roomCode: 'ABC123', roomTopicKey: 'topic:food' });
    useWordChainStore.getState().leaveCustomRoom();
    expect(useWordChainStore.getState().roomTopicKey).toBeNull();
    expect(emits).toContainEqual({ event: 'room:leave', data: { roomCode: 'ABC123' } });
  });
});

// ─── CustomRoomScreen: picker chủ đề ───────────────────────

describe('CustomRoomScreen — chọn chủ đề khi tạo phòng', () => {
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
      user: { id: 'u1', displayName: 'Người Chơi', avatar: '😀' } as any,
      screen: 'custom-room',
      selectedRoomLevel: null,
      selectedRoomPace: 'standard',
      selectedRoomTopic: null,
      roomBotHunter: false,
      poolInfo: POOL_INFO,
      socketError: null,
    });
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    act(() => {
      root.render(createElement(CustomRoomScreen));
    });
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  const chipExact = (label: string) =>
    Array.from(container.querySelectorAll('button')).find(
      (b) => b.getAttribute('aria-pressed') !== null && b.textContent === label,
    );
  const chipStartsWith = (label: string) =>
    Array.from(container.querySelectorAll('button')).find(
      (b) => b.getAttribute('aria-pressed') !== null && b.textContent?.startsWith(label),
    );

  it('render đủ: nhóm "Chủ đề đơn" / "Phòng gộp", chip Không + 10 đơn + 4 gộp; mặc định chọn Không', () => {
    expect(container.textContent).toContain('Chủ đề đơn');
    expect(container.textContent).toContain('Phòng gộp');
    expect(chipExact('Không')?.getAttribute('aria-pressed')).toBe('true');
    for (const opt of TOPIC_ROOM_OPTIONS) {
      const chip = chipStartsWith(opt.label);
      expect(chip, `chip ${opt.label}`).toBeDefined();
      expect(chip?.getAttribute('aria-pressed')).toBe('false');
    }
    // Chủ đề không mở phòng đơn không được xuất hiện thành chip.
    expect(chipStartsWith('Khoa học')).toBeUndefined();
    expect(container.textContent).toContain('Không chọn chủ đề = mọi từ trong kho của phòng đều nối được');
  });

  it('bấm chip Động vật → store đổi + giải thích đổi; bấm chip gộp → key topic-group; Tạo phòng gửi đúng topic', () => {
    act(() => {
      chipStartsWith('Động vật')?.click();
    });
    expect(useWordChainStore.getState().selectedRoomTopic).toBe('topic:animals');
    expect(localStorage.getItem(roomTopicStorageKey('u1'))).toBe('topic:animals');
    expect(chipStartsWith('Động vật')?.getAttribute('aria-pressed')).toBe('true');
    expect(chipExact('Không')?.getAttribute('aria-pressed')).toBe('false');
    expect(container.textContent).toContain('Phòng chủ đề “Động vật”');

    act(() => {
      chipStartsWith('Thế giới tự nhiên')?.click();
    });
    expect(useWordChainStore.getState().selectedRoomTopic).toBe('topic-group:natural-world');

    const createBtn = Array.from(container.querySelectorAll('button')).find(
      (b) => b.textContent === 'Tạo phòng mới',
    );
    act(() => {
      createBtn?.click();
    });
    expect(emits).toContainEqual({
      event: 'room:create',
      data: { userId: 'u1', turnPace: 'standard', topic: 'topic-group:natural-world' },
    });

    act(() => {
      chipExact('Không')?.click();
    });
    expect(useWordChainStore.getState().selectedRoomTopic).toBeNull();
  });
});

// ─── CustomLobbyScreen: chip nhãn chủ đề ───────────────────

describe('CustomLobbyScreen — chip chủ đề ở phòng chờ', () => {
  let container: HTMLDivElement;
  let root: Root;

  function renderLobby(roomTopicKey: string | null) {
    useWordChainStore.setState({
      user: { id: 'u1', displayName: 'Người Chơi', avatar: '😀' } as any,
      screen: 'custom-lobby',
      roomCode: 'ABC123',
      roomPlayers: [{ id: 'u1', displayName: 'Người Chơi', avatar: '😀', isBot: false, lives: 3 }],
      roomHostId: 'u1',
      isHost: true,
      roomLevelCap: null,
      roomTurnPace: 'standard',
      roomTopicKey,
      poolInfo: POOL_INFO,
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

  it('phòng CÓ chủ đề → hiện chip "Chủ đề: Động vật"', () => {
    renderLobby('topic:animals');
    expect(container.textContent).toContain('Chủ đề: Động vật');
  });

  it('phòng gộp → chip mang nhãn gộp có "(gộp)"', () => {
    renderLobby('topic-group:work-money');
    expect(container.textContent).toContain('Chủ đề: Công việc & Tiền bạc (gộp)');
  });

  it('phòng KHÔNG chủ đề → không hiện chip chủ đề', () => {
    renderLobby(null);
    expect(container.textContent).not.toContain('Chủ đề:');
  });
});
