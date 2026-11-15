/**
 * Biểu đồ cột "Phút luyện trong 7 ngày" của StatsPreview — ĐỢT 4
 * BIG UPDATE (thay biểu đồ div thủ công bằng visx).
 *
 * Trước đợt: 7 cột div flex, chiều cao % theo ngày nhiều phút
 * nhất, nhãn số phút ở đầu cột và nhãn ngày ở chân cột — không
 * có trục, không có tooltip. Nay vẽ bằng visx, giữ nguyên 1-1
 * dữ liệu/nhãn/màu và bố cục đó:
 *  - @visx/scale: scaleBand cho 7 ngày (khoảng cách cột tương
 *    đương gap-3 cũ), scaleLinear cho số phút.
 *  - @visx/shape: BarRounded bo hai góc trên (rounded-t-lg cũ),
 *    fill var(--accent) với độ đậm 0,7 như bg-[var(--accent)]/70.
 *  - @visx/responsive: ParentSize — biểu đồ co giãn theo khung
 *    chứa; nhãn vẽ bằng <text> SVG ở toạ độ thật nên không bị
 *    kéo méo như cách viewBox.
 *  - @visx/tooltip + @visx/event: BỔ SUNG tooltip khi di chuột
 *    lên cột ("T5 · 25 phút") và cột đang di chuột đậm lên 1,0 —
 *    biểu đồ cũ chưa có.
 *
 * Khung ngoài (StatsPreview) giữ aria-hidden như cũ: đây là dữ
 * liệu mẫu trang trí, section đã có aria-label mô tả; tooltip là
 * tăng cường cho chuột, không đổi ngữ nghĩa trợ năng.
 *
 * ĐỢT 3 — RÀ SOÁT UI/UX (P6): component nay DÙNG CHUNG — nhận
 * dữ liệu qua props nên StatsPage (trang thật) cũng dùng nó với
 * chuỗi phút luyện thật từ `dailyActivity` của summary (nhãn
 * ngày do StatsPage ánh xạ từ ngày thật sang T2…CN). StatsPreview
 * giữ nguyên dữ liệu mẫu tĩnh của nó. Cả hai trang đều thuộc họ
 * Thống kê nạp lười theo route nên trọng lượng visx vẫn nằm
 * trong chunk lười của họ này, không lọt vào entry.
 */

import { useCallback, useState } from 'react';
import type { CSSProperties, MouseEvent } from 'react';
import { localPoint } from '@visx/event';
import { ParentSize } from '@visx/responsive';
import { scaleBand, scaleLinear } from '@visx/scale';
import { BarRounded } from '@visx/shape';
import { TooltipWithBounds, useTooltip } from '@visx/tooltip';

export interface SampleWeekDay {
  day: string;
  minutes: number;
}

/** Vùng chừa cho nhãn số phút trên đầu cột và nhãn ngày dưới chân. */
const VALUE_LABEL_ZONE = 22;
const DAY_LABEL_ZONE = 24;
/** Khoảng cách ngang giữa hai cột như gap-3 (12px) của bản div. */
const COLUMN_GAP = 12;
/** Bo góc trên như rounded-t-lg của cột div cũ. */
const BAR_RADIUS = 8;

const TOOLTIP_STYLE: CSSProperties = {
  backgroundColor: 'var(--surface-raised)',
  color: '#fff',
  border: '1px solid rgba(255, 255, 255, 0.1)',
  borderRadius: 10,
  fontSize: 12,
  lineHeight: 1.4,
  padding: '6px 10px',
  boxShadow: '0 8px 24px rgba(0, 0, 0, 0.4)',
  pointerEvents: 'none',
};

export default function SampleWeekChart({ data }: { data: SampleWeekDay[] }) {
  const {
    tooltipOpen,
    tooltipLeft,
    tooltipTop,
    tooltipData,
    showTooltip,
    hideTooltip,
  } = useTooltip<SampleWeekDay>();
  const [hoveredDay, setHoveredDay] = useState<string | null>(null);

  const handleMouseMove = useCallback(
    (event: MouseEvent<SVGPathElement>, datum: SampleWeekDay) => {
      const point = localPoint(event);
      setHoveredDay(datum.day);
      showTooltip({
        tooltipData: datum,
        tooltipLeft: point?.x ?? 0,
        tooltipTop: point?.y ?? 0,
      });
    },
    [showTooltip],
  );

  const handleMouseLeave = useCallback(() => {
    setHoveredDay(null);
    hideTooltip();
  }, [hideTooltip]);

  const maxMinutes = Math.max(1, ...data.map((d) => d.minutes));

  return (
    <ParentSize className="relative">
      {({ width, height }) => {
        if (width < 10 || height <= 0) {
          // Chưa đo được khung (khung 0 ở môi trường không có
          // ResizeObserver như jsdom): giữ khung trống đúng chiều
          // cao, không vẽ gì — tránh toạ độ NaN.
          return <svg width={width} height={height} aria-hidden="true" />;
        }

        const plotHeight = Math.max(
          0,
          height - VALUE_LABEL_ZONE - DAY_LABEL_ZONE,
        );
        const xScale = scaleBand<string>({
          domain: data.map((d) => d.day),
          range: [0, width],
          paddingInner: Math.min(0.4, (COLUMN_GAP * data.length) / width),
          paddingOuter: 0,
        });
        const yScale = scaleLinear<number>({
          domain: [0, maxMinutes],
          range: [plotHeight, 0],
        });
        const barWidth = xScale.bandwidth();
        const baselineY = VALUE_LABEL_ZONE + plotHeight;

        return (
          <>
            <svg width={width} height={height} aria-hidden="true">
              {data.map((d) => {
                const x = xScale(d.day) ?? 0;
                const barHeight = plotHeight - yScale(d.minutes);
                const centerX = x + barWidth / 2;
                return (
                  <g key={d.day}>
                    <text
                      x={centerX}
                      y={VALUE_LABEL_ZONE - 6}
                      textAnchor="middle"
                      fontSize={12}
                      fill="rgba(255, 255, 255, 0.5)"
                      pointerEvents="none"
                    >
                      {d.minutes}′
                    </text>
                    {barHeight > 0 && (
                      <BarRounded
                        x={x}
                        y={baselineY - barHeight}
                        width={barWidth}
                        height={barHeight}
                        radius={BAR_RADIUS}
                        top
                        fill="var(--accent)"
                        fillOpacity={hoveredDay === d.day ? 1 : 0.7}
                        onMouseMove={(event) => handleMouseMove(event, d)}
                        onMouseLeave={handleMouseLeave}
                      />
                    )}
                    <text
                      x={centerX}
                      y={height - 6}
                      textAnchor="middle"
                      fontSize={12}
                      fill="rgba(255, 255, 255, 0.4)"
                      pointerEvents="none"
                    >
                      {d.day}
                    </text>
                  </g>
                );
              })}
            </svg>
            {tooltipOpen && tooltipData && (
              <TooltipWithBounds
                left={tooltipLeft}
                top={tooltipTop}
                style={TOOLTIP_STYLE}
              >
                {tooltipData.day} · {tooltipData.minutes} phút
              </TooltipWithBounds>
            )}
          </>
        );
      }}
    </ParentSize>
  );
}
