import { useSettingsStore } from '../hooks/useSettings';
import { effectiveWordSpeed, effectiveWordVolume } from './audioLevels';

/**
 * Áp kênh PHÁT ÂM TỪ (tổng × kênh từ) lên một phần tử audio sắp phát
 * audio_url của từ: popup tra từ, trang Từ điển, các stage Học từ đều
 * tạo `new Audio(audioUrl)` trần — gọi hàm này ngay trước play() để
 * âm lượng/tốc độ đi qua đúng kênh. Đọc settings tươi từ store nên
 * đổi cài đặt là có hiệu lực ở lần phát kế tiếp, không cần prop.
 *
 * `gain` là hệ số cân bằng loudness của CHÍNH file ghi âm đó (server
 * đo LUFS từng URL Wikimedia và trả kèm payload — audioGain/audio_gain):
 * chỉ HẠ các bản thu quá to xuống mặt bằng chung, không có chuyện
 * khuếch đại. Kẹp phòng thủ [0.1, 1] + NaN/không hợp lệ -> 1 để một
 * hệ số lỗi từ dữ liệu KHÔNG bao giờ tắt tiếng hay làm vỡ tiếng một
 * từ — thiếu hệ số (payload cũ) thì hành vi y hệt trước đợt này.
 */
export function tuneWordAudio(audio: HTMLAudioElement, gain: number = 1): void {
  const settings = useSettingsStore.getState().settings;
  const safeGain =
    typeof gain === 'number' && Number.isFinite(gain)
      ? Math.min(1, Math.max(0.1, gain))
      : 1;
  audio.volume = Math.min(1, Math.max(0, effectiveWordVolume(settings) * safeGain));
  audio.playbackRate = effectiveWordSpeed(settings);
}
