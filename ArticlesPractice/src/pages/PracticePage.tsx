import { useState, useCallback, useEffect, useRef } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import type { Stats, PracticeMode, PracticeData } from '../types';
import { useTypingEngine } from '../hooks/useTypingEngine';
import { useAudio } from '../hooks/useAudio';
import { useKeyboardSound } from '../hooks/useKeyboardSound';
import { useSettings } from '../hooks/useSettings';
import AppHeader from '../components/AppHeader';
import TypingArea from '../components/TypingArea';
import AudioPlayer from '../components/AudioPlayer';
import StatsPanel from '../components/StatsPanel';
import WordLookup from '../components/WordLookup';
import SettingsPanel from '../components/SettingsPanel';

export default function PracticePage() {
  const { articleId } = useParams<{ articleId: string }>();
  const navigate = useNavigate();

  // Data fetching state
  const [practiceData, setPracticeData] = useState<PracticeData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Resume states
  const [resumeState, setResumeState] = useState<'checking' | 'show_modal' | 'ready'>('checking');
  const [savedProgress, setSavedProgress] = useState<any | null>(null);
  const [resumeSegmentIndex, setResumeSegmentIndex] = useState<number>(0);

  useEffect(() => {
    if (!articleId) {
      setError('No article ID provided');
      setLoading(false);
      return;
    }

    let cancelled = false;

    async function fetchArticle() {
      try {
        const res = await fetch(`/api/practice/${articleId}`);
        if (!res.ok) {
          const data = await res.json().catch(() => ({}));
          throw new Error(data.error || `Failed to load article (${res.status})`);
        }
        const data: PracticeData = await res.json();
        if (!cancelled) {
          setPracticeData(data);
          setLoading(false);
        }
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'Failed to load article');
          setLoading(false);
        }
      }
    }

    fetchArticle();
    return () => { cancelled = true; };
  }, [articleId]);

  // Check progress once data is loaded
  useEffect(() => {
    if (practiceData) {
      const progressKey = `practice_progress_${practiceData.id}`;
      const raw = localStorage.getItem(progressKey);
      if (raw) {
        try {
          const parsed = JSON.parse(raw);
          if (parsed && typeof parsed.segmentIndex === 'number' && parsed.segmentIndex < practiceData.segments.length) {
            setSavedProgress(parsed);
            setResumeState('show_modal');
            return;
          }
        } catch (e) {
          // Ignore
        }
      }
      setResumeState('ready');
    }
  }, [practiceData]);

  const handleResume = () => {
    if (savedProgress) {
      setResumeSegmentIndex(savedProgress.segmentIndex);
    }
    setResumeState('ready');
  };

  const handleRestart = () => {
    if (practiceData) {
      localStorage.removeItem(`practice_progress_${practiceData.id}`);
      localStorage.removeItem(`practice_completed_${practiceData.id}`);
    }
    setResumeSegmentIndex(0);
    setResumeState('ready');
  };

  const formatTimeSpent = (s: number) => {
    if (!s) return '0 giây';
    const m = Math.floor(s / 60);
    const sec = s % 60;
    return m > 0 ? `${m} phút ${sec} giây` : `${sec} giây`;
  };

  const formatSavedAt = (savedAtStr: string) => {
    try {
      return new Date(savedAtStr).toLocaleString('vi-VN');
    } catch {
      return savedAtStr;
    }
  };

  // Loading state
  if (loading || (practiceData && resumeState === 'checking')) {
    return (
      <div className="min-h-screen bg-[#0d0d1a] flex items-center justify-center">
        <div className="text-center">
          <div className="w-8 h-8 border-2 border-violet-500 border-t-transparent rounded-full animate-spin mx-auto mb-4" />
          <p className="text-gray-400 text-sm">Loading practice...</p>
        </div>
      </div>
    );
  }

  // Error state
  if (error || !practiceData) {
    return (
      <div className="min-h-screen bg-[#0d0d1a] flex items-center justify-center">
        <div className="text-center">
          <p className="text-red-400 mb-4">{error || 'Failed to load article.'}</p>
          <button onClick={() => navigate('/create')} className="text-violet-400 underline text-sm">
            Go back
          </button>
        </div>
      </div>
    );
  }

  // Render modal if progress exists
  if (resumeState === 'show_modal' && savedProgress) {
    const percent = Math.round((savedProgress.segmentIndex / practiceData.segments.length) * 100);
    return (
      <div className="min-h-screen bg-[#0a0a1a] flex items-center justify-center p-4">
        {/* Background Gradients */}
        <div className="fixed inset-0 pointer-events-none">
          <div className="absolute top-1/4 left-1/4 w-96 h-96 bg-violet-600/5 rounded-full blur-[128px]" />
          <div className="absolute bottom-1/4 right-1/4 w-96 h-96 bg-indigo-600/5 rounded-full blur-[128px]" />
        </div>

        <div className="relative z-10 w-full max-w-md rounded-2xl border border-white/10 bg-[#1a1a2e]/90 p-6 shadow-2xl backdrop-blur-md animate-in fade-in duration-300">
          <h2 className="text-xl font-bold text-white mb-4 flex items-center gap-2">
            <span>📖</span> Bạn đang học dở bài này
          </h2>

          <div className="space-y-3 mb-6 p-4 rounded-xl bg-white/5 border border-white/5 text-sm text-white/70 font-medium">
            <div className="flex justify-between">
              <span>Tiến độ:</span>
              <span className="text-amber-300">{savedProgress.segmentIndex}/{practiceData.segments.length} câu ({percent}%)</span>
            </div>
            <div className="flex justify-between">
              <span>Thời gian đã học:</span>
              <span className="text-white">{formatTimeSpent(savedProgress.timeSpent)}</span>
            </div>
            <div className="flex justify-between">
              <span>Lưu lúc:</span>
              <span className="text-white/50">{formatSavedAt(savedProgress.savedAt)}</span>
            </div>
          </div>

          <div className="flex flex-col sm:flex-row gap-3">
            <button
              onClick={handleResume}
              className="flex-1 px-4 py-2.5 rounded-xl bg-gradient-to-r from-violet-600 to-indigo-600 hover:from-violet-500 hover:to-indigo-500 text-white font-semibold shadow-lg shadow-violet-600/20 transition-all flex items-center justify-center gap-1.5 focus:outline-none focus-visible:ring-2 focus-visible:ring-violet-500"
            >
              <span>▶</span> Học tiếp
            </button>
            <button
              onClick={handleRestart}
              className="flex-1 px-4 py-2.5 rounded-xl bg-white/5 border border-white/10 text-white/80 hover:text-white hover:bg-white/10 transition-all flex items-center justify-center gap-1.5 focus:outline-none focus-visible:ring-2 focus-visible:ring-white/30"
            >
              <span>↺</span> Học lại từ đầu
            </button>
          </div>
        </div>
      </div>
    );
  }

  return <PracticeUI data={practiceData} resumeSegmentIndex={resumeSegmentIndex} />;
}

// ─── Practice UI (extracted from old App.tsx) ────────────────

interface PracticeUIProps {
  data: PracticeData;
  resumeSegmentIndex?: number;
}

function PracticeUI({ data, resumeSegmentIndex }: PracticeUIProps) {
  const { settings, updateSettings, resetSettings } = useSettings();
  const [mode, setMode] = useState<PracticeMode>(settings.defaultMode);
  const [allowHoverTip, setAllowHoverTip] = useState(settings.allowHoverTipDefault);
  const [showTranslation, setShowTranslation] = useState(settings.showTranslationDefault);
  const [stats, setStats] = useState<Stats | null>(null);
  const [lookupWord, setLookupWord] = useState<string | null>(null);
  const [lookupPosition, setLookupPosition] = useState<{ x: number; y: number } | null>(null);
  const [showHint, setShowHint] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const elapsedTimerRef = useRef<ReturnType<typeof setInterval>>();
  const [displayTime, setDisplayTime] = useState(0);

  const [audioMode, setAudioMode] = useState<'continuous' | 'segmented'>(
    settings.audioModeDefault ?? 'continuous'
  );

  const handleAudioModeChange = useCallback(() => {
    const nextMode = audioMode === 'continuous' ? 'segmented' : 'continuous';
    setAudioMode(nextMode);
    updateSettings({ audioModeDefault: nextMode });
  }, [audioMode, updateSettings]);

  // Audio
  const audio = useAudio({
    initialSpeed: settings.defaultPlaybackSpeed,
    initialVolume: settings.defaultVolume,
    mode: audioMode,
  });

  // Keyboard sounds
  const keyboardSound = useKeyboardSound(settings.keyboardSoundEnabled);

  useEffect(() => {
    keyboardSound.setEnabled(settings.keyboardSoundEnabled);
  }, [keyboardSound, settings.keyboardSoundEnabled]);

  // Handle segment change — play audio
  const handleSegmentChange = useCallback((segIdx: number) => {
    const segment = data.segments[segIdx];
    if (segment) {
      if (settings.autoPlayOnSegmentChange) {
        audio.playSegment(segment, data.audioUrl || '');
      } else {
        audio.loadSegment(segment, data.audioUrl || '');
      }
    }
  }, [audio, data, settings.autoPlayOnSegmentChange]);

  // Load initial segment on mount/ready
  useEffect(() => {
    const segIdx = resumeSegmentIndex ?? 0;
    const segment = data.segments[segIdx];
    if (segment) {
      if (settings.autoPlayOnSegmentChange) {
        audio.playSegment(segment, data.audioUrl || '');
      } else {
        audio.loadSegment(segment, data.audioUrl || '');
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data.audioUrl, resumeSegmentIndex]);

  // Handle practice complete
  const handleComplete = useCallback((s: Stats) => {
    setStats(s);
    clearInterval(elapsedTimerRef.current);
  }, []);

  // Typing engine
  const engine = useTypingEngine({
    segments: data.segments as unknown as import('../types').Segment[],
    articleId: data.id,
    onSegmentChange: handleSegmentChange,
    onComplete: handleComplete,
    onCorrectKey: () => keyboardSound.playKeySound(),
    onWrongKey: () => keyboardSound.playBeep(),
  });

  // Timer display
  useEffect(() => {
    elapsedTimerRef.current = setInterval(() => {
      setDisplayTime(engine.getElapsedTime());
    }, 1000);
    return () => clearInterval(elapsedTimerRef.current);
  }, [engine]);

  // Global keyboard shortcuts (Tab, Escape)
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (e.key === 'Tab') {
        e.preventDefault();
        audio.replaySegment();
      }
      if (e.key === 'Escape') {
        // Show hint (briefly show the word in dictation mode)
        setShowHint(true);
        setTimeout(() => setShowHint(false), 1500);
      }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [audio]);

  // Word lookup
  const handleWordClick = useCallback((word: string, event: React.MouseEvent) => {
    setLookupWord(word);
    setLookupPosition({ x: event.clientX, y: event.clientY });
  }, []);

  const closeLookup = useCallback(() => {
    setLookupWord(null);
    setLookupPosition(null);
  }, []);

  // Restart
  const handleRestart = useCallback(() => {
    setStats(null);
    engine.reset();
    setDisplayTime(0);
    elapsedTimerRef.current = setInterval(() => {
      setDisplayTime(engine.getElapsedTime());
    }, 1000);
  }, [engine]);

  // Replay current segment
  const handleReplay = useCallback(() => {
    audio.replaySegment();
  }, [audio]);

  const formatElapsed = (s: number) => {
    const m = Math.floor(s / 60);
    const sec = s % 60;
    return `${m}:${sec.toString().padStart(2, '0')}`;
  };

  return (
    <div className={`app min-h-screen bg-[#0a0a1a] text-white font-size-${settings.fontSize}`}>
      {/* Gradient background */}
      <div className="fixed inset-0 pointer-events-none">
        <div className="absolute top-0 left-1/4 w-96 h-96 bg-violet-600/8 rounded-full blur-[128px]" />
        <div className="absolute bottom-0 right-1/4 w-96 h-96 bg-indigo-600/8 rounded-full blur-[128px]" />
        <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-[600px] h-[600px] bg-emerald-600/5 rounded-full blur-[200px]" />
      </div>

      {/* Header */}
      <AppHeader
        title={data.title}
        showBackButton
        rightContent={
          <>
            <span className="hidden sm:inline text-sm text-white/40 font-mono">⏱ {formatElapsed(displayTime)}</span>
            <button
              onClick={() => setSettingsOpen(true)}
              className="w-9 h-9 rounded-lg bg-white/5 hover:bg-violet-500/20 text-white/55 hover:text-violet-200 flex items-center justify-center transition-colors"
              title="Cài đặt"
            >
              ⚙
            </button>
          </>
        }
      />

      {/* Toolbar */}
      <div className="relative z-10 border-b border-white/5 bg-white/[0.02]">
        <div className="max-w-4xl mx-auto px-6 py-3">
          <div className="flex items-center gap-3 flex-wrap sm:flex-nowrap sm:overflow-visible overflow-x-auto">
            {/* Mode toggle */}
            <div className="flex rounded-lg bg-white/5 border border-white/10 overflow-hidden">
              <button
                onClick={() => setMode('follow')}
                className={`px-3 py-1.5 text-xs font-semibold transition-all ${
                  mode === 'follow'
                    ? 'bg-violet-500/30 text-violet-300'
                    : 'text-white/40 hover:text-white/60'
                }`}
              >
                👁 Follow
              </button>
              <button
                onClick={() => setMode('dictation')}
                className={`px-3 py-1.5 text-xs font-semibold transition-all ${
                  mode === 'dictation'
                    ? 'bg-violet-500/30 text-violet-300'
                    : 'text-white/40 hover:text-white/60'
                }`}
              >
                🎧 Dictation
              </button>
            </div>

            {/* Translation toggle */}
            <button
              onClick={() => setShowTranslation(!showTranslation)}
              className={`px-3 py-1.5 text-xs font-semibold rounded-lg border transition-all ${
                showTranslation
                  ? 'bg-emerald-500/20 border-emerald-500/30 text-emerald-300'
                  : 'bg-white/5 border-white/10 text-white/40 hover:text-white/60'
              }`}
            >
              🌐 Dịch
            </button>

            {/* Keyboard sound toggle */}
            <button
              onClick={() => keyboardSound.toggle()}
              className={`px-3 py-1.5 text-xs font-semibold rounded-lg border transition-all ${
                keyboardSound.enabled
                  ? 'bg-amber-500/20 border-amber-500/30 text-amber-300'
                  : 'bg-white/5 border-white/10 text-white/40 hover:text-white/60'
              }`}
            >
              {keyboardSound.enabled ? '🔊' : '🔇'} Phím
            </button>

            {/* Hover tip toggle */}
            {mode === 'dictation' && (
              <button
                onClick={() => setAllowHoverTip(!allowHoverTip)}
                className={`px-3 py-1.5 text-xs font-semibold rounded-lg border transition-all ${
                  allowHoverTip
                    ? 'bg-emerald-500/20 border-emerald-500/30 text-emerald-300'
                    : 'bg-white/5 border-white/10 text-white/40 hover:text-white/60'
                }`}
              >
                💡 Gợi ý hover: {allowHoverTip ? 'Bật' : 'Tắt'}
              </button>
            )}

            <button
              onClick={() => setSettingsOpen(true)}
              className="px-3 py-1.5 text-xs font-semibold rounded-lg border bg-white/5 border-white/10 text-white/40 hover:text-white/70 hover:bg-white/10 transition-all sm:hidden"
            >
              ⚙ Cài đặt
            </button>

            <div className="flex-1" />

            {/* Keyboard shortcuts hint */}
            <div className="hidden md:flex items-center gap-2 text-xs text-white/20">
              <kbd className="px-1.5 py-0.5 rounded bg-white/5 border border-white/10">Tab</kbd>
              <span>Replay</span>
              <kbd className="px-1.5 py-0.5 rounded bg-white/5 border border-white/10 ml-2">Esc</kbd>
              <span>Gợi ý</span>
            </div>
          </div>
        </div>
      </div>

      {/* Main content */}
      <main className="relative z-10 max-w-4xl mx-auto px-6 py-8 pb-28">
        {stats ? (
          <StatsPanel
            stats={stats}
            wrongWords={Array.from(engine.wrongWordsSet)}
            onRestart={handleRestart}
          />
        ) : (
          <>
            {/* Typing area */}
            <TypingArea
              segments={engine.segments}
              segmentIndex={engine.segmentIndex}
              wordIndex={engine.wordIndex}
              charIndex={engine.charIndex}
              isSpace={engine.isSpace}
              isEnd={engine.isEnd}
              mode={showHint ? 'follow' : mode}
              showTranslation={showTranslation}
              onWordClick={handleWordClick}
              allowHoverTip={allowHoverTip}
            />

            {/* Hint overlay for Escape key */}
            {showHint && mode === 'dictation' && (
              <div className="fixed top-20 left-1/2 -translate-x-1/2 px-4 py-2 bg-amber-500/20 border border-amber-500/30 rounded-lg text-amber-300 text-sm animate-in z-50">
                💡 Đang hiện gợi ý...
              </div>
            )}
          </>
        )}
      </main>

      {/* Word lookup popup */}
      <WordLookup
        word={lookupWord}
        position={lookupPosition}
        onClose={closeLookup}
      />

      <SettingsPanel
        isOpen={settingsOpen}
        settings={settings}
        onUpdate={updateSettings}
        onReset={resetSettings}
        onClose={() => setSettingsOpen(false)}
      />

      {/* Audio player — fixed bottom bar */}
      {!stats && (
        <div className="fixed bottom-0 left-0 md:left-[60px] right-0 z-40 border-t border-white/10 bg-[#0a0a1a]/95 backdrop-blur-md animate-in fade-in duration-300">
          <div className="max-w-4xl mx-auto px-6 py-3">
            <AudioPlayer
              isPlaying={audio.isPlaying}
              speed={audio.speed}
              volume={audio.volume}
              currentTime={audio.currentTime}
              duration={audio.duration}
              progress={audio.progress}
              onPlayPause={audio.togglePlay}
              onSpeedChange={audio.changeSpeed}
              onVolumeChange={audio.changeVolume}
              onSeek={audio.seek}
              audioMode={audioMode}
              onAudioModeChange={handleAudioModeChange}
            />
          </div>
        </div>
      )}

      {/* Footer — only visible when practice is completed (to prevent fixed player overlap) */}
      {stats && (
        <footer className="relative z-10 mt-auto border-t border-white/5 py-4">
          <div className="max-w-4xl mx-auto px-6 text-center text-xs text-white/20">
            Articles Practice • Luyện gõ bài viết tiếng Anh
          </div>
        </footer>
      )}
    </div>
  );
}
