/**
 * Test hồ sơ THUẦN của 3 skin tiếng phím (utils/keySound.keySkinProfile)
 * — không cần AudioContext:
 *
 *  1. 'mechanical' khớp NGUYÊN VĂN hệ số tiếng click cũ (trước gói âm
 *     thanh) để người dùng cũ nghe y hệt.
 *  2. Ba hồ sơ phân biệt được nhau (độ dài, decay, tone khác nhau).
 *  3. 'laptop' không có tone cao chói; 'deep' có tone trầm (thock).
 */
import { describe, it, expect } from 'vitest';
import { keySkinProfile } from '../../utils/keySound';

describe('keySkinProfile', () => {
  it("mechanical giữ nguyên hệ số click cũ", () => {
    const p = keySkinProfile('mechanical');
    expect(p.duration).toBe(0.06);
    expect(p.decay).toBe(80);
    expect(p.noiseLevel).toBe(0.4);
    expect(p.envScale).toBe(0.6);
    expect(p.tones).toEqual([
      { freq: 3500, level: 0.3 },
      { freq: 5200, level: 0.15 },
    ]);
  });

  it('ba skin phân biệt được nhau', () => {
    const laptop = keySkinProfile('laptop');
    const mechanical = keySkinProfile('mechanical');
    const deep = keySkinProfile('deep');
    const signatures = [laptop, mechanical, deep].map(
      (p) => `${p.duration}/${p.decay}/${p.noiseLevel}`,
    );
    expect(new Set(signatures).size).toBe(3);
    // laptop ngắn nhất và tắt nhanh nhất; deep dài nhất và tắt chậm nhất
    expect(laptop.duration).toBeLessThan(mechanical.duration);
    expect(deep.duration).toBeGreaterThan(mechanical.duration);
    expect(laptop.decay).toBeGreaterThan(mechanical.decay);
    expect(deep.decay).toBeLessThan(mechanical.decay);
  });

  it('laptop không có tone trên 3000Hz; deep có tone trầm ≤300Hz', () => {
    expect(keySkinProfile('laptop').tones.every((t) => t.freq <= 3000)).toBe(true);
    expect(keySkinProfile('deep').tones.some((t) => t.freq <= 300)).toBe(true);
  });
});
