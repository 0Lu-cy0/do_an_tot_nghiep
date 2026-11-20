import { useEffect, useRef, useState } from 'react';
import { prefersReducedMotion } from '../utils/theme';

/**
 * STREAK HƯỚNG A (2026-11-20): count-up cho con số streak —
 * khi `target` ĐỔI, số chạy mượt từ giá trị đang hiển thị lên
 * giá trị mới (rAF, ease-out cubic, mặc định 600ms). Render đầu
 * tiên hiện thẳng `startFrom ?? target` (không chạy từ 0 gây
 * hiểu lầm số liệu). prefers-reduced-motion → nhảy thẳng số
 * cuối, không rAF. Chỉ dùng cho số streak ở chip / panel /
 * dòng khoảnh khắc hoàn thành — không phải hiệu ứng lặp.
 */
export function useAnimatedNumber(
  target: number,
  options?: { duration?: number; startFrom?: number },
): number {
  const duration = options?.duration ?? 600;
  const [value, setValue] = useState<number>(() => options?.startFrom ?? target);
  const valueRef = useRef(value);
  const rafRef = useRef<number | null>(null);

  useEffect(() => {
    const from = valueRef.current;
    if (from === target || prefersReducedMotion()) {
      valueRef.current = target;
      setValue(target);
      return;
    }
    const start = performance.now();
    const tick = (now: number) => {
      const t = Math.min(1, (now - start) / duration);
      const eased = 1 - Math.pow(1 - t, 3);
      const v = Math.round(from + (target - from) * eased);
      valueRef.current = v;
      setValue(v);
      if (t < 1) {
        rafRef.current = requestAnimationFrame(tick);
      } else {
        rafRef.current = null;
      }
    };
    rafRef.current = requestAnimationFrame(tick);
    return () => {
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    };
  }, [target, duration]);

  return value;
}
