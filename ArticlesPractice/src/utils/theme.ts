import type { AppTheme } from '../types';

/**
 * THEME NEO (2026-11-16) — tiện ích theme giao diện dùng chung:
 * chuẩn hoá giá trị lạ về 'classic', áp theme xuống thuộc tính
 * `data-theme` trên <html> (nơi tầng token/cấu trúc neo trong
 * index.css bám vào), và đọc theme đã lưu trong app_settings cho
 * script mồi ở index.html + kiểm thử. Nguồn sự thật của lựa chọn
 * vẫn là store useSettings (trường `theme` trong AppSettings).
 */

/** Chuẩn hoá mọi giá trị không phải 'neo' về theme mặc định. */
export function normalizeTheme(value: unknown): AppTheme {
  return value === 'neo' ? 'neo' : 'classic';
}

/**
 * Áp theme xuống documentElement: 'neo' → data-theme="neo";
 * 'classic' → GỠ thuộc tính (vắng mặt = classic, để diện mạo
 * classic không phụ thuộc bất kỳ luật [data-theme] nào).
 */
export function applyTheme(theme: AppTheme): void {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  if (theme === 'neo') {
    root.setAttribute('data-theme', 'neo');
  } else {
    root.removeAttribute('data-theme');
  }
}

/**
 * Đọc theme từ bản app_settings đã lưu (cùng khoá 'app_settings'
 * của useSettings) — phòng thủ đầy đủ: JSON hỏng/khoá lạ/thiếu
 * trường đều về 'classic'.
 */
export function readStoredTheme(): AppTheme {
  try {
    const raw = localStorage.getItem('app_settings');
    if (!raw) return 'classic';
    const parsed = JSON.parse(raw) as { theme?: unknown } | null;
    return normalizeTheme(parsed?.theme);
  } catch {
    return 'classic';
  }
}
