import { useCallback, useRef, useState } from 'react';

export function useKeyboardSound(initialEnabled = true) {
  const [enabled, setEnabled] = useState(initialEnabled);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const keyBufferRef = useRef<AudioBuffer | null>(null);
  const beepBufferRef = useRef<AudioBuffer | null>(null);

  const getContext = useCallback(() => {
    if (!audioCtxRef.current) {
      audioCtxRef.current = new AudioContext();
    }
    if (audioCtxRef.current.state === 'suspended') {
      audioCtxRef.current.resume();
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
    if (!enabled) return;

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
  }, [enabled, getContext, generateKeyClickBuffer]);

  // Play error beep sound
  const playBeep = useCallback(() => {
    if (!enabled) return;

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
  }, [enabled, getContext, generateBeepBuffer]);

  const toggle = useCallback(() => {
    setEnabled(prev => !prev);
  }, []);

  return {
    enabled,
    setEnabled,
    toggle,
    playKeySound,
    playBeep,
  };
}
