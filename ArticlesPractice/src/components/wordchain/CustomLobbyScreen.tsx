/**
 * CustomLobbyScreen — waiting room for custom games
 * Shows room code, players list, start button (host only)
 * Spec: Section 8.1, screen 8 (sub-screen)
 */

import { useEffect, useRef, useState } from 'react';
import { Dialog } from '@base-ui/react/dialog';
import { useWordChainStore, botProfileInfo, turnPaceLabel } from '../../stores/wordChainStore';
import { roomTopicLabel } from './roomTopics';
import { IconCheck, IconLink, IconPlay, IconUser, IconUsers, IconX } from './icons';

export default function CustomLobbyScreen() {
  const roomCode = useWordChainStore((s) => s.roomCode);
  const roomPlayers = useWordChainStore((s) => s.roomPlayers);
  const roomHostId = useWordChainStore((s) => s.roomHostId);
  const isHost = useWordChainStore((s) => s.isHost);
  const startCustomRoom = useWordChainStore((s) => s.startCustomRoom);
  const leaveCustomRoom = useWordChainStore((s) => s.leaveCustomRoom);
  // Pha 2: trần cấp của phòng (từ room:created / room:state) + số từ
  // pool nếu sảnh đã nạp pool-info.
  const roomLevelCap = useWordChainStore((s) => s.roomLevelCap);
  // Mục 2: nhịp của phòng (từ room:state) — hiện cạnh nhãn cấp.
  const roomTurnPace = useWordChainStore((s) => s.roomTurnPace);
  // Phòng theo chủ đề: key chủ đề của phòng (từ room:created /
  // room:state) — nhãn tra từ danh sách tĩnh FE; null = không chủ đề.
  const roomTopicKey = useWordChainStore((s) => s.roomTopicKey);
  const topicLabel = roomTopicLabel(roomTopicKey);
  const poolInfo = useWordChainStore((s) => s.poolInfo);
  // Đợt B (B-12): thông báo chuyển chủ phòng cho người còn lại.
  const roomHostTransferNotice = useWordChainStore((s) => s.roomHostTransferNotice);
  const clearRoomHostTransferNotice = useWordChainStore((s) => s.clearRoomHostTransferNotice);
  const playable = roomLevelCap
    ? poolInfo?.levels.find((l) => l.level === roomLevelCap)?.playable
    : undefined;

  // Đợt B (B-10): CHỈ chủ phòng mới phải xác nhận khi rời phòng chờ
  // — rời của chủ phòng có hệ quả cho cả phòng (đóng phòng hoặc
  // chuyển quyền chủ phòng). Người thường rời không ảnh hưởng ai
  // nên giữ 1 chạm như cũ cho nhanh.
  const [showLeaveConfirm, setShowLeaveConfirm] = useState(false);
  const aloneInRoom = roomPlayers.length <= 1;

  // Đợt B (B-13): chép mã phòng — trước đây không có nút copy, phải
  // gõ tay mã 6 ký tự dễ nhầm. Phản hồi "Đã chép mã" hiện tạm thời.
  const [codeCopied, setCodeCopied] = useState(false);
  const copiedTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => {
    if (copiedTimer.current) clearTimeout(copiedTimer.current);
  }, []);

  const copyRoomCode = async () => {
    if (!roomCode) return;
    let ok = false;
    try {
      await navigator.clipboard.writeText(roomCode);
      ok = true;
    } catch {
      // Fallback cho trình duyệt/ngữ cảnh không cho clipboard API:
      // chép qua textarea tạm + execCommand; nếu vẫn không được thì
      // mã phòng vốn đã select-all được để người dùng tự chép tay.
      try {
        const ta = document.createElement('textarea');
        ta.value = roomCode;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        ok = document.execCommand('copy');
        ta.remove();
      } catch {
        ok = false;
      }
    }
    if (ok) {
      setCodeCopied(true);
      if (copiedTimer.current) clearTimeout(copiedTimer.current);
      copiedTimer.current = setTimeout(() => setCodeCopied(false), 2000);
    }
  };

  const handleLeaveClick = () => {
    if (isHost) setShowLeaveConfirm(true);
    else leaveCustomRoom();
  };

  return (
    <div className="max-w-[var(--wc-container-narrow)] mx-auto p-4 space-y-6">
      {/* P1-14: rời phòng THẬT — emit 'room:leave' để server gỡ ghế (và
          chuyển chủ phòng/giải tán nếu cần) rồi mới về sảnh; trước đây
          nút này chỉ đổi màn hình, để lại "phòng ma" chiếm slot.
          Đợt B (B-10): chủ phòng bấm thì qua hộp xác nhận ở dưới. */}
      <button
        onClick={handleLeaveClick}
        className="flex items-center gap-2 text-sm text-gray-400 hover:text-gray-300 transition-colors min-h-[40px] px-2 -ml-2"
      >
        ← Rời phòng
      </button>

      {/* Đợt B (B-12): banner chuyển chủ phòng — trước đây chủ phòng
          rời thì người còn lại không nhận được thông báo nào, chỉ
          thấy huy hiệu "Chủ phòng" âm thầm đổi người. */}
      {roomHostTransferNotice && (
        <div
          role="status"
          className="flex items-center gap-3 rounded-2xl border border-violet-500/30 bg-violet-500/10 px-4 py-3"
        >
          <p className="flex-1 text-sm text-violet-100">
            {roomHostTransferNotice.previousHostName} đã rời — {roomHostTransferNotice.newHostName} là chủ phòng mới.
          </p>
          <button
            type="button"
            onClick={clearRoomHostTransferNotice}
            aria-label="Đóng thông báo chuyển chủ phòng"
            className="min-h-[40px] min-w-[40px] inline-flex items-center justify-center rounded-lg text-violet-200/80 hover:text-violet-100 transition-colors"
          >
            <IconX className="w-4 h-4" />
          </button>
        </div>
      )}

      <div className="text-center space-y-4">
        <span className="flex justify-center text-violet-300"><IconUsers className="w-10 h-10" /></span>
        <h2 className="text-xl font-bold text-white">Phòng riêng</h2>

        {/* Room Code */}
        <div className="bg-white/[0.03] border border-violet-500/20 rounded-2xl p-6">
          <p className="text-xs text-gray-400 mb-2">Mã phòng</p>
          <div className="text-3xl font-mono font-bold text-violet-300 tracking-[0.4em] select-all">
            {roomCode}
          </div>
          {/* Đợt B (B-13): nút chép mã + phản hồi tạm thời */}
          <button
            type="button"
            onClick={copyRoomCode}
            className="mt-3 inline-flex items-center gap-1.5 min-h-[40px] px-3 rounded-lg bg-violet-500/15 hover:bg-violet-500/25 border border-violet-500/30 text-sm font-medium text-violet-100 transition-colors"
          >
            {codeCopied ? <IconCheck className="w-4 h-4" /> : <IconLink className="w-4 h-4" />}
            {codeCopied ? 'Đã chép mã' : 'Chép mã phòng'}
          </button>
          <p className="text-xs text-gray-400 mt-2">Chia sẻ mã này cho bạn bè</p>
          {/* Pha 2: trần cấp của phòng — người vào sau thấy luật cấp
              ngay ở phòng chờ, trước khi ván bắt đầu. */}
          {roomLevelCap ? (
            <p className="mt-3 inline-flex items-center rounded-full bg-violet-500/10 border border-violet-500/25 px-3 py-1 text-xs font-medium text-violet-200">
              Phòng cấp {roomLevelCap} — chỉ dùng từ cấp {roomLevelCap} trở xuống
              {typeof playable === 'number' && (
                <span className="text-violet-300/80"> · {playable.toLocaleString('vi-VN')} từ</span>
              )}
            </p>
          ) : (
            <p className="mt-3 inline-flex items-center rounded-full bg-white/5 border border-white/10 px-3 py-1 text-xs font-medium text-gray-300">
              Không giới hạn cấp — dùng toàn bộ kho từ, không chặn cấp
            </p>
          )}
          {/* Mục 2: nhãn nhịp cạnh nhãn cấp phòng */}
          <p className="mt-2 ml-2 inline-flex items-center rounded-full bg-white/5 border border-white/10 px-3 py-1 text-xs font-medium text-gray-300">
            Nhịp: {turnPaceLabel(roomTurnPace)}/lượt
          </p>
          {/* Phòng theo chủ đề: chip nhãn chủ đề cạnh cấp/nhịp khi
              phòng có đặt chủ đề — người vào sau thấy luật chủ đề
              ngay ở phòng chờ, trước khi ván bắt đầu. */}
          {topicLabel && (
            <p className="mt-2 ml-2 inline-flex items-center rounded-full bg-violet-500/10 border border-violet-500/25 px-3 py-1 text-xs font-medium text-violet-200">
              Chủ đề: {topicLabel}
            </p>
          )}
        </div>

        {/* Players List */}
        <div className="bg-white/[0.03] border border-white/10 rounded-2xl p-4">
          <h3 className="text-sm font-semibold text-gray-400 mb-3">
            Người chơi ({roomPlayers.length}/5)
          </h3>
          <div className="space-y-2">
            {/* Vá 27/10: hàng người chơi dàn theo CỘT CỐ ĐỊNH
                [avatar w-8] | [tên flex-1, text-left] | [nhãn w-24] —
                trước đây tên bị căn giữa theo text-center của khối bọc
                ngoài và huy hiệu "Chủ phòng" xuất hiện là vùng tên co
                lại, đẩy tên lệch trục so với hàng không có huy hiệu.
                Ô nhãn LUÔN render (rỗng khi không phải chủ phòng) để
                mọi hàng có cùng cấu trúc cột. */}
            {roomPlayers.map((p) => (
              <div key={p.id} className="flex items-center gap-3 px-3 py-2 bg-white/[0.02] rounded-lg">
                <span className="w-8 shrink-0 text-center text-lg">{p.avatar}</span>
                <span className="flex-1 min-w-0 truncate flex items-center gap-2 text-left">
                  <span className="text-sm text-gray-300 truncate">{p.displayName}</span>
                  {/* Mục 4: chip hồ sơ bot cạnh tên bot */}
                  {p.isBot && botProfileInfo(p.botProfile) && (
                    <span
                      title={botProfileInfo(p.botProfile)!.description}
                      className="shrink-0 text-[10px] font-semibold text-violet-200 bg-violet-500/15 border border-violet-500/25 rounded px-1.5 py-0.5"
                    >
                      {botProfileInfo(p.botProfile)!.label}
                    </span>
                  )}
                </span>
                <span className="w-24 shrink-0 flex justify-end">
                  {/* P1-14: huy hiệu theo hostId THẬT từ server — trước đây
                      gán cho người đầu danh sách nên sai khi chủ phòng rời
                      và host được chuyển. */}
                  {roomHostId !== null && p.id === roomHostId && (
                    <span className="text-xs px-2 py-1 bg-violet-500/20 text-violet-300 rounded-full">
                      Chủ phòng
                    </span>
                  )}
                </span>
              </div>
            ))}
            {/* Empty slots — cùng khung cột với hàng thật để thẳng hàng */}
            {Array.from({ length: 5 - roomPlayers.length }).map((_, i) => (
              <div key={`empty-${i}`} className="flex items-center gap-3 px-3 py-2 bg-white/[0.01] rounded-lg border border-dashed border-white/5">
                <span className="w-8 shrink-0 flex items-center justify-center opacity-20 text-gray-300"><IconUser className="w-5 h-5" /></span>
                <span className="text-sm text-gray-400 flex-1 min-w-0 truncate text-left">Chờ người chơi...</span>
                <span className="w-24 shrink-0" aria-hidden="true" />
              </div>
            ))}
          </div>
        </div>

        {/* Start Button (host only) */}
        {isHost ? (
          <button
            onClick={startCustomRoom}
            className="w-full py-3 inline-flex items-center justify-center gap-2 bg-gradient-to-r from-violet-600 to-purple-600 hover:from-violet-500 hover:to-purple-500 text-white font-semibold rounded-xl transition-all hover:shadow-lg hover:shadow-violet-500/25"
          >
            <IconPlay className="w-4 h-4" /> Bắt đầu ván đấu
          </button>
        ) : (
          <p className="text-sm text-gray-400">Chờ chủ phòng bắt đầu ván...</p>
        )}

        <p className="text-xs text-gray-400">
          Bot sẽ lấp chỗ trống khi bắt đầu · Không tính RP
        </p>
      </div>

      {/* Đợt B (B-10): hộp xác nhận CHỦ PHÒNG rời phòng chờ. Nội dung
          theo đúng cơ chế server (room.ts leaveRoom): một mình →
          phòng giải tán; còn người → host chuyển cho người còn lại
          VÀO PHÒNG SỚM NHẤT (players[0] sau khi gỡ người rời). */}
      {/* ĐỢT 3 — BIG UPDATE (bản thử 2026-11-13): hộp xác nhận
          chuyển sang Base UI Dialog (focus trap, Esc, khoá cuộn,
          ARIA do Base UI lo). Hành vi đóng giữ như cũ: chỉ đóng
          bằng hai nút (disablePointerDismissal — trước đây bấm
          nền không đóng); Esc đóng là phần Base UI bổ sung, cùng
          khuôn các hộp thoại khác của app. Hình giữ nguyên. */}
      {showLeaveConfirm && (
        <Dialog.Root
          open
          disablePointerDismissal
          onOpenChange={(nextOpen) => {
            if (!nextOpen) setShowLeaveConfirm(false);
          }}
        >
          <Dialog.Portal>
            <Dialog.Backdrop className="fixed inset-0 z-50 bg-black/60" />
            <Dialog.Popup
              aria-modal={true}
              className="fixed left-1/2 top-1/2 z-50 w-[calc(100%-2rem)] max-w-md [translate:-50%_-50%] rounded-2xl border border-violet-500/30 bg-[#141824] p-6 shadow-xl"
            >
              <Dialog.Title className="text-lg font-bold text-white">
                {aloneInRoom ? 'Rời phòng và đóng phòng?' : 'Rời phòng?'}
              </Dialog.Title>
              <Dialog.Description className="mt-3 text-sm text-gray-300">
                {aloneInRoom
                  ? 'Bạn là chủ phòng và đang ở một mình trong phòng này. Rời bây giờ thì phòng sẽ đóng — mã phòng không dùng lại được nữa, bạn bè đang cầm mã sẽ không vào được.'
                  : 'Bạn là chủ phòng. Nếu rời bây giờ, quyền chủ phòng sẽ chuyển cho người đã vào phòng sớm nhất trong số người còn lại, và phòng vẫn tiếp tục chờ ván như bình thường.'}
              </Dialog.Description>
              <div className="mt-5 flex gap-2">
                <Dialog.Close className="flex-1 min-h-[44px] rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-gray-200 font-medium text-sm transition-colors">
                  Ở lại
                </Dialog.Close>
                <button
                  type="button"
                  onClick={() => {
                    setShowLeaveConfirm(false);
                    leaveCustomRoom();
                  }}
                  className="flex-1 min-h-[44px] rounded-xl bg-violet-500/25 hover:bg-violet-500/35 border border-violet-500/40 text-violet-50 font-semibold text-sm transition-all"
                >
                  Rời phòng
                </button>
              </div>
            </Dialog.Popup>
          </Dialog.Portal>
        </Dialog.Root>
      )}
    </div>
  );
}
