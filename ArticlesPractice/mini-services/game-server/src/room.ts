/**
 * Room management for Word Chain game-server
 * Handles Custom Room creation, joining, and starting
 * Spec: FR-07, section 7.2
 */

import { createId } from '@paralleldrive/cuid2';
import { createBot } from './bot';
import { createGame, addPlayer, fillWithBots, startGame, type GameState, type GameCallbacks, type GameMode } from './game';

// ─── Room Code Generation ───────────────────────────────────

const ROOM_CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // exclude 0/O, 1/I

function generateRoomCode(): string {
  let code = '';
  for (let i = 0; i < 6; i++) {
    code += ROOM_CODE_CHARS.charAt(Math.floor(Math.random() * ROOM_CODE_CHARS.length));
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
 */
export function createRoom(hostId: string, hostName: string, hostAvatar: string, hostSocketId: string): RoomInfo {
  let code: string;
  do {
    code = generateRoomCode();
  } while (rooms.has(code));

  const game = createGame('custom_room', code);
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
    // Update socket
    room.playerSockets.set(userId, socketId);
    return { room };
  }

  addPlayer(room.game, userId, displayName, avatar, false, socketId);
  room.playerSockets.set(userId, socketId);

  return { room };
}

/**
 * Start a custom room game (host only)
 */
export function startRoom(code: string, hostId: string, callbacks: GameCallbacks): { game?: GameState; error?: string } {
  const room = rooms.get(code);
  if (!room) return { error: 'ROOM_NOT_FOUND' };
  if (room.hostId !== hostId) return { error: 'NOT_HOST' };
  if (room.game.started) return { error: 'ALREADY_STARTED' };

  // Fill with bots if needed
  const botsNeeded = 5 - room.game.players.length;
  const bots = Array.from({ length: botsNeeded }, () => createBot());
  fillWithBots(room.game, bots);

  // Register game by matchId
  gamesByMatchId.set(room.game.matchId, room.game);

  // Start the game
  startGame(room.game, callbacks);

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
