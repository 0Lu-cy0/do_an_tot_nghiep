/**
 * Zustand store for Word Chain module
 * Manages all state: screen navigation, user, game, chat, socket connection
 * Spec: Section 8.1
 */

import { create } from 'zustand';
import { io, Socket } from 'socket.io-client';
import { createId } from '@paralleldrive/cuid2';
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

  // User
  user: UserProfile | null;
  setUser: (user: UserProfile) => void;
  loadUser: () => Promise<boolean>;
  createUser: (displayName: string, avatar: string) => Promise<boolean>;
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

// ─── Guest JWT cho Socket.IO (Impl-11 / WC-01) ──────────────
// Backend POST /api/wordchain/users trả guest JWT trong body (trường `token`,
// null nếu hồ sơ thuộc tài khoản thật — khi đó phiên nằm ở cookie auth_token).
// Game-server chỉ xác thực danh tính từ token trong handshake auth hoặc từ
// cookie; userId client tự khai trong các sự kiện bị bỏ qua hoàn toàn.
// Token được lưu ở localStorage để App.tsx / store dùng chung, TUYỆT ĐỐI
// không log ra console.
export const GUEST_TOKEN_KEY = 'app:guestToken';

// ─── Hồ sơ game gắn tài khoản ───────────────────────────────
// Khi đã đăng nhập, Word Chain dùng hồ sơ game LIÊN KẾT với tài khoản
// (server tự resolve qua cookie auth_token khi POST /users), KHÔNG dùng
// hồ sơ khách 'app:guestId'. Id hồ sơ tài khoản lưu ở khóa riêng kèm id
// tài khoản sở hữu — tránh nạp nhầm hồ sơ khi đăng nhập tài khoản khác
// trên cùng một trình duyệt.
export const ACCOUNT_PROFILE_ID_KEY = 'app:accountProfileId';
export const ACCOUNT_PROFILE_FOR_KEY = 'app:accountProfileFor';

function saveGuestToken(token: unknown) {
  if (typeof token === 'string' && token.length > 0) {
    localStorage.setItem(GUEST_TOKEN_KEY, token);
  }
}

function readGuestToken(): string | null {
  try {
    return localStorage.getItem(GUEST_TOKEN_KEY);
  } catch {
    return null;
  }
}

async function apiPost(path: string, body: object) {
  const guestId = localStorage.getItem('app:guestId');
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (guestId) {
    headers['X-Guest-Id'] = guestId;
  }
  const res = await fetch(`${API_BASE}${path}`, {
    method: 'POST',
    headers,
    // Gửi kèm cookie (guest JWT / phiên tài khoản) để server xác thực
    // bằng cookie như kênh chính; header X-Guest-Id ở trên giữ nguyên
    // làm đường tương thích chuyển đổi.
    credentials: 'include',
    body: JSON.stringify(body),
  });
  return res;
}

async function apiGet(path: string) {
  const guestId = localStorage.getItem('app:guestId');
  const headers: Record<string, string> = {};
  if (guestId) {
    headers['X-Guest-Id'] = guestId;
  }
  return fetch(`${API_BASE}${path}`, { headers, credentials: 'include' });
}

// ─── Store ──────────────────────────────────────────────────

export const useWordChainStore = create<WordChainState>((set, get) => ({
  // Navigation
  screen: 'login',
  setScreen: (screen) => set({ screen }),

  // Socket
  socket: null,
  connected: false,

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
      // Impl-11 (WC-01): game-server xác thực JWT ngay trong handshake.
      // - withCredentials: true để handshake mang cookie auth_token — đường
      //   chính cho user tài khoản (POST /users trả token = null với họ,
      //   phiên nằm ở cookie) và là đường dự phòng cho khách.
      // - auth dạng callback: socket.io-client gọi lại trước MỖI lần
      //   connect/reconnect, nên token gửi đi luôn là bản mới nhất trong
      //   localStorage (kể cả khi token được cấp lại sau lúc socket đã tạo).
      withCredentials: true,
      auth: (cb: (data: object) => void) => {
        // Đã đăng nhập tài khoản: KHÔNG gửi guest token. Game-server ưu
        // tiên handshake.auth.token HƠN cookie auth_token
        // (server/src/game/auth.ts), nên gửi guest token cũ trong
        // localStorage sẽ làm socket đăng ký nhầm danh tính khách dù
        // REST đã dùng hồ sơ tài khoản. Để trống để server xác thực
        // bằng cookie của tài khoản (withCredentials ở trên).
        if (useAuthStore.getState().account) {
          cb({});
          return;
        }
        const token = readGuestToken();
        cb(token ? { token } : {});
      },
    };
    const socket = gameServerUrl ? io(gameServerUrl, socketOptions) : io(socketOptions);

    socket.on('connect', () => {
      set({ connected: true });
      const user = get().user;
      if (user) {
        // Danh tính được server lấy từ JWT của handshake (auth callback ở
        // connectSocket), userId trong payload chỉ còn tính tham khảo —
        // server bỏ qua và dùng profileId trong token (WC-01). Sau register,
        // nếu đang reconnect giữa trận, server trả thêm 'match:state'.
        socket.emit('user:register', {
          userId: user.id,
          displayName: user.displayName,
          avatar: user.avatar,
        });
      }
    });

    socket.on('disconnect', () => {
      set({ connected: false });
    });

    set({ socket });
    get()._setupSocketListeners();
  },

  disconnectSocket: () => {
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
    // Danh tính ưu tiên theo trạng thái đăng nhập hiện tại:
    // - Đã đăng nhập → hồ sơ game LIÊN KẾT với tài khoản (_loadAccountUser).
    // - Chưa đăng nhập → hồ sơ khách 'app:guestId' như hành vi cũ.
    const account = useAuthStore.getState().account;
    if (account) {
      return get()._loadAccountUser(account);
    }
    const storedId = localStorage.getItem('app:guestId');
    if (!storedId) return false;
    return get()._fetchProfile(storedId);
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

      // Vừa đổi danh tính (khách ↔ tài khoản, hoặc đổi tài khoản): socket
      // hiện tại đang đăng ký theo hồ sơ cũ — ngắt để connectSocket tạo
      // phiên mới và user:register chạy lại với hồ sơ vừa nạp.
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

  createUser: async (displayName, avatar) => {
    const id = createId();
    try {
      const res = await apiPost('/users', { id, displayName, avatar });
      if (!res.ok) {
        const err = await res.json();
        console.error('Create user error:', err);
        return false;
      }

      const data = await res.json();
      localStorage.setItem('app:guestId', data.id);
      // Impl-11: lưu guest JWT (data.token) để connectSocket gửi kèm
      // handshake — thiếu token thì game-server từ chối user:register
      // (UNAUTHORIZED). Đồng bộ guestName/guestRegisteredFor để App.tsx
      // không đăng ký trùng hồ sơ này ở lần mount sau.
      saveGuestToken(data.token);
      localStorage.setItem('app:guestRegisteredFor', data.id);
      localStorage.setItem('app:guestName', data.displayName);

      const user: UserProfile = {
        id: data.id,
        displayName: data.displayName,
        avatar: data.avatar,
        rp: data.rp,
        tier: data.tier,
        level: data.level,
        rankName: data.rankName,
        progress: data.progress,
        wins: 0,
        bestStreak: 0,
        totalWords: 0,
      };

      set({ user, screen: 'lobby' });
      get().connectSocket();
      return true;
    } catch {
      return false;
    }
  },

  updateUser: async (displayName, avatar) => {
    // Cập nhật hồ sơ game đang hiển thị qua POST /users — server tự
    // resolve hồ sơ theo phiên (cookie auth_token / guest JWT) và UPDATE
    // display_name + avatar của chính hồ sơ đó. KHÔNG gửi kèm id khách.
    try {
      const account = useAuthStore.getState().account;
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (!account) {
        // Khách: đính kèm guest JWT qua Bearer làm đường dự phòng khi
        // cookie khách đã hết hạn (server ưu tiên cookie trước, Bearer
        // chỉ được dùng khi cookie vắng/không hợp lệ). Đang đăng nhập
        // tài khoản thì KHÔNG gửi — tránh resolve nhầm danh tính khách.
        const token = readGuestToken();
        if (token) headers['Authorization'] = `Bearer ${token}`;
      }
      const res = await fetch(`${API_BASE}/users`, {
        method: 'POST',
        credentials: 'include',
        headers,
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

      // Đồng bộ khóa localStorage theo đúng danh tính vừa sửa để các lần
      // nạp sau không quay về tên cũ / hồ sơ cũ.
      if (account) {
        localStorage.setItem(ACCOUNT_PROFILE_ID_KEY, data.id);
        localStorage.setItem(ACCOUNT_PROFILE_FOR_KEY, account.id);
      } else if (data.id === localStorage.getItem('app:guestId')) {
        localStorage.setItem('app:guestName', data.displayName);
        saveGuestToken(data.token);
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
    socket.emit('room:create', { userId: user.id });
  },

  joinCustomRoom: (code) => {
    const { socket, user } = get();
    if (!socket || !user) return;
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
    socket.emit('word:submit', { matchId, word });
  },

  requestHint: () => {
    const { socket, matchId } = get();
    if (!socket || !matchId) return;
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
      set({
        wordChain: data.chain,
      });
    });

    socket.on('life:lost', (data: any) => {
      const user = get().user;
      if (user && data.userId === user.id) {
        set({ myLives: data.livesRemaining });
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
      });
    });

    socket.on('room:state', (data: any) => {
      const user = get().user;
      set({
        screen: 'custom-lobby',
        roomCode: data.roomCode,
        roomPlayers: data.players,
        isHost: data.hostId === user?.id,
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

    socket.on('error', (data: any) => {
      console.error('[WordChain Socket Error]', data);
    });
  },
}));
