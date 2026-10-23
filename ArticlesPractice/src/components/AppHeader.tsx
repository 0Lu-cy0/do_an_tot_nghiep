import type { ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';

import { useSidebar } from '../hooks/useSidebarContext';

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
    <header className="relative z-20 border-b border-white/10 bg-[#0d0d1a]/80 backdrop-blur-sm">
      <div className="max-w-5xl mx-auto px-4 sm:px-6 py-4">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            {!showBackButton && (
              <button
                onClick={handleMenuClick}
                className="w-9 h-9 rounded-lg bg-white/5 hover:bg-white/10 text-white/50 hover:text-white flex items-center justify-center transition-colors md:hidden focus:outline-none focus-visible:ring-2 focus-visible:ring-violet-500"
                title="Mở menu"
                aria-label="Mở menu điều hướng"
                aria-expanded={mobileOpen}
              >
                ☰
              </button>
            )}
            {showBackButton && (
              <button
                onClick={() => navigate(-1)}
                className="w-9 h-9 rounded-lg bg-white/5 hover:bg-white/10 text-white/50 hover:text-white flex items-center justify-center transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-violet-500"
                title="Quay lại"
                aria-label="Quay lại"
              >
                ←
              </button>
            )}
            {/* P0-9: chữ tiêu đề chỉ là nhãn trang, không phải liên kết —
                về trang chủ qua logo ở Sidebar. */}
            <div className="min-w-0">
              <div className="text-lg sm:text-xl font-bold bg-gradient-to-r from-violet-400 to-indigo-400 bg-clip-text text-transparent truncate">
                {title || 'Articles Practice'}
              </div>
            </div>
          </div>
          {rightContent && <div className="flex items-center gap-2 flex-shrink-0">{rightContent}</div>}
        </div>
      </div>
    </header>
  );
}
