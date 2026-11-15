/**
 * Hồi phục khi tab cũ lệch phiên bản sau mỗi lần deploy: bản mới thay
 * các chunk JS trên server, tab đang mở nạp chunk theo tên cũ sẽ lỗi
 * "Failed to fetch dynamically imported module" và vỡ trang (sự cố
 * thật 14/11/2026 ở trang Từ điển). Xử lý: nhận diện đúng họ lỗi này
 * và tải lại trang ĐÚNG MỘT LẦN — chốt chặn bằng mốc thời gian trong
 * sessionStorage để không lặp vô hạn nếu server thật sự đang lỗi.
 */

const RELOAD_KEY = 'articlespractice:chunk-reload-at';
const RELOAD_GUARD_MS = 15_000;

const CHUNK_ERROR_PATTERN =
  /failed to fetch dynamically imported module|failed to load dynamically imported module|importing a module script failed|error loading dynamically imported module|chunkloaderror/i;

export function isChunkLoadError(error: unknown): boolean {
  const message =
    error instanceof Error
      ? error.message
      : typeof error === 'string'
        ? error
        : '';
  return CHUNK_ERROR_PATTERN.test(message);
}

/**
 * Tải lại trang nếu lần tải lại gần nhất đã quá GUARD_MS. Trả false
 * (không tải lại) khi đang trong cửa sổ chặn hoặc khi sessionStorage
 * không dùng được — khi đó trang lỗi thân thiện hiện nút bấm tay,
 * tránh mọi nguy cơ vòng lặp tải lại.
 */
export function reloadOnceForNewVersion(): boolean {
  try {
    const last = Number(window.sessionStorage.getItem(RELOAD_KEY) ?? 0);
    if (Date.now() - last < RELOAD_GUARD_MS) return false;
    window.sessionStorage.setItem(RELOAD_KEY, String(Date.now()));
  } catch {
    return false;
  }
  window.location.reload();
  return true;
}
