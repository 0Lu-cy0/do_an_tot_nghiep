/**
 * Matchmaking for Solo Rank and Vocab Practice
 * Handles queue management and game creation
 * Spec: FR-03, FR-08
 */

import { createBot, botProfileForContext } from './bot';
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
  /** Pha 3 (§4.7/§5): bracket cấp của người chơi — hàng đợi đấu hạng
   *  tách theo bracket, chỉ ghép người CÙNG bracket vào một ván. */
  levelCap: CefrLevel;
}

// ─── Queue Store ────────────────────────────────────────────

const soloRankQueue: QueueEntry[] = [];
const MAX_QUEUE_WAIT_MS = 15_000; // 15s max wait before starting with bots
const MATCH_SIZE = 5;

let queueCheckInterval: ReturnType<typeof setInterval> | null = null;

/**
 * Add a player to the Solo Rank queue, in the bracket they picked
 * (Pha 3: bracket do client chọn ở sảnh; tầng socket chuẩn hoá về A2
 * khi thiếu/sai — cấp mặc định người mới, quyết định chốt #7).
 */
export function joinSoloQueue(userId: string, displayName: string, avatar: string, socketId: string, levelCap: CefrLevel): void {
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
    levelCap,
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
 * Pha 3 (§4.7): chọn bracket sẵn sàng mở ván — bracket có ít nhất
 * MATCH_SIZE người, hoặc có người chờ lâu nhất (của riêng bracket đó)
 * đã chờ ≥ MAX_QUEUE_WAIT_MS. Khi nhiều bracket cùng sẵn sàng, bracket
 * có người chờ lâu nhất được mở trước. KHÔNG bao giờ ghép chéo bracket:
 * người ở bracket khác không bị kéo vào lấp chỗ — chỗ trống do bot lấp
 * (bot chơi trong pool của bracket qua game.levelCap).
 */
function pickReadyBracket(): CefrLevel | null {
  const now = Date.now();
  const byLevel = new Map<CefrLevel, QueueEntry[]>();
  for (const entry of soloRankQueue) {
    const list = byLevel.get(entry.levelCap);
    if (list) list.push(entry);
    else byLevel.set(entry.levelCap, [entry]);
  }
  let best: { level: CefrLevel; oldestJoinedAt: number } | null = null;
  for (const [level, entries] of byLevel) {
    // Hàng đợi FIFO toàn cục nên entries[0] là người chờ lâu nhất của bracket.
    const oldest = entries[0];
    if (entries.length >= MATCH_SIZE || now - oldest.joinedAt >= MAX_QUEUE_WAIT_MS) {
      if (!best || oldest.joinedAt < best.oldestJoinedAt) {
        best = { level, oldestJoinedAt: oldest.joinedAt };
      }
    }
  }
  return best?.level ?? null;
}

/** Lấy tối đa MATCH_SIZE người của một bracket (FIFO), xoá khỏi hàng đợi. */
function takeBracketPlayers(level: CefrLevel): QueueEntry[] {
  const taken: QueueEntry[] = [];
  for (let i = soloRankQueue.length - 1; i >= 0 && taken.length < MATCH_SIZE; i--) {
    if (soloRankQueue[i].levelCap === level) {
      taken.unshift(soloRankQueue[i]);
      soloRankQueue.splice(i, 1);
    }
  }
  return taken;
}

/**
 * Try to create a match from the queue
 * Called periodically or when queue reaches MATCH_SIZE
 * Pha 3: lặp mở ván theo từng bracket sẵn sàng cho tới khi không còn
 * bracket nào đủ điều kiện.
 */
export function tryCreateMatch(makeCallbacks: CallbacksFactory, onMatchCreated: (game: GameState, socketIds: string[]) => void): void {
  for (;;) {
    const bracket = pickReadyBracket();
    if (!bracket) return;

    const matchPlayers = takeBracketPlayers(bracket);

    // Create game — Pha 3: ván ranked luôn mang trần cấp của bracket,
    // engine gác cổng theo pool bracket qua game.levelCap (đường Pha 1).
    const game = createGame('solo_rank', undefined, bracket);

    const socketIds: string[] = [];
    for (const entry of matchPlayers) {
      addPlayer(game, entry.userId, entry.displayName, entry.avatar, false, entry.socketId);
      socketIds.push(entry.socketId);
    }

    // Fill remaining with bots — mục 4: bot lấp chỗ ở ván RANKED mang
    // hồ sơ 'hunter' đồng đều (botProfileForContext của solo_rank);
    // ngoài hồ sơ này, ranked không đổi gì (nhịp 10s/RP nguyên vẹn).
    const botsNeeded = MATCH_SIZE - matchPlayers.length;
    const bots = Array.from({ length: botsNeeded }, () => createBot(botProfileForContext('solo_rank')));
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

  // 4 bots — mục 4: Học từ mới là môi trường học nên bot mang hồ sơ
  // 'opener' (mở đường) qua botProfileForContext của vocab_practice.
  const bots = Array.from({ length: 4 }, () => createBot(botProfileForContext('vocab_practice')));
  fillWithBots(game, bots);

  registerGame(game);

  return game;
}

/**
 * Create a Daily Chain game (Đợt 2, mục 5 — SOLO THẬT: 1 người thật,
 * KHÔNG bot). Theo đúng khuôn createVocabPractice: chỉ TẠO và đăng ký
 * game, KHÔNG startGame — caller (tầng socket) gắn socket vào phòng sự
 * kiện, tạo callbacks qua registry, phát 'match:start' rồi mới start.
 * `levelCap` BẮT BUỘC có (caller chuẩn hoá, mặc định A2 như Học từ mới);
 * `startWord` là từ mở đầu của seed tất định (dailySeed.getDailySeed)
 * do caller tra — engine gieo đúng từ đó qua startWordOverride.
 * `dateKey`/`challengeId` chỉ để tầng socket chép vào payload lưu trận:
 * ván Daily thường mang challengeId null; ván thách đấu mang id thử
 * thách và dateKey của thử thách.
 */
export function createDailyGame(
  userId: string,
  displayName: string,
  avatar: string,
  socketId: string,
  levelCap: CefrLevel,
  startWord: string,
  opts?: { dateKey?: string | null; challengeId?: string | null }
): GameState {
  const game = createGame('daily_chain', undefined, levelCap, {
    startWordOverride: startWord,
    dailyDateKey: opts?.dateKey ?? null,
    challengeId: opts?.challengeId ?? null,
  });

  addPlayer(game, userId, displayName, avatar, false, socketId);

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

/** Pha 3: số người đang chờ trong một bracket (giám sát/test). */
export function getQueueSizeForLevel(level: CefrLevel): number {
  return soloRankQueue.filter(q => q.levelCap === level).length;
}
