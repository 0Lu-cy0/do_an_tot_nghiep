/**
 * Word Chain Game Server — Entry Point
 * Bun + Socket.IO on port 3003
 * Spec: Section 7.2, 13.1
 */

import { Server } from 'socket.io';
import { preloadWords } from './words';
import { submitWord, requestHint, handleDisconnect, type GameState, type GameCallbacks, type MatchResult } from './game';
import { joinSoloQueue, leaveQueueBySocket, startQueueChecker, createVocabPractice, tryCreateMatch } from './matchmaking';
import { createRoom, joinRoom, startRoom, getRoom, getGameByMatchId, removeRoom, unregisterGame, getActiveGamesCount, getActiveRoomsCount } from './room';
import { filterChatMessage, validateChatName } from './chat';

// ─── Config ─────────────────────────────────────────────────

const PORT = parseInt(process.env.GAME_SERVER_PORT ?? '3003', 10);
const BACKEND_URL = process.env.BACKEND_INTERNAL_URL ?? 'http://localhost:3001';
const SAVE_SECRET = process.env.WORDCHAIN_MATCHES_SAVE_SECRET ?? '';

// ─── Socket.IO Server ───────────────────────────────────────

const io = new Server(PORT, {
  cors: {
    origin: ['http://localhost:5173', 'http://localhost:5174', 'http://127.0.0.1:5173'],
    methods: ['GET', 'POST'],
  },
  transports: ['websocket', 'polling'],
});

// Track user → socket mapping
const userSockets = new Map<string, string>();     // userId → socketId
const socketUsers = new Map<string, { userId: string; displayName: string; avatar: string }>(); // socketId → user info
const disconnectTimers = new Map<string, ReturnType<typeof setTimeout>>(); // userId → reconnect timer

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
    onLifeLost: (game, playerId, livesRemaining) => {
      io.to(matchSocketRoom).emit('life:lost', {
        matchId: game.matchId,
        userId: playerId,
        livesRemaining,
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

      // Save match results to backend (with retry)
      await saveMatchResults(game, results);

      // Cleanup
      unregisterGame(game.matchId);
      if (game.roomCode) {
        removeRoom(game.roomCode);
      }
    },
  };
}

// ─── Save Match Results to Backend ──────────────────────────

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
      const res = await fetch(`${BACKEND_URL}/api/wordchain/matches/save`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Internal-Secret': SAVE_SECRET,
        },
        body: JSON.stringify(payload),
      });

      if (res.ok || res.status === 409) {
        // 409 = already saved (idempotent)
        console.log(`[Game] Match ${game.matchId} saved (attempt ${attempt})`);
        return;
      }

      console.error(`[Game] Save match failed (attempt ${attempt}):`, res.status, await res.text());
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
  socket.on('user:register', (data: { userId: string; displayName: string; avatar: string }) => {
    if (!data.userId || !data.displayName) return;

    socketUsers.set(socket.id, {
      userId: data.userId,
      displayName: data.displayName,
      avatar: data.avatar || '😀',
    });
    userSockets.set(data.userId, socket.id);

    // Cancel reconnect timer if exists
    const timer = disconnectTimers.get(data.userId);
    if (timer) {
      clearTimeout(timer);
      disconnectTimers.delete(data.userId);
    }

    // Join global chat room
    socket.join('global');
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
      const matchRoom = `match:${Date.now()}`;
      socket.join(matchRoom);

      const callbacks = createCallbacks(matchRoom);
      const game = createVocabPractice(
        userInfo.userId, userInfo.displayName, userInfo.avatar, socket.id, callbacks
      );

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
      socket.emit('error', { code: result.error, message: result.error === 'ROOM_NOT_FOUND' ? 'Phòng không tồn tại' : 'Phòng đã đầy' });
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

    const matchRoom = `match:${data.roomCode}`;
    const room = getRoom(data.roomCode);
    if (!room) {
      socket.emit('error', { code: 'ROOM_NOT_FOUND', message: 'Phòng không tồn tại' });
      return;
    }

    // Move all room sockets to match room
    for (const [, sid] of room.playerSockets) {
      const s = io.sockets.sockets.get(sid);
      if (s) s.join(matchRoom);
    }

    const callbacks = createCallbacks(matchRoom);
    const result = startRoom(data.roomCode, userInfo.userId, callbacks);

    if (result.error) {
      socket.emit('error', { code: result.error, message: result.error === 'NOT_HOST' ? 'Chỉ chủ phòng được bắt đầu' : result.error });
      return;
    }

    const game = result.game!;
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
  });

  // ── Game Actions ──
  socket.on('word:submit', (data: { matchId: string; word: string }) => {
    const userInfo = socketUsers.get(socket.id);
    if (!userInfo) return;

    const game = getGameByMatchId(data.matchId);
    if (!game || game.ended) return;

    const matchRoom = game.roomCode ? `match:${game.roomCode}` : `match:${game.matchId}`;
    const callbacks = createCallbacks(matchRoom);

    submitWord(game, userInfo.userId, data.word, callbacks);
  });

  socket.on('hint:request', (data: { matchId: string }) => {
    const userInfo = socketUsers.get(socket.id);
    if (!userInfo) return;

    const game = getGameByMatchId(data.matchId);
    if (!game || game.ended) return;

    const matchRoom = game.roomCode ? `match:${game.roomCode}` : `match:${game.matchId}`;
    const callbacks = createCallbacks(matchRoom);

    const result = requestHint(game, userInfo.userId, callbacks);
    if (!result.success) {
      socket.emit('error', { code: 'HINT_FAILED', message: result.error });
    }
  });

  // ── Chat ──
  socket.on('chat:send', (data: { channel: 'global' | 'room'; roomCode?: string; message: string }) => {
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
    } else if (data.channel === 'room' && data.roomCode) {
      io.to(`room:${data.roomCode}`).emit('chat:message', chatPayload);
    }
  });

  // ── Disconnect ──
  socket.on('disconnect', () => {
    const userInfo = socketUsers.get(socket.id);
    if (!userInfo) return;

    console.log(`[Socket] Disconnected: ${socket.id} (user: ${userInfo.userId})`);

    // Remove from queue
    leaveQueueBySocket(socket.id);

    // Handle mid-game disconnect (EH-04: 15s grace period)
    // Find any active game this user is in
    // (Simplified: iterate active games — in production would use a user→game index)
    socketUsers.delete(socket.id);
    userSockets.delete(userInfo.userId);
  });
});

// ─── Matchmaking — Match Created Handler ────────────────────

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

const defaultCallbacks: GameCallbacks = {
  onTurnStart: () => {},
  onWordAccepted: () => {},
  onLifeLost: () => {},
  onPlayerEliminated: () => {},
  onHintReveal: () => {},
  onGameEnd: () => {},
};

// The actual callbacks will be created per-match in the onMatchCreated handler
startQueueChecker(
  {
    ...defaultCallbacks,
    // These will be overridden per-game via createCallbacks in tryCreateMatch
  },
  onMatchCreated
);

// ─── Startup ────────────────────────────────────────────────

console.log(`\n🎮 Word Chain Game Server`);
console.log(`   Port:    ${PORT}`);
console.log(`   Backend: ${BACKEND_URL}`);

// Preload word lists
preloadWords();

console.log(`   Status:  Ready\n`);
