/**
 * RankBadge — displays tier/rank icon with name
 * P2-3: mọi tier dùng CHUNG một ký hiệu IconGem trong viên thuốc nhuộm
 * gradient theo tier — trước đây mỗi tier một emoji khác nhau
 * (🥉🥈🥇💎💠👑🏆) vừa lệch hệ icon của module vừa trùng ký hiệu với
 * nơi khác (🏆 cũng là tiêu đề bảng xếp hạng).
 */

import { IconGem } from './icons';

const TIER_COLORS: Record<string, string> = {
  'Đồng': 'from-amber-700 to-amber-900',
  'Bạc': 'from-gray-300 to-gray-500',
  'Vàng': 'from-yellow-400 to-amber-500',
  'Bạch Kim': 'from-cyan-200 to-slate-400',
  'Kim Cương': 'from-sky-300 to-blue-500',
  'Cao Thủ': 'from-purple-400 to-violet-600',
  'Thách Đấu': 'from-red-400 to-rose-600',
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

  const sizeClasses = {
    sm: 'text-xs px-2 py-1 gap-1',
    md: 'text-sm px-3 py-1.5 gap-1.5',
    lg: 'text-base px-4 py-2 gap-2',
  };

  return (
    <div className="inline-flex flex-col items-center">
      <div className={`inline-flex items-center bg-gradient-to-r ${gradient} rounded-full text-white font-semibold shadow-lg ${sizeClasses[size]}`}>
        <IconGem className={size === 'sm' ? 'w-3.5 h-3.5' : 'w-4 h-4'} />
        <span>{rankName}</span>
      </div>
      {showProgress && (
        <div className="w-full mt-1.5">
          <div className="flex justify-between text-xs text-gray-400 mb-0.5">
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

export { TIER_COLORS };
