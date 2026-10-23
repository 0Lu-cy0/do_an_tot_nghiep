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
 * Bảng điểm NHẸ TAY cho ván solo_rank chỉ có ĐÚNG 1 người thật (còn lại
 * toàn bot) — quyết định sản phẩm của user (2026-10-24): thua bot gần
 * hết ván không nên bị trừ nặng như thua người thật. Ba hạng đầu giữ
 * nguyên như bảng chuẩn; chỉ nới hai hạng cuối:
 * placement 4          → 0   (bảng chuẩn: -5)
 * placement 5 (last)   → -5  (bảng chuẩn: -15)
 * Ván có ≥2 người thật vẫn dùng RP_DELTA_TABLE.
 */
const RP_DELTA_TABLE_BOT_MATCH: Record<number, number> = {
  1: +30,
  2: +15,
  3: +5,
  4: 0,
  5: -5,
};

/**
 * Get RP delta for a placement in Solo Rank.
 * `realPlayerCount` = số người THẬT trong trận (không tính bot):
 * đúng 1 người → bảng nhẹ tay ván-toàn-bot; còn lại (≥2, hoặc không
 * truyền — tương thích ngược) → bảng chuẩn. Đây là nguồn sự thật DUY
 * NHẤT về chọn bảng: cả withRpPreview (hiện ở 'match:end') lẫn
 * saveMatchResult (ghi DB) đều đi qua calculateNewRp bên dưới nên
 * preview và số ghi thật không thể lệch nhau.
 */
export function getRpDelta(placement: number, realPlayerCount?: number): number {
  const table = realPlayerCount === 1 ? RP_DELTA_TABLE_BOT_MATCH : RP_DELTA_TABLE;
  return table[placement] ?? 0;
}

/**
 * Calculate new RP after a match (floor = 0)
 * WC-19: rpDelta trả về là thay đổi THỰC TẾ (rpAfter - currentRp) để
 * rp_before + rp_delta === rp_after luôn đúng khi RP chạm sàn 0.
 * rpDeltaNominal là delta DANH NGHĨA theo bảng (trước khi kẹp sàn):
 * FE dùng nó để phân biệt hai loại "0" ở màn kết quả — 0 vì bảng quy
 * định (hạng 4 ván toàn bot, nominal = 0, KHÔNG kèm giải thích sàn)
 * với 0 vì điểm trừ bị sàn chặn (nominal < 0 nhưng delta thực = 0).
 */
export function calculateNewRp(currentRp: number, placement: number, realPlayerCount?: number): { rpDelta: number; rpAfter: number; rpDeltaNominal: number } {
  const nominalDelta = getRpDelta(placement, realPlayerCount);
  const rpAfter = Math.max(0, currentRp + nominalDelta);
  return { rpDelta: rpAfter - currentRp, rpAfter, rpDeltaNominal: nominalDelta };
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
// (Cộng thêm rpDeltaNominal — delta danh nghĩa trước kẹp sàn — để FE
// phân biệt 0-theo-bảng với 0-do-sàn ở dòng giải thích màn kết quả.)

export interface RpPreviewFields {
  rpBefore: number | null;
  rpDelta: number | null;
  rpAfter: number | null;
  /** Delta danh nghĩa theo bảng (trước kẹp sàn 0) — xem calculateNewRp. */
  rpDeltaNominal: number | null;
}

export function withRpPreview<T extends { userId: string; isBot: boolean; placement: number }>(
  results: T[],
  mode: string,
  rpByUserId: Map<string, number>
): Array<T & RpPreviewFields> {
  // Số người thật của trận — đầu vào chọn bảng điểm (ván toàn bot dùng
  // bảng nhẹ tay). saveMatchResult đếm CÙNG một cách từ participants
  // nên preview ở đây và số ghi DB luôn khớp.
  const realPlayerCount = results.filter(r => !r.isBot).length;
  return results.map(r => {
    const rpBefore = mode === 'solo_rank' && !r.isBot ? rpByUserId.get(r.userId) : undefined;
    if (rpBefore === undefined) {
      return { ...r, rpBefore: null, rpDelta: null, rpAfter: null, rpDeltaNominal: null };
    }
    const { rpDelta, rpAfter, rpDeltaNominal } = calculateNewRp(rpBefore, r.placement, realPlayerCount);
    return { ...r, rpBefore, rpDelta, rpAfter, rpDeltaNominal };
  });
}

export { TIERS, LEVEL_NAMES, RP_PER_LEVEL, RP_PER_TIER };
