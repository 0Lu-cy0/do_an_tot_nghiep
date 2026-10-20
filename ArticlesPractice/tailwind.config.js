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
        serif: ['Georgia', 'Times New Roman', 'serif'],
      },
      colors: {
        surface: {
          DEFAULT: '#0a0a1a',
          secondary: '#12122a',
        },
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
      animation: {
        'blink': 'blink 1s ease-in-out infinite',
        'in': 'fadeIn 0.3s ease-out',
        'slide-up': 'slideUp 0.5s ease-out',
      },
      keyframes: {
        blink: {
          '0%, 100%': { opacity: '1' },
          '50%': { opacity: '0' },
        },
        fadeIn: {
          from: { opacity: '0', transform: 'translateY(8px)' },
          to: { opacity: '1', transform: 'translateY(0)' },
        },
        slideUp: {
          from: { opacity: '0', transform: 'translateY(20px)' },
          to: { opacity: '1', transform: 'translateY(0)' },
        },
      },
    },
  },
  plugins: [],
}
