/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_API_URL?: string;
  /** URL ghi đè cho Socket.IO Word Chain (game chạy ngay trong server chính). Để trống = kết nối cùng origin qua proxy `/socket.io`. */
  readonly VITE_GAME_SERVER_URL?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
