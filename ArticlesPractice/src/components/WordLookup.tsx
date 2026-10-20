import { useState, useEffect, useCallback, useRef } from 'react';
import type { DictionaryEntry } from '../types';

interface WordLookupProps {
  word: string | null;
  position: { x: number; y: number } | null;
  onClose: () => void;
}

interface PronunciationButtonProps {
  audioUrl: string;
  label: string;
  phonetic?: string;
}

function PronunciationButton({ audioUrl, label, phonetic }: PronunciationButtonProps) {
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
    (window as any).__audio = audio; // ← thêm dòng này
    audioRef.current = audio;
    setIsPlaying(true);

    audio.play().catch((err) => {
      console.error("Audio playback failed:", err);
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
      className={`inline-flex items-center gap-1.5 px-2.5 py-2 min-h-[36px] rounded-full text-xs font-medium border transition-all ${isPlaying
          ? 'bg-emerald-500/25 border-emerald-400/50 text-emerald-300 shadow-sm shadow-emerald-500/20'
          : 'bg-white/5 border-white/10 hover:bg-white/10 hover:border-white/20 text-white/70'
        }`}
    >
      <span className={isPlaying ? 'animate-pulse' : ''}>
        {isPlaying ? '⏸️' : '🔊'}
      </span>
      <span>{label}</span>
      {phonetic && <span className="opacity-50">{phonetic}</span>}
    </button>
  );
}

export default function WordLookup({ word, position, onClose }: WordLookupProps) {
  const [entry, setEntry] = useState<DictionaryEntry | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const popoverRef = useRef<HTMLDivElement>(null);

  const fetchDefinition = useCallback(async (w: string) => {
    setLoading(true);
    setError(null);
    setEntry(null);

    try {
      const res = await fetch(`https://api.dictionaryapi.dev/api/v2/entries/en/${encodeURIComponent(w)}`);
      if (!res.ok) {
        setError('Không tìm thấy từ này');
        return;
      }
      const data = await res.json();
      if (Array.isArray(data) && data.length > 0) {
        setEntry(data[0]);
      } else {
        setError('Không tìm thấy từ này');
      }
    } catch {
      setError('Lỗi kết nối');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (word) {
      fetchDefinition(word);
    }
  }, [word, fetchDefinition]);

  // Close on Escape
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

  // Ensure popup stays within viewport (UI-02): kẹp cả 2 đầu, bề rộng theo viewport
  const popupWidth = Math.min(360, window.innerWidth - 16);
  const popupHeight = 380;
  const style: React.CSSProperties = {
    position: 'fixed',
    width: popupWidth,
    left: Math.max(8, Math.min(position.x, window.innerWidth - popupWidth - 8)),
    top: Math.max(8, Math.min(position.y + 10, window.innerHeight - popupHeight - 16)),
  };

  return (
    <div
      ref={popoverRef}
      style={style}
      role="dialog"
      aria-modal="false"
      aria-label={`Tra từ: ${word}`}
      className="z-popup max-w-[calc(100vw-16px)] max-h-[380px] overflow-y-auto rounded-xl border border-white/10 bg-[#1a1a2e]/95 backdrop-blur-xl shadow-2xl shadow-black/40 p-5 animate-in"
    >
      {/* Header */}
      <div className="flex items-center justify-between mb-3">
        <h3 className="text-lg font-bold text-white font-mono">{word}</h3>
        <button
          onClick={onClose}
          aria-label="Đóng tra từ"
          className="w-10 h-10 min-w-[40px] min-h-[40px] flex items-center justify-center rounded-lg text-white/70 hover:text-white hover:bg-white/10 transition-colors text-xl leading-none"
        >
          ×
        </button>
      </div>

      {loading && (
        <div className="flex items-center gap-2 text-white/70 py-4">
          <div className="w-4 h-4 border-2 border-white/20 border-t-emerald-400 rounded-full animate-spin" />
          <span>Đang tra từ...</span>
        </div>
      )}

      {error && (
        <div className="text-amber-400/80 text-sm py-2">{error}</div>
      )}

      {entry && (
        <div className="space-y-3">
          {/* Phonetics + Pronunciation buttons */}
          {entry.phonetic && (
            <div className="text-emerald-400/80 text-sm font-mono">{entry.phonetic}</div>
          )}
          {entry.phonetics && entry.phonetics.length > 0 && (
            <div className="flex flex-wrap gap-2 mt-1">
              {entry.phonetics.filter(p => p.audio && p.audio.trim() !== '').map((p, i) => {
                const isUS = p.audio?.includes('-us');
                const isUK = p.audio?.includes('-uk');
                const label = isUS ? '🇺🇸 US' : isUK ? '🇬🇧 UK' : '🔊';
                return (
                  <PronunciationButton key={i} audioUrl={p.audio!} label={label} phonetic={p.text} />
                );
              })}
            </div>
          )}

          {/* Meanings */}
          {entry.meanings.map((meaning, i) => (
            <div key={i} className="space-y-1.5">
              <div className="text-xs font-semibold text-violet-400 uppercase tracking-wider">
                {meaning.partOfSpeech}
              </div>
              {meaning.definitions.slice(0, 3).map((def, j) => (
                <div key={j} className="pl-3 border-l-2 border-white/10">
                  <p className="text-sm text-white/80">{def.definition}</p>
                  {def.example && (
                    <p className="text-xs text-white/65 mt-1 italic">"{def.example}"</p>
                  )}
                </div>
              ))}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
