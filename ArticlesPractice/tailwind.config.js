/** @type {import('tailwindcss').Config} */
export default {
  content: [
    "./index.html",
    "./src/**/*.{js,ts,jsx,tsx}",
  ],
  theme: {
    extend: {
      fontFamily: {
        sans: ['Inter', '-apple-system', 'BlinkMacSystemFont', 'Segoe UI', 'Roboto', 'sans-serif'],
        mono: ['JetBrains Mono', 'Fira Code', 'Cascadia Code', 'monospace'],
        // Giọng trưng bày (BAN-SAC-C mục 4.3, Da-1) — class font-display
        display: ['Space Grotesk', 'Inter', 'sans-serif'],
        // Giọng serif cho bề mặt đọc (mục 4.3): Georgia → Lora
        serif: ['Lora', 'Georgia', 'Times New Roman', 'serif'],
      },
      colors: {
        // Màu bề mặt KHÔNG khai tại đây (P2-1): bảng design token chính
        // thức là các biến CSS trong src/index.css (--bg, --surface,
        // --surface-raised, --overlay). Bản `surface` cũ ở đây không có
        // class nào sử dụng nên đã gỡ để tránh hai nguồn token.
      },
      // Thang z-index thống nhất toàn app (UI-03, worker-05):
      // dropdown < sticky < sidebar < modal-backdrop < modal < popup < toast
      zIndex: {
        dropdown: '20',
        sticky: '30',
        sidebar: '40',
        'modal-backdrop': '50',
        modal: '60',
        popup: '70',
        toast: '80',
      },
      // Animation/keyframes KHÔNG khai tại đây (P2-1): nguồn duy nhất là
      // src/index.css (@keyframes + các class .animate-* viết tay ở đó,
      // gồm cả pulse-glow/shake/shimmer mà config không có). Khai ở cả
      // hai nơi từng tạo hai bản trùng cho blink/fadeIn/slideUp.
    },
  },
  plugins: [],
}
