import { useCallback, useEffect, useRef, useState } from 'react';
import type { Segment, Word, Stats, Progress } from '../types';
import { parseText, shouldAutoSkip } from '../utils/textParser';
import { getImeBase, isCombiningMark, isVietnameseComposedChar, matchImeSequence } from '../utils/vietnameseIme';
import { useProgress } from './useProgress';

interface TypingEngineOptions {
  segments: Segment[];
  articleId: string;
  onSegmentChange?: (segmentIndex: number) => void;
  onComplete?: (stats: Stats) => void;
  onCorrectKey?: () => void;
  onWrongKey?: () => void;
  /** IME-01: gọi mỗi lần cửa ngõ vô hiệu hoá bộ gõ dịch ngược một ký tự tiếng Việt đã tổ hợp. */
  onImeNormalized?: () => void;
}

interface TypingState {
  segmentIndex: number;
  wordIndex: number;
  charIndex: number;
  isSpace: boolean;  // Waiting for space between words
  isEnd: boolean;
  segments: Segment[];
}

/** True when the typed input of a word contains at least one wrong character. */
function wordHadError(word: Word): boolean {
  if (word.input.length === 0) return false;
  for (let i = 0; i < word.input.length; i++) {
    const expected = word.word[i];
    if (!expected || word.input[i].toLowerCase() !== expected.toLowerCase()) {
      return true;
    }
  }
  return false;
}

export function useTypingEngine(options: TypingEngineOptions) {
  const { segments: rawSegments, articleId, onSegmentChange, onComplete, onCorrectKey, onWrongKey, onImeNormalized } = options;

  const [state, setState] = useState<TypingState>({
    segmentIndex: 0,
    wordIndex: 0,
    charIndex: 0,
    isSpace: false,
    isEnd: false,
    segments: [],
  });

  // Authoritative state mirror. Every mutation goes through commit(), which
  // updates this ref SYNCHRONOUSLY before calling setState — so rapid
  // keystrokes between React renders never read stale state, and no side
  // effects (counters, callbacks, persistence) ever happen inside a
  // setState updater (FE-01: updaters must be pure; StrictMode may invoke
  // them twice).
  const stateRef = useRef(state);
  stateRef.current = state;

  // Stats tracking
  // FE-01: a word is finalized exactly once, when it is completed, based on
  // whether its final input contains an error. countedRef maps
  // word.id -> hadError for every finalized word, so Backspace can reopen
  // a word and subtract exactly its contribution — no more farming, no
  // dedupe-by-word-string undercounting.
  const wrongWordsSet = useRef<Set<string>>(new Set());
  const correctCount = useRef(0);
  const wrongCount = useRef(0);
  const countedRef = useRef<Map<string, boolean>>(new Map());
  const completedRef = useRef(false);

  // FE-06: elapsed time is measured from wall-clock timestamps, not by
  // counting setInterval ticks (hidden tabs throttle intervals and made
  // WPM explode). startStampRef is when the current run started;
  // elapsedBaseRef accumulates seconds from previous runs (resume/pause).
  const startStampRef = useRef(Date.now());
  const elapsedBaseRef = useRef(0);
  const runningRef = useRef(false);

  const getElapsedSeconds = useCallback(() => {
    if (!runningRef.current) return elapsedBaseRef.current;
    return elapsedBaseRef.current + Math.floor((Date.now() - startStampRef.current) / 1000);
  }, []);

  // Progress persistence
  const { loadProgress, saveProgress, saveProgressImmediate, clearProgress } = useProgress(articleId);

  const commit = useCallback((next: TypingState) => {
    stateRef.current = next;
    setState(next);
  }, []);

  // ─── Stats finalization (FE-01) ───

  const finalizeWord = useCallback((word: Word) => {
    if (word.type !== 'word' || countedRef.current.has(word.id)) return;
    const hadError = wordHadError(word);
    countedRef.current.set(word.id, hadError);
    if (hadError) {
      wrongCount.current++;
      wrongWordsSet.current.add(word.word.toLowerCase());
      word.status = 'wrong';
    } else {
      correctCount.current++;
      word.status = 'correct';
    }
  }, []);

  const unfinalizeWord = useCallback((word: Word) => {
    const hadError = countedRef.current.get(word.id);
    if (hadError === undefined) return;
    countedRef.current.delete(word.id);
    if (hadError) {
      wrongCount.current = Math.max(0, wrongCount.current - 1);
    } else {
      correctCount.current = Math.max(0, correctCount.current - 1);
    }
    // Note: wrongWordsSet keeps the word (it IS a list of words the user
    // once got wrong — useful for the results screen). Counters stay exact.
  }, []);

  // ─── Position helpers ───

  // Move to next word (handles auto-skip). Marks skipped words as it goes.
  const moveToNextWord = useCallback((segments: Segment[], segIdx: number, wIdx: number): { segmentIndex: number; wordIndex: number; isEnd: boolean } => {
    let si = segIdx;
    let wi = wIdx + 1;

    while (si < segments.length) {
      const seg = segments[si];
      while (wi < seg.words.length) {
        if (shouldAutoSkip(seg.words[wi])) {
          seg.words[wi].input = seg.words[wi].word;
          seg.words[wi].status = 'skipped';
          wi++;
        } else {
          return { segmentIndex: si, wordIndex: wi, isEnd: false };
        }
      }
      si++;
      wi = 0;
    }

    return { segmentIndex: si, wordIndex: wi, isEnd: true };
  }, []);

  // FE-03: normalize an arbitrary (segmentIndex, wordIndex) position to the
  // next typeable word — used by initialize/restore so a restored index at
  // or past the end of a segment (or a segment/article with no typeable
  // words at all) resolves to a valid position or a clean isEnd instead of
  // a permanently stuck currentWord === null.
  const normalizePosition = useCallback((segments: Segment[], segIdx: number, wIdx: number): { segmentIndex: number; wordIndex: number; isEnd: boolean } => {
    const seg = segments[segIdx];
    if (seg && wIdx >= 0 && wIdx < seg.words.length && !shouldAutoSkip(seg.words[wIdx])) {
      return { segmentIndex: segIdx, wordIndex: wIdx, isEnd: false };
    }
    return moveToNextWord(segments, segIdx, wIdx - 1);
  }, [moveToNextWord]);

  // ─── Progress snapshot/save (FE-02) ───

  const buildProgress = useCallback((): Progress | null => {
    const s = stateRef.current;
    if (s.isEnd || completedRef.current || s.segments.length === 0) return null;
    let segmentIndex = s.segmentIndex;
    let wordIndex = s.wordIndex;
    let charIndex = s.charIndex;
    if (s.isSpace) {
      // The just-finished word is already counted in the stats below, so
      // the saved position must be the NEXT word to type — otherwise a
      // restore would let the user retype it and count it twice.
      const next = moveToNextWord(s.segments, segmentIndex, wordIndex);
      segmentIndex = next.segmentIndex;
      wordIndex = next.wordIndex;
      charIndex = 0;
    }
    return {
      segmentIndex,
      wordIndex,
      charIndex,
      stats: {
        correct: correctCount.current,
        wrong: wrongCount.current,
        wrongWordsSet: Array.from(wrongWordsSet.current),
      },
      timeSpent: getElapsedSeconds(),
      savedAt: new Date().toISOString(),
    };
  }, [getElapsedSeconds, moveToNextWord]);

  const saveCurrentProgress = useCallback(() => {
    const progress = buildProgress();
    if (progress) saveProgress(progress);
  }, [buildProgress, saveProgress]);

  // Latest snapshot builder for the unmount/pagehide effect.
  const buildProgressRef = useRef(buildProgress);
  buildProgressRef.current = buildProgress;

  // FE-02: persist on unmount and when the tab is hidden/closed — the old
  // code only saved when crossing a segment boundary, using the pre-update
  // state, so progress within a segment (and the newest position) was lost.
  useEffect(() => {
    const saveNow = () => {
      const progress = buildProgressRef.current();
      if (progress) saveProgressImmediate(progress);
    };
    const onPageHide = () => saveNow();
    window.addEventListener('pagehide', onPageHide);
    return () => {
      window.removeEventListener('pagehide', onPageHide);
      saveNow();
    };
  }, [saveProgressImmediate]);

  // ─── Finish ───

  // Assigned below; initialize needs it for the "nothing to type" case.
  const finishPracticeRef = useRef<() => void>(() => {});

  // ─── Initialize ───

  const initialize = useCallback(() => {
    const parsed: Segment[] = rawSegments.map(seg => ({
      ...seg,
      // Deterministic word ids per segment (FE-17) so stats bookkeeping by
      // id stays valid across re-parses.
      words: parseText(seg.text, seg.id),
    }));

    countedRef.current = new Map();
    completedRef.current = false;

    // Try to load saved progress — FE-02/FE-03: validate it strictly,
    // discard anything malformed instead of restoring a broken position.
    const saved = loadProgress();
    const savedIsValid = !!saved
      && Number.isInteger(saved.segmentIndex)
      && Number.isInteger(saved.wordIndex)
      && saved.segmentIndex >= 0
      && saved.segmentIndex < parsed.length
      && saved.wordIndex >= 0
      && !!saved.stats
      && Number.isFinite(saved.stats.correct)
      && Number.isFinite(saved.stats.wrong);

    let start: { segmentIndex: number; wordIndex: number; isEnd: boolean };

    if (savedIsValid && saved) {
      // Restore: mark previous words as completed (input = full word) and
      // register them as finalized WITHOUT recounting — the counters come
      // from the saved stats. hadError is approximated from the saved
      // wrong-words list so Backspace can still subtract correctly-ish.
      const savedWrong = new Set((saved.stats.wrongWordsSet || []).map(w => w.toLowerCase()));
      for (let si = 0; si < parsed.length; si++) {
        for (let wi = 0; wi < parsed[si].words.length; wi++) {
          if (si < saved.segmentIndex || (si === saved.segmentIndex && wi < saved.wordIndex)) {
            const w = parsed[si].words[wi];
            w.input = w.word;
            w.status = 'correct';
            if (w.type === 'word') {
              countedRef.current.set(w.id, savedWrong.has(w.word.toLowerCase()));
            }
          }
        }
      }

      wrongWordsSet.current = new Set(saved.stats.wrongWordsSet || []);
      correctCount.current = saved.stats.correct;
      wrongCount.current = saved.stats.wrong;
      elapsedBaseRef.current = saved.timeSpent || 0;

      start = normalizePosition(parsed, saved.segmentIndex, saved.wordIndex);
    } else {
      if (saved && !savedIsValid) {
        clearProgress();
      }
      wrongWordsSet.current = new Set();
      correctCount.current = 0;
      wrongCount.current = 0;
      elapsedBaseRef.current = 0;

      start = normalizePosition(parsed, 0, 0);
    }

    startStampRef.current = Date.now();
    runningRef.current = !start.isEnd;

    commit({
      segmentIndex: start.segmentIndex,
      wordIndex: start.wordIndex,
      charIndex: 0,
      isSpace: false,
      isEnd: start.isEnd,
      segments: parsed,
    });

    // FE-03/FE-20: article with no typeable words at all — finish cleanly
    // (zeroed stats) instead of leaving a stuck blank typing area.
    if (start.isEnd && parsed.length > 0) {
      setTimeout(() => finishPracticeRef.current(), 0);
    }
  }, [rawSegments, loadProgress, clearProgress, normalizePosition, commit]);

  // ─── Key handling ───

  // IME-01: phần xử lý MỘT ký tự gõ được (nhánh chờ Space + nhánh gõ
  // thường) của handleKeyDown cũ, tách thành typeChar dùng chung.
  // handleKeyDown cho phím thật qua đây; cửa ngõ vô hiệu hoá bộ gõ cũng
  // cho TỪNG ký tự đích của dãy mở rộng qua đây — mỗi ký tự vẫn đi đủ
  // chốt điểm một lần theo word.id / lưu tiến độ / callback âm thanh như
  // một phím gõ thật, nên thống kê và finalization không đổi chút nào.
  const typeChar = useCallback((key: string) => {
    const s = stateRef.current;
    if (s.isEnd || s.segments.length === 0) return;

    const currentSeg = s.segments[s.segmentIndex];
    if (!currentSeg) return;

    const currentWord = currentSeg.words[s.wordIndex];
    if (!currentWord) return;

    // If waiting for space
    if (s.isSpace) {
      if (key === ' ') {
        // Space pressed, move to next word
        const prevSegIdx = s.segmentIndex;
        const next = moveToNextWord(s.segments, s.segmentIndex, s.wordIndex);

        commit({
          ...s,
          segmentIndex: next.segmentIndex,
          wordIndex: next.wordIndex,
          charIndex: 0,
          isSpace: false,
          isEnd: next.isEnd,
        });

        if (next.isEnd) {
          finishPracticeRef.current();
        } else {
          if (next.segmentIndex !== prevSegIdx) {
            onSegmentChange?.(next.segmentIndex);
          }
          saveCurrentProgress();
        }

        onCorrectKey?.();
      } else {
        // FE-08: a wrong key while waiting for space is an ERROR on the
        // just-finished word — it must not silently advance, and it must
        // not be re-processed through a synthetic KeyboardEvent (which
        // raced with real keystrokes and reordered input). The word flips
        // to "wrong" in the stats and the user still has to press Space.
        const word = currentWord;
        if (word.type === 'word' && countedRef.current.get(word.id) === false) {
          countedRef.current.set(word.id, true);
          correctCount.current = Math.max(0, correctCount.current - 1);
          wrongCount.current++;
          wrongWordsSet.current.add(word.word.toLowerCase());

          const newSegments = [...s.segments];
          const seg = { ...newSegments[s.segmentIndex] };
          const words = [...seg.words];
          words[s.wordIndex] = { ...word, status: 'wrong' };
          seg.words = words;
          newSegments[s.segmentIndex] = seg;
          commit({ ...s, segments: newSegments });
        }
        onWrongKey?.();
      }
      return;
    }

    // Normal typing: compare key with expected character
    const expectedChar = currentWord.word[s.charIndex];
    if (!expectedChar) return;

    const isCorrect = key.toLowerCase() === expectedChar.toLowerCase();

    // Build the next state synchronously (outside any setState updater).
    const newSegments = [...s.segments];
    const seg = { ...newSegments[s.segmentIndex] };
    const words = [...seg.words];
    const word: Word = { ...words[s.wordIndex], input: words[s.wordIndex].input + key };
    words[s.wordIndex] = word;
    seg.words = words;
    newSegments[s.segmentIndex] = seg;

    const newCharIndex = s.charIndex + 1;

    if (newCharIndex >= word.word.length) {
      // Word finished — finalize its stats exactly once (FE-01).
      finalizeWord(word);
      words[s.wordIndex] = { ...word }; // carry the status set by finalizeWord

      if (word.nextSpace) {
        // Wait for space
        commit({
          ...s,
          segments: newSegments,
          charIndex: newCharIndex,
          isSpace: true,
        });
        saveCurrentProgress();
      } else {
        // No space needed, move to next word directly
        const prevSegIdx = s.segmentIndex;
        const next = moveToNextWord(newSegments, s.segmentIndex, s.wordIndex);

        commit({
          ...s,
          segments: newSegments,
          segmentIndex: next.segmentIndex,
          wordIndex: next.wordIndex,
          charIndex: 0,
          isSpace: false,
          isEnd: next.isEnd,
        });

        if (next.isEnd) {
          finishPracticeRef.current();
        } else {
          if (next.segmentIndex !== prevSegIdx) {
            onSegmentChange?.(next.segmentIndex);
          }
          saveCurrentProgress();
        }
      }
    } else {
      commit({
        ...s,
        segments: newSegments,
        charIndex: newCharIndex,
      });
    }

    if (!isCorrect) {
      onWrongKey?.();
    } else {
      onCorrectKey?.();
    }
  }, [moveToNextWord, onSegmentChange, onCorrectKey, onWrongKey, saveCurrentProgress, finalizeWord, commit]);

  // ─── IME-01: cửa ngõ vô hiệu hoá bộ gõ tiếng Việt ───
  //
  // Ký tự Latin tiếng Việt đã tổ hợp (á, ê, đ…) do Unikey/EVKey bơm tới
  // SAU cụm Backspace xoá ký tự thô — vị trí gõ lúc đó đã lùi về đúng đầu
  // vùng tổ hợp. Việc ở đây: đối chiếu các dãy phím ứng viên của ký tự
  // với phần còn lại của từ đích và cho đúng ký tự ĐÍCH qua typeChar.
  // Người dùng cứ để bộ gõ bật, bài vẫn nhận tiếng Anh thuần.
  const handleComposedChar = useCallback((composed: string) => {
    const base = getImeBase(composed);
    if (!base) return;

    const s = stateRef.current;
    if (s.isEnd || s.segments.length === 0) return;
    const currentSeg = s.segments[s.segmentIndex];
    if (!currentSeg) return;
    const currentWord = currentSeg.words[s.wordIndex];
    if (!currentWord) return;

    // Cơ chế đã thật sự can thiệp một ký tự tổ hợp — báo cho trang để
    // hiện thông báo một lần trong phiên.
    onImeNormalized?.();

    if (s.isSpace) {
      // Đang chờ Space mà vẫn có ký tự tổ hợp tới (đường bơm không kèm
      // Backspace mở lại từ): cho ký tự GỐC qua pipeline — nhánh chờ
      // Space áp đúng ngữ nghĩa FE-08 như một phím lạ thông thường.
      typeChar(base);
      return;
    }

    const remaining = currentWord.word.slice(s.charIndex);

    if (remaining.length === 0) {
      // Ca biên: từ vừa chốt điểm (đang chờ Space) thì Backspace bơm của
      // IME mở lại từ (huỷ chốt, vị trí ở cuối từ). Ký tự tổ hợp không
      // còn vị trí đích nào để mở rộng — khôi phục trạng thái đã chốt
      // rồi chờ Space như cũ, thay vì để người dùng kẹt ở một từ đã đầy
      // mà không phím nào qua được (kể cả Space, vì expectedChar tại
      // cuối từ không tồn tại). Hai dạng khôi phục:
      //  (a) input còn nguyên = từ đích (người dùng lỡ bấm phím thanh
      //      sau khi từ đã đúng): chốt lại y nguyên.
      //  (b) từ đích VỐN chứa ký tự tổ hợp ở cuối (café): phím nguyên
      //      âm thô đến trước đã chốt SAI từ, nay ký tự tổ hợp thật mới
      //      tới — vá ký tự cuối về đúng từ đích rồi chốt lại là đúng.
      if (currentWord.nextSpace) {
        const w = currentWord.word;
        const lastCharPatched =
          currentWord.input.length === w.length
          && w[w.length - 1] === composed
          && currentWord.input[w.length - 1] === base
          && currentWord.input.slice(0, -1) === w.slice(0, -1);
        if (currentWord.input === w || lastCharPatched) {
          const newSegments = [...s.segments];
          const seg = { ...newSegments[s.segmentIndex] };
          const words = [...seg.words];
          const word: Word = { ...words[s.wordIndex], input: w };
          words[s.wordIndex] = word;
          seg.words = words;
          newSegments[s.segmentIndex] = seg;
          finalizeWord(word);
          words[s.wordIndex] = { ...word }; // carry the status set by finalizeWord
          commit({ ...s, segments: newSegments, isSpace: true });
          onCorrectKey?.();
        }
      }
      return;
    }

    // Từ đích vốn chứa đúng ký tự tổ hợp này tại vị trí gõ (café, naïve):
    // người dùng đã gõ ra đúng ký tự cần — cho qua nguyên xi như phím
    // thường, không mở rộng theo dãy phím thô.
    if (remaining[0] === composed) {
      typeChar(composed);
      return;
    }

    const consume = matchImeSequence(composed, remaining);
    if (consume === 0) {
      // Ký tự tổ hợp không thuộc vị trí này (gốc cũng không khớp): cho
      // ký tự gốc qua pipeline thường — thành một ký tự gõ sai thông
      // thường, người dùng tự Backspace như khi gõ nhầm.
      typeChar(base);
      return;
    }

    // Cho đúng các ký tự ĐÍCH qua pipeline: mọi vị trí được tiêu thụ đều
    // tính là gõ đúng và input lưu đúng chữ đích (kể cả hoa/thường) —
    // trạng thái cuối bằng hệt gõ sạch không bộ gõ.
    for (let i = 0; i < consume; i++) {
      typeChar(remaining[i]);
    }
  }, [typeChar, finalizeWord, commit, onCorrectKey, onImeNormalized]);

  const handleKeyDown = useCallback((e: KeyboardEvent) => {
    // FE-04: never steal keys from other UI or the OS/browser.
    // - Ctrl/Meta/Alt combos are shortcuts (copy, select-all, reload...).
    // - IME composition sessions (dead keys, IME tích hợp của hệ điều
    //   hành) must not be intercepted — only loose composed characters
    //   injected as plain keydowns (Unikey/EVKey style, isComposing
    //   false) reach the IME-01 gateway below.
    // - Keys aimed at form fields or an open dialog belong to that UI.
    if (e.ctrlKey || e.metaKey || e.altKey || e.isComposing) return;
    if (e.key === 'Dead' || e.key === 'Process') return;
    const target = e.target as HTMLElement | null;
    if (
      target
      && (target.tagName === 'INPUT'
        || target.tagName === 'TEXTAREA'
        || target.tagName === 'SELECT'
        || target.isContentEditable
        || target.closest?.('[role="dialog"]'))
    ) {
      return;
    }

    const s = stateRef.current;
    if (s.isEnd || s.segments.length === 0) return;

    // IME-01: gộp ký tự ở dạng phân rã (a + U+0301) thành ký tự tổ hợp
    // sẵn (á) khi sự kiện mang dạng decomposed — NFC không làm đổi các
    // phím ASCII/điều khiển thông thường.
    const key = e.key.normalize('NFC');

    // Ignore modifier keys, function keys, etc.
    if (key.length > 1 && key !== 'Backspace' && key !== 'Tab' && key !== 'Enter' && key !== 'Escape') {
      return;
    }

    // Tab => replay audio (handled by parent)
    if (key === 'Tab') {
      e.preventDefault();
      return;
    }

    // Escape => show hint (handled by parent)
    if (key === 'Escape') {
      e.preventDefault();
      return;
    }

    // Enter => do nothing
    if (key === 'Enter') {
      return;
    }

    // Backspace — kể cả Backspace do IME bơm để xoá ký tự thô trước khi
    // nhả ký tự tổ hợp: cứ xử lý như Backspace thường, vị trí gõ lùi về
    // đầu vùng tổ hợp chính là tiền đề cho cửa ngõ bên dưới đối chiếu.
    if (key === 'Backspace') {
      e.preventDefault();
      handleBackspaceRef.current();
      return;
    }

    e.preventDefault();

    // IME-01: mảnh dấu phân rã đứng một mình (luồng IME nhả dạng
    // decomposed) — nuốt luôn, không ghi thành ký tự sai.
    if (isCombiningMark(key)) return;

    // IME-01: ký tự tiếng Việt đã tổ hợp → dịch ngược theo văn bản đích.
    if (isVietnameseComposedChar(key)) {
      handleComposedChar(key);
      return;
    }

    typeChar(key);
  }, [typeChar, handleComposedChar]);

  // ─── Backspace ───

  const handleBackspace = useCallback(() => {
    const prev = stateRef.current;
    if (prev.isEnd) return;

    const newSegments = [...prev.segments];
    let si = prev.segmentIndex;
    let wi = prev.wordIndex;
    let ci = prev.charIndex;
    let isSpace = prev.isSpace;

    // Replace a word immutably inside newSegments and return the copy.
    const replaceWord = (segIdx: number, wordIdx: number, patch: Partial<Word>): Word => {
      const segCopy = { ...newSegments[segIdx] };
      const wordsCopy = [...segCopy.words];
      const updated = { ...wordsCopy[wordIdx], ...patch };
      wordsCopy[wordIdx] = updated;
      segCopy.words = wordsCopy;
      newSegments[segIdx] = segCopy;
      return updated;
    };

    if (isSpace) {
      // Cancel the space wait and REOPEN the finished word (FE-01):
      // it stops counting until it is completed again.
      const word = newSegments[si].words[wi];
      unfinalizeWord(word);
      replaceWord(si, wi, { status: 'pending' });
      isSpace = false;
      ci = word.word.length;
    } else if (ci > 0) {
      // Remove last character of the current (not yet finalized) word
      ci--;
      const word = newSegments[si].words[wi];
      replaceWord(si, wi, { input: word.input.slice(0, ci), status: 'pending' });
    } else if (wi > 0) {
      // Go back to previous word in this segment
      wi--;
      while (wi >= 0 && shouldAutoSkip(newSegments[si].words[wi])) {
        wi--;
      }
      if (wi >= 0) {
        const word = newSegments[si].words[wi];
        if (word.nextSpace) {
          // Back to waiting-for-space on the previous (still finalized) word
          isSpace = true;
          ci = word.word.length;
        } else {
          unfinalizeWord(word);
          ci = Math.max(0, word.word.length - 1);
          replaceWord(si, wi, { input: word.input.slice(0, ci), status: 'pending' });
        }
      } else {
        wi = 0;
        ci = 0;
      }
    } else if (si > 0) {
      // Go back to previous segment
      si--;
      const prevSeg = newSegments[si];
      wi = prevSeg.words.length - 1;
      while (wi >= 0 && shouldAutoSkip(prevSeg.words[wi])) {
        wi--;
      }
      if (wi >= 0) {
        const word = prevSeg.words[wi];
        if (word.nextSpace) {
          isSpace = true;
          ci = word.word.length;
        } else {
          unfinalizeWord(word);
          ci = Math.max(0, word.word.length - 1);
          replaceWord(si, wi, { input: word.input.slice(0, ci), status: 'pending' });
        }
      } else {
        wi = 0;
        ci = 0;
      }
    }

    commit({
      ...prev,
      segments: newSegments,
      segmentIndex: si,
      wordIndex: wi,
      charIndex: ci,
      isSpace,
    });
  }, [commit, unfinalizeWord]);

  const handleBackspaceRef = useRef(handleBackspace);
  handleBackspaceRef.current = handleBackspace;

  // ─── Skip sentence ───

  const skipSentence = useCallback(() => {
    const prev = stateRef.current;
    if (prev.isEnd) return;

    const newSegments = [...prev.segments];
    const currentSeg = { ...newSegments[prev.segmentIndex] };
    // Words in a skipped segment must not keep counting toward stats.
    currentSeg.words.forEach(w => unfinalizeWord(w));
    currentSeg.words = currentSeg.words.map(w => ({
      ...w,
      input: w.word,
      status: 'skipped' as const,
    }));
    newSegments[prev.segmentIndex] = currentSeg;

    const next = normalizePosition(newSegments, prev.segmentIndex + 1, 0);

    commit({
      ...prev,
      segments: newSegments,
      segmentIndex: next.segmentIndex,
      wordIndex: next.wordIndex,
      charIndex: 0,
      isSpace: false,
      isEnd: next.isEnd,
    });

    if (next.isEnd) {
      finishPracticeRef.current();
    } else {
      onSegmentChange?.(next.segmentIndex);
      saveCurrentProgress();
    }
  }, [normalizePosition, onSegmentChange, saveCurrentProgress, commit, unfinalizeWord]);

  // ─── Jump to segment (P1-5: đồng bộ seek của player với vị trí gõ) ───
  //
  // Nhảy vị trí gõ sang câu khác khi người dùng tua audio ở chế độ Liền
  // mạch. Tôn trọng trạng thái đã hoàn thành/chưa của từng câu:
  // - Nhảy TIẾN: phần đã gõ thật của câu hiện tại (các từ trước vị trí gõ,
  //   cộng từ đang chờ Space nếu có) giữ nguyên điểm đã chốt; phần còn lại
  //   của câu hiện tại và mọi câu bị bỏ qua được chốt như skipSentence —
  //   huỷ chốt nếu có rồi đánh dấu 'skipped', không tính vào thống kê.
  // - Nhảy LÙI: các câu từ câu đích trở đi bị xoá sạch (huỷ chốt + input
  //   rỗng + 'pending') để gõ lại từ đầu câu đích; các câu TRƯỚC câu đích
  //   giữ nguyên trạng thái đã hoàn thành và điểm số của chúng.
  const jumpToSegment = useCallback((targetIdx: number) => {
    const prev = stateRef.current;
    if (prev.isEnd || prev.segments.length === 0) return;
    if (targetIdx === prev.segmentIndex) return;
    if (targetIdx < 0 || targetIdx >= prev.segments.length) return;

    const newSegments = prev.segments.map(seg => ({
      ...seg,
      words: seg.words.map(w => ({ ...w })),
    }));

    if (targetIdx > prev.segmentIndex) {
      // Từ đầu tiên bị bỏ qua trong câu hiện tại: từ đang gõ dở (hoặc từ
      // ngay sau từ đang chờ Space — từ chờ Space đã gõ xong, giữ điểm).
      const firstSkippedWord = prev.isSpace ? prev.wordIndex + 1 : prev.wordIndex;
      for (let si = prev.segmentIndex; si < targetIdx; si++) {
        const from = si === prev.segmentIndex ? firstSkippedWord : 0;
        newSegments[si].words = newSegments[si].words.map((w, wi) => {
          if (wi < from) return w;
          unfinalizeWord(w);
          return { ...w, input: w.word, status: 'skipped' as const };
        });
      }
    } else {
      for (let si = targetIdx; si < newSegments.length; si++) {
        newSegments[si].words = newSegments[si].words.map(w => {
          unfinalizeWord(w);
          return { ...w, input: '', status: 'pending' as const };
        });
      }
    }

    const start = normalizePosition(newSegments, targetIdx, 0);

    commit({
      ...prev,
      segments: newSegments,
      segmentIndex: start.segmentIndex,
      wordIndex: start.wordIndex,
      charIndex: 0,
      isSpace: false,
      isEnd: start.isEnd,
    });

    if (start.isEnd) {
      finishPracticeRef.current();
    } else {
      onSegmentChange?.(start.segmentIndex);
      saveCurrentProgress();
    }
  }, [normalizePosition, onSegmentChange, saveCurrentProgress, commit, unfinalizeWord]);

  // ─── Finish / reset ───

  const finishPractice = useCallback(() => {
    if (completedRef.current) return;
    completedRef.current = true;

    // Freeze the clock (FE-06).
    elapsedBaseRef.current = getElapsedSeconds();
    runningRef.current = false;

    // Save completed marker before clearing progress (clearProgress also
    // cancels any pending debounced save — FE-02 resurrection race).
    try {
      localStorage.setItem(
        `practice_completed_${articleId}`,
        JSON.stringify({ completedAt: new Date().toISOString() })
      );
    } catch {
      // Ignore storage errors
    }

    clearProgress();

    // FE-01: total = words actually attempted (finalized), so accuracy is
    // correct / attempted and can legitimately reach 0%.
    const totalWords = correctCount.current + wrongCount.current;
    const timeSpent = elapsedBaseRef.current;
    const wpm = timeSpent > 0 ? Math.round((correctCount.current / timeSpent) * 60) : 0;

    const stats: Stats = {
      totalWords,
      correctWords: correctCount.current,
      wrongWords: wrongCount.current,
      accuracy: totalWords > 0 ? Math.round((correctCount.current / totalWords) * 100) : 0,
      timeSpent,
      wordsPerMinute: wpm,
    };

    commit({ ...stateRef.current, isEnd: true });
    onComplete?.(stats);
  }, [clearProgress, onComplete, articleId, getElapsedSeconds, commit]);

  finishPracticeRef.current = finishPractice;

  // Reset / restart
  const reset = useCallback(() => {
    try {
      localStorage.removeItem(`practice_completed_${articleId}`);
    } catch {
      // Ignore storage errors
    }
    clearProgress();
    initialize();
  }, [clearProgress, initialize, articleId]);

  // Initialize on mount
  useEffect(() => {
    if (rawSegments.length > 0) {
      initialize();
    }
  }, [rawSegments, initialize]);

  // Attach keydown listener
  useEffect(() => {
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [handleKeyDown]);

  // Get current word
  const currentWord: Word | null = state.segments[state.segmentIndex]?.words[state.wordIndex] || null;
  const currentSegment: Segment | null = state.segments[state.segmentIndex] || null;

  // Get elapsed time (wall-clock based — FE-06)
  const getElapsedTime = useCallback(() => getElapsedSeconds(), [getElapsedSeconds]);

  return {
    ...state,
    currentWord,
    currentSegment,
    wrongWordsSet: wrongWordsSet.current,
    getElapsedTime,
    skipSentence,
    jumpToSegment,
    reset,
    handleKeyDown,
  };
}
