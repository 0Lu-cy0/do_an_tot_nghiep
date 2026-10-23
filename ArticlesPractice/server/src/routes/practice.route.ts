import { Router, Request, Response, NextFunction } from 'express';
import multer from 'multer';
import fs from 'fs';
import path from 'path';
import { randomUUID as uuidv4 } from 'node:crypto';
import { createJob, getJob } from '../db/jobs';
import { deleteArticle, getArticle } from '../db/articles';
import { runPipelineAsync } from '../pipeline/runner';
import { fetchUrlMetadata } from '../pipeline/downloader';
import { runUrlPipeline } from '../pipeline/urlRunner';
import { deleteArticleFiles } from '../pipeline/uploader';
import { authenticateProfile, checkOwnership } from '../middleware/auth';
import { pool } from '../db';

const router = Router();

// Multer — lưu file upload vào temp/
const TEMP_ROOT = path.resolve(process.cwd(), 'temp');

const storage = multer.diskStorage({
  destination: (_req, _file, cb) => {
    cb(null, TEMP_ROOT);
  },
  filename: (_req, file, cb) => {
    const ext = path.extname(file.originalname) || '.mp4';
    cb(null, `upload_${Date.now()}${ext}`);
  },
});

const upload = multer({
  storage,
  limits: { fileSize: 500 * 1024 * 1024 }, // 500 MB max
  fileFilter: (_req, file, cb) => {
    const allowed = [
      'video/mp4', 'video/webm', 'video/quicktime',
      'audio/mpeg', 'audio/wav', 'audio/ogg', 'audio/mp4',
      'audio/x-m4a', 'audio/aac',
    ];
    if (allowed.includes(file.mimetype)) {
      cb(null, true);
    } else {
      cb(new Error(`Định dạng file không được hỗ trợ: ${file.mimetype}`));
    }
  },
});

// ─── Upload wrapper (B-12) ──────────────────────────────────
// Bọc upload.single để lỗi Multer trả đúng 400/413 thay vì rơi xuống
// error handler toàn cục thành 500; lỗi định dạng file (fileFilter)
// trả 400 kèm thông điệp tiếng Việt thân thiện đã có sẵn.
function uploadSingle(req: Request, res: Response, next: NextFunction): void {
  upload.single('file')(req, res, (err: unknown) => {
    if (!err) {
      next();
      return;
    }
    if (err instanceof multer.MulterError) {
      if (err.code === 'LIMIT_FILE_SIZE') {
        res.status(413).json({
          error: { code: 'LIMIT_FILE_SIZE', message: 'File vượt quá dung lượng tối đa cho phép (500 MB)' },
        });
        return;
      }
      res.status(400).json({
        error: { code: err.code, message: 'File tải lên không hợp lệ' },
      });
      return;
    }
    const message = err instanceof Error ? err.message : '';
    if (message.startsWith('Định dạng file không được hỗ trợ:')) {
      res.status(400).json({ error: { code: 'UNSUPPORTED_FILE_FORMAT', message } });
      return;
    }
    res.status(400).json({
      error: { code: 'INVALID_FILE', message: 'File tải lên không hợp lệ' },
    });
  });
}

/** Dọn file tạm của multer khi request bị từ chối sau lúc file đã ghi xuống đĩa (B-12). */
async function cleanupUploadedFile(req: Request): Promise<void> {
  const filePath = (req as Request & { file?: Express.Multer.File }).file?.path;
  if (!filePath) return;
  try {
    await fs.promises.unlink(filePath);
  } catch { /* file đã bị dọn hoặc không tồn tại — bỏ qua */ }
}

/**
 * Kiểm tra quyền sở hữu bài viết cho các route đọc.
 * Trả 'ok' | 'not_found' | 'forbidden'.
 * Bài cũ chưa ghi profile_id (dữ liệu trước migration 012) được coi là
 * chưa có chủ ghi nhận → vẫn cho chủ phiên hiện tại đọc (tránh phá dữ liệu
 * cũ), nhưng bài ĐÃ có chủ khác thì chặn.
 */
async function resolveArticleAccess(
  articleId: string,
  profileId: string
): Promise<'ok' | 'not_found' | 'forbidden'> {
  const result = await pool.query(
    'SELECT profile_id FROM practice_articles WHERE id = $1',
    [articleId]
  );
  if (result.rows.length === 0) return 'not_found';
  const owner = result.rows[0].profile_id as string | null;
  if (owner && owner !== profileId) return 'forbidden';
  return 'ok';
}

/**
 * GET /api/practice
 * Response: ArticleListItem[]
 * B-04: bắt buộc authenticateProfile và CHỈ trả bài của profile hiện tại
 * (trước đây list toàn bộ bài của mọi người dùng, không auth).
 * Lưu ý: db/articles.ts ngoài phạm vi sửa của đợt này nên truy vấn lọc
 * theo profile được thực hiện tại route với cùng shape kết quả như
 * listArticles(); khi articles.ts được sửa, nên chuyển thành
 * listArticles(profileId) và bỏ truy vấn tại đây.
 */
router.get('/', authenticateProfile, async (req: Request, res: Response): Promise<void> => {
  try {
    const result = await pool.query(
      `SELECT
         pa.id,
         pa.title,
         pa.created_at,
         COUNT(s.id)::int AS segment_count,
         MAX(s.end_time) AS duration_seconds
       FROM practice_articles pa
       LEFT JOIN segments s ON s.article_id = pa.id
       WHERE pa.profile_id = $1
       GROUP BY pa.id
       ORDER BY pa.created_at DESC`,
      [req.profileId]
    );
    res.json(result.rows);
  } catch (err: unknown) {
    console.error('[Practice Route] List articles error:', err);
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: 'Không thể lấy danh sách bài viết' } });
  }
});

/**
 * POST /api/practice/upload
 * Body: multipart/form-data { title: string, file: audio/video }
 * Response: 202 { jobId: string }
 */
router.post('/upload', authenticateProfile, uploadSingle, async (req: Request, res: Response): Promise<void> => {
  try {
    if (!req.file) {
      res.status(400).json({ error: { code: 'NO_FILE_UPLOADED', message: 'Chưa có file nào được tải lên. Tên trường file phải là "file".' } });
      return;
    }

    const title = typeof req.body.title === 'string' ? req.body.title.trim() : '';
    if (!title || title.length < 3) {
      // File đã nằm trên đĩa temp — phải dọn trước khi trả lỗi (B-12).
      await cleanupUploadedFile(req);
      res.status(400).json({ error: { code: 'VALIDATION_ERROR', message: 'Tiêu đề phải có ít nhất 3 ký tự.' } });
      return;
    }

    const jobId = uuidv4();
    const profileId = req.profileId!;

    // Insert job into DB (gắn profile để GET /job chỉ chủ job xem được — B-04)
    await createJob(jobId, profileId);

    // Fire and forget — do NOT await
    runPipelineAsync(req.file, title, jobId, profileId).catch((err) => {
      console.error(`[Practice Route] Unhandled runner error for job ${jobId}:`, err);
    });

    res.status(202).json({ jobId });
  } catch (err: unknown) {
    console.error('[Practice Route] Upload error:', err);
    await cleanupUploadedFile(req);
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: 'Tải file lên thất bại' } });
  }
});

/**
 * GET /api/practice/job/:jobId
 * Response: { status, articleId?, message?,
 *             stage?, stageIndex?, stageTotal?, subDone?, subTotal? }
 * (các trường tiến độ chỉ có nghĩa khi status = 'processing'; ở nhánh
 * 'failed', stage là giai đoạn cuối trước khi job hỏng)
 */
router.get('/job/:jobId', authenticateProfile, async (req: Request, res: Response): Promise<void> => {
  try {
    const jobId = req.params.jobId as string;
    const job = await getJob(jobId);
    if (!job) {
      res.status(404).json({ error: { code: 'JOB_NOT_FOUND', message: 'Không tìm thấy tiến trình xử lý' } });
      return;
    }

    // B-04: chỉ chủ job mới xem được trạng thái. Job đã gắn profile_id mà
    // không khớp → trả 404 như không tồn tại (không lộ thông tin job của
    // người khác). Job cũ chưa gắn profile (trước migration) thì suy ra
    // chủ qua bài viết đã tạo (article_id) khi có; job đang xử lý chưa có
    // cả hai thì mới cho qua theo phiên đã xác thực (tương thích ngược).
    if (job.profile_id) {
      if (job.profile_id !== req.profileId) {
        res.status(404).json({ error: { code: 'JOB_NOT_FOUND', message: 'Không tìm thấy tiến trình xử lý' } });
        return;
      }
    } else if (job.article_id) {
      const access = await resolveArticleAccess(job.article_id, req.profileId!);
      if (access !== 'ok') {
        res.status(404).json({ error: { code: 'JOB_NOT_FOUND', message: 'Không tìm thấy tiến trình xử lý' } });
        return;
      }
    }

    if (job.status === 'processing') {
      // Tiến độ (migration 017): các trường null khi pipeline chưa báo
      // mốc nào hoặc DB chưa migrate — FE hiểu là "chưa có tiến độ".
      res.json({
        status: 'processing',
        stage: job.stage,
        stageIndex: job.stage_index,
        stageTotal: job.stage_total,
        subDone: job.sub_done,
        subTotal: job.sub_total,
      });
    } else if (job.status === 'completed') {
      res.json({ status: 'completed', articleId: job.article_id });
    } else {
      // Kèm giai đoạn cuối trước khi hỏng để FE/người dùng biết job
      // chết ở bước nào (null nếu hỏng trước mốc tiến độ đầu tiên).
      res.json({ status: 'failed', message: job.error_message, stage: job.stage });
    }
  } catch (err: unknown) {
    console.error('[Practice Route] Get job status error:', err);
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: 'Không thể lấy trạng thái tiến trình xử lý' } });
  }
});

/**
 * GET /api/practice/url-info
 * Query: url (string)
 * Response: UrlMetadata JSON
 */
router.get('/url-info', authenticateProfile, async (req: Request, res: Response): Promise<void> => {
  const { url } = req.query;

  if (!url || typeof url !== 'string') {
    res.status(400).json({ error: { code: 'VALIDATION_ERROR', message: 'Thiếu tham số url' } });
    return;
  }

  // Basic sanity check — must be a valid URL
  try {
    new URL(url);
  } catch {
    res.status(400).json({ error: { code: 'VALIDATION_ERROR', message: 'Định dạng URL không hợp lệ' } });
    return;
  }

  try {
    const metadata = await fetchUrlMetadata(url);
    res.json(metadata);
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Unknown error';
    console.error('[url-info] error:', message);
    res.status(422).json({
      error: { code: 'URL_FETCH_FAILED', message: 'Không thể lấy thông tin từ URL. Hãy đảm bảo URL ở chế độ công khai và được hỗ trợ.' },
    });
  }
});

/**
 * POST /api/practice/upload-url
 * Body: { url: string, title: string }
 * Response: 202 { jobId: string }
 */
router.post('/upload-url', authenticateProfile, async (req: Request, res: Response): Promise<void> => {
  const { url, title } = req.body;

  // Validation
  if (!url || typeof url !== 'string') {
    res.status(400).json({ error: { code: 'VALIDATION_ERROR', message: 'Thiếu URL' } });
    return;
  }
  if (!title || typeof title !== 'string' || title.trim().length < 3) {
    res.status(400).json({ error: { code: 'VALIDATION_ERROR', message: 'Tiêu đề phải có ít nhất 3 ký tự.' } });
    return;
  }

  try {
    new URL(url);
  } catch {
    res.status(400).json({ error: { code: 'VALIDATION_ERROR', message: 'Định dạng URL không hợp lệ' } });
    return;
  }

  try {
    const jobId = uuidv4();
    const profileId = req.profileId!;

    // Create job immediately (gắn profile — B-04)
    await createJob(jobId, profileId);

    // Fire and forget
    runUrlPipeline(url, title.trim(), jobId, profileId).catch((err) => {
      console.error(`[Practice Route] Unhandled URL runner error for job ${jobId}:`, err);
    });

    res.status(202).json({ jobId });
  } catch (err: unknown) {
    console.error('[Practice Route] Upload URL error:', err);
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: 'Tải lên từ URL thất bại' } });
  }
});

/**
 * GET /api/practice/:articleId
 * Response: PracticeData JSON
 */
router.get('/:articleId', authenticateProfile, async (req: Request, res: Response): Promise<void> => {
  try {
    const articleId = req.params.articleId as string;
    // B-04: chỉ chủ bài mới đọc được; bài của người khác trả 404 như
    // không tồn tại để không lộ thông tin.
    const access = await resolveArticleAccess(articleId, req.profileId!);
    if (access !== 'ok') {
      res.status(404).json({ error: { code: 'ARTICLE_NOT_FOUND', message: 'Không tìm thấy bài viết' } });
      return;
    }
    const article = await getArticle(articleId);
    if (!article) {
      res.status(404).json({ error: { code: 'ARTICLE_NOT_FOUND', message: 'Không tìm thấy bài viết' } });
      return;
    }
    res.json(article);
  } catch (err: unknown) {
    console.error('[Practice Route] Get article error:', err);
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: 'Không thể lấy bài viết' } });
  }
});

/**
 * DELETE /api/practice/:articleId
 * Response: 204 No Content
 */
router.delete('/:articleId', authenticateProfile, async (req: Request, res: Response): Promise<void> => {
  try {
    const articleId = req.params.articleId as string;
    const profileId = req.profileId!;

    // Check ownership
    const isOwner = await checkOwnership('practice_articles', articleId, profileId);
    if (!isOwner) {
      res.status(403).json({
        error: {
          code: 'FORBIDDEN',
          message: 'Bạn không có quyền xóa bài viết này',
        },
      });
      return;
    }

    const deletedId = await deleteArticle(articleId);
    if (!deletedId) {
      res.status(404).json({ error: { code: 'ARTICLE_NOT_FOUND', message: 'Không tìm thấy bài viết' } });
      return;
    }

    // Xóa MinIO files (best-effort)
    try {
      await deleteArticleFiles(deletedId);
    } catch (err) {
      console.error(`[MinIO] Failed to delete files for article ${deletedId}:`, err);
    }

    res.status(204).send();
  } catch (err: unknown) {
    console.error('[Practice Route] Delete article error:', err);
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: 'Không thể xoá bài viết' } });
  }
});

/**
 * POST /api/practice/:articleId/attempts
 * Save a practice session/attempt for dictation
 */
router.post('/:articleId/attempts', authenticateProfile, async (req: Request, res: Response): Promise<void> => {
  try {
    const articleId = req.params.articleId as string;
    const profileId = req.profileId!;
    const { accuracy, durationSeconds } = req.body;

    // Validate article existence + ownership (B-04: trước đây ghi được
    // thống kê vào bài của người khác). Bài của người khác → 404.
    const access = await resolveArticleAccess(articleId, profileId);
    if (access !== 'ok') {
      res.status(404).json({ error: { code: 'ARTICLE_NOT_FOUND', message: 'Không tìm thấy bài viết' } });
      return;
    }

    // Validate parameters
    const parsedAccuracy = accuracy !== undefined ? parseFloat(accuracy) : null;
    const parsedDuration = durationSeconds !== undefined ? parseInt(durationSeconds, 10) : null;

    if (parsedAccuracy !== null && (isNaN(parsedAccuracy) || parsedAccuracy < 0 || parsedAccuracy > 100)) {
      res.status(422).json({ error: { code: 'VALIDATION_ERROR', message: 'Độ chính xác (accuracy) phải nằm trong khoảng từ 0 đến 100' } });
      return;
    }

    if (parsedDuration !== null && (isNaN(parsedDuration) || parsedDuration < 0)) {
      res.status(422).json({ error: { code: 'VALIDATION_ERROR', message: 'Thời gian hoàn thành (durationSeconds) không hợp lệ' } });
      return;
    }

    const attemptId = uuidv4();
    const result = await pool.query(
      `INSERT INTO article_attempts (id, profile_id, article_id, accuracy, duration_seconds, created_at)
       VALUES ($1, $2, $3, $4, $5, now())
       RETURNING id, profile_id, article_id, accuracy, duration_seconds, created_at`,
      [attemptId, profileId, articleId, parsedAccuracy, parsedDuration]
    );

    res.status(201).json(result.rows[0]);
  } catch (err: unknown) {
    console.error('[Practice Route] POST /attempts error:', err);
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: 'Không thể lưu lượt luyện tập' } });
  }
});

export default router;
