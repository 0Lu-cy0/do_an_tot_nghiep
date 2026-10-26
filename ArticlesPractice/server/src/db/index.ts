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
  // Tinh chỉnh pool (đợt tối ưu hiệu năng 2026-10-26, PERF-AUDIT mục 1.5):
  // trước đây không đặt các giá trị này nên node-postgres dùng mặc định —
  // đặc biệt idleTimeoutMillis mặc định chỉ 10 giây khiến kết nối bị đóng
  // ngay giữa các cú bấm thưa của người dùng, và request kế tiếp phải trả
  // lại toàn bộ chi phí mở kết nối TCP+TLS tới Neon. Nay chốt tường minh:
  max: 10, // bằng mặc định cũ, chốt chủ đích để hành vi không trôi theo thư viện
  idleTimeoutMillis: 60_000, // giữ kết nối ấm 60 giây thay vì 10 giây
  connectionTimeoutMillis: 10_000, // bỏ cuộc sớm khi không lấy được kết nối, khớp statement_timeout
  keepAlive: true, // giữ socket sống ở tầng TCP, giảm kết nối chết âm thầm
});
