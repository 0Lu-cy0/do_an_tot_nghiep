import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import AppHeader from '../components/AppHeader';

/** Guest id header, unified with the other pages (cookie auth + guest header). */
function guestHeaders(): Record<string, string> {
  const guestId = localStorage.getItem('app:guestId') || '';
  return guestId ? { 'X-Guest-Id': guestId } : {};
}

/** Backend error shape is { error: { code, message } } — read .message, never the object itself. */
async function readErrorMessage(res: Response, fallback: string): Promise<string> {
  const data = await res.json().catch(() => null);
  return data?.error?.message || data?.message || `${fallback} (${res.status})`;
}

interface ArticleListItem {
  id: string;
  title: string;
  created_at: string;
  segment_count: number;
  duration_seconds: number | null;
}

function formatDuration(seconds: number | null): string {
  if (!seconds) return '-';
  const m = Math.floor(seconds / 60);
  const s = Math.floor(seconds % 60);
  if (m === 0) return `${s} giây`;
  return `${m} phút ${s} giây`;
}

function formatDate(isoString: string): string {
  const d = new Date(isoString);
  return d.toLocaleDateString('vi-VN', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  });
}

export default function ListPage() {
  const navigate = useNavigate();
  const [articles, setArticles] = useState<ArticleListItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [fadingId, setFadingId] = useState<string | null>(null);
  const fadeTimeoutRef = useRef<ReturnType<typeof setTimeout>>();

  // Clear the pending fade-out timeout on unmount (FE-15)
  useEffect(() => {
    return () => {
      if (fadeTimeoutRef.current) clearTimeout(fadeTimeoutRef.current);
    };
  }, []);

  useEffect(() => {
    let cancelled = false;

    async function fetchArticles() {
      try {
        const res = await fetch('/api/practice', {
          credentials: 'include',
          headers: { ...guestHeaders() },
        });
        if (!res.ok) throw new Error(await readErrorMessage(res, 'Không tải được danh sách bài'));
        const data: ArticleListItem[] = await res.json();
        if (!cancelled) setArticles(data);
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'Không tải được danh sách bài');
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }

    fetchArticles();
    return () => {
      cancelled = true;
    };
  }, []);

  const handleDelete = useCallback(async (articleId: string) => {
    setDeletingId(articleId);
    setError('');
    try {
      const res = await fetch(`/api/practice/${encodeURIComponent(articleId)}`, {
        method: 'DELETE',
        credentials: 'include',
        headers: { ...guestHeaders() },
      });
      if (!res.ok) {
        throw new Error(await readErrorMessage(res, 'Xóa bài thất bại'));
      }

      // Xóa toàn bộ dữ liệu học của bài trong localStorage: cả tiến trình
      // đang học dở lẫn dấu "đã hoàn thành" (trước đây sót practice_completed_)
      localStorage.removeItem(`practice_progress_${articleId}`);
      localStorage.removeItem(`practice_completed_${articleId}`);

      setFadingId(articleId);
      if (fadeTimeoutRef.current) clearTimeout(fadeTimeoutRef.current);
      fadeTimeoutRef.current = setTimeout(() => {
        setArticles((prev) => prev.filter((article) => article.id !== articleId));
        setFadingId(null);
      }, 180);
      setConfirmDeleteId(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Xóa bài thất bại');
    } finally {
      setDeletingId(null);
    }
  }, []);

  const createButton = (
    <Link
      to="/create"
      className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-gradient-to-r from-violet-600 to-indigo-600 hover:from-violet-500 hover:to-indigo-500 text-white text-sm font-semibold shadow-lg shadow-violet-600/20 transition-all"
    >
      <span>+</span>
      <span className="hidden sm:inline">Tạo bài mới</span>
      <span className="sm:hidden">Tạo</span>
    </Link>
  );

  return (
    <div className="min-h-screen bg-[#0a0a1a] text-white">
      <div className="fixed inset-0 pointer-events-none">
        <div className="absolute top-0 left-1/4 w-96 h-96 bg-violet-600/8 rounded-full blur-[128px]" />
        <div className="absolute bottom-0 right-1/4 w-96 h-96 bg-indigo-600/8 rounded-full blur-[128px]" />
      </div>

      <AppHeader />

      <main className="relative z-10 max-w-5xl mx-auto px-4 sm:px-6 py-8">
        <div className="mb-6">
          <h1 className="text-2xl font-bold text-white mb-1">Danh sách bài luyện tập</h1>
          <p className="text-sm text-white/40">Chọn một bài đã tạo hoặc tạo bài mới từ audio/video.</p>
        </div>

        {error && (
          <div className="mb-5 rounded-xl border border-red-500/30 bg-red-500/10 px-4 py-3 text-sm text-red-300">
            {error}
          </div>
        )}

        {loading ? (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4" aria-busy="true" role="status" aria-label="Đang tải danh sách bài luyện tập">
            {Array.from({ length: 4 }).map((_, index) => (
              <SkeletonCard key={index} />
            ))}
          </div>
        ) : articles.length === 0 ? (
          <div className="rounded-2xl border border-white/10 bg-white/5 px-6 py-14 text-center">
            <div className="text-5xl mb-4 opacity-60">🎧</div>
            <h2 className="text-xl font-semibold text-white mb-2">Chưa có bài luyện tập nào</h2>
            <p className="text-white/45 text-sm mb-6 max-w-sm mx-auto">
              Tạo bài đầu tiên từ video hoặc file audio của bạn.
            </p>
            {createButton}
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {articles.map((article) => (
              <article
                key={article.id}
                className={`rounded-xl border border-white/10 bg-[#1a1a2e] p-5 transition-all duration-200 hover:border-violet-500/40 hover:shadow-lg hover:shadow-violet-500/10 ${
                  fadingId === article.id ? 'opacity-0 scale-[0.98]' : 'opacity-100 scale-100'
                }`}
              >
                {(() => {
                  const progressKey = `practice_progress_${article.id}`;
                  const rawProgress = localStorage.getItem(progressKey);
                  let progress = null;
                  try {
                    progress = rawProgress ? JSON.parse(rawProgress) : null;
                  } catch (e) {}

                  const completedKey = `practice_completed_${article.id}`;
                  const isCompleted = !!localStorage.getItem(completedKey);

                  return (
                    <>
                      <div className="flex justify-between items-start gap-3 mb-3 min-h-[3.25rem]">
                        <h2 className="line-clamp-2 text-lg font-semibold text-white">
                          {article.title}
                        </h2>
                        {progress && (
                          <span className="text-[10px] font-semibold px-2 py-0.5 rounded border text-amber-300 bg-amber-500/10 border-amber-500/20 whitespace-nowrap self-start mt-1 flex items-center gap-1">
                            <span>🔖</span>
                            {/* segment_count can be 0 — guard against NaN% (FE-15) */}
                            <span>Đang học ({article.segment_count > 0 ? Math.round((progress.segmentIndex / article.segment_count) * 100) : 0}%)</span>
                          </span>
                        )}
                        {isCompleted && !progress && (
                          <span className="text-[10px] font-semibold px-2 py-0.5 rounded border text-emerald-300 bg-emerald-500/10 border-emerald-500/20 whitespace-nowrap self-start mt-1 flex items-center gap-1">
                            <span>✅</span>
                            <span>Đã xong</span>
                          </span>
                        )}
                      </div>

                      <div className="space-y-2 text-sm text-white/50 mb-5">
                        <MetaRow icon="⏱" text={formatDuration(article.duration_seconds)} />
                        <MetaRow icon="▦" text={`${article.segment_count} câu`} />
                        {progress && (
                          <MetaRow icon="📊" text={`Đã học ${progress.segmentIndex}/${article.segment_count} câu`} />
                        )}
                        <MetaRow icon="◷" text={formatDate(article.created_at)} />
                      </div>
                    </>
                  );
                })()}

                <div className="flex items-center gap-2">
                  <button
                    onClick={() => navigate(`/practice/${article.id}`)}
                    className="flex-1 px-4 py-2.5 rounded-xl bg-gradient-to-r from-violet-600 to-indigo-600 hover:from-violet-500 hover:to-indigo-500 text-white text-sm font-semibold transition-all focus:outline-none focus-visible:ring-2 focus-visible:ring-violet-500"
                  >
                    Luyện tập
                  </button>
                  <button
                    onClick={() => setConfirmDeleteId(article.id)}
                    className="w-10 h-10 rounded-xl text-red-400 hover:text-red-300 hover:bg-red-500/10 flex items-center justify-center transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-red-500"
                    title="Xóa bài"
                    aria-label={`Xóa bài: ${article.title}`}
                  >
                    🗑
                  </button>
                </div>

                {confirmDeleteId === article.id && (
                  <div className="mt-4 rounded-xl border border-red-500/20 bg-red-500/10 px-3 py-2 flex items-center gap-2 text-sm">
                    <span className="text-red-200 flex-1">Xóa bài này?</span>
                    <button
                      onClick={() => handleDelete(article.id)}
                      disabled={deletingId === article.id}
                      className="px-3 py-1.5 rounded-lg bg-red-500/20 hover:bg-red-500/30 text-red-200 font-semibold disabled:opacity-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-red-500"
                    >
                      {deletingId === article.id ? 'Đang xóa...' : 'Xác nhận'}
                    </button>
                    <button
                      onClick={() => setConfirmDeleteId(null)}
                      className="px-3 py-1.5 rounded-lg bg-white/5 hover:bg-white/10 text-white/60 focus:outline-none focus-visible:ring-2 focus-visible:ring-violet-500"
                    >
                      Hủy
                    </button>
                  </div>
                )}
              </article>
            ))}
          </div>
        )}
      </main>
    </div>
  );
}

function MetaRow({ icon, text }: { icon: string; text: string }) {
  return (
    <div className="flex items-center gap-2">
      <span className="w-5 text-center text-white/30">{icon}</span>
      <span>{text}</span>
    </div>
  );
}

function SkeletonCard() {
  return (
    <div className="rounded-xl border border-white/10 bg-[#1a1a2e] p-5 overflow-hidden">
      <div className="skeleton-shimmer h-5 rounded bg-white/10 mb-3 w-4/5" />
      <div className="skeleton-shimmer h-5 rounded bg-white/10 mb-6 w-2/3" />
      <div className="space-y-2 mb-5">
        <div className="skeleton-shimmer h-4 rounded bg-white/10 w-28" />
        <div className="skeleton-shimmer h-4 rounded bg-white/10 w-20" />
        <div className="skeleton-shimmer h-4 rounded bg-white/10 w-24" />
      </div>
      <div className="flex gap-2">
        <div className="skeleton-shimmer h-10 rounded-xl bg-white/10 flex-1" />
        <div className="skeleton-shimmer h-10 w-10 rounded-xl bg-white/10" />
      </div>
    </div>
  );
}
