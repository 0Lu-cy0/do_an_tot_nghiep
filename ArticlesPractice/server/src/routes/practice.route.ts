import { Router, Request, Response, NextFunction } from 'express';
import multer from 'multer';
import fs from 'fs';
import path from 'path';
import { randomUUID as uuidv4 } from 'node:crypto';
import { createJob, createJobWithClient, getJob, deleteJob, saveJobSource } from '../db/jobs';
import { claimIdempotentJob } from '../db/idempotency';
import { deleteArticle, getArticle } from '../db/articles';
import { runPipelineAsync } from '../pipeline/runner';
import { probeMediaInfo } from '../pipeline/audioExtractor';
import {
  isAllowedUploadMime,
  evaluateMediaGate,
  uploadMaxDurationSec,
  SUPPORTED_FORMATS_LABEL,
} from '../pipeline/uploadGate';
import { fetchUrlMetadata, classifyUrlError, extractUrlErrorText, URL_FETCH_ERROR_MESSAGES } from '../pipeline/downloader';
import { runUrlPipeline } from '../pipeline/urlRunner';
import { runDocumentPipelineAsync } from '../pipeline/documentRunner';
import {
  detectDocumentKind,
  documentMaxFileBytes,
  evaluateExtractedText,
  isAllowedDocumentFile,
  SUPPORTED_DOCUMENT_FORMATS_LABEL,
} from '../pipeline/documentGate';
import { DocumentExtractError, extractDocumentText } from '../pipeline/documentExtractor';
import { splitDocumentText } from '../pipeline/documentSplitter';
import { checkTtsQuota } from '../services/ttsUsage';
import { deleteArticleFiles } from '../pipeline/uploader';
import { authenticateProfile, resolvePracticeIdentity, checkOwnership } from '../middleware/auth';
import { idempotentReplay } from '../middleware/idempotency';
import { jobCreationLimiter } from '../middleware/jobCreationRateLimit';
import { urlInfoLimiter } from '../middleware/urlInfoRateLimit';
import { validateWordErrors, type AttemptWordErrorEntry } from '../services/typingErrorWords';
import { getDiagnosisState, generateDiagnosis } from '../services/typingDiagnosis';
import { recordStreakActivity } from '../services/streak';
import { answerQuiz, generateQuiz, getQuiz, restartQuiz } from '../services/articleQuiz';
import { generateExerciseSet, generateMixedExerciseSet, type ExerciseAiKind } from '../services/articleExercises';
import { getExerciseStats, saveExerciseResult } from '../services/exerciseResults';
import {
  generateArticleDocx,
  generateArticlePdf,
  sanitizeExportFilename,
  ExportError,
} from '../services/articleExport';
import {
  getArticleProgress,
  upsertArticleProgress,
  deleteArticleProgress,
  getProgressSummaries,
  type ArticleProgressInput,
} from '../services/articleProgress';
import {
  ensureDifficulties,
  ensureDifficulty,
  getEffectiveLevel,
  toApiDifficulty,
  verdictForProfile,
} from '../services/articleDifficulty';
import { resolveHeadwords } from './wordchain/dictionary';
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
    // A1 (2026-10-26): allowlist + so khớp MIME nằm ở pipeline/uploadGate
    // (nguồn sự thật phía server — có chuẩn hoá bỏ tham số codecs).
    if (isAllowedUploadMime(file.mimetype)) {
      cb(null, true);
    } else {
      cb(new Error(
        `Định dạng file không được hỗ trợ: ${file.mimetype}. Các định dạng được nhận: ${SUPPORTED_FORMATS_LABEL}.`
      ));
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

// ─── Multer riêng cho tệp VĂN BẢN (đợt tích hợp TTS) ────────
// Dùng chung storage TEMP_ROOT với upload media, nhưng trần dung
// lượng lấy từ documentGate (env DOC_MAX_FILE_MB, mặc định 10MB —
// đọc một lần lúc khởi tạo module như khuôn 500MB của media) và
// fileFilter theo allowlist đuôi + MIME của cổng văn bản (lớp 1;
// nội dung thật do detectDocumentKind quyết ở lớp 2 trong handler).
const documentUpload = multer({
  storage,
  limits: { fileSize: documentMaxFileBytes() },
  fileFilter: (_req, file, cb) => {
    if (isAllowedDocumentFile(file.originalname, file.mimetype)) {
      cb(null, true);
    } else {
      cb(new Error(
        `Định dạng file không được hỗ trợ: ${file.mimetype}. Các định dạng được nhận: ${SUPPORTED_DOCUMENT_FORMATS_LABEL}.`
      ));
    }
  },
});

/**
 * Wrapper cho upload văn bản — cùng khuôn B-12 của uploadSingle:
 * LIMIT_FILE_SIZE → 413 (thông điệp nêu trần MB lấy từ gate);
 * lỗi định dạng của fileFilter → 400 UNSUPPORTED_DOCUMENT_FORMAT
 * (mã RIÊNG cho văn bản, phân biệt với UNSUPPORTED_FILE_FORMAT
 * của media trong hợp đồng API).
 */
function uploadDocumentSingle(req: Request, res: Response, next: NextFunction): void {
  documentUpload.single('file')(req, res, (err: unknown) => {
    if (!err) {
      next();
      return;
    }
    if (err instanceof multer.MulterError) {
      if (err.code === 'LIMIT_FILE_SIZE') {
        const maxMb = Math.round(documentMaxFileBytes() / (1024 * 1024));
        res.status(413).json({
          error: { code: 'LIMIT_FILE_SIZE', message: `File vượt quá dung lượng tối đa cho phép (${maxMb} MB)` },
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
      res.status(400).json({ error: { code: 'UNSUPPORTED_DOCUMENT_FORMAT', message } });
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
 * B-04: bắt buộc có danh tính (resolvePracticeIdentity — tài khoản
 * hoặc khách ẩn danh, đợt Trải nghiệm khách 2026-10-26) và CHỈ trả
 * bài của profile hiện tại (trước đây list toàn bộ bài của mọi
 * người dùng, không auth).
 * P2-14: mỗi trường snake_case có thêm alias camelCase tương ứng
 * (createdAt, segmentCount, durationSeconds) trong cùng dòng —
 * cộng thêm thuần tuý, trường cũ giữ nguyên để client cũ không
 * gãy; FE mới đọc camelCase (chốt drift tên trường G11).
 * Lưu ý: db/articles.ts ngoài phạm vi sửa của đợt này nên truy vấn lọc
 * theo profile được thực hiện tại route với cùng shape kết quả như
 * listArticles(); khi articles.ts được sửa, nên chuyển thành
 * listArticles(profileId) và bỏ truy vấn tại đây.
 */
router.get('/', resolvePracticeIdentity, async (req: Request, res: Response): Promise<void> => {
  try {
    const result = await pool.query(
      `SELECT
         pa.id,
         pa.title,
         pa.created_at,
         pa.created_at AS "createdAt",
         COUNT(s.id)::int AS segment_count,
         COUNT(s.id)::int AS "segmentCount",
         MAX(s.end_time) AS duration_seconds,
         MAX(s.end_time) AS "durationSeconds"
       FROM practice_articles pa
       LEFT JOIN segments s ON s.article_id = pa.id
       WHERE pa.profile_id = $1
       GROUP BY pa.id
       ORDER BY pa.created_at DESC`,
      [req.profileId]
    );
    const rows = result.rows as Array<Record<string, unknown> & { id: string }>;
    // TT-04 mục 6.1: cộng trường difficulty vào mỗi dòng (null khi
    // bài chưa tính được trong trần backfill của request này).
    // Độ khó là siêu dữ kiện cộng thêm — lỗi ở tầng này không được
    // làm hỏng danh sách: rơi về difficulty: null cho cả trang.
    try {
      const effective = await getEffectiveLevel(req.profileId!);
      const profiles = await ensureDifficulties(rows.map((r) => r.id));
      for (const row of rows) {
        const profile = profiles.get(row.id);
        row.difficulty = profile ? toApiDifficulty(profile, effective) : null;
      }
    } catch (diffErr) {
      console.error('[Practice Route] TT-04 difficulty attach error:', diffErr);
      for (const row of rows) row.difficulty = null;
    }
    // Tiến trình theo tài khoản (migration 032): cộng trường
    // progress rút gọn cho thẻ thư viện — thay cho cách suy trạng
    // thái học từ localStorage từng trình duyệt (P1-9 cũ). Lỗi
    // tầng này rơi về progress: null như độ khó, không hỏng danh sách.
    try {
      const summaries = await getProgressSummaries(req.profileId!, rows.map((r) => r.id));
      for (const row of rows) {
        row.progress = summaries.get(row.id) ?? null;
      }
    } catch (progressErr) {
      console.error('[Practice Route] progress attach error:', progressErr);
      for (const row of rows) row.progress = null;
    }
    res.json(rows);
  } catch (err: unknown) {
    console.error('[Practice Route] List articles error:', err);
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: 'Không thể lấy danh sách bài viết' } });
  }
});

/**
 * GET /api/practice/next-suggestion — TT-04 mục 6.2.
 * Tối đa 3 bài của chính người dùng có phán quyết 'fit' với cấp
 * hiệu lực hiện tại, ưu tiên: bài chưa từng có attempt hoàn thành
 * trước → trong cùng nhóm, cấp bài cao nhất còn fit trước → mới
 * nhất trước. Không có bài fit → mảng rỗng (FE ẩn dải gợi ý).
 * ĐĂNG KÝ TRƯỚC route '/:articleId' — nếu không, Express khớp
 * 'next-suggestion' thành articleId.
 */
router.get('/next-suggestion', authenticateProfile, async (req: Request, res: Response): Promise<void> => {
  try {
    const profileId = req.profileId!;
    const effective = await getEffectiveLevel(profileId);

    const idsRes = await pool.query(
      `SELECT id FROM practice_articles WHERE profile_id = $1 ORDER BY created_at DESC`,
      [profileId]
    );
    const ids = idsRes.rows.map((r: any) => r.id as string);
    const profiles = await ensureDifficulties(ids);
    const fitIds = ids.filter((id) => {
      const profile = profiles.get(id);
      return !!profile && verdictForProfile(profile, effective.level) === 'fit';
    });
    if (fitIds.length === 0) {
      res.json({ suggestions: [] });
      return;
    }

    const attRes = await pool.query(
      `SELECT article_id, COUNT(*)::int AS attempts FROM article_attempts
        WHERE profile_id = $1 AND article_id = ANY($2::uuid[])
        GROUP BY article_id`,
      [profileId, fitIds]
    );
    const attemptsBy = new Map<string, number>(
      attRes.rows.map((r: any) => [r.article_id as string, Number(r.attempts) || 0])
    );

    const infoRes = await pool.query(
      `SELECT id, title, created_at FROM practice_articles WHERE id = ANY($1::uuid[])`,
      [fitIds]
    );
    const infoBy = new Map<string, { title: string; createdAt: number }>(
      infoRes.rows.map((r: any) => [
        r.id as string,
        { title: r.title as string, createdAt: new Date(r.created_at as string).getTime() || 0 },
      ])
    );
    const levelIdx = (lvl: string | null): number =>
      lvl ? ['A1', 'A2', 'B1', 'B2', 'C1', 'C2'].indexOf(lvl) : -1;

    const sorted = [...fitIds].sort((a, b) => {
      const neverA = (attemptsBy.get(a) ?? 0) === 0 ? 0 : 1;
      const neverB = (attemptsBy.get(b) ?? 0) === 0 ? 0 : 1;
      if (neverA !== neverB) return neverA - neverB;
      const lvlDiff =
        levelIdx(profiles.get(b)?.level ?? null) - levelIdx(profiles.get(a)?.level ?? null);
      if (lvlDiff !== 0) return lvlDiff;
      return (infoBy.get(b)?.createdAt ?? 0) - (infoBy.get(a)?.createdAt ?? 0);
    });

    res.json({
      suggestions: sorted.slice(0, 3).map((id) => ({
        articleId: id,
        title: infoBy.get(id)?.title ?? '',
        difficulty: toApiDifficulty(profiles.get(id)!, effective),
      })),
    });
  } catch (err: unknown) {
    console.error('[Practice Route] Next suggestion error:', err);
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: 'Không thể lấy gợi ý bài tiếp theo' } });
  }
});

/**
 * Claim khoá idempotency cho job vừa tạo (P2-14). Chỉ chạy khi
 * middleware idempotentReplay đã gắn req.idempotencyKey (request
 * có gửi Idempotency-Key và chưa trúng replay). Trả:
 *  - proceed=true: job của request này là job gốc — chạy
 *    pipeline và trả responseJobId (= jobId vừa tạo).
 *  - proceed=false: một request đồng thời cùng khoá đã claim
 *    trước — job thừa của request này đã bị xoá, KHÔNG chạy
 *    pipeline, trả responseJobId là job gốc của bên thắng.
 * Lỗi ở tầng claim (sau khi đã suy giảm mềm trong db layer) vẫn
 * ném ra để rơi vào 500 của handler như lỗi createJob.
 */
async function claimJobIdempotency(
  req: Request,
  jobId: string,
): Promise<{ proceed: boolean; responseJobId: string }> {
  const key = req.idempotencyKey;
  const accountId = req.accountId;
  if (!key || !accountId) return { proceed: true, responseJobId: jobId };

  const claim = await claimIdempotentJob(accountId, key, jobId);
  if (claim.claimed) return { proceed: true, responseJobId: jobId };

  try {
    await deleteJob(jobId);
  } catch (err) {
    console.error(`[Practice Route] Không dọn được job thừa ${jobId} sau khi thua claim idempotency:`, err);
  }
  return { proceed: false, responseJobId: claim.existingJobId };
}

/**
 * Cổng 1 BÀI FREE của khách (đợt Trải nghiệm khách 2026-10-26,
 * checkpoint mục 4) — CHỈ áp khi req.isGuestIdentity === true.
 * Chạy trong MỘT transaction trên một client, khoá advisory
 * theo hồ sơ khách để hai request đồng thời của cùng khách
 * không lọt nhau:
 *   pg_advisory_xact_lock(hashtext('guest-free:' || profileId))
 *   → đếm practice_articles của khách + jobs 'processing' của
 *   khách; tổng ≥ 1 → 403 GUEST_FREE_ARTICLE_LIMIT (đếm cả job
 *   đang xử lý vì idempotency theo accountId vốn bỏ qua khách —
 *   đúp-click/retry không được sinh job thứ hai).
 * Qua cổng → createJob NGAY trong cùng transaction (biến thể
 * nhận client của db/jobs) và trả jobId; handler dùng jobId này
 * thay cho đường createJob thường. Tài khoản không qua hàm này.
 *
 * Trả true khi đã tạo job (jobId nằm ở req.guestGateJobId);
 * false khi đã trả 403 (handler phải dừng — ở /upload nhớ dọn
 * file tạm trước khi return). Lỗi DB ném ra cho handler xử 500.
 */
type GuestGateRequest = Request & { guestGateJobId?: string };

async function enforceGuestFreeArticleGate(req: Request, res: Response): Promise<boolean> {
  const profileId = req.profileId!;
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query(`SELECT pg_advisory_xact_lock(hashtext('guest-free:' || $1))`, [profileId]);

    const countRes = await client.query(
      `SELECT (SELECT COUNT(*)::int FROM practice_articles WHERE profile_id = $1)
            + (SELECT COUNT(*)::int FROM jobs WHERE profile_id = $1 AND status = 'processing') AS used`,
      [profileId]
    );
    const used = Number(countRes.rows[0]?.used ?? 0);
    if (used >= 1) {
      await client.query('ROLLBACK');
      res.status(403).json({
        error: {
          code: 'GUEST_FREE_ARTICLE_LIMIT',
          message: 'Bạn đã dùng bài miễn phí của khách. Đăng nhập hoặc đăng ký để tạo thêm bài nhé.',
        },
      });
      return false;
    }

    const jobId = uuidv4();
    await createJobWithClient(client, jobId, profileId);
    await client.query('COMMIT');
    (req as GuestGateRequest).guestGateJobId = jobId;
    return true;
  } catch (err) {
    try { await client.query('ROLLBACK'); } catch { /* transaction đã kết thúc */ }
    throw err;
  } finally {
    client.release();
  }
}

/**
 * POST /api/practice/upload
 * Body: multipart/form-data { title: string, file: audio/video }
 * Response: 202 { jobId: string }
 * P2-14: chuỗi middleware sau resolvePracticeIdentity gồm
 * idempotentReplay (trả jobId gốc khi retry cùng Idempotency-Key)
 * rồi jobCreationLimiter (30 lần/giờ/tài khoản) rồi mới tới
 * multer — retry trúng khoá không tốn quota, spam tạo job bị
 * chặn trước khi file chạm đĩa.
 * Trải nghiệm khách (2026-10-26): resolvePracticeIdentity cho
 * khách vào tạo bài free; cổng 1 bài nằm trong handler (sau cổng
 * ffprobe) qua enforceGuestFreeArticleGate.
 */
router.post('/upload', resolvePracticeIdentity, idempotentReplay, jobCreationLimiter, uploadSingle, async (req: Request, res: Response): Promise<void> => {
  try {
    if (!req.file) {
      res.status(400).json({ error: { code: 'NO_FILE_UPLOADED', message: 'Chưa có file nào được tải lên. Tên trường file phải là "file".' } });
      return;
    }

    const title = typeof req.body.title === 'string' ? req.body.title.trim() : '';
    if (!title || title.length < 3) {
      // File đã nằm trên đĩa temp — phải dọn trước khi trả lỗi (B-12).
      await cleanupUploadedFile(req);
      // P2-14: lỗi validation trường dữ liệu thống nhất 422 +
      // VALIDATION_ERROR toàn API (trước đây route này trả 400
      // trong khi auth/attempts trả 422 cho cùng một code — G8).
      res.status(422).json({ error: { code: 'VALIDATION_ERROR', message: 'Tiêu đề phải có ít nhất 3 ký tự.' } });
      return;
    }

    // A2 (2026-10-26): cổng ffprobe SAU khi file đã ghi đĩa, TRƯỚC
    // khi tạo job — file hỏng/không có tiếng/quá dài bị chặn tại đây
    // bằng lỗi rõ ràng, không sinh dòng job, không đốt quota pipeline.
    // Dọn file tạm như mọi nhánh từ chối sau upload (B-12).
    const gate = evaluateMediaGate(await probeMediaInfo(req.file.path), uploadMaxDurationSec());
    if (!gate.accepted) {
      console.warn(`[Practice Route] Upload bị cổng media từ chối (${gate.code}): ${gate.message}`);
      await cleanupUploadedFile(req);
      res.status(422).json({ error: { code: gate.code, message: gate.message } });
      return;
    }

    const profileId = req.profileId!;
    let jobId: string;

    if (req.isGuestIdentity === true) {
      // Cổng 1 bài free (checkpoint mục 4): đặt SAU cổng ffprobe,
      // kèm dọn file tạm khi bị từ chối như mọi nhánh chặn khác.
      const passed = await enforceGuestFreeArticleGate(req, res);
      if (!passed) {
        await cleanupUploadedFile(req);
        return;
      }
      jobId = (req as GuestGateRequest).guestGateJobId!;
    } else {
      jobId = uuidv4();
      // Insert job into DB (gắn profile để GET /job chỉ chủ job xem được — B-04)
      await createJob(jobId, profileId);
    }

    // P2-14: claim khoá idempotency TRƯỚC khi bắn pipeline — bên
    // thua đua phải dừng ở đây, dọn file tạm và trả jobId gốc.
    const claim = await claimJobIdempotency(req, jobId);
    if (!claim.proceed) {
      await cleanupUploadedFile(req);
      res.status(202).json({ jobId: claim.responseJobId });
      return;
    }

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
 * POST /api/practice/upload-document (đợt tích hợp TTS, 2026-10-27)
 * Body: multipart/form-data { title: string, file: txt/md/docx/pdf }
 * Response: 202 { jobId: string }
 *
 * Tạo bài luyện nghe–gõ từ tệp VĂN BẢN: chữ được trích, tách câu
 * thuần luật, dịch và TỔNG HỢP GIỌNG ĐỌC (TTS) bởi
 * documentPipeline ở phía sau (documentRunner).
 *
 * Khác biệt cốt lõi so với /upload: cổng validate chạy NGAY TẠI
 * ROUTE (như cổng ffprobe của media) — nhận diện định dạng thật
 * theo nội dung + trích chữ + đếm câu + kiểm ngôn ngữ + kiểm
 * trần TTS ngày — để file sai bị chặn bằng 422 RÕ RÀNG, không
 * sinh job, không đốt quota pipeline/TTS. Pipeline vẫn trích
 * lại khi chạy thật (rẻ, tất định) nên route không phải lưu
 * chữ trung gian. Mọi return sớm sau khi file đã xuống đĩa đều
 * dọn file tạm (B-12).
 *
 * Chuỗi middleware + cổng khách + idempotency GIỐNG HỆT /upload:
 * resolvePracticeIdentity (khách được vào dùng bài free) →
 * idempotentReplay → jobCreationLimiter → multer văn bản →
 * enforceGuestFreeArticleGate cho khách / createJob cho tài
 * khoản → claimJobIdempotency trước khi bắn runner.
 */
router.post('/upload-document', resolvePracticeIdentity, idempotentReplay, jobCreationLimiter, uploadDocumentSingle, async (req: Request, res: Response): Promise<void> => {
  try {
    if (!req.file) {
      res.status(400).json({ error: { code: 'NO_FILE_UPLOADED', message: 'Chưa có file nào được tải lên. Tên trường file phải là "file".' } });
      return;
    }

    const title = typeof req.body.title === 'string' ? req.body.title.trim() : '';
    if (!title || title.length < 3) {
      await cleanupUploadedFile(req);
      res.status(422).json({ error: { code: 'VALIDATION_ERROR', message: 'Tiêu đề phải có ít nhất 3 ký tự.' } });
      return;
    }

    const profileId = req.profileId!;

    // ── Cổng văn bản lớp 2: nhận diện định dạng THẬT theo nội
    // dung (magic bytes / giải mã thử) — file .exe đổi tên
    // thành .pdf bị chặn tại đây dù đã qua fileFilter lớp 1.
    const buffer = await fs.promises.readFile(req.file.path);
    const kind = detectDocumentKind(buffer, req.file.originalname);
    if (!kind) {
      await cleanupUploadedFile(req);
      res.status(422).json({
        error: {
          code: 'INVALID_DOCUMENT_FILE',
          message: 'Không nhận diện được định dạng thật của tệp — tệp có thể đã hỏng hoặc không phải văn bản (TXT, MD, DOCX, PDF).',
        },
      });
      return;
    }

    // ── Trích chữ thử: lỗi trích (docx hỏng/thiếu document.xml,
    // PDF quá số trang…) trả 422 với đúng mã của bộ trích.
    let extractedText: string;
    try {
      extractedText = (await extractDocumentText(buffer, kind)).text;
    } catch (err) {
      if (err instanceof DocumentExtractError) {
        await cleanupUploadedFile(req);
        res.status(422).json({ error: { code: err.code, message: err.message } });
        return;
      }
      throw err;
    }

    // ── Cổng lớp 3 trên chữ đã trích: rỗng (PDF scan không lớp
    // chữ) / quá dài / không phải tiếng Anh → 422 theo quyết
    // định của gate, kèm số câu đã tách để bước trần dùng lại.
    const sentences = splitDocumentText(extractedText);
    const gate = evaluateExtractedText(extractedText, sentences.length);
    if (!gate.accepted) {
      await cleanupUploadedFile(req);
      res.status(422).json({ error: { code: gate.code, message: gate.message } });
      return;
    }

    // ── Trần TTS theo ngày: kiểm BẢO THỦ theo TỔNG số câu của
    // văn bản (câu đã có cache vẫn bị tính ở vòng này — pipeline
    // chỉ cộng số câu tổng hợp thật vào tts_usage sau khi chạy;
    // xem services/ttsUsage.ts). Chặn ở đây để job chắc chắn
    // vượt trần không sinh ra.
    const quota = await checkTtsQuota(profileId, sentences.length);
    if (!quota.ok) {
      await cleanupUploadedFile(req);
      res.status(422).json({
        error: {
          code: 'TTS_DAILY_LIMIT',
          message:
            `Bạn đã dùng ${quota.used}/${quota.limit} câu đọc tự động hôm nay — văn bản này cần thêm ` +
            `${sentences.length} câu, vượt quá giới hạn ngày. Vui lòng rút gọn văn bản hoặc thử lại vào ngày mai.`,
        },
      });
      return;
    }

    let jobId: string;

    if (req.isGuestIdentity === true) {
      // Cổng 1 bài free của khách — y hệt /upload.
      const passed = await enforceGuestFreeArticleGate(req, res);
      if (!passed) {
        await cleanupUploadedFile(req);
        return;
      }
      jobId = (req as GuestGateRequest).guestGateJobId!;
    } else {
      jobId = uuidv4();
      // Insert job into DB (gắn profile để GET /job chỉ chủ job xem được — B-04)
      await createJob(jobId, profileId);
    }

    // P2-14: claim khoá idempotency TRƯỚC khi bắn pipeline — bên
    // thua đua phải dừng ở đây, dọn file tạm và trả jobId gốc.
    const claim = await claimJobIdempotency(req, jobId);
    if (!claim.proceed) {
      await cleanupUploadedFile(req);
      res.status(202).json({ jobId: claim.responseJobId });
      return;
    }

    // Fire and forget — do NOT await
    runDocumentPipelineAsync(
      { path: req.file.path, originalname: req.file.originalname },
      title,
      jobId,
      profileId,
    ).catch((err) => {
      console.error(`[Practice Route] Unhandled document runner error for job ${jobId}:`, err);
    });

    res.status(202).json({ jobId });
  } catch (err: unknown) {
    console.error('[Practice Route] Upload document error:', err);
    await cleanupUploadedFile(req);
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: 'Tải tệp văn bản lên thất bại' } });
  }
});

/**
 * GET /api/practice/job/:jobId
 * Response: { status, articleId?, message?,
 *             stage?, stageIndex?, stageTotal?, subDone?, subTotal? }
 * (các trường tiến độ chỉ có nghĩa khi status = 'processing'; ở nhánh
 * 'failed', stage là giai đoạn cuối trước khi job hỏng)
 */
router.get('/job/:jobId', resolvePracticeIdentity, async (req: Request, res: Response): Promise<void> => {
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
      // Kèm chẩn đoán (migration 029) ở cả hai nhánh terminal: dữ liệu
      // của chính chủ job, phục vụ truy vết/hồi cứu (vd độ phủ của bài
      // vừa tạo); null khi job chạy trước 029 hoặc chưa đo được.
      res.json({ status: 'completed', articleId: job.article_id, diagnostics: job.diagnostics });
    } else {
      // Kèm giai đoạn cuối trước khi hỏng để FE/người dùng biết job
      // chết ở bước nào (null nếu hỏng trước mốc tiến độ đầu tiên) +
      // chẩn đoán đã đo được (độ phủ khi bị cổng phủ cứng chặn...).
      res.json({ status: 'failed', message: job.error_message, stage: job.stage, diagnostics: job.diagnostics });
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
router.get('/url-info', resolvePracticeIdentity, urlInfoLimiter, async (req: Request, res: Response): Promise<void> => {
  const { url } = req.query;

  // P2-14: validation thống nhất 422 + VALIDATION_ERROR (xem ghi
  // chú ở POST /upload) — nhánh lỗi yt-dlp bên dưới vốn đã 422.
  if (!url || typeof url !== 'string') {
    res.status(422).json({ error: { code: 'VALIDATION_ERROR', message: 'Thiếu tham số url' } });
    return;
  }

  // Basic sanity check — must be a valid URL
  try {
    new URL(url);
  } catch {
    res.status(422).json({ error: { code: 'VALIDATION_ERROR', message: 'Định dạng URL không hợp lệ' } });
    return;
  }

  try {
    const metadata = await fetchUrlMetadata(url);
    res.json(metadata);
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Unknown error';
    console.error('[url-info] error:', message);
    // P1-10: phân loại lỗi yt-dlp thành code riêng thay vì một mã
    // URL_FETCH_FAILED cho mọi nguyên nhân. Văn bản phân loại CHỈ
    // lấy từ stderr thật của yt-dlp qua extractUrlErrorText —
    // TUYỆT ĐỐI không gộp err.message: message của lỗi execFile
    // chứa nguyên dòng lệnh đã chạy ("yt-dlp --cookies /tmp/… …")
    // nên mẫu /cookies/ tự khớp trong mọi lỗi mỗi khi server cấu
    // hình YTDLP_COOKIES, làm video không tồn tại bị phân loại
    // thành URL_NEEDS_COOKIES (lỗi đã gặp trên production, Đợt 2).
    // FE map theo code là chính, message là phương án hiển thị dự
    // phòng tử tế cho người dùng.
    const code = classifyUrlError(extractUrlErrorText(err));
    res.status(422).json({
      error: { code, message: URL_FETCH_ERROR_MESSAGES[code] },
    });
  }
});

/**
 * POST /api/practice/upload-url
 * Body: { url: string, title: string }
 * Response: 202 { jobId: string }
 * P2-14: cùng chuỗi idempotentReplay + jobCreationLimiter như
 * POST /upload.
 */
router.post('/upload-url', resolvePracticeIdentity, idempotentReplay, jobCreationLimiter, async (req: Request, res: Response): Promise<void> => {
  const { url, title } = req.body;

  // Validation — P2-14: thống nhất 422 + VALIDATION_ERROR (G8).
  if (!url || typeof url !== 'string') {
    res.status(422).json({ error: { code: 'VALIDATION_ERROR', message: 'Thiếu URL' } });
    return;
  }
  if (!title || typeof title !== 'string' || title.trim().length < 3) {
    res.status(422).json({ error: { code: 'VALIDATION_ERROR', message: 'Tiêu đề phải có ít nhất 3 ký tự.' } });
    return;
  }

  try {
    new URL(url);
  } catch {
    res.status(422).json({ error: { code: 'VALIDATION_ERROR', message: 'Định dạng URL không hợp lệ' } });
    return;
  }

  try {
    const profileId = req.profileId!;
    let jobId: string;

    if (req.isGuestIdentity === true) {
      // Cổng 1 bài free (checkpoint mục 4): job được tạo ngay
      // trong transaction của cổng — bị chặn thì 403 đã trả.
      const passed = await enforceGuestFreeArticleGate(req, res);
      if (!passed) return;
      jobId = (req as GuestGateRequest).guestGateJobId!;
    } else {
      jobId = uuidv4();
      // Create job immediately (gắn profile — B-04)
      await createJob(jobId, profileId);
    }

    // P2-14: claim khoá idempotency trước khi bắn pipeline (như /upload)
    const claim = await claimJobIdempotency(req, jobId);
    if (!claim.proceed) {
      res.status(202).json({ jobId: claim.responseJobId });
      return;
    }

    // Migration 046: lưu URL nguồn + tiêu đề vào dòng job (cả
    // nhánh khách lẫn nhánh thường — đặt SAU điểm claim proceed
    // vì job thua claim bị xoá ngay, ghi trước là vô ích) để
    // jobReaper ở boot TỰ CHẠY LẠI job này nếu tiến trình chết
    // giữa chừng (OOM ở bước downloading). Hàm tự thoái hoá êm
    // khi DB chưa migrate và không bao giờ ném lỗi.
    await saveJobSource(jobId, url, title.trim());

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

// ─── ĐỢT 3 — RÀ SOÁT UI/UX (P6): chuỗi hoạt động 7 ngày ────
// Ô "Hoạt động 7 ngày" của StatsPage cần phút luyện theo TỪNG
// NGÀY — trước đợt này response summary chỉ có tổng toàn kỳ nên
// client không có nguồn trục thời gian (Specs Phần 1 mục 8.6).
// Cắt ngày theo giờ Việt Nam (Asia/Ho_Chi_Minh) — ĐÚNG tiền lệ
// của Daily Chain (vnDateKey ở game/dailySeed) và League tuần
// (vnWeekWindow ở services/wordchainLeague: VN = UTC+7 quanh
// năm, 00:00 VN = 17:00 UTC hôm trước). Hàm formatter giữ BẢN
// SAO CỤC BỘ như wordchainLeague đã làm, không import chéo
// module game vào route practice.

const DAY_MS = 86_400_000;
/** VN = UTC+7 quanh năm (không DST) — mốc 00:00 VN = 17:00 UTC ngày trước. */
const VN_OFFSET_MS = 7 * 3_600_000;

/** dateKey (YYYY-MM-DD) theo lịch Việt Nam của một mốc thời gian. */
function vnDateKeyOf(now: Date): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Ho_Chi_Minh',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);
}

/**
 * ĐỢT 3 — RÀ SOÁT UI/UX (P6): phút luyện của 7 ngày gần nhất
 * (gồm hôm nay, lịch VN) cho người dùng thuộc phạm vi scopeSql
 * ($1 = scopeParam như câu tổng hợp chính). Chỉ số PHÚT/NGÀY
 * khớp biểu đồ mẫu của bản xem trước khách (SampleWeekChart —
 * Specs mục 8.11) để bản thật và bản xem trước kể cùng một câu
 * chuyện. Gộp ngày bằng GROUP BY trên ngày lịch VN ngay trong
 * SQL (AT TIME ZONE), cửa sổ [startUtc, endUtc) là 7 ngày VN
 * trọn vẹn; ngày không có lượt luyện được lấp 0 ở phía dưới —
 * mảng trả ra LUÔN đủ 7 phần tử tăng dần theo ngày. Phút làm
 * tròn từ tổng giây (SUM duration_seconds) như nhãn phút nguyên
 * của biểu đồ mẫu. Không cần migration: truy vấn đi theo index
 * profile sẵn có (idx_article_attempts_profile) + lọc cửa sổ 7
 * ngày, bảng attempts của một tài khoản rất nhỏ so với cửa sổ.
 */
async function getDailyActivity(
  scopeSql: string,
  scopeParam: string,
): Promise<Array<{ date: string; minutes: number }>> {
  const todayKey = vnDateKeyOf(new Date());
  // Mốc UTC của dateKey đọc như ngày lịch thuần (như vnWeekWindow).
  const todayUtcMs = Date.parse(`${todayKey}T00:00:00.000Z`);
  const startUtc = new Date(todayUtcMs - 6 * DAY_MS - VN_OFFSET_MS);
  const endUtc = new Date(todayUtcMs + DAY_MS - VN_OFFSET_MS);

  const result = await pool.query(
    `SELECT to_char((created_at AT TIME ZONE 'Asia/Ho_Chi_Minh')::date, 'YYYY-MM-DD') AS day,
            COALESCE(SUM(duration_seconds), 0) AS total_seconds
       FROM article_attempts
      WHERE ${scopeSql}
        AND created_at >= $2
        AND created_at < $3
      GROUP BY 1
      ORDER BY 1`,
    [scopeParam, startUtc, endUtc],
  );

  const secondsByDay = new Map<string, number>();
  for (const r of result.rows) {
    // SUM (bigint) về dạng string qua node-pg — chuẩn hoá như
    // câu tổng hợp chính.
    secondsByDay.set(String(r.day), Number(r.total_seconds) || 0);
  }
  return Array.from({ length: 7 }, (_, i) => {
    const date = new Date(todayUtcMs - (6 - i) * DAY_MS).toISOString().slice(0, 10);
    return { date, minutes: Math.round((secondsByDay.get(date) ?? 0) / 60) };
  });
}

/**
 * GET /api/practice/stats/summary
 * Response: tổng hợp toàn bộ lượt luyện của tài khoản hiện tại:
 * { totalAttempts, articlesPracticed, averageAccuracy, averageWpm,
 *   totalDurationSeconds, totalWords, correctWords, wrongWords,
 *   lastPracticedAt, dailyActivity }
 * dailyActivity (Đợt 3 — P6): mảng 7 phần tử { date, minutes }
 * của 7 ngày gần nhất gồm hôm nay (lịch VN), tăng dần theo ngày.
 *
 * Phạm vi tổng hợp: mọi article_attempts thuộc các profile gắn với
 * tài khoản (một tài khoản có thể có nhiều profile lịch sử) — resolve
 * qua profiles.account_id thay vì chỉ profile hiện tại. Chưa có lượt
 * nào → mọi số 0 và lastPracticedAt = null.
 *
 * VỊ TRÍ ROUTE: phải khai báo TRƯỚC GET /:articleId bên dưới để
 * Express không nuốt đoạn 'stats' thành articleId.
 *
 * Ghi chú tổng hợp SQL: AVG của PostgreSQL tự bỏ qua dòng NULL nên
 * averageWpm chỉ tính trên các lượt CÓ words_per_minute (lượt cũ
 * trước migration 018 không bị kéo trung bình xuống 0); SUM trên
 * tập rỗng/tất cả NULL cho NULL → COALESCE/ánh xạ về 0 ở phía dưới.
 */
router.get('/stats/summary', authenticateProfile, async (req: Request, res: Response): Promise<void> => {
  try {
    // authenticateProfile luôn resolve kèm accountId trên đường thành
    // công; nhánh fallback theo profileId chỉ là phòng thủ nếu
    // middleware thay đổi trong tương lai.
    const accountId = req.accountId;
    const scopeSql = accountId
      ? 'profile_id IN (SELECT id FROM profiles WHERE account_id = $1)'
      : 'profile_id = $1';
    const scopeParam = accountId ?? req.profileId!;

    const result = await pool.query(
      `SELECT
         COUNT(*) AS total_attempts,
         COUNT(DISTINCT article_id) AS articles_practiced,
         AVG(accuracy) AS average_accuracy,
         AVG(words_per_minute) AS average_wpm,
         SUM(duration_seconds) AS total_duration_seconds,
         SUM(total_words) AS total_words,
         SUM(correct_words) AS correct_words,
         SUM(wrong_words) AS wrong_words,
         MAX(created_at) AS last_practiced_at
       FROM article_attempts
       WHERE ${scopeSql}`,
      [scopeParam]
    );

    const row = result.rows[0] ?? {};
    // node-pg trả COUNT/SUM (bigint) dạng string và AVG (float8) dạng
    // number — chuẩn hoá hết về number cho đúng hợp đồng JSON.
    const toCount = (v: unknown): number => (v === null || v === undefined ? 0 : Number(v));
    const toAverage = (v: unknown): number =>
      v === null || v === undefined ? 0 : Math.round(Number(v) * 100) / 100;

    // ĐỢT 3 — RÀ SOÁT UI/UX (P6): chuỗi ngày cho ô "Hoạt động
    // 7 ngày" — cùng phạm vi tài khoản như tổng hợp chính.
    const dailyActivity = await getDailyActivity(scopeSql, scopeParam);

    res.json({
      totalAttempts: toCount(row.total_attempts),
      articlesPracticed: toCount(row.articles_practiced),
      averageAccuracy: toAverage(row.average_accuracy),
      averageWpm: toAverage(row.average_wpm),
      totalDurationSeconds: toCount(row.total_duration_seconds),
      totalWords: toCount(row.total_words),
      correctWords: toCount(row.correct_words),
      wrongWords: toCount(row.wrong_words),
      lastPracticedAt: row.last_practiced_at ?? null,
      dailyActivity,
    });
  } catch (err: unknown) {
    console.error('[Practice Route] GET /stats/summary error:', err);
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: 'Không thể lấy thống kê luyện tập' } });
  }
});

/**
 * GET /api/practice/stats/exercises  (gói bài tập 2, 2026-10-26)
 * Tổng hợp kết quả bài tập của profile hiện tại từ
 * exercise_sessions: { sessions, totalQuestions, correctAnswers,
 * accuracy, byKind } — byKind cộng dồn từ breakdown (câu của
 * phiên Mixed tính vào dạng gốc). Chưa có phiên nào → sessions 0
 * và byKind rỗng (FE ẩn cả khối, không hiện số 0).
 *
 * VỊ TRÍ ROUTE: cùng nhóm /stats/* — phải đứng TRƯỚC GET
 * /:articleId như /stats/summary.
 */
router.get('/stats/exercises', authenticateProfile, async (req: Request, res: Response): Promise<void> => {
  try {
    const stats = await getExerciseStats(req.profileId!);
    res.json(stats);
  } catch (err: unknown) {
    console.error('[Practice Route] GET /stats/exercises error:', err);
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: 'Không thể lấy thống kê bài tập' } });
  }
});

/**
 * GET /api/practice/stats/error-diagnosis  (TT-02 đợt 2)
 * Trạng thái chẩn đoán mẫu lỗi gõ của profile hiện tại — KHÔNG
 * sinh gì mới, KHÔNG gọi LLM: cổng dữ liệu tính tươi từ chi tiết
 * lỗi theo từ (attempt_word_errors) + bản chẩn đoán 'ready' mới
 * nhất đã lưu (nếu có) kèm cờ stale. Chưa đủ dữ liệu vẫn là 200
 * với status 'insufficient' và bộ đếm tiến độ thật — đó là trạng
 * thái nghiệp vụ, không phải lỗi (hợp đồng mục 4.1 của thiết kế).
 *
 * VỊ TRÍ ROUTE: cùng nhóm /stats/* — phải đứng TRƯỚC GET
 * /:articleId như /stats/summary.
 */
router.get('/stats/error-diagnosis', authenticateProfile, async (req: Request, res: Response): Promise<void> => {
  try {
    const state = await getDiagnosisState(req.profileId!);
    res.json(state);
  } catch (err: unknown) {
    console.error('[Practice Route] GET /stats/error-diagnosis error:', err);
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: 'Không thể lấy trạng thái chẩn đoán lỗi gõ' } });
  }
});

/**
 * POST /api/practice/stats/error-diagnosis  (TT-02 đợt 2 + 3)
 * Sinh chẩn đoán THEO SỰ KIỆN (user bấm nút). Body tuỳ chọn:
 * { "force": boolean } — force = true bỏ qua cache của kỳ hiện
 * tại và sinh lại. Đã có bản ready cho (cửa sổ, kỳ) hiện tại →
 * trả cache (200, cached: true), không sinh lại. Chưa đủ dữ
 * liệu → 200 'insufficient' (không lưu gì). Đủ dữ liệu → AI
 * trước (prompt tt02-v1, đợt 3), LLM hỏng/sai hợp đồng thì rơi
 * về chẩn đoán THUẦN LUẬT của đợt 2 cùng schema — lỗi LLM
 * không bao giờ thành lỗi cho user.
 */
router.post('/stats/error-diagnosis', authenticateProfile, async (req: Request, res: Response): Promise<void> => {
  const body = (req.body ?? {}) as Record<string, unknown>;
  if (body.force !== undefined && typeof body.force !== 'boolean') {
    res.status(422).json({ error: { code: 'VALIDATION_ERROR', message: 'force phải là giá trị boolean' } });
    return;
  }
  try {
    const outcome = await generateDiagnosis(req.profileId!, body.force === true);
    res.status(outcome.httpStatus).json(outcome.body);
  } catch (err: unknown) {
    console.error('[Practice Route] POST /stats/error-diagnosis error:', err);
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: 'Không thể sinh chẩn đoán lỗi gõ' } });
  }
});

/**
 * TT-03 — Quiz kiểm tra chủ động trên chính bài vừa học.
 * Đặt cạnh nhóm stats của TT-02, trước GET /:articleId.
 * Mọi handler kiểm tra quyền sở hữu bài bằng resolveArticleAccess
 * (bài của người khác → 404 ARTICLE_NOT_FOUND, khuôn attempts);
 * service tự kiểm tra quiz thuộc profile + bài (→ 404 NOT_FOUND).
 *
 * POST /api/practice/:articleId/quiz — sinh bộ câu hỏi theo sự
 * kiện. Body { "force": false } tuỳ chọn: đã có bộ active và
 * không force → 200 cached, không gọi LLM; force → đóng bộ cũ
 * rồi sinh mới (chịu trần 5 bộ/ngày). Lỗi LLM không bao giờ
 * thành 500 — AI hỏng → bộ cơ học 201 bình thường.
 * GET /api/practice/:articleId/quiz — không gọi LLM; chưa từng
 * có → 200 { quiz: null }.
 * POST /api/practice/:articleId/quiz/:quizId/answers — chấm từng
 * câu trong transaction; đã trả lời → 409 ALREADY_ANSWERED.
 * POST /api/practice/:articleId/quiz/:quizId/restart — reset bộ
 * về active; từ đã vào ôn không rút lại.
 */
router.post('/:articleId/quiz', authenticateProfile, async (req: Request, res: Response): Promise<void> => {
  try {
    const articleId = req.params.articleId as string;
    const access = await resolveArticleAccess(articleId, req.profileId!);
    if (access !== 'ok') {
      res.status(404).json({ error: { code: 'ARTICLE_NOT_FOUND', message: 'Không tìm thấy bài viết' } });
      return;
    }
    const body = (req.body ?? {}) as Record<string, unknown>;
    if (body.force !== undefined && typeof body.force !== 'boolean') {
      res.status(422).json({ error: { code: 'VALIDATION_ERROR', message: 'force phải là giá trị boolean' } });
      return;
    }
    const outcome = await generateQuiz(req.profileId!, articleId, body.force === true);
    res.status(outcome.status).json(outcome.body);
  } catch (err: unknown) {
    console.error('[Practice Route] POST /quiz error:', err);
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: 'Không thể sinh bài kiểm tra' } });
  }
});

router.get('/:articleId/quiz', authenticateProfile, async (req: Request, res: Response): Promise<void> => {
  try {
    const articleId = req.params.articleId as string;
    const access = await resolveArticleAccess(articleId, req.profileId!);
    if (access !== 'ok') {
      res.status(404).json({ error: { code: 'ARTICLE_NOT_FOUND', message: 'Không tìm thấy bài viết' } });
      return;
    }
    const outcome = await getQuiz(req.profileId!, articleId);
    res.status(outcome.status).json(outcome.body);
  } catch (err: unknown) {
    console.error('[Practice Route] GET /quiz error:', err);
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: 'Không thể lấy bài kiểm tra' } });
  }
});

router.post('/:articleId/quiz/:quizId/answers', authenticateProfile, async (req: Request, res: Response): Promise<void> => {
  try {
    const articleId = req.params.articleId as string;
    const quizId = req.params.quizId as string;
    const access = await resolveArticleAccess(articleId, req.profileId!);
    if (access !== 'ok') {
      res.status(404).json({ error: { code: 'ARTICLE_NOT_FOUND', message: 'Không tìm thấy bài viết' } });
      return;
    }
    const body = (req.body ?? {}) as Record<string, unknown>;
    const outcome = await answerQuiz(req.profileId!, articleId, quizId, body.questionIndex, body.choiceIndex);
    res.status(outcome.status).json(outcome.body);
  } catch (err: unknown) {
    console.error('[Practice Route] POST /quiz/answers error:', err);
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: 'Không thể chấm câu trả lời' } });
  }
});

router.post('/:articleId/quiz/:quizId/restart', authenticateProfile, async (req: Request, res: Response): Promise<void> => {
  try {
    const articleId = req.params.articleId as string;
    const quizId = req.params.quizId as string;
    const access = await resolveArticleAccess(articleId, req.profileId!);
    if (access !== 'ok') {
      res.status(404).json({ error: { code: 'ARTICLE_NOT_FOUND', message: 'Không tìm thấy bài viết' } });
      return;
    }
    const outcome = await restartQuiz(req.profileId!, articleId, quizId);
    res.status(outcome.status).json(outcome.body);
  } catch (err: unknown) {
    console.error('[Practice Route] POST /quiz/restart error:', err);
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: 'Không thể làm lại bài kiểm tra' } });
  }
});

/**
 * Gói bài tập 2 (2026-10-26) — LƯU kết quả một phiên bài tập vừa
 * hoàn tất (mọi dạng, kể cả 'mixed'). POST
 * /api/practice/:articleId/exercises/results, body
 * { kind, total, correct, breakdown } — service là trọng tài về
 * hình dạng (lệch → 422, không ghi); bài không thuộc chủ → 404
 * như mọi route practice.
 *
 * VỊ TRÍ ROUTE: khai báo TRƯỚC route /:articleId/exercises/:kind
 * bên dưới — nếu không, đoạn 'results' bị nuốt thành :kind.
 */
router.post('/:articleId/exercises/results', authenticateProfile, async (req: Request, res: Response): Promise<void> => {
  try {
    const articleId = req.params.articleId as string;
    const access = await resolveArticleAccess(articleId, req.profileId!);
    if (access !== 'ok') {
      res.status(404).json({ error: { code: 'ARTICLE_NOT_FOUND', message: 'Không tìm thấy bài viết' } });
      return;
    }
    const outcome = await saveExerciseResult(req.profileId!, articleId, req.body ?? {});
    res.status(outcome.status).json(outcome.body);
  } catch (err: unknown) {
    console.error('[Practice Route] POST /exercises/results error:', err);
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: 'Không thể lưu kết quả bài tập' } });
  }
});

/**
 * Gói bài tập nhẹ (2026-10-26) — sinh câu hỏi BẰNG AI cho hai dạng
 * Điền từ / Tìm từ sai của khối Bài tập trên trang luyện.
 * POST /api/practice/:articleId/exercises/:kind
 *   kind ∈ 'fill-blank' | 'spot-error' (hai dạng còn lại sinh bằng
 *   luật thuần client, không có endpoint).
 * Hợp đồng: AI hỏng/hết trần KHÔNG thành lỗi HTTP — service trả
 * 200 { source: 'ai' | 'limit' | 'unavailable', questions } để FE
 * rơi về bộ sinh luật; chỉ bài quá ngắn mới 422
 * EXERCISE_NOT_ENOUGH_CONTENT (FE vẫn rơi về luật, luật tự quyết
 * có đủ câu hay không). Trần 5 bộ AI/ngày/user mỗi dạng.
 *
 * Gói 2 cộng kind 'mixed': bộ 5 câu trộn cả 4 dạng trong một
 * response khép kín (mỗi câu mang kind + source 'ai'|'rule';
 * trần riêng kind='mixed'; xem generateMixedExerciseSet).
 */
router.post('/:articleId/exercises/:kind', authenticateProfile, async (req: Request, res: Response): Promise<void> => {
  try {
    const articleId = req.params.articleId as string;
    const kind = req.params.kind as string;
    if (kind !== 'fill-blank' && kind !== 'spot-error' && kind !== 'mixed') {
      res.status(422).json({ error: { code: 'VALIDATION_ERROR', message: 'Dạng bài tập không hợp lệ' } });
      return;
    }
    const access = await resolveArticleAccess(articleId, req.profileId!);
    if (access !== 'ok') {
      res.status(404).json({ error: { code: 'ARTICLE_NOT_FOUND', message: 'Không tìm thấy bài viết' } });
      return;
    }
    const outcome =
      kind === 'mixed'
        ? await generateMixedExerciseSet(req.profileId!, articleId)
        : await generateExerciseSet(req.profileId!, articleId, kind as ExerciseAiKind);
    res.status(outcome.status).json(outcome.body);
  } catch (err: unknown) {
    console.error('[Practice Route] POST /exercises error:', err);
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: 'Không thể sinh bài tập' } });
  }
});

/**
 * GET /api/practice/:articleId/export?format=pdf|docx — xuất bài ra
 * tệp (đợt TTS Integration, 2026-10-27). Nội dung: tiêu đề + từng
 * câu EN kèm bản dịch VI (services/articleExport.ts). Quyền như
 * GET bài: resolvePracticeIdentity (khách xuất được bài free của
 * mình) + resolveArticleAccess — bài của người khác/không tồn tại
 * → 404 ARTICLE_NOT_FOUND. format thiếu/khác pdf|docx → 422
 * VALIDATION_ERROR. ExportError (vd EXPORT_FONT_UNAVAILABLE khi
 * máy chủ thiếu font tiếng Việt cho PDF) → 500 với code của nó.
 *
 * VỊ TRÍ ROUTE: path hai đoạn nên Express không nuốt vào GET
 * /:articleId; vẫn đặt cạnh nhóm quiz/exercises (trước GET
 * /:articleId) cho dễ đọc như các route con khác.
 *
 * Content-Disposition: filename= chỉ chứa ASCII an toàn cho HTTP
 * header (Node ném lỗi với ký tự ngoài latin1) — tiêu đề có dấu
 * được bỏ dấu cho bản fallback này và bản đầy đủ đi kèm qua
 * filename* UTF-8 (encodeURIComponent) để trình duyệt tải về
 * đúng tên có dấu.
 */
router.get('/:articleId/export', resolvePracticeIdentity, async (req: Request, res: Response): Promise<void> => {
  try {
    const articleId = req.params.articleId as string;
    const format = typeof req.query.format === 'string' ? req.query.format.toLowerCase() : '';
    if (format !== 'pdf' && format !== 'docx') {
      res.status(422).json({
        error: { code: 'VALIDATION_ERROR', message: 'Định dạng xuất không hợp lệ — chỉ hỗ trợ pdf hoặc docx' },
      });
      return;
    }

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

    const buffer = format === 'pdf' ? await generateArticlePdf(article) : await generateArticleDocx(article);
    const filename = `${sanitizeExportFilename(article.title)}.${format}`;
    const asciiFilename = filename
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^\x20-\x7E]/g, '-');
    const disposition = asciiFilename === filename
      ? `attachment; filename="${asciiFilename}"`
      : `attachment; filename="${asciiFilename}"; filename*=UTF-8''${encodeURIComponent(filename)}`;

    res.setHeader(
      'Content-Type',
      format === 'pdf'
        ? 'application/pdf'
        : 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    );
    res.setHeader('Content-Disposition', disposition);
    res.setHeader('Content-Length', buffer.length);
    res.status(200).send(buffer);
  } catch (err: unknown) {
    if (err instanceof ExportError) {
      console.error('[Practice Route] Export error:', err);
      res.status(500).json({ error: { code: err.code, message: err.message } });
      return;
    }
    console.error('[Practice Route] Export error:', err);
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: 'Không thể xuất bài viết' } });
  }
});

/**
 * GET /api/practice/:articleId
 * Response: PracticeData JSON
 */
router.get('/:articleId', resolvePracticeIdentity, async (req: Request, res: Response): Promise<void> => {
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
    // TT-04 mục 6.1: payload chi tiết cộng trường difficulty (tính
    // lười khi thiếu — đường đọc chi tiết không bị trần ngân sách
    // của danh sách). Lỗi tầng độ khó rơi về difficulty: null, không
    // chặn việc mở bài.
    let difficulty: ReturnType<typeof toApiDifficulty> | null = null;
    try {
      const [profile, effective] = await Promise.all([
        ensureDifficulty(articleId),
        getEffectiveLevel(req.profileId!),
      ]);
      if (profile) difficulty = toApiDifficulty(profile, effective);
    } catch (diffErr) {
      console.error('[Practice Route] TT-04 detail difficulty error:', diffErr);
    }
    res.json({ ...article, difficulty });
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

    // P2-14 — chốt chính sách 403/404: bài KHÔNG tồn tại trả 404
    // như mọi route practice khác. Trước đây checkOwnership gộp
    // cả "không tồn tại" lẫn "của người khác" thành false → cả
    // hai ca đều 403, lệch với GET /:articleId và POST /attempts
    // (không tồn tại → 404). Phân biệt tồn tại ở đây bằng chính
    // truy vấn của resolveArticleAccess; quyền sở hữu vẫn do
    // checkOwnership chốt như cũ (bài của người khác → 403).
    const access = await resolveArticleAccess(articleId, profileId);
    if (access === 'not_found') {
      res.status(404).json({ error: { code: 'ARTICLE_NOT_FOUND', message: 'Không tìm thấy bài viết' } });
      return;
    }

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
 * Tiến trình học theo tài khoản (migration 032, đợt 2026-10-26):
 * GET/PUT/DELETE /api/practice/:articleId/progress.
 * Own-only như attempts (resolveArticleAccess — bài của người
 * khác/không tồn tại đều 404). Quy tắc đơn điệu + completed dính
 * nằm ở services/articleProgress.ts.
 * B2 (migration 039): tiến trình SONG SONG theo chế độ dấu câu —
 * GET nhận query punctuationMode ('true' → mode Bật; vắng/mọi
 * giá trị khác → mode Tắt, giữ tương thích client cũ), DELETE
 * nhận cùng query tuỳ chọn (có mặt → chỉ xoá mode đó; vắng →
 * xoá cả hai mode như hành vi cũ). PUT giữ nguyên body (đã có
 * sẵn trường punctuationMode).
 */
router.get('/:articleId/progress', resolvePracticeIdentity, async (req: Request, res: Response): Promise<void> => {
  try {
    const articleId = req.params.articleId as string;
    const access = await resolveArticleAccess(articleId, req.profileId!);
    if (access !== 'ok') {
      res.status(404).json({ error: { code: 'ARTICLE_NOT_FOUND', message: 'Không tìm thấy bài viết' } });
      return;
    }
    // Khớp khuôn body của PUT: chỉ đúng chuỗi 'true' mới là Bật.
    const punctuationMode = req.query.punctuationMode === 'true';
    const progress = await getArticleProgress(req.profileId!, articleId, punctuationMode);
    res.json({ progress });
  } catch (err: unknown) {
    console.error('[Practice Route] Get progress error:', err);
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: 'Không thể lấy tiến trình học' } });
  }
});

router.put('/:articleId/progress', resolvePracticeIdentity, async (req: Request, res: Response): Promise<void> => {
  try {
    const articleId = req.params.articleId as string;
    const access = await resolveArticleAccess(articleId, req.profileId!);
    if (access !== 'ok') {
      res.status(404).json({ error: { code: 'ARTICLE_NOT_FOUND', message: 'Không tìm thấy bài viết' } });
      return;
    }

    const body = (req.body ?? {}) as Record<string, unknown>;
    const nonNegativeInt = (value: unknown): number | null => {
      if (value === undefined) return 0;
      if (typeof value !== 'number' || !Number.isInteger(value) || value < 0) return null;
      return value;
    };
    const segmentIndex = nonNegativeInt(body.segmentIndex);
    const wordIndex = nonNegativeInt(body.wordIndex);
    const correct = nonNegativeInt(body.correct);
    const wrong = nonNegativeInt(body.wrong);
    const timeSpentSeconds = nonNegativeInt(body.timeSpentSeconds);
    if (
      segmentIndex === null || wordIndex === null || correct === null ||
      wrong === null || timeSpentSeconds === null || segmentIndex > 100000
    ) {
      res.status(422).json({
        error: { code: 'VALIDATION_ERROR', message: 'Tiến trình không hợp lệ: các chỉ số vị trí/thống kê/thời gian phải là số nguyên không âm' },
      });
      return;
    }

    let wrongWords: string[] = [];
    if (body.wrongWords !== undefined) {
      if (
        !Array.isArray(body.wrongWords) ||
        body.wrongWords.length > 500 ||
        body.wrongWords.some((w) => typeof w !== 'string' || w.length > 100)
      ) {
        res.status(422).json({
          error: { code: 'VALIDATION_ERROR', message: 'Danh sách từ sai (wrongWords) không hợp lệ' },
        });
        return;
      }
      wrongWords = body.wrongWords as string[];
    }

    const input: ArticleProgressInput = {
      segmentIndex,
      wordIndex,
      // Khớp khuôn attempts: chỉ boolean true mới tính là bật.
      punctuationMode: body.punctuationMode === true,
      correct,
      wrong,
      wrongWords,
      timeSpentSeconds,
      completed: body.completed === true,
      reset: body.reset === true,
    };

    const progress = await upsertArticleProgress(req.profileId!, articleId, input);
    res.json({ progress });
  } catch (err: unknown) {
    console.error('[Practice Route] Put progress error:', err);
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: 'Không thể lưu tiến trình học' } });
  }
});

router.delete('/:articleId/progress', resolvePracticeIdentity, async (req: Request, res: Response): Promise<void> => {
  try {
    const articleId = req.params.articleId as string;
    const access = await resolveArticleAccess(articleId, req.profileId!);
    if (access !== 'ok') {
      res.status(404).json({ error: { code: 'ARTICLE_NOT_FOUND', message: 'Không tìm thấy bài viết' } });
      return;
    }
    // B2: query punctuationMode CÓ MẶT → xoá scoped đúng mode
    // đó ('true' → Bật, còn lại → Tắt); VẮNG → xoá cả hai mode.
    if (req.query.punctuationMode !== undefined) {
      await deleteArticleProgress(req.profileId!, articleId, req.query.punctuationMode === 'true');
    } else {
      await deleteArticleProgress(req.profileId!, articleId);
    }
    res.json({ progress: null });
  } catch (err: unknown) {
    console.error('[Practice Route] Delete progress error:', err);
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: 'Không thể xoá tiến trình học' } });
  }
});

/**
 * POST /api/practice/:articleId/attempts
 * Save a practice session/attempt for dictation
 */
router.post('/:articleId/attempts', resolvePracticeIdentity, async (req: Request, res: Response): Promise<void> => {
  try {
    const articleId = req.params.articleId as string;
    const profileId = req.profileId!;
    const { accuracy, durationSeconds, wordsPerMinute, totalWords, correctWords, wrongWords, punctuationMode } = req.body;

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
    // Đợt 2 (P0-1): 4 số liệu chi tiết của lượt luyện (migration 018).
    // Tất cả đều optional — client cũ không gửi thì lưu NULL, giữ đúng
    // hành vi như trước 018. Validate cùng khuôn với hai trường cũ:
    // số không âm, sai → 422 VALIDATION_ERROR.
    const parsedWpm = wordsPerMinute !== undefined ? parseFloat(wordsPerMinute) : null;
    const parsedTotalWords = totalWords !== undefined ? parseInt(totalWords, 10) : null;
    const parsedCorrectWords = correctWords !== undefined ? parseInt(correctWords, 10) : null;
    const parsedWrongWords = wrongWords !== undefined ? parseInt(wrongWords, 10) : null;

    // PM-01: cờ chế độ "Gõ cả dấu câu" của buổi (migration 021). Chỉ
    // giá trị boolean true mới tính là bật; thiếu/không phải boolean
    // (client cũ) → false, khớp DEFAULT của cột và hành vi trước đây.
    const parsedPunctuationMode = punctuationMode === true;

    if (parsedAccuracy !== null && (isNaN(parsedAccuracy) || parsedAccuracy < 0 || parsedAccuracy > 100)) {
      res.status(422).json({ error: { code: 'VALIDATION_ERROR', message: 'Độ chính xác (accuracy) phải nằm trong khoảng từ 0 đến 100' } });
      return;
    }

    if (parsedDuration !== null && (isNaN(parsedDuration) || parsedDuration < 0)) {
      res.status(422).json({ error: { code: 'VALIDATION_ERROR', message: 'Thời gian hoàn thành (durationSeconds) không hợp lệ' } });
      return;
    }

    if (parsedWpm !== null && (isNaN(parsedWpm) || parsedWpm < 0)) {
      res.status(422).json({ error: { code: 'VALIDATION_ERROR', message: 'Tốc độ gõ (wordsPerMinute) không hợp lệ' } });
      return;
    }

    if (parsedTotalWords !== null && (isNaN(parsedTotalWords) || parsedTotalWords < 0)) {
      res.status(422).json({ error: { code: 'VALIDATION_ERROR', message: 'Tổng số từ (totalWords) không hợp lệ' } });
      return;
    }

    if (parsedCorrectWords !== null && (isNaN(parsedCorrectWords) || parsedCorrectWords < 0)) {
      res.status(422).json({ error: { code: 'VALIDATION_ERROR', message: 'Số từ đúng (correctWords) không hợp lệ' } });
      return;
    }

    if (parsedWrongWords !== null && (isNaN(parsedWrongWords) || parsedWrongWords < 0)) {
      res.status(422).json({ error: { code: 'VALIDATION_ERROR', message: 'Số từ sai (wrongWords) không hợp lệ' } });
      return;
    }

    // TT-02 đợt 1: chi tiết lỗi theo từ (migration 025) — trường
    // TUỲ CHỌN cộng thêm; client cũ không gửi → attempt ghi như cũ,
    // không dòng chi tiết. Validate chặt theo hợp đồng mục 2.3 của
    // bản thiết kế: sai bất kỳ → 422 cho TOÀN BỘ attempt (kể cả khi
    // các trường tổng hợp đều hợp lệ), không ghi nửa vời.
    let wordErrorEntries: AttemptWordErrorEntry[] = [];
    if (req.body.wordErrors !== undefined) {
      const validated = validateWordErrors(req.body.wordErrors);
      if (!validated.ok) {
        res.status(422).json({ error: { code: 'VALIDATION_ERROR', message: validated.error } });
        return;
      }
      wordErrorEntries = validated.entries;
    }

    const attemptId = uuidv4();
    const insertAttemptSql = `INSERT INTO article_attempts (id, profile_id, article_id, accuracy, duration_seconds, words_per_minute, total_words, correct_words, wrong_words, punctuation_mode, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, now())
       RETURNING id, profile_id, article_id, accuracy, duration_seconds, words_per_minute, total_words, correct_words, wrong_words, punctuation_mode, created_at`;
    const attemptParams = [attemptId, profileId, articleId, parsedAccuracy, parsedDuration, parsedWpm, parsedTotalWords, parsedCorrectWords, parsedWrongWords, parsedPunctuationMode];

    if (wordErrorEntries.length === 0) {
      // Đường cũ nguyên vẹn: một INSERT là đủ (tự nó đã nguyên tử).
      const result = await pool.query(insertAttemptSql, attemptParams);
      // Streak (050): attempt ghi thành công = một đơn vị luyện.
      // Chỉ tài khoản thật (khách không có streak); hàm ghi nuốt
      // lỗi nên không bao giờ làm hỏng đường trả 201 này.
      if (req.accountId) {
        await recordStreakActivity(req.accountId, 'practice', attemptId);
      }
      res.status(201).json(result.rows[0]);
      return;
    }

    // Có chi tiết lỗi: resolve headword theo lô (từ điển nội bộ,
    // không gọi API ngoài), rồi ghi attempt + chi tiết trong MỘT
    // transaction — attempt không bao giờ tồn tại ở trạng thái "đã
    // ghi tổng hợp nhưng mất chi tiết" do lỗi giữa chừng.
    const headwords = await resolveHeadwords(wordErrorEntries.map((e) => e.word));
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const result = await client.query(insertAttemptSql, attemptParams);
      const detailValues: unknown[] = [];
      const detailRowsSql: string[] = [];
      wordErrorEntries.forEach((entry, i) => {
        const base = i * 8;
        detailRowsSql.push(`($${base + 1}, $${base + 2}, $${base + 3}, $${base + 4}, $${base + 5}, $${base + 6}, $${base + 7}, $${base + 8})`);
        detailValues.push(
          attemptId,
          profileId,
          articleId,
          entry.word,
          headwords.get(entry.word) ?? null,
          entry.typedSample,
          entry.errorPositions,
          entry.occurrences
        );
      });
      await client.query(
        `INSERT INTO attempt_word_errors (attempt_id, profile_id, article_id, word, headword, typed_sample, error_positions, occurrences)
         VALUES ${detailRowsSql.join(', ')}`,
        detailValues
      );
      await client.query('COMMIT');
      // Streak (050): như đường không chi tiết — ghi sau COMMIT,
      // nuốt lỗi, chỉ tài khoản thật.
      if (req.accountId) {
        await recordStreakActivity(req.accountId, 'practice', attemptId);
      }
      res.status(201).json(result.rows[0]);
    } catch (err) {
      await client.query('ROLLBACK').catch(() => { /* kết nối đã hỏng — không còn gì để rollback */ });
      throw err;
    } finally {
      client.release();
    }
  } catch (err: unknown) {
    console.error('[Practice Route] POST /attempts error:', err);
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: 'Không thể lưu lượt luyện tập' } });
  }
});

export default router;
