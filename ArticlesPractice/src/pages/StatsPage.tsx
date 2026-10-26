import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import AppHeader from '../components/AppHeader';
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
    <div className="min-h-screen bg-[#0a0a1a] text-white">
      <div className="fixed inset-0 pointer-events-none">
        <div className="absolute top-0 left-1/4 w-96 h-96 bg-violet-600/5 rounded-full blur-[128px]" />
        <div className="absolute bottom-0 right-1/4 w-96 h-96 bg-indigo-600/5 rounded-full blur-[128px]" />
      </div>

      <AppHeader title="Thống kê" />

      <main className="relative z-10 max-w-[var(--container-wide)] mx-auto px-4 sm:px-6 py-8">
        <div className="mb-6">
          <p className="text-sm text-white/40">Theo dõi tiến độ luyện tập của bạn.</p>
        </div>

        {loadState === 'loading' && (
          <div aria-busy="true" role="status" aria-label="Đang tải thống kê luyện tập">
            <div className="p-6 rounded-2xl bg-white/5 border border-white/10 mb-6">
              <div className="skeleton-shimmer h-4 rounded bg-white/10 w-32 mx-auto mb-3" />
              <div className="skeleton-shimmer h-12 rounded bg-white/10 w-24 mx-auto" />
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
              {Array.from({ length: 6 }).map((_, i) => (
                <div key={i} className="p-4 rounded-xl bg-white/5 border border-white/10">
                  <div className="skeleton-shimmer h-6 rounded bg-white/10 w-8 mx-auto mb-2" />
                  <div className="skeleton-shimmer h-7 rounded bg-white/10 w-16 mx-auto mb-2" />
                  <div className="skeleton-shimmer h-3 rounded bg-white/10 w-20 mx-auto" />
                </div>
              ))}
            </div>
          </div>
        )}

        {loadState === 'error' && (
          <div className="rounded-2xl border border-white/10 bg-[#111122] p-8 text-center">
            <div className="text-5xl mb-4 opacity-60">⚠️</div>
            <h2 className="text-xl font-semibold text-white mb-2">Không tải được thống kê</h2>
            <p className="text-white/45 text-sm max-w-sm mx-auto mb-6">
              Đã có lỗi khi tải số liệu luyện tập của bạn. Hãy kiểm tra kết nối và thử lại.
            </p>
            <button
              onClick={handleRetry}
              className="px-6 py-3 min-h-[44px] rounded-xl bg-gradient-to-r from-violet-600 to-indigo-600 hover:from-violet-500 hover:to-indigo-500 text-white font-semibold transition-all duration-200 shadow-lg shadow-violet-600/20 focus:outline-none focus-visible:ring-2 focus-visible:ring-violet-500"
            >
              Thử lại
            </button>
          </div>
        )}

        {loadState === 'success' && summary && isEmpty && (
          <div className="rounded-2xl border border-white/10 bg-[#111122] p-8 text-center">
            <div className="text-5xl mb-4 opacity-60">📊</div>
            <h2 className="text-xl font-semibold text-white mb-2">Chưa có buổi luyện nào</h2>
            <p className="text-white/45 text-sm max-w-sm mx-auto mb-6">
              Hoàn thành buổi luyện đầu tiên và quay lại đây — số buổi luyện, độ chính xác và
              tốc độ gõ (WPM) của bạn sẽ được tổng hợp tại trang này.
            </p>
            <button
              onClick={() => navigate('/')}
              className="px-6 py-3 min-h-[44px] rounded-xl bg-gradient-to-r from-violet-600 to-indigo-600 hover:from-violet-500 hover:to-indigo-500 text-white font-semibold transition-all duration-200 shadow-lg shadow-violet-600/20 focus:outline-none focus-visible:ring-2 focus-visible:ring-violet-500"
            >
              Tới danh sách bài
            </button>
          </div>
        )}

        {loadState === 'success' && summary && !isEmpty && (
          <>
            {/* Độ chính xác trung bình — điểm nhấn chính. Đợt
                APP-LAYOUT 2026-10-26: banner đổi từ khối căn giữa
                (con số nằm lẻ giữa banner rộng, trống ~400px mỗi
                bên) thành HÀNG NGANG — số % lớn bên trái, bên phải
                là 4 số tổng quan vốn nằm ở hàng thẻ riêng bên dưới
                (buổi/bài/WPM/tổng thời gian); hàng thẻ cũ được bỏ
                để cùng một số không hiện trùng hai lần. */}
            <div className="mb-6 flex flex-col gap-6 rounded-2xl border border-white/10 bg-white/5 p-6 sm:flex-row sm:items-center">
              <div className="shrink-0 text-center sm:text-left">
                <div className="text-sm text-white/50 mb-1 uppercase tracking-wider">
                  Độ chính xác trung bình
                </div>
                <div className={`text-5xl font-bold ${accuracyColor} font-mono`}>
                  {formatPercent(summary.averageAccuracy)}
                </div>
                {lastPracticed && (
                  <div className="text-xs text-white/40 mt-2">
                    Lần luyện gần nhất: {lastPracticed}
                  </div>
                )}
              </div>
              <dl className="grid flex-1 grid-cols-2 gap-3 lg:grid-cols-4">
                <BannerStat label="Buổi đã luyện" value={formatNumber(summary.totalAttempts)} />
                <BannerStat label="Bài đã luyện" value={formatNumber(summary.articlesPracticed)} />
                <BannerStat
                  label="Tốc độ trung bình"
                  value={`${formatNumber(Math.round(summary.averageWpm))} WPM`}
                />
                <BannerStat
                  label="Tổng thời gian luyện"
                  value={formatTotalDuration(summary.totalDurationSeconds)}
                />
              </dl>
            </div>

            {/* TT-02 (thiết kế mục 6): panel "AI nhận xét" ngay dưới thẻ
                Độ chính xác — lớp diễn giải đứng trên số thô. Panel tự
                fetch riêng; lỗi của nó không ảnh hưởng thống kê này. */}
            <ErrorDiagnosisPanel />

            {/* Tổng số từ đã gõ kèm đúng/sai */}
            <div className="grid grid-cols-3 gap-3 mb-3">
              <StatCard label="Tổng từ đã gõ" value={formatNumber(summary.totalWords)} icon="📝" />
              <StatCard
                label="Từ đúng"
                value={formatNumber(summary.correctWords)}
                icon="✅"
                valueClass="text-emerald-400"
              />
              <StatCard
                label="Từ sai"
                value={formatNumber(summary.wrongWords)}
                icon="❌"
                valueClass={summary.wrongWords > 0 ? 'text-red-400' : 'text-emerald-400'}
              />
            </div>

            {/* Hàng "Tổng quan luyện tập" (4 thẻ buổi/bài/WPM/thời
                gian) đã dời vào banner độ chính xác ở trên — đợt
                APP-LAYOUT 2026-10-26, xem comment tại banner. */}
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

/** Ô số phụ trong banner độ chính xác (đợt APP-LAYOUT 2026-10-26). */
function BannerStat({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-xl bg-white/[0.03] px-4 py-3 text-center sm:text-left">
      <dt className="text-xs text-white/50">{label}</dt>
      <dd className="mt-1 font-mono text-xl font-bold text-white">{value}</dd>
    </div>
  );
}

function StatCard({
  label,
  value,
  unit,
  icon,
  valueClass = 'text-white',
  smallValue = false,
}: {
  label: string;
  value: string;
  unit?: string;
  icon: string;
  valueClass?: string;
  smallValue?: boolean;
}) {
  return (
    <div className="p-4 rounded-xl bg-white/5 border border-white/10 text-center hover:bg-white/8 transition-colors">
      <div className="text-xl mb-1">{icon}</div>
      <div className={`${smallValue ? 'text-lg' : 'text-2xl'} font-bold font-mono ${valueClass}`}>
        {value}
        {unit && <span className="text-sm text-white/40 font-sans"> {unit}</span>}
      </div>
      <div className="text-xs text-white/50 mt-1">{label}</div>
    </div>
  );
}
