/**
 * ChatPanel — Global and Room chat
 * Spec: FR-12
 */

import { useState, useRef, useEffect } from 'react';
import { useWordChainStore, type ChatMessage } from '../../stores/wordChainStore';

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
    sendChat(channel, trimmed, roomCode, matchId);
    setInput('');
  };

  return (
    <div className={`flex flex-col bg-white/[0.02] border border-white/5 rounded-xl overflow-hidden ${className}`}>
      {/* Header */}
      <div className="px-3 py-2 border-b border-white/5 flex items-center gap-2">
        <span className="text-xs">💬</span>
        <span className="text-xs font-medium text-gray-400">
          {channel === 'global' ? 'Trò chuyện chung' : 'Trò chuyện trong phòng'}
        </span>
        <span className="text-xs text-gray-400 ml-auto">{messages.length} tin nhắn</span>
      </div>

      {/* Messages */}
      <div ref={scrollRef} className="flex-1 overflow-y-auto p-2 space-y-1 max-h-48 min-h-[100px]">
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
          maxLength={200}
          className="flex-1 px-3 min-h-[40px] bg-white/5 border border-white/10 rounded-lg text-sm text-white placeholder-gray-400 focus:outline-none focus:ring-1 focus:ring-emerald-500/50"
        />
        <button
          type="submit"
          disabled={!input.trim()}
          className="px-3 min-h-[40px] bg-emerald-600 hover:bg-emerald-500 text-white text-sm rounded-lg transition-colors disabled:opacity-30"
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
      <span className="text-sm flex-shrink-0">{msg.from.avatar}</span>
      <div className={`max-w-[80%] ${isMe ? 'text-right' : ''}`}>
        <span className="text-xs text-gray-400">{msg.from.displayName}</span>
        <p className={`text-xs px-2 py-1 rounded-lg ${isMe ? 'bg-emerald-600/20 text-emerald-300' : 'bg-white/5 text-gray-300'}`}>
          {msg.message}
        </p>
      </div>
    </div>
  );
}
