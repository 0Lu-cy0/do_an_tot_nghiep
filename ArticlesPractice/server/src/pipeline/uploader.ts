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

/**
 * Thời hạn (giây) của URL audio ký sẵn — 4 giờ, phủ một buổi học dài
 * cộng thời gian treo tab/nghỉ giữa buổi (URL được ký từ lúc TẢI dữ liệu
 * bài, trình duyệt vẫn xin range request mới khi phát/tua/chuyển câu).
 * Phần vượt quá 4 giờ do lớp phục hồi phía client xử lý (useAudio xin
 * URL mới khi phát bị kẹt/hết hạn).
 */
export const AUDIO_PRESIGN_TTL_SECONDS = 14400;

/**
 * Ký sẵn URL tải thẳng từ kho lưu trữ cho một URL audio đã lưu trong DB.
 *
 * URL đã lưu có dạng http(s)://host/<bucket>/<object...> (do uploadFile
 * ghi). Hàm tách bucket + objectName rồi nhờ SDK ký SigV4 để trình duyệt
 * tải thẳng từ R2/MinIO, bỏ qua proxy /api/audio của backend.
 * Mọi lỗi (URL rỗng/không phân tích được, bucket lệch cấu hình, SDK ném)
 * đều trả null để nơi gọi rơi về đường proxy dự phòng — không ném lỗi.
 */
export async function presignStoredAudioUrl(
  storedUrl: string | null | undefined,
): Promise<string | null> {
  if (!storedUrl) return null;
  try {
    // Cùng họ regex với toProxyUrl trong db/articles.ts:
    // http(s)://host/<bucket>/<object...>
    const match = storedUrl.match(/^https?:\/\/[^/]+\/([^/]+)\/(.+)$/);
    if (!match) {
      console.warn('[MinIO] Không phân tích được URL audio đã lưu để ký sẵn.');
      return null;
    }
    const bucket = match[1];
    const objectName = match[2];
    const expectedBucket = process.env.MINIO_BUCKET ?? 'dictation-app';
    if (bucket !== expectedBucket) {
      console.warn('[MinIO] URL audio đã lưu thuộc bucket lạ — bỏ qua ký sẵn.');
      return null;
    }
    return await getMinioClient().presignedGetObject(
      bucket,
      objectName,
      AUDIO_PRESIGN_TTL_SECONDS,
    );
  } catch (err) {
    console.warn('[MinIO] Ký sẵn URL audio thất bại:', (err as Error).message);
    return null;
  }
}

/**
 * Upload một Buffer có sẵn trong bộ nhớ lên MinIO (không qua file
 * tạm). Dùng cho cache TTS theo câu (pipeline/tts.ts): audio tổng
 * hợp xong nằm sẵn dạng Buffer, ghi thẳng lên kho lưu trữ dưới tên
 * object cho trước.
 * @returns URL public của object — cùng dạng URL như uploadFile.
 */
export async function uploadBuffer(
  data: Buffer,
  objectName: string,
  contentType: string,
): Promise<string> {
  const client = getMinioClient();
  await client.putObject(BUCKET, objectName, data, data.length, {
    'Content-Type': contentType,
  });

  const endpoint = process.env.MINIO_ENDPOINT ?? 'localhost';
  const port = process.env.MINIO_PORT ?? '9000';
  const url = `http://${endpoint}:${port}/${BUCKET}/${objectName}`;
  console.log(`[MinIO] Uploaded buffer: ${objectName} → ${url}`);
  return url;
}

/**
 * Object có tồn tại trong bucket không. Phục vụ cache TTS: cache là
 * BEST-EFFORT — lỗi nào (kể cả lỗi mạng/SDK lạ, không chỉ
 * NoSuchKey/NotFound) cũng trả false kèm cảnh báo để bên gọi coi
 * như cache miss và tổng hợp lại, TUYỆT ĐỐI không để lỗi kiểm tra
 * cache làm hỏng pipeline.
 */
export async function objectExists(objectName: string): Promise<boolean> {
  const client = getMinioClient();
  try {
    await client.statObject(BUCKET, objectName);
    return true;
  } catch (err) {
    const code = (err as { code?: string })?.code;
    if (code !== 'NoSuchKey' && code !== 'NotFound') {
      console.warn(
        `[MinIO] Kiểm tra tồn tại object "${objectName}" thất bại (${code ?? 'lỗi lạ'}) — coi như không có:`,
        (err as Error).message,
      );
    }
    return false;
  }
}

/**
 * Tải toàn bộ một object về dạng Buffer (thu stream getObject đến
 * hết). Dùng cho cache TTS hit: lấy MP3 đã tổng hợp sẵn về ghi ra
 * thư mục làm việc của job. Lỗi (object biến mất giữa lúc kiểm tra
 * và lúc tải…) NÉM ra ngoài — bên gọi (tts.ts) tự quyết rơi về
 * tổng hợp mới.
 */
export async function downloadBuffer(objectName: string): Promise<Buffer> {
  const client = getMinioClient();
  const stream = await client.getObject(BUCKET, objectName);
  const chunks: Buffer[] = [];
  for await (const chunk of stream) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as Uint8Array));
  }
  return Buffer.concat(chunks);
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
