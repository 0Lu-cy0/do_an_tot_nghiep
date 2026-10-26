/**
 * Test ôn bù ngày trống (TT-01, đợt học TypeWords vòng 2 — 2026-10-26):
 *
 * - validateSettingsPatch/rowToSettings cho trường mới
 *   fillReviewEnabled (chỉ nhận boolean; cột thiếu → false).
 * - shouldFillReview (điều kiện thuần): chỉ kích hoạt khi gói trộn
 *   thường RỖNG và công tắc BẬT.
 * - createSession với pool giả theo kịch bản:
 *   (a) tắt công tắc + gói rỗng → giữ nguyên 409 EMPTY_PACKAGE.
 *   (b) bật + gói rỗng + có kho đã học → phiên 201 với
 *       source_config.fillReview = true, newQuota = 0, mọi item
 *       kind 'review', số item bị trần bởi liều ngày (newPerDay).
 *   (c) bật + còn từ đến hạn → phiên thường (không fillReview),
 *       từ ôn bù KHÔNG chen vào.
 *   (d) bật + gói rỗng + kho đã học cũng rỗng → vẫn 409.
 *   (e) phiên phụ (đã hoàn thành phiên chính hôm nay) + bật → lắp
 *       bù được, source_config mang cả supplementary + fillReview.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { pool } from '../../db';
import { createSession, shouldFillReview } from '../../services/vocabSessions';
import { rowToSettings, validateSettingsPatch } from '../../services/vocab';

vi.mock('../../db', () => ({
  pool: {
    query: vi.fn(),
    connect: vi.fn(),
  },
}));

const PROF = 'prof-fill-a';

interface FakeState {
  settingsRow: Record<string, unknown>;
  completedToday: number;
  dueWords: string[];
  masteredWords: string[];
  lookupEvents: Array<Record<string, unknown>>;
  wrongWords: string[];
  cefrWords: string[];
  fillWords: string[];
  sessions: Array<Record<string, any>>;
  items: Array<Record<string, any>>;
}

function baseSettings(fillEnabled: boolean): Record<string, unknown> {
  return {
    new_per_day: 2,
    review_ratio: 2,
    easy_max_wrong: 0,
    good_max_wrong: 3,
    hard_max_wrong: 6,
    cefr_levels: ['A1'],
    current_level: null,
    fill_review_enabled: fillEnabled,
  };
}

function freshState(fillEnabled: boolean): FakeState {
  return {
    settingsRow: baseSettings(fillEnabled),
    completedToday: 0,
    dueWords: [],
    masteredWords: [],
    lookupEvents: [],
    wrongWords: [],
    cefrWords: [],
    fillWords: [],
    sessions: [],
    items: [],
  };
}

let state: FakeState;

function makeFakeQuery(st: FakeState) {
  return async (sqlRaw: string, params: unknown[] = []): Promise<{ rows: any[] }> => {
    const sql = sqlRaw.replace(/\s+/g, ' ');
    if (/^(BEGIN|COMMIT|ROLLBACK)/.test(sql)) return { rows: [] };
    if (/INSERT INTO vocab_study_settings/.test(sql)) return { rows: [] };
    if (/FROM vocab_study_settings/.test(sql)) return { rows: [st.settingsRow] };

    // createSession — đếm phiên completed hôm nay + phiên mở
    if (/COUNT\(\*\)::int AS n FROM vocab_study_sessions/.test(sql)) {
      return { rows: [{ n: st.completedToday }] };
    }
    if (/FROM vocab_study_sessions/.test(sql) && /status = 'in_progress'/.test(sql)) {
      return { rows: st.sessions.filter((s) => s.status === 'in_progress') };
    }
    if (/INSERT INTO vocab_study_sessions/.test(sql)) {
      const [id, profileId, studyDate, newQuota, reviewQuota, sourceConfig, totalItems] = params as any[];
      st.sessions.push({
        id,
        profile_id: profileId,
        study_date: studyDate,
        status: 'in_progress',
        new_quota: newQuota,
        review_quota: reviewQuota,
        source_config: JSON.parse(sourceConfig as string),
        current_position: 0,
        total_items: totalItems,
        started_at: new Date(),
        completed_at: null,
      });
      return { rows: [] };
    }
    if (/FROM vocab_study_sessions WHERE id = \$1/.test(sql)) {
      const row = st.sessions.find((s) => s.id === params[0]);
      return { rows: row ? [row] : [] };
    }

    // doneToday (item đã chốt trong phiên completed hôm nay)
    if (/SELECT DISTINCT i\.word FROM vocab_session_items/.test(sql)) return { rows: [] };

    // Hàng đợi học: nhóm 1 (đến hạn) / mastered / nhóm 3 (hay sai) / ôn bù
    if (/FROM user_vocabularies/.test(sql) && /ORDER BY random\(\)/.test(sql)) {
      const limit = params[1] as number;
      return { rows: st.fillWords.slice(0, limit).map((word) => ({ word })) };
    }
    if (/FROM user_vocabularies/.test(sql) && /due_at <= now\(\)/.test(sql)) {
      const limit = params[1] as number;
      return { rows: st.dueWords.slice(0, limit).map((word) => ({ word })) };
    }
    if (/FROM user_vocabularies/.test(sql) && /learning_state = 'MASTERED'/.test(sql)) {
      return { rows: st.masteredWords.map((word) => ({ word })) };
    }
    if (/FROM user_vocabularies/.test(sql) && /wrong_total > 0/.test(sql)) {
      return { rows: st.wrongWords.map((word) => ({ word })) };
    }
    if (/SELECT word FROM user_vocabularies WHERE profile_id/.test(sql)) return { rows: [] };

    if (/FROM vocab_lookup_events/.test(sql)) return { rows: st.lookupEvents };
    if (/UPDATE vocab_lookup_events/.test(sql)) return { rows: [] };
    if (/FROM practice_articles/.test(sql)) return { rows: [] };

    // Nhóm 5 CEFR (phân biệt với fetchWordCards bằng cefr_level = ANY)
    if (/FROM word_definitions wd/.test(sql) && /wd\.cefr_level = ANY/.test(sql)) {
      const limit = params[3] as number;
      return { rows: st.cefrWords.slice(0, limit).map((word) => ({ word })) };
    }
    if (/FROM word_definitions wd/.test(sql) && /wd\.word = ANY/.test(sql)) {
      const words = params[0] as string[];
      return {
        rows: words.map((word) => ({
          word,
          phonetic: null,
          audio_url: null,
          definitions: [],
          cefr_level: 'A1',
          cefr_suggested: false,
          family_root: null,
          forms_list: [],
          tags_list: [],
        })),
      };
    }

    if (/INSERT INTO vocab_session_items/.test(sql)) {
      const [id, sessionId, profileId, word, kind, position, stage, status, sentence, articleId] =
        params as any[];
      st.items.push({
        id,
        session_id: sessionId,
        profile_id: profileId,
        word,
        item_kind: kind,
        position,
        stage,
        status,
        is_retry: false,
        wrong_times: 0,
        grade: null,
        sentence,
        article_id: articleId,
        self_rating: null,
        duration_ms: 0,
      });
      return { rows: [] };
    }
    if (/FROM vocab_session_items/.test(sql) && /ORDER BY position ASC/.test(sql)) {
      return {
        rows: st.items
          .filter((i) => i.session_id === params[0])
          .sort((a, b) => a.position - b.position),
      };
    }

    throw new Error(`Fake DB chưa hiểu SQL: ${sql.slice(0, 140)}`);
  };
}

beforeEach(() => {
  state = freshState(true);
  const fakeQuery = makeFakeQuery(state);
  vi.mocked(pool.query).mockReset();
  vi.mocked(pool.query).mockImplementation(fakeQuery as any);
  vi.mocked(pool.connect).mockReset();
  vi.mocked(pool.connect).mockResolvedValue({ query: fakeQuery, release: vi.fn() } as any);
});

describe('validateSettingsPatch / rowToSettings — fillReviewEnabled', () => {
  it('nhận boolean, từ chối kiểu khác', () => {
    const ok = validateSettingsPatch({ fillReviewEnabled: true });
    expect(ok.valid).toBe(true);
    if (ok.valid) expect(ok.patch.fillReviewEnabled).toBe(true);
    expect(validateSettingsPatch({ fillReviewEnabled: 'true' }).valid).toBe(false);
    expect(validateSettingsPatch({ fillReviewEnabled: 1 }).valid).toBe(false);
  });

  it('rowToSettings: cột true → true; cột thiếu (DB cũ) → false', () => {
    expect(rowToSettings({ ...baseSettings(true) }).fillReviewEnabled).toBe(true);
    const legacy = { ...baseSettings(false) } as Record<string, unknown>;
    delete legacy.fill_review_enabled;
    expect(rowToSettings(legacy).fillReviewEnabled).toBe(false);
  });
});

describe('shouldFillReview — điều kiện thuần', () => {
  it('chỉ true khi gói rỗng VÀ công tắc bật', () => {
    expect(shouldFillReview(0, true)).toBe(true);
    expect(shouldFillReview(0, false)).toBe(false);
    expect(shouldFillReview(3, true)).toBe(false);
  });
});

describe('createSession — ôn bù ngày trống', () => {
  it('(a) công tắc TẮT + gói rỗng → 409 EMPTY_PACKAGE như cũ, không tạo phiên', async () => {
    state = freshState(false);
    const fakeQuery = makeFakeQuery(state);
    vi.mocked(pool.query).mockImplementation(fakeQuery as any);
    vi.mocked(pool.connect).mockResolvedValue({ query: fakeQuery, release: vi.fn() } as any);

    const res = await createSession(PROF, undefined);
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('EMPTY_PACKAGE');
    expect(state.sessions).toHaveLength(0);
  });

  it('(b) công tắc BẬT + gói rỗng → phiên ôn bù: fillReview=true, newQuota=0, item review, trần = liều ngày', async () => {
    state.fillWords = ['apple', 'banana', 'cherry', 'date'];
    const res = await createSession(PROF, undefined);
    expect(res.status).toBe(201);
    expect(res.body.session.sourceConfig.fillReview).toBe(true);
    expect(res.body.session.newQuota).toBe(0);
    // newPerDay = 2 → chỉ lắp 2 từ dù kho có 4
    expect(res.body.items).toHaveLength(2);
    expect(res.body.items.every((i: any) => i.kind === 'review')).toBe(true);
    expect(res.body.items.map((i: any) => i.word)).toEqual(['apple', 'banana']);
  });

  it('(c) công tắc BẬT nhưng còn từ đến hạn → phiên thường, ôn bù không chen', async () => {
    state.dueWords = ['dueone'];
    state.fillWords = ['apple'];
    const res = await createSession(PROF, undefined);
    expect(res.status).toBe(201);
    expect(res.body.session.sourceConfig.fillReview).toBeUndefined();
    const words = res.body.items.map((i: any) => i.word);
    expect(words).toContain('dueone');
    expect(words).not.toContain('apple');
  });

  it('(d) công tắc BẬT + gói rỗng + kho đã học rỗng → vẫn 409', async () => {
    const res = await createSession(PROF, undefined);
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('EMPTY_PACKAGE');
  });

  it('(e) phiên phụ (đã xong phiên chính) + BẬT → lắp bù, mang cả supplementary + fillReview', async () => {
    state.completedToday = 1;
    state.fillWords = ['apple', 'banana'];
    const res = await createSession(PROF, undefined);
    expect(res.status).toBe(201);
    expect(res.body.session.sourceConfig.supplementary).toBe(true);
    expect(res.body.session.sourceConfig.fillReview).toBe(true);
    expect(res.body.session.newQuota).toBe(0);
    expect(res.body.items).toHaveLength(2);
  });
});
