/**
 * GameTimer — countdown timer for the current turn
 */

import { useState, useEffect, useCallback } from 'react';

/**
 * Thời lượng một lượt theo chế độ (P1-13/E15).
 * Nguồn: sự kiện 'turn:start' phía server CHỈ gửi { matchId, userId,
 * deadline } — không kèm thời lượng — nên FE map theo chế độ đang chơi,
 * khớp cấu hình thật phía server (server/src/game/game.ts):
 * SOLO_TURN_TIME = 10_000 (Đấu hạng đơn + Phòng riêng),
 * VOCAB_TURN_TIME = 15_000 (Học từ mới).
 * Nếu sau này server bổ sung trường thời lượng vào 'turn:start' thì ưu
 * tiên dùng giá trị đó thay cho bảng map này.
 */
export function turnDurationForMode(mode: string | null): number {
  return mode === 'vocab_practice' ? 15_000 : 10_000;
}

interface GameTimerProps {
  deadline: number;    // timestamp in ms
  isMyTurn: boolean;
  /** Tổng thời lượng của lượt (ms) — mẫu số cho thanh tiến độ.
   *  Trước đây khoá cứng 10s nên ở Học từ mới (15s/lượt) thanh chạy
   *  sai: đầy 100% khi mới hết 2/3 lượt (E15). */
  totalMs?: number;
}

export default function GameTimer({ deadline, isMyTurn, totalMs = 10_000 }: GameTimerProps) {
  const [remaining, setRemaining] = useState(0);

  const updateTimer = useCallback(() => {
    const now = Date.now();
    const diff = Math.max(0, deadline - now);
    setRemaining(diff);
  }, [deadline]);

  useEffect(() => {
    updateTimer();
    const interval = setInterval(updateTimer, 50);
    return () => clearInterval(interval);
  }, [updateTimer]);

  const seconds = Math.ceil(remaining / 1000);
  const progress = deadline > 0 ? Math.min(1, Math.max(0, remaining / totalMs)) : 0;
  const isLow = seconds <= 3;

  return (
    <div className="flex flex-col items-center gap-1">
      <div className={`text-3xl font-bold tabular-nums transition-colors ${
        isLow ? 'text-red-400 animate-pulse' : isMyTurn ? 'text-[var(--wc-accent-text)]' : 'text-gray-400'
      }`}>
        {seconds}s
      </div>
      <div className="w-32 h-1.5 bg-white/10 rounded-full overflow-hidden">
        <div
          className={`h-full rounded-full transition-all duration-100 ${
            isLow ? 'bg-red-500' : 'bg-[var(--wc-accent)]'
          }`}
          style={{ width: `${progress * 100}%` }}
        />
      </div>
    </div>
  );
}
