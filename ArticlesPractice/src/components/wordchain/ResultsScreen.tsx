/**
 * ResultsScreen — match results display
 * Shows RP changes, placements, word chain recap
 * Spec: FR-17, Section 8.1, screen 5
 */

import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  buildWordchainReviewWords,
  useWordChainStore,
  type CefrLevelCap,
} from '../../stores/wordChainStore';
import { createSession, VocabApiError } from '../../services/vocab';
import { createChallenge } from '../../services/wordchainDaily';
import { buildDailyShareCard } from './shareCard';
import { formatDurationMs } from './ChallengeScreen';
import WordChainDisplay from './WordChainDisplay';
import WordPopup from '../dictionary/WordPopup';
import CelebrationBurst, { type CelebrationTier } from '../ui/CelebrationBurst';
import StreakMilestoneCelebration from '../StreakMilestoneCelebration';
import { useKeyboardSound } from '../../hooks/useKeyboardSound';
import { IconBookOpen, IconBot, IconFlame, IconLifeRing, IconMedal, IconSparkles, IconTrophy } from './icons';

// ─── ĂN MỪNG ĐỢT 3 (thiết kế C1, 2026-11-17) ────────────────
// Ăn mừng ở màn kết quả theo KẾT CỤC CỦA CHÍNH NGƯỜI XEM, suy
// từ dữ kiện payload 'match:end' đã có ở client — không đổi
// store/socket/server. Hàm thuần tách khỏi component để khoá
// bằng test trên toàn ma trận chế độ × kết cục.
export interface WordChainCelebrationInput {
  /** Chế độ của ván: solo_rank / vocab_practice / daily_chain / custom_room. */
  gameMode: string | null;
  /** Hạng của chính người xem; null = không có kết quả của mình (khán giả). */
  myPlacement: number | null;
  /**
   * Daily: lượt này là kỷ lục của ngày — ĐÚNG điều kiện của dòng
   * đối chiếu kỷ lục sẵn có trên màn này (chuỗi lượt này >= kỷ
   * lục hôm nay của chính cấp). Chỉ có nghĩa khi gameMode là
   * daily_chain.
   */
  isDailyRecord: boolean;
  /** Số lượt nối chữ hiếm của CHÍNH người xem trong ván. */
  myRareConnections: number;
}

export function wordChainCelebrationTier(
  input: WordChainCelebrationInput,
): CelebrationTier | 0 {
  const { gameMode, myPlacement, isDailyRecord, myRareConnections } = input;
  // Không có kết quả của chính mình (khán giả / bị loại không
  // có dòng kết quả) → không ăn mừng thay người khác.
  if (myPlacement === null) return 0;
  if (gameMode === 'daily_chain') {
    // Daily là ván SOLO: placement luôn là hạng duy nhất nên
    // KHÔNG áp luật thắng ván — chỉ kỷ lục ngày mới lên tầng 2.
    if (isDailyRecord) return 2;
    return myRareConnections >= 2 ? 1 : 0;
  }
  // solo_rank / vocab_practice / custom_room (và mode lạ khác):
  // thắng ván — placement 1 đã gồm cả hoà hạng nhất vì server
  // chốt cùng placement 1 cho mọi người đồng hạng đầu.
  if (myPlacement === 1) return 2;
  if (myPlacement === 2 || myRareConnections >= 2) return 1;
  return 0;
}

/**
 * Định danh các ván ĐÃ ăn mừng trong phiên trang này — gác ở
 * mức module (không phải ref của component) vì màn kết quả bị
 * unmount khi người chơi chuyển sang màn khác (vd bảng thách
 * đấu) rồi quay lại: instance mới phải biết ván này đã bắn rồi.
 * Trần 100 ván gần nhất để Set không lớn vô hạn trong phiên dài.
 */
const celebratedWordChainMatches = new Set<string>();
function markWordChainMatchCelebrated(matchId: string) {
  if (celebratedWordChainMatches.size >= 100) celebratedWordChainMatches.clear();
  celebratedWordChainMatches.add(matchId);
}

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
  // Đợt 2: ngữ cảnh Daily của ván vừa xong + tổng quan hôm nay đã
  // được store nạp lại sau 'match:end' (đối chiếu kỷ lục).
  const activeDaily = useWordChainStore((s) => s.activeDaily);
  const dailyInfo = useWordChainStore((s) => s.dailyInfo);
  const resultDurationMs = useWordChainStore((s) => s.resultDurationMs);
  const startDaily = useWordChainStore((s) => s.startDaily);
  const startChallenge = useWordChainStore((s) => s.startChallenge);
  const challenge = useWordChainStore((s) => s.challenge);
  const setScreen = useWordChainStore((s) => s.setScreen);
  // Đợt 3: định danh ván (đặt ở 'match:start', còn nguyên khi
  // sang màn kết quả) — khoá chống bắn lại của hiệu ứng ăn mừng.
  const matchId = useWordChainStore((s) => s.matchId);

  // Tập ôn FSRS: từ bị chặn trước (NOT_LEMMA → lemma), rồi từ mới
  // gặp trong ván; khử trùng, trần 10 (buildWordchainReviewWords).
  const reviewWords = buildWordchainReviewWords(myBlockedWords, playedWords);
  const [reviewBusy, setReviewBusy] = useState(false);
  const [reviewError, setReviewError] = useState<string | null>(null);
  // Chặn mềm một-phiên-mở: server trả phiên mở khác (không phải
  // phiên wordchain_review vừa xin) → giữ người chơi ở màn này kèm
  // ghi chú + nút mở phiên đang dở, không điều hướng câm.
  const [blockedBySessionId, setBlockedBySessionId] = useState<string | null>(null);
  // Popup tra nghĩa ở màn tổng kết — cùng cơ chế GameScreen (bấm từ
  // trong chuỗi / danh sách từ đã gặp / từ bị chặn), nhưng màn này
  // không có đồng hồ nên không truyền showTimerRunningNotice.
  const [wordPopup, setWordPopup] = useState<{ word: string; x: number; y: number } | null>(null);
  const openWordPopup = (word: string, anchor: { x: number; y: number }) =>
    setWordPopup({ word, x: anchor.x, y: anchor.y });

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
  const isDaily = gameMode === 'daily_chain';

  // ─── Đợt 2: số liệu Daily của lượt vừa chơi (Mục 6) ────────
  const dailyChainLength = myResult?.wordsCount ?? 0;
  const dailyRare = gradedStats?.rareConnections ?? myResult?.rareConnections ?? 0;
  const dailyLifelines = gradedStats?.lifelinesUsed ?? 0;
  const dailyBestToday =
    isDaily && levelCap
      ? dailyInfo?.levels.find((l) => l.level === levelCap)?.myBest ?? null
      : null;

  // ─── ĂN MỪNG ĐỢT 3: cổng + tầng theo kết cục của chính mình ───
  // Kỷ lục Daily: đúng điều kiện dòng đối chiếu kỷ lục bên dưới
  // (dailyBestToday đã gồm lượt này sau khi store nạp lại
  // dailyInfo ở 'match:end' — phép >= cho cùng một phán quyết ở
  // cả hai trạng thái trước/sau nạp lại).
  const isDailyRecord =
    isDaily && dailyBestToday !== null && dailyChainLength >= dailyBestToday.chainLength;
  // Số nối chữ hiếm của CHÍNH người xem, theo đúng tín hiệu sẵn
  // có của từng chế độ: Daily/ván có cấp → gradedStats (số của
  // người thật, cùng nguồn dòng "Nối hiếm" ở khối Daily);
  // ranked → trường rareConnections theo người ở 'match:end'
  // (cùng nguồn rareCount bên dưới); cả hai đều vắng (phòng
  // riêng nhiều người thật luật cũ) → đếm từ chainMeta của
  // chuỗi ván (playerId + rareConnection theo từng từ).
  const myRareConnections = isDaily
    ? dailyRare
    : myResult?.rareConnections ??
      gradedStats?.rareConnections ??
      chainMeta.reduce(
        (count, meta) =>
          count + (meta.playerId === user?.id && meta.rareConnection ? 1 : 0),
        0,
      );
  const { playCelebrationSound } = useKeyboardSound();
  const headerRef = useRef<HTMLDivElement>(null);
  const [celebration, setCelebration] = useState<{
    matchKey: string;
    tier: CelebrationTier;
  } | null>(null);
  const myPlacement = myResult?.placement ?? null;

  useEffect(() => {
    if (!matchId || results.length === 0) return;
    if (celebratedWordChainMatches.has(matchId)) return;
    // Daily: phán quyết kỷ lục chỉ chốt khi dailyInfo đã nạp
    // (store nạp lại ngay sau 'match:end'; null = đang tải —
    // chính dòng đối chiếu kỷ lục cũng đang hiện "Đang tải…").
    // Chờ dữ kiện chốt rồi mới quyết, tránh bắn hụt tầng.
    if (isDaily && dailyInfo === null) return;
    const tier = wordChainCelebrationTier({
      gameMode,
      myPlacement,
      isDailyRecord,
      myRareConnections,
    });
    if (tier === 0) return;
    markWordChainMatchCelebrated(matchId);
    setCelebration({ matchKey: matchId, tier });
    // Âm thanh: CHỈ tầng 2, qua kênh Hiệu ứng như hai đợt
    // trước; tầng 1 giữ nguyên âm thanh vốn có của game.
    if (tier === 2) {
      try {
        playCelebrationSound();
      } catch {
        // Môi trường không có WebAudio (trình duyệt rất cũ /
        // jsdom) — tiếng là phụ, không được làm hỏng màn kết quả.
      }
    }
  }, [
    matchId,
    results,
    gameMode,
    myPlacement,
    isDaily,
    dailyInfo,
    isDailyRecord,
    myRareConnections,
    playCelebrationSound,
  ]);
  const shareCardText =
    isDaily && activeDaily && levelCap
      ? buildDailyShareCard({
          dayNumber: activeDaily.dayNumber,
          level: levelCap,
          chainLength: dailyChainLength,
          rareConnections: dailyRare,
          lifelinesUsed: dailyLifelines,
          startWord: activeDaily.startWord,
        })
      : null;

  const [shareCopied, setShareCopied] = useState(false);
  const [shareError, setShareError] = useState<string | null>(null);
  const [challengeLink, setChallengeLink] = useState<string | null>(null);
  const [challengeBusy, setChallengeBusy] = useState(false);
  const [challengeError, setChallengeError] = useState<string | null>(null);
  const [challengeCopied, setChallengeCopied] = useState(false);

  const copyText = async (text: string): Promise<boolean> => {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      return false;
    }
  };

  const handleCopyShareCard = async () => {
    if (!shareCardText) return;
    setShareError(null);
    if (await copyText(shareCardText)) {
      setShareCopied(true);
    } else {
      setShareError('Không sao chép tự động được — hãy bôi đen thẻ kết quả và sao chép thủ công.');
    }
  };

  const handleShareCard = async () => {
    if (!shareCardText) return;
    setShareError(null);
    // navigator.share khi có; không có (hoặc người dùng hủy hộp
    // chia sẻ) thì fallback sao chép như nút Sao chép.
    if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
      try {
        await navigator.share({ text: shareCardText });
        return;
      } catch {
        // Hủy chia sẻ / không chia sẻ được → lùi về sao chép.
      }
    }
    if (await copyText(shareCardText)) {
      setShareCopied(true);
    } else {
      setShareError('Không chia sẻ được — hãy bôi đen thẻ kết quả và sao chép thủ công.');
    }
  };

  const handleCreateChallenge = async () => {
    if (!activeDaily || !levelCap || challengeBusy) return;
    setChallengeBusy(true);
    setChallengeError(null);
    setChallengeCopied(false);
    try {
      const created = await createChallenge({
        dateKey: activeDaily.dateKey,
        level: levelCap,
      });
      setChallengeLink(`${window.location.origin}/word-chain/challenge/${created.id}`);
    } catch (err) {
      setChallengeError(
        err instanceof Error ? err.message : 'Không tạo được thử thách. Hãy thử lại.',
      );
    } finally {
      setChallengeBusy(false);
    }
  };

  const handleRematchDaily = () => {
    // Mục 8: chơi lại CÙNG seed — ván thách đấu chơi lại qua đúng
    // thử thách đó (lượt ghi vào bảng thử thách), Daily thường gọi
    // lại startDaily cùng cấp (seed tất định theo ngày + cấp).
    if (activeDaily?.challengeId) {
      startChallenge(activeDaily.challengeId);
    } else if (levelCap) {
      startDaily(levelCap as CefrLevelCap);
    }
  };

  // Đối chiếu với bảng thử thách khi ván vừa xong là ván thách đấu
  // (store đã nạp lại challenge sau 'match:end' nếu có challengeId).
  const challengeAttemptsSorted =
    isDaily && activeDaily?.challengeId && challenge?.id === activeDaily.challengeId
      ? [...challenge.attempts].sort((a, b) => b.chainLength - a.chainLength)
      : null;
  const myChallengeRank = challengeAttemptsSorted
    ? challengeAttemptsSorted.findIndex((a) => a.profileId === user?.id)
    : -1;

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
      {/* Header — P2-3: huy chương/cúp SVG thay emoji ăn mừng.
          Đợt 2 (Mục 6): ván Daily là ván SOLO — khối đầu "Chiến
          thắng!/Hạng" được THAY bằng tiêu đề Daily (số ngày + cấp);
          các dòng RP vốn chỉ hiện ở ranked nên không lẫn vào đây.
          Đợt 3: khối này là NEO của hiệu ứng ăn mừng — cúp/tiêu
          đề/hạng + dòng RP là khối kết quả chính của chính người
          xem; vòng + hạt lan từ tâm khối, lớp phủ không nhận sự
          kiện chuột nên không che chữ. Khối nằm trong phạm vi
          token --wc-* của trang nên cũng là scope đọc bảng màu. */}
      <div ref={headerRef} className="text-center space-y-3">
        <div className={`flex justify-center ${isDaily ? 'text-orange-400' : 'text-amber-400'}`}>
          {isDaily ? (
            <IconFlame className="w-12 h-12" />
          ) : myResult?.placement === 1 ? (
            <IconTrophy className="w-12 h-12" />
          ) : (
            <IconMedal className="w-12 h-12" />
          )}
        </div>
        <h2 className="text-2xl font-bold text-white">
          {isDaily
            ? `Daily #${activeDaily?.dayNumber ?? '?'} · cấp ${levelCap ?? ''}`
            : myResult?.placement === 1
              ? 'Chiến thắng!'
              : `Hạng ${myResult?.placement || '?'}`}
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
      {/* ĂN MỪNG ĐỢT 3: fireKey chỉ khác null khi effect cổng ở
          trên đã chốt ăn mừng cho ĐÚNG ván đang hiển thị (khớp
          matchId) — chuyển màn/quay lại/re-render không bắn lại
          nhờ Set gác ở mức module + khoá của chính helper. */}
      <CelebrationBurst
        fireKey={
          celebration && matchId && celebration.matchKey === matchId
            ? `wc-match-${matchId}`
            : null
        }
        originRef={headerRef}
        paletteScopeRef={headerRef}
        tier={celebration?.tier ?? 1}
      />
      {/* STREAK (2026-11-20): ăn mừng cột mốc chuỗi ngày học +
          toast khôi phục — ván vừa kết thúc (có kết quả của ván
          hiện tại) thì kiểm tra pendingMilestone một lần. */}
      <StreakMilestoneCelebration
        active={Boolean(matchId && results.length > 0)}
        originRef={headerRef}
        paletteScopeRef={headerRef}
      />

      {/* B-04: banner nêu TÊN NGƯỜI THẮNG của ván — trước đây màn
          kết thúc chỉ có hạng của chính mình và huy chương ở bảng,
          người xem bị loại/khán giả không biết ai thắng ván. */}
      {winnerBannerText && !isDaily && (
        <div
          role="status"
          className="flex items-center justify-center gap-2 rounded-2xl border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-center"
        >
          <IconTrophy className="w-5 h-5 shrink-0 text-amber-400" />
          <p className="text-base font-semibold text-amber-200">{winnerBannerText}</p>
        </div>
      )}

      {/* Đợt 2 (Mục 6/7/8): khối Daily ở màn kết quả — số liệu lượt
          vừa chơi, đối chiếu kỷ lục hôm nay, thẻ chia sẻ, thách bạn
          và chơi lại cùng seed. Bảng hạng 1 dòng + tổng kết học /
          cầu nối FSRS bên dưới giữ nguyên như mọi ván có cấp. */}
      {isDaily && activeDaily && (
        <div className="bg-white/[0.03] border border-orange-500/20 rounded-2xl p-4 space-y-4">
          <div className="flex flex-wrap gap-2 text-sm">
            <span className="inline-flex items-center rounded-full bg-white/5 border border-white/10 px-3 py-1 text-gray-200">
              Chuỗi {dailyChainLength} từ
            </span>
            <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/10 border border-amber-500/25 px-3 py-1 text-amber-300">
              <IconSparkles className="w-3.5 h-3.5" /> Nối hiếm {dailyRare}
            </span>
            <span className="inline-flex items-center gap-1 rounded-full bg-sky-500/10 border border-sky-500/25 px-3 py-1 text-sky-300">
              <IconLifeRing className="w-3.5 h-3.5" /> Phao {dailyLifelines}
            </span>
            {resultDurationMs !== null && (
              <span className="inline-flex items-center rounded-full bg-white/5 border border-white/10 px-3 py-1 text-gray-300">
                Thời lượng {formatDurationMs(resultDurationMs)}
              </span>
            )}
            {dailyInfo && (
              <span className="inline-flex items-center gap-1 rounded-full bg-orange-500/10 border border-orange-500/25 px-3 py-1 text-orange-200">
                <IconFlame className="w-3.5 h-3.5" /> Chuỗi ngày {dailyInfo.streak.current}
              </span>
            )}
          </div>

          <p className="text-sm text-gray-300">
            {dailyBestToday
              ? <>Kỷ lục hôm nay của bạn: <strong className="text-white">{dailyBestToday.chainLength}</strong>
                  {dailyChainLength >= dailyBestToday.chainLength
                    ? ' — lượt này đang là kỷ lục của ngày!'
                    : ` (lượt này: ${dailyChainLength})`}</>
              : 'Đang tải kỷ lục hôm nay của bạn…'}
          </p>

          {challengeAttemptsSorted && challengeAttemptsSorted.length > 0 && (
            <div className="rounded-xl border border-white/10 bg-white/[0.02] px-3 py-2 text-sm text-gray-300 space-y-2">
              <p>
                Trong thử thách này:{' '}
                {myChallengeRank >= 0
                  ? <>bạn đang đứng <strong className="text-white">#{myChallengeRank + 1}</strong> trong {challengeAttemptsSorted.length} lượt</>
                  : 'lượt của bạn đang được ghi vào bảng'}
                {challengeAttemptsSorted[0] && (
                  <> · dẫn đầu: {challengeAttemptsSorted[0].displayName} với chuỗi {challengeAttemptsSorted[0].chainLength}</>
                )}
              </p>
              <button
                type="button"
                onClick={() => setScreen('challenge')}
                className="px-4 min-h-[40px] rounded-lg bg-white/5 hover:bg-white/10 border border-white/10 text-sm text-gray-200 transition-colors"
              >
                Xem bảng thách đấu
              </button>
            </div>
          )}

          {shareCardText && (
            <div className="space-y-2">
              <h3 className="text-sm font-semibold text-gray-300">Thẻ chia sẻ kết quả</h3>
              <pre className="whitespace-pre-wrap break-words rounded-xl border border-white/10 bg-black/30 px-4 py-3 font-mono text-sm leading-6 text-gray-100">{shareCardText}</pre>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={handleCopyShareCard}
                  className="px-4 min-h-[44px] rounded-xl bg-[rgb(var(--wc-accent-rgb)/0.2)] hover:bg-[rgb(var(--wc-accent-rgb)/0.3)] border border-[rgb(var(--wc-accent-rgb)/0.35)] text-sm font-medium text-white transition-colors"
                >
                  {shareCopied ? 'Đã sao chép' : 'Sao chép'}
                </button>
                <button
                  type="button"
                  onClick={handleShareCard}
                  className="px-4 min-h-[44px] rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-sm font-medium text-gray-200 transition-colors"
                >
                  Chia sẻ
                </button>
              </div>
              {shareError && (
                <p role="alert" className="text-sm text-red-300">{shareError}</p>
              )}
            </div>
          )}

          <div className="flex flex-wrap gap-2 border-t border-white/5 pt-3">
            {!activeDaily.challengeId && (
              <button
                type="button"
                onClick={handleCreateChallenge}
                disabled={challengeBusy}
                className="px-5 min-h-[44px] rounded-xl bg-orange-500/25 hover:bg-orange-500/35 border border-orange-500/40 text-sm font-semibold text-orange-100 transition-all disabled:opacity-50"
              >
                {challengeBusy ? 'Đang tạo thử thách…' : 'Thách bạn'}
              </button>
            )}
            <button
              type="button"
              onClick={handleRematchDaily}
              className="px-5 min-h-[44px] rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-sm font-medium text-gray-200 transition-colors"
            >
              Chơi lại cùng seed
            </button>
          </div>
          {challengeLink && (
            <div className="flex flex-wrap items-center gap-2 rounded-xl border border-white/10 bg-white/[0.03] px-3 py-2">
              <span className="flex-1 min-w-[200px] break-all text-sm text-gray-200">{challengeLink}</span>
              <button
                type="button"
                onClick={async () => {
                  if (await copyText(challengeLink)) setChallengeCopied(true);
                }}
                className="px-3 min-h-[40px] rounded-lg bg-[rgb(var(--wc-accent-rgb)/0.2)] hover:bg-[rgb(var(--wc-accent-rgb)/0.3)] border border-[rgb(var(--wc-accent-rgb)/0.35)] text-sm text-white transition-colors"
              >
                {challengeCopied ? 'Đã sao chép' : 'Sao chép link'}
              </button>
            </div>
          )}
          {challengeError && (
            <p role="alert" className="text-sm text-red-300">{challengeError}</p>
          )}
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
          onOpenWordPopup={openWordPopup}
          celebrateRareForPlayerId={user?.id ?? null}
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
                    <button
                      type="button"
                      onClick={(e) => openWordPopup(entry.word, { x: e.clientX, y: e.clientY })}
                      aria-label={`Từ ${entry.word}. Bấm để xem nghĩa.`}
                      className="font-semibold text-gray-100 hover:underline cursor-pointer"
                    >
                      {entry.word}
                    </button>
                    {entry.level && (
                      <span className="rounded bg-indigo-500/15 px-1.5 py-px text-xs font-bold text-indigo-300 ring-1 ring-indigo-500/25">
                        {entry.level}
                      </span>
                    )}
                    {entry.isNewForPlayer && (
                      <span className="rounded bg-emerald-500/15 px-1.5 py-px text-xs font-bold text-emerald-300 ring-1 ring-emerald-500/25">
                        Mới
                      </span>
                    )}
                    {!entry.isNewForPlayer && (
                      <span className="rounded bg-white/5 px-1.5 py-px text-xs font-bold text-gray-400 ring-1 ring-white/10">
                        Đã có trong sổ
                      </span>
                    )}
                    {entry.viaLifeline && (
                      <span className="inline-flex items-center gap-0.5 text-xs text-sky-300">
                        <IconLifeRing className="w-3 h-3" /> qua phao
                      </span>
                    )}
                    {entry.rareConnection && (
                      <span className="inline-flex items-center gap-0.5 text-xs text-amber-300">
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
                    <button
                      type="button"
                      onClick={(e) => openWordPopup(entry.word, { x: e.clientX, y: e.clientY })}
                      aria-label={`Từ ${entry.word}. Bấm để xem nghĩa.`}
                      className="font-semibold text-gray-100 hover:underline cursor-pointer"
                    >
                      {entry.word}
                    </button>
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

      {/* Popup tra nghĩa đầy đủ — cùng mẫu GameScreen, không có
          dòng "đồng hồ vẫn đang chạy" vì màn tổng kết không có đồng hồ. */}
      {wordPopup && (
        <WordPopup
          word={wordPopup.word}
          position={{ x: wordPopup.x, y: wordPopup.y }}
          onClose={() => setWordPopup(null)}
        />
      )}
    </div>
  );
}
