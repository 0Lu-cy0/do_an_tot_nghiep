import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import AppHeader from '../components/AppHeader';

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

/**
 * P2-14 (phần FE): GET /api/practice được backend bổ sung alias
 * camelCase (createdAt, segmentCount, durationSeconds) bên cạnh các
 * trường snake_case cũ. FE ưu tiên camelCase, fallback snake_case cho
 * an toàn, rồi chuẩn hoá về đúng một shape nội bộ ở trên — phần còn
 * lại của trang không cần biết dữ liệu gốc dùng quy ước nào.
 */
interface ArticleListItemRaw {
  id: string;
  title: string;
  created_at?: string;
  createdAt?: string;
  segment_count?: number;
  segmentCount?: number;
  duration_seconds?: number | null;
  durationSeconds?: number | null;
}

function normalizeArticle(raw: ArticleListItemRaw): ArticleListItem {
  return {
    id: raw.id,
    title: raw.title,
    created_at: raw.createdAt ?? raw.created_at ?? '',
    segment_count: raw.segmentCount ?? raw.segment_count ?? 0,
    duration_seconds: raw.durationSeconds ?? raw.duration_seconds ?? null,
  };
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

/**
 * P1-9: trạng thái học của một bài. API danh sách chỉ trả id/title/
 * created_at/segment_count/duration_seconds — KHÔNG có trường nguồn hay
 * trạng thái — nên trạng thái học suy từ localStorage phía client (nơi
 * trang luyện tập vẫn đang ghi tiến độ/hoàn thành). Lọc theo nguồn không
 * làm được phía client; lọc theo trạng thái học thì được.
 */
type LearningStatus =
  | { kind: 'in_progress'; segmentIndex: number; percent: number }
  | { kind: 'completed' }
  | { kind: 'not_started' };

function getLearningStatus(article: ArticleListItem): LearningStatus {
  const rawProgress = localStorage.getItem(`practice_progress_${article.id}`);
  if (rawProgress) {
    try {
      const progress = JSON.parse(rawProgress);
      const segmentIndex = typeof progress?.segmentIndex === 'number' ? progress.segmentIndex : 0;
      // segment_count can be 0 — guard against NaN% (FE-15)
      const percent =
        article.segment_count > 0 ? Math.round((segmentIndex / article.segment_count) * 100) : 0;
      return { kind: 'in_progress', segmentIndex, percent };
    } catch {
      // Tiến độ hỏng → coi như chưa có tiến độ, xét tiếp dấu hoàn thành.
    }
  }
  if (localStorage.getItem(`practice_completed_${article.id}`)) {
    return { kind: 'completed' };
  }
  return { kind: 'not_started' };
}

/** Bỏ dấu + thường hoá để tìm "bai giang" vẫn khớp "Bài giảng". */
function normalizeText(value: string): string {
  return value
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/đ/g, 'd');
}

type SortBy = 'newest' | 'oldest' | 'title';
type StatusFilter = 'all' | LearningStatus['kind'];

const selectClassName =
  'w-full px-3 py-2.5 min-h-[44px] rounded-xl bg-white/5 border border-white/10 text-sm text-white focus:outline-none focus:ring-2 focus:ring-violet-500 focus:border-transparent transition-all [&>option]:bg-[#1a1a2e]';

export default function ListPage() {
  const navigate = useNavigate();
  const [articles, setArticles] = useState<ArticleListItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  // P2-8: lỗi xoá gắn với đúng thẻ bài gây lỗi, không dùng banner đầu
  // trang (danh sách dài thì banner bị cuộn khỏi tầm nhìn, người dùng
  // không hiểu vì sao bài chưa biến mất).
  const [deleteError, setDeleteError] = useState<{ id: string; message: string } | null>(null);
  const [fadingId, setFadingId] = useState<string | null>(null);
  const fadeTimeoutRef = useRef<ReturnType<typeof setTimeout>>();
  const [query, setQuery] = useState('');
  const [sortBy, setSortBy] = useState<SortBy>('newest');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');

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
        });
        if (!res.ok) throw new Error(await readErrorMessage(res, 'Không tải được danh sách bài'));
        const data: ArticleListItemRaw[] = await res.json();
        if (!cancelled) setArticles(data.map(normalizeArticle));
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
    setDeleteError(null);
    try {
      const res = await fetch(`/api/practice/${encodeURIComponent(articleId)}`, {
        method: 'DELETE',
        credentials: 'include',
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
      // P2-8: hiện lỗi ngay tại thẻ bài (dưới hộp xác nhận đang mở) để
      // người dùng thấy đúng bài nào xoá hỏng và thử lại tại chỗ.
      setDeleteError({
        id: articleId,
        message: err instanceof Error ? err.message : 'Xóa bài thất bại',
      });
    } finally {
      setDeletingId(null);
    }
  }, []);

  // Trạng thái học tính một lần cho cả danh sách (dùng cho cả lọc và thẻ bài).
  const statusById = useMemo(() => {
    const map = new Map<string, LearningStatus>();
    for (const article of articles) map.set(article.id, getLearningStatus(article));
    return map;
  }, [articles]);

  const visibleArticles = useMemo(() => {
    const normalizedQuery = normalizeText(query.trim());
    const filtered = articles.filter((article) => {
      if (normalizedQuery && !normalizeText(article.title).includes(normalizedQuery)) {
        return false;
      }
      if (statusFilter !== 'all' && statusById.get(article.id)?.kind !== statusFilter) {
        return false;
      }
      return true;
    });
    const sorted = [...filtered];
    if (sortBy === 'newest') {
      sorted.sort((a, b) => b.created_at.localeCompare(a.created_at));
    } else if (sortBy === 'oldest') {
      sorted.sort((a, b) => a.created_at.localeCompare(b.created_at));
    } else {
      sorted.sort((a, b) => a.title.localeCompare(b.title, 'vi'));
    }
    return sorted;
  }, [articles, query, sortBy, statusFilter, statusById]);

  const createButton = (
    <Link
      to="/create"
      className="inline-flex items-center gap-2 px-4 py-2 min-h-[44px] rounded-xl bg-gradient-to-r from-violet-600 to-indigo-600 hover:from-violet-500 hover:to-indigo-500 text-white text-sm font-semibold shadow-lg shadow-violet-600/20 transition-all shrink-0"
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

      <AppHeader title="Danh sách bài" />

      <main className="relative z-10 max-w-[var(--container-wide)] mx-auto px-4 sm:px-6 py-8">
        {/* P1-9: nút Tạo bài mới LUÔN hiện ở đầu trang, không chỉ khi thư viện rỗng. */}
        <div className="mb-6 flex items-start justify-between gap-4">
          <p className="text-sm text-white/40 pt-2.5">Chọn một bài đã tạo hoặc tạo bài mới từ audio/video.</p>
          {createButton}
        </div>

        {error && (
          <div className="mb-5 rounded-xl border border-red-500/30 bg-red-500/10 px-4 py-3 text-sm text-red-300">
            {error}
          </div>
        )}

        {loading ? (
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4" aria-busy="true" role="status" aria-label="Đang tải danh sách bài luyện tập">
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
          <>
            {/* P1-9: tìm kiếm / sắp xếp / lọc hoàn toàn phía client trên
                dữ liệu danh sách sẵn có (không đổi API). */}
            <div className="mb-5 flex flex-col gap-3 sm:flex-row sm:items-end">
              <div className="flex-1">
                <label htmlFor="library-search" className="block text-xs text-white/50 mb-1.5">
                  Tìm kiếm
                </label>
                <input
                  id="library-search"
                  type="search"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Tìm theo tiêu đề bài…"
                  className="w-full px-4 py-2.5 min-h-[44px] rounded-xl bg-white/5 border border-white/10 text-white placeholder-white/30 focus:outline-none focus:ring-2 focus:ring-violet-500 focus:border-transparent transition-all"
                />
              </div>
              <div className="sm:w-44">
                <label htmlFor="library-status" className="block text-xs text-white/50 mb-1.5">
                  Trạng thái học
                </label>
                <select
                  id="library-status"
                  value={statusFilter}
                  onChange={(e) => setStatusFilter(e.target.value as StatusFilter)}
                  className={selectClassName}
                >
                  <option value="all">Tất cả</option>
                  <option value="in_progress">Đang học</option>
                  <option value="completed">Đã hoàn thành</option>
                  <option value="not_started">Chưa học</option>
                </select>
              </div>
              <div className="sm:w-44">
                <label htmlFor="library-sort" className="block text-xs text-white/50 mb-1.5">
                  Sắp xếp
                </label>
                <select
                  id="library-sort"
                  value={sortBy}
                  onChange={(e) => setSortBy(e.target.value as SortBy)}
                  className={selectClassName}
                >
                  <option value="newest">Mới nhất</option>
                  <option value="oldest">Cũ nhất</option>
                  <option value="title">Tên A–Z</option>
                </select>
              </div>
            </div>

            <p className="text-xs text-white/40 mb-4" aria-live="polite">
              Hiển thị {visibleArticles.length}/{articles.length} bài
            </p>

            {visibleArticles.length === 0 ? (
              <div className="rounded-2xl border border-white/10 bg-white/5 px-6 py-12 text-center">
                <h2 className="text-lg font-semibold text-white mb-2">Không tìm thấy bài nào phù hợp</h2>
                <p className="text-white/45 text-sm mb-6 max-w-sm mx-auto">
                  Thử đổi từ khoá tìm kiếm hoặc bỏ bớt điều kiện lọc.
                </p>
                <button
                  onClick={() => {
                    setQuery('');
                    setStatusFilter('all');
                  }}
                  className="px-4 py-2 min-h-[44px] rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-white/70 hover:text-white text-sm font-semibold transition-colors"
                >
                  Xoá bộ lọc
                </button>
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
                {visibleArticles.map((article) => {
                  const status = statusById.get(article.id) ?? { kind: 'not_started' as const };
                  return (
                    <article
                      key={article.id}
                      className={`rounded-xl border border-white/10 bg-[#1a1a2e] p-5 transition-all duration-200 hover:border-violet-500/40 hover:shadow-lg hover:shadow-violet-500/10 ${
                        fadingId === article.id ? 'opacity-0 scale-[0.98]' : 'opacity-100 scale-100'
                      }`}
                    >
                      <div className="mb-3 min-h-[3.25rem]">
                        {/* C-04 (Đợt C): tiêu đề dài bị line-clamp cắt —
                            title đầy đủ để di chuột xem được toàn bộ. */}
                        <h2 className="line-clamp-2 text-lg font-semibold text-white" title={article.title}>
                          {article.title}
                        </h2>
                      </div>

                      <div className="space-y-2 text-sm text-white/50 mb-4">
                        <MetaRow icon="⏱" text={formatDuration(article.duration_seconds)} />
                        <MetaRow icon="▦" text={`${article.segment_count} câu`} />
                        <MetaRow icon="◷" text={formatDate(article.created_at)} />
                      </div>

                      {/* P1-9/D7: MỘT chỉ số tiến độ duy nhất cho mỗi thẻ —
                          trước đây cùng lúc có huy hiệu % cạnh tiêu đề,
                          dòng "Đã học a/b câu" và huy hiệu "Đã xong". */}
                      {status.kind === 'in_progress' && (
                        <div className="mb-5">
                          <div
                            className="h-1.5 rounded-full bg-white/10 overflow-hidden mb-1.5"
                            role="progressbar"
                            aria-valuenow={status.percent}
                            aria-valuemin={0}
                            aria-valuemax={100}
                            aria-label={`Tiến độ học: ${status.percent}%`}
                          >
                            <div
                              className="h-full rounded-full bg-gradient-to-r from-violet-500 to-indigo-500"
                              style={{ width: `${status.percent}%` }}
                            />
                          </div>
                          <div className="text-xs text-white/50">
                            Đang học · Đã học {status.segmentIndex}/{article.segment_count} câu ({status.percent}%)
                          </div>
                        </div>
                      )}
                      {status.kind === 'completed' && (
                        <div className="mb-5 flex items-center gap-1.5 text-sm font-medium text-emerald-300">
                          <span aria-hidden="true">✅</span>
                          <span>Đã hoàn thành</span>
                        </div>
                      )}

                      <div>
                        <button
                          onClick={() => navigate(`/practice/${article.id}`)}
                          className="w-full px-4 py-2.5 min-h-[44px] rounded-xl bg-gradient-to-r from-violet-600 to-indigo-600 hover:from-violet-500 hover:to-indigo-500 text-white text-sm font-semibold transition-all focus:outline-none focus-visible:ring-2 focus-visible:ring-violet-500"
                        >
                          Luyện tập
                        </button>
                      </div>

                      {/* C-05 (Đợt C): xoá bài là hành động phụ phá huỷ —
                          tách hẳn xuống hàng riêng dưới một đường kẻ mờ,
                          xa nút Luyện tập để hết rủi ro bấm nhầm. Luồng
                          xác nhận tại chỗ dưới thẻ giữ NGUYÊN như cũ. */}
                      <div className="mt-2 flex justify-end border-t border-white/5 pt-2">
                        <button
                          onClick={() => {
                            setConfirmDeleteId(article.id);
                            // Mở xác nhận cho bài khác thì lỗi xoá cũ
                            // (của bài trước) không còn liên quan.
                            setDeleteError((prev) => (prev?.id === article.id ? prev : null));
                          }}
                          className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl px-3 text-sm text-red-400/80 hover:text-red-300 hover:bg-red-500/10 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-red-500"
                          title="Xóa bài"
                          aria-label={`Xóa bài: ${article.title}`}
                        >
                          <span aria-hidden="true">🗑</span>
                          <span>Xoá bài</span>
                        </button>
                      </div>

                      {confirmDeleteId === article.id && (
                        <div className="mt-4 rounded-xl border border-red-500/20 bg-red-500/10 px-3 py-2.5 text-sm">
                          {/* P2-8: chữ xác nhận nêu rõ hậu quả — xoá là
                              vĩnh viễn, không có phục hồi, và tiến độ
                              học của chính bài này cũng mất theo. */}
                          <p className="text-red-200 mb-2">
                            Xoá vĩnh viễn bài này? Toàn bộ tiến độ học của bài cũng sẽ bị xoá và{' '}
                            <span className="font-semibold">không thể hoàn tác</span>.
                          </p>
                          <div className="flex items-center gap-2">
                            <button
                              onClick={() => handleDelete(article.id)}
                              disabled={deletingId === article.id}
                              className="px-3 py-1.5 rounded-lg bg-red-500/20 hover:bg-red-500/30 text-red-200 font-semibold disabled:opacity-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-red-500"
                            >
                              {deletingId === article.id ? 'Đang xóa...' : 'Xác nhận'}
                            </button>
                            <button
                              onClick={() => {
                                setConfirmDeleteId(null);
                                setDeleteError((prev) => (prev?.id === article.id ? null : prev));
                              }}
                              className="px-3 py-1.5 rounded-lg bg-white/5 hover:bg-white/10 text-white/60 focus:outline-none focus-visible:ring-2 focus-visible:ring-violet-500"
                            >
                              Hủy
                            </button>
                          </div>
                        </div>
                      )}

                      {/* P2-8: lỗi xoá hiện ngay tại thẻ bài thay vì
                          banner đầu trang. */}
                      {deleteError?.id === article.id && (
                        <p className="mt-2 text-xs text-red-400" role="alert">
                          {deleteError.message}
                        </p>
                      )}
                    </article>
                  );
                })}
              </div>
            )}
          </>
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
      <div className="skeleton-shimmer h-10 rounded-xl bg-white/10 w-full" />
      <div className="mt-2 flex justify-end border-t border-white/5 pt-2">
        <div className="skeleton-shimmer h-9 w-24 rounded-xl bg-white/10" />
      </div>
    </div>
  );
}
