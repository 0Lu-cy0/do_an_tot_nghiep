/**
 * Luật CHỈ DẠNG GỐC (user chốt 27/10) — Nối Từ chỉ chấp nhận dạng gốc
 * (lemma/headword); MỌI dạng biến thể của headword khác bị chặn:
 * số nhiều, -s/-es ngôi ba, quá khứ -ed, -ing và dạng bất quy tắc.
 * Tiêu chí duy nhất là dữ kiện forms (entry.lemma !== chuỗi), không
 * đoán theo luật chính tả.
 *
 * Khoá ở đây:
 * (a) Ván CÓ CẤP: form thuần → NOT_LEMMA kèm lemma gợi ý, đi qua bộ
 *     đếm chặn như NOT_IN_SYSTEM/OUT_OF_LEVEL (không trừ mạng; lần
 *     chặn thứ 4 trừ mạng); nộp lemma → qua. Phao hưởng chung qua
 *     checkSystemWord.
 * (b) Ván THƯỜNG: form thuần (có trong words.txt) → NOT_LEMMA + trừ
 *     mạng như NOT_IN_DICTIONARY. Pool chưa nạp → bỏ qua, luật cũ.
 * (c) Bot (cả hai loại ván) + gợi ý (cả hai loại ván) không bao giờ
 *     trả form thuần.
 * (d) Song thân phận: chuỗi vừa là lemma độc lập trong pool vừa là
 *     form của lemma khác ('saw' — lemma A1, đồng thời là quá khứ của
 *     'see') → chấp nhận theo lemma của chính nó, cả hai loại ván.
 *
 * Pool fixture tiêm qua __setGradedPoolForTest — không chạm DB.
 * 'zero'→'go' là cặp dò tổng hợp: 'zero' nằm trong words-common thật
 * (nhánh bot ván thường chỉ có 7 ứng viên chữ 'z') để kiểm bộ lọc
 * oracle của bot/hint ván thường một cách tất định.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
  createGame,
  addPlayer,
  submitWord,
  submitLifelineWord,
  requestHint,
  type GameCallbacks,
  type GameState,
  type GradedHint,
} from '../../game/game';
import { botSelectWord, botSelectGradedWord } from '../../game/bot';
import { preloadWords, findWordsStartingWith } from '../../game/words';
import {
  buildGradedPool,
  __setGradedPoolForTest,
  type CefrLevel,
  type GradedPoolData,
} from '../../game/gradedPool';

// ─── Pool fixture ───────────────────────────────────────────
// Lemma A1: go, see, saw (song thân phận), shower, ab, ba.
// Form thuần: went/gone (bất quy tắc + phân từ của go), sees (ngôi ba
// của see), saw (quá khứ của see — NHƯNG saw cũng là lemma độc lập),
// showers (số nhiều của shower), zero (dò tổng hợp cho bot ván thường).
const LEMMA_ALLOWLIST = new Map<string, CefrLevel>([
  ['go', 'A1'], ['see', 'A1'], ['saw', 'A1'], ['shower', 'A1'],
  ['ab', 'A1'], ['ba', 'A1'],
]);
const LEMMA_FORMS: Array<readonly [string, string]> = [
  ['went', 'go'],
  ['gone', 'go'],
  ['sees', 'see'],
  ['saw', 'see'],
  ['showers', 'shower'],
  ['zero', 'go'],
];

function buildLemmaPool(): GradedPoolData {
  return buildGradedPool(LEMMA_ALLOWLIST, new Map(), LEMMA_FORMS);
}

// ─── Harness ────────────────────────────────────────────────

interface HintCapture {
  gradedHints: GradedHint[];
  plainHints: Array<[string, string]>;
  callbacks: GameCallbacks;
}

function makeCapture(): HintCapture {
  const gradedHints: GradedHint[] = [];
  const plainHints: Array<[string, string]> = [];
  const callbacks: GameCallbacks = {
    onTurnStart: () => {},
    onWordAccepted: () => {},
    onLifeLost: () => {},
    onPlayerEliminated: () => {},
    onHintReveal: (_game, _playerId, words) => { plainHints.push(words); },
    onGameEnd: () => {},
    onHintRevealGraded: (_game, _playerId, hints) => { gradedHints.push(...hints); },
  };
  return { gradedHints, plainHints, callbacks };
}

/** Dựng ván đang ở giữa chừng: chuỗi cho sẵn (đẩy tay), u1 giữ lượt, không deadline. */
function makeGame(chain: string[], levelCap: CefrLevel | null) {
  const cap = makeCapture();
  const game: GameState = createGame('vocab_practice', undefined, levelCap ?? undefined);
  addPlayer(game, 'u1', 'Một', '😀', false, 's1');
  addPlayer(game, 'u2', 'Hai', '😀', false, 's2');
  game.started = true;
  for (const w of chain) {
    game.wordChain.push(w);
    game.usedWords.add(w);
    game.chainMeta.push({ playerId: 'u1', viaLifeline: false, rareConnection: false, segment: 1 });
  }
  game.currentPlayerId = 'u1';
  return { game, ...cap };
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(1_000_000);
  __setGradedPoolForTest(buildLemmaPool());
});

afterEach(() => {
  vi.useRealTimers();
  __setGradedPoolForTest(null);
});

// ─── (a) Ván có cấp ─────────────────────────────────────────

describe('ván có cấp — NOT_LEMMA qua bộ đếm chặn', () => {
  it('số nhiều: "showers" → NOT_LEMMA gợi ý "shower", không trừ mạng, tính vào bộ đếm chặn', () => {
    const { game, callbacks } = makeGame(['ab'], 'A1');
    const r = submitWord(game, 'u1', 'showers', callbacks);
    expect(r).toMatchObject({ valid: false, code: 'NOT_LEMMA', lemma: 'shower' });
    expect(r.error).toBe('Chỉ dùng dạng gốc — "showers" là dạng biến thể của "shower". Hãy nộp dạng gốc "shower".');
    expect(game.players[0].lives).toBe(3);
    expect(game.blockedAttempts).toBe(1);
    expect(game.wordChain).toHaveLength(1);
  });

  it('bất quy tắc: "went" → NOT_LEMMA gợi ý "go"; nộp lemma "go" thì qua', () => {
    const { game, callbacks } = makeGame(['ab'], 'A1');
    const r = submitWord(game, 'u1', 'went', callbacks);
    expect(r).toMatchObject({ valid: false, code: 'NOT_LEMMA', lemma: 'go' });
    expect(game.players[0].lives).toBe(3);
    expect(game.blockedAttempts).toBe(1);

    const { game: g2, callbacks: cb2 } = makeGame(['ag'], 'A1'); // chữ yêu cầu 'g'
    const ok = submitWord(g2, 'u1', 'go', cb2);
    expect(ok.valid).toBe(true);
    expect(g2.wordChain).toContain('go');
  });

  it('trần chặn chung: NOT_LEMMA lần thứ 4 trong lượt trừ mạng như bỏ lượt', () => {
    const { game, callbacks } = makeGame(['ab'], 'A1');
    for (let i = 0; i < 3; i++) {
      expect(submitWord(game, 'u1', 'went', callbacks).code).toBe('NOT_LEMMA');
      expect(game.players[0].lives).toBe(3);
    }
    const r4 = submitWord(game, 'u1', 'went', callbacks);
    expect(r4.code).toBe('NOT_LEMMA'); // vẫn trả mã của chính lần nộp đó
    expect(game.players[0].lives).toBe(2);
    expect(game.blockedAttempts).toBe(0); // lượt mới sau loseLife
  });

  it('phao đổi chữ cũng bị chặn NOT_LEMMA (đi qua checkSystemWord chung)', () => {
    const { game, callbacks } = makeGame(['ab'], 'A1');
    const r = submitLifelineWord(game, 'u1', 'gone', callbacks);
    expect(r).toMatchObject({ valid: false, code: 'NOT_LEMMA', lemma: 'go' });
    expect(game.players[0].lives).toBe(3);
    expect(game.players[0].lifelinesUsed).toBe(0);
    expect(game.blockedAttempts).toBe(1);
  });
});

// ─── (b) Ván thường ─────────────────────────────────────────

describe('ván thường — NOT_LEMMA trừ mạng như NOT_IN_DICTIONARY', () => {
  it('"showers" có trong words.txt nhưng là form thuần → NOT_LEMMA + mất 1 mạng', () => {
    preloadWords();
    const { game, callbacks } = makeGame(['apple'], null);
    const r = submitWord(game, 'u1', 'showers', callbacks);
    expect(r).toMatchObject({ valid: false, code: 'NOT_LEMMA', lemma: 'shower' });
    expect(r.error).toContain('Hãy nộp dạng gốc "shower"');
    expect(game.players[0].lives).toBe(2);
    expect(game.wordChain).toHaveLength(1);
  });

  it('pool chưa nạp → bỏ qua kiểm tra dạng gốc, hành vi cũ nguyên vẹn (WRONG_START_LETTER)', () => {
    preloadWords();
    __setGradedPoolForTest(null);
    const { game, callbacks } = makeGame(['apple'], null); // chữ yêu cầu 'e'
    const r = submitWord(game, 'u1', 'showers', callbacks);
    expect(r).toMatchObject({ valid: false, code: 'WRONG_START_LETTER' });
    expect(game.players[0].lives).toBe(2);
  });
});

// ─── (d) Song thân phận ─────────────────────────────────────

describe('song thân phận — chấp nhận theo lemma của chính nó', () => {
  it('ván có cấp: "saw" (lemma A1, đồng thời là quá khứ của "see") được chơi như lemma', () => {
    const { game, callbacks } = makeGame(['as'], 'A1'); // chữ yêu cầu 's'
    const r = submitWord(game, 'u1', 'saw', callbacks);
    expect(r.valid).toBe(true);
    expect(game.wordChain).toContain('saw');
  });

  it('ván thường: "saw" cũng qua — oracle thấy entry.lemma === "saw"', () => {
    preloadWords();
    const { game, callbacks } = makeGame(['boss'], null); // chữ yêu cầu 's'
    const r = submitWord(game, 'u1', 'saw', callbacks);
    expect(r.valid).toBe(true);
    expect(game.players[0].lives).toBe(3);
  });
});

// ─── (c) Bot + gợi ý chỉ chơi dạng gốc ──────────────────────

describe('bot + gợi ý không bao giờ trả form thuần', () => {
  it('bot graded: chữ "s" chỉ ra lemma {see, saw, shower} — không sees/showers', () => {
    for (let i = 0; i < 30; i++) {
      const w = botSelectGradedWord('A1', 's', new Set(), 20);
      expect(['see', 'saw', 'shower']).toContain(w);
    }
  });

  it('gợi ý graded: chỉ lemma kèm nghĩa/phiên âm — không sees/showers', () => {
    for (let i = 0; i < 5; i++) {
      const { game, callbacks, gradedHints } = makeGame(['as'], 'A1');
      expect(requestHint(game, 'u1', callbacks).success).toBe(true);
      expect(gradedHints).toHaveLength(2);
      for (const h of gradedHints) {
        expect(['see', 'saw', 'shower']).toContain(h.word);
      }
    }
  });

  it('bot ván thường: chữ "z" (words-common chỉ 7 từ) không bao giờ ra "zero" — form thuần theo oracle', () => {
    preloadWords();
    for (let i = 0; i < 40; i++) {
      const w = botSelectWord('z', new Set());
      expect(w).not.toBeNull();
      expect(w).not.toBe('zero');
      expect(['zany', 'zebra', 'zip', 'zone', 'zoo', 'zoom']).toContain(w);
    }
  });

  it('gợi ý ván thường: lọc form thuần bằng cùng oracle (chỉ còn zebra/zany sau khi ghim usedWords)', () => {
    preloadWords();
    const { game, callbacks, plainHints } = makeGame(['az'], null); // chữ yêu cầu 'z'
    // Ghim mọi từ 'z' của words.txt là đã dùng, trừ zero (form thuần),
    // zebra và zany (không có entry trong pool fixture → giữ như lemma).
    for (const w of findWordsStartingWith('z', false)) {
      if (w !== 'zero' && w !== 'zebra' && w !== 'zany') game.usedWords.add(w);
    }
    expect(requestHint(game, 'u1', callbacks).success).toBe(true);
    expect(plainHints).toHaveLength(1);
    expect([...plainHints[0]].sort()).toEqual(['zany', 'zebra']);
  });
});
