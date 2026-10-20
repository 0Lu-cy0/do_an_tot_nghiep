import { pool } from './index';

// ─── jobs.profile_id (B-04) ─────────────────────────────────
// GET /job/:jobId cần biết job thuộc profile nào để chặn IDOR. Cột
// profile_id được thêm bằng migration của đội impl-10
// (ALTER TABLE jobs ADD COLUMN IF NOT EXISTS profile_id TEXT).
// Cho tới khi migration đó chạy trên DB thật, các hàm ở đây TỰ KIỂM TRA
// information_schema và fallback về hành vi cũ (job không gắn profile)
// thay vì crash — kiểm tra được cache trong suốt vòng đời tiến trình,
// và lỗi "cột không tồn tại" (42703) cũng được xử lý phòng thủ.

let profileColumnCache: boolean | null = null;

async function hasProfileIdColumn(): Promise<boolean> {
  if (profileColumnCache !== null) return profileColumnCache;
  try {
    const result = await pool.query(
      `SELECT 1 FROM information_schema.columns
       WHERE table_schema = 'public' AND table_name = 'jobs' AND column_name = 'profile_id'
       LIMIT 1`
    );
    profileColumnCache = result.rows.length > 0;
  } catch {
    profileColumnCache = false;
  }
  return profileColumnCache;
}

function isUndefinedColumnError(err: unknown): boolean {
  return (err as { code?: string })?.code === '42703';
}

export async function createJob(jobId: string, profileId?: string): Promise<void> {
  if (profileId && (await hasProfileIdColumn())) {
    try {
      await pool.query(
        `INSERT INTO jobs (id, status, profile_id) VALUES ($1, 'processing', $2)`,
        [jobId, profileId],
      );
      return;
    } catch (err) {
      if (!isUndefinedColumnError(err)) throw err;
      // Cột bị xoá giữa chừng — hạ cache và rơi xuống insert thường.
      profileColumnCache = false;
    }
  }
  await pool.query(
    `INSERT INTO jobs (id, status) VALUES ($1, 'processing')`,
    [jobId],
  );
}

export async function updateJobCompleted(jobId: string, articleId: string): Promise<void> {
  await pool.query(
    `UPDATE jobs SET status = 'completed', article_id = $1, updated_at = NOW() WHERE id = $2`,
    [articleId, jobId],
  );
}

export async function updateJobFailed(jobId: string, message: string): Promise<void> {
  await pool.query(
    `UPDATE jobs SET status = 'failed', error_message = $1, updated_at = NOW() WHERE id = $2`,
    [message, jobId],
  );
}

export interface JobRecord {
  status: string;
  article_id: string | null;
  error_message: string | null;
  /** null khi job được tạo trước lúc có cột profile_id (dữ liệu cũ) hoặc DB chưa migrate. */
  profile_id: string | null;
}

export async function getJob(jobId: string): Promise<JobRecord | null> {
  if (await hasProfileIdColumn()) {
    try {
      const result = await pool.query(
        `SELECT status, article_id, error_message, profile_id FROM jobs WHERE id = $1`,
        [jobId],
      );
      if (result.rows.length === 0) return null;
      return result.rows[0];
    } catch (err) {
      if (!isUndefinedColumnError(err)) throw err;
      profileColumnCache = false;
    }
  }
  const result = await pool.query(
    `SELECT status, article_id, error_message FROM jobs WHERE id = $1`,
    [jobId],
  );
  if (result.rows.length === 0) return null;
  return { ...result.rows[0], profile_id: null };
}
