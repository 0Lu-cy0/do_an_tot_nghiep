/**
 * Lớp thẻ kỳ thi/học thuật (đợt ÁP BẰNG CHỨNG + LỚP THẺ, 2026-10-24):
 *
 * - Danh mục thẻ: đúng 31 khoá (cambridge, business, academic, ielts
 *   + ngsl, ngsl-1..ngsl-5, nawl từ đợt duyệt từ điển 2026-10-28
 *   + 20 thẻ topic:* từ đợt Phòng Nối Từ theo chủ đề 2026-10-28);
 *   toeic KHÔNG phải khoá hợp lệ (hoãn vì nguồn yếu).
 * - GET /tags (service getTags): trả đủ 31 thẻ kèm nhãn/mô tả và
 *   wordCount đọc từ word_tags; thẻ chưa có từ → 0.
 * - POST /sessions với sources.tags: validate 422 khi thẻ lạ/mảng
 *   rỗng/không phải mảng; khi hợp lệ, tiểu nguồn thẻ chạy trong
 *   Nhóm 5 — SAU các nguồn cá nhân, TRƯỚC lấp đầy theo cấp CEFR —
 *   chỉ lấy từ chưa gặp mang thẻ, trừ liều mới, ghi vào source_config.
 *   Không truyền tags → truy vấn thẻ không hề được phát ra.
 * - Payload cộng `tags`: card của item phiên học (fetchWordCards) và
 *   card rút gọn của GET /words đều mang mảng khoá thẻ của từ.
 *
 * Harness DB giả định tuyến theo nội dung SQL như vocab-sessions.test.ts,
 * rút gọn cho đúng các luồng được kiểm ở đây; SQL lạ → throw.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { pool } from '../../db';

vi.mock('../../db', () => ({
  pool: {
    query: vi.fn(),
    connect: vi.fn(),
  },
}));

import { getTags, WORD_TAGS, WORD_TAG_KEYS, isWordTagKey } from '../../services/wordTags';
import { createSession, fetchWordCards, listWords } from '../../services/vocabSessions';

const PROF = 'prof-tags-a';

const SETTINGS_ROW = {
  new_per_day: 15,
  review_ratio: 2,
  easy_max_wrong: 0,
  good_max_wrong: 3,
  hard_max_wrong: 6,
  cefr_levels: ['A1', 'A2', 'B1', 'B2', 'C1'],
};

const CARD_ROWS: Record<string, any> = {
  analyse: {
    word: 'analyse', phonetic: null, audio_url: 'https://audio/analyse.mp3',
    definitions: [{ pos: 'verb', meaning_en: 'to examine', meaning_vi: 'phân tích' }],
    cefr_level: 'B2', family_root: null, forms_list: [], tags_list: ['academic', 'ielts'],
  },
  concept: {
    word: 'concept', phonetic: null, audio_url: null,
    definitions: [{ pos: 'noun', meaning_en: 'an idea', meaning_vi: 'khái niệm' }],
    cefr_level: 'B2', family_root: null, forms_list: [], tags_list: ['academic'],
  },
  zebra: {
    word: 'zebra', phonetic: null, audio_url: null,
    definitions: [{ pos: 'noun', meaning_en: 'an animal', meaning_vi: 'ngựa vằn' }],
    cefr_level: 'A2', family_root: null, forms_list: [], tags_list: [],
  },
};

interface FakeState {
  sessionRow: any | null;
  insertedItems: any[];
  sourceConfig: any | null;
  tagPickParams: any[] | null;
  tagCounts: Array<{ tag: string; n: number }>;
}

let state: FakeState;

function fakeQuery(sqlRaw: string, params: any[] = []): Promise<{ rows: any[] }> {
  const sql = String(sqlRaw);
  if (/^(BEGIN|COMMIT|ROLLBACK)\b/i.test(sql)) return Promise.resolve({ rows: [] });

  if (sql.includes('INSERT INTO vocab_study_sessions')) {
    state.sessionRow = {
      id: params[0], profile_id: PROF, study_date: params[2], status: 'in_progress',
      new_quota: params[3], review_quota: params[4], source_config: params[5],
      current_position: 0, total_items: params[6],
    };
    state.sourceConfig = JSON.parse(params[5]);
    return Promise.resolve({ rows: [] });
  }
  if (sql.includes('INSERT INTO vocab_session_items')) {
    state.insertedItems.push({
      id: params[0], session_id: params[1], word: params[3], item_kind: params[4],
      position: params[5], stage: params[6], status: params[7], is_retry: false,
      wrong_times: 0, grade: null, sentence: params[8], article_id: params[9],
      self_rating: null, duration_ms: 0,
    });
    return Promise.resolve({ rows: [] });
  }
  if (sql.includes('INSERT INTO vocab_study_settings')) return Promise.resolve({ rows: [] });
  if (sql.includes('FROM vocab_study_settings')) return Promise.resolve({ rows: [SETTINGS_ROW] });

  if (sql.includes('FROM vocab_session_items i')) return Promise.resolve({ rows: [] }); // doneToday
  if (sql.includes('FROM vocab_session_items')) {
    return Promise.resolve({ rows: [...state.insertedItems].sort((a, b) => a.position - b.position) });
  }

  if (sql.includes('FROM vocab_study_sessions')) {
    if (sql.includes("status = 'completed'")) return Promise.resolve({ rows: [{ n: 0 }] });
    if (sql.includes("status = 'in_progress'")) return Promise.resolve({ rows: [] });
    return Promise.resolve({ rows: state.sessionRow ? [state.sessionRow] : [] });
  }

  if (sql.includes('FROM vocab_lookup_events')) return Promise.resolve({ rows: [] });
  if (sql.includes('FROM practice_articles')) return Promise.resolve({ rows: [] });
  // Các truy vấn Nhóm 5 + thẻ từ PHẢI xét trước nhánh user_vocabularies uv
  // của listWords: chúng cũng chứa "FROM user_vocabularies uv" trong
  // mệnh đề NOT EXISTS (thẻ user) nhưng đích chính là word_definitions.
  if (sql.includes('FROM word_tags wt')) {
    state.tagPickParams = params;
    return Promise.resolve({ rows: [{ word: 'analyse' }, { word: 'concept' }] });
  }
  if (sql.includes('FROM word_tags') && sql.includes('GROUP BY tag')) {
    return Promise.resolve({ rows: state.tagCounts });
  }
  if (sql.includes('wd.cefr_level = ANY')) {
    return Promise.resolve({ rows: [{ word: 'zebra' }] });
  }
  if (sql.includes('forms_list')) {
    const words = params[0] as string[];
    return Promise.resolve({ rows: words.map((w) => CARD_ROWS[w]).filter(Boolean) });
  }
  if (sql.includes('FROM user_vocabularies uv')) {
    if (sql.includes('COUNT(')) return Promise.resolve({ rows: [{ n: 1 }] });
    return Promise.resolve({
      rows: [{
        word: 'apple', learning_state: 'LEARNING', is_saved: false, due_at: null,
        reps: 1, wrong_total: 0, mastered_at: null, phonetic: '/ˈæp.əl/',
        cefr_level: 'A1', meaning_vi: 'quả táo', tags_list: ['cambridge'],
      }],
    });
  }
  if (sql.includes('FROM user_vocabularies')) {
    if (sql.includes('wrong_total > 0')) return Promise.resolve({ rows: [] });
    return Promise.resolve({ rows: [] }); // ôn đến hạn + đã thuộc: trống
  }

  throw new Error(`SQL không ngờ trong DB giả: ${sql}`);
}

beforeEach(() => {
  state = { sessionRow: null, insertedItems: [], sourceConfig: null, tagPickParams: null, tagCounts: [] };
  vi.mocked(pool.query).mockReset();
  vi.mocked(pool.query).mockImplementation(fakeQuery as any);
  vi.mocked(pool.connect).mockReset();
  vi.mocked(pool.connect).mockResolvedValue({ query: fakeQuery, release: vi.fn() } as any);
});

describe('danh mục thẻ', () => {
  it('đúng 31 khoá theo thứ tự: 4 thẻ cũ, nhóm NGSL/NAWL, rồi 20 thẻ chủ đề — không có toeic', () => {
    // 11 → 31 từ đợt Phòng Nối Từ theo chủ đề (thiết kế mục 5): cộng
    // 20 thẻ topic:* theo taxonomy của WORDCHAIN-TOPIC-DATA-ROUND.md.
    expect(WORD_TAG_KEYS).toEqual([
      'cambridge', 'business', 'academic', 'ielts',
      'ngsl', 'ngsl-1', 'ngsl-2', 'ngsl-3', 'ngsl-4', 'ngsl-5', 'nawl',
      'topic:family', 'topic:education', 'topic:work', 'topic:food',
      'topic:health', 'topic:sports', 'topic:travel', 'topic:animals',
      'topic:plants', 'topic:nature', 'topic:weather', 'topic:home',
      'topic:clothing', 'topic:money', 'topic:technology',
      'topic:entertainment', 'topic:emotions', 'topic:science',
      'topic:society', 'topic:language',
    ]);
    expect(WORD_TAGS).toHaveLength(31);
    expect(WORD_TAGS.every((t) => t.label.length > 0 && t.description.length > 0)).toBe(true);
    expect(isWordTagKey('ielts')).toBe(true);
    expect(isWordTagKey('toeic')).toBe(false);
    expect(isWordTagKey('IELTS')).toBe(false);
    expect(isWordTagKey(42)).toBe(false);
  });

  it('20 thẻ chủ đề mang group "Chủ đề" (gồm science/technology); thẻ cũ không đặt group', () => {
    const topics = WORD_TAGS.filter((t) => t.key.startsWith('topic:'));
    expect(topics).toHaveLength(20);
    expect(topics.every((t) => t.group === 'Chủ đề')).toBe(true);
    expect(isWordTagKey('topic:science')).toBe(true);
    expect(isWordTagKey('topic:technology')).toBe(true);
    expect(isWordTagKey('topic:unknown')).toBe(false);
    expect(WORD_TAGS.filter((t) => !t.key.startsWith('topic:')).every((t) => t.group === undefined)).toBe(true);
  });

  it('isWordTagKey nhận đủ 7 khoá mới NGSL/NAWL', () => {
    for (const key of ['ngsl', 'ngsl-1', 'ngsl-2', 'ngsl-3', 'ngsl-4', 'ngsl-5', 'nawl']) {
      expect(isWordTagKey(key)).toBe(true);
    }
    expect(isWordTagKey('ngsl-6')).toBe(false);
    expect(isWordTagKey('ngsl1')).toBe(false);
  });
});

describe('GET /api/vocab/tags (service getTags)', () => {
  it('trả đủ 31 thẻ với wordCount từ word_tags, thẻ trống = 0', async () => {
    state.tagCounts = [
      { tag: 'cambridge', n: 2502 },
      { tag: 'ielts', n: 523 },
      { tag: 'ngsl', n: 2809 },
      { tag: 'ngsl-1', n: 560 },
      { tag: 'ngsl-5', n: 569 },
      { tag: 'nawl', n: 937 },
      { tag: 'topic:animals', n: 473 },
    ];
    const r = await getTags();
    expect(r.status).toBe(200);
    expect(r.body.tags.map((t: any) => t.key)).toEqual([
      'cambridge', 'business', 'academic', 'ielts',
      'ngsl', 'ngsl-1', 'ngsl-2', 'ngsl-3', 'ngsl-4', 'ngsl-5', 'nawl',
      'topic:family', 'topic:education', 'topic:work', 'topic:food',
      'topic:health', 'topic:sports', 'topic:travel', 'topic:animals',
      'topic:plants', 'topic:nature', 'topic:weather', 'topic:home',
      'topic:clothing', 'topic:money', 'topic:technology',
      'topic:entertainment', 'topic:emotions', 'topic:science',
      'topic:society', 'topic:language',
    ]);
    const byKeyTopic = Object.fromEntries(r.body.tags.map((t: any) => [t.key, t]));
    expect(byKeyTopic['topic:animals'].wordCount).toBe(473);
    expect(byKeyTopic['topic:animals'].group).toBe('Chủ đề');
    expect(byKeyTopic['topic:food'].wordCount).toBe(0);
    expect(byKeyTopic.cambridge.group).toBeUndefined();
    const byKey = Object.fromEntries(r.body.tags.map((t: any) => [t.key, t]));
    expect(byKey.cambridge.wordCount).toBe(2502);
    expect(byKey.ielts.wordCount).toBe(523);
    expect(byKey.business.wordCount).toBe(0);
    expect(byKey.academic.wordCount).toBe(0);
    expect(byKey.cambridge.label).toBe('Cambridge');
    // Thẻ mới: wordCount lấy từ dữ liệu mock, thẻ chưa có dòng đếm = 0.
    expect(byKey.ngsl.wordCount).toBe(2809);
    expect(byKey['ngsl-1'].wordCount).toBe(560);
    expect(byKey['ngsl-5'].wordCount).toBe(569);
    expect(byKey.nawl.wordCount).toBe(937);
    expect(byKey['ngsl-2'].wordCount).toBe(0);
    expect(byKey['ngsl-3'].wordCount).toBe(0);
    expect(byKey['ngsl-4'].wordCount).toBe(0);
  });
});

describe('POST /sessions — validate nguồn thẻ', () => {
  it('thẻ lạ (toeic) → 422', async () => {
    const r = await createSession(PROF, { sources: { tags: ['toeic'] } });
    expect(r.status).toBe(422);
    expect(r.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('tags rỗng hoặc không phải mảng → 422', async () => {
    expect((await createSession(PROF, { sources: { tags: [] } })).status).toBe(422);
    expect((await createSession(PROF, { sources: { tags: 'ielts' } })).status).toBe(422);
  });
});

describe('POST /sessions — trộn gói với nguồn thẻ', () => {
  it('từ mang thẻ được chọn vào gói TRƯỚC lấp đầy CEFR, kind=new, source_config ghi tags', async () => {
    const r = await createSession(PROF, { sources: { tags: ['ielts', 'ielts'] } });
    expect(r.status).toBe(201);
    // Khử trùng thẻ khi validate: truy vấn tiểu nguồn nhận đúng ['ielts'].
    expect(state.tagPickParams?.[0]).toEqual(['ielts']);
    // Thứ tự gói: analyse + concept (thẻ) rồi mới zebra (lấp đầy theo cấp).
    expect(state.insertedItems.map((i) => i.word)).toEqual(['analyse', 'concept', 'zebra']);
    expect(state.insertedItems.every((i) => i.item_kind === 'new')).toBe(true);
    expect(state.sourceConfig.tags).toEqual(['ielts']);
    // Card của item mang tags của từ.
    const items = r.body.items;
    expect(items.find((i: any) => i.word === 'analyse').card.tags).toEqual(['academic', 'ielts']);
    expect(items.find((i: any) => i.word === 'concept').card.tags).toEqual(['academic']);
    expect(items.find((i: any) => i.word === 'zebra').card.tags).toEqual([]);
  });

  it('không truyền tags → không phát truy vấn tiểu nguồn thẻ, source_config.tags = null', async () => {
    const r = await createSession(PROF, {});
    expect(r.status).toBe(201);
    expect(state.tagPickParams).toBeNull();
    expect(state.insertedItems.map((i) => i.word)).toEqual(['zebra']);
    expect(state.sourceConfig.tags).toBeNull();
  });
});

describe('payload cộng tags', () => {
  it('fetchWordCards: card có tags từ tags_list; thiếu cột → []', async () => {
    const q = {
      query: async () => ({
        rows: [
          { ...CARD_ROWS.analyse },
          { word: 'plain', phonetic: null, audio_url: null, definitions: [], cefr_level: null, family_root: null, forms_list: [] },
        ],
      }),
    };
    const cards = await fetchWordCards(q as any, ['analyse', 'plain']);
    expect(cards.get('analyse')!.tags).toEqual(['academic', 'ielts']);
    expect(cards.get('plain')!.tags).toEqual([]);
  });

  it('GET /words: card rút gọn mang tags', async () => {
    const r = await listWords(PROF, { book: 'learning' });
    expect(r.status).toBe(200);
    expect(r.body.items[0].card).toEqual({
      word: 'apple',
      phonetic: '/ˈæp.əl/',
      cefr_level: 'A1',
      cefr_suggested: false,
      meaning_vi: 'quả táo',
      tags: ['cambridge'],
    });
  });
});
