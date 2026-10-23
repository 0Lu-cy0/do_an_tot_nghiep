import { create } from 'zustand';
import type { AppSettings } from '../types';

const SETTINGS_KEY = 'app_settings';

export const DEFAULT_SETTINGS: AppSettings = {
  defaultPlaybackSpeed: 1,
  defaultVolume: 80,
  autoPlayOnSegmentChange: true,
  defaultMode: 'follow',
  showTranslationDefault: true,
  keyboardSoundEnabled: true,
  allowHoverTipDefault: false,
  fontSize: 'md',
  audioModeDefault: 'continuous',
  // PM-01: mặc định TẮT — giữ nguyên hành vi auto-skip dấu câu hiện hành.
  punctuationMode: false,
};

function loadInitialSettings(): AppSettings {
  try {
    const saved = localStorage.getItem(SETTINGS_KEY);
    if (saved) {
      return { ...DEFAULT_SETTINGS, ...JSON.parse(saved) };
    }
  } catch {
    // Ignore invalid persisted settings and fall back to defaults.
  }
  return DEFAULT_SETTINGS;
}

function persistSettings(settings: AppSettings) {
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
  } catch {
    // FE-16: localStorage may be disabled/full — never throw into render.
  }
}

interface SettingsStore {
  settings: AppSettings;
  updateSettings: (partial: Partial<AppSettings>) => void;
  resetSettings: () => void;
}

/**
 * FE-16: settings now live in ONE shared zustand store instead of a separate
 * useState per component instance, so a change made on the Settings page is
 * immediately visible to every other mounted consumer (Practice page,
 * Settings panel, keyboard-sound hook, ...).
 */
export const useSettingsStore = create<SettingsStore>((set) => ({
  settings: loadInitialSettings(),

  updateSettings: (partial) => {
    set((prev) => {
      // BUGFIX (vòng lặp render vô hạn ở trang Luyện tập): trước đây hàm này
      // LUÔN tạo object settings mới và gọi set() kể cả khi giá trị không đổi,
      // khiến effect đồng bộ của useKeyboardSound (vốn chạy lại mỗi render vì
      // object trả về không được memo) ghi lại cùng một giá trị → store đổi →
      // render lại → effect chạy lại... ("Maximum update depth exceeded",
      // trang luyện tập treo hoàn toàn). Bỏ qua khi không có gì thay đổi để
      // việc ghi-trùng-giá-trị là no-op đúng nghĩa.
      const changed = (Object.keys(partial) as (keyof AppSettings)[]).some(
        (k) => prev.settings[k] !== partial[k],
      );
      if (!changed) return prev;
      const next = { ...prev.settings, ...partial };
      persistSettings(next);
      return { settings: next };
    });
  },

  resetSettings: () => {
    try {
      localStorage.removeItem(SETTINGS_KEY);
    } catch {
      // ignore
    }
    set({ settings: DEFAULT_SETTINGS });
  },
}));

/**
 * Backwards-compatible hook API: { settings, updateSettings, resetSettings }.
 */
export function useSettings() {
  const settings = useSettingsStore((s) => s.settings);
  const updateSettings = useSettingsStore((s) => s.updateSettings);
  const resetSettings = useSettingsStore((s) => s.resetSettings);

  return { settings, updateSettings, resetSettings };
}
