import { useEffect, useRef, useState } from 'react';
import { useNavigationViewEffects, useWordNavigation } from '../hooks/useWordNavigation';
import { CefrBadge, FamilySection, FormBanner, FormsChips } from './dictionary/DictionaryExtras';
import { hasVisibleFamily } from '../utils/dictionaryLookup';

interface WordLookupProps {
  word: string | null;
  position: { x: number; y: number } | null;
  onClose: () => void;
}

interface PronunciationButtonProps {
  audioUrl: string;
  label: string;
}

function PronunciationButton({ audioUrl, label }: PronunciationButtonProps) {
  const [isPlaying, setIsPlaying] = useState(false);
  const audioRef = useRef<HTMLAudioElement | null>(null);

  const handlePlay = (e: React.MouseEvent) => {
    e.stopPropagation();
    if (!audioUrl) return;

    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current.currentTime = 0;
    }

    const audio = new Audio(audioUrl);
    audioRef.current = audio;
    setIsPlaying(true);

    audio.play().catch((err) => {
      console.error('Audio playback failed:', err);
      setIsPlaying(false);
    });

    audio.onended = () => {
      setIsPlaying(false);
    };
    audio.onerror = () => {
      setIsPlaying(false);
    };
  };

  return (
    <button
      onClick={handlePlay}
      aria-label={`Phát âm: ${label}`}
      className={`inline-flex min-h-[44px] items-center gap-1.5 rounded-full border px-3 py-2 text-xs font-medium transition-all ${isPlaying
          ? 'border-emerald-400/50 bg-emerald-500/25 text-emerald-300 shadow-sm shadow-emerald-500/20'
          : 'border-white/10 bg-white/5 text-white/70 hover:border-white/20 hover:bg-white/10'
        }`}
    >
      <span className={isPlaying ? 'animate-pulse' : ''}>
        {isPlaying ? '⏸️' : '🔊'}
      </span>
      <span>{label}</span>
    </button>
  );
}

export default function WordLookup({ word, position, onClose }: WordLookupProps) {
  const nav = useWordNavigation(word);
  const popoverRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const titleRef = useRef<HTMLHeadingElement>(null);

  useNavigationViewEffects(word, nav.currentWord, contentRef, titleRef);

  // Close on Escape — đóng hẳn popup bất kể ngăn xếp điều hướng sâu bao nhiêu
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    if (word) {
      window.addEventListener('keydown', handleKeyDown, true);
    }
    return () => window.removeEventListener('keydown', handleKeyDown, true);
  }, [word, onClose]);

  // Close on click outside
  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (popoverRef.current && !popoverRef.current.contains(e.target as Node)) {
        onClose();
      }
    };
    if (word) {
      setTimeout(() => {
        document.addEventListener('mousedown', handleClickOutside);
      }, 100);
    }
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, [word, onClose]);

  if (!word || !position) return null;

  // Ensure popup stays within viewport (UI-02): kẹp cả 2 đầu, bề rộng theo viewport.
  // Vị trí chỉ tính theo từ đầu tiên của phiên — điều hướng nội bộ không nhảy vị trí.
  const popupWidth = Math.min(360, window.innerWidth - 16);
  const popupHeight = 380;
  const style: React.CSSProperties = {
    position: 'fixed',
    width: popupWidth,
    left: Math.max(8, Math.min(position.x, window.innerWidth - popupWidth - 8)),
    top: Math.max(8, Math.min(position.y + 10, window.innerHeight - popupHeight - 16)),
  };

  const { status, result } = nav;
  const displayWord = result?.word ?? nav.currentWord ?? word;

  return (
    <div
      ref={popoverRef}
      style={style}
      role="dialog"
      aria-modal="false"
      aria-label={`Tra từ: ${nav.currentWord ?? word}`}
      className="animate-in z-popup flex max-h-[380px] max-w-[calc(100vw-16px)] flex-col overflow-hidden rounded-xl border border-white/10 bg-[#1a1a2e]/95 shadow-2xl shadow-black/40 backdrop-blur-xl"
    >
      {/* Header dính — từ + huy hiệu CEFR + nút đóng luôn nhìn thấy khi cuộn */}
      <div className="flex shrink-0 items-center gap-1.5 px-5 pb-2 pt-4">
        {nav.canGoBack && (
          <button
            onClick={nav.goBack}
            aria-label="Quay lại từ trước"
            className="-ml-2 flex h-11 w-11 min-w-[44px] items-center justify-center rounded-lg text-lg leading-none text-white/70 transition-colors hover:bg-white/10 hover:text-white focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400/70"
          >
            ←
          </button>
        )}
        <div aria-live="polite" className="flex min-w-0 items-center gap-2">
          <h3
            ref={titleRef}
            tabIndex={-1}
            className="truncate font-mono text-lg font-bold text-white focus:outline-none"
          >
            {displayWord}
          </h3>
          {result?.cefr_level && (
            <CefrBadge
              level={result.cefr_level}
              inherited={result.level_inherited}
              rootWord={result.family_root}
            />
          )}
        </div>
        <button
          onClick={onClose}
          aria-label="Đóng tra từ"
          className="-mr-2 ml-auto flex h-11 w-11 min-w-[44px] items-center justify-center rounded-lg text-xl leading-none text-white/70 transition-colors hover:bg-white/10 hover:text-white"
        >
          ×
        </button>
      </div>

      {/* Vùng nội dung cuộn riêng */}
      <div ref={contentRef} className="min-h-0 overflow-y-auto px-5 pb-5 pt-1">
        {status === 'loading' && (
          <div className="flex items-center gap-2 py-4 text-white/70">
            <div className="h-4 w-4 animate-spin rounded-full border-2 border-white/20 border-t-emerald-400" />
            <span>Đang tra từ...</span>
          </div>
        )}

        {status === 'notfound' && (
          <div className="py-2 text-sm text-amber-400/80">Chưa có nghĩa của từ này trong từ điển</div>
        )}

        {status === 'error' && (
          <div className="py-2 text-sm text-red-400/90">
            <p>{nav.errorMessage ?? 'Lỗi kết nối'}</p>
            <button
              onClick={nav.retry}
              className="mt-2 min-h-[40px] rounded-lg bg-white/5 px-4 py-2 text-sm text-white/80 transition-colors hover:bg-white/10"
            >
              Thử lại
            </button>
          </div>
        )}

        {status === 'success' && result && (
          <div className="space-y-3">
            {result.form_of && (
              <FormBanner formOf={result.form_of} onNavigate={nav.navigate} />
            )}

            {result.phonetic && (
              <div className="font-mono text-sm text-emerald-400/80">{result.phonetic}</div>
            )}
            {result.audio_url && (
              <div className="mt-1 flex flex-wrap gap-2">
                <PronunciationButton audioUrl={result.audio_url} label="Phát âm" />
              </div>
            )}

            {/* Định nghĩa — nhóm theo loại từ liên tiếp */}
            {result.definitions.map((def, i) => {
              const showPos = i === 0 || result.definitions[i - 1].pos !== def.pos;
              return (
                <div key={i} className="space-y-1.5">
                  {showPos && def.pos && (
                    <div className="text-xs font-semibold uppercase tracking-wider text-violet-400">
                      {def.pos}
                    </div>
                  )}
                  <div className="border-l-2 border-white/10 pl-3">
                    <p className="text-sm text-white/80">{def.meaning_en}</p>
                    {def.example && (
                      <p className="mt-1 text-xs italic text-white/65">"{def.example}"</p>
                    )}
                    {def.meaning_vi && (
                      <p className="mt-1 text-sm text-emerald-400/80">{def.meaning_vi}</p>
                    )}
                  </div>
                </div>
              );
            })}

            {hasVisibleFamily(result.family) && (
              <FamilySection
                family={result.family}
                currentWord={result.word}
                onNavigate={nav.navigate}
              />
            )}

            <FormsChips forms={result.forms} />
          </div>
        )}
      </div>
    </div>
  );
}
