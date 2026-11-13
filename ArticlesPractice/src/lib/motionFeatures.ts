import { domAnimation } from 'motion/react';

/**
 * ĐỢT 2 — BIG UPDATE (bản thử 2026-11-13): module tính năng Motion
 * DUY NHẤT được phép nạp TĨNH domAnimation — và chính nó chỉ được
 * nạp ĐỘNG từ MotionRoot (dynamic import). Tách file riêng là bắt
 * buộc cho kỷ luật bundle: nếu dynamic import trỏ thẳng vào entry
 * 'motion/react' (vốn cũng đang được import tĩnh cho LazyMotion/m),
 * Rollup giữ TOÀN BỘ exports của barrel trong entry chunk. Qua
 * file trung gian này, phần nặng (dom renderer) nằm ở chunk lười,
 * entry chỉ mang LazyMotion + m + AnimatePresence.
 */
export default domAnimation;
