import { Link, NavLink, useLocation } from 'react-router-dom';
import { primaryButtonClassName } from './ui/Button';
import ThemeToggle from './ThemeToggle';

/**
 * GuestTopBar — thanh trên cố định cho khách (đợt TRẢI NGHIỆM
 * KHÁCH, 2026-10-26 — checkpoint quyết định 5).
 *
 * Khách không còn thấy sidebar của app nữa: layout khách chỉ có
 * thanh này + nội dung full-width. Bên trái: logo (về '/') và các
 * lối vào chính — Danh sách bài (/articles), Từ điển (/dictionary),
 * Học từ (/learn), Thống kê (/stats), Nối Từ (/word-chain) — các
 * mục xem trước vẫn là link thật để khách bấm vào xem preview.
 * Bên phải: Đăng nhập (phụ) + Đăng ký (chính).
 *
 * Mục đang đứng sáng theo TIỀN TỐ route như Sidebar
 * (isNavItemActive): NavLink với isActive mặc định khớp chính xác
 * + route con không phải là tiền tố cho '/', nên dùng hàm className
 * với kiểm tra tiền tố tự viết cho khớp hành vi sidebar.
 */

interface TopBarItem {
  label: string;
  to: string;
  /** Tiền tố route coi là "đang đứng ở mục này". */
  activePrefixes: string[];
}

const ITEMS: TopBarItem[] = [
  { label: 'Danh sách bài', to: '/articles', activePrefixes: ['/articles', '/practice'] },
  { label: 'Từ điển', to: '/dictionary', activePrefixes: ['/dictionary'] },
  { label: 'Học từ', to: '/learn', activePrefixes: ['/learn'] },
  { label: 'Thống kê', to: '/stats', activePrefixes: ['/stats'] },
  { label: 'Nối Từ', to: '/word-chain', activePrefixes: ['/word-chain'] },
];

const linkBaseClass =
  'inline-flex min-h-[44px] items-center rounded-lg px-3 py-2 text-sm font-medium transition-colors focus:outline-hidden focus-visible:ring-2 focus-visible:ring-[var(--ring)]';

export default function GuestTopBar() {
  const { pathname } = useLocation();
  return (
    <header
      data-testid="guest-topbar"
      className="sticky top-0 z-sticky border-b border-white/10 bg-[#0a0a1a]/95 backdrop-blur-md"
    >
      <div className="mx-auto flex min-h-[var(--header-h)] w-full max-w-[var(--container-wide)] flex-wrap items-center gap-x-2 gap-y-1 px-4 py-1.5 sm:px-6">
        <Link
          to="/"
          viewTransition
          aria-label="Articles Practice — về trang chủ"
          className="mr-2 inline-flex min-h-[44px] items-center gap-2 rounded-lg font-bold transition-opacity hover:opacity-85 focus:outline-hidden focus-visible:ring-2 focus-visible:ring-[var(--ring)]"
        >
          {/* Khóa thương hiệu (BẢN SẮC C, 4.4 vị trí 1): wordmark
              Space Grotesk + caret nhấp nháy, bỏ gradient + emoji. */}
          <span className="font-display text-sm font-bold tracking-wide text-[var(--text)] sm:text-base">
            ArticlesPractice
            <span className="caret-mark" aria-hidden="true" />
          </span>
        </Link>

        <nav aria-label="Điều hướng khách" className="flex flex-wrap items-center gap-1">
          {ITEMS.map((item) => (
            <NavLink
              key={item.to}
              to={item.to}
              viewTransition
              className={() => {
                // Sáng theo TIỀN TỐ route như Sidebar — gồm cả tiền
                // tố phụ (vd /practice thuộc về "Danh sách bài").
                const active = item.activePrefixes.some(
                  (p) => pathname === p || pathname.startsWith(`${p}/`),
                );
                return `${linkBaseClass} ${
                  active ? 'bg-[var(--accent-soft)] text-[var(--accent)]' : 'text-gray-300 hover:bg-white/5 hover:text-white'
                }`;
              }}
            >
              {item.label}
            </NavLink>
          ))}
        </nav>

        <div className="ml-auto flex items-center gap-2">
          {/* THEME NEO (2026-11-16): khách đổi theme ngay tại thanh
              trên cùng, không cần đăng nhập — yêu cầu chốt của user. */}
          <ThemeToggle />
          <Link
            to="/login"
            viewTransition
            className="inline-flex min-h-[44px] items-center justify-center rounded-xl border border-white/15 bg-white/[0.03] px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-white/[0.08] focus:outline-hidden focus-visible:ring-2 focus-visible:ring-[var(--ring)]"
          >
            Đăng nhập
          </Link>
          <Link
            to="/register"
            viewTransition
            className={`inline-flex min-h-[44px] items-center justify-center rounded-xl px-4 py-2 text-sm font-semibold focus:outline-hidden focus-visible:ring-2 focus-visible:ring-[var(--ring)] ${primaryButtonClassName}`}
          >
            Đăng ký
          </Link>
        </div>
      </div>
    </header>
  );
}
