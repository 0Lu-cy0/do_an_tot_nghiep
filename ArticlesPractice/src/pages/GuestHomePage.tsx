import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { primaryButtonClassName as sharedPrimaryButtonClassName } from '../components/ui/Button';

function FeatureCard({
  icon,
  title,
  description,
  cta,
}: {
  icon: ReactNode;
  title: string;
  description: string;
  /** CTA theo mục (đợt TRẢI NGHIỆM KHÁCH): mỗi thẻ tính năng dẫn
   *  khách tới đúng trải nghiệm/xem trước của tính năng đó. */
  cta: { label: string; to: string };
}) {
  return (
    <article className="flex flex-col rounded-2xl border border-white/10 bg-[#1a1a2e] p-6">
      <div className="mb-5 flex h-12 w-12 items-center justify-center rounded-xl bg-violet-600/15 text-violet-300">
        {icon}
      </div>
      <h3 className="text-lg font-semibold text-white">{title}</h3>
      <p className="mt-2 flex-1 text-sm leading-6 text-white/60">{description}</p>
      <Link
        to={cta.to}
        className="mt-5 inline-flex min-h-[44px] items-center text-sm font-semibold text-violet-300 transition-colors hover:text-violet-200 focus:outline-none focus-visible:ring-2 focus-visible:ring-violet-300 rounded-lg"
      >
        {cta.label} →
      </Link>
    </article>
  );
}

function StepCard({
  number,
  title,
  description,
}: {
  number: string;
  title: string;
  description: string;
}) {
  return (
    <article className="rounded-2xl border border-white/10 bg-white/[0.03] p-6">
      <div className="mb-5 flex h-11 w-11 items-center justify-center rounded-full bg-gradient-to-br from-violet-600 to-indigo-600 text-sm font-bold text-white shadow-lg shadow-violet-600/20">
        {number}
      </div>
      <h3 className="text-base font-semibold text-white">{title}</h3>
      <p className="mt-2 text-sm leading-6 text-white/60">{description}</p>
    </article>
  );
}

/**
 * PracticeMockup — Khung mô phỏng màn hình luyện gõ THẬT của app
 * (P2-12), dựng bằng markup/CSS theo đúng giao diện luyện tập hiện
 * hành thay cho thẻ giả mờ (blur) trước đây — thẻ cũ vừa trông như
 * lỗi hiển thị vừa không cho khách thấy sản phẩm thật. Mô phỏng giữ
 * đúng các thành phần người dùng gặp trong buổi học: thanh "Tiến độ
 * buổi học" + "Câu X/Y" (Đợt 3), hàng phát audio có nút "Nghe lại
 * câu", câu đang gõ với ký tự đúng màu emerald / sai màu đỏ / con trỏ
 * nhấp nháy như TypingWord thật, và dòng bản dịch dưới câu.
 * Toàn bộ khung là hình minh hoạ tĩnh (role="img") — không tương tác.
 */
function PracticeMockup() {
  return (
    <div
      className="overflow-hidden rounded-2xl border border-white/10 bg-[#12122a] text-left shadow-2xl shadow-black/25"
      role="img"
      aria-label="Minh hoạ màn hình luyện gõ của Articles Practice: thanh tiến độ buổi học ở câu 3 trên 8, hàng phát audio với nút nghe lại câu, một câu tiếng Anh đang được gõ dở với ký tự đúng màu xanh và một ký tự sai màu đỏ, kèm bản dịch tiếng Việt bên dưới."
    >
      {/* Đầu khung: tiêu đề bài + chuyển chế độ như toolbar trang luyện */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/10 px-5 py-4">
        <p className="text-sm font-semibold text-white">Podcast: Học tiếng Anh mỗi ngày</p>
        <div className="flex gap-2 text-xs font-medium" aria-hidden="true">
          <span className="rounded-lg border border-[color-mix(in_srgb,var(--accent)_35%,transparent)] bg-[var(--accent-soft)] px-2.5 py-1.5 text-[var(--accent)]">
            👁 Gõ theo
          </span>
          <span className="rounded-lg border border-white/10 bg-white/5 px-2.5 py-1.5 text-white/55">
            🎧 Nghe chép
          </span>
        </div>
      </div>

      {/* Tiến độ buổi học */}
      <div className="px-5 pt-4" aria-hidden="true">
        <div className="flex items-center justify-between text-xs text-white/55">
          <span>Tiến độ buổi học</span>
          <span>
            Câu 3/8 · <span className="text-white/80">25%</span>
          </span>
        </div>
        <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-white/10">
          <div className="h-full w-1/4 rounded-full bg-[var(--accent)]" />
        </div>
      </div>

      {/* Hàng phát audio */}
      <div className="flex items-center gap-3 px-5 py-4" aria-hidden="true">
        <span className="flex h-11 w-11 flex-shrink-0 items-center justify-center rounded-full bg-white/5 text-white">
          <svg className="ml-0.5 h-4 w-4 text-gray-300" fill="currentColor" viewBox="0 0 20 20">
            <path d="M4 4l12 6-12 6V4z" />
          </svg>
        </span>
        <div className="min-w-0 flex-1">
          <div className="relative h-2 rounded-full bg-white/10">
            <div className="absolute inset-y-0 left-0 w-[31%] rounded-full bg-[var(--accent)]" />
            <div className="absolute left-[31%] top-1/2 h-3.5 w-3.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-white shadow" />
          </div>
          <div className="mt-1.5 flex justify-between text-[11px] text-white/45">
            <span>0:42</span>
            <span>2:15</span>
          </div>
        </div>
        <span className="flex min-h-[44px] flex-shrink-0 items-center gap-1.5 rounded-lg border border-white/10 bg-white/5 px-2.5 py-2 text-xs font-semibold text-gray-300">
          <svg className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
            <path strokeLinecap="round" strokeLinejoin="round" d="M3.51 15a9 9 0 1 0 2.13-9.36L1 10" />
            <path strokeLinecap="round" strokeLinejoin="round" d="M1 4v6h6" />
          </svg>
          Nghe lại câu
        </span>
        <span className="flex-shrink-0 rounded-lg border border-white/10 bg-white/5 px-2.5 py-2 text-xs font-semibold text-gray-300">
          1x
        </span>
      </div>

      {/* Vùng gõ: câu đã xong (mờ) + câu hiện tại đang gõ dở */}
      <div className="px-5 pb-5" aria-hidden="true">
        <p
          className="text-base leading-[2.2] text-white/35 sm:text-lg"
          style={{ fontFamily: "'Georgia', 'Times New Roman', serif" }}
        >
          Welcome back to the show.
        </p>

        <div className="mt-3 flex items-center gap-2">
          <span className="rounded border border-[color-mix(in_srgb,var(--accent)_35%,transparent)] bg-[var(--accent-soft)] px-1.5 py-0.5 font-mono text-[10px] font-bold text-[var(--accent)]">
            3/8
          </span>
        </div>
        <p
          className="mt-1 text-base leading-[2.2] tracking-wide text-white/90 sm:text-lg"
          style={{ fontFamily: "'Georgia', 'Times New Roman', serif" }}
        >
          <span className="text-emerald-400">Learning</span>{' '}
          <span className="text-emerald-400">English</span>{' '}
          <span>
            <span className="text-emerald-400">ev</span>
            <span className="rounded-sm bg-red-400/10 text-red-400">e</span>
            <span className="text-white/40">ry</span>
          </span>{' '}
          <span className="relative inline-block">
            <span className="text-emerald-400">d</span>
            <span className="animate-blink relative top-[0.12em] mx-[1px] inline-block h-[1.1em] w-[2px] bg-[var(--caret)] align-text-bottom" />
            <span className="text-white/40">ay</span>
            <span className="absolute -bottom-0.5 left-0 h-[2px] w-full rounded-full bg-emerald-500/40" />
          </span>{' '}
          <span className="text-white/40">helps you speak with confidence.</span>
        </p>
        <p className="mt-1.5 text-[13px] leading-relaxed text-[color-mix(in_srgb,var(--accent)_55%,transparent)]">
          Học tiếng Anh mỗi ngày giúp bạn nói chuyện tự tin hơn.
        </p>
      </div>

      {/* Chân khung: chỉ số buổi học */}
      <div
        className="flex flex-wrap gap-2 border-t border-white/10 px-5 py-4 text-xs text-white/60"
        aria-hidden="true"
      >
        <span className="rounded-lg bg-white/5 px-3 py-1.5">
          Tốc độ gõ · <strong className="font-semibold text-white">42 WPM</strong>
        </span>
        <span className="rounded-lg bg-white/5 px-3 py-1.5">
          Độ chính xác · <strong className="font-semibold text-white">96%</strong>
        </span>
        <span className="rounded-lg bg-white/5 px-3 py-1.5">
          Thời gian · <strong className="font-semibold text-white">01:23</strong>
        </span>
      </div>
    </div>
  );
}

/* BẢN SẮC C (Da-2, mục 4.6): bề mặt nút chính (nền --accent + mép
   --accent-lip) lấy từ NGUỒN DUY NHẤT ở components/ui/Button; hằng
   số này chỉ còn giữ phần bố cục/kích thước riêng của trang chủ
   khách, không còn định nghĩa màu/mép riêng. */
const primaryButtonClassName =
  `inline-flex min-h-[44px] items-center justify-center rounded-xl px-6 py-3 text-sm font-semibold focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ring)] focus-visible:ring-offset-2 focus-visible:ring-offset-[#0a0a1a] ${sharedPrimaryButtonClassName}`;

export default function GuestHomePage() {
  return (
    <div className="relative min-h-screen overflow-hidden bg-[#0a0a1a] text-white">
      <div className="pointer-events-none absolute inset-0" aria-hidden="true">
        <div className="absolute -top-24 left-1/4 h-96 w-96 rounded-full bg-violet-600/10 blur-[128px]" />
        <div className="absolute bottom-0 right-1/4 h-96 w-96 rounded-full bg-indigo-600/10 blur-[128px]" />
      </div>

      {/* Khung: max-w-6xl (72rem) → token --container-wide (80rem
          sau đợt APP-LAYOUT 2026-10-26) để trang giới thiệu thẳng
          hàng với thang khung chung của app. */}
      <main className="relative z-10 mx-auto w-full max-w-[var(--container-wide)] px-4 py-10 sm:px-6 sm:py-14 lg:px-8 lg:py-16">
        <section className="mx-auto max-w-3xl text-center" aria-labelledby="guest-home-title">
          <div className="flex items-center justify-center gap-3">
            <span className="text-4xl sm:text-5xl" aria-hidden="true">
              🎧
            </span>
            <span className="bg-gradient-to-r from-violet-400 to-indigo-400 bg-clip-text text-2xl font-bold text-transparent sm:text-3xl">
              Articles Practice
            </span>
          </div>

          <h1
            id="guest-home-title"
            className="mt-9 text-4xl font-extrabold leading-[1.12] tracking-tight text-white sm:text-5xl lg:text-6xl"
          >
            Luyện gõ tiếng Anh từ video &amp; audio của riêng bạn
          </h1>
          <p className="mx-auto mt-5 max-w-2xl text-base leading-8 text-white/65 sm:text-lg">
            Biến nội dung bạn yêu thích thành bài học tương tác: nghe từng câu, gõ lại,
            tra từ ngay trong bài và để tiến độ luôn đi cùng tài khoản của bạn.
          </p>

          {/* Đợt TRẢI NGHIỆM KHÁCH: thân trang không còn nút Đăng
              ký/Đăng nhập (đã có ở GuestTopBar) — CTA duy nhất là
              bắt đầu tạo bài free ngay. */}
          <div className="mt-8 flex flex-col items-stretch justify-center gap-3 sm:flex-row sm:items-center">
            <Link to="/create" className={primaryButtonClassName}>
              Bắt đầu ngay
            </Link>
          </div>
        </section>

        <section className="mt-16 sm:mt-20" aria-labelledby="guest-features-title">
          <div className="mx-auto max-w-2xl text-center">
            <h2 id="guest-features-title" className="text-2xl font-bold text-white sm:text-3xl">
              Học từ nội dung thật, tiến bộ qua từng câu
            </h2>
            <p className="mt-3 text-sm leading-6 text-white/55 sm:text-base">
              Ba trải nghiệm cốt lõi được thiết kế để bổ trợ lẫn nhau trong mỗi buổi học.
            </p>
          </div>

          <div className="mt-8 grid gap-4 md:grid-cols-3">
            <FeatureCard
              icon={
                <svg className="h-6 w-6" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.8} aria-hidden="true">
                  <path strokeLinecap="round" strokeLinejoin="round" d="M9 19V6l11-2v13M9 19c0 1.105-1.343 2-3 2s-3-.895-3-2 1.343-2 3-2 3 .895 3 2zm11-2c0 1.105-1.343 2-3 2s-3-.895-3-2 1.343-2 3-2 3 .895 3 2z" />
                </svg>
              }
              title="Luyện gõ từ video & audio"
              description="Dán liên kết video từ YouTube, TikTok, Facebook… hoặc tải lên video/audio của bạn — nghe từng đoạn và gõ lại với phản hồi đúng, sai ngay trong lúc luyện."
              cta={{ label: 'Vào danh sách bài', to: '/articles' }}
            />
            <FeatureCard
              icon={
                <svg className="h-6 w-6" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.8} aria-hidden="true">
                  <path strokeLinecap="round" strokeLinejoin="round" d="M12 6.253v12m0-12C10.79 5.477 8.977 4.75 6.75 4.75c-1.02 0-2.015.16-2.75.454v12.092c.735-.294 1.73-.454 2.75-.454 2.227 0 4.04.727 5.25 1.503m0-12c1.21-.776 3.023-1.503 5.25-1.503 1.02 0 2.015.16 2.75.454v12.092c-.735-.294-1.73-.454-2.75-.454-2.227 0-4.04.727-5.25 1.503" />
                </svg>
              }
              title="Từ điển Anh–Việt kèm CEFR"
              description="Tra nghĩa, cách dùng và cấp độ CEFR của từ ngay trong bài để hiểu sâu hơn mà không làm gián đoạn buổi học."
              cta={{ label: 'Tra từ ngay', to: '/dictionary' }}
            />
            <FeatureCard
              icon={
                <svg className="h-6 w-6" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.8} aria-hidden="true">
                  <path strokeLinecap="round" strokeLinejoin="round" d="M13.828 10.172a4 4 0 00-5.656 0l-4 4a4 4 0 105.656 5.656l1.102-1.101m-.758-4.899a4 4 0 005.656 0l4-4a4 4 0 00-5.656-5.656l-1.1 1.1M8 21h12a2 2 0 002-2v-2H10v2a2 2 0 01-2 2zM2 13h10" />
                </svg>
              }
              title="Game Nối Từ trực tuyến"
              description="Thi đấu nối từ theo thời gian thực, tích lũy RP sau mỗi trận và theo dõi vị trí của bạn trên bảng xếp hạng."
              cta={{ label: 'Xem trước sảnh Nối Từ', to: '/word-chain' }}
            />
          </div>
        </section>

        <section className="mt-16 sm:mt-20" aria-labelledby="guest-how-title">
          <div className="mx-auto max-w-2xl text-center">
            <h2 id="guest-how-title" className="text-2xl font-bold text-white sm:text-3xl">
              Cách hoạt động
            </h2>
            <p className="mt-3 text-sm leading-6 text-white/55 sm:text-base">
              Chỉ ba bước để biến một đoạn video hoặc audio thành buổi luyện tập của riêng bạn.
            </p>
          </div>

          <div className="mt-8 grid gap-4 md:grid-cols-3">
            <StepCard
              number="01"
              title="Tạo bài học đầu tiên"
              description="Không cần tài khoản: tạo ngay một bài miễn phí từ video hoặc audio của bạn và bắt đầu luyện. Khi đăng ký hoặc đăng nhập sau, bài và tiến độ tự nhận về tài khoản."
            />
            <StepCard
              number="02"
              title="Thêm nội dung học"
              description="Dán liên kết video (YouTube, TikTok, Facebook…) hoặc tải tệp video/audio lên; bài luyện được tạo từ chính nội dung đó."
            />
            <StepCard
              number="03"
              title="Nghe, gõ và tiến bộ"
              description="Luyện từng câu, tra từ khi cần và quay lại đúng vị trí đang học ở lần tiếp theo."
            />
          </div>

        </section>

        <section className="mx-auto mt-16 max-w-3xl sm:mt-20" aria-labelledby="guest-sample-title">
          <div className="text-center">
            <h2 id="guest-sample-title" className="text-2xl font-bold text-white sm:text-3xl">
              Minh hoạ một buổi luyện tập
            </h2>
            <p className="mt-3 text-sm leading-6 text-white/55 sm:text-base">
              Xem trước giao diện một bài luyện — bạn được tạo ngay một bài thật miễn phí từ nội dung của riêng bạn.
            </p>
          </div>

          {/* P2-12: khung mô phỏng màn hình luyện gõ thật thay thẻ giả
              mờ trước đây. Đợt TRẢI NGHIỆM KHÁCH: nút dưới khung là
              CTA tạo bài free (bỏ cặp Đăng ký/Đăng nhập ở thân). */}
          <div className="mt-8">
            <PracticeMockup />
          </div>

          <div className="mt-8 flex flex-col items-stretch justify-center gap-3 sm:flex-row sm:items-center">
            <Link to="/create" className={primaryButtonClassName}>
              Tạo bài miễn phí của bạn
            </Link>
          </div>

          <p className="mt-6 rounded-2xl border border-indigo-400/20 bg-indigo-500/10 px-5 py-4 text-center text-sm leading-6 text-indigo-100/80">
            Khách được tạo 1 bài miễn phí: bài và tiến độ lưu trên hệ thống (không chỉ trên trình duyệt này) và sẽ tự nhận về tài khoản của bạn khi đăng ký hoặc đăng nhập — không phải học lại từ đầu.
          </p>
        </section>

        <section
          className="mt-16 rounded-3xl border border-violet-400/20 bg-gradient-to-br from-violet-600/20 via-[#1a1a2e] to-indigo-600/20 px-6 py-10 text-center sm:mt-20 sm:px-10"
          aria-labelledby="guest-final-cta-title"
        >
          <h2 id="guest-final-cta-title" className="mx-auto max-w-2xl text-2xl font-bold text-white sm:text-3xl">
            Sẵn sàng biến video yêu thích thành bài học?
          </h2>
          <p className="mx-auto mt-3 max-w-xl text-sm leading-6 text-white/65 sm:text-base">
            Bắt đầu bằng một bài miễn phí không cần tài khoản — khi sẵn sàng, đăng ký để tạo không giới hạn, học từ vựng theo lịch ôn và tham gia Nối Từ cùng cộng đồng.
          </p>
          <div className="mt-7 flex flex-col items-stretch justify-center gap-3 sm:flex-row sm:items-center">
            <Link to="/create" className={primaryButtonClassName}>
              Bắt đầu ngay
            </Link>
          </div>
        </section>
      </main>
    </div>
  );
}
