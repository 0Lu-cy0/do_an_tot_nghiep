/**
 * CustomLobbyScreen — waiting room for custom games
 * Shows room code, players list, start button (host only)
 * Spec: Section 8.1, screen 8 (sub-screen)
 */

import { useWordChainStore } from '../../stores/wordChainStore';
import { IconPlay, IconUser, IconUsers } from './icons';

export default function CustomLobbyScreen() {
  const roomCode = useWordChainStore((s) => s.roomCode);
  const roomPlayers = useWordChainStore((s) => s.roomPlayers);
  const roomHostId = useWordChainStore((s) => s.roomHostId);
  const isHost = useWordChainStore((s) => s.isHost);
  const startCustomRoom = useWordChainStore((s) => s.startCustomRoom);
  const leaveCustomRoom = useWordChainStore((s) => s.leaveCustomRoom);
  // Pha 2: trần cấp của phòng (từ room:created / room:state) + số từ
  // pool nếu sảnh đã nạp pool-info.
  const roomLevelCap = useWordChainStore((s) => s.roomLevelCap);
  const poolInfo = useWordChainStore((s) => s.poolInfo);
  const playable = roomLevelCap
    ? poolInfo?.levels.find((l) => l.level === roomLevelCap)?.playable
    : undefined;

  return (
    <div className="max-w-[var(--wc-container-narrow)] mx-auto p-4 space-y-6">
      {/* P1-14: rời phòng THẬT — emit 'room:leave' để server gỡ ghế (và
          chuyển chủ phòng/giải tán nếu cần) rồi mới về sảnh; trước đây
          nút này chỉ đổi màn hình, để lại "phòng ma" chiếm slot. */}
      <button
        onClick={leaveCustomRoom}
        className="flex items-center gap-2 text-sm text-gray-400 hover:text-gray-300 transition-colors min-h-[40px] px-2 -ml-2"
      >
        ← Rời phòng
      </button>

      <div className="text-center space-y-4">
        <span className="flex justify-center text-violet-300"><IconUsers className="w-10 h-10" /></span>
        <h2 className="text-xl font-bold text-white">Phòng riêng</h2>

        {/* Room Code */}
        <div className="bg-white/[0.03] border border-violet-500/20 rounded-2xl p-6">
          <p className="text-xs text-gray-400 mb-2">Mã phòng</p>
          <div className="text-3xl font-mono font-bold text-violet-300 tracking-[0.4em] select-all">
            {roomCode}
          </div>
          <p className="text-xs text-gray-400 mt-2">Chia sẻ mã này cho bạn bè</p>
          {/* Pha 2: trần cấp của phòng — người vào sau thấy luật cấp
              ngay ở phòng chờ, trước khi ván bắt đầu. */}
          {roomLevelCap ? (
            <p className="mt-3 inline-flex items-center rounded-full bg-violet-500/10 border border-violet-500/25 px-3 py-1 text-xs font-medium text-violet-200">
              Phòng cấp {roomLevelCap} — chỉ dùng từ cấp {roomLevelCap} trở xuống
              {typeof playable === 'number' && (
                <span className="text-violet-300/80"> · {playable.toLocaleString('vi-VN')} từ</span>
              )}
            </p>
          ) : (
            <p className="mt-3 inline-flex items-center rounded-full bg-white/5 border border-white/10 px-3 py-1 text-xs font-medium text-gray-300">
              Không giới hạn cấp — luật tự do
            </p>
          )}
        </div>

        {/* Players List */}
        <div className="bg-white/[0.03] border border-white/10 rounded-2xl p-4">
          <h3 className="text-sm font-semibold text-gray-400 mb-3">
            Người chơi ({roomPlayers.length}/5)
          </h3>
          <div className="space-y-2">
            {roomPlayers.map((p) => (
              <div key={p.id} className="flex items-center gap-3 px-3 py-2 bg-white/[0.02] rounded-lg">
                <span className="text-lg">{p.avatar}</span>
                <span className="text-sm text-gray-300 flex-1">{p.displayName}</span>
                {/* P1-14: huy hiệu theo hostId THẬT từ server — trước đây
                    gán cho người đầu danh sách nên sai khi chủ phòng rời
                    và host được chuyển. */}
                {roomHostId !== null && p.id === roomHostId && (
                  <span className="text-xs px-2 py-1 bg-violet-500/20 text-violet-300 rounded-full">
                    Chủ phòng
                  </span>
                )}
              </div>
            ))}
            {/* Empty slots */}
            {Array.from({ length: 5 - roomPlayers.length }).map((_, i) => (
              <div key={`empty-${i}`} className="flex items-center gap-3 px-3 py-2 bg-white/[0.01] rounded-lg border border-dashed border-white/5">
                <span className="opacity-20 text-gray-300"><IconUser className="w-5 h-5" /></span>
                <span className="text-sm text-gray-400">Chờ người chơi...</span>
              </div>
            ))}
          </div>
        </div>

        {/* Start Button (host only) */}
        {isHost ? (
          <button
            onClick={startCustomRoom}
            className="w-full py-3 inline-flex items-center justify-center gap-2 bg-gradient-to-r from-violet-600 to-purple-600 hover:from-violet-500 hover:to-purple-500 text-white font-semibold rounded-xl transition-all hover:shadow-lg hover:shadow-violet-500/25"
          >
            <IconPlay className="w-4 h-4" /> Bắt đầu ván đấu
          </button>
        ) : (
          <p className="text-sm text-gray-400">Chờ chủ phòng bắt đầu ván...</p>
        )}

        <p className="text-xs text-gray-400">
          Bot sẽ lấp chỗ trống khi bắt đầu · Không tính RP
        </p>
      </div>
    </div>
  );
}
