import AppHeader from '../components/AppHeader';

export default function StatsPage() {
  return (
    <div className="min-h-screen bg-[#0a0a1a] text-white">
      <div className="fixed inset-0 pointer-events-none">
        <div className="absolute top-0 left-1/4 w-96 h-96 bg-violet-600/5 rounded-full blur-[128px]" />
        <div className="absolute bottom-0 right-1/4 w-96 h-96 bg-indigo-600/5 rounded-full blur-[128px]" />
      </div>

      <AppHeader title="Thống kê" />

      <main className="relative z-10 max-w-2xl mx-auto px-4 sm:px-6 py-8">
        <div className="mb-6">
          <h1 className="text-2xl font-bold text-white mb-1">Thống kê học tập</h1>
          <p className="text-sm text-white/40">Theo dõi tiến độ luyện tập của bạn.</p>
        </div>

        <div className="rounded-2xl border border-white/10 bg-[#111122] p-8 text-center">
          <div className="text-5xl mb-4 opacity-60">📊</div>
          <h2 className="text-xl font-semibold text-white mb-2">Tính năng đang phát triển</h2>
          <p className="text-white/45 text-sm max-w-sm mx-auto">
            Hệ thống thống kê chi tiết số bài luyện, độ chính xác, tốc độ gõ (WPM — số từ mỗi phút) trung bình sẽ sớm được ra mắt trong phiên bản tiếp theo.
          </p>
        </div>
      </main>
    </div>
  );
}
