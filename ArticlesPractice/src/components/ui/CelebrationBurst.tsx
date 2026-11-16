import { useEffect, useRef } from 'react';
import type { RefObject } from 'react';
import { prefersReducedMotion } from '../../utils/theme';

/**
 * HIỆU ỨNG ĂN MỪNG DÙNG CHUNG (Đợt 1, 2026-11-17 — thiết kế ở
 * ~/workspace/research_notes/celebration-effects/2026-11-17-design.md,
 * user duyệt cả ba bề mặt + âm thanh kèm theo): một helper duy nhất
 * cho mọi bề mặt ăn mừng — vòng sáng lan ra từ phần tử neo + hạt
 * giấy bắn tản quanh nó, chạy bằng WAAPI thuần (tiền lệ
 * runThemeTransition trong utils/theme.ts), KHÔNG qua Motion và
 * không thêm thư viện confetti.
 *
 * Kỷ luật ngân sách (bắt buộc, từ tài liệu thiết kế):
 * - Chỉ animate transform / opacity (GPU-composite); cấm
 *   width/height/top/left động và cấm animate box-shadow.
 * - Trần hạt: tầng 1 = 12 hạt + 1 vòng, tầng 2 = 26 hạt + 2 vòng;
 *   mọi animation ≤ 900ms; chạy MỘT lần rồi gỡ sạch node khỏi DOM,
 *   không vòng lặp nền, không listener tồn dư.
 * - prefers-reduced-motion → không bắn (giữ diện mạo tĩnh).
 * - Một instance đang chạy thì bỏ qua lệnh bắn mới; cùng một
 *   fireKey không bao giờ bắn hai lần trong một vòng đời instance.
 *
 * Màu đọc TẠI THỜI ĐIỂM BẮN từ biến CSS của theme đang hiệu lực
 * trên <html> (không cache, không hard-code theo theme): classic →
 * persimmon + emerald + hổ phách, hạt tròn mềm; neo → bộ kẹo
 * vàng/mint/hồng/lavender, hạt vuông cạnh cứng (đúng chất
 * neo-brutalism). Ngoại lệ Đợt 3: bề mặt truyền `paletteScopeRef`
 * (Nối Từ) thì màu đọc theo token `--wc-*` của module từ phần tử
 * trong phạm vi token đó — xem prop tương ứng.
 */

export type CelebrationTier = 1 | 2;

export interface CelebrationBurstProps {
  /**
   * Định danh lần ăn mừng: đổi sang một giá trị mới (khác null)
   * thì bắn đúng một lần. null = chưa có gì để ăn mừng. Bề mặt chủ
   * tự gác điều kiện của mình (vd cờ justCompleted) rồi mới đưa
   * khoá vào đây.
   */
  fireKey: string | number | null;
  /** Phần tử neo — vòng + hạt lan ra từ tâm của nó. */
  originRef: RefObject<HTMLElement | null>;
  tier: CelebrationTier;
  /**
   * Đợt 3 (Nối Từ): phần tử nằm TRONG phạm vi token của module để
   * bảng màu hạt đọc theo token `--wc-*` thay cho token theme
   * toàn cục. Các token `--wc-*` khai bằng inline style ở gốc
   * trang Nối Từ (không nằm trên <html>) nên phải đọc từ một
   * phần tử con của phạm vi đó — biến CSS kế thừa nên
   * getComputedStyle của phần tử con cho đúng giá trị. Không
   * truyền → hành vi cũ nguyên vẹn (bề mặt A/B không đổi).
   */
  paletteScopeRef?: RefObject<HTMLElement | null>;
}

/** Số hạt theo tầng (trần ngân sách thiết kế: tầng 1 ≤ 14, tầng 2 ≤ 26). */
const PARTICLE_COUNT: Record<CelebrationTier, number> = { 1: 12, 2: 26 };
/** Số vòng sáng theo tầng. */
const RING_COUNT: Record<CelebrationTier, number> = { 1: 1, 2: 2 };
/** Mốc dọn dự phòng: quá thời lượng animation dài nhất một nhịp thì gỡ overlay dù finished chưa về. */
const CLEANUP_FALLBACK_MS = 1000;

interface BurstPalette {
  colors: string[];
  ring: string;
  /** Hạt vuông cạnh cứng (neo) thay vì tròn mềm (classic). */
  square: boolean;
}

/** Đọc bảng màu từ biến CSS của theme đang hiệu lực; biến vắng mặt → hex thiết kế dự phòng. */
function readPalette(scopeEl?: HTMLElement | null): BurstPalette {
  const root = document.documentElement;
  const isNeo = root.getAttribute('data-theme') === 'neo';
  if (scopeEl) {
    // Đợt 3 (Nối Từ): màu theo token module --wc-* (classic:
    // emerald + teal; neo: mint + lavender — tự khớp theme vì
    // trang Nối Từ tự chọn bộ token theo theme). Cả ba biến đều
    // là hex đặc trong cả hai bộ token (không qua var() lồng)
    // nên đọc thẳng được; vắng mặt → hex của bộ token tương ứng.
    const scopeStyles = getComputedStyle(scopeEl);
    const pickScope = (name: string, fallback: string) => {
      const value = scopeStyles.getPropertyValue(name).trim();
      return value || fallback;
    };
    return {
      square: isNeo,
      ring: pickScope('--wc-accent', isNeo ? '#57D99A' : '#10b981'),
      colors: [
        pickScope('--wc-accent', isNeo ? '#57D99A' : '#10b981'),
        pickScope('--wc-accent2', isNeo ? '#B3A4FF' : '#14b8a6'),
        pickScope('--wc-accent-text-soft', isNeo ? '#0E9F6E' : '#6ee7b7'),
      ],
    };
  }
  const styles = getComputedStyle(root);
  const pick = (name: string, fallback: string) => {
    const value = styles.getPropertyValue(name).trim();
    return value || fallback;
  };
  if (isNeo) {
    return {
      square: true,
      ring: pick('--neo-yellow', '#FFC93C'),
      colors: [
        pick('--neo-yellow', '#FFC93C'),
        pick('--neo-mint', '#57D99A'),
        pick('--neo-pink', '#FF9FD6'),
        pick('--neo-lavender', '#B3A4FF'),
      ],
    };
  }
  return {
    square: false,
    ring: pick('--accent', '#FF6B4A'),
    colors: [
      pick('--accent', '#FF6B4A'),
      pick('--state-correct', '#34d399'),
      // Hổ phách không có biến theme riêng — dùng đúng amber-400 mà
      // StatsPanel vẫn dùng cho nhãn trạng thái (text-amber-400).
      '#FBBF24',
    ],
  };
}

/**
 * Bắn một lần ăn mừng từ tâm của `origin`. Trả hàm huỷ (gỡ overlay
 * + cancel animation) để component gọi khi unmount; khi mọi
 * animation kết thúc, overlay tự gỡ và `onDone` được gọi đúng
 * một lần.
 */
function fireBurst(
  origin: HTMLElement,
  tier: CelebrationTier,
  onDone: () => void,
  paletteScopeEl?: HTMLElement | null,
): () => void {
  const rect = origin.getBoundingClientRect();
  const cx = rect.left + rect.width / 2;
  const cy = rect.top + rect.height / 2;
  const palette = readPalette(paletteScopeEl);

  const overlay = document.createElement('div');
  overlay.setAttribute('data-celebration-overlay', '');
  overlay.setAttribute('aria-hidden', 'true');
  overlay.style.position = 'fixed';
  overlay.style.inset = '0';
  overlay.style.pointerEvents = 'none';
  overlay.style.overflow = 'hidden';
  overlay.style.zIndex = '80';

  // Trình duyệt thiếu WAAPI → không bắn gì cả (không để hạt tĩnh
  // đứng chờ trên màn). Mọi trình duyệt đích đều có animate —
  // cùng tiền lệ kiểm tra ở runThemeTransition.
  if (typeof overlay.animate !== 'function') {
    onDone();
    return () => {};
  }

  const animations: Animation[] = [];
  let cleaned = false;
  let fallbackTimer: ReturnType<typeof setTimeout> | undefined;

  const cleanup = () => {
    if (cleaned) return;
    cleaned = true;
    if (fallbackTimer !== undefined) clearTimeout(fallbackTimer);
    for (const animation of animations) {
      try {
        animation.cancel();
      } catch {
        // Animation đã kết thúc/huỷ — bỏ qua.
      }
    }
    overlay.remove();
    onDone();
  };

  // Vòng sáng: đường kính khởi điểm ~ chiều cao của khối neo, nở
  // ra quanh tâm — họ hàng trực tiếp của vòng lan tròn đổi theme.
  const ringBase = Math.max(24, rect.height);
  for (let r = 0; r < RING_COUNT[tier]; r++) {
    const ring = document.createElement('div');
    ring.setAttribute('data-celebration-ring', '');
    ring.style.position = 'absolute';
    ring.style.left = `${cx}px`;
    ring.style.top = `${cy}px`;
    ring.style.width = `${ringBase}px`;
    ring.style.height = `${ringBase}px`;
    ring.style.border = `2px solid ${palette.ring}`;
    ring.style.borderRadius = '50%';
    ring.style.opacity = '0';
    overlay.appendChild(ring);
    animations.push(
      ring.animate(
        [
          { transform: 'translate(-50%, -50%) scale(0.9)', opacity: 0.85 },
          {
            transform: `translate(-50%, -50%) scale(${r === 0 ? 2.6 : 3.3})`,
            opacity: 0,
          },
        ],
        {
          duration: r === 0 ? 650 : 800,
          delay: r * 120,
          easing: 'ease-out',
          fill: 'forwards',
        },
      ),
    );
  }

  // Hạt giấy: bắn tản theo góc ngẫu nhiên, nhô lên rồi rơi xuống
  // (điểm giữa ở offset 0.45), mờ dần ở chặng cuối.
  const count = PARTICLE_COUNT[tier];
  const maxDistance = tier === 2 ? 210 : 150;
  for (let i = 0; i < count; i++) {
    const particle = document.createElement('span');
    particle.setAttribute('data-celebration-particle', '');
    const size = 6 + Math.random() * 5;
    particle.style.position = 'absolute';
    particle.style.left = `${cx}px`;
    particle.style.top = `${cy}px`;
    particle.style.width = `${size}px`;
    particle.style.height = `${size}px`;
    particle.style.backgroundColor = palette.colors[i % palette.colors.length];
    particle.style.borderRadius = palette.square ? '2px' : '50%';
    overlay.appendChild(particle);

    const angle = Math.random() * Math.PI * 2;
    const distance = 70 + Math.random() * (maxDistance - 70);
    const dx = Math.cos(angle) * distance;
    const dy = Math.sin(angle) * distance * 0.8;
    const lift = 24 + Math.random() * 24;
    const fall = 60 + Math.random() * 50;
    const rotation = (Math.random() * 2 - 1) * 220;
    animations.push(
      particle.animate(
        [
          {
            transform: 'translate(-50%, -50%) translate(0px, 0px) rotate(0deg)',
            opacity: 1,
          },
          {
            transform: `translate(-50%, -50%) translate(${dx * 0.7}px, ${dy * 0.7 - lift}px) rotate(${rotation * 0.6}deg)`,
            opacity: 1,
            offset: 0.45,
          },
          {
            transform: `translate(-50%, -50%) translate(${dx}px, ${dy + fall}px) rotate(${rotation}deg)`,
            opacity: 0,
          },
        ],
        {
          duration: 600 + Math.random() * 300,
          easing: 'cubic-bezier(.17,.67,.35,1)',
          fill: 'forwards',
        },
      ),
    );
  }

  document.body.appendChild(overlay);
  fallbackTimer = setTimeout(cleanup, CLEANUP_FALLBACK_MS);
  void Promise.allSettled(animations.map((a) => a.finished)).then(() => {
    // finished của animation bị cancel ở cleanup cũng settle —
    // cleanup tự gác bằng cờ cleaned nên gọi lại vô hại.
    cleanup();
  });

  return cleanup;
}

/**
 * Lớp phủ ăn mừng: render null, bắn imperative vào document.body
 * khi fireKey đổi sang giá trị mới. Xem đầu file về kỷ luật ngân
 * sách + chống bắn lặp/chồng.
 */
export default function CelebrationBurst({ fireKey, originRef, tier, paletteScopeRef }: CelebrationBurstProps) {
  const firedKeyRef = useRef<string | number | null>(null);
  const activeRef = useRef(false);
  const cancelRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    if (fireKey === null || fireKey === undefined) return;
    if (firedKeyRef.current === fireKey) return;
    // Đánh dấu đã xử lý khoá này trước mọi cổng: instance đang
    // chạy thì bỏ qua lệnh mới (không bắn bù sau), reduced-motion
    // thì khoá này cũng không bắn muộn.
    firedKeyRef.current = fireKey;
    if (activeRef.current) return;
    if (prefersReducedMotion()) return;
    const origin = originRef.current;
    if (!origin) return;
    activeRef.current = true;
    cancelRef.current = fireBurst(origin, tier, () => {
      activeRef.current = false;
      cancelRef.current = null;
    }, paletteScopeRef?.current ?? null);
    // tier đọc tại thời điểm bắn; fireKey là tín hiệu kích hoạt
    // duy nhất (bề mặt chủ đổi tier cùng lúc với fireKey).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fireKey]);

  useEffect(() => {
    return () => {
      cancelRef.current?.();
      cancelRef.current = null;
    };
  }, []);

  return null;
}

/**
 * Phân tầng ăn mừng cho màn kết quả Luyện tập theo độ chính xác
 * (thiết kế bề mặt A): 100% → tầng 2, 90–99% → tầng 1, dưới 90%
 * → 0 (không bắn, giữ nguyên hiện trạng). Hàm thuần, tách khỏi
 * component để khoá bằng test và dùng lại khi các bề mặt khác
 * cần suy tầng theo ngưỡng của mình.
 */
export function celebrationTierForAccuracy(accuracy: number): CelebrationTier | 0 {
  if (accuracy >= 100) return 2;
  if (accuracy >= 90) return 1;
  return 0;
}
