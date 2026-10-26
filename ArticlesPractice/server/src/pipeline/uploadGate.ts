// ─── Cổng kiểm tra file tải lên (A1 + A2, 2026-10-26) ────────────────
//
// A1 — Thống nhất định dạng FE↔BE: trước đây FE hứa nhận .mkv (theo
// đuôi file) nhưng allowlist MIME của multer thiếu video/x-matroska
// nên file .mkv CHẮC CHẮN bị từ chối; các định dạng ghi âm phổ biến
// (audio/webm của MediaRecorder Chrome, audio/opus, audio/flac) cũng
// bị chặn oan dù ffmpeg giải mã được. Nguyên tắc chốt: ffmpeg giải mã
// được gì thì nhận nấy — cửa MIME chỉ còn vai trò chặn sớm file rõ
// ràng không phải media, lớp bảo vệ nội dung thật nằm ở cổng A2.
//
// A2 — Cổng ffprobe ngay sau khi nhận file, TRƯỚC khi tạo job: file
// hỏng/không có tiếng bị chặn sớm bằng lỗi rõ ràng thay vì chết sâu
// trong pipeline bằng thông điệp chung; file dài quá trần bị chặn
// trước khi đốt quota Whisper/LLM (bản phân tích upload 2026-10-26:
// trần 500 MB tính theo byte không ngăn được video vài giờ).

import type { MediaProbeInfo } from './audioExtractor';

/**
 * Danh sách MIME được nhận ở POST /api/practice/upload — NGUỒN SỰ
 * THẬT phía server. PHẢI sửa đồng bộ với ACCEPTED_EXTENSIONS (theo
 * đuôi file) trong FE src/pages/CreatePage.tsx: cặp đuôi ↔ MIME gồm
 * mp3↔audio/mpeg, wav↔audio/wav, m4a↔audio/mp4+audio/x-m4a,
 * aac↔audio/aac, ogg↔audio/ogg, opus↔audio/opus(+audio/ogg),
 * flac↔audio/flac+audio/x-flac, mp4↔video/mp4, mov↔video/quicktime,
 * mkv↔video/x-matroska, webm↔video/webm+audio/webm.
 */
export const ALLOWED_UPLOAD_MIME_TYPES: readonly string[] = [
  'video/mp4',
  'video/webm',
  'video/quicktime',
  'video/x-matroska',
  'audio/mpeg',
  'audio/wav',
  'audio/ogg',
  'audio/mp4',
  'audio/x-m4a',
  'audio/aac',
  'audio/webm',
  'audio/opus',
  'audio/flac',
  'audio/x-flac',
];

/** Nhãn định dạng thân thiện dùng trong thông điệp lỗi (khớp danh sách đuôi FE hiển thị). */
export const SUPPORTED_FORMATS_LABEL = 'MP3, WAV, M4A, AAC, OGG, OPUS, FLAC, MP4, MOV, MKV, WEBM';

/**
 * Chuẩn hoá MIME trước khi so khớp: bỏ tham số (vd ";codecs=opus"
 * của bản ghi MediaRecorder), trim, lowercase. Lưu ý: busboy của
 * multer hiện tại vốn đã chỉ giữ type/subtype khi parse Content-Type
 * của part — bước chuẩn hoá này là lưới phòng thủ để hàm so khớp
 * đúng với MỌI nguồn mimetype thô, không phụ thuộc parser.
 */
export function normalizeMimeType(rawMime: string): string {
  return (rawMime ?? '').split(';')[0].trim().toLowerCase();
}

/** MIME của file tải lên có nằm trong allowlist không (so khớp sau chuẩn hoá). */
export function isAllowedUploadMime(rawMime: string): boolean {
  return ALLOWED_UPLOAD_MIME_TYPES.includes(normalizeMimeType(rawMime));
}

const DEFAULT_MAX_DURATION_SEC = 5400; // 90 phút
const MIN_MAX_DURATION_SEC = 60;
const MAX_MAX_DURATION_SEC = 86400; // 24 giờ — trần kẹp chống gõ thừa số 0 trong env

/**
 * Trần thời lượng (giây) cho MỘT file tải lên.
 * Env UPLOAD_MAX_DURATION_SEC: mặc định 5400 (90 phút); giá trị
 * không hợp lệ (không phải số, < 60) rơi về mặc định; kẹp trần trên
 * 86400. Cùng phong cách đọc/kẹp với pipelineMaxConcurrent().
 */
export function uploadMaxDurationSec(): number {
  const raw = Number(process.env.UPLOAD_MAX_DURATION_SEC);
  if (!Number.isFinite(raw) || raw < MIN_MAX_DURATION_SEC) return DEFAULT_MAX_DURATION_SEC;
  return Math.min(Math.floor(raw), MAX_MAX_DURATION_SEC);
}

export type MediaGateDecision =
  | { accepted: true; durationSeconds: number }
  | { accepted: false; code: string; message: string };

/**
 * Quyết định của cổng A2 từ kết quả probe — hàm thuần để unit test.
 * `probe` là kết quả probeMediaInfo(): null nghĩa là ffprobe lỗi
 * (file không đọc được). Chỉ thời lượng VƯỢT trần mới bị chặn;
 * thời lượng đúng bằng trần vẫn cho qua.
 */
export function evaluateMediaGate(
  probe: MediaProbeInfo | null,
  maxDurationSec: number,
): MediaGateDecision {
  if (!probe) {
    return {
      accepted: false,
      code: 'INVALID_MEDIA_FILE',
      message: 'File không đọc được hoặc đã hỏng — vui lòng chọn file khác.',
    };
  }
  if (!probe.hasAudioStream) {
    return {
      accepted: false,
      code: 'NO_AUDIO_STREAM',
      message: 'File không có âm thanh — vui lòng chọn file có tiếng khác.',
    };
  }
  const duration = probe.durationSeconds;
  if (duration === null || !Number.isFinite(duration) || duration <= 0) {
    // Có track audio nhưng ffprobe không cho ra thời lượng → không
    // xác minh được trần, không cho qua. Mọi container trong danh
    // sách nhận đều có thời lượng đọc được nên ca này ≈ file hỏng.
    return {
      accepted: false,
      code: 'INVALID_MEDIA_FILE',
      message: 'File không đọc được hoặc đã hỏng — vui lòng chọn file khác.',
    };
  }
  if (duration > maxDurationSec) {
    const fileMinutes = Math.max(1, Math.round(duration / 60));
    const maxMinutes = Math.floor(maxDurationSec / 60);
    return {
      accepted: false,
      code: 'MEDIA_TOO_LONG',
      message:
        `File dài khoảng ${fileMinutes} phút, vượt quá giới hạn ${maxMinutes} phút cho mỗi bài. ` +
        'Vui lòng chọn file ngắn hơn hoặc cắt bớt file trước khi tải lên.',
    };
  }
  return { accepted: true, durationSeconds: duration };
}
