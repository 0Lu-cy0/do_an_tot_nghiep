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
  currentTurnIndex: number;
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

// Starting words for new games
const STARTING_WORDS = [
  'apple', 'earth', 'ocean', 'stone', 'water',
  'light', 'dream', 'music', 'heart', 'river',
];

// ─── Game Factory ───────────────────────────────────────────

export interface GameCallbacks {
  onTurnStart: (game: GameState, playerId: string, deadline: number) => void;
  onWordAccepted: (game: GameState, playerId: string, word: string) => void;
  onLifeLost: (game: GameState, playerId: string, livesRemaining: number) => void;
  onPlayerEliminated: (game: GameState, playerId: string, placement: number) => void;
  onHintReveal: (game: GameState, playerId: string, words: [string, string]) => void;
  onGameEnd: (game: GameState, results: MatchResult[]) => void;
}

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
 */
function getTurnTime(mode: GameMode): number {
  return mode === 'vocab_practice' ? VOCAB_TURN_TIME : SOLO_TURN_TIME;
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
 * Get the current turn's player
 */
function getCurrentPlayer(game: GameState): Player | null {
  const active = getActivePlayers(game);
  if (active.length === 0) return null;
  return active[game.currentTurnIndex % active.length];
}

/**
 * Start the game
 */
export function startGame(game: GameState, callbacks: GameCallbacks): void {
  game.started = true;
  game.startedAt = new Date();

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

  const turnTime = getTurnTime(game.mode);
  game.turnDeadline = Date.now() + turnTime;

  // Notify turn start
  callbacks.onTurnStart(game, player.id, game.turnDeadline);

  // Set timer for turn timeout
  if (game.turnTimer) clearTimeout(game.turnTimer);
  game.turnTimer = setTimeout(() => {
    handleTimeout(game, player, callbacks);
  }, turnTime);

  // If bot's turn, schedule bot move
  if (player.isBot) {
    if (game.botTimer) clearTimeout(game.botTimer);
    const delay = getBotDelay();
    game.botTimer = setTimeout(() => {
      handleBotTurn(game, player, callbacks);
    }, delay);
  }
}

/**
 * Handle a word submission from a player
 */
export function submitWord(game: GameState, playerId: string, word: string, callbacks: GameCallbacks): { valid: boolean; error?: string } {
  if (game.ended) return { valid: false, error: 'Ván đã kết thúc' };

  const player = getCurrentPlayer(game);
  if (!player || player.id !== playerId) {
    return { valid: false, error: 'Không phải lượt của bạn' };
  }

  // Sanitize input (SR-04)
  const sanitized = word.toLowerCase().trim().replace(/[^a-z]/g, '');

  if (sanitized.length < 2 || sanitized.length > 24) {
    // Invalid format → lose a life
    loseLife(game, player, callbacks);
    return { valid: false, error: 'Từ phải từ 2-24 ký tự' };
  }

  // Check word exists in wordlist
  if (!isValidWord(sanitized)) {
    loseLife(game, player, callbacks);
    return { valid: false, error: 'Từ không có trong từ điển' };
  }

  // Check word chains correctly (starts with last letter)
  const lastLetter = getLastLetter(game);
  if (lastLetter && !sanitized.startsWith(lastLetter)) {
    loseLife(game, player, callbacks);
    return { valid: false, error: `Từ phải bắt đầu bằng chữ "${lastLetter}"` };
  }

  // Check word not already used
  if (game.usedWords.has(sanitized)) {
    loseLife(game, player, callbacks);
    return { valid: false, error: 'Từ đã được sử dụng' };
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

  // Pick 2 random words
  const shuffled = candidates.sort(() => Math.random() - 0.5);
  const hints: [string, string] = [shuffled[0], shuffled[1]];

  player.hintsUsed++;

  // FR-04: hint does NOT cost a life or RP
  callbacks.onHintReveal(game, playerId, hints);

  return { success: true };
}

// ─── Internal Helpers ───────────────────────────────────────

function loseLife(game: GameState, player: Player, callbacks: GameCallbacks): void {
  if (game.turnTimer) clearTimeout(game.turnTimer);
  if (game.botTimer) clearTimeout(game.botTimer);

  player.lives--;
  player.streak = 0; // reset streak on failure

  callbacks.onLifeLost(game, player.id, player.lives);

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

    // Advance to next player (skip eliminated)
    advanceTurn(game, callbacks);
  } else {
    // FR-05: player gets a new turn with fresh timer (NOT advancing to next player)
    startNextTurn(game, callbacks);
  }
}

function handleTimeout(game: GameState, player: Player, callbacks: GameCallbacks): void {
  // Timeout = lose a life (same as invalid word)
  loseLife(game, player, callbacks);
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

  game.currentTurnIndex = (game.currentTurnIndex + 1) % active.length;
  startNextTurn(game, callbacks);
}

function endGame(game: GameState, callbacks: GameCallbacks): void {
  if (game.ended) return;
  game.ended = true;

  if (game.turnTimer) clearTimeout(game.turnTimer);
  if (game.botTimer) clearTimeout(game.botTimer);

  // Assign placement 1 to the last player standing
  const active = getActivePlayers(game);
  let nextPlacement = game.eliminationOrder;
  // Active players get top placements
  for (const player of active) {
    player.placement = nextPlacement;
    nextPlacement--;
  }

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
 * Handle player disconnect mid-game
 * EH-04: keep slot 15s, then eliminate
 */
export function handleDisconnect(game: GameState, playerId: string, callbacks: GameCallbacks): ReturnType<typeof setTimeout> {
  return setTimeout(() => {
    const player = game.players.find(p => p.id === playerId);
    if (!player || player.eliminated || game.ended) return;

    // Force eliminate after 15s
    player.lives = 0;
    player.eliminated = true;
    player.placement = game.eliminationOrder;
    game.eliminationOrder--;

    callbacks.onPlayerEliminated(game, player.id, player.placement);

    const active = getActivePlayers(game);
    if (active.length <= 1) {
      endGame(game, callbacks);
    } else if (getCurrentPlayer(game)?.id === playerId) {
      advanceTurn(game, callbacks);
    }
  }, 15_000);
}
