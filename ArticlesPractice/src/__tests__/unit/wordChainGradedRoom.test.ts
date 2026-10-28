// @vitest-environment jsdom
/**
 * Test Pha 2 game Nối Từ — PHÒNG RIÊNG THEO CẤP (frontend):
 *  - store: createCustomRoom chỉ gửi levelCap khi chủ phòng đã chọn cấp
 *    (Không giới hạn → không gửi trường, server hiểu là luật cũ);
 *    lựa chọn nhớ theo tài khoản qua localStorage; room:created /
 *    room:state mang levelCap → roomLevelCap; rời phòng dọn roomLevelCap.
 *  - CustomRoomScreen: chip "Không giới hạn" + A1–C1 (không C2) kèm số
 *    từ pool, bấm chip đổi store + dòng giải thích, nút tạo phòng gửi
 *    đúng cấp đã chọn.
 *  - CustomLobbyScreen: hiện dòng trần cấp của phòng (kèm số từ) hoặc
 *    dòng "Không giới hạn cấp — luật tự do".
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

import {
  useWordChainStore,
  roomLevelStorageKey,
} from '../../stores/wordChainStore';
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

// ─── Store ──────────────────────────────────────────────────

describe('wordChainStore — phòng riêng theo cấp (Pha 2)', () => {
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
      roomLevelCap: null,
      // Mục 2/4 (đợt áp nghiên cứu): reset lựa chọn nhịp + bot hunter
      // về mặc định để test không rò trạng thái giữa các ca.
      selectedRoomPace: 'standard',
      roomTurnPace: 'standard',
      roomBotHunter: false,
      socketError: null,
      poolInfo: null,
    });
    useWordChainStore.getState()._setupSocketListeners();
  });

  it('createCustomRoom CÓ chọn cấp → gửi kèm levelCap; KHÔNG giới hạn → không gửi trường levelCap', () => {
    // LÝ DO SỬA TEST (Mục 2, đợt áp nghiên cứu): createCustomRoom nay
    // LUÔN gửi thêm turnPace (mặc định 'standard') theo hợp đồng mới
    // của 'room:create' — payload kỳ vọng phải cộng trường này.
    useWordChainStore.setState({ selectedRoomLevel: 'B1' });
    useWordChainStore.getState().createCustomRoom();
    expect(emits).toContainEqual({
      event: 'room:create',
      data: { userId: 'u1', levelCap: 'B1', turnPace: 'standard' },
    });

    emits.length = 0;
    useWordChainStore.setState({ selectedRoomLevel: null });
    useWordChainStore.getState().createCustomRoom();
    expect(emits).toHaveLength(1);
    expect(emits[0].event).toBe('room:create');
    expect(emits[0].data).toEqual({ userId: 'u1', turnPace: 'standard' });
    expect(emits[0].data).not.toHaveProperty('levelCap');
  });

  it('setRoomLevel lưu localStorage theo hồ sơ (cấp hoặc "none"); _applyProfile đọc lại đúng', () => {
    useWordChainStore.getState().setRoomLevel('A1');
    expect(localStorage.getItem(roomLevelStorageKey('u1'))).toBe('A1');
    useWordChainStore.getState().setRoomLevel(null);
    expect(localStorage.getItem(roomLevelStorageKey('u1'))).toBe('none');

    localStorage.setItem(roomLevelStorageKey('u9'), 'B2');
    useWordChainStore.getState()._applyProfile(
      { id: 'u9', displayName: 'Chín', avatar: '😀', rp: 0, tier: 0, level: 1, rankName: 'Sắt', progress: 0, wins: 0, bestStreak: 0, totalWords: 0, matchHistory: [] },
      { goToLobby: false, manageSocket: false }
    );
    expect(useWordChainStore.getState().selectedRoomLevel).toBe('B2');
  });

  it("'room:created' / 'room:state' mang levelCap → roomLevelCap; thiếu → null (luật cũ)", () => {
    fire(handlers, 'room:created', {
      roomCode: 'ABC123',
      hostId: 'u1',
      levelCap: 'A1',
      players: [{ id: 'u1', displayName: 'Người Chơi', avatar: '😀', isBot: false }],
    });
    expect(useWordChainStore.getState().roomLevelCap).toBe('A1');
    expect(useWordChainStore.getState().screen).toBe('custom-lobby');

    fire(handlers, 'room:state', {
      roomCode: 'ABC123',
      hostId: 'u1',
      players: [{ id: 'u1', displayName: 'Người Chơi', avatar: '😀', isBot: false }],
    });
    expect(useWordChainStore.getState().roomLevelCap).toBeNull();
  });

  it('leaveCustomRoom dọn roomLevelCap và báo server rời phòng', () => {
    useWordChainStore.setState({ roomCode: 'ABC123', roomLevelCap: 'C1' });
    useWordChainStore.getState().leaveCustomRoom();
    expect(useWordChainStore.getState().roomLevelCap).toBeNull();
    expect(emits).toContainEqual({ event: 'room:leave', data: { roomCode: 'ABC123' } });
  });
});

// ─── CustomRoomScreen: picker chọn cấp ─────────────────────

describe('CustomRoomScreen — chọn trần cấp khi tạo phòng (Pha 2)', () => {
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

  const chipFor = (label: string) =>
    Array.from(container.querySelectorAll('button')).find(
      (b) => b.getAttribute('aria-pressed') !== null && b.textContent?.startsWith(label),
    );

  it('hiện chip Không giới hạn + A1–C1 kèm số từ, KHÔNG chip C2; mặc định chọn Không giới hạn', () => {
    expect(chipFor('Không giới hạn')?.getAttribute('aria-pressed')).toBe('true');
    for (const level of ['A1', 'A2', 'B1', 'B2', 'C1']) {
      expect(chipFor(level), `chip ${level}`).toBeDefined();
      expect(chipFor(level)?.getAttribute('aria-pressed')).toBe('false');
    }
    expect(chipFor('C2')).toBeUndefined();
    expect(chipFor('A1')?.textContent).toContain((1365).toLocaleString('vi-VN'));
    expect(container.textContent).toContain('Không giới hạn = dùng toàn bộ kho từ, không chặn cấp');
  });

  it('bấm chip B1 → store đổi lựa chọn + giải thích đổi; bấm Tạo phòng → gửi levelCap B1', () => {
    act(() => {
      chipFor('B1')?.click();
    });
    expect(useWordChainStore.getState().selectedRoomLevel).toBe('B1');
    expect(localStorage.getItem(roomLevelStorageKey('u1'))).toBe('B1');
    expect(chipFor('B1')?.getAttribute('aria-pressed')).toBe('true');
    expect(container.textContent).toContain('Phòng cấp B1: chỉ dùng từ cấp B1 trở xuống');

    const createBtn = Array.from(container.querySelectorAll('button')).find(
      (b) => b.textContent === 'Tạo phòng mới',
    );
    act(() => {
      createBtn?.click();
    });
    // LÝ DO SỬA TEST (Mục 2, đợt áp nghiên cứu): payload 'room:create'
    // nay luôn kèm turnPace mặc định 'standard' — xem ca store ở trên.
    expect(emits).toContainEqual({
      event: 'room:create',
      data: { userId: 'u1', levelCap: 'B1', turnPace: 'standard' },
    });
  });

  it('giữ Không giới hạn → Tạo phòng KHÔNG gửi levelCap', () => {
    const createBtn = Array.from(container.querySelectorAll('button')).find(
      (b) => b.textContent === 'Tạo phòng mới',
    );
    act(() => {
      createBtn?.click();
    });
    expect(emits).toHaveLength(1);
    expect(emits[0].data).not.toHaveProperty('levelCap');
  });
});

// ─── CustomLobbyScreen: hiển thị trần cấp ──────────────────

describe('CustomLobbyScreen — dòng trần cấp ở phòng chờ (Pha 2)', () => {
  let container: HTMLDivElement;
  let root: Root;

  function renderLobby(roomLevelCap: 'A1' | null) {
    useWordChainStore.setState({
      user: { id: 'u1', displayName: 'Người Chơi', avatar: '😀' } as any,
      screen: 'custom-lobby',
      roomCode: 'ABC123',
      roomPlayers: [{ id: 'u1', displayName: 'Người Chơi', avatar: '😀', isBot: false, lives: 3 }],
      roomHostId: 'u1',
      isHost: true,
      roomLevelCap,
      roomTurnPace: 'standard',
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

  it('phòng CÓ cấp → hiện "Phòng cấp A1 — chỉ dùng từ cấp A1 trở xuống" kèm số từ', () => {
    renderLobby('A1');
    expect(container.textContent).toContain('Phòng cấp A1 — chỉ dùng từ cấp A1 trở xuống');
    expect(container.textContent).toContain((1365).toLocaleString('vi-VN'));
  });

  it('phòng KHÔNG cấp → hiện "Không giới hạn cấp — dùng toàn bộ kho từ, không chặn cấp" (Đợt B B-02)', () => {
    renderLobby(null);
    expect(container.textContent).toContain('Không giới hạn cấp — dùng toàn bộ kho từ, không chặn cấp');
  });
});
