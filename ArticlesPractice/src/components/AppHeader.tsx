import type { ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';

import { useSidebar } from '../hooks/useSidebarContext';
import Button from './ui/Button';

interface AppHeaderProps {
  title?: string;
  showBackButton?: boolean;
  rightContent?: ReactNode;
  onMenuClick?: () => void;
}

export default function AppHeader({ title, showBackButton = false, rightContent, onMenuClick }: AppHeaderProps) {
  const navigate = useNavigate();
  const { mobileOpen, setMobileOpen } = useSidebar();

  const handleMenuClick = onMenuClick || (() => setMobileOpen(true));

  return (
    <header className="relative z-20 border-b border-white/10 bg-[var(--overlay)] backdrop-blur-sm">
      {/* Chiều cao + bề rộng theo biến khung/container chính thức (P2-15, P2-1) */}
      <div className="mx-auto flex h-[var(--header-h)] w-full max-w-[var(--container-content)] items-center justify-between gap-3 px-4 sm:px-6">
        <div className="flex items-center gap-3 min-w-0">
          {!showBackButton && (
            <Button
              variant="ghost"
              size="icon"
              onClick={handleMenuClick}
              className="md:hidden"
              title="Mở menu"
              aria-label="Mở menu điều hướng"
              aria-expanded={mobileOpen}
            >
              ☰
            </Button>
          )}
          {showBackButton && (
            <Button
              variant="ghost"
              size="icon"
              onClick={() => navigate(-1)}
              title="Quay lại"
              aria-label="Quay lại"
            >
              ←
            </Button>
          )}
          {/* P0-9: chữ tiêu đề chỉ là nhãn trang, không phải liên kết —
              về trang chủ qua logo ở Sidebar. */}
          <div className="min-w-0">
            {/* C-04 (Đợt C): tiêu đề dài bị truncate — gắn title đầy đủ
                để di chuột là xem được toàn bộ (trang luyện tập truyền
                tiêu đề bài qua prop này). */}
            <div
              className="text-lg sm:text-xl font-bold bg-gradient-to-r from-violet-400 to-indigo-400 bg-clip-text text-transparent truncate"
              title={title || undefined}
            >
              {title || 'Articles Practice'}
            </div>
          </div>
        </div>
        {rightContent && <div className="flex items-center gap-2 flex-shrink-0">{rightContent}</div>}
      </div>
    </header>
  );
}
