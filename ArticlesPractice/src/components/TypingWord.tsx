import { useEffect, useMemo, useState } from 'react';
import type { Word } from '../types';

interface TypingWordProps {
  word: Word;
  isActive: boolean;   // Is this the currently-being-typed word
  isDictation: boolean; // Hide the original text
  /** C-02: câu chứa từ này đã hoàn thành (đã sang câu tiếp) — render
   * sạch theo đúng văn bản gốc, không giữ chữ sai màu đỏ của lúc gõ. */
  isSegmentCompleted?: boolean;
  /** Micro-feedback 4.5 (Da-3): TypingArea bật cờ này 600ms ngay sau
   * khi một câu vừa hoàn thành bằng gõ — caret của từ active đầu câu
   * mới pulse sang --state-correct một lần. Tuỳ chọn: không truyền
   * (mặc định false) thì hành vi caret như cũ. */
  caretDonePulse?: boolean;
  onClick?: (word: string, event: React.MouseEvent) => void;
}

interface CharSegment {
  // CASE-WARN: 'caseWarning' = đúng chữ nhưng lệch hoa/thường — cảnh báo
  // vàng nhẹ, vẫn tính ĐÚNG (engine chấm không phân biệt hoa/thường),
  // KHÔNG phải 'wrong'.
  type: 'correct' | 'wrong' | 'pending' | 'complete' | 'cursor' | 'caseWarning';
  text: string;
}

export default function TypingWord({ word, isActive, isDictation, isSegmentCompleted, caretDonePulse, onClick }: TypingWordProps) {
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
        const differs = typed !== undefined && typed.toLowerCase() !== word.word[i].toLowerCase();
        // CASE-WARN: không differs (cùng chữ khi hạ thường) nhưng khác
        // nguyên dạng → chỉ lệch hoa/thường: run cảnh báo vàng, nằm lại
        // sau khi đã gõ qua — vẫn tính đúng, không đánh dấu đỏ. Riêng
        // run cảnh báo hiện ký tự ĐÃ GÕ (user chốt 4/11 sau khi xem
        // live: giữ "bằng chứng" chữ thường đã gõ); hai run 'complete'
        // và 'wrong' (lỗi thật) vẫn hiện ký tự ĐÍCH theo thông lệ C-02.
        const caseDiffers = !differs && typed !== undefined && typed !== word.word[i];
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
      const isRight = !!expectedChar && inputChar.toLowerCase() === expectedChar.toLowerCase();

      // CASE-WARN: đúng chữ (isRight theo hạ thường) nhưng khác nguyên
      // dạng → 'caseWarning' vàng nhẹ trên ký tự ĐÃ GÕ, vẫn tính đúng;
      // chỉ sai hẳn (khác cả khi hạ thường) mới là 'wrong'.
      const charType: 'correct' | 'wrong' | 'caseWarning' = !isRight
        ? 'wrong'
        : inputChar !== expectedChar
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

    return result;
  }, [word.input, word.word, isActive, isSegmentCompleted]);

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
  const canClick = word.type === 'word';

  // P1-7 (Đợt 3): từ KHÔNG còn là tab-stop (đã gỡ role="button"/tabIndex
  // và handler Enter/Space đi kèm). Lý do dứt điểm xung đột phím Tab:
  // mỗi từ từng là một điểm dừng Tab (bài dài = hàng nghìn điểm) trong khi
  // Tab bị chiếm làm phím phát lại, khiến cả hai đường đều tắc; thêm nữa
  // Space trên từ đang focus vừa là phím gõ vừa kích hoạt tra từ. Tra từ
  // vẫn nguyên bằng click chuột — không tính năng nào cần focus từng từ.
  return (
    <span
      className={`typing-word rounded-sm ${isCompleted ? 'is-completed' : 'is-pending'} ${isActive ? 'is-active' : ''} ${
        canClick ? 'cursor-pointer hover:bg-white/10 rounded-sm transition-colors' : ''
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

        const className =
          seg.type === 'correct'
            ? isActive
              ? 'text-emerald-400 font-medium'
              : 'text-emerald-400/70'
            : seg.type === 'wrong'
              ? 'text-red-400 bg-red-400/10 rounded-sm'
              : seg.type === 'caseWarning'
                ? // CASE-WARN: vàng nhẹ, KHÔNG nền — chỉ nhắc hoa/thường,
                  // không doạ như lỗi đỏ; vẫn là ký tự tính đúng.
                  'text-amber-300'
                : seg.type === 'complete'
                  ? ''
                  : isDictation && word.type === 'word'
                    ? 'opacity-0'
                    : 'opacity-50';

        return (
          <span key={i} className={className}>
            {seg.text}
          </span>
        );
      })}
    </span>
  );
}
