import { useCallback, useEffect, useRef } from 'react';
import { useVocabTypingEngine } from '../../hooks/useVocabTypingEngine';
import { useKeyboardSound } from '../../hooks/useKeyboardSound';
import { DEFAULT_TYPING_DISPLAY, useSettings } from '../../hooks/useSettings';
import { effectivePendingOpacity } from '../../lib/typingDisplayColors';
import { tuneWordAudio } from '../../utils/wordAudio';
import TypingWord from '../TypingWord';
import type { VocabSessionItem } from '../../services/vocab';

/**
 * Một dạng bài GÕ của phiên học (follow / listen / spell) — từ đợt
 * GÕ NGHIÊM KHẮC (2026-11-21) dùng engine riêng của Học từ
 * (useVocabTypingEngine): ký tự sai KHÔNG vào input, khoá nhập
 * 500 ms, từ chỉ hoàn thành khi gõ khớp toàn bộ. Engine khoan dung
 * của trang Practice (useTypingEngine) không còn được mượn ở đây
 * và không bị sửa — Practice giữ hành vi riêng của nó. Số lần sai
 * của stage = số lần callback onWrongKey bắn ra, do store đếm.
 *
 * - follow: hiện từ mẫu + phiên âm + nghĩa; tự phát audio một lần.
 * - listen: ẩn mặt chữ (chế độ dictation của TypingWord), phát audio,
 *   nút nghe lại không giới hạn.
 * - spell: chỉ hiện nghĩa Việt + câu ví dụ đã che từ đích; gõ lại từ.
 *
 * Âm thanh nối ĐÚNG khuôn PracticePage (cùng hook useKeyboardSound,
 * cùng settings): onCorrectKey → tiếng click theo skin, onWrongKey
 * → beep lỗi (vẫn gọi tiếp prop onWrongKey để store đếm số lần sai
 * như cũ) + PHÁT LẠI phát âm của từ (bỏ qua nếu audio đang phát,
 * chống dội), engine onComplete → chime hoàn thành. Trước đây stage
 * này không nối hook nên gõ ở Học từ im lặng hoàn toàn dù Cài đặt
 * đang bật tiếng phím (user báo 2026-10-28).
 *
 * Component được parent remount bằng key (item + stage + vòng làm
 * lại) nên mỗi stage là một engine mới tinh. Hook mới không lưu
 * tiến độ localStorage như engine cũ — vị trí phiên do server giữ,
 * không còn kho tiến độ vocab riêng nào để va chạm.
 */

export type TypingStageKind = 'follow' | 'listen' | 'spell';

interface StudyTypingStageProps {
  item: VocabSessionItem;
  stage: TypingStageKind;
  onWrongKey: () => void;
  onDone: () => void;
}

function firstMeaningVi(item: VocabSessionItem): string | null {
  return item.card?.definitions.find((d) => d.meaning_vi)?.meaning_vi ?? null;
}

function firstExample(item: VocabSessionItem): string | null {
  return item.card?.definitions.find((d) => d.example)?.example ?? null;
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** Che từ đích (và các dạng biến hình) trong câu ví dụ cho stage spell. */
export function maskTargetWord(sentence: string, item: VocabSessionItem): string {
  const targets = [item.word, ...(item.card?.forms ?? [])]
    .filter(Boolean)
    .sort((a, b) => b.length - a.length);
  let out = sentence;
  for (const t of targets) {
    out = out.replace(new RegExp(`\\b${escapeRegExp(t)}\\b`, 'gi'), '＿＿＿＿');
  }
  return out;
}

export default function StudyTypingStage({
  item,
  stage,
  onWrongKey,
  onDone,
}: StudyTypingStageProps) {
  const doneRef = useRef(false);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const audioUrl = item.card?.audioUrl ?? null;
  // Tiếng phím/beep/chime: các hàm phát đã ổn định (useCallback trong
  // hook) và tự đọc settings tươi từ store khi phát — tắt tiếng phím
  // ở Cài đặt thì ở đây cũng im, đổi skin thì đổi cùng PracticePage.
  const { playKeySound, playBeep, playCompleteChime } = useKeyboardSound();
  // Độ rõ ký tự chưa gõ: stage này dùng bộ hiển thị mặc định
  // (không có prop display như trang Practice) nhưng vẫn phải
  // bù theo theme như bên Practice — ở neo sân khấu là giấy
  // sáng, opacity gốc làm chữ chờ chìm hơn classic (xem
  // effectivePendingOpacity).
  const { settings } = useSettings();
  const pendingOpacity = effectivePendingOpacity(DEFAULT_TYPING_DISPLAY, settings.theme);

  const playAudio = useCallback(() => {
    if (!audioUrl) return;
    if (!audioRef.current || audioRef.current.src !== audioUrl) {
      audioRef.current = new Audio(audioUrl);
    }
    tuneWordAudio(audioRef.current, item.card?.audioGain);
    audioRef.current.currentTime = 0;
    void audioRef.current.play().catch(() => {
      // Trình duyệt chặn tự phát: người học bấm nút nghe là phát được.
    });
  }, [audioUrl]);

  // Gõ sai: phát lại phát âm của từ để người học nghe lại mà sửa —
  // NHƯNG bỏ qua nếu audio đang phát dở (phát lại phát âm liên tiếp
  // theo từng phím sai sẽ dội chồng lên nhau nghe rất rối).
  const replayPronunciation = useCallback(() => {
    const el = audioRef.current;
    if (el && !el.paused && !el.ended) return;
    playAudio();
  }, [playAudio]);

  const handleDone = useCallback(() => {
    if (doneRef.current) return;
    doneRef.current = true;
    // Chime ở onComplete của engine — tương ứng chime hoàn thành bài
    // ở PracticePage (PracticePage phát trong onComplete của nó).
    playCompleteChime();
    onDone();
  }, [onDone, playCompleteChime]);

  // Sai một phím: beep lỗi NHƯ PracticePage + phát lại phát âm +
  // vẫn báo parent đếm lỗi.
  const handleWrongKey = useCallback(() => {
    playBeep();
    replayPronunciation();
    onWrongKey();
  }, [playBeep, replayPronunciation, onWrongKey]);

  const engine = useVocabTypingEngine({
    target: item.word,
    onComplete: handleDone,
    onCorrectKey: playKeySound,
    onWrongKey: handleWrongKey,
    // KEY-SOUND-GAPS: Backspace + Space no-op cũng có tiếng click
    // phím như khuôn cũ của stage này.
    onNeutralKey: playKeySound,
  });

  // follow + listen: tự phát audio một lần khi stage bắt đầu.
  useEffect(() => {
    if (stage === 'follow' || stage === 'listen') playAudio();
    return () => {
      audioRef.current?.pause();
    };
    // Chỉ chạy khi stage/item đổi (component remount theo key) — playAudio
    // đổi theo audioUrl vốn gắn với item.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [item.id, stage]);

  const isDictation = stage !== 'follow';
  const meaningVi = firstMeaningVi(item);
  const example = firstExample(item);
  const active = !engine.isComplete;

  return (
    <div className="study-typing-stage">
      {/* Vùng nhắc đề theo stage */}
      {stage === 'follow' && (
        <div className="text-center">
          <div className="font-mono text-lg text-emerald-400/90">{item.card?.phonetic ?? ''}</div>
          {meaningVi && <p className="mt-1 text-base text-white/80">{meaningVi}</p>}
          {example && <p className="mt-1 text-sm italic text-white/50">“{example}”</p>}
        </div>
      )}

      {stage === 'listen' && (
        <div className="text-center">
          <p className="text-sm text-white/60">Nghe từ rồi gõ lại những gì bạn nghe được.</p>
          <button
            type="button"
            onClick={(e) => {
              playAudio();
              e.currentTarget.blur();
            }}
            disabled={!audioUrl}
            aria-label="Nghe lại từ"
            className="mt-3 inline-flex min-h-[44px] items-center gap-2 rounded-full border border-emerald-400/40 bg-emerald-500/15 px-5 py-2.5 text-sm font-semibold text-emerald-200 transition-colors hover:bg-emerald-500/25 disabled:opacity-40"
          >
            <span aria-hidden="true">🔊</span> Nghe lại
          </button>
        </div>
      )}

      {stage === 'spell' && (
        <div className="text-center">
          <p className="text-lg font-medium text-white/90">
            {meaningVi ?? item.card?.definitions[0]?.meaning_en ?? ''}
          </p>
          {example && (
            <p className="mt-1 text-sm italic text-white/50">“{maskTargetWord(example, item)}”</p>
          )}
          <p className="mt-2 text-sm text-white/60">Nhìn nghĩa và gõ lại từ tiếng Anh.</p>
        </div>
      )}

      {/* Dòng gõ — dùng lại TypingWord của trang Practice */}
      <div
        className="mt-6 text-center"
        style={{ fontFamily: "'Georgia', 'Times New Roman', serif" }}
        // HIDDEN-WORD-LEAK: stage ẩn mặt chữ (listen/spell) thì aria-label
        // KHÔNG được chứa đáp án — trình đọc màn hình sẽ đọc to nguyên từ.
        aria-label={isDictation ? 'Gõ từ tiếng Anh' : `Gõ từ ${item.word}`}
      >
        <div className="leading-[2.2] tracking-wide text-white/90" style={{ fontSize: '2rem' }}>
          <span className="relative inline-block">
            <TypingWord
              word={engine.word}
              isActive={active}
              isDictation={isDictation}
              pendingOpacity={pendingOpacity}
              wrongFlash={engine.wrongFlash}
            />
            {active && (
              <span className="absolute -bottom-0.5 left-0 h-[2px] w-full rounded-full bg-emerald-500/40" />
            )}
          </span>
        </div>
      </div>

      {stage === 'follow' && (
        <p className="mt-4 text-center text-sm text-white/45">
          Gõ theo từ mẫu để làm quen mặt chữ.
          {audioUrl && (
            <>
              {' '}
              <button
                type="button"
                onClick={(e) => {
                  playAudio();
                  e.currentTarget.blur();
                }}
                aria-label={`Phát âm từ ${item.word}`}
                className="inline-flex min-h-[44px] items-center gap-1 rounded-full border border-white/10 bg-white/5 px-3 py-1.5 text-xs font-medium text-white/75 transition-colors hover:bg-white/10"
              >
                <span aria-hidden="true">🔊</span> Nghe phát âm
              </button>
            </>
          )}
        </p>
      )}
    </div>
  );
}
