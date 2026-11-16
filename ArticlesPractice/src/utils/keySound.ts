import type { KeySoundSkin } from '../types';

/**
 * Tổng hợp tiếng phím/hiệu ứng bằng WebAudio — KHÔNG dùng file âm thanh
 * ngoài. Tách ra từ useKeyboardSound để:
 *  - nút "Nghe thử" ở trang Cài đặt phát được đúng hồ sơ skin mà không
 *    cần mount hook của trang luyện;
 *  - hồ sơ từng skin là hàm THUẦN (keySkinProfile) — test được không
 *    cần AudioContext.
 */

export interface KeyTone {
  /** Tần số sin (Hz). */
  freq: number;
  /** Biên độ đỉnh của tone này trước envelope. */
  level: number;
}

export interface KeySkinProfile {
  /** Độ dài buffer (giây). */
  duration: number;
  /** Tốc độ tắt dần của envelope exp(−decay × t). */
  decay: number;
  /** Biên độ nhiễu trắng (tiếng "cạch" cơ học). */
  noiseLevel: number;
  /** Các tone sin cộng thêm (tiếng kim loại/vang của thân phím). */
  tones: KeyTone[];
  /** Hệ số envelope tổng. */
  envScale: number;
}

/**
 * Hồ sơ 3 skin. 'mechanical' giữ NGUYÊN VĂN hệ số của tiếng click cũ
 * trong useKeyboardSound (noise 0.4, sin 3500Hz×0.3 + 5200Hz×0.15,
 * envelope exp(−80t)×0.6, 0.06s) để người dùng cũ nghe y hệt.
 */
export function keySkinProfile(skin: KeySoundSkin): KeySkinProfile {
  switch (skin) {
    case 'laptop':
      // Ngắn, mềm, ít kim loại: nhiễu nhẹ, một tone thấp, tắt rất nhanh.
      return {
        duration: 0.035,
        decay: 150,
        noiseLevel: 0.22,
        tones: [{ freq: 2200, level: 0.16 }],
        envScale: 0.6,
      };
    case 'deep':
      // "Thock" trầm: dài hơn, tắt chậm hơn, thêm sin trầm 220Hz.
      return {
        duration: 0.09,
        decay: 55,
        noiseLevel: 0.3,
        tones: [
          { freq: 220, level: 0.22 },
          { freq: 1800, level: 0.28 },
          { freq: 2600, level: 0.1 },
        ],
        envScale: 0.6,
      };
    case 'mechanical':
    default:
      return {
        duration: 0.06,
        decay: 80,
        noiseLevel: 0.4,
        tones: [
          { freq: 3500, level: 0.3 },
          { freq: 5200, level: 0.15 },
        ],
        envScale: 0.6,
      };
  }
}

/** Sinh buffer tiếng click theo hồ sơ skin. */
export function generateKeyClickBuffer(ctx: AudioContext, skin: KeySoundSkin): AudioBuffer {
  const profile = keySkinProfile(skin);
  const sampleRate = ctx.sampleRate;
  const length = Math.floor(sampleRate * profile.duration);
  const buffer = ctx.createBuffer(1, length, sampleRate);
  const data = buffer.getChannelData(0);

  for (let i = 0; i < length; i++) {
    const t = i / sampleRate;
    const envelope = Math.exp(-t * profile.decay) * profile.envScale;
    let sample = (Math.random() * 2 - 1) * profile.noiseLevel;
    for (const tone of profile.tones) {
      sample += Math.sin(2 * Math.PI * tone.freq * t) * tone.level;
    }
    data[i] = sample * envelope;
  }

  return buffer;
}

/**
 * Beep lỗi — tiếng còi lỗi HAI NHỊP gắt (2026-11-04, user chốt:
 * hồ sơ cũ sine 440Hz / 0.12s / biên độ 0.3 nghe "không đủ khó
 * chịu", như một tiếng bíp thông báo hiền). Hồ sơ mới:
 *  - Tổng ~0.21s, hai nhịp BẬT 0→0.085s và 0.115→0.21s, nghỉ
 *    30ms giữa hai nhịp — nhịp đôi là thứ làm tiếng "báo lỗi"
 *    khác hẳn tiếng bíp đơn.
 *  - Mỗi nhịp: sóng vuông xấp xỉ bằng chuỗi Fourier (hài cơ bản
 *    + hài 3 ×1/3 + hài 5 ×1/5) ở ~156Hz (mức 0.55) cộng một âm
 *    nghịch tai ~220Hz (quãng tritone so với 156Hz, mức 0.3) —
 *    âm sắc gắt + quãng nghịch là hai nguồn "khó chịu" chính.
 *  - Envelope mỗi nhịp: attack ~3ms (tránh click đầu nhịp), tắt
 *    NHẸ trong nhịp (exp(−1.2τ) — cuối nhịp còn ~90%, tiếng
 *    "đứng" đủ lâu thay vì tắt dốc đứng như hồ sơ cũ), ngắt dứt
 *    khoát ở cuối nhịp.
 *  - Đỉnh tổng chuẩn hoá về ≤0.9: gắt tối đa mà không vỡ tiếng.
 */
export function generateBeepBuffer(ctx: AudioContext): AudioBuffer {
  const sampleRate = ctx.sampleRate;
  const duration = 0.21;
  const length = Math.floor(sampleRate * duration);
  const buffer = ctx.createBuffer(1, length, sampleRate);
  const data = buffer.getChannelData(0);

  // Hai nhịp BẬT [bắt đầu, kết thúc) theo giây; giữa hai nhịp là
  // khoảng nghỉ im lặng hoàn toàn.
  const pulses: ReadonlyArray<readonly [number, number]> = [
    [0, 0.085],
    [0.115, 0.21],
  ];
  const BASE_FREQ = 156;
  const DISCORD_FREQ = 220;
  const ATTACK_S = 0.003;

  // Sóng vuông xấp xỉ bằng ba hài đầu của chuỗi Fourier của nó.
  const squareish = (phase: number) =>
    Math.sin(phase) + Math.sin(phase * 3) / 3 + Math.sin(phase * 5) / 5;

  let peak = 0;
  for (let i = 0; i < length; i++) {
    const t = i / sampleRate;
    let sample = 0;
    for (const [start, end] of pulses) {
      if (t < start || t >= end) continue;
      const local = t - start;
      const attack = Math.min(1, local / ATTACK_S);
      const envelope = attack * Math.exp(-1.2 * local);
      sample =
        (0.55 * squareish(2 * Math.PI * BASE_FREQ * local) +
          0.3 * Math.sin(2 * Math.PI * DISCORD_FREQ * local)) *
        envelope;
    }
    data[i] = sample;
    const abs = Math.abs(sample);
    if (abs > peak) peak = abs;
  }
  // Chuẩn hoá đỉnh về đúng 0.9 nếu vượt — chỉ hạ xuống, không
  // bao giờ khuếch đại thêm.
  if (peak > 0.9) {
    const scale = 0.9 / peak;
    for (let i = 0; i < length; i++) data[i] *= scale;
  }

  return buffer;
}

/**
 * Chuông hoàn thành bài (MỚI ở gói âm thanh): hai nốt sine 880Hz →
 * 1318.5Hz (quãng 5 đúng) nối tiếp, envelope lên/xuống mượt để tiếng
 * nhẹ, không gắt. Tổng ~0.35s.
 */
export function generateChimeBuffer(ctx: AudioContext): AudioBuffer {
  const sampleRate = ctx.sampleRate;
  const duration = 0.35;
  const length = Math.floor(sampleRate * duration);
  const buffer = ctx.createBuffer(1, length, sampleRate);
  const data = buffer.getChannelData(0);
  const notes = [
    { freq: 880, start: 0, dur: 0.16 },
    { freq: 1318.5, start: 0.13, dur: 0.22 },
  ];

  for (let i = 0; i < length; i++) {
    const t = i / sampleRate;
    let sample = 0;
    for (const note of notes) {
      const local = t - note.start;
      if (local < 0 || local > note.dur) continue;
      // Attack 10ms rồi tắt hàm mũ nhẹ — chuông nhỏ, không giật.
      const attack = Math.min(1, local / 0.01);
      const envelope = attack * Math.exp(-local * 9);
      sample += Math.sin(2 * Math.PI * note.freq * local) * envelope;
    }
    data[i] = sample * 0.5;
  }

  return buffer;
}

/**
 * Tiếng ăn mừng (Đợt 1 gói hiệu ứng ăn mừng, 2026-11-17): ba nốt sine
 * ĐI LÊN 659.25Hz (E5) → 987.77Hz (B5) → 1318.5Hz (E6) nối tiếp nhau,
 * mỗi nốt kèm hài bậc hai rất nhẹ cho tiếng sáng hơn chuông hoàn
 * thành thường — dành cho thành tích tầng cao nhất (vd gõ xong bài
 * đạt 100%). Envelope cùng khuôn chuông (attack 8ms, tắt hàm mũ)
 * nên tiếng vẫn nhẹ, không gắt. Tổng ~0.5s. Chỉ phát qua kênh hiệu
 * ứng như chuông hoàn thành (xem useKeyboardSound.playCelebrationSound).
 */
export function generateCelebrationBuffer(ctx: AudioContext): AudioBuffer {
  const sampleRate = ctx.sampleRate;
  const duration = 0.5;
  const length = Math.floor(sampleRate * duration);
  const buffer = ctx.createBuffer(1, length, sampleRate);
  const data = buffer.getChannelData(0);
  const notes = [
    { freq: 659.25, start: 0, dur: 0.15 },
    { freq: 987.77, start: 0.09, dur: 0.17 },
    { freq: 1318.5, start: 0.18, dur: 0.32 },
  ];

  for (let i = 0; i < length; i++) {
    const t = i / sampleRate;
    let sample = 0;
    for (const note of notes) {
      const local = t - note.start;
      if (local < 0 || local > note.dur) continue;
      // Attack 8ms rồi tắt hàm mũ nhẹ — cùng khuôn chuông hoàn thành.
      const attack = Math.min(1, local / 0.008);
      const envelope = attack * Math.exp(-local * 9);
      sample +=
        (Math.sin(2 * Math.PI * note.freq * local) +
          0.25 * Math.sin(2 * Math.PI * note.freq * 2 * local)) *
        envelope;
    }
    data[i] = sample * 0.5;
  }

  return buffer;
}

/** Phát một buffer qua gain node với hệ số cho trước. */
export function playBufferWithGain(
  ctx: AudioContext,
  buffer: AudioBuffer,
  gainValue: number,
): void {
  const source = ctx.createBufferSource();
  source.buffer = buffer;
  const gainNode = ctx.createGain();
  gainNode.gain.value = gainValue;
  source.connect(gainNode);
  gainNode.connect(ctx.destination);
  source.start(0);
}

/**
 * Nghe thử một skin ngay trong trang Cài đặt: tạo AudioContext riêng
 * cho lần bấm (bấm nút là user gesture nên không bị chính sách
 * autoplay chặn), phát với đúng gain hiệu dụng của kênh phím, rồi tự
 * đóng context khi phát xong.
 */
export function previewKeySkin(skin: KeySoundSkin, gainScale: number): void {
  try {
    const ctx = new AudioContext();
    void ctx.resume().catch(() => {});
    const buffer = generateKeyClickBuffer(ctx, skin);
    // Gain gốc của click là 0.5 (như ở trang luyện) × hệ số kênh.
    playBufferWithGain(ctx, buffer, 0.5 * gainScale);
    window.setTimeout(() => {
      ctx.close().catch(() => {});
    }, 300);
  } catch {
    // Môi trường không hỗ trợ WebAudio — nghe thử im lặng là chấp nhận được.
  }
}
