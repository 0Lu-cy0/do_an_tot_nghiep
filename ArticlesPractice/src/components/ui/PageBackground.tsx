interface PageBackgroundProps {
  className?: string;
}

/**
 * Lớp nền trang trí dùng chung (P2-1) — trích nguyên văn từ biến thể
 * đang thắng thế (trang chủ khách): hai quầng sáng violet/indigo mờ ở
 * hai góc. Trước đây khối này bị chép tay ~10 nơi với 3 biến thể (F5).
 * Phần tử cha phải có `relative` (và thường kèm `overflow-hidden`);
 * lớp này thuần trang trí: pointer-events-none + aria-hidden.
 */
export default function PageBackground({ className = '' }: PageBackgroundProps) {
  return (
    <div className={`pointer-events-none absolute inset-0 overflow-hidden ${className}`} aria-hidden="true">
      <div className="absolute -top-24 left-1/4 h-96 w-96 rounded-full bg-violet-600/10 blur-[128px]" />
      <div className="absolute bottom-0 right-1/4 h-96 w-96 rounded-full bg-indigo-600/10 blur-[128px]" />
    </div>
  );
}
