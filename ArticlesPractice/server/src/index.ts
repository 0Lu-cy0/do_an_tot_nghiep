import 'dotenv/config';
import express from 'express';
import cors from 'cors';
import cookieParser from 'cookie-parser';
import path from 'path';
import fs from 'fs';
import { execSync } from 'child_process';
import { createServer } from 'node:http';
import { attachWordChainGame } from './game/index';
import practiceRoute from './routes/practice.route';
import wordchainRouter from './routes/wordchain';
import authRouter from './routes/auth.route';
import guestRouter from './routes/guest.route';
import vocabRouter from './routes/vocab.route';
import dictionaryRouter from './routes/dictionary.route';
import feedbackRouter from './routes/feedback.route';
import wordListsRouter from './routes/wordLists.route';
import streakRouter from './routes/streak.route';
import { runMigrations } from './db/migrate';
import { startJobReaper } from './services/jobReaper';
import { runUrlPipeline } from './pipeline/urlRunner';
import { ensureBucket, getMinioClient } from './pipeline/uploader';
import { getYtDlpCookiesFilePath } from './pipeline/ytdlp';
import { resolvePracticeIdentity, checkOwnership } from './middleware/auth';
import { securityHeaders } from './middleware/securityHeaders';
import { geminiKeyPoolStatus, llmUsageStatus } from './pipeline/llm';
import { dictionaryCacheStatus } from './routes/wordchain/dictionary';
import { urlInfoCacheStatus } from './pipeline/downloader';

// ─── Check external dependencies ────────────────────────────
function checkDependencies() {
  try {
    execSync('yt-dlp --version', { stdio: 'ignore' });
    console.log('[deps] yt-dlp: OK');
  } catch {
    console.warn('[deps] WARNING: yt-dlp not found. URL feature will not work.');
    console.warn('[deps] Install: pip install yt-dlp  OR  winget install yt-dlp');
  }
  try {
    execSync('ffmpeg -version', { stdio: 'ignore' });
    console.log('[deps] ffmpeg: OK');
  } catch {
    console.warn('[deps] WARNING: ffmpeg not found.');
  }
  // ffprobe đi kèm gói ffmpeg nhưng cổng media của upload (A2) và bước
  // đo thời lượng trong transcriber phụ thuộc trực tiếp vào nó — kiểm
  // tra riêng để log boot nói rõ khi thiếu thay vì lỗi mơ hồ lúc chạy.
  try {
    execSync('ffprobe -version', { stdio: 'ignore' });
    console.log('[deps] ffprobe: OK');
  } catch {
    console.warn('[deps] WARNING: ffprobe not found. Upload media gate and duration checks will not work.');
  }
  try {
    execSync('aria2c --version', { stdio: 'ignore' });
    console.log('[deps] aria2c: OK');
  } catch {
    console.warn('[deps] WARNING: aria2c not found. yt-dlp downloads fall back to the built-in single-connection downloader (slow for large YouTube files).');
  }

  // Cookies cho yt-dlp: ghi file cookies từ env YTDLP_COOKIES ngay lúc
  // boot (sau đó mỗi lần gọi yt-dlp vẫn tự đảm bảo lại qua
  // buildYtDlpBaseArgs). Chỉ log TRẠNG THÁI + metadata đếm (số dòng/số
  // byte để đối chiếu với file gốc khi cấp qua env) — không bao giờ log
  // nội dung cookies. Warn-and-continue như các kiểm tra trên: thiếu
  // cookies không chặn server khởi động, chỉ link bị chặn bot sẽ lỗi.
  const cookiesRaw = process.env.YTDLP_COOKIES;
  const hasCookies = !!cookiesRaw && cookiesRaw.trim() !== '';
  const cookiesPath = getYtDlpCookiesFilePath();
  if (hasCookies && cookiesPath) {
    const lineCount = cookiesRaw!.replace(/\n$/, '').split('\n').length;
    const byteCount = Buffer.byteLength(cookiesRaw!, 'utf8');
    console.log(`[deps] yt-dlp cookies: configured (file 0600, ${lineCount} lines, ${byteCount} bytes)`);
  } else if (hasCookies) {
    console.warn('[deps] WARNING: yt-dlp cookies are set but the cookie file could not be written; yt-dlp will run without cookies.');
  } else {
    console.log('[deps] yt-dlp cookies: not configured');
  }

  // JS runtime cho yt-dlp: YouTube yêu cầu runtime để giải JS challenge.
  const jsRuntimes = process.env.YTDLP_JS_RUNTIMES;
  if (jsRuntimes && jsRuntimes.trim() !== '') {
    console.log(`[deps] yt-dlp js-runtimes: ${jsRuntimes.trim()}`);
  } else {
    try {
      execSync('node --version', { stdio: 'ignore' });
      console.log('[deps] yt-dlp js-runtimes: not set — node is available; set YTDLP_JS_RUNTIMES=node for YouTube links');
    } catch {
      console.warn('[deps] WARNING: yt-dlp js-runtimes not set and no JS runtime found; YouTube links may fail extraction.');
    }
  }
}

checkDependencies();

const app = express();
// OUT-01: không quảng bá framework qua header X-Powered-By
// (middleware securityHeaders/helmet bên dưới cũng tự gỡ — làm cả hai).
app.disable('x-powered-by');
const PORT = parseInt(process.env.PORT ?? '3001', 10);

// B-14 (phần nhỏ): khi chạy production sau 1 lớp reverse proxy tin cậy,
// tin X-Forwarded-For của đúng 1 hop để express-rate-limit tính đúng IP
// người dùng (tránh cả hệ thống dùng chung quota của IP proxy).
// Chỉ bật ở production — bật bừa ở môi trường không proxy sẽ cho phép
// client giả mạo X-Forwarded-For để né rate limit.
if (process.env.NODE_ENV === 'production') {
  app.set('trust proxy', 1);
}

// ─── Middleware ─────────────────────────────────────────────
// OUT-01: header bảo mật (helmet) gắn SỚM NHẤT trong chuỗi — trước cors —
// để mọi response (kể cả lỗi 404/500 và /health) đều mang header bảo mật.
app.use(securityHeaders);
app.use(cors({ origin: process.env.FRONTEND_URL || 'http://localhost:5173', credentials: true }));
app.use(express.json());
app.use(express.urlencoded({ extended: true }));
app.use(cookieParser());

// Unified error formatting middleware (Transition helper)
app.use((req, res, next) => {
  const originalJson = res.json;
  res.json = function (body: any) {
    if (body && body.error && typeof body.error === 'string') {
      body.error = {
        code: 'UNKNOWN',
        message: body.error,
      };
    }
    return originalJson.call(this, body);
  };
  next();
});

// ─── Đảm bảo thư mục temp/ tồn tại ─────────────────────────
const tempDir = path.resolve(process.cwd(), 'temp');
fs.mkdirSync(tempDir, { recursive: true });

// ─── Routes ─────────────────────────────────────────────────
app.use('/api/auth', authRouter);
app.use('/api/guest', guestRouter);
app.use('/api/practice', practiceRoute);
app.use('/api/wordchain', wordchainRouter);
app.use('/api/vocab', vocabRouter);
app.use('/api/dictionary', dictionaryRouter);
app.use('/api/feedback', feedbackRouter);
app.use('/api/word-lists', wordListsRouter);
app.use('/api/streak', streakRouter);

// ─── Audio proxy: stream MinIO files through backend ────────
// Handles requests like /api/audio/dictation-app/{articleId}/full_audio.wav
// This avoids CORS and 403 issues when browser fetches audio directly from MinIO.
// Supports HTTP Range Requests for instant seeking without re-downloading.
//
// B-02: trước đây endpoint này KHÔNG xác thực — ai cũng đọc được audio
// của người khác và ghép path tuỳ ý biến backend thành proxy mở tới MinIO.
// Nay: bắt buộc có danh tính, path phải đúng dạng
// <MINIO_BUCKET>/<articleId>/<file> với từng đoạn chỉ gồm ký tự an toàn,
// và articleId phải thuộc profile hiện tại (không phải của mình → 404).
// Audio được phát qua thẻ <audio>/Audio() cùng origin nên cookie phiên
// tự đi kèm request của trình duyệt.
// Trải nghiệm khách (2026-10-26): dùng resolvePracticeIdentity thay
// authenticateProfile để khách nghe được audio của bài free của chính
// mình — checkOwnership theo req.profileId hoạt động nguyên trạng cho
// hồ sơ khách.
app.get('/api/audio/*', resolvePracticeIdentity, async (req: express.Request, res: express.Response) => {
  const audioPath = (req.params as Record<string, string>)[0];
  if (!audioPath) {
    res.status(400).json({ error: { code: 'AUDIO_PATH_REQUIRED', message: 'Thiếu đường dẫn âm thanh' } });
    return;
  }

  const bucket = process.env.MINIO_BUCKET ?? 'dictation-app';
  const parts = audioPath.split('/');
  const isSafePart = (s: string) => /^[A-Za-z0-9._-]+$/.test(s) && s !== '.' && s !== '..';
  if (parts.length < 3 || parts[0] !== bucket || !parts.every(isSafePart)) {
    res.status(400).json({ error: { code: 'VALIDATION_ERROR', message: 'Đường dẫn âm thanh không hợp lệ' } });
    return;
  }

  // Map đường dẫn audio → bài viết: object name là {articleId}/<file>,
  // và articleId chính là id của practice_articles.
  const articleId = parts[1];
  const isOwner = await checkOwnership('practice_articles', articleId, req.profileId!);
  if (!isOwner) {
    res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Không tìm thấy âm thanh' } });
    return;
  }

  const objectName = parts.slice(1).join('/'); // {articleId}/{file}

  // Đọc từ MinIO bằng client đã xác thực (SigV4). Bucket đã bị gỡ public read
  // ở ensureBucket() (B-02) nên fetch ẩn danh tới MinIO luôn bị 403 — dùng
  // client có key thay vì fetch trực tiếp.
  const minio = getMinioClient();
  try {
    const stat = await minio.statObject(bucket, objectName);
    const totalSize = stat.size;
    const contentType =
      stat.metaData?.['content-type'] ||
      (objectName.endsWith('.mp3') ? 'audio/mpeg'
        : objectName.endsWith('.wav') ? 'audio/wav'
        : objectName.endsWith('.m4a') ? 'audio/mp4'
        : 'application/octet-stream');

    res.setHeader('Accept-Ranges', 'bytes');
    // Audio là dữ liệu riêng của từng người dùng — không cho CDN/proxy
    // trung gian lưu bản sao công khai (B-02).
    res.setHeader('Cache-Control', 'private, max-age=3600');

    // ETag từ stat của object: etag của MinIO có thể đã bọc trong ngoặc
    // kép — chuẩn hoá bằng cách bỏ ngoặc cũ rồi bọc lại đúng một lớp.
    // If-None-Match khớp (so sánh yếu: tách theo dấu phẩy, trim, bỏ
    // tiền tố W/) → 304 không body, xét TRƯỚC xử lý Range để lượt tải
    // lại của trình duyệt không tốn băng thông lẫn lượt đọc kho.
    const etagValue =
      typeof stat.etag === 'string'
        ? stat.etag.trim().replace(/^"+|"+$/g, '')
        : '';
    if (etagValue) {
      res.setHeader('ETag', `"${etagValue}"`);
      const ifNoneMatch = req.headers['if-none-match'];
      if (typeof ifNoneMatch === 'string') {
        const candidates = ifNoneMatch
          .split(',')
          .map((part) => part.trim().replace(/^W\//, '').replace(/^"+|"+$/g, ''));
        if (candidates.includes('*') || candidates.includes(etagValue)) {
          res.status(304).end();
          return;
        }
      }
    }

    // Hỗ trợ Range để trình duyệt tua nhanh mà không cần tải lại toàn bộ file.
    const rangeHeader = req.headers.range;
    let start = 0;
    let end = totalSize - 1;
    let status = 200;
    if (rangeHeader) {
      const m = /^bytes=(\d*)-(\d*)$/.exec(rangeHeader.trim());
      if (m) {
        const s = m[1] === '' ? null : parseInt(m[1], 10);
        const e = m[2] === '' ? null : parseInt(m[2], 10);
        if (s !== null && !Number.isNaN(s)) {
          start = s;
          end = e !== null && !Number.isNaN(e) ? e : totalSize - 1;
        } else if (e !== null && !Number.isNaN(e)) {
          start = Math.max(totalSize - e, 0); // dạng bytes=-N (N byte cuối)
        }
        if (start <= end && start < totalSize) {
          end = Math.min(end, totalSize - 1);
          status = 206;
          res.setHeader('Content-Range', `bytes ${start}-${end}/${totalSize}`);
        }
      }
    }

    const length = end - start + 1;
    res.status(status);
    res.setHeader('Content-Type', contentType);
    res.setHeader('Content-Length', String(length));

    const stream =
      status === 206
        ? await minio.getPartialObject(bucket, objectName, start, length)
        : await minio.getObject(bucket, objectName);
    stream.on('error', () => {
      try { res.end(); } catch { /* kết nối đã đóng */ }
    });
    stream.pipe(res);
  } catch (err: any) {
    const code = err?.code as string | undefined;
    if (code === 'NoSuchKey' || code === 'NotFound') {
      res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Không tìm thấy âm thanh' } });
      return;
    }
    console.error('[Audio Proxy] Error:', (err as Error).message);
    res.status(502).json({ error: { code: 'STORAGE_ERROR', message: 'Không thể tải âm thanh từ kho lưu trữ' } });
  }
});

// Health check — geminiKeys là tóm tắt trạng thái pool key Gemini
// (chỉ số đếm total/available/cooling, không chứa giá trị key).
// llmUsage là bộ đếm DX-31: lời gọi LLM trong ngày Pacific hiện tại,
// tách theo purpose (chỉ số đếm — bộ đếm sống trong bộ nhớ tiến trình,
// restart là về 0; xem pipeline/llm.ts).
// dictionaryCache là bộ đếm hit/miss + size của cache tra từ trong
// tiến trình (cùng tiền lệ chỉ-số-đếm như llmUsage).
// urlInfoCache là bộ đếm hit/miss + size của cache metadata url-info
// trong tiến trình (FETCH-INFO-OPT — cùng tiền lệ chỉ-số-đếm).
app.get('/health', (_req, res) => {
  res.json({
    status: 'ok',
    timestamp: new Date().toISOString(),
    geminiKeys: geminiKeyPoolStatus(),
    llmUsage: llmUsageStatus(),
    dictionaryCache: dictionaryCacheStatus(),
    urlInfoCache: urlInfoCacheStatus(),
  });
});

// ─── Frontend tĩnh (deploy một nguồn, vd Railway) ─────────────
// Khi image đóng gói kèm bản build frontend ở thư mục public/ cạnh dist/
// (xem Dockerfile đa tầng), server phục vụ luôn giao diện trên cùng origin:
// API giữ nguyên, file tĩnh + SPA fallback cho mọi đường còn lại.
// CSP helmet ở trên là cho API JSON (default-src 'none') nên response
// tĩnh phải ghi đè bằng CSP của web app (tương đương bản ở vercel.json,
// connect-src trỏ về chính origin đang phục vụ). Khi không có
// public/index.html (deploy tách Vercel + backend như trước) khối này
// tự tắt và hành vi cũ giữ nguyên.
const publicDir = path.join(__dirname, '..', 'public');
if (fs.existsSync(path.join(publicDir, 'index.html'))) {
  app.use((req, res, next) => {
    if (req.path.startsWith('/api/') || req.path.startsWith('/socket.io/') || req.path === '/health') {
      return next();
    }
    const host = req.headers.host;
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; " +
        "img-src 'self' data: blob: https://i.ytimg.com; media-src 'self' blob: https://upload.wikimedia.org https://*.r2.cloudflarestorage.com; " +
        `connect-src 'self'${host ? ` wss://${host}` : ''}; font-src 'self' data: https://fonts.gstatic.com; object-src 'none'; base-uri 'self'; frame-ancestors 'none'`,
    );
    next();
  });
  app.use(express.static(publicDir));
  app.get(/^\/(?!api(?:\/|$)|socket\.io(?:\/|$)|health(?:\/|$)).*/, (_req, res) => {
    res.sendFile(path.join(publicDir, 'index.html'));
  });
}

// 404 handler
app.use((_req, res) => {
  res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Không tìm thấy đường dẫn API' } });
});

// Error handler
app.use((err: any, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
  console.error('[Server Error]', err);
  // Giữ lại thông báo thân thiện đã được Việt hoá ở tầng dưới (vd định dạng file
  // không được hỗ trợ từ multer fileFilter); còn lại không trả err.message thô
  // ra ngoài để tránh lộ chi tiết nội bộ / tiếng Anh của thư viện.
  if (typeof err?.message === 'string' && err.message.startsWith('Định dạng file không được hỗ trợ:')) {
    res.status(500).json({ error: { code: 'UNSUPPORTED_FILE_FORMAT', message: err.message } });
    return;
  }
  res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: 'Lỗi máy chủ nội bộ' } });
});

// ─── Start (async for migrations + MinIO) ───────────────────
(async () => {
  try {
    await runMigrations();
  } catch (err) {
    console.warn('[DB] Migration warning (server will start anyway):', (err as Error).message);
  }

  // Ensure MinIO bucket exists and has public read policy
  try {
    await ensureBucket();
  } catch (err: any) {
    let errorMsg = err?.message;
    if (!errorMsg && err?.errors && Array.isArray(err.errors)) {
      errorMsg = err.errors.map((e: any) => e.message).join(', ');
    }
    if (!errorMsg) {
      errorMsg = err?.code || String(err);
    }
    console.warn('[MinIO] Bucket setup warning (server will start anyway):', errorMsg);
  }

  // Reaper job mồ côi: dọn các job 'processing' bị bỏ lại bởi lần
  // chết tiến trình trước (OOM/restart) + quét định kỳ sau đó.
  // Job URL đủ nguồn (migration 046) được TỰ CHẠY LẠI qua callback
  // tiêm ở đây (reaper không import urlRunner để tránh vòng lặp
  // import) — pipeline được bắn đi kiểu fire-and-forget như route
  // tạo bài: chờ nó chạy xong mới xong lượt quét boot là vô ích,
  // và lỗi của pipeline đã được urlRunner tự ghi vào dòng job.
  // Tự nuốt lỗi từng lượt quét — không chặn server khởi động.
  startJobReaper({
    resumeUrlJob: async (job) => {
      runUrlPipeline(job.source_url, job.title, job.id, job.profile_id).catch((err) => {
        console.error(`[Boot] Chạy lại job URL ${job.id} lỗi ngoài pipeline:`, err);
      });
    },
  });

  // HTTP server dùng chung cho REST API và Socket.IO (Word Chain) —
  // game realtime không còn chạy tiến trình/cổng riêng (trước là mini-services port 3003).
  const httpServer = createServer(app);
  attachWordChainGame(httpServer);

  httpServer.listen(PORT, () => {
    console.log(`\n🚀 Articles Practice Server (API + Word Chain trên cùng một cổng)`);
    console.log(`   URL:     http://localhost:${PORT}`);
    console.log(`   Health:  http://localhost:${PORT}/health`);
    console.log(`   Upload:  POST http://localhost:${PORT}/api/pipeline/upload`);
    console.log(`   Practice: http://localhost:${PORT}/api/practice`);
    console.log(`   Audio:   http://localhost:${PORT}/api/audio/...`);
    console.log(`   Game:    Word Chain realtime qua Socket.IO — ws://localhost:${PORT}/socket.io`);
    console.log(`   MinIO:   http://localhost:9001 (admin console)\n`);
  });
})();

