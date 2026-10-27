import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import AppHeader from '../components/AppHeader';
import ArticleExportButtons from '../components/ArticleExportButtons';
import ContextRail, { type ContextRailContinueItem } from '../components/ContextRail';
import DifficultyBadges from '../components/DifficultyBadges';
import { getNextSuggestion, type NextSuggestion } from '../services/practiceArticles';
import { hasTypedFrontier } from '../services/practiceProgress';
import { updateVocabSettings } from '../services/vocab';
import type { ArticleDifficultyInfo } from '../types';
import { primaryButtonClassName } from '../components/ui/Button';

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
  /** TT-04: độ khó + phán quyết do backend cộng vào (mục 6.1);
   *  null khi bài chưa tính được hồ sơ ở lần đọc này. */
  difficulty: ArticleDifficultyInfo | null;
  /** Tiến trình theo tài khoản (migration 032) do backend cộng
   *  vào: null khi bài chưa từng học trên BẤT KỲ thiết bị nào.
   *  B2/B10: summary nay gộp hai mode dấu câu (vị trí xa nhất) và
   *  mang thêm wordIndex để thẻ phân biệt "đã mở, chưa gõ" với
   *  "đang học" theo frontier đã gõ. */
  progress: { segmentIndex: number; wordIndex: number; completed: boolean } | null;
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
  difficulty?: ArticleDifficultyInfo | null;
  progress?: { segmentIndex: number; wordIndex?: number; completed: boolean } | null;
}

function normalizeArticle(raw: ArticleListItemRaw): ArticleListItem {
  return {
    id: raw.id,
    title: raw.title,
    created_at: raw.createdAt ?? raw.created_at ?? '',
    segment_count: raw.segmentCount ?? raw.segment_count ?? 0,
    duration_seconds: raw.durationSeconds ?? raw.duration_seconds ?? null,
    difficulty: raw.difficulty ?? null,
    // wordIndex vắng (server cũ) → 0: frontier (n,0) vẫn kết luận
    // đúng cho mọi n ≥ 1; riêng (0, vắng) sẽ đọc là "đã mở" —
    // chấp nhận được ở đường dự phòng, server hiện tại luôn gửi.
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

function formatDate(isoString: string): string {
  const d = new Date(isoString);
  return d.toLocaleDateString('vi-VN', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  });
}

/**
 * Trạng thái học của một bài — từ trường progress của API danh
 * sách (tiến trình theo tài khoản, migration 032). Trước đợt
 * 2026-10-26 trạng thái suy từ localStorage của chính trình
 * duyệt đang xem (ghi chú P1-9 cũ) nên học ở thiết bị khác là
 * thẻ hiện 0% — nay server là nguồn sự thật cho mọi thiết bị.
 */
type LearningStatus =
  | { kind: 'in_progress'; segmentIndex: number; percent: number }
  | { kind: 'opened' }
  | { kind: 'completed' }
  | { kind: 'not_started' };

function getLearningStatus(article: ArticleListItem): LearningStatus {
  const progress = article.progress;
  if (progress?.completed) {
    return { kind: 'completed' };
  }
  if (progress) {
    // B10: có tiến trình nhưng frontier vẫn (0,0) = mới mở bài,
    // chưa gõ câu nào (kể cả buổi nghe-thuần) → 'opened', không
    // phải "Đang học · 0%". in_progress chỉ khi frontier đã gõ
    // vượt (0,0) — cùng định nghĩa hasTypedFrontier với modal
    // Học tiếp ở PracticePage.
    if (!hasTypedFrontier(progress)) {
      return { kind: 'opened' };
    }
    const segmentIndex = progress.segmentIndex;
    // segment_count can be 0 — guard against NaN% (FE-15)
    const percent =
      article.segment_count > 0 ? Math.round((segmentIndex / article.segment_count) * 100) : 0;
    return { kind: 'in_progress', segmentIndex, percent };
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
  'w-full px-3 py-2.5 min-h-[44px] rounded-xl bg-white/5 border border-white/10 text-sm text-white focus:outline-none focus:ring-2 focus:ring-[var(--ring)] focus:border-transparent transition-all [&>option]:bg-[var(--surface-raised)]';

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
  // TT-04: dải gợi ý "bài vừa sức tiếp theo" + chọn nhanh trình độ.
  const [suggestions, setSuggestions] = useState<NextSuggestion[]>([]);
  const [levelPickerOpen, setLevelPickerOpen] = useState(false);
  const [levelSaveState, setLevelSaveState] = useState<'idle' | 'saving' | 'error'>('idle');

  // Clear the pending fade-out timeout on unmount (FE-15)
  useEffect(() => {
    return () => {
      if (fadeTimeoutRef.current) clearTimeout(fadeTimeoutRef.current);
    };
  }, []);

  const fetchArticleList = useCallback(async (): Promise<ArticleListItem[]> => {
    const res = await fetch('/api/practice', {
      credentials: 'include',
    });
    if (!res.ok) throw new Error(await readErrorMessage(res, 'Không tải được danh sách bài'));
    const data: ArticleListItemRaw[] = await res.json();
    return data.map(normalizeArticle);
  }, []);

  useEffect(() => {
    let cancelled = false;

    async function fetchArticles() {
      try {
        const items = await fetchArticleList();
        if (!cancelled) setArticles(items);
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'Không tải được danh sách bài');
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }

    fetchArticles();
    void getNextSuggestion().then((items) => {
      if (!cancelled) setSuggestions(items);
    });
    return () => {
      cancelled = true;
    };
  }, [fetchArticleList]);

  // TT-04: phán quyết trên mọi thẻ phụ thuộc cấp hiệu lực — sau khi
  // người dùng khai báo trình độ, nạp lại cả danh sách lẫn gợi ý để
  // huy hiệu phán quyết khớp cấp mới ngay trong phiên này.
  const reloadLibrary = useCallback(async () => {
    try {
      const [items, next] = await Promise.all([fetchArticleList(), getNextSuggestion()]);
      setArticles(items);
      setSuggestions(next);
    } catch {
      // Nạp lại sau khi đổi trình độ là lớp phụ trợ: lỗi thì giữ
      // nguyên dữ liệu đang hiện (lần tải trang sau sẽ đúng).
    }
  }, [fetchArticleList]);

  const handlePickLevel = useCallback(
    async (level: string) => {
      setLevelSaveState('saving');
      try {
        await updateVocabSettings({ currentLevel: level });
        setLevelSaveState('idle');
        setLevelPickerOpen(false);
        await reloadLibrary();
      } catch {
        setLevelSaveState('error');
      }
    },
    [reloadLibrary]
  );

  // Cấp hiệu lực + nguồn của nó: lấy từ bất kỳ payload difficulty
  // nào (mọi payload trong cùng một response dùng chung một cấp
  // hiệu lực của người đọc).
  const levelInfo = useMemo<ArticleDifficultyInfo | null>(() => {
    for (const a of articles) if (a.difficulty) return a.difficulty;
    return suggestions[0]?.difficulty ?? null;
  }, [articles, suggestions]);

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

  // Da-4 chặng 1 (7.3b): bài frontier cho khối "Học tiếp" của
  // ContextRail — bài đang học (frontier đã gõ vượt (0,0), chưa
  // hoàn thành) có tiến trình xa nhất; hoà thì % cao hơn thắng,
  // rồi tới bài mới tạo hơn. Cùng định nghĩa trạng thái với thẻ
  // (statusById) và modal Học tiếp (B10) — không tính lại khác đi.
  const continueItem = useMemo<ContextRailContinueItem | null>(() => {
    let best: { article: ArticleListItem; segmentIndex: number; percent: number } | null =
      null;
    for (const article of articles) {
      const st = statusById.get(article.id);
      if (!st || st.kind !== 'in_progress') continue;
      if (
        !best ||
        st.segmentIndex > best.segmentIndex ||
        (st.segmentIndex === best.segmentIndex && st.percent > best.percent) ||
        (st.segmentIndex === best.segmentIndex &&
          st.percent === best.percent &&
          article.created_at > best.article.created_at)
      ) {
        best = { article, segmentIndex: st.segmentIndex, percent: st.percent };
      }
    }
    return best
      ? {
          articleId: best.article.id,
          title: best.article.title,
          segmentIndex: best.segmentIndex,
          segmentCount: best.article.segment_count,
          percent: best.percent,
        }
      : null;
  }, [articles, statusById]);

  const visibleArticles = useMemo(() => {
    const normalizedQuery = normalizeText(query.trim());
    const filtered = articles.filter((article) => {
      if (normalizedQuery && !normalizeText(article.title).includes(normalizedQuery)) {
        return false;
      }
      if (statusFilter !== 'all') {
        const kind = statusById.get(article.id)?.kind;
        // B10: 'opened' (đã mở · chưa gõ) tính vào nhóm "Chưa học"
        // khi lọc — nhãn trên thẻ vẫn riêng, chỉ nhóm lọc là gộp.
        const matches =
          statusFilter === 'not_started'
            ? kind === 'not_started' || kind === 'opened'
            : kind === statusFilter;
        if (!matches) return false;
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
      className={`inline-flex items-center gap-2 px-4 py-2 min-h-[44px] rounded-xl text-sm font-semibold shrink-0 ${primaryButtonClassName}`}
    >
      <span>+</span>
      <span className="hidden sm:inline">Tạo bài mới</span>
      <span className="sm:hidden">Tạo</span>
    </Link>
  );

  return (
    <div className="min-h-screen bg-[var(--bg)] text-white">
      <div className="fixed inset-0 pointer-events-none">
        <div className="absolute top-0 left-1/4 w-96 h-96 bg-[color-mix(in_srgb,var(--accent)_7%,transparent)] rounded-full blur-[128px]" />
        <div className="absolute bottom-0 right-1/4 w-96 h-96 bg-white/[0.04] rounded-full blur-[128px]" />
      </div>

      <AppHeader title="Danh sách bài" />

      <main className="relative z-10 max-w-[var(--container-content)] mx-auto px-4 sm:px-6 py-8">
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
          <div className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,280px),1fr))] gap-4" aria-busy="true" role="status" aria-label="Đang tải danh sách bài luyện tập">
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
                  className="w-full px-4 py-2.5 min-h-[44px] rounded-xl bg-white/5 border border-white/10 text-white placeholder-white/30 focus:outline-none focus:ring-2 focus:ring-[var(--ring)] focus:border-transparent transition-all"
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

            {/* TT-04 (mục 7.2): khi cấp hiệu lực CHƯA do người dùng
                tự khai báo, nói rõ nó đang là ước lượng và mời khai
                báo ngay tại chỗ — phán quyết "hợp trình độ" chỉ đáng
                tin khi cấp hiệu lực là thật. */}
            {levelInfo && levelInfo.levelSource !== 'declared' && (
              <div className="mb-4 rounded-2xl border border-white/10 bg-white/5 px-4 py-3">
                <p className="text-sm text-white/60">
                  Trình độ hiện tại của bạn đang được ước lượng là{' '}
                  <span className="font-semibold text-white">{levelInfo.effectiveLevel}</span>
                  {levelInfo.levelSource === 'derived'
                    ? ' từ tiến độ học từ của bạn'
                    : ''}{' '}
                  — cho chúng tôi biết trình độ của bạn để gợi ý chính xác hơn.{' '}
                  <button
                    type="button"
                    onClick={() => setLevelPickerOpen((v) => !v)}
                    aria-expanded={levelPickerOpen}
                    className="font-semibold text-[var(--accent)] underline decoration-[color-mix(in_srgb,var(--accent)_40%,transparent)] underline-offset-2 hover:text-[#FFB59F]"
                  >
                    Chọn trình độ của bạn
                  </button>
                </p>
                {levelPickerOpen && (
                  <div className="mt-3">
                    <div className="flex flex-wrap gap-2" role="group" aria-label="Chọn trình độ của bạn">
                      {['A1', 'A2', 'B1', 'B2', 'C1', 'C2'].map((level) => (
                        <button
                          key={level}
                          type="button"
                          disabled={levelSaveState === 'saving'}
                          onClick={() => void handlePickLevel(level)}
                          className="min-h-[44px] rounded-lg border border-white/10 bg-white/5 px-4 py-2 text-sm font-semibold text-white/70 transition-colors hover:bg-[var(--accent-soft)] hover:text-[var(--accent)] disabled:opacity-50"
                        >
                          {level}
                        </button>
                      ))}
                    </div>
                    {levelSaveState === 'saving' && (
                      <p className="mt-2 text-xs text-white/45">Đang lưu trình độ…</p>
                    )}
                    {levelSaveState === 'error' && (
                      <p role="alert" className="mt-2 text-xs text-red-300">
                        Không lưu được trình độ. Thử lại sau.
                      </p>
                    )}
                  </div>
                )}
              </div>
            )}

            {/* TT-04 (mục 7.2): dải gợi ý ở đầu thư viện — chỉ hiện
                khi có ít nhất một bài phán quyết 'fit'; rỗng thì ẩn
                hẳn, không chừa khung trống. */}
            {suggestions.length > 0 && (
              <section
                aria-label="Gợi ý bài tiếp theo"
                className="rounded-2xl border border-emerald-400/20 bg-emerald-400/5 p-4"
              >
                <h2 className="mb-3 text-sm font-semibold text-emerald-200">
                  Bài hợp trình độ của bạn — học tiếp
                </h2>
                <div className="space-y-2">
                  {suggestions.map((s) => (
                    <button
                      key={s.articleId}
                      type="button"
                      onClick={() => navigate(`/practice/${s.articleId}`)}
                      className="flex w-full flex-wrap items-center gap-x-3 gap-y-1.5 rounded-xl border border-white/10 bg-[var(--surface-raised)] px-4 py-3 text-left transition-colors hover:border-emerald-400/40"
                    >
                      <span className="min-w-0 flex-1 truncate text-sm font-medium text-white">
                        {s.title}
                      </span>
                      <DifficultyBadges difficulty={s.difficulty} />
                    </button>
                  ))}
                </div>
              </section>
            )}

            {/* Da-4 chặng 1 (7.3b): vùng nội dung thành hai vùng ở
                ≥xl — cột chính (lưới thẻ) + ContextRail phải 320px
                sticky, gap 32px; dưới xl rail xếp thành dải ngang
                TRÊN lưới (thứ tự flex). Khoảng từ vùng đầu trang
                (lọc/gợi ý) xuống vùng nội dung là --space-section
                theo thang 7.2. Lưới thẻ: bỏ bậc cột theo viewport
                (1/2/3/4 cũ) sang auto-fill minmax(280px,1fr) — số
                cột tự theo bề rộng cột chính THẬT (rail hiện thì
                cột chính hẹp lại, hết cảnh 4 cột ~200px ở nav trái
                + rail); thẻ giữ nguyên nội dung/hành vi, gap lưới
                16px theo H1. Cột tối thiểu 240px → 280px ở vòng 2
                thẻ gần vuông (2026-10-27): khung nội dung tối đa
                1232px, có rail cột chính còn 880px vẫn đủ 3 cột
                ~282px (3×280+2×16=872 ≤ 880) nên không tràn,
                không phải lùi xuống 260px; thẻ ngang hơn đưa tỉ
                lệ cao/ngang về ≤1,10. */}
            <div className="mt-[var(--space-section)] flex flex-col gap-6 xl:flex-row xl:gap-8">
              <ContextRail continueItem={continueItem} />
              <div className="order-2 min-w-0 flex-1 xl:order-1">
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
              <div className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,280px),1fr))] gap-4">
                {visibleArticles.map((article) => {
                  const status = statusById.get(article.id) ?? { kind: 'not_started' as const };
                  return (
                    <article
                      key={article.id}
                      className={`flex h-full flex-col rounded-xl border border-white/10 bg-[var(--surface-raised)] p-5 transition-all duration-200 hover:border-[color-mix(in_srgb,var(--accent)_40%,transparent)] hover:shadow-lg hover:shadow-black/30 ${
                        fadingId === article.id ? 'opacity-0 scale-[0.98]' : 'opacity-100 scale-100'
                      }`}
                    >
                      {/* Thẻ gần vuông (user 2026-10-27): các tầng
                          của thẻ nén theo thang 8px (khoảng 8px giữa
                          các tầng). Vòng 2 BỎ khối dự trữ 2 dòng của
                          tiêu đề (min-h 3.5rem ở vòng 1): thẻ có tiêu
                          đề 1 dòng tự ngắn đi 28px — hàng thẻ vẫn đều
                          nhau vì lưới grid kéo thẻ h-full theo thẻ
                          cao nhất hàng và hàng nút có mt-auto ghim
                          xuống đáy, phần chênh chỉ dồn thành khoảng
                          trống trên hàng nút của thẻ ngắn. */}
                      <div className="mb-2">
                        {/* C-04 (Đợt C): tiêu đề dài bị line-clamp cắt —
                            title đầy đủ để di chuột xem được toàn bộ. */}
                        <h2 className="font-serif line-clamp-2 text-lg font-semibold text-white" title={article.title}>
                          {article.title}
                        </h2>
                      </div>

                      {/* Meta gộp MỘT hàng nhỏ: thời lượng · số câu ·
                          ngày tạo (bỏ cột icon của MetaRow cũ để
                          hàng luôn vừa một dòng ở khổ thẻ 280px+). */}
                      <div className="mb-2 flex items-center gap-1.5 overflow-hidden whitespace-nowrap text-xs text-white/50">
                        <span>{formatDuration(article.duration_seconds)}</span>
                        <span aria-hidden="true" className="text-white/25">·</span>
                        <span>{article.segment_count} câu</span>
                        <span aria-hidden="true" className="text-white/25">·</span>
                        <span className="truncate">{formatDate(article.created_at)}</span>
                      </div>

                      {/* TT-04 (mục 7.1): hàng huy hiệu độ khó ngay
                          dưới hàng meta của thẻ bài — biến thể
                          compact (cỡ chữ/đệm nhỏ, nhãn giữ nguyên)
                          để cả cụm nằm gọn một hàng. */}
                      {article.difficulty && (
                        <div className="mb-2">
                          <DifficultyBadges difficulty={article.difficulty} compact />
                        </div>
                      )}

                      {/* P1-9/D7: MỘT chỉ số tiến độ duy nhất cho mỗi thẻ —
                          trước đây cùng lúc có huy hiệu % cạnh tiêu đề,
                          dòng "Đã học a/b câu" và huy hiệu "Đã xong". */}
                      {/* Đợt APP-LAYOUT 2026-10-26: vùng trạng thái
                          có chiều cao dự trữ tối thiểu — thẻ "chưa
                          học" (không có khối trạng thái nào) không còn
                          hụt chiều cao so với thẻ đang học/đã xong;
                          kèm flex-col + mt-auto ở nút dưới, các thẻ
                          trong cùng hàng đều nhau, hết đáy trống lệch.
                          Thẻ gần vuông 2026-10-27: chiều dự trữ giảm
                          2.75rem → 2rem vì trạng thái nay là nhãn một
                          hàng + thanh tiến độ MỎNG (h-1) ngay dưới
                          nhãn; dấu tiến độ vẫn luôn hiện trên bề mặt
                          thẻ (không giấu vào hover). */}
                      <div className="mb-2 min-h-[2rem]">
                      {status.kind === 'in_progress' && (
                        <div>
                          {/* Vòng 2 thẻ gần vuông: nhãn trạng thái
                              khoá MỘT dòng tuyệt đối — truncate cắt
                              phần chữ khi chật, chuỗi đầy đủ giữ ở
                              title (di chuột đọc được toàn bộ). */}
                          <div
                            className="mb-1 w-fit max-w-full truncate rounded-full bg-[var(--accent-soft)] px-2 py-0.5 text-xs font-medium text-[var(--accent)]"
                            title={`Đang học · Đã học ${status.segmentIndex}/${article.segment_count} câu (${status.percent}%)`}
                          >
                            Đang học · Đã học {status.segmentIndex}/{article.segment_count} câu ({status.percent}%)
                          </div>
                          <div
                            className="h-1 overflow-hidden rounded-full bg-white/10"
                            role="progressbar"
                            aria-valuenow={status.percent}
                            aria-valuemin={0}
                            aria-valuemax={100}
                            aria-label={`Tiến độ học: ${status.percent}%`}
                          >
                            <div
                              className="h-full rounded-full bg-[var(--accent)]"
                              style={{ width: `${status.percent}%` }}
                            />
                          </div>
                        </div>
                      )}
                      {status.kind === 'opened' && (
                        <div className="flex w-fit max-w-full items-center gap-1.5 whitespace-nowrap rounded-full bg-white/10 px-2.5 py-1 text-xs text-[var(--text-muted)]">
                          <span aria-hidden="true">📖</span>
                          <span className="truncate" title="Đã mở · chưa gõ câu nào">Đã mở · chưa gõ câu nào</span>
                        </div>
                      )}
                      {status.kind === 'completed' && (
                        <div className="flex items-center gap-1.5 whitespace-nowrap text-xs font-medium text-emerald-300">
                          <span aria-hidden="true">✅</span>
                          <span className="truncate" title="Đã hoàn thành">Đã hoàn thành</span>
                        </div>
                      )}
                      </div>

                      {/* Hàng hành động DUY NHẤT (thẻ gần vuông
                          2026-10-27): Luyện tập (primary có mép,
                          flex-1, cao 40px) + hai nút xuất PDF/Word
                          dạng xs (icon + nhãn ngắn, aria-label đầy
                          đủ) cùng hàng — thay cho hai hàng xếp chồng
                          trước đây. Hàng xoá bên dưới giữ nguyên,
                          tách khỏi hàng này như cũ. Vòng 2: nhãn
                          "Luyện tập" khoá whitespace-nowrap + sàn
                          min-w 6rem và gap hàng thu còn 1.5 — ở cột
                          hẹp nhất 280px (ruột 240px) hai nút xuất
                          xs chiếm ~127px, nút chính còn ~101px,
                          đủ một dòng cho nhãn (~90px gồm đệm px-3),
                          hết cảnh nhãn ngắt "Luyện/tập" như vòng 1
                          ở cột 240px (nút chính chỉ còn ~47px). */}
                      <div className="mt-auto flex items-center gap-1.5">
                        <button
                          onClick={() => navigate(`/practice/${article.id}`)}
                          className={`h-10 min-h-[40px] min-w-[6rem] flex-1 whitespace-nowrap rounded-xl px-3 text-sm font-semibold focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ring)] ${primaryButtonClassName}`}
                        >
                          Luyện tập
                        </button>
                        <ArticleExportButtons articleId={article.id} title={article.title} size="xs" />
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
                              className="px-3 py-1.5 rounded-lg bg-white/5 hover:bg-white/10 text-white/60 focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ring)]"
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
              </div>
            </div>
          </>
        )}
      </main>
    </div>
  );
}

function SkeletonCard() {
  // Khung chờ khớp cấu trúc thẻ gần vuông: tiêu đề 2 dòng, meta
  // một hàng, huy hiệu một hàng, trạng thái nhãn + thanh mỏng,
  // hàng hành động duy nhất, hàng xoá. (Khung chờ vẫn vẽ sẵn 2
  // thanh tiêu đề như thẻ có tiêu đề dài — chỉ là hình chờ, không
  // cần khối dự trữ min-h như thẻ thật vòng 1.)
  return (
    <div className="rounded-xl border border-white/10 bg-[var(--surface-raised)] p-5 overflow-hidden">
      <div className="mb-2">
        <div className="skeleton-shimmer h-5 rounded bg-white/10 mb-2 w-4/5" />
        <div className="skeleton-shimmer h-5 rounded bg-white/10 w-2/3" />
      </div>
      <div className="skeleton-shimmer h-3.5 rounded bg-white/10 mb-2 w-44" />
      <div className="skeleton-shimmer h-5 rounded bg-white/10 mb-2 w-52" />
      <div className="mb-2 min-h-[2rem]">
        <div className="skeleton-shimmer h-4 rounded-full bg-white/10 mb-1 w-40" />
        <div className="skeleton-shimmer h-1 rounded-full bg-white/10 w-full" />
      </div>
      <div className="flex items-center gap-1.5">
        <div className="skeleton-shimmer h-10 rounded-xl bg-white/10 flex-1" />
        <div className="skeleton-shimmer h-10 w-14 rounded-lg bg-white/10" />
        <div className="skeleton-shimmer h-10 w-14 rounded-lg bg-white/10" />
      </div>
      <div className="mt-2 flex justify-end border-t border-white/5 pt-2">
        <div className="skeleton-shimmer h-9 w-24 rounded-xl bg-white/10" />
      </div>
    </div>
  );
}
