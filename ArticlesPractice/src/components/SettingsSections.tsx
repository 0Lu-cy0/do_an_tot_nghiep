import type { ReactNode } from 'react';
import type { AppSettings, PracticeMode } from '../types';

/**
 * P1-8: Khối cài đặt luyện tập DÙNG CHUNG cho trang Cài đặt (SettingsPage)
 * và panel chỉnh nhanh (SettingsPanel) — trước đây hai nơi nhân đôi gần như
 * toàn bộ markup và đã lệch nhau (cùng một setting hai tên gọi, màu tiêu đề
 * mục khác nhau). Từ nay tên gọi + thứ tự + màu sắc chỉ định nghĩa tại đây.
 *
 * Quy ước công khai với người dùng (hiện thành chú thích ở cả hai nơi):
 * điều khiển ngay trên thanh công cụ của trang luyện tập chỉ áp dụng cho
 * buổi hiện tại; các giá trị ở đây là MẶC ĐỊNH, áp dụng mỗi khi bắt đầu
 * một buổi luyện mới.
 *
 * Thứ tự khối theo tần suất sử dụng: Chế độ luyện tập (đổi hằng ngày) →
 * Âm thanh → Hiển thị (hiếm khi đổi). Mục Tài khoản (hiếm nhất) chỉ có ở
 * trang Cài đặt, đặt sau khối này.
 */

const SPEEDS: AppSettings['defaultPlaybackSpeed'][] = [0.75, 1, 1.25, 1.5];

interface SettingsSectionsProps {
  settings: AppSettings;
  onUpdate: (partial: Partial<AppSettings>) => void;
}

export default function SettingsSections({ settings, onUpdate }: SettingsSectionsProps) {
  return (
    <div className="space-y-8">
      <SettingsSection title="Chế độ luyện tập">
        <SettingsField label="Chế độ mặc định">
          <SettingsSegmented
            options={[
              { value: 'follow' as PracticeMode, label: 'Gõ theo' },
              { value: 'dictation' as PracticeMode, label: 'Nghe chép' },
            ]}
            value={settings.defaultMode}
            onChange={(value) => onUpdate({ defaultMode: value })}
          />
        </SettingsField>
        <SettingsToggleRow
          label="Hiện bản dịch mặc định"
          checked={settings.showTranslationDefault}
          onChange={(checked) => onUpdate({ showTranslationDefault: checked })}
        />
        <SettingsToggleRow
          label="Gợi ý khi di chuột (Nghe chép)"
          checked={settings.allowHoverTipDefault}
          onChange={(checked) => onUpdate({ allowHoverTipDefault: checked })}
        />
        <SettingsToggleRow
          label="Kích hoạt âm thanh bàn phím"
          checked={settings.keyboardSoundEnabled}
          onChange={(checked) => onUpdate({ keyboardSoundEnabled: checked })}
        />
        {/* PM-01: công tắc "Gõ cả dấu câu" — user yêu cầu BẮT BUỘC có
            mô tả chi tiết ngay dưới công tắc (khối chữ ngay sau đây),
            vì tên công tắc trơ không nói được hệ quả lên điểm số. */}
        <SettingsToggleRow
          label="Gõ cả dấu câu"
          checked={settings.punctuationMode}
          onChange={(checked) => onUpdate({ punctuationMode: checked })}
        />
        <div className="rounded-xl bg-white/[0.03] border border-white/5 px-4 py-3 text-[13px] leading-relaxed text-white/55 space-y-2">
          <p>
            <span className="font-semibold text-white/85">Tắt (mặc định):</span>{' '}
            dấu câu và số được tự động điền sẵn — bạn chỉ cần gõ chữ cái và dấu cách.
            Điểm chính xác chỉ tính trên phần chữ, không tính dấu câu.
          </p>
          <p>
            <span className="font-semibold text-white/85">Bật:</span>{' '}
            bạn phải tự gõ cả dấu câu ở cuối từ — dấu phẩy (,), dấu chấm (.),
            dấu chấm hỏi (?), dấu chấm than (!), dấu hai chấm (:), dấu chấm phẩy
            (;) và dấu ngoặc kép đóng (&quot;). Từ chỉ được tính đúng khi gõ đủ
            cả dấu câu, nên điểm chính xác và tốc độ sẽ khắt khe hơn.
          </p>
          <p>
            Số và ký hiệu như $, % vẫn được tự động điền ở cả hai chế độ.
            Thay đổi áp dụng từ bài luyện tiếp theo — bài đang gõ dở vẫn giữ
            chế độ cũ cho tới khi hoàn thành.
          </p>
        </div>
      </SettingsSection>

      <SettingsSection title="Âm thanh">
        <SettingsField label="Tốc độ phát mặc định">
          <SettingsSegmented
            options={SPEEDS.map((speed) => ({ value: speed, label: `${speed}x` }))}
            value={settings.defaultPlaybackSpeed}
            onChange={(value) => onUpdate({ defaultPlaybackSpeed: value })}
          />
        </SettingsField>
        <SettingsField label="Chế độ phát mặc định">
          <SettingsSegmented
            options={[
              { value: 'continuous' as const, label: 'Liền mạch' },
              { value: 'segmented' as const, label: 'Tách câu' },
            ]}
            value={settings.audioModeDefault}
            onChange={(value) => onUpdate({ audioModeDefault: value })}
          />
        </SettingsField>
        <SettingsField label={`Âm lượng mặc định ${settings.defaultVolume}%`}>
          <input
            type="range"
            min="0"
            max="100"
            value={settings.defaultVolume}
            onChange={(e) => onUpdate({ defaultVolume: Number(e.target.value) })}
            className="w-full h-1 accent-violet-500 bg-white/10 rounded-full appearance-none cursor-pointer"
          />
        </SettingsField>
        <SettingsToggleRow
          label="Tự phát âm thanh khi chuyển câu"
          checked={settings.autoPlayOnSegmentChange}
          onChange={(checked) => onUpdate({ autoPlayOnSegmentChange: checked })}
        />
      </SettingsSection>

      <SettingsSection title="Hiển thị">
        <SettingsField label="Cỡ chữ văn bản">
          <SettingsSegmented
            options={[
              { value: 'sm' as const, label: 'Nhỏ' },
              { value: 'md' as const, label: 'Vừa' },
              { value: 'lg' as const, label: 'Lớn' },
            ]}
            value={settings.fontSize}
            onChange={(value) => onUpdate({ fontSize: value })}
          />
        </SettingsField>
      </SettingsSection>
    </div>
  );
}

export function SettingsSection({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="space-y-4">
      <h3 className="text-xs font-bold uppercase tracking-wider text-violet-400">{title}</h3>
      <div className="space-y-4">{children}</div>
    </section>
  );
}

export function SettingsField({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="block">
      <div className="text-sm text-white/70 mb-2">{label}</div>
      {children}
    </label>
  );
}

export function SettingsToggleRow({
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

export function SettingsSegmented<T extends string | number>({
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
