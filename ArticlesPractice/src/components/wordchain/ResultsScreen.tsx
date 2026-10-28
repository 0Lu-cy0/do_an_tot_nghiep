/**
 * ResultsScreen — match results display
 * Shows RP changes, placements, word chain recap
 * Spec: FR-17, Section 8.1, screen 5
 */

import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  buildWordchainReviewWords,
  useWordChainStore,
} from '../../stores/wordChainStore';
import { createSession, VocabApiError } from '../../services/vocab';
import WordChainDisplay from './WordChainDisplay';
import { IconBookOpen, IconBot, IconLifeRing, IconMedal, IconSparkles, IconTrophy } from './icons';

export default function ResultsScreen() {
  const navigate = useNavigate();
  const user = useWordChainStore((s) => s.user);
  const results = useWordChainStore((s) => s.results);
  const resultWordChain = useWordChainStore((s) => s.resultWordChain);
  const gameMode = useWordChainStore((s) => s.gameMode);
  const returnToLobby = useWordChainStore((s) => s.returnToLobby);
  // Pha 1: tổng kết học của ván có cấp (null/rỗng ở ván luật cũ).
  const levelCap = useWordChainStore((s) => s.levelCap);
  const chainMeta = useWordChainStore((s) => s.chainMeta);
  const playedWords = useWordChainStore((s) => s.playedWords);
  const gradedStats = useWordChainStore((s) => s.gradedStats);
  // Mục 3 (cầu nối FSRS): từ bị chặn của chính người chơi trong ván.
  const myBlockedWords = useWordChainStore((s) => s.myBlockedWords);

  // Tập ôn FSRS: từ bị chặn trước (NOT_LEMMA → lemma), rồi từ mới
  // gặp trong ván; khử trùng, trần 10 (buildWordchainReviewWords).
  const reviewWords = buildWordchainReviewWords(myBlockedWords, playedWords);
  const [reviewBusy, setReviewBusy] = useState(false);
  const [reviewError, setReviewError] = useState<string | null>(null);
  // Chặn mềm một-phiên-mở: server trả phiên mở khác (không phải
  // phiên wordchain_review vừa xin) → giữ người chơi ở màn này kèm
  // ghi chú + nút mở phiên đang dở, không điều hướng câm.
  const [blockedBySessionId, setBlockedBySessionId] = useState<string | null>(null);

  const handleReview = async () => {
    if (reviewWords.length === 0 || reviewBusy) return;
    setReviewBusy(true);
    setReviewError(null);
    setBlockedBySessionId(null);
    try {
      const payload = await createSession({ wordchainReview: { words: reviewWords } });
      if (payload.session.sourceConfig?.kind === 'wordchain_review') {
        navigate(`/learn/session/${payload.session.id}`);
      } else {
        setBlockedBySessionId(payload.session.id);
      }
    } catch (err) {
      setReviewError(
        err instanceof VocabApiError ? err.message : 'Không tạo được phiên ôn. Hãy thử lại.'
      );
    } finally {
      setReviewBusy(false);
    }
  };
  // P0-4: payload match:end chỉ có userId — tên/avatar đối thủ lấy từ danh
  // sách players của trận vừa kết thúc (store chưa dọn khi chuyển results).
  const players = useWordChainStore((s) => s.players);

  const myResult = results.find((r) => r.userId === user?.id);
  const isRanked = gameMode === 'solo_rank';

  // Hai loại "0 RP" phải hiển thị khác nhau (rpDeltaNominal = delta
  // danh nghĩa theo bảng, server gửi kèm ở match:end):
  // - nominal < 0 nhưng delta THỰC = 0 → điểm trừ bị sàn 0 chặn:
  //   cần dòng giải thích, nếu không người chơi tưởng ván không tính
  //   điểm ("chơi xong không được điểm").
  // - nominal = 0 (hạng 4 ở ván chỉ có bot — 0 THEO BẢNG) → không
  //   kèm giải thích sàn, tránh nói sai lý do.
  // Delta âm thật: hàng RP bên dưới đã hiện nguyên số trừ, không cần
  // thêm câu chữ.
  const rpFlooredToZero =
    !!myResult &&
    myResult.rpDelta === 0 &&
    myResult.rpDeltaNominal != null &&
    myResult.rpDeltaNominal < 0;

  // Pha 3: RP THƯỞNG NỐI CHỮ HIẾM (user chốt: +2 RP/lần, trần +6,
  // chỉ ván ranked ≥2 người thật) — server đã cộng thưởng vào
  // rpDelta/rpAfter và gửi kèm rareConnections (số lần của CHÍNH
  // mình) + rareConnectionRpBonus (thưởng sau trần) để tách bạch ở
  // đây. Có nối hiếm nhưng thưởng = 0 ở ván ranked ⇔ ván chỉ có 1
  // người thật (điều kiện duy nhất khiến ván ranked không thưởng) —
  // ghi chú trung thực là lúc đó nối hiếm chỉ tính huy hiệu.
  const rareBonus = myResult?.rareConnectionRpBonus ?? 0;
  const rareCount = myResult?.rareConnections ?? 0;
  const rareBadgeOnly = isRanked && rareCount > 0 && rareBonus === 0 && myResult?.rareConnectionRpBonus != null;

  const playerById = new Map(players.map((p) => [p.id, p]));
  const shortenId = (id: string) => (id.length > 10 ? `${id.slice(0, 8)}…` : id);

  const sortedResults = [...results].sort((a, b) => a.placement - b.placement);

  // B-04 (Đợt B): tên hiển thị của một kết quả — dùng CHUNG cho banner
  // người thắng và bảng hạng bên dưới (ưu tiên displayName + avatar
  // thật từ players của trận; fallback ID rút gọn như P0-4).
  const displayNameFor = (r: (typeof results)[number]) => {
    const isMe = r.userId === user?.id;
    const player = playerById.get(r.userId);
    return isMe
      ? `${user?.displayName} (bạn)`
      : player?.displayName ?? shortenId(r.userId);
  };

  // B-04: người thắng = mọi kết quả có placement 1 (server chốt hạng;
  // nếu nhiều người cùng placement 1 thì đó là hòa ở vị trí đầu và
  // banner phải nói đúng như vậy, không tự chọn một người).
  const winners = sortedResults.filter((r) => r.placement === 1);
  const winnerNames = winners.map(displayNameFor);
  const winnerBannerText =
    winners.length === 0
      ? null
      : winners.length === 1
        ? `Người thắng: ${winnerNames[0]}`
        : `Hòa ở vị trí đầu: ${winnerNames.slice(0, -1).join(', ')} và ${winnerNames[winnerNames.length - 1]}`;

  return (
    <div className="max-w-[var(--wc-container-wide)] mx-auto p-4 space-y-6">
      {/* Header — P2-3: huy chương/cúp SVG thay emoji ăn mừng */}
      <div className="text-center space-y-3">
        <div className="flex justify-center text-amber-400">
          {myResult?.placement === 1 ? (
            <IconTrophy className="w-12 h-12" />
          ) : (
            <IconMedal className="w-12 h-12" />
          )}
        </div>
        <h2 className="text-2xl font-bold text-white">
          {myResult?.placement === 1 ? 'Chiến thắng!' : `Hạng ${myResult?.placement || '?'}`}
        </h2>
        {isRanked && myResult && (
          <div className="flex items-center justify-center gap-4">
            <span className="text-gray-400 text-sm">
              RP: {myResult.rpBefore ?? '?'}
            </span>
            <span className={`font-bold text-lg ${
              (myResult.rpDelta ?? 0) > 0 ? 'text-[var(--wc-accent-text)]' : (myResult.rpDelta ?? 0) < 0 ? 'text-red-400' : 'text-gray-400'
            }`}>
              {(myResult.rpDelta ?? 0) > 0 ? '+' : ''}{myResult.rpDelta ?? 0}
            </span>
            <span className="text-white font-semibold text-sm">
              → {myResult.rpAfter ?? '?'} RP
            </span>
          </div>
        )}
        {isRanked && myResult && rpFlooredToZero && (
          <p className="text-xs text-gray-400">
            Hạng {myResult.placement} · +0 RP — điểm trừ ({myResult.rpDeltaNominal} RP) được chặn ở mức sàn 0, RP không thể xuống dưới 0
          </p>
        )}
        {isRanked && myResult && rareBonus > 0 && (
          <p className="inline-flex items-center gap-1 text-xs font-medium text-amber-300">
            <IconSparkles className="w-3.5 h-3.5" />
            +{rareBonus} RP thưởng nối chữ hiếm ({rareCount} lần)
          </p>
        )}
        {rareBadgeOnly && (
          <p className="text-xs text-gray-400">
            Bạn nối chữ hiếm {rareCount} lần — ván này chỉ có 1 người thật nên nối chữ hiếm chỉ tính huy hiệu, không cộng RP thưởng
          </p>
        )}
      </div>

      {/* B-04: banner nêu TÊN NGƯỜI THẮNG của ván — trước đây màn
          kết thúc chỉ có hạng của chính mình và huy chương ở bảng,
          người xem bị loại/khán giả không biết ai thắng ván. */}
      {winnerBannerText && (
        <div
          role="status"
          className="flex items-center justify-center gap-2 rounded-2xl border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-center"
        >
          <IconTrophy className="w-5 h-5 shrink-0 text-amber-400" />
          <p className="text-base font-semibold text-amber-200">{winnerBannerText}</p>
        </div>
      )}

      {/* Placement Table */}
      <div className="bg-white/[0.03] border border-white/10 rounded-2xl overflow-hidden">
        <div className="px-4 py-2 border-b border-white/5">
          <h3 className="text-sm font-semibold text-gray-400">Bảng xếp hạng ván</h3>
        </div>
        <div className="divide-y divide-white/5">
          {sortedResults.map((r) => {
            const isMe = r.userId === user?.id;
            const player = playerById.get(r.userId);
            // P0-4: ưu tiên displayName + avatar thật; chỉ khi thật sự không
            // có dữ liệu người chơi mới fallback về ID rút gọn.
            const displayName = displayNameFor(r);
            const avatar = player?.avatar ?? (isMe ? user?.avatar : undefined);
            return (
              <div
                key={r.userId}
                className={`flex items-center gap-3 px-4 py-3 ${isMe ? 'bg-[rgb(var(--wc-accent-rgb)/0.05)]' : ''}`}
              >
                {/* B-04: MỌI hàng đều có SỐ HẠNG tường minh — trước
                    đây 3 hàng đầu chỉ có huy chương không số, người
                    đọc phải tự suy 1/2/3 theo màu huy chương. */}
                <span className="w-12 flex items-center justify-center gap-1 font-bold text-gray-400">
                  {r.placement <= 3 && (
                    <IconMedal className={`w-5 h-5 shrink-0 ${r.placement === 1 ? 'text-yellow-400' : r.placement === 2 ? 'text-slate-300' : 'text-amber-600'}`} />
                  )}
                  <span className="text-sm">#{r.placement}</span>
                </span>
                {avatar && <span className="text-lg">{avatar}</span>}
                <div className="flex-1 min-w-0">
                  <p className={`text-sm font-medium truncate ${isMe ? 'text-[var(--wc-accent-text-soft)]' : 'text-gray-300'}`}>
                    {displayName}
                    {r.isBot && (
                      <span className="ml-1 inline-flex items-center gap-0.5 align-middle text-[10px] font-semibold text-gray-400 bg-white/5 border border-white/10 rounded px-1 py-px">
                        <IconBot className="w-3 h-3" />
                        Bot
                      </span>
                    )}
                  </p>
                  <p className="text-xs text-gray-400">
                    {r.wordsCount} từ đúng
                  </p>
                </div>
                {isRanked && !r.isBot && (
                  <span className={`text-sm font-bold ${
                    (r.rpDelta ?? 0) > 0 ? 'text-[var(--wc-accent-text)]' : (r.rpDelta ?? 0) < 0 ? 'text-red-400' : 'text-gray-400'
                  }`}>
                    {(r.rpDelta ?? 0) > 0 ? '+' : ''}{r.rpDelta ?? 0} RP
                  </span>
                )}
              </div>
            );
          })}
        </div>
      </div>

      {/* Word Chain Recap */}
      <div className="bg-white/[0.03] border border-white/10 rounded-2xl p-4">
        <h3 className="text-sm font-semibold text-gray-400 mb-3">
          Chuỗi từ ({resultWordChain.length} từ)
        </h3>
        <WordChainDisplay
          chain={resultWordChain}
          chainMeta={levelCap ? chainMeta : undefined}
        />
      </div>

      {/* Pha 1: tổng kết học của ván CÓ CẤP — số liệu hành vi học
          (đứt chuỗi / phao / nối chữ hiếm) và toàn bộ từ đã gặp kèm
          nghĩa để ôn lại ngay sau ván */}
      {levelCap && gradedStats && (
        <div className="bg-white/[0.03] border border-white/10 rounded-2xl p-4 space-y-4">
          <h3 className="text-sm font-semibold text-gray-300 flex items-center gap-2">
            <IconBookOpen className="w-4 h-4 text-amber-300" />
            {/* Pha 3: ván đấu hạng ghi rõ BRACKET của ván (phòng
                riêng/Học từ mới giữ chữ "phòng cấp" như Pha 1–2). */}
            Tổng kết học từ — {isRanked ? `bracket cấp ${levelCap}` : `phòng cấp ${levelCap}`}
          </h3>
          <div className="flex flex-wrap gap-2 text-sm">
            <span className="inline-flex items-center rounded-full bg-white/5 border border-white/10 px-3 py-1 text-gray-300">
              Đứt chuỗi {gradedStats.chainBreaks} lần
            </span>
            <span className="inline-flex items-center gap-1 rounded-full bg-sky-500/10 border border-sky-500/25 px-3 py-1 text-sky-300">
              <IconLifeRing className="w-3.5 h-3.5" />
              Phao đã dùng {gradedStats.lifelinesUsed}
            </span>
            <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/10 border border-amber-500/25 px-3 py-1 text-amber-300">
              <IconSparkles className="w-3.5 h-3.5" />
              Nối chữ hiếm {gradedStats.rareConnections}
            </span>
          </div>

          {/* Mục 4: chữ mỏng bot để lại (payload cũ thiếu field → ?? 0). */}
          {(gradedStats.botThinEndings ?? 0) > 0 && (
            <p className="text-sm text-gray-400">
              Bot đã để lại {gradedStats.botThinEndings} chữ mỏng — chữ còn rất ít từ nối tiếp.
            </p>
          )}

          {playedWords.length > 0 && (
            <div>
              <h4 className="text-xs font-semibold text-gray-400 mb-2">
                Từ đã gặp trong ván ({playedWords.length})
              </h4>
              <ul className="divide-y divide-white/5">
                {playedWords.map((entry, i) => (
                  <li key={`${entry.word}-${i}`} className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5 py-2">
                    <span className="font-semibold text-gray-100">{entry.word}</span>
                    {entry.level && (
                      <span className="rounded bg-indigo-500/15 px-1.5 py-px text-[11px] font-bold text-indigo-300 ring-1 ring-indigo-500/25">
                        {entry.level}
                      </span>
                    )}
                    {entry.isNewForPlayer && (
                      <span className="rounded bg-emerald-500/15 px-1.5 py-px text-[11px] font-bold text-emerald-300 ring-1 ring-emerald-500/25">
                        Mới
                      </span>
                    )}
                    {!entry.isNewForPlayer && (
                      <span className="rounded bg-white/5 px-1.5 py-px text-[11px] font-bold text-gray-400 ring-1 ring-white/10">
                        Đã có trong sổ
                      </span>
                    )}
                    {entry.viaLifeline && (
                      <span className="inline-flex items-center gap-0.5 text-[11px] text-sky-300">
                        <IconLifeRing className="w-3 h-3" /> qua phao
                      </span>
                    )}
                    {entry.rareConnection && (
                      <span className="inline-flex items-center gap-0.5 text-[11px] text-amber-300">
                        <IconSparkles className="w-3 h-3" /> nối chữ hiếm
                      </span>
                    )}
                    {entry.meaningVi && (
                      <span className="w-full text-sm text-gray-400 sm:w-auto sm:flex-1">
                        {entry.meaningVi}
                      </span>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          )}

          {/* Mục 3: từ của chính người chơi bị chặn trong ván —
              nguyên liệu đầu của tập ôn FSRS bên dưới. */}
          {myBlockedWords.length > 0 && (
            <div>
              <h4 className="text-xs font-semibold text-gray-400 mb-2">
                Từ bị chặn trong ván ({myBlockedWords.length})
              </h4>
              <ul className="divide-y divide-white/5">
                {myBlockedWords.map((entry, i) => (
                  <li key={`${entry.word}-${i}`} className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5 py-2">
                    <span className="font-semibold text-gray-100">{entry.word}</span>
                    {entry.code === 'NOT_LEMMA' && entry.lemma && (
                      <span className="text-sm text-gray-400">→ dạng gốc: {entry.lemma}</span>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          )}

          {/* Mục 3: cầu nối FSRS — tạo phiên ôn từ ván này. Chỉ
              hiện khi còn ít nhất 1 từ ôn được (bị chặn hoặc mới). */}
          {reviewWords.length >= 1 && (
            <div className="space-y-2 border-t border-white/5 pt-3">
              <button
                type="button"
                onClick={handleReview}
                disabled={reviewBusy}
                className="px-6 py-2.5 bg-[var(--wc-accent-strong)] hover:bg-[var(--wc-accent)] text-white text-sm font-semibold rounded-xl transition-all disabled:opacity-50 disabled:cursor-not-allowed"
              >
                {reviewBusy ? 'Đang tạo phiên ôn…' : `Ôn ${reviewWords.length} từ từ ván này`}
              </button>
              {blockedBySessionId && (
                <div
                  role="status"
                  className="rounded-xl border border-amber-500/25 bg-amber-500/10 px-4 py-3 text-sm text-amber-100"
                >
                  <p>
                    Bạn đang có một phiên học chưa xong — hoàn thành phiên đó rồi quay lại ôn từ ván này.
                  </p>
                  <button
                    type="button"
                    onClick={() => navigate(`/learn/session/${blockedBySessionId}`)}
                    className="mt-2 px-4 py-2 rounded-lg border border-amber-400/30 bg-white/5 text-sm font-medium text-amber-100 transition-colors hover:bg-white/10"
                  >
                    Mở phiên đang học dở
                  </button>
                </div>
              )}
              {reviewError && (
                <p role="alert" className="text-sm text-red-300">
                  {reviewError}
                </p>
              )}
            </div>
          )}
        </div>
      )}

      {/* Return to Lobby */}
      <div className="text-center">
        <button
          onClick={returnToLobby}
          className="px-8 py-3 bg-gradient-to-r from-[var(--wc-accent-strong)] to-[var(--wc-accent2-strong)] hover:from-[var(--wc-accent)] hover:to-[var(--wc-accent2)] text-white font-semibold rounded-xl transition-all hover:shadow-lg hover:shadow-[rgb(var(--wc-accent-rgb)/0.25)]"
        >
          Về sảnh chờ
        </button>
      </div>
    </div>
  );
}
