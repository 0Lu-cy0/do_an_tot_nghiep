/**
 * Thanh tiến độ vẽ bằng visx — ĐỢT 4 BIG UPDATE (thay thanh div
 * thủ công ở họ trang Thống kê).
 *
 * Trước đợt: hai khối của trang Thống kê (ErrorDiagnosisPanel —
 * tiến độ cổng dữ liệu; ExerciseStatsBlock — độ chính xác theo
 * dạng bài tập) tự vẽ thanh bằng div lồng nhau (track bg-white/10
 * + fill bg-[var(--accent)] theo % bề ngang). Nay vẽ bằng SVG của
 * visx: @visx/shape `BarRounded` cho track và phần đã đạt,
 * @visx/scale `scaleLinear` ánh xạ phần trăm → bề ngang.
 *
 * Kỹ thuật co giãn: svg dùng viewBox 200×6 + preserveAspectRatio
 * "none" nên thanh tự kéo theo bề ngang khung chứa (cơ chế tương
 * đương ParentSize cho một thanh 1 chiều) — không cần đo DOM,
 * không phụ thuộc ResizeObserver, và ngữ nghĩa trợ năng giữ
 * nguyên 1-1: role="progressbar" + aria-valuemin/max/now nằm
 * trên chính phần tử svg như trước nằm trên div track.
 *
 * CHỈ dùng trong họ trang Thống kê (component sở hữu đều thuộc
 * chunk lười của StatsPage) — không import từ trang khác, để
 * trọng lượng visx không lọt vào entry.
 */

import { scaleLinear } from '@visx/scale';
import { BarRounded } from '@visx/shape';

/** Hệ toạ độ viewBox: 200 đơn vị ngang × 6 đơn vị cao (h-1.5). */
const VIEW_WIDTH = 200;
const VIEW_HEIGHT = 6;
/** Bo tròn kiểu "pill" như rounded-full cũ: bán kính = nửa chiều cao. */
const RADIUS = VIEW_HEIGHT / 2;
/** Màu track: bg-white/10 của div cũ. */
const TRACK_FILL = 'rgba(255, 255, 255, 0.1)';

export interface VisxProgressBarProps {
  /** Phần trăm đã đạt 0–100 (khi vẽ được kẹp về khoảng này). */
  percent: number;
  ariaLabel: string;
  /** Mặc định 0–100; ErrorDiagnosisPanel truyền max = ngưỡng cổng. */
  valueMin?: number;
  valueMax?: number;
  valueNow: number;
}

export default function VisxProgressBar({
  percent,
  ariaLabel,
  valueMin = 0,
  valueMax = 100,
  valueNow,
}: VisxProgressBarProps) {
  const clamped = Number.isFinite(percent) ? Math.min(100, Math.max(0, percent)) : 0;
  const widthScale = scaleLinear<number>({
    domain: [0, 100],
    range: [0, VIEW_WIDTH],
  });
  const valueWidth = widthScale(clamped);

  return (
    <svg
      viewBox={`0 0 ${VIEW_WIDTH} ${VIEW_HEIGHT}`}
      preserveAspectRatio="none"
      className="block h-1.5 w-full"
      role="progressbar"
      aria-label={ariaLabel}
      aria-valuemin={valueMin}
      aria-valuemax={valueMax}
      aria-valuenow={valueNow}
    >
      <BarRounded
        x={0}
        y={0}
        width={VIEW_WIDTH}
        height={VIEW_HEIGHT}
        radius={RADIUS}
        all
        fill={TRACK_FILL}
      />
      {valueWidth > 0 && (
        <BarRounded
          x={0}
          y={0}
          width={valueWidth}
          height={VIEW_HEIGHT}
          radius={RADIUS}
          all
          fill="var(--accent)"
        />
      )}
    </svg>
  );
}
