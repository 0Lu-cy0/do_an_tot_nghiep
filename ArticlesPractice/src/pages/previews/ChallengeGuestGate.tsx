import { useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import AppHeader from '../../components/AppHeader';
import { primaryButtonClassName } from '../../components/ui/Button';
import { useAuthPrompt } from '../../components/authprompt/AuthPrompt';
import {
  getChallengePublic,
  type ChallengePublic,
} from '../../services/wordchainDaily';

/**
 * ChallengeGuestGate — bản xem trước cho KHÁCH mở link thử thách
 * (Đợt 2, Mục 7 của WORDCHAIN-APPLY-DESIGN.md).
 *
 * Khách không chơi được thử thách (danh tính thử thách gắn hồ sơ
 * game): trang này chỉ nạp bản CÔNG KHAI tối thiểu của thử thách
 * (GET /challenges/:id/public — người thách, Daily #N, cấp; không
 * lượt chơi, không chuỗi) rồi mời đăng nhập/đăng ký qua AuthPrompt
 * dùng chung. Đăng nhập xong, AuthPrompt quay lại đúng link này
 * nhờ state.from nên người dùng vào thẳng màn thử thách thật.
 */
export default function ChallengeGuestGate() {
  const { id } = useParams<{ id: string }>();
  const { openAuthPrompt } = useAuthPrompt();
  const [challenge, setChallenge] = useState<ChallengePublic | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setChallenge(null);
    setFailed(false);
    if (!id) {
      setFailed(true);
      return;
    }
    getChallengePublic(id)
      .then((data) => {
        if (!cancelled) setChallenge(data);
      })
      .catch(() => {
        if (!cancelled) setFailed(true);
      });
    return () => {
      cancelled = true;
    };
  }, [id]);

  return (
    <div className="min-h-screen bg-[var(--bg)] text-white">
      <AppHeader title="Nối Từ" showBackButton />
      <main className="relative z-10 mx-auto max-w-[var(--container-content)] px-4 py-8 sm:px-6">
        <div className="mb-6 flex flex-wrap items-center gap-3">
          {/* ĐỢT 2 — RÀ SOÁT UI/UX (P3): tiêu đề trang dùng font-display (Space Grotesk) theo vai trò Specs giao, thay Inter thuần */}
          <h1 className="font-display text-2xl font-bold">Thử thách Nối Từ</h1>
          <span className="rounded-full border border-amber-400/30 bg-amber-500/10 px-3 py-1 text-xs font-semibold text-amber-200">
            Bản xem trước · Cần tài khoản
          </span>
        </div>

        {failed ? (
          <div className="rounded-2xl border border-white/10 bg-[var(--surface-raised)] p-6">
            <p role="alert" className="text-sm leading-6 text-red-300">
              Không tìm thấy thử thách này — link có thể đã sai hoặc thử thách không còn tồn tại.
            </p>
          </div>
        ) : !challenge ? (
          <div className="rounded-2xl border border-white/10 bg-[var(--surface-raised)] p-6">
            <p role="status" className="text-sm text-white/55">Đang tải lời mời thách đấu…</p>
          </div>
        ) : (
          <article className="rounded-2xl border border-white/10 bg-[var(--surface-raised)] p-6">
            <div className="flex flex-wrap items-center gap-3">
              <span className="text-4xl" aria-hidden="true">{challenge.creator.avatar}</span>
              <div>
                <h2 className="text-lg font-semibold text-white">
                  {challenge.creator.displayName} thách bạn chơi Daily #{challenge.dayNumber} cấp {challenge.level}
                </h2>
                <p className="mt-1 text-sm leading-6 text-white/55">
                  Cùng một từ mở đầu, cùng một cấp — đăng nhập để nhận thách đấu và so chuỗi của bạn với mọi người trong thử thách.
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => openAuthPrompt('wordchain')}
              className={`mt-5 inline-flex min-h-[44px] items-center justify-center rounded-xl px-5 py-2.5 text-sm font-semibold focus:outline-hidden focus-visible:ring-2 focus-visible:ring-[var(--ring)] ${primaryButtonClassName}`}
            >
              Nhận thách đấu
            </button>
          </article>
        )}
      </main>
    </div>
  );
}
