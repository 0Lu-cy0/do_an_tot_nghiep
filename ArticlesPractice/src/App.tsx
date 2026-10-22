import { Routes, Route, Navigate, useLocation } from 'react-router-dom';
import { useState, useEffect } from 'react';
import { createId } from '@paralleldrive/cuid2';
import ListPage from './pages/ListPage';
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
import { SidebarContext } from './hooks/useSidebarContext';
import { useAuthStore, ACCOUNT_SESSION_HINT_KEY } from './stores/useAuthStore';

function AppLayout() {
  const location = useLocation();
  const [mobileOpen, setMobileOpen] = useState(false);
  const isPracticePage = location.pathname.startsWith('/practice/');
  const checkSession = useAuthStore((s) => s.checkSession);

  // Check auth session on mount (FR-03, AC-04)
  useEffect(() => {
    checkSession();
  }, [checkSession]);

  // Initialize Guest ID on mount if it doesn't exist.
  // FE-09: the id (and its display name) are saved to localStorage IMMEDIATELY,
  // before the registration POST. Previously the id was only saved after a
  // successful POST, so StrictMode double-mount / two tabs could create two
  // different guest profiles, and a failed POST meant every reload created a
  // new orphan profile on the server. Registration is retried on later loads
  // (tracked by 'app:guestRegisteredFor') until it succeeds for this same id.
  useEffect(() => {
    // Impl-11: đăng ký một hồ sơ khách và lưu guest JWT server cấp vào
    // localStorage ('app:guestToken') để wordChainStore gửi kèm trong
    // handshake khi kết nối Socket.IO — game-server (WC-01) chỉ tin token
    // này hoặc cookie auth_token, không tin userId client tự khai nữa.
    // Token KHÔNG bao giờ được log ra console.
    async function registerGuestProfile(
      idToRegister: string,
      nameToRegister: string,
    ): Promise<'ok' | 'forbidden' | 'conflict' | 'error'> {
      try {
        const res = await fetch('/api/wordchain/users', {
          method: 'POST',
          credentials: 'include',
          headers: {
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            id: idToRegister,
            displayName: nameToRegister,
            avatar: '👤',
          }),
        });

        if (res.ok) {
          const data = await res.json().catch(() => null);
          if (data?.token) {
            localStorage.setItem('app:guestToken', data.token);
          } else {
            // token = null nghĩa là hồ sơ thuộc tài khoản thật (WC-17):
            // phiên nằm ở cookie, xoá guest token cũ để socket không gửi
            // nhầm danh tính khách thay cho tài khoản.
            localStorage.removeItem('app:guestToken');
          }
          localStorage.setItem('app:guestRegisteredFor', idToRegister);
          return 'ok';
        }
        if (res.status === 403) return 'forbidden';
        if (res.status === 409) {
          // Profile with this id already exists on the server (e.g. created by
          // a concurrent mount) — treat as registered, do not retry forever.
          localStorage.setItem('app:guestRegisteredFor', idToRegister);
          return 'conflict';
        }
        // Keep the saved id; the next load retries registration with it
        // instead of creating yet another profile.
        console.error('[Guest ID] Failed to register guest profile:', await res.text());
        return 'error';
      } catch (err) {
        console.error('[Guest ID] Error registering guest profile:', err);
        return 'error';
      }
    }

    async function initGuestId() {
      // Tích hợp auth: KHÔNG đăng ký khách khi trình duyệt đang có phiên
      // TÀI KHOẢN. Trước đây initGuestId chạy vô điều kiện — POST /users
      // mang theo cookie tài khoản khiến server resolve hồ sơ tài khoản
      // rồi GHI ĐÈ display_name/avatar của nó bằng tên 'Khách_xxxx' +
      // avatar '👤' của khách (đây là gốc rễ lỗi "đăng nhập rồi bị hồ sơ
      // đổi tên"). Cơ chế: chỉ khi localStorage có ACCOUNT_SESSION_HINT_KEY
      // (store auth ghi lúc login/register thành công) mới kiểm tra —
      // đọc trạng thái từ useAuthStore, gọi checkSession() nếu store chưa
      // có account (chấp nhận thêm một lần gọi /me lúc khởi động, đổi lại
      // quyết định dựa trên phiên đã verify ở server chứ không đoán).
      // account != null → bỏ qua toàn bộ đăng ký khách. Không có hint →
      // hành vi khách nguyên trạng bên dưới.
      try {
        if (localStorage.getItem(ACCOUNT_SESSION_HINT_KEY)) {
          if (!useAuthStore.getState().account) {
            await useAuthStore.getState().checkSession();
          }
          if (useAuthStore.getState().account) return;
        }
      } catch {
        // Lỗi đọc/kiểm tra trạng thái phiên không được chặn luồng khách —
        // rơi xuống hành vi mặc định bên dưới.
      }

      let guestId = localStorage.getItem('app:guestId');
      let displayName = localStorage.getItem('app:guestName') || '';
      if (!guestId) {
        guestId = createId();
        const randomNum = Math.floor(1000 + Math.random() * 9000);
        displayName = `Khách_${randomNum}`;
        // Save FIRST — before any await — so a concurrent mount/tab reuses it.
        localStorage.setItem('app:guestId', guestId);
        localStorage.setItem('app:guestName', displayName);
      }
      if (!displayName) {
        const randomNum = Math.floor(1000 + Math.random() * 9000);
        displayName = `Khách_${randomNum}`;
        localStorage.setItem('app:guestName', displayName);
      }

      // Already registered for this exact id — nothing to do, UNLESS this
      // browser registered under the pre-Impl-11 frontend and never saved a
      // guest token. In that case: account sessions keep working via cookie
      // (skip), while guests re-register once to obtain a token (the server
      // resolves their profile from the still-valid guest cookie; an expired
      // cookie falls into the 403 recovery below).
      if (localStorage.getItem('app:guestRegisteredFor') === guestId) {
        if (localStorage.getItem('app:guestToken')) return;
        try {
          const me = await fetch('/api/auth/me', { credentials: 'include' });
          if (me.ok) return; // phiên tài khoản — socket dùng cookie
        } catch {
          // Coi như khách và thử đăng ký lại ở dưới.
        }
      }

      const result = await registerGuestProfile(guestId, displayName);
      if (result === 'ok') {
        // Không log guestId/tên khách — định danh phiên không thuộc về console.
        console.log('[Guest ID] Registered new guest profile');
        return;
      }

      if (result === 'forbidden') {
        // Impl-11 — khách legacy: id đã tồn tại trên server nhưng trình duyệt
        // không còn token/cookie chứng minh quyền sở hữu (phiên từ trước
        // WC-01) nên server trả 403 chống chiếm hồ sơ. Thay vì kẹt vĩnh viễn
        // với hồ sơ cũ không dùng được, tự tạo hồ sơ MỚI (id + tên mới),
        // lưu thay thế ngay và đăng ký lại đúng một lần.
        const newGuestId = createId();
        const newDisplayName = `Khách_${Math.floor(1000 + Math.random() * 9000)}`;
        localStorage.setItem('app:guestId', newGuestId);
        localStorage.setItem('app:guestName', newDisplayName);
        localStorage.removeItem('app:guestRegisteredFor');
        localStorage.removeItem('app:guestToken');
        const retry = await registerGuestProfile(newGuestId, newDisplayName);
        if (retry === 'ok') {
          console.log('[Guest ID] Legacy guest profile replaced with a new one');
        }
      }
      // 'conflict' đã được đánh dấu registered trong helper; 'error' giữ
      // nguyên id đã lưu để lần tải sau thử lại với cùng id (FE-09).
    }
    initGuestId();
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
            FE-14 decision: guest mode is an intentional product flow (guest
            profile is auto-created above and the backend authenticates guests
            via cookie / X-Guest-Id), so there is deliberately NO auth guard on
            the main routes — guests must keep reaching /, /create, /practice,
            /stats, /settings and /word-chain exactly as before. Only actions
            that truly need an account are handled inside their own pages.
          */}
          <Routes>
            <Route path="/" element={<ListPage />} />
            <Route path="/create" element={<CreatePage />} />
            <Route path="/practice/:articleId" element={<PracticePage />} />
            <Route path="/stats" element={<StatsPage />} />
            <Route path="/settings" element={<SettingsPage />} />
            <Route path="/word-chain" element={<WordChainPage />} />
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
