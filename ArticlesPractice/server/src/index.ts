import 'dotenv/config';
import express from 'express';
import cors from 'cors';
import cookieParser from 'cookie-parser';
import path from 'path';
import fs from 'fs';
import { execSync } from 'child_process';
import practiceRoute from './routes/practice.route';
import wordchainRouter from './routes/wordchain';
import authRouter from './routes/auth.route';
import { runMigrations } from './db/migrate';
import { ensureBucket } from './pipeline/uploader';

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
// Handles requests like /api/audio/dictation-app/{jobId}/full_audio.wav
// This avoids CORS and 403 issues when browser fetches audio directly from MinIO.
// Supports HTTP Range Requests for instant seeking without re-downloading.
app.get('/api/audio/*', async (req: express.Request, res: express.Response) => {
  const audioPath = (req.params as Record<string, string>)[0];
  if (!audioPath) {
    res.status(400).json({ error: 'Audio path required' });
    return;
  }

  // Log guest ID if present
  const guestId = req.headers['x-guest-id'] as string | undefined;
  if (guestId) {
    console.log(`[Audio Proxy] Request for ${audioPath} by Guest ID: ${guestId}`);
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
      res.status(upstream.status).json({ error: `MinIO returned ${upstream.status}` });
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
    res.setHeader('Cache-Control', 'public, max-age=86400');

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
    res.status(502).json({ error: 'Could not fetch audio from storage' });
  }
});

// Health check
app.get('/health', (_req, res) => {
  res.json({ status: 'ok', timestamp: new Date().toISOString() });
});

// 404 handler
app.use((_req, res) => {
  res.status(404).json({ error: 'Route not found' });
});

// Error handler
app.use((err: any, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
  console.error('[Server Error]', err);
  res.status(500).json({ error: err?.message ?? 'Internal server error' });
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

  app.listen(PORT, () => {
    console.log(`\n🚀 Articles Practice Pipeline Server`);
    console.log(`   URL:     http://localhost:${PORT}`);
    console.log(`   Health:  http://localhost:${PORT}/health`);
    console.log(`   Upload:  POST http://localhost:${PORT}/api/pipeline/upload`);
    console.log(`   Practice: http://localhost:${PORT}/api/practice`);
    console.log(`   Audio:   http://localhost:${PORT}/api/audio/...`);
    console.log(`   MinIO:   http://localhost:9001 (admin console)\n`);
  });
})();

