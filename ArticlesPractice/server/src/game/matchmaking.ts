/**
 * Matchmaking for Solo Rank and Vocab Practice
 * Handles queue management and game creation
 * Spec: FR-03, FR-08
 */

import { createBot } from './bot';
import { createGame, addPlayer, fillWithBots, startGame, type GameState, type GameCallbacks } from './game';
import type { CefrLevel } from './gradedPool';
import { registerGame } from './room';

// ─── Types ──────────────────────────────────────────────────

interface QueueEntry {
  userId: string;
  displayName: string;
  avatar: string;
  socketId: string;
  joinedAt: number;
}

// ─── Queue Store ────────────────────────────────────────────

const soloRankQueue: QueueEntry[] = [];
const MAX_QUEUE_WAIT_MS = 15_000; // 15s max wait before starting with bots
const MATCH_SIZE = 5;

let queueCheckInterval: ReturnType<typeof setInterval> | null = null;

/**
 * Add a player to the Solo Rank queue
 */
export function joinSoloQueue(userId: string, displayName: string, avatar: string, socketId: string): void {
  // Remove if already in queue
  const existingIdx = soloRankQueue.findIndex(q => q.userId === userId);
  if (existingIdx >= 0) {
    soloRankQueue.splice(existingIdx, 1);
  }

  soloRankQueue.push({
    userId,
    displayName,
    avatar,
    socketId,
    joinedAt: Date.now(),
  });
}

/**
 * Remove a player from queue
 */
export function leaveSoloQueue(userId: string): void {
  const idx = soloRankQueue.findIndex(q => q.userId === userId);
  if (idx >= 0) {
    soloRankQueue.splice(idx, 1);
  }
}

/**
 * Remove by socket id (on disconnect)
 */
export function leaveQueueBySocket(socketId: string): void {
  const idx = soloRankQueue.findIndex(q => q.socketId === socketId);
  if (idx >= 0) {
    soloRankQueue.splice(idx, 1);
  }
}

/** WC-02: callbacks phải là FACTORY tạo theo từng trận (theo matchId),
 *  không phải một object dùng chung — bản cũ truyền callbacks rỗng khiến
 *  Solo Rank không emit sự kiện nào và không lưu được kết quả. */
export type CallbacksFactory = (game: GameState) => GameCallbacks;

/**
 * Try to create a match from the queue
 * Called periodically or when queue reaches MATCH_SIZE
 */
export function tryCreateMatch(makeCallbacks: CallbacksFactory, onMatchCreated: (game: GameState, socketIds: string[]) => void): void {
  if (soloRankQueue.length === 0) return;

  const now = Date.now();

  // Check if we have enough players OR if oldest player has waited too long
  const oldestEntry = soloRankQueue[0];
  const waitedTooLong = (now - oldestEntry.joinedAt) >= MAX_QUEUE_WAIT_MS;

  if (soloRankQueue.length >= MATCH_SIZE || waitedTooLong) {
    // Take up to MATCH_SIZE players from queue
    const matchPlayers = soloRankQueue.splice(0, MATCH_SIZE);

    // Create game
    const game = createGame('solo_rank');

    const socketIds: string[] = [];
    for (const entry of matchPlayers) {
      addPlayer(game, entry.userId, entry.displayName, entry.avatar, false, entry.socketId);
      socketIds.push(entry.socketId);
    }

    // Fill remaining with bots
    const botsNeeded = MATCH_SIZE - matchPlayers.length;
    const bots = Array.from({ length: botsNeeded }, () => createBot());
    fillWithBots(game, bots);

    // Register game
    registerGame(game);

    // Tạo callbacks riêng cho trận này TRƯỚC khi start
    const callbacks = makeCallbacks(game);

    // Gắn socket + phát match:start TRƯỚC startGame để turn:start đầu tiên
    // (phát ngay trong startGame) tới được phòng đã có người nghe.
    onMatchCreated(game, socketIds);

    // Start game
    startGame(game, callbacks);
  }
}

/**
 * Create a Vocab Practice game (single player + 4 bots)
 * WC-03: chỉ TẠO và đăng ký game, KHÔNG startGame — caller gắn socket vào
 * phòng sự kiện của trận, tạo callbacks qua registry rồi mới startGame,
 * để mọi sự kiện cả trận đi về đúng một phòng duy nhất.
 * Pha 1 game theo cấp: `levelCap` là cấp phòng do client chọn — mặc định
 * A2 khi client không gửi (cấp mặc định cho người mới, quyết định chốt #7).
 */
export function createVocabPractice(
  userId: string,
  displayName: string,
  avatar: string,
  socketId: string,
  levelCap: CefrLevel = 'A2'
): GameState {
  const game = createGame('vocab_practice', undefined, levelCap);

  addPlayer(game, userId, displayName, avatar, false, socketId);

  // 4 bots
  const bots = Array.from({ length: 4 }, () => createBot());
  fillWithBots(game, bots);

  registerGame(game);

  return game;
}

/**
 * Start periodic queue checking
 */
export function startQueueChecker(makeCallbacks: CallbacksFactory, onMatchCreated: (game: GameState, socketIds: string[]) => void): void {
  if (queueCheckInterval) return;
  queueCheckInterval = setInterval(() => {
    tryCreateMatch(makeCallbacks, onMatchCreated);
  }, 2000); // check every 2s
}

/**
 * Stop queue checker
 */
export function stopQueueChecker(): void {
  if (queueCheckInterval) {
    clearInterval(queueCheckInterval);
    queueCheckInterval = null;
  }
}

/**
 * Get queue size (for monitoring)
 */
export function getQueueSize(): number {
  return soloRankQueue.length;
}
