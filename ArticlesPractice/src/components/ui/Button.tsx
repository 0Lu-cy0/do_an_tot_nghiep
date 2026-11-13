import type { ButtonHTMLAttributes, ReactNode } from 'react';

type ButtonVariant = 'primary' | 'secondary' | 'ghost';
type ButtonSize = 'md' | 'sm' | 'icon';

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  children: ReactNode;
}

/* Kiểu nút hành động chính thức (P2-1) — chốt theo biến thể đang thắng
   thế (trước đây có ≥4 biến thể nút chính, chiều cao lệch nhau — F10);
   secondary là nút viền mờ; ghost là nút nền trắng/5 cho thanh công cụ.
   Mọi kích thước đều đạt vùng chạm tối thiểu 40px.
   Đợt BẢN SẮC C (Da-2, mục 4.6 tài liệu thiết kế): primary bỏ gradient
   violet→indigo, về nền --accent đặc + chữ --on-accent + "mép" vật lý
   --accent-lip; focus ring hợp nhất về --ring. */

/**
 * Bề mặt nút CHÍNH dùng chung — NGUỒN DUY NHẤT của "mép" (mục 4.6):
 * nền --accent đặc, chữ --on-accent, mép inset 0 -4px --accent-lip;
 * :active ấn xuống 3px và mép rút còn 1px; chuyển động 60ms cho
 * transform/box-shadow; disabled mất mép (kèm opacity ở nơi dùng).
 * Button variant primary dùng chính hằng số này; các CTA chính chép
 * tay (Link ở GuestTopBar/GuestHomePage, nút trong AuthPrompt…)
 * import hằng số này và cộng thêm class bố cục/kích thước của chúng,
 * để toàn app chỉ có một định nghĩa mép. KHÔNG chứa class kích thước.
 */
export const primaryButtonClassName =
  'bg-[var(--accent)] text-[var(--on-accent)] shadow-[inset_0_-4px_0_var(--accent-lip)] transition-[transform,box-shadow] duration-[60ms] ease-out active:translate-y-[3px] active:shadow-[inset_0_-1px_0_var(--accent-lip)] disabled:shadow-none';

const VARIANT_CLASSES: Record<ButtonVariant, string> = {
  primary: primaryButtonClassName,
  secondary:
    'border border-white/15 bg-white/[0.03] text-white transition-colors duration-200 hover:bg-white/[0.08]',
  ghost: 'bg-white/5 text-white/60 transition-colors duration-200 hover:bg-white/10 hover:text-white',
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
      className={`inline-flex cursor-pointer items-center justify-center font-semibold focus:outline-hidden focus-visible:ring-2 focus-visible:ring-[var(--ring)] focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--bg)] disabled:cursor-not-allowed disabled:opacity-50 ${VARIANT_CLASSES[variant]} ${SIZE_CLASSES[size]} ${className}`}
      {...rest}
    >
      {children}
    </button>
  );
}
