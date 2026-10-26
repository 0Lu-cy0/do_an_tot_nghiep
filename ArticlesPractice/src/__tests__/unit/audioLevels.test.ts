// @vitest-environment jsdom
/**
 * Test hàm thuần của gói âm thanh theo kênh (utils/audioLevels):
 * âm lượng/tốc độ HIỆU DỤNG = TỔNG × KÊNH.
 *
 *  1. Mặc định (tổng 100%/×1, kênh từ 100%/×1, kênh bài viết 80/×1)
 *     cho ra đúng hành vi cũ: bài viết 80/×1, phát âm từ 1/×1, gain 1.
 *  2. Kéo tổng xuống thì mọi kênh xuống theo đúng tỉ lệ.
 *  3. Kẹp biên: tốc độ không vượt 3, âm lượng không âm/không quá thang.
 */
import { describe, it, expect } from 'vitest';
import { DEFAULT_SETTINGS } from '../../hooks/useSettings';
import type { AppSettings } from '../../types';
import {
  effectiveArticleSpeed,
  effectiveArticleVolume,
  effectiveWordSpeed,
  effectiveWordVolume,
  effectsGainScale,
  keyGainScale,
} from '../../utils/audioLevels';

const withSettings = (partial: Partial<AppSettings>): AppSettings => ({
  ...DEFAULT_SETTINGS,
  ...partial,
});

describe('audioLevels — mặc định giữ nguyên hành vi cũ', () => {
  it('âm lượng/tốc độ bài viết = field cũ (80, ×1)', () => {
    expect(effectiveArticleVolume(DEFAULT_SETTINGS)).toBe(80);
    expect(effectiveArticleSpeed(DEFAULT_SETTINGS)).toBe(1);
  });

  it('phát âm từ = 1 (thang 0–1) và ×1', () => {
    expect(effectiveWordVolume(DEFAULT_SETTINGS)).toBe(1);
    expect(effectiveWordSpeed(DEFAULT_SETTINGS)).toBe(1);
  });

  it('gain tiếng phím và hiệu ứng = 1', () => {
    expect(keyGainScale(DEFAULT_SETTINGS)).toBe(1);
    expect(effectsGainScale(DEFAULT_SETTINGS)).toBe(1);
  });
});

describe('audioLevels — tổng × kênh', () => {
  it('tổng 50% → bài viết 40, phát âm từ 0.5, gain phím/hiệu ứng 0.5', () => {
    const s = withSettings({ masterVolume: 50 });
    expect(effectiveArticleVolume(s)).toBe(40);
    expect(effectiveWordVolume(s)).toBe(0.5);
    expect(keyGainScale(s)).toBe(0.5);
    expect(effectsGainScale(s)).toBe(0.5);
  });

  it('kênh riêng: wordVolume 30 + tổng 100 → 0.3; keyVolume 25 → gain 0.25', () => {
    const s = withSettings({ wordVolume: 30, keyVolume: 25 });
    expect(effectiveWordVolume(s)).toBeCloseTo(0.3);
    expect(keyGainScale(s)).toBe(0.25);
  });

  it('tốc độ: tổng ×1.5 × kênh bài viết 1.25 → 1.875; tổng ×0.5 × kênh từ 1 → 0.5', () => {
    expect(effectiveArticleSpeed(withSettings({ masterSpeed: 1.5, defaultPlaybackSpeed: 1.25 }))).toBeCloseTo(1.875);
    expect(effectiveWordSpeed(withSettings({ masterSpeed: 0.5 }))).toBeCloseTo(0.5);
  });
});

describe('audioLevels — kẹp biên', () => {
  it('tốc độ tổng ×2 × kênh 1.5 = 3 (đúng trần), không vượt', () => {
    expect(effectiveArticleSpeed(withSettings({ masterSpeed: 2, defaultPlaybackSpeed: 1.5 }))).toBe(3);
  });

  it('tổng 0 → mọi âm lượng/gain về 0', () => {
    const s = withSettings({ masterVolume: 0 });
    expect(effectiveArticleVolume(s)).toBe(0);
    expect(effectiveWordVolume(s)).toBe(0);
    expect(keyGainScale(s)).toBe(0);
    expect(effectsGainScale(s)).toBe(0);
  });

  it('kênh phát âm từ 0 → câm dù tổng 100', () => {
    expect(effectiveWordVolume(withSettings({ wordVolume: 0 }))).toBe(0);
  });
});
