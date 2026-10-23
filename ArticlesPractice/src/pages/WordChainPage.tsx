/**
 * WordChainPage — main page component for the Word Chain module
 * Renders at route /word-chain
 * Manages 8 sub-screens via Zustand store
 * Spec: Section 8.1
 */

import { useEffect, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { useWordChainStore } from '../stores/wordChainStore';
import { useAuthStore } from '../stores/useAuthStore';
import NavBar from '../components/wordchain/NavBar';
import ConnectionStatusBar from '../components/wordchain/ConnectionStatusBar';
import LoginScreen from '../components/wordchain/LoginScreen';
import LobbyScreen from '../components/wordchain/LobbyScreen';
import QueueScreen from '../components/wordchain/QueueScreen';
import GameScreen from '../components/wordchain/GameScreen';
import ResultsScreen from '../components/wordchain/ResultsScreen';
import ReadingScreen from '../components/wordchain/ReadingScreen';
import ProfileScreen from '../components/wordchain/ProfileScreen';
import CustomRoomScreen from '../components/wordchain/CustomRoomScreen';
import CustomLobbyScreen from '../components/wordchain/CustomLobbyScreen';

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
      case 'reading':
        return <ReadingScreen />;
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

  return (
    <div className="min-h-screen">
      <NavBar />
      {/* P1-12: dải trạng thái kết nối dùng chung cho mọi màn hình game
          (sảnh, chờ ghép, phòng, trong trận, kết quả…). Màn 'login' dự
          phòng không có vòng đời socket nên không hiện. */}
      {screen !== 'login' && <ConnectionStatusBar />}
      {renderScreen()}
    </div>
  );
}
