import { type ReactNode } from 'react';
import { LazyMotion, MotionConfig } from 'motion/react';

/**
 * ĐỢT 2 — BIG UPDATE (bản thử 2026-11-13): gốc chuyển động Motion.
 *
 * Kỷ luật bundle đã chốt trong BIGUPDATE-DESIGN: chỉ dùng LazyMotion
 * strict + tính năng domAnimation NẠP LƯỜI bằng dynamic import —
 * phần tĩnh của entry chỉ mang LazyMotion + các component `m`;
 * CẤM import { motion } trực tiếp (nạp full). MotionConfig
 * reducedMotion="user": tôn trọng prefers-reduced-motion của hệ
 * điều hành — Motion tự tắt animation transform/layout, giữ opacity.
 *
 * Bọc ở gốc App (qua router) cho toàn cây, và bọc riêng trong từng
 * modal (SettingsModal/AuthPrompt/FeedbackDialog) để các component
 * đó tự đứng vững khi được render độc lập (kiểm thử, nhúng lại).
 */
const loadDomAnimation = () =>
  import('../../lib/motionFeatures').then((res) => res.default);

export default function MotionRoot({ children }: { children: ReactNode }) {
  return (
    <MotionConfig reducedMotion="user">
      <LazyMotion features={loadDomAnimation} strict>
        {children}
      </LazyMotion>
    </MotionConfig>
  );
}
