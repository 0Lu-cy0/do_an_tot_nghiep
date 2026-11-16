import { useEffect, useRef, useState } from 'react';

/**
 * HeroDemo — "video demo" dựng bằng chính giao diện của app ở hero
 * trang giới thiệu (YÊU CẦU USER 2026-10-27 20:04, chốt cách DEMO
 * ĐỘNG thay cho PracticeMockup tĩnh ở ô hero): vòng lặp ~14 giây,
 * không file video/ảnh ngoài, không gọi API — nội dung là mẫu tĩnh
 * ngắn theo đúng kịch bản user mô tả:
 *
 *  A. Tạo bài: link YouTube hiện dần vào ô URL → con trỏ chuột giả
 *     lướt tới nút "Lấy thông tin" → hiệu ứng bấm → thẻ thông tin
 *     video hiện lên → nút "Tạo bài luyện tập" nổi lên.
 *  B. Luyện gõ: một câu tiếng Anh được gõ chạy — ký tự đúng màu
 *     --state-correct, caret persimmon chạy theo, thanh tiến độ
 *     nhích theo số ký tự.
 *  C. Lướt tính năng (~1,2s mỗi cảnh): sảnh Nối Từ (chip chuỗi từ)
 *     → thẻ từ điển → mini thống kê.
 *  D. Đổi theme (THEME NEO 2026-11-16): con trỏ giả quay lại, bấm
 *     nút theme trên thanh trên cùng của một cửa sổ mẫu — cửa sổ
 *     lật từ theme Mặc định (nền tối) sang Neo-brutalism (nền kem,
 *     viền mực, bóng cứng) ngay trong khung, rồi vòng lặp lại.
 *
 * Kỷ luật chuyển động: khung cảnh chỉ đổi opacity/transform; con
 * trỏ giả di chuyển bằng transform trên phần tử phủ toàn khung
 * (tọa độ % của chính khung nên khớp mọi bề rộng). Máy trạng thái
 * là HÀM THUẦN của thời gian đã trôi (heroDemoStateAt) để kiểm
 * chứng bằng test đơn vị. Đồng hồ chỉ chạy khi khung đang trong
 * viewport (IntersectionObserver) và tab đang hiện
 * (visibilitychange) — ra khỏi hai điều kiện đó là đóng băng tại
 * chỗ. prefers-reduced-motion: không chạy demo, hiện khung tĩnh
 * cảnh luyện tập (PracticeMockup ở cuối file).
 */

export const HERO_DEMO_LOOP_MS = 14_200;

const DEMO_URL = 'youtube.com/watch?v=podcast-e12';
const DEMO_SENTENCE = 'Learning English every day.';

// Mốc thời gian trong một vòng lặp (ms) — xem heroDemoStateAt.
const T_URL_DONE = 1500; // gõ xong link
const T_CURSOR_DONE = 2100; // con trỏ tới nút
const T_PRESS_DONE = 2400; // nhả bấm
const T_CARD = 4300; // hết cảnh tạo bài (thẻ đã hiện từ T_PRESS_DONE)
const T_TYPE_START = 4600; // bắt đầu gõ câu (sau nhịp chuyển cảnh)
const T_TYPE_DONE = 7300; // gõ xong câu
const T_TYPING_END = 7900; // hết cảnh luyện (giữ khung câu đã gõ xong)
const T_CHAIN_END = 9100;
const T_DICT_END = 10_300;
const T_STATS_END = 11_500;
// Cảnh THEME (11_500 → hết vòng 14_200): con trỏ lướt tới nút theme
// (11_900–12_300), bấm (12_300–12_550), cửa sổ mẫu LẬT THEME tại
// T_THEME_FLIP, giữ khung neo tới cuối vòng rồi mờ về cảnh tạo bài.
const T_THEME_GLIDE_START = 11_900;
const T_THEME_PRESS_START = 12_300;
const T_THEME_FLIP = 12_400;
const T_THEME_PRESS_END = 12_550;
const T_THEME_CURSOR_GONE = 13_100;

export type HeroDemoPhase = 'create' | 'typing' | 'chain' | 'dict' | 'stats' | 'theme';

export interface HeroDemoState {
  phase: HeroDemoPhase;
  /** Số ký tự link đã hiện trong ô URL. */
  urlChars: number;
  /** Con trỏ giả: tọa độ % theo khung + tỉ lệ thu nhỏ khi bấm + độ mờ. */
  cursor: { x: number; y: number; scale: number; opacity: number };
  /** Đang ở nhịp bấm nút "Lấy thông tin". */
  pressing: boolean;
  /** Thẻ thông tin video đã hiện. */
  cardVisible: boolean;
  /** Nút "Tạo bài luyện tập" trong thẻ đã nổi lên. */
  createButtonVisible: boolean;
  /** Số ký tự câu mẫu đã gõ ở cảnh luyện. */
  typedChars: number;
  /** Cảnh theme: cửa sổ mẫu đã lật sang Neo-brutalism chưa. */
  themeFlipped: boolean;
}

function easeInOut(p: number): number {
  return p < 0.5 ? 2 * p * p : 1 - Math.pow(-2 * p + 2, 2) / 2;
}

function clamp01(v: number): number {
  return Math.min(1, Math.max(0, v));
}

/** Máy trạng thái thuần của demo theo thời gian trong vòng lặp. */
export function heroDemoStateAt(elapsedMs: number): HeroDemoState {
  const t = ((elapsedMs % HERO_DEMO_LOOP_MS) + HERO_DEMO_LOOP_MS) % HERO_DEMO_LOOP_MS;

  const urlChars =
    t >= T_URL_DONE ? DEMO_URL.length : Math.floor((t / T_URL_DONE) * DEMO_URL.length);

  // Con trỏ: đậu ở cuối phần link đang gõ → lướt tới nút → bấm → mờ dần.
  // Ở cảnh THEME nó quay lại: hiện ở giữa khung → lướt tới nút theme
  // trên thanh trên cùng của cửa sổ mẫu → bấm (nhịp bấm = mốc lật
  // theme) → mờ dần, giữ khung neo tới hết vòng.
  let cursor: HeroDemoState['cursor'];
  if (t < T_URL_DONE) {
    cursor = { x: 13 + (urlChars / DEMO_URL.length) * 45, y: 34, scale: 1, opacity: 1 };
  } else if (t < T_CURSOR_DONE) {
    const p = easeInOut((t - T_URL_DONE) / (T_CURSOR_DONE - T_URL_DONE));
    cursor = { x: 58 + (81 - 58) * p, y: 34 + (55 - 34) * p, scale: 1, opacity: 1 };
  } else if (t < T_PRESS_DONE) {
    cursor = { x: 81, y: 55, scale: 0.78, opacity: 1 };
  } else if (t < T_CARD) {
    cursor = { x: 81, y: 55, scale: 1, opacity: 1 - clamp01((t - T_PRESS_DONE) / 500) };
  } else if (t < T_THEME_GLIDE_START) {
    cursor = { x: 30, y: 58, scale: 1, opacity: 0 };
  } else if (t < T_THEME_PRESS_START) {
    const p = easeInOut((t - T_THEME_GLIDE_START) / (T_THEME_PRESS_START - T_THEME_GLIDE_START));
    cursor = {
      x: 30 + (76 - 30) * p,
      y: 58 + (10 - 58) * p,
      scale: 1,
      opacity: clamp01((t - T_THEME_GLIDE_START) / 150),
    };
  } else if (t < T_THEME_PRESS_END) {
    cursor = { x: 76, y: 10, scale: 0.78, opacity: 1 };
  } else if (t < T_THEME_CURSOR_GONE) {
    cursor = { x: 76, y: 10, scale: 1, opacity: 1 - clamp01((t - T_THEME_PRESS_END) / (T_THEME_CURSOR_GONE - T_THEME_PRESS_END)) };
  } else {
    cursor = { x: 76, y: 10, scale: 1, opacity: 0 };
  }

  const typedChars =
    t < T_TYPE_START
      ? 0
      : t >= T_TYPE_DONE
        ? DEMO_SENTENCE.length
        : Math.floor(((t - T_TYPE_START) / (T_TYPE_DONE - T_TYPE_START)) * DEMO_SENTENCE.length);

  const phase: HeroDemoPhase =
    t < T_CARD
      ? 'create'
      : t < T_TYPING_END
        ? 'typing'
        : t < T_CHAIN_END
          ? 'chain'
          : t < T_DICT_END
            ? 'dict'
            : t < T_STATS_END
              ? 'stats'
              : 'theme';

  return {
    phase,
    urlChars,
    cursor,
    pressing: t >= T_CURSOR_DONE && t < T_PRESS_DONE,
    cardVisible: t >= T_PRESS_DONE,
    createButtonVisible: t >= T_PRESS_DONE + 450,
    typedChars,
    themeFlipped: t >= T_THEME_FLIP,
  };
}

/** Chế độ hiển thị theo lựa chọn giảm chuyển động của hệ thống. */
export function heroDemoMode(reducedMotion: boolean): 'static' | 'animated' {
  return reducedMotion ? 'static' : 'animated';
}

function usePrefersReducedMotion(): boolean {
  const [reduced, setReduced] = useState<boolean>(
    () =>
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches,
  );
  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    const onChange = (e: MediaQueryListEvent) => setReduced(e.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);
  return reduced;
}

const sceneShellClass =
  'absolute inset-0 transition-[opacity,transform] duration-500 ease-out';

function sceneClass(active: boolean): string {
  return `${sceneShellClass} ${
    active ? 'translate-y-0 opacity-100' : 'pointer-events-none translate-y-3 opacity-0'
  }`;
}

export default function HeroDemo() {
  const reducedMotion = usePrefersReducedMotion();
  const frameRef = useRef<HTMLDivElement>(null);
  const [inView, setInView] = useState(true);
  const [tabVisible, setTabVisible] = useState(
    () => typeof document === 'undefined' || document.visibilityState !== 'hidden',
  );
  const [elapsed, setElapsed] = useState(0);

  // Tạm dừng khi khung ra khỏi viewport.
  useEffect(() => {
    const el = frameRef.current;
    if (!el || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver(
      (entries) => setInView(entries[0]?.isIntersecting ?? true),
      { threshold: 0.15 },
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  // Tạm dừng khi tab ẩn.
  useEffect(() => {
    const onVisibility = () => setTabVisible(document.visibilityState !== 'hidden');
    document.addEventListener('visibilitychange', onVisibility);
    return () => document.removeEventListener('visibilitychange', onVisibility);
  }, []);

  const running = !reducedMotion && inView && tabVisible;
  useEffect(() => {
    if (!running) return;
    const id = setInterval(() => setElapsed((e) => e + 50), 50);
    return () => clearInterval(id);
  }, [running]);

  if (heroDemoMode(reducedMotion) === 'static') {
    // Giảm chuyển động: khung tĩnh cảnh luyện tập, không đồng hồ.
    return (
      <div ref={frameRef}>
        <PracticeMockup />
      </div>
    );
  }

  const s = heroDemoStateAt(elapsed);
  const typed = DEMO_SENTENCE.slice(0, s.typedChars);
  const untyped = DEMO_SENTENCE.slice(s.typedChars);
  const typeProgress = Math.round((s.typedChars / DEMO_SENTENCE.length) * 100);

  return (
    <div
      ref={frameRef}
      className="relative h-[380px] sm:h-[400px]"
      role="img"
      aria-label="Demo tự chạy của Articles Practice: dán liên kết YouTube để tạo bài, luyện gõ một câu tiếng Anh, lướt qua game Nối Từ, từ điển và thống kê, rồi đổi theme giao diện từ Mặc định sang Neo-brutalism."
    >
      <div aria-hidden="true" className="absolute inset-0">
        {/* ── Cảnh A: tạo bài từ link ─────────────────────────── */}
        {/* ĐỢT 2 — RÀ SOÁT UI/UX (P14): nền thẻ demo dùng token --bg-secondary
            thay hex nền thẻ chép tay (áp cho cả 6 thẻ cảnh trong file này) */}
        <div className={sceneClass(s.phase === 'create')}>
          <div className="flex h-full flex-col overflow-hidden rounded-2xl border border-white/10 bg-[var(--bg-secondary)] p-5 text-left shadow-2xl shadow-black/25 sm:p-6">
            <p className="text-xs font-bold uppercase tracking-wider text-[var(--accent)]">
              Tạo bài mới
            </p>
            <p className="font-display mt-2 text-lg font-bold text-white">
              Dán liên kết video của bạn
            </p>

            <div className="mt-4 flex h-12 items-center rounded-xl border border-white/10 bg-white/5 px-4 font-mono text-sm text-white/85">
              <span className="truncate">{DEMO_URL.slice(0, s.urlChars)}</span>
              <span className="animate-blink ml-0.5 inline-block h-[1.1em] w-[2px] shrink-0 bg-[var(--caret)]" />
            </div>

            <div className="mt-3 flex items-center justify-between gap-3">
              <span className="text-xs text-white/40">YouTube · TikTok · Facebook…</span>
              <span
                className={`inline-flex min-h-[40px] items-center rounded-xl bg-[var(--accent)] px-4 py-2 text-sm font-semibold text-[var(--on-accent)] shadow-[inset_0_-4px_0_var(--accent-lip)] transition-transform duration-150 ${
                  s.pressing ? 'translate-y-[3px] shadow-[inset_0_-1px_0_var(--accent-lip)]' : ''
                }`}
              >
                Lấy thông tin
              </span>
            </div>

            {/* Thẻ thông tin video — hiện sau nhịp bấm. */}
            <div
              className={`mt-5 transition-[opacity,transform] duration-500 ${
                s.cardVisible ? 'translate-y-0 opacity-100' : 'translate-y-3 opacity-0'
              }`}
            >
              <div className="flex gap-3 rounded-xl border border-white/10 bg-white/[0.03] p-3">
                <div className="relative flex aspect-video w-28 shrink-0 items-center justify-center rounded-lg bg-[var(--surface-raised)]">
                  <span className="flex h-9 w-9 items-center justify-center rounded-full bg-[var(--accent)] text-[var(--on-accent)]">
                    <svg className="ml-0.5 h-3.5 w-3.5" fill="currentColor" viewBox="0 0 20 20">
                      <path d="M4 4l12 6-12 6V4z" />
                    </svg>
                  </span>
                  <span className="absolute bottom-1 right-1 rounded bg-black/70 px-1 py-0.5 font-mono text-[10px] text-white">
                    12:34
                  </span>
                </div>
                <div className="min-w-0">
                  <p className="truncate text-sm font-semibold text-white">
                    English Podcast — Luyện nghe mỗi ngày
                  </p>
                  <p className="mt-1 text-xs text-white/50">
                    English Daily Podcast · 12 phút 34 giây
                  </p>
                  <span
                    className={`mt-2.5 inline-flex min-h-[36px] items-center rounded-lg bg-[var(--accent)] px-3.5 py-1.5 text-xs font-semibold text-[var(--on-accent)] shadow-[inset_0_-3px_0_var(--accent-lip)] transition-[opacity,transform] duration-500 ${
                      s.createButtonVisible ? 'translate-y-0 opacity-100' : 'translate-y-2 opacity-0'
                    }`}
                  >
                    Tạo bài luyện tập
                  </span>
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* ── Cảnh B: luyện gõ ────────────────────────────────── */}
        <div className={sceneClass(s.phase === 'typing')}>
          <div className="flex h-full flex-col overflow-hidden rounded-2xl border border-white/10 bg-[var(--bg-secondary)] p-5 text-left shadow-2xl shadow-black/25 sm:p-6">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <p className="text-sm font-semibold text-white">Podcast: Học tiếng Anh mỗi ngày</p>
              <div className="flex gap-2 text-xs font-medium">
                <span className="rounded-lg border border-[color-mix(in_srgb,var(--accent)_35%,transparent)] bg-[var(--accent-soft)] px-2.5 py-1.5 text-[var(--accent)]">
                  👁 Gõ theo
                </span>
                <span className="rounded-lg border border-white/10 bg-white/5 px-2.5 py-1.5 text-white/55">
                  🎧 Nghe chép
                </span>
              </div>
            </div>

            <div className="mt-5">
              <div className="flex items-center justify-between text-xs text-white/55">
                <span>Tiến độ buổi học</span>
                <span>
                  Câu 3/8 · <span className="text-white/80">{typeProgress}%</span>
                </span>
              </div>
              <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-white/10">
                <div
                  className="h-full rounded-full bg-[var(--accent)] transition-[width] duration-100"
                  style={{ width: `${typeProgress}%` }}
                />
              </div>
            </div>

            <p className="mt-8 font-serif text-2xl leading-relaxed tracking-wide text-white/90 sm:text-[1.7rem]">
              <span className="text-[var(--state-correct)]">{typed}</span>
              <span className="animate-blink relative top-[0.12em] mx-[1px] inline-block h-[1.1em] w-[2px] bg-[var(--caret)] align-text-bottom" />
              <span className="text-white/40">{untyped}</span>
            </p>
            <p
              className={`mt-3 text-sm leading-relaxed text-[color-mix(in_srgb,var(--accent)_55%,transparent)] transition-opacity duration-500 ${
                s.typedChars >= DEMO_SENTENCE.length ? 'opacity-100' : 'opacity-0'
              }`}
            >
              Học tiếng Anh mỗi ngày.
            </p>

            <div className="mt-auto flex flex-wrap gap-2 text-xs text-white/60">
              <span className="rounded-lg bg-white/5 px-3 py-1.5">
                Độ chính xác · <strong className="font-semibold text-white">100%</strong>
              </span>
              <span className="rounded-lg bg-white/5 px-3 py-1.5">
                Từ đang gõ · <strong className="font-semibold text-white">theo từng câu</strong>
              </span>
            </div>
          </div>
        </div>

        {/* ── Cảnh C1: sảnh Nối Từ ────────────────────────────── */}
        <div className={sceneClass(s.phase === 'chain')}>
          <div className="flex h-full flex-col justify-center overflow-hidden rounded-2xl border border-white/10 bg-[var(--bg-secondary)] p-5 text-left shadow-2xl shadow-black/25 sm:p-6">
            <p className="text-xs font-bold uppercase tracking-wider text-[var(--accent)]">
              Game Nối Từ
            </p>
            <p className="font-display mt-2 text-lg font-bold text-white">
              Nối từ theo chữ cái cuối — trực tuyến
            </p>
            <div className="mt-6 flex flex-wrap items-center gap-2 font-mono text-sm">
              <span className="rounded-lg bg-[var(--accent-soft)] px-3 py-2 font-semibold text-[var(--accent)]">apple</span>
              <span className="text-white/35">→</span>
              <span className="rounded-lg bg-white/5 px-3 py-2 text-white/85">egg</span>
              <span className="text-white/35">→</span>
              <span className="rounded-lg bg-white/5 px-3 py-2 text-white/85">grape</span>
              <span className="text-white/35">→</span>
              <span className="rounded-lg bg-white/5 px-3 py-2 text-white/85">elephant</span>
              <span className="animate-blink ml-1 inline-block h-[1.1em] w-[2px] bg-[var(--caret)]" />
            </div>
            <p className="mt-6 text-sm text-white/55">
              Thắng ván để nhận <strong className="font-semibold text-white">+30 RP</strong> và
              leo bảng xếp hạng cùng cộng đồng.
            </p>
          </div>
        </div>

        {/* ── Cảnh C2: thẻ từ điển ────────────────────────────── */}
        <div className={sceneClass(s.phase === 'dict')}>
          <div className="flex h-full flex-col justify-center overflow-hidden rounded-2xl border border-white/10 bg-[var(--bg-secondary)] p-5 text-left shadow-2xl shadow-black/25 sm:p-6">
            <p className="text-xs font-bold uppercase tracking-wider text-[var(--accent)]">
              Từ điển Anh–Việt
            </p>
            <div className="mt-3 flex flex-wrap items-center gap-2.5">
              <p className="font-mono text-2xl font-bold text-white">resilient</p>
              <span className="rounded-md bg-white/10 px-2 py-0.5 text-xs font-bold text-white/85">
                C1
              </span>
              <span className="ml-auto text-[var(--accent)]" aria-hidden="true">★</span>
            </div>
            <p className="mt-1 font-mono text-sm text-emerald-400/80">/rɪˈzɪl.jənt/</p>
            <p className="mt-3 text-sm leading-6 text-white/85">
              able to recover quickly from difficult conditions
            </p>
            <p className="mt-1 text-sm leading-6 text-emerald-400/85">
              kiên cường; mau hồi phục sau khó khăn
            </p>
            <p className="mt-5 text-xs text-white/45">
              Bấm ★ để lưu từ vào sổ và ôn theo lịch — ngay trong lúc luyện.
            </p>
          </div>
        </div>

        {/* ── Cảnh C3: mini thống kê ──────────────────────────── */}
        <div className={sceneClass(s.phase === 'stats')}>
          <div className="flex h-full flex-col justify-center overflow-hidden rounded-2xl border border-white/10 bg-[var(--bg-secondary)] p-5 text-left shadow-2xl shadow-black/25 sm:p-6">
            <p className="text-xs font-bold uppercase tracking-wider text-[var(--accent)]">
              Thống kê
            </p>
            <p className="font-display mt-2 text-lg font-bold text-white">
              Tiến bộ nhìn thấy được từng tuần
            </p>
            <div className="mt-6 flex h-24 items-end gap-2" aria-hidden="true">
              {[35, 50, 42, 65, 58, 80, 96].map((h, i) => (
                <div
                  key={i}
                  className={`flex-1 rounded-t-md ${i === 6 ? 'bg-[var(--accent)]' : 'bg-white/15'}`}
                  style={{ height: `${h}%` }}
                />
              ))}
            </div>
            <div className="mt-4 flex flex-wrap gap-2 text-xs text-white/60">
              <span className="rounded-lg bg-white/5 px-3 py-1.5">
                Tốc độ gõ · <strong className="font-semibold text-white">42 WPM</strong>
              </span>
              <span className="rounded-lg bg-white/5 px-3 py-1.5">
                Độ chính xác · <strong className="font-semibold text-white">96%</strong>
              </span>
            </div>
          </div>
        </div>

        {/* ── Cảnh D: đổi theme (THEME NEO 2026-11-16) ──────────
            Một cửa sổ app mẫu thu nhỏ: thanh trên cùng có wordmark
            + nút theme hai đoạn y hệt ThemeToggle thật. Khi con trỏ
            giả bấm (mốc T_THEME_FLIP trong máy trạng thái), TOÀN BỘ
            cửa sổ lật từ bộ class theme Mặc định sang bộ class
            Neo-brutalism — hai bộ class viết tường minh tại đây để
            cảnh trình diễn được CẢ HAI diện mạo bất kể theme thật
            của trang đang là gì; màu/chữ chuyển mượt bằng
            transition 500ms. */}
        <div className={sceneClass(s.phase === 'theme')}>
          <div
            className={`flex h-full flex-col overflow-hidden rounded-2xl border p-5 text-left transition-[background-color,border-color,box-shadow,color] duration-500 sm:p-6 ${
              s.themeFlipped
                ? 'border-[2.5px] border-[#16130E] bg-[#FFF6E5] text-[#16130E] shadow-[8px_8px_0_#16130E]'
                : 'border-white/10 bg-[#12122A] text-white shadow-2xl shadow-black/25'
            }`}
          >
            <div className="flex items-center justify-between gap-3">
              <span className="font-display text-sm font-bold tracking-wide">
                ArticlesPractice
                <span className="animate-blink ml-[0.08em] inline-block h-[1.1em] w-[2px] bg-[var(--accent)] align-[-0.12em]" />
              </span>
              {/* Nút theme mô phỏng — đoạn đang chọn mang đúng tên
                  hai theme như ở Cài đặt và trên thanh trên cùng. */}
              <span
                className={`flex items-center gap-0.5 rounded-full border p-0.5 text-[11px] font-semibold transition-[background-color,border-color] duration-500 ${
                  s.themeFlipped ? 'border-[#16130E] bg-[#FFFDF8]' : 'border-white/15 bg-white/[0.03]'
                }`}
              >
                <span
                  className={`rounded-full px-2.5 py-1 transition-colors duration-500 ${
                    s.themeFlipped ? 'text-[#16130E]/60' : 'bg-[var(--accent)] text-[var(--on-accent)]'
                  }`}
                >
                  Mặc định
                </span>
                <span
                  className={`rounded-full px-2.5 py-1 transition-colors duration-500 ${
                    s.themeFlipped ? 'bg-[#FF6B4A] text-[#16130E]' : 'text-white/55'
                  }`}
                >
                  Neo-brutalism
                </span>
              </span>
            </div>

            <div
              className={`mt-5 rounded-xl border p-4 transition-[background-color,border-color,box-shadow] duration-500 ${
                s.themeFlipped
                  ? 'border-2 border-[#16130E] bg-white shadow-[4px_4px_0_#16130E]'
                  : 'border-white/10 bg-white/[0.03]'
              }`}
            >
              <p className="truncate text-sm font-semibold">English Podcast — Luyện nghe mỗi ngày</p>
              <div
                className={`mt-3 h-2 w-2/3 rounded-full transition-colors duration-500 ${
                  s.themeFlipped ? 'bg-[#16130E]/25' : 'bg-white/15'
                }`}
              />
              <div
                className={`mt-2 h-2 w-1/2 rounded-full transition-colors duration-500 ${
                  s.themeFlipped ? 'bg-[#16130E]/15' : 'bg-white/10'
                }`}
              />
              <div className="mt-4 flex items-center gap-2">
                <span
                  className={`rounded-md px-2 py-0.5 text-xs font-bold transition-[background-color,border-color,color] duration-500 ${
                    s.themeFlipped
                      ? 'border border-[#16130E] bg-[#FFC93C] text-[#16130E]'
                      : 'bg-white/10 text-white/85'
                  }`}
                >
                  B2
                </span>
                <span
                  className={`inline-flex min-h-[32px] items-center rounded-lg px-3 py-1 text-xs font-semibold transition-[background-color,border-color,box-shadow,color] duration-500 ${
                    s.themeFlipped
                      ? 'border-2 border-[#16130E] bg-[#FF6B4A] text-[#16130E] shadow-[3px_3px_0_#16130E]'
                      : 'bg-[var(--accent)] text-[var(--on-accent)] shadow-[inset_0_-3px_0_var(--accent-lip)]'
                  }`}
                >
                  Luyện ngay
                </span>
              </div>
            </div>

            <p
              className={`mt-auto pt-4 text-sm leading-relaxed transition-colors duration-500 ${
                s.themeFlipped ? 'text-[#16130E]/70' : 'text-white/55'
              }`}
            >
              Hai theme giao diện — <strong className="font-semibold">Mặc định</strong> và{' '}
              <strong className="font-semibold">Neo-brutalism</strong>. Đổi ngay trên thanh trên
              cùng, không cần đăng nhập.
            </p>
          </div>
        </div>

        {/* Con trỏ chuột giả — phần tử phủ toàn khung, di chuyển
            bằng transform theo tọa độ % của khung (xem máy trạng
            thái); sống ở cảnh tạo bài và cảnh đổi theme. */}
        <div
          className="pointer-events-none absolute inset-0"
          style={{
            transform: `translate(${s.cursor.x}%, ${s.cursor.y}%)`,
            opacity: s.cursor.opacity,
          }}
        >
          <svg
            className="h-6 w-6 drop-shadow-[0_2px_6px_rgba(0,0,0,0.6)]"
            style={{ transform: `scale(${s.cursor.scale})` }}
            viewBox="0 0 24 24"
            fill="white"
            stroke="rgba(0,0,0,0.45)"
            strokeWidth="1"
            aria-hidden="true"
          >
            <path d="M5 3l14 7-6.5 1.5L9 18 5 3z" />
          </svg>
        </div>
      </div>
    </div>
  );
}

/**
 * PracticeMockup — Khung mô phỏng màn hình luyện gõ THẬT của app
 * (P2-12), dựng bằng markup/CSS theo đúng giao diện luyện tập hiện
 * hành. Toàn bộ khung là hình minh hoạ tĩnh (role="img") — không
 * tương tác. Từ Da-4 chặng 4 (bổ sung yêu cầu user 20:04): mockup
 * không còn ở hero (hero dùng HeroDemo động); nó là KHUNG TĨNH của
 * HeroDemo khi người dùng bật giảm chuyển động.
 */
function PracticeMockup() {
  return (
    <div
      className="overflow-hidden rounded-2xl border border-white/10 bg-[var(--bg-secondary)] text-left shadow-2xl shadow-black/25"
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
        <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-white/5 text-white">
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
        <span className="flex min-h-[44px] shrink-0 items-center gap-1.5 rounded-lg border border-white/10 bg-white/5 px-2.5 py-2 text-xs font-semibold text-gray-300">
          <svg className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
            <path strokeLinecap="round" strokeLinejoin="round" d="M3.51 15a9 9 0 1 0 2.13-9.36L1 10" />
            <path strokeLinecap="round" strokeLinejoin="round" d="M1 4v6h6" />
          </svg>
          Nghe lại câu
        </span>
        <span className="shrink-0 rounded-lg border border-white/10 bg-white/5 px-2.5 py-2 text-xs font-semibold text-gray-300">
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
            <span className="rounded-xs bg-red-400/10 text-red-400">e</span>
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
