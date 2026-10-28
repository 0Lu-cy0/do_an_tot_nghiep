/**
 * Room management for Word Chain game-server
 * Handles Custom Room creation, joining, and starting
 * Spec: FR-07, section 7.2
 */

import { createId } from '@paralleldrive/cuid2';
import { randomInt } from 'node:crypto';
import { createBot, botProfileForContext } from './bot';
import { createGame, addPlayer, fillWithBots, type GameState, type GameMode, type TurnPace } from './game';
import type { CefrLevel } from './gradedPool';

// ─── Room Code Generation ───────────────────────────────────

const ROOM_CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // exclude 0/O, 1/I

function generateRoomCode(): string {
  // WC-14 (một phần): dùng nguồn ngẫu nhiên mật mã thay Math.random
  let code = '';
  for (let i = 0; i < 6; i++) {
    code += ROOM_CODE_CHARS.charAt(randomInt(ROOM_CODE_CHARS.length));
  }
  return code;
}

// ─── Room Store ─────────────────────────────────────────────

export interface RoomInfo {
  code: string;
  hostId: string;
  game: GameState;
  playerSockets: Map<string, string>; // userId → socketId
}

const rooms = new Map<string, RoomInfo>();     // roomCode → RoomInfo
const gamesByMatchId = new Map<string, GameState>(); // matchId → GameState (for active games)

/**
 * Create a new custom room
 * Pha 2 game theo cấp: `levelCap` do chủ phòng chọn khi tạo (null/không
 * truyền = phòng luật cũ words.txt — tương thích ngược với client cũ).
 * Trần cấp được ghi vào GameState ngay từ đầu để phòng chờ (room:state)
 * hiển thị được cấp và startRoom dùng nguyên game đó mở ván có cấp.
 */
export function createRoom(
  hostId: string,
  hostName: string,
  hostAvatar: string,
  hostSocketId: string,
  levelCap?: CefrLevel | null,
  turnPace?: TurnPace | null,
  botHunterEnabled?: boolean,
  topicKey?: string | null
): RoomInfo {
  let code: string;
  do {
    code = generateRoomCode();
  } while (rooms.has(code));

  // Mục 2 + 4: nhịp phòng (turnPace — tầng socket đã chuẩn hoá, vắng
  // mặt → createGame tự về mặc định 'standard' 15s) và cờ bot hunter
  // được chốt thẳng vào GameState ngay từ lúc tạo phòng, để phòng chờ
  // (room:state) phơi đúng nhịp và startRoom gán hồ sơ bot theo cờ này.
  const game = createGame('custom_room', code, levelCap ?? null, {
    turnPace: turnPace ?? undefined,
    botHunterEnabled: botHunterEnabled ?? false,
    // Phòng theo chủ đề: key đã chuẩn hoá ở tầng socket (sai → null);
    // createGame tự normalize lại + chỉ custom_room mới tôn trọng.
    topicKey: topicKey ?? null,
  });
  addPlayer(game, hostId, hostName, hostAvatar, false, hostSocketId);

  const room: RoomInfo = {
    code,
    hostId,
    game,
    playerSockets: new Map([[hostId, hostSocketId]]),
  };

  rooms.set(code, room);
  return room;
}

/**
 * Join an existing room
 */
export function joinRoom(code: string, userId: string, displayName: string, avatar: string, socketId: string): { room?: RoomInfo; error?: string } {
  const room = rooms.get(code);
  if (!room) return { error: 'ROOM_NOT_FOUND' };
  if (room.game.started) return { error: 'ROOM_IN_PROGRESS' };
  if (room.game.players.length >= 5) return { error: 'ROOM_FULL' };

  // Check if already in room
  const existing = room.game.players.find(p => p.id === userId);
  if (existing) {
    // WC-15: cập nhật CẢ socketId trên Player (game.ts phát hint theo player.socketId)
    existing.socketId = socketId;
    room.playerSockets.set(userId, socketId);
    return { room };
  }

  addPlayer(room.game, userId, displayName, avatar, false, socketId);
  room.playerSockets.set(userId, socketId);

  return { room };
}

/**
 * Prepare a custom room game (host only): fill bots + register game.
 * KHÔNG tự startGame — caller (index.ts) phải gắn socket vào phòng sự kiện,
 * phát match:start, tạo callbacks theo registry rồi mới gọi startGame(game, callbacks).
 * Nhờ vậy callbacks được tạo đúng MỘT lần cho cả trận (WC-02/WC-03).
 */
export function startRoom(code: string, hostId: string): { game?: GameState; error?: string } {
  const room = rooms.get(code);
  if (!room) return { error: 'ROOM_NOT_FOUND' };
  if (room.hostId !== hostId) return { error: 'NOT_HOST' };
  if (room.game.started) return { error: 'ALREADY_STARTED' };

  // Fill with bots if needed — mục 4: hồ sơ theo ngữ cảnh phòng riêng:
  // 'hunter' khi chủ phòng đã bật botHunterEnabled, ngoài ra 'balanced'.
  const botsNeeded = 5 - room.game.players.length;
  const botProfile = botProfileForContext(room.game.mode, { hunterEnabled: room.game.botHunterEnabled });
  const bots = Array.from({ length: botsNeeded }, () => createBot(botProfile));
  fillWithBots(room.game, bots);

  // Register game by matchId
  gamesByMatchId.set(room.game.matchId, room.game);

  return { game: room.game };
}

/**
 * Remove a room
 */
export function removeRoom(code: string): void {
  const room = rooms.get(code);
  if (room) {
    gamesByMatchId.delete(room.game.matchId);
    rooms.delete(code);
  }
}

// ─── Leave Room (P1-14) ─────────────────────────────────────

export interface LeaveRoomResult {
  room?: RoomInfo;
  error?: string;
  /** Phòng đã giải tán vì không còn người chơi nào. */
  dissolved?: boolean;
  /** Có giá trị khi người rời là chủ phòng và host đã chuyển cho người khác. */
  newHostId?: string;
}

/**
 * Rời phòng riêng: gỡ tư cách thành viên của user khỏi phòng.
 * - Phòng chờ (ván chưa bắt đầu): gỡ khỏi danh sách người chơi; chủ phòng
 *   rời thì chuyển host cho người còn lại đầu tiên trong danh sách; phòng
 *   trống → giải tán (xoá khỏi store).
 * - Ván đang chạy: chỉ gỡ ánh xạ socket — người chơi VẪN nằm trong roster
 *   của trận (việc loại khỏi trận thuộc tầng socket, qua eliminatePlayer),
 *   để kết quả/xếp hạng cuối ván không mất người.
 */
export function leaveRoom(code: string, userId: string): LeaveRoomResult {
  const room = rooms.get(code);
  if (!room) return { error: 'ROOM_NOT_FOUND' };

  const isMember = room.playerSockets.has(userId) || room.game.players.some(p => p.id === userId);
  if (!isMember) return { error: 'NOT_IN_ROOM' };

  room.playerSockets.delete(userId);

  if (room.game.started) {
    return { room };
  }

  room.game.players = room.game.players.filter(p => p.id !== userId);

  if (room.game.players.length === 0) {
    rooms.delete(code);
    return { dissolved: true };
  }

  let newHostId: string | undefined;
  if (room.hostId === userId) {
    room.hostId = room.game.players[0].id;
    newHostId = room.hostId;
  }
  return { room, newHostId };
}

/**
 * Tìm phòng riêng mà user đang là thành viên (phục vụ dọn ghế khi mất
 * kết nối ở phòng chờ — chống "phòng ma" chiếm slot, P1-14).
 */
export function findRoomByUserId(userId: string): RoomInfo | undefined {
  for (const room of rooms.values()) {
    if (room.playerSockets.has(userId) || room.game.players.some(p => p.id === userId)) {
      return room;
    }
  }
  return undefined;
}

/**
 * Get room by code
 */
export function getRoom(code: string): RoomInfo | undefined {
  return rooms.get(code);
}

/**
 * Get active game by matchId
 */
export function getGameByMatchId(matchId: string): GameState | undefined {
  return gamesByMatchId.get(matchId);
}

/**
 * WC-04: tìm trận đang diễn ra mà user là người chơi (phục vụ disconnect/reconnect)
 * Người đã RỜI CHỦ ĐỘNG (hasLeft — leaveMatch ở game.ts) bị loại trừ:
 * resync sau khi họ vào lại không được khôi phục họ thành người chơi
 * đang hoạt động của ván đó nữa (P2-13 bổ sung), và disconnect muộn của
 * họ cũng không kích hoạt lại luồng ân hạn/loại trận.
 */
export function findActiveGameByUserId(userId: string): GameState | undefined {
  for (const game of gamesByMatchId.values()) {
    if (!game.ended && game.players.some(p => p.id === userId && !p.isBot && !p.hasLeft)) {
      return game;
    }
  }
  return undefined;
}

/**
 * Register a game (used by matchmaking)
 */
export function registerGame(game: GameState): void {
  gamesByMatchId.set(game.matchId, game);
}

/**
 * Unregister a game
 */
export function unregisterGame(matchId: string): void {
  gamesByMatchId.delete(matchId);
}

/**
 * Get rooms count (for monitoring)
 */
export function getActiveRoomsCount(): number {
  return rooms.size;
}

/**
 * Get active games count
 */
export function getActiveGamesCount(): number {
  return gamesByMatchId.size;
}
