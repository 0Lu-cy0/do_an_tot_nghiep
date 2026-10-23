import PageBackground from './PageBackground';
import Spinner from './Spinner';

interface AuthLoadingScreenProps {
  message?: string;
}

/**
 * Màn hình chờ kiểm tra phiên đăng nhập dùng chung (P2-1) — trước đây
 * bị chép hai nơi (App.tsx và RequireAuth.tsx, F14). Toàn màn hình,
 * không render nội dung thật cho tới khi có kết quả xác thực.
 */
export default function AuthLoadingScreen({
  message = 'Đang kiểm tra phiên đăng nhập…',
}: AuthLoadingScreenProps) {
  return (
    <div
      className="relative flex min-h-screen items-center justify-center overflow-hidden bg-[var(--bg)] px-4 text-white"
      role="status"
      aria-label="Đang kiểm tra phiên đăng nhập"
    >
      <PageBackground />
      <div className="relative flex flex-col items-center gap-4 text-center">
        <Spinner size="lg" />
        <p className="text-sm text-white/60">{message}</p>
      </div>
    </div>
  );
}
