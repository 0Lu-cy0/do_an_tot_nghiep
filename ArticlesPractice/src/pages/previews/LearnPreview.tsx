import { useState } from 'react';
import AppHeader from '../../components/AppHeader';
import { useAuthPrompt } from '../../components/authprompt/AuthPrompt';
import { primaryButtonClassName } from '../../components/ui/Button';

/**
 * LearnPreview — bản xem trước trang Học từ cho khách (đợt TRẢI
 * NGHIỆM KHÁCH, 2026-10-26 — checkpoint quyết định 5).
 *
 * Dữ liệu mẫu TĨNH, ghi rõ là mẫu: một thẻ từ lật được bằng click
 * (mặt trước từ + phiên âm, mặt sau nghĩa + ví dụ) và vài chip
 * thống kê mẫu. Hành động học thật → mở hộp thoại 'learn'.
 */

const SAMPLE_CARDS = [
  {
    word: 'resilient',
    phonetic: '/rɪˈzɪliənt/',
    cefr: 'B2',
    meaning: 'kiên cường, mau hồi phục',
    example: 'Children are often more resilient than adults.',
  },
  {
    word: 'journey',
    phonetic: '/ˈdʒɜːni/',
    cefr: 'A2',
    meaning: 'hành trình, chuyến đi',
    example: 'The journey took three hours by train.',
  },
];

const SAMPLE_STATS = [
  { label: 'Đến hạn ôn hôm nay', value: '12 từ' },
  { label: 'Đang học', value: '40 từ' },
  { label: 'Đã thuộc', value: '128 từ' },
];

export default function LearnPreview() {
  const { openAuthPrompt } = useAuthPrompt();
  const [cardIndex, setCardIndex] = useState(0);
  const [flipped, setFlipped] = useState(false);
  const card = SAMPLE_CARDS[cardIndex];

  const handleFlip = () => setFlipped((v) => !v);
  const handleNext = () => {
    setCardIndex((i) => (i + 1) % SAMPLE_CARDS.length);
    setFlipped(false);
  };

  return (
    <div className="min-h-screen bg-[var(--bg)] text-white">
      <AppHeader title="Học từ" showBackButton />
      <main className="relative z-10 mx-auto max-w-[var(--container-content)] px-4 py-8 sm:px-6">
        <div className="mb-6 flex flex-wrap items-center gap-3">
          {/* ĐỢT 2 — RÀ SOÁT UI/UX (P3): tiêu đề trang xem trước dùng font-display như trang thật, thay Inter thuần */}
          <h1 className="font-display text-2xl font-bold">Học từ theo phiên</h1>
          <span className="rounded-full border border-amber-400/30 bg-amber-500/10 px-3 py-1 text-xs font-semibold text-amber-200">
            Bản xem trước · Dữ liệu mẫu
          </span>
        </div>
        <p className="mb-6 max-w-2xl text-sm leading-6 text-white/55">
          Ôn từ bằng thẻ lật và lịch ôn thông minh (FSRS): mỗi ngày một liều vừa sức,
          từ khó quay lại sớm, từ đã thuộc giãn dần. Dưới đây là thẻ mẫu — bấm vào thẻ để lật.
        </p>

        <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_300px] lg:items-start">
          <div>
            <button
              type="button"
              data-testid="learn-preview-flashcard"
              onClick={handleFlip}
              aria-label={
                flipped
                  ? `Nghĩa của từ ${card.word}: ${card.meaning}. Bấm để quay lại mặt trước.`
                  : `Thẻ từ ${card.word}. Bấm để lật xem nghĩa.`
              }
              className="block w-full rounded-2xl border border-white/10 bg-[var(--surface-raised)] p-8 text-left transition-colors hover:border-[color-mix(in_srgb,var(--accent)_40%,transparent)] focus:outline-hidden focus-visible:ring-2 focus-visible:ring-[var(--ring)]"
            >
              {!flipped ? (
                <span className="block">
                  <span className="flex flex-wrap items-center gap-3">
                    <span className="font-mono text-3xl font-bold text-white">{card.word}</span>
                    <span className="rounded-md bg-white/10 px-2 py-1 text-xs font-bold text-white/80">
                      {card.cefr}
                    </span>
                  </span>
                  <span className="mt-3 block font-mono text-sm text-emerald-300/80">{card.phonetic}</span>
                  <span className="mt-6 block text-xs text-white/40">Bấm để lật thẻ xem nghĩa</span>
                </span>
              ) : (
                <span className="block">
                  <span className="block text-lg font-semibold text-emerald-300">{card.meaning}</span>
                  <span className="mt-3 block text-sm italic leading-6 text-white/60">
                    “{card.example}”
                  </span>
                  <span className="mt-6 block text-xs text-white/40">Bấm để quay lại mặt trước</span>
                </span>
              )}
            </button>

            <div className="mt-4 flex flex-wrap gap-3">
              <button
                type="button"
                onClick={handleNext}
                className="inline-flex min-h-[44px] items-center justify-center rounded-xl border border-white/15 bg-white/[0.03] px-5 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-white/[0.08] focus:outline-hidden focus-visible:ring-2 focus-visible:ring-[var(--ring)]"
              >
                Thẻ mẫu tiếp theo
              </button>
              <button
                type="button"
                onClick={() => openAuthPrompt('learn')}
                className={`inline-flex min-h-[44px] items-center justify-center rounded-xl px-5 py-2.5 text-sm font-semibold focus:outline-hidden focus-visible:ring-2 focus-visible:ring-[var(--ring)] ${primaryButtonClassName}`}
              >
                Bắt đầu học
              </button>
            </div>
          </div>

          <aside aria-label="Thống kê học từ mẫu" className="rounded-2xl border border-white/10 bg-white/[0.03] p-5">
            <h2 className="text-xs font-bold uppercase tracking-wider text-[var(--accent)]">
              Tiến độ mẫu
            </h2>
            <ul className="mt-3 space-y-2">
              {SAMPLE_STATS.map((s) => (
                <li
                  key={s.label}
                  className="flex items-center justify-between rounded-lg bg-white/5 px-3 py-2 text-sm"
                >
                  <span className="text-white/60">{s.label}</span>
                  <span className="font-semibold text-white">{s.value}</span>
                </li>
              ))}
            </ul>
            <p className="mt-3 text-xs leading-5 text-white/40">
              Số liệu trên là dữ liệu mẫu để xem trước. Số thật của bạn được tính từ các
              phiên học của chính bạn.
            </p>
          </aside>
        </div>
      </main>
    </div>
  );
}
