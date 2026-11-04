import { useCallback, useEffect, useRef, useState } from 'react';

interface UseAudioOptions {
  onSegmentEnd?: () => void;
  /** Called when audio cannot be loaded/played (empty URL, network/format error). */
  onError?: (message: string) => void;
  /**
   * P1-5: called after a user seek in CONTINUOUS mode with the absolute
   * time (seconds) the playhead landed on — the page uses it to sync the
   * typing position to the segment containing that time. Not fired in
   * segmented mode, where seeks are clamped inside the current segment.
   */
  onSeek?: (timeSeconds: number) => void;
  initialSpeed?: number;
  initialVolume?: number;
  mode?: 'continuous' | 'segmented';
}

const resolveUrl = (url: string) => {
  if (!url) return '';
  if (url.startsWith('http://') || url.startsWith('https://')) return url;
  const link = document.createElement('a');
  link.href = url;
  return link.href;
};

// Phát nhạc dùng chung cho mọi call site. Khi pause() chen vào lúc play()
// đang chờ (chuyển câu, bấm dừng nhanh, chạm biên câu...), trình duyệt huỷ
// Promise của play() bằng AbortError — đó là hành vi bình thường của
// HTMLAudioElement, KHÔNG phải lỗi phát nhạc, nên nuốt im lặng; nếu log cả
// AbortError thì console bị spam và che mất lỗi thật. Các lỗi còn lại
// (NotAllowedError do autoplay policy, lỗi nguồn...) vẫn log như FE-05.
const playSafely = (audio: HTMLAudioElement) => {
  audio.play().catch((err) => {
    // So theo name thay vì instanceof DOMException để môi trường test
    // (không có DOMException thật) vẫn nhận diện được.
    if (err?.name === 'AbortError') return;
    console.warn('[useAudio] play() bị từ chối:', err);
  });
};

export function useAudio(options: UseAudioOptions = {}) {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [speed, setSpeed] = useState(options.initialSpeed ?? 1);
  const [volume, setVolume] = useState(options.initialVolume ?? 80);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [progress, setProgress] = useState(0);

  const segStartRef = useRef(0);
  const segEndRef = useRef(0);
  const rafRef = useRef<number>();
  const isPlayingRef = useRef(false);

  // FE-05: monotonically increasing token — every load/play call invalidates
  // the deferred callbacks (loadedmetadata/canplay) of all previous calls,
  // so a stale segment can no longer seek/play over the current one.
  const loadSeqRef = useRef(0);
  // The currently registered one-shot load listener, so it can be removed
  // when superseded instead of lingering forever on load failure.
  const pendingListenerRef = useRef<{ type: string; fn: () => void } | null>(null);
  // Named element listeners, so cleanup() can actually remove them
  // (the old code used anonymous play/pause handlers that could never be removed).
  const listenersRef = useRef<{
    play: () => void;
    pause: () => void;
    timeupdate: () => void;
    ended: () => void;
    error: () => void;
  } | null>(null);

  // Use refs for callbacks to avoid stale closures
  const onSegmentEndRef = useRef(options.onSegmentEnd);
  onSegmentEndRef.current = options.onSegmentEnd;
  const onErrorRef = useRef(options.onError);
  onErrorRef.current = options.onError;
  const onSeekRef = useRef(options.onSeek);
  onSeekRef.current = options.onSeek;

  // Use refs for volume/speed to stabilize useCallback deps
  const volumeRef = useRef(volume);
  volumeRef.current = volume;
  const speedRef = useRef(speed);
  speedRef.current = speed;

  // Use ref for mode to prevent stale closure in callbacks
  const modeRef = useRef(options.mode ?? 'continuous');
  modeRef.current = options.mode ?? 'continuous';

  // Update progress relative to either current segment or full audio duration
  const updateProgress = useCallback(() => {
    const audio = audioRef.current;
    if (!audio) return;

    if (modeRef.current === 'continuous') {
      const fullDuration = audio.duration || 0;
      const current = audio.currentTime;
      setProgress(fullDuration > 0 ? current / fullDuration : 0);
      setCurrentTime(current);
      setDuration(fullDuration);
    } else {
      const start = segStartRef.current;
      const end = segEndRef.current;
      const segDuration = end - start;

      if (segDuration > 0) {
        const relativeTime = audio.currentTime - start;
        const progressFraction = Math.max(0, Math.min(1, relativeTime / segDuration));
        setProgress(progressFraction);
        setCurrentTime(Math.max(0, Math.min(segDuration, relativeTime)));
        setDuration(segDuration);
      } else {
        setProgress(0);
        setCurrentTime(0);
        setDuration(audio.duration || 0);
      }
    }

    if (isPlayingRef.current) {
      rafRef.current = requestAnimationFrame(updateProgress);
    }
  }, []);

  const startProgressTracking = useCallback(() => {
    cancelAnimationFrame(rafRef.current!);
    isPlayingRef.current = true;
    rafRef.current = requestAnimationFrame(updateProgress);
  }, [updateProgress]);

  // C-10: đổi chế độ Liền mạch ↔ Tách câu khi đang TẠM DỪNG — đồng hồ
  // hiển thị trước đây kẹt ở con số của chế độ cũ (thời gian toàn bài
  // vẫn hiện nguyên khi đã sang Tách câu, và ngược lại) cho tới lần
  // phát/nạp câu tiếp theo, vì currentTime/duration/progress chỉ được
  // tính lại trong vòng RAF lúc đang phát hoặc khi load/play segment.
  // Nay mỗi lần mode thật sự đổi, tính lại hiển thị ngay từ vị trí phát
  // hiện tại + biên câu đã nạp (không seek, không đổi trạng thái phát).
  const appliedModeRef = useRef(modeRef.current);
  useEffect(() => {
    if (appliedModeRef.current !== modeRef.current) {
      appliedModeRef.current = modeRef.current;
      updateProgress();
    }
  });

  const stopProgressTracking = useCallback(() => {
    isPlayingRef.current = false;
    cancelAnimationFrame(rafRef.current!);
  }, []);

  const reportError = useCallback((message: string) => {
    console.warn(`[useAudio] ${message}`);
    onErrorRef.current?.(message);
  }, []);

  // Segment boundary handling — uses ref so it always calls latest onSegmentEnd
  const handleTimeUpdate = useCallback(() => {
    const audio = audioRef.current;
    if (!audio) return;

    // FE-18: segEnd is 0 before the first segment is loaded — a stray early
    // timeupdate would otherwise pause and fire a bogus onSegmentEnd.
    if (segEndRef.current <= 0) return;

    // Segmented: pause slightly before boundary. Continuous: pause exactly at endTime
    const boundary = modeRef.current === 'continuous'
      ? segEndRef.current
      : segEndRef.current - 0.05;

    if (audio.currentTime >= boundary) {
      audio.pause();
      setIsPlaying(false);
      stopProgressTracking();
      onSegmentEndRef.current?.();
    }
  }, [stopProgressTracking]);

  const removePendingListener = useCallback((audio: HTMLAudioElement) => {
    if (pendingListenerRef.current) {
      // The pending handler is registered for both event types.
      audio.removeEventListener('canplay', pendingListenerRef.current.fn);
      audio.removeEventListener('loadedmetadata', pendingListenerRef.current.fn);
      pendingListenerRef.current = null;
    }
  }, []);

  // Initialize audio element (stable — only depends on stable callbacks)
  const initAudio = useCallback(() => {
    if (!audioRef.current) {
      const audio = new Audio();
      // Trang luyện nạp trước âm thanh của bài đang mở bằng URL ký sẵn.
      audio.preload = 'auto';
      const listeners = {
        play: () => {
          setIsPlaying(true);
          startProgressTracking();
        },
        pause: () => {
          setIsPlaying(false);
          stopProgressTracking();
        },
        timeupdate: handleTimeUpdate,
        ended: () => {
          setIsPlaying(false);
          stopProgressTracking();
        },
        // FE-18: surface load/format errors instead of total silence.
        error: () => {
          setIsPlaying(false);
          stopProgressTracking();
          reportError('Không phát được âm thanh. Tệp audio có thể bị lỗi hoặc không tải được.');
        },
      };
      audio.addEventListener('play', listeners.play);
      audio.addEventListener('pause', listeners.pause);
      audio.addEventListener('timeupdate', listeners.timeupdate);
      audio.addEventListener('ended', listeners.ended);
      audio.addEventListener('error', listeners.error);
      listenersRef.current = listeners;
      audioRef.current = audio;
    }
    return audioRef.current;
  }, [startProgressTracking, stopProgressTracking, handleTimeUpdate, reportError]);

  /**
   * Shared load/play preparation.
   * Returns the audio element when playback position should be applied,
   * invoking `apply` either immediately or once the element can play —
   * but only if this call has not been superseded by a newer one (FE-05).
   */
  const prepareSegment = useCallback((
    segment: { startTime: number; endTime: number },
    mainAudioUrl: string,
    apply: (audio: HTMLAudioElement) => void,
  ) => {
    // FE-05: never feed an empty URL into the element and fail silently.
    if (!mainAudioUrl) {
      loadSeqRef.current++; // invalidate anything pending
      reportError('Bài này không có tệp âm thanh.');
      return;
    }

    const audio = initAudio();
    const seq = ++loadSeqRef.current;
    removePendingListener(audio);

    // FE-05: always assign the RESOLVED url — assigning the raw relative
    // url made `audio.src !== resolved` permanently true for urls needing
    // encoding, reloading the file on every segment.
    const resolved = resolveUrl(mainAudioUrl);
    if (audio.src !== resolved) {
      audio.src = resolved;
      audio.load();
    }

    segStartRef.current = segment.startTime;
    segEndRef.current = segment.endTime;

    if (audio.readyState >= 1) {
      apply(audio);
    } else {
      const onReady = () => {
        if (pendingListenerRef.current?.fn === onReady) {
          pendingListenerRef.current = null;
        }
        audio.removeEventListener('canplay', onReady);
        audio.removeEventListener('loadedmetadata', onReady);
        // A newer load/play call supersedes this one.
        if (seq !== loadSeqRef.current) return;
        apply(audio);
      };
      pendingListenerRef.current = { type: 'canplay', fn: onReady };
      audio.addEventListener('canplay', onReady);
      audio.addEventListener('loadedmetadata', onReady);
    }
  }, [initAudio, removePendingListener, reportError]);

  // Load a segment (seek, but do not play)
  const loadSegment = useCallback((
    segment: { startTime: number; endTime: number },
    mainAudioUrl: string,
  ) => {
    prepareSegment(segment, mainAudioUrl, (audio) => {
      audio.volume = volumeRef.current / 100;
      audio.playbackRate = speedRef.current;

      if (modeRef.current === 'segmented') {
        audio.currentTime = segment.startTime;

        // Update progress states immediately
        const segDuration = segment.endTime - segment.startTime;
        setCurrentTime(0);
        setDuration(segDuration);
        setProgress(0);
      } else {
        // Continuous: don't force seek back to startTime on loading next segment if we are already inside or close
        if (audio.currentTime < segment.startTime || audio.currentTime > segment.endTime) {
          audio.currentTime = segment.startTime;
        }

        const fullDuration = audio.duration || 0;
        setProgress(fullDuration > 0 ? audio.currentTime / fullDuration : 0);
        setCurrentTime(audio.currentTime);
        setDuration(fullDuration);
      }
    });
  }, [prepareSegment]);

  // Play a segment (seek & play)
  const playSegment = useCallback((
    segment: { startTime: number; endTime: number },
    mainAudioUrl: string,
  ) => {
    prepareSegment(segment, mainAudioUrl, (audio) => {
      audio.volume = volumeRef.current / 100;
      audio.playbackRate = speedRef.current;

      if (modeRef.current === 'continuous') {
        // In continuous mode, do not force seek back to startTime on transitions (just keep playing or seek to start only if current time is outside segment bounds)
        if (audio.currentTime < segment.startTime || audio.currentTime > segment.endTime) {
          audio.currentTime = segment.startTime;
        }
      } else {
        audio.currentTime = segment.startTime;
      }
      // FE-05: log play() failures (autoplay policy etc.) instead of
      // swallowing them completely.
      playSafely(audio);
    });
  }, [prepareSegment]);

  // Replay current segment
  const replaySegment = useCallback(() => {
    const audio = audioRef.current;
    if (!audio || !audio.src) return;
    audio.currentTime = segStartRef.current;
    playSafely(audio);
  }, []);

  // Pause
  const pause = useCallback(() => {
    audioRef.current?.pause();
  }, []);

  // Seek relative to mode (0-1)
  const seek = useCallback((fraction: number) => {
    const audio = audioRef.current;
    if (!audio) return;

    let clampedTime = 0;

    if (modeRef.current === 'continuous') {
      const fullDuration = audio.duration || 0;
      clampedTime = Math.max(0, Math.min(fullDuration, fraction * fullDuration));
    } else {
      const start = segStartRef.current;
      const end = segEndRef.current;
      clampedTime = Math.max(start, Math.min(end, start + fraction * (end - start)));
    }

    // FE-18: seeking must not change play/pause state (the old code forced
    // playback when seeking backwards while paused).
    audio.currentTime = clampedTime;
    updateProgress();

    // P1-5: in continuous mode the playhead may have landed in another
    // segment — let the page sync the typing position to it. Segmented
    // seeks stay inside the current segment by construction, so no sync
    // is needed (and firing here would misread fraction=1 as "next
    // segment", since clampedTime can equal the segment end exactly).
    if (modeRef.current === 'continuous') {
      onSeekRef.current?.(clampedTime);
    }
  }, [updateProgress]);

  // Toggle play/pause — FE-18: the element itself (audio.paused) is the
  // source of truth, not React state which can be stale.
  const togglePlay = useCallback(() => {
    const audio = audioRef.current;
    if (!audio || !audio.src) return;

    if (!audio.paused) {
      audio.pause();
    } else {
      const boundary = modeRef.current === 'continuous'
        ? segEndRef.current
        : segEndRef.current - 0.05;

      if (segEndRef.current > 0 && audio.currentTime >= boundary) {
        audio.currentTime = segStartRef.current;
      }
      playSafely(audio);
    }
  }, []);

  // Change speed
  const changeSpeed = useCallback((newSpeed: number) => {
    setSpeed(newSpeed);
    if (audioRef.current) {
      audioRef.current.playbackRate = newSpeed;
    }
  }, []);

  // Change volume
  const changeVolume = useCallback((newVolume: number) => {
    setVolume(newVolume);
    if (audioRef.current) {
      audioRef.current.volume = newVolume / 100;
    }
  }, []);

  // Full cleanup — also used automatically on unmount (FE-05: previously
  // unmount only cancelled the RAF, so audio kept playing after leaving
  // the practice page).
  const cleanup = useCallback(() => {
    loadSeqRef.current++; // invalidate pending load callbacks
    stopProgressTracking();
    const audio = audioRef.current;
    if (audio) {
      removePendingListener(audio);
      audio.pause();
      if (listenersRef.current) {
        audio.removeEventListener('play', listenersRef.current.play);
        audio.removeEventListener('pause', listenersRef.current.pause);
        audio.removeEventListener('timeupdate', listenersRef.current.timeupdate);
        audio.removeEventListener('ended', listenersRef.current.ended);
        audio.removeEventListener('error', listenersRef.current.error);
        listenersRef.current = null;
      }
      audio.src = '';
      try {
        audio.load();
      } catch {
        // ignore — element is being discarded anyway
      }
      audioRef.current = null;
    }
    segStartRef.current = 0;
    segEndRef.current = 0;
    setIsPlaying(false);
  }, [stopProgressTracking, removePendingListener]);

  // Clean up on unmount
  useEffect(() => {
    return () => {
      cleanup();
    };
  }, [cleanup]);

  return {
    isPlaying,
    speed,
    volume,
    currentTime,
    duration,
    progress,
    playSegment,
    loadSegment,
    replaySegment,
    togglePlay,
    pause,
    seek,
    changeSpeed,
    changeVolume,
    setSpeed: changeSpeed,
    setVolume: changeVolume,
    cleanup,
  };
}
