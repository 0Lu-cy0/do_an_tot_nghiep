import { useLocation, useNavigate } from 'react-router-dom';
import { useAuthStore } from '../stores/useAuthStore';
import Button from './ui/Button';
import FeedbackButton from './FeedbackDialog';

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

  // Avatar của tài khoản là emoji do user chọn; rỗng/null thì dùng avatar mặc định.
  const avatarEmoji = account?.avatar?.trim() ? account.avatar : '👤';

  const loginIcon = (
    <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2} aria-hidden="true">
      <path strokeLinecap="round" strokeLinejoin="round" d="M11 16l-4-4m0 0l4-4m-4 4h14m-5 4v1a3 3 0 01-3 3H6a3 3 0 01-3-3V7a3 3 0 013-3h7a3 3 0 013 3v1" />
    </svg>
  );
  const registerIcon = (
    <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2} aria-hidden="true">
      <path strokeLinecap="round" strokeLinejoin="round" d="M18 9v3m0 0v3m0-3h3m-3 0h-3m-2-5a4 4 0 11-8 0 4 4 0 018 0zM3 20a6 6 0 0112 0v1H3v-1z" />
    </svg>
  );
  const logoutIcon = (
    <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2} aria-hidden="true">
      <path strokeLinecap="round" strokeLinejoin="round" d="M17 16l4-4m0 0l-4-4m4 4H7m6 4v1a3 3 0 01-3 3H6a3 3 0 01-3-3V7a3 3 0 013-3h4a3 3 0 013 3v1" />
    </svg>
  );

  const NAV_ITEMS: NavItemData[] = [
    {
      label: 'Danh sách bài',
      route: '/',
      icon: (
        <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
          <path strokeLinecap="round" strokeLinejoin="round" d="M4 6h16M4 10h16M4 14h16M4 18h16" />
        </svg>
      ),
    },
    {
      label: 'Tạo bài mới',
      route: '/create',
      icon: (
        <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
          <path strokeLinecap="round" strokeLinejoin="round" d="M12 9v3m0 0v3m0-3h3m-3 0H9m12 0a9 9 0 11-18 0 9 9 0 0118 0z" />
        </svg>
      ),
    },
    {
      // TT-01: học từ theo phiên — đặt ngay sau nhóm luyện tập (Danh
      // sách bài / Tạo bài mới), trước Thống kê như thiết kế mục 6.1.
      // Icon sách mở vẽ inline cùng phong cách heroicons của các mục khác.
      label: 'Học từ',
      route: '/learn',
      icon: (
        <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
          <path strokeLinecap="round" strokeLinejoin="round" d="M12 6.042A8.967 8.967 0 006 3.75c-1.052 0-2.062.18-3 .512v14.25A8.987 8.987 0 016 18c2.305 0 4.408.867 6 2.292m0-14.25a8.966 8.966 0 016-2.292c1.052 0 2.062.18 3-.512v14.25A8.987 8.987 0 0018 18a8.967 8.967 0 00-6-2.292m0-14.25v14.25" />
        </svg>
      ),
    },
    {
      // Trang tra từ điển độc lập (user duyệt 2026-10-26): đặt ngay
      // sau "Học từ" trong cụm từ vựng, trước Thống kê. Icon kính lúp
      // vẽ inline cùng phong cách heroicons của các mục khác.
      label: 'Từ điển',
      route: '/dictionary',
      icon: (
        <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
          <path strokeLinecap="round" strokeLinejoin="round" d="M21 21l-5.197-5.197m0 0A7.5 7.5 0 105.196 5.196a7.5 7.5 0 0010.607 10.607z" />
        </svg>
      ),
    },
    {
      label: 'Thống kê',
      route: '/stats',
      icon: (
        <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
          <path strokeLinecap="round" strokeLinejoin="round" d="M9 19v-6a2 2 0 00-2-2H5a2 2 0 00-2 2v6a2 2 0 002 2h2a2 2 0 002-2zm0 0V9a2 2 0 012-2h2a2 2 0 012 2v10m-6 0a2 2 0 002 2h2a2 2 0 002-2m0 0V5a2 2 0 012-2h2a2 2 0 012 2v14a2 2 0 01-2 2h-2a2 2 0 01-2-2z" />
        </svg>
      ),
    },
    {
      label: 'Nối Từ',
      route: '/word-chain',
      icon: (
        <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
          <path strokeLinecap="round" strokeLinejoin="round" d="M13.828 10.172a4 4 0 00-5.656 0l-4 4a4 4 0 105.656 5.656l1.102-1.101m-.758-4.899a4 4 0 005.656 0l4-4a4 4 0 00-5.656-5.656l-1.1 1.1" />
        </svg>
      ),
    },
  ];

  const handleNavigate = (route: string) => {
    const isBlockedForGuest = GUEST_BLOCKED_ROUTES.has(route) || route.startsWith('/practice');

    if (!isAuthLoading && !account && isBlockedForGuest) {
      navigate('/login', { state: { from: route } });
    } else {
      navigate(route);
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
  // «, mở »); phải thì ngược lại (thu », mở «).
  const DOUBLE_RIGHT_PATH = 'M13 5l7 7-7 7M5 5l7 7-7 7';
  const DOUBLE_LEFT_PATH = 'M11 19l-7-7 7-7m8 14l-7-7 7-7';
  const collapsedChevronPath = side === 'right' ? DOUBLE_LEFT_PATH : DOUBLE_RIGHT_PATH;
  const expandedChevronPath = side === 'right' ? DOUBLE_RIGHT_PATH : DOUBLE_LEFT_PATH;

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
        className={`fixed ${sidePositionClass} top-0 h-screen flex flex-col bg-[var(--bg-sidebar)] border-white/5 z-sidebar transition-all duration-300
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
            className="flex items-center gap-2.5 min-h-[44px] cursor-pointer font-bold hover:opacity-85 transition-opacity focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ring)] rounded-lg"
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
                className={`w-full flex items-center gap-3 py-2.5 px-3 min-h-[44px] rounded-lg text-sm font-medium transition-all group overflow-hidden whitespace-nowrap focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ring)]
                  ${isActive ? activeItemClass : inactiveItemClass}
                `}
                title={collapsed ? item.label : undefined}
              >
                <span className={`flex-shrink-0 transition-colors ${isActive ? 'text-[var(--accent)]' : 'text-gray-400 group-hover:text-gray-300'}`}>
                  {item.icon}
                </span>
                {!collapsed && <span>{item.label}</span>}
              </button>
            );
          })}
        </nav>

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
                  className="w-11 h-11 flex items-center justify-center rounded-full bg-[var(--accent-soft)] hover:bg-[color-mix(in_srgb,var(--accent)_22%,transparent)] transition-colors cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ring)]"
                >
                  <span className="text-xl leading-none" aria-hidden="true">{avatarEmoji}</span>
                </button>
                <button
                  type="button"
                  onClick={() => { void handleLogout(); }}
                  title="Đăng xuất"
                  aria-label="Đăng xuất"
                  className="w-11 h-11 flex items-center justify-center rounded-lg text-gray-400 hover:text-gray-200 hover:bg-white/5 transition-colors cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ring)]"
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
                  className="w-full flex items-center gap-3 px-2 py-2 min-h-[44px] rounded-lg text-left hover:bg-white/5 transition-colors cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ring)]"
                >
                  <span className="w-10 h-10 flex-shrink-0 flex items-center justify-center rounded-full bg-[var(--accent-soft)]" aria-hidden="true">
                    <span className="text-xl leading-none">{avatarEmoji}</span>
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block text-sm font-medium text-gray-100 truncate">{account.displayName}</span>
                    <span className="block text-xs text-gray-400 truncate">{account.email}</span>
                  </span>
                  <svg className="w-4 h-4 flex-shrink-0 text-gray-500" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2} aria-hidden="true">
                    <path strokeLinecap="round" strokeLinejoin="round" d="M9 5l7 7-7 7" />
                  </svg>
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
                  className="w-full flex items-center gap-3 px-3 py-2.5 min-h-[44px] rounded-lg text-sm font-medium text-gray-400 hover:text-gray-200 hover:bg-white/5 transition-colors cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ring)]"
                >
                  <span className="flex-shrink-0">{logoutIcon}</span>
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
                className="w-11 h-11 flex items-center justify-center rounded-lg bg-[var(--accent)] text-[var(--on-accent)] hover:bg-[color-mix(in_srgb,var(--accent)_85%,white)] transition-colors cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ring)]"
              >
                {loginIcon}
              </button>
              <button
                type="button"
                onClick={() => handleNavigate('/register')}
                title="Đăng ký"
                aria-label="Đăng ký"
                className="w-11 h-11 flex items-center justify-center rounded-lg text-gray-300 border border-white/10 hover:bg-white/5 transition-colors cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ring)]"
              >
                {registerIcon}
              </button>
            </div>
          ) : (
            <div className="space-y-1">
              {/* Nút hành động theo primitive dùng chung (P2-1):
                  primary gradient thống nhất với trang chủ khách/auth */}
              <Button variant="primary" onClick={() => handleNavigate('/login')} className="w-full">
                <span className="flex-shrink-0">{loginIcon}</span>
                <span>Đăng nhập</span>
              </Button>
              <Button variant="secondary" onClick={() => handleNavigate('/register')} className="w-full">
                <span className="flex-shrink-0">{registerIcon}</span>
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
              className={`flex items-center rounded-lg text-gray-400 hover:text-gray-200 hover:bg-white/5 transition-colors cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ring)] ${
                collapsed
                  ? 'w-11 h-11 mx-auto justify-center'
                  : 'w-full gap-3 px-3 py-2.5 min-h-[44px] text-sm font-medium overflow-hidden whitespace-nowrap'
              }`}
            >
              <span className="flex-shrink-0" aria-hidden="true">
                {collapsed ? (
                  <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                    <path strokeLinecap="round" strokeLinejoin="round" d={collapsedChevronPath} />
                  </svg>
                ) : (
                  <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                    <path strokeLinecap="round" strokeLinejoin="round" d={expandedChevronPath} />
                  </svg>
                )}
              </span>
              {!collapsed && <span>Thu gọn</span>}
            </button>
          </div>
        )}
      </aside>
    </>
  );
}
