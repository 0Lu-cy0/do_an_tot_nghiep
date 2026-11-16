import { useEffect, useState, type ReactNode } from 'react';
import { Radio } from '@base-ui/react/radio';
import { RadioGroup } from '@base-ui/react/radio-group';
import { toast } from 'sonner';
import { primaryButtonClassName } from './ui/Button';
import Skeleton from './ui/Skeleton';
import type { AppSettings, KeySoundSkin, PracticeMode, ShortcutActionId, TypingDisplaySettings } from '../types';
import { DEFAULT_TYPING_DISPLAY } from '../hooks/useSettings';
import { keyGainScale } from '../utils/audioLevels';
import { previewKeySkin } from '../utils/keySound';
import {
  DEFAULT_SHORTCUTS,
  SHORTCUT_ACTIONS,
  chordFromEvent,
  findShortcutConflict,
  formatChord,
} from '../utils/shortcuts';
import {
  getVocabSettings,
  updateVocabSettings,
  DEFAULT_VOCAB_SETTINGS,
  type VocabSettings,
} from '../services/vocab';
import { useVocabStore } from '../stores/useVocabStore';
import AdvancePauseSelect from './vocab/AdvancePauseSelect';
// ĐỢT 2 — RÀ SOÁT UI/UX (P9): hex của swatch màu chữ nền lấy từ NGUỒN
// DUY NHẤT TYPING_BASE_COLOR_HEX (trước khai trùng với TypingArea)
import { TYPING_BASE_COLOR_HEX } from '../lib/typingDisplayColors';

/**
 * P1-8: Khối cài đặt luyện tập DÙNG CHUNG cho modal Cài đặt
 * (SettingsModal) và panel chỉnh nhanh (SettingsPanel) — trước đây
 * hai nơi nhân đôi gần như toàn bộ markup và đã lệch nhau (cùng một
 * setting hai tên gọi, màu tiêu đề mục khác nhau). Từ nay tên gọi +
 * thứ tự + màu sắc chỉ định nghĩa tại đây.
 *
 * Quy ước công khai với người dùng (hiện thành chú thích ở cả hai nơi):
 * điều khiển ngay trên thanh công cụ của trang luyện tập chỉ áp dụng cho
 * buổi hiện tại; các giá trị ở đây là MẶC ĐỊNH, áp dụng mỗi khi bắt
 * một buổi luyện mới.
 *
 * Thứ tự khối theo tần suất sử dụng: Chế độ luyện tập (đổi hằng ngày) →
 * Âm thanh → Phím tắt — thống nhất ở cả modal và panel (đợt sắp xếp
 * lại bố cục 2026-10-26). "Hiển thị" (cỡ chữ + bộ tuỳ chỉnh hiển thị
 * luyện gõ TYPING-DISPLAY 2026-11-04): ở PANEL nó không thành mục
 * riêng mà nằm ở cuối mục Chế độ luyện tập sau dải phân cách; ở
 * MODAL nó là tab riêng nên khối hiển thị gõ được xuất riêng
 * (TypingDisplaySection) và khối hành vi luyện tập cũng xuất riêng
 * (PracticeBehaviorSection) — xem SETTINGS-MODAL 2026-11-04. Mục
 * Học từ vựng + Tài khoản chỉ có ở modal Cài đặt.
 */

const SPEEDS: AppSettings['defaultPlaybackSpeed'][] = [0.75, 1, 1.25, 1.5];

interface SettingsBlockProps {
  settings: AppSettings;
  onUpdate: (partial: Partial<AppSettings>) => void;
  /**
   * Cách trình bày của section bọc ngoài:
   * - 'plain' (mặc định): mục trần trong cột dọc — ngăn kéo chỉnh
   *   nhanh 320px ở trang Practice dùng bản này.
   * - 'card': thẻ độc lập nền --surface — modal Cài đặt dùng bản này.
   */
  variant?: 'plain' | 'card';
  /**
   * Da-4 chặng 5 (H6): hiện mô tả một dòng cho từng điều khiển +
   * từng nhóm. Modal Cài đặt bật (kế thừa trang Cài đặt cũ); panel
   * chỉnh nhanh không truyền → không hiện, để ngăn kéo khỏi phình.
   */
  descriptions?: boolean;
}

type SettingsSectionsProps = SettingsBlockProps;

/**
 * Nhóm HÀNH VI luyện tập của mục "Chế độ luyện tập": chế độ mặc
 * định, hiện bản dịch, gợi ý di chuột, tiếng bàn phím, công tắc
 * "Gõ cả dấu câu" + hộp giải thích. Tách riêng từ practiceSection
 * cũ để tab Học tập của modal dùng độc lập với tab Hiển thị
 * (SETTINGS-MODAL 2026-11-04).
 */
function PracticeBehaviorControls({ settings, onUpdate, descriptions = false }: SettingsBlockProps) {
  const d = (text: string) => (descriptions ? text : undefined);
  // Đợt bố cục 2026-10-26: chi tiết giải thích "Gõ cả dấu câu" mặc
  // định thu gọn — phần luôn hiện chỉ còn tóm tắt 2 dòng (xem dưới).
  const [punctHelpOpen, setPunctHelpOpen] = useState(false);

  return (
    <>
      <SettingsField label="Chế độ mặc định" description={d('Chế độ được chọn sẵn khi bạn mở một bài luyện.')}>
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
        description={d('Hiện dòng dịch tiếng Việt dưới mỗi câu ngay khi bắt đầu buổi.')}
        checked={settings.showTranslationDefault}
        onChange={(checked) => onUpdate({ showTranslationDefault: checked })}
      />
      <SettingsToggleRow
        label="Gợi ý khi di chuột (Nghe chép)"
        description={d('Ở chế độ Nghe chép, di chuột lên một từ để xem gợi ý của từ đó.')}
        checked={settings.allowHoverTipDefault}
        onChange={(checked) => onUpdate({ allowHoverTipDefault: checked })}
      />
      <SettingsToggleRow
        label="Kích hoạt âm thanh bàn phím"
        description={d('Phát tiếng gõ phím mỗi khi bạn gõ trong buổi luyện.')}
        checked={settings.keyboardSoundEnabled}
        onChange={(checked) => onUpdate({ keyboardSoundEnabled: checked })}
      />
      {/* PM-01: công tắc "Gõ cả dấu câu" — user yêu cầu BẮT BUỘC có
          mô tả chi tiết ngay dưới công tắc (khối chữ ngay sau đây),
          vì tên công tắc trơ không nói được hệ quả lên điểm số.
          Đợt bố cục 2026-10-26: khối luôn hiện rút còn tóm tắt 2
          dòng; toàn văn 3 đoạn giữ nguyên trong "Tìm hiểu thêm"
          thu/mở (mặc định đóng) — trước đây hộp luôn hiện ngốn
          ~250px ở cả trang lẫn panel. */}
      <SettingsToggleRow
        label="Gõ cả dấu câu"
        checked={settings.punctuationMode}
        onChange={(checked) => onUpdate({ punctuationMode: checked })}
      />
      <div className="rounded-xl bg-white/[0.03] border border-white/5 px-4 py-3">
        <p className="text-[13px] leading-relaxed text-white/55">
          <span className="font-semibold text-white/85">Tắt (mặc định):</span>{' '}
          dấu câu và số được điền sẵn — điểm chỉ tính phần chữ.{' '}
          <span className="font-semibold text-white/85">Bật:</span>{' '}
          bạn tự gõ cả dấu câu ở cuối từ, điểm khắt khe hơn.
        </p>
        {/* ĐỢT 2 — RÀ SOÁT UI/UX (P4): hover của liên kết nhấn dùng token --accent-bright thay hex tint sáng chép tay */}
        <button
          type="button"
          onClick={() => setPunctHelpOpen((open) => !open)}
          aria-expanded={punctHelpOpen}
          className="mt-1 inline-flex min-h-[40px] items-center gap-1.5 rounded-lg text-[13px] font-medium text-[var(--accent)] transition-colors hover:text-[var(--accent-bright)] focus:outline-hidden focus-visible:ring-2 focus-visible:ring-[var(--ring)] cursor-pointer"
        >
          <span>Tìm hiểu thêm</span>
          <span aria-hidden="true" className={`text-white/40 transition-transform duration-200 ${punctHelpOpen ? 'rotate-180' : ''}`}>▾</span>
        </button>
        {punctHelpOpen && (
          <div className="space-y-2 text-[13px] leading-relaxed text-white/55">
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
        )}
      </div>
    </>
  );
}

/**
 * Nhóm HIỂN THỊ GÕ (bộ TYPING-DISPLAY 2026-11-04): cỡ chữ văn bản
 * (field cũ fontSize) + kiểu chữ, màu chữ nền, độ rõ/độ đậm —
 * object lồng typingDisplay. Tách riêng để tab Hiển thị của modal
 * dùng độc lập; panel vẫn chèn nhóm này ở cuối mục Chế độ luyện
 * tập sau dải phân cách như cũ.
 */
function TypingDisplayControls({ settings, onUpdate, descriptions = false }: SettingsBlockProps) {
  const d = (text: string) => (descriptions ? text : undefined);
  // TYPING-DISPLAY: bộ tuỳ chỉnh hiển thị luyện gõ là object lồng —
  // merge phòng thủ với mặc định trước khi đọc/ghi từng khoá, để cài
  // đặt đã lưu thiếu khoá (hoặc chưa từng có) vẫn hiện đúng nấc và
  // mỗi lần đổi chỉ ghi đè đúng khoá đó trên nền đã merge đủ.
  const typingDisplay: TypingDisplaySettings = {
    ...DEFAULT_TYPING_DISPLAY,
    ...settings.typingDisplay,
  };
  const updateTypingDisplay = (partial: Partial<TypingDisplaySettings>) =>
    onUpdate({ typingDisplay: { ...typingDisplay, ...partial } });

  return (
    <>
      <SettingsField label="Cỡ chữ văn bản" description={d('Cỡ chữ của câu luyện trên trang luyện tập; dòng dịch tự to theo cùng nấc.')}>
        <SettingsSegmented
          options={[
            { value: 'sm' as const, label: 'Nhỏ' },
            { value: 'md' as const, label: 'Vừa' },
            { value: 'lg' as const, label: 'Lớn' },
            { value: 'xl' as const, label: 'Rất lớn' },
          ]}
          value={settings.fontSize}
          onChange={(value) => onUpdate({ fontSize: value })}
        />
      </SettingsField>
      <SettingsField label="Kiểu chữ" description={d('Phông chữ của câu luyện trong vùng gõ.')}>
        <SettingsSegmented
          options={[
            { value: 'georgia' as const, label: 'Georgia' },
            { value: 'lora' as const, label: 'Lora' },
            { value: 'sans' as const, label: 'Inter' },
            { value: 'mono' as const, label: 'Mono' },
          ]}
          value={typingDisplay.font}
          onChange={(value) => updateTypingDisplay({ font: value })}
        />
      </SettingsField>
      <SettingsField label="Màu chữ nền" description={d('Màu của phần chữ chưa mang trạng thái đúng/sai. Màu đúng, sai và cảnh báo hoa/thường luôn giữ nguyên để bạn đọc được phản hồi.')}>
        <SettingsColorSwatches
          options={[
            { value: 'white' as const, label: 'Trắng', hex: TYPING_BASE_COLOR_HEX.white },
            { value: 'warm' as const, label: 'Ấm', hex: TYPING_BASE_COLOR_HEX.warm },
            { value: 'silver' as const, label: 'Bạc', hex: TYPING_BASE_COLOR_HEX.silver },
            { value: 'ice' as const, label: 'Băng', hex: TYPING_BASE_COLOR_HEX.ice },
          ]}
          value={typingDisplay.baseColor}
          onChange={(value) => updateTypingDisplay({ baseColor: value })}
        />
      </SettingsField>
      <SettingsField label="Độ rõ chữ chưa gõ" description={d('Độ rõ của từng ký tự chưa gõ — áp như nhau ở câu đang luyện và các câu sắp tới.')}>
        <SettingsSegmented
          options={[
            { value: 35 as const, label: '35%' },
            { value: 50 as const, label: '50%' },
            { value: 65 as const, label: '65%' },
            { value: 80 as const, label: '80%' },
          ]}
          value={typingDisplay.pendingOpacity}
          onChange={(value) => updateTypingDisplay({ pendingOpacity: value })}
        />
      </SettingsField>
      <SettingsField label="Độ đậm từ đang gõ" description={d('Độ đậm của từ đang gõ — giúp mắt bám theo vị trí gõ hiện tại.')}>
        <SettingsSegmented
          options={[
            { value: 'normal' as const, label: 'Thường' },
            { value: 'medium' as const, label: 'Vừa' },
            { value: 'bold' as const, label: 'Đậm' },
          ]}
          value={typingDisplay.activeWeight}
          onChange={(value) => updateTypingDisplay({ activeWeight: value })}
        />
      </SettingsField>
      <SettingsField label="Độ rõ câu đã gõ" description={d('Độ rõ của các câu đã hoàn thành ở phía trên.')}>
        <SettingsSegmented
          options={[
            { value: 30 as const, label: '30%' },
            { value: 45 as const, label: '45%' },
            { value: 60 as const, label: '60%' },
            { value: 75 as const, label: '75%' },
          ]}
          value={typingDisplay.completedOpacity}
          onChange={(value) => updateTypingDisplay({ completedOpacity: value })}
        />
      </SettingsField>
      <SettingsField label="Độ đậm chữ đã gõ" description={d('Độ đậm của phần chữ đã gõ xong — chỉ đổi đậm nhạt, màu đúng/sai giữ nguyên.')}>
        <SettingsSegmented
          options={[
            { value: 'normal' as const, label: 'Thường' },
            { value: 'medium' as const, label: 'Vừa' },
            { value: 'bold' as const, label: 'Đậm' },
          ]}
          value={typingDisplay.completedWeight}
          onChange={(value) => updateTypingDisplay({ completedWeight: value })}
        />
      </SettingsField>
    </>
  );
}

/** Mục "Chế độ luyện tập" CHỈ gồm nhóm hành vi — tab Học tập của
 *  modal Cài đặt dùng bản này (nhóm hiển thị gõ đã sang tab riêng). */
export function PracticeBehaviorSection(props: SettingsBlockProps) {
  const { variant = 'plain', descriptions = false } = props;
  const d = (text: string) => (descriptions ? text : undefined);
  return (
    <SettingsSection
      title="Chế độ luyện tập"
      variant={variant}
      description={d('Giá trị mặc định cho mỗi buổi luyện mới — chỉnh ngay trên trang luyện chỉ áp cho buổi hiện tại.')}
    >
      <PracticeBehaviorControls {...props} />
    </SettingsSection>
  );
}

/** Mục "Hiển thị" gồm riêng nhóm hiển thị gõ — tab Hiển thị của
 *  modal Cài đặt dùng bản này. */
export function TypingDisplaySection(props: SettingsBlockProps) {
  const { variant = 'plain' } = props;
  return (
    <SettingsSection title="Hiển thị" variant={variant}>
      <TypingDisplayControls {...props} />
    </SettingsSection>
  );
}

/** Mục "Âm thanh" nguyên trạng (gói âm thanh theo kênh) — dùng độc
 *  lập cho tab Âm thanh của modal và cho panel chỉnh nhanh. */
export function AudioSettingsSection({ settings, onUpdate, variant = 'plain', descriptions = false }: SettingsBlockProps) {
  const d = (text: string) => (descriptions ? text : undefined);
  // Gói âm thanh: vùng "Chi tiết theo kênh" mặc định đóng cho gọn,
  // mở ra mới thấy kênh phát âm từ / tiếng phím / hiệu ứng.
  const [audioDetailsOpen, setAudioDetailsOpen] = useState(false);

  return (
    <SettingsSection
      title="Âm thanh"
      variant={variant}
      description={d('Âm lượng và tốc độ mặc định; mức TỔNG nhân với từng kênh trong phần chi tiết bên dưới.')}
    >
      {/* Gói âm thanh theo kênh: TỔNG nhân với từng kênh bên dưới.
          Kênh bài viết là hai control quen thuộc (âm lượng/tốc độ
          mặc định cũ) — giữ nguyên field và vị trí, chỉ làm rõ nhãn. */}
      <SettingsSliderRow
        label={`Âm lượng tổng ${settings.masterVolume}%`}
        description={d('Âm lượng chung, nhân với âm lượng của từng kênh.')}
        value={settings.masterVolume}
        min={0}
        max={100}
        step={1}
        onChange={(value) => onUpdate({ masterVolume: value })}
      />
      <SettingsSliderRow
        label={`Tốc độ tổng ${formatSpeed(settings.masterSpeed)}`}
        description={d('Tốc độ chung, nhân với tốc độ của từng kênh.')}
        value={settings.masterSpeed}
        min={0.5}
        max={2}
        step={0.05}
        onChange={(value) => onUpdate({ masterSpeed: value })}
      />
      <SettingsField label="Tốc độ bài viết" description={d('Tốc độ phát được chọn sẵn cho audio của bài luyện.')}>
        <SettingsSegmented
          options={SPEEDS.map((speed) => ({ value: speed, label: `${speed}x` }))}
          value={settings.defaultPlaybackSpeed}
          onChange={(value) => onUpdate({ defaultPlaybackSpeed: value })}
        />
      </SettingsField>
      <SettingsField label="Chế độ phát mặc định" description={d('Liền mạch phát liền hết bài; Tách câu dừng lại sau mỗi câu.')}>
        <SettingsSegmented
          options={[
            { value: 'continuous' as const, label: 'Liền mạch' },
            { value: 'segmented' as const, label: 'Tách câu' },
          ]}
          value={settings.audioModeDefault}
          onChange={(value) => onUpdate({ audioModeDefault: value })}
        />
      </SettingsField>
      <SettingsSliderRow
        label={`Âm lượng bài viết ${settings.defaultVolume}%`}
        description={d('Âm lượng riêng của audio bài luyện.')}
        value={settings.defaultVolume}
        min={0}
        max={100}
        step={1}
        onChange={(value) => onUpdate({ defaultVolume: value })}
      />
      <SettingsToggleRow
        label="Tự phát âm thanh khi chuyển câu"
        description={d('Tự phát audio của câu mới ngay khi bạn chuyển câu.')}
        checked={settings.autoPlayOnSegmentChange}
        onChange={(checked) => onUpdate({ autoPlayOnSegmentChange: checked })}
      />

      <button
        type="button"
        onClick={() => setAudioDetailsOpen((open) => !open)}
        aria-expanded={audioDetailsOpen}
        className="flex w-full items-center justify-between gap-4 min-h-[44px] rounded-xl border border-white/10 bg-white/[0.03] px-4 py-2.5 text-sm font-medium text-white/75 transition-colors hover:bg-white/[0.06] hover:text-white focus:outline-hidden focus-visible:ring-2 focus-visible:ring-[var(--ring)] cursor-pointer"
      >
        <span>Chi tiết theo kênh</span>
        <span aria-hidden="true" className={`text-white/40 transition-transform duration-200 ${audioDetailsOpen ? 'rotate-180' : ''}`}>▾</span>
      </button>

      {audioDetailsOpen && (
        <div className="space-y-5 rounded-xl border border-white/5 bg-white/[0.02] p-4">
          <div className="space-y-4">
            <h4 className="text-xs font-semibold uppercase tracking-wider text-white/40">Phát âm từ</h4>
            <SettingsSliderRow
              label={`Âm lượng phát âm từ ${settings.wordVolume}%`}
              description={d('Âm lượng khi nghe phát âm của từng từ.')}
              value={settings.wordVolume}
              min={0}
              max={100}
              step={1}
              onChange={(value) => onUpdate({ wordVolume: value })}
            />
            <SettingsSliderRow
              label={`Tốc độ phát âm từ ${formatSpeed(settings.wordSpeed)}`}
              description={d('Tốc độ khi nghe phát âm của từng từ.')}
              value={settings.wordSpeed}
              min={0.5}
              max={2}
              step={0.05}
              onChange={(value) => onUpdate({ wordSpeed: value })}
            />
          </div>

          <div className="space-y-4 border-t border-white/5 pt-5">
            <h4 className="text-xs font-semibold uppercase tracking-wider text-white/40">Tiếng phím</h4>
            <SettingsSliderRow
              label={`Âm lượng tiếng phím ${settings.keyVolume}%`}
              description={d('Âm lượng của tiếng gõ phím trong buổi luyện.')}
              value={settings.keyVolume}
              min={0}
              max={100}
              step={1}
              onChange={(value) => onUpdate({ keyVolume: value })}
            />
            <KeySkinPicker settings={settings} onUpdate={onUpdate} />
          </div>

          <div className="space-y-4 border-t border-white/5 pt-5">
            <h4 className="text-xs font-semibold uppercase tracking-wider text-white/40">Hiệu ứng</h4>
            <SettingsToggleRow
              label="Âm hiệu ứng (báo gõ sai, chuông hoàn thành)"
              checked={settings.effectsEnabled}
              onChange={(checked) => onUpdate({ effectsEnabled: checked })}
            />
            <SettingsSliderRow
              label={`Âm lượng hiệu ứng ${settings.effectsVolume}%`}
              description={d('Âm lượng của âm báo gõ sai và chuông hoàn thành.')}
              value={settings.effectsVolume}
              min={0}
              max={100}
              step={1}
              onChange={(value) => onUpdate({ effectsVolume: value })}
            />
          </div>
        </div>
      )}
    </SettingsSection>
  );
}

/** Mục "Phím tắt" nguyên trạng — dùng độc lập cho tab Phím tắt
 *  của modal và cho panel chỉnh nhanh. */
export function ShortcutsSettingsSection({ settings, onUpdate, variant = 'plain' }: SettingsBlockProps) {
  return (
    <SettingsSection title="Phím tắt" variant={variant}>
      <ShortcutBindings settings={settings} onUpdate={onUpdate} />
    </SettingsSection>
  );
}

/**
 * Bản một cột cho PANEL chỉnh nhanh ở trang Practice (SettingsPanel):
 * Chế độ luyện tập ĐẦY ĐỦ (hành vi + nhóm hiển thị gõ ở cuối sau dải
 * phân cách, giữ nhãn phụ "Hiển thị") → Âm thanh → Phím tắt. Thứ tự
 * và nội dung giữ nguyên như trước đợt SETTINGS-MODAL — panel không
 * đổi hành vi, chỉ chuyển sang lắp từ các khối dùng chung ở trên.
 */
export default function SettingsSections({ settings, onUpdate }: SettingsSectionsProps) {
  return (
    <div className="space-y-6">
      <SettingsSection title="Chế độ luyện tập" variant="plain">
        <PracticeBehaviorControls settings={settings} onUpdate={onUpdate} />
        {/* Đợt bố cục 2026-10-26: "Hiển thị" không còn là mục riêng
            mà nằm cuối mục này sau dải phân cách, giữ nhãn phụ "Hiển
            thị" để người dùng tìm theo thói quen cũ. Áp dụng cho cả
            trang và panel. TYPING-DISPLAY (2026-11-04): tiểu mục này
            nay chứa thêm bộ tuỳ chỉnh hiển thị vùng gõ theo nấc —
            mọi lựa chọn đều là nấc có sẵn, và màu đúng/sai/cảnh báo
            hoa-thường cố ý KHÔNG có ở đây (màu mang ý nghĩa). */}
        <div className="space-y-4 border-t border-white/5 pt-4">
          <h4 className="text-xs font-semibold uppercase tracking-wider text-white/40">Hiển thị</h4>
          <TypingDisplayControls settings={settings} onUpdate={onUpdate} />
        </div>
      </SettingsSection>
      <AudioSettingsSection settings={settings} onUpdate={onUpdate} />
      <ShortcutsSettingsSection settings={settings} onUpdate={onUpdate} />
    </div>
  );
}

export function SettingsSection({
  title,
  children,
  variant = 'plain',
  description,
}: {
  title: string;
  children: ReactNode;
  /** 'plain' (mặc định): mục trần trong cột dọc. 'card': bọc thành thẻ
   *  độc lập (nền --surface, cùng kiểu thẻ lớn cũ của trang Cài đặt)
   *  cho lưới trang Cài đặt. */
  variant?: 'plain' | 'card';
  /** Da-4 chặng 5 (H6): mô tả một dòng của cả nhóm, hiện ngay dưới
   *  tiêu đề. Chỉ nơi gọi truyền vào mới hiện (trang Cài đặt). */
  description?: string;
}) {
  return (
    <section
      className={
        variant === 'card'
          ? 'rounded-2xl border border-white/10 bg-[var(--surface)] p-5 space-y-4'
          : 'space-y-4'
      }
    >
      <h3 className="text-xs font-bold uppercase tracking-wider text-[var(--accent)]">{title}</h3>
      {description && (
        <p className="text-[13px] leading-relaxed text-white/50">{description}</p>
      )}
      <div className="space-y-4">{children}</div>
    </section>
  );
}

export function SettingsField({
  label,
  children,
  description,
  controlId,
}: {
  label: string;
  children: ReactNode;
  /** Da-4 chặng 5 (H6): mô tả một dòng của điều khiển, hiện dưới nhãn. */
  description?: string;
  /** P13 (rà soát UI/UX 2026-11-15): khi trường chứa MỘT ô nhập duy
   * nhất, truyền id của ô để nhãn liên kết tường minh bằng htmlFor
   * (trước đây chỉ dựa vào liên kết ngầm do <label> bọc ngoài). */
  controlId?: string;
}) {
  return (
    <label className="block" htmlFor={controlId}>
      <div className="text-sm text-white/70 mb-2">{label}</div>
      {description && (
        <p className="text-xs leading-relaxed text-white/40 -mt-1 mb-2">{description}</p>
      )}
      {children}
    </label>
  );
}

export function SettingsToggleRow({
  label,
  checked,
  onChange,
  description,
}: {
  label: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
  /** Da-4 chặng 5 (H6): mô tả một dòng của công tắc, hiện dưới nhãn. */
  description?: string;
}) {
  return (
    <div className="flex items-center justify-between gap-4 min-h-[48px]">
      <span className="min-w-0">
        <span className="block text-sm text-white/70">{label}</span>
        {description && (
          <span className="mt-0.5 block text-xs leading-relaxed text-white/40">{description}</span>
        )}
      </span>
      <button
        type="button"
        onClick={() => onChange(!checked)}
        className={`relative inline-flex shrink-0 w-11 h-6 rounded-full p-0.5 transition-colors duration-200 cursor-pointer focus:outline-hidden focus-visible:ring-2 focus-visible:ring-[var(--ring)]
          ${checked ? 'bg-[var(--accent)]' : 'bg-white/10'}`}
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
              ? 'bg-[var(--accent-soft)] text-[var(--accent)]'
              : 'text-white/60 hover:text-white/80 hover:bg-white/5'
          }`}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}

/**
 * TYPING-DISPLAY: chọn màu theo mẫu — cùng khung/nền chọn như
 * SettingsSegmented nhưng mỗi lựa chọn kèm một chấm màu thật (hex)
 * để người dùng thấy màu trước khi chọn, thay vì chỉ đọc tên màu.
 */
export function SettingsColorSwatches<T extends string>({
  options,
  value,
  onChange,
}: {
  options: { value: T; label: string; hex: string }[];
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
          aria-pressed={value === option.value}
          className={`flex-1 px-2 py-2 min-h-[44px] text-xs font-semibold transition-colors flex items-center justify-center gap-1.5 ${
            value === option.value
              ? 'bg-[var(--accent-soft)] text-[var(--accent)]'
              : 'text-white/60 hover:text-white/80 hover:bg-white/5'
          }`}
        >
          <span
            aria-hidden="true"
            className="inline-block w-3.5 h-3.5 shrink-0 rounded-full border border-white/25"
            style={{ backgroundColor: option.hex }}
          />
          {option.label}
        </button>
      ))}
    </div>
  );
}

/** Hiển thị tốc độ gọn: 1 → "1x", 1.25 → "1.25x", 0.5 → "0.5x". */
function formatSpeed(value: number): string {
  return `${value.toFixed(2).replace(/0+$/, '').replace(/\.$/, '')}x`;
}

/** Một hàng thanh trượt có nhãn — dùng cho mọi kênh âm thanh. */
export function SettingsSliderRow({
  label,
  value,
  min,
  max,
  step,
  onChange,
  description,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  onChange: (value: number) => void;
  /** Da-4 chặng 5 (H6): mô tả một dòng, chuyển xuống SettingsField. */
  description?: string;
}) {
  return (
    <SettingsField label={label} description={description}>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
        aria-label={label}
        className="w-full h-1 accent-[var(--accent)] bg-white/10 rounded-full appearance-none cursor-pointer"
      />
    </SettingsField>
  );
}

type KeySkinChoice = KeySoundSkin | 'off';

const KEY_SKIN_OPTIONS: { value: KeySkinChoice; label: string }[] = [
  { value: 'off', label: 'Tắt' },
  { value: 'laptop', label: 'Bàn phím laptop' },
  { value: 'mechanical', label: 'Phím cơ' },
  { value: 'deep', label: 'Phím cơ trầm' },
];

/**
 * Chọn skin tiếng gõ phím (tổng hợp WebAudio, không file ngoài).
 * "Tắt" ⇔ keyboardSoundEnabled = false — CÙNG field với công tắc
 * "Kích hoạt âm thanh bàn phím" ở mục Chế độ luyện tập và nút gạt
 * Phím trên trang luyện, nên mọi nơi luôn nhất quán. Mỗi skin (trừ
 * Tắt) có nút Nghe thử phát đúng hồ sơ + gain kênh phím hiện tại.
 */
function KeySkinPicker({
  settings,
  onUpdate,
}: {
  settings: AppSettings;
  onUpdate: (partial: Partial<AppSettings>) => void;
}) {
  const selected: KeySkinChoice = settings.keyboardSoundEnabled ? settings.keySoundSkin : 'off';

  const handleSelect = (choice: KeySkinChoice) => {
    if (choice === 'off') {
      onUpdate({ keyboardSoundEnabled: false });
    } else {
      onUpdate({ keyboardSoundEnabled: true, keySoundSkin: choice });
    }
  };

  return (
    <div>
      <div className="text-sm text-white/70 mb-2">Kiểu tiếng gõ phím</div>
      {/* ĐỢT 3 — BIG UPDATE: nhóm radio chuyển sang Base UI
          RadioGroup/Radio (roving tabindex + phím mũi tên +
          aria-checked do Base UI lo; Radio.Indicator thay cho
          chấm tròn render có điều kiện). Hình giữ nguyên. */}
      <RadioGroup
        value={selected}
        onValueChange={(value) => handleSelect(value as KeySkinChoice)}
        aria-label="Kiểu tiếng gõ phím"
        className="space-y-2"
      >
        {KEY_SKIN_OPTIONS.map((option) => {
          const isSelected = selected === option.value;
          return (
            <div
              key={option.value}
              className={`flex items-center justify-between gap-3 rounded-xl border px-3 py-1.5 transition-colors ${
                isSelected ? 'border-[color-mix(in_srgb,var(--accent)_50%,transparent)] bg-[var(--accent-soft)]' : 'border-white/10 bg-white/[0.03]'
              }`}
            >
              <Radio.Root
                value={option.value}
                render={<button type="button" />}
                className="flex flex-1 items-center gap-3 min-h-[44px] text-left cursor-pointer focus:outline-hidden focus-visible:ring-2 focus-visible:ring-[var(--ring)] rounded-lg"
              >
                <span
                  aria-hidden="true"
                  className={`inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-full border ${
                    isSelected ? 'border-[var(--accent)]' : 'border-white/30'
                  }`}
                >
                  <Radio.Indicator className="h-2 w-2 rounded-full bg-[var(--accent)]" />
                </span>
                <span className={`text-sm ${isSelected ? 'text-[var(--accent)] font-medium' : 'text-white/65'}`}>
                  {option.label}
                </span>
              </Radio.Root>
              {option.value !== 'off' && (
                <button
                  type="button"
                  onClick={() => previewKeySkin(option.value as KeySoundSkin, keyGainScale(settings))}
                  aria-label={`Nghe thử tiếng ${option.label}`}
                  className="shrink-0 min-h-[44px] rounded-lg px-3 py-2 text-xs font-medium text-white/60 transition-colors hover:bg-white/10 hover:text-white focus:outline-hidden focus-visible:ring-2 focus-visible:ring-[var(--ring)] cursor-pointer"
                >
                  🔊 Nghe thử
                </button>
              )}
            </div>
          );
        })}
      </RadioGroup>
    </div>
  );
}

/**
 * Bảng gán phím tắt trang luyện (đợt phím tắt tự sửa 2026-10-26,
 * học từ TypeWords). Bấm ô phím → trạng thái "đang chờ phím":
 * keydown tiếp theo được bắt ở pha capture (chặn hành vi mặc định
 * để Tab/F5… không thoát khỏi ô) và chuẩn hoá qua chordFromEvent —
 * CÙNG hàm dispatcher ở trang luyện dùng để nhận diện, nên phím gán
 * được ở đây chắc chắn kích hoạt được ở đó. Phím không hợp lệ (ký tự
 * trơn, Backspace…) không kết thúc lượt chờ; trùng tổ hợp với hành
 * động khác thì báo tại chỗ và không lưu.
 */
function ShortcutBindings({
  settings,
  onUpdate,
}: {
  settings: AppSettings;
  onUpdate: (partial: Partial<AppSettings>) => void;
}) {
  const [capturingId, setCapturingId] = useState<ShortcutActionId | null>(null);
  const [captureError, setCaptureError] = useState<string | null>(null);

  useEffect(() => {
    if (!capturingId) return;
    const onKeyDown = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopPropagation();
      const chord = chordFromEvent(e);
      if (!chord) return; // Mới bấm modifier / phím không hợp lệ → chờ tiếp.
      const conflict = findShortcutConflict(settings.shortcuts, capturingId, chord);
      if (conflict) {
        const other = SHORTCUT_ACTIONS.find((a) => a.id === conflict);
        setCaptureError(
          `Phím ${formatChord(chord)} đang dùng cho “${other?.label ?? conflict}”. Hãy chọn phím khác.`
        );
        setCapturingId(null);
        return;
      }
      onUpdate({ shortcuts: { ...settings.shortcuts, [capturingId]: chord } });
      setCaptureError(null);
      setCapturingId(null);
    };
    const onBlur = () => setCapturingId(null);
    window.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('blur', onBlur);
    return () => {
      window.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('blur', onBlur);
    };
  }, [capturingId, settings.shortcuts, onUpdate]);

  const capturingAction = SHORTCUT_ACTIONS.find((a) => a.id === capturingId);

  return (
    <div>
      <p className="text-[13px] leading-relaxed text-white/55">
        Phím tắt chỉ áp dụng ở trang luyện tập. Bấm vào ô phím rồi bấm tổ hợp mới để đổi.
        Chỉ gán được phím tên (Tab, Esc, F1–F12, mũi tên…) hoặc tổ hợp Ctrl/Alt/Shift + phím —
        phím chữ trơn là phím gõ nội dung nên không gán được.
      </p>
      <div className="divide-y divide-white/5">
        {SHORTCUT_ACTIONS.map((action) => {
          const chord = settings.shortcuts[action.id];
          const capturing = capturingId === action.id;
          return (
            <div key={action.id} className="flex min-h-[44px] items-center justify-between gap-3 py-2">
              <div className="min-w-0">
                <div className="text-sm text-white/80">{action.label}</div>
                <div className="text-xs leading-relaxed text-white/40">{action.description}</div>
              </div>
              <div className="flex shrink-0 items-center gap-1">
                <button
                  type="button"
                  onClick={() => {
                    setCaptureError(null);
                    setCapturingId(capturing ? null : action.id);
                  }}
                  aria-label={`Đổi phím tắt cho ${action.label}`}
                  aria-pressed={capturing}
                  className={`min-h-[44px] min-w-[104px] rounded-lg border px-3 py-2 text-sm transition-colors focus:outline-hidden focus-visible:ring-2 focus-visible:ring-[var(--ring)] cursor-pointer ${
                    capturing
                      ? 'border-amber-400/60 bg-amber-500/10 font-medium text-amber-200'
                      : chord
                        ? 'border-white/15 bg-white/5 font-mono text-white/85 hover:bg-white/10'
                        : 'border-white/10 bg-white/[0.03] text-white/35 hover:bg-white/5'
                  }`}
                >
                  {capturing ? 'Đang chờ phím…' : chord ? formatChord(chord) : 'Chưa gán'}
                </button>
                {capturing ? (
                  <button
                    type="button"
                    onClick={() => setCapturingId(null)}
                    aria-label="Huỷ đổi phím tắt"
                    className="flex min-h-[44px] w-9 items-center justify-center rounded-lg text-white/50 transition-colors hover:bg-white/10 hover:text-white focus:outline-hidden focus-visible:ring-2 focus-visible:ring-[var(--ring)] cursor-pointer"
                  >
                    ✕
                  </button>
                ) : chord ? (
                  <button
                    type="button"
                    onClick={() =>
                      onUpdate({ shortcuts: { ...settings.shortcuts, [action.id]: null } })
                    }
                    aria-label={`Bỏ gán phím tắt ${action.label}`}
                    className="flex min-h-[44px] w-9 items-center justify-center rounded-lg text-white/40 transition-colors hover:bg-white/10 hover:text-white focus:outline-hidden focus-visible:ring-2 focus-visible:ring-[var(--ring)] cursor-pointer"
                  >
                    ✕
                  </button>
                ) : null}
              </div>
            </div>
          );
        })}
      </div>
      {capturingAction && (
        <p aria-live="polite" className="text-xs leading-relaxed text-amber-300/90">
          Đang chờ phím cho “{capturingAction.label}” — bấm tổ hợp mới (bấm Esc nếu muốn gán
          phím Esc), hoặc bấm ✕ để huỷ.
        </p>
      )}
      {captureError && (
        <p role="alert" className="text-sm text-red-300">
          {captureError}
        </p>
      )}
      <div className="flex flex-wrap items-center gap-3 pt-1">
        <button
          type="button"
          onClick={() => {
            onUpdate({ shortcuts: { ...DEFAULT_SHORTCUTS } });
            setCaptureError(null);
            setCapturingId(null);
          }}
          className="min-h-[44px] rounded-lg border border-white/15 bg-white/5 px-4 py-2 text-sm font-medium text-white/75 transition-colors hover:bg-white/10 hover:text-white focus:outline-hidden focus-visible:ring-2 focus-visible:ring-[var(--ring)] cursor-pointer"
        >
          Khôi phục mặc định
        </button>
        <span className="text-xs text-white/40">
          Mặc định: Tab — nghe lại câu · Esc — hiện gợi ý.
        </span>
      </div>
    </div>
  );
}

/**
 * Mục "Học từ vựng" (TT-01 đợt 3) — KHÁC các mục trên: cấu hình học
 * lưu PHÍA SERVER (bảng vocab_study_settings) vì liều lượng quyết
 * định việc tạo phiên ở server, không thuộc AppSettings localStorage.
 * Component tự nạp/lưu qua /api/vocab/settings, validate phía client
 * trước khi gửi (server vẫn kiểm lại trên bản gộp).
 */
const VOCAB_CEFR_LEVELS = ['A1', 'A2', 'B1', 'B2', 'C1'];

export function VocabSettingsSection() {
  const [draft, setDraft] = useState<VocabSettings | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [fieldError, setFieldError] = useState<string | null>(null);
  // ĐỢT 1 — BIG UPDATE: kết quả Lưu/Đặt lại của thẻ này báo qua
  // toast Sonner — saveState/resetState chỉ còn giữ trạng thái bận
  // của từng nút (trước đây còn kiêm chip thông báo cạnh nút).
  const [saveState, setSaveState] = useState<'idle' | 'saving'>('idle');
  // B13: trạng thái của nút đặt lại RIÊNG của thẻ này (reset cấu
  // hình học phía server) — tách khỏi saveState của nút Lưu vì hai
  // hành động khác phạm vi và khác thông báo xác nhận.
  const [resetState, setResetState] = useState<'idle' | 'resetting'>('idle');

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const settings = await getVocabSettings();
        if (!cancelled) setDraft(settings);
      } catch {
        if (!cancelled) setLoadError('Không tải được cấu hình học từ vựng.');
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const patch = (partial: Partial<VocabSettings>) => {
    setDraft((prev) => (prev ? { ...prev, ...partial } : prev));
    setSaveState('idle');
    setResetState('idle');
    setFieldError(null);
  };

  /**
   * B13 — đặt lại ĐÚNG phạm vi của thẻ này: PUT bộ mặc định
   * (DEFAULT_VOCAB_SETTINGS — lấy từ DEFAULT của schema phía
   * server, xem services/vocab.ts) qua /api/vocab/settings, rồi
   * nạp lại giá trị hiển thị từ chính phản hồi của server. Tuyệt
   * đối không đụng app_settings local: cài đặt app có nút khôi
   * phục riêng ở trang Cài đặt/panel (resetSettings), và trước
   * B13 nút ở chân thẻ này trỏ nhầm vào reset đó — bấm "của thẻ
   * Học từ" mà chỉ reset cài đặt app, cấu hình học không đổi.
   */
  const handleResetVocab = async () => {
    if (resetState === 'resetting') return;
    setResetState('resetting');
    setSaveState('idle');
    setFieldError(null);
    try {
      const saved = await updateVocabSettings({ ...DEFAULT_VOCAB_SETTINGS });
      setDraft(saved);
      // Bộ mặc định gồm cả hai trường nhịp dừng (1000/false) —
      // đồng bộ store để select nhịp dừng hiện đúng sau đặt lại.
      void useVocabStore.getState().loadSettings();
      setResetState('idle');
      toast.success('Đã đặt lại cấu hình học từ vựng về mặc định.');
    } catch {
      setResetState('idle');
      toast.error('Đặt lại thất bại. Vui lòng thử lại.');
    }
  };

  const parseThreshold = (value: string): number => {
    const n = Number(value);
    return Number.isFinite(n) ? Math.trunc(n) : NaN;
  };

  const handleSave = async () => {
    if (!draft || saveState === 'saving') return;
    if (!Number.isInteger(draft.newPerDay) || draft.newPerDay < 1 || draft.newPerDay > 50) {
      setFieldError('Liều từ mới mỗi ngày phải là số nguyên từ 1 đến 50.');
      return;
    }
    const thresholds: Array<[keyof VocabSettings, string]> = [
      ['easyMaxWrong', 'Ngưỡng hạng Dễ'],
      ['goodMaxWrong', 'Ngưỡng hạng Tốt'],
      ['hardMaxWrong', 'Ngưỡng hạng Khó'],
    ];
    for (const [key, label] of thresholds) {
      const v = draft[key] as number;
      if (!Number.isInteger(v) || v < 0 || v > 20) {
        setFieldError(`${label} phải là số nguyên từ 0 đến 20.`);
        return;
      }
    }
    if (!(draft.easyMaxWrong <= draft.goodMaxWrong && draft.goodMaxWrong <= draft.hardMaxWrong)) {
      setFieldError('Ba ngưỡng sai phải tăng dần: Dễ ≤ Tốt ≤ Khó.');
      return;
    }
    if (draft.cefrLevels.length === 0) {
      setFieldError('Chọn ít nhất một cấp CEFR cho từ mới.');
      return;
    }
    setFieldError(null);
    setSaveState('saving');
    try {
      // ADVANCE-PAUSE: hai trường nhịp dừng do AdvancePauseSelect
      // sửa trực tiếp qua useVocabStore (lưu ngay, không nằm trong
      // draft của thẻ này) — lấy giá trị store mới nhất đè vào
      // payload, nếu không nút Lưu sẽ ghi ngược giá trị draft cũ
      // (từ lúc mở thẻ) lên server, huỷ lựa chọn người dùng vừa đổi.
      const storeSettings = useVocabStore.getState().settings;
      const payload = storeSettings
        ? {
            ...draft,
            advanceDelayMs: storeSettings.advanceDelayMs,
            advanceManual: storeSettings.advanceManual,
          }
        : draft;
      const saved = await updateVocabSettings(payload);
      setDraft(saved);
      // Đồng bộ lại store để các bề mặt đọc settings từ store
      // (select nhịp dừng, panel Cài đặt nhanh) khớp bản vừa lưu.
      void useVocabStore.getState().loadSettings();
      setSaveState('idle');
      toast.success('Đã lưu cấu hình học.');
    } catch {
      setSaveState('idle');
      toast.error('Lưu thất bại. Vui lòng thử lại.');
    }
  };

  const numberInputClass =
    'w-24 px-3 py-2.5 min-h-[44px] rounded-xl bg-white/5 border border-white/10 text-white text-sm focus:outline-hidden focus:ring-2 focus:ring-[var(--ring)] focus:border-transparent';

  return (
    <SettingsSection title="Học từ vựng" variant="card">
      {loadError ? (
        <p role="alert" className="text-sm text-red-300">{loadError}</p>
      ) : !draft ? (
        <div className="space-y-3" aria-busy="true">
          <Skeleton className="h-11 rounded-xl" />
          <Skeleton className="h-11 rounded-xl" />
        </div>
      ) : (
        <>
          <p className="text-[13px] leading-relaxed text-white/55">
            Cấu hình này lưu trên tài khoản và áp dụng cho việc tạo phiên học ở mọi thiết bị.
            Hạng ghi nhớ của một từ được suy từ số lần gõ sai (không tính lượt gõ theo):
            sai không quá ngưỡng Dễ → hạng Dễ; tới ngưỡng Tốt → hạng Tốt; tới ngưỡng Khó →
            hạng Khó; hơn nữa → Học lại.
          </p>

          {/* Đợt bố cục 2026-10-26: thẻ dàn 2 nhóm con — trái là
              liều lượng + ôn bù, phải là ngưỡng sai + trình độ + cấp
              CEFR — để ô "Liều từ mới" không còn nằm một mình trên
              một hàng ngang full-width. Nút Lưu ở chân thẻ (sau lưới). */}
          <div className="grid grid-cols-1 gap-5 sm:grid-cols-2">
          <div className="space-y-4">
          <SettingsField label="Liều từ mới mỗi ngày (1–50)" description="Số từ mới tối đa được đưa vào các phiên học mỗi ngày." controlId="vocab-new-per-day">
            <input
              id="vocab-new-per-day"
              type="number"
              min={1}
              max={50}
              value={draft.newPerDay}
              onChange={(e) => patch({ newPerDay: parseThreshold(e.target.value) })}
              className={numberInputClass}
            />
          </SettingsField>

          <SettingsField label="Trần từ ôn mỗi phiên" description="Số từ ôn trong một phiên tối đa bằng bấy nhiêu lần liều ngày.">
            <SettingsSegmented
              options={[
                { value: 1, label: '×1 liều' },
                { value: 2, label: '×2 liều' },
                { value: 3, label: '×3 liều' },
              ]}
              value={draft.reviewRatio}
              onChange={(value) => patch({ reviewRatio: value })}
            />
          </SettingsField>

          {/* Ôn bù ngày trống (2026-10-26, học từ TypeWords): mặc
              định TẮT như bên đó — chỉ khi bật, ngày hết từ đến hạn
              mới được lắp ôn ngẫu nhiên thay vì báo trống. */}
          <SettingsToggleRow
            label="Ôn bù khi không có từ đến hạn"
            checked={draft.fillReviewEnabled === true}
            onChange={(checked) => patch({ fillReviewEnabled: checked })}
          />
          <p className="-mt-2 text-[13px] leading-relaxed text-white/50">
            Khi bật: nếu một ngày không còn từ đến hạn ôn và cũng hết từ mới để học,
            hệ thống tự lắp một buổi ôn (tối đa bằng liều ngày) chọn ngẫu nhiên từ
            những từ bạn đã học, để ngày trống không bị phí. Buổi ôn bù vẫn được
            tính vào lịch ôn như ôn sớm bình thường.
          </p>

          {/* ADVANCE-PAUSE (2026-11-09): nhịp dừng sau khi gõ xong
              một bước gõ trong phiên học. Điều khiển này lưu NGAY
              qua useVocabStore (không qua draft + nút Lưu của thẻ)
              nên handleSave bên dưới lấy giá trị store mới nhất
              cho hai trường này — xem ghi chú ở đó. */}
          <AdvancePauseSelect />
          <p className="-mt-2 text-[13px] leading-relaxed text-white/50">
            Sau khi bạn gõ xong một bước (gõ theo, nghe chép, chép chính tả),
            trang dừng lại một nhịp rồi mới chuyển bước — hoặc đứng yên chờ
            bạn bấm Tiếp tục nếu chọn bấm tay. Thời gian dừng không tính vào
            thời lượng học của bước đó.
          </p>
          </div>

          <div className="space-y-4">
            <SettingsField label="Ngưỡng sai — Dễ (0–20)" description="Số lần gõ sai tối đa để một từ vẫn được xếp hạng Dễ." controlId="vocab-easy-max-wrong">
              <input
                id="vocab-easy-max-wrong"
                type="number"
                min={0}
                max={20}
                value={draft.easyMaxWrong}
                onChange={(e) => patch({ easyMaxWrong: parseThreshold(e.target.value) })}
                className={numberInputClass}
              />
            </SettingsField>
            <SettingsField label="Ngưỡng sai — Tốt (0–20)" description="Số lần gõ sai tối đa để một từ được xếp hạng Tốt." controlId="vocab-good-max-wrong">
              <input
                id="vocab-good-max-wrong"
                type="number"
                min={0}
                max={20}
                value={draft.goodMaxWrong}
                onChange={(e) => patch({ goodMaxWrong: parseThreshold(e.target.value) })}
                className={numberInputClass}
              />
            </SettingsField>
            <SettingsField label="Ngưỡng sai — Khó (0–20)" description="Số lần gõ sai tối đa để một từ được xếp hạng Khó — sai hơn nữa sẽ phải học lại." controlId="vocab-hard-max-wrong">
              <input
                id="vocab-hard-max-wrong"
                type="number"
                min={0}
                max={20}
                value={draft.hardMaxWrong}
                onChange={(e) => patch({ hardMaxWrong: parseThreshold(e.target.value) })}
                className={numberInputClass}
              />
            </SettingsField>

          {/* TT-04 (mục 7.2): trình độ CỦA NGƯỜI HỌC — tách bạch
              nhãn với "Cấp CEFR cho từ mới" ở dưới (cấp của TỪ được
              chọn học): hai khái niệm khác nhau, trước đây chỉ có
              một. Khai báo ở đây thắng tuyệt đối trong cơ chế suy
              cấp hiệu lực cho nhãn độ khó và gợi ý bài. */}
          <SettingsField label="Trình độ hiện tại của bạn">
            <div className="flex flex-wrap gap-2" role="group" aria-label="Trình độ hiện tại của bạn">
              {['A1', 'A2', 'B1', 'B2', 'C1', 'C2'].map((level) => {
                const active = draft.currentLevel === level;
                return (
                  <button
                    key={level}
                    type="button"
                    aria-pressed={active}
                    onClick={() => patch({ currentLevel: level })}
                    className={`min-h-[44px] rounded-lg border px-4 py-2 text-sm font-semibold transition-colors ${
                      active
                        ? 'border-[color-mix(in_srgb,var(--accent)_35%,transparent)] bg-[var(--accent-soft)] text-[var(--accent)]'
                        : 'border-white/10 bg-white/5 text-white/55 hover:bg-white/10 hover:text-white/85'
                    }`}
                  >
                    {level}
                  </button>
                );
              })}
              <button
                type="button"
                aria-pressed={!draft.currentLevel}
                onClick={() => patch({ currentLevel: null })}
                className={`min-h-[44px] rounded-lg border px-4 py-2 text-sm font-semibold transition-colors ${
                  !draft.currentLevel
                    ? 'border-[color-mix(in_srgb,var(--accent)_35%,transparent)] bg-[var(--accent-soft)] text-[var(--accent)]'
                    : 'border-white/10 bg-white/5 text-white/55 hover:bg-white/10 hover:text-white/85'
                }`}
              >
                Chưa khai báo
              </button>
            </div>
            <p className="mt-2 text-[13px] leading-relaxed text-white/50">
              {draft.currentLevel
                ? 'Bạn đang tự khai báo trình độ này — nhãn độ khó của bài và gợi ý "hợp trình độ" dùng đúng cấp này.'
                : `Chưa khai báo — hệ thống đang ước lượng trình độ của bạn là ${
                    draft.effectiveLevel ?? 'A2'
                  }${
                    draft.levelSource === 'derived'
                      ? ' từ tiến độ học từ của bạn'
                      : ''
                  }. Khai báo để gợi ý bài chính xác hơn.`}
            </p>
          </SettingsField>

          <SettingsField label="Cấp CEFR cho từ mới" description="Chỉ lấy từ mới thuộc các cấp đã chọn vào phiên học.">
            <div className="flex flex-wrap gap-2" role="group" aria-label="Cấp CEFR cho từ mới">
              {VOCAB_CEFR_LEVELS.map((level) => {
                const active = draft.cefrLevels.includes(level);
                return (
                  <button
                    key={level}
                    type="button"
                    aria-pressed={active}
                    onClick={() =>
                      patch({
                        cefrLevels: active
                          ? draft.cefrLevels.filter((l) => l !== level)
                          : VOCAB_CEFR_LEVELS.filter((l) => [...draft.cefrLevels, level].includes(l)),
                      })
                    }
                    className={`min-h-[44px] rounded-lg border px-4 py-2 text-sm font-semibold transition-colors ${
                      active
                        ? 'border-[color-mix(in_srgb,var(--accent)_35%,transparent)] bg-[var(--accent-soft)] text-[var(--accent)]'
                        : 'border-white/10 bg-white/5 text-white/55 hover:bg-white/10 hover:text-white/85'
                    }`}
                  >
                    {level}
                  </button>
                );
              })}
            </div>
          </SettingsField>
          </div>
          </div>

          {fieldError && (
            <p role="alert" className="text-sm text-red-300">{fieldError}</p>
          )}

          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={() => void handleSave()}
              disabled={saveState === 'saving'}
              className={`px-5 py-2.5 min-h-[44px] rounded-xl text-sm font-semibold disabled:opacity-50 disabled:cursor-not-allowed ${primaryButtonClassName}`}
            >
              {saveState === 'saving' ? 'Đang lưu...' : 'Lưu cấu hình học'}
            </button>
          </div>

          {/* B13: khối đặt lại RIÊNG của thẻ Học từ vựng ở chân thẻ.
              Phạm vi ghi rõ ngay cạnh nút để không còn cảnh nút
              "Khôi phục mặc định" mơ hồ như trước (nút cũ ở đây
              trỏ vào resetSettings local — không reset gì của thẻ
              này). Nút này chỉ PUT cấu hình học phía server về
              mặc định; cài đặt app trên thiết bị không bị đụng. */}
          <div className="border-t border-white/5 pt-4">
            <div className="flex flex-wrap items-center gap-3">
              <button
                type="button"
                onClick={() => void handleResetVocab()}
                disabled={resetState === 'resetting'}
                className="px-4 py-2 min-h-[44px] rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-white/70 hover:text-white text-sm font-semibold transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
              >
                {resetState === 'resetting' ? 'Đang đặt lại...' : 'Khôi phục mặc định'}
              </button>
              <span className="text-xs leading-relaxed text-white/40">
                Đặt lại liều/ngày, tỉ lệ ôn, ngưỡng sai, cấp CEFR, trình độ và ôn bù về mặc định.
              </span>
            </div>
          </div>
        </>
      )}
    </SettingsSection>
  );
}
