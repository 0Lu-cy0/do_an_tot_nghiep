/**
 * Đợt áp khuyến nghị nghiên cứu vào Nối Từ — MỤC 2 (nhịp phòng riêng)
 * + MỤC 4 (hồ sơ bot) phía server:
 * - Nhịp: custom_room chốt turnPace/turnTimeMs lúc createGame theo lựa
 *   chọn của chủ phòng; mặc định MỚI là 'standard' 15s (thay đổi có chủ
 *   đích từ 10s — nhịp cũ thành 'fast'); solo_rank giữ nguyên 10s và
 *   KHÔNG nhận nhịp tuỳ chọn; vocab_practice giữ nguyên 15s. Deadline
 *   lượt thật lấy từ turnTimeMs đã chốt.
 * - Hồ sơ bot: botProfileForContext gán theo mode (vocab→opener,
 *   ranked→hunter, custom→hunter chỉ khi chủ phòng bật botHunter);
 *   Player.botProfile được set qua fillWithBots ở MỌI điểm tạo bot
 *   (startRoom / matchmaking ranked / vocab_practice).
 * - Chọn từ graded theo hồ sơ: balanced = hành vi cũ; opener thu hẹp
 *   nhóm điểm nối tiếp cao nhất còn 10%; hunter BỎ lọc cấp-thấp-hơn và
 *   BỎ cấm chữ mỏng đầu đoạn, chọn nhóm 25% điểm THẤP nhất — nhưng
 *   không bao giờ ra từ ngoài pool / form thuần (tầng hợp lệ không đổi).
 * - botThinEndings: chỉ tăng khi BOT nộp từ ở ván CÓ CẤP và chữ kết
 *   thúc còn ≤ 10 nối tiếp chưa dùng SAU khi ghi từ; phơi qua
 *   gradedStats của buildGradedEndPayload.
 *
 * Pool fixture tiêm qua __setGradedPoolForTest — không chạm DB.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
  createGame,
  addPlayer,
  startGame,
  submitWord,
  buildGradedEndPayload,
  getTurnTime,
  normalizeTurnPace,
  TURN_PACE_MS,
  type GameCallbacks,
  type GameState,
} from '../../game/game';
import {
  createBot,
  botProfileForContext,
  botSelectGradedWord,
} from '../../game/bot';
import { createRoom, startRoom, removeRoom } from '../../game/room';
import { createVocabPractice, joinSoloQueue, tryCreateMatch } from '../../game/matchmaking';
import {
  buildGradedPool,
  __setGradedPoolForTest,
  type CefrLevel,
  type GradedPoolData,
} from '../../game/gradedPool';

// ─── Fixture pool "giàu chữ b" ──────────────────────────────
// Chơi được ở A1, bắt đầu bằng 'a': 'ab' (kết thúc b — 78 nối tiếp) và
// 'az' (kết thúc z — 2 nối tiếp: za, ze). 'abs' là FORM THUẦN của 'ab'
// (bị lọc lemma-only khỏi pool chơi được ở mọi hồ sơ).
function buildRichPool(): GradedPoolData {
  const allow = new Map<string, CefrLevel>([
    ['ab', 'A1'], ['az', 'A1'], ['za', 'A1'], ['ze', 'A1'],
    ['ba', 'A1'], ['ca', 'A1'], ['da', 'A1'],
  ]);
  for (const c1 of 'abcdefghijklmnopqrstuvwxyz') {
    for (const c2 of 'abc') allow.set('b' + c1 + c2, 'A1');
  }
  return buildGradedPool(allow, new Map(), [['abs', 'ab']]);
}

function makeCallbacks(capture?: { turns: Array<{ playerId: string; deadline: number }> }): GameCallbacks {
  return {
    onTurnStart: (_game, playerId, deadline) => { capture?.turns.push({ playerId, deadline }); },
    onWordAccepted: () => {},
    onLifeLost: () => {},
    onPlayerEliminated: () => {},
    onHintReveal: () => {},
    onGameEnd: () => {},
  };
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(1_000_000);
  __setGradedPoolForTest(buildRichPool());
});

afterEach(() => {
  vi.useRealTimers();
  __setGradedPoolForTest(null);
});

// ─── Mục 2: nhịp phòng riêng ────────────────────────────────

describe('mục 2 — nhịp lượt chốt lúc createGame (turnPace / turnTimeMs)', () => {
  it('custom_room mặc định: standard 15s — thay đổi mặc định CÓ CHỦ ĐÍCH từ 10s lên 15s', () => {
    const game = createGame('custom_room', 'ROOM01');
    expect(game.turnPace).toBe('standard');
    expect(game.turnTimeMs).toBe(15_000);
  });

  it('custom_room theo lựa chọn của chủ phòng: relaxed 30s / fast 10s', () => {
    const relaxed = createGame('custom_room', 'ROOM02', null, { turnPace: 'relaxed' });
    expect(relaxed.turnPace).toBe('relaxed');
    expect(relaxed.turnTimeMs).toBe(30_000);

    const fast = createGame('custom_room', 'ROOM03', null, { turnPace: 'fast' });
    expect(fast.turnPace).toBe('fast');
    expect(fast.turnTimeMs).toBe(10_000);

    expect(TURN_PACE_MS).toEqual({ relaxed: 30_000, standard: 15_000, fast: 10_000 });
  });

  it('solo_rank giữ nguyên 10s và bỏ qua mọi nhịp tuỳ chọn truyền vào (ranked không đổi nhịp)', () => {
    const game = createGame('solo_rank', undefined, 'A1', { turnPace: 'relaxed' });
    expect(game.turnPace).toBeNull();
    expect(game.turnTimeMs).toBe(10_000);
  });

  it('vocab_practice giữ nguyên 15s, turnPace null', () => {
    const game = createGame('vocab_practice', undefined, 'A2');
    expect(game.turnPace).toBeNull();
    expect(game.turnTimeMs).toBe(15_000);
  });

  it('normalizeTurnPace: chỉ 3 giá trị hợp lệ qua được, sai/không có → standard', () => {
    expect(normalizeTurnPace('relaxed')).toBe('relaxed');
    expect(normalizeTurnPace('fast')).toBe('fast');
    expect(normalizeTurnPace('standard')).toBe('standard');
    expect(normalizeTurnPace('turbo')).toBe('standard');
    expect(normalizeTurnPace(undefined)).toBe('standard');
    expect(normalizeTurnPace(null)).toBe('standard');
    expect(normalizeTurnPace(30_000)).toBe('standard');
  });

  it('getTurnTime(mode, pace) khớp turnTimeMs đã chốt cho từng mode', () => {
    expect(getTurnTime('solo_rank')).toBe(10_000);
    expect(getTurnTime('vocab_practice')).toBe(15_000);
    expect(getTurnTime('custom_room')).toBe(15_000);
    expect(getTurnTime('custom_room', 'relaxed')).toBe(30_000);
  });

  it('deadline lượt đầu lấy từ turnTimeMs: custom relaxed +30s, custom mặc định +15s, ranked +10s', () => {
    const capRelaxed = { turns: [] as Array<{ playerId: string; deadline: number }> };
    const relaxed = createGame('custom_room', 'ROOM04', null, { turnPace: 'relaxed' });
    addPlayer(relaxed, 'u1', 'Một', '😀', false, 's1');
    addPlayer(relaxed, 'u2', 'Hai', '😀', false, 's2');
    startGame(relaxed, makeCallbacks(capRelaxed));
    expect(capRelaxed.turns[0].deadline).toBe(1_000_000 + 30_000);

    const capDefault = { turns: [] as Array<{ playerId: string; deadline: number }> };
    const standard = createGame('custom_room', 'ROOM05');
    addPlayer(standard, 'u1', 'Một', '😀', false, 's1');
    addPlayer(standard, 'u2', 'Hai', '😀', false, 's2');
    startGame(standard, makeCallbacks(capDefault));
    expect(capDefault.turns[0].deadline).toBe(1_000_000 + 15_000);

    const capRank = { turns: [] as Array<{ playerId: string; deadline: number }> };
    const rank = createGame('solo_rank');
    addPlayer(rank, 'u1', 'Một', '😀', false, 's1');
    addPlayer(rank, 'u2', 'Hai', '😀', false, 's2');
    startGame(rank, makeCallbacks(capRank));
    expect(capRank.turns[0].deadline).toBe(1_000_000 + 10_000);
  });

  it('createRoom mang turnPace vào GameState; không truyền → standard 15s', () => {
    const relaxed = createRoom('h-relaxed', 'Chủ', '😀', 'sock-hr', null, 'relaxed');
    expect(relaxed.game.turnPace).toBe('relaxed');
    expect(relaxed.game.turnTimeMs).toBe(30_000);
    removeRoom(relaxed.code);

    const plain = createRoom('h-plain', 'Chủ', '😀', 'sock-hp');
    expect(plain.game.turnPace).toBe('standard');
    expect(plain.game.turnTimeMs).toBe(15_000);
    removeRoom(plain.code);
  });
});

// ─── Mục 4: gán hồ sơ bot theo ngữ cảnh ─────────────────────

describe('mục 4 — botProfileForContext + createBot', () => {
  it('gán theo mode: vocab→opener, ranked→hunter, custom→balanced/hunter theo cờ', () => {
    expect(botProfileForContext('vocab_practice')).toBe('opener');
    expect(botProfileForContext('solo_rank')).toBe('hunter');
    expect(botProfileForContext('custom_room')).toBe('balanced');
    expect(botProfileForContext('custom_room', { hunterEnabled: false })).toBe('balanced');
    expect(botProfileForContext('custom_room', { hunterEnabled: true })).toBe('hunter');
    expect(botProfileForContext('mode-la')).toBe('balanced');
  });

  it('createBot mặc định balanced; truyền hồ sơ thì BotPlayer mang đúng hồ sơ', () => {
    expect(createBot().profile).toBe('balanced');
    expect(createBot('hunter').profile).toBe('hunter');
    expect(createBot('opener').profile).toBe('opener');
  });

  it('người thật qua addPlayer luôn botProfile null; bot không khai hồ sơ → balanced', () => {
    const game = createGame('solo_rank');
    const human = addPlayer(game, 'u1', 'Một', '😀', false, 's1');
    expect(human.botProfile).toBeNull();
    const manualBot = addPlayer(game, 'bot-x', 'Bot', '🤖', true);
    expect(manualBot.botProfile).toBe('balanced');
  });
});

describe('mục 4 — hồ sơ được gán ở MỌI điểm tạo bot', () => {
  it('vocab_practice (createVocabPractice): 4 bot đều opener, người thật null', () => {
    const game = createVocabPractice('v-user', 'Học', '😀', 'sock-v', 'A1');
    const bots = game.players.filter(p => p.isBot);
    expect(bots).toHaveLength(4);
    expect(bots.every(p => p.botProfile === 'opener')).toBe(true);
    expect(game.players.find(p => !p.isBot)?.botProfile).toBeNull();
  });

  it('phòng riêng (startRoom): mặc định bot balanced + botHunterEnabled false', () => {
    const room = createRoom('h-bal', 'Chủ', '😀', 'sock-hb');
    expect(room.game.botHunterEnabled).toBe(false);
    const { game } = startRoom(room.code, 'h-bal');
    const bots = game!.players.filter(p => p.isBot);
    expect(bots.length).toBeGreaterThan(0);
    expect(bots.every(p => p.botProfile === 'balanced')).toBe(true);
    removeRoom(room.code);
  });

  it('phòng riêng bật botHunter (createRoom): bot lấp chỗ là hunter', () => {
    const room = createRoom('h-hunt', 'Chủ', '😀', 'sock-hh', null, 'fast', true);
    expect(room.game.botHunterEnabled).toBe(true);
    expect(room.game.turnPace).toBe('fast');
    const { game } = startRoom(room.code, 'h-hunt');
    const bots = game!.players.filter(p => p.isBot);
    expect(bots.length).toBeGreaterThan(0);
    expect(bots.every(p => p.botProfile === 'hunter')).toBe(true);
    removeRoom(room.code);
  });

  it('ranked (tryCreateMatch): bot lấp chỗ đều hunter, nhịp ván vẫn 10s', () => {
    joinSoloQueue('rank-u1', 'Xếp Hạng', '😀', 'sock-r1', 'A1');
    // Người chờ đã quá 15s → bracket sẵn sàng mở ván với bot lấp chỗ.
    vi.setSystemTime(1_000_000 + 16_000);
    let created: GameState | null = null;
    tryCreateMatch(
      (g) => makeCallbacks(),
      (g) => { created = g; }
    );
    expect(created).not.toBeNull();
    const game = created!;
    expect(game.mode).toBe('solo_rank');
    expect(game.turnTimeMs).toBe(10_000);
    const bots = game.players.filter(p => p.isBot);
    expect(bots.length).toBeGreaterThan(0);
    expect(bots.every(p => p.botProfile === 'hunter')).toBe(true);
  });
});

// ─── Mục 4: chọn từ graded theo hồ sơ ───────────────────────

describe('mục 4 — botSelectGradedWord theo hồ sơ', () => {
  it('balanced (và không truyền hồ sơ): giữ hành vi cũ — nhóm 25% điểm cao nhất → ab', () => {
    for (let i = 0; i < 10; i++) {
      expect(botSelectGradedWord('A1', 'a', new Set(), 20)).toBe('ab');
      expect(botSelectGradedWord('A1', 'a', new Set(), 20, 'balanced')).toBe('ab');
    }
  });

  it('opener: nhóm 10% điểm cao nhất → ab (để lại chữ b giàu nối tiếp)', () => {
    for (let i = 0; i < 10; i++) {
      expect(botSelectGradedWord('A1', 'a', new Set(), 20, 'opener')).toBe('ab');
    }
    // Đầu đoạn: cấm chữ mỏng vẫn áp cho opener như balanced → vẫn ab.
    for (let i = 0; i < 10; i++) {
      expect(botSelectGradedWord('A1', 'a', new Set(), 1, 'opener')).toBe('ab');
    }
  });

  it('hunter: nhóm 25% điểm THẤP nhất → az, kể cả đầu đoạn (bỏ cấm chữ mỏng)', () => {
    for (let i = 0; i < 10; i++) {
      expect(botSelectGradedWord('A1', 'a', new Set(), 20, 'hunter')).toBe('az');
    }
    // segmentLength 1: nếu cấm chữ mỏng còn áp, 'az' (2 nối tiếp) bị
    // loại và chỉ còn 'ab' — hunter vẫn ra 'az' chứng tỏ đã bỏ cấm.
    for (let i = 0; i < 10; i++) {
      expect(botSelectGradedWord('A1', 'a', new Set(), 1, 'hunter')).toBe('az');
    }
  });

  it('hunter KHÔNG bao giờ ra từ ngoài pool / form thuần; vẫn tôn trọng usedWords', () => {
    for (let i = 0; i < 50; i++) {
      const w = botSelectGradedWord('A1', 'a', new Set(), 20, 'hunter');
      // Chỉ 2 lemma chơi được bắt đầu 'a' trong fixture; 'abs' (form
      // thuần của 'ab') và mọi từ ngoài allowlist đều bị cấm tuyệt đối.
      expect(['ab', 'az']).toContain(w);
    }
    expect(botSelectGradedWord('A1', 'a', new Set(['az']), 20, 'hunter')).toBe('ab');
    expect(botSelectGradedWord('A1', 'a', new Set(['ab', 'az']), 20, 'hunter')).toBeNull();
    expect(botSelectGradedWord('A1', 'a', new Set(['ab', 'az']), 20, 'opener')).toBeNull();
  });

  it('hunter BỎ lọc từ cấp thấp hơn cấp phòng; balanced/opener vẫn giữ lọc đó', () => {
    // cap B1: 'sun' A1 (thân thuộc, kết thúc n — 5 nối tiếp) và 'saga'
    // B1 (kết thúc a — 1 nối tiếp là 'ab').
    const allow = new Map<string, CefrLevel>([
      ['sun', 'A1'], ['saga', 'B1'], ['ab', 'A1'],
      ['na', 'A1'], ['ne', 'A1'], ['ni', 'A1'], ['no', 'A1'], ['nu', 'A1'],
    ]);
    __setGradedPoolForTest(buildGradedPool(allow, new Map(), []));
    for (let i = 0; i < 10; i++) {
      expect(botSelectGradedWord('B1', 's', new Set(), 20, 'balanced')).toBe('sun');
      expect(botSelectGradedWord('B1', 's', new Set(), 20, 'opener')).toBe('sun');
      // hunter bỏ lọc thân thuộc → cả 2 ứng viên được chấm; 'saga' có
      // điểm nối tiếp thấp nhất nên luôn được chọn.
      expect(botSelectGradedWord('B1', 's', new Set(), 20, 'hunter')).toBe('saga');
    }
  });
});

// ─── Mục 4: thống kê botThinEndings ─────────────────────────

/** Ván có cấp đang giữa chừng: chuỗi ['ba'] (chữ yêu cầu 'a'), người giữ lượt tuỳ chọn. */
function makeMidGame(currentPlayerId: string) {
  const game = createGame('vocab_practice', undefined, 'A1');
  addPlayer(game, 'u1', 'Một', '😀', false, 's1');
  addPlayer(game, 'bot1', 'Bot', '🤖', true);
  game.started = true;
  game.wordChain.push('ba');
  game.usedWords.add('ba');
  game.chainMeta.push({ playerId: null, viaLifeline: false, rareConnection: false, segment: 1 });
  game.currentPlayerId = currentPlayerId;
  return game;
}

describe('mục 4 — botThinEndings trong acceptWord + gradedStats', () => {
  it('bot nộp từ để lại chữ mỏng (z còn 2 nối tiếp ≤ 10 sau khi ghi) → tăng 1 và phơi qua gradedStats', () => {
    const game = makeMidGame('bot1');
    const r = submitWord(game, 'bot1', 'az', makeCallbacks());
    expect(r.valid).toBe(true);
    expect(game.botThinEndings).toBe(1);
    expect(buildGradedEndPayload(game)?.gradedStats.botThinEndings).toBe(1);
  });

  it('bot nộp từ để lại chữ giàu (b còn 78 nối tiếp > 10) → không tăng', () => {
    const game = makeMidGame('bot1');
    const r = submitWord(game, 'bot1', 'ab', makeCallbacks());
    expect(r.valid).toBe(true);
    expect(game.botThinEndings).toBe(0);
  });

  it('NGƯỜI THẬT nộp từ để lại chữ mỏng → không tăng (thống kê chỉ tính bot)', () => {
    const game = makeMidGame('u1');
    const r = submitWord(game, 'u1', 'az', makeCallbacks());
    expect(r.valid).toBe(true);
    expect(game.botThinEndings).toBe(0);
    expect(buildGradedEndPayload(game)?.gradedStats.botThinEndings).toBe(0);
  });
});
