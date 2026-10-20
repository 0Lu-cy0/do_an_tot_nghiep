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

  // Calculate popup position (avoid going off-screen)
  const style: React.CSSProperties = {
    position: 'fixed',
    left: Math.min(position.x, window.innerWidth - 320),
    top: position.y + 24,
    zIndex: 9999,
  };

  return (
    <>
      {/* Backdrop */}
      <div className="fixed inset-0 z-[9998]" onClick={onClose} />

      {/* Popup */}
      <div
        data-word-popup={word}
        style={style}
        className="w-[300px] bg-[#1a1a2e] border border-white/10 rounded-xl shadow-2xl shadow-black/50 overflow-hidden animate-in"
      >
        {/* Header */}
        <div className="px-4 py-3 border-b border-white/5 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <h3 className="text-base font-bold text-white">{word}</h3>
            {data?.phonetic && (
              <span className="text-xs text-gray-500">{data.phonetic}</span>
            )}
          </div>
          <div className="flex items-center gap-1">
            {data?.audioUrl && (
              <button onClick={playAudio} className="p-1 hover:bg-white/10 rounded transition-colors" title="Phát âm">
                🔊
              </button>
            )}
            <button onClick={onClose} className="p-1 hover:bg-white/10 rounded transition-colors text-gray-500">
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
                    <p className="text-xs text-gray-500 italic">"{def.example}"</p>
                  )}
                </div>
              ))}
            </div>
          )}

          {state === 'notfound' && (
            <div className="text-center py-6">
              <span className="text-2xl mb-2 block">🔍</span>
              <p className="text-sm text-gray-400">Không tìm thấy từ "<strong>{word}</strong>"</p>
            </div>
          )}

          {state === 'error' && (
            <div className="text-center py-6">
              <span className="text-2xl mb-2 block">⚠️</span>
              <p className="text-sm text-gray-400 mb-3">{errorMsg}</p>
              <button
                onClick={retry}
                className="px-4 py-1.5 bg-white/5 hover:bg-white/10 text-gray-300 text-sm rounded-lg transition-colors"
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
