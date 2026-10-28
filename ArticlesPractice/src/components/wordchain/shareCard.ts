/**
 * Thẻ chia sẻ kết quả Daily Chain (Đợt 2, Mục 6 của
 * WORDCHAIN-APPLY-DESIGN.md) — hàm THUẦN, định dạng khoá cứng:
 *
 *   Nối Từ ArticlesPractice — Daily #12
 *   Cấp B1 · Chuỗi 14 · Nối hiếm 2 · Phao 0
 *   ▓▓▓▓▓▓▓▓▓▓▓▓▓▓ (14 từ)
 *   Từ mở đầu: apple
 *
 * Thanh ▓ dài = min(chainLength, 20). Thẻ KHÔNG chứa bất kỳ từ đã
 * chơi nào ngoài từ mở đầu của seed: từ mở đầu là thông tin công
 * khai (mọi người chơi cùng cấp/ngày đều bắt đầu bằng nó), còn
 * đường đi của người chơi là đáp án cần giấu — vì vậy hàm này
 * cố ý KHÔNG nhận chuỗi từ đã chơi làm đầu vào.
 */

export interface DailyShareCardInput {
  dayNumber: number;
  level: string;
  chainLength: number;
  rareConnections: number;
  lifelinesUsed: number;
  startWord: string;
}

/** Trần độ dài thanh ▓ trên thẻ chia sẻ. */
export const SHARE_CARD_BAR_MAX = 20;

export function buildDailyShareCard(input: DailyShareCardInput): string {
  const chainLength = Math.max(0, Math.floor(input.chainLength));
  const bar = '▓'.repeat(Math.min(chainLength, SHARE_CARD_BAR_MAX));
  const barLine = bar ? `${bar} (${chainLength} từ)` : `(${chainLength} từ)`;
  return [
    `Nối Từ ArticlesPractice — Daily #${input.dayNumber}`,
    `Cấp ${input.level} · Chuỗi ${chainLength} · Nối hiếm ${input.rareConnections} · Phao ${input.lifelinesUsed}`,
    barLine,
    `Từ mở đầu: ${input.startWord}`,
  ].join('\n');
}
