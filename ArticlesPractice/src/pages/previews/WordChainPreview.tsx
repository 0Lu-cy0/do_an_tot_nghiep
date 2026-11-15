import AppHeader from '../../components/AppHeader';
import { primaryButtonClassName } from '../../components/ui/Button';
import { useAuthPrompt } from '../../components/authprompt/AuthPrompt';

/**
 * WordChainPreview — sảnh Nối Từ TĨNH cho khách (đợt TRẢI NGHIỆM
 * KHÁCH, 2026-10-26 — checkpoint quyết định 5).
 *
 * TUYỆT ĐỐI không import WordChainPage và không mở socket: đây chỉ
 * là khung mô phỏng sảnh với 3 thẻ chế độ tĩnh, ghi rõ bản xem
 * trước. Nút chơi → mở hộp thoại 'wordchain'.
 */

const MODES = [
  {
    title: 'Đấu hạng',
    description: 'Nối từ theo cấp CEFR với người chơi thật, ghi điểm RP và leo bảng xếp hạng.',
    badge: 'RP',
  },
  {
    title: 'Phòng riêng',
    description: 'Tạo phòng bằng mã, mời bạn bè vào nối từ theo luật và cấp độ của phòng.',
    badge: 'Mã phòng',
  },
  {
    title: 'Luyện tập',
    description: 'Chơi với bot để làm quen luật nối từ và luyện vốn từ theo chủ đề.',
    badge: 'Bot',
  },
];

const SAMPLE_LEADERBOARD = [
  { rank: 1, name: 'Người chơi mẫu A', rp: 1240 },
  { rank: 2, name: 'Người chơi mẫu B', rp: 1135 },
  { rank: 3, name: 'Người chơi mẫu C', rp: 980 },
];

export default function WordChainPreview() {
  const { openAuthPrompt } = useAuthPrompt();

  return (
    <div className="min-h-screen bg-[var(--bg)] text-white">
      <AppHeader title="Nối Từ" showBackButton />
      <main className="relative z-10 mx-auto max-w-[var(--container-content)] px-4 py-8 sm:px-6">
        <div className="mb-6 flex flex-wrap items-center gap-3">
          {/* ĐỢT 2 — RÀ SOÁT UI/UX (P3): tiêu đề trang xem trước dùng font-display như trang thật, thay Inter thuần */}
          <h1 className="font-display text-2xl font-bold">Sảnh Nối Từ</h1>
          <span className="rounded-full border border-amber-400/30 bg-amber-500/10 px-3 py-1 text-xs font-semibold text-amber-200">
            Bản xem trước · Dữ liệu mẫu
          </span>
        </div>
        <p className="mb-6 max-w-2xl text-sm leading-6 text-white/55">
          Nối từ tiếng Anh theo thời gian thực: nghe chữ cuối của từ trước, nối tiếp bằng
          một từ bắt đầu bằng chữ đó. Sảnh dưới đây là mô phỏng tĩnh để xem trước.
        </p>

        <div className="grid gap-4 md:grid-cols-3">
          {MODES.map((mode) => (
            <article
              key={mode.title}
              className="flex flex-col rounded-2xl border border-white/10 bg-[var(--surface-raised)] p-6"
            >
              <span className="mb-4 inline-flex w-fit rounded-full bg-[var(--accent-soft)] px-2.5 py-1 text-xs font-bold text-[var(--accent)]">
                {mode.badge}
              </span>
              <h2 className="text-lg font-semibold text-white">{mode.title}</h2>
              <p className="mt-2 flex-1 text-sm leading-6 text-white/55">{mode.description}</p>
              <button
                type="button"
                onClick={() => openAuthPrompt('wordchain')}
                className={`mt-5 inline-flex min-h-[44px] items-center justify-center rounded-xl px-5 py-2.5 text-sm font-semibold focus:outline-hidden focus-visible:ring-2 focus-visible:ring-[var(--ring)] ${primaryButtonClassName}`}
              >
                Chơi Nối Từ
              </button>
            </article>
          ))}
        </div>

        <section
          aria-label="Bảng xếp hạng mẫu"
          className="mt-6 rounded-2xl border border-white/10 bg-white/[0.03] p-5"
        >
          <h2 className="text-sm font-semibold text-white">Bảng xếp hạng (mẫu)</h2>
          <ul className="mt-3 divide-y divide-white/5">
            {SAMPLE_LEADERBOARD.map((row) => (
              <li key={row.rank} className="flex items-center gap-3 py-2.5 text-sm">
                <span className="w-8 font-bold text-[var(--accent)]">#{row.rank}</span>
                <span className="flex-1 text-white/75">{row.name}</span>
                <span className="font-semibold text-white">{row.rp} RP</span>
              </li>
            ))}
          </ul>
        </section>
      </main>
    </div>
  );
}
