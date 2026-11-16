interface SkeletonProps {
  className?: string;
}

/**
 * Khung chờ tải DÙNG CHUNG (P10 — rà soát UI/UX 2026-11-15): trước
 * đây 15 file tự rải `animate-pulse` chép tay (mỗi nơi một tông mờ,
 * một nhịp) và vài trang khác lại chép tay `skeleton-shimmer` — nay
 * mọi khung chờ đi qua component này.
 *
 * Khối nguyên tử chỉ mang HAI class bản sắc của khung chờ app —
 * `skeleton-shimmer` (vệt sáng quét, đã có luật dịch ở theme neo
 * trong index.css) + nền `bg-white/10` (tầng dịch theme đưa về tint
 * kem ở neo) — hình học (cao/rộng/bo góc/khoảng cách) do nơi dùng
 * truyền qua className để khung khớp đúng hình dáng nội dung thật,
 * tránh nhảy bố cục khi dữ liệu về. Khung chờ là trang trí thuần:
 * luôn aria-hidden; ngữ cảnh cho trình đọc màn hình (aria-busy /
 * role="status" + aria-label) do nơi dùng đặt ở phần tử bọc, theo
 * khuôn sẵn có của các trang.
 *
 * prefers-reduced-motion: luật toàn cục ở cuối index.css ép mọi
 * animation về 0.01ms nên vệt shimmer đứng yên — không cần xử lý
 * riêng ở đây (như mọi hiệu ứng khác của app).
 */
export default function Skeleton({ className = '' }: SkeletonProps) {
  return <div aria-hidden="true" className={`skeleton-shimmer bg-white/10 ${className}`} />;
}

/** Chồng dòng chữ chờ: các dòng full bề rộng, dòng cuối ngắn lại. */
export function SkeletonText({
  lines = 2,
  className = '',
  lineClassName = 'h-4 rounded',
}: {
  lines?: number;
  className?: string;
  lineClassName?: string;
}) {
  return (
    <div aria-hidden="true" className={`space-y-2 ${className}`}>
      {Array.from({ length: lines }).map((_, i) => (
        <Skeleton
          key={i}
          className={`${lineClassName} ${i === lines - 1 && lines > 1 ? 'w-2/3' : 'w-full'}`}
        />
      ))}
    </div>
  );
}

/** Khối tròn chờ (avatar / huy hiệu tròn) — nơi dùng truyền cỡ. */
export function SkeletonCircle({ className = '' }: SkeletonProps) {
  return <Skeleton className={`rounded-full ${className}`} />;
}

/**
 * Thẻ bài chờ của thư viện chính — khớp cấu trúc thẻ gần vuông thật:
 * tiêu đề 2 dòng, meta một hàng, huy hiệu một hàng, trạng thái nhãn +
 * thanh mỏng, hàng hành động, hàng xoá. (Trước đây là hàm SkeletonCard
 * khai riêng trong ListPage; khung vẫn vẽ sẵn 2 thanh tiêu đề như thẻ
 * có tiêu đề dài — chỉ là hình chờ.)
 */
export function ArticleCardSkeleton() {
  return (
    <div className="rounded-xl border border-white/10 bg-[var(--surface-raised)] p-5 overflow-hidden">
      <div className="mb-2">
        <Skeleton className="h-5 rounded mb-2 w-4/5" />
        <Skeleton className="h-5 rounded w-2/3" />
      </div>
      <Skeleton className="h-3.5 rounded mb-2 w-44" />
      <Skeleton className="h-5 rounded mb-2 w-52" />
      <div className="mb-2 min-h-[2rem]">
        <Skeleton className="h-4 rounded-full mb-1 w-40" />
        <Skeleton className="h-1 rounded-full w-full" />
      </div>
      <div className="flex items-center gap-1.5">
        <Skeleton className="h-10 rounded-xl flex-1" />
        <Skeleton className="h-10 w-14 rounded-lg" />
        <Skeleton className="h-10 w-14 rounded-lg" />
      </div>
      <div className="mt-2 flex justify-end border-t border-white/5 pt-2">
        <Skeleton className="h-9 w-24 rounded-xl" />
      </div>
    </div>
  );
}

/**
 * Thẻ bài chờ của thư viện khách — khớp thẻ thật của GuestLibraryPage:
 * cùng vỏ thẻ (p-5, flex col), tiêu đề giữ chiều cao 2 dòng, meta một
 * hàng, nhãn trạng thái, nút luyện tập dính đáy.
 */
export function GuestArticleCardSkeleton() {
  return (
    <div className="flex h-full flex-col rounded-xl border border-white/10 bg-[var(--surface-raised)] p-5">
      <div className="mb-3 min-h-[3.25rem]">
        <Skeleton className="h-5 rounded mb-2 w-4/5" />
        <Skeleton className="h-5 rounded w-3/5" />
      </div>
      <Skeleton className="h-4 rounded w-32" />
      <div className="mt-3 min-h-[1.25rem]">
        <Skeleton className="h-5 rounded-full w-24" />
      </div>
      <div className="mt-auto pt-4">
        <Skeleton className="h-11 rounded-xl w-full" />
      </div>
    </div>
  );
}

/**
 * Hàng từ chờ của Sổ từ — khớp hàng thật (vỏ px-4 py-3, khối chữ hai
 * dòng bên trái, cụm chip bên phải). Chiều cao tổng ~72px như hàng
 * thật để lưới không nhảy khi dữ liệu về.
 */
export function WordRowSkeleton() {
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-xl border border-white/[0.06] bg-[var(--surface)] px-4 py-3">
      <div className="min-w-0">
        <Skeleton className="h-5 rounded w-36" />
        <Skeleton className="mt-1.5 h-4 rounded w-52" />
      </div>
      <span className="ml-auto flex flex-wrap items-center gap-1.5">
        <Skeleton className="h-7 rounded-full w-20" />
        <Skeleton className="h-7 rounded-full w-24" />
      </span>
    </div>
  );
}

/**
 * Ô thẻ sổ chờ ở lưới thống kê nhỏ của trang Học từ — khớp ô thật
 * (bg-white/[0.03], px-4 py-3: số lớn + nhãn + gợi ý), giữ nguyên
 * chiều cao 86px của ô thật.
 */
export function BookCardSkeleton() {
  return (
    <div className="h-[86px] rounded-xl bg-white/[0.03] px-4 py-3">
      <Skeleton className="h-6 rounded w-10" />
      <Skeleton className="mt-1.5 h-4 rounded w-16" />
      <Skeleton className="mt-1.5 h-3 rounded w-20" />
    </div>
  );
}
