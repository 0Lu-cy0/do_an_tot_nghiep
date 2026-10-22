import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import type { AppSettings, PracticeMode } from '../types';
import { useSettings } from '../hooks/useSettings';
import { useAuthStore } from '../stores/useAuthStore';
import { AVATAR_OPTIONS, DEFAULT_AVATAR } from '../lib/avatarOptions';
import AppHeader from '../components/AppHeader';

const SPEEDS: AppSettings['defaultPlaybackSpeed'][] = [0.75, 1, 1.25, 1.5];

export default function SettingsPage() {
  const { settings, updateSettings, resetSettings } = useSettings();

  return (
    <div className="min-h-screen bg-[#0a0a1a] text-white">
      <div className="fixed inset-0 pointer-events-none">
        <div className="absolute top-0 left-1/4 w-96 h-96 bg-violet-600/5 rounded-full blur-[128px]" />
        <div className="absolute bottom-0 right-1/4 w-96 h-96 bg-indigo-600/5 rounded-full blur-[128px]" />
      </div>

      <AppHeader title="Cài đặt" />

      <main className="relative z-10 max-w-2xl mx-auto px-4 sm:px-6 py-8">
        <div className="mb-6">
          <h1 className="text-2xl font-bold text-white mb-1">Cài đặt ứng dụng</h1>
          <p className="text-sm text-white/60">Tùy chỉnh cấu hình luyện tập mặc định cho bài viết của bạn.</p>
        </div>

        <div className="rounded-2xl border border-white/10 bg-[#111122] p-6 space-y-8">
          <Section title="Tài khoản">
            <AccountSection />
          </Section>

          <hr className="border-white/5" />

          <Section title="Âm thanh">
            <Field label="Tốc độ phát mặc định">
              <Segmented
                options={SPEEDS.map((speed) => ({ value: speed, label: `${speed}x` }))}
                value={settings.defaultPlaybackSpeed}
                onChange={(value) => updateSettings({ defaultPlaybackSpeed: value })}
              />
            </Field>
            <Field label={`Âm lượng mặc định ${settings.defaultVolume}%`}>
              <input
                type="range"
                min="0"
                max="100"
                value={settings.defaultVolume}
                onChange={(e) => updateSettings({ defaultVolume: Number(e.target.value) })}
                className="w-full h-1 accent-violet-500 bg-white/10 rounded-full appearance-none cursor-pointer"
              />
            </Field>
            <ToggleRow
              label="Tự phát âm thanh khi chuyển câu"
              checked={settings.autoPlayOnSegmentChange}
              onChange={(checked) => updateSettings({ autoPlayOnSegmentChange: checked })}
            />
          </Section>

          <hr className="border-white/5" />

          <Section title="Chế độ luyện tập">
            <Field label="Chế độ mặc định">
              <Segmented
                options={[
                  { value: 'follow' as PracticeMode, label: 'Gõ theo' },
                  { value: 'dictation' as PracticeMode, label: 'Nghe chép' },
                ]}
                value={settings.defaultMode}
                onChange={(value) => updateSettings({ defaultMode: value })}
              />
            </Field>
            <ToggleRow
              label="Hiện bản dịch mặc định"
              checked={settings.showTranslationDefault}
              onChange={(checked) => updateSettings({ showTranslationDefault: checked })}
            />
            <ToggleRow
              label="Kích hoạt âm thanh bàn phím"
              checked={settings.keyboardSoundEnabled}
              onChange={(checked) => updateSettings({ keyboardSoundEnabled: checked })}
            />
            <ToggleRow
              label="Gợi ý khi di chuột (Nghe chép)"
              checked={settings.allowHoverTipDefault}
              onChange={(checked) => updateSettings({ allowHoverTipDefault: checked })}
            />
          </Section>

          <hr className="border-white/5" />

          <Section title="Hiển thị">
            <Field label="Cỡ chữ văn bản">
              <Segmented
                options={[
                  { value: 'sm' as const, label: 'Nhỏ' },
                  { value: 'md' as const, label: 'Vừa' },
                  { value: 'lg' as const, label: 'Lớn' },
                ]}
                value={settings.fontSize}
                onChange={(value) => updateSettings({ fontSize: value })}
              />
            </Field>
          </Section>

          <div className="pt-4 flex justify-end">
            <button
              onClick={resetSettings}
              className="px-4 py-2 min-h-[44px] rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-white/70 hover:text-white text-sm font-semibold transition-colors"
            >
              Khôi phục mặc định
            </button>
          </div>
        </div>
      </main>
    </div>
  );
}

/**
 * Mục Tài khoản: xem thông tin (email chỉ đọc, tên hiển thị, avatar hiện tại),
 * sửa tên hiển thị + chọn avatar, và đổi mật khẩu ngay trong trang Cài đặt.
 * Chưa đăng nhập → hiện lời mời đăng nhập/đăng ký.
 */
function AccountSection() {
  const isAuthenticated = useAuthStore((s) => s.isAuthenticated);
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

  if (!isAuthenticated || !account) {
    return (
      <div className="space-y-4">
        <p className="text-sm text-white/60">
          Bạn đang dùng chế độ khách. Đăng nhập hoặc tạo tài khoản để xem và chỉnh sửa thông tin cá nhân, đổi avatar và quản lý tài khoản ngay tại đây.
        </p>
        <div className="flex flex-wrap gap-3">
          <Link
            to="/login"
            className="px-4 py-2.5 min-h-[44px] inline-flex items-center rounded-xl bg-gradient-to-r from-violet-600 to-indigo-600 hover:from-violet-500 hover:to-indigo-500 text-white text-sm font-semibold transition-all duration-200 shadow-lg shadow-violet-600/20"
          >
            Đăng nhập
          </Link>
          <Link
            to="/register"
            className="px-4 py-2.5 min-h-[44px] inline-flex items-center rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-white/80 hover:text-white text-sm font-semibold transition-colors"
          >
            Đăng ký
          </Link>
        </div>
      </div>
    );
  }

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
          <div className="grid grid-cols-6 sm:grid-cols-10 gap-2" role="group" aria-labelledby="account-avatar-label">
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

      <hr className="border-white/5" />

      {/* Đổi mật khẩu */}
      <div className="space-y-4">
        <h4 className="text-sm font-semibold text-white/85">Đổi mật khẩu</h4>
        <ChangePasswordForm />
      </div>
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

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="space-y-4">
      <h3 className="text-xs font-bold uppercase tracking-wider text-violet-400">{title}</h3>
      <div className="space-y-4">{children}</div>
    </section>
  );
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="block">
      <div className="text-sm text-white/70 mb-2">{label}</div>
      {children}
    </label>
  );
}

function ToggleRow({
  label,
  checked,
  onChange,
}: {
  label: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
}) {
  return (
    <div className="flex items-center justify-between gap-4 min-h-[44px]">
      <span className="text-sm text-white/70">{label}</span>
      <button
        type="button"
        onClick={() => onChange(!checked)}
        className={`relative inline-flex shrink-0 w-11 h-6 rounded-full p-0.5 transition-colors duration-200 cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-violet-500
          ${checked ? 'bg-violet-500' : 'bg-white/10'}`}
        aria-pressed={checked}
        aria-label={label}
      >
        <span
          className={`inline-block w-5 h-5 rounded-full bg-white shadow transition-transform duration-200
            ${checked ? 'translate-x-5' : 'translate-x-0'}`}
        />
      </button>
    </div>
  );
}

function Segmented<T extends string | number>({
  options,
  value,
  onChange,
}: {
  options: { value: T; label: string }[];
  value: T;
  onChange: (value: T) => void;
}) {
  return (
    <div className="flex rounded-lg bg-white/5 border border-white/10 overflow-hidden">
      {options.map((option) => (
        <button
          key={String(option.value)}
          type="button"
          onClick={() => onChange(option.value)}
          className={`flex-1 px-3 py-2 min-h-[44px] text-xs font-semibold transition-colors ${
            value === option.value
              ? 'bg-violet-500/30 text-violet-200'
              : 'text-white/60 hover:text-white/80 hover:bg-white/5'
          }`}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}
