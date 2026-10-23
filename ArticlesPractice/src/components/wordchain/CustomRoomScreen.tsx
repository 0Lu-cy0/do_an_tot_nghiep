/**
 * CustomRoomScreen — Create or join a custom room
 * Spec: FR-07, Section 8.1, screen 8
 */

import { useState } from 'react';
import { useWordChainStore } from '../../stores/wordChainStore';
import { IconUsers } from './icons';

export default function CustomRoomScreen() {
  const createCustomRoom = useWordChainStore((s) => s.createCustomRoom);
  const joinCustomRoom = useWordChainStore((s) => s.joinCustomRoom);
  const setScreen = useWordChainStore((s) => s.setScreen);
  const socketError = useWordChainStore((s) => s.socketError);
  const clearSocketError = useWordChainStore((s) => s.clearSocketError);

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
