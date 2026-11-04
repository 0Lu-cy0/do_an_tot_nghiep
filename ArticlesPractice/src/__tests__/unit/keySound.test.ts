/**
 * Test hồ sơ THUẦN của 3 skin tiếng phím (utils/keySound.keySkinProfile)
 * — không cần AudioContext:
 *
 *  1. 'mechanical' khớp NGUYÊN VĂN hệ số tiếng click cũ (trước gói âm
 *     thanh) để người dùng cũ nghe y hệt.
 *  2. Ba hồ sơ phân biệt được nhau (độ dài, decay, tone khác nhau).
 *  3. 'laptop' không có tone cao chói; 'deep' có tone trầm (thock).
 *
 * Và hồ sơ beep lỗi (generateBeepBuffer) với AudioContext giả tối
 * thiểu (hàm chỉ dùng sampleRate + createBuffer):
 *  4. Còi hai nhịp gắt (2026-11-04): dài ~0.21s, đỉnh cao hơn hẳn
 *     hồ sơ sine cũ (0.3) nhưng không vượt 0.9, có khoảng nghỉ
 *     im lặng hoàn toàn giữa hai nhịp, và năng lượng "đứng" ở
 *     cuối nhịp 1 (không tắt dốc đứng như exp(−20t) cũ).
 */
import { describe, it, expect } from 'vitest';
import { generateBeepBuffer, keySkinProfile } from '../../utils/keySound';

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

describe('generateBeepBuffer — còi lỗi hai nhịp gắt (2026-11-04)', () => {
  const SAMPLE_RATE = 44100;

  function fakeAudioContext(): AudioContext {
    return {
      sampleRate: SAMPLE_RATE,
      createBuffer: (_channels: number, length: number, sampleRate: number) => {
        const data = new Float32Array(length);
        return {
          duration: length / sampleRate,
          length,
          sampleRate,
          numberOfChannels: 1,
          getChannelData: () => data,
        } as unknown as AudioBuffer;
      },
    } as unknown as AudioContext;
  }

  function beepData(): Float32Array {
    return generateBeepBuffer(fakeAudioContext()).getChannelData(0);
  }

  function windowStats(data: Float32Array, fromS: number, toS: number) {
    let max = 0;
    let sum = 0;
    let n = 0;
    for (let i = 0; i < data.length; i++) {
      const t = i / SAMPLE_RATE;
      if (t >= fromS && t < toS) {
        max = Math.max(max, Math.abs(data[i]));
        sum += Math.abs(data[i]);
        n += 1;
      }
    }
    return { max, mean: n > 0 ? sum / n : 0 };
  }

  it('dài ~0.21s (hồ sơ cũ chỉ 0.12s)', () => {
    expect(beepData().length).toBe(Math.floor(SAMPLE_RATE * 0.21));
  });

  it('đỉnh cao hơn hẳn hồ sơ sine cũ (0.3) nhưng không vượt 0.9', () => {
    const { max } = windowStats(beepData(), 0, 0.21);
    expect(max).toBeGreaterThan(0.6);
    expect(max).toBeLessThanOrEqual(0.9);
  });

  it('có khoảng nghỉ im lặng hoàn toàn giữa hai nhịp (0.09–0.11s)', () => {
    const data = beepData();
    const gap = windowStats(data, 0.09, 0.11);
    expect(gap.max).toBe(0);
    // Nhịp 2 thật sự tồn tại sau khoảng nghỉ.
    expect(windowStats(data, 0.15, 0.2).max).toBeGreaterThan(0.6);
  });

  it('cuối nhịp 1 tiếng vẫn "đứng" (không tắt dốc đứng như exp(−20t) cũ)', () => {
    // Hồ sơ cũ ở cửa sổ 0.05–0.08s chỉ còn biên độ trung bình ~0.05;
    // hồ sơ mới giữ ~0.37 — assert > 0.25 để khoá tính chất này.
    expect(windowStats(beepData(), 0.05, 0.08).mean).toBeGreaterThan(0.25);
  });
});
