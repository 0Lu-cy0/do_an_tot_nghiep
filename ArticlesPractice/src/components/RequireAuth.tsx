import type { ReactNode } from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import { useAuthStore } from '../stores/useAuthStore';
import AuthLoadingScreen from './ui/AuthLoadingScreen';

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
    // Màn hình chờ phiên dùng chung với App (P2-1) — trước đây chép hai nơi.
    return <AuthLoadingScreen />;
  }

  if (!account) {
    return <Navigate to="/login" replace state={{ from: location }} />;
  }

  return <>{children}</>;
}
