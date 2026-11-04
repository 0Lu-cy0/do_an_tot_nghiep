// copy-sql.mjs — Sao chép các file dữ liệu tĩnh (migration *.sql, từ điển *.txt)
// từ src sang dist sau khi tsc biên dịch.
// Vì sao cần: tsc chỉ biên dịch file .ts, không copy .sql/.txt. migrate.ts đọc *.sql
// bằng fs.readFileSync cạnh thư mục chứa mã đã biên dịch (dist/db ở production),
// thiếu bước này bản production sẽ crash ENOENT ngay khi chạy migration.
// Tương tự, src/game/words.ts (Word Chain đã gộp vào server chính) đọc
// words.txt/words-common.txt cạnh thư mục chứa mã đã biên dịch (dist/game/data
// ở production) — thiếu bước copy, bot/gợi ý sẽ chạy với bộ từ rỗng.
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

// ─── Copy hệ số cân bằng âm lượng phát âm: src/data/*.json -> dist/data ───
// src/data/audioGains.ts đọc audio-gains.json cạnh mã đã biên dịch
// (dist/data ở production) giống hệt cách words.ts đọc cạnh dist/game.
// File gains là TUỲ CHỌN (pipeline đo LUFS sinh ra sau, có thể chưa có
// ở thời điểm build) — thiếu thì bỏ qua êm, server tự chạy với map rỗng.
const gainsSrcDir = path.join(serverRoot, 'src', 'data');
const gainsDestDir = path.join(serverRoot, 'dist', 'data');

if (existsSync(gainsSrcDir)) {
  let gainsCopied = 0;
  for (const entry of readdirSync(gainsSrcDir)) {
    const from = path.join(gainsSrcDir, entry);
    if (entry.endsWith('.json') && statSync(from).isFile()) {
      if (!existsSync(gainsDestDir)) {
        mkdirSync(gainsDestDir, { recursive: true });
      }
      copyFileSync(from, path.join(gainsDestDir, entry));
      gainsCopied += 1;
    }
  }
  console.log(`[copy-sql] Đã copy ${gainsCopied} file dữ liệu gains -> ${path.relative(serverRoot, gainsDestDir)}/`);
}

// ─── Copy dữ liệu từ điển Word Chain: src/game/data/*.txt -> dist/game/data ───
const gameSrcDir = path.join(serverRoot, 'src', 'game', 'data');
const gameDestDir = path.join(serverRoot, 'dist', 'game', 'data');

if (existsSync(gameSrcDir)) {
  if (!existsSync(gameDestDir)) {
    mkdirSync(gameDestDir, { recursive: true });
  }
  let gameCopied = 0;
  for (const entry of readdirSync(gameSrcDir)) {
    const from = path.join(gameSrcDir, entry);
    // .json: cefr-allowlist.json — allowlist cấp CEFR của game theo cấp (Pha 0),
    // gradedPool.ts đọc cạnh mã biên dịch giống words.txt.
    if ((entry.endsWith('.txt') || entry.endsWith('.json')) && statSync(from).isFile()) {
      copyFileSync(from, path.join(gameDestDir, entry));
      gameCopied += 1;
    }
  }
  console.log(`[copy-sql] Đã copy ${gameCopied} file dữ liệu game -> ${path.relative(serverRoot, gameDestDir)}/`);
}
