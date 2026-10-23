/**
 * Test khoá cho đồng hồ lượt chơi Nối Từ (lỗi hiển thị "96s").
 *
 * Triệu chứng thật: lượt 10s hiện 96s trên một máy nhưng máy khác
 * không bị — đồng hồ máy khách chậm hơn server ~86s và FE trừ thẳng
 * deadline (giờ server) với Date.now() (giờ khách) không kẹp trên.
 * computeRemainingMs phải:
 *  1. Kẹp kết quả trong [0, durationMs] — không bao giờ vượt thời
 *     lượng thật của lượt, không bao giờ âm.
 *  2. Cộng clockOffsetMs (serverNow − giờ khách đo lúc nhận sự kiện)
 *     để triệt tiêu lệch đồng hồ: máy lệch vẫn tính ra ~đúng phần còn
 *     lại thật thay vì phồng lên theo độ lệch.
 */
import { describe, it, expect } from 'vitest';
import { computeRemainingMs, turnDurationForMode } from '../../components/wordchain/GameTimer';

const DURATION = 10_000;

describe('computeRemainingMs', () => {
  it('trường hợp thường: deadline cách now đúng 7s → còn 7s', () => {
    const now = 1_000_000;
    expect(computeRemainingMs(now + 7_000, now, 0, DURATION)).toBe(7_000);
  });

  it('kẹp trên: máy khách chậm giờ 86s (ca 96s thật) → không vượt 10s', () => {
    // Server phát lượt tại serverNow, deadline = serverNow + 10s.
    // Đồng hồ khách chậm hơn server 86_000ms nên Date.now() khách nhỏ
    // hơn serverNow 86s → hiệu thô = 96_000ms.
    const serverNow = 1_086_000;
    const clientNow = 1_000_000; // chậm 86s
    const deadline = serverNow + DURATION;
    expect(computeRemainingMs(deadline, clientNow, 0, DURATION)).toBe(DURATION);
  });

  it('hiệu chỉnh offset: cùng ca lệch 86s nhưng có offset → ra đúng phần còn lại thật', () => {
    const serverNow = 1_086_000;
    const clientNow = 1_000_000;
    const offset = serverNow - clientNow; // 86_000, đo lúc nhận sự kiện
    const deadline = serverNow + DURATION;
    // Ngay lúc nhận: còn đủ 10s.
    expect(computeRemainingMs(deadline, clientNow, offset, DURATION)).toBe(DURATION);
    // 4s sau (theo cả hai đồng hồ): còn 6s.
    expect(computeRemainingMs(deadline, clientNow + 4_000, offset, DURATION)).toBe(6_000);
  });

  it('kẹp dưới: quá deadline → 0, không âm', () => {
    const now = 1_000_000;
    expect(computeRemainingMs(now - 5_000, now, 0, DURATION)).toBe(0);
  });

  it('máy khách NHANH giờ hơn server: offset âm vẫn cho kết quả đúng', () => {
    const serverNow = 1_000_000;
    const clientNow = 1_005_000; // nhanh hơn server 5s
    const offset = serverNow - clientNow; // -5_000
    const deadline = serverNow + DURATION;
    expect(computeRemainingMs(deadline, clientNow, offset, DURATION)).toBe(DURATION);
  });

  it('deadline chưa đặt (0) → 0', () => {
    expect(computeRemainingMs(0, 1_000_000, 0, DURATION)).toBe(0);
  });

  it('durationMs = 0 (chưa rõ thời lượng) → chỉ kẹp dưới, giữ nguyên hiệu đã hiệu chỉnh', () => {
    const now = 1_000_000;
    expect(computeRemainingMs(now + 7_000, now, 0, 0)).toBe(7_000);
    expect(computeRemainingMs(now - 1_000, now, 0, 0)).toBe(0);
  });

  it('lượt Học từ mới 15s: kẹp trên theo 15_000', () => {
    const now = 1_000_000;
    expect(computeRemainingMs(now + 96_000, now, 0, 15_000)).toBe(15_000);
  });
});

describe('turnDurationForMode (fallback khi server chưa gửi turnDurationMs)', () => {
  it('vocab_practice → 15s, còn lại → 10s', () => {
    expect(turnDurationForMode('vocab_practice')).toBe(15_000);
    expect(turnDurationForMode('solo_rank')).toBe(10_000);
    expect(turnDurationForMode('custom')).toBe(10_000);
    expect(turnDurationForMode(null)).toBe(10_000);
  });
});
