import { useEffect, useRef, useState } from 'react';
import { Check, ChevronDown, Flame, Snowflake, Undo2 } from 'lucide-react';
import type { StreakWeekDay, StreakWeekDayState } from '../services/streak';
import { useStreakStore } from '../stores/useStreakStore';
import { FLAME_TIER_SIZE, flameTierForStreak } from '../utils/streakVisual';
import Skeleton from './ui/Skeleton';
import { primaryButtonClassName } from './ui/Button';

/**
 * STREAK (2026-11-20): panel chuỗi ngày học ở trang Thống kê.
 *
 * Hiển thị theo thiết kế mục 5: streak hiện tại lớn; hàng tuần 7 ô
 * (thứ Hai → Chủ Nhật) với 6 trạng thái; tổng số ngày + streak dài
 * nhất (hai con số KHÔNG bao giờ mất khi đứt chuỗi); ô đóng băng
 * còn lại; mục tiêu hôm nay tách riêng (chỉ hiển thị, không trừng
 * phạt); tiến trình tới cột mốc tiếp theo; dòng múi giờ reset
 * 03:00; khối "Cách tính" minh bạch luật (từ đợt STATS-TOPGRID
 * 2026-11-20: thu gọn sau nút bấm, dòng 03:00 nằm trong khối
 * thu gọn); banner khôi phục khi server báo còn cửa sổ khôi
 * phục 48 giờ.
 *
 * Panel tự nạp dữ liệu qua useStreakStore (dùng chung đệm với chip
 * lửa trên thanh trên cùng) — độc lập với trạng thái tải của phần
 * thống kê luyện gõ: lỗi/tải của panel không ảnh hưởng trang.
 */

const WEEKDAY_SHORT = ['CN', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7'];
const WEEKDAY_FULL = ['Chủ nhật', 'Thứ hai', 'Thứ ba', 'Thứ tư', 'Thứ năm', 'Thứ sáu', 'Thứ bảy'];

/** Thứ trong tuần của dateKey YYYY-MM-DD — dựng Date theo giờ địa
 *  phương từ chính các thành phần ngày (không qua UTC), cùng cách
 *  StatsPage ánh xạ nhãn ngày cho biểu đồ hoạt động. */
function weekdayOfDateKey(dateKey: string): number {
  const [y, m, d] = dateKey.split('-').map(Number);
  return new Date(y, (m ?? 1) - 1, d ?? 1).getDay();
}

function dayOfMonth(dateKey: string): number {
  return Number(dateKey.split('-')[2] ?? 0);
}

/** Nhãn trạng thái cho công nghệ hỗ trợ + tooltip của từng ô ngày. */
const STATE_DESCRIPTION: Record<StreakWeekDayState, string> = {
  done: 'đã hoàn thành ngày luyện',
  frozen: 'được ô đóng băng giữ chuỗi',
  repaired: 'đã đứt nhưng được khôi phục',
  today: 'hôm nay',
  missed: 'không có hoạt động',
  future: 'chưa tới',
};

/**
 * HƯỚNG A (2026-11-20): ô "done" dùng GRADIENT persimmon → hổ
 * phách (lửa cháy có lõi sáng) thay nền phẳng; ô hôm nay ĐÃ học
 * thì lấp đầy cùng gradient + lửa nhỏ thay dấu tích (ngày được
 * "thắp"), bỏ animate-pulse vì ô đã đầy. Chuỗi class của từng
 * trạng thái dựng THAY THẾ trọn bộ như cũ (không nối thêm class
 * màu — bài học cascade Tailwind v4).
 */
const DONE_GRADIENT_CLASS = 'bg-[linear-gradient(160deg,var(--accent)_0%,#FFA53C_100%)]';

const STATE_CELL_CLASS: Record<StreakWeekDayState, string> = {
  done: `border-transparent ${DONE_GRADIENT_CLASS} text-[var(--on-accent)]`,
  frozen: 'border-sky-300/30 bg-sky-400/15 text-sky-200',
  repaired: 'border-2 border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]',
  today: 'border-2 border-[var(--accent)] text-white animate-pulse',
  missed: 'border-white/5 bg-white/[0.02] text-white/30',
  future: 'border-dashed border-white/10 text-white/35',
};

const TODAY_COUNTED_CLASS = `border-2 border-[var(--accent)] ${DONE_GRADIENT_CLASS} text-[var(--on-accent)]`;

/** Vị trí trong dải perfect-week (null = ô rời như thường). */
type StripPosition = 'first' | 'middle' | 'last' | null;

const STRIP_ROUNDING_CLASS: Record<'first' | 'middle' | 'last', string> = {
  first: 'rounded-l-xl rounded-r-none border-r-0',
  middle: 'rounded-none border-x-0',
  last: 'rounded-r-xl rounded-l-none border-l-0',
};

function WeekCell({
  day,
  todayCounted,
  stripPosition = null,
}: {
  day: StreakWeekDay;
  todayCounted: boolean;
  stripPosition?: StripPosition;
}) {
  const weekday = weekdayOfDateKey(day.date);
  const description =
    day.state === 'today'
      ? todayCounted
        ? 'hôm nay — đã tính ngày luyện'
        : 'hôm nay — chưa học'
      : STATE_DESCRIPTION[day.state];
  const stateClass =
    day.state === 'today' && todayCounted ? TODAY_COUNTED_CLASS : STATE_CELL_CLASS[day.state];
  const roundingClass = stripPosition ? STRIP_ROUNDING_CLASS[stripPosition] : 'rounded-xl';
  return (
    <div
      role="listitem"
      aria-label={`${WEEKDAY_FULL[weekday]} ${dayOfMonth(day.date)}: ${description}`}
      title={`${WEEKDAY_FULL[weekday]}: ${description}`}
      className={`flex min-h-[64px] flex-col items-center justify-center gap-1 border px-1 py-2 ${roundingClass} ${stateClass}`}
    >
      <span className="text-[11px] font-medium uppercase tracking-wide opacity-80">
        {WEEKDAY_SHORT[weekday]}
      </span>
      <span className="font-display text-base font-bold leading-none">{dayOfMonth(day.date)}</span>
      <span className="flex h-4 items-center" aria-hidden="true">
        {day.state === 'done' && <Check size={14} strokeWidth={3} />}
        {day.state === 'frozen' && <Snowflake size={14} />}
        {day.state === 'repaired' && <Undo2 size={14} />}
        {day.state === 'today' &&
          (todayCounted ? (
            <Flame size={14} aria-hidden="true" fill="currentColor" />
          ) : (
            <span className="h-1.5 w-1.5 rounded-full bg-[var(--accent)]" />
          ))}
      </span>
    </div>
  );
}

/**
 * HƯỚNG A (2026-11-20) — lửa "anh hùng" cạnh số streak lớn:
 * TIẾN HOÁ theo cấp độ dài chuỗi (helper flameTierForStreak):
 * cỡ tăng 40 → 48 → 56 → 64px, quầng sáng tĩnh mạnh dần, cấp
 * cao nhất (≥100) thêm vòng hào quang tĩnh. Đang cháy (hôm nay
 * đã học) → persimmon tô đặc + nhịp thở; chưa học hôm nay →
 * xám tĩnh như chip. Chỉ transform/opacity động (class breathe),
 * glow là filter TĨNH — đúng ràng buộc hiệu ứng.
 */
function PanelFlame({ currentStreak, lit }: { currentStreak: number; lit: boolean }) {
  const tier = flameTierForStreak(currentStreak);
  const size = FLAME_TIER_SIZE[tier];
  const flameClassName = lit
    ? `text-[var(--accent)] streak-flame-breathe ${
        tier >= 2 ? 'streak-flame-glow-lg' : tier >= 1 ? 'streak-flame-glow' : ''
      }`.trim()
    : 'text-gray-500';
  const flame = (
    <Flame
      size={size}
      aria-hidden="true"
      data-testid="streak-panel-flame"
      data-tier={tier}
      className={flameClassName}
      fill={lit ? 'currentColor' : 'none'}
    />
  );
  if (tier === 3 && lit) {
    return (
      <span className="inline-flex shrink-0 rounded-full border-2 border-[var(--accent)] bg-[var(--accent-soft)] p-2">
        {flame}
      </span>
    );
  }
  return <span className="inline-flex shrink-0">{flame}</span>;
}

function formatDeadline(iso: string): string | null {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  return d.toLocaleString('vi-VN', {
    hour: '2-digit',
    minute: '2-digit',
    day: '2-digit',
    month: '2-digit',
  });
}

export default function StreakPanel() {
  const status = useStreakStore((s) => s.status);
  const loading = useStreakStore((s) => s.loading);
  const error = useStreakStore((s) => s.error);
  const fetchStreak = useStreakStore((s) => s.fetchStreak);
  const sectionRef = useRef<HTMLElement>(null);
  // STATS-TOPGRID (2026-11-20): khối giải thích "Cách tính" mặc
  // định THU GỌN sau một nút bấm — panel hết cao, trang Thống kê
  // thành dashboard hai cột. Nội dung vẫn mount (bọc hidden như
  // tiền lệ thu/mở panel AI) để mở ra là có ngay.
  const [howOpen, setHowOpen] = useState(false);

  // Panel luôn nạp bản mới nhất khi mở trang Thống kê (chip có thể
  // đã nạp từ trước nhưng hoàn thành hoạt động nằm ngoài trang này).
  useEffect(() => {
    void fetchStreak(true);
  }, [fetchStreak]);

  // Chip lửa dẫn tới /stats#streak-panel: dữ liệu về thì cuộn tới
  // panel (scroll-mt lo phần chừa cho thanh sticky phía trên).
  useEffect(() => {
    if (!status) return;
    if (window.location.hash !== '#streak-panel') return;
    sectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }, [status]);

  const week = status && Array.isArray(status.week) && status.week.length === 7 ? status.week : null;
  // Tuần hoàn hảo: cả 7 ngày đều done/frozen — ô "today" kèm
  // todayCounted cũng tính là hoàn thành (ngày hôm nay trong tuần
  // luôn mang trạng thái 'today' ở API, không bao giờ là 'done').
  const perfectWeek =
    week !== null &&
    week.every(
      (d) =>
        d.state === 'done' ||
        d.state === 'frozen' ||
        (d.state === 'today' && status?.todayCounted === true),
    );
  const deadlineText = status?.repair ? formatDeadline(status.repair.deadline) : null;
  const milestonePct =
    status?.nextMilestone && status.nextMilestone > 0
      ? Math.min(100, Math.round((status.currentStreak / status.nextMilestone) * 100))
      : null;

  return (
    <section
      id="streak-panel"
      ref={sectionRef}
      aria-label="Chuỗi ngày học"
      className="scroll-mt-24 rounded-2xl border border-white/10 bg-[var(--surface)] p-5"
    >
      <div className="flex items-center gap-2">
        <Flame size={20} aria-hidden="true" className="text-[var(--accent)]" fill="currentColor" />
        <h2 className="font-display text-base font-bold text-white">Chuỗi ngày học</h2>
      </div>

      {!status && loading && (
        <div aria-busy="true" role="status" aria-label="Đang tải chuỗi ngày học" className="mt-5">
          <Skeleton className="h-12 w-40 rounded" />
          <div className="mt-4 grid grid-cols-7 gap-2">
            {Array.from({ length: 7 }).map((_, i) => (
              <Skeleton key={`streak-day-${i}`} className="h-16 rounded-xl" />
            ))}
          </div>
        </div>
      )}

      {!status && !loading && error && (
        <div className="mt-4 flex flex-wrap items-center gap-3">
          <p className="text-sm text-white/50">Không tải được chuỗi ngày học.</p>
          <button
            type="button"
            onClick={() => void fetchStreak(true)}
            className={`min-h-[44px] rounded-xl px-4 py-2 text-sm font-semibold focus:outline-hidden focus-visible:ring-2 focus-visible:ring-[var(--ring)] ${primaryButtonClassName}`}
          >
            Thử lại
          </button>
        </div>
      )}

      {status && (
        <>
          {/* Số lớn + hai con số vĩnh viễn: tổng ngày và dài nhất
              KHÔNG reset khi đứt chuỗi — khi đứt, người học nhìn
              vào thành tích tích luỹ chứ không chỉ con số 0. */}
          <div className="mt-4 flex flex-wrap items-end justify-between gap-4">
            <div className="flex items-end gap-3">
              <PanelFlame currentStreak={status.currentStreak} lit={status.todayCounted} />
              <div>
                <div className="text-xs uppercase tracking-wider text-white/50">Chuỗi hiện tại</div>
                <div className="mt-1 font-display text-5xl font-bold leading-none text-white">
                  {status.currentStreak}
                  <span className="ml-2 text-base font-medium text-white/50">ngày</span>
                </div>
              </div>
            </div>
            <div className="flex gap-6 text-right">
              <div>
                <div className="text-xs uppercase tracking-wider text-white/50">Tổng ngày đã học</div>
                <div className="mt-1 font-display text-2xl font-bold text-white">{status.totalDays}</div>
              </div>
              <div>
                <div className="text-xs uppercase tracking-wider text-white/50">Dài nhất</div>
                <div className="mt-1 font-display text-2xl font-bold text-white">{status.longestStreak}</div>
              </div>
            </div>
          </div>

          {status.repair && (
            <div
              role="status"
              className="mt-4 rounded-xl border border-amber-400/30 bg-amber-400/10 px-4 py-3 text-sm text-amber-200"
            >
              Streak {status.repair.brokenStreak} ngày vừa đứt — hoàn thành {status.repair.unitsNeeded}{' '}
              hoạt động{deadlineText ? ` trước ${deadlineText}` : ''} để khôi phục (đã làm{' '}
              {status.repair.unitsDone}/{status.repair.unitsNeeded}).
            </div>
          )}

          {week && (
            // HƯỚNG A: tuần hoàn hảo (7/7 done/frozen) → các ô
            // NỐI thành một dải liên tục (gap-0 + bo góc chỉ ở
            // hai đầu) như thanh streak của Duolingo; tuần thường
            // giữ ô rời gap-2.
            <div
              role="list"
              aria-label="Tuần này"
              className={`mt-5 grid grid-cols-7 ${perfectWeek ? 'gap-0' : 'gap-2'}`}
            >
              {week.map((day, i) => (
                <WeekCell
                  key={day.date}
                  day={day}
                  todayCounted={status.todayCounted}
                  stripPosition={
                    perfectWeek ? (i === 0 ? 'first' : i === week.length - 1 ? 'last' : 'middle') : null
                  }
                />
              ))}
            </div>
          )}

          <div className="mt-5 grid gap-4 sm:grid-cols-2">
            <div>
              <div className="flex items-center gap-2 text-xs uppercase tracking-wider text-white/50">
                <Snowflake size={14} aria-hidden="true" className="text-sky-300" />
                Ô đóng băng
              </div>
              <div
                className="mt-2 flex items-center gap-1.5"
                aria-label={`Còn ${status.freezesAvailable} trên ${status.freezeCap} ô đóng băng`}
              >
                {Array.from({ length: status.freezeCap }).map((_, i) => (
                  <Snowflake
                    key={`freeze-${i}`}
                    size={20}
                    aria-hidden="true"
                    className={i < status.freezesAvailable ? 'text-sky-300' : 'text-white/15'}
                    fill={i < status.freezesAvailable ? 'currentColor' : 'none'}
                  />
                ))}
                <span className="ml-1 text-sm text-white/60">
                  {status.freezesAvailable}/{status.freezeCap}
                </span>
              </div>
              <p className="mt-1.5 text-xs leading-snug text-white/40">
                Tự giữ chuỗi khi bạn lỡ một ngày — nạp đầy vào thứ Hai.
              </p>
            </div>

            <div>
              <div className="text-xs uppercase tracking-wider text-white/50">Mục tiêu hôm nay</div>
              <div className="mt-2 flex items-center gap-1.5" aria-label={`Hôm nay đã làm ${status.unitsToday} trên ${status.dailyTarget} hoạt động`}>
                {Array.from({ length: status.dailyTarget }).map((_, i) => (
                  <span
                    key={`unit-${i}`}
                    aria-hidden="true"
                    className={`h-2.5 w-2.5 rounded-full ${i < status.unitsToday ? 'bg-[var(--accent)]' : 'bg-white/15'}`}
                  />
                ))}
                <span className="ml-1 text-sm text-white/60">
                  {status.unitsToday}/{status.dailyTarget} hoạt động
                </span>
              </div>
              <p className="mt-1.5 text-xs leading-snug text-white/40">
                {status.todayCounted
                  ? 'Ngày hôm nay đã được tính vào chuỗi.'
                  : 'Hoàn thành 1 hoạt động là tính ngày — mục tiêu 2 hoạt động chỉ để tham khảo, trượt cũng không sao.'}
              </p>
            </div>
          </div>

          {status.nextMilestone !== null && status.daysToNextMilestone !== null && milestonePct !== null && (
            <div className="mt-5">
              <div className="flex items-baseline justify-between gap-3">
                <span className="text-sm text-white/70">
                  Còn {status.daysToNextMilestone} ngày tới mốc {status.nextMilestone} ngày
                </span>
                <span className="text-xs tabular-nums text-white/40">
                  {status.currentStreak}/{status.nextMilestone}
                </span>
              </div>
              <div
                className="mt-2 h-2 overflow-hidden rounded-full bg-white/10"
                role="progressbar"
                aria-valuenow={status.currentStreak}
                aria-valuemin={0}
                aria-valuemax={status.nextMilestone}
                aria-label={`Tiến trình tới mốc ${status.nextMilestone} ngày`}
              >
                <div
                  className="h-full rounded-full bg-[var(--accent)] transition-[width] duration-700 ease-out"
                  style={{ width: `${milestonePct}%` }}
                />
              </div>
            </div>
          )}

          <div className="mt-5 border-t border-white/5 pt-1">
            <button
              type="button"
              onClick={() => setHowOpen((v) => !v)}
              aria-expanded={howOpen}
              className="flex min-h-[44px] w-full items-center justify-between rounded-lg text-left focus:outline-hidden focus-visible:ring-2 focus-visible:ring-[var(--ring)] cursor-pointer"
            >
              <span className="text-xs font-semibold uppercase tracking-wider text-white/50">
                Cách tính
              </span>
              <ChevronDown
                size={16}
                aria-hidden="true"
                className={`text-white/40 transition-transform ${howOpen ? 'rotate-180' : ''}`}
              />
            </button>
            <div className={howOpen ? undefined : 'hidden'}>
              <p className="text-xs text-white/40">
                Ngày luyện mới bắt đầu lúc 03:00 — múi giờ {status.timezone}.
              </p>
              <ul className="mt-2 list-disc space-y-1 pl-5 text-sm leading-snug text-white/60">
                <li>Hoàn thành một lượt luyện bài, một phiên Học từ hoặc một ván Nối Từ là tính một ngày.</li>
                <li>Hoạt động trước 03:00 sáng được tính cho ngày hôm trước.</li>
                <li>Lỡ một ngày, ô đóng băng tự giữ chuỗi cho bạn; ô được nạp đầy mỗi thứ Hai.</li>
                <li>Chuỗi lỡ đứt vẫn khôi phục được trong 48 giờ bằng 2 hoạt động (mỗi tháng một lần).</li>
              </ul>
            </div>
          </div>
        </>
      )}
    </section>
  );
}
