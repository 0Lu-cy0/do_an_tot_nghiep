/**
 * GameScreen — main gameplay screen
 * Shows players, lives, timer, word input, chain, hints, chat
 * Spec: Section 8.1, screen 4
 */

import { useState, useRef, useEffect } from 'react';
import { X } from 'lucide-react';
import { Dialog } from '@base-ui/react/dialog';
import { useWordChainStore, MAX_BLOCKED_ATTEMPTS_PER_TURN, botProfileInfo, turnPaceLabel } from '../../stores/wordChainStore';
import { foldDiacritics } from '../../utils/foldDiacritics';
import { getRejectionReason } from './rejectionReasons';
import { roomTopicLabel } from './roomTopics';
import { useNavPositionStore } from '../../hooks/useNavPosition';
import GameTimer, { turnDurationForMode } from './GameTimer';
import WordChainDisplay from './WordChainDisplay';
import ChatPanel from './ChatPanel';
import WordPopup from '../dictionary/WordPopup';
import {
  IconBookOpen,
  IconBot,
  IconFlag,
  IconFlame,
  IconHeart,
  IconLifeRing,
  IconLightbulb,
  IconLogOut,
  IconSparkles,
  IconSwords,
  IconUsers,
} from './icons';

export default function GameScreen() {
  // Đợt VỊ TRÍ THANH ĐIỀU HƯỚNG: cột chat sticky lg:top-4 — ở chế
  // độ 'top' phải cộng chiều cao AppTopBar kẻo dính dưới nó.
  const navPosition = useNavPositionStore((s) => s.position);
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
  // Đợt A: tạm dừng đồng hồ khi hộp thoại mở — chỉ ván luyện bot.
  const pausedRemainingMs = useWordChainStore((s) => s.pausedRemainingMs);
  const turnPaused = useWordChainStore((s) => s.turnPaused);
  const pauseTurnAction = useWordChainStore((s) => s.pauseTurn);
  const resumeTurnAction = useWordChainStore((s) => s.resumeTurn);
  const roomCode = useWordChainStore((s) => s.roomCode);
  // Đợt 2: ngữ cảnh Daily của ván (số ngày + cấp) cho nhãn nhỏ.
  const activeDaily = useWordChainStore((s) => s.activeDaily);
  // Mục 2: nhịp của phòng riêng (từ room:state) — nhãn nhỏ cạnh đồng hồ.
  const roomTurnPace = useWordChainStore((s) => s.roomTurnPace);
  // Phòng theo chủ đề: key chủ đề của phòng (room:state → giữ nguyên
  // qua 'match:start' của ván phòng riêng, hoặc topicKey của chính
  // 'match:start'/'match:state') — nhãn nhỏ ở đầu ván.
  const roomTopicKey = useWordChainStore((s) => s.roomTopicKey);
  const topicLabel = roomTopicLabel(roomTopicKey);
  const matchId = useWordChainStore((s) => s.matchId);
  const pendingWord = useWordChainStore((s) => s.pendingWord);
  const rejectedWord = useWordChainStore((s) => s.rejectedWord);
  const rejectedCode = useWordChainStore((s) => s.rejectedCode);
  const serverRejectionReason = useWordChainStore((s) => s.rejectionReason);
  const clearRejectedWord = useWordChainStore((s) => s.clearRejectedWord);
  const socketError = useWordChainStore((s) => s.socketError);
  const presenceByPlayer = useWordChainStore((s) => s.presenceByPlayer);
  const awayByPlayer = useWordChainStore((s) => s.awayByPlayer);
  const setMyAway = useWordChainStore((s) => s.setMyAway);
  const connected = useWordChainStore((s) => s.connected);
  const eventFeed = useWordChainStore((s) => s.eventFeed);
  // Pha 1: trạng thái ván THEO CẤP (levelCap null = ván luật cũ,
  // toàn bộ bề mặt dưới đây ẩn đi và hành vi giữ nguyên như trước).
  const levelCap = useWordChainStore((s) => s.levelCap);
  const chainMeta = useWordChainStore((s) => s.chainMeta);
  const currentSegment = useWordChainStore((s) => s.currentSegment);
  const chainBreaks = useWordChainStore((s) => s.chainBreaks);
  const continuationCount = useWordChainStore((s) => s.continuationCount);
  const blockedAttemptsThisTurn = useWordChainStore((s) => s.blockedAttemptsThisTurn);
  const rejectedMeta = useWordChainStore((s) => s.rejectedMeta);
  const hintEntries = useWordChainStore((s) => s.hintEntries);
  const hintLearning = useWordChainStore((s) => s.hintLearning);
  const lifelineArmed = useWordChainStore((s) => s.lifelineArmed);
  const setLifelineArmed = useWordChainStore((s) => s.setLifelineArmed);
  const lifelinesUsed = useWordChainStore((s) => s.lifelinesUsed);
  const submitWordLifelineAction = useWordChainStore((s) => s.submitWordLifeline);
  const chainBrokenNotice = useWordChainStore((s) => s.chainBrokenNotice);
  const clearChainBrokenNotice = useWordChainStore((s) => s.clearChainBrokenNotice);

  const graded = levelCap !== null;
  // Pha 3: ở đấu hạng, phao đổi chữ là tài nguyên hữu hạn (đúng 1
  // lần/ván, §4.5) — nút phao hiện số còn lại và khoá khi đã hết;
  // các chế độ có cấp khác giữ không giới hạn như Pha 1–2.
  const isRanked = gameMode === 'solo_rank';
  const lifelinesLeft = 1 - lifelinesUsed;

  const [inputWord, setInputWord] = useState('');
  // Pha 1: popup nghĩa đầy đủ khi bấm vào một từ trong chuỗi
  // (WordPopup tự kẹp trong viewport; Đợt A: ở ván luyện bot, mở
  // popup trong lượt của mình thì tạm dừng đồng hồ — xem effect dưới).
  const [wordPopup, setWordPopup] = useState<{ word: string; x: number; y: number } | null>(null);
  // P2-13: hộp xác nhận cho nút "Bỏ ván" — rời giữa chừng là hành động
  // không quay lại được nên không bấm một chạm như trước (trước đây
  // trong trận còn không có lối thoát nào — E12).
  const [confirmForfeit, setConfirmForfeit] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const prevPendingRef = useRef<string | null>(null);

  const isMyTurn = currentTurnUserId === user?.id;
  // B-17 (Đợt B): đã bị loại (hết mạng) — chỉ còn xem ván, không còn
  // lượt nào nữa; suy từ state sẵn có của store (myLives), không cần
  // cờ mới. Khán giả ở đây CHÍNH LÀ người đã bị loại trong ván này.
  const iAmEliminated = myLives <= 0;
  // B-18 (Đợt B): khử trùng báo lỗi — khi từ của CHÍNH mình bị từ
  // chối (invalid_word), store vừa set eventFeed đúng câu này VỪA set
  // rejectedWord để dòng đỏ dưới ô nhập hiện lý do chi tiết + mất
  // mạng → cùng một tin hiện 2 chỗ. Dòng dưới ô nhập là nguồn chính
  // (có lý do), feed trùng này bị ẩn. Feed của NGƯỜI KHÁC (mang tên
  // người đó) và các loại feed khác không khớp câu này nên giữ nguyên.
  const SELF_INVALID_WORD_FEED = 'Từ không hợp lệ — bạn mất 1 mạng';
  const feedDuplicatesRejection = !!rejectedWord && eventFeed === SELF_INVALID_WORD_FEED;
  // B-18: sau khi bị loại, dòng lỗi từ chối cũ PHẢI biến mất — nó nói
  // "giữ từ cho lượt sau" trong khi người chơi không còn lượt sau
  // (điều kiện !iAmEliminated ở chỗ render dòng lỗi bên dưới).
  // Đợt A: pause đồng hồ chỉ áp cho ván luyện bot; mode nhiều người
  // thì hộp thoại hiện dòng "Đồng hồ vẫn đang chạy" thay vì pause.
  const isVocabPractice = gameMode === 'vocab_practice';
  const anyDialogOpen = wordPopup !== null || confirmForfeit;
  const dialogPauseRequestedRef = useRef(false);

  // Hộp thoại (tra từ / xác nhận bỏ ván) đang mở + đang là lượt của
  // mình + ván luyện bot → xin server tạm dừng đồng hồ. Effect phụ
  // thuộc isMyTurn nên hộp đang mở đúng lúc lượt của mình BẮT ĐẦU
  // (turn:start tới trong lúc hộp mở) cũng pause ngay.
  useEffect(() => {
    if (anyDialogOpen && isVocabPractice && isMyTurn && !dialogPauseRequestedRef.current) {
      dialogPauseRequestedRef.current = true;
      pauseTurnAction();
    }
  }, [anyDialogOpen, isVocabPractice, isMyTurn, pauseTurnAction]);

  // Mọi hộp thoại đã đóng mà trước đó đã xin pause → resume. Dựa vào
  // cờ ref (không dựa vào turnPaused, vốn chỉ bật khi server xác
  // nhận 'turn:paused') để cả trường hợp đóng hộp rất nhanh trước
  // khi server kịp xác nhận cũng không kẹt trạng thái paused.
  useEffect(() => {
    if (!anyDialogOpen && dialogPauseRequestedRef.current) {
      dialogPauseRequestedRef.current = false;
      resumeTurnAction();
    }
  }, [anyDialogOpen, resumeTurnAction]);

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

  // Trạng thái "đang bận": tín hiệu chính là Page Visibility
  // (visibilitychange) + blur/focus cho ca chuyển cửa sổ. THUẦN hiển
  // thị — đồng hồ vẫn chạy, hết giờ vẫn trừ mạng như bình thường.
  useEffect(() => {
    let windowBlurred = false;
    const report = () => setMyAway(document.hidden || windowBlurred);
    const onVisibilityChange = () => report();
    const onBlur = () => {
      windowBlurred = true;
      report();
    };
    const onFocus = () => {
      windowBlurred = false;
      report();
    };
    document.addEventListener('visibilitychange', onVisibilityChange);
    window.addEventListener('blur', onBlur);
    window.addEventListener('focus', onFocus);
    report();
    return () => {
      document.removeEventListener('visibilitychange', onVisibilityChange);
      window.removeEventListener('blur', onBlur);
      window.removeEventListener('focus', onFocus);
      setMyAway(false);
    };
  }, [setMyAway]);

  // Server xoá cờ bận của mình lúc disconnect nên nối lại phải báo lại
  // trạng thái hiện tại.
  useEffect(() => {
    if (connected) setMyAway(document.hidden || !document.hasFocus());
  }, [connected, setMyAway]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = inputWord.trim().toLowerCase();
    if (!trimmed || !isMyTurn) return;
    // P0-2: KHÔNG xoá ô nhập ngay khi gửi — chỉ xoá khi server chấp nhận
    // (word:accepted). Nếu bị từ chối, từ được giữ nguyên để người chơi sửa.
    // Pha 1: phao đang bật → lần nộp này đi qua 'word:lifeline' (bỏ
    // qua điều kiện chữ đầu); tắt chế độ phao ngay sau khi gửi.
    if (graded && lifelineArmed) {
      submitWordLifelineAction(trimmed);
      setLifelineArmed(false);
      return;
    }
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

  // Pha 1: banner đứt chuỗi tự tắt sau vài giây (người chơi cũng tắt
  // tay được); store đã gỡ banner ngay khi có từ nối được sau đứt.
  useEffect(() => {
    if (!chainBrokenNotice) return;
    const t = window.setTimeout(() => clearChainBrokenNotice(), 8000);
    return () => window.clearTimeout(t);
  }, [chainBrokenNotice, clearChainBrokenNotice]);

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
    // Luật chỉ dạng gốc (27/10): NOT_LEMMA ở VÁN THƯỜNG trừ mạng như
    // NOT_IN_DICTIONARY. Ở ván có cấp nó thuộc nhóm bị chặn bên dưới
    // (gradedBlocked nhận trước, không tới nhánh chung này).
    'NOT_LEMMA',
  ]);
  const rejectionCostLife = rejectedCode === null || LIFE_LOSS_REJECTION_CODES.has(rejectedCode);

  // Pha 1: các mã bị chặn theo luật phòng có cấp — KHÔNG trừ mạng,
  // tối đa 3 lần nộp bị chặn trong một lượt phía server; lần thứ 4
  // tính như bỏ lượt. Các mã này hiện PANEL BÀI HỌC riêng thay cho
  // đoạn chữ đỏ chung; các mã còn lại giữ nguyên bề mặt cũ.
  // NOT_LEMMA (luật chỉ dạng gốc 27/10) ở ván có cấp cũng thuộc nhóm
  // bị chặn này — panel hiện nguyên message server (đã chứa gợi ý
  // dạng gốc cần nộp lại).
  const gradedBlocked =
    graded && (rejectedCode === 'OUT_OF_LEVEL' || rejectedCode === 'NOT_IN_SYSTEM' || rejectedCode === 'NOT_LEMMA');
  // Mục 1: dòng giải thích 💡 phụ từ rejectionReasons.ts — NGOẠI TRỪ
  // OUT_OF_LEVEL (đã có khối bài học cấp thật + nghĩa riêng ở dưới,
  // tránh trùng). Mã lạ / chưa có code (fallback suy luận) → không hiện.
  const rejectionExplanation =
    rejectedCode && rejectedCode !== 'OUT_OF_LEVEL' ? getRejectionReason(rejectedCode) : null;
  const blockedAttemptsLeft = Math.max(
    0,
    MAX_BLOCKED_ATTEMPTS_PER_TURN - blockedAttemptsThisTurn,
  );
  // Chữ yêu cầu đã mỏng: còn ≤ 5 từ nối tiếp chưa dùng trong pool cấp.
  const thinLetter = graded && continuationCount !== null && continuationCount <= 5;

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
          lên bậc --container-wide (80rem sau đợt APP-LAYOUT
          2026-10-26) trong thang container của app để cột chơi không
          bị bóp khi thêm cột chat; các màn game khác dùng
          --wc-container-wide (vốn là alias của --container-content,
          khai trong WordChainPage). */}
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
                : gameMode === 'daily_chain'
                  ? <IconFlame className="w-5 h-5" />
                  : <IconUsers className="w-5 h-5" />}
          </span>
          <span className="text-sm font-medium text-gray-300">
            {gameMode === 'solo_rank' ? 'Đấu hạng đơn' : gameMode === 'vocab_practice' ? 'Học từ mới' : gameMode === 'daily_chain' ? 'Daily Chain' : 'Phòng riêng'}
          </span>
          {/* Đợt 2: nhãn ngữ cảnh Daily nhỏ — ván solo 1 người, cho
              người chơi luôn biết mình đang ở Daily thứ mấy, cấp nào
              (kể cả khi ván này xuất phát từ một thử thách). */}
          {gameMode === 'daily_chain' && activeDaily && (
            <span className="inline-flex items-center rounded-full bg-orange-500/10 border border-orange-500/25 px-2.5 py-0.5 text-xs font-medium text-orange-200">
              Daily #{activeDaily.dayNumber}{levelCap ? ` · cấp ${levelCap}` : ''}
              {activeDaily.challengeId ? ' · thử thách' : ''}
            </span>
          )}
          {/* Phòng theo chủ đề: nhãn chủ đề nhỏ ở đầu ván — chỉ ván
              phòng riêng mới có roomTopicKey (store chỉ nạp từ
              room:created/room:state/match:start của phòng riêng). */}
          {gameMode === 'custom_room' && topicLabel && (
            <span className="inline-flex items-center rounded-full bg-violet-500/10 border border-violet-500/25 px-2.5 py-0.5 text-xs font-medium text-violet-200">
              Chủ đề: {topicLabel}
            </span>
          )}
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

      {/* Pha 1: chỉ báo pool của ván có cấp — cấp phòng, đoạn hiện
          tại và số lần đứt chuỗi, luôn nhìn thấy được trong ván */}
      {graded && (
        <div className="flex items-center gap-2 flex-wrap" aria-label="Thông tin phòng theo cấp">
          <span className="inline-flex items-center gap-1.5 rounded-full bg-[rgb(var(--wc-accent-rgb)/0.12)] border border-[rgb(var(--wc-accent-rgb)/0.3)] px-3 py-1 text-xs font-semibold text-[var(--wc-accent-text)]">
            <IconBookOpen className="w-3.5 h-3.5" />
            {isRanked ? `Bracket cấp ${levelCap}` : `Phòng cấp ${levelCap}`} — chỉ dùng từ cấp {levelCap} trở xuống
          </span>
          {currentSegment > 1 && (
            <span className="inline-flex items-center rounded-full bg-amber-500/10 border border-amber-500/25 px-3 py-1 text-xs font-semibold text-amber-300">
              Đoạn {currentSegment}
            </span>
          )}
          {chainBreaks > 0 && (
            <span className="inline-flex items-center rounded-full bg-white/5 border border-white/10 px-3 py-1 text-xs text-gray-300">
              Đã đứt chuỗi {chainBreaks} lần
            </span>
          )}
          {lifelinesUsed > 0 && (
            <span className="inline-flex items-center gap-1 rounded-full bg-sky-500/10 border border-sky-500/25 px-3 py-1 text-xs text-sky-300">
              <IconLifeRing className="w-3.5 h-3.5" />
              Đã dùng {lifelinesUsed} phao
            </span>
          )}
        </div>
      )}

      {/* Players Bar */}
      <div className="flex gap-2 overflow-x-auto pb-2">
        {players.map((p) => {
          const isCurrentTurn = p.id === currentTurnUserId;
          const isDead = p.lives <= 0;
          const isMe = p.id === user?.id;
          const isAway = !p.isBot && awayByPlayer[p.id] === true;

          return (
            <div
              key={p.id}
              className={`shrink-0 flex items-center gap-2 px-3 py-2 rounded-xl border transition-all
                ${isDead
                  ? 'bg-red-950/20 border-red-500/10 opacity-50'
                  : isCurrentTurn
                    ? 'bg-[rgb(var(--wc-accent-rgb)/0.1)] border-[rgb(var(--wc-accent-rgb)/0.3)] ring-1 ring-[rgb(var(--wc-accent-rgb)/0.2)]'
                    : 'bg-white/[0.02] border-white/5'
                }
                ${isMe ? 'ring-1 ring-sky-500/30' : ''}
                ${isAway && !isDead ? 'opacity-60 saturate-50' : ''}
              `}
            >
              <span className="text-lg">{p.avatar}</span>
              <div className="min-w-0">
                <p title={p.displayName} className={`text-xs font-medium truncate max-w-[128px] ${isMe ? 'text-sky-300' : 'text-gray-300'}`}>
                  {p.displayName}
                  {p.isBot && (
                    <span className="ml-1 inline-flex items-center gap-0.5 align-middle text-[10px] font-semibold text-gray-400 bg-white/5 border border-white/10 rounded px-1 py-px">
                      <IconBot className="w-3 h-3" />
                      Bot
                    </span>
                  )}
                  {/* Mục 4: chip hồ sơ bot cạnh tên bot */}
                  {p.isBot && botProfileInfo(p.botProfile) && (
                    <span
                      title={botProfileInfo(p.botProfile)!.description}
                      className="ml-1 inline-flex items-center align-middle text-[10px] font-semibold text-violet-200 bg-violet-500/15 border border-violet-500/25 rounded px-1 py-px"
                    >
                      {botProfileInfo(p.botProfile)!.label}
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
                {/* Ưu tiên hiển thị: bị loại > mất kết nối/rời trận > đang
                    bận; bot không bao giờ có trạng thái này. */}
                {isAway && !isDead && presenceByPlayer[p.id] === undefined && (
                  <p className="text-xs text-gray-400">Đang bận</p>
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
          pausedRemainingMs={turnPaused ? pausedRemainingMs : null}
        />
        {/* Mục 2: nhãn nhịp nhỏ cạnh đồng hồ — chỉ phòng riêng (nhãn
            từ roomTurnPace do server chốt); ranked/vocab giữ hiển thị
            theo mode như hiện tại, không thêm nhãn ở đây. */}
        {gameMode === 'custom_room' && (
          <p className="text-xs text-gray-500">Nhịp: {turnPaceLabel(roomTurnPace)}/lượt</p>
        )}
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
      {eventFeed && !feedDuplicatesRejection && (
        <p
          aria-live="polite"
          className="text-sm text-gray-300 bg-white/[0.02] border border-white/5 rounded-lg px-3 py-2"
        >
          {eventFeed}
        </p>
      )}

      {/* Pha 1: banner đứt chuỗi — thông báo TRUNG TÍNH (không phạt,
          không sắc thái lỗi): chuỗi bắt đầu đoạn mới bằng hạt giống */}
      {graded && chainBrokenNotice && (
        <div
          role="status"
          className="flex items-start gap-2 rounded-lg border border-sky-500/25 bg-sky-500/10 px-3 py-2 text-sm text-sky-200"
        >
          <p className="flex-1">
            Chuỗi đứt ở chữ “{chainBrokenNotice.letter}” — bắt đầu đoạn {chainBrokenNotice.segment} mới
            bằng từ hạt giống “{chainBrokenNotice.seedWord}”. Không ai bị phạt.
          </p>
          <button
            type="button"
            onClick={clearChainBrokenNotice}
            aria-label="Đóng thông báo đứt chuỗi"
            className="shrink-0 rounded px-1.5 text-sky-300 hover:text-white"
          >
            <X size={14} />
          </button>
        </div>
      )}

      {/* Pha 1: cảnh báo chữ mỏng ở lượt của mình — chữ yêu cầu sắp
          cạn từ nối tiếp trong cấp phòng */}
      {graded && isMyTurn && thinLetter && (
        <p
          role="status"
          className="rounded-lg border border-amber-500/25 bg-amber-500/10 px-3 py-2 text-sm text-amber-200"
        >
          ⚠️ Chữ “{requiredLetter}” chỉ còn {continuationCount} từ nối tiếp trong cấp {levelCap} —
          cẩn thận! Gợi ý học từ bên dưới sẽ giúp bạn.
        </p>
      )}

      {/* Word Input */}
      <form onSubmit={handleSubmit} className="flex gap-2">
        <input
          ref={inputRef}
          type="text"
          aria-label="Nhập từ tiếng Anh để nối tiếp"
          value={inputWord}
          onChange={(e) => {
            // GẬP DẤU PHỤ trước khi lọc (vá 2026-11-16): gõ/paste
            // "café" phải thành "cafe" — lọc [^a-zA-Z] trực tiếp như
            // trước sẽ XOÁ ký tự "é" giữa từ, từ đến server thành
            // "caf" sai hẳn. Ô nhập hiển thị dạng đã gập (chấp nhận
            // được); từ đã nộp hiển thị trên chuỗi theo dữ liệu ván.
            setInputWord(foldDiacritics(e.target.value).replace(/[^a-zA-Z]/g, ''));
            // Người chơi bắt đầu sửa từ → ẩn lý do từ chối của lần nộp trước.
            if (rejectedWord) clearRejectedWord();
          }}
          placeholder={iAmEliminated
            ? 'Bạn đã bị loại — đang xem ván'
            : currentTurnUserId === null
              ? 'Đang chuẩn bị ván...'
              : isMyTurn
                ? (graded && lifelineArmed
                  ? `Phao đang bật — nhập từ bất kỳ thuộc cấp ${levelCap}...`
                  : requiredLetter ? `Nhập từ bắt đầu bằng "${requiredLetter}"...` : 'Nhập từ của bạn...')
                : 'Chờ lượt của bạn...'}
          disabled={!isMyTurn || myLives <= 0}
          className="flex-1 px-4 py-3 bg-white/5 border border-white/10 rounded-xl text-white text-lg placeholder-gray-400 focus:outline-hidden focus:ring-2 focus:ring-[rgb(var(--wc-accent-rgb)/0.5)] disabled:opacity-40 disabled:cursor-not-allowed transition-all"
          autoComplete="off"
        />
        <button
          type="submit"
          disabled={!isMyTurn || !inputWord.trim() || myLives <= 0}
          // B-21 (Đợt B): nút mờ phải nói LÝ DO ngay trên nút (title)
          // thay vì bắt người chơi tự đoán vì sao bấm không được.
          title={iAmEliminated
            ? 'Bạn đã bị loại — chỉ xem ván, không nộp từ được nữa'
            : !isMyTurn
              ? 'Đang là lượt của đối thủ — chờ lượt của bạn'
              : !inputWord.trim()
                ? 'Nhập từ trước khi gửi'
                : undefined}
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
          thật không tới). Pha 1: các mã bị chặn của phòng có cấp hiện
          PANEL BÀI HỌC riêng — nêu rõ luật phòng, nghĩa của từ bị chặn
          và số lần nộp còn lại, KHÔNG mang sắc thái trừ mạng. */}
      {rejectedWord && !iAmEliminated && gradedBlocked ? (
        <div
          role="alert"
          className="rounded-lg border border-amber-500/25 bg-amber-500/[0.07] px-3 py-2.5 text-sm text-amber-100"
        >
          {rejectedCode === 'OUT_OF_LEVEL' ? (
            <p className="font-medium">
              Từ “{rejectedWord}” thuộc cấp {rejectedMeta?.wordLevel ?? 'cao hơn'} — phòng này tối đa {levelCap}.
            </p>
          ) : (
            <p className="font-medium">
              {serverRejectionReason ?? 'Từ này chưa có trong bộ từ của hệ thống.'}
            </p>
          )}
          {rejectedMeta?.meaningVi && (
            <p className="mt-1 text-amber-200/90">
              Nghĩa của “{rejectedWord}”: {rejectedMeta.meaningVi}
            </p>
          )}
          {rejectedMeta?.viaLifeline && (
            <p className="mt-1 text-amber-200/90">
              Phao đổi chữ không dùng được cho từ này — hãy chọn một từ khác.
            </p>
          )}
          <p className="mt-1 text-xs text-amber-200/80">
            Bị chặn không trừ mạng. Bạn còn {blockedAttemptsLeft} lần nộp trong lượt này
            (quá {MAX_BLOCKED_ATTEMPTS_PER_TURN} lần bị chặn sẽ tính như bỏ lượt).
          </p>
          {rejectionExplanation && (
            <p className="mt-1 text-xs text-amber-200/90">
              💡 {rejectionExplanation.explanation} {rejectionExplanation.example}
            </p>
          )}
          {rejectedCode === 'OUT_OF_LEVEL' && levelCap && (
            <p className="mt-1 text-xs text-amber-200/90">
              💡 Duyệt các từ đúng cấp phòng trong Từ điển:{' '}
              <a
                href={`/dictionary?level=${levelCap}`}
                target="_blank"
                rel="noopener noreferrer"
                className="underline hover:text-amber-100"
              >
                Duyệt từ cấp {levelCap} trong Từ điển ↗
              </a>
            </p>
          )}
        </div>
      ) : rejectedWord && !iAmEliminated && rejectionReason ? (
        <>
          <p role="alert" className="text-sm text-red-400">
            Từ “{rejectedWord}” bị từ chối: {rejectionReason}.
            {rejectionCostLife
              ? ' Bạn mất 1 mạng — từ vẫn được giữ trong ô để sửa cho lượt sau.'
              : ' Từ vẫn được giữ trong ô để bạn dùng lại.'}
          </p>
          {rejectionExplanation && (
            <p className="text-xs text-gray-400">
              💡 {rejectionExplanation.explanation} {rejectionExplanation.example}
            </p>
          )}
        </>
      ) : null}

      {/* Hints — P2-13 (E10): nút gợi ý KHOÁ khi không phải lượt mình
          (trước đây bấm được ngoài lượt và gợi ý tồn đọng qua lượt;
          gợi ý cũ nay đã bị xoá ở store mỗi khi đổi lượt/đổi chuỗi) */}
      <div className="flex items-center gap-3 flex-wrap">
        <button
          onClick={requestHintAction}
          disabled={!isMyTurn || hintsUsed >= 3 || myLives <= 0}
          // B-21: lý do mờ ngay trên nút; B-06: tóm tắt cách gợi ý
          // hoạt động cho người di chuột (bản đầy đủ là dòng chữ cố
          // định ngay dưới hàng nút).
          title={iAmEliminated
            ? 'Bạn đã bị loại — chỉ xem ván'
            : !isMyTurn
              ? 'Đang là lượt của đối thủ — gợi ý chỉ dùng được trong lượt của bạn'
              : hintsUsed >= 3
                ? 'Đã hết 3 lần gợi ý của ván này'
                : 'Hiện 2 từ gợi ý — bấm vào từ gợi ý chỉ điền vào ô nhập, không tự gửi'}
          className="px-4 min-h-[40px] inline-flex items-center gap-1.5 bg-amber-600/20 hover:bg-amber-600/30 border border-amber-500/20 text-amber-300 text-sm rounded-lg transition-all disabled:opacity-30 disabled:cursor-not-allowed"
        >
          <IconLightbulb className="w-4 h-4" />
          Gợi ý ({3 - hintsUsed} lần còn)
        </button>

        {/* Pha 1: phao đổi chữ — bật cho lần nộp TIẾP THEO (bỏ qua
            điều kiện chữ đầu, vẫn phải thuộc hệ thống + trong cấp).
            Pha 3: ở Đấu hạng phao giới hạn đúng 1 lần/ván (§4.5) —
            nhãn hiện số còn lại và nút khoá khi hết phao; Học từ mới
            và Phòng riêng vẫn không giới hạn, nhãn hiện số đã dùng. */}
        {graded && (
          <button
            type="button"
            onClick={() => setLifelineArmed(!lifelineArmed)}
            disabled={!isMyTurn || myLives <= 0 || (isRanked && lifelinesLeft <= 0)}
            // B-21 + B-07/08: lý do mờ + giới hạn phao theo mode ngay
            // trên nút (đấu hạng đúng 1 lần/ván theo server; mode khác
            // không giới hạn — xem dòng giải thích cố định bên dưới).
            title={iAmEliminated
              ? 'Bạn đã bị loại — chỉ xem ván'
              : !isMyTurn
                ? 'Đang là lượt của đối thủ — phao chỉ bật được trong lượt của bạn'
                : isRanked && lifelinesLeft <= 0
                  ? 'Đã hết phao của ván này — đấu hạng mỗi ván chỉ được dùng 1 lần phao'
                  : isRanked
                    ? 'Đấu hạng: mỗi ván chỉ được dùng 1 lần phao'
                    : 'Ván này không giới hạn số lần dùng phao'}
            aria-pressed={lifelineArmed}
            className={`px-4 min-h-[40px] inline-flex items-center gap-1.5 border text-sm rounded-lg transition-all disabled:opacity-30 disabled:cursor-not-allowed ${
              lifelineArmed
                ? 'bg-sky-500/30 border-sky-400/50 text-sky-100 font-semibold'
                : 'bg-sky-600/15 hover:bg-sky-600/25 border-sky-500/25 text-sky-300'
            }`}
          >
            <IconLifeRing className="w-4 h-4" />
            {isRanked
              ? `Phao đổi chữ (còn ${Math.max(0, lifelinesLeft)})`
              : `Phao đổi chữ${lifelinesUsed > 0 ? ` (đã dùng ${lifelinesUsed})` : ''}`}
          </button>
        )}
        {graded && lifelineArmed && (
          <p className="w-full text-xs text-sky-300">
            Phao đang bật: từ tiếp theo bạn gửi không cần bắt đầu bằng “{requiredLetter}”,
            nhưng vẫn phải thuộc cấp {levelCap} trở xuống.
          </p>
        )}

        {/* B-06 (Đợt B): giải thích gợi ý TRƯỚC khi dùng — hành vi
            thật theo server (requestHint): mỗi lần hiện 2 từ bắt đầu
            bằng chữ yêu cầu (ván có cấp kèm phiên âm + nghĩa Việt),
            tối đa 3 lần/ván; bấm vào từ gợi ý CHỈ điền vào ô nhập,
            không tự gửi; đồng hồ lượt vẫn chạy trong lúc đọc gợi ý
            (gợi ý không thuộc nhóm hộp thoại được tạm dừng ở Đợt A). */}
        <p className="w-full text-xs text-gray-400">
          Gợi ý: mỗi lần hiện 2 từ{graded ? ' kèm nghĩa' : ''} bắt đầu bằng chữ yêu cầu, tối đa 3 lần mỗi ván.
          Bấm vào một từ gợi ý chỉ điền vào ô nhập — bạn vẫn phải bấm Gửi. Đồng hồ vẫn chạy trong lúc bạn đọc gợi ý.
        </p>

        {/* B-07 + B-08 (Đợt B): giải thích phao TRUNG THỰC theo code
            server (game.ts — MAX_LIFELINES_PER_RANKED_GAME chỉ áp
            cho solo_rank): đấu hạng đúng 1 lần/ván; luyện bot và
            phòng riêng KHÔNG có giới hạn trong code. */}
        {graded && (
          <p className="w-full text-xs text-gray-400">
            {isRanked
              ? 'Phao đổi chữ: từ tiếp theo không cần bắt đầu bằng chữ yêu cầu, nhưng vẫn phải thuộc cấp phòng. Đấu hạng mỗi ván chỉ được dùng 1 lần phao.'
              : 'Phao đổi chữ: từ tiếp theo không cần bắt đầu bằng chữ yêu cầu, nhưng vẫn phải thuộc cấp phòng. Ván này không giới hạn số lần dùng phao.'}
          </p>
        )}

        {hintWords.length > 0 && (
          <div className="flex items-center gap-2">
            <span className="text-xs text-gray-400">Gợi ý:</span>
            {hintWords.map((w) => (
              // B-06: chip gợi ý luật cũ trước đây là chữ tĩnh — nay
              // bấm được để ĐIỀN vào ô nhập (không tự gửi), khớp hành
              // vi của gợi ý có cấp và khớp dòng giải thích ở trên.
              <button
                key={w}
                type="button"
                onClick={() => {
                  setInputWord(w);
                  inputRef.current?.focus();
                }}
                title="Bấm để điền từ này vào ô nhập — gợi ý không tự gửi"
                className="px-2 py-0.5 bg-amber-500/10 hover:bg-amber-500/20 text-amber-300 border border-amber-500/20 rounded text-sm transition-colors"
              >
                {w}
              </button>
            ))}
          </div>
        )}

        {/* Pha 1: gợi ý GIÀU của ván có cấp — từ + phiên âm + nghĩa
            Việt; khi chữ đang mỏng panel mang khung "Gợi ý học từ"
            và tự mở lúc tới lượt (store tự xin gợi ý cho lượt đó).
            Bấm một gợi ý để điền vào ô nhập. */}
        {hintEntries && hintEntries.length > 0 && (
          <div
            className={`w-full rounded-xl border p-3 ${
              hintLearning
                ? 'border-amber-500/40 bg-amber-500/[0.08]'
                : 'border-white/10 bg-white/[0.02]'
            }`}
          >
            <p className="mb-2 flex items-center gap-1.5 text-xs font-semibold text-amber-300">
              {hintLearning ? (
                <>
                  <IconBookOpen className="w-4 h-4" />
                  Gợi ý học từ — chữ “{requiredLetter}” đang mỏng, học luôn vài từ nối được:
                </>
              ) : (
                <>
                  <IconSparkles className="w-4 h-4" />
                  Gợi ý cho chữ “{requiredLetter}”:
                </>
              )}
            </p>
            <ul className="space-y-1.5">
              {hintEntries.map((entry) => (
                <li key={entry.word}>
                  <button
                    type="button"
                    onClick={() => {
                      setInputWord(entry.word);
                      inputRef.current?.focus();
                    }}
                    className="flex w-full flex-wrap items-baseline gap-x-2 rounded-lg px-2 py-1.5 text-left transition-colors hover:bg-white/5"
                  >
                    <span className="font-semibold text-amber-200">{entry.word}</span>
                    {entry.phonetic && <span className="text-xs text-gray-400">{entry.phonetic}</span>}
                    {entry.meaningVi && <span className="text-sm text-gray-300">— {entry.meaningVi}</span>}
                  </button>
                </li>
              ))}
            </ul>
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
          <WordChainDisplay
            chain={wordChain}
            chainMeta={graded ? chainMeta : undefined}
            onOpenWordPopup={
              graded
                ? (word, anchor) => setWordPopup({ word, x: anchor.x, y: anchor.y })
                : undefined
            }
          />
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
      <aside className={`w-full shrink-0 lg:w-[340px] lg:sticky ${navPosition === 'top' ? 'lg:top-[calc(var(--header-h)+1rem)]' : 'lg:top-4'} lg:self-start`} aria-label="Trò chuyện trong trận">
        <ChatPanel channel="room" roomCode={roomCode || undefined} matchId={matchId || undefined} className="h-[180px] lg:h-[66vh]" />
      </aside>
      </div>

      {/* Pha 1: popup nghĩa đầy đủ khi bấm vào một từ trong chuỗi —
          WordPopup tự tải nghĩa qua endpoint lookup sẵn có và tự kẹp
          trong viewport. Đợt A: ở ván luyện bot, mở popup ở lượt của
          mình tạm dừng đồng hồ (xem effect pause ở trên); mode nhiều
          người thì popup hiện dòng "Đồng hồ vẫn đang chạy". */}
      {wordPopup && (
        <WordPopup
          word={wordPopup.word}
          position={{ x: wordPopup.x, y: wordPopup.y }}
          onClose={() => setWordPopup(null)}
          showTimerRunningNotice={!isVocabPractice}
        />
      )}

      {/* P2-13: hộp xác nhận Bỏ ván — rời giữa chừng không hoàn tác
          được nên bắt buộc hai chạm; bấm ra ngoài hoặc "Ở lại ván" để
          huỷ */}
      {/* ĐỢT 3 — BIG UPDATE: hộp xác nhận chuyển sang Base UI
          Dialog (cùng khuôn hai hộp xác nhận kia của game): bấm
          nền mờ vẫn đóng như cũ; Esc/focus trap/khoá cuộn do
          Base UI lo. Hình giữ nguyên. */}
      {confirmForfeit && (
        <Dialog.Root
          open
          onOpenChange={(nextOpen) => {
            if (!nextOpen) setConfirmForfeit(false);
          }}
        >
          <Dialog.Portal>
            <Dialog.Backdrop className="fixed inset-0 z-50 bg-black/70" />
            <Dialog.Popup
              aria-modal={true}
              className="fixed left-1/2 top-1/2 z-50 w-[calc(100%-2rem)] max-w-sm [translate:-50%_-50%] bg-[#151528] border border-white/10 rounded-2xl p-5 space-y-4"
            >
              <Dialog.Title className="text-base font-semibold text-white flex items-center gap-2">
                <IconFlag className="w-5 h-5 text-red-400" />
                Bỏ ván này?
              </Dialog.Title>
              <Dialog.Description className="text-sm text-gray-400">
                Bạn sẽ rời ván ngay và bị tính là bị loại khỏi ván này.
                Hành động này không thể hoàn tác.
              </Dialog.Description>
              {!isVocabPractice && (
                <p className="text-xs text-amber-300">⏱ Đồng hồ vẫn đang chạy</p>
              )}
              <div className="flex gap-2 justify-end">
                <Dialog.Close className="px-4 min-h-[40px] rounded-lg bg-white/5 hover:bg-white/10 border border-white/10 text-sm text-gray-200 transition-colors">
                  Ở lại ván
                </Dialog.Close>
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
            </Dialog.Popup>
          </Dialog.Portal>
        </Dialog.Root>
      )}
    </div>
  );
}
