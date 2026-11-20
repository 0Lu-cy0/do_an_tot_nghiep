import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
  AppSettings,
  Segment,
  TypingDisplayFont,
  TypingDisplaySettings,
  Word,
  PracticeMode,
} from '../types';
import TypingWord from './TypingWord';
import { useSettings, DEFAULT_TYPING_DISPLAY } from '../hooks/useSettings';
import { effectivePendingOpacity, typingSentenceColor } from '../lib/typingDisplayColors';

/** TYPING-DISPLAY: nấc kiểu chữ → font-family của div câu. Cả 4 phông
 * đều đã được app nạp sẵn (Google Fonts ở index.css). */
const SENTENCE_FONT_FAMILY: Record<TypingDisplayFont, string> = {
  georgia: "'Georgia', 'Times New Roman', serif",
  lora: "'Lora', Georgia, 'Times New Roman', serif",
  sans: "'Inter', system-ui, sans-serif",
  mono: "'JetBrains Mono', ui-monospace, SFMono-Regular, monospace",
};

/** TYPING-DISPLAY: mã hex của các màu chữ nền lấy từ NGUỒN DUY NHẤT
 * lib/typingDisplayColors (ĐỢT 2, P9; trước đây khai trùng với
 * swatch trong SettingsSections) qua hàm typingSentenceColor —
 * hàm tự chọn bảng classic/neo theo theme. 'white' không qua
 * đường inline: trắng giữ nguyên class text-white cũ để mặc
 * định không đổi một pixel. */

/** TYPING-DISPLAY: cỡ chữ nghĩa dịch tỉ lệ theo nấc cỡ chữ văn bản. */
const TRANSLATION_FONT_SIZE: Record<AppSettings['fontSize'], number> = {
  sm: 13,
  md: 15,
  lg: 17,
  xl: 19,
};

/** Ngữ cảnh tra từ (TT-05): câu chứa từ vừa bấm, để PracticePage ghi
 * vết tra kèm đúng câu gốc. Cộng thêm thuần tuý vào chữ ký cũ. */
export interface WordClickContext {
  segmentIndex: number;
  sentence: string;
}

interface TypingAreaProps {
  segments: Segment[];
  segmentIndex: number;
  wordIndex: number;
  charIndex: number;
  isSpace: boolean;
  isEnd: boolean;
  mode: PracticeMode;
  showTranslation: boolean;
  onWordClick: (word: string, event: React.MouseEvent, context: WordClickContext) => void;
  allowHoverTip: boolean;
  /** C-07: quay lại một câu ĐÃ hoàn thành để nghe/gõ lại. Chỉ là nút
   * riêng trong khối câu đã xong — bấm vào TỪ trong câu vẫn là tra từ
   * như cũ, không hijack. Tiến độ đã lưu không lùi theo lần quay lại
   * này (C-01: bản lưu chỉ tính mốc hoàn thành liên tục cao nhất). */
  onJumpToSegment?: (segmentIndex: number) => void;
}

// ─── ĐX-2 (rà soát gõ đoạn văn 2026-11-20): tách khối câu và ô từ
// thành hai component con có React.memo ───
//
// Trước đây thân TypingArea render trực tiếp toàn bộ cửa sổ ±10 câu sau
// MỖI phím gõ: React phải đối chiếu vài trăm component TypingWord dù
// engine chỉ đổi đúng một từ. Nay mỗi câu là một TypingSegmentBlock và
// mỗi từ là một TypingWordCell, cả hai đều memo hoá. Chìa khoá nằm ở
// props: TypingArea chỉ truyền xuống các giá trị ĐÃ GÁC theo từng câu
// (câu không phải câu hiện tại nhận activeWordIndex = -1, isSpace =
// false, charIndex = 0 — hằng số không đổi theo phím gõ) và theo từng
// từ (isSpace/charIndex chỉ thật sự truyền cho ô đang active), cộng
// object segment/word giữ nguyên identity nhờ engine sao chép theo
// đường đi. Nhờ vậy sau mỗi phím, chỉ block của câu hiện tại và ô của
// từ đang gõ (cộng ô vừa gõ xong) render lại; mọi block/ô còn lại được
// memo bỏ qua trọn vẹn. Cấu trúc DOM, class và hành vi hiển thị giữ
// nguyên từng chữ so với bản gộp trước.

interface TypingWordCellProps {
  word: Word;
  active: boolean;
  completed: boolean;
  /** Chỉ ô active mới nhận giá trị thật; ô khác nhận false/0 hằng số. */
  isSpace: boolean;
  charIndex: number;
  isDictation: boolean;
  isSegmentCompleted: boolean;
  caretDonePulse: boolean;
  display: TypingDisplaySettings;
  pendingOpacity: number;
  segmentIndex: number;
  sentence: string;
  onWordClick: TypingAreaProps['onWordClick'];
  setActiveWordEl: (el: HTMLSpanElement | null) => void;
}

const TypingWordCell = memo(function TypingWordCell({
  word,
  active,
  completed,
  isSpace,
  charIndex,
  isDictation,
  isSegmentCompleted,
  caretDonePulse,
  display,
  pendingOpacity,
  segmentIndex,
  sentence,
  onWordClick,
  setActiveWordEl,
}: TypingWordCellProps) {
  const handleClick = useCallback(
    (w: string, e: React.MouseEvent) => onWordClick(w, e, { segmentIndex, sentence }),
    [onWordClick, segmentIndex, sentence]
  );

  return (
    <span
      ref={active ? setActiveWordEl : undefined}
      className={`inline-block relative ${
        active ? 'active-word' : ''
      }`}
    >
      <span
        className={`word-wrapper relative transition-colors duration-200 ${
          completed
            ? 'text-white/35 is-completed'
            : 'is-pending'
        } ${active ? 'is-active' : ''}`}
      >
        <TypingWord
          word={word}
          isActive={active}
          isDictation={isDictation}
          isSegmentCompleted={isSegmentCompleted}
          caretDonePulse={caretDonePulse}
          display={display}
          pendingOpacity={pendingOpacity}
          onClick={handleClick}
        />
        {/* Active word bottom highlight */}
        {active && !isSpace && word.type === 'word' && (
          <span className="absolute -bottom-0.5 left-0 w-full h-[2px] bg-emerald-500/40 rounded-full" />
        )}
        {/* Dictation underline */}
        {isDictation && word.type === 'word' && !completed && !active && (
          <span className="dictation-underline absolute bottom-0 left-0 w-full h-[2px] bg-white/15 transition-opacity duration-200" />
        )}
      </span>

      {/* Space indicator between words */}
      {word.nextSpace && (
        <span className="inline-block relative w-[0.5em] h-[1em]">
          {/* BS-01: hiện con trỏ cả khi từ active đang ở
              cuối từ vừa được Backspace mở lại (charIndex
              chạm cuối từ, isSpace=false) — trước đây con
              trỏ chỉ hiện lúc chờ Space nên sau một lần
              Backspace ở đầu từ mới, con trỏ biến mất hẳn
              dù vị trí gõ đã về cuối từ trước. */}
          {active && (isSpace || charIndex >= word.word.length) && (
            <>
              <span className="absolute bottom-[2px] left-[1px] right-[1px] h-[2px] bg-white/20 rounded-full" />
              <span className="space-cursor absolute bottom-0 left-[2px] w-[0.35em] h-[6px] border-b-2 border-l-[1.5px] border-r-[1.5px] border-[var(--caret)] rounded-xs animate-blink" />
            </>
          )}
        </span>
      )}
    </span>
  );
});

interface TypingSegmentBlockProps {
  segment: Segment;
  segmentIndex: number;
  totalSegments: number;
  /** Câu đã hoàn thành (đứng trước câu hiện tại). */
  isCompleted: boolean;
  /** Câu đang gõ (đúng câu hiện tại và buổi chưa kết thúc). */
  isActive: boolean;
  /** Chỉ số từ đang gõ KHI câu này là câu hiện tại; câu khác nhận -1
   * hằng số để props không đổi theo phím gõ (điều kiện của memo). */
  activeWordIndex: number;
  /** Chỉ câu hiện tại mới nhận giá trị thật; câu khác nhận false/0. */
  isSpace: boolean;
  charIndex: number;
  mode: PracticeMode;
  showTranslation: boolean;
  display: TypingDisplaySettings;
  pendingOpacity: number;
  theme: AppSettings['theme'];
  translationFontSize: number;
  /** Đã gác ở TypingArea: chỉ block của câu hiện tại mới nhận cờ này. */
  caretDonePulse: boolean;
  onWordClick: TypingAreaProps['onWordClick'];
  onJumpToSegment?: (segmentIndex: number) => void;
  setActiveWordEl: (el: HTMLSpanElement | null) => void;
}

const TypingSegmentBlock = memo(function TypingSegmentBlock({
  segment,
  segmentIndex: si,
  totalSegments,
  isCompleted,
  isActive,
  activeWordIndex,
  isSpace,
  charIndex,
  mode,
  showTranslation,
  display,
  pendingOpacity,
  theme,
  translationFontSize,
  caretDonePulse,
  onWordClick,
  onJumpToSegment,
  setActiveWordEl,
}: TypingSegmentBlockProps) {
  // Tương đương đúng các helper isWordActive/isWordCompleted cũ của
  // TypingArea: activeWordIndex >= 0 ⟺ câu này là câu hiện tại.
  const isWordActive = (wi: number) => isActive && wi === activeWordIndex;
  const isWordCompleted = (wi: number) => {
    if (isCompleted) return true;
    if (activeWordIndex >= 0 && wi < activeWordIndex) return true;
    if (activeWordIndex >= 0 && wi === activeWordIndex && isSpace) return true;
    return false;
  };

  // Màu inline cho baseColor khác 'white' — hàm dùng chung
  // typingSentenceColor tự chọn bảng hex + nấc theo theme
  // (neo: biến thể đậm 95/80; classic: bảng gốc 90/60).
  // 'white' → null → màu đi qua class text-white như cũ.
  const sentenceColor = typingSentenceColor(
    display.baseColor,
    theme,
    isCompleted,
  );

  return (
    <div
      className="segment mb-8 transition-all duration-500"
      // TYPING-DISPLAY: độ mờ wrapper theo trạng thái câu — đã
      // xong theo completedOpacity; câu đang gõ VÀ câu sắp tới
      // đều rõ hoàn toàn (1). Trước đây câu sắp tới bị nhân
      // thêm pendingOpacity ở chính lớp wrapper này, chồng lên
      // màu câu 60% và opacity ký tự pending nên chữ sắp tới
      // tối hơn hẳn dòng đang gõ; user chốt 2026-11-04: mặc
      // định mọi chữ CHƯA gõ phải cùng màu với dòng đang gõ,
      // nên pendingOpacity từ nay CHỈ điều khiển lớp ký tự
      // pending trong TypingWord (áp đồng nhất cho ký tự chưa
      // gõ ở mọi câu). Style inline vì giá trị % tuỳ biến.
      style={{
        opacity: isCompleted
          ? display.completedOpacity / 100
          : 1,
      }}
    >
      {/* Segment number indicator */}
      {isActive && (
        <div className="flex items-center gap-2 mb-2">
          <span className="text-[10px] font-mono font-bold px-1.5 py-0.5 rounded bg-[var(--accent-soft)] text-[var(--accent)] border border-[color-mix(in_srgb,var(--accent)_35%,transparent)]">
            {si + 1}/{totalSegments}
          </span>
        </div>
      )}

      {/* C-07: điểm vào quay lại cho câu ĐÃ xong — trước đây bấm
          vào câu đã xong không có phản hồi gì và cũng không có nút
          câu trước. Nút này nhảy vị trí gõ/nghe về đầu câu đó để
          gõ lại (engine.jumpToSegment); tiến độ ĐÃ LƯU không lùi
          theo vì bản lưu neo ở mốc hoàn thành liên tục (C-01). */}
      {isCompleted && onJumpToSegment && (
        <div className="flex items-center gap-2 mb-2">
          <span className="text-[10px] font-mono font-bold px-1.5 py-0.5 rounded bg-white/5 text-white/35 border border-white/10">
            {si + 1}/{totalSegments}
          </span>
          <button
            type="button"
            onClick={() => onJumpToSegment(si)}
            className="px-2 py-1 min-h-[28px] text-[11px] font-semibold rounded-md border border-white/10 bg-white/5 text-white/50 hover:text-white hover:bg-white/10 transition-all focus:outline-hidden focus-visible:ring-2 focus-visible:ring-[var(--ring)]"
            title="Quay lại câu này để nghe và gõ lại — tiến độ đã lưu của bạn không đổi"
            aria-label={`Quay lại câu ${si + 1} để gõ lại`}
          >
            ↩ Gõ lại câu này
          </button>
        </div>
      )}

      {/* English text with typing words */}
      {/* TYPING-DISPLAY: font theo nấc kiểu chữ (thay Georgia cứng);
          màu chữ nền theo baseColor ở HAI mức: mức cao cho
          mọi câu CHƯA GÕ XONG (đang gõ + sắp tới — cùng một
          màu như dòng đang gõ, user chốt 2026-11-04) và mức
          thấp cho câu ĐÃ XONG (phần chữ đã gõ, lùi về nền).
          'white' giữ class cũ tương ứng hai mức; màu khác
          dùng color-mix qua typingSentenceColor — classic
          90/60 với bảng hex gốc, neo 95/80 với biến thể đậm
          cùng họ (sân khấu gõ sáng 2026-11-16). Màu trạng
          thái trong TypingWord không bị ảnh hưởng vì có
          class màu riêng đè lên màu thừa hưởng này. */}
      <div
        className={`sentence leading-[2.6] tracking-wide ${
          display.baseColor === 'white'
            ? isCompleted
              ? 'text-white/60'
              : 'text-white/90'
            : ''
        }`}
        style={{
          fontFamily: SENTENCE_FONT_FAMILY[display.font],
          ...(sentenceColor ? { color: sentenceColor } : {}),
        }}
      >
        {segment.words.map((word: Word, wi: number) => {
          const active = isWordActive(wi);
          const completed = isWordCompleted(wi);

          return (
            <TypingWordCell
              key={word.id}
              word={word}
              active={active}
              completed={completed}
              isSpace={active ? isSpace : false}
              charIndex={active ? charIndex : 0}
              isDictation={mode === 'dictation'}
              isSegmentCompleted={isCompleted}
              caretDonePulse={active && caretDonePulse}
              display={display}
              pendingOpacity={pendingOpacity}
              segmentIndex={si}
              sentence={segment.text}
              onWordClick={onWordClick}
              setActiveWordEl={setActiveWordEl}
            />
          );
        })}
      </div>

      {/* Translation — P1-6 (Đợt 3): ở chế độ Nghe chép, bản dịch là
          đáp án nên chỉ hiện với câu ĐÃ hoàn thành; câu đang chép và
          câu chưa tới phải ẩn. (Khi người dùng bấm Esc xem gợi ý, trang
          tạm chuyển mode sang 'follow' nên bản dịch hiện cùng gợi ý —
          đúng ý nghĩa "xem trộm" có chủ đích.) */}
      {showTranslation && segment.translation && (mode !== 'dictation' || isCompleted) && (
        <div
          data-tier={
            isActive ? 'active' : isCompleted ? 'completed' : 'upcoming'
          }
          className={`segment-translation mt-1.5 leading-relaxed transition-all duration-500 ${
            isActive
              ? 'text-[color-mix(in_srgb,var(--accent)_60%,transparent)]'
              : isCompleted
                ? 'text-[color-mix(in_srgb,var(--accent)_20%,transparent)]'
                : 'text-[color-mix(in_srgb,var(--accent)_30%,transparent)]'
          }`}
          // TYPING-DISPLAY: cỡ dịch tỉ lệ theo nấc cỡ chữ văn bản
          // (sm 13 · md 15 · lg 17 · xl 19px) thay cho 15px cứng.
          style={{
            fontFamily: "'Inter', sans-serif",
            fontSize: translationFontSize,
          }}
        >
          {segment.translation}
        </div>
      )}
    </div>
  );
});

// ĐX-2: TypingArea cũng bọc memo — props của nó (segments theo identity
// của engine, các chỉ số vị trí, mode, hai callback đã ổn định ở trang)
// không đổi khi trang render lại vì lý do ngoài luồng gõ (đồng hồ hiển
// thị tick mỗi giây, mở/đóng popup tra từ…) nên các lượt render đó nay
// bỏ qua toàn bộ vùng gõ thay vì đối chiếu lại từ đầu.
const TypingArea = memo(function TypingArea({
  segments,
  segmentIndex,
  wordIndex,
  charIndex,
  isSpace,
  isEnd,
  mode,
  showTranslation,
  onWordClick,
  allowHoverTip,
  onJumpToSegment,
}: TypingAreaProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const activeWordRef = useRef<HTMLSpanElement | null>(null);

  // ĐX-2: callback ref ỔN ĐỊNH cho span của từ đang gõ — ô từ truyền
  // xuống TypingWordCell (bản cũ gán thẳng activeWordRef vào ref prop
  // ngay trong map; qua callback ref có identity cố định này, props
  // của các ô không đổi theo lần render).
  const setActiveWordEl = useCallback((el: HTMLSpanElement | null) => {
    activeWordRef.current = el;
  }, []);

  // TYPING-DISPLAY: đọc bộ tuỳ chỉnh hiển thị từ store cài đặt dùng
  // chung; merge phòng thủ với mặc định vì bản đã lưu có thể thiếu
  // từng khoá (object lồng — cùng nguyên tắc normalize ở useSettings).
  const { settings } = useSettings();
  // ĐX-2: memo hoá object display — bản cũ spread tạo object MỚI ở mỗi
  // render, khiến prop display của mọi TypingWord đổi identity liên
  // tục và vô hiệu hoá memo ở tầng dưới. Nay chỉ tính lại khi chính
  // settings.typingDisplay đổi.
  const display = useMemo(
    () => ({ ...DEFAULT_TYPING_DISPLAY, ...settings.typingDisplay }),
    [settings.typingDisplay]
  );
  const pendingOpacity = effectivePendingOpacity(display, settings.theme);

  // Auto-scroll to active word
  useEffect(() => {
    if (activeWordRef.current) {
      const wordEl = activeWordRef.current;
      const rect = wordEl.getBoundingClientRect();
      const viewportH = window.innerHeight;

      if (rect.top > viewportH * 0.7 || rect.top < 100) {
        wordEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }
    }
  }, [segmentIndex, wordIndex]);

  // Micro-feedback 4.5 (Da-3): pulse caret khi HOÀN THÀNH CÂU bằng gõ.
  // Tín hiệu hoàn thành câu sống Ở ĐÂY (segmentIndex tăng), không có
  // trong TypingWord — từ cuối câu cũ mất caret ngay khi câu xong nên
  // pulse áp lên caret của từ active đầu câu MỚI, giữ 600ms một lần.
  // Điều kiện chống pulse giả: segmentIndex chỉ tăng đúng 1 VÀ lần
  // render trước đang đứng ở TỪ CUỐI của câu vừa xong (nhảy câu bằng
  // nút "Gõ lại"/phím tắt từ vị trí giữa câu không kích hoạt; nhảy
  // lùi càng không). Chỉ lớp trình bày — engine không đổi.
  const prevPositionRef = useRef({ segmentIndex, wordIndex });
  const [caretDonePulse, setCaretDonePulse] = useState(false);
  useEffect(() => {
    const prev = prevPositionRef.current;
    prevPositionRef.current = { segmentIndex, wordIndex };
    if (isEnd) return;
    const prevSegment = segments[prev.segmentIndex];
    const completedByTyping =
      segmentIndex === prev.segmentIndex + 1 &&
      prevSegment !== undefined &&
      prev.wordIndex >= prevSegment.words.length - 1;
    if (!completedByTyping) return;
    setCaretDonePulse(true);
  }, [segmentIndex, wordIndex, isEnd, segments]);
  // Timer tắt pulse tách riêng theo STATE (không gắn vào effect phát
  // hiện): người học gõ tiếp trong cửa sổ 600ms không được xoá timer
  // làm caret kẹt màu xanh — hết 600ms kể từ lần bật, pulse tự tắt.
  useEffect(() => {
    if (!caretDonePulse) return;
    const timer = setTimeout(() => setCaretDonePulse(false), 600);
    return () => clearTimeout(timer);
  }, [caretDonePulse]);

  // P2-2 (Đợt 4): cửa sổ hoá — trước đây render TOÀN BỘ bài (bài dài 657
  // câu = hàng chục nghìn node DOM, mỗi lần gõ phím là một lượt re-render
  // trên toàn bộ cây đó). Nay chỉ render ±WINDOW_RADIUS câu quanh câu hiện
  // tại; cửa sổ trượt theo segmentIndex nên câu đang gõ luôn ở giữa vùng
  // hiển thị và hành vi mờ dần trong cửa sổ giữ nguyên.
  // Đã rà các phụ thuộc vào DOM toàn bài trước khi cắt:
  // - Tự cuộn chỉ dùng activeWordRef của TỪ đang gõ — từ này luôn thuộc
  //   câu hiện tại nên luôn nằm trong cửa sổ. ✓
  // - Popup tra từ (WordLookup) định vị position:fixed theo toạ độ click,
  //   không đo vị trí phần tử trong danh sách. ✓
  // - Không nơi nào trong cụm luyện tập querySelector theo danh sách câu.
  const WINDOW_RADIUS = 10;
  const windowStart = Math.max(0, segmentIndex - WINDOW_RADIUS);
  const windowEnd = Math.min(segments.length - 1, segmentIndex + WINDOW_RADIUS);
  const visibleSegments = segments.slice(windowStart, windowEnd + 1);

  return (
    // Nới bề ngang vòng 2 (2026-10-27): div gốc từng tự ghim max-w-3xl
    // (768px) mx-auto nên vùng câu/gõ luôn hẹp ở giữa dù container <main>
    // đã nới lên --container-content (1280px ở ≥lg) ở vòng 1. Nay bỏ ghim,
    // vùng gõ theo trọn bề ngang container cha (≥lg 1280px, <lg 896px
    // như main vốn có). Câu là các span inline-block tự xuống dòng nên
    // bề ngang trung gian không vỡ hàng từ; cỡ chữ/màu/độ mờ giữ nguyên.
    <div ref={containerRef} className={`typing-area ${allowHoverTip ? 'allow-hover-tip' : ''}`}>
      {/* C-06 (Đợt C): điểm vào tra từ phải NHÌN THẤY được — cơ chế
          bấm-từ → WordLookup (tra + tự vào hàng ôn + nút Lưu vào sổ)
          đã có sẵn nhưng trang không hề nói, nên người dùng không
          tìm thấy. Một dòng gợi ý tĩnh, không bắt phím/không chặn
          click nên không ảnh hưởng luồng gõ toàn cục. */}
      <p className="mb-4 text-xs text-white/35">
        💡 Bấm vào một từ trong câu để tra nghĩa — từ tra được sẽ tự vào hàng ôn, và bạn có thể lưu vào sổ từ ngay trong thẻ từ.
      </p>
      {visibleSegments.map((segment, vi) => {
        const si = windowStart + vi;
        const isCurrent = si === segmentIndex;
        return (
          <TypingSegmentBlock
            key={segment.id}
            segment={segment}
            segmentIndex={si}
            totalSegments={segments.length}
            isCompleted={si < segmentIndex}
            isActive={isCurrent && !isEnd}
            activeWordIndex={isCurrent ? wordIndex : -1}
            isSpace={isCurrent ? isSpace : false}
            charIndex={isCurrent ? charIndex : 0}
            mode={mode}
            showTranslation={showTranslation}
            display={display}
            pendingOpacity={pendingOpacity}
            theme={settings.theme}
            translationFontSize={TRANSLATION_FONT_SIZE[settings.fontSize]}
            caretDonePulse={isCurrent && caretDonePulse}
            onWordClick={onWordClick}
            onJumpToSegment={onJumpToSegment}
            setActiveWordEl={setActiveWordEl}
          />
        );
      })}
    </div>
  );
});

export default TypingArea;
