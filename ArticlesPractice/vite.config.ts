import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

// https://vite.dev/config/
export default defineConfig({
  // Tailwind v4 chạy qua plugin Vite (Đợt 5 Big Update) — đường
  // PostCSS cũ (postcss.config.js + tailwindcss v3) đã gỡ.
  plugins: [react(), tailwindcss()],
  server: {
    proxy: {
      '/api': {
        target: 'http://localhost:3001',
        changeOrigin: true,
      },
      '/socket.io': {
        // Word Chain đã gộp vào server chính — Socket.IO chạy cùng cổng 3001 với API.
        target: 'http://localhost:3001',
        changeOrigin: true,
        ws: true,
      },
    },
  },
})
