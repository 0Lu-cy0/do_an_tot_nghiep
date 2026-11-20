import { useEffect, useMemo, useRef, useState } from 'react';
import { foldedCharsEqual } from '../utils/foldDiacritics';
import type { Word } from '../types';

/**
 * Engine gõ NGHIÊM KHẮC cho Học từ (thiết kế 2026-11-21, phương án A)
 * — thay cho việc mượn engine khoan dung của trang Practice trong
 * các stage gõ (follow / listen / spell). Practice giữ nguyên engine
 * cũ; hook này chỉ phục vụ MỘT từ tại một thời điểm.
 *
 * Luật gõ (chuẩn TypeWords):
 * - So khớp THEO VỊ TRÍ qua luật gập dấu phụ (`foldedCharsEqual` —
 *   helper này đã hạ thường nên khác hoa/thường vẫn tính ĐÚNG,
 *   không tính sai, không cảnh báo).
 * - Phím đúng → ký tự ĐÍCH được nối vào input (input luôn là tiền tố
 *   đúng của từ đích nên TypingWord không bao giờ phải vẽ ký tự sai
 *   hay cảnh báo hoa/thường ở bề mặt này), callback onCorrectKey.
 * - Phím sai → KHÔNG nối vào input; callback onWrongKey (store đếm
 *   số lần sai qua đó như cũ — hook không tự đếm); wrongFlash giữ
 *   ký tự sai để TypingWord chớp tại con trỏ; KHOÁ nhập 500 ms rồi
 *   tự xoá flash + mở khoá.
 * - Đang khoá: bỏ qua mọi phím ký tự (kể cả key-repeat khi giữ
 *   phím). Backspace là đường mở khoá duy nhất: mở khoá ngay, xoá
 *   flash và xoá ký tự đúng cuối. Backspace lúc không khoá cũng chỉ
 *   xoá ký tự đúng cuối; không thao tác nào giảm số lần sai.
 * - Hoàn thành: DUY NHẤT khi input khớp toàn bộ từ → onComplete
 *   đúng một lần; sau đó hook bỏ qua mọi phím. Không còn đường
 *   "gõ đủ độ dài là qua".
 * - Space/Enter/phím điều khiển/đang gõ IME (composing): no-op
 *   trung tính (chỉ callback onNeutralKey để tầng trên phát tiếng
 *   click như khuôn cũ nếu muốn). Chỉ phím ký tự đơn
 *   (e.key.length === 1) mới được chấm; riêng Space chỉ được chấm
 *   khi ký tự đích tại vị trí hiện tại đúng là dấu cách.
 */

export const VOCAB_WRONG_LOCK_MS = 500;

export interface VocabTypingEngineOptions {
  /** Từ đích của stage (đúng một từ). */
  target: string;
  onCorrectKey?: () => void;
  onWrongKey?: () => void;
  /** Bắn đúng một lần khi input khớp toàn bộ từ đích. */
  onComplete?: () => void;
  /** Phím trung tính (Backspace, Space no-op…) — tầng trên dùng
   * phát tiếng click phím như engine cũ (KEY-SOUND-GAPS). */
  onNeutralKey?: () => void;
}

export interface VocabTypingEngine {
  /** Word object tương thích TypingWord của trang Practice. */
  word: Word;
  /** Ký tự sai đang chớp tại vị trí con trỏ; null = không có. */
  wrongFlash: string | null;
  /** Đang trong cửa sổ khoá 500 ms sau một phím sai. */
  locked: boolean;
  /** Đã gõ khớp toàn bộ từ (onComplete đã bắn). */
  isComplete: boolean;
}

export function useVocabTypingEngine(options: VocabTypingEngineOptions): VocabTypingEngine {
  // NFC như parseText của engine cũ: ký tự có dấu luôn là một đơn
  // vị mã duy nhất để đếm theo vị trí không lệch với số phím gõ.
  const target = useMemo(() => options.target.normalize('NFC'), [options.target]);

  const [input, setInput] = useState('');
  const [wrongFlash, setWrongFlash] = useState<string | null>(null);
  const [locked, setLocked] = useState(false);
  const [isComplete, setIsComplete] = useState(false);

  // Gương ref cho handler keydown đăng ký MỘT lần (mẫu ref như các
  // hook hiện tại): handler luôn đọc trạng thái/callback tươi nhất
  // qua ref, không đăng ký lại listener theo render.
  const stateRef = useRef({ input: '', locked: false, isComplete: false });
  const callbacksRef = useRef(options);
  callbacksRef.current = options;
  const targetRef = useRef(target);
  targetRef.current = target;
  const lockTimerRef = useRef<number | null>(null);

  const clearLockTimer = () => {
    if (lockTimerRef.current !== null) {
      window.clearTimeout(lockTimerRef.current);
      lockTimerRef.current = null;
    }
  };

  useEffect(() => {
    const unlock = () => {
      stateRef.current.locked = false;
      setLocked(false);
      setWrongFlash(null);
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      // Đang gõ bằng IME (bộ gõ tiếng Việt…) → không chấm, không
      // cướp phím; chờ ký tự chốt mới xử lý như phím thường.
      if (e.isComposing) return;
      // Tổ hợp điều khiển (Ctrl/Cmd/Alt + phím) không phải ký tự gõ.
      if (e.ctrlKey || e.metaKey || e.altKey) return;

      const st = stateRef.current;
      const cb = callbacksRef.current;
      const word = targetRef.current;
      if (st.isComplete || word.length === 0) return;

      if (e.key === 'Backspace') {
        e.preventDefault();
        cb.onNeutralKey?.();
        if (st.locked) {
          // Đường mở khoá duy nhất: mở ngay + xoá ký tự đúng cuối.
          clearLockTimer();
          unlock();
        }
        if (st.input.length > 0) {
          const next = st.input.slice(0, -1);
          stateRef.current.input = next;
          setInput(next);
        }
        return;
      }

      // Chỉ chấm phím ký tự đơn; Space là no-op trung tính trừ khi
      // ký tự đích tại vị trí hiện tại đúng là dấu cách.
      const expected = word[st.input.length];
      if (e.key.length !== 1 || (e.key === ' ' && expected !== ' ')) {
        if (e.key === ' ') {
          e.preventDefault();
          cb.onNeutralKey?.();
        }
        return;
      }

      // Đang khoá sau phím sai: nuốt mọi phím ký tự, kể cả
      // key-repeat khi giữ phím — không đếm sai thêm, không nới khoá.
      if (st.locked) return;

      if (expected !== undefined && foldedCharsEqual(e.key, expected)) {
        // Đúng: nối ký tự ĐÍCH (không phải ký tự đã gõ) — input
        // luôn khớp nguyên dạng từ đích ở mọi vị trí đã gõ.
        const next = st.input + expected;
        stateRef.current.input = next;
        setInput(next);
        cb.onCorrectKey?.();
        if (next.length >= word.length) {
          stateRef.current.isComplete = true;
          setIsComplete(true);
          cb.onComplete?.();
        }
        return;
      }

      // Sai: không vào input; chớp ký tự sai tại con trỏ và khoá
      // nhập 500 ms, hết giờ tự xoá flash + mở khoá.
      setWrongFlash(e.key);
      stateRef.current.locked = true;
      setLocked(true);
      cb.onWrongKey?.();
      clearLockTimer();
      lockTimerRef.current = window.setTimeout(unlock, VOCAB_WRONG_LOCK_MS);
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      clearLockTimer();
    };
  }, []);

  const word = useMemo<Word>(
    () => ({
      id: 'vocab-word',
      raw: target,
      word: target,
      type: 'word',
      input,
      status: isComplete ? 'correct' : 'pending',
      nextSpace: false,
    }),
    [target, input, isComplete]
  );

  return { word, wrongFlash, locked, isComplete };
}
