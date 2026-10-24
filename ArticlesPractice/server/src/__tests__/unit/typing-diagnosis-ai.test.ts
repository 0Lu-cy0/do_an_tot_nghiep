/**
 * TT-02 đợt 3 — ĐƯỜNG AI của chẩn đoán lỗi gõ (thiết kế mục
 * 4.2–4.5; prompt tt02-v1.1 từ đợt v1.1):
 *
 *  1. Happy: AI trả JSON đúng → chẩn đoán source 'ai',
 *     promptVersion 'tt02-v1.1', llm_calls = 1; SỐ LIỆU hiển thị
 *     là số SERVER (AI khai trường lạ occurrences: 999 → bị bỏ;
 *     evidence gắn occurrences/typedSample từ hồ sơ thật);
 *     drillWords ngoài dataset bị lọc.
 *  2. Edge: JSON bọc ``` fences + mã ngoài taxonomy + bằng
 *     chứng chứa từ bịa → fences được bóc, mẫu mã lạ bị loại,
 *     từ bịa bị lọc, mẫu còn < 2 bằng chứng bị loại — vẫn 'ai'.
 *  3. Edge: lần 1 trả văn bản không phải JSON → gọi lại đúng 1
 *     lần với nhắc lỗi, lần 2 đúng → 'ai', llm_calls = 2.
 *  4. Failure: LLM ném lỗi 429 cả 2 lần → rơi về chẩn đoán
 *     LUẬT (source 'rules'), llm_calls = 2, POST vẫn 201.
 *  5. Failure: không parse được cả 2 lần → luật, llm_calls = 2.
 *  6. Không tạo nổi client (thiếu key) → luật, llm_calls = 0.
 *  7. drillWords AI cho thiếu (< 3 từ resolve được) → server
 *     bù từ bằng chứng thuộc dataset.
 *  8. Cache theo kỳ giữ nguyên khi có AI: POST lần 2 không gọi
 *     thêm LLM.
 *
 * LLM được mock bằng seam _setDiagnosisChatClientFactory; DB là
 * DB giả có trạng thái theo mẫu typing-diagnosis.test.ts (đợt 2).
 * KHÔNG gọi API LLM thật trong test này (ca thật đọc bằng mắt
 * ghi ở TT02-CHECKPOINT.md).
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { pool } from '../../db';
import type { ChatClient } from '../../pipeline/llm';
import {
  DIAGNOSIS_MAX_TOKENS,
  _setDiagnosisChatClientFactory,
  generateDiagnosis,
} from '../../services/typingDiagnosis';
import { windowCutoffIso } from '../../services/typingErrorProfile';

// ─── Mock DB pool ────────────────────────────────────────────
vi.mock('../../db', () => ({
  pool: {
    query: vi.fn(),
    connect: vi.fn(),
  },
}));

// ─── Fixture + DB giả (khuôn đợt 2) ──────────────────────────

const PROFILE_A = 'profile-tt02-ai-a';
const CUTOFF_7 = windowCutoffIso(7);
const CUTOFF_28 = windowCutoffIso(28);

interface DiagRow {
  id: string;
  profile_id: string;
  window_days: number;
  period_end: string;
  source: string;
  prompt_version: string | null;
  result: any;
  created_at: Date;
}

interface FakeDb {
  counts: Map<string, { attempts: number; wrongOccurrences: number; distinctWrongWords: number }>;
  aggregated: Map<string, any[]>;
  defs: Map<string, { cefr_level: string | null; cefr_suggested: boolean }>;
  forms: Array<{ form: string; lemma: string }>;
  resolvable: Set<string>;
  titles: Map<string, string>;
  diagnoses: DiagRow[];
  inserts: any[][];
  nextId: number;
}

function freshFake(): FakeDb {
  const fake: FakeDb = {
    counts: new Map(),
    aggregated: new Map(),
    defs: new Map(),
    forms: [],
    resolvable: new Set(),
    titles: new Map(),
    diagnoses: [],
    inserts: [],
    nextId: 1,
  };
  fake.counts.set(`${PROFILE_A}|${CUTOFF_7}`, { attempts: 4, wrongOccurrences: 47, distinctWrongWords: 16 });
  fake.counts.set(`${PROFILE_A}|${CUTOFF_28}`, { attempts: 5, wrongOccurrences: 55, distinctWrongWords: 19 });
  fake.aggregated.set(PROFILE_A, [
    { word: 'walked', headword: 'walk', total_error_positions: 20, total_occurrences: 12, attempt_count: 3, typed_samples: ['walkd'], last_article_id: 'art-1' },
    { word: 'decided', headword: 'decide', total_error_positions: 15, total_occurrences: 10, attempt_count: 2, typed_samples: ['decidde'], last_article_id: 'art-1' },
    { word: 'watched', headword: 'watch', total_error_positions: 11, total_occurrences: 9, attempt_count: 2, typed_samples: ['watchd'], last_article_id: null },
    { word: 'played', headword: 'play', total_error_positions: 9, total_occurrences: 8, attempt_count: 2, typed_samples: ['playd'], last_article_id: null },
    { word: 'wanted', headword: 'want', total_error_positions: 8, total_occurrences: 8, attempt_count: 1, typed_samples: ['wantted'], last_article_id: null },
  ]);
  fake.titles.set('art-1', 'Podcast: Daily English');
  for (const [w, lvl] of [['walk', 'A2'], ['decide', 'A2'], ['watch', 'A1'], ['play', 'A1'], ['want', 'A2']] as const) {
    fake.defs.set(w, { cefr_level: lvl, cefr_suggested: false });
  }
  fake.forms = [
    { form: 'walked', lemma: 'walk' },
    { form: 'decided', lemma: 'decide' },
    { form: 'watched', lemma: 'watch' },
    { form: 'played', lemma: 'play' },
    { form: 'wanted', lemma: 'want' },
  ];
  fake.resolvable = new Set(['walked', 'decided', 'watched', 'played', 'wanted', 'walk', 'decide', 'watch', 'play', 'want']);
  return fake;
}

function installFakeDb(fake: FakeDb): void {
  vi.mocked(pool.query).mockImplementation((async (sqlRaw: string, params: any[] = []) => {
    const sql = String(sqlRaw).replace(/\s+/g, ' ').trim();

    if (/wrong_occurrences/i.test(sql)) {
      const c = fake.counts.get(`${params[0]}|${params[1]}`) ?? { attempts: 0, wrongOccurrences: 0, distinctWrongWords: 0 };
      return { rows: [{ attempts: c.attempts, wrong_occurrences: c.wrongOccurrences, distinct_words: c.distinctWrongWords }] };
    }
    if (/GROUP BY e\.word/i.test(sql)) {
      return { rows: fake.aggregated.get(params[0]) ?? [] };
    }
    if (/SELECT id, title FROM practice_articles/i.test(sql)) {
      return { rows: (params[0] as string[]).filter((id) => fake.titles.has(id)).map((id) => ({ id, title: fake.titles.get(id) })) };
    }
    if (/UNION/i.test(sql) && /word_definitions/i.test(sql)) {
      return { rows: (params[0] as string[]).filter((w) => fake.resolvable.has(w)).map((w) => ({ hit: w })) };
    }
    if (/SELECT word, cefr_level, cefr_suggested FROM word_definitions/i.test(sql)) {
      return {
        rows: (params[0] as string[])
          .filter((w) => fake.defs.has(w))
          .map((w) => ({ word: w, cefr_level: fake.defs.get(w)!.cefr_level, cefr_suggested: fake.defs.get(w)!.cefr_suggested })),
      };
    }
    if (/SELECT form, lemma FROM word_forms/i.test(sql)) {
      const forms = params[0] as string[];
      return { rows: fake.forms.filter((r) => forms.includes(r.form)) };
    }
    // Ánh xạ headword theo lô (đợt vá drill-FK)
    if (/SELECT word FROM word_definitions WHERE word = ANY/i.test(sql)) {
      return {
        rows: (params[0] as string[])
          .filter((w) => fake.defs.has(w))
          .map((w) => ({ word: w })),
      };
    }
    if (/SELECT cefr_levels FROM vocab_study_settings/i.test(sql)) {
      return { rows: [{ cefr_levels: ['A1', 'A2', 'B1', 'B2', 'C1'] }] };
    }
    if (/FROM word_forms wf/i.test(sql) || /FROM word_definitions/i.test(sql)) {
      return { rows: [] };
    }
    if (/COUNT\(DISTINCT attempt_id\)::int AS n/i.test(sql)) {
      return { rows: [{ n: 0 }] };
    }
    if (/FROM typing_error_diagnoses/i.test(sql) && /window_days = \$2/i.test(sql)) {
      const row = fake.diagnoses
        .filter((d) => d.profile_id === params[0] && d.window_days === params[1] && d.period_end === params[2])
        .sort((a, b) => b.created_at.getTime() - a.created_at.getTime())[0];
      return { rows: row ? [row] : [] };
    }
    if (/FROM typing_error_diagnoses/i.test(sql)) {
      const row = fake.diagnoses
        .filter((d) => d.profile_id === params[0])
        .sort((a, b) => b.created_at.getTime() - a.created_at.getTime())[0];
      return { rows: row ? [row] : [] };
    }
    if (/INSERT INTO typing_error_diagnoses/i.test(sql)) {
      fake.inserts.push(params);
      const row: DiagRow = {
        id: `diag-${fake.nextId++}`,
        profile_id: params[0],
        window_days: params[1],
        period_end: params[2],
        source: params[5],
        prompt_version: params[8],
        result: JSON.parse(params[4]),
        created_at: new Date(),
      };
      const idx = fake.diagnoses.findIndex(
        (d) => d.profile_id === row.profile_id && d.window_days === row.window_days && d.period_end === row.period_end,
      );
      if (idx >= 0) fake.diagnoses[idx] = row; else fake.diagnoses.push(row);
      return { rows: [row] };
    }
    return { rows: [] };
  }) as any);
}

// ─── Tiện ích mock LLM ───────────────────────────────────────

function completionOf(content: string): any {
  return { choices: [{ message: { content } }] };
}

function installClient(create: ReturnType<typeof vi.fn>): { factoryOpts: any[] } {
  const factoryOpts: any[] = [];
  _setDiagnosisChatClientFactory((opts) => {
    factoryOpts.push(opts);
    return { chat: { completions: { create } } } as unknown as ChatClient;
  });
  return { factoryOpts };
}

const VALID_AI_JSON = JSON.stringify({
  summary: 'Mẫu lỗi rõ nhất của bạn là sót đuôi -ed ở từ quá khứ.',
  patterns: [
    {
      code: 'PAST_ED',
      title: 'Hay sót đuôi -ed ở từ quá khứ',
      description: 'Bạn gõ sai các từ quá khứ walked, decided, watched — thường sót hoặc nhầm âm cuối -ed.',
      evidenceWords: ['walked', 'decided', 'watched'],
      action: 'Luyện 5 phút với các từ quá khứ bên dưới, đọc đủ âm cuối -ed.',
      drillWords: ['walked', 'decided', 'watched', 'played', 'wanted'],
    },
  ],
});

let fake: FakeDb;

beforeEach(() => {
  vi.mocked(pool.query).mockReset();
  vi.mocked(pool.connect).mockReset();
  vi.spyOn(console, 'error').mockImplementation(() => {});
  fake = freshFake();
  installFakeDb(fake);
});

afterEach(() => {
  _setDiagnosisChatClientFactory(null);
});

// ════════════════════════════════════════════════════════════
// 1. Happy path + số liệu của server là sự thật duy nhất
// ════════════════════════════════════════════════════════════

describe('typing-diagnosis AI — happy path', () => {
  it('AI trả JSON đúng → source ai + tt02-v1.1 + llm_calls 1; số hiển thị là số server, drill ngoài dataset bị lọc', async () => {
    const aiJson = JSON.stringify({
      summary: 'Mẫu lỗi rõ nhất của bạn là sót đuôi -ed ở từ quá khứ.',
      patterns: [
        {
          code: 'PAST_ED',
          title: 'Hay sót đuôi -ed ở từ quá khứ',
          description: 'Bạn gõ sai các từ quá khứ walked, decided, watched trong rất nhiều lượt.',
          evidenceWords: ['walked', 'decided', 'watched'],
          action: 'Luyện 5 phút với các từ quá khứ bên dưới.',
          // worked/looked/called KHÔNG resolve được trong DB giả → bị lọc
          drillWords: ['walked', 'decided', 'watched', 'played', 'wanted', 'worked', 'looked', 'called'],
          occurrences: 999, // trường lạ do AI tự khai — server phải bỏ qua
        },
      ],
    });
    const create = vi.fn().mockResolvedValue(completionOf(aiJson));
    const { factoryOpts } = installClient(create);

    const outcome = await generateDiagnosis(PROFILE_A, false);

    expect(outcome.httpStatus).toBe(201);
    expect(outcome.body.status).toBe('ready');
    const diag = outcome.body.diagnosis!;
    expect(diag.source).toBe('ai');
    expect(diag.promptVersion).toBe('tt02-v1.1');
    expect(diag.patterns).toHaveLength(1);
    expect(diag.patterns[0].code).toBe('PAST_ED');
    expect(diag.patterns[0].title).toBe('Hay sót đuôi -ed ở từ quá khứ');
    // Số SERVER (12/10/9 + typedSample thật), không phải 999 của AI
    expect(diag.patterns[0].evidence).toEqual([
      { word: 'walked', occurrences: 12, typedSample: 'walkd' },
      { word: 'decided', occurrences: 10, typedSample: 'decidde' },
      { word: 'watched', occurrences: 9, typedSample: 'watchd' },
    ]);
    // Đợt vá drill-FK: drillWords là HEADWORD của các từ AI gợi ý
    // (walked→walk…); worked/looked/called không resolve được
    // trong DB giả → bị lọc hẳn.
    expect(diag.patterns[0].drillWords).toEqual(['walk', 'decide', 'watch', 'play', 'want']);

    // Bản lưu ghi đúng nguồn sinh + số lần gọi thật
    expect(fake.inserts).toHaveLength(1);
    expect(fake.inserts[0][5]).toBe('ai'); // source
    expect(fake.inserts[0][8]).toBe('tt02-v1.1'); // prompt_version
    expect(fake.inserts[0][9]).toBe(1); // llm_calls

    // Hợp đồng gọi: đúng 1 lần, purpose diagnosis, temperature/model theo thiết kế
    expect(factoryOpts).toEqual([{ timeout: 30_000, maxRetries: 1, purpose: 'diagnosis' }]);
    expect(create).toHaveBeenCalledTimes(1);
    const params = create.mock.calls[0][0];
    expect(params.temperature).toBe(0.2);
    // Đợt v1.1: ngân sách token nâng 1200 → DIAGNOSIS_MAX_TOKENS
    // (3000) — model suy luận Groq đốt gần hết 1200 vào reasoning.
    expect(params.max_tokens).toBe(DIAGNOSIS_MAX_TOKENS);
    expect(params.messages[0].role).toBe('system');
    expect(params.messages[0].content).toContain('PAST_ED');
    const userJson = JSON.parse(params.messages[1].content);
    expect(userJson.words.map((w: any) => w.word)).toContain('walked');
    expect(userJson.candidateGroups[0].code).toBe('PAST_ED');
  });
});

// ════════════════════════════════════════════════════════════
// 2. Edge: fences + mã lạ + bằng chứng bịa
// ════════════════════════════════════════════════════════════

describe('typing-diagnosis AI — edge: đầu ra bẩn nhưng cứu được', () => {
  it('fences được bóc; mẫu mã lạ bị loại; từ bịa bị lọc; mẫu còn < 2 bằng chứng bị loại', async () => {
    const messy = '```json\n' + JSON.stringify({
      summary: 'Hai mẫu lỗi chính của bạn tuần này.',
      patterns: [
        {
          code: 'PAST_ED',
          title: 'Sót -ed',
          description: 'Sai walked và decided nhiều lần.',
          evidenceWords: ['walked', 'decided'],
          action: 'Luyện từ quá khứ.',
          drillWords: ['walked', 'decided', 'watched'],
        },
        {
          code: 'VN_TRAP', // mã NGOÀI taxonomy → loại cả mẫu
          title: 'Lỗi dịch thẳng',
          description: 'Mẫu bịa ngoài taxonomy.',
          evidenceWords: ['walked', 'decided'],
          action: 'Không dùng.',
          drillWords: ['walked'],
        },
        {
          code: 'LONG_MULTISYLLABLE',
          title: 'Từ dài',
          description: 'Chỉ còn 1 bằng chứng thật sau lọc.',
          evidenceWords: ['walked', 'zzzzfake'], // zzzzfake bịa → lọc; còn 1 < 2 → loại mẫu
          action: 'Không dùng.',
          drillWords: ['walked'],
        },
        {
          code: 'SUFFIX_COMPLEX',
          title: 'Đuôi phức tạp',
          description: 'decided và wanted là bằng chứng trong hồ sơ.',
          evidenceWords: ['decided', 'wanted'],
          action: 'Luyện theo đuôi từ.',
          drillWords: ['decided', 'wanted', 'walked'],
        },
      ],
    }) + '\n```';
    const create = vi.fn().mockResolvedValue(completionOf(messy));
    installClient(create);

    const outcome = await generateDiagnosis(PROFILE_A, false);

    expect(outcome.httpStatus).toBe(201);
    const diag = outcome.body.diagnosis!;
    expect(diag.source).toBe('ai');
    expect(diag.patterns.map((p) => p.code)).toEqual(['PAST_ED', 'SUFFIX_COMPLEX']);
    expect(create).toHaveBeenCalledTimes(1);
    expect(fake.inserts[0][9]).toBe(1);
  });

  it('lần 1 không phải JSON → gọi lại 1 lần kèm nhắc lỗi, lần 2 đúng → ai, llm_calls = 2', async () => {
    const create = vi.fn()
      .mockResolvedValueOnce(completionOf('Xin lỗi, tôi không thể phân tích hồ sơ này.'))
      .mockResolvedValueOnce(completionOf(VALID_AI_JSON));
    installClient(create);

    const outcome = await generateDiagnosis(PROFILE_A, false);

    expect(outcome.httpStatus).toBe(201);
    expect(outcome.body.diagnosis!.source).toBe('ai');
    expect(create).toHaveBeenCalledTimes(2);
    const secondUser = create.mock.calls[1][0].messages[1].content as string;
    expect(secondUser).toContain('Your previous reply was invalid');
    expect(secondUser).toContain('not valid JSON');
    expect(fake.inserts[0][9]).toBe(2);
  });
});

// ════════════════════════════════════════════════════════════
// 3. Failure: LLM hỏng → fallback luật, endpoint không lỗi
// ════════════════════════════════════════════════════════════

describe('typing-diagnosis AI — failure: rơi về thuần luật', () => {
  it('LLM ném lỗi 429 cả 2 lần → chẩn đoán luật, llm_calls = 2, vẫn 201', async () => {
    const rateLimited = Object.assign(new Error('429 quota exceeded'), { status: 429 });
    const create = vi.fn().mockRejectedValue(rateLimited);
    installClient(create);

    const outcome = await generateDiagnosis(PROFILE_A, false);

    expect(outcome.httpStatus).toBe(201);
    const diag = outcome.body.diagnosis!;
    expect(diag.source).toBe('rules');
    expect(diag.promptVersion).toBeNull();
    expect(diag.patterns[0].code).toBe('PAST_ED'); // bản luật từ hồ sơ seed
    expect(create).toHaveBeenCalledTimes(2);
    expect(fake.inserts[0][5]).toBe('rules');
    expect(fake.inserts[0][8]).toBeNull();
    expect(fake.inserts[0][9]).toBe(2); // số lần gọi THẬT đã tốn
  });

  it('cả 2 lần trả văn bản không parse được → luật, llm_calls = 2', async () => {
    const create = vi.fn().mockResolvedValue(completionOf('đây không phải JSON'));
    installClient(create);

    const outcome = await generateDiagnosis(PROFILE_A, false);

    expect(outcome.httpStatus).toBe(201);
    expect(outcome.body.diagnosis!.source).toBe('rules');
    expect(create).toHaveBeenCalledTimes(2);
    expect(fake.inserts[0][9]).toBe(2);
  });

  it('không tạo nổi client (thiếu key) → luật, llm_calls = 0', async () => {
    _setDiagnosisChatClientFactory(() => {
      throw new Error('GEMINI_API_KEY không được để trống trong .env');
    });

    const outcome = await generateDiagnosis(PROFILE_A, false);

    expect(outcome.httpStatus).toBe(201);
    expect(outcome.body.diagnosis!.source).toBe('rules');
    expect(fake.inserts[0][9]).toBe(0);
  });
});

// ════════════════════════════════════════════════════════════
// 4. drillWords bù từ server + cache theo kỳ khi có AI
// ════════════════════════════════════════════════════════════

describe('typing-diagnosis AI — drill bù + cache', () => {
  it('AI cho drillWords thiếu → server bù bằng từ bằng chứng thuộc dataset', async () => {
    const aiJson = JSON.stringify({
      summary: 'Mẫu -ed là mẫu chính.',
      patterns: [
        {
          code: 'PAST_ED',
          title: 'Sót -ed',
          description: 'walked, decided, watched đều sai nhiều lần.',
          evidenceWords: ['walked', 'decided', 'watched'],
          action: 'Luyện các từ quá khứ.',
          drillWords: ['walked'], // chỉ 1 từ resolve được → server bù
        },
      ],
    });
    const create = vi.fn().mockResolvedValue(completionOf(aiJson));
    installClient(create);

    const outcome = await generateDiagnosis(PROFILE_A, false);

    const drill = outcome.body.diagnosis!.patterns[0].drillWords;
    expect(drill.length).toBeGreaterThanOrEqual(3);
    // Bù bằng HEADWORD của từ bằng chứng (đợt vá drill-FK).
    expect(drill).toEqual(['walk', 'decide', 'watch']);
  });

  it('POST lần 2 trong kỳ → cache, không gọi thêm LLM', async () => {
    const create = vi.fn().mockResolvedValue(completionOf(VALID_AI_JSON));
    installClient(create);

    const first = await generateDiagnosis(PROFILE_A, false);
    expect(first.httpStatus).toBe(201);
    expect(first.body.diagnosis!.source).toBe('ai');

    const second = await generateDiagnosis(PROFILE_A, false);
    expect(second.httpStatus).toBe(200);
    expect(second.body.cached).toBe(true);
    expect(second.body.diagnosis!.id).toBe(first.body.diagnosis!.id);
    expect(create).toHaveBeenCalledTimes(1);
    expect(fake.inserts).toHaveLength(1);
  });
});

// ════════════════════════════════════════════════════════════
// 5. Ngân sách token của lời gọi chẩn đoán (đợt v1.1)
// ════════════════════════════════════════════════════════════

describe('typing-diagnosis AI — ngân sách token (đợt v1.1)', () => {
  it('hằng số DIAGNOSIS_MAX_TOKENS = 3000 và mock client ghi lại đúng giá trị đó ở MỌI lần gọi (kể cả lần gọi lại)', async () => {
    expect(DIAGNOSIS_MAX_TOKENS).toBe(3000);
    const create = vi.fn()
      .mockResolvedValueOnce(completionOf('văn bản không phải JSON'))
      .mockResolvedValueOnce(completionOf(VALID_AI_JSON));
    installClient(create);

    const outcome = await generateDiagnosis(PROFILE_A, false);

    expect(outcome.body.diagnosis!.source).toBe('ai');
    expect(create).toHaveBeenCalledTimes(2);
    for (const call of create.mock.calls) {
      expect(call[0].max_tokens).toBe(DIAGNOSIS_MAX_TOKENS);
    }
  });
});
