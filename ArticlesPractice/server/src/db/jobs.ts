import { pool } from './index';
import type { JobDiagnostics, StageCode, StageSubProgress } from '../types/pipeline';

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

/**
 * Postgres ném 22P02 (invalid_text_representation) khi jobId do
 * client truyền không phải UUID hợp lệ cho cột jobs.id (kiểu uuid) —
 * vd id bị cắt cụt khi chép tay ("71a5f06a-…-24708b7b8a" chỉ 34 ký
 * tự). Đó là "không tìm thấy job", không phải lỗi máy chủ: getJob
 * trả null để route trả 404 thay vì 500.
 */
function isInvalidUuidError(err: unknown): boolean {
  return (err as { code?: string })?.code === '22P02';
}

// ─── jobs.stage + cột tiến độ (migration 017) ───────────────
// Cùng cơ chế phòng thủ như profile_id ở trên: trước khi migration 017
// chạy trên DB thật, getJob/updateJobStage phải thoái hoá êm thay vì
// crash. Kiểm tra cột 'stage' (đại diện cho cả bộ 5 cột của 017) được
// cache trong suốt vòng đời tiến trình.

let progressColumnsCache: boolean | null = null;

async function hasProgressColumns(): Promise<boolean> {
  if (progressColumnsCache !== null) return progressColumnsCache;
  try {
    const result = await pool.query(
      `SELECT 1 FROM information_schema.columns
       WHERE table_schema = 'public' AND table_name = 'jobs' AND column_name = 'stage'
       LIMIT 1`
    );
    progressColumnsCache = result.rows.length > 0;
  } catch {
    progressColumnsCache = false;
  }
  return progressColumnsCache;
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

/** Bộ thực thi SQL tối thiểu (pool hoặc PoolClient trong transaction). */
export interface JobSqlExecutor {
  query(text: string, params?: unknown[]): Promise<{ rows: any[] }>;
}

/**
 * Biến thể createJob chạy trên một client ĐANG TRONG transaction
 * (đợt Trải nghiệm khách 2026-10-26): cổng 1 bài free khoá
 * advisory theo hồ sơ khách, đếm bài/job rồi INSERT job ngay
 * trong cùng transaction — đếm và tạo phải nguyên tử, nếu INSERT
 * qua pool (createJob thường) thì hai request đồng thời của cùng
 * khách vẫn lọt nhau giữa lúc đếm và lúc tạo. Đường tài khoản
 * giữ nguyên createJob cũ. Cùng cơ chế thoái hoá khi DB chưa có
 * cột profile_id như createJob.
 */
export async function createJobWithClient(
  client: JobSqlExecutor,
  jobId: string,
  profileId?: string,
): Promise<void> {
  if (profileId && (await hasProfileIdColumn())) {
    try {
      await client.query(
        `INSERT INTO jobs (id, status, profile_id) VALUES ($1, 'processing', $2)`,
        [jobId, profileId],
      );
      return;
    } catch (err) {
      if (!isUndefinedColumnError(err)) throw err;
      profileColumnCache = false;
    }
  }
  await client.query(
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

// ─── Chẩn đoán theo job (migration 029) ─────────────────────
// Cùng cơ chế phòng thủ như cột tiến độ: trước khi migration 029
// chạy trên DB thật, đọc/ghi diagnostics phải thoái hoá êm thay vì
// crash. Kiểm tra cột được cache trong suốt vòng đời tiến trình.

let diagnosticsColumnCache: boolean | null = null;

async function hasDiagnosticsColumn(): Promise<boolean> {
  if (diagnosticsColumnCache !== null) return diagnosticsColumnCache;
  try {
    const result = await pool.query(
      `SELECT 1 FROM information_schema.columns
       WHERE table_schema = 'public' AND table_name = 'jobs' AND column_name = 'diagnostics'
       LIMIT 1`
    );
    diagnosticsColumnCache = result.rows.length > 0;
  } catch {
    diagnosticsColumnCache = false;
  }
  return diagnosticsColumnCache;
}

/**
 * Ghi đè toàn bộ chẩn đoán của job. Hàm này NÉM lỗi như các hàm
 * update khác — bên gọi phải bọc best-effort (ghi chẩn đoán không
 * bao giờ được làm hỏng job). DB chưa có cột diagnostics (chưa
 * migrate) thì bỏ qua êm.
 */
export async function updateJobDiagnostics(
  jobId: string,
  diagnostics: JobDiagnostics,
): Promise<void> {
  if (!(await hasDiagnosticsColumn())) return;
  try {
    await pool.query(
      `UPDATE jobs SET diagnostics = $1::jsonb, updated_at = NOW() WHERE id = $2`,
      [JSON.stringify(diagnostics), jobId],
    );
  } catch (err) {
    if (!isUndefinedColumnError(err)) throw err;
    diagnosticsColumnCache = false;
  }
}

/**
 * Dựng reporter chẩn đoán cho một job: các patch được GỘP trong bộ
 * nhớ (patch sau thắng ở các khoá trùng) và ghi toàn bộ object sau
 * mỗi patch. Mọi lỗi ghi DB đều được nuốt kèm console.warn —
 * reporter không bao giờ ném lỗi ra ngoài (mẫu
 * createJobStageReporter).
 */
export function createJobDiagnosticsReporter(
  jobId: string,
): (patch: Partial<JobDiagnostics>) => Promise<void> {
  let merged: JobDiagnostics = {};
  return async (patch) => {
    merged = { ...merged, ...patch };
    try {
      await updateJobDiagnostics(jobId, merged);
    } catch (err) {
      console.warn(`[Jobs] Không ghi được chẩn đoán job ${jobId} — bỏ qua:`, err);
    }
  };
}

// ─── Reaper job mồ côi (services/jobReaper.ts) ───────────────
// Job 'processing' thuộc về một tiến trình: tiến trình đó chết
// (OOM/restart/deploy) thì không ai cập nhật job nữa và nó kẹt
// 'processing' vĩnh viễn trong DB. Hai hàm dưới đây là tầng DB của
// reaper: liệt kê các job đang processing để tầng service lọc bằng
// logic thuần, rồi đánh failed hàng loạt CÓ KIỂM TRA LẠI status +
// updated_at ngay trong câu UPDATE — job vừa kịp cập nhật tiến độ
// giữa lúc quét (tức đang sống thật) không bao giờ bị dọn nhầm.

export interface ProcessingJobRow {
  id: string;
  status: string;
  updated_at: Date;
}

export async function listProcessingJobs(): Promise<ProcessingJobRow[]> {
  const result = await pool.query(
    `SELECT id, status, updated_at FROM jobs WHERE status = 'processing'`,
  );
  return result.rows as ProcessingJobRow[];
}

export async function failStaleProcessingJobs(
  jobIds: string[],
  message: string,
  cutoff: Date,
): Promise<number> {
  if (jobIds.length === 0) return 0;
  const result = await pool.query(
    `UPDATE jobs SET status = 'failed', error_message = $1, updated_at = NOW()
     WHERE id = ANY($2::uuid[]) AND status = 'processing' AND updated_at < $3`,
    [message, jobIds, cutoff],
  );
  return result.rowCount ?? 0;
}

/**
 * Xoá hẳn một dòng job. Chỉ dùng cho đường đua idempotency
 * (P2-14): request thua claim khoá phải dọn job thừa vừa tạo
 * trước khi pipeline kịp chạy — job chưa từng được trả cho
 * client nào khác ngoài request đó nên xoá là an toàn.
 */
export async function deleteJob(jobId: string): Promise<void> {
  await pool.query(`DELETE FROM jobs WHERE id = $1`, [jobId]);
}

export interface JobRecord {
  status: string;
  article_id: string | null;
  error_message: string | null;
  /** null khi job được tạo trước lúc có cột profile_id (dữ liệu cũ) hoặc DB chưa migrate. */
  profile_id: string | null;
  /** Mã giai đoạn hiện tại (migration 017); null = chưa báo tiến độ nào / DB chưa migrate. */
  stage: string | null;
  /** Vị trí 1-based của giai đoạn trong tổng số giai đoạn của mode chạy. */
  stage_index: number | null;
  stage_total: number | null;
  /** Tiến độ con trong giai đoạn (vd đoạn tách câu / batch dịch đã xong). */
  sub_done: number | null;
  sub_total: number | null;
  /** Chẩn đoán theo job (migration 029); null = chưa ghi / DB chưa migrate. */
  diagnostics: JobDiagnostics | null;
}

function normalizeJobRow(row: Record<string, unknown>): JobRecord {
  // pg trả JSONB dạng object đã parse; phòng thủ thêm dạng chuỗi.
  let diagnostics: JobDiagnostics | null = null;
  const rawDiag = row.diagnostics;
  if (rawDiag && typeof rawDiag === 'object') {
    diagnostics = rawDiag as JobDiagnostics;
  } else if (typeof rawDiag === 'string' && rawDiag.length > 0) {
    try {
      diagnostics = JSON.parse(rawDiag) as JobDiagnostics;
    } catch {
      diagnostics = null;
    }
  }
  return {
    status: row.status as string,
    article_id: (row.article_id as string | null) ?? null,
    error_message: (row.error_message as string | null) ?? null,
    profile_id: (row.profile_id as string | null) ?? null,
    stage: (row.stage as string | null) ?? null,
    stage_index: (row.stage_index as number | null) ?? null,
    stage_total: (row.stage_total as number | null) ?? null,
    sub_done: (row.sub_done as number | null) ?? null,
    sub_total: (row.sub_total as number | null) ?? null,
    diagnostics,
  };
}

export async function getJob(jobId: string): Promise<JobRecord | null> {
  const withProfile = await hasProfileIdColumn();
  const withProgress = await hasProgressColumns();
  const withDiagnostics = await hasDiagnosticsColumn();
  const columns = ['status', 'article_id', 'error_message'];
  if (withProfile) columns.push('profile_id');
  if (withProgress) columns.push('stage', 'stage_index', 'stage_total', 'sub_done', 'sub_total');
  if (withDiagnostics) columns.push('diagnostics');
  try {
    const result = await pool.query(
      `SELECT ${columns.join(', ')} FROM jobs WHERE id = $1`,
      [jobId],
    );
    if (result.rows.length === 0) return null;
    return normalizeJobRow(result.rows[0]);
  } catch (err) {
    if (isInvalidUuidError(err)) return null;
    if (!isUndefinedColumnError(err)) throw err;
    // Một cột bị xoá giữa chừng (DB chưa chạy đủ migration) — hạ cache
    // và rơi xuống SELECT tối thiểu như hành vi trước 017.
    profileColumnCache = false;
    progressColumnsCache = false;
    diagnosticsColumnCache = false;
  }
  try {
    const result = await pool.query(
      `SELECT status, article_id, error_message FROM jobs WHERE id = $1`,
      [jobId],
    );
    if (result.rows.length === 0) return null;
    return normalizeJobRow(result.rows[0]);
  } catch (err) {
    if (isInvalidUuidError(err)) return null;
    throw err;
  }
}

// ─── Ghi tiến độ (migration 017) ────────────────────────────

export interface JobStageUpdate {
  stage: StageCode;
  /** Vị trí 1-based của giai đoạn trong danh sách giai đoạn của mode chạy. */
  stageIndex: number;
  stageTotal: number;
  /** null khi giai đoạn không có tiến độ con (xoá tín hiệu con cũ). */
  subDone: number | null;
  subTotal: number | null;
}

/**
 * Ghi một mốc tiến độ của job xuống DB. Hàm này NÉM lỗi như các hàm
 * update khác — bên gọi (pipeline/runner) phải bọc best-effort vì báo
 * tiến độ không bao giờ được làm hỏng job.
 */
export async function updateJobStage(jobId: string, update: JobStageUpdate): Promise<void> {
  await pool.query(
    `UPDATE jobs
     SET stage = $1, stage_index = $2, stage_total = $3, sub_done = $4, sub_total = $5, updated_at = NOW()
     WHERE id = $6`,
    [update.stage, update.stageIndex, update.stageTotal, update.subDone, update.subTotal, jobId],
  );
}

/**
 * Dựng reporter tiến độ cho một job theo danh sách giai đoạn của mode
 * chạy (thứ tự mảng = thứ tự pipeline; stageIndex tính 1-based từ đó).
 * Reporter ghi ĐÚNG những gì được gọi: gọi kèm `sub` thì ghi tiến độ
 * con, gọi không kèm thì reset sub_done/sub_total về null (vào giai đoạn
 * mới). Mọi lỗi ghi DB đều được nuốt kèm console.warn — reporter không
 * bao giờ ném lỗi ra ngoài.
 */
export function createJobStageReporter(
  jobId: string,
  stageOrder: readonly StageCode[],
): (stage: StageCode, sub?: StageSubProgress) => Promise<void> {
  const stageTotal = stageOrder.length;
  return async (stage, sub) => {
    try {
      await updateJobStage(jobId, {
        stage,
        stageIndex: stageOrder.indexOf(stage) + 1,
        stageTotal,
        subDone: sub?.done ?? null,
        subTotal: sub?.total ?? null,
      });
    } catch (err) {
      console.warn(`[Jobs] Không ghi được tiến độ job ${jobId} (${stage}) — bỏ qua:`, err);
    }
  };
}
