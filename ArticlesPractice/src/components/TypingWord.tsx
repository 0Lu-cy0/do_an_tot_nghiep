import { useMemo } from 'react';
import type { Word } from '../types';

interface TypingWordProps {
  word: Word;
  isActive: boolean;   // Is this the currently-being-typed word
  isDictation: boolean; // Hide the original text
  onClick?: (word: string, event: React.MouseEvent) => void;
}

interface CharSegment {
  type: 'correct' | 'wrong' | 'pending' | 'complete' | 'cursor';
  text: string;
}

export default function TypingWord({ word, isActive, isDictation, onClick }: TypingWordProps) {
  const segments = useMemo((): CharSegment[] => {
    const result: CharSegment[] = [];

    if (!word.input.length) {
      // No input yet — show full word as pending
      // Insert cursor at the beginning if active
      if (isActive) {
        result.push({ type: 'cursor', text: '' });
      }
      result.push({ type: 'pending', text: word.word });
      return result;
    }

    // Full word typed and fully correct
    if (word.input.length >= word.word.length) {
      const isFullCorrect = word.input.toLowerCase() === word.word.toLowerCase();
      if (isFullCorrect) {
        result.push({ type: 'complete', text: word.input });
        return result;
      }
    }

    // Compare character by character
    let currentType: 'correct' | 'wrong' | null = null;
    let currentText = '';

    for (let i = 0; i < word.input.length; i++) {
      const inputChar = word.input[i];
      const expectedChar = word.word[i];
      const isRight = expectedChar && inputChar.toLowerCase() === expectedChar.toLowerCase();

      const charType = isRight ? 'correct' : 'wrong';

      if (charType === currentType) {
        currentText += inputChar;
      } else {
        if (currentType !== null) {
          result.push({ type: currentType, text: currentText });
        }
        currentType = charType;
        currentText = inputChar;
      }
    }

    if (currentType !== null) {
      result.push({ type: currentType, text: currentText });
    }

    // Insert cursor at current position if active and not fully typed
    if (isActive && word.input.length < word.word.length) {
      result.push({ type: 'cursor', text: '' });
    }

    // Remaining untyped characters
    if (word.input.length < word.word.length) {
      result.push({ type: 'pending', text: word.word.slice(word.input.length) });
    }

    return result;
  }, [word.input, word.word, isActive]);

  const isCompleted = word.input.length >= word.word.length;
  const canClick = word.type === 'word';

  const handleKeyDown = (e: React.KeyboardEvent<HTMLSpanElement>) => {
    if (!canClick || !onClick) return;
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      // Simulate MouseEvent coordinates at bottom-left of the word
      const rect = e.currentTarget.getBoundingClientRect();
      const mockEvent = {
        clientX: rect.left,
        clientY: rect.bottom,
        stopPropagation: () => {},
        preventDefault: () => {},
      } as unknown as React.MouseEvent;
      onClick(word.word, mockEvent);
    }
  };

  return (
    <span
      role={canClick ? 'button' : undefined}
      tabIndex={canClick ? 0 : undefined}
      aria-label={canClick ? `Tra từ: ${word.word}` : undefined}
      className={`typing-word outline-none focus-visible:ring-1 focus-visible:ring-violet-500 rounded-sm ${isCompleted ? 'is-completed' : 'is-pending'} ${isActive ? 'is-active' : ''} ${
        canClick ? 'cursor-pointer hover:bg-white/10 rounded-sm transition-colors' : ''
      }`}
      onClick={(e) => canClick && onClick?.(word.word, e)}
      onKeyDown={handleKeyDown}
    >
      {segments.map((seg, i) => {
        // Cursor element
        if (seg.type === 'cursor') {
          return (
            <span
              key={`cursor-${i}`}
              className="inline-block w-[2px] h-[1.1em] bg-emerald-400 animate-blink align-text-bottom relative top-[0.12em] mx-[0px]"
            />
          );
        }

        if (seg.type === 'pending' && isDictation && word.type === 'word') {
          // In dictation mode, show hidden chars for pending text (styled to look like underscores)
          return (
            <span key={i} className="inline-block">
              {seg.text.split('').map((char, ci) => (
                <span
                  key={ci}
                  className="dictation-char-hidden inline-block w-[0.55em] text-center mx-[1px] border-b border-white/20 text-transparent select-none transition-all duration-200"
                >
                  {char}
                </span>
              ))}
            </span>
          );
        }

        const className =
          seg.type === 'correct'
            ? isActive
              ? 'text-emerald-400 font-medium'
              : 'text-emerald-400/70'
            : seg.type === 'wrong'
              ? 'text-red-400 bg-red-400/10 rounded-sm'
              : seg.type === 'complete'
                ? ''
                : isDictation && word.type === 'word'
                  ? 'opacity-0'
                  : 'opacity-35';

        return (
          <span key={i} className={className}>
            {seg.text}
          </span>
        );
      })}
    </span>
  );
}
