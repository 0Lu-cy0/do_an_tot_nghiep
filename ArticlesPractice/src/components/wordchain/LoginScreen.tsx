/**
 * LoginScreen — Word Chain module
 * First-time setup: display name + emoji avatar selection
 * Spec: Section 8.1, screen 1
 */

import { useState } from 'react';
import { useWordChainStore } from '../../stores/wordChainStore';

const AVATAR_OPTIONS = [
  '😀', '😃', '😄', '😁', '😆', '😅', '😂', '🙂', '😊', '😎',
  '🤓', '🥳', '😇', '🤗', '🐱', '🐶', '🐻', '🦊', '🐼', '🐨',
  '🐯', '🦁', '🐸', '🐵', '🐲', '🦄', '🐧', '🐰', '🐹',
];

export default function LoginScreen() {
  const createUser = useWordChainStore((s) => s.createUser);
  const [name, setName] = useState('');
  const [avatar, setAvatar] = useState('😀');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = name.trim();
    if (trimmed.length < 2 || trimmed.length > 20) {
      setError('Tên phải từ 2 đến 20 ký tự');
      return;
    }
    setLoading(true);
    setError('');
    const ok = await createUser(trimmed, avatar);
    if (!ok) {
      setError('Không thể tạo hồ sơ. Vui lòng thử lại.');
    }
    setLoading(false);
  };

  return (
    <div className="flex items-center justify-center min-h-[80vh] p-4">
      <div className="w-full max-w-md">
        {/* Header */}
        <div className="text-center mb-8">
          <div className="text-5xl mb-4">🔗</div>
          <h1 className="text-3xl font-bold bg-gradient-to-r from-emerald-400 to-teal-400 bg-clip-text text-transparent">
            Nối Từ
          </h1>
          <p className="text-gray-400 mt-2 text-sm">
            Tạo hồ sơ để bắt đầu chơi
          </p>
        </div>

        {/* Form */}
        <form onSubmit={handleSubmit} className="bg-white/[0.03] backdrop-blur-xl border border-white/10 rounded-2xl p-6 space-y-6">
          {/* Name Input */}
          <div>
            <label htmlFor="wc-name" className="block text-sm font-medium text-gray-300 mb-2">
              Tên hiển thị
            </label>
            <input
              id="wc-name"
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Nhập tên của bạn..."
              maxLength={20}
              className="w-full px-4 py-3 bg-white/5 border border-white/10 rounded-xl text-white placeholder-gray-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/50 focus:border-emerald-500/50 transition-all"
              autoFocus
            />
            <div className="flex justify-between mt-1">
              <span className="text-xs text-gray-500">2-20 ký tự</span>
              <span className={`text-xs ${name.trim().length > 20 ? 'text-red-400' : 'text-gray-500'}`}>
                {name.trim().length}/20
              </span>
            </div>
          </div>

          {/* Avatar Selection */}
          <div>
            <label className="block text-sm font-medium text-gray-300 mb-2">
              Chọn avatar
            </label>
            <div className="grid grid-cols-8 gap-2">
              {AVATAR_OPTIONS.map((emoji) => (
                <button
                  key={emoji}
                  type="button"
                  onClick={() => setAvatar(emoji)}
                  className={`w-10 h-10 flex items-center justify-center text-xl rounded-lg transition-all hover:scale-110
                    ${avatar === emoji
                      ? 'bg-emerald-500/20 ring-2 ring-emerald-500 scale-110'
                      : 'bg-white/5 hover:bg-white/10'
                    }
                  `}
                >
                  {emoji}
                </button>
              ))}
            </div>
          </div>

          {/* Preview */}
          <div className="flex items-center gap-3 p-3 bg-white/5 rounded-xl">
            <span className="text-3xl">{avatar}</span>
            <div>
              <p className="text-white font-medium">{name.trim() || 'Tên của bạn'}</p>
              <p className="text-xs text-gray-500">Đồng IV · 0 RP</p>
            </div>
          </div>

          {/* Error */}
          {error && (
            <p className="text-red-400 text-sm text-center">{error}</p>
          )}

          {/* Submit */}
          <button
            type="submit"
            disabled={loading || name.trim().length < 2}
            className="w-full py-3 px-6 bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-500 hover:to-teal-500 text-white font-semibold rounded-xl transition-all disabled:opacity-50 disabled:cursor-not-allowed hover:shadow-lg hover:shadow-emerald-500/25"
          >
            {loading ? (
              <span className="flex items-center justify-center gap-2">
                <span className="w-4 h-4 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                Đang tạo...
              </span>
            ) : (
              'Bắt đầu chơi'
            )}
          </button>
        </form>
      </div>
    </div>
  );
}
