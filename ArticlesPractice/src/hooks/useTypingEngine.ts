import { useCallback, useEffect, useRef, useState } from 'react';
import type { Segment, Word, Stats, Progress } from '../types';
import { parseText, shouldAutoSkip } from '../utils/textParser';
import { useProgress } from './useProgress';

interface TypingEngineOptions {
  segments: Segment[];
  articleId: string;
  onSegmentChange?: (segmentIndex: number) => void;
  onComplete?: (stats: Stats) => void;
  onCorrectKey?: () => void;
  onWrongKey?: () => void;
}

interface TypingState {
  segmentIndex: number;
  wordIndex: number;
  charIndex: number;
  isSpace: boolean;  // Waiting for space between words
  isEnd: boolean;
  segments: Segment[];
}

export function useTypingEngine(options: TypingEngineOptions) {
  const { segments: rawSegments, articleId, onSegmentChange, onComplete, onCorrectKey, onWrongKey } = options;

  const [state, setState] = useState<TypingState>({
    segmentIndex: 0,
    wordIndex: 0,
    charIndex: 0,
    isSpace: false,
    isEnd: false,
    segments: [],
  });

  const stateRef = useRef(state);
  stateRef.current = state;

  // Stats tracking
  const wrongWordsSet = useRef<Set<string>>(new Set());
  const correctCount = useRef(0);
  const wrongCount = useRef(0);
  const startTimeRef = useRef(Date.now());
  const elapsedRef = useRef(0);
  const timerRef = useRef<ReturnType<typeof setInterval>>();

  // Progress persistence
  const { loadProgress, saveProgress, clearProgress } = useProgress(articleId);

  // Initialize: parse segments into Word arrays
  const initialize = useCallback(() => {
    const parsed: Segment[] = rawSegments.map(seg => ({
      ...seg,
      words: parseText(seg.text),
    }));

    // Try to load saved progress
    const saved = loadProgress();

    if (saved && saved.segmentIndex < parsed.length) {
      // Restore progress: mark previous words as completed
      for (let si = 0; si < parsed.length; si++) {
        for (let wi = 0; wi < parsed[si].words.length; wi++) {
          if (si < saved.segmentIndex || (si === saved.segmentIndex && wi < saved.wordIndex)) {
            parsed[si].words[wi].input = parsed[si].words[wi].word;
            parsed[si].words[wi].status = 'correct';
          }
        }
      }

      wrongWordsSet.current = new Set(saved.stats.wrongWordsSet || []);
      correctCount.current = saved.stats.correct;
      wrongCount.current = saved.stats.wrong;
      elapsedRef.current = saved.timeSpent || 0;
      startTimeRef.current = Date.now();

      // Find first non-skippable word from saved position
      let wIdx = saved.wordIndex;
      const seg = parsed[saved.segmentIndex];
      if (seg) {
        while (wIdx < seg.words.length && shouldAutoSkip(seg.words[wIdx])) {
          seg.words[wIdx].input = seg.words[wIdx].word;
          seg.words[wIdx].status = 'skipped';
          wIdx++;
        }
      }

      setState({
        segmentIndex: saved.segmentIndex,
        wordIndex: wIdx < (seg?.words.length || 0) ? wIdx : saved.wordIndex,
        charIndex: 0,
        isSpace: false,
        isEnd: false,
        segments: parsed,
      });
    } else {
      wrongWordsSet.current = new Set();
      correctCount.current = 0;
      wrongCount.current = 0;
      elapsedRef.current = 0;
      startTimeRef.current = Date.now();

      // Auto-skip first word if it's a symbol/number
      let wIdx = 0;
      if (parsed.length > 0) {
        while (wIdx < parsed[0].words.length && shouldAutoSkip(parsed[0].words[wIdx])) {
          parsed[0].words[wIdx].input = parsed[0].words[wIdx].word;
          parsed[0].words[wIdx].status = 'skipped';
          wIdx++;
        }
      }

      setState({
        segmentIndex: 0,
        wordIndex: wIdx,
        charIndex: 0,
        isSpace: false,
        isEnd: false,
        segments: parsed,
      });
    }

    // Start timer
    clearInterval(timerRef.current);
    timerRef.current = setInterval(() => {
      elapsedRef.current++;
    }, 1000);
  }, [rawSegments, loadProgress]);

  // Save current progress
  const saveCurrentProgress = useCallback(() => {
    const s = stateRef.current;
    if (s.isEnd) return;
    const progress: Progress = {
      segmentIndex: s.segmentIndex,
      wordIndex: s.wordIndex,
      charIndex: s.charIndex,
      stats: {
        correct: correctCount.current,
        wrong: wrongCount.current,
        wrongWordsSet: Array.from(wrongWordsSet.current),
      },
      timeSpent: elapsedRef.current,
      savedAt: new Date().toISOString(),
    };
    saveProgress(progress);
  }, [saveProgress]);

  // Move to next word (handles auto-skip)
  const moveToNextWord = useCallback((segments: Segment[], segIdx: number, wIdx: number): { segmentIndex: number; wordIndex: number; isEnd: boolean } => {
    let si = segIdx;
    let wi = wIdx + 1;
    const segs = segments;

    // Skip symbols/numbers
    while (si < segs.length) {
      const seg = segs[si];
      while (wi < seg.words.length) {
        if (shouldAutoSkip(seg.words[wi])) {
          seg.words[wi].input = seg.words[wi].word;
          seg.words[wi].status = 'skipped';
          wi++;
        } else {
          return { segmentIndex: si, wordIndex: wi, isEnd: false };
        }
      }
      // End of segment, move to next
      si++;
      wi = 0;
      if (si < segs.length) {
        // Auto-skip leading symbols in next segment
        continue;
      }
    }

    // Reached the end
    return { segmentIndex: si, wordIndex: wi, isEnd: true };
  }, []);

  // Handle a typed character
  const handleKeyDown = useCallback((e: KeyboardEvent) => {
    const s = stateRef.current;
    if (s.isEnd || s.segments.length === 0) return;

    const key = e.key;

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

    // Backspace
    if (key === 'Backspace') {
      e.preventDefault();
      handleBackspace();
      return;
    }

    e.preventDefault();

    const currentSeg = s.segments[s.segmentIndex];
    if (!currentSeg) return;

    const currentWord = currentSeg.words[s.wordIndex];
    if (!currentWord) return;

    // If waiting for space
    if (s.isSpace) {
      if (key === ' ') {
        // Space pressed, move to next word
        const next = moveToNextWord(s.segments, s.segmentIndex, s.wordIndex);
        const prevSegIdx = s.segmentIndex;

        setState(prev => {
          const newState = {
            ...prev,
            segmentIndex: next.segmentIndex,
            wordIndex: next.wordIndex,
            charIndex: 0,
            isSpace: false,
            isEnd: next.isEnd,
          };
          return newState;
        });

        if (next.isEnd) {
          finishPractice();
        } else if (next.segmentIndex !== prevSegIdx) {
          onSegmentChange?.(next.segmentIndex);
          saveCurrentProgress();
        }

        onCorrectKey?.();
      } else {
        // Wrong key when waiting for space — auto advance anyway
        const next = moveToNextWord(s.segments, s.segmentIndex, s.wordIndex);
        const prevSegIdx = s.segmentIndex;

        setState(prev => ({
          ...prev,
          segmentIndex: next.segmentIndex,
          wordIndex: next.wordIndex,
          charIndex: 0,
          isSpace: false,
          isEnd: next.isEnd,
        }));

        if (next.isEnd) {
          finishPractice();
        } else if (next.segmentIndex !== prevSegIdx) {
          onSegmentChange?.(next.segmentIndex);
          saveCurrentProgress();
        }

        // Re-process the key for the next word
        // We'll use a small trick: queue a synthetic event
        setTimeout(() => {
          const fakeEvent = new KeyboardEvent('keydown', { key, code: `Key${key.toUpperCase()}` });
          handleKeyDown(fakeEvent);
        }, 0);
      }
      return;
    }

    // Normal typing: compare key with expected character
    const expectedChar = currentWord.word[s.charIndex];
    if (!expectedChar) return;

    const isCorrect = key.toLowerCase() === expectedChar.toLowerCase();

    // Update the word's input
    setState(prev => {
      const newSegments = [...prev.segments];
      const seg = { ...newSegments[prev.segmentIndex] };
      const words = [...seg.words];
      const word = { ...words[prev.wordIndex] };

      word.input += key;
      words[prev.wordIndex] = word;
      seg.words = words;
      newSegments[prev.segmentIndex] = seg;

      const newCharIndex = prev.charIndex + 1;

      // Check if word is complete
      if (newCharIndex >= word.word.length) {
        // Word finished
        word.status = 'correct'; // even if had wrong chars, still "completed"
        words[prev.wordIndex] = word;

        if (word.type === 'word') {
          correctCount.current++;
        }

        if (word.nextSpace) {
          // Wait for space
          return {
            ...prev,
            segments: newSegments,
            charIndex: newCharIndex,
            isSpace: true,
          };
        } else {
          // No space needed, move to next word directly
          const next = moveToNextWord(newSegments, prev.segmentIndex, prev.wordIndex);
          const prevSegIdx = prev.segmentIndex;

          if (next.isEnd) {
            setTimeout(() => finishPractice(), 0);
          } else if (next.segmentIndex !== prevSegIdx) {
            setTimeout(() => {
              onSegmentChange?.(next.segmentIndex);
              saveCurrentProgress();
            }, 0);
          }

          return {
            ...prev,
            segments: newSegments,
            segmentIndex: next.segmentIndex,
            wordIndex: next.wordIndex,
            charIndex: 0,
            isSpace: false,
            isEnd: next.isEnd,
          };
        }
      }

      return {
        ...prev,
        segments: newSegments,
        charIndex: newCharIndex,
      };
    });

    if (!isCorrect) {
      if (currentWord.type === 'word') {
        const wordLower = currentWord.word.toLowerCase();
        if (!wrongWordsSet.current.has(wordLower)) {
          wrongWordsSet.current.add(wordLower);
          wrongCount.current++;
        }
      }
      onWrongKey?.();
    } else {
      onCorrectKey?.();
    }
  }, [moveToNextWord, onSegmentChange, onCorrectKey, onWrongKey, saveCurrentProgress]);

  // Handle backspace
  const handleBackspace = useCallback(() => {
    setState(prev => {
      if (prev.isEnd) return prev;

      const newSegments = [...prev.segments];
      let si = prev.segmentIndex;
      let wi = prev.wordIndex;
      let ci = prev.charIndex;
      let isSpace = prev.isSpace;

      if (isSpace) {
        // Cancel the space wait
        isSpace = false;
        const word = newSegments[si].words[wi];
        ci = word.word.length;
      } else if (ci > 0) {
        // Remove last character
        ci--;
        const seg = { ...newSegments[si] };
        const words = [...seg.words];
        const word = { ...words[wi] };
        word.input = word.input.slice(0, ci);
        word.status = 'pending';
        words[wi] = word;
        seg.words = words;
        newSegments[si] = seg;
      } else if (wi > 0) {
        // Go back to previous word
        wi--;
        // Skip back over auto-skipped words
        while (wi >= 0 && shouldAutoSkip(newSegments[si].words[wi])) {
          wi--;
        }
        if (wi >= 0) {
          const word = newSegments[si].words[wi];
          if (word.nextSpace) {
            isSpace = true;
            ci = word.word.length;
          } else {
            ci = Math.max(0, word.word.length - 1);
            const seg = { ...newSegments[si] };
            const words = [...seg.words];
            const w = { ...words[wi] };
            w.input = w.input.slice(0, ci);
            w.status = 'pending';
            words[wi] = w;
            seg.words = words;
            newSegments[si] = seg;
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
        // Skip back over auto-skipped words
        while (wi >= 0 && shouldAutoSkip(prevSeg.words[wi])) {
          wi--;
        }
        if (wi >= 0) {
          const word = prevSeg.words[wi];
          if (word.nextSpace) {
            isSpace = true;
            ci = word.word.length;
          } else {
            ci = Math.max(0, word.word.length - 1);
            const seg = { ...newSegments[si] };
            const words = [...seg.words];
            const w = { ...words[wi] };
            w.input = w.input.slice(0, ci);
            w.status = 'pending';
            words[wi] = w;
            seg.words = words;
            newSegments[si] = seg;
          }
        } else {
          wi = 0;
          ci = 0;
        }
      }

      return {
        ...prev,
        segments: newSegments,
        segmentIndex: si,
        wordIndex: wi,
        charIndex: ci,
        isSpace,
      };
    });
  }, []);

  // Skip current sentence
  const skipSentence = useCallback(() => {
    setState(prev => {
      if (prev.isEnd) return prev;

      const newSegments = [...prev.segments];
      const currentSeg = { ...newSegments[prev.segmentIndex] };
      const words = currentSeg.words.map(w => ({
        ...w,
        input: w.word,
        status: 'skipped' as const,
      }));
      currentSeg.words = words;
      newSegments[prev.segmentIndex] = currentSeg;

      const nextSegIdx = prev.segmentIndex + 1;

      if (nextSegIdx >= newSegments.length) {
        setTimeout(() => finishPractice(), 0);
        return {
          ...prev,
          segments: newSegments,
          isEnd: true,
        };
      }

      // Auto-skip leading symbols in next segment
      let wIdx = 0;
      while (wIdx < newSegments[nextSegIdx].words.length && shouldAutoSkip(newSegments[nextSegIdx].words[wIdx])) {
        const seg = { ...newSegments[nextSegIdx] };
        const ws = [...seg.words];
        ws[wIdx] = { ...ws[wIdx], input: ws[wIdx].word, status: 'skipped' };
        seg.words = ws;
        newSegments[nextSegIdx] = seg;
        wIdx++;
      }

      setTimeout(() => {
        onSegmentChange?.(nextSegIdx);
        saveCurrentProgress();
      }, 0);

      return {
        ...prev,
        segments: newSegments,
        segmentIndex: nextSegIdx,
        wordIndex: wIdx,
        charIndex: 0,
        isSpace: false,
      };
    });
  }, [onSegmentChange, saveCurrentProgress]);

  // Finish practice
  const finishPractice = useCallback(() => {
    clearInterval(timerRef.current);
    
    // Save completed marker before clearing progress
    try {
      localStorage.setItem(
        `practice_completed_${articleId}`,
        JSON.stringify({ completedAt: new Date().toISOString() })
      );
    } catch (e) {
      // Ignore storage errors
    }

    clearProgress();

    const totalWords = correctCount.current + wrongCount.current;
    const timeSpent = elapsedRef.current;
    const wpm = timeSpent > 0 ? Math.round((correctCount.current / timeSpent) * 60) : 0;

    const stats: Stats = {
      totalWords,
      correctWords: correctCount.current,
      wrongWords: wrongCount.current,
      accuracy: totalWords > 0 ? Math.round((correctCount.current / totalWords) * 100) : 0,
      timeSpent,
      wordsPerMinute: wpm,
    };

    onComplete?.(stats);
  }, [clearProgress, onComplete, articleId]);

  // Reset / restart
  const reset = useCallback(() => {
    clearInterval(timerRef.current);
    try {
      localStorage.removeItem(`practice_completed_${articleId}`);
    } catch (e) {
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
    return () => {
      clearInterval(timerRef.current);
    };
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

  // Get elapsed time
  const getElapsedTime = useCallback(() => elapsedRef.current, []);

  return {
    ...state,
    currentWord,
    currentSegment,
    wrongWordsSet: wrongWordsSet.current,
    getElapsedTime,
    skipSentence,
    reset,
    handleKeyDown,
  };
}
