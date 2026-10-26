import { useRef, useState } from 'react';
import type { SelfRating, VocabSessionItem } from '../../services/vocab';
import { tuneWordAudio } from '../../utils/wordAudio';

/**
 * Dạng bài TỰ KIỂM TRA (identify) — không dùng engine gõ (thiết kế
 * 4.3): hiện từ + phiên âm, người học tự phán đoán bằng ba nút thật
 * ≥ 44px (không phụ thuộc hover):
 * - "Không biết" / "Biết nghĩa": mới là phán đoán — bấm xong thẻ LẬT
 *   sang mặt nghĩa để đối chiếu, người học xác nhận lại một lần nữa
 *   (tránh bấm nhầm làm sai lệch hạng ôn).
 * - "Đã thuộc": nộp ngay selfRating 'mastered', thẻ rời phiên nhưng
 *   không bị xoá (quy tắc 2.5).
 * Hợp đồng đã khoá: component chỉ nộp selfRating; store luôn gửi
 * wrongTimes = 0 cho stage này, server tự cộng 1 sai khi 'dontknow'.
 */

interface StudyIdentifyStageProps {
  item: VocabSessionItem;
  submitting: boolean;
  onSubmit: (rating: SelfRating) => void;
}

type Phase = 'ask' | 'reveal-know' | 'reveal-dontknow';

export default function StudyIdentifyStage({
  item,
  submitting,
  onSubmit,
}: StudyIdentifyStageProps) {
  const [phase, setPhase] = useState<Phase>('ask');
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const card = item.card;

  const playAudio = () => {
    if (!card?.audioUrl) return;
    if (!audioRef.current || audioRef.current.src !== card.audioUrl) {
      audioRef.current = new Audio(card.audioUrl);
    }
    tuneWordAudio(audioRef.current);
    audioRef.current.currentTime = 0;
    void audioRef.current.play().catch(() => {});
  };

  return (
    <div>
      <div className="text-center">
        <div className="font-mono text-3xl font-bold text-white">{item.word}</div>
        {card?.phonetic && (
          <div className="mt-1 font-mono text-base text-emerald-400/90">{card.phonetic}</div>
        )}
        {card?.audioUrl && (
          <button
            type="button"
            onClick={(e) => {
              playAudio();
              e.currentTarget.blur();
            }}
            aria-label={`Phát âm từ ${item.word}`}
            className="mt-2 inline-flex min-h-[44px] items-center gap-1.5 rounded-full border border-white/10 bg-white/5 px-4 py-2 text-sm text-white/75 transition-colors hover:bg-white/10"
          >
            <span aria-hidden="true">🔊</span> Nghe phát âm
          </button>
        )}
        {item.sentence && (
          <p className="mx-auto mt-3 max-w-md text-sm italic text-white/50">
            Câu bạn đã gặp: “{item.sentence}”
          </p>
        )}
      </div>

      {phase === 'ask' && (
        <div className="mt-7">
          <p className="text-center text-sm text-white/60">
            Bạn có nhớ nghĩa của từ này không?
          </p>
          <div className="mt-3 flex flex-col gap-3 sm:flex-row">
            <button
              type="button"
              disabled={submitting}
              onClick={() => setPhase('reveal-dontknow')}
              className="min-h-[44px] flex-1 rounded-xl border border-red-400/30 bg-red-500/10 px-5 py-3 text-sm font-semibold text-red-200 transition-colors hover:bg-red-500/20 disabled:opacity-50"
            >
              Không biết
            </button>
            <button
              type="button"
              disabled={submitting}
              onClick={() => setPhase('reveal-know')}
              className="min-h-[44px] flex-1 rounded-xl border border-emerald-400/40 bg-emerald-500/15 px-5 py-3 text-sm font-semibold text-emerald-200 transition-colors hover:bg-emerald-500/25 disabled:opacity-50"
            >
              Biết nghĩa
            </button>
          </div>
          <button
            type="button"
            disabled={submitting}
            onClick={() => onSubmit('mastered')}
            className="mt-3 min-h-[44px] w-full rounded-xl border border-white/10 bg-white/5 px-5 py-3 text-sm font-medium text-white/70 transition-colors hover:bg-white/10 disabled:opacity-50"
          >
            Đã thuộc từ này — không cần ôn nữa
          </button>
        </div>
      )}

      {phase !== 'ask' && (
        <div className="mt-7" aria-live="polite">
          {/* Mặt nghĩa để đối chiếu sau khi đã phán đoán */}
          <div className="space-y-2 rounded-xl bg-white/[0.03] px-5 py-4 text-left">
            {card?.definitions.slice(0, 3).map((def, i) => (
              <div key={i} className="border-l-2 border-white/10 pl-3">
                {def.pos && (
                  <span className="text-xs font-semibold uppercase tracking-wider text-violet-400">
                    {def.pos}{' '}
                  </span>
                )}
                {def.meaning_vi && <span className="text-sm text-emerald-300/90">{def.meaning_vi}</span>}
                {def.meaning_en && (
                  <p className="text-sm text-white/70">{def.meaning_en}</p>
                )}
                {def.example && (
                  <p className="mt-0.5 text-xs italic text-white/50">“{def.example}”</p>
                )}
              </div>
            ))}
            {!card?.definitions.length && (
              <p className="text-sm text-white/60">Từ này chưa có nghĩa trong từ điển.</p>
            )}
          </div>

          {phase === 'reveal-know' && (
            <div className="mt-4 flex flex-col gap-3 sm:flex-row">
              <button
                type="button"
                disabled={submitting}
                onClick={() => onSubmit('know')}
                className="min-h-[44px] flex-1 rounded-xl bg-gradient-to-r from-emerald-600 to-teal-600 px-5 py-3 text-sm font-semibold text-white transition-all hover:from-emerald-500 hover:to-teal-500 disabled:opacity-50"
              >
                Đúng nghĩa tôi nhớ
              </button>
              <button
                type="button"
                disabled={submitting}
                onClick={() => onSubmit('dontknow')}
                className="min-h-[44px] flex-1 rounded-xl border border-white/10 bg-white/5 px-5 py-3 text-sm font-medium text-white/75 transition-colors hover:bg-white/10 disabled:opacity-50"
              >
                Thật ra tôi chưa chắc
              </button>
            </div>
          )}

          {phase === 'reveal-dontknow' && (
            <button
              type="button"
              disabled={submitting}
              onClick={() => onSubmit('dontknow')}
              className="mt-4 min-h-[44px] w-full rounded-xl bg-gradient-to-r from-violet-600 to-indigo-600 px-5 py-3 text-sm font-semibold text-white transition-all hover:from-violet-500 hover:to-indigo-500 disabled:opacity-50"
            >
              Đã xem nghĩa — ôn lại từ này sớm
            </button>
          )}
        </div>
      )}
    </div>
  );
}
