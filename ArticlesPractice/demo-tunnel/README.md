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
6. Nếu chưa có bài nào: chèn sẵn **tài khoản demo** và **bài demo mẫu "Học tiếng Anh mỗi ngày"** (5 câu) thuộc tài khoản đó.
7. Mở Cloudflare Tunnel và **in LINK DEMO CÔNG KHAI** ra màn hình (đồng thời ghi vào `demo-url.txt`).

Lần đầu chạy sẽ lâu (tải image + build, tuỳ mạng có thể 5–15 phút). Các lần sau nhanh hơn nhiều. Khi thấy khung `LINK DEMO CÔNG KHAI` là xong — gửi link đó cho người cần xem.

## Mở link thì kiểm tra gì

- **Trang giới thiệu** mở được. App hiện **không còn chế độ khách**: chưa đăng nhập chỉ xem được trang giới thiệu này, mọi tính năng đều yêu cầu tài khoản.
- **Đăng nhập được bằng tài khoản demo** (thông tin ở mục ngay dưới đây).
- **Tra từ điển có dữ liệu Việt + CEFR:** sau khi đăng nhập, vào một ván **Word Chain** (hoặc trang luyện tập), tra thử từ **`decide`** — kết quả phải hiện huy hiệu **CEFR A2**, nghĩa tiếng Việt và khối gia đình từ (`decision`, `decisive`). Thấy đủ là bộ từ điển đã nạp đúng.
- **Bài demo mẫu:** thuộc tài khoản demo — đăng nhập bằng tài khoản demo là bài hiện ngay trong danh sách (xem mục ngay dưới đây).

### Đăng nhập và xem bài demo mẫu "Học tiếng Anh mỗi ngày"

App không còn chế độ khách (chính sách tài khoản hiện hành): mỗi người chỉ thấy bài của tài khoản mình đăng nhập, và bài mẫu thuộc về **tài khoản demo** do `seed-demo.mjs` tạo sẵn. Để xem bài mẫu (kèm phát audio):

1. Mở link demo → bấm **Đăng nhập**.
2. Nhập tài khoản demo:

   | Trường | Giá trị |
   |---|---|
   | Email | `demo@example.com` |
   | Mật khẩu | `demo1234` |
   | Tên hiển thị | Tài Khoản Demo |

3. Đăng nhập xong, bài **"Học tiếng Anh mỗi ngày"** hiện ngay trong danh sách bài — mở ra là luyện gõ + nghe audio được luôn. Link sâu tới bài (dòng hai của `demo-url.txt`) cũng dùng được: app sẽ đưa bạn qua trang đăng nhập rồi tự quay lại đúng bài.

Tài khoản demo là tài khoản thật như mọi tài khoản đăng ký khác (cùng cơ chế hồ sơ liên kết, điểm RP, Word Chain), chỉ khác là thông tin đăng nhập được in công khai ở đây để ai trình diễn cũng dùng được. Người xem cũng có thể tự **Đăng ký** tài khoản riêng ngay trên app nếu muốn — bài mẫu khi đó không hiện (bài gắn với chủ sở hữu), nhưng mọi tính năng khác dùng bình thường.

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
| Vào Luyện tập / Tạo bài / Word Chain bị đưa sang trang đăng nhập | Đúng thiết kế hiện tại — app không còn chế độ khách. Đăng nhập bằng tài khoản demo ở mục "Đăng nhập và xem bài demo mẫu" phía trên. |

## Bảo mật — đọc trước khi gửi link

- **Link tunnel là công khai:** bất kỳ ai có link đều mở được app (trang giới thiệu) trong lúc demo đang chạy; và vì thông tin **tài khoản demo in công khai ngay trong README này**, ai có cả link lẫn README đều đăng nhập được bằng tài khoản demo. Hãy coi tài khoản demo là tài khoản trình diễn dùng chung — đừng lưu dữ liệu thật vào đó, chỉ gửi link cho người cần xem, và **tắt demo khi dùng xong**.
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
| `seed-demo.mjs` | Chèn tài khoản demo + bài demo mẫu (chạy trong container backend) |
