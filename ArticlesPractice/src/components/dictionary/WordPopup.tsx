/**
 * WordPopup — dictionary popup with 4 states: loading/success/notfound/error
 * Spec: FR-09, Section 8.2
 *
 * Nguồn dữ liệu: backend /api/wordchain/words/lookup qua service dùng
 * chung với WordLookup — response
 * mở rộng thêm cefr_level, family_root, family, form_of; các khối hiển
 * thị mới (huy hiệu CEFR, gia đình từ, banner biến hình) theo
 * POPUP-FAMILY-DESIGN. Điều hướng trong popup: ngăn xếp + cache phiên
 * (useWordNavigation).
 */

import { useRef, useState } from 'react';
import { useEffect } from 'react';
import { useNavigationViewEffects, useWordNavigation } from '../../hooks/useWordNavigation';
import { CefrBadge, FamilySection, FormBanner, FormsChips } from './DictionaryExtras';
import { hasVisibleFamily } from '../../utils/dictionaryLookup';
import { tuneWordAudio } from '../../utils/wordAudio';
import { getWordSaved, setWordSaved } from '../../services/vocab';
import { useAuthStore } from '../../stores/useAuthStore';
import { glossFromDefinitions, recordDictionaryLookup } from '../../services/dictionaryHistory';

interface WordPopupProps {
  word: string;
  position: { x: number; y: number };
  onClose: () => void;
  /** Đợt A: hiện dòng "⏱ Đồng hồ vẫn đang chạy" — GameScreen bật
   *  cờ này ở các mode nhiều người (không tạm dừng đồng hồ được);
   *  ván luyện bot thì đồng hồ tạm dừng nên không hiện. Mặc định tắt
   *  để các bề mặt ngoài ván (luyện tập…) giữ nguyên. */
  showTimerRunningNotice?: boolean;
}

export default function WordPopup({ word, position, onClose, showTimerRunningNotice = false }: WordPopupProps) {
  const nav = useWordNavigation(word);
  const contentRef = useRef<HTMLDivElement>(null);
  const titleRef = useRef<HTMLHeadingElement>(null);

  useNavigationViewEffects(word, nav.currentWord, contentRef, titleRef);

  // Đóng bằng phím Escape — thoát hẳn bất kể ngăn xếp điều hướng sâu bao nhiêu
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [onClose]);

  const { status, result } = nav;
  const data = status === 'success' ? result : null;
  const isLoggedIn = useAuthStore((s) => s.account !== null);

  // B8 (Đợt 3 chương trình 7/11): popup trong game cũng ghi LỊCH SỬ
  // TRA TỪ ĐIỂN — dùng chung ĐÚNG cơ chế của trang Từ điển
  // (services/dictionaryHistory.recordDictionaryLookup: đăng nhập →
  // server theo luật gộp/trần sẵn có; khách → local). Mỗi từ phân
  // biệt ghi 1 lần cho một phiên mở popup; điều hướng họ từ ghi từ
  // mới, quay lại từ cũ không ghi lại — cùng ngữ nghĩa WordLookup.
  const historyRecordedRef = useRef<Set<string>>(new Set());
  useEffect(() => {
    if (status !== 'success' || !data) return;
    if (historyRecordedRef.current.has(data.word)) return;
    historyRecordedRef.current.add(data.word);
    recordDictionaryLookup(
      data.word,
      data.cefr_level,
      glossFromDefinitions(data.definitions),
      isLoggedIn,
    );
  }, [status, data, isLoggedIn]);

  // B8: nút Lưu trong game — trước đây popup này KHÔNG lưu được
  // (hai điểm tra kia đều có). Nay dùng chung ĐÚNG cơ chế lưu của
  // popup bài luyện (WordLookup): cùng sổ/đường API favorite qua
  // services/vocab. Popup game không có recordLookup mang cờ saved
  // nên trạng thái khởi tạo đọc từ GET favorite như trang Từ điển;
  // khi bấm, trạng thái lấy từ chính response của endpoint ghi.
  // Hai chốt chống ghi đè sai cùng mẫu WordLookup/trang Từ điển.
  const [saved, setSaved] = useState(false);
  const [saving, setSaving] = useState(false);
  const resultWord = data?.word ?? null;
  const resultWordRef = useRef<string | null>(null);
  resultWordRef.current = resultWord;
  const savedTouchedRef = useRef(false);
  useEffect(() => {
    setSaved(false);
    setSaving(false);
    savedTouchedRef.current = false;
  }, [resultWord]);
  useEffect(() => {
    if (!isLoggedIn) return;
    if (status !== 'success' || !resultWord) return;
    void getWordSaved(resultWord).then((current) => {
      if (current === null) return;
      if (resultWordRef.current !== resultWord) return;
      if (savedTouchedRef.current) return;
      setSaved(current);
    });
  }, [status, resultWord, isLoggedIn]);

  const handleToggleSaved = async () => {
    if (!resultWord || saving) return;
    savedTouchedRef.current = true;
    setSaving(true);
    const next = await setWordSaved(resultWord, !saved);
    if (next !== null) setSaved(next);
    setSaving(false);
  };

  // PERF: nạp trước phát âm ngay khi data.audio_url sẵn sàng, để cú
  // bấm không phải tạo Audio lạnh rồi mới bắt đầu tải.
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const audioUrl = data?.audio_url ?? null;
  useEffect(() => {
    if (!audioUrl) {
      audioRef.current = null;
      return;
    }
    const audio = new Audio(audioUrl);
    audio.preload = 'auto';
    audioRef.current = audio;
    return () => {
      audio.pause();
      if (audioRef.current === audio) audioRef.current = null;
    };
  }, [audioUrl]);

  const playAudio = () => {
    if (data?.audio_url) {
      let audio = audioRef.current;
      if (!audio) {
        audio = new Audio(data.audio_url);
        audio.preload = 'auto';
        audioRef.current = audio;
      }
      audio.currentTime = 0;
      tuneWordAudio(audio);
      audio.play().catch(() => {});
    }
  };

  // Calculate popup position (UI-02): kẹp trong viewport, bề rộng theo viewport.
  // Vị trí giữ nguyên trong suốt phiên điều hướng nội bộ.
  const popupWidth = Math.min(300, window.innerWidth - 16);
  const popupHeight = 348;
  const style: React.CSSProperties = {
    position: 'fixed',
    width: popupWidth,
    left: Math.max(8, Math.min(position.x, window.innerWidth - popupWidth - 8)),
    top: Math.max(8, Math.min(position.y + 24, window.innerHeight - popupHeight - 8)),
  };

  const displayWord = data?.word ?? nav.currentWord ?? word;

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
        aria-label={`Tra từ: ${nav.currentWord ?? word}`}
        className="animate-in z-popup max-w-[calc(100vw-16px)] overflow-hidden rounded-xl border border-white/10 bg-[var(--surface-raised)] shadow-2xl shadow-black/50"
      >
        {/* Header */}
        <div className="flex items-center justify-between border-b border-white/5 px-4 py-3">
          <div className="flex min-w-0 items-center gap-1.5">
            {nav.canGoBack && (
              <button
                onClick={nav.goBack}
                aria-label="Quay lại từ trước"
                className="-ml-2 flex h-11 w-11 min-w-[44px] items-center justify-center rounded-lg text-lg leading-none text-gray-300 transition-colors hover:bg-white/10 focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400/70"
              >
                ←
              </button>
            )}
            <div aria-live="polite" className="flex min-w-0 items-center gap-2">
              <h3
                ref={titleRef}
                tabIndex={-1}
                className="truncate text-base font-bold text-white focus:outline-none"
              >
                {displayWord}
              </h3>
              {data?.cefr_level && (
                <CefrBadge
                  level={data.cefr_level}
                  inherited={data.level_inherited}
                  suggested={data.cefr_suggested}
                  rootWord={data.family_root}
                />
              )}
              {data?.phonetic && (
                <span className="truncate text-xs text-gray-400">{data.phonetic}</span>
              )}
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-1">
            {data?.audio_url && (
              <button onClick={playAudio} aria-label="Phát âm" className="flex h-11 w-11 min-w-[44px] items-center justify-center rounded-lg transition-colors hover:bg-white/10" title="Phát âm">
                🔊
              </button>
            )}
            <button onClick={onClose} aria-label="Đóng tra từ" className="flex h-11 w-11 min-w-[44px] items-center justify-center rounded-lg text-gray-300 transition-colors hover:bg-white/10">
              ✕
            </button>
          </div>
        </div>

        {showTimerRunningNotice && (
          <p className="border-b border-white/5 px-4 py-2 text-xs text-amber-300">
            ⏱ Đồng hồ vẫn đang chạy
          </p>
        )}

        {/* Content */}
        <div ref={contentRef} className="max-h-[300px] overflow-y-auto px-4 py-3">
          {status === 'loading' && (
            <div className="flex items-center justify-center py-6">
              <div className="h-6 w-6 animate-spin rounded-full border-2 border-emerald-500/30 border-t-emerald-500" />
            </div>
          )}

          {status === 'success' && data && (
            <div className="space-y-3">
              {data.form_of && (
                <FormBanner formOf={data.form_of} onNavigate={nav.navigate} />
              )}

              {!data.audio_url && (
                // B8: từ chưa có audio thì nói rõ thay vì để nút
                // nghe biến mất lặng lẽ. Không làm TTS bù đợt này.
                <p className="text-xs text-gray-400">🔇 Chưa có audio cho từ này</p>
              )}

              {data.definitions.map((def, i) => (
                <div key={i} className="space-y-1">
                  <span className="rounded bg-emerald-500/10 px-1.5 py-0.5 text-[10px] font-medium text-emerald-400">
                    {def.pos}
                  </span>
                  <p className="text-sm text-gray-200">{def.meaning_en}</p>
                  {def.meaning_vi && (
                    <p className="text-sm text-emerald-400/80">🇻🇳 {def.meaning_vi}</p>
                  )}
                  {def.example && (
                    <p className="text-xs italic text-gray-400">"{def.example}"</p>
                  )}
                </div>
              ))}

              {hasVisibleFamily(data.family) && (
                <FamilySection
                  family={data.family}
                  currentWord={data.word}
                  onNavigate={nav.navigate}
                />
              )}

              <FormsChips forms={data.forms} />

              {/* B8: Lưu từ vào sổ — cùng cơ chế/nút như popup bài
                  luyện (WordLookup): ghi qua /api/vocab favorite,
                  trạng thái hiển thị lấy từ response sau khi ghi. */}
              <button
                onClick={handleToggleSaved}
                disabled={saving}
                aria-pressed={saved}
                className={`flex min-h-[44px] w-full items-center justify-center gap-2 rounded-lg border px-4 py-2 text-sm font-medium transition-colors disabled:opacity-60 ${
                  saved
                    ? 'border-emerald-400/40 bg-emerald-500/15 text-emerald-300 hover:bg-emerald-500/25'
                    : 'border-white/10 bg-white/5 text-gray-200 hover:border-white/20 hover:bg-white/10'
                }`}
              >
                <span aria-hidden="true">{saved ? '★' : '☆'}</span>
                <span>{saving ? 'Đang lưu…' : saved ? 'Đã lưu — bấm để bỏ lưu' : 'Lưu từ này'}</span>
              </button>
            </div>
          )}

          {status === 'notfound' && (
            <div className="py-6 text-center">
              <span className="mb-2 block text-2xl">🔍</span>
              <p className="text-sm text-gray-300">Chưa có nghĩa của từ "<strong>{nav.currentWord ?? word}</strong>" trong từ điển</p>
            </div>
          )}

          {status === 'error' && (
            <div className="py-6 text-center">
              <span className="mb-2 block text-2xl">⚠️</span>
              <p className="mb-3 text-sm text-gray-300">{nav.errorMessage ?? 'Lỗi tra từ điển'}</p>
              <button
                onClick={nav.retry}
                className="min-h-[44px] rounded-lg bg-white/5 px-4 py-2.5 text-sm text-gray-200 transition-colors hover:bg-white/10"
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
