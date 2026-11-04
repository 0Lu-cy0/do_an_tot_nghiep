import { useCallback, useRef, useState, useEffect } from 'react';

interface AudioPlayerProps {
  isPlaying: boolean;
  speed: number;
  volume: number;
  currentTime: number;
  duration: number;
  progress: number;
  onPlayPause: () => void;
  onReplay: () => void;
  onSpeedChange: (speed: number) => void;
  onVolumeChange: (volume: number) => void;
  onSeek: (fraction: number) => void;
  audioMode: 'continuous' | 'segmented';
  onAudioModeChange: () => void;
  /** P2-7: vị trí câu hiện tại để nhãn cạnh đồng hồ nói rõ thời gian đang
   * hiển thị thuộc phạm vi nào ("Câu 12/657" ở Tách câu, "Toàn bài" ở
   * Liền mạch) — trước đây hai chế độ dùng chung một hiển thị hai nghĩa. */
  segmentIndex?: number;
  totalSegments?: number;
}

const SPEEDS = [0.75, 1, 1.25, 1.5];

function formatTime(seconds: number): string {
  if (!seconds || !isFinite(seconds)) return '0:00';
  const m = Math.floor(seconds / 60);
  const s = Math.floor(seconds % 60);
  return `${m}:${s.toString().padStart(2, '0')}`;
}

export default function AudioPlayer({
  isPlaying,
  speed,
  volume,
  currentTime,
  duration,
  progress,
  onPlayPause,
  onReplay,
  onSpeedChange,
  onVolumeChange,
  onSeek,
  audioMode,
  onAudioModeChange,
  segmentIndex,
  totalSegments,
}: AudioPlayerProps) {
  const progressBarRef = useRef<HTMLDivElement>(null);
  const [prevVolume, setPrevVolume] = useState(volume);

  // Sync prevVolume when volume updates from settings
  useEffect(() => {
    if (volume > 0) {
      setPrevVolume(volume);
    }
  }, [volume]);

  const fractionFromClientX = useCallback((clientX: number) => {
    const bar = progressBarRef.current;
    if (!bar) return null;
    const rect = bar.getBoundingClientRect();
    if (!rect.width) return null;
    return Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
  }, []);

  const handleProgressClick = useCallback((e: React.MouseEvent<HTMLDivElement>) => {
    // C-09: cú click chốt sau một lần kéo đã seek ở pointerdown/move
    // rồi — bỏ qua để không seek trùng cùng một vị trí hai lần.
    if (scrubbedRef.current) {
      scrubbedRef.current = false;
      return;
    }
    const fraction = fractionFromClientX(e.clientX);
    if (fraction !== null) onSeek(fraction);
  }, [fractionFromClientX, onSeek]);

  // C-09: kéo nút trượt (scrub) — trước đây thanh tiến độ CHỈ có
  // onClick nên nắm kéo rê chuột không đổi vị trí, phải bấm từng điểm.
  // Nay pointerdown bắt đầu kéo (seek ngay tại điểm chạm), pointermove
  // trong lúc giữ thì seek theo, pointerup kết thúc. Pointer capture
  // giữ cho rê ra ngoài mép thanh vẫn kéo tiếp được.
  const scrubbingRef = useRef(false);
  const scrubbedRef = useRef(false);
  const [isScrubbing, setIsScrubbing] = useState(false);

  const handleProgressPointerDown = useCallback((e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== undefined && e.button !== 0) return;
    scrubbingRef.current = true;
    scrubbedRef.current = true;
    setIsScrubbing(true);
    try {
      e.currentTarget.setPointerCapture?.(e.pointerId);
    } catch {
      // jsdom/trình duyệt cũ không hỗ trợ capture — kéo trong thanh vẫn chạy.
    }
    const fraction = fractionFromClientX(e.clientX);
    if (fraction !== null) onSeek(fraction);
  }, [fractionFromClientX, onSeek]);

  const handleProgressPointerMove = useCallback((e: React.PointerEvent<HTMLDivElement>) => {
    if (!scrubbingRef.current) return;
    const fraction = fractionFromClientX(e.clientX);
    if (fraction !== null) onSeek(fraction);
  }, [fractionFromClientX, onSeek]);

  const endScrub = useCallback(() => {
    scrubbingRef.current = false;
    setIsScrubbing(false);
  }, []);

  const handleProgressKeyDown = useCallback((e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'ArrowRight' || e.key === 'ArrowUp') {
      e.preventDefault();
      const target = Math.min(1, progress + 0.05);
      onSeek(target);
    } else if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') {
      e.preventDefault();
      const target = Math.max(0, progress - 0.05);
      onSeek(target);
    }
  }, [progress, onSeek]);

  const [showVolume, setShowVolume] = useState(false);
  const [showSpeed, setShowSpeed] = useState(false);

  // Close popups on click outside
  useEffect(() => {
    if (!showVolume) return;
    const handleClickOutside = () => setShowVolume(false);
    document.addEventListener('click', handleClickOutside);
    return () => document.removeEventListener('click', handleClickOutside);
  }, [showVolume]);

  useEffect(() => {
    if (!showSpeed) return;
    const handleClickOutside = () => setShowSpeed(false);
    document.addEventListener('click', handleClickOutside);
    return () => document.removeEventListener('click', handleClickOutside);
  }, [showSpeed]);

  const isMuted = volume === 0;

  // P2-7 (Đợt 4): player luôn nằm trong thanh cố định ở chân trang — thanh
  // đó đã có nền/border/backdrop riêng, nên bỏ lớp khung lồng bên trong
  // này (nền + border + bo góc + đổ bóng) để chỉ còn MỘT lớp khung duy
  // nhất; giữ nguyên padding để chiều cao thanh không đổi.
  return (
    <div className="audio-player flex items-center gap-3 px-4 py-3">
      {/* Play/Pause Button */}
      <button
        onClick={onPlayPause}
        className="w-11 h-11 min-w-[44px] min-h-[44px] rounded-full bg-white/5 hover:bg-[var(--accent-soft)] text-white flex items-center justify-center transition-all duration-200 focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ring)] flex-shrink-0"
        title="Bật/Tạm dừng phát âm thanh"
        aria-label={isPlaying ? "Tạm dừng phát lại" : "Phát âm thanh"}
      >
        {isPlaying ? (
          <svg className="w-4 h-4 text-[var(--accent)] animate-pulse" fill="currentColor" viewBox="0 0 20 20">
            <path d="M18 10a8 8 0 11-16 0 8 8 0 0116 0zM7 8a1 1 0 012 0v4a1 1 0 11-2 0V8zm5-1a1 1 0 00-1 1v4a1 1 0 102 0V8a1 1 0 00-1-1z" />
          </svg>
        ) : (
          <svg className="w-4 h-4 text-gray-300 hover:text-[var(--accent)] transition-colors" fill="currentColor" viewBox="0 0 20 20">
            <path d="M4 4l12 6-12 6V4z" />
          </svg>
        )}
      </button>

      {/* Replay Current Segment Button (P0-11) — thao tác cốt lõi của luyện
          nghe-chép; trước đây chỉ có qua phím tắt nên người dùng cảm ứng
          không dùng được. Hiện ở mọi kích thước màn hình. (Phím tắt của
          nút này người dùng tự gán trong Cài đặt → Phím tắt.) */}
      <button
        onClick={onReplay}
        className="px-2.5 py-2 min-h-[44px] min-w-[44px] text-xs font-semibold rounded-lg border border-white/10 bg-white/5 text-gray-300 hover:text-white hover:bg-white/10 transition-all flex items-center gap-1.5 flex-shrink-0 focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ring)]"
        title="Nghe lại câu hiện tại"
        aria-label="Nghe lại câu hiện tại"
      >
        <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2} aria-hidden="true">
          <path strokeLinecap="round" strokeLinejoin="round" d="M3.51 15a9 9 0 1 0 2.13-9.36L1 10" />
          <path strokeLinecap="round" strokeLinejoin="round" d="M1 4v6h6" />
        </svg>
        <span>Nghe lại câu</span>
      </button>

      {/* Progress Bar Container */}
      <div
        ref={progressBarRef}
        onClick={handleProgressClick}
        onPointerDown={handleProgressPointerDown}
        onPointerMove={handleProgressPointerMove}
        onPointerUp={endScrub}
        onPointerCancel={endScrub}
        onKeyDown={handleProgressKeyDown}
        tabIndex={0}
        role="slider"
        aria-label="Tiến trình phát âm thanh"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(progress * 100)}
        aria-valuetext={`${formatTime(currentTime)} / ${formatTime(duration)}${audioMode === 'segmented' ? ' (trong câu hiện tại)' : ' (toàn bài)'}`}
        className="flex-1 relative h-11 min-h-[44px] flex items-center group cursor-pointer focus:outline-none"
        title="Nhấn hoặc dùng các phím Mũi Tên để tua"
      >
        <div className="w-full bg-white/10 rounded-full h-1.5 group-hover:h-2 group-focus-visible:h-2 transition-all overflow-hidden relative">
          {/* Filled bar — đã phát: --accent đặc; chưa phát: bg-white/10 của rãnh (Da-3).
              Quy tắc KHOÁ BƯỚC: fill và núm trượt dùng CÙNG một hiệu ứng trượt
              tuyến tính 100ms (cùng duration + cùng timing function) nên hai
              chỉ báo di chuyển như một và không bao giờ lệch nhau — lỗi gốc là
              chỉ fill có transition 75ms còn núm bám progress trực tiếp, fill
              vĩnh viễn chạy sau vị trí phát thật. CẤM để chỉ một trong hai có
              transition. Khi đang kéo (isScrubbing) thì TẮT trượt ở cả hai để
              thanh bám tay tức thì, thả ra mới trượt mượt trở lại. */}
          <div
            className={`h-full bg-[var(--accent)] rounded-full ${isScrubbing ? '' : 'transition-[width] duration-100 ease-linear'}`}
            style={{ width: `${progress * 100}%` }}
          />
        </div>
        {/* Thumb dot */}
        <div
          className={`absolute w-3 h-3 rounded-full bg-white shadow-md group-hover:opacity-100 group-focus-visible:opacity-100 pointer-events-none ${isScrubbing ? 'opacity-100' : 'opacity-0 transition-[left,opacity] duration-100 ease-linear'}`}
          style={{ left: `calc(${progress * 100}% - 6px)`, boxShadow: '0 4px 6px -1px color-mix(in srgb, var(--accent) 50%, transparent), 0 2px 4px -2px color-mix(in srgb, var(--accent) 50%, transparent)' }}
        />
      </div>

      {/* P2-7: nhãn phạm vi của đồng hồ — ở chế độ Tách câu, thời gian là
          của CÂU hiện tại; ở Liền mạch là của TOÀN BÀI. Không có nhãn này
          thì cùng một con số mang hai nghĩa tuỳ chế độ (C10). */}
      <span
        className="hidden sm:inline-flex px-2 py-1 rounded-md bg-white/5 border border-white/10 text-[11px] font-semibold text-white/50 whitespace-nowrap flex-shrink-0"
        title={audioMode === 'segmented'
          ? 'Thời gian hiển thị là của câu hiện tại (chế độ Tách câu)'
          : 'Thời gian hiển thị là của toàn bộ bài (chế độ Liền mạch)'}
      >
        {audioMode === 'segmented'
          ? `Câu ${segmentIndex !== undefined ? segmentIndex + 1 : '—'}${totalSegments ? `/${totalSegments}` : ''}`
          : 'Toàn bài'}
      </span>

      {/* Time Display */}
      <span className="text-xs font-mono tabular-nums text-gray-400 whitespace-nowrap flex-shrink-0" aria-live="off">
        {formatTime(currentTime)} / {formatTime(duration)}
      </span>
      {/* Chưa có metadata (duration = 0) nghĩa là tệp âm thanh còn đang
          được tải từ kho lưu trữ — nói rõ để người học khỏi tưởng lỗi. */}
      {(!duration || !Number.isFinite(duration)) && (
        <span className="text-xs text-gray-500 whitespace-nowrap flex-shrink-0 animate-pulse">
          Đang tải âm thanh…
        </span>
      )}

      {/* Volume Mute/Unmute Toggle & Popover */}
      <div className="relative flex items-center flex-shrink-0" onClick={e => e.stopPropagation()}>
        {/* C-03: nút này bấm vào là MỞ thanh trượt âm lượng, không hề
            tắt tiếng — nhãn cũ "Tắt tiếng" hứa sai hành vi (bấm lần đầu
            chỉ mở popover ở 80%). Đổi nhãn cho khớp hành vi thật (phương
            án ít phá vỡ nhất: giữ nguyên một nút + popover; tắt tiếng
            vẫn làm được bằng cách kéo trượt về 0% trong popover). */}
        <button
          onClick={() => setShowVolume(v => !v)}
          className="min-w-[44px] min-h-[44px] flex items-center justify-center rounded-lg text-gray-400 hover:text-white hover:bg-white/5 transition-all focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ring)]"
          title={isMuted ? 'Âm lượng (đang tắt tiếng) — nhấn để điều chỉnh' : 'Điều chỉnh âm lượng'}
          aria-label={isMuted ? 'Điều chỉnh âm lượng, đang tắt tiếng' : 'Điều chỉnh âm lượng'}
          aria-expanded={showVolume}
        >
          {isMuted ? (
            <svg className="w-4 h-4 text-red-400" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
              <path strokeLinecap="round" strokeLinejoin="round" d="M5.586 15H4a1 1 0 01-1-1v-4a1 1 0 011-1h1.586l4.707-4.707C10.923 3.663 12 4.109 12 5v14c0 .891-1.077 1.337-1.707.707L5.586 15z" />
              <path strokeLinecap="round" strokeLinejoin="round" d="M17 14l2-2m0 0l2-2m-2 2l-2-2m2 2l2 2" />
            </svg>
          ) : (
            <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
              <path strokeLinecap="round" strokeLinejoin="round" d="M15.536 8.464a5 5 0 010 7.072m2.828-9.9a9 9 0 010 12.728M5.586 15H4a1 1 0 01-1-1v-4a1 1 0 011-1h1.586l4.707-4.707C10.923 3.663 12 4.109 12 5v14c0 .891-1.077 1.337-1.707.707L5.586 15z" />
            </svg>
          )}
        </button>

        {showVolume && (
          <div className="absolute bottom-full left-1/2 -translate-x-1/2 mb-2 bg-[var(--surface-raised)] border border-white/10 rounded-xl p-3 shadow-xl z-dropdown flex items-center gap-2 min-w-[130px]">
            <input
              type="range"
              min={0}
              max={100}
              value={volume}
              onChange={e => onVolumeChange(Number(e.target.value))}
              className="w-20 h-1.5 bg-white/20 rounded-lg appearance-none cursor-pointer accent-[var(--accent)] hover:accent-[var(--accent)] transition-all"
              aria-label="Điều chỉnh âm lượng"
            />
            <div className="text-xs font-mono text-gray-400 min-w-[28px] text-right">{volume}%</div>
          </div>
        )}
      </div>

      {/* Playback Mode Toggle */}
      <button
        onClick={onAudioModeChange}
        className={`px-2.5 py-2 min-h-[44px] text-xs font-semibold rounded border transition-all flex items-center gap-1 flex-shrink-0 focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ring)]
          ${audioMode === 'continuous'
            ? 'bg-[var(--accent-soft)] border-[color-mix(in_srgb,var(--accent)_35%,transparent)] text-[var(--accent)] hover:bg-[color-mix(in_srgb,var(--accent)_20%,transparent)]'
            : 'bg-white/5 border-white/10 text-gray-300 hover:bg-white/10 hover:text-white'
          }`}
        title={audioMode === 'continuous' 
          ? 'Chế độ: Liền mạch (Phát liên tục qua các câu, tự dừng chờ gõ xong mới phát tiếp, tua được toàn bộ bài — vị trí gõ sẽ nhảy theo câu được tua tới)' 
          : 'Chế độ: Tách câu (Chỉ tua và phát trong phạm vi câu hiện tại)'}
        aria-label={`Chế độ phát hiện tại: ${audioMode === 'continuous' ? 'Liền mạch' : 'Tách câu'}. Nhấn để đổi.`}
      >
        <span>{audioMode === 'continuous' ? '≋' : '≡'}</span>
        <span className="hidden sm:inline">{audioMode === 'continuous' ? 'Liền mạch' : 'Tách câu'}</span>
      </button>

      {/* Speed Dropdown */}
      <div className="relative flex items-center flex-shrink-0" onClick={e => e.stopPropagation()}>
        <button
          onClick={() => setShowSpeed(v => !v)}
          className="px-2.5 py-2 min-h-[44px] text-xs font-mono font-bold rounded border border-white/10 text-gray-300 hover:text-white hover:border-white/30 hover:bg-white/5 transition-all min-w-[44px] text-center focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ring)]"
          title="Tốc độ phát (Nhấn để đổi)"
          aria-label={`Tốc độ phát hiện tại là ${speed}x. Nhấn để mở bảng chọn.`}
          aria-expanded={showSpeed}
        >
          {speed}x
        </button>

        {showSpeed && (
          <div className="absolute bottom-full right-0 mb-2 bg-[var(--surface-raised)] border border-white/10 rounded-xl overflow-hidden shadow-xl z-dropdown min-w-[70px]">
            {SPEEDS.map(s => (
              <button
                key={s}
                onClick={() => {
                  onSpeedChange(s);
                  setShowSpeed(false);
                }}
                className={`block w-full px-3 py-2.5 min-h-[44px] text-xs text-left transition-colors font-mono font-semibold
                  ${s === speed
                    ? 'bg-[var(--accent-soft)] text-[var(--accent)]'
                    : 'text-gray-300 hover:bg-white/5 hover:text-white'
                  }`}
              >
                {s}x {s === speed && '✓'}
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
