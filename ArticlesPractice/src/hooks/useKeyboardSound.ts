import { useCallback, useEffect, useRef } from 'react';
import { useSettingsStore } from './useSettings';

/**
 * Keyboard sound effects.
 *
 * FE-10: `enabled` used to be a private useState in this hook while the
 * Practice page ALSO kept a settings value and pushed it back into the hook
 * with an effect that ran on every render (the returned object identity
 * changed each render). The toolbar toggle therefore got overwritten
 * immediately and never persisted.
 *
 * Now the single source of truth is the shared settings store
 * (useSettings): `enabled` is read from it, `toggle`/`setEnabled` write to
 * it. The page's sync effect now writes back the very same value, so it is
 * a harmless no-op, and the toggle persists to localStorage like every
 * other setting.
 *
 * The `initialEnabled` argument is kept for API compatibility with existing
 * callers; the settings store (initialized from the same localStorage key)
 * is authoritative.
 */
export function useKeyboardSound(_initialEnabled = true) {
  const enabled = useSettingsStore((s) => s.settings.keyboardSoundEnabled);
  const updateSettings = useSettingsStore((s) => s.updateSettings);

  const enabledRef = useRef(enabled);
  enabledRef.current = enabled;

  const audioCtxRef = useRef<AudioContext | null>(null);
  const keyBufferRef = useRef<AudioBuffer | null>(null);
  const beepBufferRef = useRef<AudioBuffer | null>(null);

  const getContext = useCallback(() => {
    if (!audioCtxRef.current || audioCtxRef.current.state === 'closed') {
      audioCtxRef.current = new AudioContext();
      // Buffers are tied to the old context's sample rate — regenerate.
      keyBufferRef.current = null;
      beepBufferRef.current = null;
    }
    if (audioCtxRef.current.state === 'suspended') {
      // FE-10: resume() returns a promise — don't leave it unhandled.
      audioCtxRef.current.resume().catch(() => {});
    }
    return audioCtxRef.current;
  }, []);

  // Generate a synthetic mechanical keyboard click sound
  const generateKeyClickBuffer = useCallback((ctx: AudioContext): AudioBuffer => {
    const sampleRate = ctx.sampleRate;
    const duration = 0.06;
    const length = Math.floor(sampleRate * duration);
    const buffer = ctx.createBuffer(1, length, sampleRate);
    const data = buffer.getChannelData(0);

    for (let i = 0; i < length; i++) {
      const t = i / sampleRate;
      // Sharp attack with fast decay — mimics mechanical switch click
      const envelope = Math.exp(-t * 80) * 0.6;
      // Mix of noise + brief tone for metallic click
      const noise = (Math.random() * 2 - 1) * 0.4;
      const tone = Math.sin(2 * Math.PI * 3500 * t) * 0.3;
      const tone2 = Math.sin(2 * Math.PI * 5200 * t) * 0.15;
      data[i] = (noise + tone + tone2) * envelope;
    }

    return buffer;
  }, []);

  // Generate an error beep sound
  const generateBeepBuffer = useCallback((ctx: AudioContext): AudioBuffer => {
    const sampleRate = ctx.sampleRate;
    const duration = 0.12;
    const length = Math.floor(sampleRate * duration);
    const buffer = ctx.createBuffer(1, length, sampleRate);
    const data = buffer.getChannelData(0);

    for (let i = 0; i < length; i++) {
      const t = i / sampleRate;
      const envelope = Math.exp(-t * 20) * 0.3;
      const tone = Math.sin(2 * Math.PI * 440 * t);
      data[i] = tone * envelope;
    }

    return buffer;
  }, []);

  // Play the keyboard click sound
  const playKeySound = useCallback(() => {
    if (!enabledRef.current) return;

    const ctx = getContext();
    if (!keyBufferRef.current) {
      keyBufferRef.current = generateKeyClickBuffer(ctx);
    }

    const source = ctx.createBufferSource();
    source.buffer = keyBufferRef.current;

    const gainNode = ctx.createGain();
    gainNode.gain.value = 0.5;

    source.connect(gainNode);
    gainNode.connect(ctx.destination);
    source.start(0);
  }, [getContext, generateKeyClickBuffer]);

  // Play error beep sound
  const playBeep = useCallback(() => {
    if (!enabledRef.current) return;

    const ctx = getContext();
    if (!beepBufferRef.current) {
      beepBufferRef.current = generateBeepBuffer(ctx);
    }

    const source = ctx.createBufferSource();
    source.buffer = beepBufferRef.current;

    const gainNode = ctx.createGain();
    gainNode.gain.value = 0.3;

    source.connect(gainNode);
    gainNode.connect(ctx.destination);
    source.start(0);
  }, [getContext, generateBeepBuffer]);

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
  };
}
