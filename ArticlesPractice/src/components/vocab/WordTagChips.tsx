import { useEffect } from 'react';
import { useVocabStore } from '../../stores/useVocabStore';

/**
 * Chip nhãn thẻ kỳ thi/học thuật của MỘT từ (lớp thẻ) — chỉ hiển thị,
 * không bấm được. Nhãn tra từ danh mục trong store (GET /tags) chứ
 * không hardcode: component tự kích hoạt nạp danh mục nếu bề mặt
 * hiện tại chưa nạp (vd vào thẳng trang Sổ từ). Danh mục chưa sẵn
 * hoặc từ không có thẻ → không render gì, để bề mặt từ vựng không
 * bao giờ hiện nhãn đoán.
 */
export default function WordTagChips({
  tags,
  className = '',
}: {
  tags?: string[] | null;
  className?: string;
}) {
  const catalog = useVocabStore((s) => s.tagCatalog);
  const catalogStatus = useVocabStore((s) => s.tagCatalogStatus);
  const loadTags = useVocabStore((s) => s.loadTags);

  useEffect(() => {
    if (catalogStatus === 'idle') void loadTags();
  }, [catalogStatus, loadTags]);

  if (!tags || tags.length === 0 || !catalog) return null;

  const defs = tags
    .map((key) => catalog.find((t) => t.key === key))
    .filter((t): t is NonNullable<typeof t> => !!t);
  if (defs.length === 0) return null;

  return (
    <span className={`inline-flex flex-wrap items-center gap-1 ${className}`}>
      {defs.map((t) => (
        <span
          key={t.key}
          title={t.description}
          className="whitespace-nowrap rounded-full border border-sky-400/30 bg-sky-500/10 px-2 py-0.5 text-[11px] font-medium leading-4 text-sky-200"
        >
          {t.label}
        </span>
      ))}
    </span>
  );
}
