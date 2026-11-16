import { MoonStar, Sun } from 'lucide-react';
import { useSettings } from '../hooks/useSettings';
import { runThemeTransition, themeOriginFromEvent } from '../utils/theme';
import type { AppTheme } from '../types';

/**
 * THEME NEO (2026-11-16) — nút đổi theme dùng chung, đặt ngay trên
 * thanh trên cùng của CẢ khách (GuestTopBar) lẫn người đã đăng nhập
 * (AppTopBar) và chân Sidebar: vào web là thấy, bấm là đổi ngay
 * không cần đăng nhập, không cần mở Cài đặt, không tải lại trang.
 *
 * Nguồn sự thật DUY NHẤT là trường `theme` trong store cài đặt
 * hiển thị (useSettings) — cùng nguồn với thẻ chọn theme ở Cài đặt
 * → Hiển thị; store tự áp xuống <html data-theme> và lưu
 * localStorage qua cơ chế app_settings sẵn có.
 *
 * Hình thức: pill hai đoạn có nhãn chữ (rõ nghĩa hơn icon đơn độc);
 * ở bản `compact` (sidebar thu gọn) rút thành một nút tròn đổi qua
 * lại, nhãn đầy đủ nằm ở tooltip + aria-label.
 *
 * Mỗi cú bấm đi qua runThemeTransition (utils/theme.ts): theme mới
 * lan tròn từ đúng điểm bấm (View Transitions + clip-path); thiếu
 * API/giảm chuyển động thì đổi tức thì như trước.
 */
const OPTIONS: { value: AppTheme; label: string; icon: typeof Sun }[] = [
  { value: 'classic', label: 'Mặc định', icon: MoonStar },
  { value: 'neo', label: 'Neo-brutalism', icon: Sun },
];

export default function ThemeToggle({ compact = false }: { compact?: boolean }) {
  const { settings, updateSettings } = useSettings();
  const theme = settings.theme;

  if (compact) {
    const next: AppTheme = theme === 'neo' ? 'classic' : 'neo';
    const NextIcon = next === 'neo' ? Sun : MoonStar;
    return (
      <button
        type="button"
        data-testid="theme-toggle"
        onClick={(e) =>
          runThemeTransition(() => updateSettings({ theme: next }), themeOriginFromEvent(e))
        }
        aria-label={`Đổi theme giao diện — đang dùng ${theme === 'neo' ? 'Neo-brutalism' : 'Mặc định'}, bấm để chuyển sang ${next === 'neo' ? 'Neo-brutalism' : 'Mặc định'}`}
        title={`Theme: ${theme === 'neo' ? 'Neo-brutalism' : 'Mặc định'} — bấm để đổi`}
        className="flex h-11 w-11 items-center justify-center rounded-full border border-white/15 bg-white/[0.03] text-[var(--text)] transition-colors hover:bg-white/[0.08] focus:outline-hidden focus-visible:ring-2 focus-visible:ring-[var(--ring)]"
      >
        <NextIcon size={18} aria-hidden="true" />
      </button>
    );
  }

  return (
    <div
      role="group"
      aria-label="Đổi theme giao diện"
      data-testid="theme-toggle"
      className="flex shrink-0 items-center gap-0.5 rounded-full border border-white/15 bg-white/[0.03] p-0.5"
    >
      {OPTIONS.map((option) => {
        const Icon = option.icon;
        const active = theme === option.value;
        return (
          <button
            key={option.value}
            type="button"
            data-theme-option={option.value}
            aria-pressed={active}
            title={`Theme ${option.label}`}
            onClick={(e) => {
              if (!active) {
                runThemeTransition(
                  () => updateSettings({ theme: option.value }),
                  themeOriginFromEvent(e),
                );
              }
            }}
            className={`inline-flex min-h-[32px] items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-semibold transition-colors focus:outline-hidden focus-visible:ring-2 focus-visible:ring-[var(--ring)] ${
              active
                ? 'bg-[var(--accent)] text-[var(--on-accent)]'
                : 'text-[var(--text-muted)] hover:text-[var(--text)]'
            }`}
          >
            <Icon size={14} aria-hidden="true" />
            <span className="hidden sm:inline">{option.label}</span>
          </button>
        );
      })}
    </div>
  );
}
