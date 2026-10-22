import type { ReactNode } from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import { useAuthStore } from '../stores/useAuthStore';

interface RequireAuthProps {
  children: ReactNode;
}

/**
 * Cổng bảo vệ các route tính năng. Trong lúc phiên đang được kiểm tra,
 * tuyệt đối không render nội dung thật và không redirect vội: quyết định
 * chỉ được đưa ra khi useAuthStore đã có kết quả xác thực.
 */
export default function RequireAuth({ children }: RequireAuthProps) {
  const account = useAuthStore((state) => state.account);
  const isLoading = useAuthStore((state) => state.isLoading);
  const location = useLocation();

  if (isLoading) {
    return (
      <div
        className="flex min-h-screen items-center justify-center bg-[#0a0a1a] px-4 text-white"
        role="status"
        aria-label="Đang kiểm tra phiên đăng nhập"
      >
        <div className="flex flex-col items-center gap-4 text-center">
          <div
            className="h-11 w-11 animate-spin rounded-full border-2 border-white/15 border-t-violet-400"
            aria-hidden="true"
          />
          <p className="text-sm text-white/60">Đang kiểm tra phiên đăng nhập…</p>
        </div>
      </div>
    );
  }

  if (!account) {
    return <Navigate to="/login" replace state={{ from: location }} />;
  }

  return <>{children}</>;
}
