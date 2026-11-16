// @vitest-environment jsdom
/**
 * Test máy trạng thái THUẦN của HeroDemo (bổ sung yêu cầu user
 * 2026-10-27 20:04 — demo động ở hero trang giới thiệu):
 *
 *  1. Thứ tự pha trong một vòng lặp ~14s đúng kịch bản: tạo bài →
 *     luyện gõ → Nối Từ → từ điển → thống kê → đổi theme.
 *  2. Link hiện dần và đủ ký tự ở mốc gõ xong; con trỏ lướt tới
 *     nút, thu nhỏ ở nhịp bấm, rồi mờ hẳn trước khi hết cảnh tạo.
 *  3. Thẻ thông tin + nút tạo bài chỉ hiện SAU nhịp bấm.
 *  4. Câu mẫu gõ chạy trong cửa sổ của cảnh luyện và đứng yên ở
 *     trạng thái gõ xong cho tới hết cảnh.
 *  5. Vòng lặp khép kín: trạng thái ở t và t + LOOP giống hệt.
 *  6. heroDemoMode: giảm chuyển động → khung tĩnh; ngược lại động.
 */
import { describe, it, expect } from 'vitest';
import {
  HERO_DEMO_LOOP_MS,
  heroDemoMode,
  heroDemoStateAt,
} from '../../components/HeroDemo';

describe('HeroDemo — máy trạng thái pha', () => {
  it('thứ tự pha đúng kịch bản trong một vòng lặp', () => {
    expect(heroDemoStateAt(0).phase).toBe('create');
    expect(heroDemoStateAt(4_299).phase).toBe('create');
    expect(heroDemoStateAt(4_300).phase).toBe('typing');
    expect(heroDemoStateAt(7_899).phase).toBe('typing');
    expect(heroDemoStateAt(7_900).phase).toBe('chain');
    expect(heroDemoStateAt(9_100).phase).toBe('dict');
    expect(heroDemoStateAt(10_300).phase).toBe('stats');
    expect(heroDemoStateAt(11_499).phase).toBe('stats');
    expect(heroDemoStateAt(11_500).phase).toBe('theme');
    expect(heroDemoStateAt(HERO_DEMO_LOOP_MS - 1).phase).toBe('theme');
  });

  it('cảnh theme: con trỏ quay lại bấm nút theme, cửa sổ lật tại mốc 12,4s', () => {
    // Trước cảnh theme con trỏ ẩn hẳn; vào cảnh nó hiện và lướt đi.
    expect(heroDemoStateAt(11_500).cursor.opacity).toBe(0);
    expect(heroDemoStateAt(12_100).cursor.opacity).toBeGreaterThan(0);
    // Chưa tới nhịp bấm thì cửa sổ vẫn ở theme Mặc định.
    expect(heroDemoStateAt(12_399).themeFlipped).toBe(false);
    // Đúng mốc bấm (12,4s) cửa sổ lật sang Neo-brutalism, con trỏ thu nhỏ.
    const flip = heroDemoStateAt(12_400);
    expect(flip.themeFlipped).toBe(true);
    expect(flip.cursor.scale).toBeLessThan(1);
    // Giữ khung neo tới cuối vòng; con trỏ mờ hẳn trước khi vòng lặp lại.
    expect(heroDemoStateAt(HERO_DEMO_LOOP_MS - 1).themeFlipped).toBe(true);
    expect(heroDemoStateAt(13_100).cursor.opacity).toBe(0);
  });

  it('link hiện dần, đủ ký tự ở mốc 1,5s; con trỏ lướt + bấm + mờ', () => {
    expect(heroDemoStateAt(0).urlChars).toBe(0);
    const mid = heroDemoStateAt(750);
    expect(mid.urlChars).toBeGreaterThan(0);
    expect(mid.urlChars).toBeLessThan(heroDemoStateAt(1_500).urlChars);
    const done = heroDemoStateAt(1_500);
    expect(done.cursor.opacity).toBe(1);
    // Nhịp bấm (2,1–2,4s): con trỏ thu nhỏ, cờ pressing bật.
    const press = heroDemoStateAt(2_200);
    expect(press.pressing).toBe(true);
    expect(press.cursor.scale).toBeLessThan(1);
    expect(heroDemoStateAt(2_000).pressing).toBe(false);
    // Sau khi nhả bấm, con trỏ mờ dần và mất hẳn ở cuối cảnh tạo.
    expect(heroDemoStateAt(4_299).cursor.opacity).toBe(0);
  });

  it('thẻ thông tin và nút tạo bài chỉ hiện sau nhịp bấm', () => {
    expect(heroDemoStateAt(2_399).cardVisible).toBe(false);
    expect(heroDemoStateAt(2_400).cardVisible).toBe(true);
    expect(heroDemoStateAt(2_849).createButtonVisible).toBe(false);
    expect(heroDemoStateAt(2_850).createButtonVisible).toBe(true);
  });

  it('câu mẫu gõ chạy trong cửa sổ cảnh luyện rồi đứng yên', () => {
    expect(heroDemoStateAt(4_599).typedChars).toBe(0);
    const mid = heroDemoStateAt(6_000);
    expect(mid.typedChars).toBeGreaterThan(0);
    const full = heroDemoStateAt(7_300);
    expect(full.typedChars).toBeGreaterThan(mid.typedChars);
    expect(heroDemoStateAt(7_899).typedChars).toBe(full.typedChars);
    // Sang cảnh lướt tính năng, số ký tự giữ ở mức đã gõ xong.
    expect(heroDemoStateAt(8_500).typedChars).toBe(full.typedChars);
  });

  it('vòng lặp khép kín: t và t + LOOP cho cùng trạng thái', () => {
    for (const t of [0, 1_000, 2_200, 5_000, 8_000, 12_000]) {
      expect(heroDemoStateAt(t + HERO_DEMO_LOOP_MS)).toEqual(heroDemoStateAt(t));
    }
  });
});

describe('HeroDemo — chế độ giảm chuyển động', () => {
  it('prefers-reduced-motion → static; ngược lại → animated', () => {
    expect(heroDemoMode(true)).toBe('static');
    expect(heroDemoMode(false)).toBe('animated');
  });
});
