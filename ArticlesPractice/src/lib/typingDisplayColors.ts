import type { AppTheme, TypingDisplayBaseColor, TypingDisplaySettings } from '../types';

/**
 * ĐỢT 2 — RÀ SOÁT UI/UX (P9): mã hex của các màu chữ nền vùng gõ —
 * NGUỒN DUY NHẤT dùng chung cho TypingArea (áp màu khi render câu) và
 * SettingsSections (chấm màu swatch trong Cài đặt). Trước đây bộ hex
 * này khai trùng ở cả hai nơi, sửa một nơi dễ lệch nơi kia.
 *
 * CẢNH BÁO: key ('white' | 'warm' | 'silver' | 'ice') là giá trị đã
 * lưu theo tài khoản và giá trị hex là màu người dùng đang thấy —
 * TUYỆT ĐỐI không đổi key/nhãn/hex, chỉ đổi nơi định nghĩa.
 */
export const TYPING_BASE_COLOR_HEX: Record<TypingDisplayBaseColor, string> = {
  white: '#FFFFFF',
  warm: '#F3EDE4',
  silver: '#CBD5E1',
  ice: '#BAE6FD',
};

/**
 * SÂN KHẤU GÕ SÁNG Ở NEO (2026-11-16): bốn màu nền chữ trên vốn
 * là tông SÁNG cho sân khấu tối classic — trên giấy kem của
 * theme neo chúng chìm hẳn. Ở neo, TypingArea thay bằng biến
 * thể ĐẬM cùng họ màu của bảng này (nâu ấm / slate / xanh băng
 * đậm) và nâng nấc trộn (đang gõ 95%, đã xong 80% thay cho
 * 90%/60%) vì làm mờ dần về nền sáng mất tương phản nhanh hơn
 * hẳn về nền tối. Lựa chọn của người dùng vẫn giữ nguyên ý
 * nghĩa (đang chọn họ màu nào thì ở neo thấy họ màu đó, dạng
 * đậm); ở classic bảng gốc phía trên áp nguyên vẹn. 'white'
 * không qua đường inline này ở cả hai theme (đi qua class
 * text-white như cũ) — giá trị ở đây chỉ để bảng đủ khoá.
 */
export const TYPING_BASE_COLOR_NEO_HEX: Record<TypingDisplayBaseColor, string> = {
  white: '#16130E',
  warm: '#4A2E0C',
  silver: '#1E293B',
  // Ice đậm hơn một bậc so với ba màu kia: hex gốc sky-900
  // khi bị pendingOpacity làm mờ trên giấy tụt xuống ~4,0:1
  // (đo harness 2026-11-16), trong khi warm/silver đã đạt;
  // hạ xuống gần sky-950 để nấc chờ mặc định cũng qua 4,5:1.
  ice: '#083A57',
};

/**
 * Màu chữ câu hoàn chỉnh cho đường inline của TypingArea (mọi
 * baseColor khác 'white'): color-mix của hex theo nấc trạng
 * thái câu — đang gõ/sắp tới là nấc cao, đã xong là nấc thấp.
 * 'white' trả null: màu trắng đi qua class text-white/90|60
 * như cũ ở cả hai theme (ở neo, khối sân khấu gõ sáng trong
 * index.css dịch hai class đó sang thang mực). Classic giữ
 * đúng nấc 90/60 lịch sử; neo dùng biến thể đậm + nấc 95/80.
 */
export function typingSentenceColor(
  baseColor: TypingDisplayBaseColor,
  theme: AppTheme,
  completed: boolean,
): string | null {
  if (baseColor === 'white') return null;
  const neo = theme === 'neo';
  const hex = (neo ? TYPING_BASE_COLOR_NEO_HEX : TYPING_BASE_COLOR_HEX)[baseColor];
  const pct = completed ? (neo ? 80 : 60) : neo ? 95 : 90;
  return `color-mix(in srgb, ${hex} ${pct}%, transparent)`;
}

/**
 * Độ rõ HIỆU DỤNG (%) của ký tự chưa gõ khi render. Nấc
 * pendingOpacity của người dùng là độ mờ theo OPACITY: trên
 * nền tối classic, trắng mờ 50% vẫn đạt ~4,5:1; trên giấy
 * sáng của neo, mực mờ 50% chỉ còn ~3,2:1 (đo harness
 * 2026-11-16) — cùng một nấc nhưng chữ chờ ở neo chìm hơn
 * hẳn classic. Ở neo hàm này BÙ hệ số để cảm giác mờ theo
 * nấc giữ tương đương classic (thứ tự các nấc và độ chênh
 * giữa chúng không đổi, trần 100%): đường 'white' (mực qua
 * class) bù ×1,28, đường hex đậm (warm/silver/ice — hex nền
 * sáng hơn mực nên mất tương phản nhanh hơn) bù ×1,5. Ở
 * classic trả nguyên giá trị người dùng đã chọn.
 */
const NEO_PENDING_OPACITY_BOOST_WHITE = 1.28;
const NEO_PENDING_OPACITY_BOOST_COLOR = 1.5;

export function effectivePendingOpacity(
  display: TypingDisplaySettings,
  theme: AppTheme,
): number {
  if (theme !== 'neo') return display.pendingOpacity;
  const boost =
    display.baseColor === 'white'
      ? NEO_PENDING_OPACITY_BOOST_WHITE
      : NEO_PENDING_OPACITY_BOOST_COLOR;
  return Math.min(100, Math.round(display.pendingOpacity * boost));
}
