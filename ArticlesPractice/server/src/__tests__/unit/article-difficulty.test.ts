/**
 * TT-04 — test tầng thuật toán độ khó (thiết kế mục 8.2):
 *
 *  - analyzeContentWords (contentWords.ts): token hoá + lọc (số,
 *    stopword, <2 ký tự) + heuristic tên riêng — ca khoá "John lives
 *    in London. Mary cooks well." → cả ba tên bị loại, đếm riêng.
 *  - buildProfile: suy nhãn phân vị 85 trên từ PHÂN BIỆT rổ CHUẨN;
 *    ca trung thực — 200 từ gợi ý C1 bơm vào KHÔNG được kéo nhãn
 *    lên; suggestedShare/standardCoverage/lowConfidence đúng; toàn
 *    outside → level null; dưới 20 từ chuẩn → null; bài rỗng không
 *    ném lỗi; WPM tính theo TỔNG THỜI LƯỢNG NÓI (ca 120 WPM bắt
 *    lỗi lấy MAX(end_time) ra 80).
 *  - verdictForProfile: ngưỡng gap + rút về 'unknown' khi thiếu
 *    bằng chứng (level null hoặc standardCoverage < 0,40).
 *  - getEffectiveLevel: lai ba tầng — khai báo thắng tuyệt đối; suy
 *    CHỈ đếm từ chuẩn (SQL có chốt cefr_suggested = false; ca "100
 *    từ thuộc toàn gợi ý" được mô phỏng bằng tầng SQL trả 0 dòng
 *    chuẩn → rơi về mặc định, không suy lên C1); biên 20 thuộc/50
 *    gặp không đạt → mặc định A2.
 *  - resolveSurfaces: headword thắng, biến hình theo priority,
 *    ngoài dataset → null, thẻ chỉ gắn cho headword gợi ý.
 *
 * DB qua pool mock định tuyến theo nội dung SQL như toàn suite.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { pool } from '../../db';

vi.mock('../../db', () => ({
  pool: {
    query: vi.fn(),
    connect: vi.fn(),
  },
}));

import { analyzeContentWords } from '../../services/contentWords';
import {
  ALGO_VERSION,
  buildProfile,
  getEffectiveLevel,
  getStoredProfile,
  isLowConfidence,
  resolveSurfaces,
  verdictForProfile,
  type DifficultyProfileData,
  type WordMeta,
} from '../../services/articleDifficulty';

// ─── Tiện ích bịa dữ kiện ─────────────────────────────────────

/** Từ giả toàn chữ thường, duy nhất, không dính lọc nội dung. */
function fakeWord(i: number): string {
  let s = '';
  let n = i;
  do {
    s = String.fromCharCode(97 + (n % 26)) + s;
    n = Math.floor(n / 26) - 1;
  } while (n >= 0);
  return 'wq' + s;
}

type ResolvedMap = Map<string, { headword: string; meta: WordMeta } | null>;

function profileFor(
  groups: Array<{ count: number; level: string | null; suggested?: boolean }>,
  outsideCount = 0
): DifficultyProfileData {
  const words: string[] = [];
  const map: ResolvedMap = new Map();
  let idx = 0;
  for (const g of groups) {
    for (let k = 0; k < g.count; k += 1) {
      const w = fakeWord(idx);
      idx += 1;
      words.push(w);
      map.set(w, {
        headword: w,
        meta: { cefrLevel: g.level, cefrSuggested: !!g.suggested, tagged: false },
      });
    }
  }
  for (let k = 0; k < outsideCount; k += 1) {
    const w = fakeWord(idx);
    idx += 1;
    words.push(w);
    map.set(w, null);
  }
  return buildProfile([{ text: words.join(' '), startTime: 0, endTime: 60 }], map);
}

// ─── analyzeContentWords ──────────────────────────────────────

describe('analyzeContentWords', () => {
  it('ca khoá tên riêng: "John lives in London. Mary cooks well." → John/London/Mary bị loại, đếm riêng 3', () => {
    const a = analyzeContentWords(['John lives in London. Mary cooks well.']);
    expect(a.totalTokens).toBe(7);
    expect(a.properNounCount).toBe(3);
    expect(a.surfaces.map((s) => s.surface).sort()).toEqual(['cooks', 'lives', 'well']);
  });

  it('loại token chứa số, từ chức năng và token < 2 ký tự khỏi tập nội dung; totalTokens vẫn đếm tất cả', () => {
    const a = analyzeContentWords(['I bought 3 cats in 2024 ok go']);
    expect(a.totalTokens).toBe(8);
    expect(a.surfaces.map((s) => s.surface).sort()).toEqual(['bought', 'cats', 'go', 'ok']);
  });

  it('từ viết tắt mang ứng viên thường hoá của normalizeLookupToken (don\'t → do)', () => {
    // Viết thường giữa câu: dạng viết hoa đầu câu ("Don't") rơi vào
    // diện loại tên riêng như ca khoá ở test trên — đúng hành vi
    // chấp nhận của 8.2, không phải lỗi.
    const a = analyzeContentWords(["we don't stop believing"]);
    const dont = a.surfaces.find((s) => s.surface === "don't");
    expect(dont).toBeDefined();
    expect(dont!.candidates).toContain('do');
  });

  it('đếm occurrences theo surface phân biệt', () => {
    const a = analyzeContentWords(['cats cats dogs', 'cats']);
    const cats = a.surfaces.find((s) => s.surface === 'cats');
    expect(cats?.occurrences).toBe(3);
    expect(a.surfaces).toHaveLength(2);
  });
});

// ─── buildProfile ─────────────────────────────────────────────

describe('buildProfile — suy nhãn phân vị trên rổ chuẩn', () => {
  it('phân bố chuẩn 100 từ (70 ≤ B1, 15 B2, 15 C1) → nhãn B2 tại biên tích luỹ 0,85', () => {
    const p = profileFor([
      { count: 30, level: 'A1' },
      { count: 20, level: 'A2' },
      { count: 20, level: 'B1' },
      { count: 15, level: 'B2' },
      { count: 15, level: 'C1' },
    ]);
    expect(p.standardDistinct).toBe(100);
    expect(p.distribution).toEqual({ A1: 30, A2: 20, B1: 20, B2: 15, C1: 15 });
    expect(p.level).toBe('B2');
    expect(p.standardCoverage).toBe(1);
    expect(p.outsideRate).toBe(0);
    expect(p.suggestedShare).toBe(0);
    expect(isLowConfidence(p)).toBe(false);
  });

  it('CA TRUNG THỰC: cộng 200 từ GỢI Ý C1 → nhãn VẪN B2, suggestedShare/standardCoverage phơi bày phần gợi ý', () => {
    const p = profileFor([
      { count: 30, level: 'A1' },
      { count: 20, level: 'A2' },
      { count: 20, level: 'B1' },
      { count: 15, level: 'B2' },
      { count: 15, level: 'C1' },
      { count: 200, level: 'C1', suggested: true },
    ]);
    expect(p.level).toBe('B2');
    expect(p.standardDistinct).toBe(100);
    expect(p.distinctContent).toBe(300);
    expect(p.suggestedShare).toBeCloseTo(200 / 300, 10);
    expect(p.standardCoverage).toBeCloseTo(100 / 300, 10);
    // Độ phủ chuẩn 1/3 < 0,40 → nhãn là ước lượng và phán quyết rút về unknown.
    expect(isLowConfidence(p)).toBe(true);
    expect(verdictForProfile(p, 'A2')).toBe('unknown');
  });

  it('toàn từ ngoài dataset → level null, outsideRate = 1', () => {
    const p = profileFor([], 40);
    expect(p.level).toBeNull();
    expect(p.outsideRate).toBe(1);
    expect(p.standardCoverage).toBe(0);
    expect(p.standardDistinct).toBe(0);
  });

  it('chỉ 15 từ chuẩn → level null (dưới tối thiểu 20), không kết luận vội', () => {
    const p = profileFor([{ count: 15, level: 'A1' }]);
    expect(p.standardDistinct).toBe(15);
    expect(p.level).toBeNull();
  });

  it('bài không có segment → mọi trường suy ra null/0, không ném lỗi', () => {
    const p = buildProfile([], new Map());
    expect(p.level).toBeNull();
    expect(p.speechWpm).toBeNull();
    expect(p.outsideRate).toBeNull();
    expect(p.suggestedShare).toBeNull();
    expect(p.standardCoverage).toBeNull();
    expect(p.distinctContent).toBe(0);
    expect(p.totalTokens).toBe(0);
  });

  it('từ có trong từ điển nhưng CHƯA có cấp (cefr_level null, không gợi ý) không bỏ phiếu cấp', () => {
    const p = profileFor([
      { count: 25, level: 'A1' },
      { count: 25, level: null },
    ]);
    expect(p.standardDistinct).toBe(25);
    expect(p.level).toBe('A1');
    expect(p.standardCoverage).toBeCloseTo(0.5, 10);
  });

  it('WPM: [0–10s, 20 từ] + [20–30s, 20 từ] → 120 từ/phút (tổng thời lượng nói, không phải MAX(end)=30s)', () => {
    const seg = (start: number, end: number) => ({
      text: Array(20).fill('word').join(' '),
      startTime: start,
      endTime: end,
    });
    const p = buildProfile([seg(0, 10), seg(20, 30)], new Map());
    expect(p.totalTokens).toBe(40);
    expect(p.speechWpm).toBe(120);
  });

  it('WPM: không có timestamp dùng được → null', () => {
    const p = buildProfile([{ text: 'hello world again', startTime: 0, endTime: 0 }], new Map());
    expect(p.speechWpm).toBeNull();
  });
});

// ─── verdictForProfile ────────────────────────────────────────

describe('verdictForProfile', () => {
  const base: DifficultyProfileData = {
    level: 'B1',
    distribution: { B1: 30 },
    standardDistinct: 30,
    distinctContent: 33,
    totalTokens: 100,
    speechWpm: 130,
    outsideRate: 0.05,
    suggestedShare: 0.04,
    standardCoverage: 0.91,
    properNounCount: 0,
    taggedSuggestedCount: 0,
  };

  it('gap ≤ 0 → fit; gap = 1 → slightly_hard; gap ≥ 2 → too_hard', () => {
    expect(verdictForProfile(base, 'B1')).toBe('fit');
    expect(verdictForProfile(base, 'C1')).toBe('fit');
    expect(verdictForProfile(base, 'A2')).toBe('slightly_hard');
    expect(verdictForProfile(base, 'A1')).toBe('too_hard');
  });

  it('level null hoặc độ phủ chuẩn < 0,40 → unknown dù gap nhỏ', () => {
    expect(verdictForProfile({ ...base, level: null }, 'A1')).toBe('unknown');
    expect(verdictForProfile({ ...base, standardCoverage: 0.39 }, 'C1')).toBe('unknown');
  });
});

// ─── getEffectiveLevel (pool mock) ────────────────────────────

interface LevelFakeState {
  declared: string | null | undefined; // undefined = chưa có dòng settings
  countRows: Array<{ level: string; seen: number; mastered: number }>;
  calls: string[];
}

function installLevelFake(state: LevelFakeState) {
  vi.mocked(pool.query).mockReset();
  vi.mocked(pool.query).mockImplementation((async (sqlRaw: string) => {
    const sql = String(sqlRaw).replace(/\s+/g, ' ').trim();
    state.calls.push(sql);
    if (/SELECT current_level FROM vocab_study_settings/i.test(sql)) {
      return { rows: state.declared === undefined ? [] : [{ current_level: state.declared }] };
    }
    if (/GROUP BY wd\.cefr_level/i.test(sql)) {
      return { rows: state.countRows };
    }
    throw new Error(`SQL không ngờ trong DB giả: ${sql}`);
  }) as any);
}

describe('getEffectiveLevel — lai ba tầng', () => {
  let state: LevelFakeState;
  beforeEach(() => {
    state = { declared: undefined, countRows: [], calls: [] };
    installLevelFake(state);
  });

  it('khai báo thắng tuyệt đối — không cần đọc tiến độ', async () => {
    state.declared = 'B1';
    state.countRows = [{ level: 'C1', seen: 80, mastered: 40 }];
    await expect(getEffectiveLevel('prof-x')).resolves.toEqual({ level: 'B1', source: 'declared' });
    expect(state.calls.some((c) => /GROUP BY/.test(c))).toBe(false);
  });

  it('suy: cấp cao nhất đạt ngưỡng thuộc 20 hoặc gặp 50 (chỉ hàng chuẩn được tầng SQL trả về)', async () => {
    state.declared = null;
    state.countRows = [
      { level: 'B1', seen: 60, mastered: 25 },
      { level: 'C1', seen: 10, mastered: 5 },
    ];
    await expect(getEffectiveLevel('prof-x')).resolves.toEqual({ level: 'B1', source: 'derived' });
    const countsSql = state.calls.find((c) => /GROUP BY/.test(c))!;
    expect(countsSql).toContain('cefr_suggested = false');
    expect(countsSql).toContain('cefr_level IS NOT NULL');
  });

  it('suy theo đường "đã gặp" ≥ 50 dù chưa thuộc từ nào ở cấp đó', async () => {
    state.declared = null;
    state.countRows = [{ level: 'C1', seen: 55, mastered: 0 }];
    await expect(getEffectiveLevel('prof-x')).resolves.toEqual({ level: 'C1', source: 'derived' });
  });

  it('ca trung thực tầng suy: 100 từ "thuộc C1" toàn GỢI Ý → tầng SQL lọc hết → mặc định A2, không suy lên C1', async () => {
    state.declared = null;
    state.countRows = []; // SQL chỉ đếm cefr_suggested=false → gợi ý không lọt hàng nào
    await expect(getEffectiveLevel('prof-x')).resolves.toEqual({ level: 'A2', source: 'default' });
  });

  it('biên ngưỡng: 19 thuộc / 49 gặp ở B2 → chưa đạt → mặc định A2', async () => {
    state.declared = null;
    state.countRows = [{ level: 'B2', seen: 49, mastered: 19 }];
    await expect(getEffectiveLevel('prof-x')).resolves.toEqual({ level: 'A2', source: 'default' });
  });

  it('trắng dữ kiện (chưa có dòng settings, chưa học từ nào) → A2/default', async () => {
    await expect(getEffectiveLevel('prof-x')).resolves.toEqual({ level: 'A2', source: 'default' });
  });
});

// ─── resolveSurfaces (pool mock) ──────────────────────────────

describe('resolveSurfaces', () => {
  beforeEach(() => {
    vi.mocked(pool.query).mockReset();
    vi.mocked(pool.query).mockImplementation((async (sqlRaw: string, params: any[] = []) => {
      const sql = String(sqlRaw).replace(/\s+/g, ' ').trim();
      const wanted = (params[0] as string[]) ?? [];
      if (/FROM word_definitions/i.test(sql)) {
        const defs: Record<string, { cefr_level: string | null; cefr_suggested: boolean }> = {
          walk: { cefr_level: 'B1', cefr_suggested: false },
          quixotic: { cefr_level: 'C1', cefr_suggested: true },
          murmur: { cefr_level: 'C1', cefr_suggested: true },
        };
        return {
          rows: wanted
            .filter((w) => defs[w])
            .map((w) => ({ word: w, cefr_level: defs[w].cefr_level, cefr_suggested: defs[w].cefr_suggested })),
        };
      }
      if (/FROM word_forms/i.test(sql)) {
        const forms: Record<string, string[]> = { walked: ['walk'] };
        const rows: Array<{ form: string; lemma: string }> = [];
        for (const f of wanted) for (const lemma of forms[f] ?? []) rows.push({ form: f, lemma });
        return { rows };
      }
      if (/FROM word_tags/i.test(sql)) {
        return { rows: wanted.filter((w) => w === 'quixotic').map((w) => ({ word: w })) };
      }
      throw new Error(`SQL không ngờ trong DB giả: ${sql}`);
    }) as any);
  });

  it('headword thắng thẳng; biến hình qua word_forms khi trượt; ngoài dataset → null', async () => {
    const resolved = await resolveSurfaces([
      { surface: 'walk', candidates: ['walk'], occurrences: 1 },
      { surface: 'walked', candidates: ['walked'], occurrences: 2 },
      { surface: 'wqzzqq', candidates: ['wqzzqq'], occurrences: 1 },
    ]);
    expect(resolved.get('walk')?.headword).toBe('walk');
    expect(resolved.get('walked')?.headword).toBe('walk');
    expect(resolved.get('walked')?.meta.cefrLevel).toBe('B1');
    expect(resolved.get('wqzzqq')).toBeNull();
  });

  it('thẻ chỉ gắn cho headword GỢI Ý có thẻ đã kiểm chứng (taggedSuggested)', async () => {
    const resolved = await resolveSurfaces([
      { surface: 'quixotic', candidates: ['quixotic'], occurrences: 1 },
      { surface: 'murmur', candidates: ['murmur'], occurrences: 1 },
    ]);
    expect(resolved.get('quixotic')?.meta).toMatchObject({ cefrSuggested: true, tagged: true });
    expect(resolved.get('murmur')?.meta).toMatchObject({ cefrSuggested: true, tagged: false });
  });
});

describe('ALGO_VERSION — CEFR GĐ2 (gán lại cấp + rổ chuẩn đổi thành viên)', () => {
  it('version hiện hành là 3 (tăng khi GĐ2 gán lại cấp cho 2.185 từ)', () => {
    expect(ALGO_VERSION).toBe(3);
  });

  it('hồ sơ lưu ở version 2 bị coi là cũ → getStoredProfile trả null để tính lại lười', async () => {
    vi.mocked(pool.query).mockReset();
    vi.mocked(pool.query).mockResolvedValue({
      rows: [{ algo_version: 2 }],
    } as never);
    await expect(getStoredProfile('article-x')).resolves.toBeNull();
  });
});
