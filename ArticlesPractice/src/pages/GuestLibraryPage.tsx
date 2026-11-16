import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import AppHeader from '../components/AppHeader';
import { useGuestSession } from '../hooks/useGuestSession';
import { useAuthPrompt } from '../components/authprompt/AuthPrompt';
import { hasTypedFrontier } from '../services/practiceProgress';
import { primaryButtonClassName } from '../components/ui/Button';
import { GuestArticleCardSkeleton } from '../components/ui/Skeleton';

/**
 * GuestLibraryPage — Danh sách bài của khách (route /articles, đợt
 * TRẢI NGHIỆM KHÁCH, 2026-10-26 — checkpoint quyết định 5).
 *
 * Khách có tối đa 1 bài free lưu phía server dưới danh tính ẩn
 * danh: trang này ensure danh tính rồi đọc GET /api/practice bằng
 * cookie khách (server là trọng tài sở hữu). Bài free hiện thành
 * thẻ như thư viện thật (tái dùng tối thiểu markup thẻ của
 * ListPage: tiêu đề, số câu, thời lượng, tiến trình nếu có), bấm
 * vào là đi luyện. Kèm thẻ "Tạo bài miễn phí" → /create và tối đa
 * 3 thẻ BÀI MẪU TĨNH ghi rõ "Bài mẫu" — bấm thẻ mẫu mở hộp thoại
 * 'library-sample' thay vì vào bài (mẫu chỉ để xem hình dung).
 */

interface GuestArticleRaw {
  id: string;
  title: string;
  created_at?: string;
  createdAt?: string;
  segment_count?: number;
  segmentCount?: number;
  duration_seconds?: number | null;
  durationSeconds?: number | null;
  progress?: { segmentIndex: number; wordIndex?: number; completed: boolean } | null;
}

interface GuestArticle {
  id: string;
  title: string;
  segmentCount: number;
  durationSeconds: number | null;
  progress: { segmentIndex: number; wordIndex: number; completed: boolean } | null;
}

function normalizeArticle(raw: GuestArticleRaw): GuestArticle {
  return {
    id: raw.id,
    title: raw.title,
    segmentCount: raw.segmentCount ?? raw.segment_count ?? 0,
    durationSeconds: raw.durationSeconds ?? raw.duration_seconds ?? null,
    progress: raw.progress
      ? {
          segmentIndex: raw.progress.segmentIndex,
          wordIndex: raw.progress.wordIndex ?? 0,
          completed: raw.progress.completed,
        }
      : null,
  };
}

function formatDuration(seconds: number | null): string {
  if (!seconds) return '-';
  const m = Math.floor(seconds / 60);
  const s = Math.floor(seconds % 60);
  if (m === 0) return `${s} giây`;
  return `${m} phút ${s} giây`;
}

/** Bài mẫu TĨNH — chỉ để khách hình dung thư viện thật trông thế nào. */
const SAMPLE_ARTICLES = [
  { id: 'sample-1', title: 'Podcast: Học tiếng Anh mỗi ngày', segmentCount: 24, durationSeconds: 184 },
  { id: 'sample-2', title: 'Tin tức công nghệ buổi sáng', segmentCount: 31, durationSeconds: 242 },
  { id: 'sample-3', title: 'Vlog: Một ngày ở London', segmentCount: 18, durationSeconds: 137 },
];

const createCardClassName =
  'flex h-full min-h-[44px] flex-col items-start justify-center gap-1 rounded-xl border border-dashed border-[color-mix(in_srgb,var(--accent)_40%,transparent)] bg-[var(--accent-soft)] p-5 text-left transition-colors hover:bg-[color-mix(in_srgb,var(--accent)_20%,transparent)] focus:outline-hidden focus-visible:ring-2 focus-visible:ring-[var(--ring)]';

export default function GuestLibraryPage() {
  const navigate = useNavigate();
  const { openAuthPrompt } = useAuthPrompt();
  const { session, loading: sessionLoading } = useGuestSession();
  const [articles, setArticles] = useState<GuestArticle[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (sessionLoading) return;
    if (!session) {
      setLoading(false);
      return;
    }
    let cancelled = false;
    void (async () => {
      try {
        const res = await fetch('/api/practice', { credentials: 'include' });
        if (!res.ok) throw new Error('load failed');
        const data = (await res.json()) as GuestArticleRaw[];
        if (!cancelled) setArticles(Array.isArray(data) ? data.map(normalizeArticle) : []);
      } catch {
        // Thư viện khách là lớp trải nghiệm: lỗi đọc thì hiện trạng
        // thái trống thân thiện, không chặn trang.
        if (!cancelled) setArticles([]);
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [session, sessionLoading]);

  const isLoading = sessionLoading || loading;

  return (
    <div className="min-h-screen bg-[var(--bg)] text-white">
      <div className="pointer-events-none fixed inset-0">
        <div className="absolute left-1/4 top-0 h-96 w-96 rounded-full bg-[color-mix(in_srgb,var(--accent)_7%,transparent)] blur-[128px]" />
        <div className="absolute bottom-0 right-1/4 h-96 w-96 rounded-full bg-white/[0.04] blur-[128px]" />
      </div>

      <AppHeader title="Danh sách bài" />

      <main className="relative z-10 mx-auto max-w-[var(--container-wide)] px-4 py-8 sm:px-6">
        <div className="mb-6 max-w-2xl">
          {/* ĐỢT 2 — RÀ SOÁT UI/UX (P3): tiêu đề trang dùng font-display (Space Grotesk) theo vai trò Specs giao, thay Inter thuần */}
          <h1 className="font-display text-2xl font-bold">Danh sách bài của bạn</h1>
          <p className="mt-1 text-sm leading-6 text-white/55">
            Với tư cách khách, bạn được tạo 1 bài miễn phí — bài đó lưu trên hệ thống và
            sẽ tự nhận về tài khoản của bạn khi đăng ký hoặc đăng nhập.
          </p>
        </div>

        {isLoading ? (
          <div role="status" aria-label="Đang tải danh sách bài" className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
            {Array.from({ length: 3 }).map((_, i) => (
              <GuestArticleCardSkeleton key={i} />
            ))}
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
            {articles.map((article) => {
              const percent =
                article.progress && article.segmentCount > 0
                  ? Math.min(100, Math.round((article.progress.segmentIndex / article.segmentCount) * 100))
                  : 0;
              return (
                <article
                  key={article.id}
                  className="flex h-full flex-col rounded-xl border border-white/10 bg-[var(--surface-raised)] p-5 transition-all hover:border-[color-mix(in_srgb,var(--accent)_40%,transparent)] hover:shadow-lg hover:shadow-black/30"
                >
                  <h2 className="font-serif mb-3 line-clamp-2 min-h-[3.25rem] text-base font-semibold text-white" title={article.title}>
                    {article.title}
                  </h2>
                  <p className="text-sm text-white/50">
                    {article.segmentCount} câu · {formatDuration(article.durationSeconds)}
                  </p>
                  <div className="mt-3 min-h-[1.25rem] text-xs">
                    {article.progress?.completed ? (
                      <span className="font-medium text-[var(--state-correct)]">Đã hoàn thành</span>
                    ) : article.progress && !hasTypedFrontier(article.progress) ? (
                      // B10: khớp thẻ thư viện chính — mở bài mà
                      // frontier vẫn (0,0) thì chưa phải "đang học".
                      <span className="inline-flex items-center rounded-full bg-white/10 px-2 py-0.5 text-[var(--text-muted)]">Đã mở · chưa gõ câu nào</span>
                    ) : article.progress ? (
                      <span className="inline-flex items-center rounded-full bg-[var(--accent-soft)] px-2 py-0.5 font-medium text-[var(--accent)]">{`Đã học ${percent}%`}</span>
                    ) : (
                      <span className="inline-flex items-center rounded-full bg-white/10 px-2 py-0.5 text-[var(--text-muted)]">Chưa học</span>
                    )}
                  </div>
                  <div className="mt-auto pt-4">
                    <button
                      type="button"
                      onClick={() => navigate(`/practice/${article.id}`)}
                      aria-label={`Luyện tập bài: ${article.title}`}
                      className={`inline-flex min-h-[44px] w-full items-center justify-center rounded-xl px-4 py-2.5 text-sm font-semibold focus:outline-hidden focus-visible:ring-2 focus-visible:ring-[var(--ring)] ${primaryButtonClassName}`}
                    >
                      Luyện tập: {article.title}
                    </button>
                  </div>
                </article>
              );
            })}

            {/* Thẻ tạo bài — khách chưa có bài thì dẫn đi tạo; đã có
                thì vẫn hiện nhưng việc tạo tiếp do server/CreatePage
                xử lý theo giới hạn 1 bài free. */}
            <Link to="/create" className={createCardClassName}>
              <span className="text-base font-semibold text-[var(--accent)]">+ Tạo bài miễn phí</span>
              <span className="text-sm text-white/50">
                Từ video/audio của bạn — không cần tài khoản.
              </span>
            </Link>

            {SAMPLE_ARTICLES.map((sample) => (
              <button
                key={sample.id}
                type="button"
                data-testid="library-sample-card"
                onClick={() => openAuthPrompt('library-sample')}
                aria-label={`Bài mẫu: ${sample.title}. Mở hộp thoại đăng nhập để trải nghiệm đầy đủ.`}
                className="flex h-full flex-col rounded-xl border border-white/10 bg-[var(--surface-raised)] p-5 text-left transition-all hover:border-[color-mix(in_srgb,var(--accent)_40%,transparent)] focus:outline-hidden focus-visible:ring-2 focus-visible:ring-[var(--ring)]"
              >
                <span className="mb-3 w-fit rounded-full border border-amber-400/30 bg-amber-500/10 px-2.5 py-1 text-xs font-semibold text-amber-200">
                  Bài mẫu
                </span>
                <span className="font-serif mb-3 line-clamp-2 min-h-[3.25rem] text-base font-semibold text-white/85">
                  {sample.title}
                </span>
                <span className="text-sm text-white/45">
                  {sample.segmentCount} câu · {formatDuration(sample.durationSeconds)}
                </span>
                <span className="mt-auto pt-4 text-sm font-medium text-[var(--accent)]">
                  Đăng nhập để học bài như thế này →
                </span>
              </button>
            ))}
          </div>
        )}

        {!isLoading && articles.length === 0 && (
          <p className="mt-6 rounded-2xl border border-white/10 bg-white/[0.03] px-5 py-4 text-sm leading-6 text-white/60">
            Bạn chưa có bài miễn phí nào. Bấm “Tạo bài miễn phí” ở trên để tạo bài đầu tiên
            từ một video hoặc tệp audio bạn yêu thích.
          </p>
        )}
      </main>
    </div>
  );
}
