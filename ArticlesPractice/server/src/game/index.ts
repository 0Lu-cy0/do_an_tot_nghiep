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
import { submitWord, submitLifelineWord, requestHint, handleDisconnect, startGame, getCurrentPlayer, normalizeTurnPace, getRequiredLetter, leaveMatch, abortGame, destroyGame, buildGradedEndPayload, pauseTurn, resumeTurn, type GameState, type GameCallbacks, type MatchResult } from './game';
import { ensureGradedPoolLoading, isGradedPoolReady, lookupSystemWord, countContinuations, isCefrLevel, type CefrLevel } from './gradedPool';
import { ensureTopicPoolLoading, isTopicPoolReady, normalizeTopicRoomKey, getTopicLemmaSet, countTopicPlayable } from './topicPool';
import { joinSoloQueue, leaveQueueBySocket, startQueueChecker, createVocabPractice, createDailyGame, tryCreateMatch } from './matchmaking';
import { getDailySeed, vnDateKey, dailyDayNumber } from './dailySeed';
import { createRoom, joinRoom, startRoom, getRoom, getGameByMatchId, findActiveGameByUserId, removeRoom, unregisterGame, getActiveGamesCount, getActiveRoomsCount, leaveRoom, findRoomByUserId } from './room';
import { filterChatMessage, validateChatName, checkChatRateLimit } from './chat';
import { verifyGameToken, extractHandshakeToken } from './auth';
import { saveMatchResult } from '../services/wordchainMatches';
import { withRpPreview } from '../routes/wordchain/rank-system';
import { pool } from '../db';
import { getTokenVersion } from '../auth/tokenVersion';

// ─── Ánh xạ mã lỗi phòng → thông báo tiếng Việt ───
// room.ts giữ nguyên mã tiếng Anh (contract nội bộ); chỉ dịch ở tầng hiển thị này.
// Đợt B (B-16): ROOM_NOT_FOUND gộp CẢ HAI ca "mã chưa từng tồn tại" và
// "phòng đã đóng/giải tán" — store phòng (room.ts) xoá hẳn record khi
// phòng đóng nên server KHÔNG phân biệt được hai ca này; thông báo vì
// thế phải nói đúng cả hai khả năng thay vì khẳng định "không tồn tại".
// ROOM_FULL và ROOM_IN_PROGRESS là hai mã riêng, đã phân biệt sẵn.
const ROOM_ERROR_MESSAGES: Record<string, string> = {
  ROOM_NOT_FOUND: 'Phòng không tồn tại hoặc đã đóng',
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

  // Pha 1 game theo cấp: chuẩn hoá cấp client gửi trong 'queue:join'.
  // Chỉ nhận A1..C1 — phòng C2 ẨN tới khi có dữ liệu C2 thật (chốt #2);
  // thiếu/sai định dạng → A2, cấp mặc định cho người mới (chốt #7).
  function normalizeLevelCap(raw: unknown): CefrLevel {
    const value = typeof raw === 'string' ? raw.toUpperCase() : '';
    return isCefrLevel(value) ? value : 'A2';
  }

  // Bộ lọc lemma chủ đề của một ván (undefined = ván không chủ đề) —
  // dùng cho đếm nối tiếp CÓ LỌC ở các điểm phát trạng thái.
  function topicFilterFor(game: GameState): Set<string> | undefined {
    if (!game.topicKey) return undefined;
    return getTopicLemmaSet(game.topicKey) ?? undefined;
  }

  // Chụp tập từ đã gặp của TỪNG người thật trong ván (bảng
  // user_vocabularies) vào game.knownWordsByPlayer để payload kết ván
  // tính isNewForPlayer theo hợp nhất của cả ván (buildGradedEndPayload).
  // Một query ANY cho mọi người thật; đọc lỗi → snapshot rỗng cho từng
  // người (mọi từ coi là mới), không chặn ván vì một thống kê phụ.
  // Dùng cho room:start (Pha 2, await trước startGame) và ván đấu hạng
  // theo bracket (Pha 3, nạp bất đồng bộ từ onMatchCreated — snapshot
  // chỉ được ĐỌC lúc kết ván, saveMatchResult ghi sau match:end nên
  // trạng thái chụp được vẫn là trạng thái trước ván).
  async function snapshotKnownWordsByPlayer(game: GameState): Promise<void> {
    const byPlayer = new Map<string, Set<string>>();
    const humanIds: string[] = [];
    for (const p of game.players) {
      if (!p.isBot) {
        byPlayer.set(p.id, new Set());
        humanIds.push(p.id);
      }
    }
    try {
      if (humanIds.length > 0) {
        const { rows } = await pool.query(
          'SELECT profile_id, word FROM user_vocabularies WHERE profile_id = ANY($1)',
          [humanIds]
        );
        for (const row of rows as Array<{ profile_id: string; word: string }>) {
          byPlayer.get(row.profile_id)?.add(row.word);
        }
      }
    } catch (err) {
      console.error('[Game] Chụp tập từ đã gặp cho ván nhiều người thật thất bại:', (err as Error).message);
    }
    game.knownWordsByPlayer = byPlayer;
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
      onTurnStart: (game, playerId, deadline, opts) => {
        const requiredLetter = getRequiredLetter(game);
        io.to(matchSocketRoom).emit('turn:start', {
          matchId: game.matchId,
          userId: playerId,
          deadline,
          // Đợt A (trường CỘNG THÊM): định danh lượt — client gửi lại
          // kèm 'word:submit'/'word:lifeline' để server phân biệt từ
          // của lượt hiện tại với từ của lượt đã qua (STALE_TURN), và
          // để 'life:lost' đối chiếu đúng lượt bị trừ mạng.
          turnId: game.currentTurnId,
          // Đợt A: chỉ lần phát LẠI sau resume pause mới mang cờ này
          // (cùng turnId, deadline mới).
          ...(opts?.resumed ? { resumed: true } : {}),
          // Trường CỘNG THÊM (client cũ bỏ qua): thời lượng thật của lượt,
          // mốc giờ server tại lúc phát và chữ cái bắt buộc — để FE kẹp
          // đồng hồ đúng bất kể đồng hồ máy khách lệch, và không phải tự
          // suy chữ cái từ wordChain (rỗng ở lượt đầu vì 'match:start'
          // phát trước khi từ mở đầu được chèn).
          // Mục 2: thời lượng lượt lấy từ turnTimeMs ĐÃ CHỐT của ván
          // (phòng riêng = nhịp chủ phòng chọn) — server là nguồn sự thật.
          turnDurationMs: game.turnTimeMs,
          serverNow: Date.now(),
          requiredLetter,
          // Pha 1 (chỉ ván có cấp): số từ nối tiếp CHƯA DÙNG của chữ yêu
          // cầu trong pool cấp phòng — FE hiện mức "mỏng" của chữ và biết
          // khi nào gợi ý học sẽ tự mở (≤ 5).
          // Phòng chủ đề: trường cộng thêm topicKey (null = không chủ đề).
          topicKey: game.topicKey,
          ...(game.levelCap
            ? {
                continuationCount: requiredLetter
                  ? countContinuations(game.levelCap, requiredLetter, game.usedWords, topicFilterFor(game))
                  : 0,
                // Vá hạt giống (chỉ lượt ĐẦU TIÊN của ván): 'match:start'
                // phát trước khi startGame chèn hạt giống nên snapshot
                // đầu của FE có chuỗi rỗng — kèm luôn từ mở đầu + cấp
                // của nó (tra từ pool, cùng nguồn với trường 'level' ở
                // 'word:accepted') để FE dựng đầu chuỗi kèm nhãn cấp
                // ngay từ đầu ván thay vì chờ 'word:accepted' đầu tiên.
                ...(game.currentTurnId === 1 && game.wordChain.length > 0
                  ? {
                      openingWord: game.wordChain[0],
                      openingLevel: lookupSystemWord(game.wordChain[0])?.level ?? null,
                    }
                  : {}),
              }
            : {}),
        });
      },
      onWordAccepted: (game, playerId, word) => {
        io.to(matchSocketRoom).emit('word:accepted', {
          matchId: game.matchId,
          userId: playerId,
          word,
          chain: game.wordChain,
          // Pha 1 (trường cộng thêm): đoạn của từ vừa nối; ở ván có cấp
          // kèm cấp của từ và cờ nối chữ hiếm (lấy từ chainMeta — callback
          // này chạy TRƯỚC advanceTurn nên mục cuối chainMeta chính là từ
          // vừa được nhận).
          segment: game.chainMeta[game.chainMeta.length - 1]?.segment ?? game.currentSegment,
          ...(game.levelCap
            ? {
                level: lookupSystemWord(word)?.level ?? null,
                rareConnection: game.chainMeta[game.chainMeta.length - 1]?.rareConnection ?? false,
              }
            : {}),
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
          // Đợt A (trường CỘNG THÊM): turnId của lượt bị mất mạng —
          // callback này chạy đồng bộ trong loseLife TRƯỚC khi lượt
          // mới được cấp, nên game.currentTurnId tại đây chính là
          // lượt bị trừ. FE dùng để bỏ qua banner nếu lượt đó đã có
          // từ được nhận (đường ân hạn phía engine đã chặn phần lớn,
          // đây là lớp đối chiếu phía hiển thị).
          turnId: game.currentTurnId,
        });
      },
      onTurnPaused: (game, playerId, turnId, remainingMs) => {
        // Đợt A: lượt ở vocab_practice vừa tạm dừng — báo cả phòng
        // trận (chế độ này chỉ có 1 người thật + bot nên thực tế là
        // báo cho chính người chơi) kèm remainingMs đã đóng băng để
        // FE dừng đồng hồ đúng số còn lại.
        io.to(matchSocketRoom).emit('turn:paused', {
          matchId: game.matchId,
          turnId,
          remainingMs,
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
      onChainBroken: (game, letter, segment, seedWord) => {
        // Pha 1 — đứt chuỗi lớp 3: chữ `letter` đã hết từ nối tiếp trong
        // pool; hệ thống gieo `seedWord` mở đoạn `segment` mới. KHÔNG ai
        // bị trừ mạng vì sự kiện này — FE hiện thông báo "đứt chuỗi" và
        // chuyển hiển thị sang đoạn mới.
        io.to(matchSocketRoom).emit('chain:broken', {
          matchId: game.matchId,
          letter,
          segment,
          seedWord,
          chain: game.wordChain,
        });
      },
      onHintRevealGraded: (game, playerId, hints, meta) => {
        // Pha 1 — gợi ý ở ván có cấp: dùng CHUNG tên sự kiện 'hint:reveal'
        // nhưng payload giàu hơn — words là mảng { word, meaningVi,
        // phonetic }, kèm cờ gợi ý học + số nối tiếp của chữ yêu cầu.
        // Chỉ gửi cho người xin gợi ý như luật cũ.
        const player = game.players.find(p => p.id === playerId);
        if (player?.socketId) {
          io.to(player.socketId).emit('hint:reveal', {
            matchId: game.matchId,
            words: hints,
            learningHint: meta.learningHint,
            continuationCount: meta.continuationCount,
          });
        }
      },
      onGameEnd: async (game, results) => {
        // N-2: gắn rpBefore/rpDelta/rpAfter cho kết quả Đấu hạng đơn —
        // đọc RP hiện tại của người chơi thật từ DB rồi tính bằng cùng
        // công thức calculateRankRp (bảng hạng + thưởng nối chữ hiếm
        // Pha 3) mà saveMatchResult dùng ngay sau đó (xem withRpPreview).
        // Đọc RP lỗi thì vẫn phát 'match:end' như cũ (thiếu trường RP)
        // thay vì chặn cả kết quả trận.
        let endResults: Array<{ userId: string; isBot: boolean; placement: number; wordsCount: number; rpBefore?: number | null; rpDelta?: number | null; rpAfter?: number | null; rpDeltaNominal?: number | null; rareConnections?: number | null; rareConnectionRpBonus?: number | null }> =
          results.map(r => ({
            userId: r.userId,
            isBot: r.isBot,
            placement: r.placement,
            wordsCount: r.wordsCount,
          }));
        if (game.mode === 'solo_rank') {
          try {
            const realIds = results.filter(r => !r.isBot).map(r => r.userId);
            if (realIds.length > 0) {
              const { rows } = await pool.query('SELECT id, rp FROM profiles WHERE id = ANY($1)', [realIds]);
              const rpByUserId = new Map<string, number>(rows.map((row: { id: string; rp: number }) => [row.id, row.rp]));
              // Pha 3: số lần nối chữ hiếm của từng người (từ kết quả
              // ván) đi vào withRpPreview để payload mang thưởng RP
              // nối hiếm — cùng đầu vào saveMatchResult nhận qua
              // participants, cùng hàm calculateRankRp.
              const rareByUserId = new Map(results.map(r => [r.userId, r.rareConnections]));
              endResults = withRpPreview(
                endResults.map(r => ({ ...r, rareConnections: rareByUserId.get(r.userId) ?? 0 })),
                game.mode,
                rpByUserId
              );
            }
          } catch (err) {
            console.error('[Game] Đọc RP cho match:end thất bại:', (err as Error).message);
          }
        }

        const endPayload: Record<string, unknown> = {
          matchId: game.matchId,
          results: endResults,
          wordChain: game.wordChain,
        };
        // Pha 1 + Pha 2: phần graded của payload kết ván (từ đã chơi kèm
        // cấp + nghĩa, isNewForPlayer, thống kê học) do buildGradedEndPayload
        // dựng — vocab tính theo người chơi duy nhất, phòng riêng tính
        // theo hợp nhất/tổng của mọi người thật trong phòng. Ván luật cũ
        // không thêm trường nào. Thống kê gradedStats ở đây vẫn là số
        // TỔNG của ván phục vụ huy hiệu/tổng kết học; RP thưởng nối
        // chữ hiếm (Pha 3, user chốt) tính THEO TỪNG NGƯỜI qua
        // results ở trên (rareConnections/rareConnectionRpBonus).
        const gradedEnd = buildGradedEndPayload(game);
        if (gradedEnd) {
          endPayload.levelCap = gradedEnd.levelCap;
          endPayload.playedWords = gradedEnd.playedWords;
          endPayload.gradedStats = gradedEnd.gradedStats;
        }

        io.to(matchSocketRoom).emit('match:end', endPayload);

        // Save match results (in-process, with retry)
        await saveMatchResults(game, results);

        // Cleanup
        matchCallbacks.delete(game.matchId);
        unregisterGame(game.matchId);
        if (game.roomCode) {
          removeRoom(game.roomCode);
        }
      },
      onGameDestroyed: (game) => {
        // Luật tự huỷ phòng (user chốt 28/10): ván bị huỷ vì không
        // còn người thật nào hiện diện — KHÔNG lưu kết quả, KHÔNG
        // tính RP (đó là điểm khác onGameEnd ở trên). Việc của tầng
        // này: báo phòng đã đóng cho socket nào còn trong kênh trận
        // (theo luật thì lúc huỷ không còn người thật — phát cho
        // chắc, client cũ bỏ qua sự kiện lạ) rồi dọn registry +
        // phòng y như khâu cleanup của onGameEnd.
        io.to(matchSocketRoom).emit('room:closed', {
          matchId: game.matchId,
          roomCode: game.roomCode ?? null,
          reason: 'NO_HUMANS_PRESENT',
        });
        matchCallbacks.delete(game.matchId);
        unregisterGame(game.matchId);
        if (game.roomCode) {
          removeRoom(game.roomCode);
        }
      },
    };
  }

  // ─── Tự huỷ phòng/ván khi không còn người thật (28/10) ────
  // Luật user chốt: phòng chỉ tồn tại khi còn ÍT NHẤT MỘT NGƯỜI THẬT
  // hiện diện ở bất kỳ vai nào (đang chơi / đã bị loại còn ở lại xem /
  // đang ở sảnh). HIỆN DIỆN ở tầng này được xét theo KẾT NỐI THẬT:
  // người chơi còn socket đang nối (userSockets) HOẶC còn trong ân
  // hạn reconnect (disconnectTimers — rời rồi quay lại trong ân hạn
  // thì phòng KHÔNG huỷ). Cộng thêm điều kiện roster của engine
  // (chưa rời chủ động — hasLeft) qua predicate truyền vào
  // destroyGame. Điểm kiểm tra duy nhất này được gọi sau MỌI sự kiện
  // thay đổi thành phần phòng: room:leave/match:leave (qua
  // performRoomLeave và handler match:leave) và khi ân hạn reconnect
  // chốt (onGraceExpired của handleDisconnect). Bị loại do hết mạng
  // KHÔNG gọi điểm này — khán giả bị loại vẫn hiện diện, phòng sống.
  function destroyGameIfNoHumansPresent(game: GameState): void {
    destroyGame(game, ensureMatchCallbacks(game), (p) =>
      !p.hasLeft && (userSockets.has(p.id) || disconnectTimers.has(p.id))
    );
  }

  // ─── Rời phòng riêng (P1-14) ──────────────────────────────
  // Dùng chung cho sự kiện 'room:leave' (người chơi chủ động) và dọn ghế
  // khi mất kết nối ở phòng chờ. Hai pha xử lý khác nhau:
  // - Ván đang chạy: phát 'player:left' cho cả phòng trận rồi loại người
  //   chơi khỏi trận NGAY qua leaveMatch — đường rời CHỦ ĐỘNG duy nhất:
  //   leaveMatch đặt cờ hasLeft TRƯỚC khi loại (qua eliminatePlayer bên
  //   trong) nên resync 'match:state' không kéo người đã rời lại ván,
  //   kể cả người ĐÃ bị loại sẵn (eliminatePlayer trần trả false ngay
  //   với họ và không ghi nhận gì — đúng ca "đã bị loại → bấm Về sảnh →
  //   quay lại tab bị đưa trở lại trận cũ"). Người đã bị loại thì
  //   leaveMatch chỉ đánh dấu hasLeft, không phát loại lần hai. Đường
  //   hết ân hạn reconnect (handleDisconnect → eliminatePlayer) KHÔNG
  //   đi qua đây và không đặt hasLeft — mất kết nối khác rời chủ động.
  //   Roster của trận giữ nguyên cho kết quả cuối ván.
  // - Phòng chờ: leaveRoom gỡ thành viên + chuyển host/giải tán, rồi phát
  //   'room:state' mới cho những người còn lại.
  // Đợt B (B-11): `leaverSocketId` là socket của chính người rời (khi
  // rời CHỦ ĐỘNG qua 'room:leave'/'match:leave'). Mọi phát sóng do lần
  // rời này gây ra phải TRỪ socket đó: trước đây handler gọi hàm này
  // TRƯỚC socket.leave nên người rời vẫn còn trong kênh phòng và nhận
  // lại 'room:state' sau khi rời — phía client, handler 'room:state'
  // dựng lại màn phòng chờ vô điều kiện, kéo người vừa rời quay lại
  // phòng (phải bấm Rời lần hai mới thoát hẳn). Đường disconnect không
  // truyền tham số này (socket đã ngắt, phát sóng không tới được nữa).
  function performRoomLeave(userId: string, roomCode: string, leaverSocketId?: string): void {
    const room = getRoom(roomCode);
    if (!room) return;
    const game = room.game;
    const toRoom = (channel: string) =>
      leaverSocketId ? io.to(channel).except(leaverSocketId) : io.to(channel);

    if (game.started && !game.ended) {
      const callbacks = ensureMatchCallbacks(game);
      toRoom(matchRoomOf(game)).emit('player:left', {
        matchId: game.matchId,
        userId,
        reason: 'leave',
      });
      leaveRoom(roomCode, userId);
      leaveMatch(game, userId, callbacks);
      // Luật tự huỷ (28/10): người vừa rời có thể là người thật hiện
      // diện CUỐI CÙNG (kể cả khi họ chỉ là khán giả đã bị loại —
      // leaveMatch lúc đó chỉ đặt hasLeft). Nếu vậy, huỷ ván ngay:
      // bot không tự đấu tiếp trong một phòng không còn ai xem.
      // leaveMatch đã kết ván có kết quả (chỉ còn ≤1 người đang chơi)
      // thì destroyGame tự no-op trên ván đã ended.
      destroyGameIfNoHumansPresent(game);
      return;
    }

    if (game.ended) {
      // Ván đã xong, phòng sắp bị dọn ở onGameEnd — chỉ cần gỡ thành viên.
      leaveRoom(roomCode, userId);
      return;
    }

    // Đợt B (B-12): host TRƯỚC khi rời — leaveRoom chỉ trả newHostId
    // khi người rời đúng là host cũ, nên previousHostId lấy tại đây.
    const previousHostId = room.hostId;
    const result = leaveRoom(roomCode, userId);
    if (result.dissolved || !result.room) return;
    toRoom(`room:${roomCode}`).emit('room:state', {
      roomCode,
      hostId: result.room.hostId,
      // Pha 2: trần cấp của phòng (null = luật cũ) — phòng chờ hiện cấp.
      levelCap: result.room.game.levelCap,
      topicKey: result.room.game.topicKey,
      // Mục 2 + 4 (trường cộng thêm): nhịp phòng + cờ bot hunter để cả
      // phòng thấy cấu hình phòng như nhau.
      turnPace: result.room.game.turnPace,
      botHunterEnabled: result.room.game.botHunterEnabled,
      players: result.room.game.players.map(p => ({
        id: p.id,
        displayName: p.displayName,
        avatar: p.avatar,
        isBot: p.isBot,
        // Mục 4: hồ sơ bot công khai (null = người thật).
        botProfile: p.botProfile ?? null,
      })),
    });
    // Đợt B (B-12, sự kiện CỘNG THÊM — client cũ bỏ qua): báo riêng
    // việc chuyển chủ phòng cho những người còn lại, thay vì bắt họ
    // tự suy từ dấu chủ phòng trong 'room:state'.
    if (result.newHostId) {
      toRoom(`room:${roomCode}`).emit('room:host_transferred', {
        roomCode,
        previousHostId,
        newHostId: result.newHostId,
      });
    }
  }

  // ─── Save Match Results ─────────────────────────────────────
  // Sau khi gộp vào server chính: gọi thẳng saveMatchResult() trong cùng tiến
  // trình (services/wordchainMatches) thay cho vòng lặp HTTP tới backend +
  // X-Internal-Secret như thời mini-service riêng.

  async function saveMatchResults(game: GameState, results: MatchResult[], retries = 3): Promise<void> {
    const endedAtDate = new Date();
    const payload = {
      matchId: game.matchId,
      mode: game.mode,
      roomCode: game.roomCode || null,
      wordChain: game.wordChain,
      startedAt: game.startedAt.toISOString(),
      endedAt: endedAtDate.toISOString(),
      participants: results.map(r => ({
        participantId: r.participantId,
        userId: r.userId,
        isBot: r.isBot,
        placement: r.placement,
        wordsCount: r.wordsCount,
        streak: r.streak,
        // Pha 3: đầu vào RP thưởng nối chữ hiếm của saveMatchResult
        // (chỉ solo_rank dùng; mode khác bỏ qua như trước).
        rareConnections: r.rareConnections,
        // Đợt 2 (hợp đồng đóng băng A↔B): CHỈ daily_chain mang
        // lifelinesUsed — lấy từ Player trong game (MatchResult không
        // mang số này); service dùng nó cho daily/challenge attempts,
        // mode khác bỏ qua như rareConnections.
        ...(game.mode === 'daily_chain'
          ? { lifelinesUsed: game.players.find(p => p.id === r.userId)?.lifelinesUsed ?? 0 }
          : {}),
      })),
      // Đợt 2 (mục 5): CHỈ daily_chain mang khối daily — service ghi
      // word_chain_daily_attempts (+ challenge attempts khi có
      // challengeId) và metadata của session từ khối này.
      ...(game.mode === 'daily_chain'
        ? {
            daily: {
              dateKey: game.dailyDateKey,
              level: game.levelCap,
              startWord: game.startWordOverride ?? game.wordChain[0] ?? null,
              challengeId: game.challengeId,
              durationMs: Math.max(0, endedAtDate.getTime() - game.startedAt.getTime()),
            },
          }
        : {}),
      // Đợt 3 (mục 10.5): CHỈ solo_rank mang khối ranked — ghi dữ
      // kiện bracket (levelCap đã chốt của ván) vào metadata của
      // session để các đợt sau có dữ kiện tách league theo
      // bracket. Đợt này chỉ GHI, không dùng để tính/xếp gì;
      // service validate nhẹ (sai/thiếu → bỏ qua, không 422).
      ...(game.mode === 'solo_rank'
        ? {
            ranked: {
              levelCap: game.levelCap,
            },
          }
        : {}),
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

      const previousSocketId = userSockets.get(userId);
      const previousSocket =
        previousSocketId && previousSocketId !== socket.id
          ? io.sockets.sockets.get(previousSocketId)
          : undefined;

      // THỨ TỰ QUAN TRỌNG (N-1/T-3): trỏ ánh xạ sang socket MỚI trước,
      // đá socket cũ sau. Handler 'disconnect' của socket cũ có thể chạy
      // ngay giữa chừng register này (disconnect(true) đóng transport
      // gần như đồng bộ); nếu lúc đó userSockets vẫn trỏ socket cũ, nó
      // kết luận "chưa bị thay thế" → đặt timer loại 15s (N-1) hoặc gỡ
      // ghế phòng chờ ngay bằng performRoomLeave (T-3) — và register
      // chạy tiếp sau đó không còn gì để resync. Trỏ trước thì mọi
      // thời điểm xử lý disconnect của socket cũ đều thấy trạng thái
      // "đã bị thay thế" và đi đúng nhánh giữ chỗ/giữ ghế.
      socketUsers.set(socket.id, { userId, displayName, avatar });
      userSockets.set(userId, socket.id);

      // Cancel reconnect timer if exists
      const timer = disconnectTimers.get(userId);
      if (timer) {
        clearTimeout(timer);
        disconnectTimers.delete(userId);
      }

      // Một profile chỉ có 1 socket active: socket mới đá socket cũ (phục vụ reconnect)
      // T-6: báo TRƯỚC cho socket cũ bằng sự kiện riêng 'session:replaced'
      // để phía client phân biệt "bị tab/phiên khác thay thế" với rớt mạng
      // thường — client nhận sự kiện này sẽ ngắt hẳn và KHÔNG tự reconnect
      // tranh lại (trước đây hai tab cùng tài khoản đá nhau vô hạn). Thứ tự
      // emit-trước-disconnect trên cùng một kết nối đảm bảo client xử lý
      // kịp sự kiện trước khi transport đóng.
      if (previousSocket) {
        previousSocket.emit('session:replaced', {
          message: 'Game đã được mở ở tab/phiên khác. Kết nối tại đây đã dừng.',
        });
        previousSocket.disconnect(true);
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
          // Pha 1: cấp phòng của ván (null ở ván luật cũ)
          levelCap: activeGame.levelCap,
          // Phòng theo chủ đề: key chủ đề của ván (null = không chủ đề).
          topicKey: activeGame.topicKey,
          // Đếm nối tiếp của chữ yêu cầu: ván có cấp + chủ đề đếm CÓ LỌC
          // chủ đề (như turn:start); ván không cấp → trường này vắng mặt
          // ở nhánh chainMeta dưới, nên cộng ở đây khi có cấp.
          ...(activeGame.levelCap
            ? {
                continuationCount: (() => {
                  const req = getRequiredLetter(activeGame);
                  return req
                    ? countContinuations(activeGame.levelCap, req, activeGame.usedWords, topicFilterFor(activeGame))
                    : 0;
                })(),
              }
            : {}),
          // Mục 2 (trường cộng thêm): nhịp của ván resync — FE hiện
          // nhãn nhịp trong GameScreen từ chính snapshot này.
          turnPace: activeGame.turnPace,
          // Đợt 2 (trường cộng thêm): ngữ cảnh Daily cho resync —
          // cùng khối `daily` như ở 'match:start' (mục 5.6) để sau
          // F5/reconnect giữa ván Daily, FE khôi phục đúng activeDaily
          // (màn kết quả cần dateKey/dayNumber/challengeId). Ván
          // daily_chain luôn có dailyDateKey + startWordOverride.
          ...(activeGame.mode === 'daily_chain' &&
          activeGame.dailyDateKey &&
          activeGame.startWordOverride
            ? {
                daily: {
                  dateKey: activeGame.dailyDateKey,
                  dayNumber: dailyDayNumber(activeGame.dailyDateKey),
                  challengeId: activeGame.challengeId,
                  startWord: activeGame.startWordOverride,
                },
              }
            : {}),
          roomCode: activeGame.roomCode ?? null,
          wordChain: activeGame.wordChain,
          players: activeGame.players.map(p => ({
            id: p.id,
            displayName: p.displayName,
            avatar: p.avatar,
            isBot: p.isBot,
            // Mục 4: hồ sơ bot công khai (null = người thật).
            botProfile: p.botProfile ?? null,
            lives: p.lives,
            eliminated: p.eliminated,
            hasLeft: p.hasLeft,
            // Trường cộng thêm — resync khôi phục đúng thẻ "Đang bận" của cả phòng.
            away: p.away,
            wordsCount: p.wordsCount,
          })),
          currentPlayerId: getCurrentPlayer(activeGame)?.id ?? null,
          deadline: activeGame.turnDeadline,
          // Đợt A (trường CỘNG THÊM): turnId của lượt hiện tại để FE
          // resync gửi kèm đúng turnId khi nộp từ sau reconnect.
          turnId: activeGame.currentTurnId,
          // B15 (trường CỘNG THÊM): trạng thái pause của lượt hiện tại
          // — snapshot trước đây không mang trường này nên sau F5 giữa
          // lúc pause, FE nhận deadline cũ đã qua trong khi server vẫn
          // đóng băng lượt. Chỉ phơi { playerId, turnId, remainingMs }
          // đã đóng băng (không phơi timer nội bộ); không pause → null.
          pausedTurn: activeGame.pausedTurn
            ? {
                playerId: activeGame.pausedTurn.playerId,
                turnId: activeGame.pausedTurn.turnId,
                remainingMs: activeGame.pausedTurn.remainingMs,
              }
            : null,
          // T-5: số gợi ý CHÍNH NGƯỜI CHƠI NÀY đã dùng trong trận —
          // snapshot chỉ phát cho socket vừa register nên mang số liệu
          // cá nhân là đúng chỗ; thiếu trường này FE đặt lại hintsUsed
          // về 0 sau F5 và hiện "(3 lần còn)" sai thực tế.
          hintsUsed: player?.hintsUsed ?? 0,
          // Trường CỘNG THÊM như ở 'turn:start': resync cũng phải cho FE
          // đủ dữ kiện để kẹp đồng hồ + biết chữ cái bắt buộc ngay, không
          // phải chờ sự kiện lượt tiếp theo.
          turnDurationMs: activeGame.turnTimeMs,
          serverNow: Date.now(),
          requiredLetter: getRequiredLetter(activeGame),
          // Pha 1: resync khôi phục đúng đoạn chuỗi hiện tại + tổng số
          // lần đứt chuỗi của ván (ván luật cũ luôn là đoạn 1 / 0 lần).
          currentSegment: activeGame.currentSegment,
          chainBreaks: activeGame.chainBreaks,
          // Vá hạt giống (chỉ ván có cấp): meta ĐẦY ĐỦ của chuỗi để
          // resync dựng lại nhãn cấp/huy hiệu cho MỌI từ — kể cả hạt
          // giống mở ván và từ gieo lại sau đứt chuỗi (trước đây resync
          // chỉ dựng được placeholder, cấp của hạt giống luôn null).
          // Mảng song song 1-1 với wordChain: cấp tra từ pool
          // (chainMeta nội bộ không lưu cấp), các cờ/đoạn lấy từ
          // chainMeta của ván. Ván luật cũ KHÔNG thêm trường này.
          ...(activeGame.levelCap
            ? {
                chainMeta: activeGame.wordChain.map((word, i) => ({
                  level: lookupSystemWord(word)?.level ?? null,
                  rareConnection: activeGame.chainMeta[i]?.rareConnection ?? false,
                  viaLifeline: activeGame.chainMeta[i]?.viaLifeline ?? false,
                  segment: activeGame.chainMeta[i]?.segment ?? activeGame.currentSegment,
                  // B-26 (Đợt B): người đã nộp từ này — FE hiện avatar
                  // nhỏ trên chip chuỗi để biết từ của ai.
                  playerId: activeGame.chainMeta[i]?.playerId ?? null,
                })),
              }
            : {}),
        });
        // P1-11: người chơi vừa quay lại sau mất kết nối — báo cho cả trận
        // để FE gỡ trạng thái "đang mất kết nối" trên thẻ người chơi.
        io.to(matchRoomOf(activeGame)).emit('player:rejoined', {
          matchId: activeGame.matchId,
          userId,
        });
      } else {
        // T-3: không có trận đang chạy, nhưng user có thể đang ngồi ở
        // PHÒNG CHỜ phòng riêng chưa bắt đầu. Phòng chờ không đăng ký
        // vào gamesByMatchId (chỉ đăng ký khi startRoom) nên nhánh trên
        // không thấy; socket mới vì thế trước đây không hề join lại
        // kênh room:${code} cũng không nhận snapshot — danh sách phòng
        // trên màn họ đóng băng tới khi ván bắt đầu. Nay: nối lại ánh
        // xạ socket, join lại kênh phòng và phát 'room:state' hiện tại
        // cho riêng socket này.
        const waitingRoom = findRoomByUserId(userId);
        if (waitingRoom && !waitingRoom.game.started) {
          waitingRoom.playerSockets.set(userId, socket.id);
          const roomPlayer = waitingRoom.game.players.find(p => p.id === userId);
          if (roomPlayer) roomPlayer.socketId = socket.id;
          socket.join(`room:${waitingRoom.code}`);
          socket.emit('room:state', {
            roomCode: waitingRoom.code,
            hostId: waitingRoom.hostId,
            // Pha 2: trần cấp của phòng (null = luật cũ).
            levelCap: waitingRoom.game.levelCap,
            topicKey: waitingRoom.game.topicKey,
            // Mục 2 + 4 (trường cộng thêm): nhịp phòng + cờ bot hunter.
            turnPace: waitingRoom.game.turnPace,
            botHunterEnabled: waitingRoom.game.botHunterEnabled,
            players: waitingRoom.game.players.map(p => ({
              id: p.id,
              displayName: p.displayName,
              avatar: p.avatar,
              isBot: p.isBot,
              botProfile: p.botProfile ?? null,
            })),
          });
        }
      }
    });

    // ── Solo Rank Queue ──
    socket.on('queue:join', async (data: { userId: string; mode: string; levelCap?: string }) => {
      const userInfo = socketUsers.get(socket.id);
      if (!userInfo) {
        socket.emit('error', { code: 'NOT_REGISTERED', message: 'Vui lòng đăng ký trước' });
        return;
      }

      if (data.mode === 'vocab_practice') {
        // Pha 1: Học từ mới THEO CẤP — cấp lấy từ data.levelCap do client
        // gửi (thiếu/sai → A2 qua normalizeLevelCap). Client cũ không gửi
        // cấp vẫn vào được ván A2 như mặc định đã chốt.
        const levelCap = normalizeLevelCap(data.levelCap);

        // Pool theo cấp chưa sẵn sàng (đang nạp / nạp lỗi lúc boot): TỪ
        // CHỐI tạo ván một cách sạch bằng lỗi riêng để FE báo đúng lý do,
        // đồng thời kích hoạt nạp lại — không tạo ván "không luật", không
        // ảnh hưởng các chế độ khác.
        if (!isGradedPoolReady()) {
          void ensureGradedPoolLoading();
          socket.emit('error', {
            code: 'POOL_NOT_READY',
            message: 'Bộ từ vựng theo cấp đang được nạp, vui lòng thử lại sau ít giây.',
          });
          return;
        }

        // Chụp tập từ người chơi ĐÃ GẶP tại thời điểm bắt đầu ván (bảng
        // encounter user_vocabularies — saveMatchResult ghi sau mỗi ván)
        // để payload kết ván tính isNewForPlayer. Đọc lỗi → snapshot
        // rỗng (mọi từ coi là mới), không chặn ván vì một thống kê phụ.
        let knownWords = new Set<string>();
        try {
          const { rows } = await pool.query(
            'SELECT word FROM user_vocabularies WHERE profile_id = $1',
            [userInfo.userId]
          );
          knownWords = new Set<string>(
            (rows as Array<{ word: string }>).map(r => r.word)
          );
        } catch (err) {
          console.error('[Game] Chụp tập từ đã gặp cho ván theo cấp thất bại:', (err as Error).message);
        }

        // Người chơi đã ngắt kết nối trong lúc chờ truy vấn → không tạo
        // ván mồ côi (handler disconnect đã chạy qua trước khi ván tồn tại).
        if (!socket.connected) return;

        // Create instant game with 4 bots
        // WC-03: tạo game → vào phòng sự kiện match:${matchId} → callbacks registry
        // → match:start → startGame. Một phòng + một bộ callbacks cho cả trận.
        const game = createVocabPractice(
          userInfo.userId, userInfo.displayName, userInfo.avatar, socket.id, levelCap
        );
        game.knownWordsSnapshot = knownWords;

        socket.join(matchRoomOf(game));
        const callbacks = ensureMatchCallbacks(game);

        socket.emit('match:start', {
          matchId: game.matchId,
          players: game.players.map(p => ({
            id: p.id,
            displayName: p.displayName,
            avatar: p.avatar,
            isBot: p.isBot,
            // Mục 4: hồ sơ bot công khai (vocab = 'opener'; null = người thật).
            botProfile: p.botProfile ?? null,
            lives: p.lives,
          })),
          wordChain: game.wordChain,
          mode: game.mode,
          levelCap: game.levelCap,
          topicKey: game.topicKey,
          // Mục 2: nhịp của ván (chỉ custom_room mới khác null).
          turnPace: game.turnPace,
        });

        startGame(game, callbacks);
        return;
      }

      // Solo Rank queue — Pha 3 (§4.7/§5): đấu hạng chia BRACKET theo
      // cấp. Cấp lấy từ data.levelCap do client chọn ở sảnh (thiếu/sai
      // → A2 qua normalizeLevelCap, như đường vocab). Người chơi vào
      // hàng đợi CỦA BRACKET ĐÓ; ghép ván chỉ trong cùng bracket.
      const rankLevelCap = normalizeLevelCap(data.levelCap);

      // Ván bracket gác cổng bằng pool theo cấp — pool chưa sẵn sàng
      // thì từ chối sạch bằng POOL_NOT_READY như đường vocab (không
      // xếp hàng cho một ván "không luật").
      if (!isGradedPoolReady()) {
        void ensureGradedPoolLoading();
        socket.emit('error', {
          code: 'POOL_NOT_READY',
          message: 'Bộ từ vựng theo cấp đang được nạp, vui lòng thử lại sau ít giây.',
        });
        return;
      }

      joinSoloQueue(userInfo.userId, userInfo.displayName, userInfo.avatar, socket.id, rankLevelCap);
      socket.emit('queue:joined', { position: 1 }); // simplified
    });

    socket.on('queue:leave', () => {
      const userInfo = socketUsers.get(socket.id);
      if (!userInfo) return;
      leaveQueueBySocket(socket.id);

      // T-2: Học từ mới không hề nằm trong hàng đợi — ván được tạo VÀ
      // bắt đầu ngay ở 'queue:join', nên leaveQueueBySocket không chạm
      // được tới nó; trước đây ván cứ chạy tiếp, register sau đó resync
      // kéo người chơi lại và ván vẫn lưu vào lịch sử. Nay: người chơi
      // có ván vocab đang chạy thì HUỶ HẲN ván (abortGame: không phát
      // 'match:end', không lưu kết quả), gỡ đăng ký để resync không
      // kéo lại, và rút socket khỏi phòng sự kiện của trận. Ván vocab
      // chỉ có 1 người thật + bot nên huỷ là huỷ cả ván; Đấu hạng đơn
      // đang chạy không đi đường này (rời giữa trận dùng 'match:leave').
      const vocabGame = findActiveGameByUserId(userInfo.userId);
      if (vocabGame && vocabGame.mode === 'vocab_practice' && !vocabGame.ended) {
        abortGame(vocabGame);
        matchCallbacks.delete(vocabGame.matchId);
        unregisterGame(vocabGame.matchId);
        socket.leave(matchRoomOf(vocabGame));
      }
    });

    // ── Daily Chain (Đợt 2, mục 5) ──
    // Đường khởi ván DÙNG CHUNG cho 'daily:start' và 'challenge:start':
    // chụp knownWordsSnapshot như đường vocab (payload graded cuối ván
    // + cầu nối FSRS chạy nguyên vẹn; ván 1 người nên KHÔNG cần
    // snapshotKnownWordsByPlayer), tạo ván qua createDailyGame, phát
    // 'match:start' cùng shape đường vocab CỘNG khối daily (chỉ mode
    // này mới có khối đó), rồi mới startGame — đúng thứ tự WC-03.
    async function startDailyChainGame(
      userInfo: { userId: string; displayName: string; avatar: string },
      levelCap: CefrLevel,
      startWord: string,
      dateKey: string,
      challengeId: string | null
    ): Promise<void> {
      let knownWords = new Set<string>();
      try {
        const { rows } = await pool.query(
          'SELECT word FROM user_vocabularies WHERE profile_id = $1',
          [userInfo.userId]
        );
        knownWords = new Set<string>(
          (rows as Array<{ word: string }>).map(r => r.word)
        );
      } catch (err) {
        console.error('[Game] Chụp tập từ đã gặp cho ván Daily thất bại:', (err as Error).message);
      }

      // Người chơi đã ngắt kết nối trong lúc chờ truy vấn → không tạo ván mồ côi.
      if (!socket.connected) return;

      const game = createDailyGame(
        userInfo.userId, userInfo.displayName, userInfo.avatar, socket.id,
        levelCap, startWord, { dateKey, challengeId }
      );
      game.knownWordsSnapshot = knownWords;

      socket.join(matchRoomOf(game));
      const callbacks = ensureMatchCallbacks(game);

      socket.emit('match:start', {
        matchId: game.matchId,
        players: game.players.map(p => ({
          id: p.id,
          displayName: p.displayName,
          avatar: p.avatar,
          isBot: p.isBot,
          botProfile: p.botProfile ?? null,
          lives: p.lives,
        })),
        wordChain: game.wordChain,
        mode: game.mode,
        levelCap: game.levelCap,
        topicKey: game.topicKey,
        turnPace: game.turnPace,
        // Khối daily (mục 5.6) — CHỈ mode daily_chain mới mang.
        daily: {
          dateKey,
          dayNumber: dailyDayNumber(dateKey),
          challengeId,
          startWord,
        },
      });

      startGame(game, callbacks);
    }

    // Gác cổng dùng chung hai sự kiện Daily: pool chưa sẵn sàng →
    // POOL_NOT_READY (như đường vocab); đang có ván dở → ALREADY_IN_GAME
    // (đường quay lại ván dở là resync khi register, không phải start mới).
    function dailyGate(userInfo: { userId: string }): boolean {
      if (!isGradedPoolReady()) {
        void ensureGradedPoolLoading();
        socket.emit('error', {
          code: 'POOL_NOT_READY',
          message: 'Bộ từ vựng theo cấp đang được nạp, vui lòng thử lại sau ít giây.',
        });
        return false;
      }
      if (findActiveGameByUserId(userInfo.userId)) {
        socket.emit('error', {
          code: 'ALREADY_IN_GAME',
          message: 'Bạn đang có một ván chưa kết thúc. Hãy hoàn thành hoặc rời ván đó trước.',
        });
        return false;
      }
      return true;
    }

    socket.on('daily:start', async (data: { levelCap?: string }) => {
      const userInfo = socketUsers.get(socket.id);
      if (!userInfo) {
        socket.emit('error', { code: 'NOT_REGISTERED', message: 'Vui lòng đăng ký trước' });
        return;
      }
      if (!dailyGate(userInfo)) return;

      const levelCap = normalizeLevelCap(data?.levelCap);
      const dateKey = vnDateKey(new Date());
      const seed = getDailySeed(levelCap, dateKey);
      if (!seed) {
        // Pool báo sẵn sàng nhưng seed không tra được (pool rỗng ở cấp
        // này) — từ chối sạch cùng mã như pool chưa sẵn sàng.
        socket.emit('error', {
          code: 'POOL_NOT_READY',
          message: 'Bộ từ vựng theo cấp đang được nạp, vui lòng thử lại sau ít giây.',
        });
        return;
      }

      await startDailyChainGame(userInfo, levelCap, seed.word, dateKey, null);
    });

    socket.on('challenge:start', async (data: { challengeId?: string }) => {
      const userInfo = socketUsers.get(socket.id);
      if (!userInfo) {
        socket.emit('error', { code: 'NOT_REGISTERED', message: 'Vui lòng đăng ký trước' });
        return;
      }
      if (!dailyGate(userInfo)) return;

      const challengeId = typeof data?.challengeId === 'string' ? data.challengeId : '';
      // Tra thử thách TRỰC TIẾP bằng SQL vào bảng word_chain_challenges
      // (migration 043 / service của Worker B): schema theo thiết kế
      // mục 5c — id, creator_profile_id, date_key, level, start_word.
      // Truy vấn lỗi (vd bảng chưa kịp tạo ở môi trường chạy trước B)
      // coi như không tra được thử thách → CHALLENGE_NOT_FOUND, không
      // tạo ván "thách đấu giả".
      let challenge: { id: string; date_key: unknown; level: unknown; start_word: unknown } | null = null;
      if (challengeId) {
        try {
          const { rows } = await pool.query(
            'SELECT id, date_key, level, start_word FROM word_chain_challenges WHERE id = $1',
            [challengeId]
          );
          challenge = (rows as Array<{ id: string; date_key: unknown; level: unknown; start_word: unknown }>)[0] ?? null;
        } catch (err) {
          console.error('[Game] Tra thử thách Daily thất bại:', (err as Error).message);
          challenge = null;
        }
      }
      if (!challenge || typeof challenge.start_word !== 'string' || !challenge.start_word) {
        socket.emit('error', { code: 'CHALLENGE_NOT_FOUND', message: 'Thử thách không tồn tại hoặc đã bị xoá.' });
        return;
      }

      // Cấp + seed + ngày lấy TỪ THỬ THÁCH (không lấy từ client) —
      // công bằng cùng seed cho mọi người nhận thách đấu.
      const levelCap = normalizeLevelCap(challenge.level);
      const rawDate = challenge.date_key;
      const dateKey = rawDate instanceof Date
        ? `${rawDate.getUTCFullYear()}-${String(rawDate.getUTCMonth() + 1).padStart(2, '0')}-${String(rawDate.getUTCDate()).padStart(2, '0')}`
        : String(rawDate).slice(0, 10);

      await startDailyChainGame(userInfo, levelCap, challenge.start_word, dateKey, challenge.id);
    });

    // ── Custom Room ──
    // Pha 2: chủ phòng chọn TRẦN CẤP khi tạo phòng qua data.levelCap —
    // CÙNG chuẩn hoá như 'queue:join' Pha 1 (chỉ A1..C1, C2 ẩn; sai →
    // A2). Khác queue:join ở một điểm có chủ đích: trường VẮNG MẶT nghĩa
    // là phòng LUẬT CŨ không cấp (client cũ tạo phòng như trước đây) —
    // queue:join vắng mặt thì về A2 vì Học từ mới luôn là chế độ có cấp,
    // còn phòng riêng không cấp là một lựa chọn tường minh ("Không giới
    // hạn") của chủ phòng.
    socket.on('room:create', (data: { userId: string; levelCap?: string; turnPace?: string; botHunter?: boolean; topic?: string }) => {
      const userInfo = socketUsers.get(socket.id);
      if (!userInfo) {
        socket.emit('error', { code: 'NOT_REGISTERED', message: 'Vui lòng đăng ký trước' });
        return;
      }

      const levelCap = data?.levelCap === undefined || data?.levelCap === null
        ? null
        : normalizeLevelCap(data.levelCap);

      // Mục 2: nhịp phòng riêng do chủ phòng chọn — validate thuộc 3
      // giá trị ('relaxed'|'standard'|'fast'), sai/không có → 'standard'
      // (normalizeTurnPace trong game.ts; server là nguồn sự thật).
      const turnPace = normalizeTurnPace(data?.turnPace);
      // Mục 4: chỉ boolean true tường minh mới bật "Bot săn chữ khó".
      const botHunterEnabled = data?.botHunter === true;

      // Xin cấp mà pool theo cấp chưa sẵn sàng → từ chối tạo phòng sạch
      // bằng đúng mã POOL_NOT_READY như queue:join (không tạo phòng
      // "có cấp giả"). Tạo phòng không cấp không bị ảnh hưởng.
      if (levelCap && !isGradedPoolReady()) {
        void ensureGradedPoolLoading();
        socket.emit('error', {
          code: 'POOL_NOT_READY',
          message: 'Bộ từ vựng theo cấp đang được nạp, vui lòng thử lại sau ít giây.',
        });
        return;
      }

      // Phòng theo chủ đề: topic sai/vắng → null = không chủ đề
      // (normalizeTopicRoomKey — tương thích ngược tuyệt đối).
      const topicKey = normalizeTopicRoomKey(data?.topic);

      // Gác cổng chủ đề (đúng khuôn POOL_NOT_READY hiện có):
      // - có chủ đề mà pool chủ đề chưa sẵn sàng → POOL_NOT_READY + nạp lại;
      // - có chủ đề + có cấp mà giao pool cấp ∩ chủ đề rỗng → POOL_NOT_READY;
      // - có chủ đề + không cấp mà tập lemma chủ đề rỗng → POOL_NOT_READY.
      if (topicKey && !isTopicPoolReady()) {
        void ensureTopicPoolLoading();
        socket.emit('error', {
          code: 'POOL_NOT_READY',
          message: 'Bộ từ vựng theo chủ đề đang được nạp, vui lòng thử lại sau ít giây.',
        });
        return;
      }
      if (topicKey && levelCap && countTopicPlayable(topicKey, levelCap) === 0) {
        socket.emit('error', {
          code: 'POOL_NOT_READY',
          message: 'Chủ đề này chưa có từ chơi được ở cấp đã chọn, vui lòng chọn cấp hoặc chủ đề khác.',
        });
        return;
      }
      if (topicKey && !levelCap) {
        const topicSet = getTopicLemmaSet(topicKey);
        if (!topicSet || topicSet.size === 0) {
          socket.emit('error', {
            code: 'POOL_NOT_READY',
            message: 'Chủ đề này chưa có từ chơi được, vui lòng chọn chủ đề khác.',
          });
          return;
        }
      }

      const room = createRoom(userInfo.userId, userInfo.displayName, userInfo.avatar, socket.id, levelCap, turnPace, botHunterEnabled, topicKey);
      socket.join(`room:${room.code}`);
      socket.emit('room:created', {
        roomCode: room.code,
        hostId: room.hostId,
        // Pha 2: trần cấp của phòng vừa tạo (null = luật cũ).
        levelCap: room.game.levelCap,
        topicKey: room.game.topicKey,
        // Mục 2 + 4 (trường cộng thêm): nhịp đã chốt + cờ bot hunter.
        turnPace: room.game.turnPace,
        botHunterEnabled: room.game.botHunterEnabled,
        players: room.game.players.map(p => ({
          id: p.id,
          displayName: p.displayName,
          avatar: p.avatar,
          isBot: p.isBot,
          botProfile: p.botProfile ?? null,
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
        // Pha 2: trần cấp của phòng (null = luật cũ) — người vừa vào
        // thấy ngay trần cấp ở phòng chờ trước khi ván bắt đầu.
        levelCap: room.game.levelCap,
        topicKey: room.game.topicKey,
        // Mục 2 + 4 (trường cộng thêm): nhịp phòng + cờ bot hunter —
        // người vừa vào thấy cấu hình phòng ngay ở phòng chờ.
        turnPace: room.game.turnPace,
        botHunterEnabled: room.game.botHunterEnabled,
        players: room.game.players.map(p => ({
          id: p.id,
          displayName: p.displayName,
          avatar: p.avatar,
          isBot: p.isBot,
          botProfile: p.botProfile ?? null,
        })),
      });
    });

    socket.on('room:start', async (data: { roomCode: string }) => {
      const userInfo = socketUsers.get(socket.id);
      if (!userInfo) return;

      const room = getRoom(data.roomCode);
      if (!room) {
        socket.emit('error', { code: 'ROOM_NOT_FOUND', message: roomErrorMessage('ROOM_NOT_FOUND', 'Không thể bắt đầu ván đấu') });
        return;
      }

      const result = startRoom(data.roomCode, userInfo.userId);

      if (result.error) {
        socket.emit('error', { code: result.error, message: roomErrorMessage(result.error, 'Không thể bắt đầu ván đấu') });
        return;
      }

      const game = result.game!;

      // Pha 2: ván phòng riêng CÓ CẤP — chụp tập từ đã gặp của TỪNG
      // người thật tại thời điểm bắt đầu (xem snapshotKnownWordsByPlayer).
      if (game.levelCap) {
        await snapshotKnownWordsByPlayer(game);
      }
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
          // Mục 4: hồ sơ bot công khai — bot phòng riêng là 'hunter'
          // khi chủ phòng bật botHunterEnabled, ngoài ra 'balanced'.
          botProfile: p.botProfile ?? null,
          lives: p.lives,
        })),
        wordChain: game.wordChain,
        mode: game.mode,
        levelCap: game.levelCap,
        topicKey: game.topicKey,
        // Mục 2: nhịp đã chốt của phòng — GameScreen hiện nhãn nhịp từ đây.
        turnPace: game.turnPace,
      });

      startGame(game, callbacks);
    });

    socket.on('room:leave', (data: { roomCode?: string }) => {
      const userInfo = socketUsers.get(socket.id);
      if (!userInfo || !data?.roomCode) return;

      const room = getRoom(data.roomCode);
      const matchRoom = room ? matchRoomOf(room.game) : null;

      // Đợt B (B-11): truyền socket.id để các phát sóng do lần rời này
      // gây ra trừ chính người rời (xem performRoomLeave) — một lần
      // bấm Rời là thoát hẳn, không bị 'room:state' kéo lại phòng.
      performRoomLeave(userInfo.userId, data.roomCode, socket.id);

      socket.leave(`room:${data.roomCode}`);
      if (matchRoom) socket.leave(matchRoom);

      // Đợt B (B-11, sự kiện CỘNG THÊM): xác nhận rời phòng gửi RIÊNG
      // cho người rời — phía client dùng làm điểm chốt thoát hẳn khỏi
      // màn phòng (client cũ không nghe sự kiện này vẫn thoát như cũ
      // nhờ không còn bị 'room:state' kéo lại).
      socket.emit('room:left', { roomCode: data.roomCode });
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
        // Đợt B (B-11): cùng kỷ luật trừ-socket-người-rời như 'room:leave'.
        performRoomLeave(userInfo.userId, roomCode, socket.id);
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

      // Luật tự huỷ (28/10): cùng điểm kiểm tra như đường phòng riêng
      // — người rời là người thật hiện diện cuối cùng thì huỷ ván
      // (ván ranked thường đã được onlyBotsRemainActive chốt CÓ kết
      // quả trong leaveMatch nên destroyGame no-op; chủ yếu áp cho
      // ván còn bot tự đấu mà không còn ai xem).
      destroyGameIfNoHumansPresent(game);

      // Người rời không nhận thêm sự kiện nào của ván này nữa (kể cả
      // 'match:end' muộn) — kết quả ván vẫn xem lại được qua lịch sử.
      socket.leave(matchRoom);
    });

    // ── Game Actions ──
    // Đợt A: turnId client gửi kèm (tuỳ chọn) — chỉ nhận số hữu hạn;
    // giá trị khác kiểu coi như client cũ (không mang turnId).
    socket.on('word:submit', (data: { matchId: string; word: string; turnId?: number }) => {
      const userInfo = socketUsers.get(socket.id);
      if (!userInfo) return;

      const game = getGameByMatchId(data.matchId);
      if (!game) return;

      // WC-03: dùng đúng bộ callbacks đã đăng ký cho trận — không tạo lại
      const callbacks = ensureMatchCallbacks(game);

      const word = typeof data.word === 'string' ? data.word : '';
      const turnId = typeof data.turnId === 'number' && Number.isFinite(data.turnId) ? data.turnId : undefined;
      const result = submitWord(game, userInfo.userId, word, callbacks, { turnId });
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
          // Pha 1 (chỉ OUT_OF_LEVEL ở ván có cấp): bài học kèm theo —
          // cấp thật của từ + nghĩa Việt để FE hiện ngay tại chỗ.
          ...(result.wordLevel ? { wordLevel: result.wordLevel } : {}),
          ...(result.code === 'OUT_OF_LEVEL' ? { meaningVi: result.meaningVi ?? null } : {}),
          // Luật chỉ dạng gốc (27/10): NOT_LEMMA kèm lemma gợi ý để FE
          // hiện "hãy nộp dạng gốc X" (message đã chứa sẵn gợi ý này).
          ...(result.code === 'NOT_LEMMA' && result.lemma ? { lemma: result.lemma } : {}),
        });
      }
    });

    // ── Phao đổi chữ (Pha 1 — chỉ ván có cấp) ──
    // Hợp đồng: client emit 'word:lifeline' { matchId, word } — sự kiện
    // RIÊNG thay vì cờ trong 'word:submit', để luật phao (bỏ qua điều
    // kiện chữ đầu) không lẫn vào đường nộp thường và log/thống kê tách
    // bạch. Từ được nhận → cả phòng nhận 'word:accepted' như thường
    // (chainMeta đã ghi viaLifeline); bị chặn → 'word:rejected' cho
    // riêng người nộp KÈM viaLifeline: true để FE phân biệt nguồn.
    socket.on('word:lifeline', (data: { matchId: string; word: string; turnId?: number }) => {
      const userInfo = socketUsers.get(socket.id);
      if (!userInfo) return;

      const game = getGameByMatchId(data.matchId);
      if (!game) return;

      const callbacks = ensureMatchCallbacks(game);

      const word = typeof data.word === 'string' ? data.word : '';
      const turnId = typeof data.turnId === 'number' && Number.isFinite(data.turnId) ? data.turnId : undefined;
      const result = submitLifelineWord(game, userInfo.userId, word, callbacks, { turnId });
      if (!result.valid) {
        socket.emit('word:rejected', {
          matchId: game.matchId,
          word,
          code: result.code ?? 'UNKNOWN',
          message: result.error ?? 'Từ bị từ chối',
          viaLifeline: true,
          ...(result.wordLevel ? { wordLevel: result.wordLevel } : {}),
          ...(result.code === 'OUT_OF_LEVEL' ? { meaningVi: result.meaningVi ?? null } : {}),
          ...(result.code === 'NOT_LEMMA' && result.lemma ? { lemma: result.lemma } : {}),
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

    // ── Tạm dừng / tiếp tục lượt (Đợt A, A-03 phía server) ────
    // Hợp đồng: client emit 'turn:pause' / 'turn:resume' { matchId }
    // khi mở/đóng hộp tra từ hoặc hộp xác nhận bỏ ván. Engine chỉ chấp
    // nhận ở vocab_practice cho người thật đang giữ lượt (xem
    // pauseTurn); ngoài điều kiện đó — kể cả mode khác — BỎ QUA LẶNG,
    // không phát lỗi, vì đây là tín hiệu phụ trợ hiển thị, không phải
    // hành động luật chơi. Pause thành công → cả phòng nhận
    // 'turn:paused' qua onTurnPaused; resume → 'turn:start' phát lại
    // (cùng turnId, deadline mới, resumed: true) qua onTurnStart.
    socket.on('turn:pause', (data: { matchId?: string }) => {
      const userInfo = socketUsers.get(socket.id);
      if (!userInfo || !data?.matchId) return;

      const game = getGameByMatchId(data.matchId);
      if (!game || game.ended) return;

      pauseTurn(game, userInfo.userId, ensureMatchCallbacks(game));
    });

    socket.on('turn:resume', (data: { matchId?: string }) => {
      const userInfo = socketUsers.get(socket.id);
      if (!userInfo || !data?.matchId) return;

      const game = getGameByMatchId(data.matchId);
      if (!game || game.ended) return;

      resumeTurn(game, userInfo.userId, ensureMatchCallbacks(game));
    });

    // ── Trạng thái "Đang bận" (away) — THUẦN HIỂN THỊ ─────────
    // Hợp đồng: client emit 'player:away' { matchId, away } khi
    // chuyển tab/cửa sổ (ẩn/hiện). Server ghi cờ vào Player.away rồi
    // phát lại 'player:away' { matchId, userId, away } cho CẢ phòng
    // trận (gồm cả người gửi) để mọi thẻ người chơi hiện đúng nhãn
    // "Đang bận". Trạng thái này THUẦN HIỂN THỊ: engine/luật/timer
    // TUYỆT ĐỐI không đọc nó — đồng hồ vẫn chạy, hết giờ vẫn trừ
    // mạng như thường khi người chơi đang away. Như 'turn:pause':
    // ngoài điều kiện (chưa register / ván không có hoặc đã kết
    // thúc / không phải người thật trong ván) thì BỎ QUA LẶNG,
    // không phát lỗi. Giá trị trùng với hiện tại cũng bỏ qua lặng
    // (khử trùng lặp phía server).
    socket.on('player:away', (data: { matchId?: string; away?: boolean }) => {
      const userInfo = socketUsers.get(socket.id);
      if (!userInfo || !data?.matchId) return;

      const game = getGameByMatchId(data.matchId);
      if (!game || game.ended) return;

      const player = game.players.find(p => p.id === userInfo.userId);
      if (!player || player.isBot) return;

      const away = data.away === true;
      if (player.away === away) return;

      player.away = away;
      io.to(matchRoomOf(game)).emit('player:away', {
        matchId: game.matchId,
        userId: userInfo.userId,
        away,
      });
    });

    // ── Chat ──
    socket.on('chat:send', (data: { channel: 'global' | 'room'; roomCode?: string; matchId?: string; message: string }) => {
      const userInfo = socketUsers.get(socket.id);
      if (!userInfo) return;

      // T-4: giới hạn tần suất theo userId (trượt 5 tin / 5 giây — xem
      // chat.ts). Vượt ngưỡng: bỏ qua tin; chỉ thỉnh thoảng mới báo lỗi
      // nhẹ theo mẫu sự kiện 'error' hiện hữu để không tạo bão lỗi
      // ngược về client đang flood.
      const rate = checkChatRateLimit(userInfo.userId);
      if (rate !== 'ok') {
        if (rate === 'limited-notify') {
          socket.emit('error', { code: 'CHAT_RATE_LIMITED', message: 'Bạn đang gửi tin quá nhanh. Vui lòng chờ một chút rồi gửi tiếp.' });
        }
        return;
      }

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

          // Trạng thái "Đang bận": xoá cờ bận của người vừa ngắt kết
          // nối — KHÔNG phát sự kiện riêng ('player:left' disconnect ở
          // trên đã báo cả phòng); khi quay lại, 'match:state' mang
          // trạng thái sạch và client tự báo lại nếu tab vẫn ẩn.
          // Guard !replacedByNewerSocket ở khối này là BẮT BUỘC:
          // socket mới có thể vừa báo lại away=true, disconnect muộn
          // của socket cũ không được xoá nhầm cờ đó.
          const disconnectedPlayer = activeGame.players.find(p => p.id === userInfo.userId);
          if (disconnectedPlayer) disconnectedPlayer.away = false;

          // N-1: CHỈ đặt timer loại khi socket vừa ngắt vẫn là socket
          // hiện hành. Trường hợp bị thay thế (reconnect thắng cuộc
          // đua): register của socket mới đã chạy TRƯỚC và đã gắn user
          // vào trận trở lại; sự kiện disconnect của socket cũ tới sau
          // — trước đây vẫn đặt timer vô điều kiện và không còn ai xoá
          // (register đã qua), nên 15s sau người đang chơi bình thường
          // bị loại oan. Kèm guard tại thời điểm timer cháy làm lớp
          // phòng thủ thứ hai: còn socket hiện hành thì không loại.
          const callbacks = ensureMatchCallbacks(activeGame);
          const existing = disconnectTimers.get(userInfo.userId);
          if (existing) clearTimeout(existing);
          // Luật tự huỷ (28/10): khi ân hạn CHỐT (onGraceExpired —
          // chạy sau eliminatePlayer, kể cả với khán giả đã bị loại
          // sẵn), trước hết dọn entry ân hạn của CHÍNH timer này khỏi
          // disconnectTimers (nếu không, entry cũ khiến predicate
          // hiện diện cứ tính người này "còn trong ân hạn" mãi và
          // phòng không bao giờ huỷ được), rồi xét lại hiện diện:
          // người thật cuối cùng vừa hết ân hạn → huỷ ván.
          let graceTimer: ReturnType<typeof setTimeout>;
          graceTimer = handleDisconnect(
            activeGame,
            userInfo.userId,
            callbacks,
            () => !userSockets.has(userInfo.userId),
            () => {
              if (disconnectTimers.get(userInfo.userId) === graceTimer) {
                disconnectTimers.delete(userInfo.userId);
              }
              destroyGameIfNoHumansPresent(activeGame);
            }
          );
          disconnectTimers.set(userInfo.userId, graceTimer);
        }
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

    // Pha 3: ván đấu hạng theo bracket — chụp snapshot từ đã gặp của
    // mọi người thật cho payload kết ván (ngữ nghĩa hợp nhất như phòng
    // riêng Pha 2). tryCreateMatch là đường đồng bộ nên nạp bất đồng
    // bộ ở đây; snapshot chỉ được đọc lúc kết ván (xem helper).
    if (game.mode === 'solo_rank' && game.levelCap) {
      void snapshotKnownWordsByPlayer(game);
    }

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
        // Mục 4: hồ sơ bot công khai (ranked = 'hunter'; null = người thật).
        botProfile: p.botProfile ?? null,
        lives: p.lives,
      })),
      wordChain: game.wordChain,
      mode: game.mode,
      levelCap: game.levelCap,
      topicKey: game.topicKey,
      // Mục 2: ranked không có nhịp tuỳ chọn → luôn null (nhịp 10s cố định).
      turnPace: game.turnPace,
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

  // Pha 0 game theo cấp: nạp pool CEFR bất đồng bộ (allowlist đóng gói +
  // word_definitions/word_forms trong DB). Không chặn khởi động; nạp lỗi
  // chỉ khiến ván theo cấp bị từ chối sạch bằng POOL_NOT_READY.
  void ensureGradedPoolLoading();

  // Phòng theo chủ đề: nạp pool chủ đề bất đồng bộ cạnh pool theo cấp
  // (word_tags topic:% + word_forms trong DB). Nạp lỗi chỉ khiến phòng
  // theo chủ đề bị từ chối sạch bằng POOL_NOT_READY.
  void ensureTopicPoolLoading();

  console.log(`[Game] Word Chain đã gắn vào server chính (Socket.IO cùng cổng với API)`);

  return io;
}
