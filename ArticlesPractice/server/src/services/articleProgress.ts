/**
 * Tiến trình học theo tài khoản (migration 032, đợt 2026-10-26).
 *
 * Trước đợt này tiến trình (đang học tới câu nào) chỉ sống trong
 * localStorage của từng trình duyệt/thiết bị: học trên điện thoại
 * rồi mở thư viện trên máy tính là thấy "Đã học 0/37 câu (0%)".
 * Service này là nguồn sự thật phía server cho tiến trình, keyed
 * theo (profile_id, article_id) — chỉ chủ tài khoản chạm được dữ
 * liệu của mình (route chốt own-only bằng resolveArticleAccess
 * trước khi gọi vào đây).
 *
 * Quy tắc ghi (chốt theo đúng triết lý "tiến độ không bao giờ
 * lùi" mà engine phía client đã giữ bằng progressFloorRef):
 *  - Vị trí (segment_index, word_index) là ĐƠN ĐIỆU: một bản PUT
 *    ở vị trí thấp hơn bản đang lưu bị phớt lờ (giữ nguyên bản
 *    cao hơn, kể cả thống kê/thời gian đi kèm) — chống đúng lớp
 *    lỗi "tiến trình tụt về 0" do tab cũ/máy cũ đồng bộ muộn.
 *  - Ngoại lệ duy nhất: PUT kèm `reset: true` (luồng Học lại từ
 *    đầu) thay TOÀN BỘ bản ghi, gồm cả việc gỡ completed_at.
 *  - `completed: true` chốt completed_at và nó DÍNH: PUT thường
 *    sau đó không gỡ được; chỉ reset mới gỡ.
 *  - Quyết định thắng/thua làm trong transaction với
 *    SELECT ... FOR UPDATE để hai tab/máy ghi đồng thời không
 *    đạp nhau (hàng của chính user đó, mức tranh chấp thấp).
 */

import { pool } from '../db';

export interface ArticleProgressApi {
  segmentIndex: number;
  wordIndex: number;
  punctuationMode: boolean;
  correct: number;
  wrong: number;
  wrongWords: string[];
  timeSpentSeconds: number;
  completedAt: string | null;
  updatedAt: string;
}

export interface ArticleProgressInput {
  segmentIndex: number;
  wordIndex: number;
  punctuationMode: boolean;
  correct: number;
  wrong: number;
  wrongWords: string[];
  timeSpentSeconds: number;
  completed?: boolean;
  reset?: boolean;
}

interface ProgressRow {
  profile_id: string;
  article_id: string;
  segment_index: number;
  word_index: number;
  punctuation_mode: boolean;
  correct_count: number;
  wrong_count: number;
  wrong_words: unknown;
  time_spent_seconds: number;
  completed_at: Date | string | null;
  updated_at: Date | string;
}

const PROGRESS_COLUMNS =
  'profile_id, article_id, segment_index, word_index, punctuation_mode, correct_count, wrong_count, wrong_words, time_spent_seconds, completed_at, updated_at';

function toIso(value: Date | string | null): string | null {
  if (value === null || value === undefined) return null;
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

function rowToApi(row: ProgressRow): ArticleProgressApi {
  return {
    segmentIndex: Number(row.segment_index) || 0,
    wordIndex: Number(row.word_index) || 0,
    punctuationMode: row.punctuation_mode === true,
    correct: Number(row.correct_count) || 0,
    wrong: Number(row.wrong_count) || 0,
    wrongWords: Array.isArray(row.wrong_words) ? (row.wrong_words as string[]) : [],
    timeSpentSeconds: Number(row.time_spent_seconds) || 0,
    completedAt: toIso(row.completed_at),
    updatedAt: toIso(row.updated_at) ?? new Date(0).toISOString(),
  };
}

/** Đọc tiến trình của (profile, bài); null khi chưa từng học. */
export async function getArticleProgress(
  profileId: string,
  articleId: string
): Promise<ArticleProgressApi | null> {
  const result = await pool.query(
    `SELECT ${PROGRESS_COLUMNS} FROM article_progress WHERE profile_id = $1 AND article_id = $2`,
    [profileId, articleId]
  );
  if (result.rows.length === 0) return null;
  return rowToApi(result.rows[0] as ProgressRow);
}

/**
 * Ghi tiến trình theo quy tắc đơn điệu ở đầu file. Trả bản ghi
 * hiệu lực SAU khi áp quy tắc (có thể là bản cũ nếu bản PUT thua).
 */
export async function upsertArticleProgress(
  profileId: string,
  articleId: string,
  input: ArticleProgressInput
): Promise<ArticleProgressApi> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const existingRes = await client.query(
      `SELECT ${PROGRESS_COLUMNS} FROM article_progress WHERE profile_id = $1 AND article_id = $2 FOR UPDATE`,
      [profileId, articleId]
    );
    const existing = (existingRes.rows[0] as ProgressRow | undefined) ?? null;

    let row: ProgressRow;

    if (!existing) {
      const inserted = await client.query(
        `INSERT INTO article_progress (${PROGRESS_COLUMNS})
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb, $9, $10, now())
         RETURNING ${PROGRESS_COLUMNS}`,
        [
          profileId,
          articleId,
          input.segmentIndex,
          input.wordIndex,
          input.punctuationMode,
          input.correct,
          input.wrong,
          JSON.stringify(input.wrongWords),
          input.timeSpentSeconds,
          input.completed ? new Date().toISOString() : null,
        ]
      );
      row = inserted.rows[0] as ProgressRow;
    } else {
      const incomingWins =
        input.reset === true ||
        input.segmentIndex > Number(existing.segment_index) ||
        (input.segmentIndex === Number(existing.segment_index) &&
          input.wordIndex >= Number(existing.word_index));

      if (incomingWins) {
        // completed_at: reset thường → gỡ (trừ khi chính lượt này
        // cũng báo completed); không reset → giữ mốc cũ nếu lượt
        // này không báo completed (dính), có báo thì giữ mốc đầu.
        let completedAt: string | null;
        if (input.completed) {
          completedAt = input.reset
            ? new Date().toISOString()
            : (toIso(existing.completed_at) ?? new Date().toISOString());
        } else {
          completedAt = input.reset ? null : toIso(existing.completed_at);
        }
        const updated = await client.query(
          `UPDATE article_progress
           SET segment_index = $3, word_index = $4, punctuation_mode = $5,
               correct_count = $6, wrong_count = $7, wrong_words = $8::jsonb,
               time_spent_seconds = $9, completed_at = $10, updated_at = now()
           WHERE profile_id = $1 AND article_id = $2
           RETURNING ${PROGRESS_COLUMNS}`,
          [
            profileId,
            articleId,
            input.segmentIndex,
            input.wordIndex,
            input.punctuationMode,
            input.correct,
            input.wrong,
            JSON.stringify(input.wrongWords),
            input.timeSpentSeconds,
            completedAt,
          ]
        );
        row = updated.rows[0] as ProgressRow;
      } else if (input.completed && !existing.completed_at) {
        // Bản PUT thua về vị trí nhưng mang tin hoàn thành (vd
        // thiết bị học dở ở vị trí thấp hơn thiết bị khác, nhưng
        // là thiết bị bấm hoàn thành buổi) → chỉ chốt completed.
        const updated = await client.query(
          `UPDATE article_progress
           SET completed_at = $3, updated_at = now()
           WHERE profile_id = $1 AND article_id = $2
           RETURNING ${PROGRESS_COLUMNS}`,
          [profileId, articleId, new Date().toISOString()]
        );
        row = updated.rows[0] as ProgressRow;
      } else {
        // Bản PUT thua và không mang gì mới: giữ nguyên bản đang
        // lưu (không đụng updated_at — không có gì thay đổi thật).
        row = existing;
      }
    }

    await client.query('COMMIT');
    return rowToApi(row);
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

/** Xoá tiến trình (luồng Học lại từ đầu chủ động của người dùng). */
export async function deleteArticleProgress(profileId: string, articleId: string): Promise<void> {
  await pool.query('DELETE FROM article_progress WHERE profile_id = $1 AND article_id = $2', [
    profileId,
    articleId,
  ]);
}

/**
 * Tiến trình rút gọn cho danh sách bài (thẻ thư viện chỉ cần
 * segment_index + đã xong hay chưa). Trả Map articleId → tóm tắt;
 * bài chưa học vắng mặt trong Map.
 */
export async function getProgressSummaries(
  profileId: string,
  articleIds: string[]
): Promise<Map<string, { segmentIndex: number; completed: boolean }>> {
  const map = new Map<string, { segmentIndex: number; completed: boolean }>();
  if (articleIds.length === 0) return map;
  const result = await pool.query(
    'SELECT article_id, segment_index, completed_at FROM article_progress WHERE profile_id = $1 AND article_id = ANY($2)',
    [profileId, articleIds]
  );
  for (const row of result.rows as Array<{ article_id: string; segment_index: number; completed_at: unknown }>) {
    map.set(row.article_id, {
      segmentIndex: Number(row.segment_index) || 0,
      completed: row.completed_at !== null && row.completed_at !== undefined,
    });
  }
  return map;
}
