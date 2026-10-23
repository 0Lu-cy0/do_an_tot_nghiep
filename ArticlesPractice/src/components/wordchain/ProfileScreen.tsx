/**
 * ProfileScreen — personal stats and match history
 * Spec: FR-13, FR-14, Section 8.1, screen 7
 *
 * Hồ sơ game hiển thị ở đây là hồ sơ theo danh tính hiện tại (khách hoặc
 * hồ sơ liên kết tài khoản — wordChainStore.loadUser quyết định). Chế độ
 * sửa ghi qua POST /api/wordchain/users (store.updateUser): server tự
 * resolve đúng hồ sơ theo phiên và cập nhật display_name/avatar.
 */

import { useEffect, useState } from 'react';
import { useWordChainStore } from '../../stores/wordChainStore';
import { useAuthStore } from '../../stores/useAuthStore';
import { AVATAR_OPTIONS } from '../../lib/avatarOptions';
import RankBadge from './RankBadge';
import {
  IconBookOpen,
  IconCheck,
  IconFlame,
  IconList,
  IconMedal,
  IconPenLine,
  IconPencil,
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
  const updateUser = useWordChainStore((s) => s.updateUser);
  const account = useAuthStore((s) => s.account);

  // Edit-mode state (chỉ áp dụng cho hồ sơ game đang hiển thị)
  const [editing, setEditing] = useState(false);
  const [editName, setEditName] = useState('');
  const [editAvatar, setEditAvatar] = useState('');
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState('');
  const [savedNote, setSavedNote] = useState('');

  useEffect(() => {
    loadLeaderboard();
  }, [loadLeaderboard]);

  if (!user) return null;

  const startEdit = () => {
    setEditName(user.displayName);
    setEditAvatar(user.avatar);
    setFormError('');
    setSavedNote('');
    setEditing(true);
  };

  const cancelEdit = () => {
    setEditing(false);
    setFormError('');
  };

  const handleSave = async () => {
    const trimmed = editName.trim();
    if (trimmed.length < 2 || trimmed.length > 20) {
      setFormError('Tên hiển thị phải từ 2 đến 20 ký tự');
      return;
    }
    setSaving(true);
    setFormError('');
    const result = await updateUser(trimmed, editAvatar);
    setSaving(false);
    if (result.ok) {
      setEditing(false);
      setSavedNote('Đã cập nhật hồ sơ');
      window.setTimeout(() => setSavedNote(''), 3000);
    } else {
      setFormError(result.error || 'Cập nhật hồ sơ thất bại. Vui lòng thử lại.');
    }
  };

  // P2-13 (E14): RP trên màn này chỉ còn MỘT nguồn hiển thị là
  // RankBadge ở thẻ hồ sơ — ô "Hạng hiện tại" trong lưới thống kê này
  // trước đây lặp lại đúng con số RP đó (lớp trùng thứ hai, chưa kể
  // dòng của chính mình trong bảng xếp hạng bên dưới).
  const stats = [
    { label: 'Tổng thắng', value: user.wins, icon: IconTrophy },
    { label: 'Chuỗi thắng', value: user.bestStreak, icon: IconFlame },
    { label: 'Tổng từ đúng', value: user.totalWords, icon: IconPenLine },
  ];

  return (
    <div className="max-w-[var(--wc-container-wide)] mx-auto p-4 space-y-6">
      {/* Profile Card */}
      <div className="bg-gradient-to-br from-[rgb(var(--wc-accent-deep-rgb)/0.3)] to-[rgb(var(--wc-accent2-deep-rgb)/0.2)] border border-[rgb(var(--wc-accent-rgb)/0.2)] rounded-2xl p-6">
        {!editing ? (
          <div className="flex items-center gap-4">
            <span className="text-5xl">{user.avatar}</span>
            <div className="flex-1 min-w-0">
              <h2 className="text-xl font-bold text-white">{user.displayName}</h2>
              {account && (
                <p className="text-xs text-gray-400 mt-0.5 truncate">
                  Hồ sơ game liên kết với tài khoản {account.email}
                </p>
              )}
              <div className="mt-2">
                <RankBadge tier={user.tier} rankName={user.rankName} rp={user.rp} progress={user.progress} size="md" showProgress />
              </div>
              {savedNote && (
                <p className="text-xs text-[var(--wc-accent-text-soft)] mt-2 inline-flex items-center gap-1">
                  <IconCheck className="w-3.5 h-3.5" /> {savedNote}
                </p>
              )}
            </div>
            <button
              type="button"
              onClick={startEdit}
              className="shrink-0 px-3 min-h-[40px] inline-flex items-center gap-1.5 rounded-lg bg-white/5 border border-white/10 text-sm text-gray-200 hover:bg-white/10 transition-colors"
            >
              <IconPencil className="w-4 h-4" /> Chỉnh sửa hồ sơ
            </button>
          </div>
        ) : (
          <div className="space-y-4">
            <div className="flex items-center gap-4">
              <span className="text-5xl">{editAvatar}</span>
              <div className="flex-1">
                <label htmlFor="profile-edit-name" className="block text-xs font-medium text-gray-400 mb-1">
                  Tên hiển thị
                </label>
                <input
                  id="profile-edit-name"
                  type="text"
                  value={editName}
                  onChange={(e) => setEditName(e.target.value)}
                  maxLength={20}
                  autoFocus
                  className="w-full bg-white/5 border border-white/10 rounded-lg px-3 min-h-[40px] text-white placeholder-gray-400 focus:outline-none focus:border-[rgb(var(--wc-accent-text-rgb)/0.6)]"
                  placeholder="Nhập tên hiển thị"
                />
                <p className="text-xs text-gray-400 mt-1">Từ 2 đến 20 ký tự.</p>
              </div>
            </div>

            <div>
              <p className="text-xs font-medium text-gray-400 mb-2">Chọn avatar</p>
              <div className="grid grid-cols-6 sm:grid-cols-8 md:grid-cols-10 gap-1.5" role="group" aria-label="Danh sách avatar">
                {AVATAR_OPTIONS.map((emoji) => (
                  <button
                    key={emoji}
                    type="button"
                    aria-pressed={editAvatar === emoji}
                    aria-label={`Chọn avatar ${emoji}`}
                    onClick={() => setEditAvatar(emoji)}
                    className={`text-2xl p-1.5 rounded-lg transition-colors ${
                      editAvatar === emoji
                        ? 'bg-[rgb(var(--wc-accent-rgb)/0.2)] ring-2 ring-[var(--wc-accent-text)]'
                        : 'hover:bg-white/10'
                    }`}
                  >
                    {emoji}
                  </button>
                ))}
              </div>
            </div>

            {formError && <p className="text-sm text-red-400">{formError}</p>}

            <div className="flex gap-2">
              <button
                type="button"
                onClick={handleSave}
                disabled={saving}
                className="px-4 min-h-[40px] rounded-lg bg-[var(--wc-accent-strong)] text-white text-sm font-medium hover:bg-[var(--wc-accent)] disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
              >
                {saving ? 'Đang lưu...' : 'Lưu thay đổi'}
              </button>
              <button
                type="button"
                onClick={cancelEdit}
                disabled={saving}
                className="px-4 min-h-[40px] rounded-lg bg-white/5 border border-white/10 text-sm text-gray-200 hover:bg-white/10 disabled:opacity-50 transition-colors"
              >
                Hủy
              </button>
            </div>
          </div>
        )}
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

      {/* Match History */}
      <div className="bg-white/[0.03] border border-white/5 rounded-2xl overflow-hidden">
        <div className="px-4 py-3 border-b border-white/5">
          <h3 className="text-sm font-semibold text-gray-300 flex items-center gap-2">
            <IconList className="w-4 h-4 text-[var(--wc-accent-text)]" /> Lịch sử 20 ván gần nhất
          </h3>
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
    </div>
  );
}
