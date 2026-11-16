/**
 * ChatPanel — Global and Room chat
 * Spec: FR-12
 */

import { useState, useRef, useEffect } from 'react';
import { useWordChainStore, type ChatMessage } from '../../stores/wordChainStore';
import { IconChat } from './icons';

interface ChatPanelProps {
  channel: 'global' | 'room';
  roomCode?: string;
  /** P1-15: kênh 'room' trong các trận không có roomCode (đấu hạng, học
   *  từ mới) định tuyến theo phòng của trận phía server. */
  matchId?: string;
  className?: string;
}

export default function ChatPanel({ channel, roomCode, matchId, className = '' }: ChatPanelProps) {
  const messages = useWordChainStore((s) =>
    channel === 'global' ? s.globalMessages : s.roomMessages
  );
  const sendChat = useWordChainStore((s) => s.sendChat);
  const userId = useWordChainStore((s) => s.user?.id);

  const [input, setInput] = useState('');
  const scrollRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [messages]);

  const handleSend = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = input.trim();
    if (!trimmed) return;
    // H-6: chỉ xoá ô nhập khi tin đã thực sự được emit (sendChat trả
    // true). Chưa kết nối thì sendChat trả false và đã đặt lỗi vào
    // socketError của store — giữ nguyên nội dung để người dùng gửi
    // lại khi đã kết nối, thay vì xoá như đã gửi thành công.
    if (sendChat(channel, trimmed, roomCode, matchId)) {
      setInput('');
    }
  };

  return (
    <div className={`flex flex-col bg-white/[0.02] border border-white/5 rounded-xl overflow-hidden ${className}`}>
      {/* Header */}
      <div className="px-3 py-2 border-b border-white/5 flex items-center gap-2">
        <IconChat className="w-4 h-4 text-gray-400" />
        <span className="text-xs font-medium text-gray-400">
          {channel === 'global' ? 'Trò chuyện chung' : 'Trò chuyện trong phòng'}
        </span>
        <span className="text-xs text-gray-400 ml-auto">{messages.length} tin nhắn</span>
      </div>

      {/* Messages — co giãn theo chiều cao panel do className của
          nơi dùng quyết định (trong trận: cột chat ghim sticky, cao
          66vh trên desktop, 180px trên mobile; sảnh 250px): flex-1 +
          min-h-0 để vùng này nhận phần cao còn lại và cuộn nội bộ,
          ô nhập luôn ghim ở đáy panel */}
      <div ref={scrollRef} className="flex-1 min-h-0 overflow-y-auto p-2 space-y-1">
        {messages.length === 0 ? (
          <p className="text-center text-xs text-gray-400 py-4">Chưa có tin nhắn</p>
        ) : (
          messages.map((msg, i) => (
            <ChatBubble key={i} msg={msg} isMe={msg.from.id === userId} />
          ))
        )}
      </div>

      {/* Input */}
      <form onSubmit={handleSend} className="p-2 border-t border-white/5 flex gap-2">
        <input
          type="text"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder="Nhập tin nhắn..."
          aria-label="Nhập tin nhắn trò chuyện"
          maxLength={200}
          className="flex-1 px-3 min-h-[40px] bg-white/5 border border-white/10 rounded-lg text-sm text-white placeholder-gray-400 focus:outline-hidden focus:ring-1 focus:ring-[rgb(var(--wc-accent-rgb)/0.5)]"
        />
        <button
          type="submit"
          disabled={!input.trim()}
          title={!input.trim() ? 'Nhập tin nhắn trước khi gửi' : undefined}
          className="px-3 min-h-[40px] bg-[var(--wc-accent-strong)] hover:bg-[var(--wc-accent)] text-white text-sm rounded-lg transition-colors disabled:opacity-30"
        >
          Gửi
        </button>
      </form>
    </div>
  );
}

function ChatBubble({ msg, isMe }: { msg: ChatMessage; isMe: boolean }) {
  return (
    <div className={`flex items-start gap-1.5 ${isMe ? 'flex-row-reverse' : ''}`}>
      <span className="text-sm shrink-0">{msg.from.avatar}</span>
      <div className={`max-w-[80%] ${isMe ? 'text-right' : ''}`}>
        <span className="text-xs text-gray-400">{msg.from.displayName}</span>
        <p className={`text-xs px-2 py-1 rounded-lg ${isMe ? 'bg-[rgb(var(--wc-accent-strong-rgb)/0.2)] text-[var(--wc-accent-text-soft)]' : 'bg-white/5 text-gray-300'}`}>
          {msg.message}
        </p>
      </div>
    </div>
  );
}
