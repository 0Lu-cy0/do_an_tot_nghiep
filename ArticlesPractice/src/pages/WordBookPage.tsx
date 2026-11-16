import { useCallback, useEffect, useRef, useState } from 'react';
import { Tabs } from '@base-ui/react/tabs';
import { Link, useSearchParams } from 'react-router-dom';
import { toast } from 'sonner';
import AppHeader from '../components/AppHeader';
import EmptyState from '../components/ui/EmptyState';
import { WordRowSkeleton } from '../components/ui/Skeleton';
import { useAutoAnimateSafe } from '../hooks/useAutoAnimateSafe';
import WordLookup from '../components/WordLookup';
import WordTagChips from '../components/vocab/WordTagChips';
import { CefrBadge } from '../components/dictionary/DictionaryExtras';
import type { CefrLevel } from '../types';
import {
  enqueueWord,
  getToday,
  getWords,
  setWordMastered,
  setWordSaved,
  type VocabBook,
  type VocabBookItem,
  type VocabToday,
} from '../services/vocab';

/**
 * Trang sổ từ (TT-01 đợt 3, route /learn/words): 4 lát cắt của cùng
 * bảng thẻ theo định nghĩa 5.3 — Đã lưu / Từ hay sai / Đã thuộc /
 * Đang học. Sổ là cửa sổ nhìn vào hệ học, không phải danh sách quản
 * lý tay: Từ hay sai tự sinh từ số lần sai, Đã thuộc giữ nguyên thẻ
 * và lịch (bỏ thuộc là khôi phục đúng lịch cũ).
 */

const BOOK_TABS: Array<{ book: VocabBook; label: string }> = [
  { book: 'saved', label: 'Đã lưu' },
  { book: 'wrong', label: 'Từ hay sai' },
  { book: 'mastered', label: 'Đã thuộc' },
  { book: 'learning', label: 'Đang học' },
];

const STATE_LABELS: Record<string, string> = {
  NEW: 'Mới',
  LEARNING: 'Đang học',
  REVIEWING: 'Đang ôn',
  MASTERED: 'Đã thuộc',
};

const PAGE_SIZE = 50;

function isBook(value: string | null): value is VocabBook {
  return value === 'saved' || value === 'wrong' || value === 'mastered' || value === 'learning';
}

function formatDue(dueAt: string | null): string | null {
  if (!dueAt) return null;
  const d = new Date(dueAt);
  if (Number.isNaN(d.getTime())) return null;
  return d.toLocaleDateString('vi-VN', { day: '2-digit', month: '2-digit', year: 'numeric' });
}

export default function WordBookPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const bookParam = searchParams.get('book');
  const book: VocabBook = isBook(bookParam) ? bookParam : 'saved';

  const [items, setItems] = useState<VocabBookItem[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [busyWord, setBusyWord] = useState<string | null>(null);
  const [enqueued, setEnqueued] = useState<Set<string>>(new Set());
  const [lookupWord, setLookupWord] = useState<string | null>(null);
  const [lookupPos, setLookupPos] = useState<{ x: number; y: number } | null>(null);
  // Dải đếm theo trạng thái ở đầu trang (Da-4 chặng 3, 7.3e) —
  // số thật từ getToday (cùng nguồn với trang Học từ). Tải lỗi
  // thì ẩn dải, không chặn trang.
  const [todayCounts, setTodayCounts] = useState<VocabToday | null>(null);
  const requestSeq = useRef(0);
  // ĐỢT 2 — BIG UPDATE (bản thử 2026-11-13): AutoAnimate cho danh
  // sách từ của sổ — lọc/bỏ lưu làm hàng từ thêm/bớt, trượt nhẹ
  // thay vì nhảy cứng. Qua hook gác cổng WAAPI (không WAAPI thì
  // đứng yên như cũ). KHÔNG áp cho phiên học đang gõ.
  const wordListRef = useAutoAnimateSafe<HTMLUListElement>();

  useEffect(() => {
    let cancelled = false;
    getToday()
      .then((t) => {
        if (!cancelled) setTodayCounts(t);
      })
      .catch(() => {
        if (!cancelled) setTodayCounts(null);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const loadPage = useCallback(
    async (targetBook: VocabBook, targetPage: number, append: boolean) => {
      const seq = ++requestSeq.current;
      if (append) setLoadingMore(true);
      else setLoading(true);
      try {
        const res = await getWords(targetBook, targetPage, PAGE_SIZE);
        if (requestSeq.current !== seq) return;
        setItems((prev) => (append ? [...prev, ...res.items] : res.items));
        setTotal(res.total);
        setPage(res.page);
        setError(null);
      } catch {
        if (requestSeq.current !== seq) return;
        setError('Không tải được sổ từ. Vui lòng thử lại.');
      } finally {
        if (requestSeq.current === seq) {
          setLoading(false);
          setLoadingMore(false);
        }
      }
    },
    []
  );

  useEffect(() => {
    setQuery('');
    void loadPage(book, 1, false);
  }, [book, loadPage]);

  const switchBook = (next: VocabBook) => {
    setSearchParams(next === 'saved' ? {} : { book: next }, { replace: true });
  };

  const handleToggleSaved = async (item: VocabBookItem) => {
    if (busyWord) return;
    setBusyWord(item.word);
    const next = await setWordSaved(item.word, !item.isSaved);
    setBusyWord(null);
    if (next === null) {
      toast.error('Không cập nhật được trạng thái lưu. Vui lòng thử lại.');
      return;
    }
    if (book === 'saved' && next === false) {
      setItems((prev) => prev.filter((i) => i.word !== item.word));
      setTotal((t) => Math.max(0, t - 1));
    } else {
      setItems((prev) => prev.map((i) => (i.word === item.word ? { ...i, isSaved: next } : i)));
    }
  };

  const handleToggleMastered = async (item: VocabBookItem) => {
    if (busyWord) return;
    const target = item.learningState !== 'MASTERED';
    setBusyWord(item.word);
    const result = await setWordMastered(item.word, target);
    setBusyWord(null);
    if (result === null) {
      toast.error('Không cập nhật được trạng thái đã thuộc. Vui lòng thử lại.');
      return;
    }
    toast.success(
      target
        ? `Đã đánh dấu “${item.word}” là đã thuộc — từ sẽ không vào phiên học nữa.`
        : `Đã bỏ đánh dấu thuộc cho “${item.word}” — từ quay lại lịch ôn cũ.`
    );
    // Đổi trạng thái thuộc làm từ nhảy giữa các sổ — nạp lại sổ hiện tại.
    void loadPage(book, 1, false);
  };

  const handleEnqueue = async (item: VocabBookItem) => {
    if (busyWord || enqueued.has(item.word)) return;
    setBusyWord(item.word);
    const ok = await enqueueWord(item.word);
    setBusyWord(null);
    if (ok) {
      setEnqueued((prev) => new Set(prev).add(item.word));
      toast.success(`Đã đưa “${item.word}” vào hàng đợi — từ sẽ xuất hiện trong phiên học tiếp theo.`);
    } else {
      toast.error('Không đưa được từ vào phiên học. Vui lòng thử lại.');
    }
  };

  const openLookup = (word: string, e: React.MouseEvent) => {
    setLookupWord(word);
    setLookupPos({ x: e.clientX, y: e.clientY });
  };

  const visibleItems = query.trim()
    ? items.filter((i) => i.word.toLowerCase().includes(query.trim().toLowerCase()))
    : items;
  const hasMore = items.length < total;

  return (
    <div className="min-h-screen bg-[var(--bg)] text-white">
      <div className="pointer-events-none fixed inset-0">
        <div className="absolute left-1/4 top-0 h-96 w-96 rounded-full bg-[color-mix(in_srgb,var(--accent)_7%,transparent)] blur-[128px]" />
        <div className="absolute bottom-0 right-1/4 h-96 w-96 rounded-full bg-white/[0.04] blur-[128px]" />
      </div>

      <AppHeader title="Sổ từ" showBackButton />

      <main className="relative z-10 mx-auto max-w-[var(--container-content)] px-4 py-8 sm:px-6">
        <div className="mb-6 max-w-3xl">
          {/* ĐỢT 2 — RÀ SOÁT UI/UX (P3): tiêu đề trang dùng font-display (Space Grotesk) theo vai trò Specs giao, thay Inter thuần */}
          <h1 className="font-display text-2xl font-bold">Sổ từ của bạn</h1>
          <p className="mt-1 text-sm text-white/60">
            Bốn sổ là bốn lát cắt của cùng một hệ học: từ hay sai tự vào sổ khi bạn gõ sai,
            đã thuộc vẫn giữ nguyên lịch ôn để bỏ thuộc là khôi phục đúng lịch cũ.
          </p>
        </div>

        <div className="mb-5 flex flex-wrap items-center gap-3">
          {/* ĐỢT 3 — BIG UPDATE: tab chọn sổ chuyển sang Base UI
              Tabs (roving tabindex + phím mũi tên + aria-selected
              do Base UI lo; vùng nội dung chung dưới danh sách
              không tách panel riêng như thiết kế hiện tại). State
              `book` + switchBook giữ nguyên; hình giữ nguyên. */}
          <Tabs.Root
            value={book}
            onValueChange={(value) => switchBook(value as VocabBook)}
          >
            <Tabs.List className="flex flex-wrap gap-2" aria-label="Chọn sổ từ">
              {BOOK_TABS.map((tab) => {
                const active = book === tab.book;
                return (
                  <Tabs.Tab
                    key={tab.book}
                    value={tab.book}
                    className={`min-h-[44px] rounded-lg border px-4 py-2 text-sm font-semibold transition-colors ${
                      active
                        ? 'border-[color-mix(in_srgb,var(--accent)_35%,transparent)] bg-[var(--accent-soft)] text-[var(--accent)]'
                        : 'border-white/10 bg-white/5 text-white/55 hover:bg-white/10 hover:text-white/85'
                    }`}
                  >
                    {tab.label}
                  </Tabs.Tab>
                );
              })}
            </Tabs.List>
          </Tabs.Root>
          <div className="ml-auto w-full sm:w-64">
            <label htmlFor="wordbook-search" className="sr-only">
              Tìm từ trong các từ đã tải
            </label>
            <input
              id="wordbook-search"
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Tìm từ đã tải…"
              className="min-h-[44px] w-full rounded-xl border border-white/10 bg-white/5 px-4 py-2.5 text-sm text-white placeholder-white/30 transition-all focus:border-transparent focus:outline-hidden focus:ring-2 focus:ring-[var(--ring)]"
            />
          </div>
        </div>

        {/* Dải đếm theo trạng thái (Da-4 chặng 3, 7.3e — khuôn
            hàng-đợi): chỉ các số có nguồn thật ở client từ
            getToday — đến hạn hôm nay (dueCount) + counts của ba
            sổ. Trạng thái "Mới" KHÔNG có số tổng ở client nên
            không dựng ô (không chế số). Mỗi ô bấm được: ba ô sổ
            chuyển sổ tương ứng, ô đến hạn về trang Học từ. */}
        {todayCounts && (
          <div
            aria-label="Số từ theo trạng thái"
            className="mb-5 grid grid-cols-2 gap-3 sm:grid-cols-4"
          >
            <Link
              to="/learn"
              className="rounded-xl border border-white/10 bg-[var(--surface)] px-4 py-3 transition-colors hover:bg-white/[0.07]"
            >
              <span className="block font-display text-2xl font-bold text-white">
                {todayCounts.dueCount}
              </span>
              <span className="mt-0.5 block text-xs text-white/55">Đến hạn hôm nay</span>
            </Link>
            {(
              [
                { book: 'learning' as VocabBook, label: 'Đang học', value: todayCounts.counts.learning },
                { book: 'mastered' as VocabBook, label: 'Đã thuộc', value: todayCounts.counts.mastered },
                { book: 'saved' as VocabBook, label: 'Đã lưu', value: todayCounts.counts.saved },
              ]
            ).map((cell) => (
              <button
                key={cell.book}
                type="button"
                onClick={() => switchBook(cell.book)}
                aria-current={book === cell.book ? 'true' : undefined}
                className={`rounded-xl border px-4 py-3 text-left transition-colors ${
                  book === cell.book
                    ? 'border-[color-mix(in_srgb,var(--accent)_35%,transparent)] bg-[var(--accent-soft)]'
                    : 'border-white/10 bg-[var(--surface)] hover:bg-white/[0.07]'
                }`}
              >
                <span className="block font-display text-2xl font-bold text-white">{cell.value}</span>
                <span className="mt-0.5 block text-xs text-white/55">{cell.label}</span>
              </button>
            ))}
          </div>
        )}

        {error && (
          <p role="alert" className="mb-4 rounded-xl border border-red-500/20 bg-red-500/10 px-4 py-3 text-sm text-red-300">
            {error}
          </p>
        )}

        {loading ? (
          <div className="space-y-2" aria-busy="true">
            {[0, 1, 2, 3, 4].map((i) => (
              <WordRowSkeleton key={i} />
            ))}
          </div>
        ) : visibleItems.length === 0 ? (
          // ĐỢT 1 — RÀ SOÁT UI/UX (P2): trạng thái rỗng của sổ về
          // khung EmptyState dùng chung. Khối cũ chỉ có MỘT câu thông
          // báo theo tab/truy vấn nên câu đó đi vào `title` để giữ
          // copy nguyên văn, không thêm chữ mới; khung thẻ giữ qua
          // className.
          <EmptyState
            className="rounded-2xl border border-white/10 bg-[var(--surface)]"
            title={
              query.trim()
                ? 'Không thấy từ nào khớp trong các từ đã tải của sổ này.'
                : book === 'saved'
                  ? 'Chưa có từ nào được lưu. Bấm nút Lưu khi tra từ để đưa từ vào sổ này.'
                  : book === 'wrong'
                    ? 'Chưa có từ hay sai nào — sổ này tự sinh khi bạn gõ sai trong phiên học.'
                    : book === 'mastered'
                      ? 'Chưa có từ nào được đánh dấu đã thuộc.'
                      : 'Chưa có từ nào đang học. Hãy bắt đầu một phiên học từ trang Học từ.'
            }
          />
        ) : (
          <>
            <ul ref={wordListRef} className="space-y-2">
              {visibleItems.map((item) => {
                const due = formatDue(item.dueAt);
                const isMastered = item.learningState === 'MASTERED';
                const busy = busyWord === item.word;
                return (
                  <li
                    key={item.word}
                    className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-xl border border-white/[0.06] bg-[var(--surface)] px-4 py-3"
                  >
                    <button
                      type="button"
                      onClick={(e) => openLookup(item.word, e)}
                      aria-label={`Xem nghĩa từ ${item.word}`}
                      className="min-w-0 text-left"
                    >
                      <span className="flex items-center gap-2">
                        <span className="font-mono text-base font-bold text-white">{item.word}</span>
                        {item.card.cefr_level && (
                          <CefrBadge level={item.card.cefr_level as CefrLevel} suggested={item.card.cefr_suggested} size="mini" />
                        )}
                      </span>
                      <span className="mt-0.5 block truncate text-sm text-white/55">
                        {item.card.phonetic ?? ''}
                        {item.card.meaning_vi ? ` · ${item.card.meaning_vi}` : ''}
                      </span>
                    </button>

                    <span className="ml-auto flex flex-wrap items-center gap-1.5">
                      <WordTagChips tags={item.card.tags} />
                      <span className="rounded-full border border-white/10 bg-white/5 px-2.5 py-1 text-xs text-white/65">
                        {STATE_LABELS[item.learningState] ?? item.learningState}
                      </span>
                      {due && (
                        <span className="rounded-full border border-white/10 bg-white/5 px-2.5 py-1 text-xs text-white/65">
                          Ôn: {due}
                        </span>
                      )}
                      {item.wrongTotal > 0 && (
                        <span className="rounded-full border border-red-400/25 bg-red-500/10 px-2.5 py-1 text-xs text-red-200">
                          Sai {item.wrongTotal} lần
                        </span>
                      )}
                      {item.reps > 0 && (
                        <span className="rounded-full border border-white/10 bg-white/5 px-2.5 py-1 text-xs text-white/65">
                          Đã ôn {item.reps} lần
                        </span>
                      )}
                    </span>

                    <span className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void handleToggleSaved(item)}
                        aria-pressed={item.isSaved}
                        className={`min-h-[44px] rounded-lg border px-3 py-2 text-sm font-medium transition-colors disabled:opacity-50 ${
                          item.isSaved
                            ? 'border-emerald-400/40 bg-emerald-500/15 text-emerald-200 hover:bg-emerald-500/25'
                            : 'border-white/10 bg-white/5 text-white/70 hover:bg-white/10'
                        }`}
                      >
                        {item.isSaved ? 'Đã lưu' : 'Lưu'}
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void handleToggleMastered(item)}
                        aria-pressed={isMastered}
                        className={`min-h-[44px] rounded-lg border px-3 py-2 text-sm font-medium transition-colors disabled:opacity-50 ${
                          isMastered
                            ? 'border-[color-mix(in_srgb,var(--accent)_35%,transparent)] bg-[var(--accent-soft)] text-[var(--accent)] hover:bg-[color-mix(in_srgb,var(--accent)_20%,transparent)]'
                            : 'border-white/10 bg-white/5 text-white/70 hover:bg-white/10'
                        }`}
                      >
                        {isMastered ? 'Bỏ thuộc' : 'Đã thuộc'}
                      </button>
                      {!isMastered && (
                        <button
                          type="button"
                          disabled={busy || enqueued.has(item.word)}
                          onClick={() => void handleEnqueue(item)}
                          className="min-h-[44px] rounded-lg border border-white/10 bg-white/5 px-3 py-2 text-sm font-medium text-white/70 transition-colors hover:bg-white/10 disabled:opacity-50"
                        >
                          {enqueued.has(item.word) ? 'Đã vào hàng đợi' : 'Đưa vào phiên học'}
                        </button>
                      )}
                    </span>
                  </li>
                );
              })}
            </ul>

            <p className="mt-3 text-xs text-white/40">
              Đang hiện {items.length}/{total} từ của sổ này.
              {query.trim() ? ' Tìm kiếm chỉ lọc trong phần đã tải.' : ''}
            </p>
            {hasMore && !query.trim() && (
              <button
                type="button"
                disabled={loadingMore}
                onClick={() => void loadPage(book, page + 1, true)}
                className="mt-3 min-h-[44px] w-full rounded-xl border border-white/10 bg-white/5 px-5 py-2.5 text-sm font-medium text-white/80 transition-colors hover:bg-white/10 disabled:opacity-50"
              >
                {loadingMore ? 'Đang tải thêm…' : 'Tải thêm'}
              </button>
            )}
          </>
        )}
      </main>

      <WordLookup
        word={lookupWord}
        position={lookupPos}
        onClose={() => {
          setLookupWord(null);
          setLookupPos(null);
        }}
      />
    </div>
  );
}
