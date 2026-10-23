/**
 * ConnectionStatusBar — dải trạng thái kết nối dùng chung cho MỌI màn
 * hình game (P1-12). Trước đây chỉ sảnh có chỉ báo kết nối; các màn chờ
 * ghép / phòng / trong trận không có gì — rớt socket là người chơi chỉ
 * thấy spinner quay hoặc giao diện đứng yên mà không hiểu vì sao.
 *
 * Ba trạng thái, luôn kèm CHỮ (không chỉ màu):
 * - đã nối: "Đã kết nối"
 * - chưa từng nối trong phiên này: "Đang kết nối…"
 * - đã nối rồi mất: "Đang kết nối lại…"
 *
 * Nhãn "đang nối lại" hưởng ân hạn 2,5s sẵn có của store (P0-3): trường
 * `connected` chỉ hạ xuống false sau khi ngắt quá DISCONNECT_GRACE_MS
 * nên mạng nháy ngắn không làm dải này chớp.
 */

import { useEffect, useState } from 'react';
import { useWordChainStore } from '../../stores/wordChainStore';

export default function ConnectionStatusBar() {
  const connected = useWordChainStore((s) => s.connected);
  // Phân biệt "đang kết nối lần đầu" với "đang kết nối lại": chỉ cần nhớ
  // phiên này đã từng nối thành công hay chưa.
  const [hasConnected, setHasConnected] = useState(false);

  useEffect(() => {
    if (connected) setHasConnected(true);
  }, [connected]);

  const label = connected
    ? 'Đã kết nối'
    : hasConnected
      ? 'Đang kết nối lại…'
      : 'Đang kết nối…';

  return (
    <div
      role="status"
      aria-live="polite"
      className="border-b border-white/5 bg-[#0d0d1a]/60"
    >
      <div className="max-w-[var(--wc-container-wide)] mx-auto px-4 py-1.5 flex items-center justify-end gap-2">
        <span
          aria-hidden="true"
          className={`w-2 h-2 rounded-full ${
            connected ? 'bg-[var(--wc-accent-text)]' : 'bg-amber-400 animate-pulse'
          }`}
        />
        <span className={`text-xs ${connected ? 'text-gray-400' : 'text-amber-400'}`}>
          {label}
        </span>
      </div>
    </div>
  );
}
