/**
 * ResultsScreen — match results display
 * Shows RP changes, placements, word chain recap
 * Spec: FR-17, Section 8.1, screen 5
 */

import { useWordChainStore } from '../../stores/wordChainStore';
import WordChainDisplay from './WordChainDisplay';

export default function ResultsScreen() {
  const user = useWordChainStore((s) => s.user);
  const results = useWordChainStore((s) => s.results);
  const resultWordChain = useWordChainStore((s) => s.resultWordChain);
  const gameMode = useWordChainStore((s) => s.gameMode);
  const returnToLobby = useWordChainStore((s) => s.returnToLobby);
  // P0-4: payload match:end chỉ có userId — tên/avatar đối thủ lấy từ danh
  // sách players của trận vừa kết thúc (store chưa dọn khi chuyển results).
  const players = useWordChainStore((s) => s.players);

  const myResult = results.find((r) => r.userId === user?.id);
  const isRanked = gameMode === 'solo_rank';

  const playerById = new Map(players.map((p) => [p.id, p]));
  const shortenId = (id: string) => (id.length > 10 ? `${id.slice(0, 8)}…` : id);

  const sortedResults = [...results].sort((a, b) => a.placement - b.placement);

  const placementEmojis = ['🥇', '🥈', '🥉', '4️⃣', '5️⃣'];

  return (
    <div className="max-w-2xl mx-auto p-4 space-y-6">
      {/* Header */}
      <div className="text-center space-y-3">
        <div className="text-5xl">
          {myResult?.placement === 1 ? '🎉' : myResult?.placement === 2 ? '👏' : '💪'}
        </div>
        <h2 className="text-2xl font-bold text-white">
          {myResult?.placement === 1 ? 'Chiến thắng!' : `Hạng ${myResult?.placement || '?'}`}
        </h2>
        {isRanked && myResult && (
          <div className="flex items-center justify-center gap-4">
            <span className="text-gray-400 text-sm">
              RP: {myResult.rpBefore ?? '?'}
            </span>
            <span className={`font-bold text-lg ${
              (myResult.rpDelta ?? 0) > 0 ? 'text-emerald-400' : (myResult.rpDelta ?? 0) < 0 ? 'text-red-400' : 'text-gray-400'
            }`}>
              {(myResult.rpDelta ?? 0) > 0 ? '+' : ''}{myResult.rpDelta ?? 0}
            </span>
            <span className="text-white font-semibold text-sm">
              → {myResult.rpAfter ?? '?'} RP
            </span>
          </div>
        )}
      </div>

      {/* Placement Table */}
      <div className="bg-white/[0.03] border border-white/10 rounded-2xl overflow-hidden">
        <div className="px-4 py-2 border-b border-white/5">
          <h3 className="text-sm font-semibold text-gray-400">Bảng xếp hạng ván</h3>
        </div>
        <div className="divide-y divide-white/5">
          {sortedResults.map((r) => {
            const isMe = r.userId === user?.id;
            const player = playerById.get(r.userId);
            // P0-4: ưu tiên displayName + avatar thật; chỉ khi thật sự không
            // có dữ liệu người chơi mới fallback về ID rút gọn.
            const displayName = isMe
              ? `${user?.displayName} (bạn)`
              : player?.displayName ?? shortenId(r.userId);
            const avatar = player?.avatar ?? (isMe ? user?.avatar : undefined);
            return (
              <div
                key={r.userId}
                className={`flex items-center gap-3 px-4 py-3 ${isMe ? 'bg-emerald-500/5' : ''}`}
              >
                <span className="text-lg w-8 text-center">
                  {placementEmojis[r.placement - 1] || `#${r.placement}`}
                </span>
                {avatar && <span className="text-lg">{avatar}</span>}
                <div className="flex-1 min-w-0">
                  <p className={`text-sm font-medium truncate ${isMe ? 'text-emerald-300' : 'text-gray-300'}`}>
                    {displayName}
                    {r.isBot && <span className="text-gray-400 ml-1">🤖</span>}
                  </p>
                  <p className="text-xs text-gray-400">
                    {r.wordsCount} từ đúng
                  </p>
                </div>
                {isRanked && !r.isBot && (
                  <span className={`text-sm font-bold ${
                    (r.rpDelta ?? 0) > 0 ? 'text-emerald-400' : (r.rpDelta ?? 0) < 0 ? 'text-red-400' : 'text-gray-400'
                  }`}>
                    {(r.rpDelta ?? 0) > 0 ? '+' : ''}{r.rpDelta ?? 0} RP
                  </span>
                )}
              </div>
            );
          })}
        </div>
      </div>

      {/* Word Chain Recap */}
      <div className="bg-white/[0.03] border border-white/10 rounded-2xl p-4">
        <h3 className="text-sm font-semibold text-gray-400 mb-3">
          Chuỗi từ ({resultWordChain.length} từ)
        </h3>
        <WordChainDisplay chain={resultWordChain} />
      </div>

      {/* Return to Lobby */}
      <div className="text-center">
        <button
          onClick={returnToLobby}
          className="px-8 py-3 bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-500 hover:to-teal-500 text-white font-semibold rounded-xl transition-all hover:shadow-lg hover:shadow-emerald-500/25"
        >
          Về sảnh chờ
        </button>
      </div>
    </div>
  );
}
