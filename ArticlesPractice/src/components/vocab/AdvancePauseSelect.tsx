import { useEffect, useId, useRef } from 'react';
import { useVocabStore } from '../../stores/useVocabStore';

/**
 * Điều khiển "nhịp dừng sau khi gõ xong một bước" (ADVANCE-PAUSE,
 * 2026-11-09) — dùng chung cho mục Học từ vựng trong Cài đặt và
 * panel "Cài đặt nhanh" của trang Học từ. Đọc/ghi qua
 * useVocabStore như mọi cấu hình học khác (lưu ngay khi đổi,
 * không chờ nút Lưu riêng):
 * - "Bấm tay để chuyển": advanceManual = true — gõ xong đứng yên
 *   chờ bấm "Tiếp tục"/Enter/Space trong phiên học.
 * - Các mốc giây: advanceManual = false + advanceDelayMs tương
 *   ứng — tự chuyển sau độ trễ đó; "Ngay lập tức" (0) là hành vi
 *   cũ trước đợt này.
 * Settings chưa tải (store chưa có) thì select bị disabled; tự
 * gọi loadSettings một lần khi mount để bề mặt nào gắn component
 * này cũng dùng được kể cả khi chưa qua trang Học từ.
 */

const DELAY_OPTIONS: Array<{ value: string; label: string }> = [
  { value: 'manual', label: 'Bấm tay để chuyển' },
  { value: '0', label: 'Ngay lập tức' },
  { value: '500', label: '0,5 giây' },
  { value: '1000', label: '1 giây' },
  { value: '1500', label: '1,5 giây' },
  { value: '2000', label: '2 giây' },
];

const selectClassName =
  'px-3 py-2.5 min-h-[44px] rounded-xl bg-white/5 border border-white/10 text-sm text-white focus:outline-hidden focus:ring-2 focus:ring-[var(--ring)] focus:border-transparent transition-all disabled:opacity-40 [&>option]:bg-[var(--surface-raised)]';

export default function AdvancePauseSelect() {
  const settings = useVocabStore((s) => s.settings);
  const updateSettings = useVocabStore((s) => s.updateSettings);
  const loadSettings = useVocabStore((s) => s.loadSettings);
  const selectId = useId();
  const loadTriedRef = useRef(false);

  useEffect(() => {
    if (settings == null && !loadTriedRef.current) {
      loadTriedRef.current = true;
      void loadSettings();
    }
  }, [settings, loadSettings]);

  const currentValue =
    settings?.advanceManual === true
      ? 'manual'
      : String(settings?.advanceDelayMs ?? 1000);

  const handleChange = (raw: string) => {
    if (raw === 'manual') {
      void updateSettings({ advanceManual: true });
      return;
    }
    const delay = Number(raw);
    if (Number.isInteger(delay)) {
      void updateSettings({ advanceManual: false, advanceDelayMs: delay });
    }
  };

  return (
    <div className="flex min-h-[44px] items-center justify-between gap-4">
      <label htmlFor={selectId} className="text-sm text-white/70">
        Sau khi gõ xong một bước
      </label>
      <select
        id={selectId}
        aria-label="Sau khi gõ xong một bước"
        value={currentValue}
        disabled={settings == null}
        onChange={(e) => handleChange(e.target.value)}
        className={selectClassName}
      >
        {DELAY_OPTIONS.map((opt) => (
          <option key={opt.value} value={opt.value}>
            {opt.label}
          </option>
        ))}
      </select>
    </div>
  );
}
