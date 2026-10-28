/**
 * TT-02 đợt 2 — hai endpoint chẩn đoán lỗi gõ
 * (GET/POST /api/practice/stats/error-diagnosis, hợp đồng mục 4.1
 * của TT02-THIET-KE-TRIEN-KHAI.md):
 *
 *  1. User chưa đủ dữ liệu → GET/POST đều trả 'insufficient' kèm
 *     bộ đếm tiến độ THẬT của cửa sổ 28 ngày; POST không lưu gì.
 *  2. User đủ dữ liệu → POST sinh chẩn đoán THUẦN LUẬT (mẫu
 *     PAST_ED từ hồ sơ seed), lưu vào typing_error_diagnoses và
 *     trả 201; GET đọc lại đúng bản đã lưu.
 *  3. POST lần hai trong cùng kỳ → 200 cache (cached: true),
 *     KHÔNG sinh lại; force: true → sinh lại (201).
 *  4. force không phải boolean → 422 VALIDATION_ERROR.
 *  5. User khác không đọc được chẩn đoán của nhau.
 *  6. Bản của kỳ trước → GET trả kèm stale: true.
 *
 * DB giả có trạng thái theo mẫu practice-attempt-word-errors
 * .test.ts (đợt 1): dispatch theo nội dung SQL, handler lấy từ
 * router.stack. Kiểm chứng trên PostgreSQL THẬT (scratch) được
 * ghi riêng trong TT02-CHECKPOINT.md.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { Request, Response } from 'express';
import { pool } from '../../db';

// ─── Mock DB pool ────────────────────────────────────────────
vi.mock('../../db', () => ({
  pool: {
    query: vi.fn(),
    connect: vi.fn(),
  },
}));

// ─── Mock các module nặng quanh route (như đợt 1) ────────────
vi.mock('groq-sdk', () => ({
  default: vi.fn().mockImplementation(() => ({})),
}));
vi.mock('../../pipeline/runner', () => ({
  runPipelineAsync: vi.fn().mockResolvedValue(undefined),
}));
vi.mock('../../pipeline/urlRunner', () => ({
  runUrlPipeline: vi.fn().mockResolvedValue(undefined),
}));
vi.mock('../../pipeline/uploader', () => ({
  ensureBucket: vi.fn().mockResolvedValue(undefined),
  uploadFile: vi.fn().mockResolvedValue('https://storage.test/job/full_audio.mp3'),
  deleteArticleFiles: vi.fn().mockResolvedValue(undefined),
}));
vi.mock('../../pipeline/downloader', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../pipeline/downloader')>();
  return { ...actual, fetchUrlMetadata: vi.fn() };
});

import { windowCutoffIso } from '../../services/typingErrorProfile';
import { saigonToday } from '../../services/vocabSessions';

// ─── Fixture + DB giả ────────────────────────────────────────

const PROFILE_A = 'profile-tt02-diag-a';
const PROFILE_B = 'profile-tt02-diag-b';
const CUTOFF_7 = windowCutoffIso(7);
const CUTOFF_28 = windowCutoffIso(28);
const TODAY = saigonToday();
const YESTERDAY = saigonToday(new Date(Date.now() - 24 * 3600 * 1000));

interface DiagRow {
  id: string;
  profile_id: string;
  window_days: number;
  period_end: string;
  source: string;
  prompt_version: string | null;
  result: any;
  created_at: Date;
  updated_at?: Date;
}

interface FakeDb {
  /** gate counts theo `${profileId}|${cutoff}` */
  counts: Map<string, { attempts: number; wrongOccurrences: number; distinctWrongWords: number }>;
  aggregated: Map<string, any[]>;
  defs: Map<string, { cefr_level: string | null; cefr_suggested: boolean }>;
  forms: Array<{ form: string; lemma: string }>;
  resolvable: Set<string>;
  titles: Map<string, string>;
  diagnoses: DiagRow[];
  inserts: any[][];
  /** Bộ đếm force theo `${profileId}|${day}` — bảng typing_diagnosis_force_usage (INP-04, migration 045). */
  forceUsage: Map<string, { force_count: number; last_forced_at: Date | null }>;
  newAttemptsSince: number;
  /** Mốc thời gian attempt có chi tiết — khi khác rỗng, handler đếm stale dùng mảng này thay cho newAttemptsSince. */
  attemptTimes: Date[];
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
    forceUsage: new Map(),
    newAttemptsSince: 0,
    attemptTimes: [],
    nextId: 1,
  };
  // PROFILE_A: đủ dữ liệu ở cửa sổ 7 ngày (4 buổi / 47 lượt / 16 từ)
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
  // PROFILE_B: thiếu dữ liệu ở cả hai cửa sổ
  fake.counts.set(`${PROFILE_B}|${CUTOFF_7}`, { attempts: 1, wrongOccurrences: 6, distinctWrongWords: 4 });
  fake.counts.set(`${PROFILE_B}|${CUTOFF_28}`, { attempts: 2, wrongOccurrences: 20, distinctWrongWords: 8 });
  return fake;
}

function installFakeDb(fake: FakeDb): void {
  vi.mocked(pool.query).mockImplementation((async (sqlRaw: string, params: any[] = []) => {
    const sql = String(sqlRaw).replace(/\s+/g, ' ').trim();

    // Cổng: bộ đếm theo (profile, cutoff)
    if (/wrong_occurrences/i.test(sql)) {
      const c = fake.counts.get(`${params[0]}|${params[1]}`) ?? { attempts: 0, wrongOccurrences: 0, distinctWrongWords: 0 };
      return { rows: [{ attempts: c.attempts, wrong_occurrences: c.wrongOccurrences, distinct_words: c.distinctWrongWords }] };
    }
    // Tổng hợp theo từ
    if (/GROUP BY e\.word/i.test(sql)) {
      return { rows: fake.aggregated.get(params[0]) ?? [] };
    }
    // Tiêu đề bài
    if (/SELECT id, title FROM practice_articles/i.test(sql)) {
      return { rows: (params[0] as string[]).filter((id) => fake.titles.has(id)).map((id) => ({ id, title: fake.titles.get(id) })) };
    }
    // Từ resolve được vào dataset (drillWords)
    if (/UNION/i.test(sql) && /word_definitions/i.test(sql)) {
      return { rows: (params[0] as string[]).filter((w) => fake.resolvable.has(w)).map((w) => ({ hit: w })) };
    }
    // Tra cấp CEFR theo lô
    if (/SELECT word, cefr_level, cefr_suggested FROM word_definitions/i.test(sql)) {
      return {
        rows: (params[0] as string[])
          .filter((w) => fake.defs.has(w))
          .map((w) => ({ word: w, cefr_level: fake.defs.get(w)!.cefr_level, cefr_suggested: fake.defs.get(w)!.cefr_suggested })),
      };
    }
    // Dạng quá khứ qua word_forms
    if (/SELECT form, lemma FROM word_forms/i.test(sql)) {
      const forms = params[0] as string[];
      return { rows: fake.forms.filter((r) => forms.includes(r.form)) };
    }
    // Ánh xạ headword theo lô (đợt vá drill-FK): từ có mục trong
    // word_definitions — phục vụ cả truy vấn trực tiếp lẫn truy
    // vấn kiểm lemma của fetchHeadwordMap.
    if (/SELECT word FROM word_definitions WHERE word = ANY/i.test(sql)) {
      return {
        rows: (params[0] as string[])
          .filter((w) => fake.defs.has(w))
          .map((w) => ({ word: w })),
      };
    }
    // Cấu hình cấp đang học
    if (/SELECT cefr_levels FROM vocab_study_settings/i.test(sql)) {
      return { rows: [{ cefr_levels: ['A1', 'A2', 'B1', 'B2', 'C1'] }] };
    }
    // Bổ sung drill từ dataset — test này không dùng (bằng chứng đã đủ)
    if (/FROM word_forms wf/i.test(sql) || /FROM word_definitions/i.test(sql)) {
      return { rows: [] };
    }
    // Số attempt mới kể từ mốc (cờ stale)
    if (/COUNT\(DISTINCT attempt_id\)::int AS n/i.test(sql)) {
      if (fake.attemptTimes.length > 0) {
        const since = new Date(params[1] as any).getTime();
        return { rows: [{ n: fake.attemptTimes.filter((t) => t.getTime() > since).length }] };
      }
      return { rows: [{ n: fake.newAttemptsSince }] };
    }
    // Bộ đếm force — trần ngày (INP-04): force_count của (profile, ngày)
    if (/SELECT force_count FROM typing_diagnosis_force_usage/i.test(sql)) {
      const entry = fake.forceUsage.get(`${params[0]}|${params[1]}`);
      return { rows: entry ? [{ force_count: entry.force_count }] : [] };
    }
    // Bộ đếm force — cooldown (INP-04): mốc force gần nhất qua MỌI ngày của profile
    if (/MAX\(last_forced_at\)/i.test(sql)) {
      let max: Date | null = null;
      for (const [key, entry] of fake.forceUsage) {
        if (!key.startsWith(`${params[0]}|`)) continue;
        if (entry.last_forced_at && (!max || entry.last_forced_at > max)) {
          max = entry.last_forced_at;
        }
      }
      return { rows: [{ last_forced_at: max }] };
    }
    // Ghi đếm force (INP-04): UPSERT chỉ chạy khi force sinh lại thật
    if (/INSERT INTO typing_diagnosis_force_usage/i.test(sql)) {
      const key = `${params[0]}|${params[1]}`;
      const entry = fake.forceUsage.get(key) ?? { force_count: 0, last_forced_at: null as Date | null };
      entry.force_count += 1;
      entry.last_forced_at = new Date();
      fake.forceUsage.set(key, entry);
      return { rows: [] };
    }
    // Đọc bản chẩn đoán theo (profile, cửa sổ, kỳ)
    if (/FROM typing_error_diagnoses/i.test(sql) && /window_days = \$2/i.test(sql)) {
      const row = fake.diagnoses
        .filter((d) => d.profile_id === params[0] && d.window_days === params[1] && d.period_end === params[2])
        .sort((a, b) => b.created_at.getTime() - a.created_at.getTime())[0];
      return { rows: row ? [row] : [] };
    }
    // Đọc bản chẩn đoán ready mới nhất của profile
    if (/FROM typing_error_diagnoses/i.test(sql)) {
      const row = fake.diagnoses
        .filter((d) => d.profile_id === params[0])
        .sort((a, b) => b.created_at.getTime() - a.created_at.getTime())[0];
      return { rows: row ? [row] : [] };
    }
    // Ghi chẩn đoán (upsert theo UNIQUE kỳ)
    if (/INSERT INTO typing_error_diagnoses/i.test(sql)) {
      fake.inserts.push(params);
      const row: DiagRow = {
        id: `diag-${fake.nextId++}`,
        profile_id: params[0],
        window_days: params[1],
        period_end: params[2],
        source: 'rules',
        prompt_version: null,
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

// ─── Tiện ích gọi handler (mẫu đợt 1) ────────────────────────

function makeRes(): Response & Record<string, any> {
  return {
    status: vi.fn().mockReturnThis(),
    json: vi.fn().mockReturnThis(),
    send: vi.fn().mockReturnThis(),
    cookie: vi.fn().mockReturnThis(),
    clearCookie: vi.fn().mockReturnThis(),
  } as unknown as Response & Record<string, any>;
}

function bodyOf(res: Record<string, any>): any {
  const calls = res.json.mock.calls;
  return calls.length ? calls[calls.length - 1][0] : undefined;
}

function statusOf(res: Record<string, any>): number {
  const calls = res.status.mock.calls;
  return calls.length ? calls[calls.length - 1][0] : 200;
}

type Handler = (req: Request, res: Response) => Promise<void> | void;

async function diagnosisHandler(method: 'get' | 'post'): Promise<Handler> {
  const practiceRoute = await import('../../routes/practice.route');
  const layer = (practiceRoute.default as any).stack.find(
    (s: any) => s.route?.path === '/stats/error-diagnosis' && s.route?.methods?.[method],
  );
  const handler = layer?.route?.stack?.slice(-1)[0]?.handle as Handler | undefined;
  if (!handler) throw new Error(`Không tìm thấy handler ${method.toUpperCase()} /stats/error-diagnosis`);
  return handler;
}

function diagReq(profileId: string, body: Record<string, unknown> = {}): Request {
  return {
    params: {},
    body,
    profileId,
    accountId: 'acc-tt02-diag',
    cookies: {},
    headers: {},
  } as unknown as Request;
}

beforeEach(() => {
  vi.mocked(pool.query).mockReset();
  vi.mocked(pool.connect).mockReset();
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

// ════════════════════════════════════════════════════════════
// 1. Chưa đủ dữ liệu → insufficient kèm tiến độ thật
// ════════════════════════════════════════════════════════════

describe('error-diagnosis — chưa đủ dữ liệu', () => {
  it('GET trả insufficient với bộ đếm của cửa sổ 28 ngày (tiến độ cao nhất)', async () => {
    const fake = freshFake();
    installFakeDb(fake);
    const handler = await diagnosisHandler('get');
    const res = makeRes();

    await handler(diagReq(PROFILE_B), res);

    expect(statusOf(res)).toBe(200);
    const body = bodyOf(res);
    expect(body.status).toBe('insufficient');
    expect(body.gate).toMatchObject({
      attempts: 2,
      wrongOccurrences: 20,
      distinctWrongWords: 8,
      thresholds: { attempts: 3, wrongOccurrences: 30, distinctWrongWords: 10 },
      passed: false,
    });
    expect(body.diagnosis).toBeNull();
  });

  it('POST cũng trả insufficient 200 và KHÔNG lưu bản chẩn đoán nào', async () => {
    const fake = freshFake();
    installFakeDb(fake);
    const handler = await diagnosisHandler('post');
    const res = makeRes();

    await handler(diagReq(PROFILE_B, {}), res);

    expect(statusOf(res)).toBe(200);
    expect(bodyOf(res).status).toBe('insufficient');
    expect(fake.inserts).toHaveLength(0);
    expect(fake.diagnoses).toHaveLength(0);
  });
});

// ════════════════════════════════════════════════════════════
// 2. Đủ dữ liệu → sinh thuần luật, lưu, đọc lại; cache + force
// ════════════════════════════════════════════════════════════

describe('error-diagnosis — sinh chẩn đoán thuần luật + cache theo kỳ', () => {
  it('POST sinh chẩn đoán PAST_ED thuần luật, lưu DB, trả 201', async () => {
    const fake = freshFake();
    installFakeDb(fake);
    const handler = await diagnosisHandler('post');
    const res = makeRes();

    await handler(diagReq(PROFILE_A, {}), res);

    expect(statusOf(res)).toBe(201);
    const body = bodyOf(res);
    expect(body.status).toBe('ready');
    expect(body.cached).toBe(false);
    expect(body.gate).toMatchObject({ attempts: 4, wrongOccurrences: 47, distinctWrongWords: 16, passed: true });
    const diag = body.diagnosis;
    expect(diag.source).toBe('rules');
    expect(diag.windowDays).toBe(7);
    expect(diag.stale).toBe(false);
    expect(diag.patterns).toHaveLength(1);
    expect(diag.patterns[0].code).toBe('PAST_ED');
    expect(diag.patterns[0].evidence.map((e: any) => e.word)).toEqual(['walked', 'decided', 'watched', 'played', 'wanted']);
    expect(diag.patterns[0].evidence[0]).toMatchObject({ word: 'walked', occurrences: 12, typedSample: 'walkd' });
    // Đợt vá drill-FK: drillWords là HEADWORD (khoá word_definitions),
    // không còn dạng bề mặt — bằng chứng ở trên giữ nguyên dạng bề mặt.
    expect(diag.patterns[0].drillWords).toEqual(['walk', 'decide', 'watch', 'play', 'want']);
    expect(diag.summary).toContain('47');

    // Đã ghi đúng một bản vào DB giả với result chứa mẫu PAST_ED
    expect(fake.inserts).toHaveLength(1);
    expect(JSON.parse(fake.inserts[0][4]).patterns[0].code).toBe('PAST_ED');
    // input_summary là toàn bộ hồ sơ (bằng chứng tái lập)
    expect(JSON.parse(fake.inserts[0][3]).gate.passed).toBe(true);
  });

  it('GET sau POST đọc lại đúng bản đã lưu (cùng id, stale: false)', async () => {
    const fake = freshFake();
    installFakeDb(fake);
    const post = await diagnosisHandler('post');
    const postRes = makeRes();
    await post(diagReq(PROFILE_A, {}), postRes);
    const savedId = bodyOf(postRes).diagnosis.id;

    const get = await diagnosisHandler('get');
    const getRes = makeRes();
    await get(diagReq(PROFILE_A), getRes);

    expect(statusOf(getRes)).toBe(200);
    const body = bodyOf(getRes);
    expect(body.status).toBe('ready');
    expect(body.diagnosis.id).toBe(savedId);
    expect(body.diagnosis.stale).toBe(false);
    expect(body.diagnosis.patterns[0].code).toBe('PAST_ED');
  });

  it('POST lần hai trong kỳ → 200 cache, không sinh lại; force → sinh lại 201', async () => {
    const fake = freshFake();
    installFakeDb(fake);
    const post = await diagnosisHandler('post');

    const res1 = makeRes();
    await post(diagReq(PROFILE_A, {}), res1);
    expect(statusOf(res1)).toBe(201);

    const res2 = makeRes();
    await post(diagReq(PROFILE_A, {}), res2);
    expect(statusOf(res2)).toBe(200);
    expect(bodyOf(res2).cached).toBe(true);
    expect(bodyOf(res2).diagnosis.id).toBe(bodyOf(res1).diagnosis.id);
    expect(fake.inserts).toHaveLength(1);

    const res3 = makeRes();
    await post(diagReq(PROFILE_A, { force: true }), res3);
    expect(statusOf(res3)).toBe(201);
    expect(bodyOf(res3).cached).toBe(false);
    expect(fake.inserts).toHaveLength(2);
  });

  it('force không phải boolean → 422 VALIDATION_ERROR, không sinh gì', async () => {
    const fake = freshFake();
    installFakeDb(fake);
    const post = await diagnosisHandler('post');
    const res = makeRes();

    await post(diagReq(PROFILE_A, { force: 'yes' }), res);

    expect(statusOf(res)).toBe(422);
    expect(bodyOf(res).error.code).toBe('VALIDATION_ERROR');
    expect(fake.inserts).toHaveLength(0);
  });
});

// ════════════════════════════════════════════════════════════
// 3. Cách ly giữa user + cờ stale
// ════════════════════════════════════════════════════════════

describe('error-diagnosis — cách ly user và stale', () => {
  it('user B không thấy chẩn đoán của user A (GET của B vẫn insufficient)', async () => {
    const fake = freshFake();
    installFakeDb(fake);
    const post = await diagnosisHandler('post');
    const resA = makeRes();
    await post(diagReq(PROFILE_A, {}), resA);
    expect(statusOf(resA)).toBe(201);

    const get = await diagnosisHandler('get');
    const resB = makeRes();
    await get(diagReq(PROFILE_B), resB);

    expect(bodyOf(resB).status).toBe('insufficient');
    expect(bodyOf(resB).diagnosis).toBeNull();
  });

  it('bản chẩn đoán của kỳ trước → GET trả stale: true', async () => {
    const fake = freshFake();
    fake.diagnoses.push({
      id: 'diag-old',
      profile_id: PROFILE_A,
      window_days: 7,
      period_end: YESTERDAY,
      source: 'rules',
      prompt_version: null,
      result: { summary: 'Bản của hôm qua', patterns: [] },
      created_at: new Date(Date.now() - 24 * 3600 * 1000),
    });
    installFakeDb(fake);
    const get = await diagnosisHandler('get');
    const res = makeRes();

    await get(diagReq(PROFILE_A), res);

    const body = bodyOf(res);
    expect(body.diagnosis.id).toBe('diag-old');
    expect(body.diagnosis.stale).toBe(true);
    expect(body.diagnosis.generatedAt).toBeTruthy();
    expect(TODAY).not.toBe(YESTERDAY);
  });
});

// ════════════════════════════════════════════════════════════
// 4. Đợt vá drill-FK: drillWords là headword + generatedAt/stale theo updated_at
// ════════════════════════════════════════════════════════════

describe('error-diagnosis — đợt vá drill-FK', () => {
  it('từ có form nhưng lemma KHÔNG có mục từ điển (gorked→gork): nằm ở bằng chứng nhưng bị loại khỏi drillWords', async () => {
    const fake = freshFake();
    fake.aggregated.set(PROFILE_A, [
      { word: 'walked', headword: 'walk', total_error_positions: 20, total_occurrences: 12, attempt_count: 3, typed_samples: ['walkd'], last_article_id: 'art-1' },
      { word: 'gorked', headword: 'gork', total_error_positions: 13, total_occurrences: 11, attempt_count: 2, typed_samples: ['gorkd'], last_article_id: null },
      { word: 'decided', headword: 'decide', total_error_positions: 15, total_occurrences: 10, attempt_count: 2, typed_samples: ['decidde'], last_article_id: 'art-1' },
      { word: 'watched', headword: 'watch', total_error_positions: 11, total_occurrences: 9, attempt_count: 2, typed_samples: ['watchd'], last_article_id: null },
      { word: 'played', headword: 'play', total_error_positions: 9, total_occurrences: 8, attempt_count: 2, typed_samples: ['playd'], last_article_id: null },
      { word: 'wanted', headword: 'want', total_error_positions: 8, total_occurrences: 8, attempt_count: 1, typed_samples: ['wantted'], last_article_id: null },
    ]);
    // 'gorked' có dòng word_forms (lemma 'gork') nhưng 'gork' KHÔNG
    // có trong fake.defs — bản cũ tính "resolve được" bằng phép hợp
    // nên sẽ đẩy 'gorked' vào drillWords (gốc lỗi FK ở production).
    fake.forms.push({ form: 'gorked', lemma: 'gork' });
    installFakeDb(fake);
    const handler = await diagnosisHandler('post');
    const res = makeRes();

    await handler(diagReq(PROFILE_A, {}), res);

    expect(statusOf(res)).toBe(201);
    const pattern = bodyOf(res).diagnosis.patterns[0];
    expect(pattern.code).toBe('PAST_ED');
    // Bằng chứng giữ NGUYÊN dạng bề mặt — kể cả gorked.
    expect(pattern.evidence.map((e: any) => e.word)).toEqual([
      'walked',
      'gorked',
      'decided',
      'watched',
      'played',
    ]);
    // drillWords: chỉ headword có mục thật, đúng thứ tự; gorked/gork vắng.
    expect(pattern.drillWords).toEqual(['walk', 'decide', 'watch', 'play', 'want']);
  });

  it('generatedAt và mốc stale bám updated_at (lần sinh lại gần nhất), không bám created_at', async () => {
    const fake = freshFake();
    const created = new Date(Date.now() - 3 * 3600 * 1000);
    const updated = new Date(Date.now() - 1 * 3600 * 1000);
    fake.diagnoses.push({
      id: 'diag-regen',
      profile_id: PROFILE_A,
      window_days: 7,
      period_end: TODAY,
      source: 'ai',
      prompt_version: 'tt02-v1',
      result: { summary: 'Bản đã được sinh lại bằng force', patterns: [] },
      created_at: created,
      updated_at: updated,
    });
    // 2 attempt có chi tiết: 1 TRƯỚC lần sinh lại gần nhất (2h
    // trước), 1 SAU (30 phút trước). Bám created_at (3h) → 2
    // attempt → stale; bám updated_at (1h) → 1 → chưa stale.
    fake.attemptTimes = [
      new Date(Date.now() - 2 * 3600 * 1000),
      new Date(Date.now() - 30 * 60 * 1000),
    ];
    installFakeDb(fake);
    const get = await diagnosisHandler('get');
    const res = makeRes();

    await get(diagReq(PROFILE_A), res);

    const body = bodyOf(res);
    expect(body.diagnosis.id).toBe('diag-regen');
    expect(body.diagnosis.generatedAt).toBe(updated.toISOString());
    expect(body.diagnosis.stale).toBe(false);
  });
});

// ════════════════════════════════════════════════════════════
// 5. INP-04: trần ngày + cooldown cho lượt force (migration 045)
// ════════════════════════════════════════════════════════════

describe('error-diagnosis — trần force (INP-04)', () => {
  it('(a) force lần 1 qua được: 201, sinh lại thật và đếm đúng 1 lượt', async () => {
    const fake = freshFake();
    installFakeDb(fake);
    const post = await diagnosisHandler('post');

    const res1 = makeRes();
    await post(diagReq(PROFILE_A, {}), res1);
    expect(statusOf(res1)).toBe(201);
    expect(fake.forceUsage.size).toBe(0); // sinh lần đầu không-force: không đếm

    const res2 = makeRes();
    await post(diagReq(PROFILE_A, { force: true }), res2);
    expect(statusOf(res2)).toBe(201);
    expect(bodyOf(res2).cached).toBe(false);
    const usage = fake.forceUsage.get(`${PROFILE_A}|${TODAY}`);
    expect(usage?.force_count).toBe(1);
    expect(usage?.last_forced_at).toBeInstanceOf(Date);
  });

  it('(b) force ngay sau đó → 429 DIAGNOSIS_FORCE_COOLDOWN, không sinh lại, không đếm thêm', async () => {
    const fake = freshFake();
    installFakeDb(fake);
    const post = await diagnosisHandler('post');

    const res1 = makeRes();
    await post(diagReq(PROFILE_A, { force: true }), res1);
    expect(statusOf(res1)).toBe(201);
    expect(fake.inserts).toHaveLength(1);

    const res2 = makeRes();
    await post(diagReq(PROFILE_A, { force: true }), res2);
    expect(statusOf(res2)).toBe(429);
    expect(bodyOf(res2).error.code).toBe('DIAGNOSIS_FORCE_COOLDOWN');
    expect(bodyOf(res2).error.message).toContain('phút');
    expect(fake.inserts).toHaveLength(1);
    expect(fake.forceUsage.get(`${PROFILE_A}|${TODAY}`)?.force_count).toBe(1);
  });

  it('(c) đã chạm 5 lần force/ngày → 429 DIAGNOSIS_FORCE_DAILY_LIMIT', async () => {
    const fake = freshFake();
    // last_forced_at 2 giờ trước: cooldown đã qua, chỉ trần ngày chặn.
    fake.forceUsage.set(`${PROFILE_A}|${TODAY}`, {
      force_count: 5,
      last_forced_at: new Date(Date.now() - 2 * 3600 * 1000),
    });
    installFakeDb(fake);
    const post = await diagnosisHandler('post');
    const res = makeRes();

    await post(diagReq(PROFILE_A, { force: true }), res);

    expect(statusOf(res)).toBe(429);
    expect(bodyOf(res).error.code).toBe('DIAGNOSIS_FORCE_DAILY_LIMIT');
    expect(fake.inserts).toHaveLength(0);
    expect(fake.forceUsage.get(`${PROFILE_A}|${TODAY}`)?.force_count).toBe(5);
  });

  it('(d) không-force vẫn trả cache như cũ kể cả khi đã chạm trần force', async () => {
    const fake = freshFake();
    installFakeDb(fake);
    const post = await diagnosisHandler('post');

    const res1 = makeRes();
    await post(diagReq(PROFILE_A, {}), res1);
    expect(statusOf(res1)).toBe(201);

    // Chạm trần force (đếm đủ 5 + vừa force xong) — đường không-force không được bị chặn.
    fake.forceUsage.set(`${PROFILE_A}|${TODAY}`, {
      force_count: 5,
      last_forced_at: new Date(),
    });

    const res2 = makeRes();
    await post(diagReq(PROFILE_A, {}), res2);
    expect(statusOf(res2)).toBe(200);
    expect(bodyOf(res2).cached).toBe(true);
    expect(bodyOf(res2).diagnosis.id).toBe(bodyOf(res1).diagnosis.id);
    expect(fake.inserts).toHaveLength(1);
  });

  it('(e) gate chưa qua + force → vẫn 200 insufficient, không bị trần/cooldown chặn', async () => {
    const fake = freshFake();
    // PROFILE_B chưa đủ dữ liệu nhưng bộ đếm force đã chạm cả hai chốt.
    fake.forceUsage.set(`${PROFILE_B}|${TODAY}`, {
      force_count: 5,
      last_forced_at: new Date(),
    });
    installFakeDb(fake);
    const post = await diagnosisHandler('post');
    const res = makeRes();

    await post(diagReq(PROFILE_B, { force: true }), res);

    expect(statusOf(res)).toBe(200);
    expect(bodyOf(res).status).toBe('insufficient');
    expect(bodyOf(res).error).toBeUndefined();
    expect(fake.inserts).toHaveLength(0);
    expect(fake.forceUsage.get(`${PROFILE_B}|${TODAY}`)?.force_count).toBe(5);
  });
});
