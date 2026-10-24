/**
 * CustomRoomScreen — Create or join a custom room
 * Spec: FR-07, Section 8.1, screen 8
 */

import { useEffect, useState } from 'react';
import { useWordChainStore, CEFR_LEVEL_CAPS } from '../../stores/wordChainStore';
import { IconUsers } from './icons';

export default function CustomRoomScreen() {
  const createCustomRoom = useWordChainStore((s) => s.createCustomRoom);
  const joinCustomRoom = useWordChainStore((s) => s.joinCustomRoom);
  const setScreen = useWordChainStore((s) => s.setScreen);
  const socketError = useWordChainStore((s) => s.socketError);
  const clearSocketError = useWordChainStore((s) => s.clearSocketError);
  // Pha 2: chọn TRẦN CẤP khi tạo phòng (nhớ theo tài khoản) + số từ
  // pool theo cấp từ pool-info để hiển thị cạnh chip như ở sảnh.
  const selectedRoomLevel = useWordChainStore((s) => s.selectedRoomLevel);
  const setRoomLevel = useWordChainStore((s) => s.setRoomLevel);
  const poolInfo = useWordChainStore((s) => s.poolInfo);
  const loadPoolInfo = useWordChainStore((s) => s.loadPoolInfo);

  useEffect(() => {
    loadPoolInfo();
  }, [loadPoolInfo]);

  const playableFor = (level: string) =>
    poolInfo?.levels.find((l) => l.level === level)?.playable;

  const [joinCode, setJoinCode] = useState('');
  const [tab, setTab] = useState<'create' | 'join'>('create');

  const switchTab = (next: 'create' | 'join') => {
    setTab(next);
    clearSocketError();
  };

  return (
    <div className="max-w-[var(--wc-container-narrow)] mx-auto p-4 space-y-6">
      {/* Back button */}
      <button
        onClick={() => setScreen('lobby')}
        className="flex items-center gap-2 text-sm text-gray-400 hover:text-gray-300 transition-colors min-h-[40px] px-2 -ml-2"
      >
        ← Về sảnh chờ
      </button>

      <div className="text-center mb-4">
        <span className="mb-2 flex justify-center text-violet-300"><IconUsers className="w-10 h-10" /></span>
        <h2 className="text-xl font-bold text-white">Phòng riêng</h2>
        <p className="text-sm text-gray-400 mt-1">Chơi cùng bạn bè, không tính RP</p>
      </div>

      {/* Tabs */}
      <div className="flex bg-white/5 rounded-xl p-1 gap-1">
        <button
          onClick={() => switchTab('create')}
          className={`flex-1 min-h-[40px] rounded-lg text-sm font-medium transition-all ${
            tab === 'create' ? 'bg-violet-600/30 text-violet-300' : 'text-gray-400 hover:text-gray-300'
          }`}
        >
          Tạo phòng
        </button>
        <button
          onClick={() => switchTab('join')}
          className={`flex-1 min-h-[40px] rounded-lg text-sm font-medium transition-all ${
            tab === 'join' ? 'bg-violet-600/30 text-violet-300' : 'text-gray-400 hover:text-gray-300'
          }`}
        >
          Vào phòng
        </button>
      </div>

      {tab === 'create' ? (
        <div className="bg-white/[0.03] border border-white/10 rounded-2xl p-6 text-center space-y-4">
          <p className="text-sm text-gray-400">
            Tạo phòng mới và gửi mã 6 ký tự cho bạn bè để cùng chơi.
          </p>

          {/* Pha 2: chọn trần cấp cho phòng — cùng mẫu chip với sảnh
              Học từ mới (nút thật, aria-pressed, kèm số từ pool).
              "Không giới hạn" = phòng luật tự do như trước đây; chọn
              một cấp thì cả phòng chỉ dùng từ thuộc cấp đó trở xuống
              (luỹ tiến), từ ngoài cấp bị chặn nhưng không trừ mạng. */}
          <div className="text-left">
            <p id="room-level-label" className="text-xs font-semibold text-violet-200/90 mb-1.5">
              Trần cấp của phòng (gồm mọi cấp dưới)
            </p>
            <div className="flex flex-wrap gap-1.5" role="group" aria-labelledby="room-level-label">
              <button
                type="button"
                aria-pressed={selectedRoomLevel === null}
                onClick={() => setRoomLevel(null)}
                className={`min-h-[40px] rounded-lg border px-3 py-1.5 text-sm transition-all ${
                  selectedRoomLevel === null
                    ? 'bg-violet-500/30 border-violet-400/60 text-violet-100 font-bold shadow-sm'
                    : 'bg-white/[0.03] border-white/10 text-gray-300 hover:border-violet-500/40 hover:text-violet-200'
                }`}
              >
                Không giới hạn
              </button>
              {CEFR_LEVEL_CAPS.map((level) => {
                const playable = playableFor(level);
                const selected = selectedRoomLevel === level;
                return (
                  <button
                    key={level}
                    type="button"
                    aria-pressed={selected}
                    onClick={() => setRoomLevel(level)}
                    className={`min-h-[40px] rounded-lg border px-3 py-1.5 text-sm transition-all ${
                      selected
                        ? 'bg-violet-500/30 border-violet-400/60 text-violet-100 font-bold shadow-sm'
                        : 'bg-white/[0.03] border-white/10 text-gray-300 hover:border-violet-500/40 hover:text-violet-200'
                    }`}
                  >
                    {level}
                    {typeof playable === 'number' && (
                      <span className={`ml-1.5 text-[11px] ${selected ? 'text-violet-200' : 'text-gray-500'}`}>
                        {playable.toLocaleString('vi-VN')} từ
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
            <p className="mt-2 text-xs text-gray-400">
              {selectedRoomLevel
                ? `Phòng cấp ${selectedRoomLevel}: chỉ dùng từ cấp ${selectedRoomLevel} trở xuống — luật chung công bằng khi bạn bè lệch trình độ.`
                : 'Không giới hạn: dùng mọi từ trong từ điển như luật phòng riêng trước đây.'}
            </p>
          </div>

          <button
            onClick={createCustomRoom}
            className="px-8 py-3 bg-gradient-to-r from-violet-600 to-purple-600 hover:from-violet-500 hover:to-purple-500 text-white font-semibold rounded-xl transition-all hover:shadow-lg hover:shadow-violet-500/25"
          >
            Tạo phòng mới
          </button>
          {/* P0-2: lỗi tạo phòng từ server (vd NOT_REGISTERED) hiện tại chỗ */}
          {socketError && (
            <p role="alert" className="text-sm text-red-400">
              {socketError.message}
            </p>
          )}
        </div>
      ) : (
        <div className="bg-white/[0.03] border border-white/10 rounded-2xl p-6 space-y-4">
          <p className="text-sm text-gray-400 text-center">
            Nhập mã phòng 6 ký tự để vào chơi cùng bạn bè.
          </p>
          <input
            type="text"
            value={joinCode}
            onChange={(e) => {
              setJoinCode(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6));
              // Sửa mã → ẩn lỗi của lần thử trước (vd "Phòng không tồn tại").
              if (socketError) clearSocketError();
            }}
            placeholder="ABCDEF"
            maxLength={6}
            className="w-full px-4 py-3 bg-white/5 border border-white/10 rounded-xl text-white text-center text-2xl font-mono tracking-[0.3em] placeholder-gray-400 focus:outline-none focus:ring-2 focus:ring-violet-500/50 uppercase"
          />
          {/* P0-2: lỗi vào phòng từ server (sai mã, phòng đầy…) hiện ngay dưới ô mã */}
          {socketError && (
            <p role="alert" className="text-sm text-red-400 text-center">
              {socketError.message}
            </p>
          )}
          <button
            onClick={() => joinCode.length === 6 && joinCustomRoom(joinCode)}
            disabled={joinCode.length !== 6}
            className="w-full py-3 bg-gradient-to-r from-violet-600 to-purple-600 hover:from-violet-500 hover:to-purple-500 text-white font-semibold rounded-xl transition-all disabled:opacity-30 disabled:cursor-not-allowed"
          >
            Vào phòng
          </button>
        </div>
      )}
    </div>
  );
}
