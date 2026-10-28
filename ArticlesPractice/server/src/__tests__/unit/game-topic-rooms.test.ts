/**
 * Phòng Nối Từ theo chủ đề (WORDCHAIN-TOPIC-ROOMS-DESIGN mục 3–4) —
 * phía server:
 * - topicPool: 14 lựa chọn phòng, hợp tập phòng gộp, lọc lemma chơi
 *   được (không x), form → lemma có thẻ, đếm playable giao cấp ∩ chủ đề.
 * - gradedPool với lemmaFilter tuỳ chọn: không truyền = hành vi cũ
 *   nguyên văn; có truyền = đúng tập con chủ đề.
 * - Engine: (1) có cấp + chủ đề — từ trong chủ đề qua, từ đúng cấp
 *   ngoài chủ đề → NOT_IN_TOPIC qua bộ đếm chặn, phao ngoài chủ đề bị
 *   chặn, bot chỉ ra từ chủ đề, hạt giống thuộc chủ đề; (2) không cấp
 *   + chủ đề — lemma chủ đề qua, form thuần của lemma chủ đề →
 *   NOT_LEMMA kèm gợi ý, từ từ điển ngoài chủ đề → NOT_IN_TOPIC;
 *   (3) phòng gộp = hợp tập các chủ đề thành viên.
 *
 * Fixture tiêm qua __setGradedPoolForTest / __setTopicPoolForTest —
 * không chạm DB. Từ fixture là chuỗi tổng hợp có chủ đích: thẻ chủ đề
 * và pool cấp là hai fixture độc lập (đúng như runtime: word_tags và
 * allowlist là hai nguồn riêng), giao nhau ở lemma.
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
} from '../../game/game';
import { botSelectWord, botSelectGradedWord } from '../../game/bot';
import {
  buildGradedPool,
  __setGradedPoolForTest,
  poolEntriesFor,
  countContinuations,
  continuationMapFor,
  pickRichSeed,
  type CefrLevel,
  type GradedPoolData,
} from '../../game/gradedPool';
import {
  buildTopicPool,
  __setTopicPoolForTest,
  TOPIC_ROOM_OPTIONS,
  isTopicRoomKey,
  normalizeTopicRoomKey,
  getTopicLemmaSet,
  getTopicFormLemmas,
  topicWordsStartingWith,
  topicStartCounts,
  countTopicPlayable,
  type TopicPoolData,
} from '../../game/topicPool';

// ─── Fixtures ───────────────────────────────────────────────

// Pool cấp A1: ba/bc/da/cat/dog thuộc chủ đề animals (xem thẻ dưới);
// ab/bd/ca/de ngoài chủ đề; fox thuộc chủ đề nhưng kết thúc x (bị loại
// khỏi pool chơi được); zebra B2 ngoài cấp A1.
const GRADED_ALLOWLIST = new Map<string, CefrLevel>([
  ['ab', 'A1'], ['ba', 'A1'], ['bc', 'A1'], ['bd', 'A1'],
  ['ca', 'A1'], ['da', 'A1'], ['de', 'A1'],
  ['cat', 'A1'], ['dog', 'A1'], ['fox', 'A1'],
  ['zebra', 'B2'],
]);

const TOPIC_TAG_PAIRS: Array<readonly [string, string]> = [
  ['cat', 'topic:animals'], ['dog', 'topic:animals'],
  ['ba', 'topic:animals'], ['bc', 'topic:animals'], ['da', 'topic:animals'],
  ['fox', 'topic:animals'], ['bear', 'topic:animals'], ['bird', 'topic:animals'],
  ['rose', 'topic:plants'], ['oak', 'topic:plants'],
  ['river', 'topic:nature'], ['rain', 'topic:weather'],
  ['rice', 'topic:food'], ['egg', 'topic:food'],
  ['mother', 'topic:family'],
];

const TOPIC_FORM_PAIRS: Array<readonly [string, string]> = [
  ['cats', 'cat'],
  ['dogs', 'dog'],
  ['bas', 'ba'],
  ['wolves', 'wolf'], // wolf không có thẻ → bị loại khỏi ánh xạ form
];

function buildGradedFixture(): GradedPoolData {
  return buildGradedPool(GRADED_ALLOWLIST, new Map(), [['bas', 'ba']]);
}

function buildTopicFixture(): TopicPoolData {
  return buildTopicPool(TOPIC_TAG_PAIRS, TOPIC_FORM_PAIRS);
}

function makeCallbacks(): GameCallbacks {
  return {
    onTurnStart: () => {},
    onWordAccepted: () => {},
    onLifeLost: () => {},
    onPlayerEliminated: () => {},
    onHintReveal: () => {},
    onGameEnd: () => {},
  };
}

/** Dựng ván phòng riêng đang giữa chừng: chuỗi cho sẵn, u1 giữ lượt. */
function makeRoomGame(chain: string[], opts: { levelCap?: CefrLevel | null; topicKey?: string | null }) {
  const callbacks = makeCallbacks();
  const game: GameState = createGame('custom_room', 'ROOM1', opts.levelCap ?? null, {
    topicKey: opts.topicKey ?? null,
  });
  addPlayer(game, 'u1', 'Một', '😀', false, 's1');
  addPlayer(game, 'u2', 'Hai', '😀', false, 's2');
  game.started = true;
  for (const w of chain) {
    game.wordChain.push(w);
    game.usedWords.add(w);
    game.chainMeta.push({ playerId: 'u1', viaLifeline: false, rareConnection: false, segment: 1 });
  }
  game.currentPlayerId = 'u1';
  return { game, callbacks };
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(1_000_000);
  __setGradedPoolForTest(buildGradedFixture());
  __setTopicPoolForTest(buildTopicFixture());
});

afterEach(() => {
  vi.useRealTimers();
  __setGradedPoolForTest(null);
  __setTopicPoolForTest(null);
});

// ─── topicPool ──────────────────────────────────────────────

describe('topicPool — danh sách phòng + chuẩn hoá key', () => {
  it('TOPIC_ROOM_OPTIONS đúng 14 lựa chọn theo bảng mục 2 của thiết kế', () => {
    expect(TOPIC_ROOM_OPTIONS.map(o => o.key)).toEqual([
      'topic:entertainment', 'topic:sports', 'topic:travel', 'topic:emotions',
      'topic:work', 'topic:health', 'topic:language', 'topic:animals',
      'topic:food', 'topic:plants',
      'topic-group:natural-world', 'topic-group:daily-life',
      'topic-group:work-money', 'topic-group:society-culture',
    ]);
    const group = (k: string) => TOPIC_ROOM_OPTIONS.find(o => o.key === k)!;
    expect(group('topic-group:natural-world').members).toEqual(['topic:animals', 'topic:plants', 'topic:nature', 'topic:weather']);
    expect(group('topic-group:daily-life').members).toEqual(['topic:family', 'topic:education', 'topic:home', 'topic:clothing', 'topic:food']);
    expect(group('topic-group:work-money').members).toEqual(['topic:work', 'topic:money']);
    expect(group('topic-group:society-culture').members).toEqual(['topic:society', 'topic:entertainment']);
    expect(group('topic:animals').members).toEqual(['topic:animals']);
  });

  it('normalizeTopicRoomKey: key hợp lệ giữ nguyên; sai/vắng → null (kể cả topic:science — có thẻ nhưng không mở phòng)', () => {
    expect(normalizeTopicRoomKey('topic:animals')).toBe('topic:animals');
    expect(normalizeTopicRoomKey('topic-group:natural-world')).toBe('topic-group:natural-world');
    expect(normalizeTopicRoomKey('topic:science')).toBeNull();
    expect(normalizeTopicRoomKey('topic:technology')).toBeNull();
    expect(normalizeTopicRoomKey('garbage')).toBeNull();
    expect(normalizeTopicRoomKey(undefined)).toBeNull();
    expect(normalizeTopicRoomKey(null)).toBeNull();
    expect(normalizeTopicRoomKey(42)).toBeNull();
    expect(isTopicRoomKey('topic:food')).toBe(true);
    expect(isTopicRoomKey('topic:family')).toBe(false); // family chỉ tới được qua phòng gộp
  });
});

describe('topicPool — tập lemma, phòng gộp, form → lemma', () => {
  it('getTopicLemmaSet: phòng đơn = đúng thẻ của nó', () => {
    const set = getTopicLemmaSet('topic:animals')!;
    expect([...set].sort()).toEqual(['ba', 'bc', 'bear', 'bird', 'cat', 'da', 'dog', 'fox']);
  });

  it('phòng gộp = HỢP TẬP các chủ đề thành viên', () => {
    const natural = getTopicLemmaSet('topic-group:natural-world')!;
    // animals ∪ plants ∪ nature ∪ weather
    for (const w of ['cat', 'dog', 'rose', 'oak', 'river', 'rain']) expect(natural.has(w)).toBe(true);
    expect(natural.has('rice')).toBe(false); // food không thuộc nhóm này
    const daily = getTopicLemmaSet('topic-group:daily-life')!;
    // family (mother) ∪ food (rice, egg) ∪ các thành viên rỗng trong fixture
    for (const w of ['mother', 'rice', 'egg']) expect(daily.has(w)).toBe(true);
    expect(daily.has('cat')).toBe(false);
  });

  it('getTopicFormLemmas: form → lemma CÓ THẺ; lemma không có thẻ bị loại khỏi ánh xạ', () => {
    expect([...getTopicFormLemmas('cats')!]).toEqual(['cat']);
    expect([...getTopicFormLemmas('bas')!]).toEqual(['ba']);
    expect(getTopicFormLemmas('wolves')!.size).toBe(0); // wolf không có thẻ
    expect(getTopicFormLemmas('cat')!.size).toBe(0); // chính lemma không phải form
  });

  it('topicWordsStartingWith: chỉ lemma chơi được — loại từ kết thúc x; topicStartCounts khớp', () => {
    expect(topicWordsStartingWith('topic:animals', 'b')).toEqual(['ba', 'bc', 'bear', 'bird']);
    expect(topicWordsStartingWith('topic:animals', 'c')).toEqual(['cat']);
    expect(topicWordsStartingWith('topic:animals', 'f')).toEqual([]); // fox kết thúc x
    const counts = topicStartCounts('topic:animals');
    expect(counts.get('b')).toBe(4);
    expect(counts.get('c')).toBe(1);
    expect(counts.get('f')).toBeUndefined();
    // Phòng gộp tra được từ của thành viên: 'r' gồm rain (weather), river (nature), rose (plants)
    expect(topicWordsStartingWith('topic-group:natural-world', 'r')).toEqual(['rain', 'river', 'rose']);
  });

  it('countTopicPlayable: đếm entry lemma-only trong byCap có lemma thuộc chủ đề', () => {
    // A1 ∩ animals, lemma-only, không x: ba, bc, da, cat, dog = 5 (fox bị pool cấp loại vì x)
    expect(countTopicPlayable('topic:animals', 'A1')).toBe(5);
    // plants không có từ nào trong pool cấp fixture → 0 (gác cổng tạo phòng)
    expect(countTopicPlayable('topic:plants', 'A1')).toBe(0);
  });

  it('pool chưa sẵn sàng → getTopicLemmaSet null, getTopicFormLemmas null', () => {
    __setTopicPoolForTest(null);
    expect(getTopicLemmaSet('topic:animals')).toBeNull();
    expect(getTopicFormLemmas('cats')).toBeNull();
    expect(topicWordsStartingWith('topic:animals', 'c')).toEqual([]);
  });
});

// ─── gradedPool lemmaFilter ─────────────────────────────────

describe('gradedPool — lemmaFilter tuỳ chọn', () => {
  it('không truyền filter = hành vi cũ nguyên văn', () => {
    expect(poolEntriesFor('A1', 'b').map(e => e.word)).toEqual(['ba', 'bc', 'bd']);
    expect(countContinuations('A1', 'b', new Set())).toBe(3);
    expect(continuationMapFor('A1', new Set()).get('b')).toBe(3);
  });

  it('có filter = đúng tập con chủ đề ở cả 4 hàm', () => {
    const filter = getTopicLemmaSet('topic:animals')!;
    expect(poolEntriesFor('A1', 'b', filter).map(e => e.word)).toEqual(['ba', 'bc']);
    expect(countContinuations('A1', 'b', new Set(), filter)).toBe(2);
    expect(countContinuations('A1', 'b', new Set(['ba']), filter)).toBe(1);
    expect(continuationMapFor('A1', new Set(), filter).get('b')).toBe(2);
    expect(continuationMapFor('A1', new Set(), filter).get('c')).toBe(1); // cat (ca ngoài chủ đề)
    for (let i = 0; i < 10; i++) {
      const seed = pickRichSeed('A1', new Set(), filter);
      expect(seed).not.toBeNull();
      expect(filter.has(seed!.lemma)).toBe(true);
    }
    // Hạt giống lọc tất định ở fixture này: bc (chữ cuối c còn cat nối tiếp — cao nhất trong chủ đề)
    expect(pickRichSeed('A1', new Set(), filter)?.word).toBe('bc');
  });
});

// ─── Engine: có cấp + chủ đề ────────────────────────────────

describe('engine — phòng có cấp + chủ đề', () => {
  it('createGame chỉ tôn trọng topicKey ở custom_room; mode khác ép null; key sai → null', () => {
    const room = createGame('custom_room', 'R', 'A1', { topicKey: 'topic:animals' });
    expect(room.topicKey).toBe('topic:animals');
    const vocab = createGame('vocab_practice', undefined, 'A1', { topicKey: 'topic:animals' });
    expect(vocab.topicKey).toBeNull();
    const bad = createGame('custom_room', 'R', 'A1', { topicKey: 'nope' });
    expect(bad.topicKey).toBeNull();
  });

  it('từ trong chủ đề + đúng cấp được nhận', () => {
    const { game, callbacks } = makeRoomGame(['ab'], { levelCap: 'A1', topicKey: 'topic:animals' });
    const r = submitWord(game, 'u1', 'ba', callbacks);
    expect(r.valid).toBe(true);
    expect(game.wordChain).toContain('ba');
  });

  it('từ đúng cấp nhưng ngoài chủ đề → NOT_IN_TOPIC qua bộ đếm chặn (không trừ mạng; lần 4 trừ mạng)', () => {
    const { game, callbacks } = makeRoomGame(['ab'], { levelCap: 'A1', topicKey: 'topic:animals' });
    const r = submitWord(game, 'u1', 'ca', callbacks); // ca: A1, lemma — nhưng không thuộc animals
    expect(r).toMatchObject({ valid: false, code: 'NOT_IN_TOPIC' });
    expect(r.error).toBe('Từ "ca" không thuộc chủ đề "Động vật" của phòng này');
    expect(game.players[0].lives).toBe(3);
    expect(game.blockedAttempts).toBe(1);
    expect(getCurrentPlayer(game)?.id).toBe('u1');

    submitWord(game, 'u1', 'ca', callbacks);
    submitWord(game, 'u1', 'ca', callbacks);
    const r4 = submitWord(game, 'u1', 'ca', callbacks);
    expect(r4.code).toBe('NOT_IN_TOPIC');
    expect(game.players[0].lives).toBe(2); // lần chặn thứ 4 trừ mạng qua registerBlockedAttempt
  });

  it('thứ tự kiểm: NOT_LEMMA đứng trước NOT_IN_TOPIC (form của lemma ngoài chủ đề vẫn là NOT_LEMMA)', () => {
    const { game, callbacks } = makeRoomGame(['ab'], { levelCap: 'A1', topicKey: 'topic:animals' });
    // 'bas' là form của 'ba' — checkSystemWord chặn NOT_LEMMA trước khi xét chủ đề.
    const r = submitWord(game, 'u1', 'bas', callbacks);
    expect(r).toMatchObject({ valid: false, code: 'NOT_LEMMA', lemma: 'ba' });
  });

  it('phao ngoài chủ đề bị chặn NOT_IN_TOPIC; phao trong chủ đề qua (bỏ qua chữ đầu)', () => {
    const { game, callbacks } = makeRoomGame(['ab'], { levelCap: 'A1', topicKey: 'topic:animals' });
    const out = submitLifelineWord(game, 'u1', 'de', callbacks); // de: A1 nhưng ngoài chủ đề
    expect(out).toMatchObject({ valid: false, code: 'NOT_IN_TOPIC' });
    expect(game.players[0].lives).toBe(3);
    expect(game.players[0].lifelinesUsed).toBe(0);
    expect(game.blockedAttempts).toBe(1);

    const ok = submitLifelineWord(game, 'u1', 'da', callbacks); // da: thuộc chủ đề, bỏ qua chữ đầu 'b'
    expect(ok.valid).toBe(true);
    expect(game.players[0].lifelinesUsed).toBe(1);
  });

  it('bot graded chỉ ra từ thuộc chủ đề khi có filter qua handleBotTurn/botSelectGradedWord', () => {
    const filter = getTopicLemmaSet('topic:animals')!;
    for (let i = 0; i < 20; i++) {
      const w = botSelectGradedWord('A1', 'b', new Set(), 20, 'balanced', filter);
      expect(['ba', 'bc']).toContain(w); // không bao giờ 'bd' (ngoài chủ đề)
    }
  });

  it('hạt giống mở ván có cấp + chủ đề thuộc chủ đề (và thuộc pool cấp)', () => {
    const callbacks = makeCallbacks();
    const game = createGame('custom_room', 'R2', 'A1', { topicKey: 'topic:animals' });
    addPlayer(game, 'u1', 'Một', '😀', false, 's1');
    addPlayer(game, 'u2', 'Hai', '😀', false, 's2');
    startGame(game, callbacks);
    expect(game.wordChain).toHaveLength(1);
    expect(getTopicLemmaSet('topic:animals')!.has(game.wordChain[0])).toBe(true);
    expect(game.wordChain[0]).toBe('bc'); // tất định theo fixture (xem gradedPool filter)
  });

  it('gợi ý graded chỉ gồm từ thuộc chủ đề', () => {
    const gradedHints: string[] = [];
    const callbacks: GameCallbacks = {
      ...makeCallbacks(),
      onHintRevealGraded: (_g, _p, hints) => { gradedHints.push(...hints.map(h => h.word)); },
    };
    const game: GameState = createGame('custom_room', 'R3', 'A1', { topicKey: 'topic:animals' });
    addPlayer(game, 'u1', 'Một', '😀', false, 's1');
    addPlayer(game, 'u2', 'Hai', '😀', false, 's2');
    game.started = true;
    game.wordChain.push('ab');
    game.usedWords.add('ab');
    game.chainMeta.push({ playerId: null, viaLifeline: false, rareConnection: false, segment: 1 });
    game.currentPlayerId = 'u1';
    expect(requestHint(game, 'u1', callbacks).success).toBe(true);
    expect(gradedHints.length).toBeGreaterThan(0);
    for (const h of gradedHints) expect(['ba', 'bc']).toContain(h);
  });
});

// ─── Engine: không cấp + chủ đề ─────────────────────────────

describe('engine — phòng không cấp + chủ đề', () => {
  it('lemma thuộc chủ đề được nhận (words.txt không còn là luật)', () => {
    const { game, callbacks } = makeRoomGame(['ac'], { topicKey: 'topic:animals' });
    const r = submitWord(game, 'u1', 'cat', callbacks);
    expect(r.valid).toBe(true);
    expect(game.wordChain).toContain('cat');
    expect(game.players[0].lives).toBe(3);
  });

  it('form thuần của lemma thuộc chủ đề phòng → NOT_LEMMA kèm gợi ý lemma thuộc phòng + trừ mạng', () => {
    const { game, callbacks } = makeRoomGame(['ac'], { topicKey: 'topic:animals' });
    const r = submitWord(game, 'u1', 'cats', callbacks);
    expect(r).toMatchObject({ valid: false, code: 'NOT_LEMMA', lemma: 'cat' });
    expect(r.error).toContain('Hãy nộp dạng gốc "cat"');
    expect(game.players[0].lives).toBe(2); // ván không cấp: trừ mạng như luật thường
    expect(game.wordChain).toHaveLength(1);
  });

  it('form của lemma có thẻ NHƯNG thuộc chủ đề khác (không thuộc phòng) → NOT_IN_TOPIC, không phải NOT_LEMMA của phòng', () => {
    // 'rices' không có trong fixture form; dùng phòng food: 'cats' là form
    // của cat (animals) — giao với tập food rỗng → NOT_IN_TOPIC.
    const { game, callbacks } = makeRoomGame(['ac'], { topicKey: 'topic:food' });
    const r = submitWord(game, 'u1', 'cats', callbacks);
    expect(r).toMatchObject({ valid: false, code: 'NOT_IN_TOPIC' });
    expect(game.players[0].lives).toBe(2);
  });

  it('từ có trong từ điển nhưng ngoài chủ đề → NOT_IN_TOPIC + trừ mạng', () => {
    const { game, callbacks } = makeRoomGame(['ac'], { topicKey: 'topic:animals' });
    const r = submitWord(game, 'u1', 'cow', callbacks); // cow có trong words.txt, bắt đầu bằng 'c' đúng chữ yêu cầu
    expect(r).toMatchObject({ valid: false, code: 'NOT_IN_TOPIC' });
    expect(r.error).toBe('Từ "cow" không thuộc chủ đề "Động vật" của phòng này');
    expect(game.players[0].lives).toBe(2);
  });

  it('lemma chủ đề kết thúc x → NOT_IN_SYSTEM kèm luật x + trừ mạng (parity ván cấp)', () => {
    const { game, callbacks } = makeRoomGame(['af'], { topicKey: 'topic:animals' });
    const r = submitWord(game, 'u1', 'fox', callbacks);
    expect(r).toMatchObject({ valid: false, code: 'NOT_IN_SYSTEM' });
    expect(r.error).toContain('x');
    expect(game.players[0].lives).toBe(2);
  });

  it('kiểm chữ đầu/trùng vẫn áp sau kiểm chủ đề: lemma chủ đề sai chữ đầu → WRONG_START_LETTER', () => {
    const { game, callbacks } = makeRoomGame(['ac'], { topicKey: 'topic:animals' });
    const r = submitWord(game, 'u1', 'dog', callbacks); // thuộc chủ đề nhưng không bắt đầu 'c'
    expect(r).toMatchObject({ valid: false, code: 'WRONG_START_LETTER' });
    expect(game.players[0].lives).toBe(2);
  });

  it('bot không cấp chỉ ra từ thuộc chủ đề ở mọi hồ sơ', () => {
    for (let i = 0; i < 20; i++) {
      expect(botSelectWord('c', new Set(), 'balanced', 'topic:animals')).toBe('cat');
      expect(['ba', 'bc', 'bear', 'bird']).toContain(botSelectWord('b', new Set(), 'balanced', 'topic:animals'));
      expect(['ba', 'bc', 'bear', 'bird']).toContain(botSelectWord('b', new Set(), 'opener', 'topic:animals'));
      expect(['ba', 'bc', 'bear', 'bird']).toContain(botSelectWord('b', new Set(), 'hunter', 'topic:animals'));
    }
    expect(botSelectWord('z', new Set(), 'balanced', 'topic:animals')).toBeNull();
  });

  it('hạt giống mở ván không cấp + chủ đề thuộc vũ trụ chủ đề', () => {
    const callbacks = makeCallbacks();
    const game = createGame('custom_room', 'R4', null, { topicKey: 'topic:animals' });
    addPlayer(game, 'u1', 'Một', '😀', false, 's1');
    addPlayer(game, 'u2', 'Hai', '😀', false, 's2');
    startGame(game, callbacks);
    expect(game.wordChain).toHaveLength(1);
    expect(getTopicLemmaSet('topic:animals')!.has(game.wordChain[0])).toBe(true);
    expect(game.wordChain[0]).not.toBe('fox'); // không gieo từ kết thúc x
    expect(game.wordChain[0]).toBe('bird'); // tất định: chữ cuối 'd' còn da+dog = 2 nối tiếp trong chủ đề — cao nhất
  });

  it('gợi ý không cấp + chủ đề: ứng viên là lemma chủ đề dài 3–12', () => {
    const plainHints: Array<[string, string]> = [];
    const callbacks: GameCallbacks = {
      ...makeCallbacks(),
      onHintReveal: (_g, _p, words) => { plainHints.push(words); },
    };
    const game: GameState = createGame('custom_room', 'R5', null, { topicKey: 'topic:animals' });
    addPlayer(game, 'u1', 'Một', '😀', false, 's1');
    addPlayer(game, 'u2', 'Hai', '😀', false, 's2');
    game.started = true;
    game.wordChain.push('ab');
    game.usedWords.add('ab');
    game.chainMeta.push({ playerId: null, viaLifeline: false, rareConnection: false, segment: 1 });
    game.currentPlayerId = 'u1';
    expect(requestHint(game, 'u1', callbacks).success).toBe(true);
    expect(plainHints).toHaveLength(1);
    expect([...plainHints[0]].sort()).toEqual(['bear', 'bird']); // ba/bc bị loại vì dài < 3
  });
});

// ─── Engine: phòng gộp ──────────────────────────────────────

describe('engine — phòng gộp là hợp tập', () => {
  it('không cấp + phòng gộp natural-world: từ của TỪNG chủ đề thành viên đều được nhận', () => {
    // animals: cat (chuỗi bắt đầu từ 'ac'), plants: rose, nature: river, weather: rain
    const cases: Array<[string, string]> = [
      ['ac', 'cat'],
      ['ar', 'rose'],
      ['ar', 'river'],
      ['ar', 'rain'],
    ];
    for (const [chainWord, word] of cases) {
      const { game, callbacks } = makeRoomGame([chainWord], { topicKey: 'topic-group:natural-world' });
      const r = submitWord(game, 'u1', word, callbacks);
      expect(r.valid, `${word} phải được nhận ở phòng gộp`).toBe(true);
    }
    // Từ thuộc food (ngoài nhóm) bị chặn ở chính phòng gộp này
    const { game, callbacks } = makeRoomGame(['ar'], { topicKey: 'topic-group:natural-world' });
    expect(submitWord(game, 'u1', 'rice', callbacks)).toMatchObject({ valid: false, code: 'NOT_IN_TOPIC' });
  });

  it('có cấp + phòng gộp: từ thuộc thành viên nhưng ngoài pool cấp vẫn theo luật cấp (hợp tập chỉ lọc trong pool cấp)', () => {
    // 'da' thuộc animals, có trong pool A1 → qua ở phòng gộp có cấp.
    const { game, callbacks } = makeRoomGame(['ab'], { levelCap: 'A1', topicKey: 'topic-group:natural-world' });
    expect(submitWord(game, 'u1', 'ba', callbacks).valid).toBe(true);
  });
});
