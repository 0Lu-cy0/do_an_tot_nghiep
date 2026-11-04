import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { primaryButtonClassName } from '../ui/Button';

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
  const triggerRef = useRef<Element | null>(null);
  const closeButtonRef = useRef<HTMLButtonElement>(null);
  const navigate = useNavigate();
  const location = useLocation();

  const openAuthPrompt = useCallback((next: AuthPromptFeature) => {
    triggerRef.current = document.activeElement;
    setFeature(next);
  }, []);

  const closeAuthPrompt = useCallback(() => {
    setFeature(null);
    const trigger = triggerRef.current;
    triggerRef.current = null;
    if (trigger instanceof HTMLElement) {
      // Trả focus về phần tử đã mở — người dùng bàn phím quay lại
      // đúng chỗ họ đang đứng thay vì bị ném về đầu trang.
      trigger.focus();
    }
  }, []);

  // Esc đóng + khoá cuộn nền khi hộp thoại mở.
  useEffect(() => {
    if (!feature) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') closeAuthPrompt();
    };
    document.addEventListener('keydown', onKeyDown);
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    // Focus vào nút đóng để người dùng bàn phím/SR vào ngay hộp thoại.
    closeButtonRef.current?.focus();
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      document.body.style.overflow = previousOverflow;
    };
  }, [feature, closeAuthPrompt]);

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
      {feature && copy && (
        <div
          className="fixed inset-0 z-modal flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm"
          onClick={(e) => {
            // Chỉ bấm trúng nền mờ mới đóng; bấm trong thân hộp
            // thoại (target khác currentTarget) thì không.
            if (e.target === e.currentTarget) closeAuthPrompt();
          }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="auth-prompt-title"
            className="relative w-full max-w-md rounded-2xl border border-white/10 bg-[var(--surface-raised)] p-6 shadow-2xl shadow-black/50"
          >
            <button
              ref={closeButtonRef}
              type="button"
              onClick={closeAuthPrompt}
              aria-label="Đóng"
              className="absolute right-3 top-3 flex h-11 w-11 items-center justify-center rounded-lg text-gray-400 transition-colors hover:bg-white/5 hover:text-white focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ring)]"
            >
              <svg className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2} aria-hidden="true">
                <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
              </svg>
            </button>

            <div className="mb-4 flex h-12 w-12 items-center justify-center rounded-xl bg-[var(--accent-soft)] text-2xl" aria-hidden="true">
              🔐
            </div>
            <h2 id="auth-prompt-title" className="pr-10 text-xl font-bold text-white">
              Thấy hứng thú với {copy.name} rồi đúng không?
            </h2>
            <p className="mt-2 text-sm leading-6 text-white/65">
              Đăng nhập hoặc đăng ký để trải nghiệm đầy đủ nhé.
            </p>
            {copy.detail && (
              <p className="mt-2 text-sm leading-6 text-white/45">{copy.detail}</p>
            )}

            <div className="mt-6 flex flex-col gap-3 sm:flex-row">
              <button
                type="button"
                onClick={() => goAuth('/register')}
                className={`inline-flex min-h-[44px] flex-1 items-center justify-center rounded-xl px-5 py-3 text-sm font-semibold focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ring)] ${primaryButtonClassName}`}
              >
                Đăng ký
              </button>
              <button
                type="button"
                onClick={() => goAuth('/login')}
                className="inline-flex min-h-[44px] flex-1 items-center justify-center rounded-xl border border-white/15 bg-white/[0.03] px-5 py-3 text-sm font-semibold text-white transition-colors hover:bg-white/[0.08] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ring)]"
              >
                Đăng nhập
              </button>
            </div>
          </div>
        </div>
      )}
    </AuthPromptContext.Provider>
  );
}
