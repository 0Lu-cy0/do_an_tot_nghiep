# Demo công khai ArticlesPractice qua Cloudflare Tunnel

Bộ này chạy **toàn bộ ArticlesPractice ngay trên máy Windows của bạn** (bằng Docker) và phát ra Internet bằng **Cloudflare Quick Tunnel** — người khác chỉ cần mở link là xem/demo được, không cần cài gì. Phù hợp để demo/bảo vệ thử trước khi tính chuyện deploy lâu dài (Render...).

```text
Người xem ──► https://<ngẫu-nhiên>.trycloudflare.com
                    │  (Cloudflare Tunnel — cloudflared chạy trên máy bạn)
                    ▼
              Máy của bạn: cổng 8080 ──► [frontend nginx] ──► [backend :3001]
                                                              ├─► [PostgreSQL]
                                                              └─► [MinIO — file audio]
```

## Điều kiện

- **Docker Desktop** đã cài và **đang mở** (biểu tượng cá voi ở khay hệ thống đứng yên).
- Đã `git pull` bản mới nhất (có thư mục `ArticlesPractice/demo-tunnel/` này).
- Có Internet (lần đầu cần tải image Docker + `cloudflared.exe`).

## Cách chạy — chỉ 1 bước

Mở thư mục `demo-tunnel/` và chạy **`start-demo.bat`** (nháy đúp, hoặc chạy từ terminal). Script tự làm hết:

1. Kiểm tra Docker đang chạy.
2. Tải `cloudflared.exe` chính thức (nếu chưa có trong `tools\`).
3. Sinh file `.env` với **bí mật ngẫu nhiên tự tạo** (mật khẩu PostgreSQL, JWT secret, khoá MinIO) — chỉ ở lần đầu.
4. Build + khởi động 4 service: PostgreSQL, MinIO, backend, frontend.
5. Nạp **bộ từ điển 7.606 từ** vào database (tự bỏ qua phần đã nạp — chạy lại vô hại).
6. Nếu chưa có bài nào: chèn sẵn **bài demo mẫu "Học tiếng Anh mỗi ngày"** (5 câu).
7. Mở Cloudflare Tunnel và **in LINK DEMO CÔNG KHAI** ra màn hình (đồng thời ghi vào `demo-url.txt`).

Lần đầu chạy sẽ lâu (tải image + build, tuỳ mạng có thể 5–15 phút). Các lần sau nhanh hơn nhiều. Khi thấy khung `LINK DEMO CÔNG KHAI` là xong — gửi link đó cho người cần xem.

## Mở link thì kiểm tra gì

- **Trang chủ app** mở được, đăng nhập khách bình thường.
- **Tra từ điển có dữ liệu Việt + CEFR:** vào một ván **Word Chain** (hoặc trang luyện tập), tra thử từ **`decide`** — kết quả phải hiện huy hiệu **CEFR A2**, nghĩa tiếng Việt và khối gia đình từ (`decision`, `decisive`). Thấy đủ là bộ từ điển đã nạp đúng.
- **Bài demo mẫu:** xem mục ngay dưới đây (bài gắn với một hồ sơ khách demo riêng nên cần thêm 1 thao tác nhỏ).

### Xem bài demo mẫu "Học tiếng Anh mỗi ngày"

Vì lý do bảo mật, mỗi người mở app có một *hồ sơ khách* riêng và chỉ thấy bài của chính mình; bài mẫu thuộc hồ sơ **"Khách Demo"**. Để xem bài mẫu (kèm phát audio) trên trình duyệt của bạn:

1. Mở link demo, nhấn **F12** → thẻ **Console**.
2. Dán đoạn sau rồi Enter, trang sẽ tải lại với hồ sơ Khách Demo — bài mẫu hiện ngay trong danh sách:

```js
localStorage.setItem('app:guestId', 'demoguest00000000demo01');
localStorage.removeItem('app:guestRegisteredFor');
localStorage.removeItem('app:guestToken');
location.reload();
```

Muốn quay lại hồ sơ khách mới tinh: chạy `localStorage.removeItem('app:guestId'); location.reload();` trong Console.

*Lưu ý: audio của bài mẫu là âm thanh demo 30 giây (để kiểm tra đường phát tiếng), không phải giọng đọc thật.*

## Tắt demo

Chạy **`stop-demo.bat`**: tắt tunnel + tắt các container, **giữ nguyên dữ liệu** (database, audio nằm trong Docker volume — chạy lại là dùng tiếp). Chỉ đóng cửa sổ Tunnel thì mới tắt được tunnel, container vẫn chạy.

Muốn xoá sạch dữ liệu làm lại từ đầu: `docker compose down -v` (cẩn thận — mất toàn bộ dữ liệu demo).

## Những điều cần biết

- **URL đổi mỗi lần chạy lại tunnel.** Đây là đặc tính của Quick Tunnel miễn phí (không cần tài khoản Cloudflare). Link hiện tại luôn nằm ở cuối output của `start-demo.bat` và trong file `demo-url.txt`.
- **GROQ_API_KEY:** mặc định là placeholder nên tính năng **tạo bài mới từ video/file/URL chưa chạy được** (cần Groq để chuyển lời nói thành văn bản + dịch). Mọi thứ khác — luyện bài có sẵn, tra từ điển, Word Chain — chạy bình thường. Muốn bật: mở file `.env` cạnh script, sửa dòng `GROQ_API_KEY=` bằng key thật tạo tại <https://console.groq.com/keys>, rồi chạy lại `start-demo.bat`.
- **Giới hạn CORS/email đã biết:** biến `FRONTEND_URL` giữ `http://localhost:8080`. Vì toàn bộ traffic (trang web, API, WebSocket) đi qua **cùng một origin** là link tunnel → nginx nên app hoạt động bình thường qua link tunnel, không lỗi CORS. Chỉ có link trong *email đặt lại mật khẩu* là trỏ về localhost (và khi chưa cấu hình Resend, link đó được in ra log backend: `docker compose logs backend`).

## Sự cố thường gặp

| Triệu chứng | Cách xử lý |
|---|---|
| Script báo "Docker chưa chạy" | Mở Docker Desktop, chờ cá voi đứng yên rồi chạy lại. |
| Báo cổng 8080 đã bị dùng | Đổi `FRONTEND_PORT` trong `.env` (ví dụ `8081`) **và** `FRONTEND_URL` tương ứng (`http://localhost:8081`), chạy lại. Kiểm tra tiến trình chiếm cổng: `netstat -ano \| findstr :8080` |
| Không tải được cloudflared | Kiểm tra mạng; hoặc tải tay file `cloudflared-windows-amd64.exe` từ trang GitHub của dự án `cloudflare/cloudflared` (mục Releases) và đặt vào thư mục `tools\` cạnh script, rồi chạy lại. |
| Lần đầu build rất lâu / lỗi tải image | Thường do mạng. Cứ chạy lại `start-demo.bat` — Docker dùng lại phần đã tải/build xong. |
| Hệ thống "chưa sẵn sàng sau 3 phút" | Xem `docker compose ps` và `docker compose logs backend` để biết service nào lỗi (thường gặp nhất: đổi `PG_PASSWORD` trong `.env` sau khi volume đã tạo — xem dòng dưới). |
| Backend lỗi kết nối PostgreSQL sau khi bạn sửa `.env` | Mật khẩu DB chỉ đặt ở lần tạo volume đầu tiên. Hoặc sửa lại `PG_PASSWORD` về như cũ, hoặc làm lại sạch: `docker compose down -v` rồi chạy lại (mất dữ liệu demo). |
| Tra từ không ra nghĩa Việt / huy hiệu CEFR | Bước nạp từ điển (bước 6 của script) chưa chạy xong hoặc báo lỗi — chạy lại `start-demo.bat`, loader sẽ nạp tiếp phần còn thiếu. |
| Word Chain quay mãi không vào phòng | Kiểm tra cửa sổ Tunnel còn mở không; mở lại bằng `start-demo.bat` nếu cần (URL sẽ đổi). |

## Bảo mật — đọc trước khi gửi link

- **Link tunnel là công khai:** bất kỳ ai có link đều vào được app (như một khách) trong lúc demo đang chạy. Chỉ gửi cho người cần xem, và **tắt demo khi dùng xong**.
- File **`.env`** chứa bí mật do script tự sinh — **không gửi cho ai, không commit lên Git** (đã có `.gitignore` chặn sẵn). PostgreSQL/MinIO/backend chỉ mở ở `localhost` trên máy bạn, không phơi ra mạng; điểm vào Internet duy nhất là tunnel → cổng 8080.
- Máy bạn phải **bật và có mạng** suốt buổi demo — tắt máy/ngủ máy là link chết.

## Các file trong thư mục này

| File | Vai trò |
|---|---|
| `start-demo.bat` | Chạy toàn bộ demo (điểm vào duy nhất cần nhớ) |
| `stop-demo.bat` | Tắt tunnel + container, giữ dữ liệu |
| `run-tunnel.bat` | Cửa sổ chạy cloudflared (được `start-demo.bat` tự mở) |
| `gen-env.ps1` | Sinh `.env` + bí mật ngẫu nhiên ở lần chạy đầu |
| `.env.example` | Khuôn mẫu của `.env` (bản thật `.env` không theo Git) |
| `docker-compose.yml` | Stack 4 service — dùng chính `server/Dockerfile` + `Dockerfile.frontend` sẵn có của repo |
| `nginx.demo.conf.template` | Cấu hình nginx cho frontend trong Docker (chỉ khác bản gốc ở dòng `resolver` — xem ghi chú đầu file) |
| `seed-demo.mjs` | Chèn bài demo mẫu (chạy trong container backend) |
