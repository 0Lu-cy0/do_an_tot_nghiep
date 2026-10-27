import { create } from 'zustand';

/**
 * Vị trí thanh điều hướng chính do user chọn (Cài đặt → Giao diện).
 *
 * Lưu trữ: khóa localStorage RIÊNG `app:navPosition` — cùng lý do
 * với `app:sidebarCollapsed` của useSidebarPreference: đây là lựa
 * chọn BỐ CỤC KHUNG APP, cần đọc được ĐỒNG BỘ ngay khi App dựng
 * layout (trước mọi luồng cài đặt/server), không phải cài đặt học
 * tập nên KHÔNG gộp vào `app_settings` (useSettings). Giá trị vắng
 * hoặc rác → 'top' (mặc định mới theo chỉ thị user 2026-10-27:
 * thanh điều hướng ở TRÊN thay vì bên trái như trước).
 *
 * Trạng thái chia sẻ qua zustand store nhỏ (tiền lệ useSettingsStore
 * của FE-16) để đổi ở trang Cài đặt là layout áp dụng NGAY cho mọi
 * trang đang mount, không cần tải lại.
 */
export type NavPosition = 'top' | 'left' | 'right';

export const NAV_POSITION_STORAGE_KEY = 'app:navPosition';

const VALID_POSITIONS: readonly NavPosition[] = ['top', 'left', 'right'];

export function readNavPosition(): NavPosition {
  try {
    const raw = localStorage.getItem(NAV_POSITION_STORAGE_KEY);
    if (raw && (VALID_POSITIONS as readonly string[]).includes(raw)) {
      return raw as NavPosition;
    }
    return 'top';
  } catch {
    // localStorage không khả dụng (bị chặn): dùng mặc định 'top'.
    return 'top';
  }
}

function persistNavPosition(position: NavPosition): void {
  try {
    localStorage.setItem(NAV_POSITION_STORAGE_KEY, position);
  } catch {
    // Không ghi được: lựa chọn chỉ sống trong phiên hiện tại, app vẫn chạy.
  }
}

interface NavPositionStore {
  position: NavPosition;
  setPosition: (position: NavPosition) => void;
  /** B13: đưa vị trí về MẶC ĐỊNH — xoá khoá localStorage (vắng
   *  khoá = 'top' theo readNavPosition) và state về 'top' ngay,
   *  layout áp dụng tức thì như setPosition. */
  resetPosition: () => void;
}

export const useNavPositionStore = create<NavPositionStore>((set) => ({
  position: readNavPosition(),

  setPosition: (position) => {
    persistNavPosition(position);
    set({ position });
  },

  resetPosition: () => {
    try {
      localStorage.removeItem(NAV_POSITION_STORAGE_KEY);
    } catch {
      // Không xoá được khoá: state vẫn về mặc định cho phiên này.
    }
    set({ position: 'top' });
  },
}));

/**
 * Hook bọc store như useSettings() đã làm: trả { position, setPosition }.
 * setPosition ghi localStorage ngay và đổi state ngay (layout sau
 * lưng đổi tức thì = xem trước trực tiếp ở trang Cài đặt).
 */
export function useNavPosition() {
  const position = useNavPositionStore((s) => s.position);
  const setPosition = useNavPositionStore((s) => s.setPosition);
  const resetPosition = useNavPositionStore((s) => s.resetPosition);

  return { position, setPosition, resetPosition };
}
