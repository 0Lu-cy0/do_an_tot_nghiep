/**
 * WordChainPage — main page component for the Word Chain module
 * Renders at route /word-chain
 * Manages 8 sub-screens via Zustand store
 * Spec: Section 8.1
 */

import { useEffect } from 'react';
import { useWordChainStore } from '../stores/wordChainStore';
import { useAuthStore } from '../stores/useAuthStore';
import NavBar from '../components/wordchain/NavBar';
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
  const accountId = useAuthStore((s) => s.account?.id ?? null);

  // Nạp hồ sơ game theo danh tính HIỆN TẠI (loadUser tự rẽ nhánh:
  // tài khoản → hồ sơ liên kết, khách → hồ sơ khách). accountId đổi —
  // đăng nhập, đăng xuất, hay đổi tài khoản — thì nạp lại để màn hình
  // chuyển đúng hồ sơ, không kẹt ở danh tính trước.
  useEffect(() => {
    loadUser();
  }, [loadUser, accountId]);

  // Cleanup socket on unmount
  const disconnectSocket = useWordChainStore((s) => s.disconnectSocket);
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
      {renderScreen()}
    </div>
  );
}
