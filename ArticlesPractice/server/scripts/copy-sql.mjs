// copy-sql.mjs — Sao chép các file migration *.sql từ src/db sang dist/db sau khi tsc biên dịch.
// Vì sao cần: tsc chỉ biên dịch file .ts, không copy .sql. migrate.ts đọc *.sql
// bằng fs.readFileSync cạnh thư mục chứa mã đã biên dịch (dist/db ở production),
// thiếu bước này bản production sẽ crash ENOENT ngay khi chạy migration.
// Chỉ dùng node:fs / node:path — không thêm dependency nào.
import { existsSync, mkdirSync, readdirSync, copyFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const serverRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const srcDir = path.join(serverRoot, 'src', 'db');
const destDir = path.join(serverRoot, 'dist', 'db');

if (!existsSync(srcDir)) {
  console.error(`[copy-sql] Không tìm thấy thư mục nguồn: ${srcDir}`);
  process.exit(1);
}

if (!existsSync(destDir)) {
  mkdirSync(destDir, { recursive: true });
}

let copied = 0;
for (const entry of readdirSync(srcDir)) {
  const from = path.join(srcDir, entry);
  if (entry.endsWith('.sql') && statSync(from).isFile()) {
    copyFileSync(from, path.join(destDir, entry));
    copied += 1;
  }
}

console.log(`[copy-sql] Đã copy ${copied} file .sql -> ${path.relative(serverRoot, destDir)}/`);
