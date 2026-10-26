import { useEffect, useState } from 'react';
import { ensureGuestSession, type GuestSession } from '../services/guestSession';
import { useAuthStore } from '../stores/useAuthStore';

/**
 * useGuestSession — danh tính khách ẩn danh cho các trang khách
 * dùng (CreatePage, GuestLibraryPage).
 *
 * Chỉ chạy khi KHÔNG có tài khoản và phiên đã kiểm tra xong
 * (isLoading = false): người đăng nhập không cần danh tính khách,
 * và chạy trong lúc đang kiểm tra phiên dễ cấp danh tính thừa cho
 * người sắp được xác nhận là tài khoản. Vào trang là ensure luôn
 * (POST /session) để các bước sau (tạo bài, đọc thư viện) đã có
 * cookie danh tính sẵn sàng.
 *
 * Trả { session, loading }: session null + loading false nghĩa là
 * không lấy được danh tính (mạng/server lỗi) — trang tự rơi về
 * trạng thái trống/thân thiện.
 */
export function useGuestSession(): { session: GuestSession | null; loading: boolean } {
  const account = useAuthStore((s) => s.account);
  const isAuthLoading = useAuthStore((s) => s.isLoading);
  const [session, setSession] = useState<GuestSession | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (account || isAuthLoading) {
      setLoading(false);
      return;
    }
    let cancelled = false;
    setLoading(true);
    void ensureGuestSession().then((next) => {
      if (cancelled) return;
      setSession(next);
      setLoading(false);
    });
    return () => {
      cancelled = true;
    };
  }, [account, isAuthLoading]);

  return { session, loading };
}
