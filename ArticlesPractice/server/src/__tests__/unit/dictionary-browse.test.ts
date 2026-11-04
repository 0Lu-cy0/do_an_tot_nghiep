/**
 * Duyệt từ điển theo cấp/thẻ (DICTIONARY-BROWSE-DESIGN mục 3 + 7,
 * 2026-10-28) — service browseDictionaryWords + hàm thuần
 * normalizeBrowseParams trong routes/wordchain/dictionary.ts.
 *
 * Harness DB giả định tuyến theo nội dung SQL (như vocab-tags.test.ts):
 * - truy vấn trang: chứa jsonb_array_elements (trích meaning_vi)
 * - total: COUNT(*) trên word_definitions, không GROUP BY cefr_level
 * - facet: GROUP BY wd.cefr_level
 * - danh mục thẻ: FROM word_tags ... GROUP BY tag (getWordTagsWithCounts)
 * SQL lạ → throw, để test bắt được truy vấn ngoài hợp đồng.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  normalizeBrowseParams,
  browseDictionaryWords,
  escapeLikePattern,
  resetDictionaryCaches,
} from '../../routes/wordchain/dictionary';
import { pool } from '../../db';

vi.mock('../../db', () => {
  return {
    pool: {
      query: vi.fn(),
    },
  };
});

interface FakeBrowseState {
  itemRows: any[];
  total: number;
  facetRows: Array<{ cefr_level: string; n: number }>;
  tagCounts: Array<{ tag: string; n: number }>;
}

let state: FakeBrowseState;

function fakeQuery(sqlRaw: string, _params: any[] = []): Promise<{ rows: any[] }> {
  const sql = String(sqlRaw);
  // Danh mục thẻ phải xét trước EXISTS của trang (cũng chứa word_tags).
  if (sql.includes('FROM word_tags') && sql.includes('GROUP BY tag')) {
    return Promise.resolve({ rows: state.tagCounts });
  }
  if (sql.includes('GROUP BY wd.cefr_level')) {
    return Promise.resolve({ rows: state.facetRows });
  }
  if (sql.includes('jsonb_array_elements')) {
    return Promise.resolve({ rows: state.itemRows });
  }
  if (sql.includes('SELECT COUNT(*)') && sql.includes('FROM word_definitions')) {
    return Promise.resolve({ rows: [{ n: state.total }] });
  }
  throw new Error(`SQL không ngờ trong DB giả: ${sql}`);
}

function calls(): Array<{ sql: string; params: any[] }> {
  return (pool.query as any).mock.calls.map((c: any[]) => ({
    sql: String(c[0]),
    params: c[1] ?? [],
  }));
}
const itemCall = () => calls().find((c) => c.sql.includes('jsonb_array_elements'))!;
const totalCall = () =>
  calls().find((c) => c.sql.includes('SELECT COUNT(*)') && c.sql.includes('FROM word_definitions'))!;
const facetCall = () => calls().find((c) => c.sql.includes('GROUP BY wd.cefr_level'))!;

beforeEach(() => {
  state = {
    itemRows: [],
    total: 0,
    facetRows: [],
    tagCounts: [],
  };
  vi.clearAllMocks();
  resetDictionaryCaches();
  (pool.query as any).mockImplementation(fakeQuery);
});

describe('normalizeBrowseParams — validate + chuẩn hoá thuần', () => {
  it('mặc định: không lọc, limit 20, hai cờ tắt', () => {
    const r = normalizeBrowseParams({});
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.params).toEqual({
      level: null,
      tag: null,
      q: null,
      hasAudio: false,
      includeEstimated: false,
      limit: 20,
      cursor: null,
    });
  });

  it('level sai → không ok (route ánh xạ 422 VALIDATION_ERROR)', () => {
    for (const bad of ['D1', 'a1', 'A0', 'BEGINNER', 42]) {
      const r = normalizeBrowseParams({ level: bad });
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.error).toContain('level');
    }
  });

  it('level đúng A1..C2 → giữ nguyên', () => {
    for (const level of ['A1', 'A2', 'B1', 'B2', 'C1', 'C2']) {
      const r = normalizeBrowseParams({ level });
      expect(r.ok).toBe(true);
      if (r.ok) expect(r.params.level).toBe(level);
    }
  });

  it('tag ngoài danh mục 31 thẻ → không ok; tag ngsl-*/nawl và topic:* → ok', () => {
    expect(normalizeBrowseParams({ tag: 'toeic' }).ok).toBe(false);
    expect(normalizeBrowseParams({ tag: 'ngsl-6' }).ok).toBe(false);
    expect(normalizeBrowseParams({ tag: 'topic:unknown' }).ok).toBe(false);
    for (const tag of ['ngsl', 'ngsl-1', 'ngsl-5', 'nawl', 'ielts', 'topic:animals', 'topic:science']) {
      const r = normalizeBrowseParams({ tag });
      expect(r.ok).toBe(true);
      if (r.ok) expect(r.params.tag).toBe(tag);
    }
  });

  it('limit kẹp 1..50, không phải số → mặc định 20', () => {
    const limitOf = (limit: unknown) => {
      const r = normalizeBrowseParams({ limit });
      return r.ok ? r.params.limit : null;
    };
    expect(limitOf(undefined)).toBe(20);
    expect(limitOf('0')).toBe(1);
    expect(limitOf('-5')).toBe(1);
    expect(limitOf('999')).toBe(50);
    expect(limitOf('50')).toBe(50);
    expect(limitOf('7')).toBe(7);
    expect(limitOf('abc')).toBe(20);
  });

  it("hasAudio/includeEstimated chỉ bật khi đúng '1'", () => {
    const flags = (raw: Record<string, unknown>) => {
      const r = normalizeBrowseParams(raw);
      return r.ok ? [r.params.hasAudio, r.params.includeEstimated] : null;
    };
    expect(flags({ hasAudio: '1', includeEstimated: '1' })).toEqual([true, true]);
    expect(flags({ hasAudio: 'true', includeEstimated: 'yes' })).toEqual([false, false]);
    expect(flags({ hasAudio: '0', includeEstimated: '0' })).toEqual([false, false]);
    expect(flags({})).toEqual([false, false]);
  });

  it('q chuẩn hoá như normalizeSearchPrefix; không hợp lệ → bỏ qua lọc, không lỗi', () => {
    const qOf = (q: unknown) => {
      const r = normalizeBrowseParams({ q });
      return r.ok ? r.params.q : 'ERR';
    };
    expect(qOf('  Res ')).toBe('res');
    expect(qOf('123')).toBeNull();
    expect(qOf('%_')).toBeNull();
    expect(qOf('')).toBeNull();
    expect(qOf(undefined)).toBeNull();
  });

  it('cursor cắt trắng + hạ chữ thường; rỗng → null', () => {
    const cursorOf = (cursor: unknown) => {
      const r = normalizeBrowseParams({ cursor });
      return r.ok ? r.params.cursor : 'ERR';
    };
    expect(cursorOf('  Apply ')).toBe('apply');
    expect(cursorOf('')).toBeNull();
    expect(cursorOf('   ')).toBeNull();
    expect(cursorOf(42)).toBeNull();
  });
});

describe('browseDictionaryWords — validate ở tầng service', () => {
  it('level/tag sai → ném lỗi statusCode 422 + code VALIDATION_ERROR, không chạm DB', async () => {
    await expect(browseDictionaryWords({ level: 'D1' })).rejects.toMatchObject({
      statusCode: 422,
      code: 'VALIDATION_ERROR',
    });
    await expect(browseDictionaryWords({ tag: 'toeic' })).rejects.toMatchObject({
      statusCode: 422,
      code: 'VALIDATION_ERROR',
    });
    expect(pool.query).not.toHaveBeenCalled();
  });

  it('lỗi DB → ném nguyên để route trả 500 BROWSE_FAILED', async () => {
    (pool.query as any).mockRejectedValueOnce(new Error('connection terminated'));
    await expect(browseDictionaryWords({})).rejects.toThrow('connection terminated');
  });
});

describe('browseDictionaryWords — dựng điều kiện lọc', () => {
  it('mặc định chỉ rổ chuẩn: mọi truy vấn đều có cefr_suggested = false', async () => {
    await browseDictionaryWords({});
    expect(calls().length).toBeGreaterThanOrEqual(3);
    for (const c of [itemCall(), totalCall(), facetCall()]) {
      expect(c.sql).toContain('wd.cefr_suggested = false');
    }
  });

  it('includeEstimated=1 → bỏ hẳn điều kiện rổ chuẩn ở mọi truy vấn', async () => {
    await browseDictionaryWords({ includeEstimated: '1' });
    for (const c of [itemCall(), totalCall(), facetCall()]) {
      expect(c.sql).not.toContain('cefr_suggested = false');
    }
  });

  it('level đúng cấp + tag EXISTS + audio + cursor keyset trong truy vấn trang', async () => {
    await browseDictionaryWords({
      level: 'B1',
      tag: 'ngsl-2',
      hasAudio: '1',
      cursor: 'apply',
      limit: '10',
    });
    const c = itemCall();
    expect(c.sql).toContain('wd.cefr_level = $');
    expect(c.sql).toContain(
      'EXISTS (SELECT 1 FROM word_tags wt WHERE wt.word = wd.word AND wt.tag = $',
    );
    expect(c.sql).toContain("wd.audio_url IS NOT NULL AND wd.audio_url <> ''");
    expect(c.sql).toContain('wd.word > $');
    expect(c.sql).toContain('ORDER BY wd.word ASC');
    expect(c.params).toContain('B1');
    expect(c.params).toContain('ngsl-2');
    expect(c.params).toContain('apply');
    // Kết hợp level + tag: thẻ quyết định tập → KHÔNG rổ chuẩn chồng,
    // kể cả trong truy vấn trang (vá 2026-10-28).
    expect(c.sql).not.toContain('wd.cefr_suggested = false');
    // LIMIT truyền limit+1 để biết còn trang sau.
    expect(c.params[c.params.length - 1]).toBe(11);
  });

  it("tiền tố: LIKE với ESCAPE '\\' và tham số đã thoát + '%'", async () => {
    await browseDictionaryWords({ q: 'res' });
    const c = itemCall();
    expect(c.sql).toContain("ESCAPE '\\'");
    expect(c.params).toContain('res%');
    // Helper thoát ký tự LIKE mà browse dùng cho tiền tố:
    expect(escapeLikePattern('a%b_c\\d')).toBe('a\\%b\\_c\\\\d');
  });

  it('tiền tố chứa ký tự đặc biệt LIKE (%_) không hợp lệ → bỏ qua lọc, không có LIKE', async () => {
    await browseDictionaryWords({ q: '%_' });
    expect(itemCall().sql).not.toContain('LIKE');
    expect(totalCall().sql).not.toContain('LIKE');
  });

  it('facet KHÔNG áp level của chính nó nhưng total thì áp đủ', async () => {
    state.total = 2372;
    state.facetRows = [
      { cefr_level: 'A1', n: 1112 },
      { cefr_level: 'B1', n: 2372 },
    ];
    const out = await browseDictionaryWords({ level: 'B1', tag: 'ngsl' });

    const facet = facetCall();
    expect(facet.sql).not.toMatch(/wd\.cefr_level = \$\d+/);
    expect(facet.params).not.toContain('B1');
    expect(facet.params).toContain('ngsl');
    expect(facet.sql).toContain('wd.cefr_level IS NOT NULL');

    const total = totalCall();
    expect(total.sql).toMatch(/wd\.cefr_level = \$\d+/);
    expect(total.params).toContain('B1');
    expect(total.params).toContain('ngsl');

    // Facet luôn đủ 6 cấp A1..C2, cấp không có dòng đếm = 0.
    expect(out.facets.levels).toEqual([
      { level: 'A1', count: 1112 },
      { level: 'A2', count: 0 },
      { level: 'B1', count: 2372 },
      { level: 'B2', count: 0 },
      { level: 'C1', count: 0 },
      { level: 'C2', count: 0 },
    ]);
    expect(out.total).toBe(2372);
  });

  it('duyệt theo THẺ: thẻ quyết định tập — không áp rổ chuẩn ở cả 3 truy vấn dù includeEstimated tắt', async () => {
    await browseDictionaryWords({ tag: 'ngsl-1' });
    for (const c of [itemCall(), totalCall(), facetCall()]) {
      expect(c.sql).not.toContain('wd.cefr_suggested = false');
      expect(c.params).toContain('ngsl-1');
    }
    expect(itemCall().sql).toContain(
      'EXISTS (SELECT 1 FROM word_tags wt WHERE wt.word = wd.word AND wt.tag = $',
    );
  });

  it('thẻ + includeEstimated=1: vẫn không rổ chuẩn (thẻ quyết định tập ở cả hai trạng thái công tắc)', async () => {
    await browseDictionaryWords({ tag: 'nawl', includeEstimated: '1' });
    for (const c of [itemCall(), totalCall(), facetCall()]) {
      expect(c.sql).not.toContain('wd.cefr_suggested = false');
      expect(c.params).toContain('nawl');
    }
  });

  it('level + tag: cấp lọc trong tập thẻ (item/total có level, facet không), không rổ chuẩn ở truy vấn nào', async () => {
    await browseDictionaryWords({ level: 'A2', tag: 'ngsl-1' });

    expect(itemCall().sql).toMatch(/wd\.cefr_level = \$\d+/);
    expect(itemCall().params).toContain('A2');
    expect(totalCall().sql).toMatch(/wd\.cefr_level = \$\d+/);
    expect(totalCall().params).toContain('A2');

    const facet = facetCall();
    expect(facet.sql).not.toMatch(/wd\.cefr_level = \$\d+/);
    expect(facet.params).not.toContain('A2');
    expect(facet.params).toContain('ngsl-1');

    for (const c of [itemCall(), totalCall(), facetCall()]) {
      expect(c.sql).not.toContain('wd.cefr_suggested = false');
    }
  });

  it('duyệt theo thẻ: tổng facet cấp khớp số thành viên thẻ (= total)', async () => {
    // Mô phỏng ngsl-1 trên production sau vá: 560 thành viên, gồm cả
    // 3 từ cấp ước lượng trước đây bị rổ chuẩn giấu (557 + 3).
    state.total = 560;
    state.facetRows = [
      { cefr_level: 'A1', n: 374 },
      { cefr_level: 'A2', n: 145 },
      { cefr_level: 'B1', n: 34 },
      { cefr_level: 'B2', n: 4 },
      { cefr_level: 'C1', n: 3 },
    ];
    const out = await browseDictionaryWords({ tag: 'ngsl-1' });
    expect(out.total).toBe(560);
    const facetSum = out.facets.levels.reduce((sum, f) => sum + f.count, 0);
    expect(facetSum).toBe(560);
    expect(facetSum).toBe(out.total);
  });

  it('duyệt theo CẤP (không thẻ): rổ chuẩn vẫn áp nguyên vẹn ở cả 3 truy vấn', async () => {
    await browseDictionaryWords({ level: 'A2' });
    for (const c of [itemCall(), totalCall(), facetCall()]) {
      expect(c.sql).toContain('wd.cefr_suggested = false');
    }
  });

  it('facet/total được cache: lần gọi thứ hai cùng bộ lọc không phát lại hai truy vấn đếm', async () => {
    await browseDictionaryWords({ level: 'A2' });
    const afterFirst = calls().length;
    await browseDictionaryWords({ level: 'A2' });
    const second = calls().slice(afterFirst);
    // Trang + danh mục thẻ vẫn truy vấn; total/facet lấy từ cache.
    expect(second.some((c) => c.sql.includes('SELECT COUNT(*)'))).toBe(false);
    expect(second.some((c) => c.sql.includes('GROUP BY wd.cefr_level'))).toBe(false);
    expect(second.some((c) => c.sql.includes('jsonb_array_elements'))).toBe(true);
  });
});

describe('browseDictionaryWords — ánh xạ response', () => {
  it('map dòng DB → item camelCase, meaningVi lấy từ cột meaning_vi, đủ trang → nextCursor null', async () => {
    state.itemRows = [
      {
        word: 'apple', phonetic: '/ˈæp.əl/', audio_url: 'https://audio/apple.mp3',
        meaning_vi: 'quả táo', cefr_level: 'A1', cefr_suggested: false, level_inherited: false,
      },
      {
        word: 'apply', phonetic: null, audio_url: null,
        meaning_vi: null, cefr_level: null, cefr_suggested: true, level_inherited: true,
      },
    ];
    state.total = 2;
    state.tagCounts = [
      { tag: 'ngsl-1', n: 560 },
      { tag: 'nawl', n: 937 },
    ];

    const out = await browseDictionaryWords({ limit: '20' });
    expect(out.items).toEqual([
      {
        word: 'apple', phonetic: '/ˈæp.əl/', audioUrl: 'https://audio/apple.mp3',
        // audioGain: môi trường test không có file gains -> 1 (nguyên mức).
        audioGain: 1,
        meaningVi: 'quả táo', cefrLevel: 'A1', cefrSuggested: false, levelInherited: false,
      },
      {
        word: 'apply', phonetic: null, audioUrl: null,
        audioGain: 1,
        meaningVi: null, cefrLevel: null, cefrSuggested: true, levelInherited: true,
      },
    ]);
    expect(out.nextCursor).toBeNull();
    expect(out.total).toBe(2);
    // Tags: đủ 31 thẻ từ danh mục dùng chung (11 cũ + 20 topic:*),
    // wordCount theo DB giả.
    expect(out.tags.map((t) => t.key)).toEqual([
      'cambridge', 'business', 'academic', 'ielts',
      'ngsl', 'ngsl-1', 'ngsl-2', 'ngsl-3', 'ngsl-4', 'ngsl-5', 'nawl',
      'topic:family', 'topic:education', 'topic:work', 'topic:food',
      'topic:health', 'topic:sports', 'topic:travel', 'topic:animals',
      'topic:plants', 'topic:nature', 'topic:weather', 'topic:home',
      'topic:clothing', 'topic:money', 'topic:technology',
      'topic:entertainment', 'topic:emotions', 'topic:science',
      'topic:society', 'topic:language',
    ]);
    expect(out.tags.find((t) => t.key === 'ngsl-1')!.wordCount).toBe(560);
    expect(out.tags.find((t) => t.key === 'nawl')!.wordCount).toBe(937);
    expect(out.tags.find((t) => t.key === 'ngsl')!.wordCount).toBe(0);
  });

  it('số dòng trả về vượt limit (dòng dư limit+1) → cắt đúng limit và nextCursor = từ cuối trang', async () => {
    state.itemRows = ['alpha', 'beta', 'gamma'].map((word) => ({
      word, phonetic: null, audio_url: null, meaning_vi: null,
      cefr_level: 'A1', cefr_suggested: false, level_inherited: false,
    }));
    const out = await browseDictionaryWords({ limit: '2' });
    expect(out.items.map((i) => i.word)).toEqual(['alpha', 'beta']);
    expect(out.nextCursor).toBe('beta');
    // LIMIT gửi xuống DB là limit+1 = 3.
    expect(itemCall().params[itemCall().params.length - 1]).toBe(3);
  });

  it('trang rỗng → items rỗng, nextCursor null, facet vẫn đủ 6 cấp', async () => {
    const out = await browseDictionaryWords({ level: 'C2', q: 'zzz' });
    expect(out.items).toEqual([]);
    expect(out.nextCursor).toBeNull();
    expect(out.facets.levels).toHaveLength(6);
    expect(out.facets.levels.every((f) => f.count === 0)).toBe(true);
  });
});
