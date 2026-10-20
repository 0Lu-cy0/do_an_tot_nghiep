import { useCallback, useEffect, useRef, useState } from 'react';

interface UseAudioOptions {
  onSegmentEnd?: () => void;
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

  // ─── Fix 2: Use refs for callbacks to avoid stale closures ───
  const onSegmentEndRef = useRef(options.onSegmentEnd);
  onSegmentEndRef.current = options.onSegmentEnd;

  // ─── Fix 3: Use refs for volume/speed to stabilize useCallback deps ───
  const volumeRef = useRef(volume);
  volumeRef.current = volume;
  const speedRef = useRef(speed);
  speedRef.current = speed;

  // ─── Use ref for mode to prevent stale closure in callbacks ───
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

  const stopProgressTracking = useCallback(() => {
    isPlayingRef.current = false;
    cancelAnimationFrame(rafRef.current!);
  }, []);

  // ─── Fix 2: handleTimeUpdate uses ref instead of options directly ───
  // This prevents stale closure — always calls latest onSegmentEnd
  const handleTimeUpdate = useCallback(() => {
    const audio = audioRef.current;
    if (!audio) return;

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
  }, [stopProgressTracking]); // ← No longer depends on `options`

  // Initialize audio element (stable — only depends on stable callbacks)
  const initAudio = useCallback(() => {
    if (!audioRef.current) {
      audioRef.current = new Audio();

      audioRef.current.addEventListener('play', () => {
        setIsPlaying(true);
        startProgressTracking();
      });

      audioRef.current.addEventListener('pause', () => {
        setIsPlaying(false);
        stopProgressTracking();
      });

      audioRef.current.addEventListener('timeupdate', handleTimeUpdate);
    }
    return audioRef.current;
  }, [startProgressTracking, stopProgressTracking, handleTimeUpdate]);

  // Load a segment (seek, but do not play)
  const loadSegment = useCallback((
    segment: { startTime: number; endTime: number },
    mainAudioUrl: string,
  ) => {
    const audio = initAudio();
    const resolved = resolveUrl(mainAudioUrl);

    const needsLoad = audio.src !== resolved;
    if (needsLoad) {
      audio.src = mainAudioUrl;
      audio.load();
    }

    segStartRef.current = segment.startTime;
    segEndRef.current = segment.endTime;

    const setTime = () => {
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
        // If currentTime is outside segment bounds, seek to startTime
        if (audio.currentTime < segment.startTime || audio.currentTime > segment.endTime) {
          audio.currentTime = segment.startTime;
        }
        
        const fullDuration = audio.duration || 0;
        setProgress(fullDuration > 0 ? audio.currentTime / fullDuration : 0);
        setCurrentTime(audio.currentTime);
        setDuration(fullDuration);
      }
    };

    if (audio.readyState >= 1) {
      setTime();
    } else {
      const onLoadedMetadata = () => {
        setTime();
        audio.removeEventListener('loadedmetadata', onLoadedMetadata);
      };
      audio.addEventListener('loadedmetadata', onLoadedMetadata);
    }
  }, [initAudio]); // ← Only depends on initAudio (stable)

  // Play a segment (seek & play)
  const playSegment = useCallback((
    segment: { startTime: number; endTime: number },
    mainAudioUrl: string,
  ) => {
    const audio = initAudio();
    const resolved = resolveUrl(mainAudioUrl);

    const needsLoad = audio.src !== resolved;
    if (needsLoad) {
      audio.src = mainAudioUrl;
      audio.load();
    }

    segStartRef.current = segment.startTime;
    segEndRef.current = segment.endTime;

    const playAudio = () => {
      audio.volume = volumeRef.current / 100;
      audio.playbackRate = speedRef.current;

      if (modeRef.current === 'continuous') {
        // In continuous mode, do not force seek back to startTime on transitions (just keep playing or seek to start only if current time is outside segment bounds)
        if (audio.currentTime < segment.startTime || audio.currentTime > segment.endTime) {
          audio.currentTime = segment.startTime;
        }
        audio.play().catch(() => {});
      } else {
        audio.currentTime = segment.startTime;
        audio.play().catch(() => { });
      }
    };

    if (audio.readyState >= 1) {
      playAudio();
    } else {
      const onCanPlay = () => {
        playAudio();
        audio.removeEventListener('canplay', onCanPlay);
      };
      audio.addEventListener('canplay', onCanPlay);
    }
  }, [initAudio]); // ← Only depends on initAudio (stable)

  // Replay current segment
  const replaySegment = useCallback(() => {
    const audio = audioRef.current;
    if (!audio) return;
    audio.currentTime = segStartRef.current;
    audio.play().catch(() => { });
  }, []);

  // Pause
  const pause = useCallback(() => {
    audioRef.current?.pause();
  }, []);

  // Seek relative to mode (0-1)
  const seek = useCallback((fraction: number) => {
    const audio = audioRef.current;
    if (!audio) return;

    let targetTime = 0;
    let clampedTime = 0;

    if (modeRef.current === 'continuous') {
      const fullDuration = audio.duration || 0;
      targetTime = fraction * fullDuration;
      clampedTime = Math.max(0, Math.min(fullDuration, targetTime));
    } else {
      const start = segStartRef.current;
      const end = segEndRef.current;
      targetTime = start + fraction * (end - start);
      clampedTime = Math.max(start, Math.min(end, targetTime));
    }

    const isSeekingBackward = clampedTime < audio.currentTime;
    audio.currentTime = clampedTime;

    if (isSeekingBackward) {
      audio.play().catch(() => { });
    } else {
      updateProgress();
    }
  }, [updateProgress]);

  // Toggle play/pause
  const togglePlay = useCallback(() => {
    const audio = audioRef.current;
    if (!audio) return;

    if (isPlaying) {
      audio.pause();
    } else {
      const boundary = modeRef.current === 'continuous'
        ? segEndRef.current
        : segEndRef.current - 0.05;

      if (audio.currentTime >= boundary) {
        audio.currentTime = segStartRef.current;
      }
      audio.play().catch(() => {});
    }
  }, [isPlaying]);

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

  // Cleanup
  const cleanup = useCallback(() => {
    cancelAnimationFrame(rafRef.current!);
    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current.removeEventListener('timeupdate', handleTimeUpdate);
      audioRef.current.src = '';
      audioRef.current = null;
    }
  }, [handleTimeUpdate]);

  // Clean up timers on unmount
  useEffect(() => {
    return () => {
      cancelAnimationFrame(rafRef.current!);
    };
  }, []);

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
