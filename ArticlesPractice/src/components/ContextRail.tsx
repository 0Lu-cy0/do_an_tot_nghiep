import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { primaryButtonClassName } from './ui/Button';
import { getToday } from '../services/vocab';

/**
 * ContextRail — rail ngữ cảnh DÙNG CHUNG toàn app (BAN-SAC-C 7.3b/H3,
 * xây ở Da-4 chặng 1 cho thư viện; các màn hub sau tái dùng, không
 * dựng rail riêng từng màn). Rail PHẢI 320px ở ≥xl, gap 32px tới cột
 * chính (do flex cha quyết), sticky; dưới xl xếp thành dải ngang
 * trên lưới chính (thứ tự do flex order của trang cha quyết).
 *
 * Mọi khối đều mang DỮ LIỆU THẬT của chính người dùng:
 * - "Học tiếp": bài frontier (đang học, tiến trình xa nhất) — tính ở
 *   trang cha từ đúng dữ liệu danh sách bài + hasTypedFrontier (B10),
 *   truyền vào qua prop `continueItem`.
 * - "Hoạt động gần đây": GET /api/practice/stats/summary — cùng
 *   endpoint trang Thống kê đang dùng (7.3b cho phép thư viện gọi).
 * - "Từ đến hạn ôn": GET /api/vocab/today (getToday) — dueCount.
 * - "Tạo bài": lối tắt 2 nút trỏ /create (CreatePage tự chọn tab,
 *   không có tham số chế độ ở client).
 *
 * Trạng thái (chốt 7.3b): rail tự chịu tải/lỗi — lỗi hoặc rỗng ở
 * nguồn nào thì khối đó ẩn; KHÔNG còn khối dữ liệu nào thì rail thu
 * gọn hoàn toàn (trả null) để lưới giãn hết khung, cấm rail rỗng.
 * Người chưa có dữ liệu (0 attempt, không bài học dở, 0 từ đến hạn)
 * rơi đúng vào nhánh thu gọn này.
 */

export interface ContextRailContinueItem {
  articleId: string;
  title: string;
  /** Số câu đã học (frontier đã gõ) — câu tiếp theo là segmentIndex + 1. */
  segmentIndex: number;
  segmentCount: number;
  percent: number;
}

interface RailStatsSummary {
  totalAttempts: number;
  averageAccuracy: number;
  averageWpm: number;
  lastPracticedAt: string | null;
}

function formatPercent(v: number): string {
  return `${Number.isInteger(v) ? v : v.toFixed(1)}%`;
}

function formatLastPracticed(iso: string): string | null {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  return d.toLocaleString('vi-VN', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

const blockClassName =
  'rounded-2xl border border-white/10 bg-[var(--surface)] p-5';
const blockTitleClassName =
  'text-xs font-bold uppercase tracking-wider text-[var(--accent)]';

export default function ContextRail({
  continueItem,
}: {
  continueItem: ContextRailContinueItem | null;
}) {
  const [stats, setStats] = useState<RailStatsSummary | null>(null);
  const [dueCount, setDueCount] = useState<number | null>(null);
  // settled = cả hai nguồn phụ đã có kết cục (có dữ liệu hoặc lỗi) —
  // chỉ khi đó mới kết luận được "không có dữ liệu" để thu gọn rail.
  const [settled, setSettled] = useState(false);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const [statsRes, todayRes] = await Promise.allSettled([
        (async () => {
          const res = await fetch('/api/practice/stats/summary', {
            credentials: 'include',
          });
          if (!res.ok) throw new Error(`stats summary ${res.status}`);
          return (await res.json()) as RailStatsSummary;
        })(),
        getToday(),
      ]);
      if (cancelled) return;
      if (statsRes.status === 'fulfilled') setStats(statsRes.value);
      if (todayRes.status === 'fulfilled') setDueCount(todayRes.value.dueCount);
      setSettled(true);
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const hasActivity = stats !== null && stats.totalAttempts > 0;
  const hasDue = dueCount !== null && dueCount > 0;
  const hasDataBlock = continueItem !== null || hasActivity || hasDue;

  // Chưa có khối đồng bộ nào và nguồn phụ chưa về → chưa kết luận
  // được, không render gì (tránh rail rỗng chớp lên rồi biến mất).
  if (!hasDataBlock && !settled) return null;
  // Đã kết luận: không dữ liệu thật nào → rail thu gọn hoàn toàn.
  if (!hasDataBlock) return null;

  const lastPracticed =
    stats?.lastPracticedAt != null ? formatLastPracticed(stats.lastPracticedAt) : null;

  return (
    <aside
      aria-label="Ngữ cảnh học tập"
      className="order-1 w-full xl:order-2 xl:sticky xl:top-[calc(var(--header-h)+1rem)] xl:w-[320px] xl:shrink-0 xl:self-start"
    >
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-1">
        {continueItem && (
          <section aria-label="Học tiếp" className={blockClassName}>
            <h2 className={blockTitleClassName}>Học tiếp</h2>
            <p
              className="mt-3 font-serif text-base font-semibold leading-snug text-white line-clamp-2"
              title={continueItem.title}
            >
              {continueItem.title}
            </p>
            {/* Dấu tiến độ luôn hiện trên bề mặt (luật phụ lục
                Reddit/X #2): thanh + số câu + % cùng lúc. */}
            <div
              className="mt-3 h-1.5 overflow-hidden rounded-full bg-white/10"
              role="progressbar"
              aria-valuenow={continueItem.percent}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-label={`Tiến độ bài đang học: ${continueItem.percent}%`}
            >
              <div
                className="h-full rounded-full bg-[var(--accent)]"
                style={{ width: `${continueItem.percent}%` }}
              />
            </div>
            <p className="mt-2 text-sm text-white/60">
              Đã học {continueItem.segmentIndex}/{continueItem.segmentCount} câu (
              {continueItem.percent}%) — tiếp tục từ câu {continueItem.segmentIndex + 1}.
            </p>
            <Link
              to={`/practice/${continueItem.articleId}`}
              className={`mt-4 inline-flex min-h-[44px] w-full items-center justify-center rounded-xl px-4 py-2.5 text-sm font-semibold focus:outline-hidden focus-visible:ring-2 focus-visible:ring-[var(--ring)] ${primaryButtonClassName}`}
            >
              Học tiếp
            </Link>
          </section>
        )}

        {hasActivity && stats && (
          <section aria-label="Hoạt động gần đây" className={blockClassName}>
            <h2 className={blockTitleClassName}>Hoạt động gần đây</h2>
            <dl className="mt-3 space-y-2 text-sm">
              <div className="flex items-baseline justify-between gap-3">
                <dt className="text-white/50">Buổi đã luyện</dt>
                <dd className="font-display text-base font-bold text-white">
                  {stats.totalAttempts.toLocaleString('vi-VN')}
                </dd>
              </div>
              <div className="flex items-baseline justify-between gap-3">
                <dt className="text-white/50">Độ chính xác</dt>
                <dd className="font-display text-base font-bold text-white">
                  {formatPercent(stats.averageAccuracy)}
                </dd>
              </div>
              <div className="flex items-baseline justify-between gap-3">
                <dt className="text-white/50">Tốc độ trung bình</dt>
                <dd className="font-display text-base font-bold text-white">
                  {Math.round(stats.averageWpm).toLocaleString('vi-VN')} WPM
                </dd>
              </div>
            </dl>
            {lastPracticed && (
              <p className="mt-3 text-xs text-white/40">
                Lần luyện gần nhất: {lastPracticed}
              </p>
            )}
            {/* ĐỢT 2 — RÀ SOÁT UI/UX (P4): hover liên kết nhấn dùng token --accent-bright thay hex tint sáng chép tay */}
            <Link
              to="/stats"
              className="mt-3 inline-block text-sm font-medium text-[var(--accent)] transition-colors hover:text-[var(--accent-bright)]"
            >
              Xem thống kê →
            </Link>
          </section>
        )}

        {hasDue && (
          <section aria-label="Từ đến hạn ôn" className={blockClassName}>
            <h2 className={blockTitleClassName}>Từ đến hạn ôn</h2>
            <p className="mt-3">
              <span className="font-display text-3xl font-bold text-white">{dueCount}</span>{' '}
              <span className="text-sm text-white/60">từ đang chờ ôn hôm nay</span>
            </p>
            {/* ĐỢT 2 — RÀ SOÁT UI/UX (P4): hover liên kết nhấn dùng token --accent-bright thay hex tint sáng chép tay */}
            <Link
              to="/learn"
              className="mt-3 inline-block text-sm font-medium text-[var(--accent)] transition-colors hover:text-[var(--accent-bright)]"
            >
              Ôn ngay →
            </Link>
          </section>
        )}

        <section aria-label="Tạo bài mới" className={blockClassName}>
          <h2 className={blockTitleClassName}>Tạo bài mới</h2>
          <p className="mt-3 text-sm text-white/60">
            Thêm bài luyện từ video, audio hoặc văn bản của riêng bạn.
          </p>
          <div className="mt-4 grid grid-cols-2 gap-2">
            <Link
              to="/create"
              className="inline-flex min-h-[44px] items-center justify-center rounded-xl border border-white/10 bg-white/5 px-3 py-2 text-sm font-semibold text-white/80 transition-colors hover:bg-white/10 hover:text-white focus:outline-hidden focus-visible:ring-2 focus-visible:ring-[var(--ring)]"
            >
              Từ URL
            </Link>
            <Link
              to="/create"
              className="inline-flex min-h-[44px] items-center justify-center rounded-xl border border-white/10 bg-white/5 px-3 py-2 text-sm font-semibold text-white/80 transition-colors hover:bg-white/10 hover:text-white focus:outline-hidden focus-visible:ring-2 focus-visible:ring-[var(--ring)]"
            >
              Tải tệp lên
            </Link>
          </div>
        </section>
      </div>
    </aside>
  );
}
