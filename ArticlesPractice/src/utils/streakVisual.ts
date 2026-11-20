import type { StreakStatus } from '../services/streak';

/**
 * STREAK HƯỚNG A (2026-11-20) — helper THUẦN cho lớp hình ảnh
 * "lửa sống", tách khỏi component để khoá bằng test:
 *
 * - flameTierForStreak: cấp tiến hoá của ngọn lửa ở StreakPanel
 *   theo độ dài chuỗi (lửa lớn dần + quầng sáng theo thâm niên,
 *   vay nguyên lý Duolingo "phần thưởng thị giác tăng theo
 *   streak"). Ngưỡng bám các cột mốc đã có của luật streak
 *   (3/7/14/30/50/100…): cấp đổi ở 7 / 30 / 100.
 * - shouldFireDayCountedMoment: quyết định bắn "khoảnh khắc
 *   streak tăng" ở bề mặt hoàn thành — CHỈ khi ngày hôm nay vừa
 *   chuyển từ chưa-tính sang đã-tính (hoạt động ĐẦU TIÊN trong
 *   ngày) hoặc streak vừa tăng trong lúc hôm nay đã tính (đứt
 *   chuỗi được khôi phục ngay trong ngày). Hoạt động thứ 2+ khi
 *   hôm nay đã tính từ trước → KHÔNG bắn lại.
 */

export type StreakFlameTier = 0 | 1 | 2 | 3;

export function flameTierForStreak(currentStreak: number): StreakFlameTier {
  if (currentStreak >= 100) return 3;
  if (currentStreak >= 30) return 2;
  if (currentStreak >= 7) return 1;
  return 0;
}

/** Cỡ lửa (px) ở panel theo cấp — chip giữ cố định 20px, không dùng bảng này. */
export const FLAME_TIER_SIZE: Record<StreakFlameTier, number> = {
  0: 40,
  1: 48,
  2: 56,
  3: 64,
};

export function shouldFireDayCountedMoment(
  prev: StreakStatus | null,
  next: StreakStatus,
): boolean {
  if (!next.todayCounted) return false;
  if (!prev) {
    // Chưa có bản cũ trong store (bề mặt hoàn thành là nơi đầu
    // tiên nạp streak trong phiên): bề mặt chỉ gọi khi vừa hoàn
    // thành thật (cổng `active` của từng bề mặt) nên hôm nay vừa
    // được tính bởi chính hoạt động này — bắn khoảnh khắc.
    return next.currentStreak > 0;
  }
  if (!prev.todayCounted) return true;
  // Hôm nay đã tính từ trước: chỉ bắn khi streak THẬT SỰ tăng
  // (khôi phục đứt chuỗi trong ngày) — hoạt động thường thứ 2+
  // không đổi streak nên không bắn lại.
  return next.currentStreak > prev.currentStreak;
}
