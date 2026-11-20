/**
 * Test STREAK HƯỚNG A (2026-11-20) cho helper thuần streakVisual:
 * cấp tiến hoá của lửa panel + cổng bắn "khoảnh khắc streak tăng"
 * (chỉ hoạt động đầu tiên trong ngày / streak thật sự tăng, không
 * bắn lại cho hoạt động thứ 2+).
 */
import { describe, it, expect } from 'vitest';
import { flameTierForStreak, shouldFireDayCountedMoment } from '../../utils/streakVisual';
import type { StreakStatus } from '../../services/streak';

function fixture(overrides: Partial<StreakStatus> = {}): StreakStatus {
  return {
    currentStreak: 5,
    longestStreak: 9,
    totalDays: 12,
    freezesAvailable: 2,
    freezeCap: 2,
    todayCounted: true,
    unitsToday: 1,
    dailyTarget: 2,
    timezone: 'Asia/Ho_Chi_Minh',
    week: [],
    repair: null,
    repairJustApplied: null,
    pendingMilestone: null,
    nextMilestone: 7,
    daysToNextMilestone: 2,
    ...overrides,
  };
}

describe('flameTierForStreak', () => {
  it('đổi cấp đúng các ngưỡng 7 / 30 / 100', () => {
    expect(flameTierForStreak(0)).toBe(0);
    expect(flameTierForStreak(3)).toBe(0);
    expect(flameTierForStreak(6)).toBe(0);
    expect(flameTierForStreak(7)).toBe(1);
    expect(flameTierForStreak(29)).toBe(1);
    expect(flameTierForStreak(30)).toBe(2);
    expect(flameTierForStreak(99)).toBe(2);
    expect(flameTierForStreak(100)).toBe(3);
    expect(flameTierForStreak(365)).toBe(3);
  });
});

describe('shouldFireDayCountedMoment', () => {
  it('hoạt động đầu tiên trong ngày (chưa tính → đã tính): bắn', () => {
    const prev = fixture({ currentStreak: 4, todayCounted: false, unitsToday: 0 });
    const next = fixture({ currentStreak: 5, todayCounted: true, unitsToday: 1 });
    expect(shouldFireDayCountedMoment(prev, next)).toBe(true);
  });

  it('hoạt động thứ 2+ trong ngày (đã tính từ trước, streak không đổi): KHÔNG bắn', () => {
    const prev = fixture({ currentStreak: 5, todayCounted: true, unitsToday: 1 });
    const next = fixture({ currentStreak: 5, todayCounted: true, unitsToday: 2 });
    expect(shouldFireDayCountedMoment(prev, next)).toBe(false);
  });

  it('hôm nay chưa được tính ở cả hai bản: KHÔNG bắn', () => {
    const prev = fixture({ currentStreak: 4, todayCounted: false, unitsToday: 0 });
    const next = fixture({ currentStreak: 4, todayCounted: false, unitsToday: 0 });
    expect(shouldFireDayCountedMoment(prev, next)).toBe(false);
  });

  it('streak tăng trong lúc hôm nay đã tính (khôi phục trong ngày): bắn', () => {
    const prev = fixture({ currentStreak: 0, todayCounted: true, unitsToday: 1 });
    const next = fixture({ currentStreak: 10, todayCounted: true, unitsToday: 2 });
    expect(shouldFireDayCountedMoment(prev, next)).toBe(true);
  });

  it('chưa có bản cũ (prev null): bắn khi hôm nay đã tính và streak > 0', () => {
    expect(shouldFireDayCountedMoment(null, fixture({ currentStreak: 1 }))).toBe(true);
    expect(
      shouldFireDayCountedMoment(null, fixture({ currentStreak: 0, todayCounted: false })),
    ).toBe(false);
  });
});
