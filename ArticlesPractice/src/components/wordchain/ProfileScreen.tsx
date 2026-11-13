/**
 * ProfileScreen — personal stats and match history
 * Spec: FR-13, FR-14, Section 8.1, screen 7
 *
 * Hồ sơ game hiển thị ở đây là hồ sơ theo danh tính hiện tại (khách hoặc
 * hồ sơ liên kết tài khoản — wordChainStore.loadUser quyết định). Màn này
 * CHỈ hiển thị: việc sửa tên/avatar chỉ còn một chỗ duy nhất ở trang
 * Cài đặt (hồ sơ tài khoản tổng), nơi PATCH /api/auth/me tự ghi đồng bộ
 * sang hồ sơ game liên kết.
 */

import { useEffect, useState } from 'react';
import { useWordChainStore } from '../../stores/wordChainStore';
import { useSettingsModalStore } from '../../stores/useSettingsModalStore';
import { useAuthStore } from '../../stores/useAuthStore';
import {
  getDailyDay,
  getDailyMe,
  type DailyDayResponse,
  type DailyMeResponse,
} from '../../services/wordchainDaily';
import {
  formatLeagueRankDelta,
  getWeeklyLeague,
  type WeeklyLeagueResponse,
  type WeeklyLeagueWhich,
} from '../../services/wordchainLeague';
import RankBadge from './RankBadge';
import WordChainDisplay from './WordChainDisplay';
import WordPopup from '../dictionary/WordPopup';
import {
  IconBookOpen,
  IconFlame,
  IconList,
  IconMedal,
  IconPenLine,
  IconSwords,
  IconTrophy,
  IconUsers,
} from './icons';

export default function ProfileScreen() {
  const user = useWordChainStore((s) => s.user);
  const matchHistory = useWordChainStore((s) => s.matchHistory);
  const leaderboard = useWordChainStore((s) => s.leaderboard);
  const leaderboardError = useWordChainStore((s) => s.leaderboardError);
  const myRank = useWordChainStore((s) => s.myRank);
  const loadLeaderboard = useWordChainStore((s) => s.loadLeaderboard);
  const loadUser = useWordChainStore((s) => s.loadUser);
  const account = useAuthStore((s) => s.account);

  // Đợt 2 (Mục 8): mục Daily Chain — streak + lịch sử ngày của
  // CHÍNH người chơi, nạp thẳng từ REST Daily (dữ liệu riêng theo
  // hồ sơ, không qua store game).
  const [dailyMe, setDailyMe] = useState<DailyMeResponse | null>(null);
  const [dailyMeError, setDailyMeError] = useState<string | null>(null);
  const [selectedDailyDate, setSelectedDailyDate] = useState<string | null>(null);
  const [dailyDay, setDailyDay] = useState<DailyDayResponse | null>(null);
  const [dailyDayError, setDailyDayError] = useState<string | null>(null);
  const [dailyDayLoading, setDailyDayLoading] = useState(false);

  // Đợt 3 (Mục 10): mục League tuần — nạp TRỰC TIẾP qua service
  // theo tuần đang chọn (như mục Daily nạp qua REST riêng ở trên,
  // không qua store game); chuyển đổi Tuần này / Tuần trước nạp lại.
  const [leagueWhich, setLeagueWhich] = useState<WeeklyLeagueWhich>('current');
  const [profileLeague, setProfileLeague] = useState<WeeklyLeagueResponse | null>(null);
  const [profileLeagueError, setProfileLeagueError] = useState<string | null>(null);
  const [profileLeagueLoading, setProfileLeagueLoading] = useState(false);
  const [leagueRetryNonce, setLeagueRetryNonce] = useState(0);

  // Popup tra nghĩa khi xem lại chuỗi Daily — cùng cơ chế
  // GameScreen/ResultsScreen (màn này không có đồng hồ nên không
  // truyền showTimerRunningNotice).
  const [wordPopup, setWordPopup] = useState<{ word: string; x: number; y: number } | null>(null);
  const openWordPopup = (word: string, anchor: { x: number; y: number }) =>
    setWordPopup({ word, x: anchor.x, y: anchor.y });

  useEffect(() => {
    let cancelled = false;
    setProfileLeagueLoading(true);
    setProfileLeagueError(null);
    getWeeklyLeague(leagueWhich)
      .then((data) => {
        if (!cancelled) {
          setProfileLeague(data);
          setProfileLeagueLoading(false);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setProfileLeagueError('Không tải được league tuần.');
          setProfileLeagueLoading(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [leagueWhich, leagueRetryNonce]);

  useEffect(() => {
    let cancelled = false;
    getDailyMe()
      .then((data) => {
        if (!cancelled) setDailyMe(data);
      })
      .catch(() => {
        if (!cancelled) setDailyMeError('Không tải được lịch sử Daily Chain.');
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const handleSelectDailyDay = async (dateKey: string) => {
    if (selectedDailyDate === dateKey) {
      setSelectedDailyDate(null);
      setDailyDay(null);
      return;
    }
    setSelectedDailyDate(dateKey);
    setDailyDay(null);
    setDailyDayError(null);
    setDailyDayLoading(true);
    try {
      const data = await getDailyDay(dateKey);
      setDailyDay(data);
    } catch {
      setDailyDayError('Không tải được chi tiết ngày này.');
    } finally {
      setDailyDayLoading(false);
    }
  };

  useEffect(() => {
    // Nạp lại hồ sơ của mình MỖI lần vào màn này, song song với BXH:
    // store chỉ nạp hồ sơ lúc vào trang game/returnToLobby nên RP và
    // thống kê ở đây có thể là số CŨ của phiên (vd vừa chơi xong một
    // ván ở luồng khác). goToLobby=false là bắt buộc — loadUser mặc
    // định chốt screen='lobby' sau khi nạp, sẽ kéo người dùng khỏi
    // màn hồ sơ ngay khi fetch xong. Hai lời gọi chạy độc lập, màn
    // hình không chờ nhau để hiện.
    loadUser({ goToLobby: false });
    loadLeaderboard();
  }, [loadUser, loadLeaderboard]);

  if (!user) return null;

  // P2-13 (E14): RP trên màn này chỉ còn MỘT nguồn hiển thị là
  // RankBadge ở thẻ hồ sơ — ô "Hạng hiện tại" trong lưới thống kê này
  // trước đây lặp lại đúng con số RP đó (lớp trùng thứ hai, chưa kể
  // dòng của chính mình trong bảng xếp hạng bên dưới).
  const stats = [
    { label: 'Tổng thắng', value: user.wins, icon: IconTrophy },
    { label: 'Chuỗi từ đúng dài nhất', value: user.bestStreak, icon: IconFlame },
    { label: 'Tổng từ đúng', value: user.totalWords, icon: IconPenLine },
  ];

  return (
    <div className="max-w-[var(--wc-container-wide)] mx-auto p-4 space-y-6">
      {/* Profile Card — hiển thị thuần; sửa hồ sơ chỉ ở trang Cài đặt */}
      <div className="bg-gradient-to-br from-[rgb(var(--wc-accent-deep-rgb)/0.3)] to-[rgb(var(--wc-accent2-deep-rgb)/0.2)] border border-[rgb(var(--wc-accent-rgb)/0.2)] rounded-2xl p-6">
        <div className="flex items-center gap-4">
          <span className="text-5xl">{user.avatar}</span>
          <div className="flex-1 min-w-0">
            <h2 className="text-xl font-bold text-white">{user.displayName}</h2>
            {account && (
              <p title={account.email} className="text-xs text-gray-400 mt-0.5 truncate">
                Hồ sơ game liên kết với tài khoản {account.email}
              </p>
            )}
            <div className="mt-2">
              <RankBadge tier={user.tier} rankName={user.rankName} rp={user.rp} progress={user.progress} size="md" showProgress />
            </div>
          </div>
        </div>
        <p className="text-xs text-gray-400 mt-4">
          Đổi tên hoặc ảnh đại diện tại{' '}
          <button
            type="button"
            onClick={() => useSettingsModalStore.getState().openModal('account')}
            className="text-[var(--wc-accent-text-soft)] underline underline-offset-2 rounded-xs transition-colors hover:text-[var(--wc-accent-text)] focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-[var(--wc-accent-text)] cursor-pointer"
          >
            Cài đặt
          </button>
        </p>
      </div>

      {/* Stats Grid */}
      <div className="grid grid-cols-3 gap-3">
        {stats.map((stat) => {
          const StatIcon = stat.icon;
          return (
            <div key={stat.label} className="bg-white/[0.03] border border-white/5 rounded-xl p-4 text-center">
              <span className="mb-1 flex justify-center text-[var(--wc-accent-text)]">
                <StatIcon className="w-5 h-5" />
              </span>
              <p className="text-lg font-bold text-white">{stat.value}</p>
              <p className="text-xs text-gray-400">{stat.label}</p>
            </div>
          );
        })}
      </div>

      {/* B-22 (Đợt B): phạm vi tính của chỉ số — nói rõ ngay tại hồ
          sơ thay vì để người chơi tự đoán. Sự thật theo code server
          (services/wordchainMatches.ts): UPDATE thống kê hồ sơ
          (thắng / chuỗi dài nhất / tổng từ đúng) và RP CHỈ nằm trong
          nhánh solo_rank; phòng riêng và luyện bot không cộng vào
          các chỉ số này dù ván có kết thúc. */}
      <p className="text-xs text-gray-400 -mt-3">
        Các chỉ số thắng, chuỗi dài nhất, tổng từ đúng và RP ở trên chỉ tính từ ván đấu hạng.
        Ván phòng riêng và ván luyện bot không cộng vào các chỉ số này.
      </p>

      {/* Đợt 2 (Mục 8): Daily Chain — streak + các ngày đã chơi;
          bấm một ngày để xem lại các lượt và CHUỖI ĐẦY ĐỦ của chính
          mình ngày đó (GET /daily/:dateKey chỉ trả lượt của mình). */}
      <div className="bg-white/[0.03] border border-white/5 rounded-2xl overflow-hidden">
        <div className="px-4 py-3 border-b border-white/5">
          <h3 className="text-sm font-semibold text-gray-300 flex items-center gap-2">
            <IconFlame className="w-4 h-4 text-orange-400" /> Daily Chain
          </h3>
          {dailyMe && (
            <p className="text-xs text-gray-400 mt-1">
              Chuỗi ngày hiện tại: <strong className="text-orange-200">{dailyMe.streak.current} ngày</strong>
              {' '}· dài nhất: {dailyMe.streak.longest} ngày
            </p>
          )}
          {/* Đợt 3 (Mục 9): thông tin freeze trong khối streak —
              chỉ hiện khi payload có dữ liệu freeze. */}
          {dailyMe?.streak.freeze && (
            <p className="text-xs text-gray-400 mt-1">
              Freeze đang có: <strong className="text-gray-200">❄ {dailyMe.streak.freeze.available}</strong>
              {' '}· tổng đã dùng: {dailyMe.streak.freeze.totalUsed}
              {' '}· tổng đã được cấp: {dailyMe.streak.freeze.totalGranted}
              {dailyMe.streak.freeze.lastUsedDateKey && (
                <>
                  {' '}· lần dùng gần nhất:{' '}
                  {new Date(`${dailyMe.streak.freeze.lastUsedDateKey}T00:00:00`).toLocaleDateString('vi-VN')}
                </>
              )}
            </p>
          )}
          {dailyMe?.streak.status === 'frozen' && (
            <p className="text-xs text-gray-300 mt-1">
              ❄ Freeze đã giữ chuỗi cho bạn hôm bạn vắng.
            </p>
          )}
          {dailyMe?.streak.status === 'broken' && (
            <p className="text-xs text-gray-300 mt-1">
              Chuỗi đã đứt — chơi Daily hôm nay để bắt đầu chuỗi mới.
            </p>
          )}
        </div>
        <div className="p-4 space-y-2">
          {dailyMeError && (
            <p role="alert" className="text-xs text-red-400">{dailyMeError}</p>
          )}
          {!dailyMe && !dailyMeError && (
            <p role="status" className="text-xs text-gray-400">Đang tải lịch sử Daily…</p>
          )}
          {dailyMe && dailyMe.days.length === 0 && (
            <p className="text-xs text-gray-400">
              Bạn chưa chơi Daily Chain ngày nào — vào sảnh và bấm “Chơi Daily” để bắt đầu chuỗi ngày.
            </p>
          )}
          {dailyMe?.days.map((day) => {
            const isOpen = selectedDailyDate === day.dateKey;
            return (
              <div key={`${day.dateKey}-${day.level}`} className="rounded-xl border border-white/5 bg-white/[0.02]">
                <button
                  type="button"
                  onClick={() => handleSelectDailyDay(day.dateKey)}
                  aria-expanded={isOpen}
                  className="flex w-full items-center gap-3 px-3 py-2.5 text-left"
                >
                  <span className="flex-1 text-sm text-gray-200">
                    {new Date(`${day.dateKey}T00:00:00`).toLocaleDateString('vi-VN')}
                    <span className="ml-2 rounded bg-orange-500/15 px-1.5 py-px text-[11px] font-bold text-orange-300 ring-1 ring-orange-500/25">
                      {day.level}
                    </span>
                  </span>
                  <span className="text-xs text-gray-400">{day.attempts} lượt</span>
                  <span className="text-xs text-gray-300">Chuỗi tốt nhất {day.bestChainLength}</span>
                  <span className="text-xs text-gray-500">{isOpen ? 'Thu gọn' : 'Xem lại'}</span>
                </button>
                {isOpen && (
                  <div className="border-t border-white/5 px-3 py-3 space-y-3">
                    {dailyDayLoading && (
                      <p role="status" className="text-xs text-gray-400">Đang tải các lượt của ngày…</p>
                    )}
                    {dailyDayError && (
                      <p role="alert" className="text-xs text-red-400">{dailyDayError}</p>
                    )}
                    {dailyDay?.levels.map((levelBlock) => (
                      <div key={levelBlock.level} className="space-y-2">
                        <p className="text-xs font-semibold text-gray-300">
                          Cấp {levelBlock.level}
                          {levelBlock.startWord && (
                            <span className="font-normal text-gray-400"> · từ mở đầu: {levelBlock.startWord}</span>
                          )}
                        </p>
                        {levelBlock.attempts.length === 0 && (
                          <p className="text-xs text-gray-500">Không có lượt nào ở cấp này.</p>
                        )}
                        {levelBlock.attempts.map((attempt, i) => (
                          <div key={`${attempt.createdAt}-${i}`} className="rounded-lg bg-black/20 px-3 py-2">
                            <p className="text-xs text-gray-400">
                              Lượt {i + 1} · chuỗi {attempt.chainLength} · nối hiếm {attempt.rareConnections} · phao {attempt.lifelinesUsed} ·{' '}
                              {new Date(attempt.createdAt).toLocaleTimeString('vi-VN')}
                            </p>
                            <div className="mt-1.5">
                              <WordChainDisplay chain={attempt.wordChain} onOpenWordPopup={openWordPopup} />
                            </div>
                          </div>
                        ))}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>

      {/* Leaderboard */}
      <div className="bg-white/[0.03] border border-white/5 rounded-2xl overflow-hidden">
        <div className="px-4 py-3 border-b border-white/5">
          <h3 className="text-sm font-semibold text-gray-300 flex items-center gap-2">
            <IconTrophy className="w-4 h-4 text-amber-400" /> Bảng xếp hạng Top 20
          </h3>
        </div>
        <div className="divide-y divide-white/5 max-h-[400px] overflow-y-auto">
          {leaderboard.map((entry) => {
            const isMe = entry.id === user.id;
            return (
              <div key={entry.id} className={`flex items-center gap-3 px-4 py-2.5 ${isMe ? 'bg-[rgb(var(--wc-accent-rgb)/0.05)]' : ''}`}>
                <span className="w-6 flex justify-center font-bold text-sm text-gray-400">
                  {entry.rank <= 3 ? (
                    <IconMedal className={`w-4 h-4 ${entry.rank === 1 ? 'text-yellow-400' : entry.rank === 2 ? 'text-slate-300' : 'text-amber-600'}`} />
                  ) : (
                    `#${entry.rank}`
                  )}
                </span>
                <span className="text-sm">{entry.avatar}</span>
                <span className={`flex-1 text-sm truncate ${isMe ? 'text-[var(--wc-accent-text-soft)] font-semibold' : 'text-gray-300'}`}>
                  {entry.displayName} {isMe && '(bạn)'}
                </span>
                <span className="text-xs text-gray-400">{entry.rp} RP</span>
                <span className="text-xs text-gray-400">{entry.wins} thắng</span>
              </div>
            );
          })}
          {leaderboard.length === 0 && leaderboardError && (
            // P2-14: lỗi tải BXH hiện thành trạng thái + nút thử lại,
            // không nuốt im lặng như trước.
            <div className="text-center py-6">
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
            <p className="text-center text-xs text-gray-400 py-6">Chưa có dữ liệu</p>
          )}
        </div>
        {/* P2-13: footer hạng cá nhân chỉ hiện khi người chơi KHÔNG
            nằm trong danh sách đang xem — nếu đã có dòng của mình ở
            trên thì footer chỉ là một bản sao nữa của cùng con số RP */}
        {myRank && !leaderboard.some((entry) => entry.id === user.id) && (
          <div className="px-4 py-2.5 border-t border-white/5 bg-[rgb(var(--wc-accent-rgb)/0.05)]">
            <div className="flex items-center gap-3">
              <span className="w-6 text-center font-bold text-sm text-[var(--wc-accent-text)]">#{myRank.rank}</span>
              <span className="text-sm">{user.avatar}</span>
              <span className="flex-1 text-sm text-[var(--wc-accent-text-soft)] font-semibold">{user.displayName} (bạn)</span>
              <span className="text-xs text-gray-400">{myRank.rp} RP</span>
            </div>
          </div>
        )}
      </div>

      {/* Đợt 3 (Mục 10): League tuần — bảng ĐẦY ĐỦ entries của
          tuần đang chọn, so với tuần trước ở từng dòng (hạng + RP).
          League chỉ là hiển thị thi đua trên RP đấu hạng. */}
      <div className="bg-white/[0.03] border border-white/5 rounded-2xl overflow-hidden">
        <div className="px-4 py-3 border-b border-white/5 flex flex-wrap items-center gap-3">
          <div className="flex-1 min-w-[160px]">
            <h3 className="text-sm font-semibold text-gray-300 flex items-center gap-2">
              <IconTrophy className="w-4 h-4 text-amber-400" /> League tuần
            </h3>
            <p className="text-xs text-gray-400 mt-1">
              Tuần tính từ thứ Hai · chỉ tính RP đấu hạng
              {profileLeague && (
                <>
                  {' '}· {new Date(`${profileLeague.week.startKey}T00:00:00`).toLocaleDateString('vi-VN')}
                  {' '}– {new Date(`${profileLeague.week.endKey}T00:00:00`).toLocaleDateString('vi-VN')}
                </>
              )}
            </p>
          </div>
          <div className="flex gap-1.5" role="group" aria-label="Chọn tuần league">
            {(
              [
                { which: 'current', label: 'Tuần này' },
                { which: 'previous', label: 'Tuần trước' },
              ] as { which: WeeklyLeagueWhich; label: string }[]
            ).map((opt) => (
              <button
                key={opt.which}
                type="button"
                aria-pressed={leagueWhich === opt.which}
                onClick={() => setLeagueWhich(opt.which)}
                className={`min-h-[40px] rounded-lg border px-3 py-1.5 text-xs transition-all ${
                  leagueWhich === opt.which
                    ? 'bg-[rgb(var(--wc-accent-rgb)/0.25)] border-[rgb(var(--wc-accent-rgb)/0.5)] text-white font-semibold'
                    : 'bg-white/[0.03] border-white/10 text-gray-300 hover:text-white'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>
        <div className="divide-y divide-white/5 max-h-[400px] overflow-y-auto">
          {profileLeague?.entries.map((entry) => {
            const isMe = entry.id === user.id;
            return (
              <div key={entry.id} className={`flex items-center gap-3 px-4 py-2.5 ${isMe ? 'bg-[rgb(var(--wc-accent-rgb)/0.05)]' : ''}`}>
                <span className="w-6 flex justify-center font-bold text-sm text-gray-400">
                  {entry.rank <= 3 ? (
                    <IconMedal className={`w-4 h-4 ${entry.rank === 1 ? 'text-yellow-400' : entry.rank === 2 ? 'text-slate-300' : 'text-amber-600'}`} />
                  ) : (
                    `#${entry.rank}`
                  )}
                </span>
                <span className="text-sm">{entry.avatar}</span>
                <span className={`flex-1 text-sm truncate ${isMe ? 'text-[var(--wc-accent-text-soft)] font-semibold' : 'text-gray-300'}`}>
                  {entry.displayName} {isMe && '(bạn)'}
                </span>
                <span className="text-xs text-gray-400 text-right">
                  {entry.lastWeek
                    ? `${formatLeagueRankDelta(entry.rank, entry.lastWeek)} · tuần trước #${entry.lastWeek.rank} · ${entry.lastWeek.weeklyRp} RP`
                    : 'mới'}
                </span>
                <span className="text-xs text-gray-300">{entry.weeklyRp} RP</span>
                <span className="text-xs text-gray-400">{entry.matchesPlayed} trận</span>
              </div>
            );
          })}
          {profileLeagueLoading && !profileLeague && (
            <p role="status" className="text-center text-xs text-gray-400 py-6">Đang tải league tuần…</p>
          )}
          {profileLeagueError && (
            <div className="text-center py-6">
              <p role="alert" className="text-xs text-red-400">{profileLeagueError}</p>
              <button
                type="button"
                onClick={() => setLeagueRetryNonce((n) => n + 1)}
                className="mt-2 px-3 min-h-[40px] inline-flex items-center rounded-lg bg-white/5 hover:bg-white/10 border border-white/10 text-xs text-gray-200 transition-colors"
              >
                Thử lại
              </button>
            </div>
          )}
          {profileLeague && profileLeague.entries.length === 0 && !profileLeagueError && (
            <p className="text-center text-xs text-gray-400 py-6">
              {leagueWhich === 'current' ? 'Chưa có ai đấu hạng tuần này.' : 'Chưa có ai đấu hạng tuần trước.'}
            </p>
          )}
        </div>
        {/* Dòng của chính mình khi KHÔNG nằm trong entries đang xem
            (cùng khuôn footer hạng cá nhân của BXH tổng ở trên). */}
        {profileLeague?.me && !profileLeague.entries.some((entry) => entry.id === user.id) && (
          <div className="px-4 py-2.5 border-t border-white/5 bg-[rgb(var(--wc-accent-rgb)/0.05)]">
            <div className="flex items-center gap-3">
              <span className="w-6 text-center font-bold text-sm text-[var(--wc-accent-text)]">#{profileLeague.me.rank}</span>
              <span className="text-sm">{user.avatar}</span>
              <span className="flex-1 text-sm text-[var(--wc-accent-text-soft)] font-semibold">{user.displayName} (bạn)</span>
              <span className="text-xs text-gray-400 text-right">
                {profileLeague.me.lastWeek
                  ? `${formatLeagueRankDelta(profileLeague.me.rank, profileLeague.me.lastWeek)} · tuần trước #${profileLeague.me.lastWeek.rank} · ${profileLeague.me.lastWeek.weeklyRp} RP`
                  : 'mới'}
              </span>
              <span className="text-xs text-gray-400">{profileLeague.me.weeklyRp} RP</span>
              <span className="text-xs text-gray-400">{profileLeague.me.matchesPlayed} trận</span>
            </div>
          </div>
        )}
      </div>

      {/* Match History */}
      <div className="bg-white/[0.03] border border-white/5 rounded-2xl overflow-hidden">
        <div className="px-4 py-3 border-b border-white/5">
          <h3 className="text-sm font-semibold text-gray-300 flex items-center gap-2">
            <IconList className="w-4 h-4 text-[var(--wc-accent-text)]" /> Lịch sử 20 ván gần nhất
          </h3>
          {/* B-22 + B15 (Đợt 2 chương trình 7/11): lịch sử DO server
              lưu cho mọi chế độ khi ván kết thúc (saveMatchResult ở
              onGameEnd, truy vấn lịch sử không lọc mode). Ván luyện
              bot có HAI đường rời khác nhau, đừng gộp: huỷ ở màn chờ
              ('queue:leave' → abortGame) thì ván mất hẳn, không lưu;
              bấm Bỏ ván TRONG ván ('match:leave' → leaveMatch, xử lý
              như bị loại) thì bot chơi tiếp tới khi ván tàn và kết
              quả VẪN được lưu. Bản cũ của ghi chú này gộp cả hai
              thành "rời giữa chừng = không vào lịch sử" — sai với
              đường Bỏ ván, đã sửa theo code thật. */}
          <p className="text-xs text-gray-400 mt-1">
            Gồm các ván đã kết thúc ở mọi chế độ. Ở ván luyện bot, nếu bạn bấm Bỏ ván giữa chừng, bot sẽ chơi tiếp đến hết ván và kết quả vẫn được ghi vào lịch sử.
          </p>
        </div>
        <div className="divide-y divide-white/5 max-h-[300px] overflow-y-auto">
          {matchHistory.length === 0 ? (
            <p className="text-center text-xs text-gray-400 py-6">Chưa có lịch sử</p>
          ) : (
            matchHistory.map((match) => (
              <div key={match.matchId} className="flex items-center gap-3 px-4 py-2.5">
                <span className="w-6 flex justify-center text-sm font-bold text-gray-400">
                  {match.placement <= 3 ? (
                    <IconMedal className={`w-4 h-4 ${match.placement === 1 ? 'text-yellow-400' : match.placement === 2 ? 'text-slate-300' : 'text-amber-600'}`} />
                  ) : (
                    `#${match.placement}`
                  )}
                </span>
                <div className="flex-1 min-w-0">
                  <p className="text-xs text-gray-300 flex items-center gap-1.5">
                    {match.mode === 'solo_rank' ? (
                      <><IconSwords className="w-3.5 h-3.5 text-[var(--wc-accent-text)]" /> Đấu hạng đơn</>
                    ) : match.mode === 'custom_room' ? (
                      <><IconUsers className="w-3.5 h-3.5 text-violet-300" /> Phòng riêng</>
                    ) : (
                      <><IconBookOpen className="w-3.5 h-3.5 text-amber-300" /> Luyện tập</>
                    )}
                  </p>
                  <p className="text-xs text-gray-400">
                    {new Date(match.endedAt).toLocaleDateString('vi-VN')} · {match.wordsCount} từ
                  </p>
                </div>
                {match.rpDelta !== null && (
                  <span className={`text-xs font-bold ${
                    match.rpDelta > 0 ? 'text-[var(--wc-accent-text)]' : match.rpDelta < 0 ? 'text-red-400' : 'text-gray-400'
                  }`}>
                    {match.rpDelta > 0 ? '+' : ''}{match.rpDelta} RP
                  </span>
                )}
              </div>
            ))
          )}
        </div>
      </div>

      {/* Popup tra nghĩa đầy đủ khi bấm từ trong chuỗi Daily xem lại. */}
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
