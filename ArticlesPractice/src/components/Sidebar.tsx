import { useLocation, useNavigate } from 'react-router-dom';
import {
  BookOpen,
  ChartColumn,
  ChevronRight,
  ChevronsLeft,
  ChevronsRight,
  CirclePlus,
  Link,
  List,
  LogIn,
  LogOut,
  Search,
  UserPlus,
} from 'lucide-react';
import { useAuthStore } from '../stores/useAuthStore';
import { useSettingsStore } from '../hooks/useSettings';
import Button from './ui/Button';
import FeedbackButton from './FeedbackDialog';
import ThemeToggle from './ThemeToggle';

interface SidebarProps {
  /** Trạng thái thu rail hiệu lực (App quyết: lựa chọn user ?? trang luyện). */
  collapsed?: boolean;
  /** Bấm nút thu/mở ở chân sidebar; vắng prop thì không render nút. */
  onToggleCollapsed?: () => void;
  mobileOpen?: boolean;
  onMobileClose?: () => void;
  /**
   * Phía neo của thanh dọc (đợt VỊ TRÍ THANH ĐIỀU HƯỚNG): 'left'
   * (mặc định, hành vi cũ) hoặc 'right' — bản gương: neo right-0,
   * border-l, trượt ẩn về phía phải, chỉ báo active và chevron
   * thu/mở lật phía theo.
   */
  side?: 'left' | 'right';
  /**
   * Chỉ làm drawer (dùng ở chế độ vị trí 'top'): luôn ẩn khi không
   * mở ở MỌI breakpoint (bỏ md:translate-x-0) — trên desktop nội
   * dung đã có AppTopBar, sidebar chỉ trượt ra khi được mở.
   */
  drawerOnly?: boolean;
}

interface NavItemData {
  label: string;
  route: string;
  icon: React.ReactNode;
}

/**
 * Mục điều hướng đang đứng có sáng hay không (P1-20/F8): khớp theo
 * TIỀN TỐ route thay vì bằng tuyệt đối, để các route con vẫn sáng mục
 * cha — điển hình /practice/:articleId thuộc về "Danh sách bài".
 */
function isNavItemActive(itemRoute: string, pathname: string): boolean {
  if (itemRoute === '/') {
    return pathname === '/' || pathname.startsWith('/practice/');
  }
  return pathname === itemRoute || pathname.startsWith(`${itemRoute}/`);
}

// '/dictionary' KHÔNG nằm trong danh sách chặn: từ điển đã mở cho
// khách (2026-10-26) — bấm mục Từ điển khi chưa đăng nhập vào thẳng.
const GUEST_BLOCKED_ROUTES = new Set(['/create', '/stats', '/settings', '/word-chain', '/learn']);

export default function Sidebar({ collapsed = false, onToggleCollapsed, mobileOpen = false, onMobileClose, side = 'left', drawerOnly = false }: SidebarProps) {
  const location = useLocation();
  const navigate = useNavigate();
  const account = useAuthStore((s) => s.account);
  const isAuthLoading = useAuthStore((s) => s.isLoading);
  const logout = useAuthStore((s) => s.logout);
  // Nhãn theme hiện tại cho hàng theme ở chân sidebar (bản compact
  // kèm tên theme đang dùng — xem khối chân bên dưới).
  const theme = useSettingsStore((s) => s.settings.theme);

  // Avatar của tài khoản là emoji do user chọn; rỗng/null thì dùng avatar mặc định.
  const avatarEmoji = account?.avatar?.trim() ? account.avatar : '👤';

  // ĐỢT 1 — BIG UPDATE: ba icon tài khoản chuyển từ SVG heroicons
  // tự vẽ sang Lucide (cùng kích thước 20, currentColor như cũ).
  const loginIcon = <LogIn size={20} aria-hidden="true" />;
  const registerIcon = <UserPlus size={20} aria-hidden="true" />;
  const logoutIcon = <LogOut size={20} aria-hidden="true" />;

  const NAV_ITEMS: NavItemData[] = [
    {
      label: 'Danh sách bài',
      route: '/',
      icon: <List size={20} />,
    },
    {
      label: 'Tạo bài mới',
      route: '/create',
      icon: <CirclePlus size={20} />,
    },
    {
      // TT-01: học từ theo phiên — đặt ngay sau nhóm luyện tập (Danh
      // sách bài / Tạo bài mới), trước Thống kê như thiết kế mục 6.1.
      label: 'Học từ',
      route: '/learn',
      icon: <BookOpen size={20} />,
    },
    {
      // Trang tra từ điển độc lập (user duyệt 2026-10-26): đặt ngay
      // sau "Học từ" trong cụm từ vựng, trước Thống kê.
      label: 'Từ điển',
      route: '/dictionary',
      icon: <Search size={20} />,
    },
    {
      label: 'Thống kê',
      route: '/stats',
      icon: <ChartColumn size={20} />,
    },
    {
      label: 'Nối Từ',
      route: '/word-chain',
      icon: <Link size={20} />,
    },
  ];

  const handleNavigate = (route: string) => {
    const isBlockedForGuest = GUEST_BLOCKED_ROUTES.has(route) || route.startsWith('/practice');

    if (!isAuthLoading && !account && isBlockedForGuest) {
      // ĐỢT 2 — BIG UPDATE: viewTransition cho điều hướng chính;
      // trình duyệt không hỗ trợ View Transitions thì router tự
      // chuyển trang thường (cải tiến tăng dần).
      navigate('/login', { state: { from: route }, viewTransition: true });
    } else {
      navigate(route, { viewTransition: true });
    }

    if (onMobileClose) {
      onMobileClose();
    }
  };

  const handleLogout = async () => {
    await logout();
    handleNavigate('/');
  };

  // Bố cục theo phía neo (đợt VỊ TRÍ THANH ĐIỀU HƯỚNG): phía phải là
  // bản GƯƠNG của phía trái — neo + border + hướng trượt ẩn đổi phía;
  // drawerOnly thì mất md:translate-x-0 nên ẩn ở mọi breakpoint khi
  // không mở. Mặc định (left, không drawerOnly) giữ đúng chuỗi class cũ.
  const sidePositionClass = side === 'right' ? 'right-0 border-l' : 'left-0 border-r';
  const hiddenTranslateClass = side === 'right' ? 'translate-x-full' : '-translate-x-full';
  const visibilityClass = mobileOpen
    ? 'translate-x-0'
    : drawerOnly
      ? hiddenTranslateClass
      : `${hiddenTranslateClass} md:translate-x-0`;
  // Chỉ báo active nằm ở mép NGOÀI của thanh (phía mép màn hình),
  // gương theo phía neo: trái → border-l + đệm trái; phải → border-r
  // + đệm phải. Bản trái giữ đúng vị trí chỉ báo của thiết kế gốc.
  // Đợt BẢN SẮC C (Da-2, luật mềm SELECTED ở 4.1(3)): mục đang chọn
  // dùng nền --accent-soft + chữ/viền --accent thay cho tím.
  const activeItemClass =
    side === 'right'
      ? 'bg-[var(--accent-soft)] text-[var(--accent)] border-r-2 border-[var(--accent)] pr-[10px]'
      : 'bg-[var(--accent-soft)] text-[var(--accent)] border-l-2 border-[var(--accent)] pl-[10px]';
  const inactiveItemClass =
    side === 'right'
      ? 'text-gray-400 hover:text-gray-200 hover:bg-white/5 border-r-2 border-transparent'
      : 'text-gray-400 hover:text-gray-200 hover:bg-white/5 border-l-2 border-transparent';
  // Chevron thu/mở chỉ VỀ PHÍA MÉP của thanh: trái giữ nguyên (thu
  // «, mở »); phải thì ngược lại (thu », mở «). ĐỢT 1 — BIG UPDATE:
  // cặp chevron đôi tự vẽ (DOUBLE_RIGHT/LEFT_PATH) thay bằng Lucide
  // ChevronsLeft/ChevronsRight, logic lật phía giữ nguyên.
  const CollapsedChevron = side === 'right' ? ChevronsLeft : ChevronsRight;
  const ExpandedChevron = side === 'right' ? ChevronsRight : ChevronsLeft;

  return (
    <>
      {/* Mobile backdrop */}
      {mobileOpen && (
        <div
          onClick={onMobileClose}
          className="fixed inset-0 z-sticky bg-black/50 backdrop-blur-sm md:hidden"
        />
      )}

      {/* Sidebar container */}
      <aside
        className={`fixed ${sidePositionClass} top-0 h-screen flex flex-col overflow-x-clip bg-[var(--bg-sidebar)] border-white/5 z-sidebar transition-all duration-300
          ${collapsed ? 'w-[var(--sidebar-w-collapsed)]' : 'w-[var(--sidebar-w)]'}
          ${visibilityClass}
        `}
      >
        {/* Logo/Branding — chiều cao theo biến khung dùng chung với AppHeader (P2-15) */}
        <div className="h-[var(--header-h)] flex items-center px-4 border-b border-white/5 overflow-hidden whitespace-nowrap">
          <button
            type="button"
            onClick={() => handleNavigate('/')}
            aria-label="Về trang danh sách bài"
            className="flex items-center gap-2.5 min-h-[44px] cursor-pointer font-bold hover:opacity-85 transition-opacity focus:outline-hidden focus-visible:ring-2 focus-visible:ring-[var(--ring)] rounded-lg"
          >
            {/* Khóa thương hiệu (BẢN SẮC C, 4.4 vị trí 1): wordmark
                Space Grotesk + caret nhấp nháy cuối từ, bỏ chữ
                gradient và emoji 🎧; bản thu gọn chỉ còn ký hiệu
                caret trong ô vuông --surface-raised. */}
            {collapsed ? (
              <span
                className="flex h-9 w-9 items-center justify-center rounded-lg bg-[var(--surface-raised)] text-base"
                aria-hidden="true"
              >
                <span className="caret-mark" />
              </span>
            ) : (
              <span className="font-display text-sm font-bold tracking-wide text-[var(--text)]">
                ArticlesPractice
                <span className="caret-mark" aria-hidden="true" />
              </span>
            )}
          </button>
        </div>

        {/* Navigation Items */}
        <nav className="flex-1 py-4 space-y-1 px-2 overflow-y-auto">
          {NAV_ITEMS.map((item) => {
            const isActive = isNavItemActive(item.route, location.pathname);
            return (
              <button
                key={item.route}
                onClick={() => handleNavigate(item.route)}
                aria-current={isActive ? 'page' : undefined}
                aria-label={item.label}
                className={`w-full flex items-center gap-3 py-2.5 px-3 min-h-[44px] rounded-lg text-sm font-medium transition-all group overflow-hidden whitespace-nowrap focus:outline-hidden focus-visible:ring-2 focus-visible:ring-[var(--ring)]
                  ${isActive ? activeItemClass : inactiveItemClass}
                `}
                title={collapsed ? item.label : undefined}
              >
                <span className={`shrink-0 transition-colors ${isActive ? 'text-[var(--accent)]' : 'text-gray-400 group-hover:text-gray-300'}`}>
                  {item.icon}
                </span>
                {!collapsed && <span>{item.label}</span>}
              </button>
            );
          })}
        </nav>

        {/* THEME NEO (2026-11-16): đổi theme ngay ở chân sidebar;
            cùng nguồn sự thật với toggle trên thanh ngang.
            SỬA LỖI TRÀN (kiểm chứng live 2026-11-16): bản pill hai
            đoạn đầy đủ RỘNG 225px — hơn cả sidebar 220px — nên hàng
            "Theme + pill" trước đây tràn ~62px khỏi mép sidebar:
            sidebar mở thì pill đè lên nội dung chính, drawer đóng
            (layout 'top') thì khúc cuối pill vẫn ló vào viewport ở
            góc dưới-trái dù aside đã trượt trọn ra ngoài. Chân
            sidebar vì vậy dùng bản COMPACT (một nút tròn) kèm TÊN
            theme đang dùng ở cả hai trạng thái; pill hai đoạn đầy
            đủ chỉ còn ở GuestTopBar (đủ rộng) và thẻ chọn trong
            Cài đặt → Hiển thị. overflow-x-clip trên <aside> là lớp
            chặn phụ: không nội dung nào trong sidebar được phép
            chìa khỏi hộp của nó nữa. */}
        <div className="border-t border-white/5 px-2 py-2">
          {collapsed ? (
            <div className="flex justify-center">
              <ThemeToggle compact />
            </div>
          ) : (
            <div className="flex items-center justify-between gap-2 px-1">
              <span className="text-xs font-medium text-gray-400">Theme</span>
              <span className="flex min-w-0 items-center gap-2">
                <span className="truncate text-xs font-semibold text-gray-200">
                  {theme === 'neo' ? 'Neo-brutalism' : 'Mặc định'}
                </span>
                <ThemeToggle compact />
              </span>
            </div>
          )}
        </div>

        {/* Account block — pinned above the footer, per sidebar convention */}
        <div className="border-t border-white/5 px-2 py-3">
          {isAuthLoading ? (
            // Giữ chỗ trong lúc kiểm tra phiên để tránh nhảy layout / chớp sai trạng thái
            <div className="h-11 rounded-lg bg-white/5 animate-pulse" aria-hidden="true" />
          ) : account ? (
            collapsed ? (
              <div className="flex flex-col items-center gap-1">
                {/* Kênh góp ý (mục 3.6) — bản icon khi sidebar thu gọn. */}
                <FeedbackButton collapsed />
                <button
                  type="button"
                  onClick={() => handleNavigate('/settings')}
                  title={account.displayName}
                  aria-label={`Hồ sơ của ${account.displayName} — đi tới Cài đặt để xem và chỉnh sửa hồ sơ`}
                  className="w-11 h-11 flex items-center justify-center rounded-full bg-[var(--accent-soft)] hover:bg-[color-mix(in_srgb,var(--accent)_22%,transparent)] transition-colors cursor-pointer focus:outline-hidden focus-visible:ring-2 focus-visible:ring-[var(--ring)]"
                >
                  <span className="text-xl leading-none" aria-hidden="true">{avatarEmoji}</span>
                </button>
                <button
                  type="button"
                  onClick={() => { void handleLogout(); }}
                  title="Đăng xuất"
                  aria-label="Đăng xuất"
                  className="w-11 h-11 flex items-center justify-center rounded-lg text-gray-400 hover:text-gray-200 hover:bg-white/5 transition-colors cursor-pointer focus:outline-hidden focus-visible:ring-2 focus-visible:ring-[var(--ring)]"
                >
                  {logoutIcon}
                </button>
              </div>
            ) : (
              <div className="space-y-1">
                <button
                  type="button"
                  onClick={() => handleNavigate('/settings')}
                  aria-label="Đi tới Cài đặt để xem và chỉnh sửa hồ sơ"
                  className="w-full flex items-center gap-3 px-2 py-2 min-h-[44px] rounded-lg text-left hover:bg-white/5 transition-colors cursor-pointer focus:outline-hidden focus-visible:ring-2 focus-visible:ring-[var(--ring)]"
                >
                  <span className="w-10 h-10 shrink-0 flex items-center justify-center rounded-full bg-[var(--accent-soft)]" aria-hidden="true">
                    <span className="text-xl leading-none">{avatarEmoji}</span>
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block text-sm font-medium text-gray-100 truncate">{account.displayName}</span>
                    <span className="block text-xs text-gray-400 truncate">{account.email}</span>
                  </span>
                  <ChevronRight size={16} className="shrink-0 text-gray-500" aria-hidden="true" />
                </button>
                {/* Kênh góp ý (mục 3.6): cùng hàng hành động tài khoản
                    như bản trên AppTopBar; FeedbackButton tự căn theo
                    biến thể mặc định (icon + nhãn). */}
                <div className="px-1">
                  <FeedbackButton />
                </div>
                <button
                  type="button"
                  onClick={() => { void handleLogout(); }}
                  className="w-full flex items-center gap-3 px-3 py-2.5 min-h-[44px] rounded-lg text-sm font-medium text-gray-400 hover:text-gray-200 hover:bg-white/5 transition-colors cursor-pointer focus:outline-hidden focus-visible:ring-2 focus-visible:ring-[var(--ring)]"
                >
                  <span className="shrink-0">{logoutIcon}</span>
                  <span>Đăng xuất</span>
                </button>
              </div>
            )
          ) : collapsed ? (
            <div className="flex flex-col items-center gap-1">
              <button
                type="button"
                onClick={() => handleNavigate('/login')}
                title="Đăng nhập"
                aria-label="Đăng nhập"
                className="w-11 h-11 flex items-center justify-center rounded-lg bg-[var(--accent)] text-[var(--on-accent)] hover:bg-[color-mix(in_srgb,var(--accent)_85%,white)] transition-colors cursor-pointer focus:outline-hidden focus-visible:ring-2 focus-visible:ring-[var(--ring)]"
              >
                {loginIcon}
              </button>
              <button
                type="button"
                onClick={() => handleNavigate('/register')}
                title="Đăng ký"
                aria-label="Đăng ký"
                className="w-11 h-11 flex items-center justify-center rounded-lg text-gray-300 border border-white/10 hover:bg-white/5 transition-colors cursor-pointer focus:outline-hidden focus-visible:ring-2 focus-visible:ring-[var(--ring)]"
              >
                {registerIcon}
              </button>
            </div>
          ) : (
            <div className="space-y-1">
              {/* Nút hành động theo primitive dùng chung (P2-1):
                  primary gradient thống nhất với trang chủ khách/auth */}
              <Button variant="primary" onClick={() => handleNavigate('/login')} className="w-full">
                <span className="shrink-0">{loginIcon}</span>
                <span>Đăng nhập</span>
              </Button>
              <Button variant="secondary" onClick={() => handleNavigate('/register')} className="w-full">
                <span className="shrink-0">{registerIcon}</span>
                <span>Đăng ký</span>
              </Button>
            </div>
          )}
        </div>

        {/* Hàng nút thu/mở sidebar do user tự bấm — chỉ desktop
            (hidden md:block): trên mobile sidebar là drawer trượt,
            thu/mở là chuyện của bố cục desktop; để nút trong drawer
            sẽ làm drawer co lại khó dùng. Nút hiện ở cả hai trạng
            thái: mở → chevron « "Thu gọn", thu → chevron » mở ra. */}
        {onToggleCollapsed && (
          <div className="hidden md:block border-t border-white/5 px-2 py-2">
            <button
              type="button"
              onClick={onToggleCollapsed}
              aria-expanded={!collapsed}
              aria-label={collapsed ? 'Mở rộng thanh bên' : 'Thu gọn thanh bên'}
              title={collapsed ? 'Mở rộng thanh bên' : 'Thu gọn thanh bên'}
              className={`flex items-center rounded-lg text-gray-400 hover:text-gray-200 hover:bg-white/5 transition-colors cursor-pointer focus:outline-hidden focus-visible:ring-2 focus-visible:ring-[var(--ring)] ${
                collapsed
                  ? 'w-11 h-11 mx-auto justify-center'
                  : 'w-full gap-3 px-3 py-2.5 min-h-[44px] text-sm font-medium overflow-hidden whitespace-nowrap'
              }`}
            >
              <span className="shrink-0" aria-hidden="true">
                {collapsed ? <CollapsedChevron size={20} /> : <ExpandedChevron size={20} />}
              </span>
              {!collapsed && <span>Thu gọn</span>}
            </button>
          </div>
        )}
      </aside>
    </>
  );
}
