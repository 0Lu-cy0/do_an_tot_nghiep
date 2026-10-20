import { useState, type ReactNode } from 'react';
import type { AppSettings, PracticeMode } from '../types';
import { useSettings } from '../hooks/useSettings';
import { useAuthStore } from '../stores/useAuthStore';
import AppHeader from '../components/AppHeader';
import ChangePasswordModal from '../components/ChangePasswordModal';

const SPEEDS: AppSettings['defaultPlaybackSpeed'][] = [0.75, 1, 1.25, 1.5];

export default function SettingsPage() {
  const { settings, updateSettings, resetSettings } = useSettings();
  const isAuthenticated = useAuthStore((s) => s.isAuthenticated);
  const account = useAuthStore((s) => s.account);
  const [showChangePassword, setShowChangePassword] = useState(false);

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

          <hr className="border-white/5" />

          <Section title="Tài khoản & bảo mật">
            {isAuthenticated ? (
              <>
                <p className="text-sm text-white/60">
                  Bạn đang đăng nhập{account?.email ? <> bằng email <span className="text-white/85">{account.email}</span></> : ''}. Đổi mật khẩu định kỳ để bảo vệ tài khoản.
                </p>
                <button
                  type="button"
                  onClick={() => setShowChangePassword(true)}
                  className="px-4 py-2.5 min-h-[44px] rounded-xl bg-violet-600/15 hover:bg-violet-600/25 border border-violet-500/30 text-violet-200 hover:text-white text-sm font-semibold transition-colors"
                >
                  Đổi mật khẩu
                </button>
              </>
            ) : (
              <p className="text-sm text-white/60">
                Bạn đang dùng chế độ khách. Hãy đăng nhập bằng tài khoản đã đăng ký để có thể đổi mật khẩu.
              </p>
            )}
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

      <ChangePasswordModal
        isOpen={showChangePassword}
        onClose={() => setShowChangePassword(false)}
      />
    </div>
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
