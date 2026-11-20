import { useEffect, useRef } from 'react';
import { Link } from 'react-router-dom';
import { Flame } from 'lucide-react';
import { useAuthStore } from '../stores/useAuthStore';
import { useStreakStore } from '../stores/useStreakStore';

/**
 * STREAK (2026-11-20): chip lửa trên thanh trên cùng — lối vào
 * nhanh tới panel streak ở trang Thống kê. Chỉ hiện khi đã đăng
 * nhập và đã có dữ liệu (đang tải/lỗi → không hiện gì, tránh chớp
 * số sai). Hai trạng thái theo thiết kế:
 * - Chuỗi đang sống (currentStreak > 0): lửa persimmon (token
 *   --accent, tự khớp cả hai theme) + số ngày.
 * - Streak 0 và hôm nay chưa học: lửa xám, KHÔNG hiện số — hiện
 *   diện lặng lẽ, không gây áp lực.
 * Bấm chip → /stats#streak-panel (panel tự cuộn tới khi dữ liệu về).
 */
export default function StreakChip() {
  const account = useAuthStore((s) => s.account);
  const status = useStreakStore((s) => s.status);
  const fetchStreak = useStreakStore((s) => s.fetchStreak);
  const resetStreak = useStreakStore((s) => s.reset);
  const accountIdRef = useRef<string | null>(null);

  useEffect(() => {
    const accountId = account?.id ?? null;
    if (accountIdRef.current !== accountId) {
      accountIdRef.current = accountId;
      // Đổi tài khoản/đăng xuất: bỏ đệm của người trước rồi mới nạp.
      resetStreak();
    }
    if (accountId) void fetchStreak();
  }, [account, fetchStreak, resetStreak]);

  if (!account || !status) return null;

  const alive = status.currentStreak > 0;
  const label = alive
    ? `Chuỗi ngày học: ${status.currentStreak} ngày — tới trang Thống kê`
    : 'Chuỗi ngày học: chưa bắt đầu — tới trang Thống kê';

  return (
    <Link
      to="/stats#streak-panel"
      viewTransition
      aria-label={label}
      data-testid="streak-chip"
      className="inline-flex min-h-[44px] shrink-0 items-center gap-1 rounded-lg px-2 py-2 transition-colors hover:bg-white/5 focus:outline-hidden focus-visible:ring-2 focus-visible:ring-[var(--ring)]"
    >
      <Flame
        size={20}
        aria-hidden="true"
        className={alive ? 'text-[var(--accent)]' : 'text-gray-500'}
        fill={alive ? 'currentColor' : 'none'}
      />
      {alive && (
        <span className="text-sm font-bold tabular-nums text-gray-100">
          {status.currentStreak}
        </span>
      )}
    </Link>
  );
}
