/**
 * Kiểm thử cache trong tiến trình cho tra từ (PERF — đợt tối ưu hiệu
 * năng 2026-10-26, checkpoint PERF-IMPL mục 3):
 *  - lookupCache bọc LRU: tra lại cùng từ không xuống DB nữa, cache CẢ
 *    kết quả null, saveCache invalidate mục của từ vừa ghi.
 *  - ĐIỂM AN TOÀN THEN CHỐT: hai người dùng (hai rateLimitKey khác
 *    nhau) tra cùng một từ đã cache → cùng payload, DB chỉ query 1
 *    lần — LookupResult không mang trạng thái theo người dùng nên
 *    cache theo từ không lẫn dữ liệu giữa các phiên.
 *  - searchWordSuggestions cache theo (tiền tố chuẩn hoá + limit).
 *  - LruCache thuần: trần đuổi mục cũ nhất + TTL hết hạn.
 *
 * Ghi chú phạm vi: lookupCache không được export (nội bộ module) nên
 * hành vi cache null được kiểm GIÁN TIẾP qua lookupWord + đếm số query
 * tra headword xuống DB (query đầy đủ của lookupCacheFull chứa dấu
 * 'family_members') — lượt tra thứ hai của từ lạ không phát sinh thêm
 * query headword nào là bằng chứng null đã được cache.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  lookupWord,
  searchWordSuggestions,
  dictionaryCacheStatus,
  resetDictionaryCaches,
} from '../../routes/wordchain/dictionary';
import { LruCache } from '../../services/lruCache';
import { pool } from '../../db';

vi.mock('../../db', () => {
  return {
    pool: {
      query: vi.fn(),
    },
  };
});

// AI dịch bị mock: translateToVietnamese chỉ cần 1 dòng "1. <bản dịch>".
vi.mock('../../pipeline/llm', () => {
  return {
    chatModel: () => 'test-model',
    createChatClient: () => ({
      chat: {
        completions: {
          create: vi.fn(async () => ({
            choices: [{ message: { content: '1. mới tinh' } }],
          })),
        },
      },
    }),
  };
});

// ─── DB giả trong bộ nhớ ─────────────────────────────────────

const dbRows = new Map<string, any>();
let suggestionQueryCount = 0;

function headwordRow(word: string) {
  return {
    word,
    phonetic: '/rɪˈzɪl.jənt/',
    audio_url: null,
    definitions: [
      { pos: 'adjective', meaning_en: 'Able to recover quickly.', meaning_vi: 'kiên cường', example: null },
    ],
    cefr_level: 'B2',
    cefr_suggested: false,
    cefr_basis: 'frame',
    family_root: null,
    level_inherited: false,
    family_members: [{ word, cefr_level: 'B2' }],
    form_candidates: [],
    forms_list: [],
  };
}

const SUGGESTION_SOURCE = [
  { word: 'resilient', cefr_level: 'B2' },
  { word: 'restore', cefr_level: null },
  { word: 'result', cefr_level: 'B1' },
  { word: 'serendipity', cefr_level: 'C1' },
];

function installMockDb() {
  (pool.query as any).mockImplementation(async (sql: string, params: any[]) => {
    const s = String(sql);
    if (s.includes('INSERT INTO word_definitions')) {
      // saveCache: [word, phonetic, audioUrl, definitionsJson] — dựng
      // lại hàng headword đầy đủ như DB thật sẽ trả ở lượt tra sau.
      const [word, phonetic, audioUrl, defsJson] = params;
      dbRows.set(word, {
        word,
        phonetic,
        audio_url: audioUrl,
        definitions: JSON.parse(defsJson),
        cefr_level: null,
        cefr_suggested: false,
        cefr_basis: null,
        family_root: null,
        level_inherited: false,
        family_members: [],
        form_candidates: [],
        forms_list: [],
      });
      return { rows: [] };
    }
    if (s.trimStart().startsWith('SELECT lemma')) return { rows: [] }; // ứng viên biến hình: không có
    if (s.includes('ORDER BY LENGTH(word)')) {
      suggestionQueryCount++;
      const prefix = String(params[0]).replace(/%$/, '');
      const limit = params[1] as number;
      return { rows: SUGGESTION_SOURCE.filter((r) => r.word.startsWith(prefix)).slice(0, limit) };
    }
    if (s.includes('word_definitions')) {
      const row = dbRows.get(params[0]);
      return { rows: row ? [row] : [] };
    }
    throw new Error('Unexpected SQL: ' + s);
  });
}

/** Số query tra headword đầy đủ (đường lookupCacheFull) đã xuống DB. */
function headwordLookupCount(): number {
  return (pool.query as any).mock.calls.filter((c: any[]) =>
    String(c[0]).includes('family_members'),
  ).length;
}

beforeEach(() => {
  vi.clearAllMocks();
  resetDictionaryCaches();
  dbRows.clear();
  suggestionQueryCount = 0;
  installMockDb();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('Cache tra từ — lookupWord', () => {
  it('tra cùng một từ 2 lần → DB chỉ bị query 1 lần, hai kết quả deep-equal', async () => {
    dbRows.set('resilient', headwordRow('resilient'));

    const first = await lookupWord('resilient', 'key-cache-1');
    expect(headwordLookupCount()).toBe(1);

    const second = await lookupWord('resilient', 'key-cache-1');
    expect(headwordLookupCount()).toBe(1);
    expect(second).toEqual(first);

    const status = dictionaryCacheStatus();
    expect(status.lookup).toEqual({ size: 1, hits: 1, misses: 1 });
  });

  it('HAI NGƯỜI DÙNG tra cùng một từ đã cache → cùng payload, DB vẫn 1 query, không lẫn trạng thái phiên', async () => {
    dbRows.set('resilient', headwordRow('resilient'));

    const forA = await lookupWord('resilient', 'profile:A:ip:1.1.1.1');
    const forB = await lookupWord('resilient', 'profile:B:ip:2.2.2.2');

    expect(forB).toEqual(forA);
    expect(headwordLookupCount()).toBe(1);

    // LookupResult không mang trường theo profile/phiên nào: tập khoá
    // đúng hợp đồng từ điển thuần, và payload không chứa dấu vết của
    // rateLimitKey (profile/IP) của bất kỳ người dùng nào.
    expect(Object.keys(forB).sort()).toEqual(
      [
        'word', 'phonetic', 'audioUrl', 'audioGain', 'definitions', 'cached',
        'cefrLevel', 'cefrSuggested', 'cefrBasis', 'levelInherited',
        'familyRoot', 'family', 'formOf', 'formAlternatives',
        'resolvedFrom', 'forms',
      ].sort(),
    );
    const payload = JSON.stringify(forB);
    expect(payload).not.toContain('profile:');
    expect(payload).not.toContain('1.1.1.1');
    expect(payload).not.toContain('2.2.2.2');
  });

  it('từ không có mục được cache null: lượt tra thứ hai không xuống DB tra headword nữa', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ status: 404, ok: false, json: async () => ({}) })));

    await expect(lookupWord('ghostword', 'key-null-1')).rejects.toThrow('NOT_FOUND');
    expect(headwordLookupCount()).toBe(1);

    // Lượt hai: lookupCache ăn cache null nên không query headword
    // nữa (chỉ còn query word_forms của đường resolve biến hình và
    // lời gọi API ngoài — cả hai nằm ngoài lookupCache).
    await expect(lookupWord('ghostword', 'key-null-2')).rejects.toThrow('NOT_FOUND');
    expect(headwordLookupCount()).toBe(1);

    const status = dictionaryCacheStatus();
    expect(status.lookup.hits).toBe(1);
    expect(status.lookup.misses).toBe(1);
    expect(status.lookup.size).toBe(1);
  });

  it('saveCache invalidate: từ vừa ghi từ nguồn ngoài → lượt tra sau xuống DB lại thay vì ăn cache null', async () => {
    // Lượt 1: từ lạ, nguồn ngoài cũng không có → NOT_FOUND, null được cache.
    vi.stubGlobal('fetch', vi.fn(async () => ({ status: 404, ok: false, json: async () => ({}) })));
    await expect(lookupWord('brandnew', 'key-save-a')).rejects.toThrow('NOT_FOUND');
    expect(headwordLookupCount()).toBe(1);

    // Lượt 2: nguồn ngoài có từ → lookupWord dịch + saveCache ghi DB
    // (và invalidate mục null trong cache tiến trình).
    vi.stubGlobal('fetch', vi.fn(async () => ({
      status: 200,
      ok: true,
      json: async () => ([
        {
          word: 'brandnew',
          phonetic: '/brænd njuː/',
          phonetics: [],
          meanings: [
            {
              partOfSpeech: 'adjective',
              definitions: [{ definition: 'Completely new.', example: 'a brand new car' }],
            },
          ],
        },
      ]),
    })));
    const fresh = await lookupWord('brandnew', 'key-save-b');
    expect(fresh.cached).toBe(false);
    expect(fresh.definitions).toEqual([
      { pos: 'adjective', meaning_en: 'Completely new.', meaning_vi: 'mới tinh', example: 'a brand new car' },
    ]);
    const insertCalls = (pool.query as any).mock.calls.filter((c: any[]) =>
      String(c[0]).includes('INSERT INTO'),
    );
    expect(insertCalls).toHaveLength(1);
    // Lượt 2 ăn cache null nên vẫn chưa query headword lần nào thêm.
    expect(headwordLookupCount()).toBe(1);

    // Lượt 3: cache null đã bị invalidate → xuống DB lại, thấy dòng mới.
    const after = await lookupWord('brandnew', 'key-save-c');
    expect(headwordLookupCount()).toBe(2);
    expect(after.cached).toBe(true);
    expect(after.word).toBe('brandnew');
    expect(after.definitions).toEqual(fresh.definitions);
  });
});

describe('Cache gợi ý — searchWordSuggestions', () => {
  it('cùng tiền tố tra 2 lần → 1 query; tiền tố khác hoặc limit khác → query mới', async () => {
    const first = await searchWordSuggestions('res');
    const second = await searchWordSuggestions('res');
    expect(suggestionQueryCount).toBe(1);
    expect(second).toEqual(first);
    expect(first.map((s) => s.word)).toEqual(['resilient', 'restore', 'result']);

    // Tiền tố viết hoa/khoảng trắng thừa chuẩn hoá về cùng khoá cache.
    await searchWordSuggestions('  RES ');
    expect(suggestionQueryCount).toBe(1);

    const other = await searchWordSuggestions('ser');
    expect(suggestionQueryCount).toBe(2);
    expect(other).toEqual([{ word: 'serendipity', cefrLevel: 'C1' }]);

    // Limit khác = khoá cache khác.
    await searchWordSuggestions('res', 5);
    expect(suggestionQueryCount).toBe(3);

    const status = dictionaryCacheStatus();
    expect(status.suggestions).toEqual({ size: 3, hits: 2, misses: 3 });
  });
});

describe('LruCache thuần', () => {
  it('vượt trần thì đuổi mục cũ nhất; get làm mới thứ tự nên mục vừa dùng không bị đuổi', () => {
    const cache = new LruCache<string>({ maxEntries: 2, ttlMs: 60_000 });
    cache.set('a', 'A');
    cache.set('b', 'B');
    expect(cache.get('a')).toBe('A'); // a thành mới nhất, b thành cũ nhất
    cache.set('c', 'C');
    expect(cache.size).toBe(2);
    expect(cache.get('b')).toBeUndefined();
    expect(cache.get('a')).toBe('A');
    expect(cache.get('c')).toBe('C');
  });

  it('set lại cùng khoá cập nhật giá trị và không tăng size; delete/clear đúng', () => {
    const cache = new LruCache<string>({ maxEntries: 3, ttlMs: 60_000 });
    cache.set('a', 'A');
    cache.set('a', 'A2');
    expect(cache.size).toBe(1);
    expect(cache.get('a')).toBe('A2');
    expect(cache.delete('a')).toBe(true);
    expect(cache.get('a')).toBeUndefined();
    cache.set('x', 'X');
    cache.clear();
    expect(cache.size).toBe(0);
    expect(cache.get('x')).toBeUndefined();
  });

  it('TTL hết hạn → get là miss và mục bị xoá', () => {
    vi.useFakeTimers();
    try {
      const cache = new LruCache<string>({ maxEntries: 10, ttlMs: 1_000 });
      cache.set('x', 'X');
      vi.advanceTimersByTime(999);
      expect(cache.get('x')).toBe('X');
      vi.advanceTimersByTime(2);
      expect(cache.get('x')).toBeUndefined();
      expect(cache.size).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });
});
