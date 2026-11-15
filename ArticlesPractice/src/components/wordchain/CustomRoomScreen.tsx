/**
 * CustomRoomScreen — Create or join a custom room
 * Spec: FR-07, Section 8.1, screen 8
 */

import { useEffect, useState } from 'react';
import { Switch } from '@base-ui/react/switch';
import { useWordChainStore, CEFR_LEVEL_CAPS, TURN_PACE_OPTIONS } from '../../stores/wordChainStore';
import {
  SINGLE_ROOM_TOPIC_OPTIONS,
  GROUP_ROOM_TOPIC_OPTIONS,
  ROOM_TOPIC_GROUP_LABELS,
  roomTopicLabel,
} from './roomTopics';
import { IconUsers } from './icons';

/**
 * Đợt B (B-16): server ĐÃ phân biệt lỗi vào phòng bằng mã riêng trong
 * payload 'error' (server/src/game/index.ts ROOM_ERROR_MESSAGES +
 * joinRoom ở room.ts): ROOM_NOT_FOUND / ROOM_FULL / ROOM_IN_PROGRESS.
 * Trước đây FE chỉ hiện câu message chung của server cho mọi trường
 * hợp. Nay map theo MÃ sang câu gợi ý hành động khác nhau; mã lạ →
 * giữ nguyên message server (fallback trung thực).
 */
export function roomJoinErrorText(code: string | undefined, message: string): string {
  switch (code) {
    case 'ROOM_NOT_FOUND':
      return 'Không tìm thấy phòng với mã này — kiểm tra lại mã hoặc nhờ chủ phòng tạo phòng mới.';
    case 'ROOM_FULL':
      return 'Phòng đã đầy (tối đa 5 người) — chờ ai đó rời phòng hoặc nhờ chủ phòng tạo phòng mới.';
    case 'ROOM_IN_PROGRESS':
      return 'Phòng đã bắt đầu ván rồi nên không vào thêm được — chờ ván kết thúc hoặc nhờ chủ phòng tạo phòng mới.';
    default:
      return message;
  }
}

export default function CustomRoomScreen() {
  const createCustomRoom = useWordChainStore((s) => s.createCustomRoom);
  const joinCustomRoom = useWordChainStore((s) => s.joinCustomRoom);
  const setScreen = useWordChainStore((s) => s.setScreen);
  const socketError = useWordChainStore((s) => s.socketError);
  const clearSocketError = useWordChainStore((s) => s.clearSocketError);
  // Pha 2: chọn TRẦN CẤP khi tạo phòng (nhớ theo tài khoản) + số từ
  // pool theo cấp từ pool-info để hiển thị cạnh chip như ở sảnh.
  const selectedRoomLevel = useWordChainStore((s) => s.selectedRoomLevel);
  const setRoomLevel = useWordChainStore((s) => s.setRoomLevel);
  // Mục 2: chọn NHỊP lượt cho phòng riêng (nhớ theo tài khoản).
  const selectedRoomPace = useWordChainStore((s) => s.selectedRoomPace);
  const setRoomPace = useWordChainStore((s) => s.setRoomPace);
  // Phòng theo chủ đề: chọn CHỦ ĐỀ cho phòng (nhớ theo tài khoản);
  // null = "Không" — phòng không giới hạn chủ đề.
  const selectedRoomTopic = useWordChainStore((s) => s.selectedRoomTopic);
  const setSelectedRoomTopic = useWordChainStore((s) => s.setSelectedRoomTopic);
  // Mục 4: công tắc bot săn chữ khó (mặc định tắt, không nhớ).
  const roomBotHunter = useWordChainStore((s) => s.roomBotHunter);
  const setRoomBotHunter = useWordChainStore((s) => s.setRoomBotHunter);
  const poolInfo = useWordChainStore((s) => s.poolInfo);
  const loadPoolInfo = useWordChainStore((s) => s.loadPoolInfo);

  useEffect(() => {
    loadPoolInfo();
  }, [loadPoolInfo]);

  const playableFor = (level: string) =>
    poolInfo?.levels.find((l) => l.level === level)?.playable;

  const [joinCode, setJoinCode] = useState('');
  // Tab đang mở nằm ở store để lối vào quyết định tab đích: thanh
  // điều hướng mở 'create', thẻ "Vào phòng bằng mã" ở sảnh mở 'join'.
  const tab = useWordChainStore((s) => s.customRoomTab);
  const setTab = useWordChainStore((s) => s.setCustomRoomTab);

  const switchTab = (next: 'create' | 'join') => {
    setTab(next);
    clearSocketError();
  };

  return (
    // Khổ NGANG cho tab Tạo phòng: user phàn nàn form cũ là thẻ hẹp
    // cao (chữ nhật dọc, phải cuộn) — nới lên 920px từ md+ và dàn 2
    // cột bên trong thẻ. Tab "Có mã phòng" chỉ là một ô nhập mã nên
    // giữ khổ hẹp như cũ; mobile luôn một cột 28rem.
    <div
      className={`mx-auto p-4 space-y-6 max-w-[var(--wc-container-narrow)] ${
        tab === 'create' ? 'md:max-w-[920px]' : ''
      }`}
    >
      {/* Back button */}
      <button
        onClick={() => setScreen('lobby')}
        className="flex items-center gap-2 text-sm text-gray-400 hover:text-gray-300 transition-colors min-h-[40px] px-2 -ml-2"
      >
        ← Về sảnh chờ
      </button>

      <div className="text-center mb-4">
        <span className="mb-2 flex justify-center text-violet-300"><IconUsers className="w-10 h-10" /></span>
        <h2 className="text-xl font-bold text-white">Phòng riêng</h2>
        <p className="text-sm text-gray-400 mt-1">Chơi cùng bạn bè, không tính RP</p>
      </div>

      {/* Tabs */}
      <div className="flex bg-white/5 rounded-xl p-1 gap-1">
        <button
          onClick={() => switchTab('create')}
          className={`flex-1 min-h-[40px] rounded-lg text-sm font-medium transition-all ${
            tab === 'create' ? 'bg-violet-600/30 text-violet-300' : 'text-gray-400 hover:text-gray-300'
          }`}
        >
          Tạo phòng
        </button>
        {/* Đợt B (B-14): trước đây nhãn tab trùng nguyên văn nhãn nút
            hành động bên trong ("Vào phòng" / "Tạo phòng") — nay tab
            mô tả NƠI ĐANG Ở, nút mô tả HÀNH ĐỘNG: tab "Tạo phòng" +
            nút "Tạo phòng mới"; tab "Có mã phòng" + nút "Tham gia
            phòng". Không cặp nào trùng nhau nữa. */}
        <button
          onClick={() => switchTab('join')}
          className={`flex-1 min-h-[40px] rounded-lg text-sm font-medium transition-all ${
            tab === 'join' ? 'bg-violet-600/30 text-violet-300' : 'text-gray-400 hover:text-gray-300'
          }`}
        >
          Có mã phòng
        </button>
      </div>

      {tab === 'create' ? (
        <div className="bg-white/[0.03] border border-white/10 rounded-2xl p-6 text-center space-y-4">
          <p className="text-sm text-gray-400">
            Tạo phòng mới và gửi mã 6 ký tự cho bạn bè để cùng chơi.
          </p>

          {/* Bố cục NGANG (md+): cột trái = Trần cấp + Nhịp lượt, cột
              phải = Chủ đề — form ngắn lại, đỡ cuộn. Mobile xếp dọc
              một cột theo đúng thứ tự cũ (cấp → nhịp → chủ đề). */}
          <div className="grid gap-4 md:grid-cols-2 md:gap-6">
            <div className="space-y-4">
          {/* Pha 2: chọn trần cấp cho phòng — cùng mẫu chip với sảnh
              Học từ mới (nút thật, aria-pressed, kèm số từ pool).
              "Không giới hạn" = phòng luật tự do như trước đây; chọn
              một cấp thì cả phòng chỉ dùng từ thuộc cấp đó trở xuống
              (luỹ tiến), từ ngoài cấp bị chặn nhưng không trừ mạng. */}
          <div className="text-left">
            <p id="room-level-label" className="text-xs font-semibold text-violet-200/90 mb-1.5">
              Trần cấp của phòng (gồm mọi cấp dưới)
            </p>
            <div className="flex flex-wrap gap-1.5" role="group" aria-labelledby="room-level-label">
              <button
                type="button"
                aria-pressed={selectedRoomLevel === null}
                onClick={() => setRoomLevel(null)}
                className={`min-h-[40px] rounded-lg border px-3 py-1.5 text-sm transition-all ${
                  selectedRoomLevel === null
                    ? 'bg-violet-500/30 border-violet-400/60 text-violet-100 font-bold shadow-xs'
                    : 'bg-white/[0.03] border-white/10 text-gray-300 hover:border-violet-500/40 hover:text-violet-200'
                }`}
              >
                Không giới hạn
              </button>
              {/* ĐỢT 2 — RÀ SOÁT UI/UX (P5): số từ trong chip cấp chưa
                  chọn là nội dung đọc thật — nâng từ gray-500 lên sàn
                  --text-muted như ở sảnh */}
              {CEFR_LEVEL_CAPS.map((level) => {
                const playable = playableFor(level);
                const selected = selectedRoomLevel === level;
                return (
                  <button
                    key={level}
                    type="button"
                    aria-pressed={selected}
                    onClick={() => setRoomLevel(level)}
                    className={`min-h-[40px] rounded-lg border px-3 py-1.5 text-sm transition-all ${
                      selected
                        ? 'bg-violet-500/30 border-violet-400/60 text-violet-100 font-bold shadow-xs'
                        : 'bg-white/[0.03] border-white/10 text-gray-300 hover:border-violet-500/40 hover:text-violet-200'
                    }`}
                  >
                    {level}
                    {typeof playable === 'number' && (
                      <span className={`ml-1.5 text-[11px] ${selected ? 'text-violet-200' : 'text-[var(--text-muted)]'}`}>
                        {playable.toLocaleString('vi-VN')} từ
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
            <p className="mt-2 text-xs text-gray-400">
              {selectedRoomLevel
                ? `Phòng cấp ${selectedRoomLevel}: chỉ dùng từ cấp ${selectedRoomLevel} trở xuống — luật chung công bằng khi bạn bè lệch trình độ.`
                : 'Không giới hạn = dùng toàn bộ kho từ, không chặn cấp — mọi từ trong từ điển đều nối được như luật phòng riêng trước đây.'}
            </p>
          </div>

          {/* Mục 2: chọn nhịp lượt — cùng mẫu chip với chọn cấp.
              Mặc định 'standard' 15s; nhịp phòng riêng cũ 10s nay là
              chip "Nhanh". Chỉ áp cho phòng riêng. */}
          <div className="text-left">
            <p id="room-pace-label" className="text-xs font-semibold text-violet-200/90 mb-1.5">
              Nhịp lượt của phòng
            </p>
            <div className="flex flex-wrap gap-1.5" role="group" aria-labelledby="room-pace-label">
              {TURN_PACE_OPTIONS.map((opt) => {
                const selected = selectedRoomPace === opt.pace;
                return (
                  <button
                    key={opt.pace}
                    type="button"
                    aria-pressed={selected}
                    onClick={() => setRoomPace(opt.pace)}
                    className={`min-h-[40px] rounded-lg border px-3 py-1.5 text-sm transition-all ${
                      selected
                        ? 'bg-violet-500/30 border-violet-400/60 text-violet-100 font-bold shadow-xs'
                        : 'bg-white/[0.03] border-white/10 text-gray-300 hover:border-violet-500/40 hover:text-violet-200'
                    }`}
                  >
                    {opt.label} {opt.seconds}s
                  </button>
                );
              })}
            </div>
            <p className="mt-2 text-xs text-gray-400">
              Nhịp này chỉ áp cho phòng riêng; Đấu hạng luôn 10 giây.
            </p>
          </div>
            </div>

            <div>
          {/* Phòng theo chủ đề: chọn chủ đề cho phòng — cùng mẫu chip
              với chọn cấp/nhịp. Chip "Không" = không giới hạn chủ đề;
              10 chủ đề đơn + 4 phòng gộp (nhãn gộp mang hậu tố
              "(gộp)" sẵn trong danh sách tĩnh roomTopics.ts). Danh
              sách tĩnh này khớp hợp đồng key BE/FE ở thiết kế — FE
              không tự thêm/bớt lựa chọn nào. */}
          <div className="text-left">
            <p id="room-topic-label" className="text-xs font-semibold text-violet-200/90 mb-1.5">
              Chủ đề của phòng (tuỳ chọn)
            </p>
            <div role="group" aria-labelledby="room-topic-label" className="space-y-2.5">
              <div className="flex flex-wrap gap-1.5">
                <button
                  type="button"
                  aria-pressed={selectedRoomTopic === null}
                  onClick={() => setSelectedRoomTopic(null)}
                  className={`min-h-[40px] rounded-lg border px-3 py-1.5 text-sm transition-all ${
                    selectedRoomTopic === null
                      ? 'bg-violet-500/30 border-violet-400/60 text-violet-100 font-bold shadow-xs'
                      : 'bg-white/[0.03] border-white/10 text-gray-300 hover:border-violet-500/40 hover:text-violet-200'
                  }`}
                >
                  Không
                </button>
              </div>
              {/* ĐỢT 2 — RÀ SOÁT UI/UX (P5): nhãn hai nhóm chủ đề (đơn +
                  gộp) là tiêu đề mục người dùng đọc để chọn — nâng từ
                  gray-500 lên sàn --text-muted */}
              <div>
                <p className="text-[11px] font-medium text-[var(--text-muted)] mb-1">{ROOM_TOPIC_GROUP_LABELS.single}</p>
                <div className="flex flex-wrap gap-1.5">
                  {SINGLE_ROOM_TOPIC_OPTIONS.map((opt) => {
                    const selected = selectedRoomTopic === opt.key;
                    return (
                      <button
                        key={opt.key}
                        type="button"
                        aria-pressed={selected}
                        onClick={() => setSelectedRoomTopic(opt.key)}
                        className={`min-h-[40px] rounded-lg border px-3 py-1.5 text-sm transition-all ${
                          selected
                            ? 'bg-violet-500/30 border-violet-400/60 text-violet-100 font-bold shadow-xs'
                            : 'bg-white/[0.03] border-white/10 text-gray-300 hover:border-violet-500/40 hover:text-violet-200'
                        }`}
                      >
                        {opt.label}
                      </button>
                    );
                  })}
                </div>
              </div>
              <div>
                <p className="text-[11px] font-medium text-[var(--text-muted)] mb-1">{ROOM_TOPIC_GROUP_LABELS.group}</p>
                <div className="flex flex-wrap gap-1.5">
                  {GROUP_ROOM_TOPIC_OPTIONS.map((opt) => {
                    const selected = selectedRoomTopic === opt.key;
                    return (
                      <button
                        key={opt.key}
                        type="button"
                        aria-pressed={selected}
                        onClick={() => setSelectedRoomTopic(opt.key)}
                        className={`min-h-[40px] rounded-lg border px-3 py-1.5 text-sm transition-all ${
                          selected
                            ? 'bg-violet-500/30 border-violet-400/60 text-violet-100 font-bold shadow-xs'
                            : 'bg-white/[0.03] border-white/10 text-gray-300 hover:border-violet-500/40 hover:text-violet-200'
                        }`}
                      >
                        {opt.label}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
            <p className="mt-2 text-xs text-gray-400">
              {selectedRoomTopic
                ? `Phòng chủ đề “${roomTopicLabel(selectedRoomTopic)}”: chỉ từ thuộc chủ đề này mới được tính; luật chỉ dạng gốc và trần cấp (nếu có) vẫn áp dụng.`
                : 'Không chọn chủ đề = mọi từ trong kho của phòng đều nối được như luật phòng riêng thường.'}
            </p>
          </div>
            </div>
          </div>

          {/* Mục 4: bot săn chữ khó — công tắc, mặc định tắt, không
              nhớ theo tài khoản (store giữ trong phiên). */}
          <div className="text-left flex items-start gap-3">
            {/* ĐỢT 3 — BIG UPDATE: công tắc chuyển sang Base UI
                Switch (role/aria-checked/bàn phím do Base UI lo;
                hình giữ nguyên theo state như cũ). */}
            <Switch.Root
              render={<button type="button" />}
              checked={roomBotHunter}
              aria-label="Bot săn chữ khó"
              onCheckedChange={(checked) => setRoomBotHunter(checked)}
              className={`mt-0.5 relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors ${
                roomBotHunter ? 'bg-violet-500/60' : 'bg-white/10'
              }`}
            >
              <Switch.Thumb
                className={`inline-block h-5 w-5 transform rounded-full bg-white transition-transform ${
                  roomBotHunter ? 'translate-x-5' : 'translate-x-0.5'
                }`}
              />
            </Switch.Root>
            <div>
              <p className="text-sm font-medium text-gray-200">Bot săn chữ khó</p>
              <p className="mt-0.5 text-xs text-gray-400">
                Khi bật, bot sẽ cố để lại chữ ít đường nối tiếp cho người chơi sau.
              </p>
            </div>
          </div>

          <button
            onClick={createCustomRoom}
            className="px-8 py-3 bg-gradient-to-r from-violet-600 to-purple-600 hover:from-violet-500 hover:to-purple-500 text-white font-semibold rounded-xl transition-all hover:shadow-lg hover:shadow-violet-500/25"
          >
            Tạo phòng mới
          </button>
          {/* P0-2: lỗi tạo phòng từ server (vd NOT_REGISTERED) hiện tại chỗ */}
          {socketError && (
            <p role="alert" className="text-sm text-red-400">
              {socketError.message}
            </p>
          )}
        </div>
      ) : (
        <div className="bg-white/[0.03] border border-white/10 rounded-2xl p-6 space-y-4">
          <p className="text-sm text-gray-400 text-center">
            Nhập mã phòng chủ phòng gửi cho bạn để vào chơi cùng.
          </p>
          {/* Đợt B (B-15): trước đây ô mã CHỈ có placeholder, không
              label, không nói trước hành vi thật của ô. Hành vi đã
              kiểm chứng trong onChange bên dưới (và audit đợt bổ
              sung): gõ chữ thường được tự đổi thành chữ hoa, ký tự
              lạ bị lọc, dán mã vào chạy ngay — nay nói rõ bằng label
              thật + hint dưới ô. */}
          <div>
            <label htmlFor="join-room-code" className="block text-sm font-medium text-gray-200 mb-2">
              Mã phòng (6 ký tự)
            </label>
            <input
              id="join-room-code"
              type="text"
              value={joinCode}
              onChange={(e) => {
                setJoinCode(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6));
                // Sửa mã → ẩn lỗi của lần thử trước (vd "Phòng không tồn tại").
                if (socketError) clearSocketError();
              }}
              placeholder="ABCDEF"
              maxLength={6}
              aria-describedby="join-room-code-hint"
              className="w-full px-4 py-3 bg-white/5 border border-white/10 rounded-xl text-white text-center text-2xl font-mono tracking-[0.3em] placeholder-gray-400 focus:outline-hidden focus:ring-2 focus:ring-violet-500/50 uppercase"
            />
            <p id="join-room-code-hint" className="mt-2 text-xs text-gray-400 text-center">
              Không phân biệt hoa/thường — dán mã vào cũng được.
            </p>
          </div>
          {/* P0-2 + Đợt B (B-16): lỗi vào phòng hiện ngay dưới ô mã,
              phân biệt theo MÃ lỗi server (không tìm thấy / đầy / đã
              bắt đầu ván) thay vì một câu chung cho mọi trường hợp. */}
          {socketError && (
            <p role="alert" className="text-sm text-red-400 text-center">
              {roomJoinErrorText(socketError.code, socketError.message)}
            </p>
          )}
          <button
            onClick={() => joinCode.length === 6 && joinCustomRoom(joinCode)}
            disabled={joinCode.length !== 6}
            className="w-full py-3 bg-gradient-to-r from-violet-600 to-purple-600 hover:from-violet-500 hover:to-purple-500 text-white font-semibold rounded-xl transition-all disabled:opacity-30 disabled:cursor-not-allowed"
          >
            Tham gia phòng
          </button>
          {/* Đợt B (B-15): nút mờ phải có lý do ngay cạnh nút — trước
              đây mã chưa đủ 6 ký tự thì nút cứ mờ mà không giải thích. */}
          {joinCode.length > 0 && joinCode.length < 6 && (
            <p className="text-xs text-amber-200/90 text-center">
              Nhập đủ 6 ký tự để vào phòng (đang có {joinCode.length}/6).
            </p>
          )}
        </div>
      )}
    </div>
  );
}
