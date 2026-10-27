import PageBackground from './PageBackground';

interface AuthLoadingScreenProps {
  message?: string;
}

/**
 * Màn hình chờ kiểm tra phiên đăng nhập dùng chung (P2-1) — trước đây
 * bị chép hai nơi (App.tsx và RequireAuth.tsx, F14). Toàn màn hình,
 * không render nội dung thật cho tới khi có kết quả xác thực.
 * Đợt BẢN SẮC C (Da-2, mục 4.4 vị trí 3): thay vòng xoay bằng khối
 * caret LỚN nhấp nháy (họa tiết con trỏ gõ) + dòng chữ trạng thái;
 * role="status"/aria-label giữ nguyên như trước. Spinner vòng chỉ còn
 * dùng cho tải inline. Khối caret dùng lại class caret-mark của Da-1,
 * phóng bề ngang bằng style nội tuyến (bản trưng bày tỉ lệ lớn hơn
 * caret trong văn bản theo định nghĩa họa tiết ở mục 4.4).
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
        <span className="caret-mark text-7xl" style={{ width: '6px' }} aria-hidden="true" />
        <p className="text-sm text-white/60">{message}</p>
      </div>
    </div>
  );
}
