import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import AppHeader from '../components/AppHeader';
import { primaryButtonClassName } from '../components/ui/Button';
import ErrorDiagnosisPanel from '../components/ErrorDiagnosisPanel';
import ExerciseStatsBlock from '../components/ExerciseStatsBlock';

// Hợp đồng với backend (Đợt 2, P0-1): GET /api/practice/stats/summary
// trả tổng hợp mọi lượt luyện đã ghi của profile hiện tại.
interface StatsSummary {
  totalAttempts: number;
  articlesPracticed: number;
  averageAccuracy: number;
  averageWpm: number;
  totalDurationSeconds: number;
  totalWords: number;
  correctWords: number;
  wrongWords: number;
  lastPracticedAt: string | null;
}

type LoadState = 'loading' | 'error' | 'success';

function formatNumber(n: number): string {
  return n.toLocaleString('vi-VN');
}

/** Độ chính xác trung bình có thể là số thập phân — hiện tối đa 1 chữ số lẻ. */
function formatPercent(v: number): string {
  return `${Number.isInteger(v) ? v : v.toFixed(1)}%`;
}

/** Tổng thời gian luyện: "45 giây" / "12 phút" / "1 giờ 20 phút". */
function formatTotalDuration(totalSeconds: number): string {
  const seconds = Math.max(0, Math.round(totalSeconds));
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  if (hours > 0) return minutes > 0 ? `${hours} giờ ${minutes} phút` : `${hours} giờ`;
  if (minutes > 0) return `${minutes} phút`;
  return `${seconds} giây`;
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

export default function StatsPage() {
  const navigate = useNavigate();
  const [loadState, setLoadState] = useState<LoadState>('loading');
  const [summary, setSummary] = useState<StatsSummary | null>(null);
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setLoadState('loading');
    (async () => {
      try {
        const res = await fetch('/api/practice/stats/summary', { credentials: 'include' });
        if (!res.ok) throw new Error(`stats summary ${res.status}`);
        const data = (await res.json()) as StatsSummary;
        if (cancelled) return;
        setSummary(data);
        setLoadState('success');
      } catch {
        if (!cancelled) setLoadState('error');
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [reloadKey]);

  const handleRetry = useCallback(() => {
    setReloadKey((k) => k + 1);
  }, []);

  const isEmpty = loadState === 'success' && summary !== null && summary.totalAttempts === 0;
  const lastPracticed =
    summary?.lastPracticedAt ? formatLastPracticed(summary.lastPracticedAt) : null;
  const accuracyColor =
    summary && summary.averageAccuracy >= 90
      ? 'text-emerald-400'
      : summary && summary.averageAccuracy >= 70
        ? 'text-amber-400'
        : 'text-red-400';

  return (
    <div className="min-h-screen bg-[var(--bg)] text-white">
      <div className="fixed inset-0 pointer-events-none">
        <div className="absolute top-0 left-1/4 w-96 h-96 bg-[color-mix(in_srgb,var(--accent)_7%,transparent)] rounded-full blur-[128px]" />
        <div className="absolute bottom-0 right-1/4 w-96 h-96 bg-white/[0.04] rounded-full blur-[128px]" />
      </div>

      <AppHeader title="Thống kê" />

      <main className="relative z-10 max-w-[var(--container-wide)] mx-auto px-4 sm:px-6 py-8">
        <div className="mb-6">
          <p className="text-sm text-white/40">Theo dõi tiến độ luyện tập của bạn.</p>
        </div>

        {loadState === 'loading' && (
          <div aria-busy="true" role="status" aria-label="Đang tải thống kê luyện tập">
            {/* Skeleton theo đúng lưới bento ở dưới (Da-4 chặng 2):
                4 ô KPI + ô neo + 4 ô breakdown — trang không nhảy
                bố cục khi số liệu về. */}
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-12">
              {Array.from({ length: 4 }).map((_, i) => (
                <div
                  key={`kpi-${i}`}
                  className="rounded-2xl border border-white/10 bg-[var(--surface)] p-5 lg:col-span-3"
                >
                  <div className="skeleton-shimmer h-3 rounded bg-white/10 w-20 mb-3" />
                  <div className="skeleton-shimmer h-9 rounded bg-white/10 w-24" />
                </div>
              ))}
              <div className="rounded-2xl border border-white/10 bg-[var(--surface)] p-6 sm:col-span-2 lg:col-span-12">
                <div className="skeleton-shimmer h-4 rounded bg-white/10 w-40 mb-3" />
                <div className="skeleton-shimmer h-4 rounded bg-white/10 w-2/3 mb-3" />
                <div className="skeleton-shimmer h-24 rounded-xl bg-white/10" />
              </div>
              {Array.from({ length: 4 }).map((_, i) => (
                <div
                  key={`bd-${i}`}
                  className="rounded-2xl border border-white/10 bg-[var(--surface)] p-5 lg:col-span-3"
                >
                  <div className="skeleton-shimmer h-6 rounded bg-white/10 w-8 mb-2" />
                  <div className="skeleton-shimmer h-8 rounded bg-white/10 w-16 mb-2" />
                  <div className="skeleton-shimmer h-3 rounded bg-white/10 w-20" />
                </div>
              ))}
            </div>
          </div>
        )}

        {loadState === 'error' && (
          <div className="rounded-2xl border border-white/10 bg-[var(--surface)] p-8 text-center">
            <div className="text-5xl mb-4 opacity-60">⚠️</div>
            <h2 className="text-xl font-semibold text-white mb-2">Không tải được thống kê</h2>
            <p className="text-white/45 text-sm max-w-sm mx-auto mb-6">
              Đã có lỗi khi tải số liệu luyện tập của bạn. Hãy kiểm tra kết nối và thử lại.
            </p>
            <button
              onClick={handleRetry}
              className={`px-6 py-3 min-h-[44px] rounded-xl font-semibold focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ring)] ${primaryButtonClassName}`}
            >
              Thử lại
            </button>
          </div>
        )}

        {loadState === 'success' && summary && isEmpty && (
          <div className="rounded-2xl border border-white/10 bg-[var(--surface)] p-8 text-center">
            <div className="text-5xl mb-4 opacity-60">📊</div>
            <h2 className="text-xl font-semibold text-white mb-2">Chưa có buổi luyện nào</h2>
            <p className="text-white/45 text-sm max-w-sm mx-auto mb-6">
              Hoàn thành buổi luyện đầu tiên và quay lại đây — số buổi luyện, độ chính xác và
              tốc độ gõ (WPM) của bạn sẽ được tổng hợp tại trang này.
            </p>
            <button
              onClick={() => navigate('/')}
              className={`px-6 py-3 min-h-[44px] rounded-xl font-semibold focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ring)] ${primaryButtonClassName}`}
            >
              Tới danh sách bài
            </button>
          </div>
        )}

        {loadState === 'success' && summary && !isEmpty && (
          <>
            {/* Da-4 chặng 2 (7.3f): lưới BENTO 12 cột ở ≥lg, gap
                16px duy nhất (H1) — thay banner ngang + hàng thẻ
                rời của APP-LAYOUT. Thứ tự: dải KPI (4 ô span 3) →
                hàng neo (panel AI) → hàng breakdown (4 ô span 3).
                Tổng 9 ô trong lưới. Mọi số đều từ summary thật;
                endpoint không trả delta kỳ trước và không có
                trục thời gian của người dùng ở client → KPI không
                có delta, ô "Hoạt động 7 ngày" không dựng, panel
                AI chiếm trọn hàng neo (span 12) đúng luật 7.3f.
                Mỗi nhãn chỉ xuất hiện đúng một lần (giữ bất biến
                của test APP-LAYOUT: không số nào hiện trùng). */}
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-12">
              <BentoKpi
                label="Buổi đã luyện"
                value={formatNumber(summary.totalAttempts)}
              />
              <BentoKpi
                label="Độ chính xác trung bình"
                value={formatPercent(summary.averageAccuracy)}
                valueClass={accuracyColor}
                sub={lastPracticed ? `Lần luyện gần nhất: ${lastPracticed}` : undefined}
              />
              <BentoKpi
                label="Tốc độ trung bình"
                value={`${formatNumber(Math.round(summary.averageWpm))} WPM`}
              />
              <BentoKpi
                label="Tổng thời gian luyện"
                value={formatTotalDuration(summary.totalDurationSeconds)}
              />

              {/* Hàng neo: ô panel AI giữ DIỆN TÍCH CỐ ĐỊNH ở ≥lg
                  (h-[30rem]) trong mọi trạng thái của panel — các
                  trạng thái (tải/chưa đủ dữ liệu/đang sinh/có chẩn
                  đoán/lỗi) render BÊN TRONG ô, nội dung dài cuộn
                  nội bộ, lưới không bao giờ sắp xếp lại (luật ô
                  neo 7.3f). Panel tự fetch riêng; lỗi của nó không
                  ảnh hưởng thống kê này. */}
              <div className="sm:col-span-2 lg:col-span-12 lg:h-[30rem] lg:overflow-y-auto lg:rounded-2xl">
                <div className="[&>section]:mb-0">
                  <ErrorDiagnosisPanel />
                </div>
              </div>

              <BentoBreakdown
                label="Bài đã luyện"
                value={formatNumber(summary.articlesPracticed)}
                icon="📚"
              />
              <BentoBreakdown
                label="Tổng từ đã gõ"
                value={formatNumber(summary.totalWords)}
                icon="📝"
              />
              <BentoBreakdown
                label="Từ đúng"
                value={formatNumber(summary.correctWords)}
                icon="✅"
                valueClass="text-emerald-400"
              />
              <BentoBreakdown
                label="Từ sai"
                value={formatNumber(summary.wrongWords)}
                icon="❌"
                valueClass={summary.wrongWords > 0 ? 'text-red-400' : 'text-emerald-400'}
              />
            </div>
          </>
        )}

        {/* Gói bài tập 2 (2026-10-26): khối Bài tập tự fetch và
            tự ẩn khi tài khoản chưa có phiên bài tập nào đã lưu
            — đặt ngoài cả hai nhánh nội dung để tài khoản có
            bài tập nhưng chưa có buổi luyện vẫn thấy được khối
            của mình; tài khoản trống hẳn thì khối không hiện,
            màn trống chung ở trên giữ nguyên như user đã chốt. */}
        {loadState === 'success' && summary && <ExerciseStatsBlock />}
      </main>
    </div>
  );
}

/** Ô KPI ở dải đầu của lưới bento (Da-4 chặng 2, 7.3f): nhãn +
 *  số lớn font-display; `sub` là dòng phụ thật (lần luyện gần
 *  nhất ở ô độ chính xác). valueClass giữ hệ màu trạng thái của
 *  độ chính xác như trước đợt (emerald/amber/red theo ngưỡng). */
function BentoKpi({
  label,
  value,
  valueClass = 'text-white',
  sub,
}: {
  label: string;
  value: string;
  valueClass?: string;
  sub?: string;
}) {
  return (
    <div className="rounded-2xl border border-white/10 bg-[var(--surface)] p-5 lg:col-span-3">
      <div className="text-xs uppercase tracking-wider text-white/50">{label}</div>
      <div className={`mt-2 font-display text-3xl font-bold ${valueClass}`}>{value}</div>
      {sub && <div className="mt-1 text-xs text-white/40">{sub}</div>}
    </div>
  );
}

/** Ô breakdown ở hàng cuối của lưới bento (Da-4 chặng 2, 7.3f):
 *  một ô đúng một ý; màu số của Từ đúng/Từ sai là màu trạng thái,
 *  giữ nguyên như trước đợt. */
function BentoBreakdown({
  label,
  value,
  icon,
  valueClass = 'text-white',
}: {
  label: string;
  value: string;
  icon: string;
  valueClass?: string;
}) {
  return (
    <div className="rounded-2xl border border-white/10 bg-[var(--surface)] p-5 text-center lg:col-span-3">
      <div className="text-xl mb-1" aria-hidden="true">
        {icon}
      </div>
      <div className={`font-display text-2xl font-bold ${valueClass}`}>{value}</div>
      <div className="mt-1 text-xs text-white/50">{label}</div>
    </div>
  );
}
