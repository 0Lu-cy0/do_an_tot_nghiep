/**
 * Game logic for Word Chain
 * Manages a single match: turns, word validation, lives, hints, scoring
 * Spec: FR-03, FR-04, FR-05, FR-06, FR-07, FR-08
 */

import { createId } from '@paralleldrive/cuid2';
import { isValidWord, findWordsStartingWith } from './words';
import { botSelectWord, botSelectGradedWord, getBotDelay, getGradedBotDelay, shouldBotFail, type BotPlayer, type BotProfile } from './bot';
import {
  lookupSystemWord,
  poolEntriesFor,
  countContinuations,
  pickRichSeed,
  RICH_SEED_MIN_CONTINUATIONS,
  levelIndex,
  type CefrLevel,
  type PoolEntry,
} from './gradedPool';
import {
  getTopicLemmaSet,
  getTopicFormLemmas,
  getTopicRoomLabel,
  normalizeTopicRoomKey,
  resolveTopicLemma,
  topicWordsStartingWith,
} from './topicPool';
import { foldDiacritics } from './fold';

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
  away: boolean;        // trạng thái "đang bận" thuần hiển thị (người chơi chuyển tab/cửa sổ), chỉ tầng socket đặt/đọc cho mục đích hiển thị, engine không dùng cho bất kỳ luật nào
  placement: number;    // 0 = still playing
  hintsUsed: number;
  streak: number;       // current consecutive correct words
  bestStreak: number;
  lifelinesUsed: number;    // Pha 1 game theo cấp: số lần dùng phao đổi chữ trong ván (chỉ tính ở ván có cấp)
  rareConnections: number;  // Pha 1 game theo cấp: số lần tự nối chữ hiếm trong ván (huy hiệu; Pha 3: là đầu vào RP thưởng ở ván ranked ≥2 người thật — xem rank-system.calculateRankRp)
  botProfile: BotProfile | null; // Đợt áp khuyến nghị (mục 4): hồ sơ bot CÔNG KHAI; null = người thật. Bot thêm qua addPlayer mà không khai hồ sơ mặc định 'balanced' (hành vi cũ) — xem addPlayer.
}

export type GameMode = 'solo_rank' | 'custom_room' | 'vocab_practice' | 'daily_chain';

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
  // ── Game theo cấp CEFR (Pha 1) — chỉ ván vocab_practice Pha 1 mới có levelCap ──
  levelCap: CefrLevel | null;      // cấp phòng; null = ván luật cũ (words.txt)
  currentSegment: number;          // đoạn chuỗi hiện tại (tăng khi đứt chuỗi lớp 3), bắt đầu từ 1
  chainBreaks: number;             // số lần đứt chuỗi trong ván
  blockedAttempts: number;         // số lần nộp bị chặn (NOT_IN_SYSTEM/OUT_OF_LEVEL/NOT_LEMMA) trong LƯỢT hiện tại
  hintUsedThisTurn: boolean;       // lượt hiện tại đã dùng gợi ý chưa (điều kiện "nối chữ hiếm" tự lực)
  chainMeta: ChainWordMeta[];      // metadata song song 1-1 với wordChain (hạt giống/phao/chữ hiếm/đoạn)
  // Đợt A: phạt timeout đang HOÃN trong cửa sổ TIMEOUT_GRACE_MS (chỉ
  // người thật). Non-null ⇔ turn timer của lượt `turnId` đã cháy nhưng
  // loseLife('timeout') chưa áp — submit mang đúng turnId này của đúng
  // người này vẫn được xử lý như thuộc lượt đó qua turnGate.
  pendingTimeout: PendingTimeout | null;
  // Đợt A: lượt đang TẠM DỪNG (chỉ vocab_practice, xem pauseTurn).
  // Non-null ⇔ đồng hồ lượt đang đóng băng với remainingMs còn lại.
  pausedTurn: PausedTurn | null;
  knownWordsSnapshot: Set<string> | null; // tập từ người chơi đã gặp, chụp lúc bắt đầu ván (tính isNewForPlayer)
  // Pha 2: snapshot từ đã gặp THEO TỪNG người thật của phòng riêng có cấp,
  // chụp lúc room:start (vocab_practice dùng knownWordsSnapshot đơn lẻ).
  knownWordsByPlayer: Map<string, Set<string>> | null;
  // ── Đợt áp khuyến nghị nghiên cứu (mục 2 + 4) ──
  // Nhịp lượt của PHÒNG RIÊNG do chủ phòng chọn lúc tạo phòng; null ở
  // các mode không cho chọn nhịp (solo_rank / vocab_practice — nhịp của
  // chúng cố định theo mode, xem turnTimeMs).
  turnPace: TurnPace | null;
  // Thời lượng lượt (ms) CHỐT lúc createGame — nguồn sự thật DUY NHẤT
  // cho deadline lượt và 'turnDurationMs' phía socket (thay cho việc
  // suy lại từ mode bằng getTurnTime ở từng điểm phát).
  turnTimeMs: number;
  // Phòng riêng: chủ phòng bật "Bot săn chữ khó" hay không (mục 4) —
  // quyết định hồ sơ của bot lấp chỗ khi startRoom. Mặc định false.
  botHunterEnabled: boolean;
  // Thống kê chữ mỏng (mục 4, CHỈ ván có cấp): số lần BOT nộp một từ mà
  // sau khi ghi từ, chữ kết thúc của nó còn ≤ 10 từ nối tiếp chưa dùng
  // trong pool — phơi qua gradedStats ở payload kết ván.
  botThinEndings: number;
  // ── Đợt 2 — Daily Chain (mục 5): chỉ mode 'daily_chain' mang các
  // field này; mọi mode khác luôn null. startWordOverride là từ mở đầu
  // ÉP BUỘC của seed tất định (caller đảm bảo thuộc pool của cấp);
  // dailyDateKey/challengeId chỉ để tầng socket chép vào payload lưu
  // trận (khối daily), engine không dùng chúng để tính luật.
  startWordOverride: string | null;
  dailyDateKey: string | null;
  challengeId: string | null;
  // ── Phòng theo chủ đề (WORDCHAIN-TOPIC-ROOMS-DESIGN) ──
  // Key lựa chọn phòng chủ đề (topic:* đơn hoặc topic-group:* gộp);
  // null = ván không chủ đề. CHỈ custom_room mang giá trị này —
  // createGame ép null cho mọi mode khác.
  topicKey: string | null;
}

/**
 * Metadata của từng từ trong chuỗi — mảng song song 1-1 với wordChain.
 * playerId null = từ hệ thống gieo (hạt giống mở ván / gieo lại sau đứt chuỗi).
 */
export interface ChainWordMeta {
  playerId: string | null;
  viaLifeline: boolean;
  rareConnection: boolean;
  segment: number;
}

/** Phạt timeout đang hoãn trong cửa sổ ân hạn đường truyền (Đợt A). */
export interface PendingTimeout {
  turnId: number;
  playerId: string;
  /** Mốc áp phạt nếu không có submit hợp lệ kịp lúc (= lúc timer cháy + TIMEOUT_GRACE_MS). */
  deadline: number;
  timer: ReturnType<typeof setTimeout> | null;
}

/** Lượt đang tạm dừng ở vocab_practice (Đợt A) — đồng hồ đóng băng. */
export interface PausedTurn {
  turnId: number;
  playerId: string;
  /** Thời gian còn lại của lượt tại thời điểm pause (đã kẹp ≥ 0). */
  remainingMs: number;
  /** Timer tự resume sau TURN_PAUSE_MAX_MS. */
  timer: ReturnType<typeof setTimeout> | null;
}

/** Một gợi ý ở ván có cấp: từ kèm nghĩa + phiên âm để FE hiển thị thành bài học. */
export interface GradedHint {
  word: string;
  meaningVi: string | null;
  phonetic: string | null;
}

// ─── Constants ──────────────────────────────────────────────

const INITIAL_LIVES = 3;
const MAX_HINTS_PER_GAME = 3;
const SOLO_TURN_TIME = 10_000;    // 10s for Solo Rank (giữ nguyên — ranked không đổi nhịp)
const VOCAB_TURN_TIME = 15_000;   // 15s for Vocab Practice
const DAILY_TURN_TIME = 30_000;   // 30s for Daily Chain (mục 5: nhịp "Thư giãn" — trải nghiệm thư thả để học)

// ─── Nhịp lượt phòng riêng (đợt áp khuyến nghị, mục 2) ──────
// Chỉ phòng riêng (custom_room) được chọn nhịp. Server là nguồn sự
// thật: nhịp chốt vào GameState.turnPace/turnTimeMs lúc createGame.
export type TurnPace = 'relaxed' | 'standard' | 'fast';

export const TURN_PACE_MS: Record<TurnPace, number> = {
  relaxed: 30_000,
  standard: 15_000,
  fast: 10_000,
};

/** Nhịp MẶC ĐỊNH của phòng riêng khi chủ phòng không chọn / chọn sai. */
export const DEFAULT_CUSTOM_TURN_PACE: TurnPace = 'standard';

export function isTurnPace(value: unknown): value is TurnPace {
  return value === 'relaxed' || value === 'standard' || value === 'fast';
}

/**
 * Chuẩn hoá nhịp client gửi (socket 'room:create'): thuộc đúng 3 giá
 * trị thì giữ, sai/không có → 'standard' (mặc định mới của phòng riêng).
 */
export function normalizeTurnPace(raw: unknown): TurnPace {
  return isTurnPace(raw) ? raw : DEFAULT_CUSTOM_TURN_PACE;
}
const MAX_PLAYERS = 5;
const MAX_WORD_CHAIN_LENGTH = 500;
const TURN_GRACE_MS = 250; // WC-13: ân hạn trễ mạng khi kiểm tra deadline lúc nộp từ
// Đợt A (audit 2026-10-25, A-01/A-02): cửa sổ ân hạn ĐƯỜNG TRUYỀN sau khi
// turn timer của NGƯỜI THẬT cháy — phạt 'timeout' bị HOÃN tối đa chừng này
// để một submit đã gửi trong lượt (mang turnId của lượt đó) nhưng tới trễ
// vẫn kịp được xử lý như thuộc lượt đó, thay vì bị áp phạt timeout (trừ
// mạng + CHUYỂN LƯỢT theo luật mới user chốt 27/10) trong khi submit chỉ
// tới trễ vì đường truyền. 1500ms: đủ phủ độ trễ mạng +
// độ lệch nhịp xử lý socket thực tế quan sát được, nhưng đủ ngắn để nhịp
// ván không bị khựng rõ rệt khi người chơi thật sự bỏ lượt. Bot KHÔNG áp
// cửa sổ này (phạt ngay như cũ) để nhịp bot không đổi.
export const TIMEOUT_GRACE_MS = 1500;
// Đợt A (A-03 phía server): trần thời gian tạm dừng lượt ở vocab_practice
// (mở hộp tra từ / hộp xác nhận bỏ ván) — hết trần, lượt tự resume.
export const TURN_PAUSE_MAX_MS = 60_000;
// Pha 1 game theo cấp (quyết định chốt #1): mỗi lượt tối đa 3 lần nộp bị chặn
// (NOT_IN_SYSTEM / OUT_OF_LEVEL / NOT_LEMMA) mà không trừ mạng; lần chặn thứ 4 trong cùng
// một lượt thì trừ mạng qua loseLife với reason MẶC ĐỊNH ('invalid_word') —
// phạm vi chốt 27/10: đường này GIỮ hành vi FR-05 (thử lại cùng người/cùng
// chữ), KHÔNG áp luật chuyển lượt mới vốn chỉ dành cho reason 'timeout'.
const MAX_BLOCKED_ATTEMPTS_PER_TURN = 3;
// Pha 1 game theo cấp (§4.5 lớp 2): chữ yêu cầu còn ≤ 5 từ nối tiếp chưa dùng
// = "chữ hiếm/nguy hiểm" — gợi ý ở chữ này là gợi ý học; tự nối được (không
// dùng gợi ý, không dùng phao) thì ghi nhận nối chữ hiếm.
const RARE_CONTINUATION_THRESHOLD = 5;
// Đợt áp khuyến nghị (mục 4): ngưỡng "chữ mỏng" cho thống kê bot — từ
// bot nộp mà chữ kết thúc còn ≤ 10 nối tiếp chưa dùng (sau khi ghi từ)
// thì botThinEndings tăng 1. Khác ngưỡng 50 của luật CẤM chữ mỏng đầu
// đoạn trong bot.ts (đó là luật chọn từ, đây chỉ là thống kê kết ván).
const BOT_THIN_ENDING_MAX_CONTINUATIONS = 10;
// Pha 3 game theo cấp (§4.5 + chốt §6 câu 5): phao đổi chữ ở đấu hạng
// (solo_rank) đúng 1 lần/người/ván; chế độ học (vocab_practice) không
// giới hạn, phòng riêng theo cấp cũng không giới hạn (Pha 2 đã chốt diễn
// giải này và để riêng giới hạn cho ranked của Pha 3).
const MAX_LIFELINES_PER_RANKED_GAME = 1;

// Starting words for new games
const STARTING_WORDS = [
  'apple', 'earth', 'ocean', 'stone', 'water',
  'light', 'dream', 'music', 'heart', 'river',
];

// ─── Game Factory ───────────────────────────────────────────

export interface GameCallbacks {
  // Đợt A: opts.resumed=true chỉ ở lần phát LẠI 'turn:start' khi resume
  // sau pause (cùng turnId, deadline mới) — các lượt thường không truyền.
  onTurnStart: (game: GameState, playerId: string, deadline: number, opts?: { resumed?: boolean }) => void;
  /** Đợt A (tuỳ chọn): lượt vừa bị tạm dừng ở vocab_practice — tầng socket phát 'turn:paused'. */
  onTurnPaused?: (game: GameState, playerId: string, turnId: number, remainingMs: number) => void;
  onWordAccepted: (game: GameState, playerId: string, word: string) => void;
  onLifeLost: (game: GameState, playerId: string, livesRemaining: number, reason: LifeLostReason) => void;
  onPlayerEliminated: (game: GameState, playerId: string, placement: number) => void;
  onHintReveal: (game: GameState, playerId: string, words: [string, string]) => void;
  onGameEnd: (game: GameState, results: MatchResult[]) => void;
  /** Tuỳ chọn — ván bị TỰ HUỶ vì không còn người thật nào hiện diện
   *  (destroyGame, luật user chốt 28/10): khác onGameEnd ở chỗ KHÔNG có
   *  kết quả — không lưu trận, không tính RP cho ai. Tầng socket dùng
   *  để dọn registry/phòng và báo 'room:closed'. Harness cũ không khai
   *  vẫn chạy (huỷ vẫn diễn ra, chỉ không có thông báo/dọn dẹp phụ). */
  onGameDestroyed?: (game: GameState) => void;
  // ── Tuỳ chọn — chỉ ván có cấp mới phát; harness cũ không khai vẫn chạy ──
  /** Đứt chuỗi lớp 3: chữ `letter` hết từ nối tiếp → đã gieo `seedWord` mở đoạn `segment` mới, không ai bị phạt. */
  onChainBroken?: (game: GameState, letter: string, segment: number, seedWord: string) => void;
  /** Gợi ý ở ván có cấp: ứng viên kèm nghĩa/phiên âm + cờ gợi ý học (chữ yêu cầu mỏng). */
  onHintRevealGraded?: (
    game: GameState,
    playerId: string,
    hints: GradedHint[],
    meta: { learningHint: boolean; continuationCount: number }
  ) => void;
}

/** Lý do mất mạng — kèm theo sự kiện life:lost để FE hiện feed sự kiện (P1-11). */
export type LifeLostReason = 'timeout' | 'invalid_word';

/**
 * Mã từ chối từ (P1-11/word:rejected): submitWord trả kèm để tầng socket
 * phát sự kiện 'word:rejected' { code, message } cho đúng người nộp.
 * Ba mã đầu KHÔNG trừ mạng (ván kết thúc / chưa tới lượt / quá hạn lượt —
 * WC-13); các mã luật cũ sau đó đều qua loseLife nên trừ 1 mạng.
 * Đợt A cộng STALE_TURN — KHÔNG trừ mạng, KHÔNG vào chuỗi, KHÔNG tính
 * blocked attempt: submit mang turnId không còn khớp lượt hiện tại lẫn
 * pending-timeout (từ của một lượt đã qua, tới sau khi phạt đã áp).
 * Pha 1 game theo cấp cộng hai mã KHÔNG trừ mạng (chỉ xuất hiện ở ván có
 * cấp): NOT_IN_SYSTEM (hệ thống không có từ này trong bộ từ vựng — thay
 * NOT_IN_DICTIONARY làm luật ở ván có cấp) và OUT_OF_LEVEL (từ thuộc cấp
 * cao hơn cấp phòng; kết quả mang thêm wordLevel + meaningVi làm bài học).
 * Hai mã này đi qua bộ đếm chặn theo lượt: lần chặn thứ 4 trong một lượt
 * mới trừ mạng (xem MAX_BLOCKED_ATTEMPTS_PER_TURN). LIFELINE_UNAVAILABLE
 * chỉ dành cho đường phao đổi chữ ở ván không có cấp.
 * Pha 3 cộng LIFELINE_EXHAUSTED — KHÔNG trừ mạng, KHÔNG qua bộ đếm chặn:
 * người chơi đấu hạng (solo_rank) đã dùng hết phao của mình (1 lần/ván,
 * §4.5) — phao là tài nguyên, hết thì thôi, như hết gợi ý.
 * Luật CHỈ DẠNG GỐC (user chốt 27/10) cộng NOT_LEMMA: chuỗi là dạng biến
 * thể (form thuần) của một headword khác — số nhiều, -s/-es ngôi ba, quá
 * khứ -ed, -ing và cả dạng bất quy tắc. Kỷ luật theo ván: ván CÓ cấp đi
 * qua bộ đếm chặn như NOT_IN_SYSTEM/OUT_OF_LEVEL (không trừ mạng, trừ
 * lần chặn thứ 4); ván THƯỜNG trừ mạng như NOT_IN_DICTIONARY. Chuỗi song
 * thân phận (vừa là lemma độc lập vừa là form của từ khác) được chấp
 * nhận theo lemma của chính nó. Kết quả mang thêm `lemma` gợi ý.
 */
export type WordRejectionCode =
  | 'GAME_ENDED'
  | 'NOT_YOUR_TURN'
  | 'TURN_EXPIRED'
  | 'INVALID_LENGTH'
  | 'NOT_IN_DICTIONARY'
  | 'WRONG_START_LETTER'
  | 'ALREADY_USED'
  | 'NOT_IN_SYSTEM'
  | 'OUT_OF_LEVEL'
  | 'NOT_LEMMA'
  | 'NOT_IN_TOPIC'
  | 'LIFELINE_UNAVAILABLE'
  | 'LIFELINE_EXHAUSTED'
  | 'STALE_TURN';

/** Kết quả một lần nộp từ (đường thường hoặc đường phao). */
export interface SubmitWordResult {
  valid: boolean;
  error?: string;
  code?: WordRejectionCode;
  /** OUT_OF_LEVEL: cấp thật của từ vừa nộp (bài học §4.3). */
  wordLevel?: CefrLevel;
  /** OUT_OF_LEVEL: nghĩa Việt của từ vừa nộp (bài học §4.3). */
  meaningVi?: string | null;
  /** NOT_LEMMA: dạng gốc (lemma) mà từ vừa nộp là biến thể của nó — gợi ý để nộp lại. */
  lemma?: string;
}

export interface MatchResult {
  participantId: string;
  userId: string;
  isBot: boolean;
  placement: number;
  wordsCount: number;
  streak: number;
  /** Pha 3: số lần TỰ nối chữ hiếm của người này trong ván — tầng
   *  socket chuyển vào withRpPreview (payload 'match:end') và vào
   *  participants của saveMatchResult; cả hai đường tính RP thưởng
   *  qua calculateRankRp nên khớp nhau. Ván luật cũ luôn 0. */
  rareConnections: number;
}

/**
 * Create a new game state
 * `levelCap` (Pha 1 game theo cấp): truyền cho vocab_practice khi client
 * chọn cấp. Pha 2: custom_room được truyền khi phòng đặt trần cấp (không
 * truyền → null → luật cũ). Pha 3: solo_rank LUÔN được truyền = bracket
 * người chơi đã chọn ở hàng đợi. Ván không có cấp giữ luật cũ words.txt
 * nguyên vẹn (tương thích ngược tuyệt đối).
 */
export function createGame(
  mode: GameMode,
  roomCode?: string,
  levelCap?: CefrLevel | null,
  opts?: {
    turnPace?: TurnPace;
    botHunterEnabled?: boolean;
    // Đợt 2 (mục 5): chỉ daily_chain dùng — từ mở đầu ép buộc của seed
    // + khoá ngày/thử thách để tầng socket chép vào payload lưu trận.
    startWordOverride?: string | null;
    dailyDateKey?: string | null;
    challengeId?: string | null;
    // Phòng theo chủ đề: CHỈ custom_room tôn trọng (mode khác ép null).
    // Key sai/vắng → normalizeTopicRoomKey trả null = không chủ đề.
    topicKey?: string | null;
  }
): GameState {
  // Mục 2 — chốt nhịp lượt tại đây, một lần duy nhất:
  // - custom_room: theo opts.turnPace, mặc định 'standard' (15s).
  //   ĐÂY LÀ THAY ĐỔI MẶC ĐỊNH CÓ CHỦ ĐÍCH: phòng riêng trước đây chạy
  //   10s như ranked; nay mặc định "Chuẩn" là 15s và nhịp cũ 10s vẫn
  //   còn nguyên ở lựa chọn 'fast'. turnPace của mode khác bị bỏ qua.
  // - solo_rank → 10_000 nguyên vẹn (ranked không đổi nhịp, không cho chọn).
  // - vocab_practice → 15_000 nguyên vẹn.
  // - daily_chain → 30_000, turnPace null (mục 5: nhịp Thư giãn cố định,
  //   không cho chọn — daily là trải nghiệm thư thả, không phải thi đấu).
  let turnPace: TurnPace | null = null;
  let turnTimeMs: number;
  if (mode === 'custom_room') {
    turnPace = opts?.turnPace ?? DEFAULT_CUSTOM_TURN_PACE;
    turnTimeMs = TURN_PACE_MS[turnPace];
  } else if (mode === 'vocab_practice') {
    turnTimeMs = VOCAB_TURN_TIME;
  } else if (mode === 'daily_chain') {
    turnTimeMs = DAILY_TURN_TIME;
  } else {
    turnTimeMs = SOLO_TURN_TIME;
  }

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
    levelCap: levelCap ?? null,
    currentSegment: 1,
    chainBreaks: 0,
    blockedAttempts: 0,
    hintUsedThisTurn: false,
    chainMeta: [],
    pendingTimeout: null,
    pausedTurn: null,
    knownWordsSnapshot: null,
    knownWordsByPlayer: null,
    turnPace,
    turnTimeMs,
    botHunterEnabled: opts?.botHunterEnabled ?? false,
    botThinEndings: 0,
    startWordOverride: opts?.startWordOverride ?? null,
    dailyDateKey: opts?.dailyDateKey ?? null,
    challengeId: opts?.challengeId ?? null,
    topicKey: mode === 'custom_room' ? normalizeTopicRoomKey(opts?.topicKey) : null,
  };
}

/**
 * Add a player to the game
 */
export function addPlayer(
  game: GameState,
  id: string,
  displayName: string,
  avatar: string,
  isBot: boolean,
  socketId?: string,
  botProfile?: BotProfile | null
): Player {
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
    away: false,
    placement: 0,
    hintsUsed: 0,
    streak: 0,
    bestStreak: 0,
    lifelinesUsed: 0,
    rareConnections: 0,
    // Mục 4: người thật LUÔN null; bot không khai hồ sơ (đường addPlayer
    // trực tiếp trong test/harness cũ) mặc định 'balanced' = hành vi
    // chọn từ hiện tại — bot qua fillWithBots luôn mang hồ sơ tường minh.
    botProfile: isBot ? (botProfile ?? 'balanced') : null,
  };
  game.players.push(player);
  return player;
}

/**
 * Fill remaining slots with bots
 * Mục 4: hồ sơ của từng bot (bot.profile, gán tại điểm tạo bot theo
 * botProfileForContext) được chép sang Player.botProfile để tầng socket
 * phơi công khai và handleBotTurn chọn từ theo đúng hồ sơ đó.
 */
export function fillWithBots(game: GameState, bots: BotPlayer[]): void {
  while (game.players.length < MAX_PLAYERS && bots.length > 0) {
    const bot = bots.shift()!;
    addPlayer(game, bot.id, bot.displayName, bot.avatar, true, undefined, bot.profile);
  }
}

/**
 * Thời lượng lượt theo mode (+ nhịp phòng riêng khi có).
 * LƯU Ý (mục 2): đây chỉ còn là hàm suy giá trị mặc định cho caller ngoài
 * engine — deadline thật của một ván cụ thể lấy từ game.turnTimeMs đã
 * chốt lúc createGame, KHÔNG suy lại từ mode. Phòng riêng không truyền
 * nhịp → mặc định MỚI 'standard' 15s (thay đổi có chủ đích, xem
 * createGame) — không còn 10s như trước đợt này.
 */
export function getTurnTime(mode: GameMode, turnPace?: TurnPace | null): number {
  if (mode === 'vocab_practice') return VOCAB_TURN_TIME;
  if (mode === 'daily_chain') return DAILY_TURN_TIME;
  if (mode === 'custom_room') return TURN_PACE_MS[turnPace ?? DEFAULT_CUSTOM_TURN_PACE];
  return SOLO_TURN_TIME;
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
 * Vệ sinh một từ nộp vào chuỗi (SR-04) — điểm vệ sinh DUY NHẤT cho
 * đường thường và đường phao: hạ thường, cắt khoảng trắng, GẬP DẤU
 * PHỤ rồi mới lọc ký tự ngoài [a-z]. Thứ tự gập-trước-lọc là cốt
 * lõi của đợt vá 2026-11-16: "café" phải thành "cafe"; lọc trực
 * tiếp như trước xoá mất ký tự "é" giữa từ thành "caf" sai hẳn.
 * Dạng đã gập là dạng chuẩn cho MỌI logic trong ván (chuỗi, tập đã
 * dùng, chữ bắt đầu); mặt chữ hiển thị lấy từ dữ liệu ván/từ điển
 * nên vẫn nguyên dạng gốc ở các đường hạt giống/bot.
 */
function sanitizeChainWord(word: string): string {
  return foldDiacritics(word.toLowerCase().trim()).replace(/[^a-z]/g, '');
}

/**
 * Get the last letter of the word chain (for next word validation)
 * Chữ trả về ĐÃ GẬP DẤU PHỤ: từ cuối chuỗi có thể là hạt giống/bot
 * nguyên dạng gốc ("café") — chữ yêu cầu phải là "e", không phải
 * "é" (không từ nào bắt đầu bằng "é" → ván tắc).
 */
function getLastLetter(game: GameState): string | null {
  if (game.wordChain.length === 0) return null;
  const lastWord = game.wordChain[game.wordChain.length - 1];
  return foldDiacritics(lastWord.charAt(lastWord.length - 1)).toLowerCase();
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
 * Điểm DUY NHẤT ghi một từ vào chuỗi: wordChain + usedWords + chainMeta
 * luôn đi cùng nhau — dùng cho hạt giống mở ván, từ được chấp nhận và từ
 * gieo lại sau đứt chuỗi, để payload kết ván không bao giờ lệch chỉ số.
 */
function pushChainWord(
  game: GameState,
  word: string,
  meta: { playerId: string | null; viaLifeline?: boolean; rareConnection?: boolean }
): void {
  game.wordChain.push(word);
  game.usedWords.add(word);
  game.chainMeta.push({
    playerId: meta.playerId,
    viaLifeline: meta.viaLifeline ?? false,
    rareConnection: meta.rareConnection ?? false,
    segment: game.currentSegment,
  });
}

/**
 * Start the game
 */
export function startGame(game: GameState, callbacks: GameCallbacks): void {
  game.started = true;
  game.startedAt = new Date();
  // WC-11: hạng loại tính theo SỐ NGƯỜI THẬT của trận, không hardcode MAX_PLAYERS
  game.eliminationOrder = game.players.length;

  // Từ mở đầu: ván có cấp lấy hạt giống "vùng giàu" từ pool của cấp phòng
  // (chữ kết thúc có ≥100 từ nối tiếp trong pool — §4.5 lớp 1 phòng ngừa
  // chữ chết) thay cho danh sách cứng; ván luật cũ giữ danh sách cứng.
  // Pool chưa sẵn sàng ở ván có cấp đã bị chặn từ tầng tạo ván
  // (POOL_NOT_READY) — nhánh lui về từ cứng ở đây chỉ là an toàn cuối.
  // Đợt 2 (mục 5): startWordOverride (seed tất định của Daily/thử thách)
  // THAY toàn bộ đường chọn hạt giống ở trên — caller (dailySeed) đã đảm
  // bảo từ thuộc pool của cấp, engine không tra lại.
  let startWord: string;
  if (game.startWordOverride) {
    startWord = game.startWordOverride;
  } else if (game.levelCap && game.topicKey) {
    // Có cấp + chủ đề: hạt giống vùng giàu TRONG giao pool cấp ∩ chủ đề
    // (null chỉ khi giao rỗng — tầng tạo phòng đã chặn; lui về từ cứng
    // ở đây chỉ là an toàn cuối như nhánh có cấp thường).
    const seed = pickRichSeed(game.levelCap, game.usedWords, topicLemmaFilter(game));
    startWord = seed ? seed.word : STARTING_WORDS[Math.floor(Math.random() * STARTING_WORDS.length)];
  } else if (game.levelCap) {
    const seed = pickRichSeed(game.levelCap, game.usedWords);
    startWord = seed ? seed.word : STARTING_WORDS[Math.floor(Math.random() * STARTING_WORDS.length)];
  } else if (game.topicKey) {
    // Không cấp + chủ đề: hạt giống trong vũ trụ chủ đề, không dùng STARTING_WORDS.
    const seed = pickTopicSeedWord(game.topicKey, game.usedWords);
    startWord = seed ?? STARTING_WORDS[Math.floor(Math.random() * STARTING_WORDS.length)];
  } else {
    startWord = STARTING_WORDS[Math.floor(Math.random() * STARTING_WORDS.length)];
  }
  pushChainWord(game, startWord, { playerId: null });

  // Start first turn
  startNextTurn(game, callbacks);
}

/** Dọn phạt timeout đang hoãn (Đợt A) — điểm dọn DUY NHẤT, mọi đường
 * chốt lượt (acceptWord/loseLife/startNextTurn/endGame/abortGame) đi qua. */
function clearPendingTimeout(game: GameState): void {
  if (game.pendingTimeout) {
    if (game.pendingTimeout.timer) clearTimeout(game.pendingTimeout.timer);
    game.pendingTimeout = null;
  }
}

/** Dọn trạng thái tạm dừng lượt (Đợt A) — cùng kỷ luật clearPendingTimeout. */
function clearPausedTurn(game: GameState): void {
  if (game.pausedTurn) {
    if (game.pausedTurn.timer) clearTimeout(game.pausedTurn.timer);
    game.pausedTurn = null;
  }
}

/**
 * Đặt (lại) turn timer cho lượt HIỆN TẠI với thời lượng cho trước —
 * dùng chung cho startNextTurn (đủ thời lượng lượt) và resumeTurn
 * (remainingMs còn lại sau pause). Closure mang turnId: timer tự vô
 * hiệu khi lượt đã đổi (WC-13).
 */
function armTurnTimer(game: GameState, player: Player, callbacks: GameCallbacks, delayMs: number): void {
  if (game.turnTimer) clearTimeout(game.turnTimer);
  const turnId = game.currentTurnId;
  game.turnTimer = setTimeout(() => {
    if (game.ended || game.currentTurnId !== turnId || game.currentPlayerId !== player.id) return;
    handleTimeout(game, player, callbacks);
  }, delayMs);
}

/**
 * Start the next turn
 */
function startNextTurn(game: GameState, callbacks: GameCallbacks): void {
  if (game.ended) return;

  // Đợt A: lượt mới bắt đầu sạch — không phạt hoãn / pause nào của
  // lượt cũ được phép sống sót sang lượt này.
  clearPendingTimeout(game);
  clearPausedTurn(game);

  const active = getActivePlayers(game);
  // Ngoại lệ daily_chain (mục 5): mode này là ván SOLO THẬT — đúng 1
  // người chơi là trạng thái bình thường, không phải "chỉ còn 1 người"
  // của ván loại trừ. Chỉ mode này được qua cổng với active.length === 1;
  // active.length === 0 (người duy nhất đã bị loại) vẫn kết ván như thường
  // qua các đường loại, và các mode khác giữ nguyên điều kiện <= 1.
  if (active.length <= 1 && !(game.mode === 'daily_chain' && active.length === 1)) {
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

  // Pha 1 — chữ chết lớp 3 (§4.5): ở ván có cấp, chữ yêu cầu không còn từ
  // nối tiếp chưa dùng trong pool → KHÔNG phạt người sắp giữ lượt (không
  // trừ mạng, không đụng streak): tăng số đoạn, gieo hạt giống vùng giàu
  // làm từ mở đoạn mới, phát onChainBroken, rồi mới chốt lượt như thường.
  // Chỉ xử lý MỘT lần tại đây — hạt giống vùng giàu theo định nghĩa còn
  // nối tiếp; pool cạn hẳn (không còn từ chưa dùng nào) thì kết ván.
  if (game.levelCap && game.wordChain.length > 0) {
    const requiredLetter = getLastLetter(game);
    // Phòng chủ đề: đếm + gieo lại CÓ LỌC chủ đề (cùng đường lọc như hạt giống mở ván).
    const lemmaFilter = topicLemmaFilter(game);
    if (requiredLetter && countContinuations(game.levelCap, requiredLetter, game.usedWords, lemmaFilter) === 0) {
      const seed = pickRichSeed(game.levelCap, game.usedWords, lemmaFilter);
      if (!seed) {
        endGame(game, callbacks);
        return;
      }
      game.currentSegment++;
      game.chainBreaks++;
      pushChainWord(game, seed.word, { playerId: null });
      callbacks.onChainBroken?.(game, requiredLetter, game.currentSegment, seed.word);
    }
  } else if (!game.levelCap && game.topicKey && game.wordChain.length > 0) {
    // Không cấp + chủ đề: cùng cơ chế gieo lại, nhưng trong vũ trụ chủ
    // đề — chữ yêu cầu không còn lemma chủ đề chưa dùng thì gieo hạt
    // giống chủ đề mở đoạn mới, không phạt người sắp giữ lượt.
    const requiredLetter = getLastLetter(game);
    if (
      requiredLetter &&
      topicWordsStartingWith(game.topicKey, requiredLetter).filter(w => !game.usedWords.has(w)).length === 0
    ) {
      const seedWord = pickTopicSeedWord(game.topicKey, game.usedWords);
      if (!seedWord) {
        endGame(game, callbacks);
        return;
      }
      game.currentSegment++;
      game.chainBreaks++;
      pushChainWord(game, seedWord, { playerId: null });
      callbacks.onChainBroken?.(game, requiredLetter, game.currentSegment, seedWord);
    }
  }

  // Bộ đếm theo lượt luôn làm mới khi một lượt bắt đầu — kể cả lượt thử
  // lại của cùng một người sau khi nộp sai (loseLife 'invalid_word' →
  // startNextTurn) và lượt chuyển sang người kế tiếp sau timeout
  // (loseLife 'timeout' → advanceTurn → startNextTurn).
  game.blockedAttempts = 0;
  game.hintUsedThisTurn = false;

  // WC-09: chốt người giữ lượt theo id; WC-13: cấp turnId mới cho lượt này
  game.currentPlayerId = player.id;
  game.currentTurnIndex = game.players.findIndex(p => p.id === player.id);
  game.currentTurnId++;
  const turnId = game.currentTurnId;

  // Mục 2: deadline lấy từ turnTimeMs ĐÃ CHỐT của chính ván này
  // (phòng riêng theo nhịp chủ phòng chọn) — không suy lại từ mode.
  const turnTime = game.turnTimeMs;
  game.turnDeadline = Date.now() + turnTime;

  // Notify turn start
  callbacks.onTurnStart(game, player.id, game.turnDeadline);

  // Set timer for turn timeout — WC-13: closure mang turnId (trong
  // armTurnTimer), timer của lượt cũ tự vô hiệu.
  armTurnTimer(game, player, callbacks, turnTime);

  // If bot's turn, schedule bot move
  if (player.isBot) {
    if (game.botTimer) clearTimeout(game.botTimer);
    // Ván có cấp: độ trễ trả lời theo cấp phòng (A1/A2 nới 2,5–6s — bot.ts)
    const delay = game.levelCap ? getGradedBotDelay(game.levelCap) : getBotDelay();
    game.botTimer = setTimeout(() => {
      if (game.ended || game.currentTurnId !== turnId) return;
      handleBotTurn(game, player, callbacks);
    }, delay);
  }
}

/**
 * Cổng lượt dùng chung cho đường nộp thường và đường phao đổi chữ: ván
 * còn chạy, đúng người giữ lượt, chưa quá deadline (ân hạn WC-13). Cả ba
 * mã ở đây đều KHÔNG trừ mạng.
 *
 * Đợt A — tham số tuỳ chọn `turnId` (client mới gửi kèm):
 * - turnId không khớp lượt hiện tại VÀ không khớp pending-timeout của
 *   chính người nộp → STALE_TURN (từ của lượt đã qua): KHÔNG trừ mạng,
 *   không vào chuỗi, không tính blocked attempt — chặn ngay tại cổng,
 *   trước mọi kiểm tra từ.
 * - turnId khớp pending-timeout của chính người nộp → qua cổng dù đã
 *   quá deadline gốc: lượt đó đang trong cửa sổ ân hạn TIMEOUT_GRACE_MS
 *   và submit này chính là lý do cửa sổ tồn tại.
 * - Lượt đang pause (vocab_practice): đồng hồ đóng băng nên deadline
 *   gốc không còn ý nghĩa — qua cổng theo remainingMs đã đóng băng
 *   (acceptWord/loseLife sẽ dọn trạng thái pause).
 * - Không mang turnId (client cũ) → hành vi hiện tại nguyên vẹn.
 */
function turnGate(
  game: GameState,
  playerId: string,
  turnId?: number
): { player: Player } | { rejection: SubmitWordResult } {
  if (game.ended) return { rejection: { valid: false, error: 'Ván đã kết thúc', code: 'GAME_ENDED' } };

  if (turnId !== undefined) {
    const matchesPending =
      !!game.pendingTimeout &&
      game.pendingTimeout.turnId === turnId &&
      game.pendingTimeout.playerId === playerId;
    if (turnId !== game.currentTurnId && !matchesPending) {
      return {
        rejection: {
          valid: false,
          error: 'Từ này thuộc một lượt đã qua — lượt hiện tại đã khác',
          code: 'STALE_TURN',
        },
      };
    }
  }

  const player = getCurrentPlayer(game);
  if (!player || player.id !== playerId) {
    return { rejection: { valid: false, error: 'Không phải lượt của bạn', code: 'NOT_YOUR_TURN' } };
  }

  const inTimeoutGrace =
    !!game.pendingTimeout &&
    game.pendingTimeout.playerId === playerId &&
    turnId !== undefined &&
    game.pendingTimeout.turnId === turnId;
  const isPausedTurn = !!game.pausedTurn && game.pausedTurn.playerId === playerId;

  // WC-13: quá deadline (+250ms ân hạn trễ mạng) thì từ bị bỏ qua, KHÔNG trừ mạng —
  // việc trừ mạng khi hết giờ thuộc về turn timer của đúng lượt đó.
  if (!inTimeoutGrace && !isPausedTurn && game.turnDeadline > 0 && Date.now() > game.turnDeadline + TURN_GRACE_MS) {
    return { rejection: { valid: false, error: 'Đã hết thời gian của lượt này', code: 'TURN_EXPIRED' } };
  }

  return { player };
}

/**
 * Ghi nhận một lần nộp bị chặn ở ván có cấp (NOT_IN_SYSTEM / OUT_OF_LEVEL / NOT_LEMMA,
 * quyết định chốt #1): lần chặn 1–3 trong một lượt chỉ bị từ chối, đồng hồ
 * lượt vẫn chạy tiếp; lần chặn thứ 4 trừ mạng qua loseLife với reason
 * MẶC ĐỊNH ('invalid_word') — phạm vi chốt 27/10: giữ FR-05 (thử lại cùng
 * người/cùng chữ), không áp luật chuyển lượt của nhánh 'timeout'. Hàm này
 * không tự tạo rejection: caller vẫn trả mã của chính lần nộp đó để người
 * nộp biết vì sao.
 */
function registerBlockedAttempt(game: GameState, player: Player, callbacks: GameCallbacks): void {
  game.blockedAttempts++;
  if (game.blockedAttempts > MAX_BLOCKED_ATTEMPTS_PER_TURN) {
    loseLife(game, player, callbacks);
  }
}

/** Câu báo luật chỉ dạng gốc kèm gợi ý lemma — dùng chung ván có cấp (qua bộ đếm chặn) và ván thường (trừ mạng). */
export function notLemmaMessage(word: string, lemma: string): string {
  return `Chỉ dùng dạng gốc — "${word}" là dạng biến thể của "${lemma}". Hãy nộp dạng gốc "${lemma}".`;
}

/** Bộ lọc lemma theo chủ đề của ván (undefined = ván không chủ đề — mọi đường lọc giữ hành vi cũ). */
function topicLemmaFilter(game: GameState): Set<string> | undefined {
  if (!game.topicKey) return undefined;
  return getTopicLemmaSet(game.topicKey) ?? undefined;
}

/** Câu báo NOT_IN_TOPIC — dùng chung ván có cấp (qua bộ đếm chặn) và ván không cấp (trừ mạng). */
export function notInTopicMessage(word: string, topicKey: string): string {
  const label = getTopicRoomLabel(topicKey) ?? topicKey;
  return `Từ "${word}" không thuộc chủ đề "${label}" của phòng này`;
}

/**
 * Hạt giống trong vũ trụ chủ đề cho ván KHÔNG cấp + có chủ đề: ưu tiên
 * lemma mà chữ kết thúc có ≥100 nối tiếp TRONG chủ đề; lui dần về
 * lemma có số nối tiếp trong chủ đề (chưa dùng) cao nhất. Không dùng
 * STARTING_WORDS. null khi vũ trụ chủ đề đã cạn từ chưa dùng.
 */
function pickTopicSeedWord(topicKey: string, usedWords: Set<string>): string | null {
  const set = getTopicLemmaSet(topicKey);
  if (!set) return null;
  const candidates: string[] = [];
  for (const lemma of set) {
    if (usedWords.has(lemma)) continue;
    // Parity với luật pool theo cấp: chỉ lemma chơi được (2–24, không x).
    if (lemma.length < 2 || lemma.length > 24 || lemma.endsWith('x')) continue;
    candidates.push(lemma);
  }
  if (candidates.length === 0) return null;
  const remainingFor = (letter: string): number =>
    topicWordsStartingWith(topicKey, letter).filter(w => !usedWords.has(w)).length;
  const endRemaining = (w: string): number => remainingFor(w.charAt(w.length - 1));
  const rich = candidates.filter(w => endRemaining(w) >= RICH_SEED_MIN_CONTINUATIONS);
  if (rich.length > 0) return rich[Math.floor(Math.random() * rich.length)];
  const maxScore = Math.max(...candidates.map(endRemaining));
  const best = candidates.filter(w => endRemaining(w) === maxScore);
  return best[Math.floor(Math.random() * best.length)];
}

/**
 * Kiểm tra hệ thống/cấp cho một từ ở ván có cấp (dùng chung đường thường
 * và đường phao). Thứ tự: NOT_IN_SYSTEM → OUT_OF_LEVEL → NOT_LEMMA → NOT_IN_TOPIC (chỉ ván chủ đề) → luật chữ x.
 * Qua hết thì trả entry của từ; bị chặn thì trả rejection (đã qua bộ đếm).
 */
function checkSystemWord(
  game: GameState,
  player: Player,
  sanitized: string,
  callbacks: GameCallbacks
): { entry: PoolEntry } | { rejection: SubmitWordResult } {
  const cap = game.levelCap!;
  const entry = lookupSystemWord(sanitized);

  if (!entry) {
    // Đầu vào dữ liệu cho TT-06 (từ điển tự lớn dần) sau này: ghi log phía
    // server, ẩn danh theo ván — không kèm danh tính người chơi.
    console.log(`[GradedGame] NOT_IN_SYSTEM match=${game.matchId} cap=${cap} word="${sanitized}"`);
    registerBlockedAttempt(game, player, callbacks);
    return {
      rejection: {
        valid: false,
        error: 'Hệ thống chưa có từ này trong bộ từ vựng theo cấp',
        code: 'NOT_IN_SYSTEM',
      },
    };
  }

  if (levelIndex(entry.level) > levelIndex(cap)) {
    registerBlockedAttempt(game, player, callbacks);
    return {
      rejection: {
        valid: false,
        error: `Từ "${sanitized}" thuộc cấp ${entry.level} — cao hơn cấp ${cap} của phòng này`,
        code: 'OUT_OF_LEVEL',
        wordLevel: entry.level,
        meaningVi: entry.meaningVi,
      },
    };
  }

  if (foldDiacritics(entry.lemma) !== sanitized) {
    // Luật CHỈ DẠNG GỐC: entry có lemma khác chính chuỗi ⟺ chuỗi là form
    // thuần của headword đó (lemma độc lập luôn có entry.lemma === chính
    // nó, kể cả khi đồng thời là form của từ khác — song thân phận được
    // chấp nhận theo lemma của chính nó, không lọt vào nhánh này).
    // So sánh GẬP dấu (2026-11-16): sanitized đã gập, lemma của entry
    // giữ dạng gốc — "café" (lemma) với nước nộp "cafe" là cùng một từ.
    registerBlockedAttempt(game, player, callbacks);
    return {
      rejection: {
        valid: false,
        error: notLemmaMessage(sanitized, entry.lemma),
        code: 'NOT_LEMMA',
        lemma: entry.lemma,
      },
    };
  }

  if (game.topicKey) {
    // Phòng theo chủ đề (ván có cấp): sau NOT_LEMMA, trước luật chữ x —
    // lemma của từ phải thuộc tập chủ đề của phòng. Đường phao đi qua
    // checkSystemWord nên tự hưởng luật chủ đề này.
    // Tập chủ đề giữ lemma nguyên dạng gốc (từ từ điển) — kiểm cả
    // dạng gập: lemma "café" trong chủ đề phải nhận nước nộp "cafe"
    // (resolveTopicLemma đối chiếu theo dạng đã gập, 2026-11-16).
    const topicSet = getTopicLemmaSet(game.topicKey);
    if (!topicSet?.has(entry.lemma) && !resolveTopicLemma(game.topicKey, entry.lemma)) {
      registerBlockedAttempt(game, player, callbacks);
      return {
        rejection: {
          valid: false,
          error: notInTopicMessage(sanitized, game.topicKey),
          code: 'NOT_IN_TOPIC',
        },
      };
    }
  }

  if (sanitized.endsWith('x')) {
    // Có trong hệ thống và đúng cấp, nhưng kết thúc bằng 'x': pool chơi
    // được đã loại mọi từ như vậy (không từ nào nối tiếp được chữ x —
    // chốt #5) nên bị chặn tại đây bằng mã NOT_IN_SYSTEM kèm giải thích.
    registerBlockedAttempt(game, player, callbacks);
    return {
      rejection: {
        valid: false,
        error: 'Từ kết thúc bằng chữ "x" không được dùng — hệ thống không có từ nào nối tiếp được chữ x',
        code: 'NOT_IN_SYSTEM',
      },
    };
  }

  return { entry };
}

/**
 * Điểm DUY NHẤT chấp nhận một từ vào chuỗi (đường thường + đường phao):
 * dọn timer, ghi chuỗi + metadata, tính nối chữ hiếm, cộng thống kê,
 * phát onWordAccepted rồi chuyển lượt.
 */
function acceptWord(
  game: GameState,
  player: Player,
  word: string,
  callbacks: GameCallbacks,
  opts: { viaLifeline: boolean }
): void {
  if (game.turnTimer) clearTimeout(game.turnTimer);
  if (game.botTimer) clearTimeout(game.botTimer);
  // Đợt A: từ được nhận trong cửa sổ ân hạn → HUỶ phạt timeout đang
  // hoãn (không trừ mạng); từ được nhận khi lượt đang pause → dọn pause.
  clearPendingTimeout(game);
  clearPausedTurn(game);

  // Nối chữ hiếm (§4.5 lớp 2): chỉ ván có cấp, chỉ người thật TỰ nối —
  // không qua phao, lượt này chưa dùng gợi ý — vào một chữ yêu cầu mà số
  // nối tiếp chưa dùng ≤ ngưỡng. Đếm TRƯỚC khi ghi từ (từ vừa nộp cũng
  // nằm trong số nối tiếp đó). Chỉ huy hiệu, KHÔNG cộng RP (chốt #6).
  let rareConnection = false;
  if (game.levelCap && !player.isBot && !opts.viaLifeline && !game.hintUsedThisTurn) {
    const requiredLetter = getLastLetter(game);
    if (
      requiredLetter &&
      countContinuations(game.levelCap, requiredLetter, game.usedWords, topicLemmaFilter(game)) <= RARE_CONTINUATION_THRESHOLD
    ) {
      rareConnection = true;
    }
  }

  pushChainWord(game, word, { playerId: player.id, viaLifeline: opts.viaLifeline, rareConnection });

  // Thống kê chữ mỏng (mục 4 — CHỈ ván có cấp, CHỈ khi người nộp là
  // bot): chữ kết thúc của từ vừa ghi còn ≤ 10 từ nối tiếp CHƯA DÙNG
  // trong pool (usedWords tại đây ĐÃ gồm chính từ vừa ghi — đếm sau
  // khi ghi như thiết kế chốt) thì bot đã "để lại một chữ mỏng".
  if (player.isBot && game.levelCap) {
    const endLetter = word.charAt(word.length - 1);
    if (countContinuations(game.levelCap, endLetter, game.usedWords, topicLemmaFilter(game)) <= BOT_THIN_ENDING_MAX_CONTINUATIONS) {
      game.botThinEndings++;
    }
  }

  player.wordsCount++;
  player.streak++;
  player.bestStreak = Math.max(player.bestStreak, player.streak);
  if (rareConnection) player.rareConnections++;
  if (opts.viaLifeline) player.lifelinesUsed++;

  callbacks.onWordAccepted(game, player.id, word);

  // Move to next player
  advanceTurn(game, callbacks);
}

/**
 * Handle a word submission from a player
 */
export function submitWord(
  game: GameState,
  playerId: string,
  word: string,
  callbacks: GameCallbacks,
  opts?: { turnId?: number }
): SubmitWordResult {
  const gate = turnGate(game, playerId, opts?.turnId);
  if ('rejection' in gate) return gate.rejection;
  const player = gate.player;

  // Sanitize input (SR-04) — gập dấu phụ trước khi lọc, xem sanitizeChainWord
  const sanitized = sanitizeChainWord(word);

  if (sanitized.length < 2 || sanitized.length > 24) {
    // Invalid format → lose a life
    loseLife(game, player, callbacks);
    return { valid: false, error: 'Từ phải từ 2-24 ký tự', code: 'INVALID_LENGTH' };
  }

  if (game.levelCap) {
    // Ván có cấp: words.txt không còn là luật — luật là pool theo cấp.
    // Thứ tự kiểm (thiết kế §4.3): định dạng → NOT_IN_SYSTEM →
    // OUT_OF_LEVEL → NOT_LEMMA → WRONG_START_LETTER → ALREADY_USED.
    // Phòng có chủ đề: checkSystemWord cộng NOT_IN_TOPIC sau NOT_LEMMA.
    const sys = checkSystemWord(game, player, sanitized, callbacks);
    if ('rejection' in sys) return sys.rejection;
  } else if (game.topicKey) {
    // Ván KHÔNG cấp + CÓ chủ đề (thiết kế 4.2): luật là vũ trụ chủ đề,
    // words.txt không còn là luật. Mọi từ chối ở nhánh này trừ mạng như
    // luật ván thường hiện hành; kiểm chữ đầu/trùng giữ nguyên sau đó.
    const topicKey = game.topicKey;
    const topicSet = getTopicLemmaSet(topicKey);
    // Tập chủ đề giữ lemma nguyên dạng gốc: nước nộp đã gập ("cafe")
    // phải khớp cả lemma nguyên dạng ("café") qua resolveTopicLemma.
    if (topicSet?.has(sanitized) || resolveTopicLemma(topicKey, sanitized)) {
      // 1) Lemma thuộc chủ đề: qua — trừ từ kết thúc 'x' (parity luật x
      // của ván cấp: NOT_IN_SYSTEM kèm message luật x, trừ mạng ở ván này).
      if (sanitized.endsWith('x')) {
        loseLife(game, player, callbacks);
        return {
          valid: false,
          error: 'Từ kết thúc bằng chữ "x" không được dùng — hệ thống không có từ nào nối tiếp được chữ x',
          code: 'NOT_IN_SYSTEM',
        };
      }
    } else {
      // 2) Form của ≥1 lemma có thẻ THUỘC PHÒNG (giao tập khác rỗng) →
      // NOT_LEMMA kèm gợi ý lemma thuộc phòng (thứ tự chữ cái khi nhiều).
      const formLemmas = getTopicFormLemmas(sanitized);
      const inRoom = formLemmas && topicSet
        ? [...formLemmas].filter(l => topicSet.has(l)).sort()
        : [];
      if (inRoom.length > 0) {
        loseLife(game, player, callbacks);
        return {
          valid: false,
          error: notLemmaMessage(sanitized, inRoom[0]),
          code: 'NOT_LEMMA',
          lemma: inRoom[0],
        };
      }
      // 3) Ngoài vũ trụ chủ đề (kể cả từ có trong từ điển) → NOT_IN_TOPIC.
      loseLife(game, player, callbacks);
      return {
        valid: false,
        error: notInTopicMessage(sanitized, topicKey),
        code: 'NOT_IN_TOPIC',
      };
    }
  } else if (!isValidWord(sanitized)) {
    // Check word exists in wordlist
    loseLife(game, player, callbacks);
    return { valid: false, error: 'Từ không có trong từ điển', code: 'NOT_IN_DICTIONARY' };
  } else {
    // Ván thường — luật CHỈ DẠNG GỐC (27/10): từ có trong words.txt nhưng
    // là form thuần của một headword khác (theo oracle pool theo cấp) thì
    // bị từ chối NOT_LEMMA và trừ mạng như NOT_IN_DICTIONARY. Pool chưa
    // nạp (lookup trả null) → bỏ qua kiểm tra này, hành vi cũ nguyên vẹn.
    // Song thân phận: entry.lemma === chính chuỗi → qua như lemma độc lập.
    const sysEntry = lookupSystemWord(sanitized);
    if (sysEntry && foldDiacritics(sysEntry.lemma) !== sanitized) {
      loseLife(game, player, callbacks);
      return {
        valid: false,
        error: notLemmaMessage(sanitized, sysEntry.lemma),
        code: 'NOT_LEMMA',
        lemma: sysEntry.lemma,
      };
    }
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
  acceptWord(game, player, sanitized, callbacks, { viaLifeline: false });

  return { valid: true };
}

/**
 * Phao đổi chữ (chỉ ván có cấp): người giữ lượt nộp MỘT từ bất kỳ thuộc
 * pool của cấp phòng và chưa dùng, BỎ QUA điều kiện chữ đầu. Vẫn kiểm
 * NOT_IN_SYSTEM / OUT_OF_LEVEL (qua bộ đếm chặn như đường thường) và
 * ALREADY_USED (trừ mạng như luật thường). Số lần theo chế độ (§4.5):
 * vocab_practice và custom_room KHÔNG giới hạn; solo_rank (Pha 3) đúng
 * 1 lần/người/ván — hết phao bị từ chối bằng LIFELINE_EXHAUSTED mà
 * KHÔNG trừ mạng và KHÔNG tính vào bộ đếm chặn (phao là tài nguyên).
 * Đường phao đi qua checkSystemWord nên tự hưởng luật chỉ dạng gốc
 * (NOT_LEMMA) như đường thường.
 * Mỗi lần thành công cộng vào thống kê lifelinesUsed của người chơi
 * trong ván. Nối bằng phao không tính là nối chữ hiếm (không phải tự
 * lực nối chữ khó).
 */
export function submitLifelineWord(
  game: GameState,
  playerId: string,
  word: string,
  callbacks: GameCallbacks,
  opts?: { turnId?: number }
): SubmitWordResult {
  if (!game.levelCap) {
    return { valid: false, error: 'Phao đổi chữ chỉ có ở chế độ Học từ mới theo cấp', code: 'LIFELINE_UNAVAILABLE' };
  }

  const gate = turnGate(game, playerId, opts?.turnId);
  if ('rejection' in gate) return gate.rejection;
  const player = gate.player;

  // Pha 3 (§4.5): trần phao của đấu hạng — kiểm TRƯỚC mọi kiểm tra từ,
  // từ chối sạch không hệ luỵ (không trừ mạng, không qua bộ đếm chặn).
  if (game.mode === 'solo_rank' && player.lifelinesUsed >= MAX_LIFELINES_PER_RANKED_GAME) {
    return {
      valid: false,
      error: `Đấu hạng chỉ được dùng phao đổi chữ ${MAX_LIFELINES_PER_RANKED_GAME} lần mỗi ván — bạn đã dùng hết phao của ván này.`,
      code: 'LIFELINE_EXHAUSTED',
    };
  }

  // Sanitize input (SR-04) — cùng luật định dạng với đường thường
  const sanitized = sanitizeChainWord(word);

  if (sanitized.length < 2 || sanitized.length > 24) {
    loseLife(game, player, callbacks);
    return { valid: false, error: 'Từ phải từ 2-24 ký tự', code: 'INVALID_LENGTH' };
  }

  const sys = checkSystemWord(game, player, sanitized, callbacks);
  if ('rejection' in sys) return sys.rejection;

  // Bỏ qua kiểm chữ đầu — chỉ còn kiểm trùng
  if (game.usedWords.has(sanitized)) {
    loseLife(game, player, callbacks);
    return { valid: false, error: 'Từ đã được sử dụng', code: 'ALREADY_USED' };
  }

  acceptWord(game, player, sanitized, callbacks, { viaLifeline: true });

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

  if (game.levelCap) {
    // Ván có cấp (§4.7): ứng viên lấy từ POOL của cấp phòng, mỗi ứng viên
    // kèm meaningVi + phonetic. Chữ yêu cầu còn ≤ ngưỡng nối tiếp chưa
    // dùng → payload được đánh dấu là gợi ý học (learningHint) để FE tự
    // mở khung học; nối sau khi đã xem gợi ý không tính nối chữ hiếm.
    const cap = game.levelCap;
    const lemmaFilter = topicLemmaFilter(game);
    const entries = poolEntriesFor(cap, lastLetter, lemmaFilter).filter(e => !game.usedWords.has(e.word));
    if (entries.length < 1) {
      return { success: false, error: 'Không còn từ gợi ý trong bộ từ vựng của cấp này' };
    }
    const firstIdx = Math.floor(Math.random() * entries.length);
    const picked: PoolEntry[] = [entries[firstIdx]];
    if (entries.length > 1) {
      let secondIdx = Math.floor(Math.random() * (entries.length - 1));
      if (secondIdx >= firstIdx) secondIdx++;
      picked.push(entries[secondIdx]);
    }
    const hints: GradedHint[] = picked.map(e => ({
      word: e.word,
      meaningVi: e.meaningVi,
      phonetic: e.phonetic,
    }));
    const continuationCount = countContinuations(cap, lastLetter, game.usedWords, lemmaFilter);

    player.hintsUsed++;
    game.hintUsedThisTurn = true;

    if (callbacks.onHintRevealGraded) {
      callbacks.onHintRevealGraded(game, playerId, hints, {
        learningHint: continuationCount <= RARE_CONTINUATION_THRESHOLD,
        continuationCount,
      });
    } else {
      // Caller/harness không khai callback graded → lui về payload cũ
      callbacks.onHintReveal(game, playerId, [hints[0].word, hints[1]?.word ?? hints[0].word]);
    }
    return { success: true };
  }

  // Find 2 valid words that haven't been used
  // Không cấp + chủ đề: ứng viên = lemma chủ đề bắt đầu bằng chữ yêu
  // cầu, lọc đã dùng + dài 3–12 (lemma sẵn nên không cần oracle).
  // Không chủ đề — Luật CHỈ DẠNG GỐC (27/10): gợi ý không bao giờ đưa
  // form thuần — lọc bằng cùng oracle lookupSystemWord như đường nộp
  // ván thường (pool chưa nạp thì lookup trả null → giữ ứng viên).
  const candidates = game.topicKey
    ? topicWordsStartingWith(game.topicKey, lastLetter)
        .filter(w => !game.usedWords.has(w) && w.length >= 3 && w.length <= 12)
    : findWordsStartingWith(lastLetter, false)
        .filter(w => !game.usedWords.has(w) && w.length >= 3 && w.length <= 12)
        .filter(w => {
          const e = lookupSystemWord(w);
          return !e || e.lemma === w;
        });

  if (candidates.length < 2) {
    return { success: false, error: 'Không đủ từ để gợi ý' };
  }

  // WC-16: lấy 2 từ ngẫu nhiên bằng chỉ số — không sort() toàn bộ danh sách ứng viên
  const firstIdx = Math.floor(Math.random() * candidates.length);
  let secondIdx = Math.floor(Math.random() * (candidates.length - 1));
  if (secondIdx >= firstIdx) secondIdx++;
  const hints: [string, string] = [candidates[firstIdx], candidates[secondIdx]];

  player.hintsUsed++;
  game.hintUsedThisTurn = true;

  // FR-04: hint does NOT cost a life or RP
  callbacks.onHintReveal(game, playerId, hints);

  return { success: true };
}

// ─── Internal Helpers ───────────────────────────────────────

function loseLife(game: GameState, player: Player, callbacks: GameCallbacks, reason: LifeLostReason = 'invalid_word'): void {
  if (game.turnTimer) clearTimeout(game.turnTimer);
  if (game.botTimer) clearTimeout(game.botTimer);
  // Đợt A: một lần trừ mạng CHỐT lượt hiện tại — phạt timeout đang hoãn
  // (nếu đây là đường invalid_word trong cửa sổ ân hạn thì nó THAY THẾ
  // phạt timeout, không cộng dồn) và trạng thái pause đều bị dọn.
  clearPendingTimeout(game);
  clearPausedTurn(game);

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
  } else if (reason === 'timeout') {
    // Luật mới (user chốt 27/10, thay FR-05 ở nhánh timeout): hết giờ
    // còn mạng → mất 1 mạng (đã trừ ở trên) và CHUYỂN NGAY lượt cho
    // người chưa bị loại kế tiếp theo thứ tự ghế. Chuỗi chưa có từ mới
    // nên chữ yêu cầu tự giữ nguyên (startNextTurn lấy từ getLastLetter
    // của chuỗi không đổi; ở ván có cấp, nếu chữ đó đã chết thật sự thì
    // cơ chế gieo hạt sẵn có trong startNextTurn xử lý như thường).
    // Đường này áp cho cả bot (handleTimeout của bot gọi loseLife
    // 'timeout' ngay) lẫn phạt hoãn của người thật sau TIMEOUT_GRACE_MS.
    advanceTurn(game, callbacks);
  } else {
    // FR-05 (còn hiệu lực cho nộp từ sai — reason 'invalid_word', gồm
    // cả lần chặn thứ 4 của bộ đếm chặn ván cấp qua registerBlockedAttempt):
    // người chơi được lượt thử lại cùng chữ cái với đồng hồ mới,
    // KHÔNG chuyển lượt.
    startNextTurn(game, callbacks);
  }
}

function handleTimeout(game: GameState, player: Player, callbacks: GameCallbacks): void {
  // Timeout = lose a life (same as invalid word) — reason 'timeout' để FE
  // phân biệt với nộp từ sai khi hiện feed sự kiện (P1-11).
  //
  // Đợt A (A-01/A-02): với NGƯỜI THẬT, KHÔNG trừ ngay — đặt
  // pending-timeout và hẹn áp phạt sau TIMEOUT_GRACE_MS. Trong cửa sổ
  // này, một submit mang turnId của lượt này vẫn được xử lý như thuộc
  // lượt đó (turnGate): được nhận → acceptWord huỷ pending, KHÔNG trừ
  // mạng; sai luật thường → loseLife('invalid_word') thay thế pending.
  // Hết cửa sổ mà chưa được xử lý → áp phạt 'timeout': trừ 1 mạng và
  // CHUYỂN LƯỢT cho người kế tiếp (luật mới 27/10, xem loseLife).
  // Bot giữ hành vi cũ về THỜI ĐIỂM phạt (phạt ngay, không ân hạn) để
  // nhịp bot không đổi — nhưng khi phạt áp xuống, bot cũng chuyển lượt
  // như người theo cùng luật mới.
  if (player.isBot) {
    loseLife(game, player, callbacks, 'timeout');
    return;
  }

  if (game.pendingTimeout) return; // đã có phạt đang hoãn cho lượt này
  const turnId = game.currentTurnId;
  game.turnTimer = null; // timer vừa cháy — handle của nó không còn ý nghĩa
  const timer = setTimeout(() => {
    if (game.ended) return;
    if (!game.pendingTimeout || game.pendingTimeout.turnId !== turnId) return;
    if (game.currentTurnId !== turnId || game.currentPlayerId !== player.id) return;
    game.pendingTimeout = null;
    loseLife(game, player, callbacks, 'timeout');
  }, TIMEOUT_GRACE_MS);
  game.pendingTimeout = {
    turnId,
    playerId: player.id,
    deadline: Date.now() + TIMEOUT_GRACE_MS,
    timer,
  };
}

// ─── Tạm dừng lượt (Đợt A, A-03 phía server) ──────────────────

/** Kết quả một lần pause/resume — tầng socket bỏ qua lặng khi !success. */
export interface TurnPauseResult {
  success: boolean;
  error?: string;
  turnId?: number;
  remainingMs?: number;
}

/**
 * Tạm dừng đồng hồ lượt — CHỈ vocab_practice (luyện bot, 1 người thật),
 * phục vụ lúc người chơi mở hộp tra từ / hộp xác nhận bỏ ván trong lượt
 * của mình. Hợp lệ khi: ván đang chạy, chưa ended, KHÔNG có phạt
 * timeout đang hoãn, người gửi là người đang giữ lượt và là người thật,
 * lượt chưa đang pause. Khi pause: huỷ turn timer, đóng băng
 * remainingMs = deadline − now (kẹp ≥ 0), hẹn tự resume sau
 * TURN_PAUSE_MAX_MS, và phát onTurnPaused để tầng socket báo phòng.
 * Mode khác / lượt bot → { success: false } (tầng socket bỏ qua lặng).
 */
export function pauseTurn(game: GameState, playerId: string, callbacks: GameCallbacks): TurnPauseResult {
  if (game.mode !== 'vocab_practice') {
    return { success: false, error: 'Tạm dừng lượt chỉ có ở chế độ luyện bot' };
  }
  if (!game.started || game.ended) return { success: false, error: 'Ván không đang chạy' };
  if (game.pendingTimeout) return { success: false, error: 'Đang trong cửa sổ ân hạn hết giờ' };
  if (game.pausedTurn) return { success: false, error: 'Lượt đã đang tạm dừng' };

  const player = getCurrentPlayer(game);
  if (!player || player.id !== playerId || player.isBot) {
    return { success: false, error: 'Chỉ người đang giữ lượt mới tạm dừng được' };
  }
  if (game.turnDeadline <= 0) return { success: false, error: 'Lượt chưa có đồng hồ' };

  const remainingMs = Math.max(0, game.turnDeadline - Date.now());
  if (game.turnTimer) {
    clearTimeout(game.turnTimer);
    game.turnTimer = null;
  }

  const turnId = game.currentTurnId;
  const timer = setTimeout(() => {
    // Tự resume khi hết trần pause — lượt không đổi trong lúc pause
    // nên resumeTurn tự kiểm lại turnId trước khi đặt lại timer.
    if (game.ended) return;
    if (!game.pausedTurn || game.pausedTurn.turnId !== turnId) return;
    resumeTurn(game, playerId, callbacks);
  }, TURN_PAUSE_MAX_MS);

  game.pausedTurn = { turnId, playerId, remainingMs, timer };
  callbacks.onTurnPaused?.(game, playerId, turnId, remainingMs);
  return { success: true, turnId, remainingMs };
}

/**
 * Tiếp tục lượt đang pause: deadline = now + remainingMs đã đóng băng,
 * đặt lại turn timer với turnId CŨ (lượt không đổi trong lúc pause —
 * armTurnTimer giữ closure guard theo currentTurnId như thường), rồi
 * phát lại onTurnStart với cờ resumed để tầng socket gửi 'turn:start'
 * mới (cùng turnId, deadline mới) cho FE đồng bộ đồng hồ.
 */
export function resumeTurn(game: GameState, playerId: string, callbacks: GameCallbacks): TurnPauseResult {
  if (!game.pausedTurn) return { success: false, error: 'Lượt không đang tạm dừng' };
  if (game.pausedTurn.playerId !== playerId) return { success: false, error: 'Không phải lượt bạn đã tạm dừng' };
  if (game.ended) {
    clearPausedTurn(game);
    return { success: false, error: 'Ván đã kết thúc' };
  }

  const { turnId, remainingMs } = game.pausedTurn;
  clearPausedTurn(game);

  const player = getCurrentPlayer(game);
  if (!player || player.id !== playerId || game.currentTurnId !== turnId) {
    return { success: false, error: 'Lượt đã đổi trong lúc tạm dừng' };
  }

  game.turnDeadline = Date.now() + remainingMs;
  armTurnTimer(game, player, callbacks, remainingMs);
  callbacks.onTurnStart(game, playerId, game.turnDeadline, { resumed: true });
  return { success: true, turnId, remainingMs };
}

/** Số từ thuộc đoạn chuỗi hiện tại — bot dùng để biết mình còn trong "10 lượt đầu của đoạn" hay đã qua. */
function getCurrentSegmentLength(game: GameState): number {
  let n = 0;
  for (const meta of game.chainMeta) {
    if (meta.segment === game.currentSegment) n++;
  }
  return n;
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

  // Ván có cấp: bot chỉ được chơi từ trong pool của cấp phòng (bot.ts).
  // Mục 4: truyền hồ sơ của CHÍNH bot này (bot.botProfile) — hồ sơ chỉ
  // đổi tầng ưu tiên chọn từ, tầng hợp lệ giữ nguyên trong bot.ts.
  const word = game.levelCap
    ? botSelectGradedWord(game.levelCap, lastLetter, game.usedWords, getCurrentSegmentLength(game), bot.botProfile ?? undefined, topicLemmaFilter(game))
    : botSelectWord(lastLetter, game.usedWords, bot.botProfile ?? undefined, game.topicKey ?? undefined);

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
  // Ngoại lệ daily_chain (mục 5): như ở startNextTurn — ván solo thật
  // với đúng 1 người đang chơi phải ĐI VÒNG về chính người đó (vòng ghế
  // ở dưới tự quay về ghế duy nhất), không kết ván. Chỉ mode này.
  if (active.length <= 1 && !(game.mode === 'daily_chain' && active.length === 1)) {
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
  // Đợt A: ván chốt thì không phạt hoãn / pause nào được sống sót.
  clearPendingTimeout(game);
  clearPausedTurn(game);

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
    rareConnections: p.rareConnections,
  }));

  callbacks.onGameEnd(game, results);
}

/** Một từ đã chơi trong phần graded của payload 'match:end'. */
export interface PlayedWordEndEntry {
  word: string;
  level: CefrLevel | null;
  meaningVi: string | null;
  isNewForPlayer: boolean;
  viaLifeline: boolean;
  rareConnection: boolean;
  segment: number;
}

/** Phần graded cộng thêm vào payload 'match:end' của ván có cấp. */
export interface GradedEndPayload {
  levelCap: CefrLevel;
  playedWords: PlayedWordEndEntry[];
  gradedStats: { chainBreaks: number; lifelinesUsed: number; rareConnections: number; botThinEndings: number };
}

/**
 * Dựng phần graded của payload kết ván (tầng socket gắn vào 'match:end').
 * Trả null cho ván luật cũ (không có cấp) — payload kết ván giữ nguyên.
 *
 * Ngữ nghĩa theo chế độ:
 * - vocab_practice (Pha 1, 1 người thật): isNewForPlayer so với snapshot
 *   của chính người chơi chụp lúc vào ván; lifelinesUsed/rareConnections
 *   là số của người thật đó. GIỮ NGUYÊN hành vi Pha 1.
 * - custom_room (Pha 2) và solo_rank (Pha 3) — ván NHIỀU người thật:
 *   isNewForPlayer = từ chưa người thật nào trong ván từng gặp (hợp
 *   nhất knownWordsByPlayer chụp lúc mở ván); lifelinesUsed/
 *   rareConnections = TỔNG của mọi người thật trong ván — nhãn hiển thị
 *   ở màn kết quả là số của cả ván, không gắn sở hữu cá nhân.
 *   chainBreaks vốn là số toàn ván.
 * Snapshot thiếu (chưa chụp được) → mọi từ coi là mới, như fallback đã
 * ghi ở Pha 1.
 */
export function buildGradedEndPayload(game: GameState): GradedEndPayload | null {
  if (!game.levelCap) return null;

  const humans = game.players.filter(p => !p.isBot);
  // Ván nhiều người thật (phòng riêng Pha 2, đấu hạng Pha 3) tổng hợp
  // số liệu của mọi người thật; vocab 1 người giữ nguyên số cá nhân.
  const aggregateHumans = game.mode !== 'vocab_practice';

  let isNewForPlayer: (word: string) => boolean;
  if (game.knownWordsByPlayer) {
    const union = new Set<string>();
    for (const words of game.knownWordsByPlayer.values()) {
      for (const w of words) union.add(w);
    }
    isNewForPlayer = (word) => !union.has(word);
  } else if (game.knownWordsSnapshot) {
    const snapshot = game.knownWordsSnapshot;
    isNewForPlayer = (word) => !snapshot.has(word);
  } else {
    isNewForPlayer = () => true;
  }

  const playedWords: PlayedWordEndEntry[] = game.wordChain.map((word, i) => {
    const meta = game.chainMeta[i];
    const entry = lookupSystemWord(word);
    return {
      word,
      level: entry?.level ?? null,
      meaningVi: entry?.meaningVi ?? null,
      isNewForPlayer: isNewForPlayer(word),
      viaLifeline: meta?.viaLifeline ?? false,
      rareConnection: meta?.rareConnection ?? false,
      segment: meta?.segment ?? 1,
    };
  });

  // botThinEndings (mục 4) là số TOÀN VÁN ở cả hai ngữ nghĩa (như
  // chainBreaks) — không gắn sở hữu cá nhân, không phụ thuộc chế độ gộp.
  const gradedStats = aggregateHumans
    ? {
        chainBreaks: game.chainBreaks,
        lifelinesUsed: humans.reduce((sum, p) => sum + p.lifelinesUsed, 0),
        rareConnections: humans.reduce((sum, p) => sum + p.rareConnections, 0),
        botThinEndings: game.botThinEndings,
      }
    : {
        chainBreaks: game.chainBreaks,
        lifelinesUsed: humans[0]?.lifelinesUsed ?? 0,
        rareConnections: humans[0]?.rareConnections ?? 0,
        botThinEndings: game.botThinEndings,
      };

  return { levelCap: game.levelCap, playedWords, gradedStats };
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

  // Đợt A: người bị loại đang có phạt hoãn / pause của riêng mình thì
  // dọn ngay — timer của chúng không được phép áp lên một lượt đã đổi
  // chủ (guard turnId/playerId trong các timer cũng chặn, đây là lớp dọn
  // chủ động để trạng thái không treo).
  if (game.pendingTimeout?.playerId === playerId) clearPendingTimeout(game);
  if (game.pausedTurn?.playerId === playerId) clearPausedTurn(game);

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
 *
 * Tham số tuỳ chọn `onGraceExpired` (luật tự huỷ phòng 28/10): chạy
 * trong timer SAU eliminatePlayer mỗi khi ân hạn thật sự chốt (guard
 * không chặn) — kể cả khi người chơi đã bị loại sẵn (khán giả) và
 * eliminatePlayer không làm gì. Tầng socket dùng điểm này để xét lại
 * hiện diện người thật của ván (xem destroyGame).
 */
export function handleDisconnect(
  game: GameState,
  playerId: string,
  callbacks: GameCallbacks,
  shouldEliminate?: () => boolean,
  onGraceExpired?: (game: GameState, playerId: string) => void
): ReturnType<typeof setTimeout> {
  return setTimeout(() => {
    if (shouldEliminate && !shouldEliminate()) return;
    eliminatePlayer(game, playerId, callbacks);
    // Luật tự huỷ phòng (28/10): báo cho tầng socket SAU khi lần loại
    // vì hết ân hạn đã chốt, để tầng đó xét lại hiện diện người thật.
    // Chạy cả khi eliminatePlayer trả false (người chơi ĐÃ bị loại sẵn
    // và chỉ còn ở lại XEM — loại lại là no-op nhưng tư cách khán giả
    // của họ vừa chấm dứt cùng kết nối, hiện diện vẫn phải xét lại).
    // Guard chặn (đã reconnect) thì KHÔNG chạy — người chơi còn hiện
    // diện qua socket mới.
    onGraceExpired?.(game, playerId);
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
  // Đợt A: dọn cả timer phạt hoãn + timer tự resume của pause.
  clearPendingTimeout(game);
  clearPausedTurn(game);
  return true;
}

// ─── Tự huỷ ván khi không còn người thật hiện diện ──────────
// Luật user chốt 2026-10-28: một phòng/ván chỉ còn tồn tại khi còn ÍT
// NHẤT MỘT NGƯỜI THẬT hiện diện trong phòng ở BẤT KỲ vai nào — đang
// chơi, ĐÃ BỊ LOẠI nhưng còn ở lại xem, hay đang ở sảnh phòng. Chỉ còn
// toàn bot và không còn người nào ở lại xem → phòng TỰ HUỶ.
//
// "Hiện diện" KHÁC "còn đang chơi": bị loại (hết mạng) không làm mất
// hiện diện — khán giả bị loại vẫn giữ phòng sống ("1 người xem 2 bot
// chơi" phải chạy tiếp tới hết ván). Hiện diện chỉ mất khi người chơi
// RỜI HẲN: rời chủ động (hasLeft) hoặc mất kết nối đã hết ân hạn
// reconnect. Vì vậy điểm kiểm tra huỷ KHÔNG nằm trong
// eliminatePlayer/loseLife (đó là sự kiện luật chơi, không phải sự
// kiện thành phần phòng) mà nằm ở các điểm thay đổi thành phần do
// tầng socket điều phối: sau room:leave/match:leave và khi ân hạn
// reconnect chốt (handleDisconnect → onGraceExpired).

/**
 * Hàm xét hiện diện của MỘT người chơi — tầng socket truyền hàm xét
 * theo kết nối thật (còn socket đang nối HOẶC còn trong ân hạn
 * reconnect); engine khi không được truyền thì dùng mức roster:
 * chưa rời chủ động (!hasLeft).
 */
export type HumanPresenceCheck = (player: Player) => boolean;

/**
 * Ván còn ÍT NHẤT MỘT người thật hiện diện hay không. Bot không bao
 * giờ tính là hiện diện. Mặc định (không truyền `isPresent`): người
 * thật chưa rời chủ động được coi là còn hiện diện.
 */
export function hasPresentHuman(game: GameState, isPresent?: HumanPresenceCheck): boolean {
  const check = isPresent ?? ((p: Player) => !p.hasLeft);
  return game.players.some(p => !p.isBot && check(p));
}

/**
 * Tự huỷ ván NẾU không còn người thật nào hiện diện: dừng mọi timer
 * (lượt + bot + phạt hoãn + pause — qua abortGame) và phát
 * onGameDestroyed để tầng socket dọn phòng/registry. KHÔNG đi qua
 * onGameEnd: ván huỷ không có kết quả — không lưu trận, không tính
 * RP cho ai, kể cả người thật đã rời trước đó.
 *
 * Trả về true nếu ván vừa bị huỷ. Ván chưa bắt đầu / đã kết thúc /
 * còn người thật hiện diện → false, không đổi trạng thái. Nhờ điều
 * kiện ván-đã-kết-thúc, điểm kiểm tra này an toàn khi gọi sau mọi
 * đường rời: ở solo_rank, onlyBotsRemainActive thường đã chốt ván
 * CÓ kết quả ngay khi người thật đang-chơi cuối cùng rời/bị loại,
 * nên destroyGame tại đó là no-op và hành vi ranked không đổi.
 */
export function destroyGame(game: GameState, callbacks: GameCallbacks, isPresent?: HumanPresenceCheck): boolean {
  if (!game.started || game.ended) return false;
  if (hasPresentHuman(game, isPresent)) return false;
  abortGame(game);
  callbacks.onGameDestroyed?.(game);
  return true;
}
