import {
  Navigate,
  Outlet,
  RouterProvider,
  createBrowserRouter,
  useLocation,
  type RouteObject,
} from 'react-router-dom';
import { useState, useEffect, lazy, Suspense } from 'react';
import { Toaster } from 'sonner';
import MotionRoot from './components/ui/MotionRoot';
import SettingsModal from './components/SettingsModal';
import Sidebar from './components/Sidebar';
import GuestTopBar from './components/GuestTopBar';
import AppTopBar from './components/AppTopBar';
import { AuthPromptProvider } from './components/authprompt/AuthPrompt';
import RequireAuth from './components/RequireAuth';
import ScrollToTop from './components/ScrollToTop';
import AuthLoadingScreen from './components/ui/AuthLoadingScreen';
import RouteErrorPage from './components/RouteErrorPage';
import HelpBubble from './components/help/HelpBubble';
import EmailVerificationBanner from './components/EmailVerificationBanner';
import { SidebarContext } from './hooks/useSidebarContext';
import { useSidebarPreference } from './hooks/useSidebarPreference';
import { useNavPosition } from './hooks/useNavPosition';
import { useStreakTimezoneReport } from './hooks/useStreakTimezoneReport';
import { useAuthStore } from './stores/useAuthStore';

// ĐỢT 0 — BIG UPDATE (bản thử 2026-11-13): tách code theo trang.
// Mọi page của route nạp lười qua React.lazy để bundle tách chunk
// theo trang thay vì một cục; một <Suspense> duy nhất bọc bảng
// route bên dưới với fallback là màn chờ toàn trang sẵn có của app
// (AuthLoadingScreen). Cấu trúc route, guard và hành vi không đổi.
const ListPage = lazy(() => import('./pages/ListPage'));
const GuestHomePage = lazy(() => import('./pages/GuestHomePage'));
const CreatePage = lazy(() => import('./pages/CreatePage'));
const PracticePage = lazy(() => import('./pages/PracticePage'));
const LearnPage = lazy(() => import('./pages/LearnPage'));
const WordBookPage = lazy(() => import('./pages/WordBookPage'));
const DictionaryPage = lazy(() => import('./pages/DictionaryPage'));
const StudySessionPage = lazy(() => import('./pages/StudySessionPage'));
const StatsPage = lazy(() => import('./pages/StatsPage'));
const SettingsPage = lazy(() => import('./pages/SettingsPage'));
const WordChainPage = lazy(() => import('./pages/WordChainPage'));
const LoginPage = lazy(() => import('./pages/auth/LoginPage'));
const RegisterPage = lazy(() => import('./pages/auth/RegisterPage'));
const ForgotPasswordPage = lazy(() => import('./pages/auth/ForgotPasswordPage'));
const ResetPasswordPage = lazy(() => import('./pages/auth/ResetPasswordPage'));
const GuestLibraryPage = lazy(() => import('./pages/GuestLibraryPage'));
const LearnPreview = lazy(() => import('./pages/previews/LearnPreview'));
const StatsPreview = lazy(() => import('./pages/previews/StatsPreview'));
const WordChainPreview = lazy(() => import('./pages/previews/WordChainPreview'));
const ChallengeGuestGate = lazy(() => import('./pages/previews/ChallengeGuestGate'));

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

  // STREAK (2026-11-20): báo múi giờ thiết bị cho server khi đã
  // đăng nhập (chỉ khi đổi so với lần báo trước — xem hook).
  useStreakTimezoneReport();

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

  // ĐỢT 2 — BIG UPDATE (bản thử 2026-11-13): bảng route khai bằng
  // route objects của data router (appRoutes ở cuối file); layout
  // này chỉ còn đặt <Outlet/> vào ĐÚNG vị trí <Routes> cũ, vẫn bọc
  // trong cùng một <Suspense> fallback AuthLoadingScreen của đợt 0
  // nên tách code theo trang và màn chờ tải trang không đổi.
  // Chính sách truy cập giữ nguyên như khai trong appRoutes: khách
  // vào trang chủ giới thiệu, thư viện khách /articles, từ điển,
  // tạo 1 bài free (/create) và luyện bài của mình
  // (/practice/:articleId — server là trọng tài sở hữu, bài của
  // người khác → 404); /learn, /stats, /word-chain cho khách xem
  // BẢN XEM TRƯỚC dữ liệu mẫu; các route còn lại giữ RequireAuth.
  const routes = (
    <Suspense fallback={<AuthLoadingScreen message="Đang tải trang…" />}>
      <Outlet />
    </Suspense>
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
            <main>
              {/* XÁC THỰC EMAIL + AUTH-01 (15/11): dải nhắc xác thực
                  email ở đầu khu vực nội dung (chỉ tự hiện khi tài
                  khoản chưa xác thực). */}
              <EmailVerificationBanner />
              {routes}
            </main>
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
          {/* XÁC THỰC EMAIL + AUTH-01 (15/11): dải nhắc xác thực email
              ở đầu khu vực nội dung (chỉ tự hiện khi chưa xác thực). */}
          <EmailVerificationBanner />
          {routes}
        </main>
        <HelpBubble />
      </div>
      </AuthPromptProvider>
    </SidebarContext.Provider>
  );
}

/**
 * Gốc của cây route (element của route cha không đường dẫn trong
 * appRoutes): layout theo biến thể + modal Cài đặt + toast — đúng
 * ba thứ App() cũ render, không đổi thứ tự hay điều kiện.
 */
function AppRoot() {
  return (
    <>
      <AppLayout />
      {/* SETTINGS-MODAL (2026-11-04): modal Cài đặt gắn MỘT lần ở
          gốc App, trong cây router — mọi lối vào mở qua
          useSettingsModalStore; đóng thì không render gì. */}
      <SettingsModal />
      {/* ĐỢT 1 — BIG UPDATE (bản thử 2026-11-13): toast Sonner gắn
          MỘT lần ở gốc App cho MỌI biến thể layout (auth/khách/top/
          dọc). Kiểu dáng theo bản sắc hướng C: nền --surface-raised,
          chữ --text/Inter, bo góc --radius; icon thành công nhuộm
          --accent và icon lỗi nhuộm --state-error bằng khối
          [data-sonner-toast] tối thiểu trong index.css. Vị trí
          bottom-right: không che sân khấu gõ (giữa màn) cũng không
          đè ContextRail phải ở chiều cao đọc chính; richColors tắt
          để không lệch hệ màu của app. */}
      <Toaster
        position="bottom-right"
        theme="dark"
        richColors={false}
        style={
          {
            '--normal-bg': 'var(--surface-raised)',
            '--normal-border': 'rgba(255, 255, 255, 0.12)',
            '--normal-text': 'var(--text)',
            '--border-radius': 'var(--radius)',
          } as React.CSSProperties
        }
      />
    </>
  );
}

/**
 * ĐỢT 2 — BIG UPDATE (bản thử 2026-11-13): bảng route dạng OBJECTS
 * cho data router — ánh xạ 1-1 với <Routes> cũ (cùng đường dẫn,
 * cùng element, cùng guard), route cha không đường dẫn mang
 * AppRoot để layout/modal/toast bọc mọi trang như trước. Giữ
 * React.lazy của đợt 0 trong element (KHÔNG dùng route.lazy) để
 * hành vi Suspense và cách kiểm thử render trang không đổi.
 * Export để kiểm thử dựng createMemoryRouter trên cùng bảng này.
 */
export const appRoutes: RouteObject[] = [
  {
    element: <AppRoot />,
    // Trang lỗi gốc: mọi lỗi dựng trang con (gồm lỗi nạp chunk khi
    // tab cũ lệch phiên bản sau deploy) đều dồn về đây thay vì vỡ
    // màn hình mặc định (đợt dọn tồn đọng 2026-11-15).
    errorElement: <RouteErrorPage />,
    children: [
      { path: '/', element: <HomeRoute /> },
      { path: '/articles', element: <ArticlesRoute /> },
      { path: '/create', element: <CreatePage /> },
      { path: '/practice/:articleId', element: <PracticePage /> },
      {
        path: '/learn',
        element: <PreviewGate real={<LearnPage />} preview={<LearnPreview />} />,
      },
      {
        path: '/learn/words',
        element: (
          <RequireAuth>
            <WordBookPage />
          </RequireAuth>
        ),
      },
      // Từ điển MỞ CHO KHÁCH (user duyệt 2026-10-26): tra từ là dữ
      // liệu chung; lịch sử của khách lưu local, đăng nhập thì lưu
      // tài khoản. Mọi route khác giữ nguyên RequireAuth.
      { path: '/dictionary', element: <DictionaryPage /> },
      {
        path: '/learn/session/:sessionId',
        element: (
          <RequireAuth>
            <StudySessionPage />
          </RequireAuth>
        ),
      },
      {
        path: '/stats',
        element: <PreviewGate real={<StatsPage />} preview={<StatsPreview />} />,
      },
      {
        path: '/settings',
        element: (
          <RequireAuth>
            <SettingsPage />
          </RequireAuth>
        ),
      },
      {
        path: '/word-chain',
        element: <PreviewGate real={<WordChainPage />} preview={<WordChainPreview />} />,
      },
      // Đợt 2 (Mục 7): link thách đấu bất đồng bộ — bọc PreviewGate
      // như /word-chain: tài khoản vào thẳng WordChainPage với ý
      // định thử thách (id trong route), khách thấy bản mời công
      // khai ChallengeGuestGate rồi đăng nhập qua AuthPrompt.
      {
        path: '/word-chain/challenge/:id',
        element: <PreviewGate real={<WordChainPage />} preview={<ChallengeGuestGate />} />,
      },
      // Auth routes
      { path: '/login', element: <LoginPage /> },
      { path: '/register', element: <RegisterPage /> },
      { path: '/forgot-password', element: <ForgotPasswordPage /> },
      { path: '/reset-password', element: <ResetPasswordPage /> },
      { path: '*', element: <Navigate to="/" replace /> },
    ],
  },
];

/**
 * App: dựng data router MỘT lần (createBrowserRouter) và render
 * qua RouterProvider, bọc MotionRoot ở ngoài cùng. Data router là
 * nền bắt buộc để bật View Transitions trên các Link/NavLink và
 * navigate(..., { viewTransition: true }) ở thanh điều hướng.
 */
export default function App() {
  const [router] = useState(() => createBrowserRouter(appRoutes));
  return (
    <MotionRoot>
      <RouterProvider router={router} />
    </MotionRoot>
  );
}
