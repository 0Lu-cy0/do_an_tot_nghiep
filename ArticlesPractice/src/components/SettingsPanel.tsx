import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { AppSettings, PracticeMode } from '../types';
import ChangePasswordModal from './ChangePasswordModal';

interface SettingsPanelProps {
  isOpen: boolean;
  settings: AppSettings;
  onUpdate: (partial: Partial<AppSettings>) => void;
  onReset: () => void;
  onClose: () => void;
}

const SPEEDS: AppSettings['defaultPlaybackSpeed'][] = [0.75, 1, 1.25, 1.5];

export default function SettingsPanel({
  isOpen,
  settings,
  onUpdate,
  onReset,
  onClose,
}: SettingsPanelProps) {
  const [showChangePassword, setShowChangePassword] = useState(false);
  const panelRef = useRef<HTMLElement>(null);

  // Khi đóng (UI-05): inert + aria-hidden để không Tab vào được phần tử vô hình;
  // đóng bằng phím Escape khi đang mở.
  useEffect(() => {
    if (panelRef.current) {
      (panelRef.current as HTMLElement & { inert?: boolean }).inert = !isOpen;
    }
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose]);

  return (
    <>
      <div
        onClick={onClose}
        aria-hidden="true"
        className={`fixed inset-0 z-modal-backdrop bg-black/40 backdrop-blur-[2px] transition-opacity duration-300 ${
          isOpen ? 'opacity-100 pointer-events-auto' : 'opacity-0 pointer-events-none'
        }`}
      />
      <aside
        ref={panelRef}
        role="dialog"
        aria-modal="false"
        aria-label="Cài đặt luyện tập"
        aria-hidden={!isOpen}
        className={`fixed top-0 right-0 z-modal h-full w-full max-w-[320px] bg-[#111122] border-l border-white/10 shadow-2xl shadow-black/40 transition-all duration-300 ease-out ${
          isOpen ? 'translate-x-0 visible' : 'translate-x-full invisible'
        }`}
      >
        <div className="h-full flex flex-col">
          <div className="flex items-center justify-between px-5 py-4 border-b border-white/10">
            <h2 className="text-lg font-semibold text-white">Cài đặt</h2>
            <button
              onClick={onClose}
              aria-label="Đóng cài đặt"
              className="w-11 h-11 min-w-[44px] min-h-[44px] rounded-lg bg-white/5 hover:bg-white/10 text-white/70 hover:text-white transition-colors flex items-center justify-center"
              title="Đóng"
            >
              ✕
            </button>
          </div>

          <div className="flex-1 overflow-y-auto px-5 py-5 space-y-7">
            <Section title="Âm thanh">
              <Field label="Tốc độ mặc định">
                <Segmented
                  options={SPEEDS.map((speed) => ({ value: speed, label: `${speed}x` }))}
                  value={settings.defaultPlaybackSpeed}
                  onChange={(value) => onUpdate({ defaultPlaybackSpeed: value })}
                />
              </Field>
              <Field label={`Âm lượng mặc định ${settings.defaultVolume}%`}>
                <input
                  type="range"
                  min="0"
                  max="100"
                  value={settings.defaultVolume}
                  onChange={(e) => onUpdate({ defaultVolume: Number(e.target.value) })}
                  className="w-full h-1 accent-violet-500 bg-white/10 rounded-full appearance-none cursor-pointer"
                />
              </Field>
              <ToggleRow
                label="Tự phát âm thanh khi đổi câu"
                checked={settings.autoPlayOnSegmentChange}
                onChange={(checked) => onUpdate({ autoPlayOnSegmentChange: checked })}
              />
            </Section>

            <Section title="Luyện tập">
              <Field label="Chế độ mặc định">
                <Segmented
                  options={[
                    { value: 'follow' as PracticeMode, label: 'Gõ theo' },
                    { value: 'dictation' as PracticeMode, label: 'Nghe chép' },
                  ]}
                  value={settings.defaultMode}
                  onChange={(value) => onUpdate({ defaultMode: value })}
                />
              </Field>
              <ToggleRow
                label="Hiện dịch mặc định"
                checked={settings.showTranslationDefault}
                onChange={(checked) => onUpdate({ showTranslationDefault: checked })}
              />
              <ToggleRow
                label="Âm thanh bàn phím"
                checked={settings.keyboardSoundEnabled}
                onChange={(checked) => onUpdate({ keyboardSoundEnabled: checked })}
              />
              <ToggleRow
                label="Gợi ý khi di chuột (Nghe chép)"
                checked={settings.allowHoverTipDefault}
                onChange={(checked) => onUpdate({ allowHoverTipDefault: checked })}
              />
            </Section>

            <Section title="Hiển thị">
              <Field label="Cỡ chữ">
                <Segmented
                  options={[
                    { value: 'sm' as const, label: 'Nhỏ' },
                    { value: 'md' as const, label: 'Vừa' },
                    { value: 'lg' as const, label: 'Lớn' },
                  ]}
                  value={settings.fontSize}
                  onChange={(value) => onUpdate({ fontSize: value })}
                />
              </Field>
            </Section>
          </div>

          <div className="p-5 border-t border-white/10 space-y-3">
            <button
              onClick={() => setShowChangePassword(true)}
              className="w-full px-4 py-2.5 min-h-[44px] rounded-xl bg-violet-600/15 hover:bg-violet-600/25 border border-violet-500/30 text-violet-200 hover:text-white text-sm font-semibold transition-colors"
            >
              Đổi mật khẩu
            </button>
            <button
              onClick={onReset}
              className="w-full px-4 py-2.5 min-h-[44px] rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-white/70 hover:text-white text-sm font-semibold transition-colors"
            >
              Khôi phục mặc định
            </button>
          </div>
        </div>
      </aside>
      <ChangePasswordModal
        isOpen={showChangePassword}
        onClose={() => setShowChangePassword(false)}
      />
    </>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section>
      <h3 className="text-xs font-bold uppercase tracking-wider text-violet-300 mb-4">{title}</h3>
      <div className="space-y-4">{children}</div>
    </section>
  );
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="block">
      <div className="text-sm text-white/65 mb-2">{label}</div>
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
      <span className="text-sm text-white/65">{label}</span>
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
          className={`flex-1 px-2 py-2 min-h-[44px] text-xs font-semibold transition-colors ${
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
