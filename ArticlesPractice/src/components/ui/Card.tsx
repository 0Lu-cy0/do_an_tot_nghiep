import type { HTMLAttributes, ReactNode } from 'react';

interface CardProps extends HTMLAttributes<HTMLDivElement> {
  children: ReactNode;
}

/**
 * Khung thẻ dùng chung (P2-1): bo 2xl + viền white/10 + nền
 * --surface-raised (giá trị thẻ đang thắng thế toàn app). Đệm trong do
 * nơi dùng quyết (thường p-6) qua className. Muốn tông thẻ thấp hơn thì
 * truyền thêm `bg-[var(--surface)]` — class ở cuối sẽ thắng.
 */
export default function Card({ className = '', children, ...rest }: CardProps) {
  return (
    <div
      className={`rounded-2xl border border-white/10 bg-[var(--surface-raised)] ${className}`}
      {...rest}
    >
      {children}
    </div>
  );
}
