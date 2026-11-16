import { useCallback, useEffect, useRef } from 'react';
import { useSettingsStore } from './useSettings';
import { effectsGainScale, keyGainScale } from '../utils/audioLevels';
import {
  generateBeepBuffer,
  generateCelebrationBuffer,
  generateChimeBuffer,
  generateKeyClickBuffer,
  playBufferWithGain,
} from '../utils/keySound';
import type { KeySoundSkin } from '../types';

/**
 * Keyboard sound effects + effect sounds (WebAudio-synthesized, no files).
 *
 * FE-10: `enabled` used to be a private useState in this hook while the
 * Practice page ALSO kept a settings value and pushed it back into the hook
 * with an effect that ran on every render. The toolbar toggle therefore got
 * overwritten immediately and never persisted. Now the single source of
 * truth is the shared settings store (useSettings): `enabled` is read from
 * it, `toggle`/`setEnabled` write to it.
 *
 * Gói âm thanh theo kênh (2026-10-26): tiếng click dùng SKIN đã chọn
 * (`keySoundSkin`, mặc định 'mechanical' = hồ sơ click cũ) với gain
 * 0.5 × kênh phím; beep lỗi là còi hai nhịp gắt (hồ sơ mới
 * 2026-11-04 trong utils/keySound — beep sine cũ quá hiền), gain
 * 0.5 × kênh hiệu ứng, và VẪN gác bởi `keyboardSoundEnabled` như trước (tắt tiếng phím
 * = tắt cả beep — hành vi cũ không đổi) cộng thêm công tắc hiệu ứng;
 * chuông hoàn thành bài (mới) chỉ gác bởi công tắc hiệu ứng. Mọi giá
 * trị đọc tươi từ store khi phát nên đổi cài đặt giữa buổi có hiệu lực
 * ngay, không cần remount.
 *
 * The `initialEnabled` argument is kept for API compatibility with
 * existing callers; the settings store is authoritative.
 */
export function useKeyboardSound(_initialEnabled = true) {
  const enabled = useSettingsStore((s) => s.settings.keyboardSoundEnabled);
  const updateSettings = useSettingsStore((s) => s.updateSettings);

  const enabledRef = useRef(enabled);
  enabledRef.current = enabled;

  const audioCtxRef = useRef<AudioContext | null>(null);
  const keyBufferRef = useRef<{ skin: KeySoundSkin; buffer: AudioBuffer } | null>(null);
  const beepBufferRef = useRef<AudioBuffer | null>(null);
  const chimeBufferRef = useRef<AudioBuffer | null>(null);
  const celebrationBufferRef = useRef<AudioBuffer | null>(null);

  const getContext = useCallback(() => {
    if (!audioCtxRef.current || audioCtxRef.current.state === 'closed') {
      audioCtxRef.current = new AudioContext();
      // Buffers are tied to the old context's sample rate — regenerate.
      keyBufferRef.current = null;
      beepBufferRef.current = null;
      chimeBufferRef.current = null;
      celebrationBufferRef.current = null;
    }
    if (audioCtxRef.current.state === 'suspended') {
      // FE-10: resume() returns a promise — don't leave it unhandled.
      audioCtxRef.current.resume().catch(() => {});
    }
    return audioCtxRef.current;
  }, []);

  // Play the keyboard click sound (skin-aware, key-channel gain)
  const playKeySound = useCallback(() => {
    if (!enabledRef.current) return;
    const settings = useSettingsStore.getState().settings;
    const skin = settings.keySoundSkin;

    const ctx = getContext();
    if (!keyBufferRef.current || keyBufferRef.current.skin !== skin) {
      keyBufferRef.current = { skin, buffer: generateKeyClickBuffer(ctx, skin) };
    }
    playBufferWithGain(ctx, keyBufferRef.current.buffer, 0.5 * keyGainScale(settings));
  }, [getContext]);

  // Play error beep sound (legacy gate + effects channel).
  // Gain 0.5 (2026-11-04, cùng lượt đổi hồ sơ còi hai nhịp):
  // hồ sơ cũ phát ở 0.3 nên dù đổi âm sắc vẫn nhỏ; 0.5 × kênh
  // hiệu ứng để tiếng lỗi đủ nổi, vẫn tôn trọng mức user đặt.
  const playBeep = useCallback(() => {
    if (!enabledRef.current) return;
    const settings = useSettingsStore.getState().settings;
    if (!settings.effectsEnabled) return;

    const ctx = getContext();
    if (!beepBufferRef.current) {
      beepBufferRef.current = generateBeepBuffer(ctx);
    }
    playBufferWithGain(ctx, beepBufferRef.current, 0.5 * effectsGainScale(settings));
  }, [getContext]);

  // Play the soft completion chime (article finished; effects channel only)
  const playCompleteChime = useCallback(() => {
    const settings = useSettingsStore.getState().settings;
    if (!settings.effectsEnabled) return;

    const ctx = getContext();
    if (!chimeBufferRef.current) {
      chimeBufferRef.current = generateChimeBuffer(ctx);
    }
    playBufferWithGain(ctx, chimeBufferRef.current, 0.3 * effectsGainScale(settings));
  }, [getContext]);

  // Play the celebration sound (top-tier achievement, e.g. a 100%
  // article completion; effects channel only, same gate + gain shape
  // as the completion chime — no separate settings toggle).
  const playCelebrationSound = useCallback(() => {
    const settings = useSettingsStore.getState().settings;
    if (!settings.effectsEnabled) return;

    const ctx = getContext();
    if (!celebrationBufferRef.current) {
      celebrationBufferRef.current = generateCelebrationBuffer(ctx);
    }
    playBufferWithGain(ctx, celebrationBufferRef.current, 0.3 * effectsGainScale(settings));
  }, [getContext]);

  const setEnabled = useCallback((value: boolean) => {
    updateSettings({ keyboardSoundEnabled: value });
  }, [updateSettings]);

  const toggle = useCallback(() => {
    const current = useSettingsStore.getState().settings.keyboardSoundEnabled;
    updateSettings({ keyboardSoundEnabled: !current });
  }, [updateSettings]);

  // FE-10: close the AudioContext on unmount — browsers cap the number of
  // live contexts (~6), so leaking one per Practice-page visit eventually
  // breaks sound entirely.
  useEffect(() => {
    return () => {
      const ctx = audioCtxRef.current;
      audioCtxRef.current = null;
      keyBufferRef.current = null;
      beepBufferRef.current = null;
      chimeBufferRef.current = null;
      celebrationBufferRef.current = null;
      if (ctx && ctx.state !== 'closed') {
        ctx.close().catch(() => {});
      }
    };
  }, []);

  return {
    enabled,
    setEnabled,
    toggle,
    playKeySound,
    playBeep,
    playCompleteChime,
    playCelebrationSound,
  };
}
