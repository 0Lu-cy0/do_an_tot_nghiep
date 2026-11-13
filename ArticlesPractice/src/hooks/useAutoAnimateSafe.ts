import { useCallback, useEffect, useRef } from 'react';
import autoAnimate, {
  type AnimationController,
  type AutoAnimateOptions,
} from '@formkit/auto-animate';

/**
 * ĐỢT 2 — BIG UPDATE (bản thử 2026-11-13): bọc @formkit/auto-animate
 * có GÁC CỔNG Web Animations API. Thư viện gọi Element.animate()
 * không phòng thủ; môi trường không có WAAPI (trình duyệt rất cũ,
 * jsdom khi chạy kiểm thử) thì hook này KHÔNG gắn observer —
 * danh sách đứng yên đúng như trước (cải tiến tăng dần, cùng triết
 * lý với View Transitions của đợt này). Trình duyệt hiện đại đều
 * có WAAPI nên người dùng thật luôn nhận được chuyển động.
 *
 * Thời lượng mặc định ngắn (180ms, ease-out) theo kỷ luật chuyển
 * động của app; prefers-reduced-motion do chính thư viện tôn trọng.
 */
const SUPPORTS_WAAPI =
  typeof Element !== 'undefined' &&
  typeof Element.prototype.animate === 'function';

export function useAutoAnimateSafe<T extends HTMLElement>(
  options?: AutoAnimateOptions,
) {
  const controllerRef = useRef<AnimationController | null>(null);
  const optionsRef = useRef(options);

  const ref = useCallback((node: T | null) => {
    controllerRef.current?.destroy?.();
    controllerRef.current = null;
    if (node && SUPPORTS_WAAPI) {
      controllerRef.current = autoAnimate(
        node,
        optionsRef.current ?? { duration: 180, easing: 'ease-out' },
      );
    }
  }, []);

  useEffect(
    () => () => {
      controllerRef.current?.destroy?.();
      controllerRef.current = null;
    },
    [],
  );

  return ref;
}
