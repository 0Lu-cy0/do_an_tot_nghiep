/**
 * WordPopup — dictionary popup with 4 states: loading/success/notfound/error
 * Spec: FR-09, Section 8.2
 */

import { useState, useEffect } from 'react';

interface Definition {
  pos: string;
  meaning_en: string;
  meaning_vi: string | null;
  example: string | null;
}

interface LookupResult {
  word: string;
  phonetic: string | null;
  audioUrl: string | null;
  definitions: Definition[];
  cached: boolean;
}

type PopupState = 'loading' | 'success' | 'notfound' | 'error';

interface WordPopupProps {
  word: string;
  position: { x: number; y: number };
  onClose: () => void;
}

export default function WordPopup({ word, position, onClose }: WordPopupProps) {
  const [state, setState] = useState<PopupState>('loading');
  const [data, setData] = useState<LookupResult | null>(null);
  const [errorMsg, setErrorMsg] = useState('');

  useEffect(() => {
    let cancelled = false;

    const lookup = async () => {
      setState('loading');
      try {
        const res = await fetch(`/api/wordchain/words/lookup?word=${encodeURIComponent(word)}`);

        if (cancelled) return;

        if (res.status === 404) {
          setState('notfound');
          return;
        }
        if (res.status === 429) {
          setErrorMsg('Quá nhiều yêu cầu, thử lại sau');
          setState('error');
          return;
        }
        if (!res.ok) {
          setErrorMsg('Lỗi tra từ điển');
          setState('error');
          return;
        }

        const result: LookupResult = await res.json();
        setData(result);
        setState('success');
      } catch {
        if (!cancelled) {
          setErrorMsg('Không thể kết nối');
          setState('error');
        }
      }
    };

    lookup();
    return () => { cancelled = true; };
  }, [word]);

  // Đóng bằng phím Escape (UI-05, thống nhất với WordLookup)
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [onClose]);

  const playAudio = () => {
    if (data?.audioUrl) {
      const audio = new Audio(data.audioUrl);
      audio.play().catch(() => {});
    }
  };

  const retry = () => {
    setState('loading');
    setData(null);
    setErrorMsg('');
    // Trigger re-render
    const el = document.querySelector(`[data-word-popup="${word}"]`);
    if (el) el.dispatchEvent(new Event('retry'));
  };

  // Calculate popup position (UI-02): kẹp trong viewport, bề rộng theo viewport
  const popupWidth = Math.min(300, window.innerWidth - 16);
  const popupHeight = 348;
  const style: React.CSSProperties = {
    position: 'fixed',
    width: popupWidth,
    left: Math.max(8, Math.min(position.x, window.innerWidth - popupWidth - 8)),
    top: Math.max(8, Math.min(position.y + 24, window.innerHeight - popupHeight - 8)),
  };

  return (
    <>
      {/* Backdrop */}
      <div className="fixed inset-0 z-modal-backdrop" onClick={onClose} />

      {/* Popup */}
      <div
        data-word-popup={word}
        style={style}
        role="dialog"
        aria-modal="true"
        aria-label={`Tra từ: ${word}`}
        className="z-popup max-w-[calc(100vw-16px)] bg-[#1a1a2e] border border-white/10 rounded-xl shadow-2xl shadow-black/50 overflow-hidden animate-in"
      >
        {/* Header */}
        <div className="px-4 py-3 border-b border-white/5 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <h3 className="text-base font-bold text-white">{word}</h3>
            {data?.phonetic && (
              <span className="text-xs text-gray-400">{data.phonetic}</span>
            )}
          </div>
          <div className="flex items-center gap-1">
            {data?.audioUrl && (
              <button onClick={playAudio} aria-label="Phát âm" className="w-10 h-10 min-w-[40px] min-h-[40px] flex items-center justify-center hover:bg-white/10 rounded-lg transition-colors" title="Phát âm">
                🔊
              </button>
            )}
            <button onClick={onClose} aria-label="Đóng tra từ" className="w-10 h-10 min-w-[40px] min-h-[40px] flex items-center justify-center hover:bg-white/10 rounded-lg transition-colors text-gray-300">
              ✕
            </button>
          </div>
        </div>

        {/* Content */}
        <div className="px-4 py-3 max-h-[300px] overflow-y-auto">
          {state === 'loading' && (
            <div className="flex items-center justify-center py-6">
              <div className="w-6 h-6 border-2 border-emerald-500/30 border-t-emerald-500 rounded-full animate-spin" />
            </div>
          )}

          {state === 'success' && data && (
            <div className="space-y-3">
              {data.definitions.map((def, i) => (
                <div key={i} className="space-y-1">
                  <span className="text-[10px] px-1.5 py-0.5 bg-emerald-500/10 text-emerald-400 rounded font-medium">
                    {def.pos}
                  </span>
                  <p className="text-sm text-gray-200">{def.meaning_en}</p>
                  {def.meaning_vi && (
                    <p className="text-sm text-emerald-400/80">🇻🇳 {def.meaning_vi}</p>
                  )}
                  {def.example && (
                    <p className="text-xs text-gray-400 italic">"{def.example}"</p>
                  )}
                </div>
              ))}
            </div>
          )}

          {state === 'notfound' && (
            <div className="text-center py-6">
              <span className="text-2xl mb-2 block">🔍</span>
              <p className="text-sm text-gray-300">Không tìm thấy từ "<strong>{word}</strong>"</p>
            </div>
          )}

          {state === 'error' && (
            <div className="text-center py-6">
              <span className="text-2xl mb-2 block">⚠️</span>
              <p className="text-sm text-gray-300 mb-3">{errorMsg}</p>
              <button
                onClick={retry}
                className="px-4 py-2.5 min-h-[44px] bg-white/5 hover:bg-white/10 text-gray-200 text-sm rounded-lg transition-colors"
              >
                Thử lại
              </button>
            </div>
          )}
        </div>
      </div>
    </>
  );
}
