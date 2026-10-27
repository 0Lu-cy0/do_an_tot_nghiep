/**
 * Pha 0 game theo cấp — builder pool CEFR (gradedPool.buildGradedPool).
 *
 * Khoá các quy tắc của bản thiết kế GAME-CAP-DO-THIET-KE (đã đối chiếu
 * phụ lục bằng số đo độc lập trước khi code):
 * - Pool theo cấp phòng là LUỸ TIẾN (phòng B1 gồm A1+A2+B1).
 * - Cấp hiệu lực STRICT (chốt #4): chuỗi là lemma thì cấp của chính lemma
 *   là thẩm quyền (kể cả khi chuỗi đồng thời là form của lemma cấp khác);
 *   chuỗi chỉ là form thì lấy cấp THẤP NHẤT trong các lemma sinh ra nó.
 * - Từ kết thúc 'x' bị loại khỏi pool chơi được ở mọi cấp (chốt #5) nhưng
 *   vẫn nằm trong chỉ mục hệ thống + được đếm ở removedX.
 * - Test cuối đọc allowlist ĐÓNG GÓI THẬT và khẳng định số lemma theo cấp
 *   khớp phụ lục: A1 1.054 · A2 1.197 · B1 2.097 · B2 2.356 · C1 900.
 */
import { describe, it, expect, afterEach } from 'vitest';
import { readFileSync } from 'fs';
import { join } from 'path';
import {
  buildGradedPool,
  lookupSystemWord,
  countContinuations,
  pickRichSeed,
  __setGradedPoolForTest,
  type CefrLevel,
  type DefinitionInfo,
} from '../../game/gradedPool';

const FIXTURE_ALLOWLIST = new Map<string, CefrLevel>([
  ['apple', 'A1'],
  ['banana', 'A1'],
  ['can', 'A1'],
  ['box', 'A1'],
  ['interesting', 'A1'],
  ['interest', 'B1'],
  ['govern', 'B1'],
  ['able', 'B2'],
  ['zebra', 'B2'],
  ['a', 'A2'], // quá ngắn theo luật game (2–24 ký tự) → không phải lemma hợp lệ
]);

const FIXTURE_DEFS = new Map<string, DefinitionInfo>([
  ['apple', { phonetic: '/ˈæp.əl/', meaningVi: 'quả táo' }],
  ['interesting', { phonetic: null, meaningVi: 'thú vị' }],
  ['interest', { phonetic: '/ˈɪn.trəst/', meaningVi: 'sự quan tâm' }],
]);

const FIXTURE_FORMS: Array<readonly [string, string]> = [
  ['apples', 'apple'],
  ['able', 'can'], // 'able' là form của can(A1) NHƯNG bản thân là lemma B2 → strict B2
  ['interesting', 'interest'], // 'interesting' là form của interest(B1) NHƯNG bản thân là lemma A1 → giữ A1
  ['governs', 'govern'],
  ['governed', 'govern'],
  ['shared', 'govern'], // form của 2 lemma (govern B1, can A1) → lấy cấp thấp nhất: can A1
  ['shared', 'can'],
  ['boxing', 'box'], // form của lemma kết thúc x vẫn chơi được bình thường (chính nó không kết thúc x)
  ['cans', 'can'],
  ['apple', 'banana'], // chuỗi đã là lemma → cách hiểu form bị bỏ qua
  ['ghost', 'notalemma'], // lemma không thuộc allowlist → form bị loại
];

function buildFixture() {
  return buildGradedPool(FIXTURE_ALLOWLIST, FIXTURE_DEFS, FIXTURE_FORMS);
}

afterEach(() => {
  __setGradedPoolForTest(null);
});

describe('buildGradedPool — cấp hiệu lực strict', () => {
  it('lemma là thẩm quyền: form trùng lemma cấp cao tính theo cấp cao, lemma cấp thấp giữ cấp thấp', () => {
    const data = buildFixture();
    expect(data.system.get('able')).toMatchObject({ level: 'B2', lemma: 'able' });
    expect(data.system.get('interesting')).toMatchObject({ level: 'A1', lemma: 'interesting' });
  });

  it('form thuần: theo lemma, cấp = cấp thấp nhất trong các lemma sinh ra nó', () => {
    const data = buildFixture();
    expect(data.system.get('apples')).toMatchObject({ level: 'A1', lemma: 'apple' });
    expect(data.system.get('governs')).toMatchObject({ level: 'B1', lemma: 'govern' });
    expect(data.system.get('shared')).toMatchObject({ level: 'A1', lemma: 'can' });
    expect(data.system.get('boxing')).toMatchObject({ level: 'A1', lemma: 'box' });
  });

  it('form mà lemma không thuộc allowlist bị loại; chuỗi lạ không có trong hệ thống', () => {
    const data = buildFixture();
    expect(data.system.has('ghost')).toBe(false);
    expect(data.system.has('xylophone')).toBe(false);
  });

  it('nghĩa: ưu tiên định nghĩa của chính chuỗi, thiếu thì lấy của lemma; phiên âm chỉ của chính chuỗi', () => {
    const data = buildFixture();
    expect(data.system.get('apple')).toMatchObject({ meaningVi: 'quả táo', phonetic: '/ˈæp.əl/' });
    expect(data.system.get('apples')).toMatchObject({ meaningVi: 'quả táo', phonetic: null });
    expect(data.system.get('interesting')?.meaningVi).toBe('thú vị');
  });
});

describe('buildGradedPool — thống kê luỹ tiến + loại x', () => {
  it('lemmaCounts theo từng cấp (từ quá ngắn bị loại)', () => {
    const data = buildFixture();
    expect(data.lemmaCounts).toEqual({ A1: 5, A2: 0, B1: 2, B2: 2, C1: 0 });
  });

  it('levelStats luỹ tiến: lemma / tổng gồm forms / removedX / playable từng cấp phòng', () => {
    const data = buildFixture();
    expect(data.levelStats).toEqual([
      { level: 'A1', lemmas: 5, totalWithForms: 9, removedX: 1, playable: 8 },
      { level: 'A2', lemmas: 5, totalWithForms: 9, removedX: 1, playable: 8 },
      { level: 'B1', lemmas: 7, totalWithForms: 13, removedX: 1, playable: 12 },
      { level: 'B2', lemmas: 9, totalWithForms: 15, removedX: 1, playable: 14 },
      { level: 'C1', lemmas: 9, totalWithForms: 15, removedX: 1, playable: 14 },
    ]);
  });

  it('pool chơi được không chứa từ kết thúc x ở bất kỳ cấp nào, nhưng hệ thống vẫn biết từ đó', () => {
    const data = buildFixture();
    for (const cap of ['A1', 'A2', 'B1', 'B2', 'C1'] as CefrLevel[]) {
      const bucketB = data.byCap.get(cap)?.get('b') ?? [];
      expect(bucketB.map(e => e.word)).not.toContain('box');
    }
    expect(data.system.get('box')).toMatchObject({ level: 'A1' });
    // 'zebra' (B2) không lọt xuống pool A1
    expect(data.byCap.get('A1')?.get('z') ?? []).toHaveLength(0);
    expect((data.byCap.get('B2')?.get('z') ?? []).map(e => e.word)).toContain('zebra');
  });
});

describe('truy vấn runtime trên pool đã nạp', () => {
  it('countContinuations trừ từ đã dùng; lookupSystemWord tra theo chuỗi', () => {
    const data = buildFixture();
    __setGradedPoolForTest(data);
    // Luật CHỈ DẠNG GỐC (27/10): countContinuations chỉ đếm lemma chơi
    // được — 'a' chỉ còn apple (form 'apples' bị loại khỏi đếm; trước
    // luật mới test này khoá 2). lookupSystemWord vẫn thấy cả form để
    // tầng nộp từ phân biệt NOT_LEMMA.
    expect(countContinuations('A1', 'a', new Set())).toBe(1); // apple (lemma) — apples là form
    expect(countContinuations('A1', 'a', new Set(['apple']))).toBe(0);
    expect(lookupSystemWord('zebra')?.level).toBe('B2');
    expect(lookupSystemWord('apples')).toMatchObject({ lemma: 'apple' });
    expect(lookupSystemWord('nope')).toBeNull();
  });

  it('pickRichSeed ở pool nhỏ: lui về từ có số nối tiếp của chữ kết thúc cao nhất', () => {
    const data = buildFixture();
    __setGradedPoolForTest(data);
    // Luật CHỈ DẠNG GỐC (27/10): hạt giống + đếm nối tiếp chỉ tính lemma.
    // Pool A1 lemma chơi được: apple(e:0) banana(a:1 — chỉ apple bắt đầu
    // bằng 'a' là lemma) can(n:0) interesting(g:0) → cao nhất là banana.
    // (Trước luật mới: apples/cans/shared/boxing cũng được tính.)
    expect(pickRichSeed('A1', new Set())?.word).toBe('banana');
    const seed2 = pickRichSeed('A1', new Set(['banana']));
    expect(['apple', 'can', 'interesting']).toContain(seed2?.word);
    // Cạn pool → null
    const allUsed = new Set(data.byCap.get('A1') ? [...data.system.keys()] : []);
    expect(pickRichSeed('A1', allUsed)).toBeNull();
  });
});

describe('hạt giống vùng giàu (pool lớn)', () => {
  function buildRich() {
    const allow = new Map<string, CefrLevel>();
    // 130 từ bắt đầu bằng 'a' → chữ 'a' là vùng giàu (≥100 nối tiếp)
    for (const c1 of 'abcdefghijklmnopqrstuvwxyz') {
      for (const c2 of 'abcde') allow.set('a' + c1 + c2, 'A1');
    }
    for (const w of ['ba', 'ca', 'da']) allow.set(w, 'A1');
    return buildGradedPool(allow, new Map(), []);
  }

  it('hạt giống luôn kết thúc bằng chữ giàu (a) — chữ duy nhất có ≥100 nối tiếp', () => {
    const data = buildRich();
    __setGradedPoolForTest(data);
    expect(countContinuations('A1', 'a', new Set())).toBe(130);
    for (let i = 0; i < 10; i++) {
      const seed = pickRichSeed('A1', new Set());
      expect(seed?.word.endsWith('a')).toBe(true);
    }
  });
});

describe('buildGradedPool — loại dạng +s sai sau âm xuýt khi dữ liệu có dạng +es đúng', () => {
  // Bằng chứng thật: Kaikki cache của "sandwich" ghi forms plural gồm cả
  // "sandwichs" (tags [plural, rare]); pipeline word-forms không lọc 'rare'
  // nên dạng này nằm trong word_forms và từng chơi được ở cấp A1 của lemma.
  const allow = new Map<string, CefrLevel>([
    ['sandwich', 'A1'],
    ['glass', 'A1'],
    ['stomach', 'A2'],
  ]);
  const forms: Array<readonly [string, string]> = [
    ['sandwichs', 'sandwich'], // sai: lemma tận cùng 'ch' mà chỉ +s…
    ['sandwiches', 'sandwich'], // …trong khi dạng đúng +es có trong dữ liệu
    ['glasss', 'glass'], // lemma tận cùng 's' +s nhưng KHÔNG có 'glasses' trong cặp dữ liệu này → giữ (không đoán luật)
    ['stomachs', 'stomach'], // không có 'stomaches' trong dữ liệu → giữ
  ];
  const data = buildGradedPool(allow, new Map(), forms);

  it('sandwichs bị loại khỏi hệ thống; sandwiches vẫn là form của sandwich ở A1', () => {
    expect(data.system.has('sandwichs')).toBe(false);
    expect(data.system.get('sandwiches')).toMatchObject({ level: 'A1', lemma: 'sandwich' });
  });

  it('dạng +s không có đối chứng +es trong dữ liệu thì không bị loại', () => {
    expect(data.system.get('glasss')).toMatchObject({ lemma: 'glass' });
    expect(data.system.get('stomachs')).toMatchObject({ lemma: 'stomach' });
  });
});

describe('allowlist đóng gói thật (cefr-allowlist.json)', () => {
  it('số lemma hợp lệ theo cấp khớp phụ lục bản thiết kế: 1054/1197/2097/2356/900', () => {
    const raw = readFileSync(join(__dirname, '../../game/data/cefr-allowlist.json'), 'utf8');
    const parsed = JSON.parse(raw) as { words: Record<string, string> };
    const allow = new Map<string, CefrLevel>(
      Object.entries(parsed.words).map(([w, l]): [string, CefrLevel] => [w, l as CefrLevel])
    );
    const data = buildGradedPool(allow, new Map(), []);
    expect(data.lemmaCounts).toEqual({ A1: 1054, A2: 1197, B1: 2097, B2: 2356, C1: 900 });
    // Không truyền forms: tổng luỹ tiến = tổng lemma luỹ tiến
    expect(data.levelStats.map(s => s.totalWithForms)).toEqual([1054, 2251, 4348, 6704, 7604]);
    expect(data.levelStats.map(s => s.lemmas)).toEqual([1054, 2251, 4348, 6704, 7604]);
  });
});
