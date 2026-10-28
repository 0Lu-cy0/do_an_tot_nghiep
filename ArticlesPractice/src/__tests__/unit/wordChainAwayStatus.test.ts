/**
 * Test trạng thái "đang bận" (away) của wordChainStore — thuần hiển thị:
 *  - sự kiện 'player:away' từ server ghi/xoá cờ trong awayByPlayer;
 *  - snapshot 'match:state' là nguồn sự thật HIỆN TẠI (thay toàn bộ);
 *  - setMyAway emit 'player:away' { matchId, away } và KHÔNG khử trùng
 *    lặp phía client (server đã xoá cờ lúc disconnect — xem store);
 *  - 'player:left' xoá cờ bận của người rời/mất kết nối.
 */
import { describe, it, expect, beforeEach } from 'vitest';
import { useWordChainStore } from '../../stores/wordChainStore';

type Handler = (data: any) => void;
type EmitCall = { event: string; payload: any };

function makeFakeSocket() {
  const handlers = new Map<string, Handler>();
  const emitCalls: EmitCall[] = [];
  const socket = {
    on: (event: string, fn: Handler) => {
      handlers.set(event, fn);
    },
    emit: (event: string, payload: any) => {
      emitCalls.push({ event, payload });
    },
  } as any;
  return { handlers, emitCalls, socket };
}

function fire(handlers: Map<string, Handler>, event: string, data: any) {
  const fn = handlers.get(event);
  expect(fn, `handler cho sự kiện ${event} phải tồn tại`).toBeDefined();
  fn!(data);
}

function snapshot(players: any[]) {
  return {
    matchId: 'm1',
    mode: 'solo_rank',
    roomCode: null,
    wordChain: ['apple'],
    players,
    currentPlayerId: 'u1',
    deadline: 3_000_000,
  };
}

const PLAYER_U1 = { id: 'u1', displayName: 'Mình', avatar: '😀', isBot: false, lives: 3, eliminated: false, wordsCount: 0 };
const PLAYER_U2 = { id: 'u2', displayName: 'Bạn Hai', avatar: '🙂', isBot: false, lives: 3, eliminated: false, wordsCount: 0 };

describe('wordChainStore — trạng thái "đang bận" (player:away)', () => {
  let handlers: Map<string, Handler>;
  let emitCalls: EmitCall[];

  beforeEach(() => {
    const fake = makeFakeSocket();
    handlers = fake.handlers;
    emitCalls = fake.emitCalls;
    useWordChainStore.setState({
      socket: fake.socket,
      user: { id: 'u1' } as any,
      matchId: 'm1',
      players: [PLAYER_U1, PLAYER_U2] as any,
      wordChain: [],
      presenceByPlayer: {},
      awayByPlayer: {},
      eventFeed: null,
      eventFeedKind: null,
    });
    useWordChainStore.getState()._setupSocketListeners();
  });

  it("a. 'player:away' away:true ghi cờ; away:false xoá hẳn entry", () => {
    fire(handlers, 'player:away', { matchId: 'm1', userId: 'u2', away: true });
    expect(useWordChainStore.getState().awayByPlayer).toEqual({ u2: true });

    fire(handlers, 'player:away', { matchId: 'm1', userId: 'u2', away: false });
    expect(useWordChainStore.getState().awayByPlayer).toEqual({});
  });

  it("b. 'match:state' chỉ giữ người away === true; snapshot sau không ai away → awayByPlayer = {}", () => {
    fire(handlers, 'match:state', snapshot([
      { ...PLAYER_U1, away: true },
      { ...PLAYER_U2 },
    ]));
    expect(useWordChainStore.getState().awayByPlayer).toEqual({ u1: true });

    fire(handlers, 'match:state', snapshot([
      { ...PLAYER_U1 },
      { ...PLAYER_U2 },
    ]));
    expect(useWordChainStore.getState().awayByPlayer).toEqual({});
  });

  it("c. setMyAway emit đúng ('player:away', { matchId, away }); matchId null → không emit; gọi 2 lần → emit cả 2 (không dedupe)", () => {
    useWordChainStore.getState().setMyAway(true);
    expect(emitCalls).toEqual([{ event: 'player:away', payload: { matchId: 'm1', away: true } }]);

    emitCalls.length = 0;
    useWordChainStore.setState({ matchId: null });
    useWordChainStore.getState().setMyAway(true);
    expect(emitCalls).toEqual([]);

    useWordChainStore.setState({ matchId: 'm1' });
    useWordChainStore.getState().setMyAway(true);
    useWordChainStore.getState().setMyAway(true);
    expect(emitCalls).toEqual([
      { event: 'player:away', payload: { matchId: 'm1', away: true } },
      { event: 'player:away', payload: { matchId: 'm1', away: true } },
    ]);
  });

  it("d. 'player:left' xoá cờ bận của người rời/mất kết nối", () => {
    useWordChainStore.setState({ awayByPlayer: { u2: true } });
    fire(handlers, 'player:left', { userId: 'u2', reason: 'disconnect' });
    expect(useWordChainStore.getState().awayByPlayer).toEqual({});
    expect(useWordChainStore.getState().awayByPlayer).not.toHaveProperty('u2');
  });
});
