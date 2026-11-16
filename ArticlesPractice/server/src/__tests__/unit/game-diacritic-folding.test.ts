/**
 * GẬP DẤU PHỤ phía server Nối Từ (vá lỗi live 2026-11-16).
 *
 * Luật chốt: dạng đã gập là dạng chuẩn cho logic trong ván (vệ sinh
 * từ nộp, chữ yêu cầu, membership); dữ liệu (từ điển/chủ đề/pool)
 * giữ nguyên dạng gốc. Khoá tại đây:
 *  - helper fold (NFD + bảng tay);
 *  - ván thường (words.txt): nộp "café" → nhận như "cafe"; từ cuối
 *    chuỗi nguyên dạng "café" → chữ yêu cầu "e", từ bắt đầu "e" qua;
 *  - ván có cấp: allowlist có "cafe" → nộp "café" qua trọn cổng
 *    (lookup + luật chỉ dạng gốc so theo gập); lookupSystemWord tra
 *    được cả khi hỏi bằng dạng có dấu;
 *  - phòng chủ đề không cấp: lemma chủ đề nguyên dạng "café" nhận
 *    cả nước nộp "café" lẫn "cafe"; form có dấu ("cafés") vẫn bị
 *    NOT_LEMMA trỏ về lemma nguyên dạng.
 *
 * Fixture tiêm qua __setGradedPoolForTest / __setTopicPoolForTest —
 * không chạm DB. words.txt thật được nạp cho ván thường ("cafe" và
 * "eagle" đều có trong danh sách).
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
  createGame,
  addPlayer,
  submitWord,
  getRequiredLetter,
  type GameCallbacks,
  type GameState,
} from '../../game/game';
import { foldDiacritics } from '../../game/fold';
import {
  buildGradedPool,
  __setGradedPoolForTest,
  lookupSystemWord,
  poolEntriesFor,
  type CefrLevel,
} from '../../game/gradedPool';
import {
  buildTopicPool,
  __setTopicPoolForTest,
  getTopicFormLemmas,
  resolveTopicLemma,
} from '../../game/topicPool';
import { isValidWord } from '../../game/words';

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

/** Dựng ván phòng riêng đang giữa chừng: chuỗi cho sẵn, u1 giữ lượt (khuôn game-topic-rooms.test). */
function makeRoomGame(
  chain: string[],
  opts: { levelCap?: CefrLevel | null; topicKey?: string | null } = {}
) {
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
  __setGradedPoolForTest(null);
  __setTopicPoolForTest(null);
});

afterEach(() => {
  vi.useRealTimers();
  __setGradedPoolForTest(null);
  __setTopicPoolForTest(null);
});

// ─── Helper ─────────────────────────────────────────────────

describe('foldDiacritics (server) — cùng thuật toán với client', () => {
  it('gập NFD + bảng tay, giữ hoa/thường', () => {
    expect(foldDiacritics('café')).toBe('cafe');
    expect(foldDiacritics('Résumé')).toBe('Resume');
    expect(foldDiacritics('naïve')).toBe('naive');
    expect(foldDiacritics('æsop')).toBe('aesop');
    expect(foldDiacritics('straße')).toBe('strasse');
    expect(foldDiacritics('đảo')).toBe('dao');
    expect(foldDiacritics('eagle')).toBe('eagle');
  });
});

// ─── Ván thường (words.txt) ─────────────────────────────────

describe('ván thường — nộp từ có dấu phụ', () => {
  it('isValidWord đối chiếu theo dạng gập: "café" hợp lệ vì danh sách có "cafe"', () => {
    expect(isValidWord('cafe')).toBe(true);
    expect(isValidWord('café')).toBe(true);
    expect(isValidWord('blörf')).toBe(false); // gập thành "blorf" — không có trong danh sách
  });

  it('nộp "café" ở đầu chuỗi → nhận, chuỗi ghi dạng đã gập "cafe"', () => {
    const { game, callbacks } = makeRoomGame([]);
    const result = submitWord(game, 'u1', 'café', callbacks);
    expect(result.valid).toBe(true);
    expect(game.wordChain).toContain('cafe');
    expect(game.usedWords.has('cafe')).toBe(true);
  });

  it('từ cuối chuỗi nguyên dạng "café" → chữ yêu cầu là "e" và từ bắt đầu bằng "e" được nhận', () => {
    const { game, callbacks } = makeRoomGame(['café']);
    expect(getRequiredLetter(game)).toBe('e');
    const result = submitWord(game, 'u1', 'eagle', callbacks);
    expect(result.valid).toBe(true);
    expect(game.wordChain[game.wordChain.length - 1]).toBe('eagle');
  });

  it('kiểm chữ đầu chạy trên DẠNG ĐÃ GẬP của cả hai phía: "café" sau "apple" → WRONG_START_LETTER với chữ yêu cầu "e"', () => {
    const { game, callbacks } = makeRoomGame(['apple']);
    const result = submitWord(game, 'u1', 'café', callbacks);
    // 'apple' kết thúc 'e' — 'café' gập thành 'cafe' bắt đầu 'c' → sai chữ đầu.
    expect(result.valid).toBe(false);
    expect(result.code).toBe('WRONG_START_LETTER');
    expect(result.error).toContain('"e"');
  });
});

// ─── Ván có cấp (graded pool) ───────────────────────────────

describe('ván có cấp — nộp "café" khớp lemma "cafe" của allowlist', () => {
  beforeEach(() => {
    __setGradedPoolForTest(
      buildGradedPool(
        new Map<string, CefrLevel>([['cafe', 'A1'], ['egg', 'A1'], ['grape', 'A1']]),
        new Map(),
        []
      )
    );
  });

  it('lookupSystemWord tra được bằng cả dạng gập lẫn dạng có dấu', () => {
    expect(lookupSystemWord('cafe')?.word).toBe('cafe');
    expect(lookupSystemWord('café')?.word).toBe('cafe');
    expect(lookupSystemWord('khôngcó')).toBeNull();
  });

  it('poolEntriesFor theo chữ đã gập: hỏi bằng "é" hay "e" đều ra bucket "e"', () => {
    expect(poolEntriesFor('A1', 'e').map((e) => e.word)).toEqual(['egg']);
    expect(poolEntriesFor('A1', 'é').map((e) => e.word)).toEqual(['egg']);
  });

  it('nộp "café" qua trọn cổng cấp (NOT_IN_SYSTEM/NOT_LEMMA đều so theo gập)', () => {
    const { game, callbacks } = makeRoomGame([], { levelCap: 'A1' });
    const result = submitWord(game, 'u1', 'café', callbacks);
    expect(result.valid).toBe(true);
    expect(game.wordChain).toContain('cafe');
  });

  it('sau "café" (đã ghi "cafe") chữ yêu cầu là "e", nộp "egg" qua', () => {
    const { game, callbacks } = makeRoomGame([], { levelCap: 'A1' });
    expect(submitWord(game, 'u1', 'café', callbacks).valid).toBe(true);
    game.currentPlayerId = 'u1';
    expect(getRequiredLetter(game)).toBe('e');
    expect(submitWord(game, 'u1', 'egg', callbacks).valid).toBe(true);
  });
});

// ─── Phòng chủ đề không cấp ─────────────────────────────────

describe('phòng chủ đề — lemma nguyên dạng "café" trong chủ đề Ẩm thực', () => {
  beforeEach(() => {
    __setTopicPoolForTest(
      buildTopicPool(
        [['café', 'topic:food'], ['egg', 'topic:food'], ['rice', 'topic:food']],
        [['cafés', 'café']]
      )
    );
  });

  it('resolveTopicLemma đối chiếu theo dạng gập', () => {
    expect(resolveTopicLemma('topic:food', 'cafe')).toBe('café');
    expect(resolveTopicLemma('topic:food', 'café')).toBe('café');
    expect(resolveTopicLemma('topic:food', 'egg')).toBe('egg');
    expect(resolveTopicLemma('topic:food', 'zebra')).toBeNull();
  });

  it('getTopicFormLemmas tra được form có dấu bằng dạng đã gập', () => {
    expect([...(getTopicFormLemmas('cafés') ?? [])]).toEqual(['café']);
    expect([...(getTopicFormLemmas('cafes') ?? [])]).toEqual(['café']);
  });

  it('nộp nguyên "café" → hợp lệ (membership qua dạng gập)', () => {
    const { game, callbacks } = makeRoomGame([], { topicKey: 'topic:food' });
    const result = submitWord(game, 'u1', 'café', callbacks);
    expect(result.valid).toBe(true);
    expect(game.wordChain).toContain('cafe');
  });

  it('nộp dạng gập "cafe" → cũng hợp lệ', () => {
    const { game, callbacks } = makeRoomGame([], { topicKey: 'topic:food' });
    const result = submitWord(game, 'u1', 'cafe', callbacks);
    expect(result.valid).toBe(true);
  });

  it('nộp form có dấu "cafés" → NOT_LEMMA trỏ về lemma nguyên dạng "café"', () => {
    const { game, callbacks } = makeRoomGame([], { topicKey: 'topic:food' });
    const result = submitWord(game, 'u1', 'cafés', callbacks);
    expect(result.valid).toBe(false);
    expect(result.code).toBe('NOT_LEMMA');
    expect(result.lemma).toBe('café');
  });
});
