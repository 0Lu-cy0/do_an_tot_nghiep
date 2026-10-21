/**
 * useWordNavigation — máy trạng thái tra từ dùng chung cho WordLookup
 * và WordPopup (đặc tả POPUP-FAMILY-DESIGN mục 1.4, 3.3):
 * - Ngăn xếp lịch sử nội bộ: bấm một từ trong khối Gia đình từ = tra tiếp
 *   ngay trong popup; nút Quay lại chỉ xuất hiện khi stack có >= 2 từ.
 * - Cache phiên (Map theo từ, chữ thường): quay lại từ đã tra không gọi
 *   lại API; cache xoá khi phiên popup kết thúc (từ gốc thay đổi/đóng).
 * - Đóng popup (Escape/click ngoài/nút ×) là việc của component cha —
 *   hook này không tự đóng, Escape luôn thoát hẳn bất kể stack sâu.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import type { RefObject } from 'react';
import type { WordLookupResult } from '../types';
import { lookupWord } from '../services/dictionary';

export type WordViewStatus = 'idle' | 'loading' | 'success' | 'notfound' | 'error';

export interface WordNavigation {
  /** Từ đang tra ở đỉnh stack (dạng người dùng chọn, chưa chuẩn hoá). */
  currentWord: string | null;
  status: WordViewStatus;
  result: WordLookupResult | null;
  errorMessage: string | null;
  canGoBack: boolean;
  navigate: (word: string) => void;
  goBack: () => void;
  retry: () => void;
}

export function useWordNavigation(rootWord: string | null): WordNavigation {
  const [stack, setStack] = useState<string[]>(() => (rootWord ? [rootWord] : []));
  const cacheRef = useRef<Map<string, WordLookupResult>>(new Map());
  const [status, setStatus] = useState<WordViewStatus>('idle');
  const [result, setResult] = useState<WordLookupResult | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [reloadNonce, setReloadNonce] = useState(0);

  // Phiên mới khi từ gốc thay đổi: stack và cache phiên làm lại từ đầu.
  useEffect(() => {
    cacheRef.current = new Map();
    setStack(rootWord ? [rootWord] : []);
    setResult(null);
    setErrorMessage(null);
    setStatus(rootWord ? 'loading' : 'idle');
  }, [rootWord]);

  const currentWord = stack.length > 0 ? stack[stack.length - 1] : null;

  useEffect(() => {
    if (!currentWord) return;
    const key = currentWord.toLowerCase();
    const cached = cacheRef.current.get(key);
    if (cached) {
      setResult(cached);
      setErrorMessage(null);
      setStatus('success');
      return;
    }

    let cancelled = false;
    setStatus('loading');
    setResult(null);
    setErrorMessage(null);

    lookupWord(currentWord).then((outcome) => {
      if (cancelled) return;
      if (outcome.status === 'success') {
        cacheRef.current.set(key, outcome.result);
        setResult(outcome.result);
        setStatus('success');
      } else if (outcome.status === 'notfound') {
        setStatus('notfound');
      } else {
        setErrorMessage(outcome.message);
        setStatus('error');
      }
    });

    return () => {
      cancelled = true;
    };
  }, [currentWord, reloadNonce]);

  const navigate = useCallback((word: string) => {
    const target = word.trim();
    if (!target) return;
    setStack((prev) => {
      const top = prev[prev.length - 1];
      if (top && top.toLowerCase() === target.toLowerCase()) return prev;
      return [...prev, target];
    });
  }, []);

  const goBack = useCallback(() => {
    setStack((prev) => (prev.length > 1 ? prev.slice(0, -1) : prev));
  }, []);

  const retry = useCallback(() => {
    setStack((prev) => {
      const top = prev[prev.length - 1];
      if (top) cacheRef.current.delete(top.toLowerCase());
      return prev;
    });
    setReloadNonce((n) => n + 1);
  }, []);

  return {
    currentWord,
    status,
    result,
    errorMessage,
    canGoBack: stack.length > 1,
    navigate,
    goBack,
    retry,
  };
}

/**
 * Hiệu ứng khi điều hướng nội bộ trong popup (thiết kế mục 1.4):
 * cuộn vùng nội dung về đầu và đưa focus về tiêu đề từ để người dùng
 * bàn phím không mất vị trí. KHÔNG chạy ở lần mở đầu phiên (mở popup
 * không được cướp focus) và không chạy khi cha mở từ mới từ bài.
 */
export function useNavigationViewEffects(
  rootWord: string | null,
  currentWord: string | null,
  scrollRef: RefObject<HTMLElement | null>,
  focusRef: RefObject<HTMLElement | null>,
): void {
  const skipNextRef = useRef(true);
  const prevWordRef = useRef<string | null>(null);

  useEffect(() => {
    skipNextRef.current = true;
    prevWordRef.current = null;
  }, [rootWord]);

  useEffect(() => {
    if (!currentWord) return;
    if (skipNextRef.current) {
      skipNextRef.current = false;
      prevWordRef.current = currentWord;
      return;
    }
    if (prevWordRef.current === currentWord) return;
    prevWordRef.current = currentWord;
    scrollRef.current?.scrollTo({ top: 0 });
    focusRef.current?.focus({ preventScroll: true });
  }, [currentWord, scrollRef, focusRef]);
}
