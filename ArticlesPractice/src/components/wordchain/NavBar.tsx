/**
 * NavBar — sub-navigation for Word Chain module
 * Hides when in Game screen (FR-16)
 * Spec: Section 8.1
 */

import type { ComponentType } from 'react';
import { useWordChainStore, type Screen } from '../../stores/wordChainStore';
import { useNavPositionStore } from '../../hooks/useNavPosition';
import { IconHome, IconUser, IconUsers } from './icons';

type NavIcon = ComponentType<{ className?: string }>;

// P2-13 (quyết định của user): mục "Luyện đọc" đã BỎ khỏi điều hướng
// của module — màn hình đó là đảo tính năng hard-code, không còn đường
// vào nào từ giao diện. Phòng riêng dùng IconUsers (nhóm người) còn
// Sảnh chờ dùng IconHome: trước đây cả hai cùng là 🏠 (E17 — một ký
// hiệu hai nghĩa), nay mỗi khái niệm một ký hiệu (P2-3).
const NAV_ITEMS: { label: string; screen: Screen; icon: NavIcon }[] = [
  { label: 'Sảnh chờ', screen: 'lobby', icon: IconHome },
  { label: 'Phòng riêng', screen: 'custom-room', icon: IconUsers },
  { label: 'Hồ sơ', screen: 'profile', icon: IconUser },
];

export default function NavBar() {
  const screen = useWordChainStore((s) => s.screen);
  const setScreen = useWordChainStore((s) => s.setScreen);
  const setCustomRoomTab = useWordChainStore((s) => s.setCustomRoomTab);
  // Đợt VỊ TRÍ THANH ĐIỀU HƯỚNG: ở chế độ 'top', AppTopBar sticky
  // chiếm đỉnh — thanh này (md:sticky) offset xuống dưới nó, cùng
  // quy tắc với PracticePage; 'left'/'right' giữ md:top-0.
  const navPosition = useNavPositionStore((s) => s.position);

  // FR-16: hide nav during game, queue, results, and login.
  // P1-14: ẩn thêm ở phòng chờ riêng (custom-lobby) như các màn hình
  // trong luồng trận — tránh nhảy về sảnh giữa chừng mà vẫn "ngồi" trong
  // phòng phía server (muốn rời phải qua nút Rời phòng có emit thật).
  const hiddenScreens: Screen[] = ['game', 'queue', 'results', 'login', 'custom-lobby'];
  if (hiddenScreens.includes(screen)) return null;

  return (
    // Sticky chỉ từ md trở lên: ở mobile thanh menu rút gọn của
    // WordChainPage (P1-20) là thanh dính trên cùng duy nhất, tránh hai
    // thanh sticky chồng nhau ở top-0.
    <div className={`border-b border-white/5 bg-[#0d0d1a]/80 backdrop-blur-xl md:sticky ${navPosition === 'top' ? 'md:top-[var(--header-h)]' : 'md:top-0'} z-30`}>
      <div className="max-w-[var(--wc-container-wide)] mx-auto px-4">
        <nav className="flex gap-1 overflow-x-auto py-1">
          {NAV_ITEMS.map((item) => {
            const isActive = screen === item.screen ||
              (item.screen === 'custom-room' && screen === 'custom-lobby');
            const ItemIcon = item.icon;

            return (
              <button
                key={item.screen}
                onClick={() => {
                  // Mục Phòng riêng trên thanh điều hướng là lối TẠO
                  // phòng: luôn mở tab Tạo phòng (lối vào bằng mã nằm
                  // ở thẻ riêng trong sảnh).
                  if (item.screen === 'custom-room') setCustomRoomTab('create');
                  setScreen(item.screen);
                }}
                className={`flex items-center gap-1.5 px-4 min-h-[40px] rounded-lg text-sm font-medium whitespace-nowrap transition-all
                  ${isActive
                    ? 'bg-[rgb(var(--wc-accent-rgb)/0.1)] text-[var(--wc-accent-text)] border border-[rgb(var(--wc-accent-rgb)/0.2)]'
                    : 'text-gray-400 hover:text-gray-300 hover:bg-white/5'
                  }
                `}
              >
                <ItemIcon className="w-4 h-4" />
                <span>{item.label}</span>
              </button>
            );
          })}
        </nav>
      </div>
    </div>
  );
}
