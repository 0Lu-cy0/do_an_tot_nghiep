import { useEffect, useRef, useState } from 'react';
import type { RefObject } from 'react';
import { Flame } from 'lucide-react';
import { toast } from 'sonner';
import CelebrationBurst, { type CelebrationTier } from './ui/CelebrationBurst';
import { celebrateMilestone, getStreak, markRepairSeen } from '../services/streak';
import { useAuthStore } from '../stores/useAuthStore';
import { useStreakStore } from '../stores/useStreakStore';
import { useKeyboardSound } from '../hooks/useKeyboardSound';

/**
 * STREAK (2026-11-20): ăn mừng CỘT MỐC chuỗi ngày học tại các bề
 * mặt hoàn thành — dùng chung cho màn kết quả Luyện tập, tổng kết
 * phiên Học từ và kết quả ván Nối Từ.
 *
 * Luồng (theo thiết kế mục 5): bề mặt đặt `active` = true đúng
 * khoảnh khắc hoàn thành trong phiên mở này → component gọi
 * getStreak() MỘT lần:
 * - repairJustApplied != null → toast Sonner "Đã khôi phục streak
 *   N ngày!" rồi gọi repair-seen để server không báo lại.
 * - pendingMilestone != null → bắn CelebrationBurst từ phần tử neo
 *   của bề mặt (tầng 1 nếu mốc < 30; tầng 2 + âm thanh ăn mừng qua
 *   kênh Hiệu ứng nếu mốc ≥ 30 — đúng quy tắc hiệu ứng hiện hành:
 *   chỉ ở khoảnh khắc hoàn thành, CelebrationBurst tự tôn trọng
 *   reduced-motion) kèm dòng chữ mốc, rồi celebrateMilestone(m)
 *   để server ghi last_milestone — mở lại trang sau đó không bắn
 *   lại.
 *
 * Khách (chưa đăng nhập) và mọi lỗi mạng đều bị nuốt lặng lẽ:
 * streak là lớp phụ trợ, không bao giờ được làm hỏng bề mặt chính.
 */
interface StreakMilestoneCelebrationProps {
  /** true CHỈ khi bề mặt vừa hoàn thành trong lần mở này (cổng chống bắn lại của từng bề mặt). */
  active: boolean;
  /** Phần tử neo — vòng + hạt lan ra từ tâm của nó (cùng neo với ăn mừng riêng của bề mặt). */
  originRef: RefObject<HTMLElement | null>;
  /** Phạm vi token bảng màu riêng của module (Nối Từ) — chuyển thẳng cho CelebrationBurst. */
  paletteScopeRef?: RefObject<HTMLElement | null>;
  /** Class cho dòng chữ mốc (bề mặt tự căn vị trí). */
  textClassName?: string;
}

interface MilestoneMoment {
  milestone: number;
  tier: CelebrationTier;
}

export default function StreakMilestoneCelebration({
  active,
  originRef,
  paletteScopeRef,
  textClassName = 'mt-4 flex items-center justify-center gap-2 text-center text-sm font-semibold text-[var(--accent)]',
}: StreakMilestoneCelebrationProps) {
  const account = useAuthStore((s) => s.account);
  const setStreakStatus = useStreakStore((s) => s.setStatus);
  const { playCelebrationSound } = useKeyboardSound();
  const [moment, setMoment] = useState<MilestoneMoment | null>(null);
  const checkedRef = useRef(false);

  useEffect(() => {
    if (!active || !account || checkedRef.current) return;
    checkedRef.current = true;
    (async () => {
      try {
        const status = await getStreak();
        setStreakStatus(status);
        if (status.repairJustApplied) {
          toast.success(`Đã khôi phục streak ${status.repairJustApplied.restoredStreak} ngày!`);
          void markRepairSeen().catch(() => {});
        }
        const milestone = status.pendingMilestone;
        if (milestone === null || milestone === undefined) return;
        const tier: CelebrationTier = milestone >= 30 ? 2 : 1;
        setMoment({ milestone, tier });
        if (tier === 2) {
          try {
            playCelebrationSound();
          } catch {
            // Môi trường không có WebAudio — tiếng là phụ, bỏ qua.
          }
        }
        void celebrateMilestone(milestone).catch(() => {});
      } catch {
        // Nuốt lỗi: không có streak thì bề mặt hoàn thành vẫn nguyên vẹn.
      }
    })();
  }, [active, account, playCelebrationSound, setStreakStatus]);

  return (
    <>
      <CelebrationBurst
        fireKey={moment ? `streak-milestone-${moment.milestone}` : null}
        originRef={originRef}
        tier={moment?.tier ?? 1}
        paletteScopeRef={paletteScopeRef}
      />
      {moment && (
        <p role="status" className={textClassName}>
          <Flame size={16} aria-hidden="true" fill="currentColor" />
          Cột mốc mới: chuỗi {moment.milestone} ngày!
        </p>
      )}
    </>
  );
}
