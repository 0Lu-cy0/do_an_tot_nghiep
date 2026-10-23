/**
 * WordChainPage — main page component for the Word Chain module
 * Renders at route /word-chain
 * Manages 7 sub-screens via Zustand store (màn 'reading' đã bỏ khỏi
 * module theo quyết định P2-13 của user)
 * Spec: Section 8.1
 */

import { useEffect, useRef, type CSSProperties } from 'react';
import { useNavigate } from 'react-router-dom';
import { useWordChainStore } from '../stores/wordChainStore';
import { useAuthStore } from '../stores/useAuthStore';
import { useSidebar } from '../hooks/useSidebarContext';
import NavBar from '../components/wordchain/NavBar';
import ConnectionStatusBar from '../components/wordchain/ConnectionStatusBar';
import { IconLink, IconMenu } from '../components/wordchain/icons';
import LoginScreen from '../components/wordchain/LoginScreen';
import LobbyScreen from '../components/wordchain/LobbyScreen';
import QueueScreen from '../components/wordchain/QueueScreen';
import GameScreen from '../components/wordchain/GameScreen';
import ResultsScreen from '../components/wordchain/ResultsScreen';
import ProfileScreen from '../components/wordchain/ProfileScreen';
import CustomRoomScreen from '../components/wordchain/CustomRoomScreen';
import CustomLobbyScreen from '../components/wordchain/CustomLobbyScreen';

/**
 * Token thị giác CỤC BỘ của module Nối Từ (P2-4) — khai báo tại gốc
 * trang để mọi màn hình con dùng chung qua biến CSS, thay cho việc rải
 * class emerald/teal khắp nơi như trước:
 * - --wc-accent*: emerald — màu định danh module (dạng đặc + dạng RGB
 *   để dùng kèm độ mờ). --wc-accent-text bám token toàn app
 *   --accent-emerald (index.css) để module không lệch hệ chung.
 * - --wc-accent2*: teal — màu phụ đi cặp trong gradient định danh.
 * - Hai mức bề rộng container DUY NHẤT của module: rộng (sảnh, trong
 *   trận, kết quả, hồ sơ — bám --container-content của app) và hẹp
 *   (form/phòng: đăng nhập dự phòng, tạo/vào phòng, phòng chờ).
 * Màu chế độ (violet cho Phòng riêng, amber cho Học từ mới) là màu
 * NGỮ NGHĨA theo chế độ, không thuộc token định danh này.
 */
const WC_TOKENS = {
  '--wc-accent': '#10b981',
  '--wc-accent-rgb': '16 185 129',
  '--wc-accent-strong': '#059669',
  '--wc-accent-strong-rgb': '5 150 105',
  '--wc-accent-text': 'var(--accent-emerald)',
  '--wc-accent-text-rgb': '52 211 153',
  '--wc-accent-text-soft': '#6ee7b7',
  '--wc-accent-deep-rgb': '6 78 59',
  '--wc-accent2': '#14b8a6',
  '--wc-accent2-rgb': '20 184 166',
  '--wc-accent2-strong': '#0d9488',
  '--wc-accent2-text': '#2dd4bf',
  '--wc-accent2-deep-rgb': '19 78 74',
  '--wc-container-wide': 'var(--container-content)',
  '--wc-container-narrow': '28rem',
} as CSSProperties;

export default function WordChainPage() {
  const screen = useWordChainStore((s) => s.screen);
  const loadUser = useWordChainStore((s) => s.loadUser);
  const disconnectSocket = useWordChainStore((s) => s.disconnectSocket);
  const accountId = useAuthStore((s) => s.account?.id ?? null);
  const navigate = useNavigate();

  // Nạp hồ sơ game của tài khoản HIỆN TẠI. accountId đổi — đăng nhập
  // hay đổi tài khoản — thì nạp lại để màn hình chuyển đúng hồ sơ liên
  // kết, không kẹt ở danh tính trước. Không có tài khoản thì loadUser
  // trả false ngay (chính sách mức chặt), màn hình dự phòng hiển thị.
  useEffect(() => {
    loadUser();
  }, [loadUser, accountId]);

  // Đang ở trang mà phiên tài khoản mất (đăng xuất ở tab khác, phiên bị
  // thu hồi khi đổi mật khẩu...): ngắt socket game ngay và đưa về trang
  // đăng nhập, mang theo điểm quay lại /word-chain. Chỉ kích hoạt khi
  // accountId chuyển từ có → null, không chạy ở lần mount đầu (route đã
  // nằm sau guard nên khách không tới được đây từ đầu).
  const prevAccountIdRef = useRef<string | null>(accountId);
  useEffect(() => {
    const prevAccountId = prevAccountIdRef.current;
    prevAccountIdRef.current = accountId;
    if (prevAccountId && !accountId) {
      disconnectSocket();
      navigate('/login', { state: { from: '/word-chain' } });
    }
  }, [accountId, disconnectSocket, navigate]);

  // Cleanup socket on unmount
  useEffect(() => {
    return () => {
      disconnectSocket();
    };
  }, [disconnectSocket]);

  const renderScreen = () => {
    switch (screen) {
      case 'login':
        return <LoginScreen />;
      case 'lobby':
        return <LobbyScreen />;
      case 'queue':
        return <QueueScreen />;
      case 'game':
        return <GameScreen />;
      case 'results':
        return <ResultsScreen />;
      case 'profile':
        return <ProfileScreen />;
      case 'custom-room':
        return <CustomRoomScreen />;
      case 'custom-lobby':
        return <CustomLobbyScreen />;
      default:
        return <LoginScreen />;
    }
  };

  const { mobileOpen, setMobileOpen } = useSidebar();

  return (
    <div className="min-h-screen" style={WC_TOKENS}>
      {/* P1-20 (phần WordChainPage): trang game không dùng AppHeader như
          các trang khác nên trước đây ở mobile KHÔNG có cách mở menu
          điều hướng của app. Thanh rút gọn này chỉ hiện trên mobile
          (md:hidden), dính trên cùng, và hiện ở MỌI màn hình game — kể
          cả trong trận khi NavBar của module đang ẩn. Trên desktop
          sidebar luôn hiện nên không cần. */}
      <div className="md:hidden sticky top-0 z-40 border-b border-white/5 bg-[#0d0d1a]/90 backdrop-blur-xl">
        <div className="px-4 py-2 flex items-center gap-2">
          <button
            type="button"
            onClick={() => setMobileOpen(true)}
            aria-label="Mở menu điều hướng"
            aria-expanded={mobileOpen}
            className="w-10 h-10 -ml-2 rounded-lg bg-white/5 hover:bg-white/10 text-white/70 hover:text-white flex items-center justify-center transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--wc-accent)]"
          >
            <IconMenu className="w-5 h-5" />
          </button>
          <span className="flex items-center gap-2 font-semibold text-white">
            <IconLink className="w-5 h-5 text-[var(--wc-accent-text)]" />
            Nối Từ
          </span>
        </div>
      </div>
      <NavBar />
      {/* P1-12: dải trạng thái kết nối dùng chung cho mọi màn hình game
          (sảnh, chờ ghép, phòng, trong trận, kết quả…). Màn 'login' dự
          phòng không có vòng đời socket nên không hiện. */}
      {screen !== 'login' && <ConnectionStatusBar />}
      {renderScreen()}
    </div>
  );
}
