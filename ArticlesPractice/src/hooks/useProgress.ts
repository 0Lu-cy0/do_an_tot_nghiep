import { useCallback, useEffect, useRef, useState } from 'react';
import type { Progress } from '../types';

const STORAGE_PREFIX = 'practice_progress_';

export function useProgress(articleId: string) {
  const [loaded, setLoaded] = useState(false);
  const saveTimerRef = useRef<ReturnType<typeof setTimeout>>();

  // Load progress from localStorage
  const loadProgress = useCallback((): Progress | null => {
    try {
      const key = `${STORAGE_PREFIX}${articleId}`;
      const raw = localStorage.getItem(key);
      if (!raw) return null;
      const data = JSON.parse(raw) as Progress;
      setLoaded(true);
      return data;
    } catch {
      return null;
    }
  }, [articleId]);

  // Save progress to localStorage (debounced)
  const saveProgress = useCallback((progress: Progress) => {
    clearTimeout(saveTimerRef.current);
    saveTimerRef.current = setTimeout(() => {
      try {
        const key = `${STORAGE_PREFIX}${articleId}`;
        const data: Progress = {
          ...progress,
          savedAt: new Date().toISOString(),
        };
        localStorage.setItem(key, JSON.stringify(data));
      } catch {
        // localStorage might be full or disabled
      }
    }, 500);
  }, [articleId]);

  // Save immediately (for unmount)
  const saveProgressImmediate = useCallback((progress: Progress) => {
    clearTimeout(saveTimerRef.current);
    try {
      const key = `${STORAGE_PREFIX}${articleId}`;
      const data: Progress = {
        ...progress,
        savedAt: new Date().toISOString(),
      };
      localStorage.setItem(key, JSON.stringify(data));
    } catch {
      // localStorage might be full or disabled
    }
  }, [articleId]);

  // Clear progress
  // FE-02: must cancel any pending debounced save first — otherwise a save
  // scheduled before the clear fires afterwards and "resurrects" progress
  // for an article that was already completed/reset.
  const clearProgress = useCallback(() => {
    clearTimeout(saveTimerRef.current);
    try {
      const key = `${STORAGE_PREFIX}${articleId}`;
      localStorage.removeItem(key);
    } catch {
      // ignore
    }
  }, [articleId]);

  // Cleanup timer on unmount
  useEffect(() => {
    return () => {
      clearTimeout(saveTimerRef.current);
    };
  }, []);

  return {
    loaded,
    loadProgress,
    saveProgress,
    saveProgressImmediate,
    clearProgress,
  };
}
