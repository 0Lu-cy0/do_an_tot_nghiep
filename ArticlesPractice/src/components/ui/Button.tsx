import type { ButtonHTMLAttributes, ReactNode } from 'react';

type ButtonVariant = 'primary' | 'secondary' | 'ghost';
type ButtonSize = 'md' | 'sm' | 'icon';

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  children: ReactNode;
}

/* Kiểu nút hành động chính thức (P2-1) — chốt theo biến thể đang thắng
   thế: primary là gradient violet→indigo của trang chủ khách/trang auth
   (trước đây có ≥4 biến thể nút chính, chiều cao lệch nhau — F10);
   secondary là nút viền mờ; ghost là nút nền trắng/5 cho thanh công cụ.
   Mọi kích thước đều đạt vùng chạm tối thiểu 40px. */
const VARIANT_CLASSES: Record<ButtonVariant, string> = {
  primary:
    'bg-gradient-to-r from-violet-600 to-indigo-600 text-white shadow-lg shadow-violet-600/25 hover:from-violet-500 hover:to-indigo-500',
  secondary: 'border border-white/15 bg-white/[0.03] text-white hover:bg-white/[0.08]',
  ghost: 'bg-white/5 text-white/60 hover:bg-white/10 hover:text-white',
};

const SIZE_CLASSES: Record<ButtonSize, string> = {
  md: 'min-h-[44px] gap-2 rounded-xl px-6 py-3 text-sm',
  sm: 'min-h-[40px] gap-2 rounded-lg px-4 py-2 text-sm',
  icon: 'h-10 w-10 rounded-lg',
};

export default function Button({
  variant = 'primary',
  size = 'md',
  type = 'button',
  className = '',
  children,
  ...rest
}: ButtonProps) {
  return (
    <button
      type={type}
      className={`inline-flex cursor-pointer items-center justify-center font-semibold transition-all focus:outline-none focus-visible:ring-2 focus-visible:ring-violet-400 focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--bg)] disabled:cursor-not-allowed disabled:opacity-50 ${VARIANT_CLASSES[variant]} ${SIZE_CLASSES[size]} ${className}`}
      {...rest}
    >
      {children}
    </button>
  );
}
