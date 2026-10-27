import { useEffect, useRef, useState } from 'react';
import { useNavigationViewEffects, useWordNavigation } from '../hooks/useWordNavigation';
import { CefrBadge, FamilySection, FormBanner, FormsChips } from './dictionary/DictionaryExtras';
import { hasVisibleFamily } from '../utils/dictionaryLookup';
import { tuneWordAudio } from '../utils/wordAudio';
import { recordLookup, setWordSaved, type LookupContext } from '../services/vocab';
import { useAuthStore } from '../stores/useAuthStore';
import { glossFromDefinitions, recordDictionaryLookup } from '../services/dictionaryHistory';

interface WordLookupProps {
  word: string | null;
  position: { x: number; y: number } | null;
  onClose: () => void;
  /** TT-05: ngữ cảnh lượt tra (bài/đoạn/câu gốc) do PracticePage truyền.
   * Có context thì popup tự ghi vết tra khi tra thành công; không có
   * (vd mở từ StatsPanel) thì chỉ tra như cũ. */
  context?: LookupContext | null;
}

interface PronunciationButtonProps {
  audioUrl: string;
  label: string;
}

function PronunciationButton({ audioUrl, label }: PronunciationButtonProps) {
  const [isPlaying, setIsPlaying] = useState(false);
  const audioRef = useRef<HTMLAudioElement | null>(null);

  // PERF: nạp trước phát âm ngay khi thẻ kết quả hiển thị, để cú bấm
  // không phải tạo Audio lạnh rồi mới bắt đầu tải.
  useEffect(() => {
    if (!audioUrl) {
      audioRef.current = null;
      return;
    }
    const audio = new Audio(audioUrl);
    audio.preload = 'auto';
    audioRef.current = audio;
    setIsPlaying(false);
    return () => {
      audio.pause();
      if (audioRef.current === audio) audioRef.current = null;
    };
  }, [audioUrl]);

  const handlePlay = (e: React.MouseEvent) => {
    e.stopPropagation();
    if (!audioUrl) return;

    let audio = audioRef.current;
    if (!audio) {
      audio = new Audio(audioUrl);
      audio.preload = 'auto';
      audioRef.current = audio;
    }

    audio.pause();
    audio.currentTime = 0;
    tuneWordAudio(audio);
    setIsPlaying(true);

    audio.onended = () => {
      setIsPlaying(false);
    };
    audio.onerror = () => {
      setIsPlaying(false);
    };
    audio.play().catch((err) => {
      console.error('Audio playback failed:', err);
      setIsPlaying(false);
    });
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

export default function WordLookup({ word, position, onClose, context }: WordLookupProps) {
  const nav = useWordNavigation(word);
  const isLoggedIn = useAuthStore((s) => s.account !== null);
  const popoverRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const titleRef = useRef<HTMLHeadingElement>(null);

  useNavigationViewEffects(word, nav.currentWord, contentRef, titleRef);

  // TT-05: ghi vết tra vào hàng đợi ôn — chỉ cho TỪ GỐC được bấm (điều
  // hướng nội bộ trong popup không sinh vết mới), đúng một lần cho mỗi
  // (từ, bài, đoạn); recordLookup tự nuốt lỗi nên không chặn UI.
  // Đợt 3: response của recordLookup mang cờ `saved` của thẻ — dùng
  // nó khởi tạo nút Lưu ngay lần mở đầu (trước đây phải bấm một lần
  // mới biết thẻ đã lưu hay chưa). Hai chốt chống ghi đè sai: chỉ áp
  // khi popup vẫn đang ở đúng từ/khoá ghi vết đó, và người dùng chưa
  // tự tay bấm nút Lưu trong lúc chờ response.
  const recordedKeyRef = useRef<string | null>(null);
  const wordRef = useRef<string | null>(null);
  wordRef.current = word;
  const savedTouchedRef = useRef(false);
  useEffect(() => {
    if (!context || !word) return;
    if (nav.status !== 'success' || !nav.result) return;
    if (nav.currentWord !== word) return;
    const key = `${word}|${context.articleId ?? ''}|${context.segmentIndex ?? ''}`;
    if (recordedKeyRef.current === key) return;
    recordedKeyRef.current = key;
    void recordLookup(word, context).then((result) => {
      if (!result) return;
      if (wordRef.current !== word || recordedKeyRef.current !== key) return;
      if (savedTouchedRef.current) return;
      setSaved(result.saved);
    });
  }, [context, word, nav.status, nav.result, nav.currentWord]);

  // B8 (Đợt 3 chương trình 7/11): ghi LỊCH SỬ TRA TỪ ĐIỂN cho popup
  // — trước đây chỉ trang Từ điển mới ghi, tra trong bài luyện (điểm
  // tra phổ biến nhất) thì mất hút. Dùng chung ĐÚNG cơ chế của trang
  // Từ điển (services/dictionaryHistory.recordDictionaryLookup: đăng
  // nhập → server theo luật gộp/trần sẵn có; khách → local). Mỗi từ
  // phân biệt ghi 1 lần cho một PHIÊN mở popup: mở phiên mới ghi
  // tiếp (đúng ngữ nghĩa trang Từ điển); điều hướng họ từ ghi từ
  // mới, quay lại từ cũ trong ngăn xếp không ghi lại. Khác
  // recordLookup ở trên: lịch sử ghi cho MỌI lượt tra thành công ở
  // popup này, kể cả nơi không có ngữ cảnh bài (thống kê, sổ từ).
  const historyRecordedRef = useRef<Set<string>>(new Set());
  useEffect(() => {
    historyRecordedRef.current.clear();
  }, [word]);
  useEffect(() => {
    if (nav.status !== 'success' || !nav.result) return;
    const lookedUpWord = nav.result.word;
    if (historyRecordedRef.current.has(lookedUpWord)) return;
    historyRecordedRef.current.add(lookedUpWord);
    recordDictionaryLookup(
      lookedUpWord,
      nav.result.cefr_level,
      glossFromDefinitions(nav.result.definitions),
      isLoggedIn,
    );
  }, [nav.status, nav.result, isLoggedIn]);

  // Nút Lưu từ (DX-03): sau mỗi lần ghi, trạng thái lấy từ chính
  // response của endpoint favorite; mở từ mới thì trở về chưa-lưu rồi
  // được khởi tạo lại từ cờ saved của recordLookup (khi có ngữ cảnh
  // ghi vết — mở từ nơi không ghi vết như StatsPanel thì giữ hành vi
  // cũ: chỉ biết trạng thái sau lần bấm đầu tiên).
  const [saved, setSaved] = useState(false);
  const [saving, setSaving] = useState(false);
  const resultWord = nav.result?.word ?? null;
  useEffect(() => {
    setSaved(false);
    setSaving(false);
    savedTouchedRef.current = false;
  }, [resultWord]);

  const handleToggleSaved = async () => {
    if (!resultWord || saving) return;
    savedTouchedRef.current = true;
    setSaving(true);
    const next = await setWordSaved(resultWord, !saved);
    if (next !== null) setSaved(next);
    setSaving(false);
  };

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
      className="animate-in z-popup flex max-h-[380px] max-w-[calc(100vw-16px)] flex-col overflow-hidden rounded-xl border border-white/10 bg-[var(--surface-raised)]/95 shadow-2xl shadow-black/40 backdrop-blur-xl"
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
              suggested={result.cefr_suggested}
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
            {result.audio_url ? (
              <div className="mt-1 flex flex-wrap gap-2">
                <PronunciationButton audioUrl={result.audio_url} label="Phát âm" />
              </div>
            ) : (
              // B8: từ chưa có audio thì nói rõ thay vì để nút nghe
              // biến mất lặng lẽ (người học không biết là thiếu dữ
              // liệu hay popup lỗi). Không làm TTS bù trong đợt này.
              <p className="mt-1 text-xs text-white/45">🔇 Chưa có audio cho từ này</p>
            )}

            {/* Định nghĩa — nhóm theo loại từ liên tiếp */}
            {result.definitions.map((def, i) => {
              const showPos = i === 0 || result.definitions[i - 1].pos !== def.pos;
              return (
                <div key={i} className="space-y-1.5">
                  {showPos && def.pos && (
                    <div className="text-xs font-semibold uppercase tracking-wider text-[var(--accent)]">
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

            {/* Lưu từ vào sổ (DX-03/TT-05): ghi qua /api/vocab favorite,
                trạng thái hiển thị lấy từ response sau khi ghi. */}
            <button
              onClick={handleToggleSaved}
              disabled={saving}
              aria-pressed={saved}
              className={`flex min-h-[44px] w-full items-center justify-center gap-2 rounded-lg border px-4 py-2 text-sm font-medium transition-colors disabled:opacity-60 ${
                saved
                  ? 'border-emerald-400/40 bg-emerald-500/15 text-emerald-300 hover:bg-emerald-500/25'
                  : 'border-white/10 bg-white/5 text-white/80 hover:border-white/20 hover:bg-white/10'
              }`}
            >
              <span aria-hidden="true">{saved ? '★' : '☆'}</span>
              <span>{saving ? 'Đang lưu…' : saved ? 'Đã lưu — bấm để bỏ lưu' : 'Lưu từ này'}</span>
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
