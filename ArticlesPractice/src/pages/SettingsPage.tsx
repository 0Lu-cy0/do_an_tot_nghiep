import { useEffect, useState, type FormEvent } from 'react';
import { useSettings } from '../hooks/useSettings';
import { useAuthStore } from '../stores/useAuthStore';
import { AVATAR_OPTIONS, DEFAULT_AVATAR } from '../lib/avatarOptions';
import AppHeader from '../components/AppHeader';
import SettingsSections, { SettingsSection, VocabSettingsSection } from '../components/SettingsSections';

export default function SettingsPage() {
  const { settings, updateSettings, resetSettings } = useSettings();

  return (
    <div className="min-h-screen bg-[#0a0a1a] text-white">
      <div className="fixed inset-0 pointer-events-none">
        <div className="absolute top-0 left-1/4 w-96 h-96 bg-violet-600/5 rounded-full blur-[128px]" />
        <div className="absolute bottom-0 right-1/4 w-96 h-96 bg-indigo-600/5 rounded-full blur-[128px]" />
      </div>

      <AppHeader title="Cài đặt" />

      {/* Đợt bố cục 2026-10-26: khung nội dung nới riêng cho trang
          Cài đặt lên 1240px (token --container-wide 1152px dùng chung
          nhiều trang nên không sửa token) — hai rìa màn hình rộng bớt
          trống, các thẻ hai cột có thêm bề ngang để dàn nội dung. */}
      <main className="relative z-10 max-w-[1240px] mx-auto px-4 sm:px-6 py-8">
        <div className="mb-6 max-w-3xl">
          <p className="text-sm text-white/60">Tùy chỉnh cấu hình luyện tập mặc định cho bài viết của bạn.</p>
          {/* Quy ước C5/P1-8, công khai cho người dùng: thanh công cụ ở
              trang luyện tập chỉnh cho buổi hiện tại; trang này (và panel
              chỉnh nhanh) giữ giá trị mặc định cho mọi buổi mới. */}
          <p className="text-xs text-white/40 mt-2">
            Các điều khiển ngay trên trang luyện tập (tốc độ, âm lượng, chế độ…) chỉ áp dụng cho
            buổi đang học. Giá trị tại đây là mặc định, được áp dụng mỗi khi bạn bắt đầu một buổi mới.
          </p>
        </div>

        {/* Bố cục (đợt sắp xếp lại 2026-10-26): <SettingsSections
            variant="page"/> dàn HAI CỘT ĐỘC LẬP — trái: Luyện tập +
            Phím tắt; phải: Âm thanh + Học từ vựng (truyền vào qua
            rightColumnExtra) — mỗi thẻ cao theo nội dung của nó. Nút
            "Khôi phục mặc định" nằm ở CHÂN THẺ Học từ vựng (truyền qua
            footerExtra của VocabSettingsSection): trước đây nó là một
            khối độc lập nằm ngoài thẻ, lơ lửng canh phải ngay dưới thẻ
            trong khoảng trống trước hàng tài khoản nên trông như nút
            của thẻ mà không thuộc thẻ. Tài khoản (ít khi đổi) ở cuối,
            tách thành HAI thẻ độc lập cạnh nhau (Hồ sơ | Đổi mật khẩu)
            thay cho một thẻ full-width bị trống 1/3 phía dưới như
            trước. Panel chỉnh nhanh ở trang Practice vẫn dùng variant
            mặc định (một cột) của cùng component. */}
        <SettingsSections
          settings={settings}
          onUpdate={updateSettings}
          variant="page"
          rightColumnExtra={
            <VocabSettingsSection
              footerExtra={
                <button
                  onClick={resetSettings}
                  className="px-4 py-2 min-h-[44px] rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-white/70 hover:text-white text-sm font-semibold transition-colors"
                >
                  Khôi phục mặc định
                </button>
              }
            />
          }
        />

        <div className="mt-5 grid items-start gap-5 lg:grid-cols-2">
          <SettingsSection title="Hồ sơ" variant="card">
            <ProfileSection />
          </SettingsSection>
          <SettingsSection title="Đổi mật khẩu" variant="card">
            <ChangePasswordForm />
          </SettingsSection>
        </div>
      </main>
    </div>
  );
}

/**
 * Thẻ Hồ sơ (nửa trái của mục Tài khoản cũ): xem thông tin (email chỉ đọc,
 * tên hiển thị, avatar hiện tại) + sửa tên hiển thị và chọn avatar. Đổi mật
 * khẩu là thẻ độc lập đặt cạnh bên (ChangePasswordForm) — từ đợt bố cục
 * 2026-10-26 hai thẻ cao độc lập theo nội dung, thay cho một thẻ chung bị
 * trống dưới cột đổi mật khẩu. Trang Cài đặt nằm sau guard đăng nhập nên
 * mục này chỉ chạy khi đã có tài khoản.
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

  // Trang nằm sau guard đăng nhập nên account luôn có ở đây; chốt null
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
                : 'border-white/10 focus:ring-violet-500'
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
          <div className="text-sm text-white/70 mb-2" id="account-avatar-label">
            Avatar
          </div>
          {/* Số cột avatar tính theo bề rộng THẺ HỒ SƠ (từ đợt bố cục
              2026-10-26 hồ sơ là thẻ ~nửa trang): nút cố định 44px —
              4 cột ở mobile, 8 cột từ sm trở đi. 31 emoji dàn 8 cột
              thành các hàng 8/8/8/7, hết cảnh hàng cuối lẻ đúng 1 emoji
              như khi dàn 10 cột trên bề rộng đầy đủ trước đây. */}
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
                  className={`w-11 h-11 min-w-[44px] min-h-[44px] rounded-xl text-2xl flex items-center justify-center transition-all focus:outline-none focus-visible:ring-2 focus-visible:ring-violet-400 ${
                    selected
                      ? 'bg-violet-500/30 border-2 border-violet-400 ring-2 ring-violet-400/50'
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
            className="px-5 py-2.5 min-h-[44px] rounded-xl bg-gradient-to-r from-violet-600 to-indigo-600 hover:from-violet-500 hover:to-indigo-500 text-white text-sm font-semibold transition-all duration-200 shadow-lg shadow-violet-600/20 disabled:opacity-50 disabled:cursor-not-allowed"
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
    'w-full px-4 py-2.5 min-h-[44px] rounded-xl bg-white/5 border border-white/10 text-white placeholder-white/30 focus:outline-none focus:ring-2 focus:ring-violet-500 focus:border-transparent transition-all';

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
        className="px-5 py-2.5 min-h-[44px] rounded-xl bg-violet-600/15 hover:bg-violet-600/25 border border-violet-500/30 text-violet-200 hover:text-white text-sm font-semibold transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
      >
        {loading ? 'Đang xử lý...' : 'Đổi mật khẩu'}
      </button>
    </form>
  );
}

