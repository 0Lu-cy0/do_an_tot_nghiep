/**
 * WordChainPage — main page component for the Word Chain module
 * Renders at route /word-chain
 * Manages 7 sub-screens via Zustand store (màn 'reading' đã bỏ khỏi
 * module theo quyết định P2-13 của user)
 * Spec: Section 8.1
 */

import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { useWordChainStore, type Screen } from '../stores/wordChainStore';
import { useAuthStore } from '../stores/useAuthStore';
import { useSidebar } from '../hooks/useSidebarContext';
import { useNavPositionStore } from '../hooks/useNavPosition';
import { useSettingsStore } from '../hooks/useSettings';
import Spinner from '../components/ui/Spinner';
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
import ChallengeScreen from '../components/wordchain/ChallengeScreen';

/**
 * Token thị giác CỤC BỘ của module Nối Từ (P2-4) — khai báo tại gốc
 * trang để mọi màn hình con dùng chung qua biến CSS, thay cho việc rải
 * class emerald/teal khắp nơi như trước:
 * - --wc-accent*: emerald — màu định danh module (dạng đặc + dạng RGB
 *   để dùng kèm độ mờ). --wc-accent-text bám token toàn app
 *   --state-correct (index.css) để module không lệch hệ chung.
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
  '--wc-accent-text': 'var(--state-correct)',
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

/**
 * THEME NEO (2026-11-16): bộ token định danh module ở theme
 * neo-brutalism — mint/lavender KẸO thay emerald/teal, và các biến
 * *-text/*-deep chuyển sang tông ĐẬM ĐỌC ĐƯỢC TRÊN NỀN KEM (bản thử
 * đã duyệt: nút module nền mint/lavender chữ mực do tầng cấu trúc
 * neo trong index.css lật thang chữ trắng). Token khai bằng inline
 * style nên tầng CSS [data-theme] không ghi đè được — trang tự chọn
 * bộ token theo theme đang hiệu lực; theme classic dùng WC_TOKENS
 * NGUYÊN TRẠNG, không đổi một pixel. Logic game không liên quan.
 */
const WC_TOKENS_NEO = {
  '--wc-accent': '#57D99A',
  '--wc-accent-rgb': '87 217 154',
  '--wc-accent-strong': '#2FBF8F',
  '--wc-accent-strong-rgb': '47 191 143',
  '--wc-accent-text': '#0B7A55',
  '--wc-accent-text-rgb': '11 122 85',
  '--wc-accent-text-soft': '#0E9F6E',
  '--wc-accent-deep-rgb': '87 217 154',
  '--wc-accent2': '#B3A4FF',
  '--wc-accent2-rgb': '179 164 255',
  '--wc-accent2-strong': '#8F7BFF',
  '--wc-accent2-text': '#5B4BC4',
  '--wc-accent2-deep-rgb': '179 164 255',
  '--wc-container-wide': 'var(--container-content)',
  '--wc-container-narrow': '28rem',
} as CSSProperties;

/**
 * Cổng "Nối Từ cần có tài khoản" (màn 'login') chỉ được phép hiện khi
 * lần nạp hồ sơ đầu tiên đã có KẾT CỤC. Trước đây trang render thẳng
 * theo `screen` của store — mà screen khởi tạo là 'login' và chỉ đổi
 * sang 'lobby' khi loadUser fetch xong — nên người đã đăng nhập vẫn
 * thoáng thấy cổng trong lúc hồ sơ đang tải (nháy màn hình). Trong cửa
 * sổ đó phải hiện trạng thái đang tải trung tính. Cổng chỉ hiện khi:
 * phiên đã xác thực xong VÀ (không có tài khoản — khách, lớp an toàn
 * cuối sau RequireAuth — hoặc lần nạp đã kết thúc mà vẫn ở màn 'login':
 * không có hồ sơ liên kết / nạp lỗi; khi đó nút "Thử tải lại hồ sơ"
 * trong cổng là đường xử lý đúng).
 */
export function isWordChainGateLoading(args: {
  screen: Screen;
  authLoading: boolean;
  hasAccount: boolean;
  profileSettled: boolean;
}): boolean {
  if (args.screen !== 'login') return false;
  if (args.authLoading) return true;
  return args.hasAccount && !args.profileSettled;
}

/**
 * Trạng thái chờ trung tính thay cho cổng trong lúc nạp hồ sơ lần đầu:
 * cùng khung hình học với LoginScreen (min-h-[80vh], căn giữa) và dùng
 * Spinner dùng chung của app — không mang nội dung tài khoản/đăng nhập
 * nào để người dùng không hiểu nhầm mình đã bị đăng xuất.
 */
function WordChainGateLoading() {
  return (
    <div
      className="flex min-h-[80vh] items-center justify-center p-4"
      role="status"
      aria-label="Đang tải hồ sơ Nối Từ"
    >
      <div className="flex flex-col items-center gap-4 text-center">
        <Spinner size="lg" />
        <p className="text-sm text-gray-400">Đang tải hồ sơ Nối Từ…</p>
      </div>
    </div>
  );
}

export default function WordChainPage() {
  const screen = useWordChainStore((s) => s.screen);
  const loadUser = useWordChainStore((s) => s.loadUser);
  const disconnectSocket = useWordChainStore((s) => s.disconnectSocket);
  const setPendingChallengeId = useWordChainStore((s) => s.setPendingChallengeId);
  const pendingChallengeId = useWordChainStore((s) => s.pendingChallengeId);
  const setScreen = useWordChainStore((s) => s.setScreen);
  const accountId = useAuthStore((s) => s.account?.id ?? null);
  const authLoading = useAuthStore((s) => s.isLoading);
  const navigate = useNavigate();
  // Đợt 2 (Mục 7): route /word-chain/challenge/:id dùng CHUNG trang
  // này với ý định thử thách — id lấy từ route params (route thường
  // /word-chain không có param này).
  const { id: challengeRouteId } = useParams<{ id?: string }>();

  // Kết cục của lần nạp hồ sơ do CHÍNH effect dưới đây khởi đầu (nạp
  // lần đầu khi vào trang / nạp lại khi accountId đổi). Trang tự theo
  // dõi trạng thái này thay vì sửa store: khi promise của loadUser
  // settle (thành công, không có hồ sơ, hay lỗi) thì lần nạp coi như
  // xong — trước thời điểm đó, nếu đang ở màn 'login' và có tài khoản
  // thì hiện trạng thái đang tải thay vì cổng (xem isWordChainGateLoading).
  const [profileSettled, setProfileSettled] = useState(false);

  // Nạp hồ sơ game của tài khoản HIỆN TẠI. accountId đổi — đăng nhập
  // hay đổi tài khoản — thì nạp lại để màn hình chuyển đúng hồ sơ liên
  // kết, không kẹt ở danh tính trước. Không có tài khoản thì loadUser
  // trả false ngay (chính sách mức chặt), màn hình dự phòng hiển thị.
  useEffect(() => {
    let cancelled = false;
    setProfileSettled(false);
    const settle = () => {
      if (!cancelled) setProfileSettled(true);
    };
    loadUser().then(settle, settle);
    return () => {
      cancelled = true;
    };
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

  // Đợt 2: ghi nhận ý định thử thách từ route vào store (store giữ
  // pendingChallengeId để ChallengeScreen / handler lỗi dùng). Rời
  // trang thì xoá ý định để lần vào /word-chain thường sau không bị
  // kéo lại vào màn thử thách cũ.
  useEffect(() => {
    if (challengeRouteId) setPendingChallengeId(challengeRouteId);
    return () => {
      setPendingChallengeId(null);
    };
  }, [challengeRouteId, setPendingChallengeId]);

  // Đợt 2: hồ sơ game đã nạp xong (màn đang là 'lobby' do loadUser
  // chốt) mà có ý định thử thách → mở màn 'challenge' đúng MỘT lần
  // cho mỗi id. Sau đó người dùng tự do rời màn (về sảnh, vào ván)
  // mà effect không kéo lại — mốc đã xử lý giữ trong ref.
  const handledChallengeIdRef = useRef<string | null>(null);
  useEffect(() => {
    if (!challengeRouteId || !pendingChallengeId) return;
    if (handledChallengeIdRef.current === challengeRouteId) return;
    if (!profileSettled || !accountId) return;
    if (screen !== 'lobby') return;
    handledChallengeIdRef.current = challengeRouteId;
    setScreen('challenge');
  }, [challengeRouteId, pendingChallengeId, profileSettled, accountId, screen, setScreen]);

  // Cleanup socket on unmount
  useEffect(() => {
    return () => {
      disconnectSocket();
    };
  }, [disconnectSocket]);

  const renderScreen = () => {
    switch (screen) {
      case 'login':
        // Chưa có kết cục nạp hồ sơ lần đầu (hoặc phiên còn đang xác
        // thực) thì hiện trạng thái đang tải trung tính — cổng "cần có
        // tài khoản" chỉ hiện khi đã chắc chắn không vào được sảnh.
        return isWordChainGateLoading({
          screen,
          authLoading,
          hasAccount: !!accountId,
          profileSettled,
        }) ? (
          <WordChainGateLoading />
        ) : (
          <LoginScreen />
        );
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
      case 'challenge':
        return <ChallengeScreen />;
      default:
        return <LoginScreen />;
    }
  };

  const { mobileOpen, setMobileOpen } = useSidebar();
  // Đợt VỊ TRÍ THANH ĐIỀU HƯỚNG: ở chế độ 'top', AppTopBar (sticky,
  // z-sidebar 40) chiếm đỉnh — thanh rút gọn mobile này (z-40) phải
  // offset xuống dưới nó, cùng quy tắc với wrapper sticky của
  // PracticePage; 'left'/'right' giữ top-0.
  const navPosition = useNavPositionStore((s) => s.position);
  // THEME NEO (2026-11-16): chọn bộ token định danh theo theme —
  // classic giữ WC_TOKENS nguyên trạng.
  const theme = useSettingsStore((s) => s.settings.theme);

  return (
    <div className="min-h-screen" style={theme === 'neo' ? WC_TOKENS_NEO : WC_TOKENS}>
      {/* P1-20 (phần WordChainPage): trang game không dùng AppHeader như
          các trang khác nên trước đây ở mobile KHÔNG có cách mở menu
          điều hướng của app. Thanh rút gọn này chỉ hiện trên mobile
          (md:hidden), dính trên cùng, và hiện ở MỌI màn hình game — kể
          cả trong trận khi NavBar của module đang ẩn. Trên desktop
          sidebar luôn hiện nên không cần. */}
      <div className={`md:hidden sticky ${navPosition === 'top' ? 'top-[var(--header-h)]' : 'top-0'} z-40 border-b border-white/5 bg-[#0d0d1a]/90 backdrop-blur-xl`}>
        <div className="px-4 py-2 flex items-center gap-2">
          <button
            type="button"
            onClick={() => setMobileOpen(true)}
            aria-label="Mở menu điều hướng"
            aria-expanded={mobileOpen}
            className="w-10 h-10 -ml-2 rounded-lg bg-white/5 hover:bg-white/10 text-white/70 hover:text-white flex items-center justify-center transition-colors focus:outline-hidden focus-visible:ring-2 focus-visible:ring-[var(--wc-accent)]"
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
