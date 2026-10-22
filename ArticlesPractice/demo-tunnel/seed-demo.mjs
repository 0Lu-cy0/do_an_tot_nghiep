// seed-demo.mjs — Chèn TÀI KHOẢN DEMO + bài luyện tập mẫu cho bộ DEMO-TUNNEL.
//
// Cách chạy (do start-demo.bat tự thực hiện, chỉ khi DB chưa có bài nào):
//   docker compose cp .\seed-demo.mjs backend:/tmp/seed-demo.mjs
//   docker compose exec -T backend node /tmp/seed-demo.mjs
// Script chạy BÊN TRONG container backend nên:
//   - thư viện pg/minio lấy từ node_modules của server (/app),
//   - cấu hình đọc từ chính biến môi trường của container
//     (PG_HOST=postgres, MINIO_ENDPOINT=minio... do compose cấp),
//   - ffmpeg có sẵn trong image backend để sinh audio demo.
// Việc làm (idempotent — chạy lại chỉ tạo lại đúng dữ liệu của nó):
//   1. Sinh audio demo 30 giây (sóng sine 440Hz, như bản đã quay
//      video demo trong VM) và upload lên MinIO tại object key mà
//      bài viết tham chiếu.
//   2. Tạo TÀI KHOẢN DEMO trong `accounts` + hồ sơ liên kết trong
//      `profiles` (account_id trỏ về tài khoản) + 1 bài trong
//      `practice_articles` + 5 dòng `segments` + chỉ mục `segment_words`
//      — đúng cách một lần ĐĂNG KÝ THẬT và saveArticle() của server
//      ghi dữ liệu.
// Nội dung bài: 5 câu đầu của bài mẫu đã kiểm chứng trong VM
// (~/workspace/demo/seed.mjs — bản gốc có 8 câu; bộ này theo brief 5 câu).
//
// Vì sao phải là tài khoản thật thay vì hồ sơ khách như trước: từ đợt
// siết quyền mức chặt (commit f6694111), app KHÔNG còn chế độ khách —
// khách chỉ xem được trang giới thiệu, mọi tính năng (danh sách bài,
// phát audio, Word Chain...) đều yêu cầu đăng nhập bằng tài khoản và
// server tự resolve hồ sơ qua account_id của JWT tài khoản. Bài mẫu
// do đó phải thuộc hồ sơ LIÊN KẾT của một tài khoản đăng nhập được.
// Cách xem bài mẫu: đăng nhập bằng tài khoản demo — xem README.md
// mục "Đăng nhập và xem bài demo mẫu".

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { randomUUID } from 'node:crypto';

const requireFromServer = createRequire('/app/package.json');
const { Pool } = requireFromServer('pg');
const { Client: MinioClient } = requireFromServer('minio');

// ─── Tài khoản demo CỐ ĐỊNH (in công khai trong README của gói) ───
// Email/mật khẩu/tên đều HỢP LỆ theo đúng validators của server
// (server/src/auth/validators.ts: email đúng định dạng, mật khẩu
// 8–128 ký tự, tên hiển thị 2–20 ký tự) nên gõ tay ở form đăng nhập
// là vào được ngay — và cũng đăng ký tay được nếu seed chưa chạy.
const ACCOUNT_EMAIL = 'demo@example.com';
const ACCOUNT_NAME = 'Tài Khoản Demo';
const ACCOUNT_PASSWORD_PLAIN = 'demo1234'; // chỉ để đối chiếu với README; DB chỉ lưu bản băm dưới đây
// Băm argon2id của ACCOUNT_PASSWORD_PLAIN, sinh bằng ĐÚNG tham số của
// server/src/auth/passwordHasher.ts (argon2id, memoryCost 65536,
// timeCost 3, parallelism 1) và đã verify khớp. Nhúng sẵn chuỗi băm
// để seed không cần thêm phụ thuộc nào trên máy chạy demo.
const ACCOUNT_PASSWORD_HASH = '$argon2id$v=19$m=65536,t=3,p=1$f0OzmyxUB/OFWJ6cT50swA$et86w4qSE+dADfdKhdT0U6tJv5e0BLpFh/zrE7I+Jhc';

// ─── Định danh demo CỐ ĐỊNH (để seed lại không tạo rác) ───
// Id hồ sơ giữ nguyên giá trị cũ (trước đây là hồ sơ khách demo) để
// các hàng bài mẫu/segments không đổi; nay hồ sơ này là hồ sơ LIÊN KẾT
// của tài khoản demo (cột account_id), không còn ý nghĩa "khách".
const PROFILE_ID = 'demoguest00000000demo01'; // profiles.id là TEXT PK
const ARTICLE_ID = '123e4567-e89b-42d3-a456-426614174000'; // UUID cố định
const ARTICLE_TITLE = 'Học tiếng Anh mỗi ngày';
const AUDIO_FILE_NAME = 'full_audio.mp3';

// 5 câu tiếng Anh ngắn, dễ gõ + bản dịch tiếng Việt; mốc thời gian
// liên tiếp phủ 30 giây (khớp bản đã kiểm chứng trong VM).
const SEGMENTS = [
  { text: 'Learning English helps me open new doors in life', translation: 'Học tiếng Anh giúp tôi mở ra những cánh cửa mới trong cuộc sống', start: 0, end: 6 },
  { text: 'I practice listening and speaking English every single morning', translation: 'Tôi luyện nghe và nói tiếng Anh vào mỗi buổi sáng', start: 6, end: 12 },
  { text: 'My teacher always encourages us to read more books', translation: 'Giáo viên của tôi luôn khuyến khích chúng tôi đọc thêm nhiều sách', start: 12, end: 18 },
  { text: 'Technology makes learning easier and much more interesting', translation: 'Công nghệ khiến việc học trở nên dễ dàng và thú vị hơn nhiều', start: 18, end: 24 },
  { text: 'We use computers and phones to study new words', translation: 'Chúng tôi dùng máy tính và điện thoại để học từ mới', start: 24, end: 30 },
];
const TOTAL_SECONDS = SEGMENTS[SEGMENTS.length - 1].end; // 30

const env = process.env;
const cfg = {
  pgHost: env.PG_HOST || 'postgres',
  pgPort: Number(env.PG_PORT || 5432),
  pgDatabase: env.PG_DATABASE || 'articles_practice',
  pgUser: env.PG_USER || 'postgres',
  pgPassword: env.PG_PASSWORD || '',
  minioEndpoint: env.MINIO_ENDPOINT || 'minio',
  minioPort: Number(env.MINIO_PORT || 9000),
  minioUseSSL: env.MINIO_USE_SSL === 'true',
  minioAccessKey: env.MINIO_ACCESS_KEY,
  minioSecretKey: env.MINIO_SECRET_KEY,
  bucket: env.MINIO_BUCKET || 'dictation-app',
};
if (!cfg.minioAccessKey || !cfg.minioSecretKey) {
  console.error('[seed-demo] LỖI: thiếu MINIO_ACCESS_KEY/MINIO_SECRET_KEY trong môi trường container.');
  process.exit(1);
}

const AUDIO_OBJECT_KEY = `${ARTICLE_ID}/${AUDIO_FILE_NAME}`;
// Đúng định dạng uploadFile() trong server/src/pipeline/uploader.ts trả về;
// khi phục vụ frontend, toProxyUrl() tự đổi thành /api/audio/<bucket>/<key>.
const AUDIO_URL = `http://${cfg.minioEndpoint}:${cfg.minioPort}/${cfg.bucket}/${AUDIO_OBJECT_KEY}`;

// Tokenize giống hệt extractWords() trong server/src/db/articles.ts
function extractWords(text) {
  const result = [];
  text.split(/\s+/).forEach((raw, idx) => {
    const word = raw.toLowerCase().replace(/^[^a-z0-9]+|[^a-z0-9]+$/g, '');
    if (word.length > 0 && word.length <= 64) result.push({ word, position: idx });
  });
  return result;
}

async function main() {
  console.log(`[seed-demo] Bucket: ${cfg.bucket} | Object: ${AUDIO_OBJECT_KEY}`);

  // ── 1) Audio demo bằng ffmpeg: sóng sine 440Hz, âm lượng nhỏ ──
  const tmpMp3 = path.join(os.tmpdir(), `articles-demo-${randomUUID()}.mp3`);
  execFileSync(
    'ffmpeg',
    ['-y', '-f', 'lavfi', '-i', `sine=frequency=440:duration=${TOTAL_SECONDS}`,
     '-af', 'volume=0.15', '-codec:a', 'libmp3lame', '-q:a', '5', tmpMp3],
    { stdio: 'pipe' },
  );
  console.log(`[seed-demo] Đã sinh audio demo ${TOTAL_SECONDS}s`);

  const pool = new Pool({
    host: cfg.pgHost, port: cfg.pgPort, database: cfg.pgDatabase,
    user: cfg.pgUser, password: cfg.pgPassword,
  });
  const minio = new MinioClient({
    endPoint: cfg.minioEndpoint, port: cfg.minioPort, useSSL: cfg.minioUseSSL,
    accessKey: cfg.minioAccessKey, secretKey: cfg.minioSecretKey,
  });

  try {
    // ── 2) MinIO: tạo bucket nếu chưa có, upload audio ──
    if (!(await minio.bucketExists(cfg.bucket))) {
      await minio.makeBucket(cfg.bucket, 'us-east-1');
      console.log(`[seed-demo] Đã tạo bucket "${cfg.bucket}"`);
    }
    try { await minio.removeObject(cfg.bucket, AUDIO_OBJECT_KEY); } catch { /* chưa có — bỏ qua */ }
    await minio.fPutObject(cfg.bucket, AUDIO_OBJECT_KEY, tmpMp3, { 'Content-Type': 'audio/mpeg' });
    console.log(`[seed-demo] Đã upload audio: ${AUDIO_URL}`);

    // ── 3) DB: tạo tài khoản demo + hồ sơ liên kết + bài mẫu trong 1 transaction ──
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      // segments / segment_words / article_attempts đều ON DELETE CASCADE theo bài/hồ sơ.
      await client.query('DELETE FROM practice_articles WHERE id = $1', [ARTICLE_ID]);

      // Tài khoản demo — mirror ĐÚNG câu INSERT của luồng đăng ký thật
      // (server/src/routes/auth.route.ts): email đã trim, avatar '👤',
      // id do DEFAULT gen_random_uuid() sinh, token_version DEFAULT 0.
      // Upsert theo email (cột CITEXT có UNIQUE): chạy lại seed chỉ đưa
      // tài khoản về đúng trạng thái demo (băm mật khẩu + tên + avatar +
      // token_version = 0), không tạo tài khoản trùng.
      const accountRes = await client.query(
        `INSERT INTO accounts (email, password_hash, display_name, avatar)
         VALUES ($1, $2, $3, '👤')
         ON CONFLICT (email) DO UPDATE
           SET password_hash = EXCLUDED.password_hash,
               display_name = EXCLUDED.display_name,
               avatar = '👤',
               token_version = 0,
               updated_at = now()
         RETURNING id`,
        [ACCOUNT_EMAIL, ACCOUNT_PASSWORD_HASH, ACCOUNT_NAME],
      );
      const accountId = accountRes.rows[0].id;

      // Hồ sơ liên kết: dọn mọi hồ sơ đang gắn với tài khoản demo (ví dụ
      // hồ sơ do một lần đăng ký tay bằng chính email demo sinh ra với id
      // ngẫu nhiên) và hồ sơ mang id cố định cũ — để câu INSERT dưới đây
      // không đụng unique index idx_profiles_account_id (mỗi tài khoản
      // tối đa 1 hồ sơ) và seed luôn kết thúc ở đúng 1 hồ sơ cố định.
      await client.query('DELETE FROM profiles WHERE account_id = $1 OR id = $2', [accountId, PROFILE_ID]);

      // Mirror câu INSERT hồ sơ của server (auth.route.ts dùng
      // gen_random_uuid()::text cho id; ở đây id cố định để idempotent,
      // các cột còn lại và giá trị khởi tạo giữ nguyên).
      await client.query(
        `INSERT INTO profiles (id, display_name, avatar, rp, wins, best_streak, total_words, account_id)
         VALUES ($1, $2, '👤', 0, 0, 0, 0, $3)`,
        [PROFILE_ID, ACCOUNT_NAME, accountId],
      );

      await client.query(
        `INSERT INTO practice_articles (id, title, audio_url, profile_id) VALUES ($1, $2, $3, $4)`,
        [ARTICLE_ID, ARTICLE_TITLE, AUDIO_URL, PROFILE_ID],
      );

      for (let i = 0; i < SEGMENTS.length; i++) {
        const seg = SEGMENTS[i];
        const segId = `${ARTICLE_ID}_seg_${String(i + 1).padStart(3, '0')}`; // <= VARCHAR(50), khớp pipeline
        await client.query(
          `INSERT INTO segments (id, article_id, start_time, end_time, text, translation, audio_clip_url, sort_order)
           VALUES ($1, $2, $3, $4, $5, $6, NULL, $7)`,
          [segId, ARTICLE_ID, seg.start, seg.end, seg.text, seg.translation, i],
        );
        for (const w of extractWords(seg.text)) {
          await client.query(
            `INSERT INTO segment_words (segment_id, word, position, is_keyword)
             VALUES ($1, $2, $3, false) ON CONFLICT (segment_id, word, position) DO NOTHING`,
            [segId, w.word, w.position],
          );
        }
      }
      await client.query('COMMIT');
      console.log(`[seed-demo] Đã tạo tài khoản demo "${ACCOUNT_EMAIL}" + hồ sơ liên kết + bài "${ARTICLE_TITLE}" với ${SEGMENTS.length} câu.`);
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  } finally {
    await pool.end();
    fs.rmSync(tmpMp3, { force: true });
  }
  console.log('[seed-demo] Xong.');
}

main().catch((err) => {
  console.error('[seed-demo] LỖI:', err);
  process.exit(1);
});
