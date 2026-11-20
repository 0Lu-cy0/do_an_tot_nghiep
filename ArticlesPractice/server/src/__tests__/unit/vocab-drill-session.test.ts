/**
 * Test hợp đồng TT-02 đợt 4 — nguồn drill cho phiên học
 * (POST /api/vocab/sessions với sources.diagnosisPattern):
 *
 * - Server tự đọc drillWords từ bản chẩn đoán ĐÃ LƯU của chính
 *   profile (typing_error_diagnoses) — client không gửi từ thô.
 * - Phiên drill: item_kind 'drill', quota mới/ôn = 0, source_config
 *   mang kind 'error_drill' + diagnosisId/patternIndex/patternCode
 *   để FE đối chiếu và để truy vấn "phiên hoàn thành hôm nay" loại
 *   trừ (drill KHÔNG trừ liều: hoàn thành drill xong, phiên chính
 *   kế tiếp vẫn nhận đủ liều mới, todayCompleted vẫn false).
 * - diagnosisId của profile khác / không tồn tại / patternIndex
 *   ngoài phạm vi / mẫu có < 3 drillWords → 422 VALIDATION_ERROR.
 * - Bất biến một-phiên-mở: đang có phiên dở → POST drill trả 200
 *   đúng phiên mở đó (chặn mềm), không tạo phiên mới.
 * - Cổng riêng của thiết kế: nộp kết quả item drill cho từ CHƯA có
 *   dòng user_vocabularies — sai ở follow cộng wrong_total qua
 *   upsert (source 'error_drill'), chốt item tự tạo thẻ + lịch
 *   FSRS, không lỗi khoá ngoại/trạng thái.
 *
 * Harness noi theo vocab-sessions.test.ts: pool bị mock bằng DB
 * giả có trạng thái định tuyến theo nội dung SQL; các truy vấn đếm
 * "phiên hoàn thành hôm nay" của DB giả PHẢN ÁNH TRUNG THỰC điều
 * kiện loại drill (source_config.kind <> 'error_drill') mà service
 * gửi xuống — nếu service bỏ điều kiện đó, test quota sẽ đỏ.
 */
import { describe, it, expect, vi, beforeAll, beforeEach } from 'vitest';
import { Request, Response } from 'express';
import { pool } from '../../db';
import { signToken } from '../../auth/jwt';
import { saigonToday } from '../../services/vocabSessions';

vi.mock('../../db', () => ({
  pool: {
    query: vi.fn(),
    connect: vi.fn(),
  },
}));

// ─── Hằng số ──────────────────────────────────────────────────

const ACC = 'acc-drill-a';
const PROF = 'prof-drill-a';
const ACC2 = 'acc-drill-b';
const PROF2 = 'prof-drill-b';
const DIAG_ID = '7c9e6679-7425-40de-944b-e07fc1fbbb12';
const DAY = 86400000;

const PROFILES: Record<string, string> = { [ACC]: PROF, [ACC2]: PROF2 };

const DEFAULT_SETTINGS_ROW = {
  new_per_day: 15,
  review_ratio: 2,
  easy_max_wrong: 0,
  good_max_wrong: 3,
  hard_max_wrong: 6,
  cefr_levels: ['A1', 'A2', 'B1', 'B2', 'C1'],
};

// ─── Từ điển giả ──────────────────────────────────────────────

interface DictWord {
  phonetic: string | null;
  audio_url: string | null;
  definitions: Array<Record<string, unknown>>;
  cefr_level: string | null;
  family_root: string | null;
}

function def(vi: string): Array<Record<string, unknown>> {
  return [{ pos: 'noun', meaning_en: `en-${vi}`, meaning_vi: vi, example: 'Example sentence.' }];
}

function freshDict(): Map<string, DictWord> {
  const audio = (w: string) => `/audio/${w}.mp3`;
  return new Map<string, DictWord>([
    ['apple', { phonetic: '/ˈæp.əl/', audio_url: audio('apple'), definitions: def('quả táo'), cefr_level: 'A1', family_root: null }],
    ['banana', { phonetic: '/bəˈnɑː.nə/', audio_url: null, definitions: def('quả chuối'), cefr_level: 'A1', family_root: null }],
    ['cat', { phonetic: '/kæt/', audio_url: audio('cat'), definitions: def('con mèo'), cefr_level: 'A1', family_root: null }],
    ['dog', { phonetic: '/dɒɡ/', audio_url: audio('dog'), definitions: def('con chó'), cefr_level: 'A1', family_root: null }],
    ['friend', { phonetic: '/frend/', audio_url: audio('friend'), definitions: def('bạn bè'), cefr_level: 'A1', family_root: null }],
    ['act', { phonetic: '/ækt/', audio_url: audio('act'), definitions: def('hành động'), cefr_level: 'A2', family_root: 'act' }],
    ['action', { phonetic: '/ˈæk.ʃən/', audio_url: audio('action'), definitions: def('hành động (danh từ)'), cefr_level: 'A2', family_root: 'act' }],
    ['actor', { phonetic: '/ˈæk.tər/', audio_url: audio('actor'), definitions: def('diễn viên'), cefr_level: 'A2', family_root: 'act' }],
    ['bird', { phonetic: '/bɜːd/', audio_url: audio('bird'), definitions: def('con chim'), cefr_level: 'A2', family_root: null }],
    ['cancel', { phonetic: '/ˈkæn.səl/', audio_url: audio('cancel'), definitions: def('huỷ bỏ'), cefr_level: 'A2', family_root: null }],
    ['active', { phonetic: '/ˈæk.tɪv/', audio_url: audio('active'), definitions: def('năng động'), cefr_level: 'B1', family_root: 'act' }],
    ['ancient', { phonetic: '/ˈeɪn.ʃənt/', audio_url: audio('ancient'), definitions: def('cổ xưa'), cefr_level: 'B2', family_root: null }],
    ['govern', { phonetic: '/ˈɡʌv.ən/', audio_url: audio('govern'), definitions: def('cai trị'), cefr_level: 'B2', family_root: null }],
    ['simmer', { phonetic: '/ˈsɪm.ər/', audio_url: audio('simmer'), definitions: def('đun nhỏ lửa'), cefr_level: 'B2', family_root: null }],
  ]);
}

// Mẫu drill của chẩn đoán seed: 5 từ A1 — mọi từ đều CHƯA có thẻ
// user_vocabularies lúc bắt đầu (đúng cổng "nộp cho từ chưa có thẻ").
const DRILL_WORDS = ['apple', 'banana', 'cat', 'dog', 'friend'];

function seedDiagnosisResult() {
  return {
    summary: 'Tóm tắt chẩn đoán giả lập cho đợt 4.',
    patterns: [
      {
        code: 'PAST_ED',
        title: 'Từ quá khứ đuôi -ed',
        description: 'Mô tả mẫu 0.',
        action: 'Hành động mẫu 0.',
        evidence: [{ word: 'apple', occurrences: 3, typedSample: 'aple' }],
        drillWords: [...DRILL_WORDS],
      },
      {
        code: 'DOUBLE_LETTER',
        title: 'Chữ đôi',
        description: 'Mô tả mẫu 1 — chỉ 2 từ luyện, dưới sàn 3.',
        action: 'Hành động mẫu 1.',
        evidence: [{ word: 'bird', occurrences: 2, typedSample: null }],
        drillWords: ['bird', 'cancel'],
      },
    ],
  };
}

// ─── Kiểu DB giả ──────────────────────────────────────────────

interface FakeCard {
  id: string;
  profile_id: string;
  word: string;
  learning_state: string;
  is_saved: boolean;
  encounter_count: number;
  last_encountered_at: Date;
  source: string | null;
  wrong_total: number;
  reps: number;
  scheduled_days: number | null;
  due_at: Date | null;
  last_review_at: Date | null;
  mastered_at: Date | null;
  fsrs_state: number;
  stability: number | null;
  difficulty: number | null;
  lapses: number;
  elapsed_days: number;
  learning_steps: number;
}

interface FakeSession {
  id: string;
  profile_id: string;
  study_date: string;
  status: string;
  new_quota: number;
  review_quota: number;
  source_config: any;
  current_position: number;
  total_items: number;
  started_at: Date;
  completed_at: Date | null;
}

interface FakeItem {
  id: string;
  session_id: string;
  profile_id: string;
  word: string;
  item_kind: string;
  position: number;
  stage: string;
  status: string;
  is_retry: boolean;
  wrong_times: number;
  grade: number | null;
  sentence: string | null;
  article_id: string | null;
  self_rating: string | null;
  duration_ms: number;
  wrong_total_all: number;
  retry_round: number;
  retry_passed: boolean | null;
}

interface FakeLog {
  vocabulary_id: string;
  game_type: string;
  wrong_times: number;
  grade: number | null;
  result: string | null;
  session_id: string | null;
  exercise_type: string | null;
  review_time: Date;
  seq: number;
}

interface FakeDiagnosis {
  id: string;
  profile_id: string;
  status: string;
  result: any;
}

interface FakeState {
  settings: Map<string, Record<string, unknown>>;
  cards: Map<string, FakeCard>;
  sessions: Map<string, FakeSession>;
  items: Map<string, FakeItem>;
  logs: FakeLog[];
  dict: Map<string, DictWord>;
  diagnoses: Map<string, FakeDiagnosis>;
  /** word_forms giả (đợt vá drill-FK): form → lemma cho ánh xạ headword. */
  forms: Array<{ form: string; lemma: string }>;
  seq: number;
}

let cardSeq = 0;

function freshState(): FakeState {
  const state: FakeState = {
    settings: new Map(),
    cards: new Map(),
    sessions: new Map(),
    items: new Map(),
    logs: [],
    dict: freshDict(),
    diagnoses: new Map(),
    forms: [],
    seq: 0,
  };
  state.diagnoses.set(DIAG_ID, {
    id: DIAG_ID,
    profile_id: PROF,
    status: 'ready',
    result: seedDiagnosisResult(),
  });
  return state;
}

function getCard(state: FakeState, word: string, profileId: string = PROF): FakeCard | undefined {
  return state.cards.get(`${profileId}|${word}`);
}

function sessionItems(state: FakeState, sessionId: string): FakeItem[] {
  return [...state.items.values()]
    .filter((i) => i.session_id === sessionId)
    .sort((a, b) => a.position - b.position);
}

/** Điều kiện loại drill khỏi đếm "phiên hoàn thành" — mô phỏng đúng SQL của service. */
function isDrillSession(s: FakeSession): boolean {
  return s.source_config?.kind === 'error_drill';
}

function createFakeQuery(state: FakeState) {
  const cardsOf = (profileId: string) =>
    [...state.cards.values()].filter((c) => c.profile_id === profileId);

  const upsertCard = (profileId: string, word: string, init: Partial<FakeCard>): FakeCard => {
    const key = `${profileId}|${word}`;
    let card = state.cards.get(key);
    if (!card) {
      card = {
        id: `card-${++cardSeq}`,
        profile_id: profileId,
        word,
        learning_state: 'NEW',
        is_saved: false,
        encounter_count: 1,
        last_encountered_at: new Date(),
        source: null,
        wrong_total: 0,
        reps: 0,
        scheduled_days: null,
        due_at: null,
        last_review_at: null,
        mastered_at: null,
        fsrs_state: 0,
        stability: null,
        difficulty: null,
        lapses: 0,
        elapsed_days: 0,
        learning_steps: 0,
        ...init,
      };
      state.cards.set(key, card);
    }
    return card;
  };

  return async (sqlRaw: string, params: any[] = []) => {
    const sql = String(sqlRaw).replace(/\s+/g, ' ').trim();

    if (/^(BEGIN|COMMIT|ROLLBACK)\b/i.test(sql)) return { rows: [] };

    // ── auth ──
    if (/token_version/i.test(sql)) {
      return { rows: PROFILES[params[0]] ? [{ token_version: 0 }] : [] };
    }
    if (/SELECT id FROM profiles WHERE account_id/i.test(sql)) {
      const id = PROFILES[params[0]];
      return { rows: id ? [{ id }] : [] };
    }

    // ── settings ──
    if (/INSERT INTO vocab_study_settings/i.test(sql)) {
      if (!state.settings.has(params[0])) {
        state.settings.set(params[0], { ...DEFAULT_SETTINGS_ROW });
      }
      return { rows: [] };
    }
    if (/FROM vocab_study_settings/i.test(sql)) {
      const row = state.settings.get(params[0]);
      return { rows: row ? [row] : [] };
    }

    // ── chẩn đoán TT-02 (chỉ đọc — đợt 4 dùng để dựng phiên drill) ──
    if (/FROM typing_error_diagnoses/i.test(sql)) {
      const d = state.diagnoses.get(params[0]);
      const ok = d && d.profile_id === params[1] && d.status === 'ready';
      return { rows: ok ? [{ id: d.id, result: d.result }] : [] };
    }

    // ── sessions: đọc ──
    if (/AS done_items/.test(sql)) {
      const open = [...state.sessions.values()]
        .filter((s) => s.profile_id === params[0] && s.status === 'in_progress')
        .sort((a, b) => b.started_at.getTime() - a.started_at.getTime())[0];
      if (!open) return { rows: [] };
      const done = sessionItems(state, open.id).filter(
        (i) => i.status === 'done' || i.status === 'skipped'
      ).length;
      return {
        rows: [{
          id: open.id,
          current_position: open.current_position,
          total_items: open.total_items,
          done_items: done,
        }],
      };
    }
    if (/COUNT\(\*\)::int AS n FROM vocab_study_sessions/.test(sql)) {
      // Đếm phiên hoàn thành hôm nay — loại phiên drill (điều kiện
      // trong SQL của service: COALESCE(source_config->>'kind','')
      // <> 'error_drill').
      const n = [...state.sessions.values()].filter(
        (s) =>
          s.profile_id === params[0] &&
          s.study_date === params[1] &&
          s.status === 'completed' &&
          !isDrillSession(s)
      ).length;
      return { rows: [{ n }] };
    }
    if (/FROM vocab_study_sessions/.test(sql) && /status = 'completed'/.test(sql)) {
      // getToday: phiên chính đã hoàn thành hôm nay — loại drill.
      const done = [...state.sessions.values()]
        .filter(
          (s) =>
            s.profile_id === params[0] &&
            s.study_date === params[1] &&
            s.status === 'completed' &&
            !isDrillSession(s)
        )
        .sort((a, b) => (b.completed_at?.getTime() ?? 0) - (a.completed_at?.getTime() ?? 0))[0];
      return { rows: done ? [{ id: done.id, status: done.status }] : [] };
    }
    if (/FROM vocab_study_sessions WHERE id = \$1 FOR UPDATE/.test(sql)) {
      const s = state.sessions.get(params[0]);
      return {
        rows: s
          ? [{ id: s.id, profile_id: s.profile_id, status: s.status, total_items: s.total_items }]
          : [],
      };
    }
    if (/FROM vocab_study_sessions/.test(sql) && /status = 'in_progress'/.test(sql)) {
      const open = [...state.sessions.values()]
        .filter((s) => s.profile_id === params[0] && s.status === 'in_progress')
        .sort((a, b) => b.started_at.getTime() - a.started_at.getTime())[0];
      return { rows: open ? [open] : [] };
    }
    if (/FROM vocab_study_sessions WHERE id = \$1$/.test(sql)) {
      const s = state.sessions.get(params[0]);
      return { rows: s ? [s] : [] };
    }
    if (/INSERT INTO vocab_study_sessions/.test(sql)) {
      // Đường thường: 7 tham số (quota là tham số). Đường drill của
      // TT-02: quota 0 là hằng trong SQL nên chỉ 5 tham số.
      const isDrillInsert = params.length === 5;
      const [id, profileId, studyDate] = params;
      const newQuota = isDrillInsert ? 0 : params[3];
      const reviewQuota = isDrillInsert ? 0 : params[4];
      const sourceConfig = isDrillInsert ? params[3] : params[5];
      const totalItems = isDrillInsert ? params[4] : params[6];
      state.sessions.set(id, {
        id,
        profile_id: profileId,
        study_date: studyDate,
        status: 'in_progress',
        new_quota: newQuota,
        review_quota: reviewQuota,
        source_config: JSON.parse(sourceConfig),
        current_position: 0,
        total_items: totalItems,
        started_at: new Date(),
        completed_at: null,
      });
      return { rows: [] };
    }
    if (/UPDATE vocab_study_sessions/.test(sql)) {
      const s = state.sessions.get(params[0]);
      if (s) {
        if (/current_position = \$2/.test(sql)) s.current_position = params[1];
        if (/status = 'completed'/.test(sql)) {
          s.status = 'completed';
          s.completed_at = params[1];
        }
        if (/status = 'abandoned'/.test(sql)) s.status = 'abandoned';
      }
      return { rows: [] };
    }

    // ── session items ──
    if (/INSERT INTO vocab_session_items/.test(sql)) {
      if (/'drill'/.test(sql)) {
        // Đường drill của TT-02: VALUES mang hằng 'drill'/'follow'
        // trong SQL, chỉ 6 tham số [id, session, profile, word,
        // position, status] — layout khác đường thường bên dưới.
        const [id, sessionId, profileId, word, position, status] = params;
        state.items.set(id, {
          id,
          session_id: sessionId,
          profile_id: profileId,
          word,
          item_kind: 'drill',
          position,
          stage: 'follow',
          status,
          is_retry: false,
          wrong_times: 0,
          grade: null,
          sentence: null,
          article_id: null,
          self_rating: null,
          duration_ms: 0,
          wrong_total_all: 0,
          retry_round: 0,
          retry_passed: null,
        });
        return { rows: [] };
      }
      const [id, sessionId, profileId, word, kind, position, stage, status, sentence, articleId] = params;
      state.items.set(id, {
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
        wrong_total_all: 0,
        retry_round: 0,
        retry_passed: null,
      });
      return { rows: [] };
    }
    if (/SELECT DISTINCT i\.word/.test(sql)) {
      const words = new Set<string>();
      for (const s of state.sessions.values()) {
        if (s.profile_id !== params[0] || s.study_date !== params[1] || s.status !== 'completed') continue;
        for (const i of sessionItems(state, s.id)) {
          if (i.status === 'done' || i.status === 'skipped') words.add(i.word);
        }
      }
      return { rows: [...words].map((word) => ({ word })) };
    }
    if (/FROM vocab_session_items/.test(sql) && /FOR UPDATE/.test(sql)) {
      const item = state.items.get(params[0]);
      return { rows: item && item.session_id === params[1] ? [item] : [] };
    }
    if (/COUNT\(\*\)::int AS n FROM vocab_session_items/.test(sql) && /is_retry = false/.test(sql)) {
      const n = sessionItems(state, params[0]).filter(
        (i) => !i.is_retry && (i.status === 'pending' || i.status === 'in_progress')
      ).length;
      return { rows: [{ n }] };
    }
    if (/SELECT id FROM vocab_session_items/.test(sql) && /wrong_total_all > 0/.test(sql)) {
      // Migration 051: ứng viên vòng làm lại hợp nhất (vòng đầu +
      // vòng kế) — done, tổng sai chưa lọc > 0, chưa qua sạch,
      // chưa chạm trần 3 vòng.
      const rows = sessionItems(state, params[0])
        .filter(
          (i) =>
            i.status === 'done' &&
            i.wrong_total_all > 0 &&
            i.retry_passed !== true &&
            i.retry_round < 3
        )
        .map((i) => ({ id: i.id }));
      return { rows };
    }
    if (/SELECT id FROM vocab_session_items/.test(sql) && /wrong_times > 0/.test(sql)) {
      const rows = sessionItems(state, params[0])
        .filter((i) => !i.is_retry && i.status === 'done' && i.wrong_times > 0)
        .map((i) => ({ id: i.id }));
      return { rows };
    }
    if (/COUNT\(\*\)::int AS n FROM vocab_session_items/.test(sql)) {
      const n = sessionItems(state, params[0]).filter(
        (i) => i.status === 'pending' || i.status === 'in_progress'
      ).length;
      return { rows: [{ n }] };
    }
    if (/FROM vocab_session_items WHERE session_id = \$1 ORDER BY position ASC/.test(sql)) {
      return { rows: sessionItems(state, params[0]) };
    }
    if (/UPDATE vocab_session_items/.test(sql)) {
      if (/is_retry = true/.test(sql)) {
        for (const id of params[0] as string[]) {
          const item = state.items.get(id);
          if (item) {
            item.is_retry = true;
            item.status = 'pending';
            item.stage = 'follow';
            item.retry_round += 1;
          }
        }
        return { rows: [] };
      }
      const item = state.items.get(params[0]);
      if (item) {
        if (/SET wrong_total_all = wrong_total_all/.test(sql)) {
          // Migration 051: cộng tổng sai chưa lọc của item gốc
          item.wrong_total_all += params[1] as number;
        } else if (/SET duration_ms = duration_ms/.test(sql)) {
          item.duration_ms += params[1] as number;
          if (params[2]) item.self_rating = params[3] as string;
        } else if (/SET stage = \$2, status = 'in_progress'/.test(sql)) {
          item.stage = params[1];
          item.status = 'in_progress';
          item.wrong_times = params[2];
        } else if (/SET status = 'skipped'/.test(sql)) {
          item.status = 'skipped';
          item.wrong_times = params[1];
        } else if (/SET status = 'done', grade = \$2/.test(sql)) {
          item.status = 'done';
          item.grade = params[1];
          item.wrong_times = params[2];
        } else if (/SET status = 'done', retry_passed = \$2/.test(sql)) {
          // Migration 051: khép một vòng làm lại — qua sạch hay chưa
          item.status = 'done';
          item.retry_passed = params[1] as boolean;
        } else if (/SET status = 'done', updated_at/.test(sql)) {
          item.status = 'done';
        }
      }
      return { rows: [] };
    }

    // ── lookup events (hàng chờ rỗng trong các ca này) ──
    if (/COUNT\(\*\)::int AS n FROM vocab_lookup_events/.test(sql)) {
      return { rows: [{ n: 0 }] };
    }
    if (/SELECT id, word, sentence, article_id(, origin)? FROM vocab_lookup_events/.test(sql)) {
      return { rows: [] };
    }

    // ── trộn gói phiên thường: nguồn từ bài/CEFR ──
    if (/FROM practice_articles pa/.test(sql) && /JOIN segments s/.test(sql)) {
      return { rows: [] };
    }
    if (/wd\.cefr_level = ANY/.test(sql)) {
      const [levels, profileId, excluded, limit] = params;
      const rank = (lv: string | null) =>
        ['A1', 'A2', 'B1', 'B2', 'C1', 'C2'].indexOf(lv ?? '') + 1 || 7;
      const rows = [...state.dict.entries()]
        .filter(([, d]) => d.cefr_level && (levels as string[]).includes(d.cefr_level))
        .filter(([w]) => !getCard(state, w, profileId) && !(excluded as string[]).includes(w))
        .map(([word, d]) => ({ word, lv: d.cefr_level }))
        .sort((a, b) => rank(a.lv) - rank(b.lv) || (a.word < b.word ? -1 : 1))
        .slice(0, limit)
        .map(({ word }) => ({ word }));
      return { rows };
    }
    if (/AS forms_list/.test(sql)) {
      const rows = (params[0] as string[])
        .filter((w) => state.dict.has(w))
        .map((w) => {
          const d = state.dict.get(w)!;
          return {
            word: w,
            phonetic: d.phonetic,
            audio_url: d.audio_url,
            definitions: d.definitions,
            cefr_level: d.cefr_level,
            family_root: d.family_root,
            tags_list: [],
            forms_list: [],
          };
        });
      return { rows };
    }
    if (/SELECT audio_url FROM word_definitions WHERE word = \$1/.test(sql)) {
      const d = state.dict.get(params[0]);
      return { rows: d ? [{ audio_url: d.audio_url }] : [] };
    }

    // ── ánh xạ headword của đường drill (đợt vá drill-FK) ──
    // mapWordsToHeadwords chạy 3 truy vấn: word_definitions theo
    // lô (trực tiếp + kiểm lemma) và word_forms theo lô. DB giả
    // trả lời từ dict/forms đã seed — từ không có trong dict thì
    // vắng, đúng ngữ nghĩa PG thật (FK chỉ chấp nhận khoá dict).
    if (/SELECT word FROM word_definitions WHERE word = ANY/i.test(sql)) {
      return {
        rows: (params[0] as string[])
          .filter((w) => state.dict.has(w))
          .map((w) => ({ word: w })),
      };
    }
    if (/SELECT form, lemma FROM word_forms/i.test(sql)) {
      const forms = params[0] as string[];
      return { rows: state.forms.filter((r) => forms.includes(r.form)) };
    }

    // ── user_vocabularies: chọn/đếm cho trộn gói + today ──
    if (/COUNT\(\*\) FILTER/.test(sql)) {
      const mine = cardsOf(params[0]);
      return {
        rows: [{
          learning: mine.filter((c) => ['NEW', 'LEARNING', 'REVIEWING'].includes(c.learning_state)).length,
          mastered: mine.filter((c) => c.learning_state === 'MASTERED').length,
          saved: mine.filter((c) => c.is_saved).length,
          wrong: mine.filter((c) => c.wrong_total > 0 && c.learning_state !== 'MASTERED').length,
        }],
      };
    }
    if (/COUNT\(\*\)::int AS n FROM user_vocabularies/.test(sql) && /learning_state = 'MASTERED'/.test(sql)) {
      return { rows: [{ n: cardsOf(params[0]).filter((c) => c.learning_state === 'MASTERED').length }] };
    }
    if (/COUNT\(\*\)::int AS n FROM user_vocabularies/.test(sql) && /due_at <= now\(\)/.test(sql)) {
      const now = Date.now();
      const n = cardsOf(params[0]).filter(
        (c) => c.due_at && c.due_at.getTime() <= now && c.learning_state !== 'MASTERED'
      ).length;
      return { rows: [{ n }] };
    }
    if (/SELECT word FROM user_vocabularies/.test(sql) && /due_at IS NOT NULL AND due_at <= now\(\)/.test(sql)) {
      return { rows: [] };
    }
    if (/SELECT word FROM user_vocabularies WHERE profile_id = \$1 AND learning_state = 'MASTERED'/.test(sql)) {
      return {
        rows: cardsOf(params[0])
          .filter((c) => c.learning_state === 'MASTERED')
          .map((c) => ({ word: c.word })),
      };
    }
    if (/SELECT word FROM user_vocabularies/.test(sql) && /wrong_total > 0/.test(sql)) {
      return { rows: [] };
    }
    if (/SELECT word FROM user_vocabularies WHERE profile_id = \$1$/.test(sql)) {
      return { rows: cardsOf(params[0]).map((c) => ({ word: c.word })) };
    }

    // ── scheduler: thẻ + nhật ký ──
    if (/SELECT id, learning_state, fsrs_state, stability, difficulty, due_at/.test(sql)) {
      const card = getCard(state, params[1], params[0]);
      return {
        rows: card
          ? [{
              id: card.id,
              learning_state: card.learning_state,
              fsrs_state: card.fsrs_state,
              stability: card.stability,
              difficulty: card.difficulty,
              due_at: card.due_at,
              last_review_at: card.last_review_at,
              reps: card.reps,
              lapses: card.lapses,
              elapsed_days: card.elapsed_days,
              scheduled_days: card.scheduled_days,
              learning_steps: card.learning_steps,
            }]
          : [],
      };
    }
    if (/SELECT learning_state, reps, due_at FROM user_vocabularies/.test(sql)) {
      const card = getCard(state, params[1], params[0]);
      return {
        rows: card
          ? [{ learning_state: card.learning_state, reps: card.reps, due_at: card.due_at }]
          : [],
      };
    }
    if (/SELECT wrong_times FROM vocabulary_reviews/.test(sql)) {
      const rows = state.logs
        .filter((l) => l.vocabulary_id === params[0] && l.game_type === 'study')
        .sort((a, b) => b.seq - a.seq)
        .slice(0, 2)
        .map((l) => ({ wrong_times: l.wrong_times }));
      return { rows };
    }
    if (/INSERT INTO vocabulary_reviews/.test(sql)) {
      state.logs.push({
        vocabulary_id: params[1],
        game_type: 'study',
        wrong_times: params[10],
        grade: params[11],
        result: params[3],
        session_id: params[8],
        exercise_type: params[9],
        review_time: params[2],
        seq: ++state.seq,
      });
      return { rows: [] };
    }
    if (/UPDATE user_vocabularies/.test(sql) && /fsrs_state = \$7/.test(sql)) {
      const card = [...state.cards.values()].find((c) => c.id === params[0]);
      if (card) {
        card.learning_state = params[1];
        card.reps = params[2];
        card.scheduled_days = params[3];
        card.due_at = params[4];
        card.last_review_at = params[5];
        card.fsrs_state = params[6];
        card.stability = params[7];
        card.difficulty = params[8];
        card.lapses = params[9];
        card.elapsed_days = params[10];
        card.learning_steps = params[11];
        if (params[12]) card.mastered_at = params[5];
      }
      return { rows: [] };
    }
    if (/UPDATE user_vocabularies/.test(sql) && /mastered_at = NULL/.test(sql)) {
      const card = getCard(state, params[1], params[0]);
      if (card) {
        card.learning_state = params[2];
        card.mastered_at = null;
      }
      return { rows: [] };
    }

    // ── user_vocabularies: các INSERT upsert ──
    if (/INSERT INTO user_vocabularies/.test(sql)) {
      const [, profileId, word] = params;
      if (/wrong_total/.test(sql)) {
        const card = upsertCard(profileId, word, { source: params[4] });
        card.wrong_total += params[5];
        return { rows: [] };
      }
      if (/'MASTERED'/.test(sql)) {
        const card = upsertCard(profileId, word, { source: params[4] });
        card.learning_state = 'MASTERED';
        card.mastered_at = params[3];
        return { rows: [] };
      }
      if (/VALUES \(\$1, \$2, \$3, 'NEW', 0, false, 1, \$4, \$5\)/.test(sql)) {
        const card = upsertCard(profileId, word, { source: params[4] });
        card.id = params[0];
        return { rows: [] };
      }
      const card = upsertCard(profileId, word, { source: 'manual' });
      card.source = 'manual';
      return { rows: [] };
    }

    throw new Error(`SQL không ngờ trong DB giả: ${sql}`);
  };
}

// ─── Tiện ích req/res + chạy route ────────────────────────────

function makeReq(overrides: Record<string, unknown> = {}): Request {
  return {
    body: {},
    cookies: {},
    headers: {},
    params: {},
    query: {},
    ...overrides,
  } as unknown as Request;
}

function makeRes(): Response & Record<string, any> {
  return {
    status: vi.fn().mockReturnThis(),
    json: vi.fn().mockReturnThis(),
    cookie: vi.fn().mockReturnThis(),
    clearCookie: vi.fn().mockReturnThis(),
  } as unknown as Response & Record<string, any>;
}

function statusOf(res: Record<string, any>): number {
  const calls = res.status.mock.calls;
  return calls.length ? calls[calls.length - 1][0] : 200;
}

function bodyOf(res: Record<string, any>): any {
  const calls = res.json.mock.calls;
  return calls.length ? calls[calls.length - 1][0] : undefined;
}

async function invokeRoute(
  router: any,
  method: string,
  path: string,
  req: Request,
  res: Response
): Promise<void> {
  const layer = router.stack.find(
    (s: any) => s.route?.path === path && s.route?.methods?.[method]
  );
  if (!layer) throw new Error(`Không tìm thấy route ${method.toUpperCase()} ${path}`);
  for (const entry of layer.route.stack) {
    let advanced = false;
    await entry.handle(req, res, () => {
      advanced = true;
    });
    if (!advanced) return;
  }
}

function authReq(overrides: Record<string, unknown> = {}, account: string = ACC): Request {
  return makeReq({
    cookies: {
      auth_token: signToken({ accountId: account, email: 'drill@example.com', tv: 0 }),
    },
    ...overrides,
  });
}

async function call(
  method: string,
  path: string,
  overrides: Record<string, unknown> = {},
  account: string = ACC
): Promise<{ status: number; body: any }> {
  const res = makeRes();
  await invokeRoute(vocabRouter, method, path, authReq(overrides, account), res);
  return { status: statusOf(res), body: bodyOf(res) };
}

async function submit(
  sessionId: string,
  itemId: string,
  resultBody: Record<string, unknown>
): Promise<{ status: number; body: any }> {
  return call('post', '/sessions/:id/items/:itemId/result', {
    params: { id: sessionId, itemId },
    body: resultBody,
  });
}

async function createDrill(patternIndex = 0, account: string = ACC) {
  return call(
    'post',
    '/sessions',
    { body: { sources: { diagnosisPattern: { diagnosisId: DIAG_ID, patternIndex } } } },
    account
  );
}

/** Nộp sạch từng stage của một item theo payload phiên; trả nộp cuối. */
async function finishItemClean(sessionId: string, itemId: string) {
  let last: { status: number; body: any } | null = null;
  for (let step = 0; step < 6; step++) {
    const get = await call('get', '/sessions/:id', { params: { id: sessionId } });
    const item = get.body.items.find((i: any) => i.id === itemId);
    expect(item).toBeTruthy();
    if (item.status === 'done') return last;
    last = await submit(sessionId, itemId, { stage: item.stage, wrongTimes: 0, done: false });
    expect(last!.status).toBe(200);
    if (last!.body.item.status === 'done') return last;
  }
  throw new Error(`Item ${itemId} không hoàn tất sau 6 lần nộp`);
}

// ─── Nạp router + trạng thái ──────────────────────────────────

let vocabRouter: any;
let state: FakeState;

beforeAll(async () => {
  vocabRouter = (await import('../../routes/vocab.route')).default;
});

beforeEach(() => {
  state = freshState();
  const fakeQuery = createFakeQuery(state);
  vi.mocked(pool.query).mockReset();
  vi.mocked(pool.query).mockImplementation(fakeQuery as any);
  vi.mocked(pool.connect).mockReset();
  vi.mocked(pool.connect).mockResolvedValue({ query: fakeQuery, release: vi.fn() } as any);
});

const DAY_MS = DAY;

// ═══════════════════════════════════════════════════════════════
// Nguồn drill: tạo phiên
// ═══════════════════════════════════════════════════════════════

describe('POST /sessions nguồn drill (TT-02 đợt 4)', () => {
  it('tạo phiên drill từ chẩn đoán đã lưu: items đúng drillWords theo thứ tự, quota 0, source_config mang dấu drill', async () => {
    const r = await createDrill(0);
    expect(r.status).toBe(201);
    expect(r.body.session.newQuota).toBe(0);
    expect(r.body.session.reviewQuota).toBe(0);
    expect(r.body.session.totalItems).toBe(DRILL_WORDS.length);
    expect(r.body.session.sourceConfig).toMatchObject({
      kind: 'error_drill',
      diagnosisId: DIAG_ID,
      patternIndex: 0,
      patternCode: 'PAST_ED',
      supplementary: false,
    });
    expect(r.body.items.map((i: any) => i.word)).toEqual(DRILL_WORDS);
    expect(r.body.items.every((i: any) => i.kind === 'drill')).toBe(true);
    expect(r.body.items[0].stage).toBe('follow');
    expect(r.body.items[0].status).toBe('in_progress');
    expect(r.body.items.slice(1).every((i: any) => i.status === 'pending')).toBe(true);
    // Chuỗi dạng bài của item drill như từ mới (nghe → gõ có hướng dẫn → nhận diện).
    expect(r.body.items.find((i: any) => i.word === 'apple').stages).toEqual([
      'follow',
      'listen',
      'spell',
      'identify',
    ]);
    // banana không có audio → listen bị loại khỏi chuỗi ngay, không phá drill.
    expect(r.body.items.find((i: any) => i.word === 'banana').stages).toEqual([
      'follow',
      'spell',
      'identify',
    ]);
  });

  it('diagnosisId thuộc profile khác → 422 (không lộ tồn tại chẩn đoán của người khác)', async () => {
    const r = await createDrill(0, ACC2);
    expect(r.status).toBe(422);
    expect(r.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('diagnosisId không tồn tại → 422', async () => {
    const r = await call('post', '/sessions', {
      body: {
        sources: {
          diagnosisPattern: {
            diagnosisId: '123e4567-e89b-12d3-a456-426614174000',
            patternIndex: 0,
          },
        },
      },
    });
    expect(r.status).toBe(422);
    expect(r.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('patternIndex ngoài phạm vi → 422', async () => {
    const r = await createDrill(5);
    expect(r.status).toBe(422);
    expect(r.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('patternIndex không hợp lệ về hình thức (-1, thập phân, chuỗi) → 422', async () => {
    for (const bad of [-1, 1.5, 'x']) {
      const r = await call('post', '/sessions', {
        body: { sources: { diagnosisPattern: { diagnosisId: DIAG_ID, patternIndex: bad } } },
      });
      expect(r.status).toBe(422);
    }
  });

  it('diagnosisId sai định dạng → 422', async () => {
    const r = await call('post', '/sessions', {
      body: { sources: { diagnosisPattern: { diagnosisId: 'khong-phai-uuid', patternIndex: 0 } } },
    });
    expect(r.status).toBe(422);
    expect(r.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('mẫu có dưới 3 drillWords → 422 (FE cũng ẩn nút, đây là lưới an toàn server)', async () => {
    const r = await createDrill(1);
    expect(r.status).toBe(422);
    expect(r.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('đang có phiên mở → chặn mềm: trả 200 đúng phiên mở đó, không tạo phiên drill mới', async () => {
    const open = await call('post', '/sessions', { body: {} });
    expect(open.status).toBe(201);

    const r = await createDrill(0);
    expect(r.status).toBe(200);
    expect(r.body.session.id).toBe(open.body.session.id);
    // Phiên trả về KHÔNG mang dấu drill → FE nhận diện được chặn mềm
    // bằng sourceConfig và báo rõ cho người học.
    expect(r.body.session.sourceConfig?.kind).not.toBe('error_drill');
    expect([...state.sessions.values()].filter((s) => s.status === 'in_progress')).toHaveLength(1);
  });

  it('drill KHÔNG trừ liều: hoàn thành drill rồi phiên chính vẫn đủ liều mới + todaySession vẫn null', async () => {
    const drill = await createDrill(0);
    expect(drill.status).toBe(201);
    const sessionId = drill.body.session.id;

    for (const item of drill.body.items) {
      await finishItemClean(sessionId, item.id);
    }
    const complete = await call('post', '/sessions/:id/complete', {
      params: { id: sessionId },
    });
    expect(complete.status).toBe(200);
    expect(complete.body.session.status).toBe('completed');

    const today = await call('get', '/today');
    expect(today.status).toBe(200);
    // Hoàn thành drill KHÔNG được tính là đã hoàn thành phiên chính hôm nay.
    expect(today.body.todaySession).toBeNull();
    expect(today.body.openSession).toBeNull();

    const main = await call('post', '/sessions', { body: {} });
    expect(main.status).toBe(201);
    // Nếu drill bị tính là phiên hoàn thành, phiên này sẽ thành
    // phiên phụ (newQuota = 0). newQuota = 15 chứng minh drill
    // không trừ liều ngày.
    expect(main.body.session.newQuota).toBe(DEFAULT_SETTINGS_ROW.new_per_day);
    expect(main.body.session.sourceConfig?.kind).not.toBe('error_drill');
  });
});

// ═══════════════════════════════════════════════════════════════
// Cổng thiết kế: nộp kết quả item drill cho từ CHƯA có thẻ
// ═══════════════════════════════════════════════════════════════

describe('Nộp kết quả item drill cho từ chưa có user_vocabularies', () => {
  it('sai ở follow/spell cộng wrong_total qua upsert với source error_drill; chốt item tự tạo thẻ + lịch FSRS', async () => {
    const drill = await createDrill(0);
    const sessionId = drill.body.session.id;
    const apple = drill.body.items.find((i: any) => i.word === 'apple');
    expect(getCard(state, 'apple')).toBeUndefined();

    // follow: 3 sai — không tính vào hạng nhưng CỘNG wrong_total,
    // và thẻ phải được tạo ngay tại đây dù chưa từng có dòng.
    const follow = await submit(sessionId, apple.id, {
      stage: 'follow',
      wrongTimes: 3,
      done: false,
    });
    expect(follow.status).toBe(200);
    expect(follow.body.item.status).toBe('in_progress');
    const afterFollow = getCard(state, 'apple');
    expect(afterFollow).toBeTruthy();
    expect(afterFollow!.wrong_total).toBe(3);
    expect(afterFollow!.source).toBe('error_drill');

    // listen sạch → spell: 1 sai (tính vào hạng đã lọc).
    const listen = await submit(sessionId, apple.id, {
      stage: 'listen',
      wrongTimes: 0,
      done: false,
    });
    expect(listen.status).toBe(200);
    const spell = await submit(sessionId, apple.id, {
      stage: 'spell',
      wrongTimes: 1,
      done: false,
    });
    expect(spell.status).toBe(200);

    // identify không selfRating → chốt với grade từ sai đã lọc = 1 → Good.
    const identify = await submit(sessionId, apple.id, {
      stage: 'identify',
      wrongTimes: 0,
      done: false,
    });
    expect(identify.status).toBe(200);
    expect(identify.body.item.status).toBe('done');
    expect(identify.body.item.grade).toBe(3); // Good

    const card = getCard(state, 'apple');
    expect(card!.wrong_total).toBe(4); // 3 follow + 1 spell
    expect(card!.source).toBe('error_drill');
    expect(card!.reps).toBe(1);
    expect(card!.due_at).toBeTruthy();
    expect(new Date(card!.due_at as any).getTime()).toBeGreaterThan(Date.now());
    expect(new Date(card!.due_at as any).getTime()).toBeLessThan(Date.now() + 30 * DAY_MS);
  });

  it('nộp sạch trọn một item drill → thẻ được tạo qua scheduler với source error_drill và có hạn ôn', async () => {
    const drill = await createDrill(0);
    const sessionId = drill.body.session.id;
    // Item đầu phiên (position 0) — nộp theo đúng thứ tự như FE.
    const first = drill.body.items[0];
    expect(first.word).toBe('apple');
    expect(getCard(state, 'apple')).toBeUndefined();

    const last = await finishItemClean(sessionId, first.id);
    expect(last!.body.item.status).toBe('done');
    expect(last!.body.item.grade).toBe(4); // Easy (0 sai ở mọi stage tính hạng)

    const card = getCard(state, 'apple');
    expect(card).toBeTruthy();
    expect(card!.source).toBe('error_drill');
    expect(card!.wrong_total).toBe(0);
    expect(card!.due_at).toBeTruthy();
  });
});

// ═══════════════════════════════════════════════════════════════
// Đợt vá drill-FK: drillWords dạng bề mặt → ánh xạ headword
// (chẩn đoán đã lưu từ đợt 2/3 chứa 'decided', 'better'… —
//  INSERT thẳng vào vocab_session_items phạm FK trên PG thật;
//  cổng PG scratch riêng đã tái hiện 23503 trước sửa / 201 sau
//  sửa — DB giả ở đây chốt hợp đồng ánh xạ + thứ tự + 422)
// ═══════════════════════════════════════════════════════════════

const DIAG_FK_ID = '11112222-3333-4444-8555-666677778888';
const DIAG_NONE_ID = '99998888-7777-4666-8555-444433332222';

function seedFkWorld(): void {
  for (const w of ['walk', 'decide', 'watch', 'play', 'want', 'call', 'look', 'work', 'remember', 'good']) {
    state.dict.set(w, {
      phonetic: null,
      audio_url: `/audio/${w}.mp3`,
      definitions: def(`nghĩa của ${w}`),
      cefr_level: 'A2',
      family_root: null,
    });
  }
  state.forms.push(
    { form: 'walked', lemma: 'walk' },
    { form: 'walking', lemma: 'walk' },
    { form: 'decided', lemma: 'decide' },
    { form: 'watched', lemma: 'watch' },
    { form: 'played', lemma: 'play' },
    { form: 'wanted', lemma: 'want' },
    { form: 'called', lemma: 'call' },
    { form: 'looked', lemma: 'look' },
    { form: 'worked', lemma: 'work' },
    { form: 'remembered', lemma: 'remember' },
    { form: 'better', lemma: 'good' }
  );
  state.diagnoses.set(DIAG_FK_ID, {
    id: DIAG_FK_ID,
    profile_id: PROF,
    status: 'ready',
    result: {
      summary: 'Chẩn đoán mang drillWords dạng bề mặt như bản production đợt 5.',
      patterns: [
        {
          code: 'PAST_ED',
          title: 'Từ quá khứ đuôi -ed',
          description: 'Mô tả mẫu 0.',
          action: 'Hành động mẫu 0.',
          evidence: [{ word: 'decided', occurrences: 4, typedSample: 'decidde' }],
          // 'walking' cùng lemma với 'walked' — khử trùng SAU ánh xạ.
          drillWords: ['decided', 'walked', 'walking', 'wanted', 'called', 'looked', 'played', 'watched', 'worked', 'remembered'],
        },
        {
          code: 'DOUBLE_LETTER',
          title: 'Chữ đôi',
          description: 'Mô tả mẫu 1.',
          action: 'Hành động mẫu 1.',
          evidence: [{ word: 'better', occurrences: 2, typedSample: 'beter' }],
          // 'better' → 'good'; 'zzqx' ngoài dữ liệu → loại; còn đúng 3.
          drillWords: ['better', 'apple', 'cat', 'zzqx'],
        },
      ],
    },
  });
  state.diagnoses.set(DIAG_NONE_ID, {
    id: DIAG_NONE_ID,
    profile_id: PROF,
    status: 'ready',
    result: {
      summary: 'Mẫu toàn từ ngoài dữ liệu.',
      patterns: [
        {
          code: 'MIXED_OTHER',
          title: 'Từ lạ',
          description: 'Mô tả mẫu lạ.',
          action: 'Hành động mẫu lạ.',
          evidence: [{ word: 'zzqx', occurrences: 2, typedSample: 'zzqx' }],
          drillWords: ['zzqx', 'flumoxed', 'gorked'],
        },
      ],
    },
  });
}

async function createDrillFrom(diagnosisId: string, patternIndex = 0) {
  return call('post', '/sessions', {
    body: { sources: { diagnosisPattern: { diagnosisId, patternIndex } } },
  });
}

describe('POST /sessions nguồn drill — đợt vá drill-FK', () => {
  it('(a) drillWords dạng bề mặt → phiên tạo thành công, items là headword đúng thứ tự, khử trùng theo lemma', async () => {
    seedFkWorld();
    const r = await createDrillFrom(DIAG_FK_ID, 0);
    expect(r.status).toBe(201);
    expect(r.body.items.map((i: any) => i.word)).toEqual([
      'decide',
      'walk',
      'want',
      'call',
      'look',
      'play',
      'watch',
      'work',
      'remember',
    ]);
    expect(r.body.session.totalItems).toBe(9);
    // Mọi item đều là khoá của word_definitions (điều kiện FK trên PG thật).
    expect(r.body.items.every((i: any) => state.dict.has(i.word))).toBe(true);
    expect(r.body.items.every((i: any) => i.kind === 'drill')).toBe(true);
  });

  it('(a2) mẫu trộn: better→good, từ ngoài dữ liệu bị loại, giữ thứ tự phần còn lại', async () => {
    seedFkWorld();
    const r = await createDrillFrom(DIAG_FK_ID, 1);
    expect(r.status).toBe(201);
    expect(r.body.items.map((i: any) => i.word)).toEqual(['good', 'apple', 'cat']);
  });

  it('(b) toàn bộ drillWords ngoài từ điển → 422 VALIDATION_ERROR, không phiên nào được tạo', async () => {
    seedFkWorld();
    const r = await createDrillFrom(DIAG_NONE_ID, 0);
    expect(r.status).toBe(422);
    expect(r.body.error.code).toBe('VALIDATION_ERROR');
    expect([...state.sessions.values()]).toHaveLength(0);
  });

  it('(c) trọn chuỗi: nộp item drill đã ánh xạ (decide) cho từ chưa có thẻ → thẻ error_drill, chốt grade + due_at', async () => {
    seedFkWorld();
    const drill = await createDrillFrom(DIAG_FK_ID, 0);
    expect(drill.status).toBe(201);
    const sessionId = drill.body.session.id;
    const decide = drill.body.items.find((i: any) => i.word === 'decide');
    expect(decide).toBeTruthy();
    expect(getCard(state, 'decide')).toBeUndefined();

    const follow = await submit(sessionId, decide.id, {
      stage: 'follow',
      wrongTimes: 2,
      done: false,
    });
    expect(follow.status).toBe(200);
    const cardAfterFollow = getCard(state, 'decide');
    expect(cardAfterFollow).toBeTruthy();
    expect(cardAfterFollow!.source).toBe('error_drill');
    expect(cardAfterFollow!.wrong_total).toBe(2);

    const last = await finishItemClean(sessionId, decide.id);
    expect(last!.body.item.status).toBe('done');
    const card = getCard(state, 'decide');
    expect(card!.source).toBe('error_drill');
    expect(card!.due_at).toBeTruthy();
  });
});
