/**
 * Pha 3 game theo cấp — ĐẤU HẠNG BRACKETS (GAME-CAP-DO-THIET-KE §4.7/§5
 * + §6 câu 3/5/6), tầng unit:
 * - Hàng đợi đấu hạng tách theo bracket: chỉ ghép người CÙNG bracket;
 *   bracket mở ván khi đủ 5 người hoặc người chờ lâu nhất của bracket
 *   đó đã chờ ≥15s (lấp bot trong pool bracket). KHÔNG ghép chéo.
 * - Ván ranked mang levelCap = bracket; gác cổng dùng chung đường Pha 1
 *   (OUT_OF_LEVEL bị chặn, KHÔNG trừ mạng, mang bài học).
 * - Phao ranked đúng 1 lần/người/ván (§4.5): lần 2 → LIFELINE_EXHAUSTED,
 *   không trừ mạng, không tính vào bộ đếm chặn; vocab/phòng riêng vẫn
 *   không giới hạn (hồi quy Pha 1/Pha 2).
 * - buildGradedEndPayload cho solo_rank: ngữ nghĩa hợp nhất snapshot +
 *   stats TỔNG mọi người thật như phòng riêng (Pha 2).
 * Công thức RP vẫn không kiểm ở đây (rank-system.test.ts /
 * wordchain-matches-save.test.ts) — nhưng ĐƯỜNG ỐNG của thưởng nối
 * chữ hiếm Pha 3 (user chốt sau: +2/lần, trần +6, chỉ ≥2 người thật)
 * có một ca ở cuối file: MatchResult lúc kết ván phải mang
 * rareConnections THEO TỪNG NGƯỜI cho tầng socket chuyển vào hai
 * đường RP. Bracket vẫn không tham gia công thức (chốt #3).
 *
 * Pool fixture đồng bộ game-graded-room.test.ts: A1 chơi được
 * ab ba bc ca de ef fd qa qe (+ form bas); 'box' A1 loại vì kết thúc x;
 * 'zebra' là B2 (nghĩa Việt 'ngựa vằn').
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
  createGame,
  addPlayer,
  startGame,
  submitWord,
  submitLifelineWord,
  buildGradedEndPayload,
  eliminatePlayer,
  getCurrentPlayer,
  type GameCallbacks,
  type GameState,
  type MatchResult,
} from '../../game/game';
import {
  joinSoloQueue,
  leaveSoloQueue,
  tryCreateMatch,
  getQueueSize,
  getQueueSizeForLevel,
  type CallbacksFactory,
} from '../../game/matchmaking';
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

// ─── Pool fixture ───────────────────────────────────────────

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

const joinedIds: string[] = [];

function join(userId: string, level: CefrLevel): void {
  joinedIds.push(userId);
  joinSoloQueue(userId, `Người ${userId}`, '😀', `sock-${userId}`, level);
}

function collectMatches(): { created: GameState[]; makeCallbacks: CallbacksFactory; onMatchCreated: (game: GameState, socketIds: string[]) => void } {
  const created: GameState[] = [];
  return {
    created,
    makeCallbacks: () => makeCallbacks(),
    onMatchCreated: (game) => { created.push(game); },
  };
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(1_000_000);
  __setGradedPoolForTest(buildPlayPool());
});

afterEach(() => {
  for (const id of joinedIds) leaveSoloQueue(id);
  joinedIds.length = 0;
  vi.useRealTimers();
  __setGradedPoolForTest(null);
});

// ─── Ghép ván theo bracket ──────────────────────────────────

describe('hàng đợi đấu hạng theo bracket (Pha 3)', () => {
  it('đủ 5 người CÙNG bracket → mở ván bracket đó; bracket khác còn nguyên trong hàng đợi', () => {
    for (let i = 1; i <= 5; i++) join(`a2-${i}`, 'A2');
    join('b1-1', 'B1');
    join('b1-2', 'B1');

    const { created, makeCallbacks, onMatchCreated } = collectMatches();
    tryCreateMatch(makeCallbacks, onMatchCreated);

    expect(created).toHaveLength(1);
    const game = created[0];
    expect(game.mode).toBe('solo_rank');
    expect(game.levelCap).toBe('A2');
    const humans = game.players.filter(p => !p.isBot);
    expect(humans.map(p => p.id)).toEqual(['a2-1', 'a2-2', 'a2-3', 'a2-4', 'a2-5']);
    // Bracket B1 chưa đủ điều kiện → vẫn chờ, không bị kéo chéo vào ván A2.
    expect(getQueueSizeForLevel('B1')).toBe(2);
    expect(getQueueSize()).toBe(2);
    // Ván đã chạy: hạt giống thuộc pool A2 (luỹ tiến A1).
    expect(game.started).toBe(true);
    expect(game.wordChain.length).toBeGreaterThanOrEqual(1);
  });

  it('KHÔNG ghép chéo bracket khi chưa bracket nào đủ điều kiện (4 A1 + 1 C1 → không ván nào)', () => {
    for (let i = 1; i <= 4; i++) join(`a1-${i}`, 'A1');
    join('c1-1', 'C1');

    const { created, makeCallbacks, onMatchCreated } = collectMatches();
    tryCreateMatch(makeCallbacks, onMatchCreated);

    expect(created).toHaveLength(0);
    expect(getQueueSize()).toBe(5);
  });

  it('người chờ lâu nhất của bracket đủ 15s → mở ván bracket đó với bot lấp, bracket trẻ hơn không bị kéo', () => {
    join('b1-old', 'B1');
    vi.setSystemTime(1_010_000);
    join('a2-new', 'A2');
    vi.setSystemTime(1_015_000); // b1-old đã chờ đủ 15s, a2-new mới 5s

    const { created, makeCallbacks, onMatchCreated } = collectMatches();
    tryCreateMatch(makeCallbacks, onMatchCreated);

    expect(created).toHaveLength(1);
    const game = created[0];
    expect(game.levelCap).toBe('B1');
    const humans = game.players.filter(p => !p.isBot);
    expect(humans.map(p => p.id)).toEqual(['b1-old']);
    expect(game.players.filter(p => p.isBot)).toHaveLength(4);
    expect(getQueueSizeForLevel('A2')).toBe(1);
  });

  it('nhiều bracket cùng sẵn sàng → bracket có người chờ lâu nhất mở trước, các bracket còn lại mở tiếp trong cùng lượt quét', () => {
    join('b1-old', 'B1');
    vi.setSystemTime(1_001_000);
    for (let i = 1; i <= 5; i++) join(`a2-${i}`, 'A2');
    vi.setSystemTime(1_015_000); // b1-old đủ 15s; A2 đủ 5 người

    const { created, makeCallbacks, onMatchCreated } = collectMatches();
    tryCreateMatch(makeCallbacks, onMatchCreated);

    expect(created.map(g => g.levelCap)).toEqual(['B1', 'A2']);
    expect(getQueueSize()).toBe(0);
  });

  it('bot lấp trong ván bracket chỉ chơi từ thuộc pool của bracket', () => {
    join('b1-solo', 'B1');
    vi.setSystemTime(1_015_000);

    const { created, makeCallbacks, onMatchCreated } = collectMatches();
    tryCreateMatch(makeCallbacks, onMatchCreated);
    expect(created).toHaveLength(1);
    const g = created[0];
    expect(g.levelCap).toBe('B1');

    const playable = new Set<string>();
    for (const letter of 'abcdefghijklmnopqrstuvwxyz') {
      for (const e of poolEntriesFor('B1', letter)) playable.add(e.word);
    }
    expect(playable.has(g.wordChain[0])).toBe(true);

    // Chạy ván: bot đi bằng botTimer; tới lượt người thật thì nộp nối
    // tiếp đầu tiên chưa dùng trong pool B1 (mẫu game-graded-room).
    let chainGrowth = 0;
    for (let step = 0; step < 60 && !g.ended; step++) {
      const before = g.wordChain.length;
      vi.advanceTimersByTime(6_000);
      chainGrowth += g.wordChain.length - before;
      const current = getCurrentPlayer(g);
      if (current && !current.isBot && !g.ended) {
        const lastLetter = g.wordChain[g.wordChain.length - 1].slice(-1);
        const next = poolEntriesFor('B1', lastLetter).find(e => !g.usedWords.has(e.word));
        if (next) submitWord(g, current.id, next.word, makeCallbacks());
      }
    }

    expect(chainGrowth).toBeGreaterThan(0);
    for (const word of g.wordChain) {
      expect(playable.has(word)).toBe(true);
      const entry = lookupSystemWord(word);
      expect(entry).not.toBeNull();
      expect(levelIndex(entry!.level)).toBeLessThanOrEqual(levelIndex('B1'));
      expect(word.endsWith('x')).toBe(false);
    }
  });
});

// ─── Gác cổng + phao trong ván ranked ───────────────────────

/** Ván solo_rank CÓ CẤP dựng tay giữa chừng: chuỗi cho sẵn, u1 giữ lượt. */
function makeRankedGame(chain: string[]) {
  const game = createGame('solo_rank', undefined, 'A1');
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

describe('ván đấu hạng có cấp dùng chung gác cổng Pha 1', () => {
  it('OUT_OF_LEVEL: từ B2 nộp vào bracket A1 bị chặn, KHÔNG trừ mạng, mang bài học', () => {
    const game = makeRankedGame(['ab']);
    const result = submitWord(game, 'u1', 'zebra', makeCallbacks());
    expect(result.valid).toBe(false);
    expect(result.code).toBe('OUT_OF_LEVEL');
    expect(result.wordLevel).toBe('B2');
    expect(result.meaningVi).toBe('ngựa vằn');
    expect(game.players[0].lives).toBe(3);
  });

  it('startGame ván ranked gieo hạt giống trong pool bracket (không phải STARTING_WORDS luật cũ)', () => {
    const game = createGame('solo_rank', undefined, 'A1');
    addPlayer(game, 'u1', 'Một', '😀', false, 's1');
    addPlayer(game, 'bot1', 'Bot', '🤖', true);
    startGame(game, makeCallbacks());
    expect(game.wordChain).toEqual(['ab']);
  });
});

/** Một từ pool A1 bất kỳ CHƯA dùng trong ván (hạt giống lớp 3 sau lần
 *  phao đầu có thể chiếm mất từ định sẵn — chọn động cho khỏi mong manh). */
function anUnusedPoolWord(game: GameState): string {
  for (const letter of 'abcdefghijklmnopqrstuvwxyz') {
    const entry = poolEntriesFor('A1', letter).find(e => !game.usedWords.has(e.word));
    if (entry) return entry.word;
  }
  throw new Error('fixture cạn từ chưa dùng');
}

describe('phao đổi chữ ở đấu hạng — đúng 1 lần/người/ván (§4.5)', () => {
  it('lần 1 được nhận; lần 2 bị từ chối LIFELINE_EXHAUSTED, không trừ mạng, không tính bộ đếm chặn', () => {
    const game = makeRankedGame(['ab']);
    const first = submitLifelineWord(game, 'u1', 'qa', makeCallbacks());
    expect(first.valid).toBe(true);
    expect(game.players[0].lifelinesUsed).toBe(1);

    // Ép lượt về u1 (ván dựng tay) để thử lần phao thứ hai của chính u1.
    game.currentPlayerId = 'u1';
    const second = submitLifelineWord(game, 'u1', anUnusedPoolWord(game), makeCallbacks());
    expect(second.valid).toBe(false);
    expect(second.code).toBe('LIFELINE_EXHAUSTED');
    expect(game.players[0].lives).toBe(3);
    expect(game.blockedAttempts).toBe(0);
    expect(game.players[0].lifelinesUsed).toBe(1);
  });

  it('phao của người khác trong cùng ván ranked không bị trừ hao theo (trần tính theo từng người)', () => {
    const game = makeRankedGame(['ab']);
    expect(submitLifelineWord(game, 'u1', 'qa', makeCallbacks()).valid).toBe(true);
    game.currentPlayerId = 'u2';
    expect(submitLifelineWord(game, 'u2', anUnusedPoolWord(game), makeCallbacks()).valid).toBe(true);
    expect(game.players[1].lifelinesUsed).toBe(1);
  });

  it('hồi quy: vocab_practice vẫn KHÔNG giới hạn phao (Pha 1)', () => {
    const game = createGame('vocab_practice', undefined, 'A1');
    addPlayer(game, 'u1', 'Một', '😀', false, 's1');
    // Ván vocab thật có 4 bot — thiếu chúng thì engine kết ván ngay sau
    // lượt đầu (chỉ còn 1 người active) và lần phao 2 nhận GAME_ENDED.
    for (let i = 1; i <= 4; i++) addPlayer(game, `bot${i}`, 'Bot', '🤖', true);
    game.started = true;
    game.wordChain.push('ab');
    game.usedWords.add('ab');
    game.chainMeta.push({ playerId: 'u1', viaLifeline: false, rareConnection: false, segment: 1 });
    game.currentPlayerId = 'u1';

    expect(submitLifelineWord(game, 'u1', 'qa', makeCallbacks()).valid).toBe(true);
    game.currentPlayerId = 'u1';
    expect(submitLifelineWord(game, 'u1', anUnusedPoolWord(game), makeCallbacks()).valid).toBe(true);
    expect(game.players[0].lifelinesUsed).toBe(2);
  });

  it('hồi quy: phòng riêng có cấp vẫn KHÔNG giới hạn phao (Pha 2)', () => {
    const game = createGame('custom_room', 'ROOM42', 'A1');
    addPlayer(game, 'u1', 'Một', '😀', false, 's1');
    addPlayer(game, 'u2', 'Hai', '😀', false, 's2');
    game.started = true;
    game.wordChain.push('ab');
    game.usedWords.add('ab');
    game.chainMeta.push({ playerId: 'u1', viaLifeline: false, rareConnection: false, segment: 1 });
    game.currentPlayerId = 'u1';

    expect(submitLifelineWord(game, 'u1', 'qa', makeCallbacks()).valid).toBe(true);
    game.currentPlayerId = 'u1';
    expect(submitLifelineWord(game, 'u1', anUnusedPoolWord(game), makeCallbacks()).valid).toBe(true);
    expect(game.players[0].lifelinesUsed).toBe(2);
  });
});

// ─── Tổng kết ván ranked (buildGradedEndPayload) ────────────

describe('buildGradedEndPayload cho solo_rank (Pha 3)', () => {
  function makeEndGame(): GameState {
    const game = createGame('solo_rank', undefined, 'A1');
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

  it('isNewForPlayer theo HỢP NHẤT snapshot mọi người thật; stats là TỔNG cả ván', () => {
    const game = makeEndGame();
    game.knownWordsByPlayer = new Map([
      ['u1', new Set(['ab'])],
      ['u2', new Set(['ba'])],
    ]);
    game.players[0].lifelinesUsed = 1;
    game.players[1].lifelinesUsed = 0;
    game.players[1].rareConnections = 2;
    game.chainBreaks = 1;

    const payload = buildGradedEndPayload(game)!;
    expect(payload.levelCap).toBe('A1');
    const byWord = new Map(payload.playedWords.map(p => [p.word, p.isNewForPlayer]));
    expect(byWord.get('ab')).toBe(false);
    expect(byWord.get('ba')).toBe(false);
    expect(byWord.get('bc')).toBe(true);
    // LÝ DO SỬA TEST (đợt áp khuyến nghị, mục 4): gradedStats cộng thêm
    // trường botThinEndings (thống kê chữ mỏng của bot, toàn ván) — ván
    // này không có bot nộp từ nên giá trị đúng là 0.
    expect(payload.gradedStats).toEqual({ chainBreaks: 1, lifelinesUsed: 1, rareConnections: 2, botThinEndings: 0 });
  });

  it('chưa có snapshot → mọi từ coi là mới, stats vẫn là tổng (fallback)', () => {
    const game = makeEndGame();
    game.players[0].lifelinesUsed = 1;
    game.players[1].lifelinesUsed = 1;
    const payload = buildGradedEndPayload(game)!;
    expect(payload.playedWords.every(p => p.isNewForPlayer)).toBe(true);
    expect(payload.gradedStats.lifelinesUsed).toBe(2);
  });
});

// ─── Pha 3 (mục RP): MatchResult mang số nối hiếm THEO TỪNG NGƯỜI ──
// Đầu vào của cả hai đường RP (withRpPreview ở match:end và
// saveMatchResult qua participants) — tầng socket chỉ chuyển tiếp.

describe('kết ván ranked — MatchResult.rareConnections theo từng người', () => {
  it('onGameEnd nhận đúng số lần nối hiếm của từng người chơi (kể cả bot — lớp RP tự null hoá bot)', () => {
    const game = createGame('solo_rank', undefined, 'A1');
    addPlayer(game, 'u1', 'Một', '😀', false, 's1');
    addPlayer(game, 'u2', 'Hai', '😀', false, 's2');
    addPlayer(game, 'bot1', 'Bot 1', '🤖', true);
    addPlayer(game, 'bot2', 'Bot 2', '🤖', true);
    addPlayer(game, 'bot3', 'Bot 3', '🤖', true);
    game.players[0].rareConnections = 3;
    game.players[1].rareConnections = 1;
    game.players[2].rareConnections = 5;

    let endResults: MatchResult[] | null = null;
    const callbacks: GameCallbacks = {
      ...makeCallbacks(),
      onGameEnd: (_g, results) => { endResults = results; },
    };

    // Loại 4/5 người → endGame chốt ván và phát onGameEnd.
    for (const id of ['bot1', 'bot2', 'bot3', 'u2']) {
      if (game.ended) break;
      eliminatePlayer(game, id, callbacks);
    }

    expect(game.ended).toBe(true);
    expect(endResults).not.toBeNull();
    const byUser = new Map(endResults!.map(r => [r.userId, r.rareConnections]));
    expect(byUser.get('u1')).toBe(3);
    expect(byUser.get('u2')).toBe(1);
    expect(byUser.get('bot1')).toBe(5);
    expect(byUser.get('bot2')).toBe(0);
  });
});
