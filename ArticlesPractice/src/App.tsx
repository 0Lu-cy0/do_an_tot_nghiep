import { Routes, Route, Navigate, useLocation } from 'react-router-dom';
import { useState, useEffect } from 'react';
import ListPage from './pages/ListPage';
import GuestHomePage from './pages/GuestHomePage';
import CreatePage from './pages/CreatePage';
import PracticePage from './pages/PracticePage';
import LearnPage from './pages/LearnPage';
import WordBookPage from './pages/WordBookPage';
import DictionaryPage from './pages/DictionaryPage';
import StudySessionPage from './pages/StudySessionPage';
import StatsPage from './pages/StatsPage';
import SettingsPage from './pages/SettingsPage';
import WordChainPage from './pages/WordChainPage';
import LoginPage from './pages/auth/LoginPage';
import RegisterPage from './pages/auth/RegisterPage';
import ForgotPasswordPage from './pages/auth/ForgotPasswordPage';
import ResetPasswordPage from './pages/auth/ResetPasswordPage';
import Sidebar from './components/Sidebar';
import RequireAuth from './components/RequireAuth';
import ScrollToTop from './components/ScrollToTop';
import AuthLoadingScreen from './components/ui/AuthLoadingScreen';
import { SidebarContext } from './hooks/useSidebarContext';
import { useSidebarPreference } from './hooks/useSidebarPreference';
import { useAuthStore } from './stores/useAuthStore';

const GUEST_CLEANUP_FLAG = 'app:guestCleanupV1';
const LEGACY_GUEST_STORAGE_KEYS = [
  'app:guestId',
  'app:guestName',
  'app:guestToken',
  'app:guestRegisteredFor',
] as const;

// Nhóm route xác thực dùng layout tối giản không sidebar (P1-20/F6):
// trước đây các trang này bị bọc trong khung app kèm lề 220px của
// sidebar dù sidebar không phục vụ gì cho luồng đăng nhập/đăng ký.
const AUTH_ROUTES = new Set(['/login', '/register', '/forgot-password', '/reset-password']);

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
  // Thu/mở sidebar: user tự bấm nút ở chân sidebar thì theo lựa chọn
  // của user ở mọi trang; chưa từng bấm thì giữ hành vi cũ (trang
  // luyện tự thu rail). Xem hooks/useSidebarPreference.ts.
  const { collapsed: sidebarCollapsed, toggleCollapsed } = useSidebarPreference(isPracticePage);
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

  const isAuthRoute = AUTH_ROUTES.has(location.pathname);

  // Bảng route dùng chung cho cả hai biến thể layout bên dưới.
  // Chính sách truy cập hiện tại: khách chỉ vào trang chủ giới thiệu;
  // mọi route học tập và game đều được RequireAuth bảo vệ.
  const routes = (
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
        path="/learn"
        element={
          <RequireAuth>
            <LearnPage />
          </RequireAuth>
        }
      />
      <Route
        path="/learn/words"
        element={
          <RequireAuth>
            <WordBookPage />
          </RequireAuth>
        }
      />
      {/* Từ điển MỞ CHO KHÁCH (user duyệt 2026-10-26): tra từ là dữ
          liệu chung; lịch sử của khách lưu local, đăng nhập thì lưu
          tài khoản. Mọi route khác giữ nguyên RequireAuth. */}
      <Route path="/dictionary" element={<DictionaryPage />} />
      <Route
        path="/learn/session/:sessionId"
        element={
          <RequireAuth>
            <StudySessionPage />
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
  );

  // Layout tối giản cho nhóm route xác thực: không sidebar, không lề
  // khung app — trang auth tự chiếm toàn màn hình (P1-20/F6).
  if (isAuthRoute) {
    return (
      <SidebarContext.Provider value={{ mobileOpen, setMobileOpen }}>
        <ScrollToTop />
        <div className="min-h-screen bg-[var(--bg)]">{routes}</div>
      </SidebarContext.Provider>
    );
  }

  return (
    <SidebarContext.Provider value={{ mobileOpen, setMobileOpen }}>
      <ScrollToTop />
      <div className="flex min-h-screen bg-[var(--bg)]">
        {/* Sidebar Navigation */}
        <Sidebar
          collapsed={sidebarCollapsed}
          onToggleCollapsed={toggleCollapsed}
          mobileOpen={mobileOpen}
          onMobileClose={() => setMobileOpen(false)}
        />

        {/* Main Content Area — lề theo biến khung (P2-15), không số khớp tay.
            Lề đi theo cùng trạng thái thu/mở hiệu lực với sidebar;
            transition-all ở cả main lẫn aside cho cảm giác kéo mượt
            (prefers-reduced-motion đã được khối UI-16 trong index.css
            triệt tiêu transition toàn cục). */}
        <main
          className={`flex-1 min-h-screen transition-all duration-300
            ${sidebarCollapsed ? 'ml-0 md:ml-[var(--sidebar-w-collapsed)]' : 'ml-0 md:ml-[var(--sidebar-w)]'}
          `}
        >
          {routes}
        </main>
      </div>
    </SidebarContext.Provider>
  );
}

export default function App() {
  return <AppLayout />;
}
