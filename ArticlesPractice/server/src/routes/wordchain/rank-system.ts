/**
 * Rank System for Word Chain module
 * 
 * 7 tiers × 4 levels each (except Challenger which has no sub-levels)
 * RP thresholds and delta table per spec section 8
 */

export interface RankInfo {
  tier: string;
  tierIndex: number;    // 0-6
  level: number;        // 1-4 (IV=4, III=3, II=2, I=1), 0 for Challenger
  name: string;         // e.g. "Vàng III"
  rpMin: number;        // RP threshold for this rank
  rpMax: number;        // RP threshold for next rank (Infinity for top)
  progress: number;     // 0.0 - 1.0 progress within current rank
}

const TIERS = [
  { name: 'Đồng',      nameEn: 'Bronze',     color: '#CD7F32' },
  { name: 'Bạc',       nameEn: 'Silver',     color: '#C0C0C0' },
  { name: 'Vàng',      nameEn: 'Gold',       color: '#FFD700' },
  { name: 'Bạch Kim',  nameEn: 'Platinum',   color: '#E5E4E2' },
  { name: 'Kim Cương',  nameEn: 'Diamond',    color: '#B9F2FF' },
  { name: 'Cao Thủ',   nameEn: 'Master',     color: '#9B59B6' },
  { name: 'Thách Đấu', nameEn: 'Challenger', color: '#E74C3C' },
] as const;

const LEVEL_NAMES = ['I', 'II', 'III', 'IV'] as const;

// Each tier has 4 levels, each level spans 100 RP
// Tier 0 (Bronze):    0-399   (4 levels × 100 RP)
// Tier 1 (Silver):    400-799
// Tier 2 (Gold):      800-1199
// Tier 3 (Platinum):  1200-1599
// Tier 4 (Diamond):   1600-1999
// Tier 5 (Master):    2000-2399
// Tier 6 (Challenger): 2400+  (no sub-levels)
const RP_PER_LEVEL = 100;
const LEVELS_PER_TIER = 4;
const RP_PER_TIER = RP_PER_LEVEL * LEVELS_PER_TIER; // 400

/**
 * Calculate rank info from RP value
 */
export function getRankInfo(rp: number): RankInfo {
  const safeRp = Math.max(0, rp);

  // Challenger tier (last tier, no sub-levels)
  const challengerThreshold = (TIERS.length - 1) * RP_PER_TIER; // 2400
  if (safeRp >= challengerThreshold) {
    return {
      tier: TIERS[6].name,
      tierIndex: 6,
      level: 0,
      name: TIERS[6].name,
      rpMin: challengerThreshold,
      rpMax: Infinity,
      progress: 1.0,
    };
  }

  const tierIndex = Math.floor(safeRp / RP_PER_TIER);
  const rpInTier = safeRp % RP_PER_TIER;
  // level: IV=4 (lowest), III=3, II=2, I=1 (highest within tier)
  // rpInTier 0-99 = level IV, 100-199 = level III, 200-299 = level II, 300-399 = level I
  const levelFromBottom = Math.floor(rpInTier / RP_PER_LEVEL); // 0-3
  const level = LEVELS_PER_TIER - levelFromBottom; // 4, 3, 2, 1

  const rpMin = tierIndex * RP_PER_TIER + levelFromBottom * RP_PER_LEVEL;
  const rpMax = rpMin + RP_PER_LEVEL;
  const progress = (safeRp - rpMin) / RP_PER_LEVEL;

  return {
    tier: TIERS[tierIndex].name,
    tierIndex,
    level,
    name: `${TIERS[tierIndex].name} ${LEVEL_NAMES[level - 1]}`,
    rpMin,
    rpMax,
    progress: Math.min(1, Math.max(0, progress)),
  };
}

/**
 * RP delta table for Solo Rank placement (spec section 3, FR-06)
 * placement 1 (winner) → +30
 * placement 2          → +15
 * placement 3          → +5
 * placement 4          → -5
 * placement 5 (last)   → -15
 */
const RP_DELTA_TABLE: Record<number, number> = {
  1: +30,
  2: +15,
  3: +5,
  4: -5,
  5: -15,
};

/**
 * Get RP delta for a placement in Solo Rank
 */
export function getRpDelta(placement: number): number {
  return RP_DELTA_TABLE[placement] ?? 0;
}

/**
 * Calculate new RP after a match (floor = 0)
 * WC-19: rpDelta trả về là thay đổi THỰC TẾ (rpAfter - currentRp) để
 * rp_before + rp_delta === rp_after luôn đúng khi RP chạm sàn 0.
 */
export function calculateNewRp(currentRp: number, placement: number): { rpDelta: number; rpAfter: number } {
  const nominalDelta = getRpDelta(placement);
  const rpAfter = Math.max(0, currentRp + nominalDelta);
  return { rpDelta: rpAfter - currentRp, rpAfter };
}

// ─── N-2: RP preview cho payload 'match:end' ────────────────
// Màn kết quả (ResultsScreen) đọc rpBefore/rpDelta/rpAfter từ kết quả
// từng người trong 'match:end', nhưng trước đây payload không hề mang
// các trường này → luôn hiện "RP: ?", "+0". Hàm này gắn ba trường đó
// cho kết quả trận Đấu hạng đơn (solo_rank): tính bằng ĐÚNG công thức
// calculateNewRp + RP hiện tại đọc từ DB ngay trước khi phát sự kiện —
// cùng công thức và cùng giá trị RP mà saveMatchResult dùng khi lưu
// trận ngay sau đó, nên số hiển thị khớp số được ghi xuống DB.
// - Chế độ không tính RP (custom_room / vocab_practice) hoặc bot:
//   cả ba trường = null (khớp rp_before/rp_delta/rp_after = NULL mà
//   saveMatchResult ghi cho các trường hợp đó); FE ẩn khối RP.
// - Người thật không đọc được RP (hồ sơ đã bị xoá giữa trận): null.

export interface RpPreviewFields {
  rpBefore: number | null;
  rpDelta: number | null;
  rpAfter: number | null;
}

export function withRpPreview<T extends { userId: string; isBot: boolean; placement: number }>(
  results: T[],
  mode: string,
  rpByUserId: Map<string, number>
): Array<T & RpPreviewFields> {
  return results.map(r => {
    const rpBefore = mode === 'solo_rank' && !r.isBot ? rpByUserId.get(r.userId) : undefined;
    if (rpBefore === undefined) {
      return { ...r, rpBefore: null, rpDelta: null, rpAfter: null };
    }
    const { rpDelta, rpAfter } = calculateNewRp(rpBefore, r.placement);
    return { ...r, rpBefore, rpDelta, rpAfter };
  });
}

export { TIERS, LEVEL_NAMES, RP_PER_LEVEL, RP_PER_TIER };
