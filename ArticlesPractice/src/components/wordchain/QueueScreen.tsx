/**
 * QueueScreen — waiting screen for matchmaking
 * Dùng cho cả Đấu hạng đơn (solo_rank) và Học từ mới (vocab_practice):
 * P1-13 — bấm "Học từ mới" ở sảnh nay chuyển ngay sang màn hình này
 * (trước đây đứng yên ở sảnh như không bấm).
 * P1-12 — có đồng hồ "Đã chờ M:SS" và chỉ MỘT hiệu ứng chờ (vòng xoay);
 * trước đây vòng xoay đôi chồng thêm hàng chấm pulse (E20).
 * Spec: Section 8.1, screen 3
 */

import { useEffect, useState } from 'react';
import { useWordChainStore } from '../../stores/wordChainStore';
import { IconBookOpen, IconSwords } from './icons';

function formatElapsed(totalSeconds: number): string {
  const m = Math.floor(totalSeconds / 60);
  const s = totalSeconds % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

export default function QueueScreen() {
  const leaveQueue = useWordChainStore((s) => s.leaveQueue);
  const gameMode = useWordChainStore((s) => s.gameMode);
  // Pha 3: bracket đã chọn ở sảnh — hiện rõ đang chờ trong bracket nào.
  const selectedRankLevel = useWordChainStore((s) => s.selectedRankLevel);

  const isVocab = gameMode === 'vocab_practice';

  // Đồng hồ chờ: đếm từ lúc vào màn hình này.
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  useEffect(() => {
    const startedAt = Date.now();
    const timer = setInterval(() => {
      setElapsedSeconds(Math.floor((Date.now() - startedAt) / 1000));
    }, 1000);
    return () => clearInterval(timer);
  }, []);

  return (
    <div className="flex items-center justify-center min-h-[60vh] p-4">
      <div className="text-center space-y-6">
        {/* Hiệu ứng chờ duy nhất: vòng xoay (P1-12 — bỏ hàng chấm pulse
            chồng lên như trước) */}
        <div className="relative w-24 h-24 mx-auto">
          <div className="absolute inset-0 rounded-full border-4 border-[rgb(var(--wc-accent-rgb)/0.2)]" />
          <div className="absolute inset-0 rounded-full border-4 border-transparent border-t-[var(--wc-accent)] animate-spin" />
          <div className="absolute inset-0 flex items-center justify-center text-[var(--wc-accent-text)]">
            {isVocab ? <IconBookOpen className="w-7 h-7" /> : <IconSwords className="w-7 h-7" />}
          </div>
        </div>

        <div>
          <h2 className="text-xl font-bold text-white mb-2">
            {isVocab ? 'Đang chuẩn bị ván Học từ mới...' : 'Đang tìm trận...'}
          </h2>
          <p className="text-sm text-gray-400">
            {isVocab
              ? 'Ghép bạn với 4 bot để luyện tập, ván bắt đầu ngay khi sẵn sàng'
              : 'Ghép 5 người chơi cho ván Đấu hạng đơn'}
          </p>
          {!isVocab && (
            <>
              {/* Pha 3: bracket là điều kiện ghép ván — nói rõ cho
                  người chờ biết vì sao chưa ghép được với người ở
                  bracket khác. */}
              <p className="text-sm text-[var(--wc-accent-text-soft)] mt-2 font-medium">
                Bracket cấp {selectedRankLevel} — chỉ ghép với người chơi cùng bracket
              </p>
              <p className="text-xs text-gray-400 mt-1">Bot sẽ lấp chỗ trống nếu không đủ người — bot cũng chơi trong bracket này</p>
            </>
          )}
          {/* P1-12: đồng hồ chờ — trước đây màn hình này không cho biết
              đã chờ bao lâu, rớt socket là quay vô hạn không tín hiệu */}
          <p className="text-sm text-gray-300 mt-3 tabular-nums" role="timer">
            Đã chờ {formatElapsed(elapsedSeconds)}
          </p>
          {/* P1-13: 1 dòng tóm tắt luật trong lúc chờ (bản đầy đủ ở sảnh) */}
          <p className="text-xs text-gray-400 mt-2 max-w-sm mx-auto">
            Luật: từ bạn nối phải bắt đầu bằng chữ cái cuối của từ trước —
            nộp từ sai hoặc hết giờ sẽ mất 1 mạng.
          </p>
        </div>

        {/* Cancel */}
        <button
          onClick={leaveQueue}
          className="px-6 min-h-[40px] inline-flex items-center bg-white/5 hover:bg-white/10 border border-white/10 text-gray-300 rounded-xl text-sm transition-all hover:text-white"
        >
          {isVocab ? 'Hủy, về sảnh' : 'Hủy tìm trận'}
        </button>
        {/* Đợt B (B-03): nói rõ hủy hàng chờ Đấu hạng không bị phạt —
            server 'queue:leave' chỉ gỡ khỏi hàng đợi (matchmaking
            leaveSoloQueue), không trừ RP; audit đã kiểm chứng live
            hủy ở 0:00 về sảnh sạch, RP và lịch sử không đổi. */}
        {!isVocab && (
          <p className="text-xs text-gray-400">
            Hủy lúc này không bị trừ RP hay phạt gì — RP chỉ tính khi ván đã bắt đầu và kết thúc.
          </p>
        )}
      </div>
    </div>
  );
}
