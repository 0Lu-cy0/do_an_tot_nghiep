import type { ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowLeft, Menu } from 'lucide-react';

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
              <Menu size={20} />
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
              <ArrowLeft size={20} />
            </Button>
          )}
          {/* P0-9: chữ tiêu đề chỉ là nhãn trang, không phải liên kết —
              về trang chủ qua logo ở Sidebar. */}
          <div className="min-w-0">
            {/* C-04 (Đợt C): tiêu đề dài bị truncate — gắn title đầy đủ
                để di chuột là xem được toàn bộ (trang luyện tập truyền
                tiêu đề bài qua prop này). */}
            {/* BẢN SẮC C (Da-2): tiêu đề trang dùng giọng trưng bày
                Space Grotesk, màu chữ đặc (bỏ gradient tím); khi
                không có tiêu đề riêng, đây là wordmark — chữ
                ArticlesPractice + caret nhấp nháy (4.4 vị trí 1). */}
            <div
              className="truncate font-display text-lg font-bold text-[var(--text)] sm:text-xl"
              title={title || undefined}
            >
              {title ? (
                title
              ) : (
                <>
                  ArticlesPractice
                  <span className="caret-mark" aria-hidden="true" />
                </>
              )}
            </div>
          </div>
        </div>
        {rightContent && <div className="flex items-center gap-2 shrink-0">{rightContent}</div>}
      </div>
    </header>
  );
}
