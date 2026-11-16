/**
 * Zustand store for Word Chain module
 * Manages all state: screen navigation, user, game, chat, socket connection
 * Spec: Section 8.1
 */

import { create } from 'zustand';
import { io, Socket } from 'socket.io-client';
import { useAuthStore, type Account } from './useAuthStore';
import { DEFAULT_AVATAR } from '../lib/avatarOptions';
import {
  getChallenge,
  getDailyToday,
  type ChallengeDetail,
  type DailyTodayResponse,
} from '../services/wordchainDaily';
import type { WeeklyLeagueResponse } from '../services/wordchainLeague';
import { isRoomTopicKey } from '../components/wordchain/roomTopics';
import { foldDiacritics } from '../utils/foldDiacritics';

// ─── Types ──────────────────────────────────────────────────

export type Screen = 'login' | 'lobby' | 'queue' | 'game' | 'results' | 'profile' | 'custom-room' | 'custom-lobby' | 'challenge';

/**
 * Khối `daily` cộng thêm trong sự kiện 'match:start' ở mode
 * 'daily_chain' (Đợt 2, Mục 5.6 — hợp đồng đóng băng): ngày Daily
 * (giờ VN), số thứ tự ngày từ epoch, thử thách gốc nếu ván này là
 * ván thách đấu (null = Daily thường) và từ mở đầu của seed.
 */
export interface ActiveDailyInfo {
  dateKey: string;
  dayNumber: number;
  challengeId: string | null;
  startWord: string;
}

/**
 * Parse khối `daily` cộng thêm của 'match:start' / 'match:state'
 * (resync) — dùng CHUNG một đường cho cả hai sự kiện để ngữ cảnh
 * Daily khôi phục sau F5/reconnect khớp hệt lúc vào ván. Trả null
 * khi mode không phải daily_chain hoặc khối thiếu/sai kiểu (ván
 * không phải Daily, hoặc server cũ chưa gửi khối này ở resync).
 */
export function parseDailyBlock(mode: unknown, daily: unknown): ActiveDailyInfo | null {
  if (mode !== 'daily_chain' || !daily || typeof daily !== 'object') return null;
  const d = daily as Record<string, unknown>;
  if (typeof d.dateKey !== 'string' || typeof d.startWord !== 'string') return null;
  return {
    dateKey: d.dateKey,
    dayNumber: typeof d.dayNumber === 'number' ? d.dayNumber : 0,
    challengeId: typeof d.challengeId === 'string' ? d.challengeId : null,
    startWord: d.startWord,
  };
}

export interface UserProfile {
  id: string;
  displayName: string;
  avatar: string;
  rp: number;
  tier: string;
  level: number;
  rankName: string;
  progress: number;
  wins: number;
  bestStreak: number;
  totalWords: number;
}

export interface GamePlayer {
  id: string;
  displayName: string;
  avatar: string;
  isBot: boolean;
  lives: number;
  eliminated?: boolean;
  wordsCount?: number;
  /** Mục 4 (hồ sơ bot công khai): hồ sơ bot do server gửi kèm payload
   *  người chơi; null / vắng = người thật hoặc server cũ chưa gửi. */
  botProfile?: string | null;
}

/** Mục 2: nhịp lượt của phòng riêng — chỉ custom_room được chọn. */
export type TurnPace = 'relaxed' | 'standard' | 'fast';

export const TURN_PACE_OPTIONS: Array<{ pace: TurnPace; label: string; seconds: number }> = [
  { pace: 'relaxed', label: 'Thư giãn', seconds: 30 },
  { pace: 'standard', label: 'Chuẩn', seconds: 15 },
  { pace: 'fast', label: 'Nhanh', seconds: 10 },
];

export function isTurnPace(value: unknown): value is TurnPace {
  return value === 'relaxed' || value === 'standard' || value === 'fast';
}

export function turnPaceLabel(pace: TurnPace | null | undefined): string {
  const opt = TURN_PACE_OPTIONS.find((o) => o.pace === pace);
  return opt ? `${opt.label} ${opt.seconds}s` : 'Chuẩn 15s';
}

/** Mục 4: nhãn + giải thích hồ sơ bot (FE hiển thị cạnh tên bot). */
export const BOT_PROFILE_INFO: Record<string, { label: string; description: string }> = {
  opener: { label: 'Mở đường', description: 'Bot ưu tiên để lại chữ còn nhiều từ nối tiếp, giúp chuỗi dễ nối tiếp.' },
  balanced: { label: 'Cân bằng', description: 'Bot chơi cân bằng, không ưu tiên mở đường hay gây khó.' },
  hunter: { label: 'Săn chữ khó', description: 'Bot cố để lại chữ còn ít từ nối tiếp, gây khó cho người chơi tiếp theo.' },
};

export function botProfileInfo(profile: string | null | undefined): { label: string; description: string } | null {
  if (!profile) return null;
  return BOT_PROFILE_INFO[profile] ?? null;
}

/**
 * Snapshot trận đang dở do game-server emit qua sự kiện 'match:state' sau khi
 * user:register thành công trong lúc reconnect giữa trận (Impl-09/WC-04).
 * Shape khớp game-server/src/index.ts: players có thêm eliminated/wordsCount,
 * người giữ lượt là currentPlayerId (không phải currentTurnUserId).
 */
export interface MatchStateSnapshot {
  matchId: string;
  mode: string;
  roomCode: string | null;
  wordChain: string[];
  // Trường cộng thêm: away = trạng thái "đang bận" thuần hiển thị (server cũ không gửi).
  players: Array<GamePlayer & { eliminated: boolean; wordsCount: number; away?: boolean }>;
  currentPlayerId: string | null;
  /** Đợt A: id lượt hiện tại (server cộng thêm; cũ không gửi). */
  turnId?: number;
  /** B15 (server cộng thêm): lượt hiện tại đang bị pause phía server
   *  (chỉ vocab_practice) với số ms còn lại đã đóng băng; null khi
   *  lượt không pause. Server cũ không gửi trường này. */
  pausedTurn?: { playerId: string; turnId: number; remainingMs: number } | null;
  deadline: number;
  /** T-5: số gợi ý người chơi (chính chủ socket nhận snapshot) đã dùng —
   *  cộng thêm phía server; server cũ không gửi thì giữ nguyên số hiện tại. */
  hintsUsed?: number;
  /** Trường cộng thêm phía server (bản cũ không có): chữ cái bắt buộc,
   *  thời lượng thật của lượt và mốc giờ server tại lúc phát snapshot. */
  requiredLetter?: string | null;
  turnDurationMs?: number;
  serverNow?: number;
  /** Mục 2: nhịp lượt của ván (chỉ phòng riêng có nghĩa; server cũ /
   *  ván khác không gửi). */
  turnPace?: string | null;
  /** Phòng theo chủ đề: key chủ đề của ván phòng riêng (server cộng
   *  vào snapshot resync giống 'match:start'); server cũ / ván khác
   *  không gửi trường này. */
  topicKey?: string | null;
  /** Pha 1 (chỉ ván có cấp): cấp phòng + đoạn chuỗi hiện tại + số lần
   *  đứt chuỗi — server cũ / ván luật cũ không gửi (levelCap = null). */
  levelCap?: string | null;
  currentSegment?: number;
  chainBreaks?: number;
  /** Vá hạt giống (chỉ ván có cấp): meta ĐẦY ĐỦ của chuỗi do server
   *  gửi kèm khi resync, song song 1-1 với wordChain — handler dùng
   *  nguyên meta này thay placeholder để hạt giống và từ gieo lại sau
   *  đứt chuỗi cũng có nhãn cấp/huy hiệu ngay sau reconnect. Server cũ
   *  / ván luật cũ không gửi trường này. */
  chainMeta?: Array<{
    level: string | null;
    rareConnection?: boolean;
    viaLifeline?: boolean;
    segment?: number;
    playerId?: string | null;
  }>;
  /** Đợt 2 (bổ sung resync từ Worker A): khối Daily của ván
   *  daily_chain, server cộng vào snapshot giống 'match:start' để
   *  FE khôi phục activeDaily sau F5/reconnect giữa ván. Server cũ
   *  / ván khác không gửi trường này. */
  daily?: {
    dateKey: string;
    dayNumber: number;
    challengeId: string | null;
    startWord: string;
  } | null;
}

/**
 * Chữ cái bắt đầu bắt buộc suy từ một chuỗi từ (chữ cuối của từ cuối,
 * viết hoa) — '' khi chuỗi rỗng. CHỈ dùng làm fallback khi sự kiện
 * server không kèm trường 'requiredLetter' (server cũ); nguồn chính
 * luôn là trường server gửi (xem các handler sự kiện bên dưới).
 */
export function lastLetterOfChain(chain: string[]): string {
  if (chain.length === 0) return '';
  const lastWord = chain[chain.length - 1];
  if (!lastWord) return '';
  // Gập dấu phụ như server (getLastLetter): từ cuối "café" → chữ
  // yêu cầu "E", không phải "É" (vá 2026-11-16).
  return foldDiacritics(lastWord.charAt(lastWord.length - 1)).toUpperCase();
}

export interface MatchResult {
  userId: string;
  isBot: boolean;
  placement: number;
  wordsCount: number;
  rpBefore?: number;
  rpDelta?: number;
  rpAfter?: number;
  /** Delta danh nghĩa theo bảng trước khi kẹp sàn 0 (server cộng thêm
   *  ở 'match:end') — ResultsScreen dùng để phân biệt 0-do-sàn với
   *  0-theo-bảng (hạng 4 ván toàn bot). null khi server không gửi. */
  rpDeltaNominal?: number | null;
  /** Pha 3: số lần TỰ nối chữ hiếm của CHÍNH người này trong ván
   *  ranked (server cộng ở 'match:end' cho người thật của ván
   *  solo_rank; null cho bot / chế độ khác / server cũ). */
  rareConnections?: number | null;
  /** Pha 3: RP thưởng nối chữ hiếm của người này sau trần +6
   *  (+2 RP/lần) — ĐÃ nằm trong rpDelta/rpAfter; ResultsScreen tách
   *  ra thành dòng giải thích riêng. 0 khi ván không đủ điều kiện
   *  (chỉ 1 người thật) hoặc không nối hiếm lần nào; null như trên. */
  rareConnectionRpBonus?: number | null;
}

export interface ChatMessage {
  channel: 'global' | 'room';
  from: { id: string; displayName: string; avatar: string };
  message: string;
  ts: number;
}

// ─── Pha 1: ván Học từ mới THEO CẤP CEFR ────────────────────
// Chỉ áp cho ván vocab_practice có cấp (levelCap != null). Ván luật cũ
// (solo_rank / phòng riêng ở pha này) không có các trường dưới đây
// trong payload — handler luôn đọc kiểu cộng thêm, thiếu thì giữ
// mặc định trung tính.

export type CefrLevelCap = 'A1' | 'A2' | 'B1' | 'B2' | 'C1';

export const CEFR_LEVEL_CAPS: CefrLevelCap[] = ['A1', 'A2', 'B1', 'B2', 'C1'];

export function isCefrLevelCap(value: unknown): value is CefrLevelCap {
  return typeof value === 'string' && (CEFR_LEVEL_CAPS as string[]).includes(value);
}

/** Meta học của MỘT từ trong chuỗi, song song theo chỉ số với wordChain. */
export interface ChainWordMeta {
  word: string;
  /** Đoạn chuỗi (1-based) — chuỗi đứt thì đoạn mới bắt đầu. */
  segment: number;
  /** Cấp thật của từ; null khi chưa rõ (hạt giống/resync — tra nghĩa sẽ vá). */
  level: string | null;
  /** Nối được chữ thuộc nhóm nguy hiểm/mỏng mà không dùng gợi ý. */
  rareConnection: boolean;
  /** Từ được chơi qua phao đổi chữ. */
  viaLifeline: boolean;
  /** B-26 (Đợt B): người đã nộp từ này (id trong players); null = hạt giống/chưa rõ. */
  playerId?: string | null;
}

/**
 * Căn lại mảng meta theo chuỗi server vừa gửi: giữ meta đã biết ở
 * đúng chỉ số khi từ khớp; chỉ số cuối dùng meta của sự kiện (nếu
 * truyền vào); các chỉ số chưa từng thấy sự kiện 'word:accepted'
 * (từ hạt giống hệ thống gieo — chỉ lộ diện trong chain đầy đủ) nhận
 * placeholder trung tính. Trả mảng CÙNG độ dài với chain.
 */
export function alignChainMeta(
  prev: ChainWordMeta[],
  chain: string[],
  lastMeta?: Partial<Omit<ChainWordMeta, 'word'>>,
  fallbackSegment = 1,
): ChainWordMeta[] {
  return chain.map((word, i) => {
    if (i === chain.length - 1 && lastMeta) {
      return {
        word,
        segment: lastMeta.segment ?? prev[i]?.segment ?? fallbackSegment,
        level: lastMeta.level ?? prev[i]?.level ?? null,
        rareConnection: lastMeta.rareConnection ?? prev[i]?.rareConnection ?? false,
        viaLifeline: lastMeta.viaLifeline ?? prev[i]?.viaLifeline ?? false,
        playerId: lastMeta.playerId ?? prev[i]?.playerId ?? null,
      };
    }
    if (prev[i] && prev[i].word === word) return prev[i];
    return { word, segment: fallbackSegment, level: null, rareConnection: false, viaLifeline: false, playerId: null };
  });
}

/** Một ứng viên gợi ý ở ván có cấp: từ + nghĩa + phiên âm (§4.5 lớp 2). */
export interface GradedHintWord {
  word: string;
  meaningVi: string | null;
  phonetic: string | null;
}

/** Một dòng của playedWords trong 'match:end' của ván có cấp. */
export interface PlayedWordEntry {
  word: string;
  level: string | null;
  meaningVi: string | null;
  isNewForPlayer: boolean;
  viaLifeline: boolean;
  rareConnection: boolean;
  segment: number;
}

/** Thống kê học của ván có cấp (số của người chơi thật) ở 'match:end'. */
export interface GradedMatchStats {
  chainBreaks: number;
  lifelinesUsed: number;
  rareConnections: number;
  /**
   * Mục 4: số lần bot để lại chữ mỏng (≤10 từ nối tiếp) trong ván
   * có cấp — server cộng sẵn vào gradedStats. Payload cũ thiếu
   * field này → nơi hiển thị (ResultsScreen) xử lý bằng ?? 0.
   */
  botThinEndings: number;
}

/**
 * Một từ của CHÍNH người chơi bị chặn trong ván (cầu nối FSRS,
 * mục 3): thu thập từ sự kiện 'word:rejected' — sự kiện này chỉ
 * phát cho đúng người nộp nên đây luôn là dữ liệu của chính mình.
 * lemma chỉ có ở mã NOT_LEMMA (gợi ý dạng gốc từ server).
 */
export interface BlockedWordEntry {
  word: string;
  code: string;
  lemma?: string;
}

/**
 * Tập ôn của màn tổng kết (mục 3): từ bị chặn TRƯỚC (NOT_LEMMA →
 * lemma của nó; OUT_OF_LEVEL/NOT_IN_SYSTEM → chính từ đó) → rồi
 * playedWords có isNewForPlayer; khử trùng (thường hoá) giữ thứ
 * tự, trần 10. Hàm thuần để test độc lập với component.
 */
export function buildWordchainReviewWords(
  blocked: BlockedWordEntry[],
  played: PlayedWordEntry[]
): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  const push = (raw: string | undefined | null) => {
    if (out.length >= 10) return;
    if (typeof raw !== 'string') return;
    const w = raw.trim().toLowerCase();
    if (!w || seen.has(w)) return;
    seen.add(w);
    out.push(w);
  };
  for (const b of blocked) {
    push(b.code === 'NOT_LEMMA' && b.lemma ? b.lemma : b.word);
  }
  for (const p of played) {
    if (p.isNewForPlayer) push(p.word);
  }
  return out;
}

/** Một cấp trong GET /api/wordchain/pool-info (số luỹ tiến tới cấp đó). */
export interface PoolLevelInfo {
  level: string;
  lemmas: number;
  totalWithForms: number;
  removedX: number;
  playable: number;
}

export interface MatchHistoryItem {
  matchId: string;
  mode: string;
  startedAt: string;
  endedAt: string;
  placement: number;
  rpBefore: number | null;
  rpDelta: number | null;
  rpAfter: number | null;
  wordsCount: number;
}

export interface LeaderboardEntry {
  rank: number;
  id: string;
  displayName: string;
  avatar: string;
  rp: number;
  tier: string;
  rankName: string;
  wins: number;
}

// ─── Store Interface ────────────────────────────────────────

interface WordChainState {
  // Navigation
  screen: Screen;
  setScreen: (screen: Screen) => void;
  // Tab đích của màn Phòng riêng: hai lối vào KHÁC nhau mở hai tab
  // khác nhau — mục "Phòng riêng" trên thanh điều hướng mở tab Tạo
  // phòng, thẻ "Vào phòng bằng mã" ở sảnh mở tab Có mã phòng (đợt dọn
  // tồn đọng 2026-11-15; trước đây cả hai lối cùng mở một màn như nhau).
  customRoomTab: 'create' | 'join';
  setCustomRoomTab: (tab: 'create' | 'join') => void;

  // Socket
  socket: Socket | null;
  connected: boolean;
  connectSocket: () => void;
  disconnectSocket: () => void;
  /**
   * T-6: phiên game của tài khoản này đã bị một tab/phiên khác thay thế
   * (server phát 'session:replaced' cho socket cũ trước khi ngắt). Khi
   * cờ này bật: socket tại đây đã ngắt hẳn và KHÔNG tự reconnect tranh
   * lại; connectSocket cũng bị chặn để các đường refresh (về sảnh, nạp
   * lại hồ sơ) không vô tình cướp phiên. Người dùng giành lại phiên
   * một cách chủ động bằng reclaimSession (nút "Mở game tại tab này").
   */
  sessionReplaced: boolean;
  reclaimSession: () => void;

  // Socket error surface (P0-2): sự kiện 'error' {code, message} từ server
  // được hứng vào state này để hiển thị tại chỗ thay vì chỉ console.error.
  socketError: { code: string; message: string } | null;
  clearSocketError: () => void;

  // User
  user: UserProfile | null;
  setUser: (user: UserProfile) => void;
  loadUser: (opts?: { goToLobby?: boolean }) => Promise<boolean>;

  // Game state
  matchId: string | null;
  /** Snapshot thô gần nhất từ sự kiện 'match:state' (resync khi reconnect). */
  lastMatchState: MatchStateSnapshot | null;
  players: GamePlayer[];
  wordChain: string[];
  currentTurnUserId: string | null;
  turnDeadline: number;
  /**
   * Chữ cái bắt đầu bắt buộc của từ tiếp theo (viết hoa, '' khi chưa rõ).
   * NGUỒN DUY NHẤT cho mọi bề mặt hiển thị (ô chữ cái lớn, placeholder ô
   * nhập, lý do suy luận) — luôn lấy từ dữ liệu server: trường
   * 'requiredLetter' của 'turn:start'/'match:state', hoặc chuỗi đầy đủ
   * của 'word:accepted'. KHÔNG tự suy từ wordChain ở tầng component:
   * wordChain nhận qua 'match:start' luôn rỗng ở lượt đầu (sự kiện phát
   * trước khi server chèn từ mở đầu) nên suy ở component từng gây lỗi
   * placeholder `bắt đầu bằng ""`.
   */
  requiredLetter: string;
  /** Thời lượng thật của lượt hiện tại do server gửi kèm ('turn:start'/
   *  'match:state'); 0 = server cũ chưa gửi → FE map theo mode. */
  turnDurationMs: number;
  /** Lệch đồng hồ máy khách so với server (serverNow − Date.now() tại
   *  lúc nhận sự kiện lượt gần nhất) — GameTimer cộng vào giờ địa phương
   *  trước khi trừ deadline, tránh máy khách chậm giờ thổi phồng số giây
   *  hiển thị (từng thấy 96s cho lượt 10s). */
  serverClockOffsetMs: number;
  /** Đợt A: id lượt hiện tại từ 'turn:start' (server cộng thêm). Mọi
   *  lần nộp từ/phao phải gửi kèm turnId này để server phân biệt từ của
   *  lượt cũ đến muộn (STALE_TURN) với từ của lượt hiện tại. null khi
   *  server cũ chưa gửi / chưa bắt đầu lượt. */
  currentTurnId: number | null;
  /** Đợt A: đồng hồ lượt đang bị tạm dừng phía server (chỉ ván luyện
   *  bot vocab_practice, khi hộp thoại mở ở lượt của mình). Khi true,
   *  GameTimer hiển thị pausedRemainingMs đứng yên thay vì đếm theo
   *  deadline. */
  turnPaused: boolean;
  pausedRemainingMs: number | null;
  pauseTurn: () => void;
  resumeTurn: () => void;
  /** Đợt A: đã giải thích luật hết-giờ (mất mạng + chuyển lượt, luật
   *  mới 27/10) cho người chơi trong ván này chưa — chỉ hiện câu giải
   *  thích ở lần mất mạng vì timeout ĐẦU TIÊN của chính mình trong
   *  ván; reset ở match:start. */
  timeoutRuleExplained: boolean;
  /** Đợt A: từ gần nhất của CHÍNH mình được 'word:accepted' + turnId
   *  của lượt nộp từ đó — lớp chặn hậu kỳ cho banner hết giờ: một
   *  'life:lost' reason='timeout' mang đúng turnId này thì không hiện
   *  banner hết giờ (từ đã được nhận ở chính lượt đó). */
  lastAcceptedWord: string | null;
  lastAcceptedTurnId: number | null;
  myLives: number;
  gameMode: string | null;
  hintsUsed: number;
  hintWords: string[];

  // ── Pha 1: trạng thái ván THEO CẤP (chỉ có nghĩa khi levelCap != null)
  /** Cấp phòng của ván hiện tại; null = ván luật cũ. */
  levelCap: CefrLevelCap | null;
  /** Cấp người chơi đã chọn ở sảnh cho Học từ mới (nhớ theo tài khoản). */
  selectedVocabLevel: CefrLevelCap;
  setVocabLevel: (level: CefrLevelCap) => void;
  /** Pha 3: bracket cấp người chơi đã chọn ở sảnh cho Đấu hạng (nhớ
   *  theo tài khoản); ghép ván chỉ diễn ra trong bracket này. */
  selectedRankLevel: CefrLevelCap;
  setRankLevel: (level: CefrLevelCap) => void;
  /** Chế độ vào ván theo cấp gần nhất (cho nút "Thử lại" của thông
   *  báo POOL_NOT_READY thử lại ĐÚNG chế độ vừa bị từ chối). */
  lastGradedJoinMode: 'solo_rank' | 'vocab_practice' | null;
  retryLastGradedJoin: () => void;
  /** Số từ theo cấp từ GET /pool-info cho chip ở sảnh; null = chưa nạp/nạp lỗi (ẩn số, vẫn chọn được). */
  poolInfo: { ready: boolean; levels: PoolLevelInfo[] } | null;
  loadPoolInfo: () => Promise<void>;
  /** Đoạn chuỗi hiện tại (1-based) và tổng số lần đứt chuỗi trong ván. */
  currentSegment: number;
  chainBreaks: number;
  /** Meta học song song với wordChain (cùng chỉ số). */
  chainMeta: ChainWordMeta[];
  /** Vá nhãn cấp cho một từ trong chuỗi sau khi tra nghĩa thành công. */
  patchChainWordLevel: (word: string, level: string | null) => void;
  /** Số từ nối tiếp CHƯA DÙNG của chữ yêu cầu trong pool cấp phòng (turn:start / hint:reveal); null = chưa rõ / ván luật cũ. */
  continuationCount: number | null;
  /** Số lần nộp bị chặn (NOT_IN_SYSTEM / OUT_OF_LEVEL / NOT_LEMMA) trong lượt hiện tại — client đếm, reset mỗi turn:start. Trần server: 3/lượt. */
  blockedAttemptsThisTurn: number;
  /** Bài học kèm theo lần từ chối gần nhất: cấp thật của từ, nghĩa Việt, có qua phao không. */
  rejectedMeta: { wordLevel: string | null; meaningVi: string | null; viaLifeline: boolean } | null;
  /** Gợi ý giàu (ván có cấp): ứng viên kèm nghĩa; hintLearning = khung "Gợi ý học từ" (chữ mỏng). */
  hintEntries: GradedHintWord[] | null;
  hintLearning: boolean;
  /** Phao đổi chữ: đang bật cho lần nộp tiếp theo hay không + từ đang chờ phán quyết qua phao + số phao ĐÃ dùng thành công. */
  lifelineArmed: boolean;
  setLifelineArmed: (armed: boolean) => void;
  pendingLifelineWord: string | null;
  lifelinesUsed: number;
  submitWordLifeline: (word: string) => void;
  /** Thông báo đứt chuỗi gần nhất (banner trong ván); null = không hiện. */
  chainBrokenNotice: { letter: string; segment: number; seedWord: string } | null;
  clearChainBrokenNotice: () => void;
  /** Kết ván có cấp: toàn bộ từ đã chơi kèm meta + thống kê học. */
  playedWords: PlayedWordEntry[];
  gradedStats: GradedMatchStats | null;
  /**
   * Từ bị chặn của CHÍNH người chơi trong ván hiện tại (mục 3):
   * chỉ 3 mã luật từ (NOT_IN_SYSTEM / OUT_OF_LEVEL / NOT_LEMMA),
   * khử trùng theo word, trần 20. Reset cùng vòng đời playedWords
   * (match:start / về sảnh) nhưng KHÔNG reset ở 'match:end' — màn
   * tổng kết dùng nó để dựng tập ôn FSRS.
   */
  myBlockedWords: BlockedWordEntry[];

  // Nộp từ: từ đang chờ server phán quyết và từ vừa bị từ chối.
  // Đợt 2: server phát 'word:rejected' { code, message } riêng cho người
  // nộp (handler word:submit dùng kết quả thật của submitWord) — đó là
  // nguồn lý do CHÍNH. Cơ chế suy luận Đợt 1 (life:lost của chính mình
  // trong lúc còn pendingWord) chỉ còn là fallback khi sự kiện thật
  // không tới; khi fallback chạy, rejectionReason giữ null để GameScreen
  // tự suy lý do như trước.
  pendingWord: string | null;
  rejectedWord: string | null;
  rejectedCode: string | null;
  rejectionReason: string | null;
  clearRejectedWord: () => void;

  // Hiện diện trong trận (P1-11): trạng thái rời/mất kết nối của từng
  // người chơi từ sự kiện 'player:left' { reason: 'leave' | 'disconnect' };
  // 'player:rejoined' và hoạt động trong trận (tới lượt/nộp từ) sẽ gỡ.
  presenceByPlayer: Record<string, 'left' | 'disconnected'>;
  // Trạng thái "đang bận" (away) thuần hiển thị của từng người chơi, từ
  // sự kiện 'player:away'; server là nguồn sự thật; không liên quan luật chơi.
  awayByPlayer: Record<string, boolean>;
  // Báo trạng thái bận của chính mình lên server qua sự kiện 'player:away'.
  setMyAway: (away: boolean) => void;
  // Feed sự kiện trong trận (P1-11): dòng text sự kiện gần nhất, hiện
  // ngay trên ô nhập ở GameScreen với aria-live="polite".
  eventFeed: string | null;
  /** Đợt A: loại của dòng eventFeed hiện tại — 'timeout' khi đó là
   *  thông báo hết giờ/mất mạng vì timeout. Vòng đời banner hết giờ:
   *  bị xoá khi 'turn:start' của lượt MỚI tới hoặc khi từ của chính
   *  mình được 'word:accepted' sau đó; các feed khác không bị xoá
   *  theo hai đường này. */
  eventFeedKind: 'timeout' | 'life_lost' | 'other' | null;

  // Results
  results: MatchResult[];
  resultWordChain: string[];

  // Chat
  globalMessages: ChatMessage[];
  roomMessages: ChatMessage[];
  // Trả true khi tin đã được emit thật; false khi chưa kết nối (tin
  // KHÔNG được gửi, socketError đã được đặt — H-6) để nơi gọi giữ lại
  // nội dung ô nhập thay vì xoá như đã gửi thành công.
  sendChat: (channel: 'global' | 'room', message: string, roomCode?: string, matchId?: string) => boolean;

  // Custom room
  roomCode: string | null;
  roomPlayers: GamePlayer[];
  isHost: boolean;
  // P1-14: id chủ phòng THẬT từ server (room:state/room:created) — huy
  // hiệu "Chủ phòng" bám theo giá trị này thay vì vị trí trong danh sách.
  roomHostId: string | null;
  // Pha 2: trần cấp chủ phòng CHỌN ở form tạo phòng (nhớ theo tài
  // khoản); null = "Không giới hạn" — phòng luật cũ.
  selectedRoomLevel: CefrLevelCap | null;
  setRoomLevel: (level: CefrLevelCap | null) => void;
  // Mục 2: nhịp chủ phòng CHỌN ở form tạo phòng riêng (nhớ theo tài
  // khoản như selectedRoomLevel); mặc định 'standard' 15s.
  selectedRoomPace: TurnPace;
  setRoomPace: (pace: TurnPace) => void;
  // Mục 2: nhịp CỦA PHÒNG đang ở (server gửi qua room:state /
  // room:created, trường turnPace); payload thiếu/sai → 'standard'.
  roomTurnPace: TurnPace;
  // Phòng theo chủ đề: key chủ đề chủ phòng CHỌN ở form tạo phòng
  // (nhớ theo tài khoản như selectedRoomLevel); null = "Không" —
  // phòng không giới hạn chủ đề. Giá trị luôn thuộc danh sách tĩnh
  // 14 lựa chọn (topicRooms.ts) hoặc null.
  selectedRoomTopic: string | null;
  setSelectedRoomTopic: (topic: string | null) => void;
  // Key chủ đề CỦA PHÒNG đang ở (server gửi qua room:created /
  // room:state, trường topicKey; 'match:start'/'match:state' của ván
  // phòng riêng cũng mang); payload thiếu/sai → null.
  roomTopicKey: string | null;
  // Mục 4: công tắc "Bot săn chữ khó" ở form tạo phòng — mặc định tắt,
  // KHÔNG nhớ theo tài khoản (chỉ sống trong phiên giao diện).
  roomBotHunter: boolean;
  setRoomBotHunter: (enabled: boolean) => void;
  // Pha 2: trần cấp CỦA PHÒNG đang ở (server gửi qua room:created /
  // room:state); null = phòng luật cũ. Phòng chờ hiển thị theo đây.
  roomLevelCap: CefrLevelCap | null;
  // Đợt B (B-12): thông báo chuyển chủ phòng cho những người CÒN LẠI —
  // server phát 'room:host_transferred' khi chủ phòng rời phòng chờ.
  // Tên được chốt ngay lúc nhận sự kiện (người rời có thể đã bị gỡ
  // khỏi roomPlayers bởi 'room:state' đi kèm) để phòng chờ hiện được
  // câu "X đã rời — Y là chủ phòng mới".
  roomHostTransferNotice: { previousHostName: string; newHostName: string } | null;
  clearRoomHostTransferNotice: () => void;

  // Leaderboard
  leaderboard: LeaderboardEntry[];
  // P2-14: lỗi tải bảng xếp hạng phải tới được người dùng — trước đây
  // loadLeaderboard nuốt lỗi im lặng (chỉ console.error / return sớm)
  // nên sảnh và hồ sơ chỉ hiện "Chưa có dữ liệu" giả.
  leaderboardError: string | null;
  myRank: { rank: number; rp: number } | null;
  loadLeaderboard: () => Promise<void>;

  // ── Đợt 3: League tuần (Mục 10) ───────────────────────────
  /** League TUẦN HIỆN TẠI từ GET /leaderboard/week?week=current
   *  (sảnh dùng cho thẻ "League tuần"); null = chưa nạp / nạp lỗi. */
  weeklyLeague: WeeklyLeagueResponse | null;
  /** Lỗi tải league tuần — hiện thành trạng thái + nút thử lại ở
   *  sảnh như leaderboardError (P2-14), không nuốt im lặng. */
  weeklyLeagueError: string | null;
  loadWeeklyLeague: () => Promise<void>;

  // Match history  
  matchHistory: MatchHistoryItem[];

  // ── Đợt 2: Daily Chain + thách đấu bất đồng bộ ────────────
  /** Cấp người chơi đã chọn RIÊNG cho thẻ Daily ở sảnh (nhớ theo
   *  tài khoản như selectedVocabLevel). */
  selectedDailyLevel: CefrLevelCap;
  setDailyLevel: (level: CefrLevelCap) => void;
  /** Tổng quan Daily hôm nay từ GET /daily/today (sảnh + đối chiếu
   *  kỷ lục ở màn kết quả); null = chưa nạp / nạp lỗi. */
  dailyInfo: DailyTodayResponse | null;
  loadDailyToday: () => Promise<void>;
  /** Ngữ cảnh Daily của ván ĐANG CHƠI / vừa kết thúc, từ khối
   *  `daily` của 'match:start'; null ở mọi mode khác. ResultsScreen
   *  dùng nó cho khối Daily + thẻ chia sẻ + nút Thách bạn. */
  activeDaily: ActiveDailyInfo | null;
  /** Mốc bắt đầu ván (Date.now() phía client tại 'match:start') và
   *  thời lượng ván vừa kết thúc — 'match:end' không mang thời
   *  lượng nên màn kết quả Daily tính từ hai mốc này (xấp xỉ theo
   *  đồng hồ client, chỉ để hiển thị). */
  matchStartedAt: number | null;
  resultDurationMs: number | null;
  /** Id thử thách từ route /word-chain/challenge/:id đang chờ xử
   *  lý (WordChainPage nhận từ useParams, nạp xong hồ sơ thì mở
   *  màn 'challenge'). */
  pendingChallengeId: string | null;
  setPendingChallengeId: (id: string | null) => void;
  /** Chi tiết thử thách từ GET /challenges/:id; null = chưa nạp. */
  challenge: ChallengeDetail | null;
  /** Lỗi nạp thử thách gần nhất (message từ server) để
   *  ChallengeScreen hiện trạng thái lỗi thay vì quay vòng. */
  challengeError: string | null;
  loadChallenge: (id: string) => Promise<ChallengeDetail | null>;
  /** Bắt đầu ván Daily hôm nay: phát 'daily:start' { levelCap }. */
  startDaily: (level?: CefrLevelCap) => void;
  /** Nhận thách đấu: phát 'challenge:start' { challengeId } — cấp
   *  và seed lấy từ thử thách phía server, client không gửi cấp. */
  startChallenge: (challengeId: string) => void;

  // Actions
  joinSoloQueue: () => void;
  leaveQueue: () => void;
  joinVocabPractice: () => void;
  createCustomRoom: () => void;
  joinCustomRoom: (code: string) => void;
  leaveCustomRoom: () => void;
  startCustomRoom: () => void;
  submitWord: (word: string) => void;
  requestHint: () => void;
  // P2-13: rời ván giữa chừng (nút "Bỏ ván" / người đã bị loại về sảnh
  // sớm) — xem phần triển khai để biết phần nào server hỗ trợ thật.
  leaveMatch: () => void;
  returnToLobby: () => void;

  // Internal
  _setupSocketListeners: () => void;
  _fetchMyProfile: (goToLobby?: boolean) => Promise<'ok' | 'not_found' | 'error'>;
  _applyProfile: (data: any, opts: { goToLobby: boolean; manageSocket: boolean }) => void;
  _loadAccountUser: (account: Account, opts?: { goToLobby?: boolean }) => Promise<boolean>;
}

// ─── API Helpers ────────────────────────────────────────────

const API_BASE = '/api/wordchain';

// P0-3: ân hạn hiển thị mất kết nối. Socket.IO tự reconnect rất nhanh khi
// mạng nháy (<1s); chỉ khi ngắt quá ngưỡng này mới hạ `connected` xuống
// false để sảnh đổi nhãn "Đang kết nối lại…" và khoá thẻ chế độ — tránh
// hiện tượng chớp "Mất kết nối" đã lộ ở buổi demo 2026-10-23.
const DISCONNECT_GRACE_MS = 2500;
let disconnectGraceTimer: ReturnType<typeof setTimeout> | null = null;

function cancelDisconnectGrace() {
  if (disconnectGraceTimer) {
    clearTimeout(disconnectGraceTimer);
    disconnectGraceTimer = null;
  }
}

// ─── Hồ sơ game gắn tài khoản ───────────────────────────────
// Chính sách mức chặt: Word Chain chỉ dành cho tài khoản. Hồ sơ game là
// hồ sơ LIÊN KẾT với tài khoản — server tự resolve qua cookie auth_token
// và đối chiếu token version; không còn danh tính khách.
// P1-17: việc nạp hồ sơ nay đi qua GET /users/me THUẦN ĐỌC (không ghi),
// nên cơ chế cache id hồ sơ trong localStorage của bản cũ (vốn tồn tại
// chỉ để tránh POST /users ghi đè tên/avatar đã sửa trong game) đã bỏ —
// hai khoá dưới đây chỉ còn để DỌN các giá trị cũ còn sót trên trình
// duyệt của người dùng.
const LEGACY_ACCOUNT_PROFILE_ID_KEY = 'app:accountProfileId';
const LEGACY_ACCOUNT_PROFILE_FOR_KEY = 'app:accountProfileFor';

// ─── Pha 1: cấp Học từ mới nhớ theo tài khoản ───────────────
// Khoá chứa id hồ sơ game (mỗi tài khoản một lựa chọn riêng); thiếu
// hoặc sai giá trị → mặc định A2 theo §4.1 kèm dòng hướng dẫn ở sảnh.
const VOCAB_LEVEL_STORAGE_PREFIX = 'wc:vocabLevel:';

export function vocabLevelStorageKey(profileId: string | null | undefined): string {
  return `${VOCAB_LEVEL_STORAGE_PREFIX}${profileId ?? 'anon'}`;
}

function readStoredVocabLevel(profileId: string | null | undefined): CefrLevelCap {
  try {
    const raw = localStorage.getItem(vocabLevelStorageKey(profileId));
    return isCefrLevelCap(raw) ? raw : 'A2';
  } catch {
    return 'A2';
  }
}

function writeStoredVocabLevel(profileId: string | null | undefined, level: CefrLevelCap): void {
  try {
    localStorage.setItem(vocabLevelStorageKey(profileId), level);
  } catch {
    // localStorage không khả dụng (chế độ riêng tư…) — lựa chọn chỉ
    // sống trong phiên, không chặn chơi.
  }
}

// ─── Pha 2: trần cấp PHÒNG RIÊNG nhớ theo tài khoản ─────────
// Cùng mẫu khoá với cấp Học từ mới. Giá trị lưu: một cấp A1..C1 hoặc
// 'none' (Không giới hạn — phòng luật cũ). Chưa từng chọn → null
// (Không giới hạn), để hành vi tạo phòng của người dùng cũ không đổi.
const ROOM_LEVEL_STORAGE_PREFIX = 'wc:roomLevel:';

export function roomLevelStorageKey(profileId: string | null | undefined): string {
  return `${ROOM_LEVEL_STORAGE_PREFIX}${profileId ?? 'anon'}`;
}

function readStoredRoomLevel(profileId: string | null | undefined): CefrLevelCap | null {
  try {
    const raw = localStorage.getItem(roomLevelStorageKey(profileId));
    return isCefrLevelCap(raw) ? raw : null;
  } catch {
    return null;
  }
}

function writeStoredRoomLevel(profileId: string | null | undefined, level: CefrLevelCap | null): void {
  try {
    localStorage.setItem(roomLevelStorageKey(profileId), level ?? 'none');
  } catch {
    // Như trên: mất localStorage không chặn tạo phòng.
  }
}

// ─── Mục 2: nhịp PHÒNG RIÊNG nhớ theo tài khoản ────────────
// Cùng mẫu khoá với trần cấp phòng riêng. Chưa từng chọn / giá trị rác
// → 'standard' (15s) — mặc định có chủ đích của đợt này (nhịp phòng
// riêng cũ 10s nay là lựa chọn 'fast').
const ROOM_PACE_STORAGE_PREFIX = 'wc:roomPace:';

export function roomPaceStorageKey(profileId: string | null | undefined): string {
  return `${ROOM_PACE_STORAGE_PREFIX}${profileId ?? 'anon'}`;
}

function readStoredRoomPace(profileId: string | null | undefined): TurnPace {
  try {
    const raw = localStorage.getItem(roomPaceStorageKey(profileId));
    return isTurnPace(raw) ? raw : 'standard';
  } catch {
    return 'standard';
  }
}

function writeStoredRoomPace(profileId: string | null | undefined, pace: TurnPace): void {
  try {
    localStorage.setItem(roomPaceStorageKey(profileId), pace);
  } catch {
    // Như trên: mất localStorage không chặn tạo phòng.
  }
}

// ─── Phòng theo chủ đề: lựa chọn CHỦ ĐỀ PHÒNG RIÊNG nhớ theo tài khoản ───
// Cùng mẫu khoá với trần cấp / nhịp phòng riêng. Giá trị lưu: một key
// thuộc danh sách tĩnh 14 lựa chọn (topicRooms.ts) hoặc 'none'
// (Không — không giới hạn chủ đề). Chưa từng chọn / giá trị rác →
// null (Không), để hành vi tạo phòng của người dùng cũ không đổi.
const ROOM_TOPIC_STORAGE_PREFIX = 'wc:roomTopic:';

export function roomTopicStorageKey(profileId: string | null | undefined): string {
  return `${ROOM_TOPIC_STORAGE_PREFIX}${profileId ?? 'anon'}`;
}

function readStoredRoomTopic(profileId: string | null | undefined): string | null {
  try {
    const raw = localStorage.getItem(roomTopicStorageKey(profileId));
    return isRoomTopicKey(raw) ? raw : null;
  } catch {
    return null;
  }
}

function writeStoredRoomTopic(profileId: string | null | undefined, topic: string | null): void {
  try {
    localStorage.setItem(roomTopicStorageKey(profileId), topic ?? 'none');
  } catch {
    // Như trên: mất localStorage không chặn tạo phòng.
  }
}

// ─── Pha 3: bracket ĐẤU HẠNG nhớ theo tài khoản ────────────
// Cùng mẫu khoá với cấp Học từ mới; chưa từng chọn → A2 (cấp mặc
// định cho người mới, chốt #7; hàng chọn cấp ở thẻ Đấu hạng, §4.1).
const RANK_LEVEL_STORAGE_PREFIX = 'wc:rankLevel:';

export function rankLevelStorageKey(profileId: string | null | undefined): string {
  return `${RANK_LEVEL_STORAGE_PREFIX}${profileId ?? 'anon'}`;
}

function readStoredRankLevel(profileId: string | null | undefined): CefrLevelCap {
  try {
    const raw = localStorage.getItem(rankLevelStorageKey(profileId));
    return isCefrLevelCap(raw) ? raw : 'A2';
  } catch {
    return 'A2';
  }
}

function writeStoredRankLevel(profileId: string | null | undefined, level: CefrLevelCap): void {
  try {
    localStorage.setItem(rankLevelStorageKey(profileId), level);
  } catch {
    // Như trên: mất localStorage không chặn vào hàng đợi.
  }
}

// ─── Đợt 2: cấp DAILY CHAIN nhớ theo tài khoản ─────────────
// Cùng mẫu khoá với cấp Học từ mới; chưa từng chọn → A2. Cấp Daily
// là lựa chọn RIÊNG của thẻ Daily ở sảnh (selectedDailyLevel),
// không dùng chung với cấp Học từ mới / bracket Đấu hạng.
const DAILY_LEVEL_STORAGE_PREFIX = 'wc:dailyLevel:';

export function dailyLevelStorageKey(profileId: string | null | undefined): string {
  return `${DAILY_LEVEL_STORAGE_PREFIX}${profileId ?? 'anon'}`;
}

function readStoredDailyLevel(profileId: string | null | undefined): CefrLevelCap {
  try {
    const raw = localStorage.getItem(dailyLevelStorageKey(profileId));
    return isCefrLevelCap(raw) ? raw : 'A2';
  } catch {
    return 'A2';
  }
}

function writeStoredDailyLevel(profileId: string | null | undefined, level: CefrLevelCap): void {
  try {
    localStorage.setItem(dailyLevelStorageKey(profileId), level);
  } catch {
    // Như trên: mất localStorage không chặn chơi Daily.
  }
}

// Khoá lượt đã tự động xin gợi ý học (matchId + deadline của lượt):
// mỗi lượt chữ mỏng chỉ tự xin ĐÚNG một lần, tránh xin lặp khi handler
// chạy lại (resync) trong cùng một lượt. Module-level vì không cần
// reactive — GameScreen chỉ đọc kết quả qua hintEntries.
let lastAutoHintTurnKey: string | null = null;

/** Trần lần nộp bị chặn trong một lượt phía server (game.ts). */
export const MAX_BLOCKED_ATTEMPTS_PER_TURN = 3;

async function apiGet(path: string) {
  return fetch(`${API_BASE}${path}`, { credentials: 'include' });
}

// ─── Store ──────────────────────────────────────────────────

export const useWordChainStore = create<WordChainState>((set, get) => ({
  // Navigation
  screen: 'login',
  setScreen: (screen) => set({ screen }),
  customRoomTab: 'create',
  setCustomRoomTab: (customRoomTab) => set({ customRoomTab }),

  // Socket
  socket: null,
  connected: false,
  sessionReplaced: false,
  reclaimSession: () => {
    // Giành lại phiên game về tab này một cách CHỦ ĐỘNG: xoá cờ bị thay
    // thế, ngắt socket tàn dư (nếu còn) rồi nối mới — register của
    // socket mới sẽ thay thế phiên ở tab bên kia theo đúng cơ chế
    // "socket mới nhất thắng" phía server.
    set({ sessionReplaced: false });
    get().disconnectSocket();
    get().connectSocket();
  },
  socketError: null,
  clearSocketError: () => set({ socketError: null }),

  connectSocket: () => {
    // T-6: phiên tại đây đã bị tab khác thay thế — không tự nối lại
    // (mọi đường gọi connectSocket gián tiếp đều phải tôn trọng), chỉ
    // reclaimSession chủ động mới mở lại được.
    if (get().sessionReplaced) return;

    const existing = get().socket;
    if (existing?.connected) return;

    // Ưu tiên VITE_GAME_SERVER_URL nếu được cấu hình; nếu không, kết nối
    // cùng origin để Vite proxy /socket.io -> http://localhost:3001
    // (game Word Chain chạy ngay trong server chính, xem vite.config.ts)
    // — tránh hardcode localhost khi deploy.
    const gameServerUrl = import.meta.env.VITE_GAME_SERVER_URL as string | undefined;
    const socketOptions = {
      // Thứ tự transport: polling TRƯỚC, websocket SAU. Khi FE chạy
      // trên miền Vercel, socket nối cùng origin và đi qua rewrite
      // /socket.io về backend Render — bắt tay bằng HTTP polling qua
      // được mọi lớp rewrite/proxy (đã kiểm chứng trên live), kết nối
      // thiết lập ngay; còn nâng cấp websocket trực tiếp qua rewrite
      // không đáng tin, một lần nâng cấp bị treo có thể làm kết nối
      // kẹt rất lâu mới lùi về polling (sảnh từng kẹt "Đang kết nối…"
      // hàng phút trên live). Socket.IO tự nâng cấp lên websocket sau
      // khi đã nối được bằng polling, nên không mất lợi ích của
      // websocket ở các môi trường nối thẳng (vd VITE_GAME_SERVER_URL).
      transports: ['polling', 'websocket'] as ('websocket' | 'polling')[],
      autoConnect: true,
      // Game-server xác thực ngay trong handshake bằng cookie auth_token
      // (withCredentials: true) và đối chiếu token version — token khách
      // bị từ chối. auth để trống có chủ đích: KHÔNG gửi kèm token nào
      // trong handshake, để server chỉ dùng cookie của tài khoản.
      withCredentials: true,
      auth: (cb: (data: object) => void) => {
        cb({});
      },
    };
    const socket = gameServerUrl ? io(gameServerUrl, socketOptions) : io(socketOptions);

    socket.on('connect', () => {
      // Nối lại trong ân hạn (hoặc lần đầu): huỷ đếm ngược hạ trạng thái,
      // giao diện không hề chớp "mất kết nối" (P0-3).
      cancelDisconnectGrace();
      set({ connected: true });
      const user = get().user;
      if (user) {
        // Danh tính được server lấy từ cookie phiên tài khoản mang theo
        // handshake, userId trong payload chỉ còn tính tham khảo — server
        // bỏ qua và dùng hồ sơ liên kết với tài khoản. Sau register, nếu
        // đang reconnect giữa trận, server trả thêm 'match:state'.
        socket.emit('user:register', {
          userId: user.id,
          displayName: user.displayName,
          avatar: user.avatar,
        });
      }
    });

    socket.on('disconnect', () => {
      // P0-3: chưa hạ `connected` ngay — cho Socket.IO 2,5s tự reconnect.
      // Quá ngưỡng mà vẫn chưa nối lại mới set false (sảnh hiện
      // "Đang kết nối lại…" và khoá các thẻ chế độ).
      if (disconnectGraceTimer) return;
      disconnectGraceTimer = setTimeout(() => {
        disconnectGraceTimer = null;
        set({ connected: false });
      }, DISCONNECT_GRACE_MS);
    });

    set({ socket });
    get()._setupSocketListeners();
  },

  disconnectSocket: () => {
    cancelDisconnectGrace();
    const socket = get().socket;
    if (socket) {
      socket.disconnect();
      set({ socket: null, connected: false });
    }
  },

  // User
  user: null,
  setUser: (user) => set({ user }),

  loadUser: async (opts) => {
    // Chính sách mức chặt: không có tài khoản thì không có hồ sơ game —
    // trả false ngay, không fetch, không nối socket. Route /word-chain
    // nằm sau guard nên màn hình dự phòng chỉ còn là lớp an toàn cuối.
    // opts.goToLobby=false dành cho caller chỉ muốn LÀM MỚI dữ liệu hồ
    // sơ tại chỗ (ProfileScreen khi mount): _applyProfile mặc định chốt
    // screen='lobby' sau khi nạp — caller đang ở màn khác mà không tắt
    // cờ này sẽ bị kéo về lobby ngay khi fetch xong.
    const account = useAuthStore.getState().account;
    if (!account) return false;
    return get()._loadAccountUser(account, opts);
  },

  _applyProfile: (data, opts) => {
    const user: UserProfile = {
      id: data.id,
      displayName: data.displayName,
      avatar: data.avatar,
      rp: data.rp,
      tier: data.tier,
      level: data.level,
      rankName: data.rankName,
      progress: data.progress,
      wins: data.wins,
      bestStreak: data.bestStreak,
      totalWords: data.totalWords,
    };

    const previousId = get().user?.id;
    set({
      user,
      matchHistory: data.matchHistory || [],
      // Pha 1: cấp Học từ mới đã chọn của ĐÚNG tài khoản/hồ sơ này
      // (lần đầu → A2 theo §4.1).
      selectedVocabLevel: readStoredVocabLevel(user.id),
      // Pha 2: trần cấp phòng riêng đã chọn của hồ sơ này (chưa từng
      // chọn → null = Không giới hạn).
      selectedRoomLevel: readStoredRoomLevel(user.id),
      // Mục 2: nhịp phòng riêng đã chọn của hồ sơ này (chưa từng chọn
      // → 'standard' 15s).
      selectedRoomPace: readStoredRoomPace(user.id),
      // Phòng theo chủ đề: chủ đề phòng riêng đã chọn của hồ sơ này
      // (chưa từng chọn / giá trị rác → null = Không).
      selectedRoomTopic: readStoredRoomTopic(user.id),
      // Pha 3: bracket đấu hạng đã chọn của hồ sơ này (lần đầu → A2).
      selectedRankLevel: readStoredRankLevel(user.id),
      // Đợt 2: cấp Daily đã chọn của hồ sơ này (lần đầu → A2).
      selectedDailyLevel: readStoredDailyLevel(user.id),
      ...(opts.goToLobby ? { screen: 'lobby' as Screen } : {}),
    });

    if (!opts.manageSocket) return;

    // T-6: đổi sang hồ sơ KHÁC (đăng nhập tài khoản khác ngay tại tab
    // này) là thay đổi chủ sở hữu chủ động — cờ "bị tab khác thay thế"
    // của hồ sơ cũ không được chặn phiên của hồ sơ mới.
    if (previousId && previousId !== user.id) {
      set({ sessionReplaced: false });
    }

    // Vừa đổi tài khoản: socket hiện tại đang đăng ký theo hồ sơ cũ —
    // ngắt để connectSocket tạo phiên mới và user:register chạy lại
    // với hồ sơ vừa nạp.
    if (previousId && previousId !== user.id && get().socket) {
      get().disconnectSocket();
    }

    // Connect socket after user loaded
    get().connectSocket();
  },

  _fetchMyProfile: async (goToLobby = true) => {
    // GET /users/me — resolve thuần đọc từ phiên (P1-17). Phân biệt ba
    // kết cục: có hồ sơ ('ok'), chưa có hồ sơ liên kết ('not_found' —
    // caller sẽ tạo qua POST rồi đọc lại), còn lại là lỗi ('error').
    try {
      const res = await apiGet('/users/me');
      if (res.status === 404) return 'not_found';
      if (!res.ok) return 'error';

      const data = await res.json();
      get()._applyProfile(data, { goToLobby, manageSocket: true });
      return 'ok';
    } catch {
      return 'error';
    }
  },

  _loadAccountUser: async (account, opts) => {
    // Dọn khoá cache hồ sơ của cơ chế cũ còn sót trong localStorage.
    localStorage.removeItem(LEGACY_ACCOUNT_PROFILE_ID_KEY);
    localStorage.removeItem(LEGACY_ACCOUNT_PROFILE_FOR_KEY);

    const first = await get()._fetchMyProfile(opts?.goToLobby);
    if (first === 'ok') return true;
    if (first === 'error') return false;

    // 'not_found': tài khoản chưa có hồ sơ game liên kết (tài khoản tạo
    // trước khi register tự tạo profile, hoặc profile liên kết đã bị
    // xoá) → tạo qua POST /users bằng tên/avatar HIỆN TẠI của tài khoản
    // rồi đọc lại bằng GET /users/me. POST tuyệt đối không gửi tên
    // "Khách_xxxx" hay dữ liệu khách lên.
    try {
      const res = await fetch(`${API_BASE}/users`, {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          displayName: account.displayName,
          avatar: account.avatar || DEFAULT_AVATAR,
        }),
      });
      if (!res.ok) return false;
      const data = await res.json();
      // Hồ sơ resolve từ tài khoản luôn trả token = null (WC-17). Nếu
      // server trả guest token thì cookie không được nhận diện là phiên
      // tài khoản (hết hạn / tài khoản chưa có hồ sơ liên kết) — không
      // nhận id đó làm hồ sơ tài khoản.
      if (!data?.id || data.token) return false;
      return (await get()._fetchMyProfile(opts?.goToLobby)) === 'ok';
    } catch {
      return false;
    }
  },

  // Game state
  matchId: null,
  lastMatchState: null,
  players: [],
  wordChain: [],
  currentTurnUserId: null,
  turnDeadline: 0,
  requiredLetter: '',
  turnDurationMs: 0,
  serverClockOffsetMs: 0,
  currentTurnId: null,
  turnPaused: false,
  pausedRemainingMs: null,
  pauseTurn: () => {
    // Đợt A: tạm dừng đồng hồ CHỈ ở ván luyện bot (vocab_practice)
    // và CHỈ khi đang là lượt của mình — các mode nhiều người server
    // bỏ qua, client cũng không emit để khỏi tạo kỳ vọng sai.
    const { socket, matchId, gameMode, user, currentTurnUserId } = get();
    if (!socket || !matchId) return;
    if (gameMode !== 'vocab_practice') return;
    if (!user || currentTurnUserId !== user.id) return;
    socket.emit('turn:pause', { matchId });
  },
  resumeTurn: () => {
    const { socket, matchId, gameMode } = get();
    if (!socket || !matchId) return;
    if (gameMode !== 'vocab_practice') return;
    socket.emit('turn:resume', { matchId });
  },
  setMyAway: (away) => {
    // KHÔNG khử trùng lặp phía client — sau reconnect server đã xoá cờ
    // của mình lúc disconnect nên client phải được báo lại cùng một giá
    // trị; server tự bỏ qua khi không đổi.
    const { socket, matchId } = get();
    if (!socket || !matchId) return;
    socket.emit('player:away', { matchId, away });
  },
  timeoutRuleExplained: false,
  lastAcceptedWord: null,
  lastAcceptedTurnId: null,
  myLives: 3,
  gameMode: null,
  hintsUsed: 0,
  hintWords: [],

  // Pha 1: trạng thái ván theo cấp — giá trị trung tính ban đầu.
  levelCap: null,
  selectedVocabLevel: 'A2',
  setVocabLevel: (level) => {
    set({ selectedVocabLevel: level });
    writeStoredVocabLevel(get().user?.id, level);
  },
  selectedRankLevel: 'A2',
  setRankLevel: (level) => {
    set({ selectedRankLevel: level });
    writeStoredRankLevel(get().user?.id, level);
  },
  // Đợt 2: Daily Chain + thách đấu — trạng thái trung tính ban đầu.
  selectedDailyLevel: 'A2',
  setDailyLevel: (level) => {
    set({ selectedDailyLevel: level });
    writeStoredDailyLevel(get().user?.id, level);
  },
  dailyInfo: null,
  loadDailyToday: async () => {
    try {
      const data = await getDailyToday();
      set({ dailyInfo: data });
    } catch {
      // Nạp tổng quan Daily lỗi không chặn sảnh — thẻ Daily giữ
      // trạng thái chưa có dữ liệu, người chơi vẫn bấm Chơi được
      // (đường socket không phụ thuộc REST này).
    }
  },
  activeDaily: null,
  matchStartedAt: null,
  resultDurationMs: null,
  pendingChallengeId: null,
  setPendingChallengeId: (id) => set({ pendingChallengeId: id }),
  challenge: null,
  challengeError: null,
  loadChallenge: async (id) => {
    set({ challengeError: null });
    try {
      const data = await getChallenge(id);
      set({ challenge: data, challengeError: null });
      return data;
    } catch (err) {
      set({
        challenge: null,
        challengeError:
          err instanceof Error ? err.message : 'Không tải được thử thách. Vui lòng thử lại.',
      });
      return null;
    }
  },
  startDaily: (level) => {
    const { socket, user } = get();
    if (!socket || !user) return;
    const levelCap = level ?? get().selectedDailyLevel;
    set({ socketError: null });
    // Hợp đồng đóng băng (Mục 5.6): 'daily:start' { levelCap }.
    socket.emit('daily:start', { levelCap });
    // Qua màn chờ như các đường vào ván khác — 'match:start' sẽ
    // chuyển sang 'game'; lỗi gác cổng (ALREADY_IN_GAME…) về qua
    // sự kiện 'error' và handler kéo khỏi màn chờ.
    set({ screen: 'queue', gameMode: 'daily_chain' });
  },
  startChallenge: (challengeId) => {
    const { socket, user } = get();
    if (!socket || !user) return;
    set({ socketError: null, pendingChallengeId: challengeId });
    // Hợp đồng đóng băng (Mục 5.6): 'challenge:start' { challengeId }
    // — cấp + từ mở đầu lấy từ thử thách phía server cho công bằng.
    socket.emit('challenge:start', { challengeId });
    set({ screen: 'queue', gameMode: 'daily_chain' });
  },
  lastGradedJoinMode: null,
  retryLastGradedJoin: () => {
    // Thông báo POOL_NOT_READY ở sảnh: thử lại đúng chế độ vừa bị từ
    // chối (mặc định Học từ mới như hành vi Pha 1 khi chưa rõ nguồn).
    if (get().lastGradedJoinMode === 'solo_rank') get().joinSoloQueue();
    else get().joinVocabPractice();
  },
  poolInfo: null,
  loadPoolInfo: async () => {
    try {
      const res = await apiGet('/pool-info');
      if (!res.ok) return; // 503 POOL_NOT_READY / lỗi — ẩn số, vẫn chọn cấp được
      const data = await res.json();
      if (data && Array.isArray(data.levels)) {
        set({ poolInfo: { ready: data.ready !== false, levels: data.levels } });
      }
    } catch {
      // Nạp số pool lỗi không chặn chọn cấp hay vào ván.
    }
  },
  currentSegment: 1,
  chainBreaks: 0,
  chainMeta: [],
  patchChainWordLevel: (word, level) => {
    if (!level) return;
    set((state) => {
      let changed = false;
      const chainMeta = state.chainMeta.map((m) => {
        if (m.word === word && m.level !== level) {
          changed = true;
          return { ...m, level };
        }
        return m;
      });
      return changed ? { chainMeta } : {};
    });
  },
  continuationCount: null,
  blockedAttemptsThisTurn: 0,
  rejectedMeta: null,
  hintEntries: null,
  hintLearning: false,
  lifelineArmed: false,
  setLifelineArmed: (armed) => set({ lifelineArmed: armed }),
  pendingLifelineWord: null,
  lifelinesUsed: 0,
  chainBrokenNotice: null,
  clearChainBrokenNotice: () => set({ chainBrokenNotice: null }),
  playedWords: [],
  gradedStats: null,
  myBlockedWords: [],
  pendingWord: null,
  rejectedWord: null,
  rejectedCode: null,
  rejectionReason: null,
  clearRejectedWord: () => set({ rejectedWord: null, rejectedCode: null, rejectionReason: null, rejectedMeta: null }),
  presenceByPlayer: {},
  awayByPlayer: {},
  eventFeed: null,
  eventFeedKind: null,

  // Results
  results: [],
  resultWordChain: [],

  // Chat
  globalMessages: [],
  roomMessages: [],
  sendChat: (channel, message, roomCode, matchId) => {
    const socket = get().socket;
    // H-6: chưa kết nối (chưa có socket, hoặc socket đang mất kết
    // nối) thì KHÔNG emit — trước đây nhánh chưa-có-socket return
    // lặng và nhánh mất-kết-nối emit vào khoảng không, trong khi
    // ChatPanel vẫn xoá ô nhập nên tin biến mất mà người gửi tưởng
    // đã gửi. Nay báo lỗi qua socketError (kênh lỗi hiện hữu của
    // store, cùng kênh handler 'error' phía server dùng) và trả
    // false để nơi gọi giữ lại nội dung ô nhập, gửi lại khi đã nối.
    if (!socket || !socket.connected) {
      set({
        socketError: {
          code: 'NOT_CONNECTED',
          message: 'Chưa kết nối — tin nhắn chưa gửi được, thử lại khi đã kết nối.',
        },
      });
      return false;
    }
    socket.emit('chat:send', { channel, roomCode, matchId, message });
    return true;
  },

  // Custom room
  roomCode: null,
  roomPlayers: [],
  isHost: false,
  roomHostId: null,
  selectedRoomLevel: null,
  setRoomLevel: (level) => {
    set({ selectedRoomLevel: level });
    writeStoredRoomLevel(get().user?.id, level);
  },
  selectedRoomPace: 'standard',
  setRoomPace: (pace) => {
    set({ selectedRoomPace: pace });
    writeStoredRoomPace(get().user?.id, pace);
  },
  roomTurnPace: 'standard',
  selectedRoomTopic: null,
  setSelectedRoomTopic: (topic) => {
    // Chỉ nhận key thuộc danh sách tĩnh 14 lựa chọn; key lạ → null
    // (Không) để state không bao giờ mang chủ đề server không hiểu.
    const valid = isRoomTopicKey(topic) ? topic : null;
    set({ selectedRoomTopic: valid });
    writeStoredRoomTopic(get().user?.id, valid);
  },
  roomTopicKey: null,
  roomBotHunter: false,
  setRoomBotHunter: (enabled) => set({ roomBotHunter: enabled }),
  roomLevelCap: null,
  roomHostTransferNotice: null,
  clearRoomHostTransferNotice: () => set({ roomHostTransferNotice: null }),

  // Leaderboard
  leaderboard: [],
  leaderboardError: null,
  myRank: null,
  loadLeaderboard: async () => {
    try {
      // P2-14: server tự resolve danh tính từ PHIÊN (authenticateProfile
      // → req.profileId) và chỉ trả `me` khi người gọi không nằm trong
      // top 20 — không còn gửi ?userId= tự khai như trước (tham số thừa,
      // server bỏ qua từ lâu).
      const res = await apiGet('/leaderboard');
      if (!res.ok) {
        set({ leaderboardError: 'Không tải được bảng xếp hạng. Vui lòng thử lại.' });
        return;
      }
      const data = await res.json();
      set({
        leaderboard: data.top,
        myRank: data.me,
        leaderboardError: null,
      });
    } catch {
      set({ leaderboardError: 'Không tải được bảng xếp hạng. Vui lòng thử lại.' });
    }
  },

  // Đợt 3 (Mục 10): League tuần — đúng khuôn loadLeaderboard ở trên
  // (apiGet + lỗi thành trạng thái cho người dùng). Chỉ nạp TUẦN
  // HIỆN TẠI cho thẻ ở sảnh; tuần trước do ProfileScreen nạp trực
  // tiếp qua services/wordchainLeague khi người chơi chuyển đổi.
  weeklyLeague: null,
  weeklyLeagueError: null,
  loadWeeklyLeague: async () => {
    try {
      const res = await apiGet('/leaderboard/week?week=current');
      if (!res.ok) {
        set({ weeklyLeagueError: 'Không tải được league tuần. Vui lòng thử lại.' });
        return;
      }
      const data = await res.json();
      set({
        weeklyLeague: data,
        weeklyLeagueError: null,
      });
    } catch {
      set({ weeklyLeagueError: 'Không tải được league tuần. Vui lòng thử lại.' });
    }
  },

  // Match history
  matchHistory: [],

  // Actions
  joinSoloQueue: () => {
    const { socket, user } = get();
    if (!socket || !user) return;
    // Pha 3: gửi kèm BRACKET đã chọn ở sảnh — server xếp vào hàng đợi
    // của bracket đó và chỉ ghép với người cùng bracket (thiếu/sai →
    // server tự về A2).
    socket.emit('queue:join', { userId: user.id, mode: 'solo_rank', levelCap: get().selectedRankLevel });
    set({ screen: 'queue', gameMode: 'solo_rank', lastGradedJoinMode: 'solo_rank' });
  },

  leaveQueue: () => {
    const socket = get().socket;
    if (socket) socket.emit('queue:leave');
    set({ screen: 'lobby' });
  },

  joinVocabPractice: () => {
    const { socket, user } = get();
    if (!socket || !user) return;
    // Pha 1: gửi kèm cấp đã chọn ở sảnh (server thiếu/sai → tự về A2).
    socket.emit('queue:join', { userId: user.id, mode: 'vocab_practice', levelCap: get().selectedVocabLevel });
    // P1-13 (E9): chuyển NGAY sang màn hình chờ như joinSoloQueue —
    // trước đây chỉ emit mà không đổi màn hình nên nút "Học từ mới"
    // bấm như không bấm, người chơi đứng yên ở sảnh tới khi
    // 'match:start' về (hoặc kẹt hẳn nếu sự kiện đó lỗi).
    set({ screen: 'queue', gameMode: 'vocab_practice', lastGradedJoinMode: 'vocab_practice' });
  },

  createCustomRoom: () => {
    const { socket, user } = get();
    if (!socket || !user) return;
    set({ socketError: null });
    // Pha 2: chỉ gửi levelCap khi chủ phòng đã chọn cấp — vắng mặt
    // phía server nghĩa là phòng luật cũ (xem handler 'room:create').
    // Mục 2: luôn gửi turnPace đã chọn (mặc định 'standard').
    // Mục 4: chỉ gửi botHunter khi công tắc bật — cùng khuôn levelCap
    // (vắng mặt phía server nghĩa là tắt).
    const level = get().selectedRoomLevel;
    // Phòng theo chủ đề: chỉ gửi topic khi chủ phòng đã chọn chủ đề —
    // vắng mặt phía server nghĩa là phòng không giới hạn chủ đề (cùng
    // khuôn levelCap / botHunter ở trên).
    const topic = get().selectedRoomTopic;
    socket.emit('room:create', {
      userId: user.id,
      ...(level ? { levelCap: level } : {}),
      turnPace: get().selectedRoomPace,
      ...(topic ? { topic } : {}),
      ...(get().roomBotHunter ? { botHunter: true } : {}),
    });
  },

  joinCustomRoom: (code) => {
    const { socket, user } = get();
    if (!socket || !user) return;
    // Xoá lỗi cũ (vd sai mã lần trước) để không hiện chéo trong lúc chờ.
    set({ socketError: null });
    socket.emit('room:join', { userId: user.id, roomCode: code.toUpperCase() });
  },

  leaveCustomRoom: () => {
    const { socket, roomCode } = get();
    // P1-14: rời phòng THẬT — báo server gỡ ghế (và chuyển host/giải tán
    // nếu cần) thay vì chỉ đổi màn hình như trước, tránh "phòng ma".
    if (socket && roomCode) {
      socket.emit('room:leave', { roomCode });
    }
    set({
      screen: 'lobby',
      roomCode: null,
      roomPlayers: [],
      isHost: false,
      roomHostId: null,
      roomLevelCap: null,
      roomTurnPace: 'standard',
      roomTopicKey: null,
      roomHostTransferNotice: null,
      socketError: null,
    });
  },

  startCustomRoom: () => {
    const { socket, roomCode } = get();
    if (!socket || !roomCode) return;
    socket.emit('room:start', { roomCode });
  },

  submitWord: (word) => {
    const { socket, matchId } = get();
    if (!socket || !matchId) return;
    // Giữ từ ở trạng thái chờ phán quyết: GameScreen chỉ xoá ô nhập khi
    // 'word:accepted' xác nhận, và giữ nguyên từ để sửa khi bị từ chối
    // ('word:rejected' từ server, hoặc fallback suy luận ở life:lost).
    set({ pendingWord: word, pendingLifelineWord: null, rejectedWord: null, rejectedCode: null, rejectionReason: null, rejectedMeta: null, socketError: null });
    // Đợt A: gửi kèm turnId của lượt hiện tại — server dùng để bác
    // từ của lượt cũ đến muộn bằng STALE_TURN thay vì nhận ở lượt mới.
    socket.emit('word:submit', { matchId, word, turnId: get().currentTurnId });
  },

  submitWordLifeline: (word) => {
    const { socket, matchId } = get();
    if (!socket || !matchId) return;
    // Pha 1: phao đổi chữ đi qua sự kiện RIÊNG 'word:lifeline' (server
    // bỏ qua điều kiện chữ đầu, vẫn kiểm hệ thống/cấp). pendingWord dùng
    // chung cơ chế chờ phán quyết với đường thường; pendingLifelineWord
    // để 'word:accepted' biết từ này qua phao (payload accepted không
    // mang cờ phao) và để đếm số phao đã dùng.
    set({ pendingWord: word, pendingLifelineWord: word, rejectedWord: null, rejectedCode: null, rejectionReason: null, rejectedMeta: null, socketError: null });
    socket.emit('word:lifeline', { matchId, word, turnId: get().currentTurnId });
  },

  requestHint: () => {
    const { socket, matchId, currentTurnUserId, user } = get();
    if (!socket || !matchId) return;
    // P2-13 (E10): gợi ý chỉ thuộc về lượt của chính mình — ngoài lượt
    // thì không emit (nút ở GameScreen cũng khoá tương ứng).
    if (!user || currentTurnUserId !== user.id) return;
    set({ socketError: null });
    socket.emit('hint:request', { matchId });
  },

  leaveMatch: () => {
    const { socket, roomCode, matchId } = get();
    // Hai đường rời ván theo loại phòng (server đều hỗ trợ rời giữa
    // trận THẬT, loại người chơi khỏi ván ngay):
    // - Phòng riêng: 'room:leave' — performRoomLeave phát 'player:left'
    //   cho cả trận và loại người chơi khỏi ván ngay (cùng cơ chế loại
    //   khi hết ân hạn reconnect).
    // - Đấu hạng đơn / Học từ mới (ghép hàng đợi): 'match:leave' kèm
    //   matchId — server loại người rời ngay, phát 'player:left' reason
    //   'leave' cho những người còn lại, gỡ người rời khỏi phòng trận
    //   (không nhận 'match:end' muộn) và resync 'match:state' không kéo
    //   họ lại nữa (cờ hasLeft phía server). Guard 'match:end' muộn ở
    //   phía FE vẫn giữ làm lớp phòng thủ phụ.
    if (socket && roomCode) {
      socket.emit('room:leave', { roomCode });
    } else if (socket && matchId) {
      socket.emit('match:leave', { matchId });
    }
    get().returnToLobby();
  },

  returnToLobby: () => {
    set({
      screen: 'lobby',
      matchId: null,
      lastMatchState: null,
      players: [],
      wordChain: [],
      currentTurnUserId: null,
      turnDeadline: 0,
      requiredLetter: '',
      turnDurationMs: 0,
      currentTurnId: null,
      turnPaused: false,
      pausedRemainingMs: null,
      timeoutRuleExplained: false,
      lastAcceptedWord: null,
      lastAcceptedTurnId: null,
      myLives: 3,
      gameMode: null,
      results: [],
      resultWordChain: [],
      roomCode: null,
      roomPlayers: [],
      isHost: false,
      roomHostId: null,
      roomLevelCap: null,
      roomTurnPace: 'standard',
      roomTopicKey: null,
      roomHostTransferNotice: null,
      hintsUsed: 0,
      hintWords: [],
      pendingWord: null,
      rejectedWord: null,
      rejectedCode: null,
      rejectionReason: null,
      presenceByPlayer: {},
      awayByPlayer: {},
      eventFeed: null,
      eventFeedKind: null,
      socketError: null,
      // Pha 1: dọn sạch trạng thái theo cấp của ván trước.
      levelCap: null,
      currentSegment: 1,
      chainBreaks: 0,
      chainMeta: [],
      continuationCount: null,
      blockedAttemptsThisTurn: 0,
      rejectedMeta: null,
      hintEntries: null,
      hintLearning: false,
      lifelineArmed: false,
      pendingLifelineWord: null,
      lifelinesUsed: 0,
      chainBrokenNotice: null,
      playedWords: [],
      gradedStats: null,
      myBlockedWords: [],
      // Đợt 2: ngữ cảnh Daily của ván cũ không rò sang sảnh / ván
      // sau (dailyInfo giữ lại — sảnh cần nó cho thẻ Daily).
      activeDaily: null,
      matchStartedAt: null,
      resultDurationMs: null,
    });
    lastAutoHintTurnKey = null;
    // Refresh user profile
    get().loadUser();
  },

  // Socket event listeners
  _setupSocketListeners: () => {
    const socket = get().socket;
    if (!socket) return;

    // T-6: server báo socket này đã bị một tab/phiên khác thay thế
    // (socket mới nhất thắng). Hành vi đúng KHÔNG phải reconnect tranh
    // lại (trước đây hai tab đá nhau vô hạn, mỗi vòng còn kích hoạt
    // timer loại của N-1): ngắt hẳn phía client — disconnect() thủ công
    // khiến socket.io-client không tự reconnect sau đó — hạ trạng thái
    // kết nối ngay (không qua ân hạn 2,5s, vì đây không phải rớt mạng)
    // và bật cờ sessionReplaced để ConnectionStatusBar hiện trạng thái
    // riêng "đang mở ở tab khác" kèm nút giành lại phiên.
    socket.on('session:replaced', () => {
      cancelDisconnectGrace();
      set({ sessionReplaced: true, connected: false });
      get().socket?.disconnect();
    });

    socket.on('match:start', (data: any) => {
      lastAutoHintTurnKey = null;
      // Đợt 2: khối `daily` cộng thêm CHỈ ở mode daily_chain (Mục
      // 5.6) — parse qua parseDailyBlock dùng chung với resync:
      // thiếu / sai kiểu → activeDaily = null (ván không phải Daily).
      const dailyBlock = parseDailyBlock(data?.mode, data?.daily);
      set({
        screen: 'game',
        matchId: data.matchId,
        // Đợt 2: ngữ cảnh Daily của ván mới + mốc giờ bắt đầu ván
        // cho thời lượng ở màn kết quả.
        activeDaily: dailyBlock,
        matchStartedAt: Date.now(),
        resultDurationMs: null,
        lastMatchState: null,
        players: data.players,
        wordChain: data.wordChain || [],
        // Lượt/chữ cái thuộc về trận TRƯỚC không được rò sang trận mới:
        // chữ cái đúng của lượt đầu sẽ tới ngay qua 'turn:start' kèm
        // trường requiredLetter của server (wordChain ở sự kiện này
        // luôn rỗng — server phát trước khi chèn từ mở đầu).
        currentTurnUserId: null,
        turnDeadline: 0,
        requiredLetter: '',
        turnDurationMs: 0,
        currentTurnId: null,
        turnPaused: false,
        pausedRemainingMs: null,
        timeoutRuleExplained: false,
        lastAcceptedWord: null,
        lastAcceptedTurnId: null,
        myLives: 3,
        gameMode: data.mode,
        hintsUsed: 0,
        hintWords: [],
        roomMessages: [],
        pendingWord: null,
        rejectedWord: null,
        rejectedCode: null,
        rejectionReason: null,
        presenceByPlayer: {},
        awayByPlayer: {},
        eventFeed: null,
        eventFeedKind: null,
        socketError: null,
        // Pha 1: cấp phòng từ payload (null ở ván luật cũ); mọi bộ đếm
        // học về mốc đầu ván — đoạn 1, chưa đứt chuỗi lần nào.
        levelCap: isCefrLevelCap(data.levelCap) ? data.levelCap : null,
        // Mục 2: nhịp ván từ payload 'match:start' nếu server gửi —
        // thiếu thì GIỮ roomTurnPace đã nhận ở phòng chờ (phòng riêng
        // đi qua room:state trước khi vào ván).
        ...(isTurnPace(data.turnPace) ? { roomTurnPace: data.turnPace } : {}),
        // Phòng theo chủ đề: 'match:start' của ván phòng riêng mang
        // topicKey — có trường thì chốt theo nó (sai → null); THIẾU
        // trường (server cũ / mode khác) thì GIỮ roomTopicKey đã nhận
        // ở phòng chờ, vì phòng riêng luôn đi qua room:state trước
        // khi vào ván nên nhãn chủ đề không mất khi vào ván.
        ...(data.topicKey !== undefined
          ? { roomTopicKey: isRoomTopicKey(data.topicKey) ? data.topicKey : null }
          : {}),
        currentSegment: 1,
        chainBreaks: 0,
        chainMeta: [],
        continuationCount: null,
        blockedAttemptsThisTurn: 0,
        rejectedMeta: null,
        hintEntries: null,
        hintLearning: false,
        lifelineArmed: false,
        pendingLifelineWord: null,
        lifelinesUsed: 0,
        chainBrokenNotice: null,
        playedWords: [],
        gradedStats: null,
        myBlockedWords: [],
      });
    });

    // Impl-11: resync khi reconnect giữa trận. Sau user:register thành công,
    // game-server emit 'match:state' với snapshot đầy đủ của trận đang dở
    // (game-server/src/index.ts): { matchId, mode, roomCode, wordChain,
    // players[{ id, displayName, avatar, isBot, lives, eliminated,
    // wordsCount }], currentPlayerId, deadline }.
    // KHÁC với 'room:state' ở dưới (snapshot phòng chờ custom, có hostId).
    socket.on('match:state', (data: MatchStateSnapshot) => {
      const user = get().user;
      const me = user ? data.players.find((p) => p.id === user.id) : undefined;
      // Pha 1: khôi phục meta chuỗi theo chỉ số — meta đã biết giữ
      // nguyên, từ chưa rõ nhận placeholder; từ cuối thuộc đoạn hiện
      // tại theo snapshot (định nghĩa của currentSegment phía server).
      const snapshotSegment = typeof data.currentSegment === 'number' ? data.currentSegment : 1;
      // Vá hạt giống: snapshot của ván có cấp nay kèm meta ĐẦY ĐỦ của
      // chuỗi (cấp/hiếm/phao/đoạn từng từ) — dùng nguyên meta server
      // thay placeholder để hạt giống cũng có nhãn cấp sau resync.
      // Snapshot không kèm trường này (server cũ / ván luật cũ) → giữ
      // đường căn theo chỉ số như trước.
      const serverChainMeta = Array.isArray(data.chainMeta) ? data.chainMeta : null;
      const alignedMeta = serverChainMeta
        ? (data.wordChain || []).map((word, i) => {
            const m = serverChainMeta[i];
            return {
              word,
              segment: typeof m?.segment === 'number' ? m.segment : snapshotSegment,
              level: typeof m?.level === 'string' ? m.level : null,
              rareConnection: m?.rareConnection === true,
              viaLifeline: m?.viaLifeline === true,
              playerId: typeof m?.playerId === 'string' ? m.playerId : null,
            };
          })
        : alignChainMeta(get().chainMeta, data.wordChain || [], undefined, 1);
      if (!serverChainMeta && alignedMeta.length > 0 && snapshotSegment > 1) {
        alignedMeta[alignedMeta.length - 1] = {
          ...alignedMeta[alignedMeta.length - 1],
          segment: snapshotSegment,
        };
      }
      // B15: snapshot là nguồn sự thật HIỆN TẠI về pause — chỉ khôi
      // phục trạng thái đóng băng khi pausedTurn hợp lệ VÀ turnId của
      // nó khớp lượt hiện tại của chính snapshot (data.turnId). Mọi
      // trường hợp còn lại (pausedTurn null/vắng, sai kiểu, lệch
      // turnId) đều xoá trạng thái pause, tránh pause ma sau reconnect
      // thường khi server không hề pause (deadline trong snapshot khi
      // đó là deadline thật đang chạy).
      // Đợt 2 (resync): snapshot của ván daily_chain nay kèm khối
      // `daily` như 'match:start' — khôi phục activeDaily từ đó để
      // sau F5/reconnect giữa ván, GameScreen còn nhãn Daily và màn
      // kết quả còn đủ ngữ cảnh (thẻ chia sẻ / thách bạn / rematch).
      // Snapshot KHÔNG kèm khối (server cũ) → giữ nguyên activeDaily
      // hiện có như các trường cộng thêm khác của snapshot.
      const resyncDaily = parseDailyBlock(data.mode, data.daily);
      const pausedTurn = data.pausedTurn;
      const resyncPaused =
        !!pausedTurn &&
        typeof pausedTurn.playerId === 'string' &&
        typeof pausedTurn.turnId === 'number' &&
        typeof pausedTurn.remainingMs === 'number' &&
        typeof data.turnId === 'number' &&
        pausedTurn.turnId === data.turnId
          ? pausedTurn
          : null;
      set({
        lastMatchState: data,
        screen: 'game',
        matchId: data.matchId,
        gameMode: data.mode,
        roomCode: data.roomCode ?? get().roomCode,
        wordChain: data.wordChain || [],
        players: data.players,
        // Resync trạng thái bận: snapshot là nguồn sự thật HIỆN TẠI —
        // thay toàn bộ, chỉ giữ người away === true.
        awayByPlayer: Object.fromEntries((data.players || []).filter((p) => p.away === true).map((p) => [p.id, true])),
        currentTurnUserId: data.currentPlayerId,
        ...(typeof data.turnId === 'number' ? { currentTurnId: data.turnId } : {}),
        // B15: khôi phục / xoá trạng thái pause theo snapshot (xem
        // resyncPaused ở trên) — GameTimer hiển thị pausedRemainingMs
        // đứng yên thay vì deadline cũ đã qua khi lượt đang đóng băng.
        turnPaused: resyncPaused !== null,
        pausedRemainingMs: resyncPaused ? resyncPaused.remainingMs : null,
        turnDeadline: data.deadline,
        // Resync: chữ cái lấy từ trường server kèm snapshot; server cũ
        // không gửi thì suy từ chính snapshot chain (đầy đủ, khác hẳn
        // chain rỗng của 'match:start').
        requiredLetter:
          typeof data.requiredLetter === 'string' && data.requiredLetter
            ? data.requiredLetter.toUpperCase()
            : lastLetterOfChain(data.wordChain || []),
        ...(typeof data.turnDurationMs === 'number'
          ? { turnDurationMs: data.turnDurationMs }
          : {}),
        ...(typeof data.serverNow === 'number'
          ? { serverClockOffsetMs: data.serverNow - Date.now() }
          : {}),
        // T-5: khôi phục số gợi ý đã dùng từ snapshot — thiếu trường
        // này, F5 giữa trận đặt hintsUsed về 0 và nút Gợi ý hiện lại
        // "(3 lần còn)" trong khi server vẫn tính đã dùng.
        ...(typeof data.hintsUsed === 'number'
          ? { hintsUsed: data.hintsUsed }
          : {}),
        ...(me ? { myLives: me.lives } : {}),
        // Đợt 2 (resync): khôi phục ngữ cảnh Daily khi snapshot có
        // kèm khối daily (xem resyncDaily ở trên).
        ...(resyncDaily ? { activeDaily: resyncDaily } : {}),
        // Pha 1: khôi phục cấp phòng/đoạn/số đứt chuỗi từ snapshot.
        // Snapshot của ván luật cũ mang levelCap = null tường minh;
        // server cũ không gửi trường thì giữ nguyên trạng thái.
        ...(data.levelCap !== undefined
          ? { levelCap: isCefrLevelCap(data.levelCap) ? data.levelCap : null }
          : {}),
        // Mục 2: khôi phục nhịp ván từ snapshot khi server gửi kèm.
        ...(isTurnPace(data.turnPace) ? { roomTurnPace: data.turnPace } : {}),
        // Phòng theo chủ đề: khôi phục key chủ đề từ snapshot khi
        // server gửi kèm (ván phòng riêng); snapshot không kèm →
        // giữ nguyên roomTopicKey hiện có như các trường cộng thêm.
        ...(data.topicKey !== undefined
          ? { roomTopicKey: isRoomTopicKey(data.topicKey) ? data.topicKey : null }
          : {}),
        currentSegment: snapshotSegment,
        ...(typeof data.chainBreaks === 'number'
          ? { chainBreaks: data.chainBreaks }
          : {}),
        chainMeta: alignedMeta,
      });
    });

    socket.on('turn:start', (data: any) => {
      set((state) => {
        // Người tới lượt chắc chắn đang hiện diện — gỡ trạng thái rời/mất
        // kết nối nếu còn sót.
        const presenceByPlayer = { ...state.presenceByPlayer };
        delete presenceByPlayer[data.userId];
        // Đợt A: resumed:true = server phát lại CÙNG một lượt sau khi
        // tạm dừng (pause) — vẫn là lượt cũ với deadline mới, nên
        // KHÔNG reset các bộ đếm/gợi ý theo lượt và không xoá feed.
        const isResumed = data?.resumed === true;
        return {
          currentTurnUserId: data.userId,
          ...(typeof data.turnId === 'number' ? { currentTurnId: data.turnId } : {}),
          // Lượt (kể cả resumed) bắt đầu chạy → hết trạng thái paused.
          turnPaused: false,
          pausedRemainingMs: null,
          turnDeadline: data.deadline,
          // Chữ cái bắt buộc: ƯU TIÊN trường server gửi kèm sự kiện —
          // nguồn duy nhất đúng ở MỌI lượt, kể cả lượt đầu (khi
          // wordChain phía client còn rỗng). Server cũ không gửi thì
          // fallback suy từ chain hiện có (đúng từ lượt thứ hai trở đi).
          requiredLetter:
            typeof data.requiredLetter === 'string' && data.requiredLetter
              ? data.requiredLetter.toUpperCase()
              : lastLetterOfChain(state.wordChain),
          ...(typeof data.turnDurationMs === 'number'
            ? { turnDurationMs: data.turnDurationMs }
            : {}),
          ...(typeof data.serverNow === 'number'
            ? { serverClockOffsetMs: data.serverNow - Date.now() }
            : {}),
          presenceByPlayer,
          // Đợt A — vòng đời banner hết giờ: 'turn:start' của lượt MỚI
          // xoá thông báo hết giờ của lượt trước (trước đây eventFeed
          // không hề được xoá ở đây nên banner bám sang các lượt sau).
          // Resumed cùng lượt thì giữ nguyên feed như mọi trạng thái khác.
          ...(!isResumed && (state.eventFeedKind === 'timeout' || state.eventFeedKind === 'life_lost')
            ? { eventFeed: null, eventFeedKind: null }
            : {}),
          // P2-13 (E10): gợi ý thuộc về lượt trước — đổi lượt là xoá,
          // tránh gợi ý cũ (theo chữ cái cuối cũ) nằm lại gây hiểu nhầm.
          // Resumed: vẫn cùng lượt nên giữ gợi ý đang hiện.
          ...(!isResumed
            ? { hintWords: [], hintEntries: null, hintLearning: false }
            : {}),
          // Pha 1: lượt mới → bộ đếm lần nộp bị chặn về 0; số nối tiếp
          // của chữ yêu cầu lấy từ payload (ván có cấp); phao đang bật
          // của lượt trước không rò sang lượt của người khác.
          // Resumed: bộ đếm theo lượt giữ nguyên (vẫn cùng một lượt).
          ...(!isResumed ? { blockedAttemptsThisTurn: 0 } : {}),
          ...(typeof data.continuationCount === 'number'
            ? { continuationCount: data.continuationCount }
            : {}),
          // Vá hạt giống (chỉ ván có cấp, chỉ lượt đầu): server kèm
          // openingWord/openingLevel vì 'match:start' phát TRƯỚC khi
          // hạt giống được chèn nên chuỗi local lúc này còn rỗng —
          // dựng đầu chuỗi [hạt giống] kèm meta cấp ngay để từ mở đầu
          // hiện trong chuỗi có nhãn cấp như mọi từ khác, thay vì chỉ
          // lộ diện ở 'word:accepted' đầu tiên với placeholder cấp
          // null. Chuỗi đã có từ (lượt sau / resync) thì bỏ qua.
          ...(typeof data.openingWord === 'string' && data.openingWord && state.wordChain.length === 0
            ? {
                wordChain: [data.openingWord],
                chainMeta: alignChainMeta(state.chainMeta, [data.openingWord], {
                  level: typeof data.openingLevel === 'string' ? data.openingLevel : undefined,
                }, state.currentSegment),
              }
            : {}),
          ...(!isResumed && data.userId !== state.user?.id ? { lifelineArmed: false } : {}),
          // Ghi nhận của Đội Kiểm chứng Đợt 1: lượt đã sang NGƯỜI KHÁC thì
          // từ đang chờ của mình không còn được phán quyết nữa — xoá
          // pendingWord để một life:lost muộn (hết giờ ở lượt sau) không
          // bị gán nhầm cho từ đang chờ cũ. Resumed là cùng lượt, không xoá.
          ...(!isResumed && data.userId !== state.user?.id && state.pendingWord
            ? { pendingWord: null, pendingLifelineWord: null }
            : {}),
        };
      });

      // Pha 1 (§4.5 lớp 2): tới lượt MÌNH ở ván có cấp mà chữ yêu cầu
      // đã mỏng (còn ≤ 5 từ nối tiếp chưa dùng) → tự xin gợi ý học
      // ĐÚNG một lần cho lượt này (khoá theo matchId + deadline của
      // lượt, resync trong cùng lượt không xin lại). Trần 3 gợi ý/ván
      // và luật "chỉ trong lượt của mình" do requestHint + server giữ;
      // hết trần thì thôi, không báo lỗi ầm ĩ.
      // Pha 3 (§4.5 lớp 2 ở ranked): KHÔNG tự xin ở ván đấu hạng —
      // gợi ý học tự mở là hành vi của chế độ học; ở ranked gợi ý chỉ
      // đến khi người chơi chủ động bấm xin (vẫn trần 3/ván ở server).
      const s = get();
      if (
        data?.resumed !== true &&
        s.levelCap &&
        s.gameMode !== 'solo_rank' &&
        s.user &&
        data.userId === s.user.id &&
        typeof data.continuationCount === 'number' &&
        data.continuationCount <= 5 &&
        s.hintsUsed < 3 &&
        s.myLives > 0
      ) {
        const turnKey = `${data.matchId ?? s.matchId ?? ''}:${data.turnId ?? data.deadline ?? ''}`;
        if (lastAutoHintTurnKey !== turnKey) {
          lastAutoHintTurnKey = turnKey;
          s.requestHint();
        }
      }
    });

    // Đợt A: server xác nhận đã tạm dừng đồng hồ lượt (chỉ ván luyện
    // bot). GameTimer hiển thị pausedRemainingMs đứng yên cho tới khi
    // 'turn:start' resumed (cùng turnId, deadline mới) chạy tiếp.
    socket.on('turn:paused', (data: any) => {
      set((state) => {
        if (data?.matchId && state.matchId && data.matchId !== state.matchId) return {};
        if (typeof data?.turnId === 'number' && state.currentTurnId !== null && data.turnId !== state.currentTurnId) return {};
        return {
          turnPaused: true,
          pausedRemainingMs: typeof data?.remainingMs === 'number' ? data.remainingMs : state.pausedRemainingMs,
          ...(typeof data?.turnId === 'number' ? { currentTurnId: data.turnId } : {}),
        };
      });
    });

    socket.on('word:accepted', (data: any) => {
      set((state) => {
        const presenceByPlayer = { ...state.presenceByPlayer };
        delete presenceByPlayer[data.userId];
        const isMine = !!state.user && data.userId === state.user.id;
        // Pha 1: từ này có qua phao của CHÍNH mình không — payload
        // accepted không mang cờ phao, chỉ người nộp mới biết (qua
        // pendingLifelineWord). Từ qua phao được tính là đã dùng phao
        // thành công tại đây (khớp lifelinesUsed phía server).
        const viaLifeline = isMine && state.pendingLifelineWord !== null && data.word === state.pendingLifelineWord;
        return {
          // Đợt A: ghi nhận từ vừa được nhận của chính mình + turnId
          // của lượt nộp, để life:lost timeout muộn mang cùng turnId
          // bị chặn ở lớp hậu kỳ (không hiện banner hết giờ oan).
          ...(isMine
            ? { lastAcceptedWord: typeof data.word === 'string' ? data.word : state.lastAcceptedWord, lastAcceptedTurnId: state.currentTurnId }
            : {}),
          // Đợt A — vòng đời banner hết giờ (b): từ của CHÍNH mình
          // được accepted sau đó → thông báo hết giờ đang bám bị xoá.
          ...(isMine && state.eventFeedKind === 'timeout'
            ? { eventFeed: null, eventFeedKind: null }
            : {}),
          wordChain: data.chain,
          // Chuỗi đầy đủ do server gửi → chữ cái bắt buộc mới suy từ
          // chính dữ liệu server này (không phải chain tự dựng ở client).
          requiredLetter: lastLetterOfChain(data.chain || []),
          presenceByPlayer,
          // Chuỗi vừa đổi → chữ cái yêu cầu đổi → gợi ý đang hiện (nếu
          // có) không còn đúng nữa, xoá ngay thay vì chờ đổi lượt (P2-13).
          hintWords: [],
          hintEntries: null,
          hintLearning: false,
          // Pha 1: căn meta theo chuỗi mới — chỉ số cuối dùng meta của
          // sự kiện (đoạn/cấp/hiếm/phao); các chỉ số trước (kể cả hạt
          // giống lần đầu lộ diện) giữ meta đã biết hoặc placeholder.
          chainMeta: alignChainMeta(state.chainMeta, data.chain || [], {
            segment: typeof data.segment === 'number' ? data.segment : undefined,
            level: typeof data.level === 'string' ? data.level : undefined,
            rareConnection: data.rareConnection === true,
            viaLifeline,
            playerId: typeof data.userId === 'string' ? data.userId : undefined,
          }, state.currentSegment),
          ...(typeof data.segment === 'number' ? { currentSegment: data.segment } : {}),
          // Đã có từ nối được sau đứt chuỗi → banner đứt chuỗi cũ hết
          // thời — gỡ để không che ván đang chạy.
          chainBrokenNotice: null,
          ...(viaLifeline
            ? { lifelinesUsed: state.lifelinesUsed + 1, pendingLifelineWord: null, lifelineArmed: false }
            : {}),
          ...(isMine && state.pendingLifelineWord && data.word !== state.pendingLifelineWord
            ? { pendingLifelineWord: null }
            : {}),
          // Từ của mình được chấp nhận → hết trạng thái chờ, GameScreen
          // theo đó mới xoá ô nhập.
          ...(state.pendingWord && data.userId === get().user?.id && data.word === state.pendingWord
            ? { pendingWord: null }
            : {}),
          // Tự khép lượt của CHÍNH mình ngay tại đây: server phát
          // 'word:accepted' TRƯỚC 'turn:start' của lượt kế, nên nếu giữ
          // currentTurnUserId/turnDeadline cũ thì trong nhịp giữa hai
          // sự kiện, GameScreen vẫn hiện khung "Lượt của bạn!" với số
          // giây của lượt đã qua trong khi chữ cái yêu cầu đã là chữ
          // mới (chớp lẫn trạng thái). Về trung tính (null/0 — trạng
          // thái đã có từ 16c35890: GameTimer xám, banner ẩn,
          // placeholder "Đang chuẩn bị ván...", ô nhập khoá tạm) cho
          // tới khi 'turn:start' thật ghi đè. Nếu từ này kết thúc ván
          // thì 'match:end' tới thay 'turn:start' và đặt kết quả như
          // thường — không kẹt ở trung tính.
          ...(data.userId === state.user?.id
            ? { currentTurnUserId: null, turnDeadline: 0 }
            : {}),
        };
      });
    });

    // Đợt 2: sự kiện từ chối từ CHÍNH THỨC từ server — chỉ socket vừa nộp
    // mới nhận được. Đây là nguồn lý do chính (message nguyên văn của
    // submitWord phía server); nó tới SAU life:lost của cùng lần nộp nên
    // luôn thắng cơ chế suy luận fallback bên dưới.
    socket.on('word:rejected', (data: any) => {
      // Đợt A: STALE_TURN = từ của lượt cũ đến quá muộn — KHÔNG phải
      // lỗi trừ mạng, không hiện như từ bị từ chối thông thường. Chỉ
      // hiện qua feed sự kiện để người chơi nộp lại ở lượt mới, và
      // dọn trạng thái chờ (từ đó không còn được phán quyết nữa).
      if (data?.code === 'STALE_TURN') {
        set({
          pendingWord: null,
          pendingLifelineWord: null,
          rejectedWord: null,
          rejectedCode: null,
          rejectionReason: null,
          rejectedMeta: null,
          eventFeed: 'Từ gửi quá muộn — lượt đã qua, hãy nộp lại ở lượt mới.',
          eventFeedKind: 'other',
        });
        return;
      }
      set((state) => {
        // Ba mã bị chặn theo luật phòng — dùng chung cho bộ đếm
        // chặn của Pha 1 và danh sách từ bị chặn của cầu nối FSRS
        // (mục 3) bên dưới.
        const isBlockedCode =
          data?.code === 'NOT_IN_SYSTEM' || data?.code === 'OUT_OF_LEVEL' || data?.code === 'NOT_LEMMA';
        const rejectedWord =
          typeof data?.word === 'string' && data.word ? data.word : state.pendingWord;
        // Mục 3: thu thập từ bị chặn của CHÍNH người chơi (sự kiện
        // này chỉ phát cho người nộp) cho màn tổng kết dựng tập ôn
        // FSRS. Khử trùng theo word (lần đầu thắng), trần 20; lemma
        // chỉ ghi khi server gửi kèm cho NOT_LEMMA.
        let myBlockedWords = state.myBlockedWords;
        if (
          isBlockedCode &&
          typeof rejectedWord === 'string' &&
          rejectedWord !== '' &&
          !state.myBlockedWords.some((e) => e.word === rejectedWord)
        ) {
          myBlockedWords = [
            ...state.myBlockedWords,
            {
              word: rejectedWord,
              code: data.code as string,
              ...(data?.code === 'NOT_LEMMA' && typeof data?.lemma === 'string' && data.lemma
                ? { lemma: data.lemma }
                : {}),
            },
          ].slice(0, 20);
        }
        return {
          rejectedWord,
          rejectedCode: typeof data?.code === 'string' ? data.code : null,
          rejectionReason:
            typeof data?.message === 'string' && data.message ? data.message : state.rejectionReason,
          pendingWord: null,
          pendingLifelineWord: null,
          // Pha 1: bài học kèm theo (chỉ ván có cấp, chỉ OUT_OF_LEVEL mới
          // có wordLevel/meaningVi; đường phao có viaLifeline: true).
          rejectedMeta: {
            wordLevel: typeof data?.wordLevel === 'string' ? data.wordLevel : null,
            meaningVi: typeof data?.meaningVi === 'string' ? data.meaningVi : null,
            viaLifeline: data?.viaLifeline === true,
          },
          myBlockedWords,
          // Pha 1: đếm lần nộp bị chặn trong lượt — các mã bị chặn theo
          // luật phòng (server đếm đúng các mã này, trần 3/lượt): hai mã
          // cũ + NOT_LEMMA của luật chỉ dạng gốc (27/10, ở ván có cấp nó
          // qua bộ đếm chặn như hai mã kia; message server đã chứa gợi ý
          // dạng gốc và được giữ nguyên ở rejectionReason ở trên);
          // các mã trừ mạng thật (sai chữ đầu/đã dùng/độ dài) không tính.
          ...(isBlockedCode
            ? { blockedAttemptsThisTurn: state.blockedAttemptsThisTurn + 1 }
            : {}),
        };
      });
    });

    // Pha 1: đứt chuỗi lớp 3 — chữ yêu cầu cạn từ nối tiếp trong pool,
    // server đã gieo hạt giống mở đoạn mới, KHÔNG ai bị trừ mạng. Sự
    // kiện phát từ startNextTurn, TRƯỚC 'turn:start' của lượt mới.
    socket.on('chain:broken', (data: any) => {
      set((state) => {
        const segment = typeof data?.segment === 'number' ? data.segment : state.currentSegment + 1;
        const chain: string[] = Array.isArray(data?.chain) ? data.chain : state.wordChain;
        return {
          wordChain: chain,
          requiredLetter: lastLetterOfChain(chain),
          currentSegment: segment,
          chainBreaks: state.chainBreaks + 1,
          chainMeta: alignChainMeta(state.chainMeta, chain, { segment }, state.currentSegment),
          chainBrokenNotice: {
            letter: typeof data?.letter === 'string' ? data.letter.toUpperCase() : '',
            segment,
            seedWord: typeof data?.seedWord === 'string' ? data.seedWord : '',
          },
          eventFeed: `Chuỗi đứt ở chữ ${typeof data?.letter === 'string' ? data.letter.toUpperCase() : ''} — bắt đầu đoạn ${segment} bằng từ “${typeof data?.seedWord === 'string' ? data.seedWord : ''}”, không ai bị phạt`,
          eventFeedKind: 'other' as const,
        };
      });
    });

    socket.on('life:lost', (data: any) => {
      set((state) => {
        const isMe = !!state.user && data.userId === state.user.id;
        const loser = state.players.find(p => p.id === data.userId);
        const loserName = isMe ? 'Bạn' : (loser?.displayName ?? 'Một người chơi');
        // P1-11: feed sự kiện phân biệt hết giờ vs nộp từ sai nhờ trường
        // reason server kèm theo ('timeout' | 'invalid_word').
        // P2-3: câu feed là VĂN BẢN thuần, không gắn emoji tiền tố —
        // trước đây 🔌 mang cả hai nghĩa "mất kết nối" lẫn "kết nối
        // lại" trong chính feed này (một ký hiệu hai nghĩa, E17).
        // Đợt A — chặn hậu kỳ banner hết giờ oan: timeout mang turnId
        // trùng lượt mà từ của chính mình VỪA được accepted (đã ghi ở
        // lastAcceptedTurnId) thì không hiện banner hết giờ nữa. Số
        // mạng vẫn cập nhật theo server (nguồn thật) — chỉ ức chế
        // phần HIỂN THỊ feed hết giờ của lượt đó.
        const suppressTimeoutFeed =
          isMe &&
          data.reason === 'timeout' &&
          typeof data.turnId === 'number' &&
          state.lastAcceptedTurnId !== null &&
          data.turnId === state.lastAcceptedTurnId &&
          state.lastAcceptedWord !== null;
        // Đợt A: lần mất mạng vì timeout ĐẦU TIÊN của chính mình
        // trong ván kèm câu giải thích luật hết giờ (luật mới 27/10:
        // mất mạng + chuyển lượt, chữ yêu cầu giữ nguyên);
        // các lần sau giữ câu ngắn như trước.
        const isFirstMyTimeout =
          isMe && data.reason === 'timeout' && !state.timeoutRuleExplained && !suppressTimeoutFeed;
        const eventFeed = data.reason === 'timeout'
          ? (isMe
              ? (isFirstMyTimeout
                  ? 'Hết giờ — mất 1 mạng. Lượt chuyển cho người chơi tiếp theo, chữ cái yêu cầu giữ nguyên.'
                  : 'Hết giờ — bạn mất 1 mạng')
              : `${loserName} hết giờ — mất 1 mạng`)
          : (isMe
              ? 'Từ không hợp lệ — bạn mất 1 mạng'
              // B-19 (Đợt B): bot thua theo reason 'invalid_word' thực ra
              // KHÔNG có "từ đã nộp" (không tìm được từ nối tiếp, hoặc
              // bot bỏ lượt) — server không gửi từ nào, nên câu chữ phải
              // trung thực là "không tìm được từ", không bịa từ sai.
              : (loser?.isBot
                  ? `${loserName} không tìm được từ — mất 1 mạng`
                  : `${loserName} nộp từ không hợp lệ — mất 1 mạng`));
        // Người chơi vừa có hoạt động trong trận — gỡ trạng thái hiện diện cũ.
        const presenceByPlayer = { ...state.presenceByPlayer };
        delete presenceByPlayer[data.userId];
        return {
          ...(isMe ? { myLives: data.livesRemaining } : {}),
          ...(isFirstMyTimeout ? { timeoutRuleExplained: true } : {}),
          // Fallback Đợt 1: mình vừa nộp một từ đang chờ mà lại mất mạng
          // → từ đó bị từ chối. Chỉ chạy khi 'word:rejected' chưa tới
          // (pendingWord còn nguyên); rejectionReason GIỮ null để
          // GameScreen tự suy lý do như trước. Sự kiện thật tới sau sẽ
          // ghi đè cả ba trường bằng code + message của server.
          ...(isMe && state.pendingWord && !suppressTimeoutFeed
            ? { rejectedWord: state.pendingWord, rejectedCode: null, rejectionReason: null, pendingWord: null }
            : {}),
          players: state.players.map(p =>
            p.id === data.userId ? { ...p, lives: data.livesRemaining } : p
          ),
          presenceByPlayer,
          // Khi bị chặn hậu kỳ: giữ nguyên feed hiện tại (không ghi
          // đè bằng banner hết giờ). Ngược lại ghi feed mới + loại của nó.
          ...(suppressTimeoutFeed
            ? {}
            : {
                eventFeed,
                // B-19 (Đợt B): feed mất mạng của NGƯỜI KHÁC mang loại
                // 'life_lost' để 'turn:start' kế tiếp dọn đi — trước đây
                // mang 'other' nên banner bám sang các lượt sau (audit).
                eventFeedKind: (data.reason === 'timeout'
                  ? 'timeout'
                  : (!isMe ? 'life_lost' : 'other')) as 'timeout' | 'life_lost' | 'other',
              }),
        };
      });
    });

    socket.on('player:eliminated', (data: any) => {
      set((state) => {
        const isMe = data.userId === state.user?.id;
        const player = state.players.find(p => p.id === data.userId);
        const name = isMe ? 'Bạn' : (player?.displayName ?? 'Một người chơi');
        const presenceByPlayer = { ...state.presenceByPlayer };
        // Bị loại sau một thời gian mất kết nối = đã rời trận hẳn.
        if (presenceByPlayer[data.userId] === 'disconnected') {
          presenceByPlayer[data.userId] = 'left';
        }
        return {
          players: state.players.map(p =>
            p.id === data.userId ? { ...p, lives: 0 } : p
          ),
          presenceByPlayer,
          eventFeed: isMe ? 'Bạn đã bị loại khỏi ván' : `${name} đã bị loại`,
          eventFeedKind: 'other' as const,
        };
      });
    });

    // P1-11: người chơi rời trận chủ động ('leave') hoặc mất kết nối
    // ('disconnect') — thẻ người chơi hiện trạng thái tương ứng.
    socket.on('player:left', (data: any) => {
      set((state) => {
        const isMe = data.userId === state.user?.id;
        const player = state.players.find(p => p.id === data.userId);
        const name = isMe ? 'Bạn' : (player?.displayName ?? 'Một người chơi');
        // Người rời/mất kết nối không còn trạng thái bận để hiển thị.
        const awayByPlayer = { ...state.awayByPlayer };
        delete awayByPlayer[data.userId];
        return {
          presenceByPlayer: {
            ...state.presenceByPlayer,
            [data.userId]: data.reason === 'leave' ? 'left' : 'disconnected',
          },
          awayByPlayer,
          eventFeed: data.reason === 'leave'
            ? `${name} đã rời trận`
            : `${name} đang mất kết nối`,
          eventFeedKind: 'other' as const,
        };
      });
    });

    socket.on('player:rejoined', (data: any) => {
      set((state) => {
        const presenceByPlayer = { ...state.presenceByPlayer };
        delete presenceByPlayer[data.userId];
        const player = state.players.find(p => p.id === data.userId);
        return {
          presenceByPlayer,
          eventFeed: `${player?.displayName ?? 'Một người chơi'} đã kết nối lại`,
          eventFeedKind: 'other' as const,
        };
      });
    });

    // P-away: trạng thái "đang bận" thuần hiển thị do server phát cho cả
    // phòng (gồm cả người gửi) — away=true thì ghi cờ, còn lại xoá hẳn.
    socket.on('player:away', (data: any) => {
      if (!data || typeof data.userId !== 'string') return;
      set((state) => {
        const awayByPlayer = { ...state.awayByPlayer };
        if (data.away === true) awayByPlayer[data.userId] = true;
        else delete awayByPlayer[data.userId];
        return { awayByPlayer };
      });
    });

    socket.on('hint:reveal', (data: any) => {
      set((state) => {
        // Pha 1: ván có cấp trả words dạng ĐỐI TƯỢNG { word, meaningVi,
        // phonetic } + cờ gợi ý học; ván luật cũ trả mảng chuỗi. Phân
        // biệt theo phần tử đầu để hai bề mặt hiển thị không lẫn nhau.
        const first = Array.isArray(data.words) ? data.words[0] : undefined;
        if (first && typeof first === 'object') {
          return {
            hintEntries: (data.words as any[]).map((w) => ({
              word: String(w.word ?? ''),
              meaningVi: typeof w.meaningVi === 'string' ? w.meaningVi : null,
              phonetic: typeof w.phonetic === 'string' ? w.phonetic : null,
            })),
            hintWords: [],
            hintLearning: data.learningHint === true,
            ...(typeof data.continuationCount === 'number'
              ? { continuationCount: data.continuationCount }
              : {}),
            hintsUsed: state.hintsUsed + 1,
          };
        }
        return {
          hintWords: data.words,
          hintEntries: null,
          hintLearning: false,
          hintsUsed: state.hintsUsed + 1,
        };
      });
    });

    socket.on('match:end', (data: any) => {
      set((state) => ({
        results: data.results,
        resultWordChain: data.wordChain,
        pendingWord: null,
        pendingLifelineWord: null,
        // Đợt 2: thời lượng ván vừa xong theo đồng hồ client (mốc
        // đặt ở 'match:start') — chỉ màn kết quả Daily dùng.
        resultDurationMs:
          state.matchStartedAt !== null ? Math.max(0, Date.now() - state.matchStartedAt) : null,
        // Pha 1: dữ kiện học của ván có cấp cho màn kết quả; ván luật
        // cũ không có hai trường này → giữ mảng rỗng / null.
        ...(Array.isArray(data.playedWords)
          ? { playedWords: data.playedWords as PlayedWordEntry[] }
          : {}),
        ...(data.gradedStats && typeof data.gradedStats === 'object'
          ? { gradedStats: data.gradedStats as GradedMatchStats }
          : {}),
        ...(isCefrLevelCap(data.levelCap) ? { levelCap: data.levelCap } : {}),
        // P2-13: người chơi đã rời ván sớm (leaveMatch) đang ở sảnh —
        // 'match:end' muộn của ván đã bỏ KHÔNG giật màn hình sang kết
        // quả; kết quả ván vẫn xem lại được ở Lịch sử trong Hồ sơ.
        ...(state.screen === 'game' ? { screen: 'results' as Screen } : {}),
      }));
      // Đợt 2: ván Daily vừa kết thúc → nạp lại tổng quan hôm nay
      // để màn kết quả đối chiếu "Kỷ lục hôm nay" với lượt vừa chơi
      // (kỷ lục lấy từ REST, không tự tính ở client).
      if (get().gameMode === 'daily_chain') {
        void get().loadDailyToday();
        // Ván thách đấu: nạp lại bảng thử thách để dòng so sánh ở
        // màn kết quả / màn thử thách thấy lượt vừa ghi.
        const challengeId = get().activeDaily?.challengeId ?? get().pendingChallengeId;
        if (challengeId) void get().loadChallenge(challengeId);
      }
    });

    socket.on('queue:joined', () => {
      set({ screen: 'queue' });
    });

    socket.on('room:created', (data: any) => {
      const user = get().user;
      set({
        screen: 'custom-lobby',
        roomCode: data.roomCode,
        roomPlayers: data.players,
        isHost: true,
        roomHostId: data.hostId ?? user?.id ?? null,
        // Pha 2: trần cấp của phòng vừa tạo (server cũ không gửi →
        // null = luật cũ).
        roomLevelCap: isCefrLevelCap(data.levelCap) ? data.levelCap : null,
        // Mục 2: nhịp của phòng vừa tạo; payload thiếu/sai → 'standard'.
        roomTurnPace: isTurnPace(data.turnPace) ? data.turnPace : 'standard',
        // Phòng theo chủ đề: key chủ đề của phòng vừa tạo; payload
        // thiếu / key ngoài danh sách tĩnh → null (không chủ đề).
        roomTopicKey: isRoomTopicKey(data.topicKey) ? data.topicKey : null,
        roomHostTransferNotice: null,
        socketError: null,
      });
    });

    socket.on('room:state', (data: any) => {
      const user = get().user;
      // Đợt B (B-11): server phát 'room:state' cho cả kênh phòng —
      // gồm cả socket của người VỪA rời (phía server, socket chỉ rời
      // kênh sau khi performRoomLeave phát snapshot mới). Snapshot đó
      // không còn chứa người rời; nếu cứ áp vô điều kiện, handler này
      // kéo họ từ sảnh trở lại phòng chờ với danh sách đã trừ mình —
      // đúng hiện tượng "bấm Rời phòng lần 1 không thoát, phải bấm
      // lần 2" của audit. Snapshot không còn mình = tiếng vọng của
      // chính lần rời của mình → BỎ QUA hẳn.
      if (
        Array.isArray(data?.players) &&
        user &&
        !data.players.some((p: any) => p?.id === user.id)
      ) {
        return;
      }
      set({
        screen: 'custom-lobby',
        roomCode: data.roomCode,
        roomPlayers: data.players,
        isHost: data.hostId === user?.id,
        roomHostId: data.hostId ?? null,
        // Pha 2: trần cấp của phòng (người vào sau thấy ngay ở phòng
        // chờ); server cũ không gửi → null = luật cũ.
        roomLevelCap: isCefrLevelCap(data.levelCap) ? data.levelCap : null,
        // Mục 2: nhịp của phòng (cả phòng thấy ở phòng chờ + trong
        // ván); payload thiếu/sai → 'standard' theo hợp đồng đợt này.
        roomTurnPace: isTurnPace(data.turnPace) ? data.turnPace : 'standard',
        // Phòng theo chủ đề: key chủ đề của phòng (mọi người trong
        // phòng thấy ở phòng chờ + trong ván); payload thiếu / key
        // ngoài danh sách tĩnh → null.
        roomTopicKey: isRoomTopicKey(data.topicKey) ? data.topicKey : null,
        socketError: null,
      });
    });

    // Đợt B (B-12): server phát 'room:host_transferred'
    // { roomCode, previousHostId, newHostId } khi chủ phòng rời phòng
    // chờ và quyền chủ phòng chuyển cho người còn lại VÀO PHÒNG SỚM
    // NHẤT (room.ts: players[0] sau khi gỡ người rời). Cập nhật host
    // ngay tại đây — không phụ thuộc thứ tự tới của 'room:state' đi
    // kèm — để chủ phòng mới thấy nút Bắt đầu (CustomLobbyScreen bám
    // theo isHost), đồng thời chốt thông báo cho phòng chờ. Tên tra
    // trong danh sách HIỆN TẠI vì 'room:state' mới có thể đã gỡ người
    // rời khỏi roomPlayers.
    socket.on('room:host_transferred', (data: any) => {
      if (!data || typeof data.newHostId !== 'string') return;
      const state = get();
      if (state.roomCode && data.roomCode && data.roomCode !== state.roomCode) return;
      // Người rời chính là mình thì không cần thông báo (mình đã về sảnh).
      if (data.previousHostId && state.user && data.previousHostId === state.user.id) return;
      const nameOf = (id: unknown, fallback: string) =>
        state.roomPlayers.find((p) => p.id === id)?.displayName ?? fallback;
      set({
        roomHostId: data.newHostId,
        isHost: data.newHostId === state.user?.id,
        roomHostTransferNotice: {
          previousHostName: nameOf(data.previousHostId, 'Chủ phòng cũ'),
          newHostName: nameOf(data.newHostId, 'Một người chơi'),
        },
      });
    });

    socket.on('chat:message', (data: ChatMessage) => {
      if (data.channel === 'global') {
        set((state) => ({
          globalMessages: [...state.globalMessages.slice(-99), data],
        }));
      } else {
        set((state) => ({
          roomMessages: [...state.roomMessages.slice(-99), data],
        }));
      }
    });

    // P0-2: trước đây handler này chỉ console.error nên mọi lỗi server
    // (sai mã phòng, phòng đầy, gợi ý thất bại, chưa đăng ký…) đều bị nuốt.
    // Nay hứng vào socketError để các màn hình hiển thị tại chỗ theo code.
    // Các code thật phía server (server/src/game/index.ts): UNAUTHORIZED,
    // VALIDATION_ERROR, NOT_REGISTERED, ROOM_NOT_FOUND, ROOM_FULL,
    // ROOM_IN_PROGRESS, NOT_HOST, ALREADY_STARTED, HINT_FAILED.
    socket.on('error', (data: any) => {
      console.error('[WordChain Socket Error]', data);
      // Pha 1: pool cấp chưa nạp xong mà người chơi đã xin vào ván
      // theo cấp → đừng để họ kẹt ở màn hình chờ: kéo về sảnh,
      // LobbyScreen đọc socketError.code === 'POOL_NOT_READY' để hiện
      // thông báo thân thiện kèm nút thử lại. Pha 3: áp cho CẢ HAI
      // mode hàng đợi (Học từ mới và Đấu hạng bracket) — cả hai cùng
      // bị server từ chối sạch bằng mã này khi pool chưa sẵn sàng.
      const poolNotReady = data?.code === 'POOL_NOT_READY';
      // Đợt 2: hai mã gác cổng của đường Daily/thách đấu — người
      // chơi đang kẹt ở màn chờ thì kéo về nơi có ngữ cảnh để đọc
      // lỗi qua socketError: ALREADY_IN_GAME → sảnh; CHALLENGE_
      // NOT_FOUND → màn thử thách (nơi hiện lỗi) hoặc sảnh nếu
      // không còn ngữ cảnh thử thách.
      const alreadyInGame = data?.code === 'ALREADY_IN_GAME';
      const challengeNotFound = data?.code === 'CHALLENGE_NOT_FOUND';
      set((state) => ({
        socketError: {
          code: typeof data?.code === 'string' ? data.code : 'UNKNOWN',
          message:
            typeof data?.message === 'string' && data.message
              ? data.message
              : 'Đã xảy ra lỗi. Vui lòng thử lại.',
        },
        ...(poolNotReady && state.screen === 'queue'
          ? { screen: 'lobby' as Screen }
          : {}),
        ...(alreadyInGame && state.screen === 'queue'
          ? { screen: 'lobby' as Screen }
          : {}),
        ...(challengeNotFound && state.screen === 'queue'
          ? {
              screen: (state.pendingChallengeId ? 'challenge' : 'lobby') as Screen,
            }
          : {}),
      }));
    });
  },
}));
