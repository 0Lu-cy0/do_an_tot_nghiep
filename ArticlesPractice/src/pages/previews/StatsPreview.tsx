import AppHeader from '../../components/AppHeader';
import { useAuthPrompt } from '../../components/authprompt/AuthPrompt';

/**
 * StatsPreview — bản xem trước trang Thống kê cho khách (đợt TRẢI
 * NGHIỆM KHÁCH, 2026-10-26 — checkpoint quyết định 5).
 *
 * Số liệu mẫu TĨNH, ghi rõ là mẫu; biểu đồ cột 7 ngày dựng bằng div
 * với số tĩnh. Hành động chính → mở hộp thoại 'stats'.
 */

const SAMPLE_NUMBERS = [
  { label: 'Buổi đã luyện', value: '18' },
  { label: 'Bài đã luyện', value: '9' },
  { label: 'Độ chính xác trung bình', value: '92%' },
  { label: 'Tốc độ trung bình', value: '41 WPM' },
];

/** % chiều cao cột theo số phút luyện mẫu của 7 ngày gần nhất. */
const SAMPLE_WEEK = [
  { day: 'T2', minutes: 12 },
  { day: 'T3', minutes: 20 },
  { day: 'T4', minutes: 8 },
  { day: 'T5', minutes: 25 },
  { day: 'T6', minutes: 18 },
  { day: 'T7', minutes: 30 },
  { day: 'CN', minutes: 15 },
];
const MAX_MINUTES = Math.max(...SAMPLE_WEEK.map((d) => d.minutes));

export default function StatsPreview() {
  const { openAuthPrompt } = useAuthPrompt();

  return (
    <div className="min-h-screen bg-[#0a0a1a] text-white">
      <AppHeader title="Thống kê" showBackButton />
      <main className="relative z-10 mx-auto max-w-[var(--container-content)] px-4 py-8 sm:px-6">
        <div className="mb-6 flex flex-wrap items-center gap-3">
          <h1 className="text-2xl font-bold">Thống kê luyện tập</h1>
          <span className="rounded-full border border-amber-400/30 bg-amber-500/10 px-3 py-1 text-xs font-semibold text-amber-200">
            Bản xem trước · Dữ liệu mẫu
          </span>
        </div>
        <p className="mb-6 max-w-2xl text-sm leading-6 text-white/55">
          Theo dõi tốc độ, độ chính xác và nhịp luyện qua từng buổi — kèm chẩn đoán lỗi gõ
          bằng AI khi bạn đã luyện đủ. Dưới đây là số liệu mẫu.
        </p>

        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          {SAMPLE_NUMBERS.map((n) => (
            <div key={n.label} className="rounded-2xl border border-white/10 bg-[#1a1a2e] p-5">
              <p className="text-3xl font-bold text-white">{n.value}</p>
              <p className="mt-1 text-sm text-white/50">{n.label}</p>
            </div>
          ))}
        </div>

        <section
          aria-label="Biểu đồ phút luyện 7 ngày (dữ liệu mẫu)"
          className="mt-6 rounded-2xl border border-white/10 bg-[#1a1a2e] p-5"
        >
          <h2 className="text-sm font-semibold text-white">Phút luyện trong 7 ngày (mẫu)</h2>
          <div className="mt-5 flex h-40 items-end gap-3" aria-hidden="true">
            {SAMPLE_WEEK.map((d) => (
              <div key={d.day} className="flex flex-1 flex-col items-center gap-2">
                <span className="text-xs text-white/50">{d.minutes}′</span>
                <div
                  className="w-full rounded-t-lg bg-gradient-to-t from-violet-600/70 to-indigo-500/70"
                  style={{ height: `${Math.round((d.minutes / MAX_MINUTES) * 100)}%` }}
                />
                <span className="text-xs text-white/40">{d.day}</span>
              </div>
            ))}
          </div>
        </section>

        <div className="mt-8 rounded-2xl border border-violet-400/20 bg-gradient-to-br from-violet-600/15 via-white/[0.03] to-indigo-600/15 px-6 py-8 text-center">
          <p className="mx-auto max-w-xl text-sm leading-6 text-white/65">
            Thống kê thật được tính tự động từ các buổi luyện của bạn — không cần ghi chép tay.
          </p>
          <button
            type="button"
            onClick={() => openAuthPrompt('stats')}
            className="mt-5 inline-flex min-h-[44px] items-center justify-center rounded-xl bg-gradient-to-r from-violet-600 to-indigo-600 px-6 py-3 text-sm font-semibold text-white shadow-lg shadow-violet-600/25 transition-all hover:from-violet-500 hover:to-indigo-500 focus:outline-none focus-visible:ring-2 focus-visible:ring-violet-300"
          >
            Xem thống kê của bạn
          </button>
        </div>
      </main>
    </div>
  );
}
