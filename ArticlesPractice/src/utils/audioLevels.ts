import type { AppSettings } from '../types';

/**
 * Gói âm thanh theo kênh (2026-10-26): tính âm lượng/tốc độ HIỆU DỤNG
 * = TỔNG × KÊNH. Hàm THUẦN, chỉ phụ thuộc vào AppSettings truyền vào —
 * test trực tiếp không cần store/DOM.
 *
 * Các kênh:
 * - Bài viết: kênh = defaultVolume (0–100) + defaultPlaybackSpeed
 *   (0.75|1|1.25|1.5) — field cũ giữ nguyên tên/ngữ nghĩa.
 * - Phát âm từ: kênh = wordVolume (0–100) + wordSpeed (số tự do).
 * - Tiếng phím / Hiệu ứng: chỉ có hệ số gain (0–1) nhân với gain gốc
 *   của từng âm tổng hợp.
 */

const clamp = (value: number, min: number, max: number) =>
  Math.min(max, Math.max(min, value));

const SPEED_MIN = 0.25;
const SPEED_MAX = 3;

/** Âm lượng hiệu dụng của audio bài viết, thang 0–100 (cho useAudio). */
export function effectiveArticleVolume(settings: AppSettings): number {
  return clamp(Math.round((settings.masterVolume * settings.defaultVolume) / 100), 0, 100);
}

/** Tốc độ hiệu dụng của audio bài viết (cho playbackRate). */
export function effectiveArticleSpeed(settings: AppSettings): number {
  return clamp(settings.masterSpeed * settings.defaultPlaybackSpeed, SPEED_MIN, SPEED_MAX);
}

/** Âm lượng hiệu dụng của phát âm từ, thang 0–1 (cho HTMLAudioElement.volume). */
export function effectiveWordVolume(settings: AppSettings): number {
  return clamp((settings.masterVolume * settings.wordVolume) / 10000, 0, 1);
}

/** Tốc độ hiệu dụng của phát âm từ (cho playbackRate). */
export function effectiveWordSpeed(settings: AppSettings): number {
  return clamp(settings.masterSpeed * settings.wordSpeed, SPEED_MIN, SPEED_MAX);
}

/** Hệ số gain 0–1 cho tiếng gõ phím tổng hợp (nhân với gain gốc của buffer). */
export function keyGainScale(settings: AppSettings): number {
  return clamp((settings.masterVolume / 100) * (settings.keyVolume / 100), 0, 1);
}

/** Hệ số gain 0–1 cho âm hiệu ứng (beep lỗi, chuông hoàn thành). */
export function effectsGainScale(settings: AppSettings): number {
  return clamp((settings.masterVolume / 100) * (settings.effectsVolume / 100), 0, 1);
}
