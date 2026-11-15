import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import AppHeader from '../components/AppHeader';
import { primaryButtonClassName } from '../components/ui/Button';
import { useVocabStore } from '../stores/useVocabStore';
import AdvancePauseSelect from '../components/vocab/AdvancePauseSelect';
import { formatStudyMs, weekdayLabel } from '../utils/studyTime';
import type { SessionSources, VocabBook } from '../services/vocab';

/**
 * Trang Học từ (TT-01 đợt 3) — điểm vào của phiên học trong ngày:
 * thẻ Hôm nay (từ GET /today), chọn nguồn cho phiên mới (chips CEFR
 * + bài của chính người học → sources của POST /sessions), cài đặt
 * nhanh (PUT /settings), tóm tắt các sổ và khối thói quen học
 * (GET /stats). Đợt 4 thêm khối bản đồ tiến độ theo cấp
 * (GET /progress). Tiến độ học sống ở server — trang này chỉ đọc.
 * Đợt LEARN-LAYOUT (2026-11-04): thẻ hero "Hôm nay" gộp luôn
 * thông tin Đến hạn ôn (xoá thẻ trùng), ba mục phụ (Nguồn từ /
 * Cài đặt nhanh / Tiến độ & thói quen) gói vào hàng toggle
 * accordion. Bổ sung 23:25 cùng ngày: Sổ từ chuyển sang cột
 * hông phải sticky ở ≥lg (dưới lg vẫn là dải ngang dưới hero).
 */

// Cấp học liệu thật chỉ A1–C1: dataset không có từ C2, nên khối chọn
// nguồn không hiện chip C2 (khớp section Học từ vựng ở Cài đặt).
const CEFR_LEVELS = ['A1', 'A2', 'B1', 'B2', 'C1'];

/** Lọc cấp từ settings về đúng A1–C1 (settings cũ có thể chứa C2). */
function sanitizeLevels(levels: string[] | undefined | null): string[] {
  const filtered = (levels ?? []).filter((l) => CEFR_LEVELS.includes(l));
  return filtered.length > 0 ? filtered : [...CEFR_LEVELS];
}

interface RecentArticle {
  id: string;
  title: string;
}

export default function LearnPage() {
  const navigate = useNavigate();
  const today = useVocabStore((s) => s.today);
  const settings = useVocabStore((s) => s.settings);
  const stats = useVocabStore((s) => s.stats);
  const progress = useVocabStore((s) => s.progress);
  const loading = useVocabStore((s) => s.loading);
  const error = useVocabStore((s) => s.error);
  const loadToday = useVocabStore((s) => s.loadToday);
  const loadStats = useVocabStore((s) => s.loadStats);
  const loadProgress = useVocabStore((s) => s.loadProgress);
  const loadTags = useVocabStore((s) => s.loadTags);
  const tagCatalog = useVocabStore((s) => s.tagCatalog);
  const selectedTags = useVocabStore((s) => s.selectedTags);
  const toggleTag = useVocabStore((s) => s.toggleTag);
  const loadSettings = useVocabStore((s) => s.loadSettings);
  const updateSettings = useVocabStore((s) => s.updateSettings);
  const startSession = useVocabStore((s) => s.startSession);

  // null = chưa tự chọn → dùng cấp mặc định từ settings.
  const [pickedLevels, setPickedLevels] = useState<string[] | null>(null);
  const [pickedArticleIds, setPickedArticleIds] = useState<string[]>([]);
  const [articles, setArticles] = useState<RecentArticle[]>([]);

  useEffect(() => {
    void loadToday();
    void loadStats();
    void loadProgress();
    void loadTags();
    void loadSettings();
  }, [loadToday, loadStats, loadProgress, loadTags, loadSettings]);

  // Bài gần đây của chính người học — nguồn "từ trong bài của tôi".
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch('/api/practice', { credentials: 'include' });
        if (!res.ok) return;
        const data: unknown = await res.json();
        if (cancelled || !Array.isArray(data)) return;
        const recent = data
          .filter(
            (a): a is { id: string; title: string } =>
              !!a && typeof a === 'object' && typeof (a as { id?: unknown }).id === 'string'
          )
          .slice(0, 6)
          .map((a) => ({ id: a.id, title: a.title || 'Bài không tiêu đề' }));
        setArticles(recent);
      } catch {
        // Không có danh sách bài thì nguồn này chỉ còn ghi chú — không chặn trang.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  // LEARN-LAYOUT: panel phụ đang mở trong hàng toggle accordion
  // (null = đóng hết). Các panel luôn mount, inactive bọc hidden
  // nên lựa chọn nguồn/stepper không bị reset khi đóng/mở.
  const [openPanel, setOpenPanel] = useState<'sources' | 'quick' | 'progress' | null>(null);
  // Tự mở panel Nguồn từ đúng MỘT lần khi today nạp xong lần đầu:
  // chỉ ở trạng thái sắp bắt đầu phiên chính (chưa có phiên mở và
  // chưa xong phiên hôm nay) thì nguồn từ mới là việc cần thấy
  // ngay. Ref này chặn không bao giờ ghi đè thao tác đóng/mở thủ
  // công của người dùng sau thời điểm đó.
  const autoPanelDoneRef = useRef(false);
  useEffect(() => {
    if (autoPanelDoneRef.current || !today) return;
    autoPanelDoneRef.current = true;
    if (!today.openSession && !today.todaySession) {
      setOpenPanel('sources');
    }
  }, [today]);

  const activeLevels = pickedLevels ?? sanitizeLevels(settings?.cefrLevels);
  const toggleLevel = (level: string) => {
    setPickedLevels((prev) => {
      const base = prev ?? sanitizeLevels(settings?.cefrLevels);
      if (base.includes(level)) {
        return base.length > 1 ? base.filter((l) => l !== level) : base;
      }
      return CEFR_LEVELS.filter((l) => [...base, level].includes(l));
    });
  };

  const toggleArticle = (id: string) => {
    setPickedArticleIds((prev) =>
      prev.includes(id) ? prev.filter((a) => a !== id) : [...prev, id]
    );
  };

  const handleStart = async () => {
    const sources: SessionSources = {
      cefrLevels: activeLevels,
      includeLookup: true,
      ...(pickedArticleIds.length > 0 ? { articleIds: pickedArticleIds } : {}),
      ...(selectedTags.length > 0 ? { tags: selectedTags } : {}),
    };
    const payload = await startSession(sources);
    if (payload) navigate(`/learn/session/${payload.session.id}`);
  };

  const handleResume = () => {
    if (today?.openSession) navigate(`/learn/session/${today.openSession.id}`);
  };

  const changeNewPerDay = (delta: number) => {
    if (!settings) return;
    const next = Math.min(50, Math.max(1, settings.newPerDay + delta));
    if (next !== settings.newPerDay) void updateSettings({ newPerDay: next });
  };

  const maxWeekMs = stats ? Math.max(1, ...stats.week.map((d) => d.ms)) : 1;
  const maxActivityItems = progress
    ? Math.max(1, ...progress.weekActivity.map((d) => d.itemsDone))
    : 1;

  const bookCards: Array<{ book: VocabBook; label: string; count: number; hint: string }> = today
    ? [
        { book: 'learning', label: 'Đang học', count: today.counts.learning, hint: 'Từ đã có thẻ, chưa thuộc' },
        { book: 'wrong', label: 'Từ hay sai', count: today.counts.wrong, hint: 'Tự vào sổ khi bạn gõ sai' },
        { book: 'saved', label: 'Đã lưu', count: today.counts.saved, hint: 'Từ bạn bấm Lưu khi tra' },
        { book: 'mastered', label: 'Đã thuộc', count: today.counts.mastered, hint: 'Không còn vào phiên học' },
      ]
    : [];

  return (
    <div className="min-h-screen bg-[var(--bg)] text-white">
      <div className="pointer-events-none fixed inset-0">
        <div className="absolute left-1/4 top-0 h-96 w-96 rounded-full bg-[color-mix(in_srgb,var(--accent)_7%,transparent)] blur-[128px]" />
        <div className="absolute bottom-0 right-1/4 h-96 w-96 rounded-full bg-white/[0.04] blur-[128px]" />
      </div>

      <AppHeader title="Học từ" />

      <main className="relative z-10 mx-auto max-w-[var(--container-content)] px-4 py-8 sm:px-6">
        <div className="mb-[var(--space-section)] max-w-3xl">
          {/* ĐỢT 2 — RÀ SOÁT UI/UX (P3): tiêu đề trang dùng font-display (Space Grotesk) theo vai trò Specs giao, thay Inter thuần */}
          <h1 className="font-display text-2xl font-bold">Học từ vựng hôm nay</h1>
          <p className="mt-1 text-sm text-white/60">
            Mỗi phiên gồm từ ôn đến hạn và từ mới lấy từ chính bài luyện, từ bạn đã tra và
            theo cấp CEFR. Mỗi từ đi qua nhiều dạng bài; số lần sai quyết định ngày gặp lại.
          </p>
        </div>

        {error && (
          <div role="alert" className="mb-6 rounded-xl border border-red-500/20 bg-red-500/10 px-4 py-3 text-sm text-red-300">
            {error}
          </div>
        )}

        {/* Bố cục LEARN-LAYOUT (user duyệt Cách 1, 2026-11-04,
            thay lưới 2 cột chủ chốt 27/10): thẻ hero "Hôm nay" đã
            gộp thông tin Đến hạn ôn (số từ đến hạn là thông tin
            trong hero, không còn thẻ riêng với nút trùng hành
            động) → hàng toggle 3 mục phụ → vùng panel. Các panel
            LUÔN mount, panel không active bọc `hidden` (tiền lệ
            DICTIONARY-LAYOUT) để giữ trạng thái nội bộ. Panel
            Nguồn từ tự mở một lần khi sắp bắt đầu phiên chính
            (xem autoPanelDoneRef ở trên).
            BỔ SUNG 23:25 (user duyệt Cách 1 qua thẻ): Sổ từ dời
            sang CỘT HÔNG PHẢI — ở ≥lg vùng nội dung là lưới 12
            cột: cột chính trái 8 cột (hero → toggle → panel),
            cột hông phải 4 cột chứa thẻ Sổ từ sticky top-24 bám
            theo khi cuộn (mở panel dài vẫn liếc thấy số từ).
            Dưới lg quay về một cột, thứ tự DOM giữ nguyên:
            Hôm nay → Sổ từ → toggle → panel. */}
        <div className="flex flex-col gap-4 lg:grid lg:grid-cols-12">
          <section
            aria-label="Hôm nay"
            className="rounded-2xl border border-white/10 bg-[var(--surface)] p-6 lg:col-span-8"
          >
            <h2 className="text-xs font-bold uppercase tracking-wider text-[var(--accent)]">Hôm nay</h2>

            {!today ? (
              <div className="mt-4 space-y-3" aria-busy="true">
                <div className="h-5 w-2/3 animate-pulse rounded bg-white/5" />
                <div className="h-5 w-1/2 animate-pulse rounded bg-white/5" />
                <div className="h-11 w-full animate-pulse rounded-xl bg-white/5" />
              </div>
            ) : today.openSession ? (
              <div className="mt-4 space-y-4">
                <p className="text-sm leading-relaxed text-white/75">
                  Bạn đang học dở một phiên:{' '}
                  <strong className="text-white">
                    đã xong {today.openSession.doneItems}/{today.openSession.totalItems} từ
                  </strong>
                  . Tiến độ đã lưu trên tài khoản — học tiếp đúng từ đang dừng.
                </p>
                <div
                  className="h-2 overflow-hidden rounded-full bg-white/10"
                  role="progressbar"
                  aria-valuenow={today.openSession.doneItems}
                  aria-valuemin={0}
                  aria-valuemax={today.openSession.totalItems}
                  aria-label="Tiến độ phiên đang mở"
                >
                  <div
                    className="h-full rounded-full bg-[var(--accent)] transition-all"
                    style={{
                      width: `${today.openSession.totalItems > 0 ? (today.openSession.doneItems / today.openSession.totalItems) * 100 : 0}%`,
                    }}
                  />
                </div>
                {/* LEARN-LAYOUT: thông tin đến hạn ôn của thẻ
                    "Đến hạn ôn" cũ sống tại đây — chỉ là dòng chữ
                    trong hero, nút Học tiếp phía dưới là nút hành
                    động duy nhất cho việc học tiếp phiên. */}
                <p className="text-sm leading-relaxed text-white/75">
                  {today.dueCount > 0 ? (
                    <>
                      Đến hạn ôn: <strong className="text-white">{today.dueCount} từ</strong> —
                      các từ đến hạn đang nằm trong chính phiên này, học tiếp là ôn đúng hạn.
                    </>
                  ) : (
                    'Không có từ nào đến hạn hôm nay.'
                  )}
                </p>
                <button
                  type="button"
                  onClick={handleResume}
                  className={`min-h-[44px] w-full rounded-xl px-5 py-2.5 text-sm font-semibold ${primaryButtonClassName}`}
                >
                  Học tiếp tại từ số {today.openSession.currentPosition + 1}
                </button>
              </div>
            ) : (
              <div className="mt-4 space-y-4">
                {/* LEARN-LAYOUT: hai chỉ số của phiên hôm nay nằm
                    cạnh nhau trong hero — liều từ mới và số từ đến
                    hạn (số này trước đây ở thẻ "Đến hạn ôn" riêng). */}
                <dl className="grid grid-cols-1 gap-3 text-sm sm:grid-cols-2">
                  <div className="rounded-xl bg-white/[0.03] px-4 py-3">
                    <dt className="text-white/50">Liều từ mới / ngày</dt>
                    <dd className="mt-1 text-xl font-bold text-white">{settings?.newPerDay ?? '—'}</dd>
                  </div>
                  <div className="rounded-xl bg-white/[0.03] px-4 py-3">
                    <dt className="text-white/50">Đến hạn ôn hôm nay</dt>
                    <dd className="mt-1 text-xl font-bold text-white">{today.dueCount} từ</dd>
                  </div>
                </dl>

                {today.lookupPending > 0 && (
                  <p className="rounded-xl border border-emerald-500/20 bg-emerald-500/10 px-4 py-3 text-sm text-emerald-200">
                    Có {today.lookupPending} từ bạn vừa tra đang chờ trong phiên — chúng sẽ đứng
                    đầu phần từ mới, kèm đúng câu gốc bạn đã gặp.
                  </p>
                )}

                {today.todaySession ? (
                  <>
                    <p className="text-sm text-white/75">
                      Bạn đã hoàn thành phiên hôm nay. Nếu muốn, bạn có thể học thêm một phiên
                      phụ — chỉ gồm từ đến hạn mới và từ vừa tra.
                    </p>
                    <button
                      type="button"
                      onClick={handleStart}
                      disabled={loading}
                      className="min-h-[44px] w-full rounded-xl border border-[color-mix(in_srgb,var(--accent)_30%,transparent)] bg-[var(--accent-soft)] px-5 py-2.5 text-sm font-semibold text-[var(--text)] transition-colors hover:bg-[color-mix(in_srgb,var(--accent)_20%,transparent)] disabled:opacity-50"
                    >
                      {loading ? 'Đang chuẩn bị phiên…' : 'Học thêm phiên phụ'}
                    </button>
                  </>
                ) : (
                  <button
                    type="button"
                    onClick={handleStart}
                    disabled={loading}
                    className={`min-h-[44px] w-full rounded-xl px-5 py-2.5 text-sm font-semibold disabled:opacity-50 ${primaryButtonClassName}`}
                  >
                    {loading ? 'Đang chuẩn bị phiên…' : 'Bắt đầu phiên học'}
                  </button>
                )}
              </div>
            )}
          </section>

          {/* ── Các sổ từ — cột hông phải sticky ở ≥lg; dưới
              lg là dải ngang ngay dưới hero. Khung hông chiếm
              cột 9–12 và bắc qua cả 3 hàng của cột chính (hero /
              toggle / panel) để sticky có quãng bám khi cuộn;
              self-start giữ chiều cao thẻ đúng nội dung. ── */}
          <div className="lg:col-span-4 lg:col-start-9 lg:row-span-3 lg:row-start-1 lg:self-start lg:sticky lg:top-24">
          <section
            aria-label="Các sổ từ"
            className="rounded-2xl border border-white/10 bg-[var(--surface)] p-6"
          >
            <div className="flex items-center justify-between gap-3">
              <h2 className="text-xs font-bold uppercase tracking-wider text-[var(--accent)]">
                Sổ từ của bạn
              </h2>
              {/* ĐỢT 2 — RÀ SOÁT UI/UX (P4): hover liên kết nhấn dùng token --accent-bright thay hex tint sáng chép tay */}
              <Link
                to="/learn/words"
                className="text-sm font-medium text-[var(--accent)] transition-colors hover:text-[var(--accent-bright)]"
              >
                Mở sổ từ →
              </Link>
            </div>
            <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-2">
              {bookCards.map((card) => (
                <Link
                  key={card.book}
                  to={`/learn/words?book=${card.book}`}
                  className="rounded-xl bg-white/[0.03] px-4 py-3 transition-colors hover:bg-white/[0.06]"
                >
                  <div className="text-xl font-bold text-white">{card.count}</div>
                  <div className="mt-0.5 text-sm font-medium text-white/80">{card.label}</div>
                  <div className="mt-0.5 text-xs text-white/40">{card.hint}</div>
                </Link>
              ))}
              {!today &&
                [0, 1, 2, 3].map((i) => (
                  <div key={i} className="h-[86px] animate-pulse rounded-xl bg-white/[0.03]" aria-hidden="true" />
                ))}
            </div>
          </section>
          </div>

          {/* Hàng toggle accordion: bấm nút đang mở thì đóng, bấm
              nút khác thì chuyển panel (khuôn DICTIONARY-LAYOUT). */}
          <div
            className="flex flex-wrap items-center gap-2 lg:col-span-8"
            role="group"
            aria-label="Các mục phụ của trang Học từ"
          >
            {(
              [
                { key: 'sources', label: 'Nguồn từ phiên mới' },
                { key: 'quick', label: 'Cài đặt nhanh' },
                { key: 'progress', label: 'Tiến độ & thói quen' },
              ] as const
            ).map(({ key, label }) => {
              const open = openPanel === key;
              return (
                <button
                  key={key}
                  type="button"
                  aria-expanded={open}
                  aria-pressed={open}
                  aria-controls={`learn-panel-${key}`}
                  onClick={() => setOpenPanel(open ? null : key)}
                  className={`inline-flex min-h-[40px] items-center gap-1.5 rounded-full border px-3.5 py-2 text-sm font-medium transition-colors focus:outline-hidden focus-visible:ring-2 focus-visible:ring-[var(--ring)] ${
                    open
                      ? 'border-transparent bg-[var(--accent-soft)] text-[var(--accent)]'
                      : 'border-white/10 bg-white/5 text-white/80 hover:bg-white/10'
                  }`}
                >
                  <span>{label}</span>
                  <svg
                    className={`h-4 w-4 shrink-0 transition-transform ${open ? 'rotate-180' : ''}`}
                    fill="none"
                    viewBox="0 0 24 24"
                    stroke="currentColor"
                    strokeWidth={2}
                    aria-hidden="true"
                  >
                    <path strokeLinecap="round" strokeLinejoin="round" d="M19 9l-7 7-7-7" />
                  </svg>
                </button>
              );
            })}
          </div>

          {/* Vùng panel — ngay dưới hàng toggle. */}
          <div
            id="learn-panel-sources"
            className={`lg:col-span-8 ${openPanel === 'sources' ? '' : 'hidden'}`}
          >
            <section
              aria-label="Nguồn từ cho phiên mới"
              className="rounded-2xl border border-white/10 bg-[var(--surface)] p-6"
            >
              <h2 className="text-xs font-bold uppercase tracking-wider text-[var(--accent)]">
                Nguồn từ cho phiên mới
              </h2>

              <div className="mt-4">
                <div className="mb-2 text-sm text-white/70">Cấp CEFR của từ mới</div>
                <div className="flex flex-wrap gap-2" role="group" aria-label="Chọn cấp CEFR">
                  {CEFR_LEVELS.map((level) => {
                    const active = activeLevels.includes(level);
                    return (
                      <button
                        key={level}
                        type="button"
                        onClick={() => toggleLevel(level)}
                        aria-pressed={active}
                        className={`min-h-[44px] rounded-lg border px-4 py-2 text-sm font-semibold transition-colors ${
                          active
                            ? 'border-[color-mix(in_srgb,var(--accent)_35%,transparent)] bg-[var(--accent-soft)] text-[var(--accent)]'
                            : 'border-white/10 bg-white/5 text-white/55 hover:bg-white/10 hover:text-white/80'
                        }`}
                      >
                        {level}
                      </button>
                    );
                  })}
                </div>
                <p className="mt-2 text-xs text-white/40">
                  Từ mới được lấy từ cấp thấp lên trong các cấp đã chọn.
                </p>
              </div>

              <div className="mt-5">
                <div className="mb-2 text-sm text-white/70">Từ trong bài của tôi</div>
                {articles.length > 0 ? (
                  <>
                    <div className="flex flex-wrap gap-2">
                      {articles.map((a) => {
                        const active = pickedArticleIds.includes(a.id);
                        return (
                          <button
                            key={a.id}
                            type="button"
                            onClick={() => toggleArticle(a.id)}
                            aria-pressed={active}
                            className={`min-h-[44px] max-w-full truncate rounded-lg border px-3 py-2 text-sm transition-colors ${
                              active
                                ? 'border-emerald-400/50 bg-emerald-500/15 text-emerald-100'
                                : 'border-white/10 bg-white/5 text-white/60 hover:bg-white/10 hover:text-white/85'
                            }`}
                          >
                            {a.title}
                          </button>
                        );
                      })}
                    </div>
                    <p className="mt-2 text-xs text-white/40">
                      {pickedArticleIds.length > 0
                        ? 'Phiên mới sẽ ưu tiên từ trong các bài đã chọn.'
                        : 'Chưa chọn bài nào: từ trong mọi bài của bạn đều được ưu tiên trước từ mới theo cấp.'}
                    </p>
                  </>
                ) : (
                  <p className="text-sm text-white/50">
                    Khi bạn có bài luyện, từ trong bài của chính bạn sẽ được ưu tiên đưa vào
                    phiên trước từ mới theo cấp.
                  </p>
                )}
              </div>

              {tagCatalog && tagCatalog.length > 0 && (
                <div className="mt-5">
                  <div className="mb-2 text-sm text-white/70">Theo kỳ thi &amp; chủ đề</div>
                  <div className="flex flex-wrap gap-2" role="group" aria-label="Chọn thẻ kỳ thi và chủ đề">
                    {tagCatalog.map((tag) => {
                      const active = selectedTags.includes(tag.key);
                      return (
                        <button
                          key={tag.key}
                          type="button"
                          onClick={() => toggleTag(tag.key)}
                          aria-pressed={active}
                          title={tag.description}
                          className={`flex min-h-[44px] items-baseline gap-1.5 rounded-lg border px-3 py-2 text-sm font-semibold transition-colors ${
                            active
                              ? 'border-sky-400/60 bg-sky-500/20 text-sky-100'
                              : 'border-white/10 bg-white/5 text-white/55 hover:bg-white/10 hover:text-white/80'
                          }`}
                        >
                          {tag.label}
                          <span className={`text-xs font-medium ${active ? 'text-sky-200/80' : 'text-white/40'}`}>
                            {tag.wordCount.toLocaleString('vi-VN')} từ
                          </span>
                        </button>
                      );
                    })}
                  </div>
                  <p className="mt-2 text-xs text-white/40">
                    {selectedTags.length > 0
                      ? 'Phiên mới sẽ ưu tiên lấp từ mới chưa gặp mang thẻ đã chọn khi còn chỗ trong liều từ mới.'
                      : 'Chọn một hay nhiều thẻ để phiên ưu tiên từ mới thuộc kỳ thi/chủ đề đó; bỏ trống thì phiên lấy từ như thường lệ.'}
                  </p>
                </div>
              )}
            </section>
          </div>

          <div
            id="learn-panel-quick"
            className={`lg:col-span-8 ${openPanel === 'quick' ? '' : 'hidden'}`}
          >
            <section
              aria-label="Cài đặt nhanh"
              className="rounded-2xl border border-white/10 bg-[var(--surface)] p-6"
            >
              <h2 className="text-xs font-bold uppercase tracking-wider text-[var(--accent)]">
                Cài đặt nhanh
              </h2>
              <div className="mt-4 space-y-4">
                <div className="flex min-h-[44px] items-center justify-between gap-4">
                  <span className="text-sm text-white/70">Liều từ mới mỗi ngày</span>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => changeNewPerDay(-1)}
                      disabled={!settings || settings.newPerDay <= 1}
                      aria-label="Giảm liều từ mới"
                      className="flex h-11 w-11 items-center justify-center rounded-lg border border-white/10 bg-white/5 text-lg text-white/80 transition-colors hover:bg-white/10 disabled:opacity-40"
                    >
                      −
                    </button>
                    <span className="w-10 text-center text-base font-bold" aria-live="polite">
                      {settings?.newPerDay ?? '—'}
                    </span>
                    <button
                      type="button"
                      onClick={() => changeNewPerDay(1)}
                      disabled={!settings || settings.newPerDay >= 50}
                      aria-label="Tăng liều từ mới"
                      className="flex h-11 w-11 items-center justify-center rounded-lg border border-white/10 bg-white/5 text-lg text-white/80 transition-colors hover:bg-white/10 disabled:opacity-40"
                    >
                      +
                    </button>
                  </div>
                </div>
                <div className="flex min-h-[44px] items-center justify-between gap-4">
                  <span className="text-sm text-white/70">Trần từ ôn mỗi phiên</span>
                  <div
                    className="flex overflow-hidden rounded-lg border border-white/10 bg-white/5"
                    role="group"
                    aria-label="Tỉ lệ trần từ ôn so với liều từ mới"
                  >
                    {[1, 2, 3].map((ratio) => (
                      <button
                        key={ratio}
                        type="button"
                        onClick={() => void updateSettings({ reviewRatio: ratio })}
                        aria-pressed={settings?.reviewRatio === ratio}
                        className={`min-h-[44px] px-4 py-2 text-sm font-semibold transition-colors ${
                          settings?.reviewRatio === ratio
                            ? 'bg-[var(--accent-soft)] text-[var(--accent)]'
                            : 'text-white/55 hover:bg-white/5 hover:text-white/85'
                        }`}
                      >
                        ×{ratio}
                      </button>
                    ))}
                  </div>
                </div>
                {/* ADVANCE-PAUSE (2026-11-09): nhịp dừng sau khi gõ
                    xong một bước — cùng component với mục Học từ
                    vựng trong Cài đặt. */}
                <AdvancePauseSelect />
                <p className="text-xs text-white/40">
                  Trần từ ôn = liều từ mới × tỉ lệ. Bản đầy đủ (kèm ngưỡng chấm hạng) nằm ở
                  trang Cài đặt, mục Học từ vựng.
                </p>
              </div>
            </section>
          </div>

          <div
            id="learn-panel-progress"
            className={`lg:col-span-8 ${openPanel === 'progress' ? 'flex flex-col gap-4' : 'hidden'}`}
          >
            {/* ── Bản đồ tiến độ theo cấp (đợt 4) ─────────── */}
            <section
              aria-label="Bản đồ tiến độ"
              className="rounded-2xl border border-white/10 bg-[var(--surface)] p-6"
            >
              <h2 className="text-xs font-bold uppercase tracking-wider text-[var(--accent)]">
                Bản đồ tiến độ
              </h2>
              {!progress ? (
                <p className="mt-4 text-sm text-white/50">Chưa có dữ liệu tiến độ.</p>
              ) : (
                <>
                  <dl className="mt-4 grid grid-cols-3 gap-3 text-center">
                    <div className="rounded-xl bg-white/[0.03] px-2 py-3">
                      <dt className="text-xs text-white/50">Đã gặp</dt>
                      <dd className="mt-1 text-sm font-bold text-white sm:text-base">
                        {progress.totals.seen} từ
                      </dd>
                    </div>
                    <div className="rounded-xl bg-white/[0.03] px-2 py-3">
                      <dt className="text-xs text-white/50">Đã thuộc</dt>
                      <dd className="mt-1 text-sm font-bold text-white sm:text-base">
                        {progress.totals.mastered} từ
                      </dd>
                    </div>
                    <div className="rounded-xl bg-white/[0.03] px-2 py-3">
                      <dt className="text-xs text-white/50">Đến hạn hôm nay</dt>
                      <dd className="mt-1 text-sm font-bold text-white sm:text-base">
                        {progress.totals.dueToday} từ
                      </dd>
                    </div>
                  </dl>

                  <div className="mt-5 space-y-4">
                    {progress.levels.map((lvl) => {
                      const seenPct = lvl.total > 0 ? (lvl.seen / lvl.total) * 100 : 0;
                      const masteredPct = lvl.total > 0 ? (lvl.mastered / lvl.total) * 100 : 0;
                      return (
                        <div key={lvl.level}>
                          <div className="flex flex-wrap items-baseline justify-between gap-x-3 text-sm">
                            <span className="font-semibold text-white">{lvl.level}</span>
                            <span className="text-white/50">
                              Đã gặp {lvl.seen}/{lvl.total} · Đã thuộc {lvl.mastered}
                              {lvl.due > 0 ? ` · Đến hạn ${lvl.due}` : ''}
                            </span>
                          </div>
                          <div
                            className="relative mt-1.5 h-2.5 overflow-hidden rounded-full bg-white/10"
                            role="progressbar"
                            aria-valuenow={lvl.seen}
                            aria-valuemin={0}
                            aria-valuemax={lvl.total}
                            aria-label={`Cấp ${lvl.level}: đã gặp ${lvl.seen} trên ${lvl.total} từ, đã thuộc ${lvl.mastered}`}
                          >
                            <div
                              className="h-full rounded-full bg-[var(--accent)]/60"
                              style={{ width: `${seenPct}%` }}
                            />
                            <div
                              className="absolute inset-y-0 left-0 rounded-full bg-emerald-400"
                              style={{ width: `${masteredPct}%` }}
                            />
                          </div>
                        </div>
                      );
                    })}
                  </div>

                  <div className="mt-6">
                    <div className="text-sm text-white/70">Hoạt động 7 ngày gần nhất</div>
                    <div
                      className="mt-3 flex h-24 items-end gap-2"
                      role="img"
                      aria-label={`Số từ học xong 7 ngày gần nhất: ${progress.weekActivity
                        .map((d) => `${weekdayLabel(d.date)} ${d.itemsDone} từ trong ${d.sessions} phiên`)
                        .join(', ')}`}
                    >
                      {progress.weekActivity.map((day) => (
                        <div key={day.date} className="flex flex-1 flex-col items-center gap-2">
                          <div className="flex h-16 w-full items-end">
                            <div
                              className={`w-full rounded-t-md ${day.itemsDone > 0 ? 'bg-[var(--accent)]/80' : 'bg-white/5'}`}
                              style={{
                                height: `${Math.max(day.itemsDone > 0 ? 10 : 4, (day.itemsDone / maxActivityItems) * 100)}%`,
                              }}
                              title={`${day.date}: ${day.itemsDone} từ trong ${day.sessions} phiên`}
                            />
                          </div>
                          <span className="text-[11px] text-white/45">{weekdayLabel(day.date)}</span>
                        </div>
                      ))}
                    </div>
                  </div>

                  <p className="mt-4 text-xs text-white/40">
                    Phần đậm màu xanh là số từ đã thuộc trong mỗi cấp. Cấp của một phần từ vựng
                    do máy gán và sẽ được chuẩn hoá ở một đợt riêng.
                  </p>
                </>
              )}
            </section>

            {/* ── Thói quen học ──────────────────────────── */}
            <section
              aria-label="Thói quen học"
              className="rounded-2xl border border-white/10 bg-[var(--surface)] p-6"
            >
              <h2 className="text-xs font-bold uppercase tracking-wider text-[var(--accent)]">
                Thói quen học
              </h2>
              {!stats ? (
                <p className="mt-4 text-sm text-white/50">Chưa có dữ liệu thói quen học.</p>
              ) : (
                <>
                  <dl className="mt-4 grid grid-cols-3 gap-3 text-center">
                    <div className="rounded-xl bg-white/[0.03] px-2 py-3">
                      <dt className="text-xs text-white/50">Hôm nay</dt>
                      <dd className="mt-1 text-sm font-bold text-white sm:text-base">
                        {formatStudyMs(stats.todayMs)}
                      </dd>
                    </div>
                    <div className="rounded-xl bg-white/[0.03] px-2 py-3">
                      <dt className="text-xs text-white/50">Số ngày đã học</dt>
                      <dd className="mt-1 text-sm font-bold text-white sm:text-base">
                        {stats.totalDays} ngày
                      </dd>
                    </div>
                    <div className="rounded-xl bg-white/[0.03] px-2 py-3">
                      <dt className="text-xs text-white/50">Tổng thời gian</dt>
                      <dd className="mt-1 text-sm font-bold text-white sm:text-base">
                        {formatStudyMs(stats.totalMs)}
                      </dd>
                    </div>
                  </dl>
                  <div
                    className="mt-5 flex h-28 items-end gap-2"
                    role="img"
                    aria-label={`Thời gian học 7 ngày gần nhất: ${stats.week
                      .map((d) => `${weekdayLabel(d.date)} ${formatStudyMs(d.ms)}`)
                      .join(', ')}`}
                  >
                    {stats.week.map((day) => (
                      <div key={day.date} className="flex flex-1 flex-col items-center gap-2">
                        <div className="flex h-20 w-full items-end">
                          <div
                            className={`w-full rounded-t-md ${day.ms > 0 ? 'bg-[var(--accent)]/70' : 'bg-white/5'}`}
                            style={{ height: `${Math.max(day.ms > 0 ? 8 : 3, (day.ms / maxWeekMs) * 100)}%` }}
                            title={`${day.date}: ${formatStudyMs(day.ms)}`}
                          />
                        </div>
                        <span className="text-[11px] text-white/45">{weekdayLabel(day.date)}</span>
                      </div>
                    ))}
                  </div>
                </>
              )}
            </section>
          </div>
        </div>
      </main>
    </div>
  );
}
