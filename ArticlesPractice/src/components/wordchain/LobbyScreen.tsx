/**
 * LobbyScreen — Word Chain module
 * 3 game modes + rank card + leaderboard preview + global chat
 * Spec: Section 8.1, screen 2
 */

import { useEffect, useState } from 'react';
import { Dialog } from '@base-ui/react/dialog';
import { useWordChainStore, CEFR_LEVEL_CAPS } from '../../stores/wordChainStore';
import { createChallenge } from '../../services/wordchainDaily';
import { formatLeagueRankDelta } from '../../services/wordchainLeague';
import RankBadge from './RankBadge';
import ChatPanel from './ChatPanel';
import {
  IconBookOpen,
  IconClock,
  IconFlame,
  IconHeart,
  IconKey,
  IconLink,
  IconList,
  IconMedal,
  IconPenLine,
  IconSparkles,
  IconSwords,
  IconTrophy,
  IconUser,
  IconUsers,
} from './icons';
import { REJECTION_REASONS, WORD_REJECTION_CODES } from './rejectionReasons';

export default function LobbyScreen() {
  const user = useWordChainStore((s) => s.user);
  const joinSoloQueue = useWordChainStore((s) => s.joinSoloQueue);
  const joinVocabPractice = useWordChainStore((s) => s.joinVocabPractice);
  const setScreen = useWordChainStore((s) => s.setScreen);
  const setCustomRoomTab = useWordChainStore((s) => s.setCustomRoomTab);
  const leaderboard = useWordChainStore((s) => s.leaderboard);
  const leaderboardError = useWordChainStore((s) => s.leaderboardError);
  const loadLeaderboard = useWordChainStore((s) => s.loadLeaderboard);
  // Đợt 3 (Mục 10): League tuần hiện tại cho thẻ "League tuần".
  const weeklyLeague = useWordChainStore((s) => s.weeklyLeague);
  const weeklyLeagueError = useWordChainStore((s) => s.weeklyLeagueError);
  const loadWeeklyLeague = useWordChainStore((s) => s.loadWeeklyLeague);
  const connected = useWordChainStore((s) => s.connected);
  // Pha 1: chọn cấp cho Học từ mới + số từ theo cấp (pool-info) +
  // lỗi pool chưa sẵn sàng.
  const selectedVocabLevel = useWordChainStore((s) => s.selectedVocabLevel);
  const setVocabLevel = useWordChainStore((s) => s.setVocabLevel);
  // Pha 3: chọn BRACKET cho Đấu hạng + thử lại đúng chế độ khi
  // POOL_NOT_READY (đấu hạng hay học từ — theo lần vào ván gần nhất).
  const selectedRankLevel = useWordChainStore((s) => s.selectedRankLevel);
  const setRankLevel = useWordChainStore((s) => s.setRankLevel);
  const retryLastGradedJoin = useWordChainStore((s) => s.retryLastGradedJoin);
  const poolInfo = useWordChainStore((s) => s.poolInfo);
  const loadPoolInfo = useWordChainStore((s) => s.loadPoolInfo);
  const socketError = useWordChainStore((s) => s.socketError);
  const clearSocketError = useWordChainStore((s) => s.clearSocketError);
  // Đợt 2: thẻ Daily Chain — tổng quan hôm nay + cấp Daily riêng +
  // bắt đầu ván Daily qua socket.
  const dailyInfo = useWordChainStore((s) => s.dailyInfo);
  const loadDailyToday = useWordChainStore((s) => s.loadDailyToday);
  const selectedDailyLevel = useWordChainStore((s) => s.selectedDailyLevel);
  const setDailyLevel = useWordChainStore((s) => s.setDailyLevel);
  const startDaily = useWordChainStore((s) => s.startDaily);

  // Đợt B (B-03): hộp xác nhận trước khi vào hàng chờ Đấu hạng —
  // 'queue:join' CHỈ được emit khi người chơi bấm "Vào đấu hạng"
  // trong hộp này, không còn emit ngay ở nút trên thẻ như trước.
  const [showRankConfirm, setShowRankConfirm] = useState(false);
  // Đợt 2: tạo thử thách ngay từ thẻ Daily (chỉ khi đã có lượt hôm
  // nay ở cấp đang chọn — điều kiện NO_DAILY_ATTEMPT do server giữ).
  const [dailyChallengeLink, setDailyChallengeLink] = useState<string | null>(null);
  const [dailyChallengeBusy, setDailyChallengeBusy] = useState(false);
  const [dailyChallengeError, setDailyChallengeError] = useState<string | null>(null);
  const [dailyChallengeCopied, setDailyChallengeCopied] = useState(false);
  // ĐỢT 3 — RÀ SOÁT UI/UX (P7): hai khối bảng (Bảng xếp hạng +
  // League tuần) gộp vào MỘT thẻ có tab — state nội bộ đơn giản
  // theo đúng mẫu segmented control của CustomRoomScreen trong
  // cùng module. Mặc định mở tab Bảng xếp hạng như vị trí thẻ
  // đầu tiên trước đợt này.
  const [rankingsTab, setRankingsTab] = useState<'leaderboard' | 'league'>('leaderboard');

  useEffect(() => {
    loadLeaderboard();
    loadWeeklyLeague();
    loadPoolInfo();
    loadDailyToday();
  }, [loadLeaderboard, loadWeeklyLeague, loadPoolInfo, loadDailyToday]);

  if (!user) return null;

  const playableFor = (level: string) =>
    poolInfo?.levels.find((l) => l.level === level)?.playable;

  // Đợt 2: dữ kiện thẻ Daily theo CẤP DAILY ĐANG CHỌN.
  const dailyLevelInfo = dailyInfo?.levels.find((l) => l.level === selectedDailyLevel);
  const dailyMyBest = dailyLevelInfo?.myBest ?? null;

  // Đợt 3 (Mục 10): thẻ League tuần chỉ xem trước top 5 tuần này;
  // dòng của mình chỉ cộng thêm khi mình NGOÀI top 5 đó.
  const weeklyTop5 = weeklyLeague?.entries.slice(0, 5) ?? [];
  const weeklyMeOutsideTop5 =
    weeklyLeague?.me && !weeklyTop5.some((entry) => entry.id === user.id)
      ? weeklyLeague.me
      : null;

  const handleCreateDailyChallenge = async () => {
    if (!dailyInfo || dailyChallengeBusy) return;
    setDailyChallengeBusy(true);
    setDailyChallengeError(null);
    setDailyChallengeCopied(false);
    try {
      const created = await createChallenge({
        dateKey: dailyInfo.dateKey,
        level: selectedDailyLevel,
      });
      setDailyChallengeLink(`${window.location.origin}/word-chain/challenge/${created.id}`);
    } catch (err) {
      setDailyChallengeError(
        err instanceof Error ? err.message : 'Không tạo được thử thách. Hãy thử lại.',
      );
    } finally {
      setDailyChallengeBusy(false);
    }
  };

  const handleCopyDailyChallengeLink = async () => {
    if (!dailyChallengeLink) return;
    try {
      await navigator.clipboard.writeText(dailyChallengeLink);
      setDailyChallengeCopied(true);
    } catch {
      setDailyChallengeError('Không sao chép được link — hãy bôi đen link và sao chép thủ công.');
    }
  };

  return (
    <div className="max-w-[var(--wc-container-wide)] mx-auto p-4 space-y-6">
      {/* Header — trạng thái kết nối nay nằm ở dải dùng chung
          ConnectionStatusBar của WordChainPage cho mọi màn hình game
          (P1-12), không còn chỉ báo riêng ở sảnh như trước */}
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-3">
          <span className="text-3xl">{user.avatar}</span>
          <div>
            <h2 className="text-lg font-bold text-white">{user.displayName}</h2>
            <RankBadge tier={user.tier} rankName={user.rankName} rp={user.rp} progress={user.progress} size="sm" showProgress />
          </div>
        </div>
      </div>

      {/* Pha 1: pool theo cấp chưa nạp xong phía server — store đã
          kéo người chơi từ màn chờ về sảnh khi gặp POOL_NOT_READY;
          ở đây hiện thông báo thân thiện kèm nút thử lại */}
      {socketError?.code === 'POOL_NOT_READY' && (
        <div
          role="alert"
          className="flex flex-wrap items-center gap-3 rounded-2xl border border-amber-500/30 bg-amber-500/10 px-4 py-3"
        >
          <p className="flex-1 text-sm text-amber-200">
            Bộ từ theo cấp đang được nạp trên máy chủ nên chưa vào ván được. Bạn thử lại sau ít giây nhé!
          </p>
          <button
            type="button"
            onClick={() => {
              clearSocketError();
              retryLastGradedJoin();
            }}
            disabled={!connected}
            className="px-4 min-h-[40px] rounded-lg bg-amber-500/20 hover:bg-amber-500/30 border border-amber-500/30 text-sm font-medium text-amber-100 transition-colors disabled:opacity-50"
          >
            Thử lại
          </button>
          <button
            type="button"
            onClick={clearSocketError}
            className="px-3 min-h-[40px] rounded-lg text-sm text-amber-200/80 hover:text-amber-100 transition-colors"
          >
            Đóng
          </button>
        </div>
      )}

      {/* Game Modes — các thẻ kéo ĐỀU chiều cao theo thẻ cao nhất
          (yêu cầu user 2026-10-26, thay lựa chọn items-start của
          đợt APP-LAYOUT cùng ngày: đồng đều thị giác của hàng thẻ
          được ưu tiên hơn). Thẻ "Vào phòng bằng mã" ít nội dung nên ghim
          khối nút + dòng chân xuống đáy thẻ (xem trong thẻ) để đáy
          không trống như khi chỉ stretch thuần trước đây. */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        {/* Đấu hạng đơn — Pha 3 (§4.1/§4.7): thẻ nay là KHỐI như thẻ
            Học từ mới, chứa hàng chip chọn BRACKET cấp (chỉ ghép với
            người cùng bracket; RP vẫn một thang chung). KHÔNG có chip
            C2 (chưa có dữ liệu C2 thật, chốt #2). */}
        <div className="group relative overflow-hidden bg-gradient-to-br from-[rgb(var(--wc-accent-deep-rgb)/0.5)] to-[rgb(var(--wc-accent2-deep-rgb)/0.3)] border border-[rgb(var(--wc-accent-rgb)/0.2)] rounded-2xl p-6 transition-all hover:border-[rgb(var(--wc-accent-rgb)/0.4)] hover:shadow-lg hover:shadow-[rgb(var(--wc-accent-rgb)/0.1)]">
          <div className="absolute top-0 right-0 w-24 h-24 bg-[rgb(var(--wc-accent-rgb)/0.05)] rounded-full -translate-y-8 translate-x-8 group-hover:scale-150 transition-transform" />
          <span className="mb-3 block text-[var(--wc-accent-text)]"><IconSwords className="w-8 h-8" /></span>
          <h3 className="text-lg font-bold text-[var(--wc-accent-text-soft)] mb-1">Đấu hạng đơn</h3>
          <p className="text-sm text-gray-400">Ghép trận 5 người, xếp hạng RP (điểm xếp hạng)</p>

          <div className="relative mt-4">
            {/* Đợt B (B-01): hai bộ chọn cấp ở sảnh trước đây nhìn
                giống hệt nhau dù ĐỘC LẬP thật (selectedRankLevel vs
                selectedVocabLevel, khoá lưu riêng) — nay nhãn đề nói
                thẳng tên chế độ + màu nhấn riêng theo thẻ để khỏi
                set nhầm. */}
            <p id="rank-level-label" className="text-xs font-semibold text-[var(--wc-accent-text-soft)] mb-1.5">
              Cấp đấu hạng (bracket) — gồm mọi cấp dưới
            </p>
            {/* ĐỢT 2 — RÀ SOÁT UI/UX (P5): số từ trong chip chưa chọn là
                nội dung người chơi đọc để so bracket — nâng từ gray-500
                lên sàn --text-muted (trắng 65%) */}
            <div className="flex flex-wrap gap-1.5" role="group" aria-labelledby="rank-level-label">
              {CEFR_LEVEL_CAPS.map((level) => {
                const playable = playableFor(level);
                const selected = selectedRankLevel === level;
                return (
                  <button
                    key={level}
                    type="button"
                    aria-pressed={selected}
                    onClick={() => setRankLevel(level)}
                    className={`min-h-[40px] rounded-lg border px-3 py-1.5 text-sm transition-all ${
                      selected
                        ? 'bg-[rgb(var(--wc-accent-rgb)/0.3)] border-[rgb(var(--wc-accent-rgb)/0.6)] text-white font-bold shadow-xs'
                        : 'bg-white/[0.03] border-white/10 text-gray-300 hover:border-[rgb(var(--wc-accent-rgb)/0.4)] hover:text-white'
                    }`}
                  >
                    {level}
                    {typeof playable === 'number' && (
                      <span className={`ml-1.5 text-[11px] ${selected ? 'text-gray-200' : 'text-[var(--text-muted)]'}`}>
                        {playable.toLocaleString('vi-VN')} từ
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
            <p className="mt-2 text-xs text-gray-400">
              Chỉ ghép với người cùng bracket — thiếu người, bot lấp sân trong cùng bracket. RP tính chung một thang cho mọi bracket.
            </p>
            <p className="mt-1 text-xs text-[var(--wc-accent-text-soft)]/80">
              Cấp này chỉ áp cho Đấu hạng — không đổi Cấp học từ ở thẻ Học từ mới.
            </p>
          </div>

          <button
            type="button"
            onClick={() => setShowRankConfirm(true)}
            disabled={!connected}
            className="relative mt-4 w-full min-h-[44px] rounded-xl bg-[rgb(var(--wc-accent-rgb)/0.25)] hover:bg-[rgb(var(--wc-accent-rgb)/0.35)] border border-[rgb(var(--wc-accent-rgb)/0.4)] text-white font-semibold text-sm transition-all disabled:opacity-50 disabled:cursor-not-allowed"
          >
            Bắt đầu đấu hạng · bracket {selectedRankLevel}
          </button>

          <div className="relative mt-3 flex items-center gap-2 text-xs text-gray-400">
            <span className="inline-flex items-center gap-1"><IconClock className="w-3.5 h-3.5" /> 10s/lượt</span>
            <span>·</span>
            <span className="inline-flex items-center gap-1"><IconHeart className="w-3.5 h-3.5 text-red-400" /> 3 mạng</span>
          </div>
        </div>

        {/* Custom Room — Đợt B (B-02): trước đây cả thẻ là MỘT nút
            lớn, nhìn như các thẻ chọn cấp bên cạnh. Nay thẻ là KHỐI
            riêng (không bấm được toàn thẻ) + mô tả rõ cách chơi +
            nút hành động riêng ở cuối thẻ, khác hẳn hai thẻ có chip
            chọn cấp. Đợt dọn tồn đọng (2026-11-15): thẻ đổi vai thành
            "Vào phòng bằng mã" — nút mở màn Phòng riêng ở tab Có mã
            phòng; lối tạo phòng nằm ở mục Phòng riêng trên thanh
            điều hướng (mở tab Tạo phòng). Hết hai lối vào trùng nhau. */}
        <div className="group relative overflow-hidden bg-gradient-to-br from-violet-900/50 to-purple-900/30 border border-violet-500/20 rounded-2xl p-6 transition-all hover:border-violet-500/40 hover:shadow-lg hover:shadow-violet-500/10 flex flex-col h-full">
          <div className="absolute top-0 right-0 w-24 h-24 bg-violet-500/5 rounded-full -translate-y-8 translate-x-8 group-hover:scale-150 transition-transform" />
          <span className="mb-3 block text-violet-300"><IconKey className="w-8 h-8" /></span>
          <h3 className="text-lg font-bold text-violet-300 mb-1">Vào phòng bằng mã</h3>
          <p className="text-sm text-gray-400">
            Bạn bè gửi mã phòng cho bạn? Nhập mã 6 ký tự để vào phòng của họ ngay. Muốn tự tạo phòng mới, dùng mục Phòng riêng trên thanh điều hướng.
          </p>
          {/* Khối đáy (nút + dòng meta chân) ghim xuống đáy thẻ
              bằng mt-auto trên khối bọc — yêu cầu user 2026-10-26:
              lưới kéo thẻ này cao bằng hai thẻ bên, nên nút phải ở
              đáy và dòng meta nằm DƯỚI nút làm dòng chân, mô phỏng
              đúng cấu trúc hai thẻ bên (nút ở đáy + dòng ⏱/❤️ dưới
              nút). Nút giữ mt-4 trong khối bọc để khi thẻ xếp dọc ở
              mobile (chiều cao theo nội dung, mt-auto co về 0) vẫn
              còn khoảng cách tối thiểu với đoạn mô tả. */}
          <div className="mt-auto">
            <button
              type="button"
              onClick={() => {
                setCustomRoomTab('join');
                setScreen('custom-room');
              }}
              disabled={!connected}
              className="relative mt-4 w-full min-h-[44px] rounded-xl bg-violet-500/25 hover:bg-violet-500/35 border border-violet-500/40 text-violet-100 font-semibold text-sm transition-all disabled:opacity-50 disabled:cursor-not-allowed"
            >
              Nhập mã phòng
            </button>
            <div className="relative mt-3 flex items-center gap-2 text-xs text-gray-400">
              <span className="inline-flex items-center gap-1"><IconKey className="w-3.5 h-3.5" /> Mã 6 ký tự</span>
              <span>·</span>
              <span>Tối đa 5 người</span>
              <span>·</span>
              <span>Không tính RP</span>
            </div>
          </div>
        </div>

        {/* Vocab Practice — P1-13: định vị thành đường vào cho NGƯỜI
            MỚI (học luật bằng cách chơi thử với bot) thay vì chỉ là một
            chế độ ngang hàng khó hiểu với người lần đầu vào game.
            Pha 1: thẻ nay là KHỐI chứa hàng chip chọn cấp CEFR (phòng
            chỉ nhận từ thuộc cấp đã chọn trở xuống, luỹ tiến) + nút
            bắt đầu riêng — chip là nút bấm thật có aria-pressed, cấp
            đã chọn được nhớ theo tài khoản. KHÔNG có chip C2 (chưa có
            dữ liệu C2 thật). */}
        <div className="group relative overflow-hidden bg-gradient-to-br from-amber-900/50 to-orange-900/30 border border-amber-500/20 rounded-2xl p-6 transition-all hover:border-amber-500/40 hover:shadow-lg hover:shadow-amber-500/10">
          <div className="absolute top-0 right-0 w-24 h-24 bg-amber-500/5 rounded-full -translate-y-8 translate-x-8 group-hover:scale-150 transition-transform" />
          <span className="mb-3 block text-amber-300"><IconBookOpen className="w-8 h-8" /></span>
          <h3 className="text-lg font-bold text-amber-300 mb-1">Học từ mới</h3>
          <p className="text-sm text-gray-400">Luyện với bot để làm quen luật chơi, không áp lực</p>
          <p className="mt-3 inline-flex items-center gap-1.5 text-xs font-medium text-amber-300 bg-amber-500/10 border border-amber-500/20 rounded-full px-2.5 py-1">
            <IconSparkles className="w-3.5 h-3.5" /> Mới chơi? Bắt đầu tại đây
          </p>

          <div className="relative mt-4">
            {/* Đợt B (B-01): nhãn nói thẳng "Cấp học từ" để phân
                biệt với "Cấp đấu hạng" ở thẻ bên cạnh — hai lựa chọn
                độc lập thật trong store. */}
            <p id="vocab-level-label" className="text-xs font-semibold text-amber-200/90 mb-1.5">
              Cấp học từ — gồm mọi cấp dưới
            </p>
            {/* ĐỢT 2 — RÀ SOÁT UI/UX (P5): số từ trong chip chưa chọn nâng
                từ gray-500 lên sàn --text-muted như bộ chọn đấu hạng */}
            <div className="flex flex-wrap gap-1.5" role="group" aria-labelledby="vocab-level-label">
              {CEFR_LEVEL_CAPS.map((level) => {
                const playable = playableFor(level);
                const selected = selectedVocabLevel === level;
                return (
                  <button
                    key={level}
                    type="button"
                    aria-pressed={selected}
                    onClick={() => setVocabLevel(level)}
                    className={`min-h-[40px] rounded-lg border px-3 py-1.5 text-sm transition-all ${
                      selected
                        ? 'bg-amber-500/30 border-amber-400/60 text-amber-100 font-bold shadow-xs'
                        : 'bg-white/[0.03] border-white/10 text-gray-300 hover:border-amber-500/40 hover:text-amber-200'
                    }`}
                  >
                    {level}
                    {typeof playable === 'number' && (
                      <span className={`ml-1.5 text-[11px] ${selected ? 'text-amber-200' : 'text-[var(--text-muted)]'}`}>
                        {playable.toLocaleString('vi-VN')} từ
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
            <p className="mt-2 text-xs text-gray-400">
              Mới bắt đầu? A1–A2. Khá vững? B1 trở lên.
            </p>
            <p className="mt-1 text-xs text-amber-200/70">
              Cấp này chỉ áp cho Học từ mới (luyện với bot) — không đổi Cấp đấu hạng.
            </p>
          </div>

          <button
            type="button"
            onClick={joinVocabPractice}
            disabled={!connected}
            className="relative mt-4 w-full min-h-[44px] rounded-xl bg-amber-500/25 hover:bg-amber-500/35 border border-amber-500/40 text-amber-100 font-semibold text-sm transition-all disabled:opacity-50 disabled:cursor-not-allowed"
          >
            Bắt đầu học từ mới · cấp {selectedVocabLevel}
          </button>

          <div className="relative mt-3 flex items-center gap-2 text-xs text-gray-400">
            <span className="inline-flex items-center gap-1"><IconClock className="w-3.5 h-3.5" /> 15s/lượt</span>
            <span>·</span>
            <span>Không tính RP</span>
          </div>
        </div>
      </div>

      {/* Đợt 2: lỗi gác cổng của đường Daily/thách đấu — đang có ván
          chưa kết thúc thì server từ chối ván mới bằng ALREADY_IN_
          GAME qua sự kiện 'error'; hiện tại chỗ kèm nút đóng. */}
      {socketError?.code === 'ALREADY_IN_GAME' && (
        <div
          role="alert"
          className="flex flex-wrap items-center gap-3 rounded-2xl border border-amber-500/30 bg-amber-500/10 px-4 py-3"
        >
          <p className="flex-1 text-sm text-amber-200">
            {socketError.message || 'Bạn đang có một ván chưa kết thúc — hãy quay lại ván đó hoặc kết thúc ván trước khi bắt đầu ván mới.'}
          </p>
          <button
            type="button"
            onClick={clearSocketError}
            className="px-3 min-h-[40px] rounded-lg text-sm text-amber-200/80 hover:text-amber-100 transition-colors"
          >
            Đóng
          </button>
        </div>
      )}

      {/* Đợt 2 — Thẻ Daily Chain (Mục 5/6): ván solo mỗi ngày, cùng
          một từ mở đầu cho mọi người chơi cùng cấp; cấp chọn RIÊNG
          cho Daily (selectedDailyLevel, nhớ theo tài khoản). */}
      <div className="group relative overflow-hidden bg-gradient-to-br from-orange-900/40 to-[rgb(var(--wc-accent-deep-rgb)/0.4)] border border-orange-500/25 rounded-2xl p-6 transition-all hover:border-orange-500/40">
        <div className="flex flex-col gap-4 md:flex-row md:items-start">
          <div className="flex-1 min-w-0">
            <span className="mb-2 block text-orange-300"><IconFlame className="w-8 h-8" /></span>
            <h3 className="text-lg font-bold text-orange-200">
              Daily Chain{dailyInfo ? ` #${dailyInfo.dayNumber}` : ''}
            </h3>
            <p className="text-sm text-gray-400">
              Ván nối từ của riêng bạn mỗi ngày — 30 giây/lượt, không tính RP. Mọi người chơi cùng cấp đều bắt đầu bằng cùng một từ mở đầu hôm nay.
            </p>
            {dailyInfo && (
              <p className="mt-2 inline-flex flex-wrap items-center gap-1.5 text-sm text-orange-200">
                <IconFlame className="w-4 h-4" />
                Chuỗi ngày: {dailyInfo.streak.current} ngày
                <span className="text-gray-400">· dài nhất {dailyInfo.streak.longest} ngày</span>
                {/* Đợt 3 (Mục 9): chip freeze — chỉ hiện khi payload
                    có dữ liệu freeze (server cũ không gửi thì ẩn,
                    tương thích ngược). */}
                {dailyInfo.streak.freeze && (
                  <span className="inline-flex items-center gap-1 rounded-full border border-white/15 bg-white/5 px-2 py-0.5 text-xs font-medium text-gray-100">
                    ❄ {dailyInfo.streak.freeze.available}
                  </span>
                )}
              </p>
            )}
            {/* Đợt 3 (Mục 9): ghi chú theo trạng thái chuỗi do server chốt. */}
            {dailyInfo?.streak.status === 'frozen' && (
              <p className="mt-2 text-sm text-gray-300">
                ❄ Freeze đã giữ chuỗi cho bạn hôm bạn vắng.
              </p>
            )}
            {dailyInfo?.streak.status === 'broken' && (
              <p className="mt-2 text-sm text-gray-300">
                Chuỗi đã đứt — chơi Daily hôm nay để bắt đầu chuỗi mới.
              </p>
            )}
            <div className="mt-3 text-sm text-gray-300 space-y-1">
              {dailyLevelInfo?.startWord ? (
                <p>
                  Từ mở đầu hôm nay (cấp {selectedDailyLevel}):{' '}
                  <strong className="text-white">{dailyLevelInfo.startWord}</strong>
                </p>
              ) : (
                <p className="text-gray-400">
                  {dailyInfo
                    ? 'Từ mở đầu hôm nay đang được chuẩn bị — thử lại sau ít giây.'
                    : 'Đang tải thông tin Daily hôm nay…'}
                </p>
              )}
              {dailyMyBest ? (
                <p>
                  Kỷ lục của bạn hôm nay: chuỗi{' '}
                  <strong className="text-white">{dailyMyBest.chainLength}</strong>
                  {' '}({dailyMyBest.attempts} lượt · nối hiếm {dailyMyBest.rareConnections} · phao {dailyMyBest.lifelinesUsed})
                </p>
              ) : (
                dailyInfo && <p className="text-gray-400">Hôm nay bạn chưa chơi Daily ở cấp {selectedDailyLevel}.</p>
              )}
            </div>
          </div>

          <div className="w-full md:w-64 shrink-0">
            <p id="daily-level-label" className="text-xs font-semibold text-orange-200/90 mb-1.5">
              Cấp Daily — gồm mọi cấp dưới
            </p>
            <div className="flex flex-wrap gap-1.5" role="group" aria-labelledby="daily-level-label">
              {CEFR_LEVEL_CAPS.map((level) => {
                const selected = selectedDailyLevel === level;
                return (
                  <button
                    key={level}
                    type="button"
                    aria-pressed={selected}
                    onClick={() => {
                      setDailyLevel(level);
                      setDailyChallengeLink(null);
                      setDailyChallengeError(null);
                    }}
                    className={`min-h-[40px] rounded-lg border px-3 py-1.5 text-sm transition-all ${
                      selected
                        ? 'bg-orange-500/30 border-orange-400/60 text-orange-100 font-bold shadow-xs'
                        : 'bg-white/[0.03] border-white/10 text-gray-300 hover:border-orange-500/40 hover:text-orange-200'
                    }`}
                  >
                    {level}
                  </button>
                );
              })}
            </div>
            <p className="mt-2 text-xs text-gray-400">
              Cấp này chỉ áp cho Daily — không đổi Cấp học từ hay Cấp đấu hạng.
            </p>
            <button
              type="button"
              onClick={() => startDaily()}
              disabled={!connected}
              className="mt-3 w-full min-h-[44px] rounded-xl bg-orange-500/25 hover:bg-orange-500/35 border border-orange-500/40 text-orange-100 font-semibold text-sm transition-all disabled:opacity-50 disabled:cursor-not-allowed"
            >
              {dailyMyBest ? `Chơi lại Daily · cấp ${selectedDailyLevel}` : `Chơi Daily · cấp ${selectedDailyLevel}`}
            </button>
            {dailyMyBest && (
              <button
                type="button"
                onClick={handleCreateDailyChallenge}
                disabled={dailyChallengeBusy}
                className="mt-2 w-full min-h-[44px] rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-gray-200 font-medium text-sm transition-colors disabled:opacity-50"
              >
                {dailyChallengeBusy ? 'Đang tạo thử thách…' : 'Thách bạn với Daily hôm nay'}
              </button>
            )}
          </div>
        </div>

        {dailyChallengeLink && (
          <div className="mt-4 flex flex-wrap items-center gap-2 rounded-xl border border-white/10 bg-white/[0.03] px-3 py-2">
            <span className="flex-1 min-w-[200px] break-all text-sm text-gray-200">{dailyChallengeLink}</span>
            <button
              type="button"
              onClick={handleCopyDailyChallengeLink}
              className="px-3 min-h-[40px] rounded-lg bg-[rgb(var(--wc-accent-rgb)/0.2)] hover:bg-[rgb(var(--wc-accent-rgb)/0.3)] border border-[rgb(var(--wc-accent-rgb)/0.35)] text-sm text-white transition-colors"
            >
              {dailyChallengeCopied ? 'Đã sao chép' : 'Sao chép link'}
            </button>
          </div>
        )}
        {dailyChallengeError && (
          <p role="alert" className="mt-3 text-sm text-red-300">{dailyChallengeError}</p>
        )}
        {/* Đợt 3 (Mục 9): quy tắc freeze nói ngắn, nguyên văn thiết kế. */}
        <p className="mt-4 border-t border-white/5 pt-3 text-xs text-gray-400">
          Đạt mốc 7 ngày chuỗi được +1 freeze (túi tối đa 2) — freeze tự giữ chuỗi khi bạn vắng một ngày.
        </p>
      </div>

      {/* Đợt B (B-03): hộp XÁC NHẬN trước khi vào hàng chờ Đấu hạng.
          Mọi con số dưới đây lấy đúng từ server: bảng RP ở
          server/src/routes/wordchain/rank-system.ts (bảng chuẩn +
          bảng nhẹ tay khi ván chỉ có 1 người thật; sàn RP = 0; thưởng
          nối chữ hiếm +2/lần, trần +6, chỉ khi ván có ≥2 người thật)
          và hàng chờ ở server/src/game/matchmaking.ts (đủ 5 người
          cùng bracket là mở ván; chờ tối đa 15 giây thì bot lấp chỗ;
          'queue:leave' chỉ gỡ khỏi hàng đợi — không phạt, audit đã
          kiểm chứng live). Bracket chỉ quyết định pool từ (cấp
          bracket trở xuống) và nhóm ghép — KHÔNG đổi bảng RP. */}
      {/* ĐỢT 3 — BIG UPDATE: hộp xác nhận chuyển sang Base UI
          Dialog (cùng khuôn hộp rời phòng ở CustomLobbyScreen):
          chỉ đóng bằng hai nút (disablePointerDismissal như cũ),
          Esc/focus trap/khoá cuộn do Base UI lo. Hình giữ nguyên. */}
      {showRankConfirm && (
        <Dialog.Root
          open
          disablePointerDismissal
          onOpenChange={(nextOpen) => {
            if (!nextOpen) setShowRankConfirm(false);
          }}
        >
          <Dialog.Portal>
            <Dialog.Backdrop className="fixed inset-0 z-50 bg-black/60" />
            <Dialog.Popup
              aria-modal={true}
              className="fixed left-1/2 top-1/2 z-50 w-[calc(100%-2rem)] max-w-md [translate:-50%_-50%] rounded-2xl border border-[rgb(var(--wc-accent-rgb)/0.3)] bg-[#141824] p-6 shadow-xl"
            >
            <Dialog.Title className="text-lg font-bold text-white">
              Vào đấu hạng · bracket {selectedRankLevel}?
            </Dialog.Title>
            <ul className="mt-3 space-y-2.5 text-sm text-gray-300">
              <li>
                <strong className="text-gray-100 font-medium">RP theo hạng cuối ván:</strong>{' '}
                hạng 1 <span className="text-emerald-300 font-medium">+30</span> · hạng 2{' '}
                <span className="text-emerald-300 font-medium">+15</span> · hạng 3{' '}
                <span className="text-emerald-300 font-medium">+5</span> · hạng 4{' '}
                <span className="text-red-300 font-medium">−5</span> · hạng 5{' '}
                <span className="text-red-300 font-medium">−15</span>. RP không bao giờ xuống dưới 0.
              </li>
              <li>
                Nếu ván chỉ có bạn là người thật (còn lại toàn bot): hạng 4 không trừ RP, hạng 5 chỉ −5 RP.
              </li>
              <li>
                Thưởng nối chữ hiếm: +2 RP mỗi lần tự nối được chữ hiếm, tối đa +6 RP/ván — chỉ tính khi ván có từ 2 người thật trở lên.
              </li>
              <li>
                <strong className="text-gray-100 font-medium">Bracket {selectedRankLevel}</strong>{' '}
                chỉ quyết định nhóm ghép và kho từ: bạn chỉ gặp người cùng bracket, cả ván chỉ dùng từ cấp {selectedRankLevel} trở xuống. Bracket không đổi bảng RP ở trên — RP vẫn tính chung một thang.
              </li>
              <li>
                <strong className="text-gray-100 font-medium">Hàng chờ:</strong>{' '}
                đủ 5 người là vào ván ngay; nếu chờ khoảng 15 giây mà vẫn thiếu người, bot sẽ lấp chỗ trống. Bạn có thể hủy ở màn hình chờ bất cứ lúc nào — hủy không bị trừ RP hay phạt gì.
              </li>
            </ul>
            <div className="mt-5 flex gap-2">
              <Dialog.Close className="flex-1 min-h-[44px] rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-gray-200 font-medium text-sm transition-colors">
                Để sau
              </Dialog.Close>
              <button
                type="button"
                onClick={() => {
                  setShowRankConfirm(false);
                  joinSoloQueue();
                }}
                disabled={!connected}
                className="flex-1 min-h-[44px] rounded-xl bg-[rgb(var(--wc-accent-rgb)/0.25)] hover:bg-[rgb(var(--wc-accent-rgb)/0.35)] border border-[rgb(var(--wc-accent-rgb)/0.4)] text-white font-semibold text-sm transition-all disabled:opacity-50 disabled:cursor-not-allowed"
              >
                Vào đấu hạng
              </button>
            </div>
            </Dialog.Popup>
          </Dialog.Portal>
        </Dialog.Root>
      )}

      {/* Bottom section */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
        {/* ĐỢT 3 — RÀ SOÁT UI/UX (P7): Bảng xếp hạng + League
            tuần GỘP vào một thẻ có tab (trước đợt này là hai thẻ
            riêng cạnh nhau làm sảnh dày). Tab là segmented
            control theo mẫu CustomRoomScreen cùng module; nhãn
            tab giữ đúng tên gọi cũ của hai bảng; nút "Xem thêm"
            dùng chung (cả hai bảng đều dẫn về màn Hồ sơ như
            trước). Nội dung từng bảng giữ nguyên 1-1. Thẻ chiếm
            2 cột ở md/lg, ChatPanel lấp cột còn lại ở lg. */}
        <div className="bg-white/[0.03] border border-white/5 rounded-2xl p-4 md:col-span-2 lg:col-span-2">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
            <div className="flex bg-white/5 rounded-xl p-1 gap-1" role="tablist" aria-label="Bảng xếp hạng và League tuần">
              <button
                type="button"
                role="tab"
                aria-selected={rankingsTab === 'leaderboard'}
                onClick={() => setRankingsTab('leaderboard')}
                className={`min-h-[40px] rounded-lg px-3 text-sm font-medium transition-all inline-flex items-center gap-2 ${
                  rankingsTab === 'leaderboard'
                    ? 'bg-[rgb(var(--wc-accent-rgb)/0.25)] text-white'
                    : 'text-gray-400 hover:text-gray-300'
                }`}
              >
                <IconTrophy className="w-4 h-4 text-amber-400" /> Bảng xếp hạng
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={rankingsTab === 'league'}
                onClick={() => setRankingsTab('league')}
                className={`min-h-[40px] rounded-lg px-3 text-sm font-medium transition-all inline-flex items-center gap-2 ${
                  rankingsTab === 'league'
                    ? 'bg-[rgb(var(--wc-accent-rgb)/0.25)] text-white'
                    : 'text-gray-400 hover:text-gray-300'
                }`}
              >
                <IconTrophy className="w-4 h-4 text-amber-400" /> League tuần
              </button>
            </div>
            <button
              onClick={() => setScreen('profile')}
              className="text-xs text-[var(--wc-accent-text)] hover:text-[var(--wc-accent-text-soft)] transition-colors min-h-[40px] inline-flex items-center px-2 -mr-2"
            >
              Xem thêm →
            </button>
          </div>
          {rankingsTab === 'leaderboard' && (
          <div className="space-y-1.5">
            {leaderboard.slice(0, 5).map((entry) => (
              <div
                key={entry.id}
                className={`flex items-center gap-2 px-2 py-1.5 rounded-lg text-sm ${
                  entry.id === user.id ? 'bg-[rgb(var(--wc-accent-rgb)/0.1)] border border-[rgb(var(--wc-accent-rgb)/0.2)]' : ''
                }`}
              >
                <span className="w-5 flex justify-center font-bold text-gray-400 text-xs">
                  {entry.rank <= 3 ? (
                    <IconMedal className={`w-4 h-4 ${entry.rank === 1 ? 'text-yellow-400' : entry.rank === 2 ? 'text-slate-300' : 'text-amber-600'}`} />
                  ) : (
                    `#${entry.rank}`
                  )}
                </span>
                <span className="text-sm">{entry.avatar}</span>
                <span title={entry.displayName} className="text-gray-300 flex-1 truncate text-xs">{entry.displayName}</span>
                <span className="text-xs text-gray-400">{entry.rp} RP</span>
              </div>
            ))}
            {leaderboard.length === 0 && leaderboardError && (
              // P2-14: lỗi tải BXH hiện THÀNH TRẠNG THÁI cho người dùng
              // kèm nút thử lại — không còn nuốt lỗi rồi hiện "Chưa có
              // dữ liệu" như thể bảng đang trống thật.
              <div className="text-center py-3">
                <p role="alert" className="text-xs text-red-400">{leaderboardError}</p>
                <button
                  type="button"
                  onClick={() => loadLeaderboard()}
                  className="mt-2 px-3 min-h-[40px] inline-flex items-center rounded-lg bg-white/5 hover:bg-white/10 border border-white/10 text-xs text-gray-200 transition-colors"
                >
                  Thử lại
                </button>
              </div>
            )}
            {leaderboard.length === 0 && !leaderboardError && (
              <p className="text-center text-xs text-gray-400 py-3">Chưa có dữ liệu</p>
            )}
          </div>
          )}
          {rankingsTab === 'league' && (
          <>
          {/* Đợt 3 (Mục 10): League tuần — xem trước top 5 RP đấu
              hạng của tuần này + chênh hạng so với tuần trước. League
              chỉ là hiển thị thi đua, không cộng/trừ RP.
              ĐỢT 3 — RÀ SOÁT UI/UX (P7): nay là panel của tab
              "League tuần" trong thẻ gộp (xem đầu thẻ ở trên). */}
          {/* ĐỢT 2 — RÀ SOÁT UI/UX (P5): biến động hạng cạnh tên người
              chơi là nội dung đọc thật — nâng từ gray-500 lên sàn
              --text-muted (cả dòng của mình ngoài top 5) */}
          <div className="space-y-1.5">
            {weeklyTop5.map((entry) => (
              <div
                key={entry.id}
                className={`flex items-center gap-2 px-2 py-1.5 rounded-lg text-sm ${
                  entry.id === user.id ? 'bg-[rgb(var(--wc-accent-rgb)/0.1)] border border-[rgb(var(--wc-accent-rgb)/0.2)]' : ''
                }`}
              >
                <span className="w-5 flex justify-center font-bold text-gray-400 text-xs">
                  {entry.rank <= 3 ? (
                    <IconMedal className={`w-4 h-4 ${entry.rank === 1 ? 'text-yellow-400' : entry.rank === 2 ? 'text-slate-300' : 'text-amber-600'}`} />
                  ) : (
                    `#${entry.rank}`
                  )}
                </span>
                <span className="text-sm">{entry.avatar}</span>
                <span title={entry.displayName} className="text-gray-300 flex-1 truncate text-xs">{entry.displayName}</span>
                <span className="text-[11px] text-[var(--text-muted)]">
                  {formatLeagueRankDelta(entry.rank, entry.lastWeek)}
                </span>
                <span className="text-xs text-gray-400">{entry.weeklyRp} RP</span>
              </div>
            ))}
            {weeklyMeOutsideTop5 && (
              <div className="flex items-center gap-2 px-2 py-1.5 rounded-lg text-sm bg-[rgb(var(--wc-accent-rgb)/0.1)] border border-[rgb(var(--wc-accent-rgb)/0.2)]">
                <span className="w-5 flex justify-center font-bold text-[var(--wc-accent-text)] text-xs">
                  #{weeklyMeOutsideTop5.rank}
                </span>
                <span className="text-sm">{user.avatar}</span>
                <span title={user.displayName} className="text-gray-300 flex-1 truncate text-xs">{user.displayName} (bạn)</span>
                <span className="text-[11px] text-[var(--text-muted)]">
                  {formatLeagueRankDelta(weeklyMeOutsideTop5.rank, weeklyMeOutsideTop5.lastWeek)}
                </span>
                <span className="text-xs text-gray-400">{weeklyMeOutsideTop5.weeklyRp} RP</span>
              </div>
            )}
            {weeklyTop5.length === 0 && weeklyLeagueError && (
              <div className="text-center py-3">
                <p role="alert" className="text-xs text-red-400">{weeklyLeagueError}</p>
                <button
                  type="button"
                  onClick={() => loadWeeklyLeague()}
                  className="mt-2 px-3 min-h-[40px] inline-flex items-center rounded-lg bg-white/5 hover:bg-white/10 border border-white/10 text-xs text-gray-200 transition-colors"
                >
                  Thử lại
                </button>
              </div>
            )}
            {weeklyTop5.length === 0 && !weeklyLeagueError && weeklyLeague && (
              <p className="text-center text-xs text-gray-400 py-3">Chưa có ai đấu hạng tuần này.</p>
            )}
            {weeklyTop5.length === 0 && !weeklyLeagueError && !weeklyLeague && (
              <p className="text-center text-xs text-gray-400 py-3">Đang tải league tuần…</p>
            )}
          </div>
          {/* ĐỢT 2 — RÀ SOÁT UI/UX (P5): chú thích cách tính tuần là nội
              dung giải thích — nâng từ gray-500 lên sàn --text-muted */}
          <p className="mt-3 border-t border-white/5 pt-2 text-[11px] text-[var(--text-muted)]">
            Tuần tính từ thứ Hai · chỉ tính RP đấu hạng
          </p>
          </>
          )}
        </div>

        {/* Global chat */}
        <ChatPanel channel="global" className="h-[250px] md:col-span-2 lg:col-span-1" />
      </div>

      {/* ĐỢT 3 — RÀ SOÁT UI/UX (P7): khối "Cách chơi" chuyển
          xuống CUỐI cột cuộn (sau lưới bảng xếp hạng đã gộp) —
          nội dung giữ nguyên 1-1, chỉ đổi vị trí trình bày. */}
      {/* P1-13 (E8): khối luật chơi 3 dòng — trước đây luật không có ở
          bất cứ đâu trong app, người mới chỉ biết luật khi đã vào trận */}
      <div className="bg-white/[0.03] border border-white/5 rounded-2xl p-4">
        <h3 className="text-sm font-semibold text-gray-300 mb-2 flex items-center gap-2">
          <IconBookOpen className="w-4 h-4 text-[var(--wc-accent-text)]" /> Cách chơi
        </h3>
        <ul className="space-y-1.5 text-sm text-gray-400">
          <li className="flex gap-2">
            <IconLink className="w-4 h-4 mt-0.5 shrink-0 text-[var(--wc-accent-text)]" />
            <span><strong className="text-gray-200 font-medium">Nối từ:</strong>{' '}
            từ bạn nhập phải bắt đầu bằng chữ cái cuối của từ vừa nối, có trong từ điển và chưa được dùng trong ván.</span>
          </li>
          <li className="flex gap-2">
            <IconClock className="w-4 h-4 mt-0.5 shrink-0 text-[var(--wc-accent-text)]" />
            <span><strong className="text-gray-200 font-medium">Mỗi lượt có hạn giờ:</strong>{' '}
            10 giây ở Đấu hạng; ở Phòng riêng theo nhịp chủ phòng chọn khi tạo phòng (Nhanh 10 giây, Chuẩn 15 giây, Thư giãn 30 giây); 15 giây ở Học từ mới. Hết giờ: mất 1 mạng và chuyển lượt ngay cho người chơi tiếp theo — chữ cái yêu cầu giữ nguyên, không được thử lại. Nộp từ sai: mất 1 mạng, được thử lại cùng chữ cái với đồng hồ mới.</span>
          </li>
          <li className="flex gap-2">
            <IconHeart className="w-4 h-4 mt-0.5 shrink-0 text-red-400" />
            <span><strong className="text-gray-200 font-medium">Mỗi người có 3 mạng:</strong>{' '}
            mất hết là bị loại, người trụ lại cuối cùng thắng ván. Chưa quen luật? Vào “Học từ mới” luyện với bot trước.</span>
          </li>
          <li className="flex gap-2">
            <IconTrophy className="w-4 h-4 mt-0.5 shrink-0 text-amber-400" />
            <span><strong className="text-gray-200 font-medium">Xếp hạng trong ván:</strong>{' '}
            bị loại là chốt hạng ngay lúc bị loại. Người còn trụ lại xếp theo mạng còn lại, rồi số từ đúng, rồi chuỗi dài nhất — nên giữ mạng quan trọng không kém nối nhiều từ.</span>
          </li>
          {/* Mục 1 (đợt áp nghiên cứu): kho từ theo cấp — số từ lấy từ
              poolInfo đã nạp ở trên (cùng nguồn CustomRoomScreen). */}
          <li className="flex gap-2">
            <IconBookOpen className="w-4 h-4 mt-0.5 shrink-0 text-[var(--wc-accent-text)]" />
            <span><strong className="text-gray-200 font-medium">Kho từ theo cấp:</strong>{' '}
            phòng có cấp dùng mọi từ từ A1 tới cấp phòng (luỹ tiến) — phòng cấp B1 dùng được từ A1, A2 và B1. Phòng không giới hạn cấp dùng kho từ điển đầy đủ.
            {/* ĐỢT 2 — RÀ SOÁT UI/UX (P5): dòng số từ theo cấp là nội dung
                luật chơi — nâng từ gray-500 lên sàn --text-muted */}
            {poolInfo && poolInfo.levels.length > 0 && (
              <span className="mt-1 block text-xs text-[var(--text-muted)]">
                Số từ chơi được theo từng trần cấp:{' '}
                {poolInfo.levels.map((l) => `${l.level}: ${l.playable.toLocaleString('vi-VN')} từ`).join(' · ')}
              </span>
            )}
            </span>
          </li>
          <li className="flex gap-2">
            <IconPenLine className="w-4 h-4 mt-0.5 shrink-0 text-[var(--wc-accent-text)]" />
            <span><strong className="text-gray-200 font-medium">Chỉ dạng gốc:</strong>{' '}
            chỉ nộp dạng gốc của từ — số nhiều, các thì, dạng -ing… bị chặn và hệ thống sẽ gợi ý dạng gốc cần nộp lại.</span>
          </li>
          <li className="flex gap-2">
            <IconUsers className="w-4 h-4 mt-0.5 shrink-0 text-[var(--wc-accent-text)]" />
            <span><strong className="text-gray-200 font-medium">Phòng theo chủ đề:</strong>{' '}
            chủ phòng có thể chọn một chủ đề (hoặc một phòng gộp nhiều chủ đề) khi tạo phòng riêng — khi đó chỉ từ thuộc chủ đề mới được tính, từ ngoài chủ đề bị chặn. Luật chỉ dạng gốc và trần cấp (nếu phòng có đặt cấp) vẫn áp dụng như thường.</span>
          </li>
          <li className="flex gap-2">
            <IconUser className="w-4 h-4 mt-0.5 shrink-0 text-[var(--wc-accent-text)]" />
            <span><strong className="text-gray-200 font-medium">Tên riêng &amp; viết tắt:</strong>{' '}
            Chỉ tính từ có trong kho từ của phòng; phòng có cấp dùng kho từ vựng theo cấp nên tên riêng, địa danh, viết tắt không có trong kho sẽ bị chặn.</span>
          </li>
        </ul>

        {/* Mục 1: bảng gọn mã lý do — render từ rejectionReasons.ts,
            nguồn chữ duy nhất dùng chung với dòng giải thích trong ván. */}
        <div className="mt-4 border-t border-white/5 pt-3">
          <h4 className="text-xs font-semibold text-gray-300 mb-2 flex items-center gap-2">
            <IconList className="w-4 h-4 text-[var(--wc-accent-text)]" /> Vì sao từ bị từ chối?
          </h4>
          {/* ĐỢT 2 — RÀ SOÁT UI/UX (P5): mã lỗi (mono) và ví dụ trong từng
              dòng là nội dung người chơi đọc để đối chiếu — nâng từ
              gray-500 lên sàn --text-muted */}
          <dl className="space-y-2">
            {WORD_REJECTION_CODES.map((code) => {
              const info = REJECTION_REASONS[code];
              if (!info) return null;
              return (
                <div key={code} className="text-sm">
                  <dt className="text-gray-200 font-medium">{info.title} <span className="text-[11px] font-mono text-[var(--text-muted)]">{code}</span></dt>
                  <dd className="text-gray-400">{info.explanation} <span className="text-[var(--text-muted)]">{info.example}</span></dd>
                </div>
              );
            })}
          </dl>
        </div>
      </div>
    </div>
  );
}
