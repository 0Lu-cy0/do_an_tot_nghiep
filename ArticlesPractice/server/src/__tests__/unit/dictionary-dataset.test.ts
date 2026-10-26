/**
 * Kiểm thử tầng service cho bộ dữ liệu từ điển nạp sẵn (migration 014 +
 * loader) — theo TEST-PLAN.md (dictionary-data/tests/), các ca DICT phía API
 * khả thi ở tầng service với mock pool:
 *   DICT-01 cache hit không gọi API ngoài · DICT-02 hit bỏ qua rate limit
 *   DICT-04 không cache kết quả âm · DICT-05 validate đầu vào (hàm thuần)
 *   DICT-06/09/10 metadata CEFR + family_root · DICT-12/13/14 biến hình
 *   DICT-18/19 passthrough meaning_vi · bất biến headword-thắng (saw/see)
 * Ghi chú DICT-11: ca gốc kỳ vọng từ phái sinh NGOÀI khung CEFR có mục riêng
 * với mốc kế thừa — bộ dữ liệu đã chốt (quyết định user 2026-10-21) KHÔNG
 * chứa mục phái sinh ngoài khung, nên DICT-11 không áp dụng; thay vào đó ca
 * "dòng runtime" dưới đây khoá hành vi cefr_level = null cho từ ngoài bộ.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { lookupWord, resetDictionaryCaches } from '../../routes/wordchain/dictionary';
import { validateWord, sanitizeWord } from '../../routes/wordchain/validation';
import { pool } from '../../db';

vi.mock('../../db', () => {
  return {
    pool: {
      query: vi.fn(),
    },
  };
});

// ─── Fixtures: hàng như pg trả về (JSONB/json_agg đã parse thành JS) ────

// P1-16: family_members nay kèm gloss_vi/gloss_en (SQL trích nghĩa đầu tiên
// có giá trị từ definitions của chính thành viên — giá trị dưới đây khớp
// definitions của từng fixture bên dưới).
const DECIDE_FAMILY = [
  { word: 'decision', cefr_level: 'B1', gloss_vi: 'sự quyết định', gloss_en: 'The act of deciding.' },
  { word: 'decide', cefr_level: 'A2', gloss_vi: 'quyết định', gloss_en: 'To make a choice.' },
  { word: 'decisive', cefr_level: 'B2', gloss_vi: 'quyết định, dứt khoát', gloss_en: 'Having the power to determine an outcome.' },
];

// Kỳ vọng family sau khi service sắp mốc tăng dần (dùng cho DICT-06/09, DICT-15)
const DECIDE_FAMILY_SORTED = [
  { word: 'decide', cefr_level: 'A2', gloss_vi: 'quyết định', gloss_en: 'To make a choice.' },
  { word: 'decision', cefr_level: 'B1', gloss_vi: 'sự quyết định', gloss_en: 'The act of deciding.' },
  { word: 'decisive', cefr_level: 'B2', gloss_vi: 'quyết định, dứt khoát', gloss_en: 'Having the power to determine an outcome.' },
];

const CACHE: Record<string, any> = {
  book: {
    word: 'book', phonetic: '/bʊk/', audio_url: 'https://upload.wikimedia.org/book.ogg',
    definitions: [{ pos: 'noun', meaning_en: 'A collection of sheets of paper bound together.', meaning_vi: 'sách', example: 'She opened the book.' }],
    cefr_level: 'A1', cefr_suggested: false, cefr_basis: 'frame',
    family_root: null, level_inherited: false,
    family_members: [{ word: 'book', cefr_level: 'A1' }],
    form_candidates: [{ lemma: 'book', form_class: 'plural', label_vi: 'dạng số nhiều của book' }],
  },
  decide: {
    word: 'decide', phonetic: '/dɪˈsaɪd/', audio_url: 'https://upload.wikimedia.org/decide.ogg',
    definitions: [{ pos: 'verb', meaning_en: 'To make a choice.', meaning_vi: 'quyết định', example: null }],
    cefr_level: 'A2', family_root: null, level_inherited: false,
    family_members: DECIDE_FAMILY,
    form_candidates: [],
    // P1-16: forms_list như subquery lemma = 'decide' trả về (đã khử trùng
    // theo form — 'decided' có 2 form_class nhưng chỉ xuất hiện 1 lần).
    forms_list: ['decides', 'decided', 'deciding'],
  },
  decision: {
    word: 'decision', phonetic: '/dɪˈsɪʒn̩/', audio_url: 'https://upload.wikimedia.org/decision.ogg',
    definitions: [
      { pos: 'noun', meaning_en: 'The act of deciding.', meaning_vi: 'sự quyết định', example: null },
      { pos: 'verb', meaning_en: 'To defeat an opponent by a decision of the judges.', meaning_vi: null, example: null },
    ],
    cefr_level: 'B1', family_root: 'decide', level_inherited: false,
    family_members: DECIDE_FAMILY,
    form_candidates: [],
  },
  decisive: {
    word: 'decisive', phonetic: '/dɪˈsaɪsɪv/', audio_url: null,
    definitions: [{ pos: 'adjective', meaning_en: 'Having the power to determine an outcome.', meaning_vi: 'quyết định, dứt khoát', example: null }],
    cefr_level: 'B2', family_root: 'decide', level_inherited: false,
    family_members: DECIDE_FAMILY,
    form_candidates: [],
  },
  saw: {
    word: 'saw', phonetic: '/sɔː/', audio_url: null,
    definitions: [{ pos: 'noun', meaning_en: 'A tool with a toothed blade used for cutting hard materials.', meaning_vi: 'cái cưa', example: null }],
    cefr_level: 'A1', family_root: null, level_inherited: false,
    family_members: [{ word: 'saw', cefr_level: 'A1' }],
    form_candidates: [{ lemma: 'see', form_class: 'past', label_vi: 'dạng quá khứ của see' }],
  },
  leaf: {
    word: 'leaf', phonetic: '/liːf/', audio_url: null,
    definitions: [{ pos: 'noun', meaning_en: 'The flat green part of a plant.', meaning_vi: 'lá cây', example: null }],
    cefr_level: 'A2', family_root: null, level_inherited: false,
    family_members: [{ word: 'leaf', cefr_level: 'A2' }],
    form_candidates: [],
  },
  leave: {
    word: 'leave', phonetic: '/liːv/', audio_url: null,
    definitions: [{ pos: 'verb', meaning_en: 'To go away from a place.', meaning_vi: 'rời đi', example: null }],
    cefr_level: 'A1', family_root: null, level_inherited: false,
    family_members: [{ word: 'leave', cefr_level: 'A1' }],
    form_candidates: [],
  },
  exterior: {
    word: 'exterior', phonetic: '/ɪkˈstɪə.ɹi.ə/', audio_url: null,
    definitions: [{ pos: 'noun', meaning_en: 'The outer surface or part of something.', meaning_vi: 'bề ngoài, mặt ngoài', example: null }],
    cefr_level: 'C1', family_root: null, level_inherited: false,
    family_members: [{ word: 'exterior', cefr_level: 'C1' }],
    form_candidates: [],
  },
  quirk: {
    word: 'quirk', phonetic: '/kwɜːk/', audio_url: null,
    definitions: [{ pos: 'noun', meaning_en: 'An idiosyncrasy; a slight glitch.', meaning_vi: null, example: null }],
    cefr_level: 'C1', cefr_suggested: true, cefr_basis: 'llm_suggested',
    family_root: null, level_inherited: false,
    family_members: [{ word: 'quirk', cefr_level: 'C1' }],
    form_candidates: [],
  },
  // Dòng cache runtime (source='dictionaryapi'): không có metadata 014.
  gadget: {
    word: 'gadget', phonetic: '/ˈɡædʒɪt/', audio_url: null,
    definitions: [{ pos: 'noun', meaning_en: 'A small mechanical device.', meaning_vi: 'thiết bị nhỏ', example: null }],
    cefr_level: null, family_root: null, level_inherited: false,
    family_members: [{ word: 'gadget', cefr_level: null }],
    form_candidates: [],
  },
};

const FORMS: Record<string, any[]> = {
  decided: [
    { lemma: 'decide', form_class: 'past', label_vi: 'dạng quá khứ của decide' },
    { lemma: 'decide', form_class: 'past_participle', label_vi: 'dạng quá khứ phân từ (V3) của decide' },
  ],
  deciding: [
    { lemma: 'decide', form_class: 'present_participle', label_vi: 'dạng hiện tại phân từ (-ing) của decide' },
  ],
  decides: [
    { lemma: 'decide', form_class: 'third_person_singular_present', label_vi: 'dạng hiện tại ngôi thứ ba số ít của decide' },
  ],
  decisions: [
    { lemma: 'decision', form_class: 'plural', label_vi: 'dạng số nhiều của decision' },
    { lemma: 'decision', form_class: 'third_person_singular_present', label_vi: 'dạng hiện tại ngôi thứ ba số ít của decision' },
  ],
  leaves: [
    { lemma: 'leaf', form_class: 'plural', label_vi: 'dạng số nhiều của leaf' },
    { lemma: 'leave', form_class: 'third_person_singular_present', label_vi: 'dạng hiện tại ngôi thứ ba số ít của leave' },
  ],
};

function mockDb() {
  (pool.query as any).mockImplementation(async (sql: string, params: any[]) => {
    if (sql.includes('INSERT INTO')) return { rows: [], rowcount: 1 };
    if (sql.trimStart().startsWith('SELECT lemma')) return { rows: FORMS[params[0]] ?? [] };
    if (sql.includes('word_definitions')) {
      const row = CACHE[params[0]];
      return { rows: row ? [row] : [] };
    }
    throw new Error('Unexpected SQL: ' + sql);
  });
}

const fetchMock = vi.fn(async () => ({ status: 404, ok: false, json: async () => ({}) }));

beforeEach(() => {
  vi.clearAllMocks();
  resetDictionaryCaches();
  mockDb();
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('DICT — bộ dữ liệu nạp sẵn (cache hit + metadata)', () => {
  it('DICT-01: tra book — cache hit, có metadata A1, 0 lời gọi API ngoài', async () => {
    const result = await lookupWord('book', 'key-dict01');
    expect(result.word).toBe('book');
    expect(result.cached).toBe(true);
    expect(result.cefrLevel).toBe('A1');
    // CEFR GĐ1: từ chuẩn mang cờ suggested=false + basis frame.
    expect(result.cefrSuggested).toBe(false);
    expect(result.cefrBasis).toBe('frame');
    expect(result.levelInherited).toBe(false);
    expect(result.familyRoot).toBeNull();
    expect(result.family).toBeNull(); // họ chỉ có chính nó -> không hiện khối gia đình
    expect(result.definitions[0].meaning_vi).toBe('sách');
    // book cũng có ứng viên biến hình lemma == chính nó -> bị lọc, formOf phải null
    expect(result.formOf).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('DICT-02: cache hit bỏ qua rate limit — 35 lần liên tiếp không 429', async () => {
    for (let i = 0; i < 35; i++) {
      const r = await lookupWord('book', 'key-dict02');
      expect(r.cached).toBe(true);
    }
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('DICT-06/09: decision — đa POS (noun+verb), family_root=decide, cefr B1 của chính nó', async () => {
    const result = await lookupWord('decision', 'key-dict09');
    expect(result.word).toBe('decision');
    expect(result.cefrLevel).toBe('B1');
    expect(result.familyRoot).toBe('decide');
    expect(result.levelInherited).toBe(false);
    expect(result.definitions.map(d => d.pos)).toEqual(['noun', 'verb']);
    // family: gốc + mọi thành viên, sắp theo mốc tăng dần, kèm gloss (P1-16)
    expect(result.family).toEqual(DECIDE_FAMILY_SORTED);
  });

  it('DICT-10: decisive — family_root=decide, cefr B2', async () => {
    const result = await lookupWord('decisive', 'key-dict10');
    expect(result.cefrLevel).toBe('B2');
    expect(result.familyRoot).toBe('decide');
    expect(result.definitions[0].pos).toBe('adjective');
    expect(result.family?.map(m => m.word)).toEqual(['decide', 'decision', 'decisive']);
  });

  it('DICT-15 (tầng API): tra từ gốc decide — family chứa đủ thành viên kèm mốc', async () => {
    const result = await lookupWord('decide', 'key-dict15');
    expect(result.familyRoot).toBeNull();
    expect(result.family).toEqual(DECIDE_FAMILY_SORTED);
  });

  it('P1-16: forms của từ đang xem — decide có biến hình, từ ngoài bộ thì rỗng', async () => {
    const decide = await lookupWord('decide', 'key-forms-decide');
    expect(decide.forms).toEqual(['decides', 'decided', 'deciding']);
    // Đường resolve biến hình kế thừa forms của lemma (chips hiện theo từ gốc)
    const decided = await lookupWord('decided', 'key-forms-decided');
    expect(decided.word).toBe('decide');
    expect(decided.forms).toEqual(['decides', 'decided', 'deciding']);
    // Fixture không có forms_list (dòng runtime) -> mảng rỗng an toàn
    const gadget = await lookupWord('gadget', 'key-forms-gadget');
    expect(gadget.forms).toEqual([]);
  });

  it('Dòng runtime (ngoài bộ dữ liệu): cefr/family đều null, nội dung giữ nguyên', async () => {
    const result = await lookupWord('gadget', 'key-runtime');
    expect(result.cached).toBe(true);
    expect(result.cefrLevel).toBeNull();
    expect(result.familyRoot).toBeNull();
    expect(result.family).toBeNull();
    expect(result.formOf).toBeNull();
  });

  it('DICT-18: meaning_vi từ FVDP được trả nguyên vẹn (exterior)', async () => {
    const result = await lookupWord('exterior', 'key-dict18');
    expect(result.definitions[0].meaning_vi).toBe('bề ngoài, mặt ngoài');
  });

  it('DICT-19 (tầng API): meaning_vi = null vẫn trả 200-shape đầy đủ, meaning_en nguyên vẹn', async () => {
    const result = await lookupWord('quirk', 'key-dict19');
    expect(result.definitions[0].meaning_vi).toBeNull();
    expect(result.definitions[0].meaning_en).toContain('idiosyncrasy');
  });

  it('DICT-28 (CEFR GĐ1): từ cấp ước lượng phơi cefrSuggested=true + cefrBasis', async () => {
    const result = await lookupWord('quirk', 'key-dict28');
    expect(result.cefrLevel).toBe('C1');
    expect(result.cefrSuggested).toBe(true);
    expect(result.cefrBasis).toBe('llm_suggested');
    // Dòng mock không có 2 cột mới (schema cũ) -> mặc định an toàn false/null.
    const legacy = await lookupWord('gadget', 'key-dict28b');
    expect(legacy.cefrSuggested).toBe(false);
    expect(legacy.cefrBasis).toBeNull();
  });
});

describe('DICT — biến hình (word_forms)', () => {
  it('DICT-12: decided -> mục của decide, resolved_from=decided, không tạo bản ghi decided', async () => {
    const result = await lookupWord('decided', 'key-dict12');
    expect(result.word).toBe('decide');
    expect(result.resolvedFrom).toBe('decided');
    expect(result.cached).toBe(true);
    expect(result.formOf).toEqual({ lemma: 'decide', form_class: 'past', label_vi: 'dạng quá khứ của decide' });
    expect(result.formAlternatives).toEqual([
      { lemma: 'decide', form_class: 'past_participle', label_vi: 'dạng quá khứ phân từ (V3) của decide' },
    ]);
    expect(result.cefrLevel).toBe('A2'); // metadata của lemma
    expect(fetchMock).not.toHaveBeenCalled();
    const insertCalls = (pool.query as any).mock.calls.filter((c: any[]) => String(c[0]).includes('INSERT'));
    expect(insertCalls).toHaveLength(0);
  });

  it('DICT-13: deciding và decides đều về decide với đúng form_class', async () => {
    const ing = await lookupWord('deciding', 'key-dict13a');
    expect(ing.word).toBe('decide');
    expect(ing.formOf?.form_class).toBe('present_participle');
    const s = await lookupWord('decides', 'key-dict13b');
    expect(s.word).toBe('decide');
    expect(s.formOf?.form_class).toBe('third_person_singular_present');
  });

  it('DICT-14: decisions -> mục của decision (không phải decide), family_root vẫn decide', async () => {
    const result = await lookupWord('decisions', 'key-dict14');
    expect(result.word).toBe('decision');
    expect(result.resolvedFrom).toBe('decisions');
    expect(result.formOf?.form_class).toBe('plural');
    expect(result.familyRoot).toBe('decide');
    expect(result.cefrLevel).toBe('B1');
  });

  it('Nhiều lemma tranh một form (leaves): mặc định ứng viên đầu, còn lại là alternatives', async () => {
    const result = await lookupWord('leaves', 'key-leaves');
    expect(result.word).toBe('leaf');
    expect(result.formOf?.lemma).toBe('leaf');
    expect(result.formAlternatives.map(a => a.lemma)).toEqual(['leave']);
  });

  it('Bất biến headword-thắng: saw trả mục "cái cưa" của chính nó, biến hình của see chỉ là gợi ý', async () => {
    const result = await lookupWord('saw', 'key-saw');
    expect(result.word).toBe('saw');
    expect(result.resolvedFrom).toBeNull();
    expect(result.definitions[0].meaning_vi).toBe('cái cưa');
    expect(result.formOf).toEqual({ lemma: 'see', form_class: 'past', label_vi: 'dạng quá khứ của see' });
    // Đường headword-hit chỉ tốn đúng 1 truy vấn (khoá tương thích test cũ)
    expect(pool.query).toHaveBeenCalledTimes(1);
  });
});

describe('DICT — DB chưa chạy migration 014 (suy giảm mềm của lookupCache)', () => {
  it('truy vấn đầy đủ ném lỗi 42703 (thiếu cột) -> vẫn trả mục cache cũ với metadata null, không 502', async () => {
    (pool.query as any).mockImplementation(async (sql: string, params: any[]) => {
      // Truy vấn đầy đủ (chạm cột 014) lỗi như trên DB chưa migrate
      if (sql.includes('cefr_level')) {
        const err: any = new Error('column wd.cefr_level does not exist');
        err.code = '42703';
        throw err;
      }
      // Truy vấn dự phòng: chỉ các cột cũ
      if (sql.includes('word_definitions')) {
        return {
          rows: [{
            word: 'book', phonetic: '/bʊk/', audio_url: null,
            definitions: [{ pos: 'noun', meaning_en: 'A collection of sheets of paper bound together.', meaning_vi: 'sách', example: null }],
          }],
        };
      }
      throw new Error('Unexpected SQL: ' + sql);
    });

    const result = await lookupWord('book', 'key-no014');
    expect(result.word).toBe('book');
    expect(result.cached).toBe(true);
    expect(result.definitions[0].meaning_vi).toBe('sách');
    // Metadata 014 rỗng an toàn thay vì throw
    expect(result.cefrLevel).toBeNull();
    expect(result.levelInherited).toBe(false);
    expect(result.familyRoot).toBeNull();
    expect(result.family).toBeNull();
    expect(result.formOf).toBeNull();
    expect(result.formAlternatives).toEqual([]);
    expect(result.resolvedFrom).toBeNull();
    expect(result.forms).toEqual([]);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('lỗi DB không thuộc nhóm schema (08006) vẫn ném ra — không nuốt lỗi thật', async () => {
    (pool.query as any).mockImplementation(async () => {
      const err: any = new Error('connection failure');
      err.code = '08006';
      throw err;
    });

    const err = await lookupWord('book', 'key-dberr').catch(e => e);
    expect(err).toBeInstanceOf(Error);
    expect(err.code).toBe('08006');
  });
});

describe('DICT — miss & validate', () => {
  it('DICT-04: từ không tồn tại -> NOT_FOUND, không ghi cache âm', async () => {
    await expect(lookupWord('zzzqx', 'key-dict04')).rejects.toMatchObject({ message: 'NOT_FOUND', statusCode: 404 });
    const insertCalls = (pool.query as any).mock.calls.filter((c: any[]) => String(c[0]).includes('INSERT'));
    expect(insertCalls).toHaveLength(0);
  });

  it('DICT-05: validateWord loại định dạng sai; sanitizeWord chuẩn hoá hoa/thường (DICT-03)', () => {
    expect(validateWord('hello-world').valid).toBe(false);
    expect(validateWord('abc123').valid).toBe(false);
    expect(validateWord('a'.repeat(65)).valid).toBe(false);
    expect(validateWord('').valid).toBe(false);
    expect(validateWord(undefined).valid).toBe(false);
    expect(validateWord('book').valid).toBe(true);
    expect(sanitizeWord('BOOK')).toBe('book');
    expect(sanitizeWord('Book')).toBe('book');
  });
});
