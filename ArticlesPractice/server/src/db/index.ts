import { Pool } from 'pg';

export const pool = new Pool({
  host: process.env.PG_HOST || 'localhost',
  port: Number(process.env.PG_PORT) || 5432,
  database: process.env.PG_DATABASE || 'articles_practice',
  user: process.env.PG_USER || 'postgres',
  password: process.env.PG_PASSWORD || '',
  // Chỉ bật TLS khi PG_SSL='true' (vd Neon bắt buộc SSL). Không đặt hoặc khác
  // 'true' → undefined, giữ nguyên hành vi mặc định của driver như trước.
  ssl: process.env.PG_SSL === 'true' ? { rejectUnauthorized: false } : undefined,
  // Chặn truy vấn treo vô hạn: PostgreSQL tự huỷ statement chạy quá 10 giây.
  statement_timeout: 10_000,
});
