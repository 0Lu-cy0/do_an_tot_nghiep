/**
 * ChallengeScreen — bảng thách đấu bất đồng bộ (Đợt 2, Mục 7 của
 * WORDCHAIN-APPLY-DESIGN.md).
 *
 * Màn 'challenge' của WordChainPage khi người đã đăng nhập mở link
 * /word-chain/challenge/:id: thông tin thử thách (người thách,
 * Daily #N, cấp, từ mở đầu) + bảng so sánh các lượt + nút Nhận
 * thách đấu → store.startChallenge(id) phát 'challenge:start'.
 *
 * Quy tắc chống lộ đáp án nằm ở ENDPOINT: chuỗi của một lượt chỉ
 * được kèm (attempt.wordChain) khi lượt đó là của chính người xem
 * hoặc người xem đã chơi thử thách này. Màn này chỉ hiển thị đúng
 * những gì endpoint trả — lượt không có wordChain thì không có nút
 * xem chuỗi, không suy đoán bù.
 */

import { useEffect, useState } from 'react';
import { useWordChainStore } from '../../stores/wordChainStore';
import type { ChallengeAttempt } from '../../services/wordchainDaily';
import {
  IconClock,
  IconFlame,
  IconLifeRing,
  IconLink,
  IconSparkles,
  IconSwords,
  IconTrophy,
} from './icons';

/**
 * Xếp bảng so sánh (Mục 7): chuỗi dài nhất trước; hoà chuỗi thì
 * lượt chơi SỚM hơn đứng trước. Hàm thuần để test độc lập.
 */
export function sortChallengeAttempts(attempts: ChallengeAttempt[]): ChallengeAttempt[] {
  return [...attempts].sort((a, b) => {
    if (b.chainLength !== a.chainLength) return b.chainLength - a.chainLength;
    return new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime();
  });
}

/** Thời lượng ván dạng m:ss (chỉ để hiển thị). */
export function formatDurationMs(ms: number): string {
  const totalSeconds = Math.max(0, Math.round(ms / 1000));
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${minutes}:${String(seconds).padStart(2, '0')}`;
}

export default function ChallengeScreen() {
  const user = useWordChainStore((s) => s.user);
  const challenge = useWordChainStore((s) => s.challenge);
  const challengeError = useWordChainStore((s) => s.challengeError);
  const pendingChallengeId = useWordChainStore((s) => s.pendingChallengeId);
  const loadChallenge = useWordChainStore((s) => s.loadChallenge);
  const startChallenge = useWordChainStore((s) => s.startChallenge);
  const returnToLobby = useWordChainStore((s) => s.returnToLobby);
  const socketError = useWordChainStore((s) => s.socketError);
  const connected = useWordChainStore((s) => s.connected);

  const [expanded, setExpanded] = useState<Set<string>>(new Set());

  // Nạp chi tiết thử thách theo id từ route. Khi quay lại màn này
  // từ màn kết quả, match:end đã nạp lại sẵn — gọi lại ở đây vẫn an
  // toàn (GET thuần đọc) và đảm bảo bảng là số mới nhất.
  useEffect(() => {
    if (pendingChallengeId) void loadChallenge(pendingChallengeId);
  }, [pendingChallengeId, loadChallenge]);

  if (!user) return null;

  const notFoundError =
    socketError?.code === 'CHALLENGE_NOT_FOUND' ? socketError.message : null;
  const loadError = challengeError ?? notFoundError;

  if (!challenge) {
    return (
      <div className="max-w-[var(--wc-container-narrow)] mx-auto p-4 space-y-4">
        <div className="bg-white/[0.03] border border-white/10 rounded-2xl p-6 text-center space-y-3">
          {loadError ? (
            <>
              <h2 className="text-lg font-bold text-white">Không mở được thử thách</h2>
              <p role="alert" className="text-sm text-red-300">{loadError}</p>
            </>
          ) : (
            <>
              <h2 className="text-lg font-bold text-white">Thử thách Nối Từ</h2>
              <p role="status" className="text-sm text-gray-400">Đang tải thử thách…</p>
            </>
          )}
          <button
            type="button"
            onClick={returnToLobby}
            className="px-5 min-h-[44px] rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-sm text-gray-200 transition-colors"
          >
            Về sảnh chờ
          </button>
        </div>
      </div>
    );
  }

  const sortedAttempts = sortChallengeAttempts(challenge.attempts);
  const myAttempts = challenge.attempts.filter((a) => a.profileId === user.id);
  const hasPlayed = challenge.viewerHasPlayed || myAttempts.length > 0;
  const best = challenge.creatorDailyBest;

  const toggleExpanded = (key: string) => {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  return (
    <div className="max-w-[var(--wc-container-wide)] mx-auto p-4 space-y-6">
      {/* Thông tin thử thách */}
      <div className="bg-gradient-to-br from-[rgb(var(--wc-accent-deep-rgb)/0.5)] to-[rgb(var(--wc-accent2-deep-rgb)/0.3)] border border-[rgb(var(--wc-accent-rgb)/0.2)] rounded-2xl p-6 space-y-4">
        <div className="flex flex-wrap items-center gap-3">
          <span className="text-4xl">{challenge.creator.avatar}</span>
          <div className="min-w-0">
            <h2 className="text-lg font-bold text-white">
              {challenge.creator.displayName} thách bạn nối từ!
            </h2>
            <p className="text-sm text-gray-300">
              Daily #{challenge.dayNumber} · Cấp {challenge.level} · Từ mở đầu:{' '}
              <strong className="text-white">{challenge.startWord}</strong>
            </p>
          </div>
        </div>

        {best && (
          <p className="text-sm text-gray-300">
            Kỷ lục Daily của {challenge.creator.displayName}: chuỗi{' '}
            <strong className="text-white">{best.chainLength}</strong> · nối hiếm{' '}
            {best.rareConnections} · phao {best.lifelinesUsed}
            {typeof best.attempts === 'number' && <> · {best.attempts} lượt</>}
          </p>
        )}

        <p role="status" className="text-sm text-gray-400">
          {hasPlayed
            ? `Bạn đã có ${myAttempts.length} lượt trong thử thách này.`
            : 'Bạn chưa chơi thử thách này — cùng từ mở đầu, cùng cấp với người thách, so chuỗi xem ai nối dài hơn.'}
        </p>

        {socketError?.code === 'ALREADY_IN_GAME' && (
          <p role="alert" className="text-sm text-amber-200">
            {socketError.message}
          </p>
        )}

        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => startChallenge(challenge.id)}
            disabled={!connected}
            className="inline-flex items-center gap-2 px-6 min-h-[44px] rounded-xl bg-[rgb(var(--wc-accent-rgb)/0.25)] hover:bg-[rgb(var(--wc-accent-rgb)/0.35)] border border-[rgb(var(--wc-accent-rgb)/0.4)] text-white font-semibold text-sm transition-all disabled:opacity-50 disabled:cursor-not-allowed"
          >
            <IconSwords className="w-4 h-4" />
            {hasPlayed ? 'Chơi lại thử thách' : 'Nhận thách đấu'}
          </button>
          <button
            type="button"
            onClick={returnToLobby}
            className="px-5 min-h-[44px] rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-sm text-gray-200 transition-colors"
          >
            Về sảnh chờ
          </button>
        </div>
      </div>

      {/* Bảng so sánh các lượt */}
      <div className="bg-white/[0.03] border border-white/10 rounded-2xl overflow-hidden">
        <div className="px-4 py-3 border-b border-white/5">
          <h3 className="text-sm font-semibold text-gray-300 flex items-center gap-2">
            <IconTrophy className="w-4 h-4 text-amber-400" /> Bảng thách đấu ({sortedAttempts.length} lượt)
          </h3>
          <p className="text-xs text-gray-500 mt-1">
            Xếp theo chuỗi dài nhất; hoà thì lượt chơi sớm hơn đứng trước. Chuỗi của một lượt chỉ hiện khi bạn được phép xem (lượt của bạn, hoặc sau khi bạn đã chơi thử thách này).
          </p>
        </div>
        {sortedAttempts.length === 0 ? (
          <p className="text-center text-sm text-gray-400 py-6">
            Chưa có lượt nào trong thử thách này — hãy là người đầu tiên!
          </p>
        ) : (
          <div className="divide-y divide-white/5">
            {sortedAttempts.map((attempt, idx) => {
              const isMe = attempt.profileId === user.id;
              const key = `${attempt.profileId}-${attempt.createdAt}-${idx}`;
              const isOpen = expanded.has(key);
              return (
                <div key={key} className={`px-4 py-3 ${isMe ? 'bg-[rgb(var(--wc-accent-rgb)/0.05)]' : ''}`}>
                  <div className="flex flex-wrap items-center gap-3">
                    <span className="w-8 font-bold text-gray-400 text-sm">#{idx + 1}</span>
                    <span className="text-lg">{attempt.avatar}</span>
                    <div className="flex-1 min-w-[120px]">
                      <p className={`text-sm font-medium truncate ${isMe ? 'text-[var(--wc-accent-text-soft)]' : 'text-gray-200'}`}>
                        {attempt.displayName}{isMe ? ' (bạn)' : ''}
                      </p>
                      <p className="text-xs text-gray-500">
                        {new Date(attempt.createdAt).toLocaleString('vi-VN')}
                      </p>
                    </div>
                    <span className="inline-flex items-center gap-1 text-sm font-semibold text-white">
                      <IconLink className="w-3.5 h-3.5 text-[var(--wc-accent-text)]" />
                      {attempt.chainLength}
                    </span>
                    <span className="inline-flex items-center gap-1 text-xs text-amber-300">
                      <IconSparkles className="w-3.5 h-3.5" /> {attempt.rareConnections}
                    </span>
                    <span className="inline-flex items-center gap-1 text-xs text-sky-300">
                      <IconLifeRing className="w-3.5 h-3.5" /> {attempt.lifelinesUsed}
                    </span>
                    <span className="inline-flex items-center gap-1 text-xs text-gray-400">
                      <IconClock className="w-3.5 h-3.5" /> {formatDurationMs(attempt.durationMs)}
                    </span>
                    {attempt.wordChain && attempt.wordChain.length > 0 && (
                      <button
                        type="button"
                        onClick={() => toggleExpanded(key)}
                        aria-expanded={isOpen}
                        className="px-3 min-h-[40px] rounded-lg bg-white/5 hover:bg-white/10 border border-white/10 text-xs text-gray-200 transition-colors"
                      >
                        {isOpen ? 'Ẩn chuỗi' : 'Xem chuỗi'}
                      </button>
                    )}
                  </div>
                  {isOpen && attempt.wordChain && (
                    <p className="mt-2 break-words text-sm leading-6 text-gray-300">
                      {attempt.wordChain.join(' → ')}
                    </p>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>

      <p className="flex items-center gap-1.5 text-xs text-gray-500">
        <IconFlame className="w-3.5 h-3.5 text-orange-400" />
        Mọi lượt trong thử thách đều bắt đầu bằng đúng từ mở đầu và cấp ở trên — khác biệt chỉ ở đường đi của mỗi người.
      </p>
    </div>
  );
}
