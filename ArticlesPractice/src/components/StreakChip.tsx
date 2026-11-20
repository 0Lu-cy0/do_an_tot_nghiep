import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { Flame } from 'lucide-react';
import { useAuthStore } from '../stores/useAuthStore';
import { useStreakStore } from '../stores/useStreakStore';

/**
 * STREAK (2026-11-20): chip lửa trên thanh trên cùng — lối vào
 * nhanh tới panel streak ở trang Thống kê. Chỉ hiện khi đã đăng
 * nhập và đã có dữ liệu (đang tải/lỗi → không hiện gì, tránh chớp
 * số sai).
 *
 * HƯỚNG A — "Lửa sống" (2026-11-20): chip phân biệt trạng thái
 * THEO NGÀY nhờ todayCounted đã có sẵn trong store:
 * - Hôm nay ĐÃ học (todayCounted): lửa "bật" — persimmon tô đặc,
 *   quầng sáng tĩnh + nhịp thở bập bùng rất nhẹ (transform-only,
 *   ~2,2s; reduced-motion toàn cục tự tắt). Đúng khoảnh khắc hôm
 *   nay chuyển chưa→đã tính, lửa nảy pop một lần. (Count-up số
 *   nằm ở dòng khoảnh khắc tại bề mặt hoàn thành, không ở chip —
 *   chip tránh chạy số mỗi lần tải trang.)
 * - Chuỗi còn sống nhưng hôm nay CHƯA học: lửa xám/mờ như chưa
 *   thắp (số streak vẫn hiện — tài sản còn đó, chỉ chờ thắp lại).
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

  // Pop một lần đúng lúc todayCounted lật false → true trong lúc
  // chip đang mounted (user vừa hoàn thành hoạt động ở bề mặt
  // khác, store được bề mặt đó cập nhật). Lần nạp đầu tiên chỉ
  // ghi nhận trạng thái, không pop.
  const prevCountedRef = useRef<boolean | null>(null);
  const [popping, setPopping] = useState(false);
  useEffect(() => {
    if (!status) return;
    const prev = prevCountedRef.current;
    prevCountedRef.current = status.todayCounted;
    if (prev === false && status.todayCounted) {
      setPopping(true);
      const timer = setTimeout(() => setPopping(false), 700);
      return () => clearTimeout(timer);
    }
  }, [status]);

  useEffect(() => {
    const accountId = account?.id ?? null;
    if (accountIdRef.current !== accountId) {
      accountIdRef.current = accountId;
      // Đổi tài khoản/đăng xuất: bỏ đệm của người trước rồi mới nạp.
      resetStreak();
      prevCountedRef.current = null;
    }
    if (accountId) void fetchStreak();
  }, [account, fetchStreak, resetStreak]);

  if (!account || !status) return null;

  const alive = status.currentStreak > 0;
  const lit = status.todayCounted;
  const label = !alive
    ? 'Chuỗi ngày học: chưa bắt đầu — tới trang Thống kê'
    : lit
      ? `Chuỗi ngày học: ${status.currentStreak} ngày — hôm nay đã học — tới trang Thống kê`
      : `Chuỗi ngày học: ${status.currentStreak} ngày — hôm nay chưa học — tới trang Thống kê`;

  // Màu lửa dựng THAY THẾ trọn bộ theo trạng thái (không nối thêm
  // class màu sau chuỗi gốc — bài học cascade Tailwind v4).
  const flameClassName = lit
    ? 'text-[var(--accent)] streak-flame-breathe streak-flame-glow'
    : 'text-gray-500';

  return (
    <Link
      to="/stats#streak-panel"
      viewTransition
      aria-label={label}
      data-testid="streak-chip"
      className="inline-flex min-h-[44px] shrink-0 items-center gap-1 rounded-lg px-2 py-2 transition-colors hover:bg-white/5 focus:outline-hidden focus-visible:ring-2 focus-visible:ring-[var(--ring)]"
    >
      <span className={popping ? 'streak-flame-pop inline-flex' : 'inline-flex'}>
        <Flame
          size={20}
          aria-hidden="true"
          className={flameClassName}
          fill={lit ? 'currentColor' : 'none'}
        />
      </span>
      {alive && (
        <span className="text-sm font-bold tabular-nums text-gray-100">
          {status.currentStreak}
        </span>
      )}
    </Link>
  );
}
