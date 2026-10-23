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

export type Screen = 'login' | 'lobby' | 'queue' | 'game' | 'results' | 'reading' | 'profile' | 'custom-room' | 'custom-lobby';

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
}

export interface MatchResult {
  userId: string;
  isBot: boolean;
  placement: number;
  wordsCount: number;
  rpBefore?: number;
  rpDelta?: number;
  rpAfter?: number;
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

  // Socket error surface (P0-2): sự kiện 'error' {code, message} từ server
  // được hứng vào state này để hiển thị tại chỗ thay vì chỉ console.error.
  socketError: { code: string; message: string } | null;
  clearSocketError: () => void;

  // User
  user: UserProfile | null;
  setUser: (user: UserProfile) => void;
  loadUser: () => Promise<boolean>;
  updateUser: (displayName: string, avatar: string) => Promise<{ ok: boolean; error?: string }>;

  // Game state
  matchId: string | null;
  /** Snapshot thô gần nhất từ sự kiện 'match:state' (resync khi reconnect). */
  lastMatchState: MatchStateSnapshot | null;
  players: GamePlayer[];
  wordChain: string[];
  currentTurnUserId: string | null;
  turnDeadline: number;
  myLives: number;
  gameMode: string | null;
  hintsUsed: number;
  hintWords: string[];

  // Nộp từ (P0-2): từ đang chờ server phán quyết và từ vừa bị từ chối.
  // Server KHÔNG phát 'error' cho word:submit bị từ chối (handler bỏ qua
  // kết quả submitWord) — tín hiệu duy nhất là 'word:accepted' (chấp nhận)
  // hoặc 'life:lost' của chính mình (từ chối, vì mọi từ sai đều mất 1 mạng).
  pendingWord: string | null;
  rejectedWord: string | null;
  clearRejectedWord: () => void;

  // Results
  results: MatchResult[];
  resultWordChain: string[];

  // Chat
  globalMessages: ChatMessage[];
  roomMessages: ChatMessage[];
  sendChat: (channel: 'global' | 'room', message: string, roomCode?: string) => void;

  // Custom room
  roomCode: string | null;
  roomPlayers: GamePlayer[];
  isHost: boolean;

  // Leaderboard
  leaderboard: LeaderboardEntry[];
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
  startCustomRoom: () => void;
  submitWord: (word: string) => void;
  requestHint: () => void;
  returnToLobby: () => void;

  // Internal
  _setupSocketListeners: () => void;
  _fetchProfile: (profileId: string) => Promise<boolean>;
  _loadAccountUser: (account: Account) => Promise<boolean>;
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
// khi POST /users và đối chiếu token version; không còn danh tính khách.
// Id hồ sơ tài khoản lưu ở khóa riêng kèm id tài khoản sở hữu — tránh
// nạp nhầm hồ sơ khi đăng nhập tài khoản khác trên cùng một trình duyệt.
export const ACCOUNT_PROFILE_ID_KEY = 'app:accountProfileId';
export const ACCOUNT_PROFILE_FOR_KEY = 'app:accountProfileFor';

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
  socketError: null,
  clearSocketError: () => set({ socketError: null }),

  connectSocket: () => {
    const existing = get().socket;
    if (existing?.connected) return;

    // Ưu tiên VITE_GAME_SERVER_URL nếu được cấu hình; nếu không, kết nối
    // cùng origin để Vite proxy /socket.io -> http://localhost:3001
    // (game Word Chain chạy ngay trong server chính, xem vite.config.ts)
    // — tránh hardcode localhost khi deploy.
    const gameServerUrl = import.meta.env.VITE_GAME_SERVER_URL as string | undefined;
    const socketOptions = {
      transports: ['websocket', 'polling'] as ('websocket' | 'polling')[],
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

  loadUser: async () => {
    // Chính sách mức chặt: không có tài khoản thì không có hồ sơ game —
    // trả false ngay, không fetch, không nối socket. Route /word-chain
    // nằm sau guard nên màn hình dự phòng chỉ còn là lớp an toàn cuối.
    const account = useAuthStore.getState().account;
    if (!account) return false;
    return get()._loadAccountUser(account);
  },

  _fetchProfile: async (profileId) => {
    try {
      const res = await apiGet(`/users/${profileId}`);
      if (!res.ok) return false;

      const data = await res.json();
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
        screen: 'lobby',
      });

      // Vừa đổi tài khoản: socket hiện tại đang đăng ký theo hồ sơ cũ —
      // ngắt để connectSocket tạo phiên mới và user:register chạy lại
      // với hồ sơ vừa nạp.
      if (previousId && previousId !== user.id && get().socket) {
        get().disconnectSocket();
      }

      // Connect socket after user loaded
      get().connectSocket();
      return true;
    } catch {
      return false;
    }
  },

  _loadAccountUser: async (account) => {
    // Các lần nạp sau khi đã biết id hồ sơ của ĐÚNG tài khoản này: nạp
    // thẳng bằng GET, KHÔNG POST lại giá trị tài khoản — nếu không, tên/
    // avatar người dùng vừa sửa ngay trong game (ProfileScreen) sẽ bị
    // ghi đè ngược về giá trị phía tài khoản ở lần vào Word Chain sau.
    const storedProfileId = localStorage.getItem(ACCOUNT_PROFILE_ID_KEY);
    const storedFor = localStorage.getItem(ACCOUNT_PROFILE_FOR_KEY);
    if (storedProfileId && storedFor === account.id) {
      if (await get()._fetchProfile(storedProfileId)) return true;
      // Hồ sơ không còn nạp được — rơi xuống resolve lại qua POST.
    }

    // Resolve lần đầu sau đăng nhập: POST /users KHÔNG kèm id khách.
    // Server tự nhận diện tài khoản từ cookie auth_token
    // (credentials: 'include') và trả hồ sơ game liên kết (WC-17).
    // displayName/avatar gửi lên là giá trị HIỆN TẠI của tài khoản lấy
    // từ state auth (đồng bộ từ GET /api/auth/me / login / register) —
    // tuyệt đối không gửi tên "Khách_xxxx" hay dữ liệu khách lên, vì
    // handler sẽ UPDATE hồ sơ tài khoản theo đúng các giá trị này.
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
      localStorage.setItem(ACCOUNT_PROFILE_ID_KEY, data.id);
      localStorage.setItem(ACCOUNT_PROFILE_FOR_KEY, account.id);
      return get()._fetchProfile(data.id);
    } catch {
      return false;
    }
  },

  updateUser: async (displayName, avatar) => {
    // Cập nhật hồ sơ game đang hiển thị qua POST /users — server resolve
    // hồ sơ liên kết theo cookie phiên tài khoản (auth_token) và UPDATE
    // display_name + avatar của chính hồ sơ đó.
    try {
      const account = useAuthStore.getState().account;
      const res = await fetch(`${API_BASE}/users`, {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ displayName, avatar }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        const message = (data as { error?: { message?: unknown } } | null)?.error?.message;
        return {
          ok: false,
          error: typeof message === 'string' && message
            ? message
            : 'Cập nhật hồ sơ thất bại. Vui lòng thử lại.',
        };
      }

      // Phản hồi POST chỉ có core fields (không có wins/bestStreak/
      // totalWords) — hợp nhất lên user hiện tại để không mất thống kê
      // đang hiển thị trên ProfileScreen.
      set((state) => ({
        user: state.user
          ? {
              ...state.user,
              id: data.id,
              displayName: data.displayName,
              avatar: data.avatar,
              rp: data.rp,
              tier: data.tier,
              level: data.level,
              rankName: data.rankName,
              progress: data.progress,
            }
          : state.user,
      }));

      // Đồng bộ khóa hồ sơ tài khoản để các lần nạp sau không quay về
      // tên cũ / hồ sơ cũ.
      if (account) {
        localStorage.setItem(ACCOUNT_PROFILE_ID_KEY, data.id);
        localStorage.setItem(ACCOUNT_PROFILE_FOR_KEY, account.id);
      }

      // Đang kết nối game: đăng ký lại danh tính để người chơi khác thấy
      // tên/avatar mới ngay trong phiên, không phải chờ reconnect.
      const socket = get().socket;
      if (socket?.connected) {
        socket.emit('user:register', {
          userId: data.id,
          displayName: data.displayName,
          avatar: data.avatar,
        });
      }
      return { ok: true };
    } catch {
      return { ok: false, error: 'Lỗi kết nối máy chủ. Vui lòng thử lại.' };
    }
  },

  // Game state
  matchId: null,
  lastMatchState: null,
  players: [],
  wordChain: [],
  currentTurnUserId: null,
  turnDeadline: 0,
  myLives: 3,
  gameMode: null,
  hintsUsed: 0,
  hintWords: [],
  pendingWord: null,
  rejectedWord: null,
  clearRejectedWord: () => set({ rejectedWord: null }),

  // Results
  results: [],
  resultWordChain: [],

  // Chat
  globalMessages: [],
  roomMessages: [],
  sendChat: (channel, message, roomCode) => {
    const socket = get().socket;
    if (!socket) return;
    socket.emit('chat:send', { channel, roomCode, message });
  },

  // Custom room
  roomCode: null,
  roomPlayers: [],
  isHost: false,

  // Leaderboard
  leaderboard: [],
  myRank: null,
  loadLeaderboard: async () => {
    const user = get().user;
    try {
      const url = user ? `/leaderboard?userId=${user.id}` : '/leaderboard';
      const res = await apiGet(url);
      if (!res.ok) return;
      const data = await res.json();
      set({
        leaderboard: data.top,
        myRank: data.me,
      });
    } catch (err) {
      console.error('Load leaderboard error:', err);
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
    set({ gameMode: 'vocab_practice' });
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

  startCustomRoom: () => {
    const { socket, roomCode } = get();
    if (!socket || !roomCode) return;
    socket.emit('room:start', { roomCode });
  },

  submitWord: (word) => {
    const { socket, matchId } = get();
    if (!socket || !matchId) return;
    // Giữ từ ở trạng thái chờ phán quyết (P0-2): GameScreen chỉ xoá ô nhập
    // khi 'word:accepted' xác nhận, và giữ nguyên từ để sửa khi bị từ chối.
    set({ pendingWord: word, rejectedWord: null, socketError: null });
    socket.emit('word:submit', { matchId, word });
  },

  requestHint: () => {
    const { socket, matchId } = get();
    if (!socket || !matchId) return;
    set({ socketError: null });
    socket.emit('hint:request', { matchId });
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
      myLives: 3,
      gameMode: null,
      results: [],
      resultWordChain: [],
      roomCode: null,
      roomPlayers: [],
      isHost: false,
      hintsUsed: 0,
      hintWords: [],
      pendingWord: null,
      rejectedWord: null,
      socketError: null,
    });
    // Refresh user profile
    get().loadUser();
  },

  // Socket event listeners
  _setupSocketListeners: () => {
    const socket = get().socket;
    if (!socket) return;

    socket.on('match:start', (data: any) => {
      set({
        screen: 'game',
        matchId: data.matchId,
        lastMatchState: null,
        players: data.players,
        wordChain: data.wordChain || [],
        myLives: 3,
        gameMode: data.mode,
        hintsUsed: 0,
        hintWords: [],
        roomMessages: [],
        pendingWord: null,
        rejectedWord: null,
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
        ...(me ? { myLives: me.lives } : {}),
      });
    });

    socket.on('turn:start', (data: any) => {
      set({
        currentTurnUserId: data.userId,
        turnDeadline: data.deadline,
      });
    });

    socket.on('word:accepted', (data: any) => {
      set((state) => ({
        wordChain: data.chain,
        // P0-2: từ của mình được chấp nhận → hết trạng thái chờ, GameScreen
        // theo đó mới xoá ô nhập.
        ...(state.pendingWord && data.userId === get().user?.id && data.word === state.pendingWord
          ? { pendingWord: null }
          : {}),
      }));
    });

    socket.on('life:lost', (data: any) => {
      const user = get().user;
      if (user && data.userId === user.id) {
        set((state) => ({
          myLives: data.livesRemaining,
          // P0-2: mình vừa nộp một từ đang chờ mà lại mất mạng → từ đó bị
          // từ chối (mọi nhánh sai của submitWord phía server đều trừ mạng;
          // server không phát sự kiện lỗi riêng cho word:submit). Giữ lại
          // từ để GameScreen hiện lý do và cho người chơi sửa.
          ...(state.pendingWord
            ? { rejectedWord: state.pendingWord, pendingWord: null }
            : {}),
        }));
      }
      // Update player lives
      set((state) => ({
        players: state.players.map(p =>
          p.id === data.userId ? { ...p, lives: data.livesRemaining } : p
        ),
      }));
    });

    socket.on('player:eliminated', (data: any) => {
      set((state) => ({
        players: state.players.map(p =>
          p.id === data.userId ? { ...p, lives: 0 } : p
        ),
      }));
    });

    socket.on('hint:reveal', (data: any) => {
      set((state) => ({
        hintWords: data.words,
        hintsUsed: state.hintsUsed + 1,
      }));
    });

    socket.on('match:end', (data: any) => {
      set({
        screen: 'results',
        results: data.results,
        resultWordChain: data.wordChain,
        pendingWord: null,
      });
    });

    socket.on('queue:joined', () => {
      set({ screen: 'queue' });
    });

    socket.on('room:created', (data: any) => {
      set({
        screen: 'custom-lobby',
        roomCode: data.roomCode,
        roomPlayers: data.players,
        isHost: true,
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
