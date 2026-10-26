import { CefrBadge } from '../dictionary/DictionaryExtras';
import { CEFR_BADGE_CLASSES } from '../../utils/dictionaryLookup';
import type { CefrLevel } from '../../types';

/**
 * Chip CẤP CEFR của MỘT từ trong các bề mặt học từ (thẻ học, danh
 * sách từ trong phiên, hộp xem nhanh) — tái dùng đúng `CefrBadge`
 * của popup tra từ / Sổ từ (màu theo cấp, nhãn thuần "B1") để hai
 * trục không lẫn nhau: cấp dùng huy hiệu CEFR này, thẻ kỳ thi dùng
 * chip sky của WordTagChips. Từ không có cấp (null/rỗng) hoặc cấp
 * nằm ngoài tập đã biết (không có class màu tương ứng) → không
 * render gì, không placeholder.
 */
const KNOWN_LEVELS = new Set<string>(Object.keys(CEFR_BADGE_CLASSES));

export default function WordCefrBadge({
  level,
  suggested = false,
  size = 'mini',
}: {
  level?: string | null;
  /** CEFR GĐ1: cấp ước lượng (cefr_suggested) — hiện dấu ~ như popup. */
  suggested?: boolean;
  size?: 'md' | 'mini';
}) {
  if (!level || !KNOWN_LEVELS.has(level)) return null;
  return <CefrBadge level={level as CefrLevel} suggested={suggested} size={size} />;
}
