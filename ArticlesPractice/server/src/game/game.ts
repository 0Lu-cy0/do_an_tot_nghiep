/**
 * Game logic for Word Chain
 * Manages a single match: turns, word validation, lives, hints, scoring
 * Spec: FR-03, FR-04, FR-05, FR-06, FR-07, FR-08
 */

import { createId } from '@paralleldrive/cuid2';
import { isValidWord, findWordsStartingWith } from './words';
import { botSelectWord, getBotDelay, shouldBotFail, type BotPlayer } from './bot';

// ─── Types ──────────────────────────────────────────────────

export interface Player {
  id: string;
  displayName: string;
  avatar: string;
  isBot: boolean;
  socketId?: string;    // undefined for bots
  lives: number;
  wordsCount: number;
  eliminated: boolean;
  hasLeft: boolean;     // rời ván CHỦ ĐỘNG (match:leave / room:leave) — khác bị loại do hết mạng/mất kết nối: resync không kéo người này lại vào ván
  placement: number;    // 0 = still playing
  hintsUsed: number;
  streak: number;       // current consecutive correct words
  bestStreak: number;
}

export type GameMode = 'solo_rank' | 'custom_room' | 'vocab_practice';

export interface GameState {
  matchId: string;
  mode: GameMode;
  roomCode?: string;
  players: Player[];
  wordChain: string[];
  usedWords: Set<string>;
  currentTurnIndex: number; // legacy: chỉ còn để đồng bộ hiển thị, KHÔNG dùng tính lượt
  currentPlayerId: string | null; // WC-09: lượt được tính theo định danh người chơi, không theo chỉ số mảng active
  currentTurnId: number;    // WC-13: tăng mỗi lượt, timer cũ tự vô hiệu khi turnId lệch
  turnDeadline: number;     // timestamp
  turnTimer: ReturnType<typeof setTimeout> | null;
  botTimer: ReturnType<typeof setTimeout> | null;
  started: boolean;
  ended: boolean;
  startedAt: Date;
  eliminationOrder: number;  // next placement number for eliminated players
}

// ─── Constants ──────────────────────────────────────────────

const INITIAL_LIVES = 3;
const MAX_HINTS_PER_GAME = 3;
const SOLO_TURN_TIME = 10_000;    // 10s for Solo/Custom
const VOCAB_TURN_TIME = 15_000;   // 15s for Vocab Practice
const MAX_PLAYERS = 5;
const MAX_WORD_CHAIN_LENGTH = 500;
const TURN_GRACE_MS = 250; // WC-13: ân hạn trễ mạng khi kiểm tra deadline lúc nộp từ

// Starting words for new games
const STARTING_WORDS = [
  'apple', 'earth', 'ocean', 'stone', 'water',
  'light', 'dream', 'music', 'heart', 'river',
];

// ─── Game Factory ───────────────────────────────────────────

export interface GameCallbacks {
  onTurnStart: (game: GameState, playerId: string, deadline: number) => void;
  onWordAccepted: (game: GameState, playerId: string, word: string) => void;
  onLifeLost: (game: GameState, playerId: string, livesRemaining: number, reason: LifeLostReason) => void;
  onPlayerEliminated: (game: GameState, playerId: string, placement: number) => void;
  onHintReveal: (game: GameState, playerId: string, words: [string, string]) => void;
  onGameEnd: (game: GameState, results: MatchResult[]) => void;
}

/** Lý do mất mạng — kèm theo sự kiện life:lost để FE hiện feed sự kiện (P1-11). */
export type LifeLostReason = 'timeout' | 'invalid_word';

/**
 * Mã từ chối từ (P1-11/word:rejected): submitWord trả kèm để tầng socket
 * phát sự kiện 'word:rejected' { code, message } cho đúng người nộp.
 * Ba mã đầu KHÔNG trừ mạng (ván kết thúc / chưa tới lượt / quá hạn lượt —
 * WC-13); bốn mã sau đều qua loseLife nên trừ 1 mạng.
 */
export type WordRejectionCode =
  | 'GAME_ENDED'
  | 'NOT_YOUR_TURN'
  | 'TURN_EXPIRED'
  | 'INVALID_LENGTH'
  | 'NOT_IN_DICTIONARY'
  | 'WRONG_START_LETTER'
  | 'ALREADY_USED';

export interface MatchResult {
  participantId: string;
  userId: string;
  isBot: boolean;
  placement: number;
  wordsCount: number;
  streak: number;
}

/**
 * Create a new game state
 */
export function createGame(mode: GameMode, roomCode?: string): GameState {
  return {
    matchId: createId(),
    mode,
    roomCode,
    players: [],
    wordChain: [],
    usedWords: new Set(),
    currentTurnIndex: 0,
    currentPlayerId: null,
    currentTurnId: 0,
    turnDeadline: 0,
    turnTimer: null,
    botTimer: null,
    started: false,
    ended: false,
    startedAt: new Date(),
    eliminationOrder: MAX_PLAYERS,
  };
}

/**
 * Add a player to the game
 */
export function addPlayer(game: GameState, id: string, displayName: string, avatar: string, isBot: boolean, socketId?: string): Player {
  const player: Player = {
    id,
    displayName,
    avatar,
    isBot,
    socketId,
    lives: INITIAL_LIVES,
    wordsCount: 0,
    eliminated: false,
    hasLeft: false,
    placement: 0,
    hintsUsed: 0,
    streak: 0,
    bestStreak: 0,
  };
  game.players.push(player);
  return player;
}

/**
 * Fill remaining slots with bots
 */
export function fillWithBots(game: GameState, bots: BotPlayer[]): void {
  while (game.players.length < MAX_PLAYERS && bots.length > 0) {
    const bot = bots.shift()!;
    addPlayer(game, bot.id, bot.displayName, bot.avatar, true);
  }
}

/**
 * Get turn time based on game mode
 * Export để tầng socket gửi kèm 'turnDurationMs' trong sự kiện lượt —
 * FE dùng làm mẫu số/kẹp trên cho đồng hồ thay vì tự map theo mode.
 */
export function getTurnTime(mode: GameMode): number {
  return mode === 'vocab_practice' ? VOCAB_TURN_TIME : SOLO_TURN_TIME;
}

/**
 * Chữ cái bắt đầu bắt buộc của từ tiếp theo (chữ cuối của từ cuối chuỗi),
 * hoặc null khi chuỗi rỗng. Export để tầng socket gửi kèm 'requiredLetter'
 * trong 'turn:start'/'match:state' — nguồn sự thật DUY NHẤT phía server,
 * thay cho việc FE tự suy từ wordChain (chuỗi trong 'match:start' luôn
 * rỗng vì sự kiện đó phát TRƯỚC startGame chèn từ mở đầu).
 */
export function getRequiredLetter(game: GameState): string | null {
  return getLastLetter(game);
}

/**
 * Get the last letter of the word chain (for next word validation)
 */
function getLastLetter(game: GameState): string | null {
  if (game.wordChain.length === 0) return null;
  const lastWord = game.wordChain[game.wordChain.length - 1];
  return lastWord.charAt(lastWord.length - 1);
}

/**
 * Get active (non-eliminated) players
 */
function getActivePlayers(game: GameState): Player[] {
  return game.players.filter(p => !p.eliminated);
}

/**
 * Solo_rank: trận chỉ còn bot đang chơi (người thật cuối cùng còn active
 * vừa bị loại/rời ván) → chốt ván NGAY thay vì để bot tự đấu nhau tới
 * hết (mỗi lượt bot cách nhau 1,5–5s, ván có thể kéo thêm vài phút —
 * khoảng đó backend restart/deploy/ngủ là ván không bao giờ tới được
 * onGameEnd: không lưu, không điểm, đúng phàn nàn "chơi xong không
 * được điểm"). Thứ hạng khi chốt sớm = thứ hạng của một ván kết thúc
 * tự nhiên: người đã bị loại giữ nguyên placement theo thứ tự bị loại;
 * các bot còn sống được endGame xếp vào các hạng đầu còn trống theo
 * đúng phép sắp xếp sẵn có (mạng còn → số từ → chuỗi dài nhất) — vì
 * vậy đường tính RP/lưu kết quả không cần nhánh riêng nào.
 * CHỈ solo_rank: custom_room có thể còn người thật quay lại/người xem
 * nên giữ hành vi cũ; vocab_practice huỷ ván qua abortGame (T-2).
 */
function onlyBotsRemainActive(game: GameState): boolean {
  if (game.mode !== 'solo_rank') return false;
  const active = getActivePlayers(game);
  return active.length > 0 && active.every(p => p.isBot);
}

/**
 * Get the current turn's player
 * WC-09: lượt neo theo currentPlayerId trên thứ tự ghế cố định (game.players).
 * Nếu người giữ lượt đã bị loại/không còn, suy ra người còn sống ngay sau ghế của họ.
 */
export function getCurrentPlayer(game: GameState): Player | null {
  if (game.players.length === 0) return null;

  if (game.currentPlayerId) {
    const current = game.players.find(p => p.id === game.currentPlayerId);
    if (current && !current.eliminated) return current;

    // Người giữ lượt đã rời cuộc chơi — lấy người còn sống ngay sau ghế cũ
    const seat = game.players.findIndex(p => p.id === game.currentPlayerId);
    for (let step = 1; step <= game.players.length; step++) {
      const candidate = game.players[(seat + step) % game.players.length];
      if (!candidate.eliminated) return candidate;
    }
    return null;
  }

  return getActivePlayers(game)[0] ?? null;
}

/**
 * Start the game
 */
export function startGame(game: GameState, callbacks: GameCallbacks): void {
  game.started = true;
  game.startedAt = new Date();
  // WC-11: hạng loại tính theo SỐ NGƯỜI THẬT của trận, không hardcode MAX_PLAYERS
  game.eliminationOrder = game.players.length;

  // Pick a random starting word
  const startWord = STARTING_WORDS[Math.floor(Math.random() * STARTING_WORDS.length)];
  game.wordChain.push(startWord);
  game.usedWords.add(startWord);

  // Start first turn
  startNextTurn(game, callbacks);
}

/**
 * Start the next turn
 */
function startNextTurn(game: GameState, callbacks: GameCallbacks): void {
  if (game.ended) return;

  const active = getActivePlayers(game);
  if (active.length <= 1) {
    endGame(game, callbacks);
    return;
  }

  // Word chain limit check
  if (game.wordChain.length >= MAX_WORD_CHAIN_LENGTH) {
    endGame(game, callbacks);
    return;
  }

  const player = getCurrentPlayer(game);
  if (!player) {
    endGame(game, callbacks);
    return;
  }

  // WC-09: chốt người giữ lượt theo id; WC-13: cấp turnId mới cho lượt này
  game.currentPlayerId = player.id;
  game.currentTurnIndex = game.players.findIndex(p => p.id === player.id);
  game.currentTurnId++;
  const turnId = game.currentTurnId;

  const turnTime = getTurnTime(game.mode);
  game.turnDeadline = Date.now() + turnTime;

  // Notify turn start
  callbacks.onTurnStart(game, player.id, game.turnDeadline);

  // Set timer for turn timeout — WC-13: closure mang turnId, timer của lượt cũ tự vô hiệu
  if (game.turnTimer) clearTimeout(game.turnTimer);
  game.turnTimer = setTimeout(() => {
    if (game.ended || game.currentTurnId !== turnId || game.currentPlayerId !== player.id) return;
    handleTimeout(game, player, callbacks);
  }, turnTime);

  // If bot's turn, schedule bot move
  if (player.isBot) {
    if (game.botTimer) clearTimeout(game.botTimer);
    const delay = getBotDelay();
    game.botTimer = setTimeout(() => {
      if (game.ended || game.currentTurnId !== turnId) return;
      handleBotTurn(game, player, callbacks);
    }, delay);
  }
}

/**
 * Handle a word submission from a player
 */
export function submitWord(game: GameState, playerId: string, word: string, callbacks: GameCallbacks): { valid: boolean; error?: string; code?: WordRejectionCode } {
  if (game.ended) return { valid: false, error: 'Ván đã kết thúc', code: 'GAME_ENDED' };

  const player = getCurrentPlayer(game);
  if (!player || player.id !== playerId) {
    return { valid: false, error: 'Không phải lượt của bạn', code: 'NOT_YOUR_TURN' };
  }

  // WC-13: quá deadline (+250ms ân hạn trễ mạng) thì từ bị bỏ qua, KHÔNG trừ mạng —
  // việc trừ mạng khi hết giờ thuộc về turn timer của đúng lượt đó.
  if (game.turnDeadline > 0 && Date.now() > game.turnDeadline + TURN_GRACE_MS) {
    return { valid: false, error: 'Đã hết thời gian của lượt này', code: 'TURN_EXPIRED' };
  }

  // Sanitize input (SR-04)
  const sanitized = word.toLowerCase().trim().replace(/[^a-z]/g, '');

  if (sanitized.length < 2 || sanitized.length > 24) {
    // Invalid format → lose a life
    loseLife(game, player, callbacks);
    return { valid: false, error: 'Từ phải từ 2-24 ký tự', code: 'INVALID_LENGTH' };
  }

  // Check word exists in wordlist
  if (!isValidWord(sanitized)) {
    loseLife(game, player, callbacks);
    return { valid: false, error: 'Từ không có trong từ điển', code: 'NOT_IN_DICTIONARY' };
  }

  // Check word chains correctly (starts with last letter)
  const lastLetter = getLastLetter(game);
  if (lastLetter && !sanitized.startsWith(lastLetter)) {
    loseLife(game, player, callbacks);
    return { valid: false, error: `Từ phải bắt đầu bằng chữ "${lastLetter}"`, code: 'WRONG_START_LETTER' };
  }

  // Check word not already used
  if (game.usedWords.has(sanitized)) {
    loseLife(game, player, callbacks);
    return { valid: false, error: 'Từ đã được sử dụng', code: 'ALREADY_USED' };
  }

  // ✅ Word is valid!
  if (game.turnTimer) clearTimeout(game.turnTimer);
  if (game.botTimer) clearTimeout(game.botTimer);

  game.wordChain.push(sanitized);
  game.usedWords.add(sanitized);
  player.wordsCount++;
  player.streak++;
  player.bestStreak = Math.max(player.bestStreak, player.streak);

  callbacks.onWordAccepted(game, player.id, sanitized);

  // Move to next player
  advanceTurn(game, callbacks);

  return { valid: true };
}

/**
 * Handle hint request
 */
export function requestHint(game: GameState, playerId: string, callbacks: GameCallbacks): { success: boolean; error?: string } {
  if (game.ended) return { success: false, error: 'Ván đã kết thúc' };

  const player = game.players.find(p => p.id === playerId);
  if (!player || player.eliminated) return { success: false, error: 'Người chơi không hợp lệ' };

  // WC-12: chỉ người đang giữ lượt mới được xin gợi ý (như submitWord)
  const current = getCurrentPlayer(game);
  if (!current || current.id !== playerId) {
    return { success: false, error: 'Chỉ được xin gợi ý trong lượt của bạn' };
  }

  if (player.hintsUsed >= MAX_HINTS_PER_GAME) {
    return { success: false, error: `Đã dùng hết ${MAX_HINTS_PER_GAME} lần gợi ý` };
  }

  const lastLetter = getLastLetter(game);
  if (!lastLetter) return { success: false, error: 'Không thể gợi ý lúc này' };

  // Find 2 valid words that haven't been used
  const candidates = findWordsStartingWith(lastLetter, false)
    .filter(w => !game.usedWords.has(w) && w.length >= 3 && w.length <= 12);

  if (candidates.length < 2) {
    return { success: false, error: 'Không đủ từ để gợi ý' };
  }

  // WC-16: lấy 2 từ ngẫu nhiên bằng chỉ số — không sort() toàn bộ danh sách ứng viên
  const firstIdx = Math.floor(Math.random() * candidates.length);
  let secondIdx = Math.floor(Math.random() * (candidates.length - 1));
  if (secondIdx >= firstIdx) secondIdx++;
  const hints: [string, string] = [candidates[firstIdx], candidates[secondIdx]];

  player.hintsUsed++;

  // FR-04: hint does NOT cost a life or RP
  callbacks.onHintReveal(game, playerId, hints);

  return { success: true };
}

// ─── Internal Helpers ───────────────────────────────────────

function loseLife(game: GameState, player: Player, callbacks: GameCallbacks, reason: LifeLostReason = 'invalid_word'): void {
  if (game.turnTimer) clearTimeout(game.turnTimer);
  if (game.botTimer) clearTimeout(game.botTimer);

  player.lives--;
  player.streak = 0; // reset streak on failure

  callbacks.onLifeLost(game, player.id, player.lives, reason);

  if (player.lives <= 0) {
    // Player eliminated
    player.eliminated = true;
    player.placement = game.eliminationOrder;
    game.eliminationOrder--;

    callbacks.onPlayerEliminated(game, player.id, player.placement);

    // Check if game should end
    const active = getActivePlayers(game);
    if (active.length <= 1) {
      endGame(game, callbacks);
      return;
    }

    // Solo_rank: người thật cuối cùng vừa bị loại, chỉ còn bot →
    // chốt ván ngay (xem onlyBotsRemainActive).
    if (onlyBotsRemainActive(game)) {
      endGame(game, callbacks);
      return;
    }

    // Advance to next player (skip eliminated)
    advanceTurn(game, callbacks);
  } else {
    // FR-05: player gets a new turn with fresh timer (NOT advancing to next player)
    startNextTurn(game, callbacks);
  }
}

function handleTimeout(game: GameState, player: Player, callbacks: GameCallbacks): void {
  // Timeout = lose a life (same as invalid word) — reason 'timeout' để FE
  // phân biệt với nộp từ sai khi hiện feed sự kiện (P1-11).
  loseLife(game, player, callbacks, 'timeout');
}

function handleBotTurn(game: GameState, bot: Player, callbacks: GameCallbacks): void {
  if (game.ended || bot.eliminated) return;

  const currentPlayer = getCurrentPlayer(game);
  if (!currentPlayer || currentPlayer.id !== bot.id) return;

  // Small chance bot fails intentionally
  if (shouldBotFail()) {
    loseLife(game, bot, callbacks);
    return;
  }

  const lastLetter = getLastLetter(game);
  if (!lastLetter) return;

  const word = botSelectWord(lastLetter, game.usedWords);

  if (!word) {
    // No valid word found — bot loses a life
    loseLife(game, bot, callbacks);
    return;
  }

  // Submit the word
  submitWord(game, bot.id, word, callbacks);
}

function advanceTurn(game: GameState, callbacks: GameCallbacks): void {
  const active = getActivePlayers(game);
  if (active.length <= 1) {
    endGame(game, callbacks);
    return;
  }

  // WC-09: đi vòng theo THỨ TỰ GHẾ cố định từ người giữ lượt hiện tại,
  // bỏ qua người đã bị loại — không còn nhảy lượt khi mảng active co lại.
  const seat = game.players.findIndex(p => p.id === game.currentPlayerId);
  for (let step = 1; step <= game.players.length; step++) {
    const next = game.players[(seat + step) % game.players.length];
    if (!next.eliminated) {
      game.currentPlayerId = next.id;
      break;
    }
  }
  startNextTurn(game, callbacks);
}

function endGame(game: GameState, callbacks: GameCallbacks): void {
  if (game.ended) return;
  game.ended = true;

  if (game.turnTimer) clearTimeout(game.turnTimer);
  if (game.botTimer) clearTimeout(game.botTimer);

  // WC-11: người còn sống chiếm các hạng đầu — xếp theo thành tích
  // (mạng còn lại → số từ đã nối → chuỗi dài nhất), không theo thứ tự vào trận.
  const active = getActivePlayers(game);
  const ranked = [...active].sort((a, b) =>
    b.lives - a.lives || b.wordsCount - a.wordsCount || b.bestStreak - a.bestStreak
  );
  ranked.forEach((player, i) => {
    player.placement = i + 1;
  });

  // Sort by placement ascending
  const sorted = [...game.players].sort((a, b) => a.placement - b.placement);

  const results: MatchResult[] = sorted.map(p => ({
    participantId: createId(),
    userId: p.id,
    isBot: p.isBot,
    placement: p.placement,
    wordsCount: p.wordsCount,
    streak: p.bestStreak,
  }));

  callbacks.onGameEnd(game, results);
}

/**
 * Loại một người chơi khỏi trận NGAY LẬP TỨC (cưỡng bức về 0 mạng): dùng
 * chung cho rời trận chủ động (sự kiện room:leave giữa ván — P1-14) và hết
 * ân hạn reconnect (handleDisconnect bên dưới). Trả về true nếu thật sự
 * loại được (người chơi tồn tại, chưa bị loại, ván chưa kết thúc).
 */
export function eliminatePlayer(game: GameState, playerId: string, callbacks: GameCallbacks): boolean {
  const player = game.players.find(p => p.id === playerId);
  if (!player || player.eliminated || game.ended) return false;

  // WC-10: xác định người giữ lượt TRƯỚC khi đổi cờ eliminated
  const wasCurrentPlayer = game.currentPlayerId === playerId;

  // Force eliminate
  player.lives = 0;
  player.eliminated = true;
  player.placement = game.eliminationOrder;
  game.eliminationOrder--;

  callbacks.onPlayerEliminated(game, player.id, player.placement);

  const active = getActivePlayers(game);
  if (active.length <= 1) {
    endGame(game, callbacks);
    return true;
  }

  // Solo_rank: người thật cuối cùng vừa rời/hết ân hạn reconnect, chỉ
  // còn bot → chốt ván ngay như nhánh bị loại ở loseLife (xem
  // onlyBotsRemainActive). Đường này cũng là đường match:leave và
  // timer reconnect (N-1) đi qua, nên cả ba cách "hết người thật" đều
  // được chốt điểm thay vì treo ván bot-tự-đấu.
  if (onlyBotsRemainActive(game)) {
    endGame(game, callbacks);
    return true;
  }

  if (wasCurrentPlayer) {
    // Người bị loại đang giữ lượt: huỷ timer của lượt cũ rồi chuyển lượt
    // (advanceTurn tự cấp turnId mới + timer mới trong startNextTurn).
    if (game.turnTimer) { clearTimeout(game.turnTimer); game.turnTimer = null; }
    if (game.botTimer) { clearTimeout(game.botTimer); game.botTimer = null; }
    advanceTurn(game, callbacks);
  }
  // Không giữ lượt: giữ nguyên người giữ lượt và deadline/timer hiện tại.
  return true;
}

/**
 * Người chơi có đã rời ván chủ động hay chưa (phục vụ tầng socket quyết
 * định resync: người đã rời KHÔNG nhận 'match:state' nữa).
 */
export function hasPlayerLeft(game: GameState, playerId: string): boolean {
  return game.players.find(p => p.id === playerId)?.hasLeft ?? false;
}

/**
 * Rời ván CHỦ ĐỘNG (sự kiện 'match:leave' cho ván ghép hàng đợi — P2-13
 * bổ sung phía server): đánh dấu hasLeft RỒI loại ngay qua eliminatePlayer
 * — không chờ ân hạn reconnect như handleDisconnect, vì đây là ý định rõ
 * ràng của người chơi. Hệ quả đầy đủ do eliminatePlayer lo: phát
 * onPlayerEliminated, chuyển lượt + timer mới nếu người rời đang giữ lượt,
 * kết ván + trao thắng khi chỉ còn 1 người đang chơi.
 *
 * Trường hợp đặc biệt: người chơi ĐÃ bị loại trước đó (hết mạng) nay mới
 * bấm rời về sảnh sớm — vẫn đánh dấu hasLeft (để resync không kéo họ lại
 * màn hình trận) nhưng KHÔNG phát onPlayerEliminated lần hai.
 *
 * Idempotent: rời lần hai / người không có trong ván / ván đã kết thúc
 * → false, không đổi trạng thái.
 */
export function leaveMatch(game: GameState, playerId: string, callbacks: GameCallbacks): boolean {
  const player = game.players.find(p => p.id === playerId);
  if (!player || player.hasLeft || game.ended) return false;

  player.hasLeft = true;

  if (player.eliminated) return true;

  return eliminatePlayer(game, playerId, callbacks);
}

/**
 * Handle player disconnect mid-game
 * EH-04: keep slot 15s, then eliminate
 *
 * N-1: tham số guard tuỳ chọn `shouldEliminate` — được kiểm tra NGAY TẠI
 * thời điểm timer cháy (không phải lúc đặt timer). Tầng socket truyền vào
 * một hàm trả lời "người chơi hiện có còn socket đang nối hay không":
 * nếu trong 15s ân hạn đã có socket MỚI register thay thế (cuộc đua
 * reconnect mà register thắng, còn sự kiện disconnect của socket cũ tới
 * sau và đặt timer này) thì timer tự vô hiệu, không loại oan người đang
 * chơi bình thường qua socket mới. Không truyền guard → hành vi cũ.
 */
export function handleDisconnect(
  game: GameState,
  playerId: string,
  callbacks: GameCallbacks,
  shouldEliminate?: () => boolean
): ReturnType<typeof setTimeout> {
  return setTimeout(() => {
    if (shouldEliminate && !shouldEliminate()) return;
    eliminatePlayer(game, playerId, callbacks);
  }, 15_000);
}

/**
 * Huỷ ván NGAY mà không kết thúc theo đường onGameEnd: đặt cờ ended +
 * dọn cả hai timer (lượt + bot). Dùng cho Học từ mới khi người chơi bấm
 * Huỷ ở màn chờ (T-2): ván vocab chỉ có 1 người thật + bot, huỷ là huỷ
 * hẳn — không phát 'match:end', không lưu lịch sử như một ván hoàn
 * thành, và vì caller đồng thời unregisterGame nên resync không kéo
 * người chơi lại. Trả về false nếu ván đã kết thúc rồi.
 */
export function abortGame(game: GameState): boolean {
  if (game.ended) return false;
  game.ended = true;
  if (game.turnTimer) { clearTimeout(game.turnTimer); game.turnTimer = null; }
  if (game.botTimer) { clearTimeout(game.botTimer); game.botTimer = null; }
  return true;
}
