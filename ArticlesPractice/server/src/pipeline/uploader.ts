import { Client } from 'minio';
import fs from 'fs';
import path from 'path';
import 'dotenv/config';

const BUCKET = process.env.MINIO_BUCKET ?? 'dictation-app';

let _client: Client | null = null;

/**
 * Client MinIO đã xác thực (SigV4) dùng chung cho cả upload lẫn proxy audio.
 * Export để index.ts (proxy /api/audio/*) đọc object từ bucket đã bị gỡ
 * public read (B-02) — fetch ẩn danh tới MinIO luôn bị 403.
 */
export function getMinioClient(): Client {
  if (_client) return _client;

  // F1: KHÔNG fallback âm thầm về credential MinIO mặc định công khai.
  // - Production: thiếu MINIO_ACCESS_KEY/MINIO_SECRET_KEY là fail-fast
  //   ngay khi client được tạo (theo tiền lệ JWT_SECRET trong auth/jwt.ts).
  // - Dev: vẫn cho dùng mặc định để tiện chạy local, nhưng cảnh báo rõ.
  const accessKey = process.env.MINIO_ACCESS_KEY;
  const secretKey = process.env.MINIO_SECRET_KEY;
  if (!accessKey || !secretKey) {
    if (process.env.NODE_ENV === 'production') {
      throw new Error(
        '[MinIO] MINIO_ACCESS_KEY và MINIO_SECRET_KEY bắt buộc trong production. ' +
        'Hãy đặt hai biến này trong .env rồi khởi động lại server — không dùng credential mặc định công khai.'
      );
    }
    console.warn(
      '[MinIO] CẢNH BÁO: MINIO_ACCESS_KEY/MINIO_SECRET_KEY chưa được cấu hình — ' +
      'đang dùng credential mặc định công khai, chỉ chấp nhận được ở môi trường dev local. KHÔNG dùng trong production.'
    );
  }

  _client = new Client({
    endPoint: process.env.MINIO_ENDPOINT ?? 'localhost',
    port: parseInt(process.env.MINIO_PORT ?? '9000', 10),
    useSSL: process.env.MINIO_USE_SSL === 'true',
    accessKey: accessKey ?? 'minioadmin',
    secretKey: secretKey ?? 'minioadmin123',
  });
  return _client;
}

/**
 * Đảm bảo bucket tồn tại (tạo nếu chưa có) và có policy public read.
 */
export async function ensureBucket(): Promise<void> {
  const client = getMinioClient();
  const exists = await client.bucketExists(BUCKET);
  if (!exists) {
    await client.makeBucket(BUCKET, 'us-east-1');
    console.log(`[MinIO] Bucket "${BUCKET}" created.`);
  }

  // Secure bucket: remove public read policy so browser can only fetch audio through proxy
  try {
    await client.setBucketPolicy(BUCKET, '');
    console.log(`[MinIO] Bucket "${BUCKET}" secured (public read policy removed).`);
  } catch (err) {
    console.warn(`[MinIO] Could not clear bucket policy:`, (err as Error).message);
  }
}

/**
 * Upload file local lên MinIO.
 * @param localPath  Đường dẫn file local tuyệt đối
 * @param objectName Tên object trong bucket (e.g. "{jobId}/audio.wav")
 * @returns URL public của file trên MinIO
 */
export async function uploadFile(
  localPath: string,
  objectName: string,
): Promise<string> {
  const client = getMinioClient();
  const contentType = guessContentType(localPath);

  await client.fPutObject(BUCKET, objectName, localPath, {
    'Content-Type': contentType,
  });

  const endpoint = process.env.MINIO_ENDPOINT ?? 'localhost';
  const port = process.env.MINIO_PORT ?? '9000';
  const url = `http://${endpoint}:${port}/${BUCKET}/${objectName}`;
  console.log(`[MinIO] Uploaded: ${objectName} → ${url}`);
  return url;
}

/**
 * Xóa tất cả các files liên quan đến jobId trên MinIO.
 */
export async function deleteArticleFiles(jobId: string): Promise<void> {
  const client = getMinioClient();
  const objectsList: string[] = [];

  const stream = client.listObjects(BUCKET, `${jobId}/`, true);

  await new Promise<void>((resolve, reject) => {
    stream.on('data', (obj) => {
      if (obj.name) objectsList.push(obj.name);
    });
    stream.on('end', resolve);
    stream.on('error', reject);
  });

  if (objectsList.length === 0) return;

  await client.removeObjects(BUCKET, objectsList);
  console.log(`[MinIO] Deleted ${objectsList.length} objects for job ${jobId}`);
}

function guessContentType(filePath: string): string {
  const ext = path.extname(filePath).toLowerCase();
  const map: Record<string, string> = {
    '.wav': 'audio/wav',
    '.mp3': 'audio/mpeg',
    '.mp4': 'video/mp4',
    '.webm': 'video/webm',
    '.ogg': 'audio/ogg',
    '.m4a': 'audio/mp4',
  };
  return map[ext] ?? 'application/octet-stream';
}
