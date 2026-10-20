/**
 * QueueScreen — waiting for Đấu hạng đơn (solo_rank) matchmaking
 * Spec: Section 8.1, screen 3
 */

import { useWordChainStore } from '../../stores/wordChainStore';

export default function QueueScreen() {
  const leaveQueue = useWordChainStore((s) => s.leaveQueue);

  return (
    <div className="flex items-center justify-center min-h-[60vh] p-4">
      <div className="text-center space-y-6">
        {/* Animated spinner */}
        <div className="relative w-24 h-24 mx-auto">
          <div className="absolute inset-0 rounded-full border-4 border-emerald-500/20" />
          <div className="absolute inset-0 rounded-full border-4 border-transparent border-t-emerald-500 animate-spin" />
          <div className="absolute inset-3 rounded-full border-4 border-transparent border-b-teal-400 animate-spin" style={{ animationDirection: 'reverse', animationDuration: '1.5s' }} />
          <div className="absolute inset-0 flex items-center justify-center">
            <span className="text-2xl">⚔️</span>
          </div>
        </div>

        <div>
          <h2 className="text-xl font-bold text-white mb-2">Đang tìm trận...</h2>
          <p className="text-sm text-gray-400">Ghép 5 người chơi cho ván Đấu hạng đơn</p>
          <p className="text-xs text-gray-500 mt-1">Bot sẽ lấp chỗ trống nếu không đủ người</p>
        </div>

        {/* Animated dots */}
        <div className="flex justify-center gap-1.5">
          {[0, 1, 2].map((i) => (
            <div
              key={i}
              className="w-2 h-2 rounded-full bg-emerald-500"
              style={{
                animation: 'pulse 1.5s ease-in-out infinite',
                animationDelay: `${i * 0.3}s`,
              }}
            />
          ))}
        </div>

        {/* Cancel */}
        <button
          onClick={leaveQueue}
          className="px-6 py-2 bg-white/5 hover:bg-white/10 border border-white/10 text-gray-300 rounded-xl text-sm transition-all hover:text-white"
        >
          Hủy tìm trận
        </button>
      </div>
    </div>
  );
}
