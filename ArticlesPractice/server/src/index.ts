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
import { runMigrations } from './db/migrate';
import { ensureBucket } from './pipeline/uploader';
import { authenticateProfile, checkOwnership } from './middleware/auth';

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
}

checkDependencies();

const app = express();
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
app.use('/api/practice', practiceRoute);
app.use('/api/wordchain', wordchainRouter);

// ─── Audio proxy: stream MinIO files through backend ────────
// Handles requests like /api/audio/dictation-app/{articleId}/full_audio.wav
// This avoids CORS and 403 issues when browser fetches audio directly from MinIO.
// Supports HTTP Range Requests for instant seeking without re-downloading.
//
// B-02: trước đây endpoint này KHÔNG xác thực — ai cũng đọc được audio
// của người khác và ghép path tuỳ ý biến backend thành proxy mở tới MinIO.
// Nay: bắt buộc authenticateProfile, path phải đúng dạng
// <MINIO_BUCKET>/<articleId>/<file> với từng đoạn chỉ gồm ký tự an toàn,
// và articleId phải thuộc profile hiện tại (không phải của mình → 404).
// Audio được phát qua thẻ <audio>/Audio() cùng origin nên cookie phiên
// (account hoặc guest JWT) tự đi kèm request của trình duyệt.
app.get('/api/audio/*', authenticateProfile, async (req: express.Request, res: express.Response) => {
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

  const minioEndpoint = process.env.MINIO_ENDPOINT ?? 'localhost';
  const minioPort = process.env.MINIO_PORT ?? '9000';
  const minioUrl = `http://${minioEndpoint}:${minioPort}/${audioPath}`;

  try {
    // Forward Range header from browser to MinIO for partial content support
    const upstreamHeaders: Record<string, string> = {};
    if (req.headers.range) {
      upstreamHeaders['Range'] = req.headers.range;
    }

    const upstream = await fetch(minioUrl, { headers: upstreamHeaders });
    if (!upstream.ok && upstream.status !== 206) {
      res.status(upstream.status).json({ error: { code: 'STORAGE_ERROR', message: `Kho lưu trữ tệp trả về lỗi ${upstream.status}` } });
      return;
    }

    // Forward status (200 full body, 206 partial content)
    res.status(upstream.status);

    // Forward essential headers from MinIO
    const forwardHeaders = [
      'content-type', 'content-length', 'content-range', 'accept-ranges',
    ];
    for (const h of forwardHeaders) {
      const val = upstream.headers.get(h);
      if (val) res.setHeader(h, val);
    }
    // Audio là dữ liệu riêng của từng người dùng — không cho CDN/proxy
    // trung gian lưu bản sao công khai (B-02).
    res.setHeader('Cache-Control', 'private, max-age=3600');

    // Stream the response body
    if (upstream.body) {
      const reader = upstream.body.getReader();
      const pump = async () => {
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          res.write(value);
        }
        res.end();
      };
      pump().catch(() => res.end());
    } else {
      const buffer = await upstream.arrayBuffer();
      res.send(Buffer.from(buffer));
    }
  } catch (err) {
    console.error('[Audio Proxy] Error:', (err as Error).message);
    res.status(502).json({ error: { code: 'STORAGE_ERROR', message: 'Không thể tải âm thanh từ kho lưu trữ' } });
  }
});

// Health check
app.get('/health', (_req, res) => {
  res.json({ status: 'ok', timestamp: new Date().toISOString() });
});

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

