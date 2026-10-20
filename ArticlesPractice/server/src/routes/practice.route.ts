import { Router, Request, Response } from 'express';
import multer from 'multer';
import path from 'path';
import { v4 as uuidv4 } from 'uuid';
import { createJob, getJob } from '../db/jobs';
import { deleteArticle, getArticle, listArticles } from '../db/articles';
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
      cb(new Error(`Unsupported file format: ${file.mimetype}`));
    }
  },
});

/**
 * GET /api/practice
 * Response: ArticleListItem[]
 */
router.get('/', async (_req: Request, res: Response): Promise<void> => {
  try {
    const articles = await listArticles();
    res.json(articles);
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Failed to list articles';
    res.status(500).json({ error: message });
  }
});

/**
 * POST /api/practice/upload
 * Body: multipart/form-data { title: string, file: audio/video }
 * Response: 202 { jobId: string }
 */
router.post('/upload', authenticateProfile, upload.single('file'), async (req: Request, res: Response): Promise<void> => {
  try {
    if (!req.file) {
      res.status(400).json({ error: 'No file uploaded. Field name must be "file".' });
      return;
    }

    const title = typeof req.body.title === 'string' ? req.body.title.trim() : '';
    if (!title || title.length < 3) {
      res.status(400).json({ error: 'Title must be at least 3 characters.' });
      return;
    }

    const jobId = uuidv4();
    const profileId = req.profileId!;

    // Insert job into DB
    await createJob(jobId);

    // Fire and forget — do NOT await
    runPipelineAsync(req.file, title, jobId, profileId).catch((err) => {
      console.error(`[Practice Route] Unhandled runner error for job ${jobId}:`, err);
    });

    res.status(202).json({ jobId });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Upload failed';
    console.error('[Practice Route] Upload error:', message);
    res.status(500).json({ error: message });
  }
});

/**
 * GET /api/practice/job/:jobId
 * Response: { status, articleId?, message? }
 */
router.get('/job/:jobId', async (req: Request, res: Response): Promise<void> => {
  try {
    const jobId = req.params.jobId as string;
    const job = await getJob(jobId);
    if (!job) {
      res.status(404).json({ error: 'Job not found' });
      return;
    }

    if (job.status === 'processing') {
      res.json({ status: 'processing' });
    } else if (job.status === 'completed') {
      res.json({ status: 'completed', articleId: job.article_id });
    } else {
      res.json({ status: 'failed', message: job.error_message });
    }
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Failed to get job status';
    res.status(500).json({ error: message });
  }
});

/**
 * GET /api/practice/url-info
 * Query: url (string)
 * Response: UrlMetadata JSON
 */
router.get('/url-info', async (req: Request, res: Response): Promise<void> => {
  const { url } = req.query;

  if (!url || typeof url !== 'string') {
    res.status(400).json({ error: 'url query param is required' });
    return;
  }

  // Basic sanity check — must be a valid URL
  try {
    new URL(url);
  } catch {
    res.status(400).json({ error: 'Invalid URL format' });
    return;
  }

  try {
    const metadata = await fetchUrlMetadata(url);
    res.json(metadata);
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Unknown error';
    console.error('[url-info] error:', message);
    res.status(422).json({
      error: 'Could not fetch info from URL. Make sure the URL is public and supported.',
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
    res.status(400).json({ error: 'url is required' });
    return;
  }
  if (!title || typeof title !== 'string' || title.trim().length < 3) {
    res.status(400).json({ error: 'title must be at least 3 characters' });
    return;
  }

  try {
    new URL(url);
  } catch {
    res.status(400).json({ error: 'Invalid URL format' });
    return;
  }

  try {
    const jobId = uuidv4();
    const profileId = req.profileId!;

    // Create job immediately
    await createJob(jobId);

    // Fire and forget
    runUrlPipeline(url, title.trim(), jobId, profileId).catch((err) => {
      console.error(`[Practice Route] Unhandled URL runner error for job ${jobId}:`, err);
    });

    res.status(202).json({ jobId });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Upload URL failed';
    console.error('[Practice Route] Upload URL error:', message);
    res.status(500).json({ error: message });
  }
});

/**
 * GET /api/practice/:articleId
 * Response: PracticeData JSON
 */
router.get('/:articleId', async (req: Request, res: Response): Promise<void> => {
  try {
    const articleId = req.params.articleId as string;
    const article = await getArticle(articleId);
    if (!article) {
      res.status(404).json({ error: 'Article not found' });
      return;
    }
    res.json(article);
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Failed to get article';
    res.status(500).json({ error: message });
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
      res.status(404).json({ error: 'Article not found' });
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
    const message = err instanceof Error ? err.message : 'Failed to delete article';
    res.status(500).json({ error: message });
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

    // Validate article existence
    const articleCheck = await pool.query('SELECT id FROM practice_articles WHERE id = $1', [articleId]);
    if (articleCheck.rows.length === 0) {
      res.status(404).json({ error: 'Bài học không tồn tại' });
      return;
    }

    // Validate parameters
    const parsedAccuracy = accuracy !== undefined ? parseFloat(accuracy) : null;
    const parsedDuration = durationSeconds !== undefined ? parseInt(durationSeconds, 10) : null;

    if (parsedAccuracy !== null && (isNaN(parsedAccuracy) || parsedAccuracy < 0 || parsedAccuracy > 100)) {
      res.status(422).json({ error: 'Độ chính xác (accuracy) phải nằm trong khoảng từ 0 đến 100' });
      return;
    }

    if (parsedDuration !== null && (isNaN(parsedDuration) || parsedDuration < 0)) {
      res.status(422).json({ error: 'Thời gian hoàn thành (durationSeconds) không hợp lệ' });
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
    const message = err instanceof Error ? err.message : 'Failed to save practice attempt';
    console.error('[Practice Route] POST /attempts error:', err);
    res.status(500).json({ error: message });
  }
});

export default router;
