import { Link, useLocation, useNavigate } from 'react-router-dom';
import { LogOut } from 'lucide-react';
import { useAuthStore } from '../stores/useAuthStore';
import { useSettingsModalStore } from '../stores/useSettingsModalStore';
import StreakChip from './StreakChip';
import ThemeToggle from './ThemeToggle';
import Skeleton from './ui/Skeleton';

/**
 * AppTopBar — thanh điều hướng NGANG cho layout đã đăng nhập ở chế
 * độ vị trí 'top' (đợt VỊ TRÍ THANH ĐIỀU HƯỚNG, 2026-10-27).
 *
 * Ngôn ngữ thị giác theo GuestTopBar: sticky top-0, nền
 * #0a0a1a/95 + backdrop-blur, inner max-w --container-wide, chiều
 * cao min-h --header-h. Hai khác biệt có chủ đích so với
 * GuestTopBar:
 *  - z-sidebar (40) thay vì z-sticky (30): đây là khung điều hướng
 *    CHÍNH của app, phải nằm trên khối sticky của trang luyện (30)
 *    và dưới modal (50).
 *  - KHÔNG flex-wrap: vùng nav cuộn ngang (overflow-x-auto) khi
 *    chật để chiều cao thanh KHÔNG BAO GIỜ đổi — PracticePage dựa
 *    vào hợp đồng này khi offset wrapper sticky của nó xuống đúng
 *    var(--header-h) ở chế độ 'top'.
 *
 * Bên trái: logo ảnh (public/logo.png, user chốt 2026-11-20) +
 * wordmark Articles Practice → '/'. Giữa: 6 mục nav
 * cùng thứ tự/nhãn/route với Sidebar, active theo TIỀN TỐ route
 * nhất quán Sidebar ('/' khớp '/' và '/practice/'). Bên phải: khối
 * tài khoản (avatar + tên → mở modal Cài đặt) và nút Đăng xuất. Layout
 * này chỉ dùng khi đã đăng nhập, nhưng App vẫn render khung trong
 * lúc isLoading nên khối tài khoản hiện khung chờ pulse như
 * Sidebar thay vì chớp trạng thái sai.
 */

interface TopBarItem {
  label: string;
  route: string;
}

const NAV_ITEMS: TopBarItem[] = [
  { label: 'Danh sách bài', route: '/' },
  { label: 'Tạo bài mới', route: '/create' },
  { label: 'Học từ', route: '/learn' },
  { label: 'Từ điển', route: '/dictionary' },
  { label: 'Thống kê', route: '/stats' },
  { label: 'Nối Từ', route: '/word-chain' },
];

/** Khớp isNavItemActive của Sidebar: '/' khớp '/' + '/practice/'. */
function isNavItemActive(itemRoute: string, pathname: string): boolean {
  if (itemRoute === '/') {
    return pathname === '/' || pathname.startsWith('/practice/');
  }
  return pathname === itemRoute || pathname.startsWith(`${itemRoute}/`);
}

const linkBaseClass =
  'inline-flex min-h-[44px] shrink-0 items-center whitespace-nowrap rounded-lg px-3 py-2 text-sm font-medium transition-colors focus:outline-hidden focus-visible:ring-2 focus-visible:ring-[var(--ring)]';

export default function AppTopBar() {
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const account = useAuthStore((s) => s.account);
  const isAuthLoading = useAuthStore((s) => s.isLoading);
  const logout = useAuthStore((s) => s.logout);
  // SETTINGS-MODAL (2026-11-04): khối tài khoản mở modal Cài đặt
  // (tab Tài khoản) thay vì điều hướng sang trang /settings.
  const openSettingsModal = useSettingsModalStore((s) => s.openModal);

  // Avatar của tài khoản là emoji do user chọn; rỗng/null thì dùng
  // avatar mặc định như Sidebar.
  const avatarEmoji = account?.avatar?.trim() ? account.avatar : '👤';

  const handleLogout = async () => {
    await logout();
    navigate('/');
  };

  return (
    <header
      data-testid="app-topbar"
      className="sticky top-0 z-sidebar border-b border-white/10 bg-[#0a0a1a]/95 backdrop-blur-md"
    >
      <div className="mx-auto flex min-h-[var(--header-h)] w-full max-w-[var(--container-wide)] items-center gap-x-2 px-4 sm:px-6">
        <Link
          to="/"
          viewTransition
          aria-label="Articles Practice — về trang danh sách bài"
          className="mr-2 inline-flex min-h-[44px] shrink-0 items-center gap-2 rounded-lg font-bold transition-opacity hover:opacity-85 focus:outline-hidden focus-visible:ring-2 focus-visible:ring-[var(--ring)]"
        >
          {/* Logo ảnh (user chốt 2026-11-20, tự gen theo web):
              HAI biến thể cùng một biểu tượng (chữ A + sóng âm +
              caret) — classic nền tối chữ persimmon (/logo.png),
              neo nền giấy chữ mực + sóng persimmon (/logo-neo.png).
              Đổi qua lại bằng CSS [data-theme='neo'] trong
              index.css (class app-logo-classic/app-logo-neo);
              favicon đổi cùng nhịp trong applyTheme. Cả hai đều
              nền đặc nên hiển thị dạng ô icon bo góc + viền mảnh,
              cao 32px. Trang trí thuần: Link đã có aria-label nên
              img để alt rỗng. */}
          <img
            src="/logo.png"
            alt=""
            aria-hidden="true"
            className="app-logo-classic h-8 w-auto shrink-0 rounded-lg ring-1 ring-white/15"
          />
          <img
            src="/logo-neo.png"
            alt=""
            aria-hidden="true"
            className="app-logo-neo h-8 w-auto shrink-0 rounded-lg ring-1 ring-white/15"
          />
          {/* Khóa thương hiệu (BẢN SẮC C, 4.4 vị trí 1): wordmark
              Space Grotesk + caret nhấp nháy, bỏ gradient + emoji. */}
          <span className="font-display text-sm font-bold tracking-wide text-[var(--text)] sm:text-base">
            ArticlesPractice
            <span className="caret-mark" aria-hidden="true" />
          </span>
        </Link>

        <nav aria-label="Điều hướng chính" className="flex flex-nowrap items-center gap-1 overflow-x-auto">
          {NAV_ITEMS.map((item) => {
            const active = isNavItemActive(item.route, pathname);
            return (
              // Link thường + tự tính active thay cho NavLink:
              // NavLink tự ghi đè aria-current theo phép khớp riêng
              // của nó (link '/' chỉ sáng ở đúng '/'), làm mất quy
              // tắc tiền tố '/practice/' của Sidebar.
              <Link
                key={item.route}
                to={item.route}
                viewTransition
                aria-current={active ? 'page' : undefined}
                className={`${linkBaseClass} ${
                  active ? 'bg-[var(--accent-soft)] text-[var(--accent)]' : 'text-gray-300 hover:bg-white/5 hover:text-white'
                }`}
              >
                {item.label}
              </Link>
            );
          })}
        </nav>

        <div className="ml-auto flex shrink-0 items-center gap-2">
          {/* STREAK (2026-11-20): chip lửa chuỗi ngày học — tự ẩn
              khi chưa đăng nhập/chưa có dữ liệu (xem StreakChip). */}
          <StreakChip />
          {/* THEME NEO (2026-11-16): đổi theme ngay trên thanh trên
              cùng như phía khách — hiện cả khi đang chờ kiểm tra
              phiên để vào web là bấm được ngay.
              Dùng bản COMPACT (một nút tròn): bản pill hai đoạn
              rộng 225px làm tổng hàng vượt khung 1280px — đo thật
              2026-11-16: nav bị ép còn 445px so với 519px nội dung
              nên hai mục cuối (Thống kê, Nối Từ) bị cắt ở MỌI bề
              rộng desktop. Bản compact (44px) đưa hàng về vừa
              khung; tên hai theme vẫn có ở tooltip + aria-label
              của nút và ở thẻ chọn trong Cài đặt → Hiển thị. */}
          <ThemeToggle compact />
          {isAuthLoading ? (
            // Giữ chỗ trong lúc kiểm tra phiên để tránh nhảy layout
            // / chớp sai trạng thái — như khối tài khoản của Sidebar.
            <Skeleton className="h-11 w-36 rounded-lg" />
          ) : account ? (
            <>
              {/* Góp ý KHÔNG còn nút riêng trên thanh này (user chốt
                  2026-11-20, gỡ để thanh bớt chen chúc): biểu mẫu góp
                  ý vẫn sống nguyên trong bong bóng "?" (HelpBubble,
                  tab Góp ý — cùng FeedbackForm dùng chung). */}
              <button
                type="button"
                onClick={() => openSettingsModal('account')}
                aria-label="Mở Cài đặt để xem và chỉnh sửa hồ sơ"
                className="flex min-h-[44px] items-center gap-2.5 rounded-lg px-2 py-1.5 text-left transition-colors hover:bg-white/5 focus:outline-hidden focus-visible:ring-2 focus-visible:ring-[var(--ring)] cursor-pointer"
              >
                <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[var(--accent-soft)]" aria-hidden="true">
                  <span className="text-xl leading-none">{avatarEmoji}</span>
                </span>
                <span className="min-w-0">
                  <span className="block max-w-[10rem] truncate text-sm font-medium text-gray-100">{account.displayName}</span>
                  <span className="hidden max-w-[12rem] truncate text-xs text-gray-400 lg:block">{account.email}</span>
                </span>
              </button>
              <button
                type="button"
                onClick={() => { void handleLogout(); }}
                className="inline-flex min-h-[44px] items-center gap-2 rounded-lg px-3 py-2 text-sm font-medium text-gray-300 transition-colors hover:bg-white/5 hover:text-white focus:outline-hidden focus-visible:ring-2 focus-visible:ring-[var(--ring)] cursor-pointer"
              >
                <LogOut size={20} className="shrink-0" aria-hidden="true" />
                <span className="hidden sm:inline">Đăng xuất</span>
              </button>
            </>
          ) : null}
        </div>
      </div>
    </header>
  );
}
