/**
 * GameTimer — countdown timer for the current turn
 */

import { useState, useEffect, useCallback } from 'react';

/**
 * Thời lượng một lượt theo chế độ (P1-13/E15).
 * Nay server ĐÃ gửi kèm 'turnDurationMs' + 'serverNow' trong
 * 'turn:start'/'match:state': store giữ thời lượng thật và độ lệch
 * đồng hồ, GameScreen truyền xuống qua props (totalMs/clockOffsetMs).
 * Bảng map theo mode dưới đây chỉ còn là FALLBACK khi server cũ chưa
 * gửi các trường đó, khớp cấu hình thật phía server
 * (server/src/game/game.ts): SOLO_TURN_TIME = 10_000 (Đấu hạng đơn +
 * Phòng riêng), VOCAB_TURN_TIME = 15_000 (Học từ mới).
 */
export function turnDurationForMode(mode: string | null): number {
  return mode === 'vocab_practice' ? 15_000 : 10_000;
}

/**
 * Phần thời gian còn lại của lượt (ms) — hàm thuần để test.
 *
 * - `clockOffsetMs` = serverNow − giờ máy khách, đo tại lúc nhận sự kiện
 *   lượt: cộng vào giờ địa phương trước khi trừ deadline để triệt tiêu
 *   lệch đồng hồ giữa máy khách và server. Thiếu hiệu chỉnh này, máy
 *   khách chậm giờ hơn server sẽ hiển thị số giây bị thổi phồng
 *   (đã gặp: lượt 10s hiện 96s trên máy lệch ~86s).
 * - Kết quả LUÔN kẹp trong [0, durationMs]: số hiển thị không bao giờ
 *   vượt thời lượng thật của lượt và không âm, kể cả khi hiệu chỉnh
 *   chưa có (server cũ) hoặc đồng hồ khách nhảy bất thường.
 * - durationMs <= 0 (chưa rõ thời lượng) → chỉ kẹp dưới tại 0.
 */
export function computeRemainingMs(
  deadline: number,
  nowMs: number,
  clockOffsetMs: number,
  durationMs: number,
): number {
  if (!deadline || deadline <= 0) return 0;
  const raw = deadline - (nowMs + clockOffsetMs);
  const clampedLow = Math.max(0, raw);
  return durationMs > 0 ? Math.min(clampedLow, durationMs) : clampedLow;
}

interface GameTimerProps {
  deadline: number;    // timestamp in ms (theo đồng hồ server)
  isMyTurn: boolean;
  /** Tổng thời lượng của lượt (ms) — mẫu số cho thanh tiến độ.
   *  Trước đây khoá cứng 10s nên ở Học từ mới (15s/lượt) thanh chạy
   *  sai: đầy 100% khi mới hết 2/3 lượt (E15). */
  totalMs?: number;
  /** Lệch đồng hồ máy khách so với server (ms) từ store — xem
   *  computeRemainingMs. Mặc định 0 (server cũ không gửi serverNow). */
  clockOffsetMs?: number;
  /** Đợt A: khi lượt đang tạm dừng (chỉ ván luyện bot, hộp thoại đang
   *  mở), số ms còn lại do server báo qua 'turn:paused' — đồng hồ
   *  hiển thị ĐÚNG số này đứng yên, không đếm theo deadline nữa.
   *  null/undefined = không paused, đếm bình thường. */
  pausedRemainingMs?: number | null;
}

export default function GameTimer({ deadline, isMyTurn, totalMs = 10_000, clockOffsetMs = 0, pausedRemainingMs = null }: GameTimerProps) {
  const [remaining, setRemaining] = useState(0);
  const isPaused = pausedRemainingMs !== null && pausedRemainingMs !== undefined;

  const updateTimer = useCallback(() => {
    if (pausedRemainingMs !== null && pausedRemainingMs !== undefined) {
      setRemaining(Math.max(0, Math.min(pausedRemainingMs, totalMs > 0 ? totalMs : pausedRemainingMs)));
      return;
    }
    setRemaining(computeRemainingMs(deadline, Date.now(), clockOffsetMs, totalMs));
  }, [deadline, clockOffsetMs, totalMs, pausedRemainingMs]);

  useEffect(() => {
    updateTimer();
    const interval = setInterval(updateTimer, 50);
    return () => clearInterval(interval);
  }, [updateTimer]);

  const seconds = Math.ceil(remaining / 1000);
  const progress = deadline > 0 || isPaused ? Math.min(1, Math.max(0, remaining / totalMs)) : 0;
  // Chưa có lượt nào bắt đầu (deadline = 0 — khoảng trống giữa
  // 'match:start' và 'turn:start' đầu tiên, khi store vừa reset
  // turnDeadline về 0): đây KHÔNG phải "hết giờ", nên không được
  // hiện "0s" đỏ nhấp nháy như sắp bị trừ mạng (bất thường kiểm thử
  // live 2026-10-24: ảnh chụp dính đúng khung này trong khi dữ liệu
  // trang đã là lượt mới 15s). Hiện thời lượng lượt ở trạng thái
  // trung tính (xám, không pulse) cho tới khi deadline thật tới.
  const hasDeadline = deadline > 0 || isPaused;
  // Đang paused thì không nhấp nháy "sắp hết giờ" — đồng hồ đứng yên.
  const isLow = hasDeadline && !isPaused && seconds <= 3;
  const displaySeconds = hasDeadline ? seconds : Math.ceil(totalMs / 1000);

  return (
    <div className="flex flex-col items-center gap-1">
      <div className={`text-3xl font-bold tabular-nums transition-colors ${
        isLow ? 'text-red-400 animate-pulse' : isMyTurn ? 'text-[var(--wc-accent-text)]' : 'text-gray-400'
      }`}>
        {displaySeconds}s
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
