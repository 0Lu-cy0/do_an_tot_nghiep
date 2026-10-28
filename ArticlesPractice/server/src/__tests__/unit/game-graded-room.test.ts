/**
 * Pha 2 game theo cấp — PHÒNG RIÊNG (custom_room) theo cấp CEFR
 * (GAME-CAP-DO-THIET-KE §4.7 + §5: "Chủ phòng chọn cấp; áp cùng bộ luật"):
 * - createRoom mang trần cấp vào GameState; không truyền cấp → luật cũ.
 * - Gác cổng trong phòng riêng DÙNG CHUNG cơ chế Pha 1 (gác theo
 *   game.levelCap, không theo mode): OUT_OF_LEVEL / NOT_IN_SYSTEM không
 *   trừ mạng, lần chặn thứ 4 trong lượt trừ mạng; bot chỉ chơi trong pool.
 * - buildGradedEndPayload cho phòng riêng: isNewForPlayer theo HỢP NHẤT
 *   snapshot của mọi người thật; gradedStats là TỔNG của cả phòng;
 *   vocab_practice giữ nguyên ngữ nghĩa Pha 1.
 *
 * Pool fixture tiêm qua __setGradedPoolForTest — cùng fixture với
 * game-graded-play.test.ts: pool A1 chơi được ab ba bc ca de ef fd qa qe
 * + form 'bas' (của ba); 'box' A1 bị loại vì kết thúc x; 'zebra' là B2.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
  createGame,
  addPlayer,
  startGame,
  submitWord,
  buildGradedEndPayload,
  getCurrentPlayer,
  type GameCallbacks,
  type GameState,
} from '../../game/game';
import { createRoom, startRoom, getGameByMatchId, removeRoom } from '../../game/room';
import { preloadWords } from '../../game/words';
import {
  buildGradedPool,
  __setGradedPoolForTest,
  lookupSystemWord,
  poolEntriesFor,
  levelIndex,
  type CefrLevel,
  type DefinitionInfo,
  type GradedPoolData,
} from '../../game/gradedPool';

// ─── Pool fixture (đồng bộ game-graded-play.test.ts) ────────

const PLAY_ALLOWLIST = new Map<string, CefrLevel>([
  ['ab', 'A1'], ['ba', 'A1'], ['bc', 'A1'], ['ca', 'A1'],
  ['de', 'A1'], ['ef', 'A1'], ['fd', 'A1'],
  ['qa', 'A1'], ['qe', 'A1'],
  ['box', 'A1'],
  ['zebra', 'B2'],
]);
const PLAY_DEFS = new Map<string, DefinitionInfo>([
  ['zebra', { phonetic: '/ˈziː.brə/', meaningVi: 'ngựa vằn' }],
  ['qa', { phonetic: '/kjuː eɪ/', meaningVi: 'hỏi đáp' }],
  ['qe', { phonetic: null, meaningVi: null }],
]);
const PLAY_FORMS: Array<readonly [string, string]> = [['bas', 'ba']];

function buildPlayPool(): GradedPoolData {
  return buildGradedPool(PLAY_ALLOWLIST, PLAY_DEFS, PLAY_FORMS);
}

// ─── Harness ────────────────────────────────────────────────

function makeCallbacks(): GameCallbacks {
  return {
    onTurnStart: () => {},
    onWordAccepted: () => {},
    onLifeLost: () => {},
    onPlayerEliminated: () => {},
    onHintReveal: () => {},
    onGameEnd: () => {},
    onChainBroken: () => {},
    onHintRevealGraded: () => {},
  };
}

/** Ván custom_room CÓ CẤP dựng tay giữa chừng: chuỗi cho sẵn, u1 giữ lượt. */
function makeGradedRoomGame(chain: string[]) {
  const game = createGame('custom_room', 'ROOM42', 'A1');
  addPlayer(game, 'u1', 'Một', '😀', false, 's1');
  addPlayer(game, 'u2', 'Hai', '😀', false, 's2');
  game.started = true;
  for (const w of chain) {
    game.wordChain.push(w);
    game.usedWords.add(w);
    game.chainMeta.push({ playerId: 'u1', viaLifeline: false, rareConnection: false, segment: 1 });
  }
  game.currentPlayerId = 'u1';
  return game;
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(1_000_000);
  __setGradedPoolForTest(buildPlayPool());
});

afterEach(() => {
  vi.useRealTimers();
  __setGradedPoolForTest(null);
});

// ─── Tạo phòng mang trần cấp ────────────────────────────────

describe('createRoom theo cấp (Pha 2)', () => {
  it('truyền levelCap → game custom_room mang đúng cấp; không truyền → null (luật cũ)', () => {
    const graded = createRoom('h1', 'Chủ', '😀', 'sock-h', 'B1');
    expect(graded.game.mode).toBe('custom_room');
    expect(graded.game.levelCap).toBe('B1');
    removeRoom(graded.code);

    const classic = createRoom('h2', 'Chủ 2', '😀', 'sock-h2');
    expect(classic.game.levelCap).toBeNull();
    removeRoom(classic.code);
  });

  it('startRoom lấp bot + đăng ký game theo matchId, giữ nguyên levelCap', () => {
    const room = createRoom('h1', 'Chủ', '😀', 'sock-h', 'A1');
    const result = startRoom(room.code, 'h1');
    expect(result.error).toBeUndefined();
    expect(result.game!.players).toHaveLength(5);
    expect(result.game!.levelCap).toBe('A1');
    expect(getGameByMatchId(result.game!.matchId)).toBe(result.game);
    removeRoom(room.code);
  });
});

// ─── Gác cổng trong phòng riêng (chung cơ chế Pha 1) ───────

describe('gác cổng ở phòng riêng CÓ cấp', () => {
  it('OUT_OF_LEVEL: từ B2 nộp vào phòng A1 bị chặn, KHÔNG trừ mạng, mang bài học', () => {
    const game = makeGradedRoomGame(['ab']);
    const me = game.players[0];
    const result = submitWord(game, 'u1', 'zebra', makeCallbacks());
    expect(result.valid).toBe(false);
    expect(result.code).toBe('OUT_OF_LEVEL');
    expect(result.wordLevel).toBe('B2');
    expect(result.meaningVi).toBe('ngựa vằn');
    expect(me.lives).toBe(3);
    expect(game.blockedAttempts).toBe(1);
  });

  it('NOT_IN_SYSTEM: từ ngoài hệ thống bị chặn, KHÔNG trừ mạng', () => {
    const game = makeGradedRoomGame(['ab']);
    const me = game.players[0];
    const result = submitWord(game, 'u1', 'zzqq', makeCallbacks());
    expect(result.valid).toBe(false);
    expect(result.code).toBe('NOT_IN_SYSTEM');
    expect(me.lives).toBe(3);
  });

  it('lần chặn thứ 4 trong cùng một lượt mới trừ mạng như bỏ lượt', () => {
    const game = makeGradedRoomGame(['ab']);
    const me = game.players[0];
    const callbacks = makeCallbacks();
    for (let i = 0; i < 3; i++) {
      submitWord(game, 'u1', 'zzqq', callbacks);
      expect(me.lives).toBe(3);
    }
    submitWord(game, 'u1', 'zzqq', callbacks);
    expect(me.lives).toBe(2);
  });

  it('từ đúng cấp trong pool được nhận bình thường ở phòng riêng', () => {
    const game = makeGradedRoomGame(['ab']);
    const result = submitWord(game, 'u1', 'ba', makeCallbacks());
    expect(result.valid).toBe(true);
    // Chuỗi có thể dài hơn 2 ngay sau đó: chữ 'a' (cuối 'ba') cạn nối
    // tiếp trong fixture → lớp 3 đứt chuỗi gieo hạt giống mới. Chỉ khẳng
    // định hai từ đầu đúng thứ tự đã nộp.
    expect(game.wordChain.slice(0, 2)).toEqual(['ab', 'ba']);
  });
});

describe('bot trong phòng riêng CÓ cấp chỉ chơi trong pool', () => {
  it('mọi từ bot nối vào chuỗi đều thuộc pool của cấp phòng, không kết thúc x', () => {
    const room = createRoom('h1', 'Chủ', '😀', 'sock-h', 'A1');
    // Thêm người thật thứ hai qua đường addPlayer của game (joinRoom cần
    // socket layer; ở tầng unit chỉ cần roster đúng hình dạng phòng).
    addPlayer(room.game, 'u2', 'Hai', '😀', false, 'sock-u2');
    const { game } = startRoom(room.code, 'h1');
    const g = game!;
    startGame(g, makeCallbacks());

    // Chạy ván: bot đi bằng botTimer (fake timers); tới lượt người thật
    // thì nộp từ nối tiếp đầu tiên chưa dùng trong pool. Mọi bước đều
    // kiểm bất biến "từ trong chuỗi thuộc pool A1 chơi được".
    const playable = new Set<string>();
    for (const letter of 'abcdefghijklmnopqrstuvwxyz') {
      for (const e of poolEntriesFor('A1', letter)) playable.add(e.word);
    }
    // Hạt giống mở ván cũng phải thuộc pool.
    expect(g.wordChain.length).toBeGreaterThanOrEqual(1);
    expect(playable.has(g.wordChain[0])).toBe(true);

    let botWords = 0;
    for (let step = 0; step < 60 && !g.ended; step++) {
      const before = g.wordChain.length;
      vi.advanceTimersByTime(6_000);
      if (g.wordChain.length > before) {
        // Từ mới vào chuỗi trong khoảng này: nếu người giữ lượt trước là
        // bot thì đây là từ của bot — kiểm tra thuộc pool ở vòng kiểm cuối.
        botWords += g.wordChain.length - before;
      }
      const current = getCurrentPlayer(g);
      if (current && !current.isBot && !g.ended) {
        const lastLetter = g.wordChain[g.wordChain.length - 1].slice(-1);
        const next = poolEntriesFor('A1', lastLetter).find(e => !g.usedWords.has(e.word));
        if (next) submitWord(g, current.id, next.word, makeCallbacks());
      }
    }

    expect(botWords).toBeGreaterThan(0);
    for (const word of g.wordChain) {
      expect(playable.has(word)).toBe(true);
      const entry = lookupSystemWord(word);
      expect(entry).not.toBeNull();
      expect(levelIndex(entry!.level)).toBeLessThanOrEqual(levelIndex('A1'));
      expect(word.endsWith('x')).toBe(false);
    }
    removeRoom(room.code);
  });
});

// ─── Phòng riêng KHÔNG trần → luật cũ nguyên vẹn ────────────

describe('phòng riêng KHÔNG có trần giữ luật cũ', () => {
  it('từ không có trong words.txt → NOT_IN_DICTIONARY và TRỪ mạng như luật cũ', () => {
    preloadWords();
    const game = createGame('custom_room', 'ROOM99');
    expect(game.levelCap).toBeNull();
    addPlayer(game, 'u1', 'Một', '😀', false, 's1');
    addPlayer(game, 'u2', 'Hai', '😀', false, 's2');
    game.started = true;
    game.wordChain.push('apple');
    game.usedWords.add('apple');
    game.chainMeta.push({ playerId: 'u1', viaLifeline: false, rareConnection: false, segment: 1 });
    game.currentPlayerId = 'u1';

    const me = game.players[0];
    const result = submitWord(game, 'u1', 'zzqqnotaword', makeCallbacks());
    expect(result.valid).toBe(false);
    expect(result.code).toBe('NOT_IN_DICTIONARY');
    expect(me.lives).toBe(2);
  });
});

// ─── Tổng kết ván phòng riêng (buildGradedEndPayload) ──────

function makeEndGame(mode: 'custom_room' | 'vocab_practice'): GameState {
  const game = createGame(mode, mode === 'custom_room' ? 'ROOM42' : undefined, 'A1');
  addPlayer(game, 'u1', 'Một', '😀', false, 's1');
  addPlayer(game, 'u2', 'Hai', '😀', false, 's2');
  addPlayer(game, 'bot1', 'Bot', '🤖', true);
  for (const w of ['ab', 'ba', 'bc']) {
    game.wordChain.push(w);
    game.usedWords.add(w);
    game.chainMeta.push({ playerId: 'u1', viaLifeline: false, rareConnection: false, segment: 1 });
  }
  return game;
}

describe('buildGradedEndPayload', () => {
  it('phòng riêng: isNewForPlayer theo HỢP NHẤT snapshot mọi người thật; stats là TỔNG phòng', () => {
    const game = makeEndGame('custom_room');
    game.knownWordsByPlayer = new Map([
      ['u1', new Set(['ab'])],
      ['u2', new Set(['ba'])],
    ]);
    game.players[0].lifelinesUsed = 1;
    game.players[1].lifelinesUsed = 2;
    game.players[0].rareConnections = 1;
    game.chainBreaks = 2;

    const payload = buildGradedEndPayload(game)!;
    expect(payload.levelCap).toBe('A1');
    const byWord = new Map(payload.playedWords.map(p => [p.word, p.isNewForPlayer]));
    expect(byWord.get('ab')).toBe(false); // u1 đã gặp
    expect(byWord.get('ba')).toBe(false); // u2 đã gặp
    expect(byWord.get('bc')).toBe(true);  // chưa ai trong phòng gặp
    // LÝ DO SỬA TEST (đợt áp khuyến nghị, mục 4): gradedStats cộng thêm
    // trường botThinEndings (thống kê chữ mỏng của bot, toàn ván) — ván
    // này không có bot nộp từ nên giá trị đúng là 0.
    expect(payload.gradedStats).toEqual({ chainBreaks: 2, lifelinesUsed: 3, rareConnections: 1, botThinEndings: 0 });
  });

  it('phòng riêng chưa có snapshot → mọi từ coi là mới (fallback như Pha 1)', () => {
    const game = makeEndGame('custom_room');
    const payload = buildGradedEndPayload(game)!;
    expect(payload.playedWords.every(p => p.isNewForPlayer)).toBe(true);
  });

  it('vocab_practice: giữ nguyên ngữ nghĩa Pha 1 (snapshot + stats của người thật đầu tiên)', () => {
    const game = makeEndGame('vocab_practice');
    game.knownWordsSnapshot = new Set(['ab']);
    game.players[0].lifelinesUsed = 1;
    game.players[1].lifelinesUsed = 5;
    game.players[1].rareConnections = 4;

    const payload = buildGradedEndPayload(game)!;
    const byWord = new Map(payload.playedWords.map(p => [p.word, p.isNewForPlayer]));
    expect(byWord.get('ab')).toBe(false);
    expect(byWord.get('ba')).toBe(true);
    expect(payload.gradedStats.lifelinesUsed).toBe(1);
    expect(payload.gradedStats.rareConnections).toBe(0);
  });

  it('ván luật cũ (không cấp) → null, payload kết ván không thêm trường graded', () => {
    const game = createGame('custom_room', 'ROOM00');
    expect(buildGradedEndPayload(game)).toBeNull();
  });
});
