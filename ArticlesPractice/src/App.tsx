import { Routes, Route, Navigate, useLocation } from 'react-router-dom';
import { useState, useEffect } from 'react';
import ListPage from './pages/ListPage';
import GuestHomePage from './pages/GuestHomePage';
import CreatePage from './pages/CreatePage';
import PracticePage from './pages/PracticePage';
import StatsPage from './pages/StatsPage';
import SettingsPage from './pages/SettingsPage';
import WordChainPage from './pages/WordChainPage';
import LoginPage from './pages/auth/LoginPage';
import RegisterPage from './pages/auth/RegisterPage';
import ForgotPasswordPage from './pages/auth/ForgotPasswordPage';
import ResetPasswordPage from './pages/auth/ResetPasswordPage';
import Sidebar from './components/Sidebar';
import RequireAuth from './components/RequireAuth';
import { SidebarContext } from './hooks/useSidebarContext';
import { useAuthStore } from './stores/useAuthStore';

const GUEST_CLEANUP_FLAG = 'app:guestCleanupV1';
const LEGACY_GUEST_STORAGE_KEYS = [
  'app:guestId',
  'app:guestName',
  'app:guestToken',
  'app:guestRegisteredFor',
] as const;

function AuthLoadingScreen() {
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

function HomeRoute() {
  const account = useAuthStore((state) => state.account);
  const isLoading = useAuthStore((state) => state.isLoading);

  if (isLoading) return <AuthLoadingScreen />;
  return account ? <ListPage /> : <GuestHomePage />;
}

function AppLayout() {
  const location = useLocation();
  const [mobileOpen, setMobileOpen] = useState(false);
  const isPracticePage = location.pathname.startsWith('/practice/');
  const checkSession = useAuthStore((s) => s.checkSession);

  // Kiểm tra phiên tài khoản khi app khởi động.
  useEffect(() => {
    checkSession();
  }, [checkSession]);

  // Dọn danh tính khách cũ đúng một lần cho các trình duyệt đã dùng app
  // trước khi chính sách tài khoản bắt buộc được áp dụng. Cờ riêng giúp
  // các lần tải sau không lặp lại thao tác này.
  useEffect(() => {
    try {
      if (localStorage.getItem(GUEST_CLEANUP_FLAG) === '1') return;

      for (const key of LEGACY_GUEST_STORAGE_KEYS) {
        localStorage.removeItem(key);
      }
      localStorage.setItem(GUEST_CLEANUP_FLAG, '1');
    } catch {
      // localStorage không khả dụng (ví dụ bị trình duyệt chặn): không có
      // dữ liệu khách cũ để dọn trong môi trường đó; app vẫn tiếp tục.
    }
  }, []);

  return (
    <SidebarContext.Provider value={{ mobileOpen, setMobileOpen }}>
      <div className="flex min-h-screen bg-[#0a0a1a]">
        {/* Sidebar Navigation */}
        <Sidebar
          collapsed={isPracticePage}
          mobileOpen={mobileOpen}
          onMobileClose={() => setMobileOpen(false)}
        />

        {/* Main Content Area */}
        <main
          className={`flex-1 min-h-screen transition-all duration-300
            ${isPracticePage ? 'ml-0 md:ml-[60px]' : 'ml-0 md:ml-[220px]'}
          `}
        >
          {/*
            Chính sách truy cập hiện tại: khách chỉ vào trang chủ giới thiệu;
            mọi route học tập và game đều được RequireAuth bảo vệ.
          */}
          <Routes>
            <Route path="/" element={<HomeRoute />} />
            <Route
              path="/create"
              element={
                <RequireAuth>
                  <CreatePage />
                </RequireAuth>
              }
            />
            <Route
              path="/practice/:articleId"
              element={
                <RequireAuth>
                  <PracticePage />
                </RequireAuth>
              }
            />
            <Route
              path="/stats"
              element={
                <RequireAuth>
                  <StatsPage />
                </RequireAuth>
              }
            />
            <Route
              path="/settings"
              element={
                <RequireAuth>
                  <SettingsPage />
                </RequireAuth>
              }
            />
            <Route
              path="/word-chain"
              element={
                <RequireAuth>
                  <WordChainPage />
                </RequireAuth>
              }
            />
            {/* Auth routes */}
            <Route path="/login" element={<LoginPage />} />
            <Route path="/register" element={<RegisterPage />} />
            <Route path="/forgot-password" element={<ForgotPasswordPage />} />
            <Route path="/reset-password" element={<ResetPasswordPage />} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </main>
      </div>
    </SidebarContext.Provider>
  );
}

export default function App() {
  return <AppLayout />;
}
