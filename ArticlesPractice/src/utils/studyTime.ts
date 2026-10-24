/**
 * Helper hiển thị cho cụm học từ vựng (TT-01): định dạng thời lượng
 * học từ mili-giây, và số ngày tới hạn ôn theo NGÀY Asia/Saigon
 * (khớp study_date phía server — không dùng ngày UTC của máy).
 */

export function formatStudyMs(ms: number): string {
  const totalSeconds = Math.round(ms / 1000);
  if (totalSeconds < 60) return `${totalSeconds} giây`;
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  if (minutes < 60) {
    return seconds > 0 ? `${minutes} phút ${seconds} giây` : `${minutes} phút`;
  }
  const hours = Math.floor(minutes / 60);
  const restMinutes = minutes % 60;
  return restMinutes > 0 ? `${hours} giờ ${restMinutes} phút` : `${hours} giờ`;
}

function saigonDateString(d: Date): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Saigon',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(d);
}

function dateStringToUtcMs(dateStr: string): number {
  return new Date(`${dateStr}T00:00:00Z`).getTime();
}

/** Số ngày (theo lịch Saigon) từ hôm nay tới mốc hạn ôn; 0 nếu hạn là hôm nay/đã qua. */
export function daysUntilDue(nextDueAtIso: string, now: Date = new Date()): number {
  const todayStr = saigonDateString(now);
  const dueStr = saigonDateString(new Date(nextDueAtIso));
  const diff = Math.round((dateStringToUtcMs(dueStr) - dateStringToUtcMs(todayStr)) / 86400000);
  return Math.max(0, diff);
}

/** Nhãn thứ trong tuần rút gọn cho biểu đồ 7 ngày (từ chuỗi YYYY-MM-DD). */
export function weekdayLabel(dateStr: string): string {
  const d = new Date(`${dateStr}T12:00:00Z`);
  const weekday = d.getUTCDay(); // 0 = Chủ nhật
  return ['CN', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7'][weekday];
}
