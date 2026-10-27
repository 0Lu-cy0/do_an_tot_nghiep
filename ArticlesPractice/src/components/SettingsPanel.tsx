import { useEffect, useRef, useState } from 'react';
import type { AppSettings } from '../types';
import SettingsSections from './SettingsSections';

interface SettingsPanelProps {
  isOpen: boolean;
  settings: AppSettings;
  onUpdate: (partial: Partial<AppSettings>) => void;
  onReset: () => void;
  onClose: () => void;
}

/**
 * Panel chỉnh nhanh mở từ trang luyện tập. P1-8: phần sections bên trong
 * dùng chung <SettingsSections/> với trang Cài đặt (cùng tên gọi, cùng
 * thứ tự, cùng màu tiêu đề) — panel chỉ còn là lớp vỏ (trượt từ phải,
 * backdrop, đóng bằng Escape) cộng nút khôi phục mặc định ở chân.
 */
export default function SettingsPanel({
  isOpen,
  settings,
  onUpdate,
  onReset,
  onClose,
}: SettingsPanelProps) {
  const panelRef = useRef<HTMLElement>(null);
  // B13: xác nhận sau khi khôi phục mặc định — reset ở đây là
  // resetSettings dùng chung với trang Cài đặt (đủ phạm vi app:
  // app_settings + vị trí thanh điều hướng + thu/mở sidebar).
  const [resetDone, setResetDone] = useState(false);

  const handleReset = () => {
    onReset();
    setResetDone(true);
  };

  // Khi đóng (UI-05): inert + aria-hidden để không Tab vào được phần tử vô hình;
  // đóng bằng phím Escape khi đang mở.
  useEffect(() => {
    if (panelRef.current) {
      (panelRef.current as HTMLElement & { inert?: boolean }).inert = !isOpen;
    }
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose]);

  return (
    <>
      <div
        onClick={onClose}
        aria-hidden="true"
        className={`fixed inset-0 z-modal-backdrop bg-black/40 backdrop-blur-[2px] transition-opacity duration-300 ${
          isOpen ? 'opacity-100 pointer-events-auto' : 'opacity-0 pointer-events-none'
        }`}
      />
      <aside
        ref={panelRef}
        role="dialog"
        aria-modal="false"
        aria-label="Cài đặt luyện tập"
        aria-hidden={!isOpen}
        className={`fixed top-0 right-0 z-modal h-full w-full max-w-[320px] bg-[#111122] border-l border-white/10 shadow-2xl shadow-black/40 transition-all duration-300 ease-out ${
          isOpen ? 'translate-x-0 visible' : 'translate-x-full invisible'
        }`}
      >
        <div className="h-full flex flex-col">
          <div className="flex items-center justify-between px-5 py-4 border-b border-white/10">
            <h2 className="text-lg font-semibold text-white">Cài đặt</h2>
            <button
              onClick={onClose}
              aria-label="Đóng cài đặt"
              className="w-11 h-11 min-w-[44px] min-h-[44px] rounded-lg bg-white/5 hover:bg-white/10 text-white/70 hover:text-white transition-colors flex items-center justify-center"
              title="Đóng"
            >
              ✕
            </button>
          </div>

          <div className="flex-1 overflow-y-auto px-5 py-5">
            {/* Quy ước C5/P1-8: thanh công cụ trang luyện = buổi hiện tại,
                Cài đặt (panel này và trang Cài đặt) = giá trị mặc định. */}
            <p className="text-xs text-white/40 mb-5">
              Đây là giá trị mặc định cho các buổi luyện sau. Điều khiển ngay trên trang luyện tập
              chỉ áp dụng cho buổi hiện tại.
            </p>
            <SettingsSections settings={settings} onUpdate={onUpdate} />
          </div>

          <div className="p-5 border-t border-white/10">
            {/* P0-10: đổi mật khẩu chỉ còn ở trang Cài đặt (SettingsPage) —
                nguồn duy nhất với luật đầy đủ (≥8 ký tự + cảnh báo đăng xuất
                mọi thiết bị). Panel luyện tập chỉ giữ chỉnh nhanh. */}
            {/* B13: ghi rõ phạm vi ngay tại nút — khôi phục mặc định ở
                đây đặt lại cài đặt trên thiết bị này, KHÔNG đụng cấu
                hình Học từ vựng lưu trên tài khoản. */}
            <p className="text-xs leading-relaxed text-white/40 mb-3">
              Đặt lại cài đặt luyện tập, âm thanh, phím tắt, vị trí thanh điều hướng và
              trạng thái thu/mở thanh bên trên thiết bị này. Cấu hình Học từ vựng không bị ảnh hưởng.
            </p>
            <button
              onClick={handleReset}
              className="w-full px-4 py-2.5 min-h-[44px] rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-white/70 hover:text-white text-sm font-semibold transition-colors"
            >
              Khôi phục mặc định
            </button>
            <div aria-live="polite">
              {resetDone && (
                <p className="mt-3 rounded-lg border border-emerald-500/20 bg-emerald-500/10 px-3 py-2 text-sm text-emerald-300">
                  Đã khôi phục cài đặt trên thiết bị này về mặc định.
                </p>
              )}
            </div>
          </div>
        </div>
      </aside>
    </>
  );
}
