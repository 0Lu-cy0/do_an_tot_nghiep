import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';

function FeatureCard({
  icon,
  title,
  description,
}: {
  icon: ReactNode;
  title: string;
  description: string;
}) {
  return (
    <article className="rounded-2xl border border-white/10 bg-[#1a1a2e] p-6">
      <div className="mb-5 flex h-12 w-12 items-center justify-center rounded-xl bg-violet-600/15 text-violet-300">
        {icon}
      </div>
      <h3 className="text-lg font-semibold text-white">{title}</h3>
      <p className="mt-2 text-sm leading-6 text-white/60">{description}</p>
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

const primaryButtonClassName =
  'inline-flex min-h-[44px] items-center justify-center rounded-xl bg-gradient-to-r from-violet-600 to-indigo-600 px-6 py-3 text-sm font-semibold text-white shadow-lg shadow-violet-600/25 transition-all hover:from-violet-500 hover:to-indigo-500 focus:outline-none focus-visible:ring-2 focus-visible:ring-violet-300 focus-visible:ring-offset-2 focus-visible:ring-offset-[#0a0a1a]';

const secondaryButtonClassName =
  'inline-flex min-h-[44px] items-center justify-center rounded-xl border border-white/15 bg-white/[0.03] px-6 py-3 text-sm font-semibold text-white transition-colors hover:bg-white/[0.08] focus:outline-none focus-visible:ring-2 focus-visible:ring-violet-300 focus-visible:ring-offset-2 focus-visible:ring-offset-[#0a0a1a]';

export default function GuestHomePage() {
  return (
    <div className="relative min-h-screen overflow-hidden bg-[#0a0a1a] text-white">
      <div className="pointer-events-none absolute inset-0" aria-hidden="true">
        <div className="absolute -top-24 left-1/4 h-96 w-96 rounded-full bg-violet-600/10 blur-[128px]" />
        <div className="absolute bottom-0 right-1/4 h-96 w-96 rounded-full bg-indigo-600/10 blur-[128px]" />
      </div>

      <main className="relative z-10 mx-auto w-full max-w-6xl px-4 py-10 sm:px-6 sm:py-14 lg:px-8 lg:py-16">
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

          <div className="mt-8 flex flex-col items-stretch justify-center gap-3 sm:flex-row sm:items-center">
            <Link to="/register" className={primaryButtonClassName}>
              Đăng ký miễn phí
            </Link>
            <Link to="/login" className={secondaryButtonClassName}>
              Đăng nhập
            </Link>
          </div>
        </section>

        <section className="mt-16 sm:mt-20" aria-labelledby="guest-features-title">
          <div className="mx-auto max-w-2xl text-center">
            <h2 id="guest-features-title" className="text-2xl font-bold text-white sm:text-3xl">
              Học từ nội dung thật, tiến bộ qua từng câu
            </h2>
            <p className="mt-3 text-sm leading-6 text-white/55 sm:text-base">
              Ba trải nghiệm cốt lõi được kết nối trong cùng một tài khoản học tập.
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
            />
            <FeatureCard
              icon={
                <svg className="h-6 w-6" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.8} aria-hidden="true">
                  <path strokeLinecap="round" strokeLinejoin="round" d="M12 6.253v12m0-12C10.79 5.477 8.977 4.75 6.75 4.75c-1.02 0-2.015.16-2.75.454v12.092c.735-.294 1.73-.454 2.75-.454 2.227 0 4.04.727 5.25 1.503m0-12c1.21-.776 3.023-1.503 5.25-1.503 1.02 0 2.015.16 2.75.454v12.092c-.735-.294-1.73-.454-2.75-.454-2.227 0-4.04.727-5.25 1.503" />
                </svg>
              }
              title="Từ điển Anh–Việt kèm CEFR"
              description="Tra nghĩa, cách dùng và cấp độ CEFR của từ ngay trong bài để hiểu sâu hơn mà không làm gián đoạn buổi học."
            />
            <FeatureCard
              icon={
                <svg className="h-6 w-6" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.8} aria-hidden="true">
                  <path strokeLinecap="round" strokeLinejoin="round" d="M13.828 10.172a4 4 0 00-5.656 0l-4 4a4 4 0 105.656 5.656l1.102-1.101m-.758-4.899a4 4 0 005.656 0l4-4a4 4 0 00-5.656-5.656l-1.1 1.1M8 21h12a2 2 0 002-2v-2H10v2a2 2 0 01-2 2zM2 13h10" />
                </svg>
              }
              title="Game Nối Từ trực tuyến"
              description="Thi đấu nối từ theo thời gian thực, tích lũy RP sau mỗi trận và theo dõi vị trí của bạn trên bảng xếp hạng."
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
              title="Tạo tài khoản"
              description="Đăng ký bằng email để bài học, tiến độ và hồ sơ game luôn thuộc về bạn."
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

          <div className="mt-8 text-center">
            <Link to="/register" className={primaryButtonClassName}>
              Bắt đầu học miễn phí
            </Link>
          </div>
        </section>

        <section className="mx-auto mt-16 max-w-3xl sm:mt-20" aria-labelledby="guest-sample-title">
          <div className="text-center">
            <h2 id="guest-sample-title" className="text-2xl font-bold text-white sm:text-3xl">
              Minh hoạ một buổi luyện tập
            </h2>
            <p className="mt-3 text-sm leading-6 text-white/55 sm:text-base">
              Xem trước giao diện một bài luyện — tạo tài khoản để làm bài thật từ nội dung của riêng bạn.
            </p>
          </div>

          <div className="relative mt-8 overflow-hidden rounded-2xl border border-white/10 bg-[#1a1a2e] shadow-2xl shadow-black/25">
            <div className="p-5 opacity-75 blur-[2px] sm:p-7" aria-hidden="true">
              <div className="flex items-start justify-between gap-4">
                <div>
                  <p className="text-xs font-semibold uppercase tracking-[0.18em] text-violet-300">
                    Minh hoạ
                  </p>
                  <h3 className="mt-2 text-xl font-semibold text-white">
                    Học tiếng Anh mỗi ngày
                  </h3>
                </div>
                <span className="rounded-full border border-emerald-400/20 bg-emerald-400/10 px-3 py-1 text-xs font-medium text-emerald-300">
                  Sẵn sàng
                </span>
              </div>

              <div className="mt-6 grid grid-cols-2 gap-3 text-sm text-white/60">
                <div className="rounded-xl bg-black/20 px-4 py-3">
                  <span className="block text-xs text-white/40">Số câu</span>
                  <strong className="mt-1 block text-base text-white">8 câu</strong>
                </div>
                <div className="rounded-xl bg-black/20 px-4 py-3">
                  <span className="block text-xs text-white/40">Thời lượng</span>
                  <strong className="mt-1 block text-base text-white">48 giây</strong>
                </div>
              </div>

              <div className="mt-5 space-y-3 rounded-xl bg-black/20 p-4" aria-hidden="true">
                <div className="h-3 w-11/12 rounded-full bg-white/15" />
                <div className="h-3 w-8/12 rounded-full bg-white/15" />
                <div className="h-3 w-10/12 rounded-full bg-white/15" />
              </div>

              <div className="mt-6 flex h-11 items-center justify-center rounded-xl bg-gradient-to-r from-violet-600 to-indigo-600 text-sm font-semibold text-white">
                Luyện tập
              </div>
            </div>

            <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-[#0a0a1a]/35 p-4 sm:flex-row">
              <Link to="/register" className={primaryButtonClassName}>
                Đăng ký miễn phí
              </Link>
              <Link to="/login" className={secondaryButtonClassName}>
                Đăng nhập
              </Link>
            </div>
          </div>

          <p className="mt-6 rounded-2xl border border-indigo-400/20 bg-indigo-500/10 px-5 py-4 text-center text-sm leading-6 text-indigo-100/80">
            Đã từng học tại đây ở chế độ khách? Tiến độ khách trước đây chỉ lưu trên trình duyệt này và không chuyển sang tài khoản được — khi đăng nhập, bạn sẽ bắt đầu lưu tiến độ mới theo tài khoản.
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
            Tạo tài khoản để lưu bài học, tiếp tục tiến độ ở mọi buổi học và tham gia Nối Từ cùng cộng đồng.
          </p>
          <div className="mt-7 flex flex-col items-stretch justify-center gap-3 sm:flex-row sm:items-center">
            <Link to="/register" className={primaryButtonClassName}>
              Đăng ký miễn phí
            </Link>
            <Link to="/login" className={secondaryButtonClassName}>
              Đăng nhập
            </Link>
          </div>
        </section>
      </main>
    </div>
  );
}
