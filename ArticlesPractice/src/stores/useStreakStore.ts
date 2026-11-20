import { create } from 'zustand';
import { getStreak, type StreakStatus } from '../services/streak';

/**
 * STREAK (2026-11-20): store nhẹ giữ trạng thái chuỗi ngày học để
 * chip lửa trên AppTopBar, StreakPanel ở trang Thống kê và các bề
 * mặt hoàn thành dùng chung một bản dữ liệu (server là nguồn sự
 * thật — store chỉ là bộ nhớ đệm phiên, không lưu localStorage).
 *
 * fetchStreak: khử trùng lời gọi đồng thời (một promise đang bay
 * được dùng lại), có bản rồi thì không tải lại trừ khi force.
 * Mọi lỗi đều bị nuốt về trạng thái error — streak là tính năng
 * phụ trợ, hỏng mạng/streak KHÔNG được làm phiền luồng chính.
 */
interface StreakStore {
  status: StreakStatus | null;
  /**
   * HƯỚNG A (2026-11-20): bản trạng thái NGAY TRƯỚC bản hiện tại
   * (chỉ giữ trong phiên, không API/localStorage mới) — bề mặt
   * hoàn thành so prev/next để biết hôm nay vừa được tính ngày
   * hay streak vừa tăng, từ đó bắn "khoảnh khắc streak tăng"
   * đúng một lần. null khi chưa từng có bản nào.
   */
  previousStatus: StreakStatus | null;
  loading: boolean;
  error: boolean;
  fetchStreak: (force?: boolean) => Promise<StreakStatus | null>;
  /** Ghi thẳng một bản trạng thái vừa lấy từ nơi khác (bề mặt hoàn thành tự gọi getStreak). */
  setStatus: (status: StreakStatus) => void;
  /** Xoá đệm (đăng xuất / đổi tài khoản) để không hiện streak của người trước. */
  reset: () => void;
}

let inFlight: Promise<StreakStatus | null> | null = null;

export const useStreakStore = create<StreakStore>((set, get) => ({
  status: null,
  previousStatus: null,
  loading: false,
  error: false,
  fetchStreak: (force = false) => {
    if (inFlight) return inFlight;
    const cached = get().status;
    if (!force && cached) return Promise.resolve(cached);
    set({ loading: true });
    inFlight = (async () => {
      try {
        const data = await getStreak();
        set({ status: data, previousStatus: get().status, loading: false, error: false });
        return data;
      } catch {
        set({ loading: false, error: true });
        return null;
      } finally {
        inFlight = null;
      }
    })();
    return inFlight;
  },
  setStatus: (status) =>
    set((state) => ({ status, previousStatus: state.status, error: false })),
  reset: () => set({ status: null, previousStatus: null, loading: false, error: false }),
}));
