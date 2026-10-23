/**
 * GameScreen — main gameplay screen
 * Shows players, lives, timer, word input, chain, hints, chat
 * Spec: Section 8.1, screen 4
 */

import { useState, useRef, useEffect } from 'react';
import { useWordChainStore } from '../../stores/wordChainStore';
import GameTimer from './GameTimer';
import WordChainDisplay from './WordChainDisplay';
import ChatPanel from './ChatPanel';

export default function GameScreen() {
  const user = useWordChainStore((s) => s.user);
  const players = useWordChainStore((s) => s.players);
  const wordChain = useWordChainStore((s) => s.wordChain);
  const currentTurnUserId = useWordChainStore((s) => s.currentTurnUserId);
  const turnDeadline = useWordChainStore((s) => s.turnDeadline);
  const myLives = useWordChainStore((s) => s.myLives);
  const gameMode = useWordChainStore((s) => s.gameMode);
  const hintsUsed = useWordChainStore((s) => s.hintsUsed);
  const hintWords = useWordChainStore((s) => s.hintWords);
  const submitWordAction = useWordChainStore((s) => s.submitWord);
  const requestHintAction = useWordChainStore((s) => s.requestHint);
  const roomCode = useWordChainStore((s) => s.roomCode);
  const pendingWord = useWordChainStore((s) => s.pendingWord);
  const rejectedWord = useWordChainStore((s) => s.rejectedWord);
  const clearRejectedWord = useWordChainStore((s) => s.clearRejectedWord);
  const socketError = useWordChainStore((s) => s.socketError);

  const [inputWord, setInputWord] = useState('');
  const inputRef = useRef<HTMLInputElement>(null);
  const prevPendingRef = useRef<string | null>(null);

  const isMyTurn = currentTurnUserId === user?.id;
  const lastWord = wordChain.length > 0 ? wordChain[wordChain.length - 1] : '';
  const requiredLetter = lastWord ? lastWord.charAt(lastWord.length - 1).toUpperCase() : '';

  // Auto-focus input when it's my turn
  useEffect(() => {
    if (isMyTurn && inputRef.current) {
      inputRef.current.focus();
    }
  }, [isMyTurn]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = inputWord.trim().toLowerCase();
    if (!trimmed || !isMyTurn) return;
    // P0-2: KHÔNG xoá ô nhập ngay khi gửi — chỉ xoá khi server chấp nhận
    // (word:accepted). Nếu bị từ chối, từ được giữ nguyên để người chơi sửa.
    submitWordAction(trimmed);
  };

  // P0-2: phán quyết cho từ vừa nộp — được chấp nhận (pendingWord về null mà
  // không có rejectedWord) thì mới dọn ô nhập; bị từ chối thì giữ nguyên.
  useEffect(() => {
    if (prevPendingRef.current && !pendingWord && !rejectedWord) {
      setInputWord('');
    }
    prevPendingRef.current = pendingWord;
  }, [pendingWord, rejectedWord]);

  // Lý do từ chối suy từ dữ kiện client đã có chắc chắn (chuỗi hiện tại, chữ
  // cái yêu cầu, độ dài) — dùng nguyên văn các thông điệp của submitWord
  // phía server (server/src/game/game.ts). Trường hợp còn lại duy nhất sau
  // khi loại trừ ba lý do trên là từ không có trong từ điển của server.
  const rejectionReason = (() => {
    if (!rejectedWord) return null;
    if (rejectedWord.length < 2 || rejectedWord.length > 24) {
      return 'Từ phải từ 2-24 ký tự';
    }
    if (requiredLetter && rejectedWord.charAt(0).toUpperCase() !== requiredLetter) {
      return `Từ phải bắt đầu bằng chữ "${requiredLetter.toLowerCase()}"`;
    }
    if (wordChain.includes(rejectedWord)) {
      return 'Từ đã được sử dụng';
    }
    return 'Từ không có trong từ điển';
  })();

  // Get current turn player info
  const currentPlayer = players.find((p) => p.id === currentTurnUserId);

  return (
    <div className="max-w-4xl mx-auto p-4 space-y-4">
      {/* Game Header */}
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <span className="text-lg">
            {gameMode === 'solo_rank' ? '⚔️' : gameMode === 'vocab_practice' ? '📚' : '🏠'}
          </span>
          <span className="text-sm font-medium text-gray-300">
            {gameMode === 'solo_rank' ? 'Đấu hạng đơn' : gameMode === 'vocab_practice' ? 'Học từ mới' : 'Phòng riêng'}
          </span>
        </div>
        <span className="text-xs text-gray-500">
          Chuỗi: {wordChain.length} từ
        </span>
      </div>

      {/* Players Bar */}
      <div className="flex gap-2 overflow-x-auto pb-2">
        {players.map((p) => {
          const isCurrentTurn = p.id === currentTurnUserId;
          const isDead = p.lives <= 0;
          const isMe = p.id === user?.id;

          return (
            <div
              key={p.id}
              className={`flex-shrink-0 flex items-center gap-2 px-3 py-2 rounded-xl border transition-all
                ${isDead
                  ? 'bg-red-950/20 border-red-500/10 opacity-50'
                  : isCurrentTurn
                    ? 'bg-emerald-500/10 border-emerald-500/30 ring-1 ring-emerald-500/20'
                    : 'bg-white/[0.02] border-white/5'
                }
                ${isMe ? 'ring-1 ring-sky-500/30' : ''}
              `}
            >
              <span className="text-lg">{p.avatar}</span>
              <div className="min-w-0">
                <p className={`text-xs font-medium truncate max-w-[80px] ${isMe ? 'text-sky-300' : 'text-gray-300'}`}>
                  {p.displayName}
                  {p.isBot && <span className="text-gray-600 ml-1">🤖</span>}
                </p>
                <div className="flex gap-0.5">
                  {Array.from({ length: 3 }).map((_, i) => (
                    <span key={i} className={`text-xs ${i < p.lives ? 'text-red-400' : 'text-gray-700'}`}>
                      ❤️
                    </span>
                  ))}
                </div>
              </div>
            </div>
          );
        })}
      </div>

      {/* Timer + Current Turn */}
      <div className="text-center space-y-2">
        <GameTimer deadline={turnDeadline} isMyTurn={isMyTurn} />
        {currentPlayer && (
          <p className="text-sm text-gray-400">
            {isMyTurn ? (
              <span className="text-emerald-400 font-semibold">Lượt của bạn!</span>
            ) : (
              <span>Lượt của <strong className="text-white">{currentPlayer.displayName}</strong></span>
            )}
          </p>
        )}
      </div>

      {/* Required letter indicator */}
      {requiredLetter && (
        <div className="text-center">
          <p className="text-xs text-gray-500 mb-1">Từ tiếp theo phải bắt đầu bằng</p>
          <span className="inline-block w-12 h-12 rounded-xl bg-gradient-to-br from-emerald-500/20 to-teal-500/20 border border-emerald-500/30 text-2xl font-bold text-emerald-400 leading-[48px]">
            {requiredLetter}
          </span>
        </div>
      )}

      {/* Word Input */}
      <form onSubmit={handleSubmit} className="flex gap-2">
        <input
          ref={inputRef}
          type="text"
          value={inputWord}
          onChange={(e) => {
            setInputWord(e.target.value.replace(/[^a-zA-Z]/g, ''));
            // Người chơi bắt đầu sửa từ → ẩn lý do từ chối của lần nộp trước.
            if (rejectedWord) clearRejectedWord();
          }}
          placeholder={isMyTurn ? `Nhập từ bắt đầu bằng "${requiredLetter}"...` : 'Chờ lượt của bạn...'}
          disabled={!isMyTurn || myLives <= 0}
          className="flex-1 px-4 py-3 bg-white/5 border border-white/10 rounded-xl text-white text-lg placeholder-gray-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/50 disabled:opacity-40 disabled:cursor-not-allowed transition-all"
          autoComplete="off"
        />
        <button
          type="submit"
          disabled={!isMyTurn || !inputWord.trim() || myLives <= 0}
          className="px-6 py-3 bg-emerald-600 hover:bg-emerald-500 text-white font-semibold rounded-xl transition-all disabled:opacity-30 disabled:cursor-not-allowed"
        >
          Gửi
        </button>
      </form>

      {/* P0-2: lý do từ bị từ chối, hiện ngay dưới ô nhập */}
      {rejectedWord && rejectionReason && (
        <p role="alert" className="text-sm text-red-400 -mt-2">
          ❌ Từ “{rejectedWord}” bị từ chối: {rejectionReason}. Bạn mất 1 mạng — từ vẫn được giữ trong ô để sửa cho lượt sau.
        </p>
      )}

      {/* Hints */}
      <div className="flex items-center gap-3 flex-wrap">
        <button
          onClick={requestHintAction}
          disabled={hintsUsed >= 3 || myLives <= 0}
          className="px-4 py-1.5 bg-amber-600/20 hover:bg-amber-600/30 border border-amber-500/20 text-amber-300 text-sm rounded-lg transition-all disabled:opacity-30 disabled:cursor-not-allowed"
        >
          💡 Gợi ý ({3 - hintsUsed} lần còn)
        </button>

        {hintWords.length > 0 && (
          <div className="flex items-center gap-2">
            <span className="text-xs text-gray-500">Gợi ý:</span>
            {hintWords.map((w) => (
              <span key={w} className="px-2 py-0.5 bg-amber-500/10 text-amber-300 border border-amber-500/20 rounded text-sm">
                {w}
              </span>
            ))}
          </div>
        )}

        {/* P0-2: lỗi xin gợi ý từ server (code HINT_FAILED) hiện tại chỗ */}
        {socketError?.code === 'HINT_FAILED' && (
          <p role="alert" className="w-full text-sm text-red-400">
            ❌ {socketError.message}
          </p>
        )}
      </div>

      {/* Word Chain */}
      <div className="bg-white/[0.02] border border-white/5 rounded-xl p-4">
        <h4 className="text-xs font-medium text-gray-500 mb-2">Chuỗi từ đã nối</h4>
        <WordChainDisplay chain={wordChain} />
      </div>

      {/* Lives indicator for current user */}
      {myLives <= 0 && (
        <div className="text-center py-4 bg-red-950/20 border border-red-500/20 rounded-xl">
          <p className="text-red-400 font-medium">Bạn đã bị loại!</p>
          <p className="text-sm text-gray-500 mt-1">Đợi ván kết thúc để xem kết quả...</p>
        </div>
      )}

      {/* Chat (room channel during game) */}
      <ChatPanel channel="room" roomCode={roomCode || undefined} className="h-[180px]" />
    </div>
  );
}
