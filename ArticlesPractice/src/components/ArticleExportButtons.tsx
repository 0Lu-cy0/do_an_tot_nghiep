import { useState } from 'react';

/**
 * Nút xuất bài ra PDF / Word (đợt TTS — hợp đồng backend:
 * GET /api/practice/:articleId/export?format=pdf|docx, auth bằng
 * cookie phiên, lỗi JSON { error: { code, message } }).
 *
 * Hành vi:
 * - Bấm một định dạng → tải tệp bằng fetch + blob (fetch để đọc được
 *   lỗi JSON khi server từ chối, thay vì để trình duyệt tải thẳng
 *   trang lỗi về thành tệp hỏng).
 * - Tên tệp ưu tiên Content-Disposition của server; không đọc được
 *   thì tự sinh slug từ tiêu đề bài + đuôi định dạng.
 * - Đang xuất định dạng nào thì khoá cả hai nút (chống bấm đúp) và
 *   hiện "Đang xuất..." ở nút đó; lỗi hiện nhỏ ngay dưới hàng nút và
 *   tự xoá khi bấm lại.
 */

type ExportFormat = 'pdf' | 'docx';

interface ArticleExportButtonsProps {
  articleId: string;
  title?: string;
  /**
   * md/sm: nút có nhãn đầy đủ như cũ. xs: nút icon gọn cao 40px +
   * nhãn ngắn (PDF/Word) để đứng CÙNG HÀNG với nút chính trên thẻ
   * thư viện gần vuông (2026-10-27); aria-label/title vẫn là nhãn
   * đầy đủ "Xuất PDF"/"Xuất Word". Vòng 2: đệm ngang xs thu còn
   * px-2 và khoảng cách giữa hai nút xs còn 1.5 — chừa bề ngang
   * cho nút chính không bị ép ngắt dòng nhãn ở cột thẻ hẹp nhất.
   */
  size?: 'md' | 'sm' | 'xs';
}

/** Slug tên tệp từ tiêu đề: bỏ dấu tiếng Việt, chỉ giữ a-z0-9 và '-'. */
function slugifyTitle(title?: string): string {
  const slug = (title ?? '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80);
  return slug || 'bai-luyen-tap';
}

/** Đọc tên tệp từ header Content-Disposition (filename*=UTF-8''... hoặc filename="..."). */
function filenameFromDisposition(header: string | null): string | null {
  if (!header) return null;
  const star = /filename\*=UTF-8''([^;]+)/i.exec(header);
  if (star) {
    try {
      return decodeURIComponent(star[1].trim());
    } catch {
      // Giá trị mã hoá hỏng — rơi xuống dạng filename thường bên dưới.
    }
  }
  const plain = /filename="?([^";]+)"?/i.exec(header);
  return plain ? plain[1].trim() : null;
}

export default function ArticleExportButtons({
  articleId,
  title,
  size = 'md',
}: ArticleExportButtonsProps) {
  // Định dạng đang xuất (null = rảnh) + lỗi của lượt xuất gần nhất.
  const [loadingFormat, setLoadingFormat] = useState<ExportFormat | null>(null);
  const [error, setError] = useState<string | null>(null);

  const handleExport = async (format: ExportFormat, e: React.MouseEvent) => {
    // Thẻ bài/trang có thể có vùng bấm rộng bao ngoài — không để cú
    // bấm xuất tệp kích hoạt điều hướng của phần tử cha.
    e.stopPropagation();
    if (loadingFormat) return; // chống bấm đúp khi đang xuất
    setError(null);
    setLoadingFormat(format);
    try {
      const res = await fetch(
        `/api/practice/${encodeURIComponent(articleId)}/export?format=${format}`,
        { credentials: 'include' },
      );
      if (!res.ok) {
        const data = await res.json().catch(() => null);
        throw new Error(
          data?.error?.message || data?.message || `Xuất tệp thất bại (${res.status})`,
        );
      }
      const blob = await res.blob();
      const filename =
        filenameFromDisposition(res.headers.get('content-disposition')) ??
        `${slugifyTitle(title)}.${format === 'pdf' ? 'pdf' : 'docx'}`;
      const objectUrl = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = objectUrl;
      anchor.download = filename;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      URL.revokeObjectURL(objectUrl);
    } catch (err) {
      setError(err instanceof Error && err.message ? err.message : 'Xuất tệp thất bại. Vui lòng thử lại.');
    } finally {
      setLoadingFormat(null);
    }
  };

  const isSmall = size === 'sm';
  const isXs = size === 'xs';
  const buttonClassName = isXs
    ? 'inline-flex h-10 items-center gap-1 whitespace-nowrap rounded-lg border border-white/10 bg-white/5 px-2 text-xs font-semibold text-white/70 transition-colors hover:bg-white/10 hover:text-white disabled:cursor-not-allowed disabled:opacity-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ring)]'
    : isSmall
      ? 'inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-white/10 bg-white/5 px-2.5 py-1.5 text-xs font-semibold text-white/70 transition-colors hover:bg-white/10 hover:text-white disabled:cursor-not-allowed disabled:opacity-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ring)]'
      : 'inline-flex min-h-[40px] items-center gap-2 rounded-lg border border-white/10 bg-white/5 px-3.5 py-2 text-sm font-semibold text-white/80 transition-colors hover:bg-white/10 hover:text-white disabled:cursor-not-allowed disabled:opacity-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ring)]';

  const renderButton = (format: ExportFormat, fullLabel: string, shortLabel: string) => {
    const isLoading = loadingFormat === format;
    return (
      <button
        type="button"
        onClick={(e) => void handleExport(format, e)}
        disabled={loadingFormat !== null}
        aria-label={fullLabel}
        title={fullLabel}
        className={buttonClassName}
      >
        {isLoading ? (
          <span
            className="h-3.5 w-3.5 flex-shrink-0 animate-spin rounded-full border-2 border-white/20 border-t-[var(--accent)]"
            aria-hidden="true"
          />
        ) : (
          <svg
            className="h-4 w-4 flex-shrink-0"
            fill="none"
            stroke="currentColor"
            viewBox="0 0 24 24"
            aria-hidden="true"
          >
            <path
              strokeLinecap="round"
              strokeLinejoin="round"
              strokeWidth={1.8}
              d="M12 3v12m0 0l-4-4m4 4l4-4M4 17v2a2 2 0 002 2h12a2 2 0 002-2v-2"
            />
          </svg>
        )}
        {isLoading ? (
          isXs ? (
            // xs: chỉ spinner (nút không phình ngang trong hàng
            // hành động của thẻ); trạng thái vẫn đọc được qua
            // aria-label của nút + spinner.
            <span className="sr-only">Đang xuất...</span>
          ) : (
            <span>Đang xuất...</span>
          )
        ) : isXs ? (
          <span>{shortLabel}</span>
        ) : isSmall ? (
          <>
            {/* Màn hẹp: chỉ còn nhãn ngắn (PDF/Word); màn vừa trở lên
                hiện nhãn đầy đủ — cùng khuôn responsive của toolbar. */}
            <span className="hidden sm:inline">{fullLabel}</span>
            <span className="sm:hidden">{shortLabel}</span>
          </>
        ) : (
          <span>{fullLabel}</span>
        )}
      </button>
    );
  };

  return (
    <div className="flex flex-col items-start gap-1">
      <div className={`flex items-center ${isXs ? 'gap-1.5' : 'gap-2'}`}>
        {renderButton('pdf', 'Xuất PDF', 'PDF')}
        {renderButton('docx', 'Xuất Word', 'Word')}
      </div>
      {error && (
        <p role="alert" className="text-xs text-red-400">
          {error}
        </p>
      )}
    </div>
  );
}
