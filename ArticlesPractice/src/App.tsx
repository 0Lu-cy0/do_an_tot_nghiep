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
import SettingsModal from './components/SettingsModal';
import WordChainPage from './pages/WordChainPage';
import LoginPage from './pages/auth/LoginPage';
import RegisterPage from './pages/auth/RegisterPage';
import ForgotPasswordPage from './pages/auth/ForgotPasswordPage';
import ResetPasswordPage from './pages/auth/ResetPasswordPage';
import Sidebar from './components/Sidebar';
import GuestTopBar from './components/GuestTopBar';
import AppTopBar from './components/AppTopBar';
import GuestLibraryPage from './pages/GuestLibraryPage';
import LearnPreview from './pages/previews/LearnPreview';
import StatsPreview from './pages/previews/StatsPreview';
import WordChainPreview from './pages/previews/WordChainPreview';
import ChallengeGuestGate from './pages/previews/ChallengeGuestGate';
import { AuthPromptProvider } from './components/authprompt/AuthPrompt';
import RequireAuth from './components/RequireAuth';
import ScrollToTop from './components/ScrollToTop';
import AuthLoadingScreen from './components/ui/AuthLoadingScreen';
import HelpBubble from './components/help/HelpBubble';
import { SidebarContext } from './hooks/useSidebarContext';
import { useSidebarPreference } from './hooks/useSidebarPreference';
import { useNavPosition } from './hooks/useNavPosition';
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

/** '/articles' — thư viện theo danh tính: tài khoản về thư viện
 *  thật ở '/', khách vào GuestLibraryPage (bài free + bài mẫu). */
function ArticlesRoute() {
  const account = useAuthStore((state) => state.account);
  const isLoading = useAuthStore((state) => state.isLoading);

  if (isLoading) return <AuthLoadingScreen />;
  return account ? <Navigate to="/" replace /> : <GuestLibraryPage />;
}

/**
 * Cổng xem trước (đợt TRẢI NGHIỆM KHÁCH): route tính năng có bản
 * xem trước cho khách — đang kiểm tra phiên → màn chờ; có tài
 * khoản → trang thật; khách → bản preview dữ liệu mẫu. Áp cho
 * /learn, /stats, /word-chain. Các route con buộc tài khoản
 * (/learn/words, /learn/session/:id, /settings…) vẫn RequireAuth.
 */
function PreviewGate({
  real,
  preview,
}: {
  real: React.ReactNode;
  preview: React.ReactNode;
}) {
  const account = useAuthStore((state) => state.account);
  const isLoading = useAuthStore((state) => state.isLoading);

  if (isLoading) return <AuthLoadingScreen />;
  return <>{account ? real : preview}</>;
}

function AppLayout() {
  const location = useLocation();
  const account = useAuthStore((state) => state.account);
  const isAuthLoading = useAuthStore((state) => state.isLoading);
  const [mobileOpen, setMobileOpen] = useState(false);
  const isPracticePage = location.pathname.startsWith('/practice/');
  // Thu/mở sidebar: user tự bấm nút ở chân sidebar thì theo lựa chọn
  // của user ở mọi trang; chưa từng bấm thì giữ hành vi cũ (trang
  // luyện tự thu rail). Xem hooks/useSidebarPreference.ts.
  const { collapsed: sidebarCollapsed, toggleCollapsed } = useSidebarPreference(isPracticePage);
  // Vị trí thanh điều hướng (Cài đặt → Giao diện, khóa riêng
  // app:navPosition): chỉ đổi KHUNG của nhánh đã đăng nhập bên
  // dưới — nhánh auth/khách giữ nguyên.
  const { position: navPosition } = useNavPosition();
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
  // Chính sách truy cập (đợt TRẢI NGHIỆM KHÁCH 2026-10-26): khách
  // vào trang chủ giới thiệu, thư viện khách /articles, từ điển,
  // tạo 1 bài free (/create) và luyện bài của mình
  // (/practice/:articleId — server là trọng tài sở hữu, bài của
  // người khác → 404); /learn, /stats, /word-chain cho khách xem
  // BẢN XEM TRƯỚC dữ liệu mẫu; các route còn lại giữ RequireAuth.
  const routes = (
    <Routes>
      <Route path="/" element={<HomeRoute />} />
      <Route path="/articles" element={<ArticlesRoute />} />
      <Route path="/create" element={<CreatePage />} />
      <Route path="/practice/:articleId" element={<PracticePage />} />
      <Route
        path="/learn"
        element={<PreviewGate real={<LearnPage />} preview={<LearnPreview />} />}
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
        element={<PreviewGate real={<StatsPage />} preview={<StatsPreview />} />}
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
        element={<PreviewGate real={<WordChainPage />} preview={<WordChainPreview />} />}
      />
      {/* Đợt 2 (Mục 7): link thách đấu bất đồng bộ — bọc PreviewGate
          như /word-chain: tài khoản vào thẳng WordChainPage với ý
          định thử thách (id trong route), khách thấy bản mời công
          khai ChallengeGuestGate rồi đăng nhập qua AuthPrompt. */}
      <Route
        path="/word-chain/challenge/:id"
        element={<PreviewGate real={<WordChainPage />} preview={<ChallengeGuestGate />} />}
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
        <AuthPromptProvider>
          <ScrollToTop />
          <div className="min-h-screen bg-[var(--bg)]">{routes}</div>
        </AuthPromptProvider>
      </SidebarContext.Provider>
    );
  }

  // Layout khách (đợt TRẢI NGHIỆM KHÁCH): không account và đã kiểm
  // tra phiên xong → GuestTopBar + main full-width, KHÔNG sidebar.
  // Đang isLoading thì giữ layout sidebar như cũ để không chớp khung
  // khách trước khi biết phiên (HomeRoute/PreviewGate cũng đang chờ).
  if (!account && !isAuthLoading) {
    return (
      <SidebarContext.Provider value={{ mobileOpen, setMobileOpen }}>
        <AuthPromptProvider>
          <ScrollToTop />
          <div className="min-h-screen bg-[var(--bg)]">
            <GuestTopBar />
            <main>{routes}</main>
            {/* Bong bóng trợ giúp GĐ0: gắn ở nhánh khách + đã đăng
                nhập, KHÔNG gắn ở nhánh auth routes phía trên. Đặt
                ngoài <main> để không ảnh hưởng layout. */}
            <HelpBubble />
          </div>
        </AuthPromptProvider>
      </SidebarContext.Provider>
    );
  }

  // Biến thể 'top' (đợt VỊ TRÍ THANH ĐIỀU HƯỚNG): thanh ngang
  // AppTopBar sticky ở đỉnh + main full-width không lề; Sidebar chỉ
  // còn là drawer (drawerOnly) mở từ hamburger của AppHeader như
  // trên mobile — không nút thu/mở, không lề nội dung.
  if (navPosition === 'top') {
    return (
      <SidebarContext.Provider value={{ mobileOpen, setMobileOpen }}>
        <AuthPromptProvider>
          <ScrollToTop />
          <div className="min-h-screen bg-[var(--bg)]">
            <AppTopBar />
            <Sidebar
              drawerOnly
              mobileOpen={mobileOpen}
              onMobileClose={() => setMobileOpen(false)}
            />
            <main>{routes}</main>
            <HelpBubble />
          </div>
        </AuthPromptProvider>
      </SidebarContext.Provider>
    );
  }

  // Biến thể dọc 'left' (nguyên trạng) / 'right' (bản gương): cùng
  // cấu trúc flex, chỉ khác phía neo của Sidebar và phía lề của main.
  const isRight = navPosition === 'right';
  return (
    <SidebarContext.Provider value={{ mobileOpen, setMobileOpen }}>
      <AuthPromptProvider>
      <ScrollToTop />
      <div className="flex min-h-screen bg-[var(--bg)]">
        {/* Sidebar Navigation */}
        <Sidebar
          side={isRight ? 'right' : 'left'}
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
            ${isRight
              ? (sidebarCollapsed ? 'mr-0 md:mr-[var(--sidebar-w-collapsed)]' : 'mr-0 md:mr-[var(--sidebar-w)]')
              : (sidebarCollapsed ? 'ml-0 md:ml-[var(--sidebar-w-collapsed)]' : 'ml-0 md:ml-[var(--sidebar-w)]')}
          `}
        >
          {routes}
        </main>
        <HelpBubble />
      </div>
      </AuthPromptProvider>
    </SidebarContext.Provider>
  );
}

export default function App() {
  return (
    <>
      <AppLayout />
      {/* SETTINGS-MODAL (2026-11-04): modal Cài đặt gắn MỘT lần ở
          gốc App, trong cây router — mọi lối vào mở qua
          useSettingsModalStore; đóng thì không render gì. */}
      <SettingsModal />
    </>
  );
}
