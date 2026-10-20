/**
 * GameTimer — countdown timer for the current turn
 */

import { useState, useEffect, useCallback } from 'react';

interface GameTimerProps {
  deadline: number;    // timestamp in ms
  isMyTurn: boolean;
}

export default function GameTimer({ deadline, isMyTurn }: GameTimerProps) {
  const [remaining, setRemaining] = useState(0);

  const updateTimer = useCallback(() => {
    const now = Date.now();
    const diff = Math.max(0, deadline - now);
    setRemaining(diff);
  }, [deadline]);

  useEffect(() => {
    updateTimer();
    const interval = setInterval(updateTimer, 50);
    return () => clearInterval(interval);
  }, [updateTimer]);

  const seconds = Math.ceil(remaining / 1000);
  const progress = deadline > 0 ? Math.min(1, remaining / 10000) : 0; // 10s max
  const isLow = seconds <= 3;

  return (
    <div className="flex flex-col items-center gap-1">
      <div className={`text-3xl font-bold tabular-nums transition-colors ${
        isLow ? 'text-red-400 animate-pulse' : isMyTurn ? 'text-emerald-400' : 'text-gray-400'
      }`}>
        {seconds}s
      </div>
      <div className="w-32 h-1.5 bg-white/10 rounded-full overflow-hidden">
        <div
          className={`h-full rounded-full transition-all duration-100 ${
            isLow ? 'bg-red-500' : 'bg-emerald-500'
          }`}
          style={{ width: `${progress * 100}%` }}
        />
      </div>
    </div>
  );
}
