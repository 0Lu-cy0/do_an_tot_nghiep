import { pool } from './index';

export async function createJob(jobId: string): Promise<void> {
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

export async function getJob(
  jobId: string,
): Promise<{ status: string; article_id: string | null; error_message: string | null } | null> {
  const result = await pool.query(
    `SELECT status, article_id, error_message FROM jobs WHERE id = $1`,
    [jobId],
  );
  if (result.rows.length === 0) return null;
  return result.rows[0];
}
