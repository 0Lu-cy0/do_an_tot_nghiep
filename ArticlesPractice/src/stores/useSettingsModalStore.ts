import { create } from 'zustand';

/**
 * SETTINGS-MODAL (2026-11-04): trạng thái mở/đóng + tab đang chọn
 * của modal Cài đặt nổi — thay cho trang /settings cuộn dài trước
 * đây. Modal gắn MỘT lần ở gốc App (App.tsx); mọi lối vào (nút tài
 * khoản ở AppTopBar, liên kết ở ProfileScreen Nối Từ, route
 * /settings dạng shim) đều đi qua store này.
 *
 * Năm tab khớp năm mục đã gom: Tài khoản · Học tập · Hiển thị ·
 * Âm thanh · Phím tắt. Không lưu localStorage: mở modal là hành
 * động phiên, tab mặc định 'account' mỗi lần mở (trừ khi nơi gọi
 * chỉ định tab cụ thể).
 */
export type SettingsTab = 'account' | 'learning' | 'display' | 'audio' | 'shortcuts';

interface SettingsModalStore {
  open: boolean;
  tab: SettingsTab;
  /** Mở modal; không truyền tab → về tab mặc định 'account'. */
  openModal: (tab?: SettingsTab) => void;
  closeModal: () => void;
  /** Đổi tab trong lúc modal đang mở (cột tab của modal dùng). */
  setTab: (tab: SettingsTab) => void;
}

export const useSettingsModalStore = create<SettingsModalStore>((set) => ({
  open: false,
  tab: 'account',
  openModal: (tab) => set({ open: true, tab: tab ?? 'account' }),
  closeModal: () => set({ open: false }),
  setTab: (tab) => set({ tab }),
}));
