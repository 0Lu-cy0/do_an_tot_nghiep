/**
 * Pha 1 game theo cấp — luật chơi ở ván vocab_practice CÓ levelCap
 * (GAME-CAP-DO-THIET-KE §4.1–4.5 + 7 quyết định đã chốt):
 * - Thứ tự kiểm: định dạng → NOT_IN_SYSTEM → OUT_OF_LEVEL →
 *   WRONG_START_LETTER → ALREADY_USED; hai mã mới KHÔNG trừ mạng.
 * - Mỗi lượt tối đa 3 lần nộp bị chặn; lần thứ 4 trừ mạng như bỏ lượt.
 * - (Luật cũ) Form qua lemma chơi được → ĐÃ THAY bằng luật CHỈ DẠNG
 *   GỐC (user chốt 27/10): form thuần bị chặn NOT_LEMMA — xem
 *   game-lemma-rule.test.ts. Từ kết thúc x bị chặn; OUT_OF_LEVEL mang
 *   wordLevel + meaningVi làm bài học.
 * - Phao đổi chữ: bỏ qua chữ đầu, không giới hạn số lần, ghi thống kê.
 * - Đứt chuỗi lớp 3: không phạt, segment tăng, gieo hạt giống mới.
 * - Gợi ý theo pool kèm nghĩa; tự nối chữ hiếm (không hint) được ghi
 *   nhận, nối sau khi đã xem gợi ý thì không.
 * - Bot: chỉ ra từ trong pool, tránh chữ mỏng ở 10 lượt đầu đoạn, ưu
 *   tiên từ cấp thấp hơn cấp phòng; độ trễ A1/A2 nới 2,5–6s.
 * - Ván KHÔNG có cấp giữ nguyên luật words.txt (tương thích ngược).
 *
 * Pool fixture được tiêm qua __setGradedPoolForTest — không chạm DB.
 * Trạng thái giữa ván được dựng tay (đẩy thẳng wordChain/chainMeta) để
 * kịch bản tất định, cùng mẫu fake timers với game-turn-contract.test.ts.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
  createGame,
  addPlayer,
  startGame,
  submitWord,
  submitLifelineWord,
  requestHint,
  getCurrentPlayer,
  type GameCallbacks,
  type GameState,
  type GradedHint,
} from '../../game/game';
import { botSelectGradedWord, getGradedBotDelay } from '../../game/bot';
import { preloadWords } from '../../game/words';
import {
  buildGradedPool,
  __setGradedPoolForTest,
  type CefrLevel,
  type DefinitionInfo,
  type GradedPoolData,
} from '../../game/gradedPool';

// ─── Pool fixture ───────────────────────────────────────────
// Pool A1 chơi được: ab ba bc ca de ef fd qa qe + form 'bas' (của ba).
// 'box' (A1) bị loại vì kết thúc x; 'zebra' là B2 (ngoài cấp A1).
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

interface BrokenEvent { letter: string; segment: number; seedWord: string }
interface GradedHintEvent { playerId: string; hints: GradedHint[]; learningHint: boolean; continuationCount: number }

function makeCapture() {
  const broken: BrokenEvent[] = [];
  const gradedHints: GradedHintEvent[] = [];
  const plainHints: Array<[string, string]> = [];
  const callbacks: GameCallbacks = {
    onTurnStart: () => {},
    onWordAccepted: () => {},
    onLifeLost: () => {},
    onPlayerEliminated: () => {},
    onHintReveal: (_game, _playerId, words) => { plainHints.push(words); },
    onGameEnd: () => {},
    onChainBroken: (_game, letter, segment, seedWord) => { broken.push({ letter, segment, seedWord }); },
    onHintRevealGraded: (_game, playerId, hints, meta) => {
      gradedHints.push({ playerId, hints, learningHint: meta.learningHint, continuationCount: meta.continuationCount });
    },
  };
  return { broken, gradedHints, plainHints, callbacks };
}

/** Dựng ván có cấp đang ở giữa chừng: chuỗi cho sẵn, u1 giữ lượt, chưa có deadline. */
function makeGradedGame(chain: string[], currentPlayerId = 'u1') {
  const cap = makeCapture();
  const game = createGame('vocab_practice', undefined, 'A1');
  addPlayer(game, 'u1', 'Một', '😀', false, 's1');
  addPlayer(game, 'u2', 'Hai', '😀', false, 's2');
  game.started = true;
  for (const w of chain) {
    game.wordChain.push(w);
    game.usedWords.add(w);
    game.chainMeta.push({ playerId: 'u1', viaLifeline: false, rareConnection: false, segment: 1 });
  }
  game.currentPlayerId = currentPlayerId;
  return { game, ...cap };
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

// ─── Gác cổng theo cấp ──────────────────────────────────────

describe('gác cổng ở ván có cấp', () => {
  it('NOT_IN_SYSTEM: không trừ mạng, không qua lượt, tính vào bộ đếm chặn', () => {
    const { game, callbacks } = makeGradedGame(['ab']);
    const r = submitWord(game, 'u1', 'xylophone', callbacks);
    expect(r).toMatchObject({ valid: false, code: 'NOT_IN_SYSTEM' });
    const u1 = game.players[0];
    expect(u1.lives).toBe(3);
    expect(getCurrentPlayer(game)?.id).toBe('u1');
    expect(game.blockedAttempts).toBe(1);
  });

  it('OUT_OF_LEVEL: mang wordLevel + meaningVi làm bài học, không trừ mạng', () => {
    const { game, callbacks } = makeGradedGame(['ab']);
    const r = submitWord(game, 'u1', 'zebra', callbacks);
    expect(r).toMatchObject({ valid: false, code: 'OUT_OF_LEVEL', wordLevel: 'B2', meaningVi: 'ngựa vằn' });
    expect(game.players[0].lives).toBe(3);
    expect(game.blockedAttempts).toBe(1);
  });

  it('từ kết thúc x đúng cấp vẫn bị chặn (NOT_IN_SYSTEM kèm luật x), không trừ mạng', () => {
    const { game, callbacks } = makeGradedGame(['ab']);
    const r = submitWord(game, 'u1', 'box', callbacks);
    expect(r).toMatchObject({ valid: false, code: 'NOT_IN_SYSTEM' });
    expect(r.error).toContain('x');
    expect(game.players[0].lives).toBe(3);
  });

  it('trần chặn: 3 lần đầu không trừ mạng, lần thứ 4 trừ mạng (reason mặc định, giữ FR-05 thử lại cùng người) và lượt mới làm mới bộ đếm', () => {
    const { game, callbacks } = makeGradedGame(['ab']);
    for (let i = 0; i < 3; i++) {
      expect(submitWord(game, 'u1', 'notaword', callbacks).code).toBe('NOT_IN_SYSTEM');
      expect(game.players[0].lives).toBe(3);
    }
    expect(game.blockedAttempts).toBe(3);
    const r4 = submitWord(game, 'u1', 'notaword', callbacks);
    expect(r4.code).toBe('NOT_IN_SYSTEM'); // vẫn trả mã của chính lần nộp đó
    expect(game.players[0].lives).toBe(2);
    expect(game.blockedAttempts).toBe(0); // lượt mới sau loseLife
    expect(getCurrentPlayer(game)?.id).toBe('u1'); // còn mạng → giữ lượt: lần chặn thứ 4 gọi loseLife bằng reason MẶC ĐỊNH nên giữ FR-05 (thử lại cùng người) — luật chuyển lượt 27/10 chỉ áp cho reason 'timeout', phạm vi chốt không mở rộng sang bộ đếm chặn
  });

  it('WRONG_START_LETTER ở ván có cấp vẫn trừ mạng như luật cũ', () => {
    const { game, callbacks } = makeGradedGame(['ab']); // chữ yêu cầu 'b'
    const r = submitWord(game, 'u1', 'ca', callbacks);
    expect(r).toMatchObject({ valid: false, code: 'WRONG_START_LETTER' });
    expect(game.players[0].lives).toBe(2);
  });

  it('ALREADY_USED ở ván có cấp vẫn trừ mạng như luật cũ', () => {
    const { game, callbacks } = makeGradedGame(['de', 'ef', 'fd']); // chữ yêu cầu 'd'
    const r = submitWord(game, 'u1', 'de', callbacks);
    expect(r).toMatchObject({ valid: false, code: 'ALREADY_USED' });
    expect(game.players[0].lives).toBe(2);
  });

  it('form thuần bị chặn NOT_LEMMA kèm gợi ý lemma (bas = form của ba) — luật chỉ dạng gốc 27/10 thay luật cũ "form qua lemma chơi được"', () => {
    const { game, callbacks } = makeGradedGame(['ab']); // chữ yêu cầu 'b'
    const r = submitWord(game, 'u1', 'bas', callbacks);
    expect(r).toMatchObject({ valid: false, code: 'NOT_LEMMA', lemma: 'ba' });
    expect(r.error).toContain('"bas" là dạng biến thể của "ba"');
    expect(r.error).toContain('Hãy nộp dạng gốc "ba"');
    expect(game.players[0].lives).toBe(3); // qua bộ đếm chặn, không trừ mạng
    expect(game.blockedAttempts).toBe(1);
    expect(game.wordChain).toHaveLength(1); // không vào chuỗi
  });
});

// ─── Phao đổi chữ ───────────────────────────────────────────

describe('phao đổi chữ (submitLifelineWord)', () => {
  it('bỏ qua điều kiện chữ đầu, ghi viaLifeline + lifelinesUsed, chuyển lượt', () => {
    const { game, callbacks } = makeGradedGame(['ab']); // chữ yêu cầu 'b'
    const r = submitLifelineWord(game, 'u1', 'de', callbacks); // 'de' bắt đầu 'd' — đường thường sẽ bị chặn WRONG_START_LETTER
    expect(r.valid).toBe(true);
    expect(game.wordChain[game.wordChain.length - 1]).toBe('de');
    expect(game.chainMeta[game.chainMeta.length - 1]).toMatchObject({ viaLifeline: true, playerId: 'u1' });
    expect(game.players[0].lifelinesUsed).toBe(1);
    expect(getCurrentPlayer(game)?.id).toBe('u2');
  });

  it('phao vẫn bị gác NOT_IN_SYSTEM / OUT_OF_LEVEL, không trừ mạng', () => {
    const { game, callbacks } = makeGradedGame(['ab']);
    expect(submitLifelineWord(game, 'u1', 'zztop', callbacks).code).toBe('NOT_IN_SYSTEM');
    expect(submitLifelineWord(game, 'u1', 'zebra', callbacks)).toMatchObject({ code: 'OUT_OF_LEVEL', wordLevel: 'B2' });
    expect(game.players[0].lives).toBe(3);
    expect(game.players[0].lifelinesUsed).toBe(0);
  });

  it('phao ở ván không có cấp → LIFELINE_UNAVAILABLE', () => {
    const cap = makeCapture();
    const game = createGame('solo_rank');
    addPlayer(game, 'u1', 'Một', '😀', false, 's1');
    addPlayer(game, 'u2', 'Hai', '😀', false, 's2');
    const r = submitLifelineWord(game, 'u1', 'ca', cap.callbacks);
    expect(r).toMatchObject({ valid: false, code: 'LIFELINE_UNAVAILABLE' });
  });
});

// ─── Đứt chuỗi lớp 3 ────────────────────────────────────────

describe('đứt chuỗi lớp 3', () => {
  it('chữ yêu cầu hết nối tiếp: không phạt người tới lượt, segment + chainBreaks tăng, gieo hạt giống mới', () => {
    // Chuỗi ab → bc; u2 nối 'ca' → chữ yêu cầu 'a' chỉ còn 'ab' (đã dùng) → đứt.
    const { game, callbacks, broken } = makeGradedGame(['ab', 'bc'], 'u2');
    const r = submitWord(game, 'u2', 'ca', callbacks);
    expect(r.valid).toBe(true);

    expect(broken).toHaveLength(1);
    expect(broken[0]).toMatchObject({ letter: 'a', segment: 2 });
    expect(game.currentSegment).toBe(2);
    expect(game.chainBreaks).toBe(1);
    expect(game.wordChain).toHaveLength(4); // 3 từ chơi + 1 hạt giống
    expect(['de', 'ef', 'fd', 'qe']).toContain(game.wordChain[3]);
    expect(game.chainMeta[3]).toMatchObject({ playerId: null, segment: 2 });

    const u1 = game.players[0];
    const u2 = game.players[1];
    expect(u1.lives).toBe(3); // người tới lượt không bị phạt
    expect(u2.streak).toBe(1); // streak của người vừa nối không bị đụng
    expect(getCurrentPlayer(game)?.id).toBe('u1'); // ván tiếp tục với u1
  });
});

// ─── Gợi ý + nối chữ hiếm ───────────────────────────────────

describe('gợi ý theo pool + nối chữ hiếm', () => {
  it('hint lấy từ pool kèm meaningVi/phonetic; chữ mỏng → learningHint = true', () => {
    const { game, callbacks, gradedHints, plainHints } = makeGradedGame(['zaq']); // chữ yêu cầu 'q' (còn qa, qe)
    const r = requestHint(game, 'u1', callbacks);
    expect(r.success).toBe(true);
    expect(plainHints).toHaveLength(0); // ván có cấp đi đường graded
    expect(gradedHints).toHaveLength(1);
    const ev = gradedHints[0];
    expect(ev.hints.map(h => h.word).sort()).toEqual(['qa', 'qe']);
    expect(ev.hints.find(h => h.word === 'qa')).toMatchObject({ meaningVi: 'hỏi đáp', phonetic: '/kjuː eɪ/' });
    expect(ev.continuationCount).toBe(2);
    expect(ev.learningHint).toBe(true); // ≤ 5 nối tiếp chưa dùng
  });

  it('tự nối chữ hiếm (không dùng hint) được ghi nhận vào chainMeta + thống kê', () => {
    const { game, callbacks } = makeGradedGame(['zaq']); // 'q' còn 2 nối tiếp ≤ 5
    const r = submitWord(game, 'u1', 'qa', callbacks);
    expect(r.valid).toBe(true);
    expect(game.chainMeta[game.chainMeta.length - 1].rareConnection).toBe(true);
    expect(game.players[0].rareConnections).toBe(1);
  });

  it('đã xem gợi ý trong lượt thì nối chữ đó không tính hiếm nữa', () => {
    const { game, callbacks } = makeGradedGame(['zaq']);
    expect(requestHint(game, 'u1', callbacks).success).toBe(true);
    const r = submitWord(game, 'u1', 'qa', callbacks);
    expect(r.valid).toBe(true);
    expect(game.chainMeta[game.chainMeta.length - 1].rareConnection).toBe(false);
    expect(game.players[0].rareConnections).toBe(0);
  });
});

// ─── Bot theo cấp ───────────────────────────────────────────

describe('bot ở ván có cấp', () => {
  it('chỉ ra từ trong pool của cấp phòng; chữ không có từ trong pool → null', () => {
    for (let i = 0; i < 20; i++) {
      const w = botSelectGradedWord('A1', 'b', new Set(), 20);
      // Luật chỉ dạng gốc (27/10): 'bas' (form của ba) không còn là nước
      // đi của bot — poolEntriesFor đã lọc lemma-only (trước đây gồm bas).
      expect(['ba', 'bc']).toContain(w);
    }
    // 'z' ở A1: 'zebra' là B2 — ngoài pool A1 → bot không có nước đi
    expect(botSelectGradedWord('A1', 'z', new Set(), 20)).toBeNull();
    // Tôn trọng từ đã dùng
    expect(botSelectGradedWord('A1', 'b', new Set(['ba', 'bc']), 20)).toBeNull();
  });

  it('10 lượt đầu của đoạn: cấm từ kết thúc bằng chữ còn ≤ 50 nối tiếp', () => {
    const allow = new Map<string, CefrLevel>([['ab', 'A1'], ['az', 'A1'], ['za', 'A1'], ['ze', 'A1']]);
    // 78 từ bắt đầu 'b' → chữ kết thúc của 'ab' là vùng an toàn (> 50)
    for (const c1 of 'abcdefghijklmnopqrstuvwxyz') {
      for (const c2 of 'abc') allow.set('b' + c1 + c2, 'A1');
    }
    __setGradedPoolForTest(buildGradedPool(allow, new Map(), []));
    // Ứng viên bắt đầu 'a': 'ab' (kết thúc b: 78 nối tiếp) và 'az' (kết thúc z: 2 nối tiếp → bị cấm)
    for (let i = 0; i < 10; i++) {
      expect(botSelectGradedWord('A1', 'a', new Set(), 1)).toBe('ab');
    }
    // Mọi ứng viên đều phạm cấm → bỏ cấm, vẫn chơi được thay vì tự thua
    const w = botSelectGradedWord('A1', 'z', new Set(), 1);
    expect(['za', 'ze']).toContain(w);
  });

  it('ưu tiên từ cấp thấp hơn cấp phòng', () => {
    const allow = new Map<string, CefrLevel>([['sun', 'A1'], ['saga', 'B1']]);
    __setGradedPoolForTest(buildGradedPool(allow, new Map(), []));
    for (let i = 0; i < 5; i++) {
      expect(botSelectGradedWord('B1', 's', new Set(), 20)).toBe('sun');
    }
  });

  it('độ trễ bot: A1/A2 trong 2,5–6s; B1 giữ nhịp 1,5–5s', () => {
    for (let i = 0; i < 20; i++) {
      expect(getGradedBotDelay('A1')).toBeGreaterThanOrEqual(2500);
      expect(getGradedBotDelay('A1')).toBeLessThan(6000);
      expect(getGradedBotDelay('A2')).toBeGreaterThanOrEqual(2500);
      expect(getGradedBotDelay('B1')).toBeGreaterThanOrEqual(1500);
      expect(getGradedBotDelay('B1')).toBeLessThan(5000);
    }
  });
});

// ─── Hạt giống mở ván + tương thích ngược ───────────────────

describe('hạt giống mở ván ở ván có cấp', () => {
  it('từ mở đầu thuộc vùng giàu: kết thúc bằng chữ có ≥100 nối tiếp trong pool', () => {
    const allow = new Map<string, CefrLevel>();
    for (const c1 of 'abcdefghijklmnopqrstuvwxyz') {
      for (const c2 of 'abcde') allow.set('a' + c1 + c2, 'A1');
    }
    for (const w of ['ba', 'ca', 'da']) allow.set(w, 'A1');
    __setGradedPoolForTest(buildGradedPool(allow, new Map(), []));

    const cap = makeCapture();
    const game = createGame('vocab_practice', undefined, 'A1');
    addPlayer(game, 'u1', 'Một', '😀', false, 's1');
    addPlayer(game, 'u2', 'Hai', '😀', false, 's2');
    startGame(game, cap.callbacks);

    expect(game.wordChain).toHaveLength(1);
    expect(game.wordChain[0].endsWith('a')).toBe(true);
    expect(game.chainMeta[0]).toMatchObject({ playerId: null, segment: 1 });
  });
});

describe('tương thích ngược — ván không có cấp giữ luật words.txt', () => {
  it('levelCap null; từ ngoài bộ cấp nhưng có trong words.txt đi đúng luật cũ (WRONG_START_LETTER, trừ mạng)', () => {
    preloadWords();
    const cap = makeCapture();
    const game = createGame('vocab_practice'); // không truyền cấp → null
    expect(game.levelCap).toBeNull();
    addPlayer(game, 'u1', 'Một', '😀', false, 's1');
    addPlayer(game, 'u2', 'Hai', '😀', false, 's2');
    game.started = true;
    game.wordChain.push('apple');
    game.usedWords.add('apple');
    game.chainMeta.push({ playerId: null, viaLifeline: false, rareConnection: false, segment: 1 });
    game.currentPlayerId = 'u1';

    // 'zebra' có trong words.txt nhưng không bắt đầu bằng 'e' → luật cũ
    const r = submitWord(game, 'u1', 'zebra', cap.callbacks);
    expect(r).toMatchObject({ valid: false, code: 'WRONG_START_LETTER' });
    expect(game.players[0].lives).toBe(2);
  });
});
