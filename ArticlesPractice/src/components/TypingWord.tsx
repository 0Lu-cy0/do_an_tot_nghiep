import { memo, useEffect, useMemo, useState } from 'react';
import type { TypingDisplaySettings, TypingDisplayWeight, Word } from '../types';
import { foldedCharsEqual } from '../utils/foldDiacritics';
import { DEFAULT_TYPING_DISPLAY } from '../hooks/useSettings';

interface TypingWordProps {
  word: Word;
  isActive: boolean;   // Is this the currently-being-typed word
  isDictation: boolean; // Hide the original text
  /** TYPING-DISPLAY: các nấc hiển thị vùng gõ (độ rõ chưa gõ, độ đậm
   * đang gõ/đã gõ) do TypingArea truyền xuống sau khi đã merge mặc
   * định. Tuỳ chọn: không truyền thì dùng DEFAULT_TYPING_DISPLAY —
   * diện mạo y hệt trước khi có bộ tuỳ chỉnh. Màu trạng thái
   * (emerald/đỏ/amber) KHÔNG đi qua prop này và không đổi được. */
  display?: TypingDisplaySettings;
  /** Độ rõ HIỆU DỤNG (%) của ký tự chưa gõ sau khi đã bù theo
   * theme (xem effectivePendingOpacity ở lib/typingDisplayColors):
   * nơi gọi tính sẵn theo theme của nó; không truyền thì dùng
   * thẳng display.pendingOpacity như cũ. */
  pendingOpacity?: number;
  /** C-02: câu chứa từ này đã hoàn thành (đã sang câu tiếp) — render
   * sạch theo đúng văn bản gốc, không giữ chữ sai màu đỏ của lúc gõ. */
  isSegmentCompleted?: boolean;
  /** Micro-feedback 4.5 (Da-3): TypingArea bật cờ này 600ms ngay sau
   * khi một câu vừa hoàn thành bằng gõ — caret của từ active đầu câu
   * mới pulse sang --state-correct một lần. Tuỳ chọn: không truyền
   * (mặc định false) thì hành vi caret như cũ. */
  caretDonePulse?: boolean;
  /** GÕ NGHIÊM KHẮC HỌC TỪ (2026-11-21): ký tự sai đang chớp tại
   * vị trí con trỏ trong cửa sổ khoá 500 ms (engine riêng của Học
   * từ không cho ký tự sai vào input nên cần kênh hiển thị riêng).
   * Tuỳ chọn: không truyền (mặc định undefined) thì render y hệt
   * hiện tại — trang Practice không truyền prop này. */
  wrongFlash?: string | null;
  onClick?: (word: string, event: React.MouseEvent) => void;
}

interface CharSegment {
  // CASE-WARN: 'caseWarning' = đúng chữ nhưng lệch hoa/thường — cảnh báo
  // vàng nhẹ, vẫn tính ĐÚNG (engine chấm không phân biệt hoa/thường),
  // KHÔNG phải 'wrong'.
  type: 'correct' | 'wrong' | 'pending' | 'complete' | 'cursor' | 'caseWarning';
  text: string;
}

/** TYPING-DISPLAY: nấc độ đậm → class Tailwind. 'normal' là chuỗi
 * rỗng (không thêm class) để mặc định giữ đúng diện mạo cũ. */
const WEIGHT_CLASS: Record<TypingDisplayWeight, string> = {
  normal: '',
  medium: 'font-medium',
  bold: 'font-bold',
};

// ĐX-2 (rà soát gõ đoạn văn 2026-11-20): bọc React.memo — engine giữ
// identity cho mọi word ngoài vị trí gõ nên props của chúng không đổi
// giữa hai lần render; memo cho phép React bỏ qua toàn bộ thân component
// (và cây span ký tự) của hàng trăm từ không liên quan sau mỗi phím gõ.
// Props đều là primitive hoặc object có identity ổn định (word của
// engine, display đã memo hoá ở TypingArea, DEFAULT_TYPING_DISPLAY là
// hằng module) nên phép so sánh nông mặc định là đủ và an toàn.
function TypingWord({ word, isActive, isDictation, isSegmentCompleted, caretDonePulse, wrongFlash, onClick, display = DEFAULT_TYPING_DISPLAY, pendingOpacity }: TypingWordProps) {
  // Độ rõ ký tự chưa gõ: ưu tiên giá trị hiệu dụng nơi gọi đã
  // bù theo theme; thiếu thì lấy nấc gốc trong display.
  const pendingPct = pendingOpacity ?? display.pendingOpacity;
  const segments = useMemo((): CharSegment[] => {
    const result: CharSegment[] = [];

    // C-02: câu đã hoàn thành thì hiển thị SẠCH bằng văn bản gốc —
    // trước đây từ nào từng gõ sai (input còn ký tự sai) giữ nguyên
    // chữ đỏ + nền đỏ mãi mãi sau khi đã sang câu tiếp, dù người học
    // đã gõ xong câu đó. Văn bản hiển thị vẫn là văn bản gốc, nhưng
    // các VỊ TRÍ đã gõ sai được đánh dấu đỏ: nếu nuốt cả dấu lỗi thì
    // riêng từ CUỐI câu không bao giờ hiện sai — lần gõ chốt từ và
    // lần chuyển câu nằm trong cùng một commit state, ký tự sai chưa
    // kịp vẽ đỏ đã bị nhánh này thay bằng văn bản sạch (báo lỗi của
    // user 2026-10-25: gõ chữ nào ở ký tự cuối của từ cuối câu cũng
    // không thấy báo sai, câu hoàn thành ngay).
    if (isSegmentCompleted && word.input.length > 0) {
      let runType: 'complete' | 'wrong' | 'caseWarning' | null = null;
      let runText = '';
      for (let i = 0; i < word.word.length; i++) {
        const typed = word.input[i];
        // GẬP DẤU PHỤ (2026-11-16): "khác" = khác cả khi đã gập dấu —
        // gõ "e" cho "é" không phải lỗi và cũng không phải cảnh báo.
        const differs = typed !== undefined && !foldedCharsEqual(typed, word.word[i]);
        // CASE-WARN: không differs (cùng chữ khi hạ thường) nhưng khác
        // nguyên dạng → chỉ lệch hoa/thường: run cảnh báo vàng, nằm lại
        // sau khi đã gõ qua — vẫn tính đúng, không đánh dấu đỏ. Riêng
        // run cảnh báo hiện ký tự ĐÃ GÕ (user chốt 4/11 sau khi xem
        // live: giữ "bằng chứng" chữ thường đã gõ); hai run 'complete'
        // và 'wrong' (lỗi thật) vẫn hiện ký tự ĐÍCH theo thông lệ C-02.
        // Điều kiện hạ-thường-bằng-nhau phân biệt lệch hoa/thường THẬT
        // ("É" cho "é") với lệch dấu phụ ("e" cho "é" — khớp trọn vẹn
        // theo luật gập, hiện 'complete' bằng ký tự đích nguyên dạng).
        const caseDiffers = !differs && typed !== undefined && typed !== word.word[i]
          && typed.toLowerCase() === word.word[i].toLowerCase();
        const t = differs ? 'wrong' : caseDiffers ? 'caseWarning' : 'complete';
        const displayChar = t === 'caseWarning' && typed !== undefined ? typed : word.word[i];
        if (t === runType) {
          runText += displayChar;
        } else {
          if (runType !== null) result.push({ type: runType, text: runText });
          runType = t;
          runText = displayChar;
        }
      }
      if (runType !== null) result.push({ type: runType, text: runText });
      return result;
    }

    if (!word.input.length) {
      // No input yet — show full word as pending
      // GÕ NGHIÊM KHẮC HỌC TỪ: ký tự sai chớp ngay tại con trỏ
      // (trước cả ký tự chờ đầu tiên) trong cửa sổ khoá.
      if (wrongFlash) {
        result.push({ type: 'wrong', text: wrongFlash });
      }
      // Insert cursor at the beginning if active
      if (isActive) {
        result.push({ type: 'cursor', text: '' });
      }
      result.push({ type: 'pending', text: word.word });
      return result;
    }

    // Full word typed and fully correct — CASE-WARN: đường tắt một block
    // 'complete' CHỈ dùng khi khớp TUYỆT ĐỐI cả hoa/thường. Đúng chữ mà
    // lệch hoa/thường thì KHÔNG đi đường tắt: rơi xuống vòng per-char bên
    // dưới để ký tự lệch hiện vàng (điểm vẫn tính đúng như cũ).
    if (word.input.length >= word.word.length && word.input === word.word) {
      result.push({ type: 'complete', text: word.input });
      return result;
    }

    // Compare character by character
    let currentType: 'correct' | 'wrong' | 'caseWarning' | null = null;
    let currentText = '';

    for (let i = 0; i < word.input.length; i++) {
      const inputChar = word.input[i];
      const expectedChar = word.word[i];
      // GẬP DẤU PHỤ (2026-11-16): đúng = khớp sau khi gập dấu (như
      // engine chấm). Lệch dấu phụ ("e" cho "é") là khớp TRỌN VẸN —
      // hiện 'correct' trên ký tự đã gõ, không vàng, không đỏ.
      const isRight = !!expectedChar && foldedCharsEqual(inputChar, expectedChar);

      // CASE-WARN: đúng chữ nhưng chỉ lệch hoa/thường (hạ thường thì
      // bằng nhau, nguyên dạng thì khác) → 'caseWarning' vàng nhẹ
      // trên ký tự ĐÃ GÕ, vẫn tính đúng; sai hẳn (khác cả khi gập)
      // mới là 'wrong'.
      const charType: 'correct' | 'wrong' | 'caseWarning' = !isRight
        ? 'wrong'
        : inputChar !== expectedChar && inputChar.toLowerCase() === expectedChar.toLowerCase()
          ? 'caseWarning'
          : 'correct';

      if (charType === currentType) {
        currentText += inputChar;
      } else {
        if (currentType !== null) {
          result.push({ type: currentType, text: currentText });
        }
        currentType = charType;
        currentText = inputChar;
      }
    }

    if (currentType !== null) {
      result.push({ type: currentType, text: currentText });
    }

    // Insert cursor at current position if active and not fully typed
    if (isActive && word.input.length < word.word.length) {
      result.push({ type: 'cursor', text: '' });
    }

    // Remaining untyped characters
    if (word.input.length < word.word.length) {
      result.push({ type: 'pending', text: word.word.slice(word.input.length) });
    }

    // GÕ NGHIÊM KHẮC HỌC TỪ: chớp ký tự sai ngay trước con trỏ
    // (ký tự sai không nằm trong input nên chèn như một run 'wrong'
    // độc lập tại đúng vị trí đang gõ; style 'wrong' có sẵn lo phần
    // màu — ở scope .study-typing-stage của Neo nó tự theo luật
    // dịch tông đã khoá của sân khấu đó).
    if (wrongFlash) {
      const flashSeg: CharSegment = { type: 'wrong', text: wrongFlash };
      const cursorIdx = result.findIndex((s) => s.type === 'cursor');
      if (cursorIdx >= 0) {
        result.splice(cursorIdx, 0, flashSeg);
      } else {
        const pendingIdx = result.findIndex((s) => s.type === 'pending');
        if (pendingIdx >= 0) result.splice(pendingIdx, 0, flashSeg);
        else result.push(flashSeg);
      }
    }

    return result;
  }, [word.input, word.word, isActive, isSegmentCompleted, wrongFlash]);

  // Micro-feedback caret (mục 4.5, Da-3) — CHỈ lớp trình bày, suy từ
  // segments đã tính ở trên, không đổi logic gõ/chấm: từ active vừa có
  // ký tự sai (segment 'wrong') thì caret mang class caret-fb-error
  // (--state-error + rung shake) và GIỮ trạng thái đó 300ms sau ký tự
  // sai cuối cùng (mỗi ký tự sai mới đổi wrongSignature → hẹn giờ lại
  // từ đầu) rồi trả về --caret. Màu ký tự đúng/sai giữ nguyên (4.7) —
  // caret chỉ là kênh phụ. Toàn bộ hiệu ứng gói sau --caret-feedback
  // ở index.css (đổi 1 giá trị là tắt trọn gói).
  const wrongSignature = useMemo(
    () => segments.filter((seg) => seg.type === 'wrong').map((seg) => seg.text).join('|'),
    [segments]
  );
  const hasWrong = wrongSignature.length > 0;
  const [caretErrorFlash, setCaretErrorFlash] = useState(false);
  useEffect(() => {
    if (!isActive || !hasWrong) {
      setCaretErrorFlash(false);
      return;
    }
    setCaretErrorFlash(true);
    const timer = setTimeout(() => setCaretErrorFlash(false), 300);
    return () => clearTimeout(timer);
  }, [isActive, hasWrong, wrongSignature]);

  const isCompleted = word.input.length >= word.word.length;
  // HIDDEN-WORD-LEAK: ở chế độ ẨN mặt chữ (isDictation — Nghe chép ở
  // trang Practice; listen/spell ở Học từ) mà từ CHƯA gõ xong thì đáp án
  // đang bị giấu có chủ đích (chữ chưa gõ vẽ thành gạch dưới) — nhưng
  // tooltip "Bấm để tra từ: <nguyên từ>" + click tra từ lại lộ trọn đáp
  // án khi chưa gõ chữ nào. Siết ngay tại canClick: cả ba bề mặt (title,
  // onClick, class cursor-pointer/hover) đều suy ra từ biến này nên chỉ
  // cần chặn ở đây. Từ đã gõ xong (isCompleted) hoặc ngoài chế độ ẩn
  // chữ → tra từ bình thường như cũ.
  const targetHidden = Boolean(isDictation) && !isCompleted;
  const canClick = word.type === 'word' && !targetHidden;

  // P1-7 (Đợt 3): từ KHÔNG còn là tab-stop (đã gỡ role="button"/tabIndex
  // và handler Enter/Space đi kèm). Lý do dứt điểm xung đột phím Tab:
  // mỗi từ từng là một điểm dừng Tab (bài dài = hàng nghìn điểm) trong khi
  // Tab bị chiếm làm phím phát lại, khiến cả hai đường đều tắc; thêm nữa
  // Space trên từ đang focus vừa là phím gõ vừa kích hoạt tra từ. Tra từ
  // vẫn nguyên bằng click chuột — không tính năng nào cần focus từng từ.
  return (
    <span
      className={`typing-word rounded-xs ${isCompleted ? 'is-completed' : 'is-pending'} ${isActive ? 'is-active' : ''} ${
        canClick ? 'cursor-pointer hover:bg-white/10 rounded-xs transition-colors' : ''
      }`}
      // C-06 (Đợt C): tooltip nói rõ từ bấm được để tra — trước đây
      // điểm vào tra từ chỉ có cursor/hover mờ, người dùng không
      // nhận ra tính năng tồn tại trên trang luyện tập.
      title={canClick ? `Bấm để tra từ: ${word.word}` : undefined}
      onClick={(e) => canClick && onClick?.(word.word, e)}
    >
      {segments.map((seg, i) => {
        // Cursor element
        if (seg.type === 'cursor') {
          return (
            <span
              key={`cursor-${i}`}
              className={`inline-block w-[2px] h-[1.1em] align-text-bottom relative top-[0.12em] mx-[0px] ${
                caretErrorFlash
                  ? 'caret-fb-error'
                  : caretDonePulse
                    ? 'caret-fb-done'
                    : 'bg-[var(--caret)] animate-blink'
              }`}
            />
          );
        }

        if (seg.type === 'pending' && isDictation && word.type === 'word') {
          // In dictation mode, show hidden chars for pending text (styled to look like underscores)
          return (
            <span key={i} className="inline-block">
              {seg.text.split('').map((char, ci) => (
                <span
                  key={ci}
                  className="dictation-char-hidden inline-block w-[0.55em] text-center mx-[1px] border-b border-white/20 text-transparent select-none transition-all duration-200"
                >
                  {char}
                </span>
              ))}
            </span>
          );
        }

        // TYPING-DISPLAY: độ đậm theo trạng thái — TỪ đang gõ dùng
        // activeWeight (áp cho toàn bộ run của từ, gồm cả phần chưa
        // gõ của chính từ đó); chữ đã gõ (run 'correct' ở từ đã qua
        // + run 'complete') dùng completedWeight. Màu trạng thái giữ
        // nguyên tuyệt đối, chỉ đậm/nhạt thay đổi theo nấc.
        const weightClass = isActive
          ? WEIGHT_CLASS[display.activeWeight]
          : seg.type === 'correct' || seg.type === 'complete'
            ? WEIGHT_CLASS[display.completedWeight]
            : '';
        const withWeight = (base: string) =>
          [base, weightClass].filter(Boolean).join(' ');

        // TYPING-DISPLAY: run chưa gõ (pending) lấy độ rõ từ nấc
        // pendingOpacity qua style inline (giá trị % tuỳ biến — tránh
        // sinh class Tailwind động). Ngoại lệ tuyệt đối: pending của
        // từ vựng ở chế độ nghe chép đã bị nhánh ẩn ký tự phía trên
        // xử lý; nhánh opacity-0 ở đây là lớp gác cuối, KHÔNG bao giờ
        // được thay bằng nấc (lộ đáp án nghe chép).
        const isPendingRun = seg.type === 'pending';
        const hideForDictation = isPendingRun && isDictation && word.type === 'word';

        const className =
          seg.type === 'correct'
            ? withWeight(isActive ? 'text-emerald-400' : 'text-emerald-400/70')
            : seg.type === 'wrong'
              ? withWeight('text-red-400 bg-red-400/10 rounded-xs')
              : seg.type === 'caseWarning'
                ? // CASE-WARN: vàng nhẹ, KHÔNG nền — chỉ nhắc hoa/thường,
                  // không doạ như lỗi đỏ; vẫn là ký tự tính đúng.
                  withWeight('text-amber-300')
                : seg.type === 'complete'
                  ? weightClass
                  : hideForDictation
                    ? 'opacity-0'
                    : weightClass;

        return (
          <span
            key={i}
            className={className}
            style={
              isPendingRun && !hideForDictation
                ? { opacity: pendingPct / 100 }
                : undefined
            }
          >
            {seg.text}
          </span>
        );
      })}
    </span>
  );
}

export default memo(TypingWord);
