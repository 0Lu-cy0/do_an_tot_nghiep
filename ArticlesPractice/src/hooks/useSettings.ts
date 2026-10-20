import { useCallback, useState } from 'react';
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
};

export function useSettings() {
  const [settings, setSettings] = useState<AppSettings>(() => {
    try {
      const saved = localStorage.getItem(SETTINGS_KEY);
      if (saved) {
        return { ...DEFAULT_SETTINGS, ...JSON.parse(saved) };
      }
    } catch {
      // Ignore invalid persisted settings and fall back to defaults.
    }
    return DEFAULT_SETTINGS;
  });

  const updateSettings = useCallback((partial: Partial<AppSettings>) => {
    setSettings((prev) => {
      const next = { ...prev, ...partial };
      localStorage.setItem(SETTINGS_KEY, JSON.stringify(next));
      return next;
    });
  }, []);

  const resetSettings = useCallback(() => {
    localStorage.removeItem(SETTINGS_KEY);
    setSettings(DEFAULT_SETTINGS);
  }, []);

  return { settings, updateSettings, resetSettings };
}
