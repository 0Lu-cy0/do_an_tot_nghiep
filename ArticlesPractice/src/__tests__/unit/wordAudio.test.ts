// @vitest-environment jsdom
/**
 * tuneWordAudio (utils/wordAudio) — kênh phát âm từ × hệ số cân bằng
 * loudness của từng file ghi âm (đợt cân bằng 2026-11-04):
 *
 *  1. Không truyền gain -> hành vi y hệt trước đợt này (chỉ kênh từ).
 *  2. Gain hợp lệ nhân vào âm lượng hiệu dụng.
 *  3. Gain bị kẹp phòng thủ [0.1, 1]: 0/âm không tắt tiếng, > 1 không
 *     khuếch đại; NaN/không hợp lệ -> coi như 1.
 *  4. Tốc độ phát không đổi bởi gain.
 */
import { describe, it, expect, beforeEach } from 'vitest';
import { DEFAULT_SETTINGS, useSettingsStore } from '../../hooks/useSettings';
import { tuneWordAudio } from '../../utils/wordAudio';

function makeAudio(): HTMLAudioElement {
  return document.createElement('audio');
}

beforeEach(() => {
  useSettingsStore.setState({ settings: { ...DEFAULT_SETTINGS } });
});

describe('tuneWordAudio — hệ số cân bằng loudness', () => {
  it('mặc định (không gain, settings mặc định) -> volume 1, rate 1 như cũ', () => {
    const audio = makeAudio();
    tuneWordAudio(audio);
    expect(audio.volume).toBe(1);
    expect(audio.playbackRate).toBe(1);
  });

  it('gain 0.42 -> volume = kênh từ × 0.42', () => {
    const audio = makeAudio();
    tuneWordAudio(audio, 0.42);
    expect(audio.volume).toBeCloseTo(0.42);
  });

  it('nhân đúng với kênh từ đã hạ: wordVolume 50 (hiệu dụng 0.5) × gain 0.5 -> 0.25', () => {
    useSettingsStore.setState({
      settings: { ...DEFAULT_SETTINGS, wordVolume: 50 },
    });
    const audio = makeAudio();
    tuneWordAudio(audio, 0.5);
    expect(audio.volume).toBeCloseTo(0.25);
  });

  it('gain 0 hoặc âm -> kẹp lên sàn 0.1, không bao giờ tắt tiếng', () => {
    const a1 = makeAudio();
    tuneWordAudio(a1, 0);
    expect(a1.volume).toBeCloseTo(0.1);
    const a2 = makeAudio();
    tuneWordAudio(a2, -3);
    expect(a2.volume).toBeCloseTo(0.1);
  });

  it('gain > 1 -> kẹp về 1 (không khuếch đại); NaN -> coi như 1', () => {
    const a1 = makeAudio();
    tuneWordAudio(a1, 2.5);
    expect(a1.volume).toBe(1);
    const a2 = makeAudio();
    tuneWordAudio(a2, Number.NaN);
    expect(a2.volume).toBe(1);
  });

  it('gain không đổi tốc độ phát theo kênh', () => {
    useSettingsStore.setState({
      settings: { ...DEFAULT_SETTINGS, wordSpeed: 1.5 },
    });
    const audio = makeAudio();
    tuneWordAudio(audio, 0.3);
    expect(audio.playbackRate).toBeCloseTo(1.5);
    expect(audio.volume).toBeCloseTo(0.3);
  });
});
