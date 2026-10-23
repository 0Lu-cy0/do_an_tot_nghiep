/**
 * Word Chain Game — module Socket.IO gắn vào server chính
 *
 * Trước đây là mini-service riêng (Bun + Socket.IO, cổng 3003). Sau khi gộp,
 * game chạy ngay trong tiến trình Express: Socket.IO gắn vào cùng http.Server
 * (cổng 3001) qua attachWordChainGame(), và lưu kết quả trận gọi trực tiếp
 * saveMatchResult() trong tiến trình — không còn vòng lặp HTTP + secret nội bộ.
 * Spec: Section 7.2, 13.1
 */

import type { Server as HttpServer } from 'http';
import { Server } from 'socket.io';
import { preloadWords } from './words';
import { submitWord, requestHint, handleDisconnect, startGame, getCurrentPlayer, eliminatePlayer, leaveMatch, type GameState, type GameCallbacks, type MatchResult } from './game';
import { joinSoloQueue, leaveQueueBySocket, startQueueChecker, createVocabPractice, tryCreateMatch } from './matchmaking';
import { createRoom, joinRoom, startRoom, getRoom, getGameByMatchId, findActiveGameByUserId, removeRoom, unregisterGame, getActiveGamesCount, getActiveRoomsCount, leaveRoom, findRoomByUserId } from './room';
import { filterChatMessage, validateChatName } from './chat';
import { verifyGameToken, extractHandshakeToken } from './auth';
import { saveMatchResult } from '../services/wordchainMatches';
import { pool } from '../db';
import { getTokenVersion } from '../auth/tokenVersion';

// ─── Ánh xạ mã lỗi phòng → thông báo tiếng Việt ───
// room.ts giữ nguyên mã tiếng Anh (contract nội bộ); chỉ dịch ở tầng hiển thị này.
const ROOM_ERROR_MESSAGES: Record<string, string> = {
  ROOM_NOT_FOUND: 'Phòng không tồn tại',
  ROOM_FULL: 'Phòng đã đầy',
  ROOM_IN_PROGRESS: 'Phòng đang trong ván đấu, không thể tham gia',
  NOT_HOST: 'Chỉ chủ phòng được bắt đầu',
  ALREADY_STARTED: 'Ván đấu đã bắt đầu rồi',
};

function roomErrorMessage(code: string, fallback: string): string {
  return ROOM_ERROR_MESSAGES[code] ?? fallback;
}

/**
 * Gắn game Word Chain (Socket.IO) vào http.Server của server chính.
 * Trả về instance Socket.IO đã tạo.
 */
export function attachWordChainGame(httpServer: HttpServer): Server {
  // ─── Socket.IO Server ─────────────────────────────────────

  const io = new Server(httpServer, {
    cors: {
      origin: process.env.FRONTEND_URL || 'http://localhost:5173',
      credentials: true,
    },
    transports: ['websocket', 'polling'],
  });

  // Track user → socket mapping
  const userSockets = new Map<string, string>();     // userId → socketId
  const socketUsers = new Map<string, { userId: string; displayName: string; avatar: string }>(); // socketId → user info
  const disconnectTimers = new Map<string, ReturnType<typeof setTimeout>>(); // userId → reconnect timer

  // ─── WC-02/WC-03: Registry callbacks theo trận ─────────────
  // Mỗi trận có ĐÚNG MỘT bộ callbacks, tạo lúc trận được tạo và dùng cho mọi
  // handler (submit/hint/timer/disconnect). Phòng sự kiện của mọi mode thống nhất
  // là `match:${matchId}` — không còn chế lại callbacks/phòng ở mỗi lần submit.
  const matchCallbacks = new Map<string, GameCallbacks>(); // matchId → callbacks

  function matchRoomOf(game: GameState): string {
    return `match:${game.matchId}`;
  }

  function ensureMatchCallbacks(game: GameState): GameCallbacks {
    let callbacks = matchCallbacks.get(game.matchId);
    if (!callbacks) {
      callbacks = createCallbacks(matchRoomOf(game));
      matchCallbacks.set(game.matchId, callbacks);
    }
    return callbacks;
  }

  // ─── WC-01: Xác thực JWT ở tầng kết nối ────────────────────
  // Token lấy từ handshake.auth.token hoặc cookie auth_token (backend cấp
  // khi đăng nhập tài khoản). CHÍNH SÁCH MỨC CHẶT: chỉ tài khoản mới chơi
  // được game — token KHÁCH (isGuest) KHÔNG còn được gán danh tính, kể cả
  // khi chứa profileId như trước đây; khách bị chặn ở user:register hệt
  // như chưa đăng nhập. Với token tài khoản: đối chiếu claim `tv` với
  // accounts.token_version (thu hồi phiên, migration 016) rồi resolve
  // accountId → profile liên kết; id của profile đó mới là danh tính
  // được tin, gán vào socket.data.userId như các handler đang dùng.
  // userId client tự khai trong các sự kiện sẽ bị bỏ qua.
  io.use(async (socket, next) => {
    const token = extractHandshakeToken(socket.handshake);
    if (token) {
      const payload = verifyGameToken(token);
      if (payload && !payload.isGuest && payload.accountId) {
        // Fail-closed: `tv` lệch hoặc không đọc được version từ DB →
        // KHÔNG gán danh tính (phiên coi như chưa đăng nhập), cùng phép
        // kiểm tra như requireAuth/authenticateProfile ở tầng REST.
        let versionOk = false;
        try {
          const currentVersion = await getTokenVersion(payload.accountId);
          const tokenVersion = typeof payload.tv === 'number' ? payload.tv : 0;
          versionOk = tokenVersion === currentVersion;
        } catch {
          versionOk = false;
        }

        if (versionOk) {
          try {
            const result = await pool.query('SELECT id FROM profiles WHERE account_id = $1', [payload.accountId]);
            if (result.rows.length > 0) {
              (socket.data as Record<string, unknown>).userId = result.rows[0].id;
              (socket.data as Record<string, unknown>).isGuest = false;
            }
            // Tài khoản không có profile liên kết → không gán danh tính.
          } catch (err) {
            console.error('[Game] Resolve profile từ tài khoản thất bại:', (err as Error).message);
          }
        }
      }
    }
    // Không chặn kết nối khi thiếu/không đạt xác thực: socket vẫn nối được,
    // nhưng user:register sẽ từ chối (UNAUTHORIZED) nếu không có danh tính đã xác thực.
    next();
  });

  // ─── Game Callbacks ─────────────────────────────────────────

  function createCallbacks(matchSocketRoom: string): GameCallbacks {
    return {
      onTurnStart: (game, playerId, deadline) => {
        io.to(matchSocketRoom).emit('turn:start', { matchId: game.matchId, userId: playerId, deadline });
      },
      onWordAccepted: (game, playerId, word) => {
        io.to(matchSocketRoom).emit('word:accepted', {
          matchId: game.matchId,
          userId: playerId,
          word,
          chain: game.wordChain,
        });
      },
      onLifeLost: (game, playerId, livesRemaining, reason) => {
        io.to(matchSocketRoom).emit('life:lost', {
          matchId: game.matchId,
          userId: playerId,
          livesRemaining,
          // P1-11: lý do mất mạng ('timeout' | 'invalid_word') để FE hiện
          // feed sự kiện thay vì bắt người chơi đoán từ con số tim.
          reason,
        });
      },
      onPlayerEliminated: (game, playerId, placement) => {
        io.to(matchSocketRoom).emit('player:eliminated', {
          matchId: game.matchId,
          userId: playerId,
          placement,
        });
      },
      onHintReveal: (game, playerId, words) => {
        // Send hint only to the requesting player
        const player = game.players.find(p => p.id === playerId);
        if (player?.socketId) {
          io.to(player.socketId).emit('hint:reveal', { matchId: game.matchId, words });
        }
      },
      onGameEnd: async (game, results) => {
        io.to(matchSocketRoom).emit('match:end', {
          matchId: game.matchId,
          results: results.map(r => ({
            userId: r.userId,
            isBot: r.isBot,
            placement: r.placement,
            wordsCount: r.wordsCount,
          })),
          wordChain: game.wordChain,
        });

        // Save match results (in-process, with retry)
        await saveMatchResults(game, results);

        // Cleanup
        matchCallbacks.delete(game.matchId);
        unregisterGame(game.matchId);
        if (game.roomCode) {
          removeRoom(game.roomCode);
        }
      },
    };
  }

  // ─── Rời phòng riêng (P1-14) ──────────────────────────────
  // Dùng chung cho sự kiện 'room:leave' (người chơi chủ động) và dọn ghế
  // khi mất kết nối ở phòng chờ. Hai pha xử lý khác nhau:
  // - Ván đang chạy: phát 'player:left' cho cả phòng trận rồi loại người
  //   chơi khỏi trận NGAY qua eliminatePlayer (cùng cơ chế loại khi hết
  //   ân hạn reconnect) — roster của trận giữ nguyên cho kết quả cuối ván.
  // - Phòng chờ: leaveRoom gỡ thành viên + chuyển host/giải tán, rồi phát
  //   'room:state' mới cho những người còn lại.
  function performRoomLeave(userId: string, roomCode: string): void {
    const room = getRoom(roomCode);
    if (!room) return;
    const game = room.game;

    if (game.started && !game.ended) {
      const callbacks = ensureMatchCallbacks(game);
      io.to(matchRoomOf(game)).emit('player:left', {
        matchId: game.matchId,
        userId,
        reason: 'leave',
      });
      leaveRoom(roomCode, userId);
      eliminatePlayer(game, userId, callbacks);
      return;
    }

    if (game.ended) {
      // Ván đã xong, phòng sắp bị dọn ở onGameEnd — chỉ cần gỡ thành viên.
      leaveRoom(roomCode, userId);
      return;
    }

    const result = leaveRoom(roomCode, userId);
    if (result.dissolved || !result.room) return;
    io.to(`room:${roomCode}`).emit('room:state', {
      roomCode,
      hostId: result.room.hostId,
      players: result.room.game.players.map(p => ({
        id: p.id,
        displayName: p.displayName,
        avatar: p.avatar,
        isBot: p.isBot,
      })),
    });
  }

  // ─── Save Match Results ─────────────────────────────────────
  // Sau khi gộp vào server chính: gọi thẳng saveMatchResult() trong cùng tiến
  // trình (services/wordchainMatches) thay cho vòng lặp HTTP tới backend +
  // X-Internal-Secret như thời mini-service riêng.

  async function saveMatchResults(game: GameState, results: MatchResult[], retries = 3): Promise<void> {
    const payload = {
      matchId: game.matchId,
      mode: game.mode,
      roomCode: game.roomCode || null,
      wordChain: game.wordChain,
      startedAt: game.startedAt.toISOString(),
      endedAt: new Date().toISOString(),
      participants: results.map(r => ({
        participantId: r.participantId,
        userId: r.userId,
        isBot: r.isBot,
        placement: r.placement,
        wordsCount: r.wordsCount,
        streak: r.streak,
      })),
    };

    for (let attempt = 1; attempt <= retries; attempt++) {
      try {
        const { status, body } = await saveMatchResult(payload);

        if ((status >= 200 && status < 300) || status === 409) {
          // 409 = already saved (idempotent)
          console.log(`[Game] Match ${game.matchId} saved (attempt ${attempt})`);
          return;
        }

        console.error(`[Game] Save match failed (attempt ${attempt}):`, status, body);
      } catch (err) {
        console.error(`[Game] Save match error (attempt ${attempt}):`, (err as Error).message);
      }

      // EH-05: exponential backoff
      if (attempt < retries) {
        await new Promise(r => setTimeout(r, 1000 * attempt));
      }
    }

    console.error(`[Game] FAILED to save match ${game.matchId} after ${retries} retries`);
  }

  // ─── Socket.IO Event Handlers ───────────────────────────────

  io.on('connection', (socket) => {
    console.log(`[Socket] Connected: ${socket.id}`);

    // ── Register user info ──
    // WC-01: danh tính lấy từ JWT đã verify ở io.use (socket.data.userId).
    // data.userId do client gửi KHÔNG còn được tin — chỉ dùng displayName/avatar
    // cho hiển thị (và vẫn phải qua validate tên, WC-21 phía game-server).
    socket.on('user:register', (data: { userId?: string; displayName: string; avatar: string }) => {
      const verifiedUserId = (socket.data as Record<string, unknown>).userId as string | undefined;
      if (!verifiedUserId) {
        socket.emit('error', { code: 'UNAUTHORIZED', message: 'Tính năng này yêu cầu đăng nhập bằng tài khoản. Vui lòng đăng nhập rồi thử lại.' });
        return;
      }
      if (!data.displayName || !validateChatName(data.displayName.trim())) {
        socket.emit('error', { code: 'VALIDATION_ERROR', message: 'Tên hiển thị không hợp lệ' });
        return;
      }

      const userId = verifiedUserId;
      const displayName = data.displayName.trim();
      const avatar = typeof data.avatar === 'string' && data.avatar.length <= 8 ? data.avatar : '😀';

      // Một profile chỉ có 1 socket active: socket mới đá socket cũ (phục vụ reconnect)
      const previousSocketId = userSockets.get(userId);
      if (previousSocketId && previousSocketId !== socket.id) {
        io.sockets.sockets.get(previousSocketId)?.disconnect(true);
      }

      socketUsers.set(socket.id, { userId, displayName, avatar });
      userSockets.set(userId, socket.id);

      // Cancel reconnect timer if exists
      const timer = disconnectTimers.get(userId);
      if (timer) {
        clearTimeout(timer);
        disconnectTimers.delete(userId);
      }

      // Join global chat room
      socket.join('global');

      // WC-04: nếu user đang trong một trận chưa kết thúc → gắn socket mới vào
      // trận và gửi snapshot để client resync (reconnect thật, không treo trận).
      const activeGame = findActiveGameByUserId(userId);
      if (activeGame) {
        const player = activeGame.players.find(p => p.id === userId);
        if (player) player.socketId = socket.id;
        socket.join(matchRoomOf(activeGame));
        if (activeGame.roomCode) socket.join(`room:${activeGame.roomCode}`);
        socket.emit('match:state', {
          matchId: activeGame.matchId,
          mode: activeGame.mode,
          roomCode: activeGame.roomCode ?? null,
          wordChain: activeGame.wordChain,
          players: activeGame.players.map(p => ({
            id: p.id,
            displayName: p.displayName,
            avatar: p.avatar,
            isBot: p.isBot,
            lives: p.lives,
            eliminated: p.eliminated,
            hasLeft: p.hasLeft,
            wordsCount: p.wordsCount,
          })),
          currentPlayerId: getCurrentPlayer(activeGame)?.id ?? null,
          deadline: activeGame.turnDeadline,
        });
        // P1-11: người chơi vừa quay lại sau mất kết nối — báo cho cả trận
        // để FE gỡ trạng thái "đang mất kết nối" trên thẻ người chơi.
        io.to(matchRoomOf(activeGame)).emit('player:rejoined', {
          matchId: activeGame.matchId,
          userId,
        });
      }
    });

    // ── Solo Rank Queue ──
    socket.on('queue:join', (data: { userId: string; mode: string }) => {
      const userInfo = socketUsers.get(socket.id);
      if (!userInfo) {
        socket.emit('error', { code: 'NOT_REGISTERED', message: 'Vui lòng đăng ký trước' });
        return;
      }

      if (data.mode === 'vocab_practice') {
        // Create instant game with 4 bots
        // WC-03: tạo game → vào phòng sự kiện match:${matchId} → callbacks registry
        // → match:start → startGame. Một phòng + một bộ callbacks cho cả trận.
        const game = createVocabPractice(
          userInfo.userId, userInfo.displayName, userInfo.avatar, socket.id
        );

        socket.join(matchRoomOf(game));
        const callbacks = ensureMatchCallbacks(game);

        socket.emit('match:start', {
          matchId: game.matchId,
          players: game.players.map(p => ({
            id: p.id,
            displayName: p.displayName,
            avatar: p.avatar,
            isBot: p.isBot,
            lives: p.lives,
          })),
          wordChain: game.wordChain,
          mode: game.mode,
        });

        startGame(game, callbacks);
        return;
      }

      // Solo Rank queue
      joinSoloQueue(userInfo.userId, userInfo.displayName, userInfo.avatar, socket.id);
      socket.emit('queue:joined', { position: 1 }); // simplified
    });

    socket.on('queue:leave', () => {
      const userInfo = socketUsers.get(socket.id);
      if (userInfo) leaveQueueBySocket(socket.id);
    });

    // ── Custom Room ──
    socket.on('room:create', (data: { userId: string }) => {
      const userInfo = socketUsers.get(socket.id);
      if (!userInfo) {
        socket.emit('error', { code: 'NOT_REGISTERED', message: 'Vui lòng đăng ký trước' });
        return;
      }

      const room = createRoom(userInfo.userId, userInfo.displayName, userInfo.avatar, socket.id);
      socket.join(`room:${room.code}`);
      socket.emit('room:created', {
        roomCode: room.code,
        hostId: room.hostId,
        players: room.game.players.map(p => ({
          id: p.id,
          displayName: p.displayName,
          avatar: p.avatar,
          isBot: p.isBot,
        })),
      });
    });

    socket.on('room:join', (data: { userId: string; roomCode: string }) => {
      const userInfo = socketUsers.get(socket.id);
      if (!userInfo) {
        socket.emit('error', { code: 'NOT_REGISTERED', message: 'Vui lòng đăng ký trước' });
        return;
      }

      const result = joinRoom(data.roomCode, userInfo.userId, userInfo.displayName, userInfo.avatar, socket.id);

      if (result.error) {
        socket.emit('error', { code: result.error, message: roomErrorMessage(result.error, 'Không thể tham gia phòng') });
        return;
      }

      const room = result.room!;
      socket.join(`room:${room.code}`);

      // Notify everyone in room
      io.to(`room:${room.code}`).emit('room:state', {
        roomCode: room.code,
        hostId: room.hostId,
        players: room.game.players.map(p => ({
          id: p.id,
          displayName: p.displayName,
          avatar: p.avatar,
          isBot: p.isBot,
        })),
      });
    });

    socket.on('room:start', (data: { roomCode: string }) => {
      const userInfo = socketUsers.get(socket.id);
      if (!userInfo) return;

      const room = getRoom(data.roomCode);
      if (!room) {
        socket.emit('error', { code: 'ROOM_NOT_FOUND', message: 'Phòng không tồn tại' });
        return;
      }

      const result = startRoom(data.roomCode, userInfo.userId);

      if (result.error) {
        socket.emit('error', { code: result.error, message: roomErrorMessage(result.error, 'Không thể bắt đầu ván đấu') });
        return;
      }

      const game = result.game!;
      // WC-03: phòng sự kiện thống nhất match:${matchId} cho mọi mode
      const matchRoom = matchRoomOf(game);

      // Move all room sockets to match room
      for (const [, sid] of room.playerSockets) {
        const s = io.sockets.sockets.get(sid);
        if (s) s.join(matchRoom);
      }

      const callbacks = ensureMatchCallbacks(game);

      io.to(matchRoom).emit('match:start', {
        matchId: game.matchId,
        players: game.players.map(p => ({
          id: p.id,
          displayName: p.displayName,
          avatar: p.avatar,
          isBot: p.isBot,
          lives: p.lives,
        })),
        wordChain: game.wordChain,
        mode: game.mode,
      });

      startGame(game, callbacks);
    });

    socket.on('room:leave', (data: { roomCode?: string }) => {
      const userInfo = socketUsers.get(socket.id);
      if (!userInfo || !data?.roomCode) return;

      const room = getRoom(data.roomCode);
      const matchRoom = room ? matchRoomOf(room.game) : null;

      performRoomLeave(userInfo.userId, data.roomCode);

      socket.leave(`room:${data.roomCode}`);
      if (matchRoom) socket.leave(matchRoom);
    });

    // ── Rời ván ghép hàng đợi (P2-13 bổ sung phía server) ────
    // Hợp đồng: client emit 'match:leave' { matchId } — cùng quy ước
    // payload mang matchId như 'word:submit'/'hint:request'. (FE hiện
    // mới dọn trạng thái client khi rời ván hàng đợi; sự kiện này là đầu
    // server để FE nối vào.) Người rời chủ động bị loại NGAY qua
    // leaveMatch (game.ts) — không chờ ân hạn reconnect 15s — và được
    // đánh dấu hasLeft để resync 'match:state' không kéo họ lại ván.
    // Ván Phòng riêng đi đường 'room:leave' ở trên; nếu 'match:leave'
    // tới cho ván có roomCode thì uỷ quyền đúng đường đó, tránh hai
    // đường cùng phát 'player:left'.
    socket.on('match:leave', (data: { matchId?: string }) => {
      const userInfo = socketUsers.get(socket.id);
      if (!userInfo) return;

      const game = data?.matchId
        ? getGameByMatchId(data.matchId)
        : findActiveGameByUserId(userInfo.userId);
      if (!game || game.ended) return;

      const player = game.players.find(p => p.id === userInfo.userId);
      if (!player || player.hasLeft) return;

      if (game.roomCode) {
        const roomCode = game.roomCode;
        performRoomLeave(userInfo.userId, roomCode);
        socket.leave(`room:${roomCode}`);
        socket.leave(matchRoomOf(game));
        return;
      }

      const matchRoom = matchRoomOf(game);
      const callbacks = ensureMatchCallbacks(game);

      // Báo cho những người còn lại TRƯỚC khi loại (như performRoomLeave):
      // FE hiện thẻ "đã rời trận" từ sự kiện này với reason 'leave'.
      io.to(matchRoom).emit('player:left', {
        matchId: game.matchId,
        userId: userInfo.userId,
        reason: 'leave',
      });

      leaveMatch(game, userInfo.userId, callbacks);

      // Người rời không nhận thêm sự kiện nào của ván này nữa (kể cả
      // 'match:end' muộn) — kết quả ván vẫn xem lại được qua lịch sử.
      socket.leave(matchRoom);
    });

    // ── Game Actions ──
    socket.on('word:submit', (data: { matchId: string; word: string }) => {
      const userInfo = socketUsers.get(socket.id);
      if (!userInfo) return;

      const game = getGameByMatchId(data.matchId);
      if (!game) return;

      // WC-03: dùng đúng bộ callbacks đã đăng ký cho trận — không tạo lại
      const callbacks = ensureMatchCallbacks(game);

      const word = typeof data.word === 'string' ? data.word : '';
      const result = submitWord(game, userInfo.userId, word, callbacks);
      if (!result.valid) {
        // Đợt 2 (khép kín việc Đợt 1 ghi nhận): trước đây giá trị trả về
        // của submitWord bị bỏ qua nên từ bị từ chối chỉ lộ gián tiếp qua
        // life:lost. Nay phát 'word:rejected' kèm code + message nguyên
        // văn của submitWord, CHỈ tới socket vừa nộp — FE dùng làm nguồn
        // lý do chính thay cho cơ chế suy luận life:lost + pendingWord.
        socket.emit('word:rejected', {
          matchId: game.matchId,
          word,
          code: result.code ?? 'UNKNOWN',
          message: result.error ?? 'Từ bị từ chối',
        });
      }
    });

    socket.on('hint:request', (data: { matchId: string }) => {
      const userInfo = socketUsers.get(socket.id);
      if (!userInfo) return;

      const game = getGameByMatchId(data.matchId);
      if (!game || game.ended) return;

      const callbacks = ensureMatchCallbacks(game);

      const result = requestHint(game, userInfo.userId, callbacks);
      if (!result.success) {
        socket.emit('error', { code: 'HINT_FAILED', message: result.error });
      }
    });

    // ── Chat ──
    socket.on('chat:send', (data: { channel: 'global' | 'room'; roomCode?: string; matchId?: string; message: string }) => {
      const userInfo = socketUsers.get(socket.id);
      if (!userInfo) return;

      if (!validateChatName(userInfo.displayName)) return;

      const filtered = filterChatMessage(data.message);
      if (!filtered) return;

      const chatPayload = {
        channel: data.channel,
        from: { id: userInfo.userId, displayName: userInfo.displayName, avatar: userInfo.avatar },
        message: filtered,
        ts: Date.now(),
      };

      if (data.channel === 'global') {
        io.to('global').emit('chat:message', chatPayload);
      } else if (data.channel === 'room') {
        // P1-15 — chốt hành vi chat trong trận: kênh 'room' định tuyến theo
        // phòng sự kiện mà socket ĐANG là thành viên:
        // - Phòng riêng: room:${roomCode} (socket join từ lúc tạo/vào phòng).
        // - Đấu hạng / Học từ mới: KHÔNG có roomCode — dùng phòng của trận
        //   match:${matchId}; mọi người chơi đều đã được join vào đây ở cả
        //   ba đường tạo trận (matchmaking, vocab, room:start) nên chat
        //   hoạt động ở mọi chế độ với cùng một kênh hiển thị 'room'.
        const targetRoom = data.roomCode
          ? `room:${data.roomCode}`
          : data.matchId
            ? `match:${data.matchId}`
            : null;
        // WC-08 (một phần): chỉ thành viên đang ở trong phòng mới được gửi vào phòng đó
        if (!targetRoom || !socket.rooms.has(targetRoom)) return;
        io.to(targetRoom).emit('chat:message', chatPayload);
      }
    });

    // ── Disconnect ──
    socket.on('disconnect', () => {
      const userInfo = socketUsers.get(socket.id);
      if (!userInfo) return;

      console.log(`[Socket] Disconnected: ${socket.id} (user: ${userInfo.userId})`);

      // Socket vừa ngắt đã bị một socket MỚI thay thế chưa (reconnect
      // thắng cuộc đua — user:register đá socket cũ)? Nếu rồi, user vẫn
      // hiện diện qua socket mới: không phát player:left, không dọn ghế
      // phòng chờ — chỉ cập nhật lại ánh xạ socket trong phòng chờ.
      const newerSocketId = userSockets.get(userInfo.userId);
      const replacedByNewerSocket = !!newerSocketId && newerSocketId !== socket.id;

      // Remove from queue
      leaveQueueBySocket(socket.id);

      socketUsers.delete(socket.id);
      // Chỉ xoá mapping nếu socket vừa ngắt vẫn là socket hiện hành của user
      // (tránh xoá nhầm mapping của socket mới khi user vừa reconnect).
      if (userSockets.get(userInfo.userId) === socket.id) {
        userSockets.delete(userInfo.userId);
      }

      // WC-04: user đang trong trận chưa kết thúc → giữ chỗ 15s chờ reconnect
      // (EH-04). Quá ân hạn mà không quay lại, handleDisconnect loại khỏi trận.
      // Nếu register lại trong 15s, timer này bị clear ở user:register.
      const activeGame = findActiveGameByUserId(userInfo.userId);
      if (activeGame) {
        // P1-11: báo ngay cho cả trận là người chơi đang mất kết nối để FE
        // hiện trạng thái trên thẻ người chơi (loại hẳn sau 15s vẫn qua
        // player:eliminated như cũ; quay lại kịp thì có player:rejoined).
        if (!replacedByNewerSocket) {
          io.to(matchRoomOf(activeGame)).emit('player:left', {
            matchId: activeGame.matchId,
            userId: userInfo.userId,
            reason: 'disconnect',
          });
        }
        const callbacks = ensureMatchCallbacks(activeGame);
        const existing = disconnectTimers.get(userInfo.userId);
        if (existing) clearTimeout(existing);
        disconnectTimers.set(
          userInfo.userId,
          handleDisconnect(activeGame, userInfo.userId, callbacks)
        );
      } else {
        // Không trong trận: nếu đang ngồi ở PHÒNG CHỜ riêng chưa bắt đầu
        // thì dọn ghế ngay (chống "phòng ma" chiếm slot — P1-14); nếu đã
        // bị socket mới thay thế thì chỉ trỏ lại ánh xạ socket cho đúng.
        const waitingRoom = findRoomByUserId(userInfo.userId);
        if (waitingRoom && !waitingRoom.game.started) {
          if (replacedByNewerSocket && newerSocketId) {
            waitingRoom.playerSockets.set(userInfo.userId, newerSocketId);
            const player = waitingRoom.game.players.find(p => p.id === userInfo.userId);
            if (player) player.socketId = newerSocketId;
          } else {
            performRoomLeave(userInfo.userId, waitingRoom.code);
          }
        }
      }
    });
  });

  // ─── Matchmaking — Match Created Handler ──────────────────

  function onMatchCreated(game: GameState, socketIds: string[]) {
    const matchRoom = `match:${game.matchId}`;

    // Add all player sockets to the match room
    for (const sid of socketIds) {
      const s = io.sockets.sockets.get(sid);
      if (s) s.join(matchRoom);
    }

    // Emit match:start to all players
    io.to(matchRoom).emit('match:start', {
      matchId: game.matchId,
      players: game.players.map(p => ({
        id: p.id,
        displayName: p.displayName,
        avatar: p.avatar,
        isBot: p.isBot,
        lives: p.lives,
      })),
      wordChain: game.wordChain,
      mode: game.mode,
    });
  }

  // ─── Start Queue Checker ────────────────────────────────────

  // WC-02: truyền FACTORY tạo callbacks theo từng trận (qua registry) —
  // bản cũ truyền bộ callbacks rỗng () => {} khiến Solo Rank "câm" hoàn toàn:
  // không sự kiện, không lưu trận, không tính RP.
  startQueueChecker(
    (game) => ensureMatchCallbacks(game),
    onMatchCreated
  );

  // ─── Startup ────────────────────────────────────────────────

  // Preload word lists
  preloadWords();

  console.log(`[Game] Word Chain đã gắn vào server chính (Socket.IO cùng cổng với API)`);

  return io;
}
