/**
 * GameScreen — main gameplay screen
 * Shows players, lives, timer, word input, chain, hints, chat
 * Spec: Section 8.1, screen 4
 */

import { useState, useRef, useEffect } from 'react';
import { useWordChainStore } from '../../stores/wordChainStore';
import GameTimer, { turnDurationForMode } from './GameTimer';
import WordChainDisplay from './WordChainDisplay';
import ChatPanel from './ChatPanel';
import {
  IconBookOpen,
  IconBot,
  IconFlag,
  IconHeart,
  IconLightbulb,
  IconLogOut,
  IconSwords,
  IconUsers,
} from './icons';

export default function GameScreen() {
  const user = useWordChainStore((s) => s.user);
  const players = useWordChainStore((s) => s.players);
  const wordChain = useWordChainStore((s) => s.wordChain);
  const currentTurnUserId = useWordChainStore((s) => s.currentTurnUserId);
  const turnDeadline = useWordChainStore((s) => s.turnDeadline);
  const turnDurationMs = useWordChainStore((s) => s.turnDurationMs);
  const serverClockOffsetMs = useWordChainStore((s) => s.serverClockOffsetMs);
  const requiredLetter = useWordChainStore((s) => s.requiredLetter);
  const myLives = useWordChainStore((s) => s.myLives);
  const gameMode = useWordChainStore((s) => s.gameMode);
  const hintsUsed = useWordChainStore((s) => s.hintsUsed);
  const hintWords = useWordChainStore((s) => s.hintWords);
  const submitWordAction = useWordChainStore((s) => s.submitWord);
  const requestHintAction = useWordChainStore((s) => s.requestHint);
  const leaveMatchAction = useWordChainStore((s) => s.leaveMatch);
  const roomCode = useWordChainStore((s) => s.roomCode);
  const matchId = useWordChainStore((s) => s.matchId);
  const pendingWord = useWordChainStore((s) => s.pendingWord);
  const rejectedWord = useWordChainStore((s) => s.rejectedWord);
  const rejectedCode = useWordChainStore((s) => s.rejectedCode);
  const serverRejectionReason = useWordChainStore((s) => s.rejectionReason);
  const clearRejectedWord = useWordChainStore((s) => s.clearRejectedWord);
  const socketError = useWordChainStore((s) => s.socketError);
  const presenceByPlayer = useWordChainStore((s) => s.presenceByPlayer);
  const eventFeed = useWordChainStore((s) => s.eventFeed);

  const [inputWord, setInputWord] = useState('');
  // P2-13: hộp xác nhận cho nút "Bỏ ván" — rời giữa chừng là hành động
  // không quay lại được nên không bấm một chạm như trước (trước đây
  // trong trận còn không có lối thoát nào — E12).
  const [confirmForfeit, setConfirmForfeit] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const prevPendingRef = useRef<string | null>(null);

  const isMyTurn = currentTurnUserId === user?.id;
  // requiredLetter đọc từ store — NGUỒN DUY NHẤT lấy từ dữ liệu server
  // (trường 'requiredLetter' của 'turn:start'/'match:state', chuỗi của
  // 'word:accepted'). Trước đây component tự suy từ wordChain nên ở
  // lượt đầu (wordChain qua 'match:start' còn rỗng) placeholder hiện
  // `bắt đầu bằng ""` trong khi các lượt sau lại đúng.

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

  // Lý do từ chối: ƯU TIÊN message nguyên văn từ server qua sự kiện
  // 'word:rejected' (Đợt 2). Chỉ khi sự kiện thật không tới (store giữ
  // rejectionReason = null qua fallback suy luận life:lost của Đợt 1) mới
  // tự suy từ dữ kiện client: độ dài → chữ cái yêu cầu → đã dùng → còn
  // lại là không có trong từ điển (đúng các thông điệp của submitWord).
  const inferredReason = (() => {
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
  const rejectionReason = serverRejectionReason ?? inferredReason;
  // Bốn mã này phía server đều qua loseLife nên trừ 1 mạng; các mã còn
  // lại (chưa tới lượt / quá hạn lượt / ván kết thúc) thì không. Với
  // fallback suy luận (không có code) thì chắc chắn đã mất mạng qua
  // life:lost nên coi như có trừ.
  const LIFE_LOSS_REJECTION_CODES = new Set([
    'INVALID_LENGTH', 'NOT_IN_DICTIONARY', 'WRONG_START_LETTER', 'ALREADY_USED',
  ]);
  const rejectionCostLife = rejectedCode === null || LIFE_LOSS_REJECTION_CODES.has(rejectedCode);

  // Get current turn player info
  const currentPlayer = players.find((p) => p.id === currentTurnUserId);

  return (
    <div className="max-w-[var(--container-wide)] mx-auto p-4">
      {/* Bố cục trận (theo yêu cầu + bản vẽ của user, 2026-10-23): từ
          lg trở lên CHIA HAI CỘT — trái là phần chơi, phải là khung
          chat bề rộng cố định 340px, chiều cao cố định theo viewport
          và dính (sticky) để đứng yên một chỗ khi cột chơi dài ra,
          không còn bị kéo theo chiều cao cột chơi như trước; dưới lg
          xếp chồng như cũ (chơi trên, chat dưới). Khung màn trận nới
          lên bậc --container-wide (72rem) trong thang container của
          app để cột chơi không bị bóp khi thêm cột chat; các màn game
          khác vẫn giữ --wc-container-wide (64rem). */}
      <div className="flex flex-col gap-4 lg:flex-row lg:items-start">
      <div className="flex-1 min-w-0 space-y-4">
      {/* Game Header — P2-3: icon chế độ dùng SVG theo bảng ký hiệu
          chung của module (kiếm = Đấu hạng, sách = Học từ mới, nhóm
          người = Phòng riêng) thay cho emoji; P2-13: thêm nút "Bỏ ván"
          ở góc phải cho người còn sống (người đã bị loại dùng nút về
          sảnh ở banner bị loại, không cần xác nhận) */}
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className="text-[var(--wc-accent-text)]">
            {gameMode === 'solo_rank'
              ? <IconSwords className="w-5 h-5" />
              : gameMode === 'vocab_practice'
                ? <IconBookOpen className="w-5 h-5" />
                : <IconUsers className="w-5 h-5" />}
          </span>
          <span className="text-sm font-medium text-gray-300">
            {gameMode === 'solo_rank' ? 'Đấu hạng đơn' : gameMode === 'vocab_practice' ? 'Học từ mới' : 'Phòng riêng'}
          </span>
        </div>
        <div className="flex items-center gap-3">
          <span className="text-xs text-gray-400">
            Chuỗi: {wordChain.length} từ
          </span>
          {myLives > 0 && (
            <button
              type="button"
              onClick={() => setConfirmForfeit(true)}
              className="inline-flex items-center gap-1.5 px-3 min-h-[40px] rounded-lg bg-white/5 hover:bg-red-500/10 border border-white/10 hover:border-red-500/30 text-xs text-gray-300 hover:text-red-300 transition-colors"
            >
              <IconFlag className="w-4 h-4" />
              Bỏ ván
            </button>
          )}
        </div>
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
                    ? 'bg-[rgb(var(--wc-accent-rgb)/0.1)] border-[rgb(var(--wc-accent-rgb)/0.3)] ring-1 ring-[rgb(var(--wc-accent-rgb)/0.2)]'
                    : 'bg-white/[0.02] border-white/5'
                }
                ${isMe ? 'ring-1 ring-sky-500/30' : ''}
              `}
            >
              <span className="text-lg">{p.avatar}</span>
              <div className="min-w-0">
                <p className={`text-xs font-medium truncate max-w-[80px] ${isMe ? 'text-sky-300' : 'text-gray-300'}`}>
                  {p.displayName}
                  {p.isBot && (
                    <span className="ml-1 inline-flex items-center gap-0.5 align-middle text-[10px] font-semibold text-gray-400 bg-white/5 border border-white/10 rounded px-1 py-px">
                      <IconBot className="w-3 h-3" />
                      Bot
                    </span>
                  )}
                </p>
                <div className="flex gap-0.5" role="img" aria-label={`Còn ${p.lives} mạng`}>
                  {Array.from({ length: 3 }).map((_, i) => (
                    <IconHeart
                      key={i}
                      className={`w-3.5 h-3.5 ${i < p.lives ? 'text-red-400' : 'text-gray-700'}`}
                    />
                  ))}
                </div>
                {/* P1-21: trạng thái bị loại có CHỮ đi kèm, không chỉ
                    truyền bằng màu nền/độ mờ của thẻ như trước (E21) */}
                {isDead && (
                  <p className="text-xs text-red-400">Đã bị loại</p>
                )}
                {/* P1-11: trạng thái rời trận / mất kết nối từ 'player:left' */}
                {presenceByPlayer[p.id] === 'disconnected' && (
                  <p className="text-xs text-amber-400">Đang mất kết nối</p>
                )}
                {presenceByPlayer[p.id] === 'left' && (
                  <p className="text-xs text-gray-400">Đã rời trận</p>
                )}
              </div>
            </div>
          );
        })}
      </div>

      {/* P2-13 (E16): trên mobile cụm timer + ô nhập được GHIM ở đáy
          màn hình (sticky bottom) để người chơi không phải cuộn qua
          lại giữa chuỗi từ và ô nhập; từ sm trở lên giữ bố cục thường */}
      <div className="sticky bottom-0 z-20 -mx-4 px-4 py-3 space-y-3 bg-[#0a0a1a]/95 backdrop-blur-md border-t border-white/5 sm:static sm:mx-0 sm:px-0 sm:py-0 sm:space-y-4 sm:bg-transparent sm:backdrop-blur-none sm:border-t-0">
      {/* Timer + Current Turn */}
      <div className="text-center space-y-2">
        {/* P1-13: thanh thời gian chạy theo thời lượng lượt THẬT của
            chế độ (15s ở Học từ mới) thay vì khoá cứng 10s */}
        <GameTimer
          deadline={turnDeadline}
          isMyTurn={isMyTurn}
          totalMs={turnDurationMs > 0 ? turnDurationMs : turnDurationForMode(gameMode)}
          clockOffsetMs={serverClockOffsetMs}
        />
        {currentPlayer && (
          <p className="text-sm text-gray-400">
            {isMyTurn ? (
              <span className="text-[var(--wc-accent-text)] font-semibold">Lượt của bạn!</span>
            ) : (
              <span>Lượt của <strong className="text-white">{currentPlayer.displayName}</strong></span>
            )}
          </p>
        )}
      </div>

      {/* Required letter indicator */}
      {requiredLetter && (
        <div className="text-center">
          <p className="text-xs text-gray-400 mb-1">Từ tiếp theo phải bắt đầu bằng</p>
          <span className="inline-block w-12 h-12 rounded-xl bg-gradient-to-br from-[rgb(var(--wc-accent-rgb)/0.2)] to-[rgb(var(--wc-accent2-rgb)/0.2)] border border-[rgb(var(--wc-accent-rgb)/0.3)] text-2xl font-bold text-[var(--wc-accent-text)] leading-[48px]">
            {requiredLetter}
          </span>
        </div>
      )}

      {/* P1-11: feed sự kiện trong trận — sự kiện gần nhất (mất mạng kèm
          lý do, bị loại, rời trận/mất kết nối), đọc được bằng trình đọc
          màn hình qua aria-live */}
      {eventFeed && (
        <p
          aria-live="polite"
          className="text-sm text-gray-300 bg-white/[0.02] border border-white/5 rounded-lg px-3 py-2"
        >
          {eventFeed}
        </p>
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
          placeholder={currentTurnUserId === null
            ? 'Đang chuẩn bị ván...'
            : isMyTurn
              ? (requiredLetter ? `Nhập từ bắt đầu bằng "${requiredLetter}"...` : 'Nhập từ của bạn...')
              : 'Chờ lượt của bạn...'}
          disabled={!isMyTurn || myLives <= 0}
          className="flex-1 px-4 py-3 bg-white/5 border border-white/10 rounded-xl text-white text-lg placeholder-gray-400 focus:outline-none focus:ring-2 focus:ring-[rgb(var(--wc-accent-rgb)/0.5)] disabled:opacity-40 disabled:cursor-not-allowed transition-all"
          autoComplete="off"
        />
        <button
          type="submit"
          disabled={!isMyTurn || !inputWord.trim() || myLives <= 0}
          className="px-6 py-3 bg-[var(--wc-accent-strong)] hover:bg-[var(--wc-accent)] text-white font-semibold rounded-xl transition-all disabled:opacity-30 disabled:cursor-not-allowed"
        >
          Gửi
        </button>
      </form>

      {/* P2-13 (E19): ô nhập lặng lẽ loại mọi ký tự ngoài a–z khi gõ —
          nói rõ ngay dưới ô thay vì để người chơi tưởng bàn phím lỗi */}
      <p className="text-xs text-gray-400">
        Chỉ dùng chữ cái tiếng Anh, không dấu — ký tự khác sẽ bị bỏ qua khi nhập.
      </p>

      {/* Lý do từ bị từ chối, hiện ngay dưới ô nhập (message từ server
          qua 'word:rejected'; fallback là suy luận client khi sự kiện
          thật không tới) */}
      {rejectedWord && rejectionReason && (
        <p role="alert" className="text-sm text-red-400">
          Từ “{rejectedWord}” bị từ chối: {rejectionReason}.
          {rejectionCostLife
            ? ' Bạn mất 1 mạng — từ vẫn được giữ trong ô để sửa cho lượt sau.'
            : ' Từ vẫn được giữ trong ô để bạn dùng lại.'}
        </p>
      )}

      {/* Hints — P2-13 (E10): nút gợi ý KHOÁ khi không phải lượt mình
          (trước đây bấm được ngoài lượt và gợi ý tồn đọng qua lượt;
          gợi ý cũ nay đã bị xoá ở store mỗi khi đổi lượt/đổi chuỗi) */}
      <div className="flex items-center gap-3 flex-wrap">
        <button
          onClick={requestHintAction}
          disabled={!isMyTurn || hintsUsed >= 3 || myLives <= 0}
          className="px-4 min-h-[40px] inline-flex items-center gap-1.5 bg-amber-600/20 hover:bg-amber-600/30 border border-amber-500/20 text-amber-300 text-sm rounded-lg transition-all disabled:opacity-30 disabled:cursor-not-allowed"
        >
          <IconLightbulb className="w-4 h-4" />
          Gợi ý ({3 - hintsUsed} lần còn)
        </button>

        {hintWords.length > 0 && (
          <div className="flex items-center gap-2">
            <span className="text-xs text-gray-400">Gợi ý:</span>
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
            {socketError.message}
          </p>
        )}
      </div>
      </div>

      {/* Word Chain — P2-13 (E16): vùng chuỗi cuộn NỘI BỘ, không đẩy
          cả trang dài ra theo số từ đã nối */}
      <div className="bg-white/[0.02] border border-white/5 rounded-xl p-4">
        <h4 className="text-xs font-medium text-gray-400 mb-2">Chuỗi từ đã nối</h4>
        <div className="max-h-52 sm:max-h-64 overflow-y-auto pr-1">
          <WordChainDisplay chain={wordChain} />
        </div>
      </div>

      {/* P2-13: người đã bị loại KHÔNG còn kẹt xem tới hết ván — về
          sảnh ngay khi muốn (không cần xác nhận: họ không còn gì để
          mất trong ván). Kết quả ván vẫn xem lại được ở Lịch sử. */}
      {myLives <= 0 && (
        <div className="text-center py-4 bg-red-950/20 border border-red-500/20 rounded-xl">
          <p className="text-red-400 font-medium">Bạn đã bị loại!</p>
          <p className="text-sm text-gray-400 mt-1">Bạn có thể ở lại xem tiếp hoặc về sảnh ngay.</p>
          <button
            type="button"
            onClick={leaveMatchAction}
            className="mt-3 inline-flex items-center gap-1.5 px-5 min-h-[40px] rounded-lg bg-white/5 hover:bg-white/10 border border-white/10 text-sm text-gray-200 transition-colors"
          >
            <IconLogOut className="w-4 h-4" />
            Về sảnh ngay
          </button>
        </div>
      )}

      </div>

      {/* Chat trong trận (P1-15): kênh 'room' — phòng riêng định tuyến
          theo roomCode, đấu hạng/học từ mới theo matchId. Đặt ở CỘT
          PHẢI trên desktop: aside dính (sticky) với chiều cao cố định
          theo viewport (100vh trừ khoảng thở trên/dưới), KHÔNG còn
          stretch theo chiều cao cột chơi — chuỗi từ dài thêm hay banner
          bị loại cao thêm cũng không kéo khung chat dài theo nữa, ô
          nhập luôn đứng yên ở đáy khung. Tin nhắn cuộn nội bộ trong
          cột và ô nhập chat ghim ở đáy cột (ChatPanel là flex column,
          vùng tin nhắn flex-1 min-h-0). Dưới lg cột chat xếp chồng
          dưới phần chơi với chiều cao cố định 180px như trước.
          Chat dùng được cho cả người đang chơi lẫn khán giả đã bị
          loại (banner bị loại + nút về sảnh nằm ở cột chơi). */}
      <aside className="w-full shrink-0 lg:w-[340px] lg:sticky lg:top-4 lg:self-start" aria-label="Trò chuyện trong trận">
        <ChatPanel channel="room" roomCode={roomCode || undefined} matchId={matchId || undefined} className="h-[180px] lg:h-[calc(100vh-2rem)]" />
      </aside>
      </div>

      {/* P2-13: hộp xác nhận Bỏ ván — rời giữa chừng không hoàn tác
          được nên bắt buộc hai chạm; bấm ra ngoài hoặc "Ở lại ván" để
          huỷ */}
      {confirmForfeit && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/70"
          role="dialog"
          aria-modal="true"
          aria-labelledby="forfeit-dialog-title"
          onClick={(e) => {
            if (e.target === e.currentTarget) setConfirmForfeit(false);
          }}
        >
          <div className="w-full max-w-sm bg-[#151528] border border-white/10 rounded-2xl p-5 space-y-4">
            <h3 id="forfeit-dialog-title" className="text-base font-semibold text-white flex items-center gap-2">
              <IconFlag className="w-5 h-5 text-red-400" />
              Bỏ ván này?
            </h3>
            <p className="text-sm text-gray-400">
              Bạn sẽ rời ván ngay và bị tính là bị loại khỏi ván này.
              Hành động này không thể hoàn tác.
            </p>
            <div className="flex gap-2 justify-end">
              <button
                type="button"
                onClick={() => setConfirmForfeit(false)}
                className="px-4 min-h-[40px] rounded-lg bg-white/5 hover:bg-white/10 border border-white/10 text-sm text-gray-200 transition-colors"
              >
                Ở lại ván
              </button>
              <button
                type="button"
                onClick={() => {
                  setConfirmForfeit(false);
                  leaveMatchAction();
                }}
                className="px-4 min-h-[40px] rounded-lg bg-red-600 hover:bg-red-500 text-sm font-semibold text-white transition-colors"
              >
                Bỏ ván
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
