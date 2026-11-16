/**
 * HoverableText — wraps text content, makes each word hoverable/tappable
 * Triggers WordPopup on hover (desktop) or tap (mobile)
 * Spec: FR-09, Section 8.2
 */

import { useState, useCallback } from 'react';
import WordPopup from './WordPopup';

interface HoverableTextProps {
  text: string;
  className?: string;
}

export default function HoverableText({ text, className = '' }: HoverableTextProps) {
  const [activeWord, setActiveWord] = useState<string | null>(null);
  const [popupPos, setPopupPos] = useState({ x: 0, y: 0 });

  const handleWordClick = useCallback((word: string, e: React.MouseEvent) => {
    // Chỉ giữ ký tự chữ (Unicode — gồm chữ có dấu phụ như "café"):
    // trước đây lọc [^a-zA-Z] cắt "café" thành "caf" khi tra cứu.
    const cleanWord = word.replace(/[^\p{L}\p{M}]/gu, '');
    if (cleanWord.length < 2) return;

    setPopupPos({ x: e.clientX, y: e.clientY });
    setActiveWord(cleanWord.toLowerCase());
  }, []);

  const handleClose = useCallback(() => {
    setActiveWord(null);
  }, []);

  // Split text into words while preserving whitespace and punctuation
  const tokens = text.split(/(\s+)/);

  return (
    <span className={className}>
      {tokens.map((token, i) => {
        // If it's whitespace, render as-is
        if (/^\s+$/.test(token)) {
          return <span key={i}>{token}</span>;
        }

        // Split token into word part and punctuation — lớp ký tự là
        // chữ Unicode (\p{L}/\p{M}) để từ có dấu phụ ("café,") là
        // MỘT vùng bấm nguyên vẹn, không bị cắt ở ký tự có dấu.
        const match = token.match(/^([^\p{L}\p{M}]*)([\p{L}\p{M}]+)([^\p{L}\p{M}]*)$/u);
        if (!match) {
          return <span key={i}>{token}</span>;
        }

        const [, prefix, word, suffix] = match;

        return (
          <span key={i}>
            {prefix}
            <span
              onClick={(e) => handleWordClick(word, e)}
              className="cursor-pointer hover:text-emerald-400 hover:underline decoration-emerald-500/30 transition-colors"
            >
              {word}
            </span>
            {suffix}
          </span>
        );
      })}

      {activeWord && (
        <WordPopup
          word={activeWord}
          position={popupPos}
          onClose={handleClose}
        />
      )}
    </span>
  );
}
