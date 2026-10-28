/**
 * Đợt 2 (mục 5b) — dailySeed: seed tất định của Daily Chain.
 * - vnDateKey theo giờ Việt Nam quanh mốc nửa đêm (VN = UTC+7).
 * - dailyDayNumber: epoch 2026-10-28 = ngày 1.
 * - getDailySeed: cùng (ngày, cấp) → cùng từ (kể cả khi xoá cache);
 *   từ thuộc ứng viên lemma của pool và có đường đi ≥ DAILY_MIN_CHAIN
 *   THẬT trong pool (kiểm chứng độc lập bằng DFS viết riêng trong test
 *   trên poolEntriesFor, không dùng lại DFS của module).
 * - Pool không có đường dài → nhánh lui không crash, vẫn trả một từ
 *   hợp lệ của pool. Pool chưa sẵn sàng → null.
 *
 * Pool fixture được tiêm qua __setGradedPoolForTest — không chạm DB.
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import {
  buildGradedPool,
  __setGradedPoolForTest,
  poolEntriesFor,
  type CefrLevel,
} from '../../game/gradedPool';
import {
  vnDateKey,
  dailyDayNumber,
  getDailySeed,
  hasChainOfLength,
  DAILY_EPOCH,
  DAILY_MIN_CHAIN,
  __clearDailySeedCacheForTest,
} from '../../game/dailySeed';

// ─── Fixtures ───────────────────────────────────────────────

/**
 * Pool CÓ đường dài đã biết:
 * - 130 từ đệm 'a? ?a' (bắt đầu a, kết thúc a) → chữ 'a' là vùng giàu
 *   (156 từ bắt đầu bằng 'a' ≥ 100 nối tiếp tĩnh).
 * - 26 từ a→b + 26 từ b→a (mid khác nhau) → chuỗi luân phiên a/b dài
 *   tới 52 từ sau bất kỳ từ nào kết thúc bằng 'a'.
 */
function buildRichChainPool() {
  const allow = new Map<string, CefrLevel>();
  for (const c1 of 'abcdefghijklmnopqrstuvwxyz') {
    for (const c2 of 'abcde') allow.set(`a${c1}${c2}a`, 'A1');
  }
  for (const mid of 'abcdefghijklmnopqrstuvwxyz') {
    allow.set(`a${mid}b`, 'A1');
    allow.set(`b${mid}a`, 'A1');
  }
  return buildGradedPool(allow, new Map(), []);
}

/** Pool KHÔNG có đường dài: chuỗi dài nhất chỉ vài từ. */
function buildShortPool() {
  const allow = new Map<string, CefrLevel>([
    ['ab', 'A1'], ['ba', 'A1'], ['bc', 'A1'], ['ca', 'A1'],
    ['de', 'A1'], ['ef', 'A1'], ['fd', 'A1'],
  ]);
  return buildGradedPool(allow, new Map(), []);
}

/** DFS độc lập (chỉ dùng poolEntriesFor) — đối chứng đường đi của seed. */
function independentHasChain(level: CefrLevel, startWord: string, target: number): boolean {
  const used = new Set<string>([startWord]);
  const dfs = (letter: string, depth: number): boolean => {
    if (depth >= target) return true;
    const cands = poolEntriesFor(level, letter).filter(e => !used.has(e.word));
    // Warnsdorff như module: ít đường ra trước cho dễ dệt chuỗi dài.
    cands.sort((a, b) => {
      const onward = (w: string) =>
        poolEntriesFor(level, w.charAt(w.length - 1)).filter(e => !used.has(e.word)).length;
      return onward(a.word) - onward(b.word);
    });
    for (const c of cands) {
      used.add(c.word);
      if (dfs(c.word.charAt(c.word.length - 1), depth + 1)) return true;
      used.delete(c.word);
    }
    return false;
  };
  return dfs(startWord.charAt(startWord.length - 1), 0);
}

beforeEach(() => {
  __clearDailySeedCacheForTest();
});

afterEach(() => {
  __setGradedPoolForTest(null);
  __clearDailySeedCacheForTest();
});

// ─── Ngày Việt Nam + số thứ tự ngày ─────────────────────────

describe('vnDateKey / dailyDayNumber', () => {
  it('epoch là 2026-10-28 và là ngày 1; ngày sau +1, tháng sau tính đúng', () => {
    expect(DAILY_EPOCH).toBe('2026-10-28');
    expect(dailyDayNumber('2026-10-28')).toBe(1);
    expect(dailyDayNumber('2026-10-29')).toBe(2);
    expect(dailyDayNumber('2026-11-28')).toBe(32);
    expect(dailyDayNumber('2027-10-28')).toBe(366);
  });

  it('quanh mốc nửa đêm Việt Nam: 16:59:59Z vẫn là ngày cũ, 17:00:00Z đã sang ngày mới', () => {
    // VN = UTC+7 → nửa đêm VN là 17:00Z của ngày trước.
    expect(vnDateKey(new Date('2026-10-28T16:59:59.000Z'))).toBe('2026-10-28');
    expect(vnDateKey(new Date('2026-10-28T17:00:00.000Z'))).toBe('2026-10-29');
    expect(vnDateKey(new Date('2026-10-27T17:00:00.000Z'))).toBe('2026-10-28');
    expect(vnDateKey(new Date('2026-10-28T00:00:00.000Z'))).toBe('2026-10-28');
  });
});

// ─── getDailySeed ────────────────────────────────────────────

describe('getDailySeed', () => {
  it('tất định: cùng ngày + cấp cho cùng một từ qua nhiều lần gọi, kể cả sau khi xoá cache', () => {
    __setGradedPoolForTest(buildRichChainPool());
    const first = getDailySeed('A1', '2026-10-28');
    expect(first).not.toBeNull();
    for (let i = 0; i < 3; i++) {
      __clearDailySeedCacheForTest();
      expect(getDailySeed('A1', '2026-10-28')?.word).toBe(first!.word);
    }
    // Không xoá cache cũng cùng kết quả (cache chỉ vì tốc độ).
    expect(getDailySeed('A1', '2026-10-28')?.word).toBe(first!.word);
  });

  it('seed thuộc ứng viên lemma của pool và đường đi ≥ 30 tồn tại THẬT sau seed', () => {
    __setGradedPoolForTest(buildRichChainPool());
    const seed = getDailySeed('A1', '2026-10-28');
    expect(seed).not.toBeNull();
    // Ứng viên: lemma (lemma === word), dài 3–10, thuộc pool cấp phòng.
    expect(seed!.lemma).toBe(seed!.word);
    expect(seed!.word.length).toBeGreaterThanOrEqual(3);
    expect(seed!.word.length).toBeLessThanOrEqual(10);
    const endLetter = seed!.word.charAt(seed!.word.length - 1);
    const inPool = poolEntriesFor('A1', seed!.word.charAt(0)).some(e => e.word === seed!.word);
    expect(inPool).toBe(true);
    expect(endLetter).toBe('a'); // vùng giàu duy nhất của fixture
    // Kiểm chứng đường đi bằng cả DFS của module lẫn DFS độc lập.
    expect(hasChainOfLength('A1', seed!.word, DAILY_MIN_CHAIN)).toBe(true);
    expect(independentHasChain('A1', seed!.word, DAILY_MIN_CHAIN)).toBe(true);
  });

  it('pool không có đường dài: nhánh lui không crash, vẫn trả từ hợp lệ của pool (hoặc null hợp lý)', () => {
    __setGradedPoolForTest(buildShortPool());
    const seed = getDailySeed('A1', '2026-10-28');
    expect(seed).not.toBeNull();
    const inPool = poolEntriesFor('A1', seed!.word.charAt(0)).some(e => e.word === seed!.word);
    expect(inPool).toBe(true);
    // Và kết quả lui vẫn tất định.
    __clearDailySeedCacheForTest();
    expect(getDailySeed('A1', '2026-10-28')?.word).toBe(seed!.word);
  });

  it('pool chưa sẵn sàng → null (caller phát POOL_NOT_READY)', () => {
    __setGradedPoolForTest(null);
    expect(getDailySeed('A1', '2026-10-28')).toBeNull();
    expect(hasChainOfLength('A1', 'aba', 5)).toBe(false);
  });
});
