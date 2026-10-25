/**
 * LobbyScreen — Word Chain module
 * 3 game modes + rank card + leaderboard preview + global chat
 * Spec: Section 8.1, screen 2
 */

import { useEffect } from 'react';
import { useWordChainStore, CEFR_LEVEL_CAPS } from '../../stores/wordChainStore';
import RankBadge from './RankBadge';
import ChatPanel from './ChatPanel';
import {
  IconBookOpen,
  IconClock,
  IconHeart,
  IconKey,
  IconLink,
  IconMedal,
  IconSparkles,
  IconSwords,
  IconTrophy,
  IconUsers,
} from './icons';

export default function LobbyScreen() {
  const user = useWordChainStore((s) => s.user);
  const joinSoloQueue = useWordChainStore((s) => s.joinSoloQueue);
  const joinVocabPractice = useWordChainStore((s) => s.joinVocabPractice);
  const setScreen = useWordChainStore((s) => s.setScreen);
  const leaderboard = useWordChainStore((s) => s.leaderboard);
  const leaderboardError = useWordChainStore((s) => s.leaderboardError);
  const loadLeaderboard = useWordChainStore((s) => s.loadLeaderboard);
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

  useEffect(() => {
    loadLeaderboard();
    loadPoolInfo();
  }, [loadLeaderboard, loadPoolInfo]);

  if (!user) return null;

  const playableFor = (level: string) =>
    poolInfo?.levels.find((l) => l.level === level)?.playable;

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

      {/* Game Modes */}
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
            <p id="rank-level-label" className="text-xs font-semibold text-[var(--wc-accent-text-soft)] mb-1.5">
              Chọn bracket (gồm mọi cấp dưới)
            </p>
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
                        ? 'bg-[rgb(var(--wc-accent-rgb)/0.3)] border-[rgb(var(--wc-accent-rgb)/0.6)] text-white font-bold shadow-sm'
                        : 'bg-white/[0.03] border-white/10 text-gray-300 hover:border-[rgb(var(--wc-accent-rgb)/0.4)] hover:text-white'
                    }`}
                  >
                    {level}
                    {typeof playable === 'number' && (
                      <span className={`ml-1.5 text-[11px] ${selected ? 'text-gray-200' : 'text-gray-500'}`}>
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
          </div>

          <button
            type="button"
            onClick={joinSoloQueue}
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

        {/* Custom Room */}
        <button
          onClick={() => setScreen('custom-room')}
          disabled={!connected}
          className="group relative overflow-hidden bg-gradient-to-br from-violet-900/50 to-purple-900/30 border border-violet-500/20 rounded-2xl p-6 text-left transition-all hover:border-violet-500/40 hover:shadow-lg hover:shadow-violet-500/10 disabled:opacity-50 disabled:cursor-not-allowed"
        >
          <div className="absolute top-0 right-0 w-24 h-24 bg-violet-500/5 rounded-full -translate-y-8 translate-x-8 group-hover:scale-150 transition-transform" />
          <span className="mb-3 block text-violet-300"><IconUsers className="w-8 h-8" /></span>
          <h3 className="text-lg font-bold text-violet-300 mb-1">Phòng riêng</h3>
          <p className="text-sm text-gray-400">Tạo hoặc vào phòng bằng mã</p>
          <div className="mt-3 flex items-center gap-2 text-xs text-gray-400">
            <span className="inline-flex items-center gap-1"><IconKey className="w-3.5 h-3.5" /> Mã 6 ký tự</span>
            <span>·</span>
            <span>Không tính RP</span>
          </div>
        </button>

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
            <p id="vocab-level-label" className="text-xs font-semibold text-amber-200/90 mb-1.5">
              Chọn cấp phòng (gồm mọi cấp dưới)
            </p>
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
                        ? 'bg-amber-500/30 border-amber-400/60 text-amber-100 font-bold shadow-sm'
                        : 'bg-white/[0.03] border-white/10 text-gray-300 hover:border-amber-500/40 hover:text-amber-200'
                    }`}
                  >
                    {level}
                    {typeof playable === 'number' && (
                      <span className={`ml-1.5 text-[11px] ${selected ? 'text-amber-200' : 'text-gray-500'}`}>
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
            10 giây ở Đấu hạng và Phòng riêng, 15 giây ở Học từ mới. Hết giờ sẽ mất 1 mạng nhưng bạn được thử lại cùng chữ cái với đồng hồ mới — không mất lượt hẳn. Nộp từ sai cũng mất 1 mạng.</span>
          </li>
          <li className="flex gap-2">
            <IconHeart className="w-4 h-4 mt-0.5 shrink-0 text-red-400" />
            <span><strong className="text-gray-200 font-medium">Mỗi người có 3 mạng:</strong>{' '}
            mất hết là bị loại, người trụ lại cuối cùng thắng ván. Chưa quen luật? Vào “Học từ mới” luyện với bot trước.</span>
          </li>
        </ul>
      </div>

      {/* Bottom section */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {/* Leaderboard preview */}
        <div className="bg-white/[0.03] border border-white/5 rounded-2xl p-4">
          <div className="flex items-center justify-between mb-3">
            <h3 className="text-sm font-semibold text-gray-300 flex items-center gap-2">
              <IconTrophy className="w-4 h-4 text-amber-400" /> Bảng xếp hạng
            </h3>
            <button
              onClick={() => setScreen('profile')}
              className="text-xs text-[var(--wc-accent-text)] hover:text-[var(--wc-accent-text-soft)] transition-colors min-h-[40px] inline-flex items-center px-2 -mr-2"
            >
              Xem thêm →
            </button>
          </div>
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
                <span className="text-gray-300 flex-1 truncate text-xs">{entry.displayName}</span>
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
        </div>

        {/* Global chat */}
        <ChatPanel channel="global" className="h-[250px]" />
      </div>
    </div>
  );
}
