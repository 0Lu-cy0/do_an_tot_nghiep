/**
 * Khối "Duyệt theo cấp độ" của trang Từ điển (DICTIONARY-BROWSE-DESIGN
 * mục 5): duyệt kho từ theo cấp CEFR / thẻ / tiền tố / audio qua
 * GET /api/wordchain/words/browse, khách dùng được như tra từ.
 *
 * Kỷ luật của khối:
 * - Tự chứa toàn bộ trạng thái lọc + phân trang cursor của nó; trang
 *   cha chỉ nhận hai hành động ra ngoài: bấm một từ → tra ở khối kết
 *   quả phía trên (onSearchWord), khách bấm "+ Học từ" →
 *   onGuestSaveAttempt (điểm chạm AuthPrompt duy nhất của trang cha).
 * - Lọc khởi tạo đọc MỘT LẦN từ query (?level= / ?tag=) lúc mount và
 *   khối KHÔNG ghi ngược lên URL: ?word= do runSearch của trang cha
 *   quản lý bằng setSearchParams({ word }) — ghi thêm tham số ở đây
 *   sẽ bị lượt tra tiếp theo ghi đè / xung đột lịch sử trình duyệt.
 * - Bản sắc hướng C: token --surface/--accent của trang, chip đang
 *   chọn nhấn Persimmon, không gradient, vùng bấm ≥ 36–44px.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { Switch } from '@base-ui/react/switch';
import { useSearchParams } from 'react-router-dom';
import { Check, Pause, Plus, Volume2 } from 'lucide-react';
import { CefrBadge } from './DictionaryExtras';
import {
  browseWords,
  isBrowseLevel,
  type BrowseLevel,
  type BrowseResult,
  type BrowseWordItem,
} from '../../services/dictionary';
import { getWords, setWordSaved } from '../../services/vocab';
import {
  addFilterToList,
  WordListApiError,
  type WordListSummary,
} from '../../services/wordLists';
import WordListPicker from './WordListPicker';
import { useAuthStore } from '../../stores/useAuthStore';
import { isCefrLevel } from '../../utils/dictionaryLookup';
import { tuneWordAudio } from '../../utils/wordAudio';

/** Số từ mỗi trang duyệt — khớp mặc định 20 của endpoint. */
const PAGE_LIMIT = 20;
/** Trần nạp trạng thái "đã lưu" lúc mount (thiết kế mục 5.2): ngoài
 *  trần này nút vẫn bấm được, POST đích vẫn đúng nên không hỏng dữ
 *  liệu — chỉ là nhãn khởi tạo có thể chưa khớp. */
const SAVED_WORDS_CAP = 500;
const SAVED_PAGE_SIZE = 100;

const LEVEL_CHIPS_BASE: readonly BrowseLevel[] = ['A1', 'A2', 'B1', 'B2', 'C1'];

// ========================
// Nút phát âm của dòng duyệt
// ========================

/**
 * Bản tương đương PronunciationButton của DictionaryPage, dựng tại
 * đây theo tiền lệ của chính trang đó (component gốc là cục bộ của
 * thẻ kết quả, không export). Khác biệt có chủ đích: danh sách duyệt
 * có tới 20 dòng nên KHÔNG preload từng audio lúc mount — tạo Audio
 * lười ở cú bấm đầu tiên của mỗi dòng.
 */
function BrowsePronunciationButton({ audioUrl, audioGain, word }: { audioUrl: string; audioGain?: number; word: string }) {
  const [isPlaying, setIsPlaying] = useState(false);
  const audioRef = useRef<HTMLAudioElement | null>(null);

  const handlePlay = () => {
    let audio = audioRef.current;
    if (!audio) {
      audio = new Audio(audioUrl);
      audio.preload = 'auto';
      audioRef.current = audio;
    }
    audio.pause();
    audio.currentTime = 0;
    tuneWordAudio(audio, audioGain);
    setIsPlaying(true);
    audio.onended = () => setIsPlaying(false);
    audio.onerror = () => setIsPlaying(false);
    audio.play().catch((err) => {
      console.error('Audio playback failed:', err);
      setIsPlaying(false);
    });
  };

  return (
    <button
      type="button"
      onClick={handlePlay}
      aria-label={`Phát âm: ${word}`}
      className={`inline-flex min-h-[36px] shrink-0 items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-medium transition-all ${
        isPlaying
          ? 'border-emerald-400/50 bg-emerald-500/25 text-emerald-300'
          : 'border-white/10 bg-white/5 text-white/70 hover:border-white/20 hover:bg-white/10'
      }`}
    >
      <span className={isPlaying ? 'animate-pulse' : ''} aria-hidden="true">
        {isPlaying ? <Pause size={14} /> : <Volume2 size={14} />}
      </span>
      <span>Nghe</span>
    </button>
  );
}

// ========================
// Huy hiệu cấp của dòng duyệt
// ========================

/**
 * CefrBadge dùng chung chỉ nhận thang A1–C1 (type CefrLevel của app);
 * kho duyệt có cả C2 nên C2 dùng huy hiệu tĩnh tương đương tại đây
 * (cùng quy ước: ước lượng/kế thừa → tiền tố ~). A1–C1 đi qua
 * CefrBadge gốc để giữ tooltip/aria nhất quán với cả trang.
 */
function BrowseCefrBadge({ item }: { item: BrowseWordItem }) {
  if (!item.cefrLevel) return null;
  if (isCefrLevel(item.cefrLevel)) {
    return (
      <CefrBadge
        level={item.cefrLevel}
        suggested={item.cefrSuggested}
        inherited={item.levelInherited}
      />
    );
  }
  const approximate = item.cefrSuggested || item.levelInherited;
  return (
    <span
      className={`shrink-0 rounded-full border border-rose-400/30 bg-rose-400/15 px-2 py-0.5 text-[11px] font-semibold leading-tight text-rose-300 ${
        approximate ? 'border-dashed' : ''
      }`}
    >
      {approximate ? '~' : ''}
      {item.cefrLevel}
    </span>
  );
}

// ========================
// Khối duyệt
// ========================

interface DictionaryBrowseProps {
  /** Bấm vào từ/phiên âm của một dòng → tra từ đó ở khối kết quả. */
  onSearchWord: (word: string) => void;
  /** Khách bấm "+ Học từ" — handler DUY NHẤT ở trang cha. */
  onGuestSaveAttempt: (word: string) => void;
}

export default function DictionaryBrowse({ onSearchWord, onGuestSaveAttempt }: DictionaryBrowseProps) {
  const [searchParams] = useSearchParams();
  const account = useAuthStore((s) => s.account);
  const isLoggedIn = account !== null;

  // Lọc khởi tạo từ query — đọc đúng MỘT LẦN lúc mount (initializer).
  // level lạ → bỏ qua. tag giữ nguyên lựa chọn kể cả khi danh mục
  // chưa về: nó được áp vào request đầu tiên; key lạ bị server 422
  // thì vòng tải bên dưới bỏ chọn thẻ và tải lại không thẻ.
  const [level, setLevel] = useState<BrowseLevel | null>(() => {
    const raw = searchParams.get('level');
    return isBrowseLevel(raw) ? raw : null;
  });
  const [tag, setTag] = useState<string | null>(() => {
    const raw = searchParams.get('tag');
    return raw && raw.trim() !== '' ? raw.trim() : null;
  });
  const [hasAudio, setHasAudio] = useState(false);
  const [includeEstimated, setIncludeEstimated] = useState(false);
  const [queryInput, setQueryInput] = useState('');
  const [debouncedQuery, setDebouncedQuery] = useState('');

  // Phân trang keyset: ngăn xếp cursor — phần tử i là cursor dùng để
  // tải trang i (trang 0 luôn là null). "Trang sau" đẩy nextCursor
  // của response hiện tại; "Trang trước" chỉ lùi chỉ số.
  const [cursorStack, setCursorStack] = useState<Array<string | null>>([null]);
  const [pageIndex, setPageIndex] = useState(0);
  const currentCursor = cursorStack[pageIndex] ?? null;

  const [data, setData] = useState<BrowseResult | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [reloadNonce, setReloadNonce] = useState(0);

  const resetPaging = useCallback(() => {
    setCursorStack([null]);
    setPageIndex(0);
  }, []);

  // Ô tìm trong tập: debounce 200ms như ô gợi ý của trang; đổi từ
  // khoá = đổi lọc → về trang đầu.
  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedQuery(queryInput.trim());
      resetPaging();
    }, 200);
    return () => clearTimeout(timer);
  }, [queryInput, resetPaging]);

  // Thẻ đã thử phương án "bỏ chọn vì 422" — mỗi key chỉ thử một lần
  // để không lặp vô hạn khi server lỗi thật (500/mạng cũng trả null).
  const tagFallbackTriedRef = useRef<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    void browseWords({
      level,
      tag,
      q: debouncedQuery || undefined,
      hasAudio,
      includeEstimated,
      limit: PAGE_LIMIT,
      cursor: currentCursor,
    }).then((result) => {
      if (cancelled) return;
      if (result === null) {
        // browseWords gộp mọi lỗi thành null. Trường hợp đặc biệt
        // theo thiết kế: ?tag= lạ → server 422 → bỏ chọn thẻ và để
        // hiệu ứng tự tải lại không thẻ, KHÔNG hiện lỗi cho một lựa
        // chọn mà người dùng không tự tay đặt. Chỉ thử một lần/key.
        if (tag && tagFallbackTriedRef.current !== tag) {
          tagFallbackTriedRef.current = tag;
          setTag(null);
          resetPaging();
          return;
        }
        setLoadError(true);
        setLoading(false);
        return;
      }
      setData(result);
      setLoadError(false);
      setLoading(false);
    });
    return () => {
      cancelled = true;
    };
  }, [level, tag, debouncedQuery, hasAudio, includeEstimated, currentCursor, reloadNonce, resetPaging]);

  // Trạng thái Lưu ban đầu (chỉ khi đã đăng nhập): nạp sổ Đã lưu
  // một lần lúc mount, phân trang tới trần 500 từ. Fail-soft: lỗi
  // thì coi như chưa biết — nút vẫn bấm được và lấy trạng thái thật
  // từ response của POST.
  const [savedWords, setSavedWords] = useState<ReadonlySet<string>>(new Set());
  useEffect(() => {
    if (!isLoggedIn) return;
    let cancelled = false;
    void (async () => {
      const collected = new Set<string>();
      try {
        let page = 1;
        while (collected.size < SAVED_WORDS_CAP && page <= 20) {
          const result = await getWords('saved', page, SAVED_PAGE_SIZE);
          for (const item of result.items) collected.add(item.word.toLowerCase());
          if (result.items.length === 0) break;
          if (collected.size >= Math.min(result.total, SAVED_WORDS_CAP)) break;
          page += 1;
        }
      } catch {
        // Giữ tập đã nạp được tới thời điểm lỗi (có thể rỗng).
      }
      if (!cancelled) setSavedWords(collected);
    })();
    return () => {
      cancelled = true;
    };
  }, [isLoggedIn]);

  // Thêm CẢ TẬP đã lọc vào "Từ điển của tôi" (MY-DICTIONARY): mở
  // bộ chọn danh sách, rồi gọi from-filter với ĐÚNG bộ lọc đang
  // hiển thị ở thời điểm bấm chọn (server dùng lại logic lọc của
  // browse). Chỉ người đã đăng nhập mới thấy nút — khách ẩn hẳn.
  const [listPickerOpen, setListPickerOpen] = useState(false);
  const [addingFilter, setAddingFilter] = useState(false);
  const [filterNotice, setFilterNotice] = useState<
    { kind: 'ok' | 'error'; text: string } | null
  >(null);

  const handleAddFilterToList = useCallback(
    async (list: WordListSummary) => {
      setAddingFilter(true);
      setFilterNotice(null);
      try {
        const result = await addFilterToList(list.id, {
          level,
          tag,
          q: debouncedQuery || undefined,
          hasAudio,
          includeEstimated,
        });
        setFilterNotice({
          kind: 'ok',
          text: `Đã thêm ${result.added.toLocaleString('vi-VN')} từ vào danh sách “${list.name}” (tập lọc khớp ${result.matched.toLocaleString('vi-VN')} từ; danh sách nay có ${result.total.toLocaleString('vi-VN')} từ).`,
        });
      } catch (err) {
        setFilterNotice({
          kind: 'error',
          text:
            err instanceof WordListApiError
              ? err.message
              : 'Không thêm được tập này vào danh sách. Hãy thử lại.',
        });
      } finally {
        setAddingFilter(false);
      }
    },
    [level, tag, debouncedQuery, hasAudio, includeEstimated],
  );

  const [savingWords, setSavingWords] = useState<ReadonlySet<string>>(new Set());

  const handleToggleSaved = useCallback(
    async (word: string) => {
      if (!isLoggedIn) {
        onGuestSaveAttempt(word);
        return;
      }
      const key = word.toLowerCase();
      if (savingWords.has(key)) return;
      setSavingWords((prev) => new Set(prev).add(key));
      const next = await setWordSaved(word, !savedWords.has(key));
      // null = ghi thất bại → giữ nguyên trạng thái đang hiển thị.
      if (next !== null) {
        setSavedWords((prev) => {
          const updated = new Set(prev);
          if (next) updated.add(key);
          else updated.delete(key);
          return updated;
        });
      }
      setSavingWords((prev) => {
        const updated = new Set(prev);
        updated.delete(key);
        return updated;
      });
    },
    [isLoggedIn, onGuestSaveAttempt, savedWords, savingWords],
  );

  // Hàng chip cấp: A1–C1 luôn có; C2 chỉ hiện khi facet của chính nó
  // > 0 (tránh chip chết khi rổ/thẻ đang hẹp — thiết kế mục 9).
  const facetCountByLevel = new Map<BrowseLevel, number>(
    (data?.facets.levels ?? []).map((facet) => [facet.level, facet.count]),
  );
  const levelChips: BrowseLevel[] =
    (facetCountByLevel.get('C2') ?? 0) > 0 ? [...LEVEL_CHIPS_BASE, 'C2'] : [...LEVEL_CHIPS_BASE];

  const items = data?.items ?? [];
  const rangeStart = items.length > 0 ? pageIndex * PAGE_LIMIT + 1 : 0;
  const rangeEnd = pageIndex * PAGE_LIMIT + items.length;

  const chipBaseClass =
    'inline-flex min-h-[40px] items-center gap-1.5 rounded-full border px-3.5 py-1.5 text-sm transition-colors focus:outline-hidden focus-visible:ring-2 focus-visible:ring-[var(--ring)]';
  const chipIdleClass = 'border-white/10 bg-white/5 text-white/80 hover:border-white/20 hover:bg-white/10 hover:text-white';
  const chipActiveClass =
    'border-[var(--accent)] bg-[var(--accent)] font-semibold text-[var(--on-accent)] shadow-[inset_0_-3px_0_var(--accent-lip)]';

  return (
    <section
      aria-label="Duyệt theo cấp độ"
      className="mb-6 rounded-2xl border border-white/5 bg-[var(--surface)] p-5 sm:p-6"
    >
      <h2 className="text-lg font-semibold text-white">Duyệt theo cấp độ</h2>
      <p className="mt-1 text-sm leading-relaxed text-white/55">
        Lướt kho từ theo cấp CEFR và thẻ từ vựng, nghe phát âm và thêm từ hay vào sổ học.
      </p>

      {/* Hàng chip cấp + facet count đúng cấp */}
      <div className="mt-4 flex flex-wrap gap-2" role="group" aria-label="Lọc theo cấp CEFR">
        {levelChips.map((chipLevel) => {
          const active = level === chipLevel;
          const count = facetCountByLevel.get(chipLevel);
          return (
            <button
              key={chipLevel}
              type="button"
              aria-pressed={active}
              onClick={() => {
                setLevel(active ? null : chipLevel);
                resetPaging();
              }}
              className={`${chipBaseClass} ${active ? chipActiveClass : chipIdleClass}`}
            >
              <span>{chipLevel}</span>
              {count !== undefined && (
                <span className={active ? 'opacity-75' : 'text-white/45'}>
                  {count.toLocaleString('vi-VN')}
                </span>
              )}
            </button>
          );
        })}
      </div>
      <p className="mt-2 text-xs text-white/45">Phòng cấp B1 dùng được mọi từ A1 đến B1</p>

      {/* Công tắc cấp ước lượng + chip Có audio. Khi đang lọc theo
          thẻ, thẻ quyết định tập ở server (thành viên thẻ trả đủ, kể
          cả từ cấp ước lượng) nên công tắc không còn tác dụng — vô
          hiệu hoá + ghi chú thay vì để người dùng bấm mà không đổi
          kết quả. Bỏ chọn thẻ là công tắc sống lại với giá trị cũ. */}
      <div className="mt-4 flex flex-wrap items-center gap-2">
        {/* ĐỢT 3 — BIG UPDATE: công tắc chuyển sang Base UI Switch
            (role/aria-checked/bàn phím do Base UI lo; chip + núm
            giữ nguyên class theo state như cũ). */}
        <Switch.Root
          render={<button type="button" />}
          checked={includeEstimated}
          disabled={tag !== null}
          onCheckedChange={(checked) => {
            setIncludeEstimated(checked);
            resetPaging();
          }}
          className={`${chipBaseClass} ${includeEstimated ? chipActiveClass : chipIdleClass} ${
            tag !== null ? 'cursor-not-allowed opacity-50' : ''
          }`}
        >
          <span
            aria-hidden="true"
            className={`relative h-5 w-9 shrink-0 rounded-full transition-colors ${
              includeEstimated ? 'bg-black/25' : 'bg-white/15'
            }`}
          >
            <Switch.Thumb
              className={`absolute top-0.5 h-4 w-4 rounded-full bg-white transition-all ${
                includeEstimated ? 'left-[18px]' : 'left-0.5'
              }`}
            />
          </span>
          <span>Gồm cả cấp ước lượng</span>
        </Switch.Root>
        <button
          type="button"
          aria-pressed={hasAudio}
          onClick={() => {
            setHasAudio((v) => !v);
            resetPaging();
          }}
          className={`${chipBaseClass} ${hasAudio ? chipActiveClass : chipIdleClass}`}
        >
          <Volume2 size={14} aria-hidden="true" />
          <span>Có audio</span>
        </button>
        {isLoggedIn && (
          <button
            type="button"
            onClick={() => setListPickerOpen(true)}
            disabled={addingFilter}
            className={`${chipBaseClass} border-[color-mix(in_srgb,var(--accent)_45%,transparent)] bg-[var(--accent-soft)] font-medium text-white hover:border-[var(--accent)] disabled:opacity-60 sm:ml-auto`}
          >
            <Plus size={14} aria-hidden="true" />
            <span>{addingFilter ? 'Đang thêm tập…' : 'Thêm tập này vào từ điển của tôi'}</span>
          </button>
        )}
      </div>
      {tag !== null && (
        <p className="mt-2 text-xs text-white/45">
          Đang lọc theo thẻ: thẻ là danh sách đã tuyển sẵn và đã gồm cả các từ có cấp ước
          lượng (huy hiệu ~), nên công tắc “Gồm cả cấp ước lượng” không áp dụng khi đang
          chọn thẻ.
        </p>
      )}

      {/* Kết quả lượt thêm-tập gần nhất vào "Từ điển của tôi" */}
      {filterNotice && (
        <p
          className={`mt-3 text-sm ${
            filterNotice.kind === 'error' ? 'text-red-300/90' : 'text-emerald-300/90'
          }`}
          role={filterNotice.kind === 'error' ? 'alert' : 'status'}
        >
          {filterNotice.text}
        </p>
      )}

      {/* Hàng chip thẻ từ danh mục của response */}
      {data && data.tags.length > 0 && (
        <div className="mt-3 flex flex-wrap gap-2" role="group" aria-label="Lọc theo thẻ từ vựng">
          {data.tags.map((tagItem) => {
            const active = tag === tagItem.key;
            return (
              <button
                key={tagItem.key}
                type="button"
                aria-pressed={active}
                title={tagItem.description || undefined}
                onClick={() => {
                  setTag(active ? null : tagItem.key);
                  resetPaging();
                }}
                className={`${chipBaseClass} ${active ? chipActiveClass : chipIdleClass}`}
              >
                <span>{tagItem.label}</span>
                <span className={active ? 'opacity-75' : 'text-white/45'}>
                  {tagItem.wordCount.toLocaleString('vi-VN')}
                </span>
              </button>
            );
          })}
        </div>
      )}

      {/* Ô tìm trong tập đã lọc */}
      <div className="mt-4">
        <label htmlFor="dictionary-browse-search" className="sr-only">
          Tìm trong tập từ đã lọc
        </label>
        <input
          id="dictionary-browse-search"
          type="text"
          value={queryInput}
          onChange={(e) => setQueryInput(e.target.value)}
          placeholder="Tìm trong tập đã lọc, ví dụ: app…"
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
          className="min-h-[44px] w-full rounded-xl border border-white/10 bg-white/5 px-4 py-2.5 text-sm text-white placeholder:text-white/35 focus:border-[color-mix(in_srgb,var(--accent)_60%,transparent)] focus:outline-hidden focus-visible:ring-2 focus-visible:ring-[var(--ring)] sm:max-w-sm"
        />
      </div>

      {/* Trạng thái tải / lỗi / rỗng */}
      {loading && (
        <div className="flex items-center gap-2.5 py-6 text-white/70" aria-live="polite">
          <div className="h-5 w-5 animate-spin rounded-full border-2 border-white/20 border-t-[var(--accent)]" />
          <span>Đang tải danh sách từ…</span>
        </div>
      )}

      {!loading && loadError && (
        <div className="py-6" role="alert">
          <p className="text-sm text-red-300/90">Không tải được danh sách từ lúc này.</p>
          <button
            type="button"
            onClick={() => setReloadNonce((n) => n + 1)}
            className="mt-3 min-h-[44px] rounded-lg bg-white/5 px-4 py-2 text-sm text-white/85 transition-colors hover:bg-white/10 focus:outline-hidden focus-visible:ring-2 focus-visible:ring-[var(--ring)]"
          >
            Thử lại
          </button>
        </div>
      )}

      {!loading && !loadError && data && items.length === 0 && (
        <p className="py-6 text-sm leading-relaxed text-white/60">
          Không có từ nào khớp với bộ lọc hiện tại. Thử nới bớt lọc — bỏ một thẻ, chọn cấp
          khác, hoặc bật “Gồm cả cấp ước lượng” để mở rộng sang các từ chưa đối chiếu danh
          sách chuẩn.
        </p>
      )}

      {/* Danh sách dòng từ */}
      {!loading && !loadError && items.length > 0 && (
        <ul className="mt-2 divide-y divide-white/5">
          {items.map((item) => {
            const key = item.word.toLowerCase();
            const saved = savedWords.has(key);
            const saving = savingWords.has(key);
            return (
              <li key={item.word} className="flex flex-wrap items-center gap-x-3 gap-y-2 py-2.5">
                <button
                  type="button"
                  onClick={() => onSearchWord(item.word)}
                  aria-label={`Tra từ ${item.word}`}
                  className="flex min-h-[40px] min-w-0 items-baseline gap-2 rounded-md text-left focus:outline-hidden focus-visible:ring-2 focus-visible:ring-[var(--ring)]"
                >
                  <span className="font-mono text-[15px] font-semibold text-white hover:text-[var(--accent)]">
                    {item.word}
                  </span>
                  {item.phonetic && (
                    <span className="font-mono text-[13px] text-emerald-400/80">{item.phonetic}</span>
                  )}
                </button>
                {item.audioUrl && <BrowsePronunciationButton audioUrl={item.audioUrl} audioGain={item.audioGain} word={item.word} />}
                {item.meaningVi && (
                  <span className="min-w-0 text-sm text-white/70">{item.meaningVi}</span>
                )}
                <BrowseCefrBadge item={item} />
                <button
                  type="button"
                  onClick={() => void handleToggleSaved(item.word)}
                  disabled={saving}
                  aria-pressed={isLoggedIn ? saved : undefined}
                  className={`ml-auto inline-flex min-h-[40px] shrink-0 items-center gap-1.5 rounded-full border px-3.5 py-1.5 text-sm transition-colors focus:outline-hidden focus-visible:ring-2 focus-visible:ring-[var(--ring)] disabled:opacity-60 ${
                    saved
                      ? 'border-emerald-400/40 bg-emerald-500/15 font-medium text-emerald-300 hover:bg-emerald-500/25'
                      : 'border-white/10 bg-white/5 text-white/85 hover:border-[color-mix(in_srgb,var(--accent)_40%,transparent)] hover:bg-[var(--accent-soft)]'
                  }`}
                >
                  {saving ? (
                    'Đang lưu…'
                  ) : saved && isLoggedIn ? (
                    <>
                      Đã lưu <Check size={14} aria-hidden="true" />
                    </>
                  ) : (
                    <>
                      <Plus size={14} aria-hidden="true" /> Học từ
                    </>
                  )}
                </button>
              </li>
            );
          })}
        </ul>
      )}

      {/* Phân trang cursor + tổng số */}
      {!loading && !loadError && data && items.length > 0 && (
        <div className="mt-4 flex flex-wrap items-center gap-3 border-t border-white/5 pt-4">
          <p className="text-sm text-white/55" aria-live="polite">
            Tổng {data.total.toLocaleString('vi-VN')} từ · Đang xem {rangeStart}–{rangeEnd}
          </p>
          <div className="ml-auto flex gap-2">
            <button
              type="button"
              disabled={pageIndex === 0}
              onClick={() => setPageIndex((i) => Math.max(0, i - 1))}
              className="inline-flex min-h-[40px] items-center rounded-lg border border-white/10 bg-white/5 px-4 py-2 text-sm text-white/85 transition-colors hover:bg-white/10 focus:outline-hidden focus-visible:ring-2 focus-visible:ring-[var(--ring)] disabled:cursor-not-allowed disabled:opacity-40"
            >
              ← Trang trước
            </button>
            <button
              type="button"
              disabled={!data.nextCursor}
              onClick={() => {
                if (!data.nextCursor) return;
                setCursorStack((stack) => [...stack.slice(0, pageIndex + 1), data.nextCursor]);
                setPageIndex((i) => i + 1);
              }}
              className="inline-flex min-h-[40px] items-center rounded-lg border border-white/10 bg-white/5 px-4 py-2 text-sm text-white/85 transition-colors hover:bg-white/10 focus:outline-hidden focus-visible:ring-2 focus-visible:ring-[var(--ring)] disabled:cursor-not-allowed disabled:opacity-40"
            >
              Trang sau →
            </button>
          </div>
        </div>
      )}

      {listPickerOpen && (
        <WordListPicker
          title="Thêm tập đã lọc vào danh sách"
          onSelect={(list) => void handleAddFilterToList(list)}
          onClose={() => setListPickerOpen(false)}
        />
      )}
    </section>
  );
}
