import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import AppHeader from '../components/AppHeader';
import { primaryButtonClassName } from '../components/ui/Button';
import EmptyState from '../components/ui/EmptyState';
import Skeleton from '../components/ui/Skeleton';
import ErrorDiagnosisPanel from '../components/ErrorDiagnosisPanel';
import ExerciseStatsBlock from '../components/ExerciseStatsBlock';
import StreakPanel from '../components/StreakPanel';
import SampleWeekChart from '../components/stats/SampleWeekChart';

// Hợp đồng với backend (Đợt 2, P0-1): GET /api/practice/stats/summary
// trả tổng hợp mọi lượt luyện đã ghi của profile hiện tại.
// ĐỢT 3 — RÀ SOÁT UI/UX (P6): response cộng dailyActivity —
// phút luyện theo ngày của 7 ngày gần nhất (lịch VN), nguồn
// trục thời gian cho ô "Hoạt động 7 ngày" bên dưới.
interface DailyActivityDay {
  date: string; // YYYY-MM-DD (lịch VN)
  minutes: number;
}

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
  dailyActivity?: DailyActivityDay[];
}

/** Nhãn thứ ngắn (T2…CN) + tên thứ đầy đủ theo getDay() — khớp
 *  nhãn ngày của biểu đồ mẫu ở bản xem trước (T2 = thứ Hai). */
const WEEKDAY_SHORT = ['CN', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7'];
const WEEKDAY_FULL = ['Chủ nhật', 'Thứ hai', 'Thứ ba', 'Thứ tư', 'Thứ năm', 'Thứ sáu', 'Thứ bảy'];

/** ĐỢT 3 — RÀ SOÁT UI/UX (P6): thứ trong tuần của một dateKey
 *  YYYY-MM-DD — dựng Date theo giờ địa phương từ chính các
 *  thành phần ngày (không qua UTC) để thứ không lệch múi giờ. */
function weekdayOfDateKey(dateKey: string): number {
  const [y, m, d] = dateKey.split('-').map(Number);
  return new Date(y, (m ?? 1) - 1, d ?? 1).getDay();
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
  // STATS-LAYOUT (2026-11-05): panel AI thu/mở được. Mặc định MỞ
  // — giữ hành vi live (panel hiện ngay từ buổi đầu, chốt cũ của
  // user); đợt này chỉ thêm khả năng thu gọn cho đỡ dài trang.
  const [aiOpen, setAiOpen] = useState(true);
  // STATS-DASHBOARD (2026-11-05): khối Bài tập báo hiện diện
  // qua onVisibilityChange — có phiên bài tập thì cột phải
  // hiện và cột AI thu về span 8; không có thì cột phải ẩn
  // (khối vẫn mount để fetch) và cột AI span 12.
  const [hasExercises, setHasExercises] = useState(false);

  const handleExercisesVisibility = useCallback((visible: boolean) => {
    setHasExercises(visible);
  }, []);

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

  // ĐỢT 3 — RÀ SOÁT UI/UX (P6): dữ liệu ô "Hoạt động 7 ngày" —
  // chỉ dựng khi summary mang đủ 7 ngày (phòng thủ với response
  // cũ/fixture thiếu trường); nhãn ngày ánh xạ từ ngày thật
  // sang T2…CN như biểu đồ mẫu của bản xem trước.
  const dailyActivity =
    summary?.dailyActivity && summary.dailyActivity.length === 7
      ? summary.dailyActivity
      : null;
  const weekChartData = dailyActivity?.map((d) => ({
    day: WEEKDAY_SHORT[weekdayOfDateKey(d.date)],
    minutes: d.minutes,
  }));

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

        {/* STATS-TOPGRID (2026-11-20, user duyệt hướng A "dashboard
            hai cột" — trang hết là một dải dọc): hàng đầu là MỘT
            lưới 12 cột. Cột trái (span 7): panel chuỗi ngày học —
            tự nạp dữ liệu riêng qua useStreakStore, độc lập với
            trạng thái tải của thống kê luyện gõ bên dưới (kể cả
            tài khoản 0 buổi luyện vẫn có chuỗi từ Học từ/Nối Từ
            để xem). Cột phải (span 5): thẻ dải chỉ số (STATS-LAYOUT
            giữ nguyên một thẻ, lưới trong thu còn 2 cột) + ô Hoạt
            động 7 ngày xếp dọc bên dưới nó; lúc tải/lỗi/trống cột
            phải mang skeleton / thẻ lỗi / trạng thái trống tương
            ứng. Dưới lg lưới về một cột: streak trước, chỉ số sau.
            Lưới dashboard AI + Bài tập giữ nguyên khuôn
            STATS-DASHBOARD ở dưới lưới này. */}
        <div className="grid items-start gap-4 lg:grid-cols-12">
          <div className="lg:col-span-7">
            <StreakPanel />
          </div>

          <div className="flex flex-col gap-4 lg:col-span-5">
            {loadState === 'loading' && (
              <div aria-busy="true" role="status" aria-label="Đang tải thống kê luyện tập">
                {/* Skeleton theo bố cục STATS-TOPGRID: thẻ chỉ số
                    (8 ô, 2 cột) + thẻ biểu đồ — trang không nhảy
                    bố cục khi số liệu về. */}
                <div className="rounded-2xl border border-white/10 bg-[var(--surface)] p-5">
                  <div className="grid grid-cols-2 gap-x-4 gap-y-5">
                    {Array.from({ length: 8 }).map((_, i) => (
                      <div key={`metric-${i}`}>
                        <Skeleton className="h-3 rounded w-20 mb-3" />
                        <Skeleton className="h-9 rounded w-24" />
                      </div>
                    ))}
                  </div>
                </div>
                <div className="mt-4 rounded-2xl border border-white/10 bg-[var(--surface)] p-5">
                  <Skeleton className="h-4 rounded w-32 mb-3" />
                  <Skeleton className="h-40 rounded-xl" />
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
              className={`px-6 py-3 min-h-[44px] rounded-xl font-semibold focus:outline-hidden focus-visible:ring-2 focus-visible:ring-[var(--ring)] ${primaryButtonClassName}`}
            >
              Thử lại
            </button>
          </div>
            )}

            {loadState === 'success' && summary && isEmpty && (
          // ĐỢT 1 — RÀ SOÁT UI/UX (P2): hoán đổi TRÌNH BÀY thuần tuý
          // sang EmptyState dùng chung — nội dung chữ và nút giữ
          // nguyên, quyết định "tài khoản 0 buổi chỉ hiện trạng thái
          // trống, không panel AI" không đổi; khung thẻ giữ qua
          // className, emoji 📊 cũ thay bằng caret-mark mặc định.
          <EmptyState
            className="rounded-2xl border border-white/10 bg-[var(--surface)]"
            title="Chưa có buổi luyện nào"
            description="Hoàn thành buổi luyện đầu tiên và quay lại đây — số buổi luyện, độ chính xác và tốc độ gõ (WPM) của bạn sẽ được tổng hợp tại trang này."
            action={
              <button
                onClick={() => navigate('/')}
                className={`px-6 py-3 min-h-[44px] rounded-xl font-semibold focus:outline-hidden focus-visible:ring-2 focus-visible:ring-[var(--ring)] ${primaryButtonClassName}`}
              >
                Tới danh sách bài
              </button>
            }
          />
            )}

            {loadState === 'success' && summary && !isEmpty && (
              <>
            {/* STATS-LAYOUT (2026-11-05, user duyệt Cách 1): gom
                theo khuôn DICTIONARY-LAYOUT / LEARN-LAYOUT. Tám
                chỉ số của CÙNG một hoạt động luyện gõ — trước đây
                bị lưới bento xẻ làm hai hàng quanh panel AI rất
                dài — nay nằm trong MỘT thẻ dải chỉ số duy nhất ở
                đầu trang; "Lần luyện gần nhất" xuống dòng chân
                thẻ. Panel AI thành khối thu/mở được ngay dưới
                dải. Mỗi nhãn vẫn chỉ xuất hiện đúng một lần (giữ
                bất biến của test bố cục: không số nào hiện trùng). */}
            <div className="rounded-2xl border border-white/10 bg-[var(--surface)] p-5">
              <div className="grid grid-cols-2 gap-x-4 gap-y-5">
                <StatsMetric
                  label="Buổi đã luyện"
                  value={formatNumber(summary.totalAttempts)}
                />
                <StatsMetric
                  label="Độ chính xác trung bình"
                  value={formatPercent(summary.averageAccuracy)}
                  valueClass={accuracyColor}
                />
                <StatsMetric
                  label="Tốc độ trung bình"
                  value={`${formatNumber(Math.round(summary.averageWpm))} WPM`}
                />
                <StatsMetric
                  label="Tổng thời gian luyện"
                  value={formatTotalDuration(summary.totalDurationSeconds)}
                />
                <StatsMetric
                  label="Bài đã luyện"
                  value={formatNumber(summary.articlesPracticed)}
                />
                <StatsMetric
                  label="Tổng từ đã gõ"
                  value={formatNumber(summary.totalWords)}
                />
                <StatsMetric
                  label="Từ đúng"
                  value={formatNumber(summary.correctWords)}
                  valueClass="text-emerald-400"
                />
                <StatsMetric
                  label="Từ sai"
                  value={formatNumber(summary.wrongWords)}
                  valueClass={summary.wrongWords > 0 ? 'text-red-400' : 'text-emerald-400'}
                />
              </div>
              {lastPracticed && (
                <div className="mt-4 border-t border-white/5 pt-3 text-xs text-white/40">
                  Lần luyện gần nhất: {lastPracticed}
                </div>
              )}
            </div>

            {/* ĐỢT 3 — RÀ SOÁT UI/UX (P6): ô "Hoạt động 7 ngày"
                dùng dữ liệu THẬT (dailyActivity của summary) —
                hàng riêng span 12 dưới lưới dashboard, cùng
                khuôn thẻ với dải chỉ số; biểu đồ tái sử dụng
                SampleWeekChart của bản xem trước khách (cùng
                họ visx, cùng token màu) để bản thật và bản xem
                trước kể cùng một câu chuyện. Ô CHỈ nằm trong
                nhánh !isEmpty: tài khoản 0 buổi vẫn chỉ thấy
                trạng thái trống như quyết định đã chốt. SVG của
                biểu đồ là aria-hidden (như bản xem trước) nên
                kèm danh sách sr-only để công nghệ hỗ trợ đọc
                được số phút từng ngày. */}
            {dailyActivity && weekChartData && (
                <section
                  aria-label="Hoạt động 7 ngày"
                  className="rounded-2xl border border-white/10 bg-[var(--surface)] p-5"
                >
                  <h2 className="text-sm font-semibold text-white">Hoạt động 7 ngày</h2>
                  <p className="mt-1 text-xs text-white/40">
                    Phút luyện mỗi ngày trong 7 ngày gần nhất
                  </p>
                  <div className="relative mt-5 h-40">
                    <SampleWeekChart data={weekChartData} />
                  </div>
                  <ul className="sr-only">
                    {dailyActivity.map((d) => (
                      <li key={d.date}>
                        {WEEKDAY_FULL[weekdayOfDateKey(d.date)]}: {d.minutes} phút
                      </li>
                    ))}
                  </ul>
                </section>
            )}
              </>
            )}
          </div>
        </div>

        {loadState === 'loading' && (
          <div aria-hidden="true">
            <div className="mt-4 grid items-start gap-4 lg:grid-cols-12">
              <div className="rounded-2xl border border-white/10 bg-[var(--surface)] p-6 lg:col-span-8">
                <Skeleton className="h-4 rounded w-40 mb-3" />
                <Skeleton className="h-4 rounded w-2/3 mb-3" />
                <Skeleton className="h-24 rounded-xl" />
              </div>
              <div className="rounded-2xl border border-white/10 bg-[var(--surface)] p-6 lg:col-span-4">
                <Skeleton className="h-4 rounded w-32 mb-3" />
                <Skeleton className="h-16 rounded-xl" />
              </div>
            </div>
          </div>
        )}

        {loadState === 'success' && summary && !isEmpty && (
          <>
            {/* STATS-DASHBOARD (2026-11-05, user duyệt Cách A):
                dưới dải chỉ số là MỘT lưới dashboard 12 cột —
                cột trái là panel AI (span 8 khi có khối Bài tập,
                span 12 khi không), cột phải là khối Bài tập
                (span 4, bám cuộn ở ≥lg như cột Sổ từ của
                LEARN-LAYOUT). Panel AI KHÔNG còn ô neo chiều cao
                cố định: chảy tự nhiên trong cột, không cuộn nội
                bộ. Cơ chế thu/mở aiOpen giữ nguyên: khi ĐÓNG
                panel VẪN MOUNT nhưng bọc `hidden` (tiền lệ
                SettingsModal / LEARN-LAYOUT — giữ trạng thái và
                fetch của panel), thay bằng một thanh nút một
                dòng; nút chevron ở góc trên-phải khi mở. Panel
                tự fetch riêng; lỗi của nó không ảnh hưởng thống
                kê này. Dưới lg lưới về 1 cột: AI trước, Bài tập
                sau như dòng chảy cũ. */}
            <div className="mt-4 grid items-start gap-4 lg:grid-cols-12">
              <div
                className={`relative ${hasExercises ? 'lg:col-span-8' : 'lg:col-span-12'}`}
              >
                <div className={aiOpen ? undefined : 'hidden'}>
                  <div data-testid="ai-panel-wrap">
                    <div className="[&>section]:mb-0">
                      <ErrorDiagnosisPanel />
                    </div>
                  </div>
                </div>
              {aiOpen ? (
                <button
                  type="button"
                  onClick={() => setAiOpen(false)}
                  aria-label="Thu gọn panel AI nhận xét"
                  aria-expanded="true"
                  className="absolute right-3 top-3 z-10 flex h-9 w-9 items-center justify-center rounded-lg border border-white/10 bg-white/5 text-white/60 transition-colors hover:bg-white/10 hover:text-white focus:outline-hidden focus-visible:ring-2 focus-visible:ring-[var(--ring)]"
                >
                  <svg
                    className="h-4 w-4"
                    fill="none"
                    viewBox="0 0 24 24"
                    stroke="currentColor"
                    strokeWidth={2}
                    aria-hidden="true"
                  >
                    <path strokeLinecap="round" strokeLinejoin="round" d="M5 15l7-7 7 7" />
                  </svg>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => setAiOpen(true)}
                  aria-expanded="false"
                  className="flex w-full items-center justify-between rounded-2xl border border-white/10 bg-[var(--surface)] px-5 py-4 text-left transition-colors hover:bg-white/5 focus:outline-hidden focus-visible:ring-2 focus-visible:ring-[var(--ring)]"
                >
                  <span className="font-display text-base font-bold text-white">
                    AI nhận xét lỗi gõ
                  </span>
                  <span className="flex items-center gap-2 text-xs text-white/40">
                    Đã thu gọn — bấm để xem chẩn đoán
                    <svg
                      className="h-4 w-4 shrink-0"
                      fill="none"
                      viewBox="0 0 24 24"
                      stroke="currentColor"
                      strokeWidth={2}
                      aria-hidden="true"
                    >
                      <path strokeLinecap="round" strokeLinejoin="round" d="M19 9l-7 7-7-7" />
                    </svg>
                  </span>
                </button>
              )}
              </div>

              {/* Cột phải của lưới dashboard: khối Bài tập LUÔN
                  mount để tự fetch; cột bọc `hidden` khi khối
                  báo chưa có phiên bài tập nào (hasExercises =
                  false — khối tự ẩn như thiết kế gốc), khi đó
                  cột AI ở trên span 12. `[&>section]:mt-0` trung
                  hoà mt-6 mặc định của section Bài tập —
                  khoảng cách do gap-4 của lưới đảm nhiệm. */}
              <div
                className={`lg:col-span-4 lg:sticky lg:top-24 [&>section]:mt-0 ${
                  hasExercises ? '' : 'hidden'
                }`}
              >
                <ExerciseStatsBlock onVisibilityChange={handleExercisesVisibility} />
              </div>
            </div>
          </>
        )}

        {/* Gói bài tập 2 (2026-10-26): nhánh isEmpty (chưa buổi
            luyện nào) giữ render khối Bài tập ĐỘC LẬP dưới thẻ
            trống như hiện tại — không callback, tự ẩn khi chưa
            có phiên bài tập — để tài khoản có bài tập nhưng
            chưa có buổi luyện vẫn thấy được khối của mình;
            tài khoản trống hẳn thì khối không hiện, màn trống
            chung ở trên giữ nguyên như user đã chốt. Nhánh
            !isEmpty đã render khối này trong lưới dashboard. */}
        {loadState === 'success' && summary && isEmpty && <ExerciseStatsBlock />}
      </main>
    </div>
  );
}

/** Một ô chỉ số trong dải hợp nhất (STATS-LAYOUT): nhãn nhỏ
 *  viết hoa + số lớn font-display. valueClass giữ hệ màu trạng
 *  thái như trước đợt (độ chính xác theo ngưỡng emerald/amber/
 *  red; Từ đúng emerald; Từ sai đỏ khi > 0, 0 thì emerald). */
function StatsMetric({
  label,
  value,
  valueClass = 'text-white',
}: {
  label: string;
  value: string;
  valueClass?: string;
}) {
  return (
    <div>
      <div className="text-xs uppercase tracking-wider text-white/50">{label}</div>
      <div className={`mt-2 font-display text-2xl font-bold sm:text-3xl ${valueClass}`}>
        {value}
      </div>
    </div>
  );
}
