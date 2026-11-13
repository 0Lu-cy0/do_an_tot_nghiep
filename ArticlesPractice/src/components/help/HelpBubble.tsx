/**
 * HelpBubble — bong bóng trợ giúp GĐ0 (HELP-BUBBLE-DESIGN mục 2, 3).
 *
 * Launcher tròn icon "?" ở góc dưới-phải, bản sắc hướng C: nền
 * surface tối, viền white/10, nhấn Persimmon var(--accent), KHÔNG
 * gradient. Chỉ mở khi người dùng bấm — không tự bật, không badge.
 * Panel có 4 mục: Gợi ý (mặc định) · Hướng dẫn · Tra từ nhanh ·
 * Góp ý. z-index của launcher/panel nằm DƯỚI lớp modal dùng chung
 * (z-modal = 60) để AuthPrompt/FeedbackDialog luôn nổi trên panel.
 *
 * Quy tắc ẩn (mục 2):
 * - Route /practice/*: ẩn hẳn (vùng gõ là trung tâm của trang).
 * - Route /word-chain: ẩn khi useWordChainStore đang ở screen
 *   thuộc ván đang chạy (xem WORDCHAIN_IN_GAME_SCREENS bên dưới);
 *   ở sảnh và các screen ngoài ván thì hiện bình thường. Store chỉ
 *   được subscribe khi đang ở route /word-chain.
 * - Bàn phím ảo mở trên mobile: ẩn launcher (visualViewport co
 *   hơn ~25% chiều cao cửa sổ, chỉ khi pointer coarse / viewport
 *   nhỏ). Panel đang mở thì không bị ẩn theo bàn phím.
 * - Auth routes: App.tsx không gắn component này ở nhánh đó.
 *
 * Đóng/mở panel không unmount nội dung trang, không đổi route;
 * Esc đóng; bấm ra ngoài đóng (desktop); đóng trả focus về
 * launcher; mở panel khoá cuộn nền trên mobile (bottom sheet),
 * desktop không khoá cuộn.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { useWordChainStore, type Screen } from '../../stores/wordChainStore';
import { searchWordSuggestions, type WordSuggestion } from '../../services/dictionary';
import { CefrBadge } from '../dictionary/DictionaryExtras';
import WordPopup from '../dictionary/WordPopup';
import { FeedbackForm } from '../FeedbackDialog';
import { resolveHelpContext } from './helpContext';
import { HELP_ARTICLES, filterHelpArticles, type HelpArticle } from './helpArticles';

/**
 * Các screen thuộc VÁN ĐANG CHẠY của Nối Từ — launcher ẩn hẳn ở
 * các screen này vì đồng hồ lượt và ô nhập là thiêng liêng.
 * Type Screen đầy đủ (stores/wordChainStore.ts):
 *   'login' | 'lobby' | 'queue' | 'game' | 'results' | 'profile'
 *   | 'custom-room' | 'custom-lobby'
 * Trong ván đang chạy: 'queue' (đang ghép ván, ván có thể bắt đầu
 * bất cứ lúc nào), 'game' (ván đang chạy thật — có đồng hồ),
 * 'custom-lobby' (đang ngồi trong phòng chờ của một ván cụ thể,
 * chủ phòng có thể bắt đầu bất cứ lúc nào).
 * Ngoài ván (hiện launcher bình thường): 'lobby' (sảnh), 'profile',
 * 'custom-room' (form tạo/vào phòng — chưa vào ván nào), 'results'
 * (ván đã kết thúc, không còn đồng hồ), 'login' (cổng tài khoản).
 */
export const WORDCHAIN_IN_GAME_SCREENS: Screen[] = ['queue', 'game', 'custom-lobby'];

export function isWordChainInGameScreen(screen: Screen | null | undefined): boolean {
  return screen != null && WORDCHAIN_IN_GAME_SCREENS.includes(screen);
}

type HelpTab = 'tips' | 'articles' | 'lookup' | 'feedback';

const TABS: Array<{ id: HelpTab; label: string }> = [
  { id: 'tips', label: 'Gợi ý' },
  { id: 'articles', label: 'Hướng dẫn' },
  { id: 'lookup', label: 'Tra từ nhanh' },
  { id: 'feedback', label: 'Góp ý' },
];

/** Bàn phím ảo đang mở? Chỉ áp ở thiết bị cảm ứng / viewport nhỏ:
 *  visualViewport co lại hơn ~25% so với chiều cao cửa sổ thì coi
 *  như bàn phím đang chiếm màn hình. Thiếu visualViewport (jsdom,
 *  trình duyệt cũ) → coi như không mở, launcher hiện bình thường. */
function useVirtualKeyboardOpen(): boolean {
  const [keyboardOpen, setKeyboardOpen] = useState(false);

  useEffect(() => {
    const viewport = window.visualViewport;
    if (!viewport) return;
    const coarse =
      typeof window.matchMedia === 'function' &&
      (window.matchMedia('(pointer: coarse)').matches || window.innerWidth < 768);
    if (!coarse) return;

    const update = () => {
      setKeyboardOpen(viewport.height < window.innerHeight * 0.75);
    };
    update();
    viewport.addEventListener('resize', update);
    window.addEventListener('resize', update);
    return () => {
      viewport.removeEventListener('resize', update);
      window.removeEventListener('resize', update);
    };
  }, []);

  return keyboardOpen;
}

export default function HelpBubble() {
  const location = useLocation();
  const pathname = location.pathname;
  const isWordChainRoute = pathname === '/word-chain' || pathname.startsWith('/word-chain/');

  // Chỉ subscribe screen của Word Chain khi đang ở route của nó
  // (selector trả null ở mọi route khác nên không dính re-render
  // vì các thay đổi của store game khi đang ở trang khác).
  const wordChainScreen = useWordChainStore((s) => (isWordChainRoute ? s.screen : null));
  const keyboardOpen = useVirtualKeyboardOpen();

  const [open, setOpen] = useState(false);
  const [activeTab, setActiveTab] = useState<HelpTab>('tips');
  const launcherRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const closeButtonRef = useRef<HTMLButtonElement>(null);

  // ── Tra từ nhanh ──────────────────────────────────────────
  const [lookupQuery, setLookupQuery] = useState('');
  const [suggestions, setSuggestions] = useState<WordSuggestion[]>([]);
  const [lookupSearched, setLookupSearched] = useState(false);
  const [lookupLoading, setLookupLoading] = useState(false);
  const suggestSeqRef = useRef(0);
  const [popup, setPopup] = useState<{ word: string; position: { x: number; y: number } } | null>(null);

  // ── Hướng dẫn ─────────────────────────────────────────────
  const [articleQuery, setArticleQuery] = useState('');
  const [selectedArticle, setSelectedArticle] = useState<HelpArticle | null>(null);

  const closePanel = useCallback(() => {
    setOpen(false);
    setPopup(null);
    // Đóng trả focus về launcher (mục 2).
    launcherRef.current?.focus();
  }, []);

  // Esc đóng panel; khi WordPopup đang mở, Esc thuộc về popup
  // (WordPopup tự đóng bằng listener của nó) — panel không đóng.
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (popup) return;
      closePanel();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [open, popup, closePanel]);

  // Bấm ra ngoài đóng (desktop và mọi cỡ màn): bấm vào panel hay
  // launcher thì giữ; WordPopup đang mở thì nhường toàn bộ thao
  // tác ngoài cho popup — đóng popup không được đóng panel.
  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: MouseEvent) => {
      if (popup) return;
      const target = e.target as Node | null;
      if (!target) return;
      if (panelRef.current?.contains(target)) return;
      if (launcherRef.current?.contains(target)) return;
      closePanel();
    };
    document.addEventListener('mousedown', onPointerDown);
    return () => document.removeEventListener('mousedown', onPointerDown);
  }, [open, popup, closePanel]);

  // Mở panel: đưa focus vào nút đóng của panel.
  useEffect(() => {
    if (open) closeButtonRef.current?.focus();
  }, [open ]);

  // Khoá cuộn nền chỉ trên mobile (bottom sheet); desktop không khoá.
  useEffect(() => {
    if (!open) return;
    const isMobile =
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(max-width: 767px)').matches;
    if (!isMobile) return;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = previousOverflow;
    };
  }, [open ]);

  // Gợi ý theo tiền tố cho Tra từ nhanh — debounce nhẹ + seq chống
  // phản hồi cũ về muộn ghi đè kết quả của tiền tố mới hơn (cùng
  // khuôn trang Từ điển). searchWordSuggestions tự hạ cấp mọi lỗi
  // thành danh sách rỗng, nên ở đây không có lỗi thô nào lọt ra UI.
  useEffect(() => {
    const q = lookupQuery.trim().toLowerCase();
    if (q.length < 2) {
      setSuggestions([]);
      setLookupSearched(false);
      setLookupLoading(false);
      return;
    }
    const seq = ++suggestSeqRef.current;
    setLookupLoading(true);
    const timer = setTimeout(() => {
      void searchWordSuggestions(q).then((list) => {
        if (suggestSeqRef.current !== seq) return;
        setSuggestions(list);
        setLookupSearched(true);
        setLookupLoading(false);
      });
    }, 250);
    return () => clearTimeout(timer);
  }, [lookupQuery]);

  // ── Quy tắc ẩn hẳn (mục 2) ────────────────────────────────
  if (pathname.startsWith('/practice/')) return null;
  if (isWordChainRoute && isWordChainInGameScreen(wordChainScreen)) return null;
  // Bàn phím ảo mở: ẩn launcher khi panel đang đóng. Panel đang mở
  // thì giữ nguyên (người dùng đang gõ trong chính panel).
  if (keyboardOpen && !open) return null;

  const context = resolveHelpContext(pathname);
  const filteredArticles = filterHelpArticles(articleQuery, HELP_ARTICLES);

  const handleSuggestionClick = (word: string, e: React.MouseEvent<HTMLButtonElement>) => {
    // Neo popup theo rect của đúng phần tử vừa bấm: WordPopup nhận
    // position {x, y} rồi tự kẹp trong viewport và mở ngay dưới
    // điểm neo (top = y + 24 trong component đó), nên truyền
    // x = cạnh trái và y = cạnh dưới của nút kết quả.
    const rect = e.currentTarget.getBoundingClientRect();
    setPopup({ word, position: { x: rect.left, y: rect.bottom } });
  };

  const inputClass =
    'w-full rounded-xl border border-white/10 bg-white/5 px-4 py-2.5 text-sm text-white placeholder-white/30 transition-all focus:border-transparent focus:outline-hidden focus:ring-2 focus:ring-[var(--ring)]';

  return (
    <>
      <button
        ref={launcherRef}
        type="button"
        onClick={() => (open ? closePanel() : setOpen(true))}
        aria-label="Trợ giúp"
        aria-expanded={open}
        aria-haspopup="dialog"
        data-testid="help-launcher"
        className="fixed bottom-5 right-5 z-[45] flex h-12 w-12 items-center justify-center rounded-full border border-white/10 bg-[var(--surface-raised)] text-xl font-bold text-[var(--accent)] shadow-2xl shadow-black/50 transition-colors hover:border-[color-mix(in_srgb,var(--accent)_45%,transparent)] hover:bg-[var(--surface)] focus:outline-hidden focus-visible:ring-2 focus-visible:ring-[var(--ring)] cursor-pointer sm:bottom-6 sm:right-6"
      >
        <span aria-hidden="true">?</span>
      </button>

      {open && (
        <div
          ref={panelRef}
          role="dialog"
          aria-label="Trợ giúp"
          data-testid="help-panel"
          className="fixed inset-x-0 bottom-0 z-[45] flex max-h-[85vh] flex-col rounded-t-2xl border border-white/10 bg-[var(--surface-raised)] shadow-2xl shadow-black/50 sm:inset-x-auto sm:bottom-24 sm:right-6 sm:max-h-[min(620px,calc(100vh-7rem))] sm:w-[380px] sm:rounded-2xl"
        >
          {/* Đầu panel */}
          <div className="flex items-center justify-between gap-3 border-b border-white/5 px-4 pb-3 pt-4">
            <h2 className="text-base font-bold text-white">Trợ giúp</h2>
            <button
              ref={closeButtonRef}
              type="button"
              onClick={closePanel}
              aria-label="Đóng trợ giúp"
              className="flex h-11 w-11 items-center justify-center rounded-lg text-gray-400 transition-colors hover:bg-white/5 hover:text-white focus:outline-hidden focus-visible:ring-2 focus-visible:ring-[var(--ring)] cursor-pointer"
            >
              <svg className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2} aria-hidden="true">
                <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
              </svg>
            </button>
          </div>

          {/* Hàng tab 4 mục */}
          <div role="tablist" aria-label="Mục trợ giúp" className="flex gap-1 overflow-x-auto border-b border-white/5 px-3 py-2">
            {TABS.map((tab) => (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={activeTab === tab.id}
                onClick={() => setActiveTab(tab.id)}
                className={`min-h-[40px] shrink-0 rounded-lg px-3 py-2 text-[13px] font-medium transition-colors focus:outline-hidden focus-visible:ring-2 focus-visible:ring-[var(--ring)] cursor-pointer ${
                  activeTab === tab.id
                    ? 'bg-[var(--accent-soft)] text-[var(--accent)]'
                    : 'text-white/55 hover:bg-white/5 hover:text-white'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          {/* Thân panel — cuộn trong */}
          <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4">
            {activeTab === 'tips' && (
              <div role="tabpanel" aria-label="Gợi ý">
                <h3 className="text-sm font-semibold text-white">{context.heading}</h3>
                <ul className="mt-3 space-y-3">
                  {context.tips.map((tip) => (
                    <li key={tip.title} className="rounded-xl border border-white/5 bg-white/[0.03] px-3.5 py-3">
                      <p className="text-sm font-medium text-white/90">{tip.title}</p>
                      <p className="mt-1 text-[13px] leading-relaxed text-white/55">{tip.body}</p>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {activeTab === 'articles' && (
              <div role="tabpanel" aria-label="Hướng dẫn">
                {selectedArticle ? (
                  <article>
                    <button
                      type="button"
                      onClick={() => setSelectedArticle(null)}
                      className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg px-2 text-sm font-medium text-[var(--accent)] transition-colors hover:bg-white/5 focus:outline-hidden focus-visible:ring-2 focus-visible:ring-[var(--ring)] cursor-pointer"
                    >
                      <span aria-hidden="true">←</span> Tất cả hướng dẫn
                    </button>
                    <h3 className="mt-2 text-base font-bold text-white">{selectedArticle.title}</h3>
                    <div className="mt-3 space-y-3">
                      {selectedArticle.body.map((paragraph, i) => (
                        <p key={i} className="text-sm leading-relaxed text-white/70">
                          {paragraph}
                        </p>
                      ))}
                    </div>
                  </article>
                ) : (
                  <>
                    <label htmlFor="help-article-search" className="sr-only">
                      Tìm bài hướng dẫn
                    </label>
                    <input
                      id="help-article-search"
                      type="text"
                      value={articleQuery}
                      onChange={(e) => setArticleQuery(e.target.value)}
                      placeholder="Tìm hướng dẫn, ví dụ: nối từ, dấu câu…"
                      autoComplete="off"
                      className={inputClass}
                    />
                    {filteredArticles.length > 0 ? (
                      <ul className="mt-3 space-y-2">
                        {filteredArticles.map((article) => (
                          <li key={article.id}>
                            <button
                              type="button"
                              onClick={() => setSelectedArticle(article)}
                              className="flex min-h-[44px] w-full items-center justify-between gap-3 rounded-xl border border-white/5 bg-white/[0.03] px-3.5 py-3 text-left text-sm font-medium text-white/85 transition-colors hover:border-[color-mix(in_srgb,var(--accent)_35%,transparent)] hover:bg-[var(--accent-soft)] focus:outline-hidden focus-visible:ring-2 focus-visible:ring-[var(--ring)] cursor-pointer"
                            >
                              <span>{article.title}</span>
                              <span aria-hidden="true" className="text-white/35">→</span>
                            </button>
                          </li>
                        ))}
                      </ul>
                    ) : (
                      <div className="mt-4 rounded-xl border border-white/5 bg-white/[0.03] px-4 py-4 text-center">
                        <p className="text-sm leading-relaxed text-white/60">
                          Không tìm thấy bài hướng dẫn nào khớp với “{articleQuery}”.
                          Điều bạn cần có thể chưa có bài viết — hãy gửi qua mục Góp ý nhé.
                        </p>
                        <button
                          type="button"
                          onClick={() => setActiveTab('feedback')}
                          className="mt-3 inline-flex min-h-[44px] items-center rounded-lg px-3 text-sm font-semibold text-[var(--accent)] transition-colors hover:bg-white/5 focus:outline-hidden focus-visible:ring-2 focus-visible:ring-[var(--ring)] cursor-pointer"
                        >
                          Chuyển sang mục Góp ý →
                        </button>
                      </div>
                    )}
                  </>
                )}
              </div>
            )}

            {activeTab === 'lookup' && (
              <div role="tabpanel" aria-label="Tra từ nhanh">
                <label htmlFor="help-lookup-input" className="sr-only">
                  Nhập từ tiếng Anh cần tra
                </label>
                <input
                  id="help-lookup-input"
                  type="text"
                  value={lookupQuery}
                  onChange={(e) => setLookupQuery(e.target.value)}
                  placeholder="Nhập tiền tố, ví dụ: res…"
                  autoComplete="off"
                  autoCapitalize="none"
                  spellCheck={false}
                  className={inputClass}
                />
                <p className="mt-2 text-xs leading-relaxed text-white/40">
                  Gõ từ 2 ký tự để thấy gợi ý; bấm vào một từ để xem nghĩa đầy đủ ngay tại đây.
                </p>

                {lookupLoading && (
                  <p className="mt-3 text-sm text-white/45" role="status">
                    Đang tìm gợi ý…
                  </p>
                )}

                {!lookupLoading && suggestions.length > 0 && (
                  <ul className="mt-3 space-y-1.5" aria-label="Gợi ý từ">
                    {suggestions.map((s) => (
                      <li key={s.word}>
                        <button
                          type="button"
                          onClick={(e) => handleSuggestionClick(s.word, e)}
                          className="flex min-h-[44px] w-full items-center gap-2.5 rounded-lg px-3 py-2.5 text-left text-sm text-white/85 transition-colors hover:bg-[var(--accent-soft)] hover:text-white focus:outline-hidden focus-visible:ring-2 focus-visible:ring-[var(--ring)] cursor-pointer"
                        >
                          <span className="min-w-0 flex-1 truncate">{s.word}</span>
                          {s.cefr_level && <CefrBadge level={s.cefr_level} size="mini" />}
                        </button>
                      </li>
                    ))}
                  </ul>
                )}

                {!lookupLoading && lookupSearched && suggestions.length === 0 && (
                  <p className="mt-3 rounded-xl border border-white/5 bg-white/[0.03] px-4 py-3 text-sm leading-relaxed text-white/55">
                    Chưa có gợi ý nào cho “{lookupQuery.trim()}”. Hãy kiểm tra lại chính tả,
                    thử một tiền tố khác, hoặc mở trang Từ điển để tra đầy đủ. Nếu bạn đang
                    dùng với tư cách khách và từ cần đăng nhập mới tra được, hãy đăng nhập
                    rồi thử lại.
                  </p>
                )}
              </div>
            )}

            {activeTab === 'feedback' && (
              <div role="tabpanel" aria-label="Góp ý">
                <FeedbackForm idPrefix="help-feedback" />
                <p className="mt-4 border-t border-white/5 pt-3 text-xs leading-relaxed text-white/40">
                  ArticlesPractice do một người vận hành — mọi góp ý đều được đọc, và
                  thường được phản hồi trong ít ngày nếu bạn để lại email liên hệ.
                </p>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Popup tra từ: đóng popup chỉ xoá state này — panel giữ nguyên. */}
      {popup && (
        <WordPopup
          word={popup.word}
          position={popup.position}
          onClose={() => setPopup(null)}
        />
      )}
    </>
  );
}
