/**
 * RankBadge — displays tier/rank icon with name
 */

const TIER_COLORS: Record<string, string> = {
  'Đồng': 'from-amber-700 to-amber-900',
  'Bạc': 'from-gray-300 to-gray-500',
  'Vàng': 'from-yellow-400 to-amber-500',
  'Bạch Kim': 'from-cyan-200 to-slate-400',
  'Kim Cương': 'from-sky-300 to-blue-500',
  'Cao Thủ': 'from-purple-400 to-violet-600',
  'Thách Đấu': 'from-red-400 to-rose-600',
};

const TIER_ICONS: Record<string, string> = {
  'Đồng': '🥉',
  'Bạc': '🥈',
  'Vàng': '🥇',
  'Bạch Kim': '💎',
  'Kim Cương': '💠',
  'Cao Thủ': '👑',
  'Thách Đấu': '🏆',
};

interface RankBadgeProps {
  tier: string;
  rankName: string;
  rp: number;
  progress: number;
  size?: 'sm' | 'md' | 'lg';
  showProgress?: boolean;
}

export default function RankBadge({ tier, rankName, rp, progress, size = 'md', showProgress = false }: RankBadgeProps) {
  const gradient = TIER_COLORS[tier] || 'from-gray-500 to-gray-700';
  const icon = TIER_ICONS[tier] || '⭐';

  const sizeClasses = {
    sm: 'text-xs px-2 py-1 gap-1',
    md: 'text-sm px-3 py-1.5 gap-1.5',
    lg: 'text-base px-4 py-2 gap-2',
  };

  return (
    <div className="inline-flex flex-col items-center">
      <div className={`inline-flex items-center bg-gradient-to-r ${gradient} rounded-full text-white font-semibold shadow-lg ${sizeClasses[size]}`}>
        <span>{icon}</span>
        <span>{rankName}</span>
      </div>
      {showProgress && (
        <div className="w-full mt-1.5">
          <div className="flex justify-between text-[10px] text-gray-400 mb-0.5">
            <span>{rp} RP</span>
            <span>{Math.round(progress * 100)}%</span>
          </div>
          <div className="h-1.5 bg-white/10 rounded-full overflow-hidden">
            <div
              className={`h-full bg-gradient-to-r ${gradient} rounded-full transition-all duration-500`}
              style={{ width: `${Math.min(100, progress * 100)}%` }}
            />
          </div>
        </div>
      )}
    </div>
  );
}

export { TIER_COLORS, TIER_ICONS };
