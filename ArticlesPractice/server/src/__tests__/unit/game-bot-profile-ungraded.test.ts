/**
 * Đợt áp khuyến nghị (mục 4) — chọn từ ván THƯỜNG (botSelectWord) theo
 * hồ sơ bot, với kho từ GIẢ LẬP qua vi.mock của module words để điểm
 * nối tiếp tất định:
 *   Ứng viên bắt đầu 'a' (kho phổ thông): ab (chữ kết thúc b — 10 nối
 *   tiếp chưa dùng trong kho đầy đủ), aq (q — 5), am (m — 2), az (z — 0).
 *   'abs' cũng nằm trong kho phổ thông nhưng là FORM THUẦN của 'ab'
 *   (theo pool theo cấp tiêm vào) → bị lọc lemma-only ở mọi hồ sơ.
 * - opener → nhóm 25% điểm cao nhất = {ab}; hunter → nhóm 25% điểm
 *   thấp nhất = {az} (0 nối tiếp vẫn được phép như thiết kế chốt).
 * - balanced / không truyền hồ sơ → hành vi cũ: ngẫu nhiên trên cùng
 *   tập ứng viên (sau lọc lemma/độ dài/đã dùng).
 * - Đường fallback (phổ thông rỗng → toàn kho) cũng chấm điểm theo hồ sơ.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

const fakeWords = vi.hoisted(() => {
  const commonByLetter: Record<string, string[]> = {
    a: ['ab', 'az', 'aq', 'am', 'abs'],
    c: [],
  };
  const fullByLetter: Record<string, string[]> = {
    a: ['ab', 'az', 'aq', 'am', 'abs'],
    b: ['ba', 'bb', 'bc', 'bd', 'be', 'bf', 'bg', 'bh', 'bi', 'bj'],
    z: [],
    q: ['qa', 'qb', 'qc', 'qd', 'qe'],
    m: ['ma', 'mb'],
    c: ['cb', 'cz'],
  };
  return { commonByLetter, fullByLetter };
});

vi.mock('../../game/words', () => ({
  findWordsStartingWith: (letter: string, useCommon: boolean = false) => {
    const map = useCommon ? fakeWords.commonByLetter : fakeWords.fullByLetter;
    return [...(map[letter.toLowerCase()] ?? [])];
  },
  isValidWord: () => true,
  getFullWordSet: () => new Set(Object.values(fakeWords.fullByLetter).flat()),
  getCommonWordSet: () => new Set(Object.values(fakeWords.commonByLetter).flat()),
  preloadWords: () => {},
}));

import { botSelectWord } from '../../game/bot';
import {
  buildGradedPool,
  __setGradedPoolForTest,
  type CefrLevel,
} from '../../game/gradedPool';

beforeEach(() => {
  // 'abs' là form thuần của 'ab' → lookupSystemWord('abs').lemma === 'ab'
  __setGradedPoolForTest(buildGradedPool(
    new Map<string, CefrLevel>([['ab', 'A1']]),
    new Map(),
    [['abs', 'ab']]
  ));
});

afterEach(() => {
  __setGradedPoolForTest(null);
});

describe('botSelectWord theo hồ sơ (ván thường, kho giả lập)', () => {
  it('opener: luôn chọn ab — từ để lại chữ có nhiều nối tiếp nhất (nhóm 25% cao nhất)', () => {
    for (let i = 0; i < 20; i++) {
      expect(botSelectWord('a', new Set(), 'opener')).toBe('ab');
    }
  });

  it('hunter: luôn chọn az — 0 nối tiếp vẫn được phép (nhóm 25% thấp nhất)', () => {
    for (let i = 0; i < 20; i++) {
      expect(botSelectWord('a', new Set(), 'hunter')).toBe('az');
    }
  });

  it('balanced / không truyền hồ sơ: hành vi cũ — ngẫu nhiên trong tập ứng viên hợp lệ, không bao giờ ra form thuần', () => {
    for (let i = 0; i < 30; i++) {
      expect(['ab', 'az', 'aq', 'am']).toContain(botSelectWord('a', new Set()));
      expect(['ab', 'az', 'aq', 'am']).toContain(botSelectWord('a', new Set(), 'balanced'));
      expect(['ab', 'az', 'aq', 'am']).toContain(botSelectWord('a', new Set(), 'opener'));
    }
  });

  it('tôn trọng usedWords ở mọi hồ sơ: dùng hết ứng viên → null', () => {
    const used = new Set(['ab', 'az', 'aq', 'am']);
    expect(botSelectWord('a', used, 'opener')).toBeNull();
    expect(botSelectWord('a', used, 'hunter')).toBeNull();
    expect(botSelectWord('a', new Set(['ab']), 'opener')).not.toBe('ab');
  });

  it('fallback toàn kho (phổ thông rỗng) cũng chấm điểm theo hồ sơ', () => {
    // 'c': phổ thông rỗng; toàn kho có cb (kết thúc b — 10 nối tiếp) và cz (z — 0).
    for (let i = 0; i < 10; i++) {
      expect(botSelectWord('c', new Set(), 'opener')).toBe('cb');
      expect(botSelectWord('c', new Set(), 'hunter')).toBe('cz');
    }
  });

  it('điểm nối tiếp tính trên từ CHƯA DÙNG: dùng hết nhóm b thì ab mất ngôi opener', () => {
    // Dùng hết 10 từ bắt đầu 'b' → điểm của 'ab' còn 0; 'aq' (5) thành cao nhất.
    const used = new Set(fakeWords.fullByLetter.b);
    for (let i = 0; i < 10; i++) {
      expect(botSelectWord('a', used, 'opener')).toBe('aq');
    }
  });
});
