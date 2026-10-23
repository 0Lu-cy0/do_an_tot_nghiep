/**
 * Zustand store for Word Chain module
 * Manages all state: screen navigation, user, game, chat, socket connection
 * Spec: Section 8.1
 */

import { create } from 'zustand';
import { io, Socket } from 'socket.io-client';
import { useAuthStore, type Account } from './useAuthStore';
import { DEFAULT_AVATAR } from '../lib/avatarOptions';

// ─── Types ──────────────────────────────────────────────────

export type Screen = 'login' | 'lobby' | 'queue' | 'game' | 'results' | 'profile' | 'custom-room' | 'custom-lobby';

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
  players: Array<GamePlayer & { eliminated: boolean; wordsCount: number }>;
  currentPlayerId: string | null;
  deadline: number;
  /** T-5: số gợi ý người chơi (chính chủ socket nhận snapshot) đã dùng —
   *  cộng thêm phía server; server cũ không gửi thì giữ nguyên số hiện tại. */
  hintsUsed?: number;
  /** Trường cộng thêm phía server (bản cũ không có): chữ cái bắt buộc,
   *  thời lượng thật của lượt và mốc giờ server tại lúc phát snapshot. */
  requiredLetter?: string | null;
  turnDurationMs?: number;
  serverNow?: number;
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
  return lastWord.charAt(lastWord.length - 1).toUpperCase();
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
}

export interface ChatMessage {
  channel: 'global' | 'room';
  from: { id: string; displayName: string; avatar: string };
  message: string;
  ts: number;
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
  myLives: number;
  gameMode: string | null;
  hintsUsed: number;
  hintWords: string[];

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
  // Feed sự kiện trong trận (P1-11): dòng text sự kiện gần nhất, hiện
  // ngay trên ô nhập ở GameScreen với aria-live="polite".
  eventFeed: string | null;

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

  // Leaderboard
  leaderboard: LeaderboardEntry[];
  // P2-14: lỗi tải bảng xếp hạng phải tới được người dùng — trước đây
  // loadLeaderboard nuốt lỗi im lặng (chỉ console.error / return sớm)
  // nên sảnh và hồ sơ chỉ hiện "Chưa có dữ liệu" giả.
  leaderboardError: string | null;
  myRank: { rank: number; rp: number } | null;
  loadLeaderboard: () => Promise<void>;

  // Match history  
  matchHistory: MatchHistoryItem[];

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

async function apiGet(path: string) {
  return fetch(`${API_BASE}${path}`, { credentials: 'include' });
}

// ─── Store ──────────────────────────────────────────────────

export const useWordChainStore = create<WordChainState>((set, get) => ({
  // Navigation
  screen: 'login',
  setScreen: (screen) => set({ screen }),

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
  myLives: 3,
  gameMode: null,
  hintsUsed: 0,
  hintWords: [],
  pendingWord: null,
  rejectedWord: null,
  rejectedCode: null,
  rejectionReason: null,
  clearRejectedWord: () => set({ rejectedWord: null, rejectedCode: null, rejectionReason: null }),
  presenceByPlayer: {},
  eventFeed: null,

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

  // Match history
  matchHistory: [],

  // Actions
  joinSoloQueue: () => {
    const { socket, user } = get();
    if (!socket || !user) return;
    socket.emit('queue:join', { userId: user.id, mode: 'solo_rank' });
    set({ screen: 'queue', gameMode: 'solo_rank' });
  },

  leaveQueue: () => {
    const socket = get().socket;
    if (socket) socket.emit('queue:leave');
    set({ screen: 'lobby' });
  },

  joinVocabPractice: () => {
    const { socket, user } = get();
    if (!socket || !user) return;
    socket.emit('queue:join', { userId: user.id, mode: 'vocab_practice' });
    // P1-13 (E9): chuyển NGAY sang màn hình chờ như joinSoloQueue —
    // trước đây chỉ emit mà không đổi màn hình nên nút "Học từ mới"
    // bấm như không bấm, người chơi đứng yên ở sảnh tới khi
    // 'match:start' về (hoặc kẹt hẳn nếu sự kiện đó lỗi).
    set({ screen: 'queue', gameMode: 'vocab_practice' });
  },

  createCustomRoom: () => {
    const { socket, user } = get();
    if (!socket || !user) return;
    set({ socketError: null });
    socket.emit('room:create', { userId: user.id });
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
    set({ pendingWord: word, rejectedWord: null, rejectedCode: null, rejectionReason: null, socketError: null });
    socket.emit('word:submit', { matchId, word });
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
      myLives: 3,
      gameMode: null,
      results: [],
      resultWordChain: [],
      roomCode: null,
      roomPlayers: [],
      isHost: false,
      roomHostId: null,
      hintsUsed: 0,
      hintWords: [],
      pendingWord: null,
      rejectedWord: null,
      rejectedCode: null,
      rejectionReason: null,
      presenceByPlayer: {},
      eventFeed: null,
      socketError: null,
    });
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
      set({
        screen: 'game',
        matchId: data.matchId,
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
        eventFeed: null,
        socketError: null,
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
      set({
        lastMatchState: data,
        screen: 'game',
        matchId: data.matchId,
        gameMode: data.mode,
        roomCode: data.roomCode ?? get().roomCode,
        wordChain: data.wordChain || [],
        players: data.players,
        currentTurnUserId: data.currentPlayerId,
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
      });
    });

    socket.on('turn:start', (data: any) => {
      set((state) => {
        // Người tới lượt chắc chắn đang hiện diện — gỡ trạng thái rời/mất
        // kết nối nếu còn sót.
        const presenceByPlayer = { ...state.presenceByPlayer };
        delete presenceByPlayer[data.userId];
        return {
          currentTurnUserId: data.userId,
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
          // P2-13 (E10): gợi ý thuộc về lượt trước — đổi lượt là xoá,
          // tránh gợi ý cũ (theo chữ cái cuối cũ) nằm lại gây hiểu nhầm.
          hintWords: [],
          // Ghi nhận của Đội Kiểm chứng Đợt 1: lượt đã sang NGƯỜI KHÁC thì
          // từ đang chờ của mình không còn được phán quyết nữa — xoá
          // pendingWord để một life:lost muộn (hết giờ ở lượt sau) không
          // bị gán nhầm cho từ đang chờ cũ.
          ...(data.userId !== state.user?.id && state.pendingWord
            ? { pendingWord: null }
            : {}),
        };
      });
    });

    socket.on('word:accepted', (data: any) => {
      set((state) => {
        const presenceByPlayer = { ...state.presenceByPlayer };
        delete presenceByPlayer[data.userId];
        return {
          wordChain: data.chain,
          // Chuỗi đầy đủ do server gửi → chữ cái bắt buộc mới suy từ
          // chính dữ liệu server này (không phải chain tự dựng ở client).
          requiredLetter: lastLetterOfChain(data.chain || []),
          presenceByPlayer,
          // Chuỗi vừa đổi → chữ cái yêu cầu đổi → gợi ý đang hiện (nếu
          // có) không còn đúng nữa, xoá ngay thay vì chờ đổi lượt (P2-13).
          hintWords: [],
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
      set((state) => ({
        rejectedWord:
          typeof data?.word === 'string' && data.word ? data.word : state.pendingWord,
        rejectedCode: typeof data?.code === 'string' ? data.code : null,
        rejectionReason:
          typeof data?.message === 'string' && data.message ? data.message : state.rejectionReason,
        pendingWord: null,
      }));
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
        const eventFeed = data.reason === 'timeout'
          ? (isMe ? 'Hết giờ — bạn mất 1 mạng' : `${loserName} hết giờ — mất 1 mạng`)
          : (isMe ? 'Từ không hợp lệ — bạn mất 1 mạng' : `${loserName} nộp từ không hợp lệ — mất 1 mạng`);
        // Người chơi vừa có hoạt động trong trận — gỡ trạng thái hiện diện cũ.
        const presenceByPlayer = { ...state.presenceByPlayer };
        delete presenceByPlayer[data.userId];
        return {
          ...(isMe ? { myLives: data.livesRemaining } : {}),
          // Fallback Đợt 1: mình vừa nộp một từ đang chờ mà lại mất mạng
          // → từ đó bị từ chối. Chỉ chạy khi 'word:rejected' chưa tới
          // (pendingWord còn nguyên); rejectionReason GIỮ null để
          // GameScreen tự suy lý do như trước. Sự kiện thật tới sau sẽ
          // ghi đè cả ba trường bằng code + message của server.
          ...(isMe && state.pendingWord
            ? { rejectedWord: state.pendingWord, rejectedCode: null, rejectionReason: null, pendingWord: null }
            : {}),
          players: state.players.map(p =>
            p.id === data.userId ? { ...p, lives: data.livesRemaining } : p
          ),
          presenceByPlayer,
          eventFeed,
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
        return {
          presenceByPlayer: {
            ...state.presenceByPlayer,
            [data.userId]: data.reason === 'leave' ? 'left' : 'disconnected',
          },
          eventFeed: data.reason === 'leave'
            ? `${name} đã rời trận`
            : `${name} đang mất kết nối`,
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
        };
      });
    });

    socket.on('hint:reveal', (data: any) => {
      set((state) => ({
        hintWords: data.words,
        hintsUsed: state.hintsUsed + 1,
      }));
    });

    socket.on('match:end', (data: any) => {
      set((state) => ({
        results: data.results,
        resultWordChain: data.wordChain,
        pendingWord: null,
        // P2-13: người chơi đã rời ván sớm (leaveMatch) đang ở sảnh —
        // 'match:end' muộn của ván đã bỏ KHÔNG giật màn hình sang kết
        // quả; kết quả ván vẫn xem lại được ở Lịch sử trong Hồ sơ.
        ...(state.screen === 'game' ? { screen: 'results' as Screen } : {}),
      }));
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
        socketError: null,
      });
    });

    socket.on('room:state', (data: any) => {
      const user = get().user;
      set({
        screen: 'custom-lobby',
        roomCode: data.roomCode,
        roomPlayers: data.players,
        isHost: data.hostId === user?.id,
        roomHostId: data.hostId ?? null,
        socketError: null,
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
      set({
        socketError: {
          code: typeof data?.code === 'string' ? data.code : 'UNKNOWN',
          message:
            typeof data?.message === 'string' && data.message
              ? data.message
              : 'Đã xảy ra lỗi. Vui lòng thử lại.',
        },
      });
    });
  },
}));
