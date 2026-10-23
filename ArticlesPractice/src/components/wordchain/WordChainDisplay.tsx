/**
 * WordChainDisplay — shows the chain of words played so far
 */

interface WordChainDisplayProps {
  chain: string[];
  className?: string;
}

export default function WordChainDisplay({ chain, className = '' }: WordChainDisplayProps) {
  if (chain.length === 0) return null;

  return (
    <div className={`flex flex-wrap gap-1.5 items-center ${className}`}>
      {chain.map((word, i) => {
        const isFirst = i === 0;
        const isLast = i === chain.length - 1;
        const lastChar = word.charAt(word.length - 1).toUpperCase();

        return (
          <span key={`${word}-${i}`} className="flex items-center gap-0.5">
            <span
              className={`inline-block px-2.5 py-1 rounded-lg text-sm font-medium transition-all
                ${isLast
                  ? 'bg-[rgb(var(--wc-accent-rgb)/0.2)] text-[var(--wc-accent-text-soft)] border border-[rgb(var(--wc-accent-rgb)/0.3)] ring-1 ring-[rgb(var(--wc-accent-rgb)/0.2)]'
                  : isFirst
                    ? 'bg-violet-500/20 text-violet-300 border border-violet-500/30'
                    : 'bg-white/5 text-gray-300 border border-white/10'
                }
              `}
            >
              {word}
            </span>
            {!isLast && (
              <span className="text-xs text-gray-600 mx-0.5">
                <span className="inline-block w-4 h-4 rounded-full bg-white/5 text-center leading-4 text-[10px] font-bold text-[var(--wc-accent-text)]">
                  {lastChar}
                </span>
              </span>
            )}
          </span>
        );
      })}
    </div>
  );
}
