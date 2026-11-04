import { useEffect, useState, type FormEvent } from 'react';
import { useSettings } from '../hooks/useSettings';
import { useNavPosition, type NavPosition } from '../hooks/useNavPosition';
import { useAuthStore } from '../stores/useAuthStore';
import { useSettingsModalStore, type SettingsTab } from '../stores/useSettingsModalStore';
import { AVATAR_OPTIONS, DEFAULT_AVATAR } from '../lib/avatarOptions';
import { primaryButtonClassName } from './ui/Button';
import {
  SettingsSection,
  VocabSettingsSection,
  PracticeBehaviorSection,
  TypingDisplaySection,
  AudioSettingsSection,
  ShortcutsSettingsSection,
} from './SettingsSections';

/**
 * SETTINGS-MODAL (2026-11-04): Cài đặt thành MODAL NỔI gom 5 mục —
 * thay trang /settings cuộn dài hai cột độc lập lệch chiều cao (9
 * thẻ rải rác, lỗ trống lớn, khó tìm). User duyệt Cách 1: modal có
 * cột tab mục bên trái, nội dung mục bên phải cuộn độc lập.
 *
 * Ánh xạ nội dung — CHỈ DI CHUYỂN, không đổi hành vi/lưu trữ:
 *  - Tài khoản: thẻ Tài khoản (tóm tắt + Đăng xuất) → Hồ sơ → Đổi
 *    mật khẩu (chuyển nguyên vẹn từ SettingsPage cũ).
 *  - Học tập: VocabSettingsSection (draft + Lưu riêng) → khối hành
 *    vi của mục Chế độ luyện tập.
 *  - Hiển thị: khối hiển thị gõ (TYPING-DISPLAY) → thẻ Giao diện
 *    (vị trí thanh điều hướng).
 *  - Âm thanh: mục Âm thanh nguyên trạng.
 *  - Phím tắt: mục Phím tắt nguyên trạng → thẻ Khôi phục mặc định
 *    (phạm vi app B13, logic handleResetAppSettings của trang cũ).
 *
 * Cả 5 panel luôn mount khi modal mở, panel inactive thì ẩn
 * (hidden) — draft của Học từ vựng/Hồ sơ/Mật khẩu giữ nguyên khi
 * qua lại giữa các tab, như trang cũ mount tất cả cùng lúc. Đóng
 * modal thì unmount (giống rời trang cũ). Khoá cuộn body khi mở;
 * đóng bằng Esc, nút X hoặc bấm ra ngoài backdrop.
 */

const TABS: { id: SettingsTab; label: string; icon: string }[] = [
  { id: 'account', label: 'Tài khoản', icon: '👤' },
  { id: 'learning', label: 'Học tập', icon: '📚' },
  { id: 'display', label: 'Hiển thị', icon: '🖥️' },
  { id: 'audio', label: 'Âm thanh', icon: '🔊' },
  { id: 'shortcuts', label: 'Phím tắt', icon: '⌨️' },
];

export default function SettingsModal() {
  const open = useSettingsModalStore((s) => s.open);
  const tab = useSettingsModalStore((s) => s.tab);
  const setTab = useSettingsModalStore((s) => s.setTab);
  const closeModal = useSettingsModalStore((s) => s.closeModal);
  const { settings, updateSettings } = useSettings();

  // Đóng bằng Esc + khoá cuộn body trong lúc modal mở. Listener ở
  // pha bubble: khi đang GÁN phím tắt, ShortcutBindings bắt phím ở
  // pha capture và stopPropagation — Esc lúc đó là phím được gán,
  // không đóng modal (đúng như hành vi ở trang Cài đặt cũ).
  useEffect(() => {
    if (!open) return;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') closeModal();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [open, closeModal]);

  if (!open) return null;

  const panelClass = (id: SettingsTab) => (tab === id ? 'space-y-4' : 'hidden');

  return (
    <div
      className="fixed inset-0 z-modal flex items-center justify-center bg-black/60 p-2 backdrop-blur-sm sm:p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) closeModal();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Cài đặt"
        className="flex w-full max-w-[1024px] flex-col overflow-hidden rounded-2xl border border-white/10 bg-[var(--surface)] shadow-2xl"
        style={{ height: 'min(760px, calc(100dvh - 4rem))' }}
      >
        <div className="flex shrink-0 items-center justify-between border-b border-white/10 px-5 py-3.5">
          <h2 className="text-base font-semibold text-white">Cài đặt</h2>
          <button
            type="button"
            onClick={closeModal}
            aria-label="Đóng cài đặt"
            className="flex min-h-[44px] w-11 items-center justify-center rounded-lg text-white/60 transition-colors hover:bg-white/10 hover:text-white focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ring)] cursor-pointer"
          >
            <span aria-hidden="true" className="text-lg leading-none">✕</span>
          </button>
        </div>

        <div className="flex min-h-0 flex-1 flex-col md:flex-row">
          <nav
            aria-label="Mục cài đặt"
            role="tablist"
            className="flex shrink-0 gap-1 overflow-x-auto border-b border-white/10 p-2 md:w-[220px] md:flex-col md:overflow-x-visible md:border-b-0 md:border-r md:p-3"
          >
            {TABS.map((item) => {
              const selected = tab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  role="tab"
                  aria-selected={selected}
                  onClick={() => setTab(item.id)}
                  className={`flex min-h-[44px] shrink-0 items-center gap-2.5 whitespace-nowrap rounded-xl px-3 py-2 text-sm font-medium transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ring)] cursor-pointer ${
                    selected
                      ? 'bg-[var(--accent-soft)] text-[var(--accent)]'
                      : 'text-white/60 hover:bg-white/5 hover:text-white'
                  }`}
                >
                  <span aria-hidden="true" className="text-base leading-none">{item.icon}</span>
                  {item.label}
                </button>
              );
            })}
          </nav>

          <div className="min-w-0 flex-1 overflow-y-auto p-4 sm:p-6">
            <div role="tabpanel" data-settings-panel="account" className={panelClass('account')}>
              <SettingsSection
                title="Tài khoản"
                variant="card"
                description="Tài khoản đang đăng nhập trên thiết bị này."
              >
                <AccountSummarySection />
              </SettingsSection>
              <SettingsSection
                title="Hồ sơ"
                variant="card"
                description="Tên hiển thị và avatar dùng trên toàn app, gồm cả hồ sơ game Nối Từ."
              >
                <ProfileSection />
              </SettingsSection>
              <SettingsSection title="Đổi mật khẩu" variant="card">
                <ChangePasswordForm />
              </SettingsSection>
            </div>

            <div role="tabpanel" data-settings-panel="learning" className={panelClass('learning')}>
              <VocabSettingsSection />
              <PracticeBehaviorSection
                settings={settings}
                onUpdate={updateSettings}
                variant="card"
                descriptions
              />
            </div>

            <div role="tabpanel" data-settings-panel="display" className={panelClass('display')}>
              <TypingDisplaySection
                settings={settings}
                onUpdate={updateSettings}
                variant="card"
                descriptions
              />
              <NavPositionSection />
            </div>

            <div role="tabpanel" data-settings-panel="audio" className={panelClass('audio')}>
              <AudioSettingsSection
                settings={settings}
                onUpdate={updateSettings}
                variant="card"
                descriptions
              />
            </div>

            <div role="tabpanel" data-settings-panel="shortcuts" className={panelClass('shortcuts')}>
              <ShortcutsSettingsSection
                settings={settings}
                onUpdate={updateSettings}
                variant="card"
              />
              <AppResetSection />
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

/**
 * Thẻ Giao diện (đợt VỊ TRÍ THANH ĐIỀU HƯỚNG): chọn vị trí thanh
 * điều hướng chính. Đổi vị trí là layout sau lưng đổi ngay (store
 * useNavPosition) — xem trước trực tiếp, không cần nút Lưu.
 * Chuyển nguyên vẹn từ SettingsPage cũ sang tab Hiển thị.
 */
const NAV_POSITION_OPTIONS: { value: NavPosition; label: string; description: string }[] = [
  { value: 'top', label: 'Trên', description: 'Thanh ngang trên cùng, thêm không gian ngang cho nội dung' },
  { value: 'left', label: 'Trái', description: 'Thanh dọc bên trái như bố cục quen thuộc' },
  { value: 'right', label: 'Phải', description: 'Thanh dọc bên phải, gương của bố cục trái' },
];

function NavPositionSection() {
  const { position: navPosition, setPosition: setNavPosition } = useNavPosition();

  return (
    <SettingsSection title="Giao diện" variant="card">
      <div>
        <div className="text-sm text-white/70 mb-2">Vị trí thanh điều hướng</div>
        <p className="text-sm text-white/50 mb-3">
          Chọn nơi đặt thanh điều hướng chính. Thay đổi áp dụng ngay cho mọi trang.
        </p>
        <div className="grid gap-2 sm:grid-cols-3" role="group" aria-label="Vị trí thanh điều hướng">
          {NAV_POSITION_OPTIONS.map((option) => {
            const selected = navPosition === option.value;
            return (
              <button
                key={option.value}
                type="button"
                onClick={() => setNavPosition(option.value)}
                aria-pressed={selected}
                className={`min-h-[44px] rounded-xl border px-4 py-3 text-left transition-all focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ring)] ${
                  selected
                    ? 'bg-[var(--accent-soft)] border-[var(--accent)] text-[var(--accent)]'
                    : 'bg-white/5 border-white/10 text-white/75 hover:bg-white/10 hover:border-white/25'
                }`}
              >
                <span className="block text-sm font-semibold">{option.label}</span>
                <span className="mt-1 block text-xs leading-relaxed text-white/50">{option.description}</span>
              </button>
            );
          })}
        </div>
      </div>
    </SettingsSection>
  );
}

/**
 * Thẻ Khôi phục mặc định của CÀI ĐẶT APP (B13, thiết kế 3.5):
 * phạm vi ghi rõ ngay tại thẻ và resetSettings đặt lại đủ cả ba
 * phần — app_settings (luyện tập/âm thanh/phím tắt), vị trí thanh
 * điều hướng và trạng thái thu/mở sidebar. Cấu hình Học từ vựng
 * lưu trên tài khoản KHÔNG thuộc phạm vi này (thẻ Học từ có nút
 * riêng). Chuyển nguyên vẹn logic handleResetAppSettings của
 * SettingsPage cũ vào tab Phím tắt.
 */
function AppResetSection() {
  const { resetSettings } = useSettings();
  const [appResetDone, setAppResetDone] = useState(false);

  const handleResetAppSettings = () => {
    resetSettings();
    setAppResetDone(true);
  };

  return (
    <SettingsSection title="Khôi phục mặc định" variant="card">
      <p className="text-sm leading-relaxed text-white/55">
        Đặt lại toàn bộ cài đặt lưu trên thiết bị này về mặc định: chế độ luyện tập,
        âm thanh, phím tắt, vị trí thanh điều hướng và trạng thái thu/mở thanh bên.
        Cấu hình Học từ vựng (lưu trên tài khoản) không bị ảnh hưởng.
      </p>
      <div className="flex flex-wrap items-center gap-3">
        <button
          type="button"
          onClick={handleResetAppSettings}
          className="px-4 py-2 min-h-[44px] rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-white/70 hover:text-white text-sm font-semibold transition-colors"
        >
          Khôi phục mặc định
        </button>
        <div aria-live="polite">
          {appResetDone && (
            <span className="inline-block rounded-lg border border-emerald-500/20 bg-emerald-500/10 px-3 py-2 text-sm text-emerald-300">
              Đã khôi phục cài đặt trên thiết bị này về mặc định.
            </span>
          )}
        </div>
      </div>
    </SettingsSection>
  );
}

/**
 * Thẻ Tài khoản (Da-4 chặng 5, H6): BẢN TÓM TẮT HIỂN THỊ của tài
 * khoản đang đăng nhập — avatar, tên hiển thị, email (chỉ đọc, chi
 * tiết sửa ở thẻ Hồ sơ bên cạnh) + hành động Đăng xuất (hành động
 * đã có sẵn của store, cùng đích với nút đăng xuất ở thanh điều
 * hướng). Modal chỉ mở sau đăng nhập nên account luôn có; chốt
 * null chỉ để an toàn kiểu ở lần render đầu.
 */
function AccountSummarySection() {
  const account = useAuthStore((s) => s.account);
  const logout = useAuthStore((s) => s.logout);

  if (!account) return null;

  return (
    <div className="space-y-4">
      <div className="flex items-center gap-4">
        <div
          className="w-14 h-14 shrink-0 rounded-2xl bg-white/5 border border-white/10 flex items-center justify-center text-3xl"
          aria-hidden="true"
        >
          {account.avatar || DEFAULT_AVATAR}
        </div>
        <div className="min-w-0">
          <div className="text-base font-semibold text-white truncate">{account.displayName}</div>
          <div className="text-sm text-white/50 truncate">{account.email}</div>
        </div>
      </div>
      <div>
        <button
          type="button"
          onClick={() => void logout()}
          className="px-4 py-2 min-h-[44px] rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-white/70 hover:text-white text-sm font-semibold transition-colors"
        >
          Đăng xuất
        </button>
      </div>
    </div>
  );
}

/**
 * Thẻ Hồ sơ: xem thông tin (email chỉ đọc, tên hiển thị, avatar
 * hiện tại) + sửa tên hiển thị và chọn avatar. Đổi mật khẩu là thẻ
 * độc lập đặt cạnh bên (ChangePasswordForm). Modal chỉ mở sau
 * đăng nhập nên mục này chỉ chạy khi đã có tài khoản.
 */
function ProfileSection() {
  const account = useAuthStore((s) => s.account);
  const updateProfile = useAuthStore((s) => s.updateProfile);

  const [displayName, setDisplayName] = useState('');
  const [avatar, setAvatar] = useState<string>(DEFAULT_AVATAR);
  const [nameError, setNameError] = useState('');
  const [saveState, setSaveState] = useState<'idle' | 'saving' | 'success' | 'error'>('idle');
  const [saveMessage, setSaveMessage] = useState('');

  // Đồng bộ form mỗi khi đổi tài khoản (đăng nhập/đăng xuất/đổi phiên).
  useEffect(() => {
    if (account) {
      setDisplayName(account.displayName);
      setAvatar(account.avatar || DEFAULT_AVATAR);
      setNameError('');
      setSaveState('idle');
      setSaveMessage('');
    }
    // Chỉ đồng bộ lại khi danh tính tài khoản đổi, không ghi đè khi đang sửa.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [account?.id]);

  // Modal chỉ mở sau đăng nhập nên account luôn có ở đây; chốt null
  // này chỉ để an toàn kiểu khi store chưa kịp nạp phiên ở lần render đầu.
  if (!account) return null;

  const clearSaveStatus = () => {
    if (saveState !== 'idle') {
      setSaveState('idle');
      setSaveMessage('');
    }
  };

  const handleSaveProfile = async (e: FormEvent) => {
    e.preventDefault();
    const trimmed = displayName.trim();
    if (trimmed.length < 2 || trimmed.length > 20) {
      setNameError('Tên hiển thị phải từ 2 đến 20 ký tự.');
      setSaveState('idle');
      setSaveMessage('');
      return;
    }
    setNameError('');
    setSaveState('saving');
    setSaveMessage('');
    const result = await updateProfile({ displayName: trimmed, avatar });
    if (result.ok) {
      setSaveState('success');
      setSaveMessage('Đã lưu thông tin tài khoản.');
    } else {
      setSaveState('error');
      setSaveMessage(result.error || 'Lưu thông tin thất bại. Vui lòng thử lại.');
    }
  };

  return (
    <div className="space-y-6">
      {/* Thông tin hiện tại */}
      <div className="flex items-center gap-4">
        <div
          className="w-16 h-16 shrink-0 rounded-2xl bg-white/5 border border-white/10 flex items-center justify-center text-4xl"
          aria-hidden="true"
        >
          {account.avatar || DEFAULT_AVATAR}
        </div>
        <div className="min-w-0">
          <div className="text-base font-semibold text-white truncate">{account.displayName}</div>
          <div className="text-sm text-white/50 truncate">{account.email}</div>
        </div>
      </div>

      {/* Sửa thông tin + avatar */}
      <form onSubmit={handleSaveProfile} className="space-y-4" noValidate>
        <div>
          <label htmlFor="account-email" className="block text-sm text-white/70 mb-2">
            Email
          </label>
          <input
            id="account-email"
            type="email"
            value={account.email}
            readOnly
            aria-readonly="true"
            className="w-full px-4 py-2.5 min-h-[44px] rounded-xl bg-white/[0.03] border border-white/10 text-white/50 cursor-not-allowed focus:outline-none"
          />
          <p className="mt-1.5 text-xs text-white/40">Email dùng để đăng nhập và không thể thay đổi.</p>
        </div>

        <div>
          <label htmlFor="account-display-name" className="block text-sm text-white/70 mb-2">
            Tên hiển thị
          </label>
          <input
            id="account-display-name"
            type="text"
            value={displayName}
            maxLength={20}
            autoComplete="name"
            onChange={(e) => {
              setDisplayName(e.target.value);
              if (nameError) setNameError('');
              clearSaveStatus();
            }}
            aria-invalid={nameError ? true : undefined}
            aria-describedby={nameError ? 'account-display-name-error' : 'account-display-name-hint'}
            className={`w-full px-4 py-2.5 min-h-[44px] rounded-xl bg-white/5 border text-white placeholder-white/30 focus:outline-none focus:ring-2 focus:border-transparent transition-all ${
              nameError
                ? 'border-red-400/60 focus:ring-red-400'
                : 'border-white/10 focus:ring-[var(--ring)]'
            }`}
          />
          {nameError ? (
            <p id="account-display-name-error" role="alert" className="mt-1.5 text-sm text-red-300">
              {nameError}
            </p>
          ) : (
            <p id="account-display-name-hint" className="mt-1.5 text-xs text-white/40">
              Từ 2 đến 20 ký tự.
            </p>
          )}
        </div>

        <div>
          <div className="text-sm text-white/70" id="account-avatar-label">
            Avatar
          </div>
          <p className="text-xs leading-relaxed text-white/40 mt-1 mb-2">
            Ảnh đại diện hiển thị cạnh tên của bạn trong app và trên bảng xếp hạng.
          </p>
          {/* Số cột avatar tính theo bề rộng THẺ HỒ SƠ trong modal
              (cột nội dung ~700px): nút cố định 44px — 4 cột ở
              mobile, 8 cột từ sm trở đi, như bố cục thẻ cũ. */}
          <div className="grid grid-cols-4 sm:grid-cols-8 gap-2" role="group" aria-labelledby="account-avatar-label">
            {AVATAR_OPTIONS.map((option) => {
              const selected = avatar === option;
              return (
                <button
                  key={option}
                  type="button"
                  onClick={() => {
                    setAvatar(option);
                    clearSaveStatus();
                  }}
                  aria-pressed={selected}
                  aria-label={`Chọn avatar ${option}`}
                  className={`w-11 h-11 min-w-[44px] min-h-[44px] rounded-xl text-2xl flex items-center justify-center transition-all focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ring)] ${
                    selected
                      ? 'bg-[var(--accent-soft)] border-2 border-[var(--accent)] ring-2 ring-[color-mix(in_srgb,var(--accent)_50%,transparent)]'
                      : 'bg-white/5 border border-white/10 hover:bg-white/10 hover:border-white/25'
                  }`}
                >
                  {option}
                </button>
              );
            })}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <button
            type="submit"
            disabled={saveState === 'saving'}
            className={`px-5 py-2.5 min-h-[44px] rounded-xl text-sm font-semibold disabled:opacity-50 disabled:cursor-not-allowed ${primaryButtonClassName}`}
          >
            {saveState === 'saving' ? 'Đang lưu...' : 'Lưu thay đổi'}
          </button>
          <div aria-live="polite">
            {saveState === 'success' && (
              <span className="inline-block px-3 py-2 rounded-lg bg-emerald-500/10 border border-emerald-500/20 text-emerald-300 text-sm">
                {saveMessage}
              </span>
            )}
            {saveState === 'error' && (
              <span className="inline-block px-3 py-2 rounded-lg bg-red-500/10 border border-red-500/20 text-red-300 text-sm">
                {saveMessage}
              </span>
            )}
          </div>
        </div>
      </form>
    </div>
  );
}

function ChangePasswordForm() {
  const changePassword = useAuthStore((s) => s.changePassword);

  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [loading, setLoading] = useState(false);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError('');
    setSuccess('');

    if (newPassword.length < 8) {
      setError('Mật khẩu mới phải có ít nhất 8 ký tự.');
      return;
    }
    if (newPassword !== confirmPassword) {
      setError('Mật khẩu mới và nhập lại mật khẩu mới không khớp.');
      return;
    }

    setLoading(true);
    const result = await changePassword(currentPassword, newPassword);
    setLoading(false);

    if (result.ok) {
      setSuccess('Đổi mật khẩu thành công.');
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
    } else {
      setError(result.error || 'Đổi mật khẩu thất bại. Vui lòng thử lại.');
    }
  };

  const inputClassName =
    'w-full px-4 py-2.5 min-h-[44px] rounded-xl bg-white/5 border border-white/10 text-white placeholder-white/30 focus:outline-none focus:ring-2 focus:ring-[var(--ring)] focus:border-transparent transition-all';

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      {error && (
        <div role="alert" className="px-4 py-3 rounded-xl bg-red-500/10 border border-red-500/20 text-red-300 text-sm">
          {error}
        </div>
      )}
      {success && (
        <div role="status" className="px-4 py-3 rounded-xl bg-emerald-500/10 border border-emerald-500/20 text-emerald-300 text-sm">
          {success}
        </div>
      )}

      <div>
        <label htmlFor="settings-current-password" className="block text-sm text-white/70 mb-2">
          Mật khẩu hiện tại
        </label>
        <input
          id="settings-current-password"
          type="password"
          value={currentPassword}
          onChange={(e) => setCurrentPassword(e.target.value)}
          required
          autoComplete="current-password"
          className={inputClassName}
        />
      </div>

      <div>
        <label htmlFor="settings-new-password" className="block text-sm text-white/70 mb-2">
          Mật khẩu mới
        </label>
        <input
          id="settings-new-password"
          type="password"
          value={newPassword}
          onChange={(e) => setNewPassword(e.target.value)}
          required
          minLength={8}
          autoComplete="new-password"
          placeholder="Tối thiểu 8 ký tự"
          className={inputClassName}
        />
      </div>

      <div>
        <label htmlFor="settings-confirm-password" className="block text-sm text-white/70 mb-2">
          Nhập lại mật khẩu mới
        </label>
        <input
          id="settings-confirm-password"
          type="password"
          value={confirmPassword}
          onChange={(e) => setConfirmPassword(e.target.value)}
          required
          minLength={8}
          autoComplete="new-password"
          className={inputClassName}
        />
      </div>

      <p className="text-xs text-white/40">
        Lưu ý: sau khi đổi mật khẩu, tài khoản sẽ bị đăng xuất trên tất cả các thiết bị khác.
      </p>

      <button
        type="submit"
        disabled={loading}
        className="px-5 py-2.5 min-h-[44px] rounded-xl bg-[var(--accent-soft)] hover:bg-[color-mix(in_srgb,var(--accent)_20%,transparent)] border border-[color-mix(in_srgb,var(--accent)_30%,transparent)] text-[#FFB59F] hover:text-white text-sm font-semibold transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
      >
        {loading ? 'Đang xử lý...' : 'Đổi mật khẩu'}
      </button>
    </form>
  );
}
