/**
 * Hệ số cân bằng âm lượng phát âm từ (đợt cân bằng loudness 2026-11-04).
 *
 * File dữ liệu `audio-gains.json` (đặt cạnh module này ở src/data, do
 * pipeline đo LUFS sinh ra) ánh xạ: audio_url (Wikimedia) -> hệ số gain
 * thuộc (0, 1]. Hệ số CHỈ HẠ các bản thu quá to xuống mặt bằng chung
 * (attenuation-only): từ không có trong map phát ở mức 1 như cũ, nên
 * thiếu file dữ liệu KHÔNG làm thay đổi hành vi nào — tính năng tự
 * "tắt" êm khi file chưa được nạp.
 *
 * Cơ chế mang file tới bản chạy giống hệt words.txt của Word Chain
 * (src/game/words.ts): resolve theo __dirname kèm đường dẫn phòng hờ,
 * và scripts/copy-sql.mjs chép src/data/*.json sang dist/data trong
 * bước build (tsc không tự copy file .json ngoài mã nguồn).
 */

import { readFileSync, existsSync } from 'fs';
import { join } from 'path';

const FILE_NAME = 'audio-gains.json';

/**
 * Tìm đường dẫn file gains:
 * - Dev (ts-node): mã chạy từ src/data nên file nằm ngay cạnh.
 * - Production (tsc): mã đã biên dịch nằm ở dist/data; copy-sql.mjs
 *   chép audio-gains.json sang dist/data trong bước build.
 * - Phòng hờ: các đường dẫn tương đối phổ biến như words.ts/migrate.ts.
 * File là TUỲ CHỌN (chưa đo xong thì chưa có): không thấy ở đâu thì
 * trả về ứng viên đầu tiên — bước đọc sẽ rơi về map rỗng, không lỗi.
 */
function resolveGainsPath(): string {
  const candidates = [
    join(__dirname, FILE_NAME),
    join(__dirname, '..', '..', 'src', 'data', FILE_NAME),
    join(process.cwd(), 'src', 'data', FILE_NAME),
    join(process.cwd(), 'server', 'src', 'data', FILE_NAME),
  ];
  for (const p of candidates) {
    if (existsSync(p)) return p;
  }
  return candidates[0];
}

/**
 * Parse nội dung JSON của file gains thành Map đã LỌC SẠCH: chỉ giữ
 * các mục có giá trị là số hữu hạn thuộc (0, 1]. Giá trị bẩn (0, âm,
 * lớn hơn 1, chuỗi, null...) bị BỎ QUA như không có — một dòng dữ liệu
 * hỏng không được phép tắt tiếng hay khuếch đại bất kỳ từ nào.
 * JSON hỏng toàn cục -> map rỗng.
 */
export function parseAudioGains(text: string): Map<string, number> {
  const map = new Map<string, number>();
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return map;
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return map;
  for (const [url, value] of Object.entries(raw as Record<string, unknown>)) {
    if (typeof value === 'number' && Number.isFinite(value) && value > 0 && value <= 1) {
      map.set(url, value);
    }
  }
  return map;
}

/** Đọc + parse một file gains theo đường dẫn chỉ định (thiếu/hỏng -> map rỗng). */
export function loadAudioGainsFile(filePath: string): Map<string, number> {
  try {
    if (!existsSync(filePath)) return new Map();
    return parseAudioGains(readFileSync(filePath, 'utf8'));
  } catch {
    return new Map();
  }
}

// ─── Singleton lười: nạp ở lần tra đầu tiên, đúng một lần ─────

let cachedMap: Map<string, number> | null = null;
let pathOverride: string | null = null;

export function getAudioGainMap(): Map<string, number> {
  if (!cachedMap) {
    cachedMap = loadAudioGainsFile(pathOverride ?? resolveGainsPath());
    console.log(`[audio-gains] loaded ${cachedMap.size} entries`);
  }
  return cachedMap;
}

/**
 * Hệ số cân bằng của một URL phát âm từ: có trong map thì trả hệ số
 * đã đo, không có (hoặc URL trống) -> 1 (phát nguyên mức như trước).
 */
export function audioGainFor(url: string | null | undefined): number {
  if (!url) return 1;
  return getAudioGainMap().get(url) ?? 1;
}

/**
 * Đường may cho test (theo tiền lệ resetDictionaryCaches): ghi đè
 * đường dẫn file gains và xoá cache để lần tra sau nạp lại từ file
 * tạm; truyền null để trở về đường dẫn mặc định.
 */
export function setAudioGainsPathForTests(filePath: string | null): void {
  pathOverride = filePath;
  cachedMap = null;
}
