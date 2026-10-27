import type { ReactNode } from 'react';

interface EmptyStateProps {
  icon?: ReactNode;
  title: string;
  description?: string;
  action?: ReactNode;
  className?: string;
}

/**
 * Khung trạng thái rỗng dùng chung (P2-1): icon trong vòng tròn mờ +
 * tiêu đề + mô tả + hành động tuỳ chọn. Trước đây mỗi trang tự dựng một
 * kiểu trạng thái rỗng khác nhau (F14).
 * Đợt BẢN SẮC C (Da-2, mục 4.4 vị trí 4): khi nơi dùng KHÔNG truyền
 * icon riêng, phần tử nhận diện mặc định trong vòng tròn là khối caret
 * nhấp nháy (class caret-mark của Da-1) — họa tiết con trỏ gõ của bản
 * sắc mới; có icon riêng thì giữ nguyên icon đó.
 */
export default function EmptyState({ icon, title, description, action, className = '' }: EmptyStateProps) {
  return (
    <div className={`flex flex-col items-center justify-center gap-3 px-6 py-16 text-center ${className}`}>
      <div
        className="flex h-14 w-14 items-center justify-center rounded-full bg-white/5 text-2xl text-white/60"
        aria-hidden="true"
      >
        {icon ?? <span className="caret-mark" />}
      </div>
      <h3 className="text-base font-semibold text-white">{title}</h3>
      {description && <p className="max-w-sm text-sm leading-6 text-white/60">{description}</p>}
      {action && <div className="mt-2">{action}</div>}
    </div>
  );
}
