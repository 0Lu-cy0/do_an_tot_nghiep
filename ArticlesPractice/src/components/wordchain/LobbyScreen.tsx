/**
 * LobbyScreen — Word Chain module
 * 3 game modes + rank card + leaderboard preview + global chat
 * Spec: Section 8.1, screen 2
 */

import { useEffect } from 'react';
import { useWordChainStore } from '../../stores/wordChainStore';
import RankBadge from './RankBadge';
import ChatPanel from './ChatPanel';

export default function LobbyScreen() {
  const user = useWordChainStore((s) => s.user);
  const joinSoloQueue = useWordChainStore((s) => s.joinSoloQueue);
  const joinVocabPractice = useWordChainStore((s) => s.joinVocabPractice);
  const setScreen = useWordChainStore((s) => s.setScreen);
  const leaderboard = useWordChainStore((s) => s.leaderboard);
  const loadLeaderboard = useWordChainStore((s) => s.loadLeaderboard);
  const connected = useWordChainStore((s) => s.connected);

  useEffect(() => {
    loadLeaderboard();
  }, [loadLeaderboard]);

  if (!user) return null;

  return (
    <div className="max-w-5xl mx-auto p-4 space-y-6">
      {/* Header — trạng thái kết nối nay nằm ở dải dùng chung
          ConnectionStatusBar của WordChainPage cho mọi màn hình game
          (P1-12), không còn chỉ báo riêng ở sảnh như trước */}
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-3">
          <span className="text-3xl">{user.avatar}</span>
          <div>
            <h2 className="text-lg font-bold text-white">{user.displayName}</h2>
            <RankBadge tier={user.tier} rankName={user.rankName} rp={user.rp} progress={user.progress} size="sm" showProgress />
          </div>
        </div>
      </div>

      {/* Game Modes */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        {/* Đấu hạng đơn */}
        <button
          onClick={joinSoloQueue}
          disabled={!connected}
          className="group relative overflow-hidden bg-gradient-to-br from-emerald-900/50 to-teal-900/30 border border-emerald-500/20 rounded-2xl p-6 text-left transition-all hover:border-emerald-500/40 hover:shadow-lg hover:shadow-emerald-500/10 disabled:opacity-50 disabled:cursor-not-allowed"
        >
          <div className="absolute top-0 right-0 w-24 h-24 bg-emerald-500/5 rounded-full -translate-y-8 translate-x-8 group-hover:scale-150 transition-transform" />
          <span className="text-3xl mb-3 block">⚔️</span>
          <h3 className="text-lg font-bold text-emerald-300 mb-1">Đấu hạng đơn</h3>
          <p className="text-sm text-gray-400">Ghép trận 5 người, xếp hạng RP (điểm xếp hạng)</p>
          <div className="mt-3 flex items-center gap-2 text-xs text-gray-400">
            <span>⏱ 10s/lượt</span>
            <span>·</span>
            <span>❤️ 3 mạng</span>
          </div>
        </button>

        {/* Custom Room */}
        <button
          onClick={() => setScreen('custom-room')}
          disabled={!connected}
          className="group relative overflow-hidden bg-gradient-to-br from-violet-900/50 to-purple-900/30 border border-violet-500/20 rounded-2xl p-6 text-left transition-all hover:border-violet-500/40 hover:shadow-lg hover:shadow-violet-500/10 disabled:opacity-50 disabled:cursor-not-allowed"
        >
          <div className="absolute top-0 right-0 w-24 h-24 bg-violet-500/5 rounded-full -translate-y-8 translate-x-8 group-hover:scale-150 transition-transform" />
          <span className="text-3xl mb-3 block">🏠</span>
          <h3 className="text-lg font-bold text-violet-300 mb-1">Phòng riêng</h3>
          <p className="text-sm text-gray-400">Tạo hoặc vào phòng bằng mã</p>
          <div className="mt-3 flex items-center gap-2 text-xs text-gray-400">
            <span>📝 Mã 6 ký tự</span>
            <span>·</span>
            <span>Không tính RP</span>
          </div>
        </button>

        {/* Vocab Practice — P1-13: định vị thành đường vào cho NGƯỜI
            MỚI (học luật bằng cách chơi thử với bot) thay vì chỉ là một
            chế độ ngang hàng khó hiểu với người lần đầu vào game */}
        <button
          onClick={joinVocabPractice}
          disabled={!connected}
          className="group relative overflow-hidden bg-gradient-to-br from-amber-900/50 to-orange-900/30 border border-amber-500/20 rounded-2xl p-6 text-left transition-all hover:border-amber-500/40 hover:shadow-lg hover:shadow-amber-500/10 disabled:opacity-50 disabled:cursor-not-allowed"
        >
          <div className="absolute top-0 right-0 w-24 h-24 bg-amber-500/5 rounded-full -translate-y-8 translate-x-8 group-hover:scale-150 transition-transform" />
          <span className="text-3xl mb-3 block">📚</span>
          <h3 className="text-lg font-bold text-amber-300 mb-1">Học từ mới</h3>
          <p className="text-sm text-gray-400">Luyện với bot để làm quen luật chơi, không áp lực</p>
          <p className="mt-3 inline-flex items-center gap-1.5 text-xs font-medium text-amber-300 bg-amber-500/10 border border-amber-500/20 rounded-full px-2.5 py-1">
            👋 Mới chơi? Bắt đầu tại đây
          </p>
          <div className="mt-3 flex items-center gap-2 text-xs text-gray-400">
            <span>⏱ 15s/lượt</span>
            <span>·</span>
            <span>Không tính RP</span>
          </div>
        </button>
      </div>

      {/* P1-13 (E8): khối luật chơi 3 dòng — trước đây luật không có ở
          bất cứ đâu trong app, người mới chỉ biết luật khi đã vào trận */}
      <div className="bg-white/[0.03] border border-white/5 rounded-2xl p-4">
        <h3 className="text-sm font-semibold text-gray-300 mb-2">📖 Cách chơi</h3>
        <ul className="space-y-1.5 text-sm text-gray-400">
          <li>
            🔗 <strong className="text-gray-200 font-medium">Nối từ:</strong>{' '}
            từ bạn nhập phải bắt đầu bằng chữ cái cuối của từ vừa nối, có trong từ điển và chưa được dùng trong ván.
          </li>
          <li>
            ⏱ <strong className="text-gray-200 font-medium">Mỗi lượt có hạn giờ:</strong>{' '}
            10 giây ở Đấu hạng và Phòng riêng, 15 giây ở Học từ mới — hết giờ hoặc nộp từ sai sẽ mất 1 mạng.
          </li>
          <li>
            ❤️ <strong className="text-gray-200 font-medium">Mỗi người có 3 mạng:</strong>{' '}
            mất hết là bị loại, người trụ lại cuối cùng thắng ván. Chưa quen luật? Vào “Học từ mới” luyện với bot trước.
          </li>
        </ul>
      </div>

      {/* Bottom section */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {/* Leaderboard preview */}
        <div className="bg-white/[0.03] border border-white/5 rounded-2xl p-4">
          <div className="flex items-center justify-between mb-3">
            <h3 className="text-sm font-semibold text-gray-300 flex items-center gap-2">
              <span>🏆</span> Bảng xếp hạng
            </h3>
            <button
              onClick={() => setScreen('profile')}
              className="text-xs text-emerald-400 hover:text-emerald-300 transition-colors min-h-[40px] inline-flex items-center px-2 -mr-2"
            >
              Xem thêm →
            </button>
          </div>
          <div className="space-y-1.5">
            {leaderboard.slice(0, 5).map((entry) => (
              <div
                key={entry.id}
                className={`flex items-center gap-2 px-2 py-1.5 rounded-lg text-sm ${
                  entry.id === user.id ? 'bg-emerald-500/10 border border-emerald-500/20' : ''
                }`}
              >
                <span className="w-5 text-center font-bold text-gray-400 text-xs">
                  {entry.rank <= 3 ? ['🥇', '🥈', '🥉'][entry.rank - 1] : `#${entry.rank}`}
                </span>
                <span className="text-sm">{entry.avatar}</span>
                <span className="text-gray-300 flex-1 truncate text-xs">{entry.displayName}</span>
                <span className="text-xs text-gray-400">{entry.rp} RP</span>
              </div>
            ))}
            {leaderboard.length === 0 && (
              <p className="text-center text-xs text-gray-400 py-3">Chưa có dữ liệu</p>
            )}
          </div>
        </div>

        {/* Global chat */}
        <ChatPanel channel="global" className="h-[250px]" />
      </div>
    </div>
  );
}
