import { useEffect } from 'react';
import { useLocation } from 'react-router-dom';

/**
 * Cuộn về đầu trang mỗi khi chuyển route (P1-20/F7) — trước đây trang
 * mới giữ nguyên vị trí cuộn của trang cũ. `scroll-behavior: smooth`
 * toàn cục trong index.css sẽ biến thao tác này thành cuộn động dài,
 * nên tạm tắt hành vi mượt trong đúng thao tác nhảy về đầu trang.
 */
export default function ScrollToTop() {
  const { pathname } = useLocation();

  useEffect(() => {
    const root = document.documentElement;
    const previousBehavior = root.style.scrollBehavior;
    root.style.scrollBehavior = 'auto';
    window.scrollTo(0, 0);
    root.style.scrollBehavior = previousBehavior;
  }, [pathname]);

  return null;
}
