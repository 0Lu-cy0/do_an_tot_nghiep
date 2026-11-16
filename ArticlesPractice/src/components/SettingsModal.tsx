import { useEffect, useRef, useState, type FormEvent } from 'react';
import { AnimatePresence, m } from 'motion/react';
import { Dialog, type DialogRootActions } from '@base-ui/react/dialog';
import { Tabs } from '@base-ui/react/tabs';
import { toast } from 'sonner';
import MotionRoot from './ui/MotionRoot';
import { useSettings } from '../hooks/useSettings';
import { runThemeTransition, themeOriginFromEvent } from '../utils/theme';
import type { AppTheme } from '../types';
import { useNavPosition, type NavPosition } from '../hooks/useNavPosition';
import { useAuthStore } from '../stores/useAuthStore';
import { useSettingsModalStore, type SettingsTab } from '../stores/useSettingsModalStore';
import { BookOpen, CircleUserRound, Keyboard, Monitor, Volume2, type LucideIcon } from 'lucide-react';
import { AVATAR_OPTIONS, DEFAULT_AVATAR } from '../lib/avatarOptions';
import { primaryButtonClassName } from './ui/Button';
import EmailVerificationSection from './EmailVerificationSection';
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

// ĐỢT 1 — RÀ SOÁT UI/UX (P1): icon tab chuyển từ emoji sang Lucide
// (cùng quyết định Big Update: hiển thị nhất quán giữa các hệ điều
// hành, cùng ngôn ngữ nét vẽ với phần còn lại của app).
const TABS: { id: SettingsTab; label: string; icon: LucideIcon }[] = [
  { id: 'account', label: 'Tài khoản', icon: CircleUserRound },
  { id: 'learning', label: 'Học tập', icon: BookOpen },
  { id: 'display', label: 'Hiển thị', icon: Monitor },
  { id: 'audio', label: 'Âm thanh', icon: Volume2 },
  { id: 'shortcuts', label: 'Phím tắt', icon: Keyboard },
];

export default function SettingsModal() {
  const open = useSettingsModalStore((s) => s.open);
  const tab = useSettingsModalStore((s) => s.tab);
  const setTab = useSettingsModalStore((s) => s.setTab);
  const closeModal = useSettingsModalStore((s) => s.closeModal);
  const { settings, updateSettings } = useSettings();
  const actionsRef = useRef<DialogRootActions | null>(null);

  // ĐỢT 3 — BIG UPDATE (bản thử 2026-11-13): vỏ modal chuyển sang
  // Base UI Dialog + Tabs. Esc đóng, khoá cuộn nền, focus trap và
  // trả focus nay do Base UI đảm nhiệm (bỏ effect tự chế). Chốt
  // Esc-khi-gán-phím-tắt VẪN giữ: ShortcutBindings bắt phím ở pha
  // capture + stopPropagation, sự kiện không xuống được cơ chế
  // dismiss (pha bubble) của Base UI — Esc lúc đó vẫn là phím
  // được gán, không đóng modal, đúng hành vi cũ. Hàng tab dùng
  // Base UI Tabs (điều hướng phím mũi tên + aria chuẩn); 5 panel
  // dùng Tabs.Panel keepMounted + class ẩn theo store như cũ nên
  // draft form vẫn được giữ khi qua lại giữa các tab; store
  // useSettingsModalStore và shim /settings không đổi.
  const panelClass = (id: SettingsTab) => (tab === id ? 'space-y-4' : 'hidden');

  // ĐỢT 2 — BIG UPDATE: xuất hiện/biến mất bằng Motion (m +
  // AnimatePresence): nền mờ fade, thân modal fade + scale 0.98 +
  // trượt lên 8px; vào 180ms, ra nhanh hơn (120ms). Đây là bề mặt
  // nổi, KHÔNG phải bề mặt gõ. ĐỢT 3: Motion phối hợp Base UI qua
  // preventUnmountOnClose + actionsRef.unmount() sau thoát cảnh
  // (cùng khuôn FeedbackDialog/AuthPrompt).
  return (
    <MotionRoot>
      <Dialog.Root
        open={open}
        actionsRef={actionsRef}
        onOpenChange={(nextOpen, eventDetails) => {
          if (!nextOpen) {
            eventDetails.preventUnmountOnClose();
            closeModal();
          }
        }}
      >
        <AnimatePresence onExitComplete={() => actionsRef.current?.unmount()}>
          {open && (
            <Dialog.Portal key="settings-modal" keepMounted>
              <Dialog.Backdrop
                data-testid="settings-modal-backdrop"
                render={
                  <m.div
                    initial={{ opacity: 0 }}
                    animate={{ opacity: 1 }}
                    exit={{ opacity: 0, transition: { duration: 0.12 } }}
                    transition={{ duration: 0.15 }}
                  />
                }
                className="fixed inset-0 z-modal bg-black/60 backdrop-blur-sm"
              />
              <Dialog.Popup
                aria-modal={true}
                aria-label="Cài đặt"
                render={
                  <m.div
                    initial={{ opacity: 0, scale: 0.98, y: 8 }}
                    animate={{ opacity: 1, scale: 1, y: 0 }}
                    exit={{ opacity: 0, scale: 0.98, y: 8, transition: { duration: 0.12 } }}
                    transition={{ duration: 0.18, ease: 'easeOut' }}
                  />
                }
                className="fixed left-1/2 top-1/2 z-modal flex w-[calc(100%-1rem)] max-w-[1024px] [translate:-50%_-50%] flex-col overflow-hidden rounded-2xl border border-white/10 bg-[var(--surface)] shadow-2xl sm:w-[calc(100%-2rem)]"
                style={{ height: 'min(760px, calc(100dvh - 4rem))' }}
              >
                <div className="flex shrink-0 items-center justify-between border-b border-white/10 px-5 py-3.5">
                  <Dialog.Title className="text-base font-semibold text-white">Cài đặt</Dialog.Title>
                  <Dialog.Close
                    aria-label="Đóng cài đặt"
                    className="flex min-h-[44px] w-11 items-center justify-center rounded-lg text-white/60 transition-colors hover:bg-white/10 hover:text-white focus:outline-hidden focus-visible:ring-2 focus-visible:ring-[var(--ring)] cursor-pointer"
                  >
                    <span aria-hidden="true" className="text-lg leading-none">✕</span>
                  </Dialog.Close>
                </div>

                <Tabs.Root
                  value={tab}
                  onValueChange={(value) => setTab(value as SettingsTab)}
                  className="flex min-h-0 flex-1 flex-col md:flex-row"
                >
                  <Tabs.List
                    aria-label="Mục cài đặt"
                    className="flex shrink-0 gap-1 overflow-x-auto border-b border-white/10 p-2 md:w-[220px] md:flex-col md:overflow-x-visible md:border-b-0 md:border-r md:p-3"
                  >
                    {TABS.map((item) => {
                      const selected = tab === item.id;
                      const TabIcon = item.icon;
                      return (
                        <Tabs.Tab
                          key={item.id}
                          value={item.id}
                          className={`flex min-h-[44px] shrink-0 items-center gap-2.5 whitespace-nowrap rounded-xl px-3 py-2 text-sm font-medium transition-colors focus:outline-hidden focus-visible:ring-2 focus-visible:ring-[var(--ring)] cursor-pointer ${
                            selected
                              ? 'bg-[var(--accent-soft)] text-[var(--accent)]'
                              : 'text-white/60 hover:bg-white/5 hover:text-white'
                          }`}
                        >
                          <TabIcon size={18} aria-hidden="true" className="shrink-0" />
                          {item.label}
                        </Tabs.Tab>
                      );
                    })}
                  </Tabs.List>

                  <div className="min-w-0 flex-1 overflow-y-auto p-4 sm:p-6">
                    <Tabs.Panel value="account" keepMounted data-settings-panel="account" className={panelClass('account')}>
                      <SettingsSection
                        title="Tài khoản"
                        variant="card"
                        description="Tài khoản đang đăng nhập trên thiết bị này."
                      >
                        <AccountSummarySection />
                      </SettingsSection>
                      {/* XÁC THỰC EMAIL + AUTH-01 (15/11): khối xác thực
                          email — đường xác thực muộn của Mô hình A;
                          banner nhắc trong app cũng mở tới thẻ này. */}
                      <SettingsSection
                        title="Xác thực email"
                        variant="card"
                        description="Chứng minh quyền sở hữu hộp thư để bảo vệ tài khoản."
                      >
                        <EmailVerificationSection />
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
                    </Tabs.Panel>

                    <Tabs.Panel value="learning" keepMounted data-settings-panel="learning" className={panelClass('learning')}>
                      <VocabSettingsSection />
                      <PracticeBehaviorSection
                        settings={settings}
                        onUpdate={updateSettings}
                        variant="card"
                        descriptions
                      />
                    </Tabs.Panel>

                    <Tabs.Panel value="display" keepMounted data-settings-panel="display" className={panelClass('display')}>
                      <ThemeSection />
                      <TypingDisplaySection
                        settings={settings}
                        onUpdate={updateSettings}
                        variant="card"
                        descriptions
                      />
                      <NavPositionSection />
                    </Tabs.Panel>

                    <Tabs.Panel value="audio" keepMounted data-settings-panel="audio" className={panelClass('audio')}>
                      <AudioSettingsSection
                        settings={settings}
                        onUpdate={updateSettings}
                        variant="card"
                        descriptions
                      />
                    </Tabs.Panel>

                    <Tabs.Panel value="shortcuts" keepMounted data-settings-panel="shortcuts" className={panelClass('shortcuts')}>
                      <ShortcutsSettingsSection
                        settings={settings}
                        onUpdate={updateSettings}
                        variant="card"
                      />
                      <AppResetSection />
                    </Tabs.Panel>
                  </div>
                </Tabs.Root>
              </Dialog.Popup>
            </Dialog.Portal>
          )}
        </AnimatePresence>
      </Dialog.Root>
    </MotionRoot>
  );
}

/**
 * Thẻ Theme (THEME NEO, 2026-11-16): chọn theme giao diện — hai thẻ
 * "Mặc định" (hướng C nền tối) và "Neo-brutalism" (nền sáng kem,
 * viền mực, bóng cứng). CÙNG nguồn sự thật với ThemeToggle trên
 * thanh trên cùng: trường `theme` trong store useSettings — bấm là
 * áp ngay cho toàn app (kể cả sau lưng modal), không cần nút Lưu.
 * Mỗi thẻ có khung xem trước vẽ bằng ĐÚNG màu của theme đó (viết
 * cứng tại đây có chủ đích: xem trước phải trung thực kể cả khi
 * đang ở theme còn lại). Bề mặt gõ ở trang Luyện tập giữ nguyên
 * màu ở cả hai theme — ghi rõ ngay trong mô tả để người dùng yên
 * tâm đổi.
 */
const THEME_OPTIONS: { value: AppTheme; label: string; description: string }[] = [
  { value: 'classic', label: 'Mặc định', description: 'Nền tối hướng C quen thuộc của Articles Practice.' },
  { value: 'neo', label: 'Neo-brutalism', description: 'Nền sáng kem, viền mực đậm, bóng cứng và màu kẹo vui nhộn.' },
];

function ThemePreview({ value }: { value: AppTheme }) {
  if (value === 'neo') {
    return (
      <span className="mb-3 block overflow-hidden rounded-lg border-2 border-[#16130E] bg-[#FFF6E5]" aria-hidden="true">
        <span className="block h-3 border-b-2 border-[#16130E] bg-[#FFEFC9]" />
        <span className="block p-2">
          <span className="block rounded-md border-2 border-[#16130E] bg-white p-1.5" style={{ boxShadow: '3px 3px 0 #16130E' }}>
            <span className="block h-1.5 w-3/4 rounded-full bg-[#16130E]" />
            <span className="mt-1 block h-1.5 w-1/2 rounded-full bg-[#16130E]/40" />
            <span className="mt-1.5 flex gap-1">
              <span className="h-2.5 w-6 rounded-full bg-[#FF6B4A]" />
              <span className="h-2.5 w-4 rounded-full bg-[#FFC93C]" />
              <span className="h-2.5 w-4 rounded-full bg-[#57D99A]" />
            </span>
          </span>
        </span>
      </span>
    );
  }
  return (
    <span className="mb-3 block overflow-hidden rounded-lg border border-white/15 bg-[#0A0A1A]" aria-hidden="true">
      <span className="block h-3 border-b border-white/10 bg-[#0F0F1A]" />
      <span className="block p-2">
        <span className="block rounded-md border border-white/10 bg-[#1A1A2E] p-1.5">
          <span className="block h-1.5 w-3/4 rounded-full bg-white/85" />
          <span className="mt-1 block h-1.5 w-1/2 rounded-full bg-white/40" />
          <span className="mt-1.5 flex gap-1">
            <span className="h-2.5 w-6 rounded-full bg-[#FF6B4A]" />
            <span className="h-2.5 w-4 rounded-full bg-white/25" />
            <span className="h-2.5 w-4 rounded-full bg-white/15" />
          </span>
        </span>
      </span>
    </span>
  );
}

function ThemeSection() {
  const { settings, updateSettings } = useSettings();

  return (
    <SettingsSection title="Theme" variant="card">
      <div>
        <div className="text-sm text-white/70 mb-2">Theme giao diện</div>
        <p className="text-sm text-white/50 mb-3">
          Chọn diện mạo cho toàn bộ ứng dụng. Thay đổi áp dụng ngay và được ghi nhớ trên thiết
          bị này — cũng đổi nhanh được bằng nút theme trên thanh trên cùng. Riêng bề mặt gõ ở
          trang Luyện tập giữ nguyên màu đúng/sai và màu chữ bạn đã chọn ở mục Hiển thị bên dưới.
        </p>
        <div className="grid gap-2 sm:grid-cols-2" role="group" aria-label="Theme giao diện">
          {THEME_OPTIONS.map((option) => {
            const selected = settings.theme === option.value;
            return (
              <button
                key={option.value}
                type="button"
                data-theme-option={option.value}
                onClick={(e) => {
                  if (!selected) {
                    runThemeTransition(
                      () => updateSettings({ theme: option.value }),
                      themeOriginFromEvent(e),
                    );
                  }
                }}
                aria-pressed={selected}
                className={`min-h-[44px] rounded-xl border px-4 py-3 text-left transition-all focus:outline-hidden focus-visible:ring-2 focus-visible:ring-[var(--ring)] ${
                  selected
                    ? 'bg-[var(--accent-soft)] border-[var(--accent)] text-[var(--accent)]'
                    : 'bg-white/5 border-white/10 text-white/75 hover:bg-white/10 hover:border-white/25'
                }`}
              >
                <ThemePreview value={option.value} />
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
                className={`min-h-[44px] rounded-xl border px-4 py-3 text-left transition-all focus:outline-hidden focus-visible:ring-2 focus-visible:ring-[var(--ring)] ${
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

  // ĐỢT 1 — BIG UPDATE: xác nhận khôi phục báo qua toast Sonner
  // (cùng câu chữ và cùng đích với nút ở panel luyện tập nhanh).
  const handleResetAppSettings = () => {
    resetSettings();
    toast.success('Đã khôi phục cài đặt trên thiết bị này về mặc định.');
  };

  return (
    <SettingsSection title="Khôi phục mặc định" variant="card">
      <p className="text-sm leading-relaxed text-white/55">
        Đặt lại toàn bộ cài đặt lưu trên thiết bị này về mặc định: chế độ luyện tập,
        âm thanh, phím tắt, theme giao diện, vị trí thanh điều hướng và trạng thái thu/mở thanh bên.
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
  // ĐỢT 1 — BIG UPDATE: kết quả lưu (thành công/thất bại) báo qua
  // toast Sonner, không còn chip trạng thái cạnh nút — saveState
  // chỉ còn vai trò khoá nút khi đang lưu.
  const [saveState, setSaveState] = useState<'idle' | 'saving'>('idle');

  // Đồng bộ form mỗi khi đổi tài khoản (đăng nhập/đăng xuất/đổi phiên).
  useEffect(() => {
    if (account) {
      setDisplayName(account.displayName);
      setAvatar(account.avatar || DEFAULT_AVATAR);
      setNameError('');
      setSaveState('idle');
    }
    // Chỉ đồng bộ lại khi danh tính tài khoản đổi, không ghi đè khi đang sửa.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [account?.id]);

  // Modal chỉ mở sau đăng nhập nên account luôn có ở đây; chốt null
  // này chỉ để an toàn kiểu khi store chưa kịp nạp phiên ở lần render đầu.
  if (!account) return null;

  const handleSaveProfile = async (e: FormEvent) => {
    e.preventDefault();
    const trimmed = displayName.trim();
    if (trimmed.length < 2 || trimmed.length > 20) {
      setNameError('Tên hiển thị phải từ 2 đến 20 ký tự.');
      return;
    }
    setNameError('');
    setSaveState('saving');
    const result = await updateProfile({ displayName: trimmed, avatar });
    setSaveState('idle');
    if (result.ok) {
      toast.success('Đã lưu thông tin tài khoản.');
    } else {
      toast.error(result.error || 'Lưu thông tin thất bại. Vui lòng thử lại.');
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
            className="w-full px-4 py-2.5 min-h-[44px] rounded-xl bg-white/[0.03] border border-white/10 text-white/50 cursor-not-allowed focus:outline-hidden"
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
            }}
            aria-invalid={nameError ? true : undefined}
            aria-describedby={nameError ? 'account-display-name-error' : 'account-display-name-hint'}
            className={`w-full px-4 py-2.5 min-h-[44px] rounded-xl bg-white/5 border text-white placeholder-white/30 focus:outline-hidden focus:ring-2 focus:border-transparent transition-all ${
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
                  }}
                  aria-pressed={selected}
                  aria-label={`Chọn avatar ${option}`}
                  className={`w-11 h-11 min-w-[44px] min-h-[44px] rounded-xl text-2xl flex items-center justify-center transition-all focus:outline-hidden focus-visible:ring-2 focus-visible:ring-[var(--ring)] ${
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
  // `error` chỉ còn giữ lỗi VALIDATION nội tuyến của form; kết quả
  // gọi server (thành công/thất bại) báo qua toast Sonner (Đợt 1 —
  // BIG UPDATE) nên không còn banner thành công trong form.
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError('');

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
      toast.success('Đổi mật khẩu thành công.');
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
    } else {
      toast.error(result.error || 'Đổi mật khẩu thất bại. Vui lòng thử lại.');
    }
  };

  const inputClassName =
    'w-full px-4 py-2.5 min-h-[44px] rounded-xl bg-white/5 border border-white/10 text-white placeholder-white/30 focus:outline-hidden focus:ring-2 focus:ring-[var(--ring)] focus:border-transparent transition-all';

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      {error && (
        <div role="alert" className="px-4 py-3 rounded-xl bg-red-500/10 border border-red-500/20 text-red-300 text-sm">
          {error}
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

      {/* ĐỢT 2 — RÀ SOÁT UI/UX (P4): chữ trên nền accent-soft dùng token --accent-bright thay hex tint sáng chép tay */}
      <button
        type="submit"
        disabled={loading}
        className="px-5 py-2.5 min-h-[44px] rounded-xl bg-[var(--accent-soft)] hover:bg-[color-mix(in_srgb,var(--accent)_20%,transparent)] border border-[color-mix(in_srgb,var(--accent)_30%,transparent)] text-[var(--accent-bright)] hover:text-white text-sm font-semibold transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
      >
        {loading ? 'Đang xử lý...' : 'Đổi mật khẩu'}
      </button>
    </form>
  );
}
