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
import { useAuthStore } from './stores/useAuthStore';

function AppLayout() {
  const location = useLocation();
  const [mobileOpen, setMobileOpen] = useState(false);
  const isPracticePage = location.pathname.startsWith('/practice/');
  const checkSession = useAuthStore((s) => s.checkSession);

  // Check auth session on mount (FR-03, AC-04)
  useEffect(() => {
    checkSession();
  }, [checkSession]);

  // Initialize Guest ID on mount if it doesn't exist
  useEffect(() => {
    async function initGuestId() {
      let guestId = localStorage.getItem('app:guestId');
      if (!guestId) {
        guestId = createId();
        const randomNum = Math.floor(1000 + Math.random() * 9000);
        const displayName = `Guest_${randomNum}`;
        const avatar = '👤';

        try {
          const res = await fetch('/api/wordchain/users', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({
              id: guestId,
              displayName,
              avatar,
            }),
          });

          if (res.ok) {
            localStorage.setItem('app:guestId', guestId);
            console.log(`[Guest ID] Registered new guest profile: ${guestId} (${displayName})`);
          } else {
            console.error('[Guest ID] Failed to register guest profile:', await res.text());
          }
        } catch (err) {
          console.error('[Guest ID] Error registering guest profile:', err);
        }
      }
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
