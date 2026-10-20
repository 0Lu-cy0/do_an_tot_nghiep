/**
 * ProfileScreen — personal stats and match history
 * Spec: FR-13, FR-14, Section 8.1, screen 7
 */

import { useEffect } from 'react';
import { useWordChainStore } from '../../stores/wordChainStore';
import RankBadge from './RankBadge';

export default function ProfileScreen() {
  const user = useWordChainStore((s) => s.user);
  const matchHistory = useWordChainStore((s) => s.matchHistory);
  const leaderboard = useWordChainStore((s) => s.leaderboard);
  const myRank = useWordChainStore((s) => s.myRank);
  const loadLeaderboard = useWordChainStore((s) => s.loadLeaderboard);

  useEffect(() => {
    loadLeaderboard();
  }, [loadLeaderboard]);

  if (!user) return null;

  const stats = [
    { label: 'Tổng thắng', value: user.wins, icon: '🏆' },
    { label: 'Chuỗi thắng', value: user.bestStreak, icon: '🔥' },
    { label: 'Tổng từ đúng', value: user.totalWords, icon: '📝' },
    { label: 'Hạng hiện tại', value: user.rp + ' RP', icon: '⭐' },
  ];

  return (
    <div className="max-w-3xl mx-auto p-4 space-y-6">
      {/* Profile Card */}
      <div className="bg-gradient-to-br from-emerald-900/30 to-teal-900/20 border border-emerald-500/20 rounded-2xl p-6">
        <div className="flex items-center gap-4">
          <span className="text-5xl">{user.avatar}</span>
          <div className="flex-1">
            <h2 className="text-xl font-bold text-white">{user.displayName}</h2>
            <div className="mt-2">
              <RankBadge tier={user.tier} rankName={user.rankName} rp={user.rp} progress={user.progress} size="md" showProgress />
            </div>
          </div>
        </div>
      </div>

      {/* Stats Grid */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        {stats.map((stat) => (
          <div key={stat.label} className="bg-white/[0.03] border border-white/5 rounded-xl p-4 text-center">
            <span className="text-xl mb-1 block">{stat.icon}</span>
            <p className="text-lg font-bold text-white">{stat.value}</p>
            <p className="text-xs text-gray-500">{stat.label}</p>
          </div>
        ))}
      </div>

      {/* Leaderboard */}
      <div className="bg-white/[0.03] border border-white/5 rounded-2xl overflow-hidden">
        <div className="px-4 py-3 border-b border-white/5">
          <h3 className="text-sm font-semibold text-gray-300">🏆 Bảng xếp hạng Top 20</h3>
        </div>
        <div className="divide-y divide-white/5 max-h-[400px] overflow-y-auto">
          {leaderboard.map((entry) => {
            const isMe = entry.id === user.id;
            return (
              <div key={entry.id} className={`flex items-center gap-3 px-4 py-2.5 ${isMe ? 'bg-emerald-500/5' : ''}`}>
                <span className="w-6 text-center font-bold text-sm text-gray-500">
                  {entry.rank <= 3 ? ['🥇', '🥈', '🥉'][entry.rank - 1] : `#${entry.rank}`}
                </span>
                <span className="text-sm">{entry.avatar}</span>
                <span className={`flex-1 text-sm truncate ${isMe ? 'text-emerald-300 font-semibold' : 'text-gray-300'}`}>
                  {entry.displayName} {isMe && '(bạn)'}
                </span>
                <span className="text-xs text-gray-500">{entry.rp} RP</span>
                <span className="text-xs text-gray-600">{entry.wins} thắng</span>
              </div>
            );
          })}
          {leaderboard.length === 0 && (
            <p className="text-center text-xs text-gray-600 py-6">Chưa có dữ liệu</p>
          )}
        </div>
        {myRank && (
          <div className="px-4 py-2.5 border-t border-white/5 bg-emerald-500/5">
            <div className="flex items-center gap-3">
              <span className="w-6 text-center font-bold text-sm text-emerald-400">#{myRank.rank}</span>
              <span className="text-sm">{user.avatar}</span>
              <span className="flex-1 text-sm text-emerald-300 font-semibold">{user.displayName} (bạn)</span>
              <span className="text-xs text-gray-400">{myRank.rp} RP</span>
            </div>
          </div>
        )}
      </div>

      {/* Match History */}
      <div className="bg-white/[0.03] border border-white/5 rounded-2xl overflow-hidden">
        <div className="px-4 py-3 border-b border-white/5">
          <h3 className="text-sm font-semibold text-gray-300">📋 Lịch sử 20 ván gần nhất</h3>
        </div>
        <div className="divide-y divide-white/5 max-h-[300px] overflow-y-auto">
          {matchHistory.length === 0 ? (
            <p className="text-center text-xs text-gray-600 py-6">Chưa có lịch sử</p>
          ) : (
            matchHistory.map((match) => (
              <div key={match.matchId} className="flex items-center gap-3 px-4 py-2.5">
                <span className="text-sm">
                  {match.placement === 1 ? '🥇' : match.placement === 2 ? '🥈' : match.placement === 3 ? '🥉' : `#${match.placement}`}
                </span>
                <div className="flex-1 min-w-0">
                  <p className="text-xs text-gray-300">
                    {match.mode === 'solo_rank' ? '⚔️ Đấu hạng đơn' : match.mode === 'custom_room' ? '🏠 Phòng riêng' : '📚 Luyện tập'}
                  </p>
                  <p className="text-[10px] text-gray-600">
                    {new Date(match.endedAt).toLocaleDateString('vi-VN')} · {match.wordsCount} từ
                  </p>
                </div>
                {match.rpDelta !== null && (
                  <span className={`text-xs font-bold ${
                    match.rpDelta > 0 ? 'text-emerald-400' : match.rpDelta < 0 ? 'text-red-400' : 'text-gray-500'
                  }`}>
                    {match.rpDelta > 0 ? '+' : ''}{match.rpDelta} RP
                  </span>
                )}
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
