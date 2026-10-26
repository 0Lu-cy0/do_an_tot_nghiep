import { useSettingsStore } from '../hooks/useSettings';
import { effectiveWordSpeed, effectiveWordVolume } from './audioLevels';

/**
 * Áp kênh PHÁT ÂM TỪ (tổng × kênh từ) lên một phần tử audio sắp phát
 * audio_url của từ: popup tra từ, trang Từ điển, các stage Học từ đều
 * tạo `new Audio(audioUrl)` trần — gọi hàm này ngay trước play() để
 * âm lượng/tốc độ đi qua đúng kênh. Đọc settings tươi từ store nên
 * đổi cài đặt là có hiệu lực ở lần phát kế tiếp, không cần prop.
 */
export function tuneWordAudio(audio: HTMLAudioElement): void {
  const settings = useSettingsStore.getState().settings;
  audio.volume = effectiveWordVolume(settings);
  audio.playbackRate = effectiveWordSpeed(settings);
}
