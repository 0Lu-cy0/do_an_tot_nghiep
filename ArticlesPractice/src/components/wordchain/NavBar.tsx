/**
 * NavBar — sub-navigation for Word Chain module
 * Hides when in Game screen (FR-16)
 * Spec: Section 8.1
 */

import { useWordChainStore, type Screen } from '../../stores/wordChainStore';

const NAV_ITEMS: { label: string; screen: Screen; icon: string }[] = [
  { label: 'Sảnh chờ', screen: 'lobby', icon: '🏠' },
  { label: 'Luyện đọc', screen: 'reading', icon: '📖' },
  { label: 'Phòng riêng', screen: 'custom-room', icon: '🔗' },
  { label: 'Hồ sơ', screen: 'profile', icon: '👤' },
];

export default function NavBar() {
  const screen = useWordChainStore((s) => s.screen);
  const setScreen = useWordChainStore((s) => s.setScreen);

  // FR-16: hide nav during game, queue, results, and login.
  // P1-14: ẩn thêm ở phòng chờ riêng (custom-lobby) như các màn hình
  // trong luồng trận — tránh nhảy về sảnh giữa chừng mà vẫn "ngồi" trong
  // phòng phía server (muốn rời phải qua nút Rời phòng có emit thật).
  const hiddenScreens: Screen[] = ['game', 'queue', 'results', 'login', 'custom-lobby'];
  if (hiddenScreens.includes(screen)) return null;

  return (
    <div className="border-b border-white/5 bg-[#0d0d1a]/80 backdrop-blur-xl sticky top-0 z-30">
      <div className="max-w-5xl mx-auto px-4">
        <nav className="flex gap-1 overflow-x-auto py-1">
          {NAV_ITEMS.map((item) => {
            const isActive = screen === item.screen ||
              (item.screen === 'custom-room' && screen === 'custom-lobby');

            return (
              <button
                key={item.screen}
                onClick={() => setScreen(item.screen)}
                className={`flex items-center gap-1.5 px-4 min-h-[40px] rounded-lg text-sm font-medium whitespace-nowrap transition-all
                  ${isActive
                    ? 'bg-emerald-500/10 text-emerald-400 border border-emerald-500/20'
                    : 'text-gray-400 hover:text-gray-300 hover:bg-white/5'
                  }
                `}
              >
                <span className="text-xs">{item.icon}</span>
                <span>{item.label}</span>
              </button>
            );
          })}
        </nav>
      </div>
    </div>
  );
}
