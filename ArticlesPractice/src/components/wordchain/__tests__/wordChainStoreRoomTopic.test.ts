// @vitest-environment jsdom
/**
 * Test MỚI (lượt 2), bản gọn cho phần CHỦ ĐỀ PHÒNG trong
 * wordChainStore — đặc tả đợt Phòng theo chủ đề, mục 6:
 *  - setSelectedRoomTopic: set + persist localStorage THEO TÀI KHOẢN
 *    (validate bằng isRoomTopicKey; key lạ → null; _applyProfile nạp
 *    lại đúng lựa chọn của từng tài khoản);
 *  - createCustomRoom: emit 'room:create' mang topic CHỈ khi đã chọn;
 *  - roomTopicKey: nạp từ 'room:created' / 'room:state' (sai/thiếu →
 *    null); leaveCustomRoom reset về null.
 * Mẫu fake socket rút gọn từ src/__tests__/unit/wordChainTopicRooms.test.tsx.
 */
import { describe, it, expect, beforeEach } from 'vitest';
import { useWordChainStore, roomTopicStorageKey } from '../../../stores/wordChainStore';

type Handler = (data: any) => void;

function makeFakeSocket() {
  const handlers = new Map<string, Handler>();
  const emits: { event: string; data: any }[] = [];
  const socket = {
    on: (event: string, fn: Handler) => {
      handlers.set(event, fn);
    },
    emit: (event: string, data: any) => {
      emits.push({ event, data });
    },
  } as any;
  return { handlers, emits, socket };
}

const profile = (id: string) =>
  ({
    id,
    displayName: `Người ${id}`,
    avatar: '😀',
    rp: 0,
    tier: 0,
    level: 1,
    rankName: 'Sắt',
    progress: 0,
    wins: 0,
    bestStreak: 0,
    totalWords: 0,
    matchHistory: [],
  }) as any;

describe('wordChainStore — selectedRoomTopic / roomTopicKey (bản gọn)', () => {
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

  it('set + persist theo tài khoản; key lạ → null (lưu "none")', () => {
    useWordChainStore.getState().setSelectedRoomTopic('topic:travel');
    expect(useWordChainStore.getState().selectedRoomTopic).toBe('topic:travel');
    expect(localStorage.getItem(roomTopicStorageKey('u1'))).toBe('topic:travel');
    // Tài khoản khác không bị dính lựa chọn của u1.
    expect(localStorage.getItem(roomTopicStorageKey('u2'))).toBeNull();

    useWordChainStore.getState().setSelectedRoomTopic('topic:science');
    expect(useWordChainStore.getState().selectedRoomTopic).toBeNull();
    expect(localStorage.getItem(roomTopicStorageKey('u1'))).toBe('none');

    useWordChainStore.getState().setSelectedRoomTopic(null);
    expect(useWordChainStore.getState().selectedRoomTopic).toBeNull();
  });

  it('đổi tài khoản → _applyProfile nạp lại lựa chọn đã lưu của tài khoản đó', () => {
    localStorage.setItem(roomTopicStorageKey('u9'), 'topic-group:daily-life');
    useWordChainStore.getState()._applyProfile(profile('u9'), { goToLobby: false, manageSocket: false });
    expect(useWordChainStore.getState().selectedRoomTopic).toBe('topic-group:daily-life');

    // Giá trị rác trong localStorage → null.
    localStorage.setItem(roomTopicStorageKey('u8'), 'topic:khong-ton-tai');
    useWordChainStore.getState()._applyProfile(profile('u8'), { goToLobby: false, manageSocket: false });
    expect(useWordChainStore.getState().selectedRoomTopic).toBeNull();
  });

  it("createCustomRoom emit 'room:create' mang topic chỉ khi đã chọn chủ đề", () => {
    useWordChainStore.setState({ selectedRoomTopic: 'topic:animals' });
    useWordChainStore.getState().createCustomRoom();
    const withTopic = emits.find((e) => e.event === 'room:create');
    expect(withTopic?.data).toMatchObject({ userId: 'u1', topic: 'topic:animals' });

    emits.length = 0;
    useWordChainStore.setState({ selectedRoomTopic: null });
    useWordChainStore.getState().createCustomRoom();
    const withoutTopic = emits.find((e) => e.event === 'room:create');
    expect(withoutTopic).toBeDefined();
    expect(withoutTopic!.data).not.toHaveProperty('topic');
  });

  it("'room:created'/'room:state' → roomTopicKey (sai/thiếu → null); leaveCustomRoom reset", () => {
    const players = [{ id: 'u1', displayName: 'Người Chơi', avatar: '😀', isBot: false }];
    const created = handlers.get('room:created');
    const state = handlers.get('room:state');
    expect(created).toBeDefined();
    expect(state).toBeDefined();

    created!({ roomCode: 'ABC123', hostId: 'u1', topicKey: 'topic:food', players });
    expect(useWordChainStore.getState().roomTopicKey).toBe('topic:food');

    state!({ roomCode: 'ABC123', hostId: 'u1', topicKey: 'topic:science', players });
    expect(useWordChainStore.getState().roomTopicKey).toBeNull();

    state!({ roomCode: 'ABC123', hostId: 'u1', players });
    expect(useWordChainStore.getState().roomTopicKey).toBeNull();

    state!({ roomCode: 'ABC123', hostId: 'u1', topicKey: 'topic:health', players });
    expect(useWordChainStore.getState().roomTopicKey).toBe('topic:health');

    useWordChainStore.getState().leaveCustomRoom();
    expect(useWordChainStore.getState().roomTopicKey).toBeNull();
  });
});
