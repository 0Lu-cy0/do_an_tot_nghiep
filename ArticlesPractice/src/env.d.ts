/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_API_URL?: string;
  /** Google OAuth Client ID (Web) cho nút "Tiếp tục với Google" (GIS). Không phải bí mật; trống = ẩn nút, không lỗi (fail-soft, đợt GOOGLE-AUTH 2026-10-27). */
  readonly VITE_GOOGLE_CLIENT_ID?: string;
  /** URL ghi đè cho Socket.IO Word Chain (game chạy ngay trong server chính). Để trống = kết nối cùng origin qua proxy `/socket.io`. */
  readonly VITE_GAME_SERVER_URL?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
