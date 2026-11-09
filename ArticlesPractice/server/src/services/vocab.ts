/**
 * Vocab service — TT-01 (học từ vựng) + TT-05 (tra–ôn liền mạch), Đợt 1.
 * Thiết kế: TT01-TT05-THIET-KE-TRIEN-KHAI.md mục 3.2, 3.6, 3.7.
 *
 * Phạm vi đợt 1 (chỉ cài thật 3 nhóm hành vi):
 *   - Cấu hình học theo tài khoản (vocab_study_settings): đọc (tạo mặc
 *     định lười) + cập nhật từng phần có validate.
 *   - Ghi vết tra cứu (TT-05): resolve token về headword bằng đúng
 *     pipeline của lookup hiện có, upsert thẻ user_vocabularies và
 *     ghi/gộp event trong vocab_lookup_events.
 *   - Đặt/bỏ Lưu từ (favorite): is_saved trên cùng bảng thẻ.
 * Đợt 2 bổ sung ở đây: đặt/bỏ ĐÃ THUỘC (mastered — không xoá thẻ,
 * mục 2.5) và "Đưa vào phiên học" (enqueue — chảy chung hàng đợi
 * vocab_lookup_events với ngữ cảnh rỗng, mục 3.7). Phiên học
 * (sessions/today/words) nằm ở services/vocabSessions.ts.
 *
 * Mọi hàm trả { status, body } đúng hợp đồng lỗi của dự án:
 *   200/201 body phẳng · 404 NOT_FOUND · 422 VALIDATION_ERROR ·
 *   500 INTERNAL_ERROR — route chỉ việc chép sang res.
 */

import { randomUUID as uuidv4 } from 'node:crypto';
import { pool } from '../db';
import { normalizeLookupToken } from '../routes/wordchain/validation';
import { resolveHeadword } from '../routes/wordchain/dictionary';
import { markCardMastered, unmarkCardMastered, type Queryable } from './vocabScheduler';
import { getEffectiveLevel, isCefrLevel } from './articleDifficulty';

export interface VocabServiceResult {
  status: number;
  body: any;
}

export function errorResult(status: number, code: string, message: string): VocabServiceResult {
  return { status, body: { error: { code, message } } };
}

// ─── Cấu hình học (mục 3.2) ─────────────────────────────────

export interface VocabSettings {
  newPerDay: number;
  reviewRatio: number;
  easyMaxWrong: number;
  goodMaxWrong: number;
  hardMaxWrong: number;
  cefrLevels: string[];
  /** TT-04 (mục 6.3): cấp người học tự khai báo — tầng 1 của cơ
   *  chế lai ba tầng; null = chưa khai báo. Khác cefrLevels (cấp
   *  của TỪ được chọn vào phiên học). */
  currentLevel: string | null;
  /** Ôn bù ngày trống (2026-10-26, học từ TypeWords): khi gói
   *  phiên rỗng (không từ đến hạn + hết từ mới theo nguồn đã chọn),
   *  server lắp một buổi ôn ngẫu nhiên từ kho từ ĐÃ HỌC thay vì trả
   *  409 EMPTY_PACKAGE. Mặc định false — giữ hành vi cũ. */
  fillReviewEnabled: boolean;
  /** Nhịp dừng sau khi gõ xong một bước gõ (ADVANCE-PAUSE,
   *  2026-11-09): độ trễ (ms) trước khi tự chuyển sang bước/từ
   *  tiếp theo, thuộc {0, 500, 1000, 1500, 2000}; 0 = chuyển
   *  ngay như hành vi cũ. Mặc định 1000. */
  advanceDelayMs: number;
  /** Nhịp dừng — chế độ bấm tay: true thì sau khi gõ xong đứng
   *  yên chờ người học bấm "Tiếp tục" (hoặc Enter/Space) mới
   *  chuyển, bỏ qua advanceDelayMs. Mặc định false. */
  advanceManual: boolean;
}

/** Tập độ trễ nhịp dừng hợp lệ (ms) + mặc định khi giá trị lưu
 *  trong DB nằm ngoài tập (dòng cũ/hỏng) — khớp hợp đồng validate
 *  ở validateSettingsPatch. */
export const ADVANCE_DELAY_VALUES = [0, 500, 1000, 1500, 2000] as const;
export const ADVANCE_DELAY_DEFAULT = 1000;

const CEFR_LEVELS = ['A1', 'A2', 'B1', 'B2', 'C1', 'C2'] as const;

export function rowToSettings(row: any): VocabSettings {
  return {
    newPerDay: row.new_per_day,
    reviewRatio: row.review_ratio,
    easyMaxWrong: row.easy_max_wrong,
    goodMaxWrong: row.good_max_wrong,
    hardMaxWrong: row.hard_max_wrong,
    cefrLevels: Array.isArray(row.cefr_levels) ? row.cefr_levels : [],
    currentLevel:
      typeof row.current_level === 'string' && isCefrLevel(row.current_level)
        ? row.current_level
        : null,
    fillReviewEnabled: row.fill_review_enabled === true,
    // Nhịp dừng: giá trị DB ngoài tập cho phép (hoặc chưa có cột
    // ở dòng cũ) → rơi về mặc định 1000 thay vì để lọt số lạ lên FE.
    advanceDelayMs: (ADVANCE_DELAY_VALUES as readonly number[]).includes(row.advance_delay_ms)
      ? row.advance_delay_ms
      : ADVANCE_DELAY_DEFAULT,
    advanceManual: row.advance_manual === true,
  };
}

/** Đọc cấu hình; chưa có dòng thì tạo mặc định (upsert lười) rồi đọc.
 *  TT-04 mục 6.3: body cộng currentLevel + effectiveLevel +
 *  levelSource để FE phân biệt "đang tự khai báo" với "đang được
 *  suy/mặc định" mà không cần gọi thêm endpoint. */
export async function getSettings(profileId: string): Promise<VocabServiceResult> {
  try {
    await pool.query(
      `INSERT INTO vocab_study_settings (profile_id) VALUES ($1)
       ON CONFLICT (profile_id) DO NOTHING`,
      [profileId]
    );
    const result = await pool.query(
      `SELECT new_per_day, review_ratio, easy_max_wrong, good_max_wrong, hard_max_wrong, cefr_levels, current_level, fill_review_enabled, advance_delay_ms, advance_manual
         FROM vocab_study_settings WHERE profile_id = $1`,
      [profileId]
    );
    if (result.rows.length === 0) {
      return errorResult(500, 'INTERNAL_ERROR', 'Không đọc được cấu hình học');
    }
    const settings = rowToSettings(result.rows[0]);
    const effective = await getEffectiveLevel(profileId);
    return {
      status: 200,
      body: { ...settings, effectiveLevel: effective.level, levelSource: effective.source },
    };
  } catch (err) {
    console.error('[Vocab] getSettings error:', err);
    return errorResult(500, 'INTERNAL_ERROR', 'Lỗi máy chủ nội bộ');
  }
}

type SettingsPatchResult =
  | { valid: true; patch: Partial<VocabSettings> }
  | { valid: false; error: string };

/** Validate thuần phần thân PUT settings — chỉ nhận các trường đã biết. */
export function validateSettingsPatch(body: unknown): SettingsPatchResult {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return { valid: false, error: 'Dữ liệu cấu hình không hợp lệ' };
  }
  const b = body as Record<string, unknown>;
  const patch: Partial<VocabSettings> = {};

  if (b.newPerDay !== undefined) {
    if (!Number.isInteger(b.newPerDay) || (b.newPerDay as number) < 1 || (b.newPerDay as number) > 100) {
      return { valid: false, error: 'newPerDay phải là số nguyên từ 1 đến 100' };
    }
    patch.newPerDay = b.newPerDay as number;
  }
  if (b.reviewRatio !== undefined) {
    if (!Number.isInteger(b.reviewRatio) || (b.reviewRatio as number) < 0 || (b.reviewRatio as number) > 10) {
      return { valid: false, error: 'reviewRatio phải là số nguyên từ 0 đến 10' };
    }
    patch.reviewRatio = b.reviewRatio as number;
  }
  const wrongFields: Array<['easyMaxWrong' | 'goodMaxWrong' | 'hardMaxWrong', string]> = [
    ['easyMaxWrong', 'easyMaxWrong'],
    ['goodMaxWrong', 'goodMaxWrong'],
    ['hardMaxWrong', 'hardMaxWrong'],
  ];
  for (const [field] of wrongFields) {
    if (b[field] !== undefined) {
      if (!Number.isInteger(b[field]) || (b[field] as number) < 0) {
        return { valid: false, error: `${field} phải là số nguyên không âm` };
      }
      patch[field] = b[field] as number;
    }
  }
  if (b.cefrLevels !== undefined) {
    if (!Array.isArray(b.cefrLevels) || b.cefrLevels.length === 0) {
      return { valid: false, error: 'cefrLevels phải là mảng không rỗng gồm các cấp A1, A2, B1, B2, C1, C2' };
    }
    const levels: string[] = [];
    for (const lv of b.cefrLevels) {
      if (typeof lv !== 'string' || !(CEFR_LEVELS as readonly string[]).includes(lv)) {
        return { valid: false, error: 'cefrLevels phải là mảng không rỗng gồm các cấp A1, A2, B1, B2, C1, C2' };
      }
      if (!levels.includes(lv)) levels.push(lv);
    }
    patch.cefrLevels = levels;
  }
  // TT-04 mục 6.3: currentLevel ∈ {A1..C2} hoặc null (xoá khai báo
  // → quay về cơ chế suy/mặc định); giá trị khác → 422.
  if (b.currentLevel !== undefined) {
    if (b.currentLevel !== null && !isCefrLevel(b.currentLevel)) {
      return { valid: false, error: 'currentLevel phải là một cấp A1, A2, B1, B2, C1, C2 hoặc null' };
    }
    patch.currentLevel = b.currentLevel as string | null;
  }
  // Ôn bù ngày trống: chỉ nhận boolean thật; kiểu khác → 422 như
  // mọi trường cấu hình (không tự ép kiểu từ chuỗi/số).
  if (b.fillReviewEnabled !== undefined) {
    if (typeof b.fillReviewEnabled !== 'boolean') {
      return { valid: false, error: 'fillReviewEnabled phải là true hoặc false' };
    }
    patch.fillReviewEnabled = b.fillReviewEnabled;
  }
  // Nhịp dừng sau khi gõ xong (ADVANCE-PAUSE): độ trễ chỉ nhận
  // đúng các mốc FE đưa ra — giá trị lạ (vd 750) → 422 thay vì
  // âm thầm làm tròn, để lỗi cấu hình lộ ra ngay.
  if (b.advanceDelayMs !== undefined) {
    if (
      !Number.isInteger(b.advanceDelayMs) ||
      !(ADVANCE_DELAY_VALUES as readonly number[]).includes(b.advanceDelayMs as number)
    ) {
      return { valid: false, error: 'advanceDelayMs phải là một trong các giá trị 0, 500, 1000, 1500, 2000 (mili-giây)' };
    }
    patch.advanceDelayMs = b.advanceDelayMs as number;
  }
  // Chế độ bấm tay: chỉ nhận boolean thật như fillReviewEnabled.
  if (b.advanceManual !== undefined) {
    if (typeof b.advanceManual !== 'boolean') {
      return { valid: false, error: 'advanceManual phải là true hoặc false' };
    }
    patch.advanceManual = b.advanceManual;
  }

  return { valid: true, patch };
}

/** Cập nhật cấu hình: validate từng trường, rồi validate ngưỡng trên bản đã gộp với cấu hình hiện tại. */
export async function updateSettings(profileId: string, body: unknown): Promise<VocabServiceResult> {
  const validated = validateSettingsPatch(body);
  if (!validated.valid) {
    return errorResult(422, 'VALIDATION_ERROR', validated.error);
  }

  try {
    const currentRes = await getSettings(profileId);
    if (currentRes.status !== 200) return currentRes;
    // getSettings cộng effectiveLevel/levelSource vào body (TT-04) —
    // trích đúng các trường cấu hình để bản gộp không lẫn hai trường
    // suy ra đó.
    const cb = currentRes.body as VocabSettings;
    const current: VocabSettings = {
      newPerDay: cb.newPerDay,
      reviewRatio: cb.reviewRatio,
      easyMaxWrong: cb.easyMaxWrong,
      goodMaxWrong: cb.goodMaxWrong,
      hardMaxWrong: cb.hardMaxWrong,
      cefrLevels: cb.cefrLevels,
      currentLevel: cb.currentLevel ?? null,
      fillReviewEnabled: cb.fillReviewEnabled === true,
      advanceDelayMs: cb.advanceDelayMs,
      advanceManual: cb.advanceManual === true,
    };
    const merged: VocabSettings = { ...current, ...validated.patch };

    if (!(merged.easyMaxWrong <= merged.goodMaxWrong && merged.goodMaxWrong <= merged.hardMaxWrong)) {
      return errorResult(422, 'VALIDATION_ERROR', 'Ngưỡng sai phải thỏa easyMaxWrong <= goodMaxWrong <= hardMaxWrong');
    }

    await pool.query(
      `UPDATE vocab_study_settings
          SET new_per_day = $2, review_ratio = $3, easy_max_wrong = $4,
              good_max_wrong = $5, hard_max_wrong = $6, cefr_levels = $7,
              current_level = $8, fill_review_enabled = $9,
              advance_delay_ms = $10, advance_manual = $11, updated_at = now()
        WHERE profile_id = $1`,
      [
        profileId,
        merged.newPerDay,
        merged.reviewRatio,
        merged.easyMaxWrong,
        merged.goodMaxWrong,
        merged.hardMaxWrong,
        merged.cefrLevels,
        merged.currentLevel,
        merged.fillReviewEnabled,
        merged.advanceDelayMs,
        merged.advanceManual,
      ]
    );
    const effective = await getEffectiveLevel(profileId);
    return {
      status: 200,
      body: { ...merged, effectiveLevel: effective.level, levelSource: effective.source },
    };
  } catch (err) {
    console.error('[Vocab] updateSettings error:', err);
    return errorResult(500, 'INTERNAL_ERROR', 'Lỗi máy chủ nội bộ');
  }
}

/**
 * Đảm bảo có dòng cấu hình rồi đọc ra — bản dùng chung cho mọi
 * queryable (pool hoặc client trong transaction), phục vụ service
 * phiên học (vocabSessions) đọc settings ngay trong transaction
 * tạo phiên. getSettings ở trên giữ nguyên hành vi đợt 1.
 */
export async function ensureSettingsRow(queryable: Queryable, profileId: string): Promise<VocabSettings> {
  await queryable.query(
    `INSERT INTO vocab_study_settings (profile_id) VALUES ($1)
     ON CONFLICT (profile_id) DO NOTHING`,
    [profileId]
  );
  const result = await queryable.query(
    `SELECT new_per_day, review_ratio, easy_max_wrong, good_max_wrong, hard_max_wrong, cefr_levels, current_level, fill_review_enabled, advance_delay_ms, advance_manual
       FROM vocab_study_settings WHERE profile_id = $1`,
    [profileId]
  );
  return rowToSettings(result.rows[0]);
}

// ─── Resolve token → headword (dùng chung lookups + favorite) ──

/**
 * Chạy normalizeLookupToken rồi thử từng ứng viên qua pipeline resolve
 * nội bộ của dictionary (headword thắng → biến hình qua word_forms).
 * Trả headword hoặc null khi không ứng viên nào có mục thật.
 */
export async function resolveTokenToHeadword(raw: unknown): Promise<
  | { ok: true; headword: string; tokenRaw: string }
  | { ok: false; error: string }
> {
  const norm = normalizeLookupToken(raw);
  if (!norm.ok) return { ok: false, error: norm.error };
  for (const candidate of norm.candidates) {
    const headword = await resolveHeadword(candidate);
    if (headword) {
      return { ok: true, headword, tokenRaw: (raw as string).trim() };
    }
  }
  return { ok: false, error: 'NOT_FOUND' };
}

// ─── Hàng đợi tra cứu: ghi/gộp event chưa consumed ──────────

export interface LookupEventContext {
  tokenRaw: string;
  articleId: string | null;
  segmentIndex: number | null;
  sentence: string | null;
  /** TT-03 (migration 027): nguồn gốc event. Không truyền → giữ
   *  đường cũ nguyên vẹn (INSERT không ghi cột origin, UPDATE
   *  không đụng origin — dòng mới hưởng DEFAULT 'lookup'). */
  origin?: 'lookup' | 'manual' | 'quiz';
}

/**
 * Đưa một từ vào hàng đợi học (dùng chung cho ghi vết tra cứu 3.6
 * và nút "Đưa vào phiên học" 3.7): đã có event chưa consumed của
 * cùng một từ thì GỘP — cập nhật ngữ cảnh/mốc theo lượt mới nhất;
 * chưa có thì thêm dòng mới.
 */
export async function mergePendingLookupEvent(
  client: Queryable,
  profileId: string,
  headword: string,
  ctx: LookupEventContext
): Promise<void> {
  const pending = await client.query(
    `SELECT id FROM vocab_lookup_events
      WHERE profile_id = $1 AND word = $2 AND consumed = false
      ORDER BY looked_up_at DESC
      LIMIT 1`,
    [profileId, headword]
  );
  if (pending.rows.length > 0) {
    if (ctx.origin !== undefined) {
      // TT-03 mục 6.2: gộp event quiz vào event pending đã có —
      // cập nhật ngữ cảnh sang câu vừa sai nhưng GIỮ NGUYÊN origin
      // 'lookup' cũ (danh tính của lần chạm đầu); chỉ nâng
      // 'manual' (event từ nút bấm, không có ngữ cảnh thật) lên
      // origin mới. Origin NULL (dòng tiền 027) cũng được nâng.
      await client.query(
        `UPDATE vocab_lookup_events
            SET token_raw = $2, article_id = $3, segment_index = $4,
                sentence = $5, looked_up_at = now(),
                origin = CASE WHEN origin IS NULL OR origin = 'manual' THEN $6 ELSE origin END
          WHERE id = $1`,
        [pending.rows[0].id, ctx.tokenRaw, ctx.articleId, ctx.segmentIndex, ctx.sentence, ctx.origin]
      );
    } else {
      await client.query(
        `UPDATE vocab_lookup_events
            SET token_raw = $2, article_id = $3, segment_index = $4,
                sentence = $5, looked_up_at = now()
          WHERE id = $1`,
        [pending.rows[0].id, ctx.tokenRaw, ctx.articleId, ctx.segmentIndex, ctx.sentence]
      );
    }
  } else if (ctx.origin !== undefined) {
    await client.query(
      `INSERT INTO vocab_lookup_events (id, profile_id, word, token_raw, article_id, segment_index, sentence, origin)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [uuidv4(), profileId, headword, ctx.tokenRaw, ctx.articleId, ctx.segmentIndex, ctx.sentence, ctx.origin]
    );
  } else {
    await client.query(
      `INSERT INTO vocab_lookup_events (id, profile_id, word, token_raw, article_id, segment_index, sentence)
       VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [uuidv4(), profileId, headword, ctx.tokenRaw, ctx.articleId, ctx.segmentIndex, ctx.sentence]
    );
  }
}

// ─── Đưa từ của câu quiz sai vào hàng ôn (TT-03 mục 6) ───────

/**
 * Kênh 'quiz' — dùng CHUNG trong transaction trả lời của
 * articleQuiz (client đã BEGIN): từ đích của câu trả lời sai,
 * đã resolve về headword, chảy vào hàng ôn qua đúng kênh sự
 * kiện tra cứu.
 *
 * Luật cố ý khác recordLookup (mục 6.1):
 *  - Dòng thẻ mới → source = 'quiz'.
 *  - Dòng thẻ đã có → CHỈ encounter_count + 1 và
 *    last_encountered_at — KHÔNG ghi đè source, KHÔNG đụng bất
 *    kỳ trường FSRS nào (thẻ có thể đang giữa lịch ôn).
 *  - Thẻ MASTERED → bỏ qua hoàn toàn (không upsert, không
 *    event), trả enqueued: false — khớp luật Nhóm 2 của
 *    createSession vốn bỏ qua mastered.
 * Event cộng qua mergePendingLookupEvent với origin = 'quiz'
 * (giữ 'lookup' cũ nếu đã có, chỉ nâng 'manual' → 'quiz').
 */
export async function enqueueQuizWord(
  client: Queryable,
  profileId: string,
  headword: string,
  ctx: { articleId: string | null; segmentIndex: number | null; sentence: string | null }
): Promise<{ enqueued: boolean; mastered: boolean }> {
  const cardRes = await client.query(
    `SELECT learning_state FROM user_vocabularies WHERE profile_id = $1 AND word = $2`,
    [profileId, headword]
  );
  if (cardRes.rows.length > 0 && cardRes.rows[0].learning_state === 'MASTERED') {
    return { enqueued: false, mastered: true };
  }
  await client.query(
    `INSERT INTO user_vocabularies (id, profile_id, word, learning_state, mastery_level, is_saved, encounter_count, last_encountered_at, source)
     VALUES ($1, $2, $3, 'NEW', 0, false, 1, now(), 'quiz')
     ON CONFLICT (profile_id, word) DO UPDATE SET
       encounter_count = user_vocabularies.encounter_count + 1,
       last_encountered_at = now()`,
    [uuidv4(), profileId, headword]
  );
  await mergePendingLookupEvent(client, profileId, headword, {
    tokenRaw: headword,
    articleId: ctx.articleId,
    segmentIndex: ctx.segmentIndex,
    sentence: ctx.sentence,
    origin: 'quiz',
  });
  return { enqueued: true, mastered: false };
}

// ─── Ghi vết tra cứu TT-05 (mục 3.6) ────────────────────────

const UUID_RE = /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/;

/**
 * Ghi nhận một lượt tra THÀNH CÔNG: upsert thẻ (source 'lookup',
 * encounter +1) + ghi event vào hàng đợi; event chưa consumed của
 * cùng một từ thì gộp (cập nhật ngữ cảnh/mốc mới nhất), không thêm dòng.
 * Không resolve được headword → 404 và không ghi gì.
 */
export async function recordLookup(profileId: string, body: unknown): Promise<VocabServiceResult> {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return errorResult(422, 'VALIDATION_ERROR', 'Dữ liệu tra cứu không hợp lệ');
  }
  const b = body as Record<string, unknown>;

  // Ngữ cảnh bài/câu: tuỳ chọn, nhưng đã gửi thì phải đúng kiểu —
  // article_id là UUID trong DB, giá trị rác sẽ thành lỗi 500 ở tầng PG.
  let articleId: string | null = null;
  if (b.articleId !== undefined && b.articleId !== null) {
    if (typeof b.articleId !== 'string' || !UUID_RE.test(b.articleId)) {
      return errorResult(422, 'VALIDATION_ERROR', 'articleId không hợp lệ');
    }
    articleId = b.articleId;
  }
  let segmentIndex: number | null = null;
  if (b.segmentIndex !== undefined && b.segmentIndex !== null) {
    if (!Number.isInteger(b.segmentIndex) || (b.segmentIndex as number) < 0) {
      return errorResult(422, 'VALIDATION_ERROR', 'segmentIndex phải là số nguyên không âm');
    }
    segmentIndex = b.segmentIndex as number;
  }
  let sentence: string | null = null;
  if (b.sentence !== undefined && b.sentence !== null) {
    if (typeof b.sentence !== 'string' || b.sentence.length > 10000) {
      return errorResult(422, 'VALIDATION_ERROR', 'sentence phải là chuỗi tối đa 10000 ký tự');
    }
    sentence = b.sentence;
  }

  let resolved: Awaited<ReturnType<typeof resolveTokenToHeadword>>;
  try {
    resolved = await resolveTokenToHeadword(b.word);
  } catch (err) {
    console.error('[Vocab] recordLookup resolve error:', err);
    return errorResult(500, 'INTERNAL_ERROR', 'Lỗi máy chủ nội bộ');
  }
  if (!resolved.ok) {
    if (resolved.error === 'NOT_FOUND') {
      return errorResult(404, 'NOT_FOUND', 'Không tìm thấy từ trong từ điển');
    }
    return errorResult(422, 'VALIDATION_ERROR', resolved.error);
  }
  const headword = resolved.headword;

  let client;
  try {
    client = await pool.connect();
  } catch (err) {
    console.error('[Vocab] recordLookup connect error:', err);
    return errorResult(500, 'INTERNAL_ERROR', 'Lỗi máy chủ nội bộ');
  }

  try {
    await client.query('BEGIN');

    await client.query(
      `INSERT INTO user_vocabularies (id, profile_id, word, learning_state, mastery_level, is_saved, encounter_count, last_encountered_at, source)
       VALUES ($1, $2, $3, 'NEW', 0, false, 1, now(), 'lookup')
       ON CONFLICT (profile_id, word) DO UPDATE SET
         encounter_count = user_vocabularies.encounter_count + 1,
         last_encountered_at = now(),
         source = 'lookup'`,
      [uuidv4(), profileId, headword]
    );

    await mergePendingLookupEvent(client, profileId, headword, {
      tokenRaw: resolved.tokenRaw,
      articleId,
      segmentIndex,
      sentence,
    });

    // Đợt 3: trả kèm trạng thái Lưu hiện tại của thẻ để popup tra từ
    // khởi tạo đúng nút Lưu ngay lần mở đầu (trước đây phải bấm một
    // lần mới biết thẻ đã lưu hay chưa). Cộng thêm thuần tuý — các
    // trường cũ giữ nguyên.
    const savedRes = await client.query(
      `SELECT is_saved FROM user_vocabularies WHERE profile_id = $1 AND word = $2`,
      [profileId, headword]
    );
    const saved = savedRes.rows.length > 0 && savedRes.rows[0].is_saved === true;

    await client.query('COMMIT');
    return { status: 201, body: { queued: true, word: headword, saved } };
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    console.error('[Vocab] recordLookup error:', err);
    return errorResult(500, 'INTERNAL_ERROR', 'Lỗi máy chủ nội bộ');
  } finally {
    client.release();
  }
}

// ─── Lưu / bỏ lưu từ (mục 3.7 — favorite) ───────────────────

/**
 * Đặt is_saved cho một từ: resolve param về headword như lookups;
 * chưa có thẻ thì tạo mới với source 'manual'. Từ không có trong
 * từ điển → 404, không ghi gì (FK word → word_definitions).
 */
export async function setFavorite(profileId: string, rawWord: unknown, body: unknown): Promise<VocabServiceResult> {
  if (!body || typeof body !== 'object' || Array.isArray(body) || typeof (body as any).saved !== 'boolean') {
    return errorResult(422, 'VALIDATION_ERROR', 'saved phải là boolean');
  }
  const saved = (body as { saved: boolean }).saved;

  let resolved: Awaited<ReturnType<typeof resolveTokenToHeadword>>;
  try {
    resolved = await resolveTokenToHeadword(rawWord);
  } catch (err) {
    console.error('[Vocab] setFavorite resolve error:', err);
    return errorResult(500, 'INTERNAL_ERROR', 'Lỗi máy chủ nội bộ');
  }
  if (!resolved.ok) {
    if (resolved.error === 'NOT_FOUND') {
      return errorResult(404, 'NOT_FOUND', 'Không tìm thấy từ trong từ điển');
    }
    return errorResult(422, 'VALIDATION_ERROR', resolved.error);
  }

  try {
    await pool.query(
      `INSERT INTO user_vocabularies (id, profile_id, word, learning_state, mastery_level, is_saved, encounter_count, last_encountered_at, source)
       VALUES ($1, $2, $3, 'NEW', 0, $4, 1, now(), 'manual')
       ON CONFLICT (profile_id, word) DO UPDATE SET
         is_saved = EXCLUDED.is_saved`,
      [uuidv4(), profileId, resolved.headword, saved]
    );
    return { status: 200, body: { word: resolved.headword, saved } };
  } catch (err) {
    console.error('[Vocab] setFavorite error:', err);
    return errorResult(500, 'INTERNAL_ERROR', 'Lỗi máy chủ nội bộ');
  }
}

/**
 * Đọc trạng thái Lưu hiện tại của một từ (chỉ đọc, KHÔNG ghi gì):
 * resolve param về headword như setFavorite (từ không có trong từ
 * điển → 404), rồi đọc is_saved của thẻ; chưa có thẻ → saved=false.
 * Phục vụ các bề mặt không ghi vết tra (trang Từ điển độc lập):
 * chúng không gọi được recordLookup (endpoint đó upsert thẻ + ghi
 * event vào hàng đợi ôn) nên cần một đường đọc thuần để khởi tạo
 * đúng nút Lưu khi thẻ từ hiển thị.
 */
export async function getFavoriteStatus(profileId: string, rawWord: unknown): Promise<VocabServiceResult> {
  let resolved: Awaited<ReturnType<typeof resolveTokenToHeadword>>;
  try {
    resolved = await resolveTokenToHeadword(rawWord);
  } catch (err) {
    console.error('[Vocab] getFavoriteStatus resolve error:', err);
    return errorResult(500, 'INTERNAL_ERROR', 'Lỗi máy chủ nội bộ');
  }
  if (!resolved.ok) {
    if (resolved.error === 'NOT_FOUND') {
      return errorResult(404, 'NOT_FOUND', 'Không tìm thấy từ trong từ điển');
    }
    return errorResult(422, 'VALIDATION_ERROR', resolved.error);
  }

  try {
    const res = await pool.query(
      `SELECT is_saved FROM user_vocabularies WHERE profile_id = $1 AND word = $2`,
      [profileId, resolved.headword]
    );
    const saved = res.rows.length > 0 && res.rows[0].is_saved === true;
    return { status: 200, body: { word: resolved.headword, saved } };
  } catch (err) {
    console.error('[Vocab] getFavoriteStatus error:', err);
    return errorResult(500, 'INTERNAL_ERROR', 'Lỗi máy chủ nội bộ');
  }
}

// ─── Đặt / bỏ ĐÃ THUỘC (mục 3.7 — mastered, quy tắc 2.5) ────

/**
 * Đặt/bỏ trạng thái ĐÃ THUỘC cho một từ: resolve param về headword
 * như favorite; đặt thuộc thì upsert thẻ MASTERED (không xoá thẻ —
 * giữ nguyên lịch), bỏ thuộc thì khôi phục trạng thái suy từ thẻ.
 * Từ không có trong từ điển → 404.
 */
export async function setMastered(profileId: string, rawWord: unknown, body: unknown): Promise<VocabServiceResult> {
  if (!body || typeof body !== 'object' || Array.isArray(body) || typeof (body as any).mastered !== 'boolean') {
    return errorResult(422, 'VALIDATION_ERROR', 'mastered phải là boolean');
  }
  const mastered = (body as { mastered: boolean }).mastered;

  let resolved: Awaited<ReturnType<typeof resolveTokenToHeadword>>;
  try {
    resolved = await resolveTokenToHeadword(rawWord);
  } catch (err) {
    console.error('[Vocab] setMastered resolve error:', err);
    return errorResult(500, 'INTERNAL_ERROR', 'Lỗi máy chủ nội bộ');
  }
  if (!resolved.ok) {
    if (resolved.error === 'NOT_FOUND') {
      return errorResult(404, 'NOT_FOUND', 'Không tìm thấy từ trong từ điển');
    }
    return errorResult(422, 'VALIDATION_ERROR', resolved.error);
  }

  let client;
  try {
    client = await pool.connect();
  } catch (err) {
    console.error('[Vocab] setMastered connect error:', err);
    return errorResult(500, 'INTERNAL_ERROR', 'Lỗi máy chủ nội bộ');
  }
  try {
    await client.query('BEGIN');
    if (mastered) {
      await markCardMastered(client, profileId, resolved.headword, 'manual', new Date());
    } else {
      await unmarkCardMastered(client, profileId, resolved.headword);
    }
    await client.query('COMMIT');
    return { status: 200, body: { word: resolved.headword, mastered } };
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    console.error('[Vocab] setMastered error:', err);
    return errorResult(500, 'INTERNAL_ERROR', 'Lỗi máy chủ nội bộ');
  } finally {
    client.release();
  }
}

// ─── Đưa vào phiên học (mục 3.7 — enqueue) ──────────────────

/**
 * Nút "Đưa vào phiên học": từ chảy vào CHUNG hàng đợi
 * vocab_lookup_events (ngữ cảnh bài/câu rỗng, source thẻ 'manual')
 * để thuật toán trộn gói ở mục 5 không cần thêm nhánh riêng.
 * Đã có event chưa consumed (vd từ một lượt tra thật, kèm câu gốc)
 * thì GIỮ NGUYÊN event đó — không ghi đè ngữ cảnh bằng rỗng.
 */
export async function enqueueWord(profileId: string, rawWord: unknown): Promise<VocabServiceResult> {
  let resolved: Awaited<ReturnType<typeof resolveTokenToHeadword>>;
  try {
    resolved = await resolveTokenToHeadword(rawWord);
  } catch (err) {
    console.error('[Vocab] enqueueWord resolve error:', err);
    return errorResult(500, 'INTERNAL_ERROR', 'Lỗi máy chủ nội bộ');
  }
  if (!resolved.ok) {
    if (resolved.error === 'NOT_FOUND') {
      return errorResult(404, 'NOT_FOUND', 'Không tìm thấy từ trong từ điển');
    }
    return errorResult(422, 'VALIDATION_ERROR', resolved.error);
  }
  const headword = resolved.headword;

  let client;
  try {
    client = await pool.connect();
  } catch (err) {
    console.error('[Vocab] enqueueWord connect error:', err);
    return errorResult(500, 'INTERNAL_ERROR', 'Lỗi máy chủ nội bộ');
  }
  try {
    await client.query('BEGIN');

    await client.query(
      `INSERT INTO user_vocabularies (id, profile_id, word, learning_state, mastery_level, is_saved, encounter_count, last_encountered_at, source)
       VALUES ($1, $2, $3, 'NEW', 0, false, 1, now(), 'manual')
       ON CONFLICT (profile_id, word) DO UPDATE SET
         source = 'manual'`,
      [uuidv4(), profileId, headword]
    );

    const pending = await client.query(
      `SELECT id FROM vocab_lookup_events
        WHERE profile_id = $1 AND word = $2 AND consumed = false
        LIMIT 1`,
      [profileId, headword]
    );
    if (pending.rows.length === 0) {
      await client.query(
        `INSERT INTO vocab_lookup_events (id, profile_id, word, token_raw, article_id, segment_index, sentence)
         VALUES ($1, $2, $3, $4, NULL, NULL, NULL)`,
        [uuidv4(), profileId, headword, resolved.tokenRaw]
      );
    }

    await client.query('COMMIT');
    return { status: 201, body: { queued: true, word: headword } };
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    console.error('[Vocab] enqueueWord error:', err);
    return errorResult(500, 'INTERNAL_ERROR', 'Lỗi máy chủ nội bộ');
  } finally {
    client.release();
  }
}
