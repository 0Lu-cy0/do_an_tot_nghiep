import {
  createContext,
  useCallback,
  useContext,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { AnimatePresence, m } from 'motion/react';
import { Dialog, type DialogRootActions } from '@base-ui/react/dialog';
import { primaryButtonClassName } from '../ui/Button';
import MotionRoot from '../ui/MotionRoot';

/**
 * Hộp thoại mời đăng nhập DÙNG CHUNG (đợt TRẢI NGHIỆM KHÁCH,
 * user duyệt 2026-10-26 — checkpoint quyết định 5).
 *
 * Mọi điểm chạm "khách gặp giới hạn" trong app đều mở hộp thoại này
 * thay vì đá thẳng sang /login: nút Lưu từ của khách ở Từ điển, các
 * bản xem trước (Học từ / Thống kê / Nối Từ), thẻ bài mẫu ở thư viện
 * khách, giới hạn 1 bài free, khối Quiz/Bài tập ở trang luyện…
 *
 * Cách dùng: bọc cây cần dùng bằng <AuthPromptProvider> (App đã bọc
 * cho cả hai biến thể layout), rồi gọi openAuthPrompt(feature) từ
 * hook useAuthPrompt(). Nội dung hộp thoại biến tấu nhẹ theo
 * feature nhưng giữ đúng mẫu giọng user phác: tiêu đề "Thấy hứng
 * thú với {tên chức năng} rồi đúng không?", thân "Đăng nhập hoặc
 * đăng ký để trải nghiệm đầy đủ nhé."
 *
 * Đóng đủ 3 cách (pro-rules ui-ux-pro-max): nút × (aria-label
 * "Đóng"), bấm nền mờ, phím Escape. Mở thì khoá cuộn nền; đóng thì
 * focus trả về đúng phần tử đã mở hộp thoại.
 */

export type AuthPromptFeature =
  | 'learn'
  | 'stats'
  | 'wordchain'
  | 'dictionary-save'
  | 'word-lists'
  | 'free-article-limit'
  | 'library-sample'
  | 'practice-extras'
  | 'generic';

interface FeatureCopy {
  /** Tên chức năng chèn vào mẫu tiêu đề. */
  name: string;
  /** Câu phụ riêng theo ngữ cảnh — vẫn giữ thân mẫu ở trên nó. */
  detail?: string;
}

const FEATURE_COPY: Record<AuthPromptFeature, FeatureCopy> = {
  learn: { name: 'Học từ' },
  stats: { name: 'Thống kê' },
  wordchain: { name: 'Nối Từ' },
  'dictionary-save': {
    name: 'lưu từ vào sổ học',
    detail: 'Từ đã lưu sẽ vào sổ từ và được nhắc ôn theo lịch thông minh.',
  },
  'word-lists': {
    name: 'Từ điển của tôi',
    detail: 'Tự gom từ thành danh sách riêng — thêm từng từ hoặc cả tập đã lọc — và học theo lịch ôn thông minh.',
  },
  'free-article-limit': {
    name: 'tạo thêm bài học',
    detail: 'Mỗi khách được tạo 1 bài miễn phí. Tài khoản thì tạo không giới hạn.',
  },
  'library-sample': {
    name: 'bài mẫu này',
    detail: 'Bài mẫu chỉ để xem trước — bài thật của bạn được tạo từ video/audio của riêng bạn.',
  },
  'practice-extras': {
    name: 'Quiz và Bài tập mở rộng',
    detail: 'Quiz và Bài tập mở rộng là tính năng dành cho tài khoản.',
  },
  generic: { name: 'tính năng này' },
};

interface AuthPromptContextValue {
  openAuthPrompt: (feature: AuthPromptFeature) => void;
}

// Mặc định không-provider: no-op để các trang được render độc lập
// (test từng trang, nhúng lẻ) không vỡ — hộp thoại chỉ thật sự hiện
// khi có AuthPromptProvider ở trên (App luôn bọc).
const AuthPromptContext = createContext<AuthPromptContextValue>({
  openAuthPrompt: () => {},
});

export function useAuthPrompt(): AuthPromptContextValue {
  return useContext(AuthPromptContext);
}

export function AuthPromptProvider({ children }: { children: ReactNode }) {
  const [feature, setFeature] = useState<AuthPromptFeature | null>(null);
  const actionsRef = useRef<DialogRootActions | null>(null);
  const navigate = useNavigate();
  const location = useLocation();

  const openAuthPrompt = useCallback((next: AuthPromptFeature) => {
    setFeature(next);
  }, []);

  // ĐỢT 3 — BIG UPDATE: Esc đóng, khoá cuộn nền, focus vào hộp
  // thoại khi mở và trả focus về phần tử đã mở khi đóng — tất cả
  // nay do Base UI Dialog đảm nhiệm (trước đây là effect tự chế:
  // listener Escape + khoá overflow + focus tay). Focus ban đầu
  // mặc định của Base UI là phần tử tabbable đầu tiên = nút Đóng,
  // đúng hành vi cũ.
  const closeAuthPrompt = useCallback(() => {
    setFeature(null);
  }, []);

  const goAuth = (path: '/login' | '/register') => {
    // state.from = location hiện tại: LoginPage/RegisterPage đã có
    // tiền lệ getAuthRedirectTarget(location.state) đưa người dùng
    // quay lại đúng trang họ đang đứng sau khi đăng nhập xong.
    const from = location;
    setFeature(null);
    navigate(path, { state: { from } });
  };

  const copy = feature ? FEATURE_COPY[feature] : null;

  return (
    <AuthPromptContext.Provider value={{ openAuthPrompt }}>
      {children}
      {/* ĐỢT 2 — BIG UPDATE (bản thử 2026-11-13): hộp thoại xuất
          hiện/biến mất bằng Motion như SettingsModal — nền mờ fade,
          thân fade + scale 0.98 + trượt 8px; vào 180ms, ra 120ms.
          ĐỢT 3 — BIG UPDATE: cơ chế chuyển sang Base UI Dialog
          (focus trap, Esc, bấm nền mờ, khoá cuộn, trả focus, ARIA)
          phối hợp Motion qua preventUnmountOnClose +
          actionsRef.unmount() — cùng khuôn FeedbackDialog. */}
      <MotionRoot>
        <Dialog.Root
          open={feature !== null}
          actionsRef={actionsRef}
          onOpenChange={(nextOpen, eventDetails) => {
            if (!nextOpen) {
              eventDetails.preventUnmountOnClose();
              closeAuthPrompt();
            }
          }}
        >
          <AnimatePresence onExitComplete={() => actionsRef.current?.unmount()}>
            {feature && copy && (
              <Dialog.Portal key="auth-prompt" keepMounted>
                <Dialog.Backdrop
                  data-testid="auth-prompt-backdrop"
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
                  render={
                    <m.div
                      initial={{ opacity: 0, scale: 0.98, y: 8 }}
                      animate={{ opacity: 1, scale: 1, y: 0 }}
                      exit={{ opacity: 0, scale: 0.98, y: 8, transition: { duration: 0.12 } }}
                      transition={{ duration: 0.18, ease: 'easeOut' }}
                    />
                  }
                  className="fixed left-1/2 top-1/2 z-modal w-[calc(100%-2rem)] max-w-md [translate:-50%_-50%] rounded-2xl border border-white/10 bg-[var(--surface-raised)] p-6 shadow-2xl shadow-black/50"
                >
                  <Dialog.Close
                    aria-label="Đóng"
                    className="absolute right-3 top-3 flex h-11 w-11 items-center justify-center rounded-lg text-gray-400 transition-colors hover:bg-white/5 hover:text-white focus:outline-hidden focus-visible:ring-2 focus-visible:ring-[var(--ring)]"
                  >
                    <svg className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2} aria-hidden="true">
                      <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
                    </svg>
                  </Dialog.Close>

                  <div className="mb-4 flex h-12 w-12 items-center justify-center rounded-xl bg-[var(--accent-soft)] text-2xl" aria-hidden="true">
                    🔐
                  </div>
                  <Dialog.Title className="pr-10 text-xl font-bold text-white">
                    Thấy hứng thú với {copy.name} rồi đúng không?
                  </Dialog.Title>
                  <Dialog.Description className="mt-2 text-sm leading-6 text-white/65">
                    Đăng nhập hoặc đăng ký để trải nghiệm đầy đủ nhé.
                  </Dialog.Description>
                  {copy.detail && (
                    <p className="mt-2 text-sm leading-6 text-white/45">{copy.detail}</p>
                  )}

                  <div className="mt-6 flex flex-col gap-3 sm:flex-row">
                    <button
                      type="button"
                      onClick={() => goAuth('/register')}
                      className={`inline-flex min-h-[44px] flex-1 items-center justify-center rounded-xl px-5 py-3 text-sm font-semibold focus:outline-hidden focus-visible:ring-2 focus-visible:ring-[var(--ring)] ${primaryButtonClassName}`}
                    >
                      Đăng ký
                    </button>
                    <button
                      type="button"
                      onClick={() => goAuth('/login')}
                      className="inline-flex min-h-[44px] flex-1 items-center justify-center rounded-xl border border-white/15 bg-white/[0.03] px-5 py-3 text-sm font-semibold text-white transition-colors hover:bg-white/[0.08] focus:outline-hidden focus-visible:ring-2 focus-visible:ring-[var(--ring)]"
                    >
                      Đăng nhập
                    </button>
                  </div>
                </Dialog.Popup>
              </Dialog.Portal>
            )}
          </AnimatePresence>
        </Dialog.Root>
      </MotionRoot>
    </AuthPromptContext.Provider>
  );
}
