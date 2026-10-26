// @vitest-environment jsdom
/**
 * Test tầng cài đặt của gói âm thanh theo kênh (AppSettings mới):
 *
 *  1. Mặc định các field mới giữ nguyên hành vi cũ (tổng 100%/×1,
 *     kênh 100%/×1, skin 'mechanical' = tiếng click cũ, hiệu ứng bật).
 *  2. Settings đã lưu từ TRƯỚC gói này (JSON thiếu các khóa mới) nạp
 *     lại vẫn đúng: giá trị cũ giữ nguyên, field mới lấy mặc định.
 *  3. Đổi qua store thì persist xuống localStorage.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act } from 'react';
import { useSettingsStore, DEFAULT_SETTINGS } from '../../hooks/useSettings';

beforeEach(() => {
  localStorage.clear();
  useSettingsStore.getState().resetSettings();
  localStorage.clear();
});

describe('gói âm thanh — mặc định field mới', () => {
  it('tổng/kênh/skin/hiệu ứng đúng mặc định đã chốt', () => {
    expect(DEFAULT_SETTINGS.masterVolume).toBe(100);
    expect(DEFAULT_SETTINGS.masterSpeed).toBe(1);
    expect(DEFAULT_SETTINGS.wordVolume).toBe(100);
    expect(DEFAULT_SETTINGS.wordSpeed).toBe(1);
    expect(DEFAULT_SETTINGS.keyVolume).toBe(100);
    expect(DEFAULT_SETTINGS.keySoundSkin).toBe('mechanical');
    expect(DEFAULT_SETTINGS.effectsEnabled).toBe(true);
    expect(DEFAULT_SETTINGS.effectsVolume).toBe(100);
  });
});

describe('gói âm thanh — tương thích settings cũ', () => {
  it('JSON cũ thiếu khóa âm thanh mới → nạp ra mặc định, giá trị cũ giữ nguyên', async () => {
    localStorage.setItem(
      'app_settings',
      JSON.stringify({ defaultVolume: 55, keyboardSoundEnabled: false }),
    );
    vi.resetModules();
    const fresh = await import('../../hooks/useSettings');
    const s = fresh.useSettingsStore.getState().settings;
    expect(s.defaultVolume).toBe(55);
    expect(s.keyboardSoundEnabled).toBe(false);
    expect(s.masterVolume).toBe(100);
    expect(s.masterSpeed).toBe(1);
    expect(s.wordVolume).toBe(100);
    expect(s.keySoundSkin).toBe('mechanical');
    expect(s.effectsEnabled).toBe(true);
  });
});

describe('gói âm thanh — lưu/nạp qua store', () => {
  it('đổi skin + tổng qua store → persist localStorage', () => {
    act(() => {
      useSettingsStore.getState().updateSettings({
        keySoundSkin: 'deep',
        masterVolume: 40,
        wordSpeed: 1.5,
      });
    });
    const s = useSettingsStore.getState().settings;
    expect(s.keySoundSkin).toBe('deep');
    expect(s.masterVolume).toBe(40);
    expect(s.wordSpeed).toBe(1.5);

    const persisted = JSON.parse(localStorage.getItem('app_settings')!);
    expect(persisted.keySoundSkin).toBe('deep');
    expect(persisted.masterVolume).toBe(40);
    expect(persisted.wordSpeed).toBe(1.5);
  });
});
