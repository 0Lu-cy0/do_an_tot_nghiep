import { flushSync } from 'react-dom';
import type { AppTheme } from '../types';

/**
 * THEME NEO (2026-11-16) — tiện ích theme giao diện dùng chung:
 * chuẩn hoá giá trị lạ về 'classic', áp theme xuống thuộc tính
 * `data-theme` trên <html> (nơi tầng token/cấu trúc neo trong
 * index.css bám vào), và đọc theme đã lưu trong app_settings cho
 * script mồi ở index.html + kiểm thử. Nguồn sự thật của lựa chọn
 * vẫn là store useSettings (trường `theme` trong AppSettings).
 */

/** Chuẩn hoá mọi giá trị không phải 'neo' về theme mặc định. */
export function normalizeTheme(value: unknown): AppTheme {
  return value === 'neo' ? 'neo' : 'classic';
}

/**
 * Áp theme xuống documentElement: 'neo' → data-theme="neo";
 * 'classic' → GỠ thuộc tính (vắng mặt = classic, để diện mạo
 * classic không phụ thuộc bất kỳ luật [data-theme] nào).
 */
export function applyTheme(theme: AppTheme): void {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  if (theme === 'neo') {
    root.setAttribute('data-theme', 'neo');
  } else {
    root.removeAttribute('data-theme');
  }
  // Logo theo theme (user chốt 2026-11-20: màu logo phải khớp
  // theme): favicon đổi cùng nhịp — classic dùng bản nền tối
  // (/logo.png), neo dùng bản giấy mực (/logo-neo.png). Logo trên
  // thanh trên cùng đổi bằng CSS [data-theme='neo'] trong
  // index.css nên không cần đụng ở đây. Thiếu thẻ link (môi
  // trường kiểm thử) thì bỏ qua lặng lẽ.
  const icon = document.querySelector<HTMLLinkElement>('link[rel="icon"]');
  if (icon) {
    const href = theme === 'neo' ? '/logo-neo.png' : '/logo.png';
    if (icon.getAttribute('href') !== href) icon.setAttribute('href', href);
  }
}

/* =====================
   HIỆU ỨNG LAN TRÒN KHI ĐỔI THEME (2026-11-16 — user chốt qua thẻ
   lựa chọn): bấm đổi theme thì một vòng tròn mang theme MỚI nở ra
   từ đúng điểm bấm, phủ khắp màn hình, thay cho cú lật tức thì.
   Kỹ thuật: View Transitions API — trình duyệt chụp trạng thái cũ,
   callback cập nhật DOM sang theme mới, rồi WAAPI chạy clip-path
   circle trên ::view-transition-new(root) từ điểm gốc tới góc
   viewport xa nhất. CSS đi kèm ở index.css, GIỚI HẠN trong class
   .theme-vt-active gắn tạm trên <html>: chỉ khi đó mới tắt
   cross-fade mặc định của root, không ảnh hưởng chuyển trang của
   router ngoài khoảng hiệu ứng.

   Đường dự phòng — giữ nguyên hành vi cũ trong ba trường hợp:
   (1) không có toạ độ gốc (đổi theme không xuất phát từ tương tác:
   khôi phục mặc định, đồng bộ…), (2) trình duyệt không có
   document.startViewTransition, (3) người dùng bật
   prefers-reduced-motion. Cả ba đều áp TỨC THÌ qua applyTheme như
   trước. Script mồi ở index.html cũng không đi qua đường này —
   tải trang luôn tức thì.
   ===================== */

/** Toạ độ gốc của vòng tròn lan (CSS px theo viewport). */
export interface ThemeRevealOrigin {
  x: number;
  y: number;
}

/** Class gắn tạm trên <html> trong lúc hiệu ứng lan tròn chạy. */
const THEME_VT_CLASS = 'theme-vt-active';

/** Số thứ tự lượt hiệu ứng — cleanup của lượt cũ không gỡ class của lượt mới khi bấm liên tiếp. */
let themeVtSeq = 0;

/** Người dùng có yêu cầu giảm chuyển động không (phòng thủ: thiếu matchMedia → false). */
export function prefersReducedMotion(): boolean {
  try {
    return (
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches
    );
  } catch {
    return false;
  }
}

/**
 * Toạ độ gốc từ một sự kiện bấm: click chuột → clientX/clientY của
 * sự kiện; kích hoạt bằng bàn phím (Enter/Space trên nút đang
 * focus — sự kiện click khi đó có clientX/clientY đều bằng 0) →
 * tâm của phần tử được bấm.
 */
export function themeOriginFromEvent(event: {
  clientX: number;
  clientY: number;
  currentTarget?: EventTarget | null;
}): ThemeRevealOrigin {
  if (event.clientX !== 0 || event.clientY !== 0) {
    return { x: event.clientX, y: event.clientY };
  }
  const el = event.currentTarget as HTMLElement | null;
  if (el && typeof el.getBoundingClientRect === 'function') {
    const rect = el.getBoundingClientRect();
    return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
  }
  return { x: window.innerWidth / 2, y: window.innerHeight / 2 };
}

interface ViewTransitionHandle {
  ready: Promise<void>;
  finished: Promise<void>;
}

type ViewTransitionDocument = Document & {
  startViewTransition?: (updateCallback: () => void) => ViewTransitionHandle;
};

/**
 * Chạy MỘT lần đổi theme qua `update` — hàm ghi store (subscription
 * của useSettings tự áp data-theme đồng bộ ngay trong lúc ghi).
 * Đủ điều kiện thì chạy hiệu ứng lan tròn từ `origin`; thiếu điều
 * kiện nào thì chạy `update` tức thì như hành vi cũ.
 *
 * Bấm liên tiếp: startViewTransition mới tự bỏ qua transition đang
 * chạy (ready/finished của lượt cũ reject bằng AbortError) — các
 * handler ở đây nuốt rejection đó; trạng thái cuối luôn là theme
 * của lượt bấm mới nhất, không kẹt class/biến trên <html>.
 */
export function runThemeTransition(
  update: () => void,
  origin?: ThemeRevealOrigin | null,
): void {
  if (typeof document === 'undefined') {
    update();
    return;
  }
  const doc = document as ViewTransitionDocument;
  if (!origin || typeof doc.startViewTransition !== 'function' || prefersReducedMotion()) {
    update();
    return;
  }

  const root = document.documentElement;
  const { x, y } = origin;
  root.style.setProperty('--theme-tx', `${x}px`);
  root.style.setProperty('--theme-ty', `${y}px`);
  root.classList.add(THEME_VT_CLASS);
  const seq = ++themeVtSeq;

  let transition: ViewTransitionHandle;
  try {
    transition = doc.startViewTransition(() => {
      // flushSync: DOM phải ở trạng thái theme MỚI ngay khi callback
      // kết thúc — trình duyệt chụp snapshot "new" ngay sau đó. Ghi
      // store tự áp data-theme đồng bộ, nhưng các component đọc
      // theme trực tiếp từ store (vd WordChainPage chọn bộ token)
      // cần render lại đồng bộ thì snapshot mới đúng.
      flushSync(() => {
        update();
      });
    });
  } catch {
    if (themeVtSeq === seq) root.classList.remove(THEME_VT_CLASS);
    update();
    return;
  }

  const cleanup = () => {
    if (themeVtSeq !== seq) return;
    root.classList.remove(THEME_VT_CLASS);
    root.style.removeProperty('--theme-tx');
    root.style.removeProperty('--theme-ty');
  };
  transition.ready
    .then(() => {
      if (typeof root.animate !== 'function') return;
      const endRadius = Math.hypot(
        Math.max(x, window.innerWidth - x),
        Math.max(y, window.innerHeight - y),
      );
      root.animate(
        {
          clipPath: [
            `circle(0px at ${x}px ${y}px)`,
            `circle(${endRadius}px at ${x}px ${y}px)`,
          ],
        },
        {
          duration: 500,
          easing: 'ease-in-out',
          pseudoElement: '::view-transition-new(root)',
        },
      );
    })
    .catch(() => {
      // Transition bị lượt bấm mới bỏ qua (AbortError) — trạng
      // thái cuối vẫn đúng, không có gì phải sửa.
    });
  transition.finished.then(cleanup, cleanup);
}

/**
 * Đọc theme từ bản app_settings đã lưu (cùng khoá 'app_settings'
 * của useSettings) — phòng thủ đầy đủ: JSON hỏng/khoá lạ/thiếu
 * trường đều về 'classic'.
 */
export function readStoredTheme(): AppTheme {
  try {
    const raw = localStorage.getItem('app_settings');
    if (!raw) return 'classic';
    const parsed = JSON.parse(raw) as { theme?: unknown } | null;
    return normalizeTheme(parsed?.theme);
  } catch {
    return 'classic';
  }
}
