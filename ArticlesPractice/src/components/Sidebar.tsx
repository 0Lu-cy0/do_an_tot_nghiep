import { useLocation, useNavigate } from 'react-router-dom';

interface SidebarProps {
  collapsed?: boolean; // True when on PracticePage
  mobileOpen?: boolean;
  onMobileClose?: () => void;
}

interface NavItemData {
  label: string;
  route: string;
  icon: React.ReactNode;
}

export default function Sidebar({ collapsed = false, mobileOpen = false, onMobileClose }: SidebarProps) {
  const location = useLocation();
  const navigate = useNavigate();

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
      label: 'Thống kê',
      route: '/stats',
      icon: (
        <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
          <path strokeLinecap="round" strokeLinejoin="round" d="M9 19v-6a2 2 0 00-2-2H5a2 2 0 00-2 2v6a2 2 0 002 2h2a2 2 0 002-2zm0 0V9a2 2 0 012-2h2a2 2 0 012 2v10m-6 0a2 2 0 002 2h2a2 2 0 002-2m0 0V5a2 2 0 012-2h2a2 2 0 012 2v14a2 2 0 01-2 2h-2a2 2 0 01-2-2z" />
        </svg>
      ),
    },
    {
      label: 'Cài đặt',
      route: '/settings',
      icon: (
        <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
          <path strokeLinecap="round" strokeLinejoin="round" d="M10.325 4.317c.426-1.756 2.924-1.756 3.35 0a1.724 1.724 0 002.573 1.066c1.543-.94 3.31.826 2.37 2.37a1.724 1.724 0 001.065 2.572c1.756.426 1.756 2.924 0 3.35a1.724 1.724 0 00-1.066 2.573c.94 1.543-.826 3.31-2.37 2.37a1.724 1.724 0 00-2.572 1.065c-.426 1.756-2.924 1.756-3.35 0a1.724 1.724 0 00-2.573-1.066c-1.543.94-3.31-.826-2.37-2.37a1.724 1.724 0 00-1.065-2.572c-1.756-.426-1.756-2.924 0-3.35a1.724 1.724 0 001.066-2.573c-.94-1.543.826-3.31 2.37-2.37.996.608 2.296.07 2.572-1.065z" />
          <path strokeLinecap="round" strokeLinejoin="round" d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" />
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
    navigate(route);
    if (onMobileClose) {
      onMobileClose();
    }
  };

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
        className={`fixed left-0 top-0 h-screen flex flex-col bg-[#0f0f1a] border-r border-white/5 z-sidebar transition-all duration-300
          ${collapsed ? 'w-[60px]' : 'w-[220px]'}
          ${mobileOpen ? 'translate-x-0' : '-translate-x-full md:translate-x-0'}
        `}
      >
        {/* Logo/Branding */}
        <div className="h-16 flex items-center px-4 border-b border-white/5 overflow-hidden whitespace-nowrap">
          <button
            type="button"
            onClick={() => handleNavigate('/')}
            aria-label="Về trang danh sách bài"
            className="flex items-center gap-2.5 min-h-[44px] cursor-pointer text-violet-400 font-bold hover:opacity-85 transition-opacity focus:outline-none focus-visible:ring-2 focus-visible:ring-violet-500 rounded-lg"
          >
            <span className="text-xl" aria-hidden="true">🎧</span>
            {!collapsed && <span className="bg-gradient-to-r from-violet-400 to-indigo-400 bg-clip-text text-transparent text-sm">Articles Practice</span>}
          </button>
        </div>

        {/* Navigation Items */}
        <nav className="flex-1 py-4 space-y-1 px-2 overflow-y-auto">
          {NAV_ITEMS.map((item) => {
            const isActive = location.pathname === item.route;
            return (
              <button
                key={item.route}
                onClick={() => handleNavigate(item.route)}
                aria-current={isActive ? 'page' : undefined}
                aria-label={item.label}
                className={`w-full flex items-center gap-3 py-2.5 px-3 min-h-[44px] rounded-lg text-sm font-medium transition-all group overflow-hidden whitespace-nowrap focus:outline-none focus-visible:ring-2 focus-visible:ring-violet-500
                  ${isActive
                    ? 'bg-violet-600/20 text-violet-300 border-l-2 border-violet-500 pl-[10px]'
                    : 'text-gray-400 hover:text-gray-200 hover:bg-white/5 border-l-2 border-transparent'
                  }
                `}
                title={collapsed ? item.label : undefined}
              >
                <span className={`flex-shrink-0 transition-colors ${isActive ? 'text-violet-400' : 'text-gray-400 group-hover:text-gray-300'}`}>
                  {item.icon}
                </span>
                {!collapsed && <span>{item.label}</span>}
              </button>
            );
          })}
        </nav>

        {/* Footer/Version */}
        <div className="h-12 border-t border-white/5 flex items-center px-4 justify-center">
          {!collapsed && <span className="text-xs text-white/60">v1.1.0</span>}
          {collapsed && <span className="text-xs text-white/50">v1.1</span>}
        </div>
      </aside>
    </>
  );
}
