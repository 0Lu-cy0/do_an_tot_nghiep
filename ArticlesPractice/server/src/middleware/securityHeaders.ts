/**
 * OUT-01 (rà soát bảo mật 2026-10-28): header bảo mật cho backend.
 *
 * Trước đây Express không đặt bất kỳ header bảo mật nào và còn lộ
 * `X-Powered-By: Express` trên mọi response (kể cả /health). File này
 * bọc helmet đã cấu hình cho đúng bản chất của backend, và
 * `app.disable('x-powered-by')` được đặt thêm ngay trong index.ts
 * (helmet cũng tự gỡ header đó — làm cả hai cho chắc).
 *
 * Vì sao cấu hình lệch mặc định helmet ở từng điểm:
 *
 * - CSP tối thiểu cho API JSON: backend KHÔNG phục vụ HTML
 *   (đã xác minh: index.ts không có express.static/sendFile nào —
 *   FE sống riêng trên Vercel), nên CSP ở đây chỉ là lớp cứng hoá /
 *   chống đóng khung, không phải chính sách tải tài nguyên:
 *   `default-src 'none'` + `frame-ancestors 'none'` +
 *   `base-uri 'none'` + `form-action 'none'`, và useDefaults: false
 *   để helmet không bơm thêm các directive mặc định vốn dành cho
 *   trang web (script-src, img-src, connect-src…) — những directive
 *   đó vô nghĩa với response JSON/audio và chỉ gây nhiễu khi rà soát.
 *
 * - crossOriginResourcePolicy: 'cross-origin' — BẮT BUỘC. Mặc định
 *   helmet là 'same-origin', mà FE chạy ở origin khác (Vercel) và
 *   tải audio qua proxy /api/audio/* của backend này; để mặc định
 *   sẽ khiến trình duyệt chặn audio. CORP không thay thế CORS:
 *   header Access-Control-* vẫn do middleware cors() trong index.ts
 *   gắn như cũ.
 *
 * - crossOriginEmbedderPolicy: false — mặc định helmet (require-corp)
 *   áp cho mọi response; API JSON + luồng audio không dùng cơ chế
 *   cross-origin isolation (COOP/COEP chỉ có ý nghĩa với tài liệu
 *   HTML), bật lên chỉ thêm nguy cơ trình duyệt chặn tài nguyên mà
 *   không đổi được gì về bảo mật ở đây.
 *
 * - referrerPolicy: 'no-referrer' — backend không có nhu cầu nhận
 *   hay phát Referer; không để rò URL API sang bên thứ ba.
 *
 * - frameguard: 'deny' (X-Frame-Options: DENY) — lớp dự phòng cho
 *   frame-ancestors ở trình duyệt cũ.
 *
 * - hsts: max-age=15552000 + includeSubDomains, KHÔNG preload — ép
 *   HTTPS cho domain backend khi truy cập trực tiếp; không preload
 *   vì chưa sẵn sàng cam kết vĩnh viễn với danh sách preload của
 *   trình duyệt. Giá trị được GHIM tường minh (thay vì "để mặc định
 *   helmet") vì helmet 8 đã đổi mặc định maxAge lên 31536000 — ghim
 *   để header thật khớp giá trị đã duyệt và không trôi theo lần
 *   nâng cấp helmet sau.
 *
 * Các tuỳ chọn helmet còn lại giữ nguyên mặc định (nosniff qua
 * X-Content-Type-Options, X-DNS-Prefetch-Control, X-Download-Options,
 * X-Permitted-Cross-Domain-Policies, Origin-Agent-Cluster…): chúng
 * chỉ thêm header, không đổi thân response. Riêng nosniff an toàn vì
 * proxy audio đã set Content-Type đúng từ metadata MinIO hoặc theo
 * đuôi file (.mp3/.wav/.m4a) trong handler /api/audio/* ở index.ts.
 *
 * Socket.IO không bị ảnh hưởng: game gắn ở tầng http.Server
 * (attachWordChainGame trong game/index.ts tạo socket.io Server
 * trên cùng http.Server), handshake đi qua engine.io ở tầng HTTP
 * chứ không qua chuỗi middleware Express — helmet chỉ chạy trên
 * request Express như /health và /api/*.
 */
import helmet from 'helmet';

export const securityHeaders = helmet({
  contentSecurityPolicy: {
    useDefaults: false,
    directives: {
      defaultSrc: ["'none'"],
      frameAncestors: ["'none'"],
      baseUri: ["'none'"],
      formAction: ["'none'"],
    },
  },
  crossOriginResourcePolicy: { policy: 'cross-origin' },
  crossOriginEmbedderPolicy: false,
  referrerPolicy: { policy: 'no-referrer' },
  frameguard: { action: 'deny' },
  // hsts: ghim tường minh — helmet 8 đổi mặc định maxAge thành
  // 31536000, trong khi giá trị đã duyệt là 15552000 (xem ghi chú đầu file).
  hsts: { maxAge: 15552000, includeSubDomains: true, preload: false },
});

export default securityHeaders;
