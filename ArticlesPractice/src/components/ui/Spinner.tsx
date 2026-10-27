interface SpinnerProps {
  size?: 'sm' | 'md' | 'lg';
  className?: string;
}

const SIZE_CLASSES: Record<NonNullable<SpinnerProps['size']>, string> = {
  sm: 'h-5 w-5',
  md: 'h-8 w-8',
  lg: 'h-11 w-11',
};

/**
 * Vòng xoay tải dùng chung (P2-1) — trước đây mỗi màn hình tự chép một
 * bản spinner với kích thước lệch nhau. Chỉ là phần tử trang trí: nơi
 * dùng phải tự bọc ngữ cảnh cho trình đọc màn hình (role="status" +
 * aria-label ở phần tử cha).
 */
export default function Spinner({ size = 'md', className = '' }: SpinnerProps) {
  return (
    <div
      aria-hidden="true"
      className={`animate-spin rounded-full border-2 border-white/15 border-t-[var(--accent)] ${SIZE_CLASSES[size]} ${className}`}
    />
  );
}
