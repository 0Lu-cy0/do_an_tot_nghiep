/**
 * Test thuật toán fold của streak (services/streak.ts) — hàm
 * THUẦN nên không mock DB: khoá đúng các ca ở cuối mục 3 của
 * bản thiết kế (research_notes/streak-implementation):
 * chuỗi liền mạch; lỡ 1 ngày có freeze; lỡ ngày hết freeze →
 * đứt; nạp freeze thứ Hai; bucket 02:30 → hôm trước; khôi
 * phục đủ 2 đơn vị trong 48h; khôi phục trễ hạn; khôi phục
 * lần 2 trong 30 ngày bị chặn; mốc 7 nâng trần lên 3; ngày
 * hôm nay dở không đứt; freeze không tính vào total_days.
 *
 * Quy ước fixture: múi giờ Asia/Ho_Chi_Minh (UTC+7, không
 * DST). Một "đơn vị thuộc ngày luyện D" = instant 01:00 UTC
 * của D (= 08:00 giờ địa phương, trừ 3 giờ bucket vẫn là D,
 * và đứng trước mốc now của chính ngày D). Tuần kiểm chứng:
 * 2026-11-16 (thứ Hai) … 2026-11-22 (Chủ Nhật); 2026-11-20
 * là thứ Sáu.
 */
import { describe, it, expect } from 'vitest';
import {
  foldStreak,
  practiceDayKey,
  practiceDayStartInstant,
  type FoldInput,
  type StreakRepairRecord,
} from '../../services/streak';

const TZ = 'Asia/Ho_Chi_Minh';

/** Instant thuộc ngày luyện `day` (01:00 UTC = 08:00 HCM). */
function at(day: string, extraMinutes = 0): Date {
  return new Date(new Date(`${day}T01:00:00.000Z`).getTime() + extraMinutes * 60000);
}

/** "Bây giờ" = 12:00 giờ địa phương của ngày luyện `day`. */
function nowOn(day: string): Date {
  return new Date(`${day}T05:00:00.000Z`); // 05:00 UTC = 12:00 HCM
}

function fold(partial: Partial<FoldInput> & { occurredAts: Date[] }): ReturnType<typeof foldStreak> {
  return foldStreak({
    repairs: [],
    freezeCap: 2,
    timeZone: TZ,
    lastMilestone: 0,
    now: nowOn('2026-11-20'),
    ...partial,
  });
}

describe('practiceDayKey / practiceDayStartInstant — bucket 03:00', () => {
  it('hoạt động 02:30 rạng sáng thuộc về ngày luyện hôm trước', () => {
    // 2026-11-19T19:30Z = 2026-11-20 02:30 giờ HCM
    expect(practiceDayKey(new Date('2026-11-19T19:30:00.000Z'), TZ)).toBe('2026-11-19');
  });

  it('đúng 03:00 là mốc mở ngày luyện mới', () => {
    // 2026-11-19T20:00Z = 2026-11-20 03:00 giờ HCM
    expect(practiceDayKey(new Date('2026-11-19T20:00:00.000Z'), TZ)).toBe('2026-11-20');
    // 02:59:59 vẫn thuộc ngày trước
    expect(practiceDayKey(new Date('2026-11-19T19:59:59.000Z'), TZ)).toBe('2026-11-19');
  });

  it('mốc bắt đầu ngày luyện = 03:00 địa phương', () => {
    expect(practiceDayStartInstant('2026-11-20', TZ).toISOString()).toBe(
      '2026-11-19T20:00:00.000Z'
    );
  });
});

describe('foldStreak — chuỗi và freeze', () => {
  it('chuỗi liền mạch 4 ngày, hôm nay chưa học: streak giữ nguyên (ngày dở không đứt)', () => {
    const r = fold({
      occurredAts: [at('2026-11-16'), at('2026-11-17'), at('2026-11-18'), at('2026-11-19')],
      freezeCap: 0, // không freeze nào cứu được — hôm nay dở vẫn không đứt
    });
    expect(r.currentStreak).toBe(4);
    expect(r.longestStreak).toBe(4);
    expect(r.totalDays).toBe(4);
    expect(r.todayCounted).toBe(false);
    expect(r.unitsToday).toBe(0);
    expect(r.repair).toBeNull();
    expect(r.repairToRecord).toBeNull();
  });

  it('hoạt động hôm nay cộng vào streak hiển thị', () => {
    const r = fold({
      occurredAts: [at('2026-11-19'), at('2026-11-20')],
    });
    expect(r.currentStreak).toBe(2);
    expect(r.todayCounted).toBe(true);
    expect(r.unitsToday).toBe(1);
    expect(r.totalDays).toBe(2);
  });

  it('lỡ 1 ngày còn freeze: ngày đó được phủ, streak +1 nhưng total_days không tăng', () => {
    const r = fold({
      occurredAts: [at('2026-11-16'), at('2026-11-17'), at('2026-11-19')],
    });
    expect(r.currentStreak).toBe(4); // 16, 17, 18 (đóng băng), 19
    expect(r.totalDays).toBe(3);
    expect(r.freezesAvailable).toBe(1);
    expect(r.week.find((d) => d.date === '2026-11-18')?.state).toBe('frozen');
  });

  it('lỡ ngày khi hết freeze → đứt, chào khôi phục trong hạn', () => {
    const r = fold({
      // 16 học; 17, 18 lần lượt đốt 2 freeze (streak 3); 19 trống, hết freeze → đứt
      occurredAts: [at('2026-11-16')],
    });
    expect(r.currentStreak).toBe(0);
    expect(r.longestStreak).toBe(3);
    expect(r.totalDays).toBe(1);
    expect(r.repair).not.toBeNull();
    expect(r.repair?.brokenStreak).toBe(3);
    expect(r.repair?.unitsNeeded).toBe(2);
    expect(r.repair?.unitsDone).toBe(0);
    // deadline = cuối ngày lỡ 19/11 (03:00 20/11 HCM) + 48h = 03:00 22/11 HCM
    expect(r.repair?.deadline).toBe('2026-11-21T20:00:00.000Z');
  });

  it('nạp freeze vào thứ Hai: tuần mới có ô phủ trở lại', () => {
    const r = fold({
      occurredAts: [
        at('2026-11-11'), // streak 1
        // 12 trống: đốt 1 freeze (streak 2, còn 1 ô)
        at('2026-11-13'),
        at('2026-11-14'),
        at('2026-11-15'), // streak 5, vẫn còn đúng 1 ô freeze
        // thứ Hai 16: nạp về 2 → 16 và 17 đều được phủ (streak 7)
      ],
      now: nowOn('2026-11-18'),
    });
    // Không có nạp thứ Hai: 16 đốt ô cuối, 17 đứt (streak về 0 +
    // chào khôi phục). Có nạp: chuỗi sống nguyên qua cả hai ngày.
    expect(r.currentStreak).toBe(7);
    expect(r.freezesAvailable).toBe(0);
    expect(r.repair).toBeNull();
  });

  it('đạt mốc 7: trần freeze tăng vĩnh viễn lên 3 + pendingMilestone = 7', () => {
    const days = ['2026-11-13', '2026-11-14', '2026-11-15', '2026-11-16', '2026-11-17', '2026-11-18', '2026-11-19'];
    const r = fold({ occurredAts: days.map((d) => at(d)) });
    expect(r.currentStreak).toBe(7);
    expect(r.freezeCap).toBe(3);
    expect(r.pendingMilestone).toBe(7);
    expect(r.nextMilestone).toBe(14);
    expect(r.daysToNextMilestone).toBe(7);
  });

  it('last_milestone đã ghi thì pendingMilestone trống', () => {
    const days = ['2026-11-13', '2026-11-14', '2026-11-15', '2026-11-16', '2026-11-17', '2026-11-18', '2026-11-19'];
    const r = fold({ occurredAts: days.map((d) => at(d)), lastMilestone: 7 });
    expect(r.pendingMilestone).toBeNull();
  });
});

describe('foldStreak — khôi phục sau đứt', () => {
  const base = {
    freezeCap: 0, // không freeze: ngày trống là đứt ngay, tách bạch logic repair
  };

  it('đủ 2 đơn vị trong 48h → ghi repair, streak = cũ + ngày quay lại', () => {
    const r = fold({
      ...base,
      occurredAts: [
        at('2026-11-16'),
        at('2026-11-17'),
        // 18 trống → đứt (brokenStreak 2); 19 quay lại với 2 đơn vị
        at('2026-11-19'),
        at('2026-11-19', 30),
      ],
    });
    expect(r.repairToRecord).toEqual({ breakDay: '2026-11-18', restoredStreak: 3 });
    expect(r.repair).toBeNull();
    expect(r.currentStreak).toBe(3);
    expect(r.totalDays).toBe(3);
    expect(r.week.find((d) => d.date === '2026-11-18')?.state).toBe('repaired');
  });

  it('quay lại chính là hôm nay với 2 đơn vị → khôi phục và tính cả hôm nay', () => {
    const r = fold({
      ...base,
      occurredAts: [at('2026-11-18'), at('2026-11-20'), at('2026-11-20', 45)],
      now: nowOn('2026-11-20'),
    });
    // 18 học (1), 19 đứt, hôm nay 20 là ngày quay lại (break_day + 2)
    expect(r.repairToRecord).toEqual({ breakDay: '2026-11-19', restoredStreak: 2 });
    expect(r.currentStreak).toBe(2);
    expect(r.todayCounted).toBe(true);
  });

  it('mới 1 đơn vị trong cửa sổ → chào khôi phục với unitsDone = 1', () => {
    const r = fold({
      ...base,
      occurredAts: [at('2026-11-16'), at('2026-11-17'), at('2026-11-19')],
    });
    expect(r.repairToRecord).toBeNull();
    expect(r.repair?.brokenStreak).toBe(2);
    expect(r.repair?.unitsDone).toBe(1);
    expect(r.currentStreak).toBe(1); // chuỗi mới bắt đầu từ ngày quay lại
  });

  it('quay lại trễ hạn (sau break_day + 2) → đứt hẳn, streak mới từ ngày quay lại', () => {
    const r = fold({
      ...base,
      occurredAts: [
        at('2026-11-16'),
        at('2026-11-17'),
        // đứt ở 18; 21 (= break_day + 3, ngoài cửa sổ) mới quay lại với 2 đơn vị
        at('2026-11-21'),
        at('2026-11-21', 30),
      ],
      now: nowOn('2026-11-21'),
    });
    expect(r.repairToRecord).toBeNull();
    expect(r.repair).toBeNull();
    expect(r.currentStreak).toBe(1);
    expect(r.longestStreak).toBe(2);
  });

  it('đã dùng khôi phục trong 30 ngày → lần đứt mới không được khôi phục nữa', () => {
    const priorRepair: StreakRepairRecord = {
      breakDay: '2026-11-12',
      restoredStreak: 3,
      usedAt: new Date('2026-11-15T05:00:00.000Z'),
    };
    const r = fold({
      ...base,
      repairs: [priorRepair],
      occurredAts: [
        at('2026-11-09'),
        at('2026-11-10'),
        at('2026-11-11'),
        // 12 trống — được repair cũ bắc cầu
        at('2026-11-13'),
        at('2026-11-14'),
        at('2026-11-15'),
        // 16 trống → đứt lần hai (brokenStreak 6); 17 quay lại 2 đơn vị
        at('2026-11-17'),
        at('2026-11-17', 30),
      ],
      now: nowOn('2026-11-18'),
    });
    expect(r.repairToRecord).toBeNull();
    expect(r.repair).toBeNull(); // đứt hẳn — không chào khôi phục
    expect(r.longestStreak).toBe(6);
    expect(r.currentStreak).toBe(1); // chuỗi mới từ 17/11
  });

  it('repair đã ghi từ lần fold trước: ngày lỡ được bắc cầu ở mọi lần fold sau', () => {
    const recorded: StreakRepairRecord = {
      breakDay: '2026-11-18',
      restoredStreak: 3,
      usedAt: new Date('2026-11-19T05:00:00.000Z'),
    };
    const r = fold({
      ...base,
      repairs: [recorded],
      occurredAts: [at('2026-11-16'), at('2026-11-17'), at('2026-11-19'), at('2026-11-19', 30)],
    });
    expect(r.repairToRecord).toBeNull();
    expect(r.currentStreak).toBe(3);
    expect(r.week.find((d) => d.date === '2026-11-18')?.state).toBe('repaired');
  });
});

describe('foldStreak — hiển thị tuần và ca biên', () => {
  it('chưa có hoạt động nào: mọi con số 0, tuần có today/future đúng vị trí', () => {
    const r = fold({ occurredAts: [] });
    expect(r.currentStreak).toBe(0);
    expect(r.totalDays).toBe(0);
    expect(r.freezesAvailable).toBe(2);
    expect(r.nextMilestone).toBe(3);
    expect(r.daysToNextMilestone).toBe(3);
    expect(r.week).toHaveLength(7);
    expect(r.week[0].date).toBe('2026-11-16'); // thứ Hai
    expect(r.week.find((d) => d.date === '2026-11-20')?.state).toBe('today');
    expect(r.week.find((d) => d.date === '2026-11-21')?.state).toBe('future');
    expect(r.week.find((d) => d.date === '2026-11-19')?.state).toBe('missed');
  });

  it('hoạt động 02:30 sáng tính cho hôm qua, không tính hôm nay', () => {
    const r = fold({
      occurredAts: [new Date('2026-11-19T19:30:00.000Z')], // 02:30 HCM ngày 20/11
    });
    expect(r.todayCounted).toBe(false);
    expect(r.currentStreak).toBe(1); // thuộc ngày luyện 19/11
    expect(r.totalDays).toBe(1);
  });

  it('thời điểm tương lai (lệch đồng hồ nguồn) không được tính', () => {
    const r = fold({
      occurredAts: [at('2026-11-19'), at('2026-11-25')],
    });
    expect(r.currentStreak).toBe(1);
    expect(r.totalDays).toBe(1);
  });
});
