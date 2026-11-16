import { create } from 'zustand';
import type { AppSettings, TypingDisplaySettings } from '../types';
import { DEFAULT_SHORTCUTS, normalizeShortcuts } from '../utils/shortcuts';
import { applyTheme, normalizeTheme } from '../utils/theme';
import { useNavPositionStore } from './useNavPosition';
import { clearSidebarCollapsePreference } from './useSidebarPreference';

const SETTINGS_KEY = 'app_settings';

/**
 * TYPING-DISPLAY: mặc định của bộ tuỳ chỉnh hiển thị luyện gõ — khớp
 * đúng diện mạo live tại thời điểm ra mắt tính năng (Georgia, trắng,
 * chưa gõ mờ 50%, từ đang gõ medium, câu đã gõ mờ 30%) để người dùng
 * hiện hữu không thấy gì thay đổi cho tới khi tự chỉnh.
 */
export const DEFAULT_TYPING_DISPLAY: TypingDisplaySettings = {
  font: 'georgia',
  baseColor: 'white',
  pendingOpacity: 50,
  activeWeight: 'medium',
  completedOpacity: 30,
  completedWeight: 'normal',
};

export const DEFAULT_SETTINGS: AppSettings = {
  // THEME NEO (2026-11-16): mặc định 'classic' — theme hướng C hiện hành.
  theme: 'classic',
  defaultPlaybackSpeed: 1,
  defaultVolume: 80,
  autoPlayOnSegmentChange: true,
  defaultMode: 'follow',
  showTranslationDefault: true,
  keyboardSoundEnabled: true,
  allowHoverTipDefault: false,
  fontSize: 'md',
  typingDisplay: { ...DEFAULT_TYPING_DISPLAY },
  audioModeDefault: 'continuous',
  // PM-01: mặc định TẮT — giữ nguyên hành vi auto-skip dấu câu hiện hành.
  punctuationMode: false,
  // Gói âm thanh theo kênh: tổng 100%/×1, các kênh 100%/×1 → hiệu dụng
  // bằng đúng giá trị cũ (bài viết 80/×defaultPlaybackSpeed, phát âm từ
  // 1/1, tiếng phím giữ nguyên gain gốc). Skin mặc định 'mechanical'
  // chính là hồ sơ click tổng hợp cũ.
  masterVolume: 100,
  masterSpeed: 1,
  wordVolume: 100,
  wordSpeed: 1,
  keyVolume: 100,
  keySoundSkin: 'mechanical',
  effectsEnabled: true,
  effectsVolume: 100,
  // Phím tắt tự sửa: mặc định là bộ phím cố định cũ của trang luyện
  // (Tab/Esc), phần còn lại chưa gán — xem utils/shortcuts.ts.
  shortcuts: { ...DEFAULT_SHORTCUTS },
};

function loadInitialSettings(): AppSettings {
  try {
    const saved = localStorage.getItem(SETTINGS_KEY);
    if (saved) {
      const parsed = JSON.parse(saved) as Partial<AppSettings>;
      const merged: AppSettings = { ...DEFAULT_SETTINGS, ...parsed };
      // THEME NEO (2026-11-16): giá trị lạ trong localStorage (bản
      // lưu cũ/bị sửa tay) KHÔNG được lọt vào store — chỉ 'neo' là
      // neo, còn lại về 'classic'.
      merged.theme = normalizeTheme(parsed.theme);
      // shortcuts là object lồng nhau: merge nông ở trên sẽ lấy
      // nguyên cục đã lưu (kể cả khi thiếu hành động/rác) → luôn
      // qua normalizeShortcuts để bảng gán đầy đủ + hợp lệ.
      merged.shortcuts = normalizeShortcuts(parsed.shortcuts);
      // typingDisplay cũng là object lồng: bản đã lưu từ trước khi
      // có bộ tuỳ chỉnh này (hoặc thiếu từng khoá) phải được lấp đủ
      // mặc định, không lấy nguyên cục thiếu.
      merged.typingDisplay = {
        ...DEFAULT_TYPING_DISPLAY,
        ...(parsed.typingDisplay ?? {}),
      };
      return merged;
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
    // B13 (thiết kế 3.5): "Khôi phục mặc định" của phần cài đặt app
    // phải reset ĐÚNG và ĐỦ phạm vi đã ghi tại UI — ngoài
    // app_settings còn gồm hai lựa chọn bố cục khung app lưu ở
    // khoá riêng: vị trí thanh điều hướng (app:navPosition → mặc
    // định 'top') và trạng thái thu/mở sidebar (app:sidebarCollapsed
    // → xoá lựa chọn, về quy tắc mặc định). Cấu hình Học từ vựng
    // lưu PHÍA SERVER không thuộc phạm vi này — thẻ Học từ có nút
    // đặt lại riêng trong SettingsSections.
    useNavPositionStore.getState().resetPosition();
    clearSidebarCollapsePreference();
  },
}));

// THEME NEO (2026-11-16): store là NGUỒN SỰ THẬT DUY NHẤT của theme —
// áp xuống <html data-theme> ngay khi store khởi tạo (khớp với script
// mồi ở index.html nên không chớp) và mỗi khi trường theme đổi qua bất
// kỳ đường ghi nào (toggle trên thanh trên cùng, thẻ Theme trong Cài
// đặt, khôi phục mặc định…). Mọi ghi đều qua updateSettings nên một
// điểm subscribe này phủ hết; guard no-op của updateSettings khiến
// subscribe chỉ chạy khi giá trị thật sự đổi.
if (typeof document !== 'undefined') {
  applyTheme(useSettingsStore.getState().settings.theme);
  useSettingsStore.subscribe((state, prevState) => {
    if (state.settings.theme !== prevState.settings.theme) {
      applyTheme(state.settings.theme);
    }
  });
}

/**
 * Backwards-compatible hook API: { settings, updateSettings, resetSettings }.
 */
export function useSettings() {
  const settings = useSettingsStore((s) => s.settings);
  const updateSettings = useSettingsStore((s) => s.updateSettings);
  const resetSettings = useSettingsStore((s) => s.resetSettings);

  return { settings, updateSettings, resetSettings };
}
