import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { Eye, Headphones, Link2, Trophy } from 'lucide-react';
import { primaryButtonClassName as sharedPrimaryButtonClassName } from '../components/ui/Button';
import HeroDemo from '../components/HeroDemo';

function FeatureCard({
  icon,
  title,
  description,
  cta,
  sample,
}: {
  icon: ReactNode;
  title: string;
  description: string;
  /** CTA theo mục (đợt TRẢI NGHIỆM KHÁCH): mỗi thẻ tính năng dẫn
   *  khách tới đúng trải nghiệm/xem trước của tính năng đó. */
  cta: { label: string; to: string };
  /** Hàng minh họa thao tác ở chân thẻ (Da-4 chặng 4, theo 7.3a:
   *  thẻ tính năng thêm một hàng minh họa thao tác) — chỉ là nhãn/
   *  mẫu giao diện thật của tính năng, không phải số liệu. */
  sample: ReactNode;
}) {
  return (
    <article className="flex h-full flex-col rounded-2xl border border-white/10 bg-[var(--surface-raised)] p-6">
      <div className="mb-5 flex h-12 w-12 items-center justify-center rounded-xl bg-[var(--accent-soft)] text-[var(--accent)]">
        {icon}
      </div>
      <h3 className="text-lg font-semibold text-white">{title}</h3>
      <p className="mt-2 flex-1 text-sm leading-6 text-white/60">{description}</p>
      <div className="mt-5 border-t border-white/5 pt-4 font-mono text-xs text-white/45" aria-hidden="true">
        {sample}
      </div>
      {/* ĐỢT 2 — RÀ SOÁT UI/UX (P4): hover liên kết nhấn dùng token --accent-bright thay hex tint sáng chép tay */}
      <Link
        to={cta.to}
        className="mt-4 inline-flex min-h-[44px] items-center text-sm font-semibold text-[var(--accent)] transition-colors hover:text-[var(--accent-bright)] focus:outline-hidden focus-visible:ring-2 focus-visible:ring-[var(--ring)] rounded-lg"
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
    <article className="px-1 py-2 md:px-6 md:first:pl-1 md:last:pr-1">
      <div className="mb-5 flex h-11 w-11 items-center justify-center rounded-full bg-[var(--accent)] text-sm font-bold text-[var(--on-accent)] shadow-lg shadow-black/20">
        {number}
      </div>
      <h3 className="text-base font-semibold text-white">{title}</h3>
      <p className="mt-2 text-sm leading-6 text-white/60">{description}</p>
    </article>
  );
}

/* BẢN SẮC C (Da-2, mục 4.6): bề mặt nút chính (nền --accent + mép
   --accent-lip) lấy từ NGUỒN DUY NHẤT ở components/ui/Button; hằng
   số này chỉ còn giữ phần bố cục/kích thước riêng của trang chủ
   khách, không còn định nghĩa màu/mép riêng. */
const primaryButtonClassName =
  `inline-flex min-h-[44px] items-center justify-center rounded-xl px-6 py-3 text-sm font-semibold focus:outline-hidden focus-visible:ring-2 focus-visible:ring-[var(--ring)] focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--bg)] ${sharedPrimaryButtonClassName}`;

export default function GuestHomePage() {
  return (
    <div className="relative min-h-screen overflow-hidden bg-[var(--bg)] text-white">
      <div className="pointer-events-none absolute inset-0" aria-hidden="true">
        <div className="absolute -top-24 left-1/4 h-96 w-96 rounded-full bg-[color-mix(in_srgb,var(--accent)_7%,transparent)] blur-[128px]" />
        <div className="absolute bottom-0 right-1/4 h-96 w-96 rounded-full bg-white/[0.04] blur-[128px]" />
      </div>

      {/* Khung: max-w-6xl (72rem) → token --container-wide (80rem
          sau đợt APP-LAYOUT 2026-10-26) để trang giới thiệu thẳng
          hàng với thang khung chung của app. */}
      <main className="relative z-10 mx-auto w-full max-w-[var(--container-wide)] px-4 py-10 sm:px-6 sm:py-14 lg:px-8 lg:py-16">
        {/* Da-4 chặng 4 (7.3a, hiệu đính H2): hero HAI CỘT ở ≥lg
            trên lưới 12 cột — cột thị giác TRÁI span 7, cột chữ
            PHẢI span 5. Mobile xếp chồng: chữ trước, panel sau
            (DOM để chữ trước, thứ tự cột ở lg bằng order-*). Cụm
            hero + dải số liệu nằm trong wrapper cao tối thiểu ~một
            viewport đầu để dải số liệu neo ở đáy khung hình đầu
            tiên thay vì trôi giữa khoảng chết.
            BỔ SUNG YÊU CẦU USER 2026-10-27 20:04: ô thị giác dùng
            HeroDemo ĐỘNG dựng bằng giao diện thật (vòng lặp ~13s:
            dán link → lấy thông tin → gõ câu → lướt Nối Từ/từ
            điển/thống kê) thay cho PracticeMockup tĩnh; mockup chỉ
            còn là khung tĩnh của HeroDemo khi giảm chuyển động. */}
        <div className="flex flex-col justify-center lg:min-h-[calc(100vh-13rem)]">
          <section className="grid items-center gap-8 lg:grid-cols-12" aria-labelledby="guest-home-title">
            <div className="text-center lg:order-2 lg:col-span-5 lg:text-left">
              <div className="flex items-center justify-center gap-3 lg:justify-start">
                <span className="font-display text-2xl font-bold text-[var(--text)] sm:text-3xl">
                  Articles Practice<span className="caret-mark" aria-hidden="true" />
                </span>
              </div>

              <h1
                id="guest-home-title"
                className="font-display mt-9 text-4xl font-extrabold leading-[1.12] tracking-tight text-[var(--text)] sm:text-5xl lg:mt-6 lg:text-6xl"
              >
                Luyện gõ tiếng Anh từ video &amp; audio của riêng bạn<span className="caret-mark" aria-hidden="true" />
              </h1>
              <p className="mx-auto mt-5 max-w-2xl text-base leading-8 text-white/65 sm:text-lg lg:mx-0">
                Biến nội dung bạn yêu thích thành bài học tương tác: nghe từng câu, gõ lại,
                tra từ ngay trong bài và để tiến độ luôn đi cùng tài khoản của bạn.
              </p>

              {/* Đợt TRẢI NGHIỆM KHÁCH: thân trang không còn nút Đăng
                  ký/Đăng nhập (đã có ở GuestTopBar) — CTA duy nhất là
                  bắt đầu tạo bài free ngay. */}
              <div className="mt-8 flex flex-col items-stretch justify-center gap-3 sm:flex-row sm:items-center lg:justify-start">
                <Link to="/create" className={primaryButtonClassName}>
                  Bắt đầu ngay
                </Link>
              </div>

              {/* Điểm chứng thực thật (7.3a): chỉ số lấy từ Specs
                  hiện hành của chính hệ thống, đối chiếu
                  research_notes/articlespractice-specs (2026-10-27). */}
              <p className="mt-6 text-sm leading-6 text-white/50">
                Từ điển Anh–Việt tích hợp sẵn{' '}
                <strong className="font-semibold text-white/80">91.648 từ</strong> kèm
                cấp độ CEFR — tra ngay trong lúc luyện, không cần rời bài.
              </p>
            </div>

            <div className="lg:order-1 lg:col-span-7">
              <HeroDemo />
            </div>
          </section>

          {/* Dải số liệu thật ghim đáy viewport đầu (7.3a): cùng
              chỉ số Specs như điểm chứng thực ở cột chữ — không số
              mới, không số marketing bịa. */}
          <dl
            className="mt-[var(--space-section)] grid grid-cols-2 gap-4 border-y border-white/5 py-6 text-center lg:grid-cols-4"
            aria-label="Số liệu về Articles Practice"
          >
            <div className="flex flex-col">
              <dt className="order-2 mt-1 text-xs leading-relaxed text-white/50">Từ trong từ điển Anh–Việt</dt>
              <dd className="order-1 font-display text-3xl font-bold text-white">91.648</dd>
            </div>
            <div className="flex flex-col">
              <dt className="order-2 mt-1 text-xs leading-relaxed text-white/50">Định nghĩa kèm nghĩa tiếng Việt</dt>
              <dd className="order-1 font-display text-3xl font-bold text-white">174.615</dd>
            </div>
            <div className="flex flex-col">
              <dt className="order-2 mt-1 text-xs leading-relaxed text-white/50">Dạng từ được dẫn về từ gốc</dt>
              <dd className="order-1 font-display text-3xl font-bold text-white">105.529</dd>
            </div>
            <div className="flex flex-col">
              <dt className="order-2 mt-1 text-xs leading-relaxed text-white/50">Bài miễn phí cho khách — không cần tài khoản</dt>
              <dd className="order-1 font-display text-3xl font-bold text-white">1</dd>
            </div>
          </dl>
        </div>

        <section className="mt-[var(--space-section)]" aria-labelledby="guest-features-title">
          <div className="mx-auto max-w-2xl text-center">
            <h2 id="guest-features-title" className="font-display text-2xl font-bold text-white sm:text-3xl">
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
              sample={<><Eye size={14} aria-hidden="true" className="inline-block align-[-2px]" /> Gõ theo&nbsp;&nbsp;·&nbsp;&nbsp;<Headphones size={14} aria-hidden="true" className="inline-block align-[-2px]" /> Nghe chép</>}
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
              sample={<>resilient · /rɪˈzɪl.jənt/ · C1</>}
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
              sample={<><Link2 size={14} aria-hidden="true" className="inline-block align-[-2px]" /> Nối từ theo thời gian thực · <Trophy size={14} aria-hidden="true" className="inline-block align-[-2px]" /> Bảng xếp hạng RP</>}
            />
          </div>
        </section>

        <section className="mt-[var(--space-section)]" aria-labelledby="guest-how-title">
          <div className="mx-auto max-w-2xl text-center">
            <h2 id="guest-how-title" className="font-display text-2xl font-bold text-white sm:text-3xl">
              Cách hoạt động
            </h2>
            <p className="mt-3 text-sm leading-6 text-white/55 sm:text-base">
              Chỉ ba bước để biến một đoạn video hoặc audio thành buổi luyện tập của riêng bạn.
            </p>
          </div>

          {/* Nhịp dải (7.3a): dải "cách hoạt động" là DẢI NGANG
              không khung thẻ — ba cột ngăn bằng đường chia mờ, khác
              kiểu lưới thẻ tính năng ở trên. */}
          <div className="mt-8 grid gap-4 md:grid-cols-3 md:gap-0 md:divide-x md:divide-white/5">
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

        <section className="mt-[var(--space-section)]" aria-labelledby="guest-sample-title">
          <div className="mx-auto max-w-2xl text-center">
            <h2 id="guest-sample-title" className="font-display text-2xl font-bold text-white sm:text-3xl">
              Minh hoạ một buổi luyện tập
            </h2>
            <p className="mt-3 text-sm leading-6 text-white/55 sm:text-base">
              Câu luyện hiện ra như một đoạn đọc — có bản dịch ngay bên dưới và tra từ ngay trong bài.
            </p>
          </div>

          {/* Da-4 chặng 4 (7.3a): bề mặt thị giác đã lên hero
              (HeroDemo động — bổ sung yêu cầu user 20:04) —
              section này giữ vai trò trưng bày BỀ MẶT ĐỌC: đoạn văn
              serif (Lora) có caret ở đầu đoạn như đang được gõ
              (4.4.5) trong khối rộng span 8 + cột chú thích span 4
              nói đúng các điểm người học nhìn thấy trong buổi thật. */}
          <div className="mt-8 grid items-start gap-4 lg:grid-cols-12">
            <figure className="rounded-2xl border border-white/10 bg-[var(--surface-raised)] p-6 sm:p-8 lg:col-span-8">
              <p className="font-serif text-xl leading-relaxed text-white/90 sm:text-2xl">
                <span className="caret-mark" aria-hidden="true" />
                Welcome back to the show. Learning English every day helps you speak with confidence.
              </p>
              <figcaption className="mt-5 border-t border-white/5 pt-4 text-sm leading-6 text-[color-mix(in_srgb,var(--accent)_55%,transparent)]">
                Chào mừng bạn quay lại chương trình. Học tiếng Anh mỗi ngày giúp bạn nói chuyện tự tin hơn.
              </figcaption>
            </figure>

            <div className="space-y-4 lg:col-span-4">
              <div className="rounded-2xl border border-white/10 bg-white/[0.03] p-5">
                <h3 className="text-sm font-semibold text-white">Tiến độ luôn ở trước mắt</h3>
                <p className="mt-1.5 text-sm leading-6 text-white/55">
                  Thanh tiến độ buổi học và vị trí câu hiện ngay phía trên vùng luyện khi bạn gõ.
                </p>
              </div>
              <div className="rounded-2xl border border-white/10 bg-white/[0.03] p-5">
                <h3 className="text-sm font-semibold text-white">Dịch ngay dưới câu</h3>
                <p className="mt-1.5 text-sm leading-6 text-white/55">
                  Mỗi câu có bản dịch tiếng Việt đi kèm — bật hoặc tắt ngay trên thanh công cụ của buổi học.
                </p>
              </div>
              <div className="rounded-2xl border border-white/10 bg-white/[0.03] p-5">
                <h3 className="text-sm font-semibold text-white">Tra từ không rời bài</h3>
                <p className="mt-1.5 text-sm leading-6 text-white/55">
                  Bấm vào một từ trong câu để xem nghĩa, phát âm và cấp CEFR ngay tại chỗ, rồi lưu vào sổ từ nếu muốn.
                </p>
              </div>
            </div>
          </div>

          <div className="mt-8 flex flex-col items-stretch justify-center gap-3 sm:flex-row sm:items-center">
            <Link to="/create" className={primaryButtonClassName}>
              Tạo bài miễn phí của bạn
            </Link>
          </div>

          <p className="mx-auto mt-6 max-w-3xl rounded-2xl border border-white/10 bg-white/[0.03] px-5 py-4 text-center text-sm leading-6 text-[var(--text-muted)]">
            Khách được tạo 1 bài miễn phí: bài và tiến độ lưu trên hệ thống (không chỉ trên trình duyệt này) và sẽ tự nhận về tài khoản của bạn khi đăng ký hoặc đăng nhập — không phải học lại từ đầu.
          </p>
        </section>

        <section
          className="mt-[var(--space-section)] rounded-3xl border border-white/10 bg-[var(--surface-raised)] px-6 py-10 text-center sm:px-10"
          aria-labelledby="guest-final-cta-title"
        >
          <h2 id="guest-final-cta-title" className="mx-auto max-w-2xl font-display text-2xl font-bold text-white sm:text-3xl">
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
