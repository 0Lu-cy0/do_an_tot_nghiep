# HƯỚNG DẪN DEPLOY ARTICLESPRACTICE LÊN RENDER

> Bộ file đi kèm: `render.yaml` (Blueprint), `server/Dockerfile` (backend),
> `Dockerfile.frontend` + `nginx.conf.template` (frontend), file này.
> Kiến trúc sau khi deploy:
>
> - **articles-practice-db** — Render PostgreSQL 16 (gói free)
> - **articles-practice-backend** — web service Docker (Express + Socket.IO)
> - **articles-practice-frontend** — web service Docker (nginx phục vụ bản build
>   tĩnh, proxy `/api/` và `/socket.io/` về backend)
> - **Cloudflare R2** — kho lưu file audio (thay MinIO tự host; code dùng client
>   MinIO nói giao thức S3 nên chỉ cần đổi biến môi trường)
>
> Migration database tự chạy khi backend khởi động. Việc duy nhất phải làm tay
> sau deploy là **nạp dữ liệu từ điển** (mục 5).

---

## 1. Chuẩn bị trước (làm một lần)

1. **Groq API key MỚI**: vào https://console.groq.com/keys → tạo key mới.
   (Key cũ đã từng lộ trong lịch sử git — không dùng lại, nên thu hồi luôn.)
2. **Cloudflare R2** (mục 3) — tạo bucket + API token, ghi lại 3 giá trị:
   endpoint, Access Key ID, Secret Access Key.
3. Repo GitHub `do_an_tot_nghiep` đã chứa các file deploy (commit chứa
   `ArticlesPractice/render.yaml`).

## 2. Tạo Blueprint trên Render

1. Đăng nhập https://dashboard.render.com bằng tài khoản GitHub.
2. **New → Blueprint**.
3. Chọn repo `do_an_tot_nghiep` (lần đầu Render sẽ xin quyền truy cập repo —
   cấp quyền cho đúng repo này).
4. Đặt tên Blueprint tuỳ ý, chọn branch `main`.
5. Ô **Blueprint Path** điền: `ArticlesPractice/render.yaml`
   (mặc định Render tìm `render.yaml` ở gốc repo — dự án để file trong thư mục con).
6. Render đọc file và liệt kê 3 tài nguyên sẽ tạo. Màn hình tiếp theo yêu cầu
   điền các biến đánh dấu `sync: false` — điền theo bảng ở mục 4.
7. Bấm **Apply** và chờ cả hai service build + deploy (lần đầu lâu nhất vì
   phải build 2 Docker image).

> Tên service đã chốt trong `render.yaml` nên URL có thể đoán trước:
> backend `https://articles-practice-backend.onrender.com`,
> frontend `https://articles-practice-frontend.onrender.com`.
> Nếu Render báo tên bị trùng toàn cục và cấp tên khác, dùng URL THẬT hiển thị
> trên Dashboard để sửa 2 biến `FRONTEND_URL` (ở backend) và `BACKEND_ORIGIN`
> (ở frontend) rồi **Manual Deploy** lại service tương ứng.

## 3. Tạo Cloudflare R2 (kho lưu audio)

1. Đăng nhập https://dash.cloudflare.com → menu trái chọn **R2**
   (lần đầu cần kích hoạt R2 — gói free không cần thẻ).
2. **Create bucket**: tên `dictation-app` (phải khớp biến `MINIO_BUCKET`),
   location để mặc định → Create.
3. Quay lại trang tổng quan R2 → **Manage R2 API Tokens → Create API token**:
   - Permission: **Object Read & Write**
   - Scope: chỉ định đúng bucket `dictation-app`
   - Tạo xong ghi lại **Access Key ID** và **Secret Access Key** (secret chỉ
     hiện một lần).
4. **Endpoint**: ở trang tổng quan R2 có **Account ID**. Endpoint cần điền là:
   `<Account-ID>.r2.cloudflarestorage.com`
   (chỉ hostname, KHÔNG kèm `https://`, KHÔNG kèm tên bucket).

## 4. Các ô bí mật phải điền khi Apply Blueprint

| Biến | Thuộc service | Điền gì |
|---|---|---|
| `GROQ_API_KEY` | backend | Key MỚI ở mục 1 |
| `FRONTEND_URL` | backend | `https://articles-practice-frontend.onrender.com` |
| `RESEND_API_KEY` | backend | Tuỳ chọn — để trống cũng được (backend sẽ in link đặt lại mật khẩu ra log thay vì gửi email) |
| `MINIO_ENDPOINT` | backend | `<Account-ID>.r2.cloudflarestorage.com` (mục 3) |
| `MINIO_ACCESS_KEY` | backend | Access Key ID của R2 token |
| `MINIO_SECRET_KEY` | backend | Secret Access Key của R2 token |
| `BACKEND_ORIGIN` | frontend | `https://articles-practice-backend.onrender.com` (KHÔNG có dấu `/` ở cuối) |

`JWT_SECRET` không phải điền — Blueprint để Render tự sinh (`generateValue`).
Thông tin PostgreSQL cũng không phải điền — Blueprint tự nối từ database
(`fromDatabase`) sang đúng các biến `PG_*` mà server đọc.
`MINIO_PORT=443` và `MINIO_USE_SSL=true` đã khai sẵn trong `render.yaml`.

> Lưu ý: Render chỉ hỏi các ô `sync: false` ở lần tạo Blueprint đầu tiên.
> Sau này muốn đổi giá trị thì vào từng service → tab **Environment** sửa tay.

## 5. Nạp dữ liệu từ điển (sau khi backend đã Live)

Backend lên Live là migration đã chạy xong, nhưng bảng từ điển còn trống —
phải chạy loader một lần. Kỳ vọng nạp lần đầu: **7.606 bản ghi
`word_definitions`** và **21.941 ứng viên `word_forms`** (chạy lại lần nữa sẽ
chèn thêm 0 — loader có tính idempotent, xem `server/data/LOAD-REPORT.md`).

**Cách A — Render Shell** (chỉ có ở gói service trả phí; gói free không mở
được Shell):

1. Dashboard → service **articles-practice-backend** → tab **Shell**.
2. Chạy: `python3 scripts/load-dictionary.py`
   (image backend đã chứa sẵn python3 + psycopg + thư mục `data/` + `scripts/`;
   loader tự đọc các biến `PG_*` của service.)

**Cách B — chạy loader từ máy của bạn** (dùng được với gói free):

1. Dashboard → **articles-practice-db** → mục **Connections** → copy
   **External Database URL**.
2. Trên máy bạn, trong thư mục `ArticlesPractice/server`:
   ```
   pip install "psycopg[binary]"
   python scripts/load-dictionary.py --database-url "<External Database URL đã copy>"
   ```

Kiểm chứng nhanh sau nạp: mở app (mục 6) và tra từ `decide` — phải thấy huy
hiệu **CEFR A2** và khối gia đình từ (decide / decision / decisive).

## 6. Smoke test sau deploy

1. Mở `https://articles-practice-backend.onrender.com/health` → phải trả JSON
   trạng thái OK. (Lần đầu sau thời gian ngủ, chờ khoảng 1 phút.)
2. Mở `https://articles-practice-frontend.onrender.com/health` → cũng OK
   (đây là đường qua nginx của frontend tới backend — thông cả cụm).
3. Mở trang frontend → đăng ký/đăng nhập một tài khoản thử.
4. Vào màn hình Nối Từ (Word Chain) → tra từ **decide**: có nghĩa Việt, huy
   hiệu A2, khối gia đình từ. Tra **decided**: phải phân giải về `decide`.
5. Tạo một bài luyện tập ngắn (dán text hoặc URL video) — bước này kiểm chứng
   luôn Groq (Whisper/dịch) và R2 (lưu/phát audio).

## 7. Lưu ý gói free — ĐỌC TRƯỚC BUỔI BẢO VỆ

- **Web service free ngủ sau ~15 phút không có truy cập**; lần mở đầu tiên
  sau khi ngủ mất khoảng 1 phút để thức. Trước buổi bảo vệ hãy mở sẵn app
  và bấm qua vài trang để "đánh thức" cả frontend lẫn backend.
- **PostgreSQL free chỉ sống 30 ngày** kể từ ngày tạo, hết hạn Render sẽ xoá
  dữ liệu (có thời gian ân hạn ngắn để nâng cấp). Nếu ngày bảo vệ nằm ngoài
  30 ngày kể từ hôm deploy, nâng database lên gói trả phí rẻ nhất
  (Dashboard → articles-practice-db → Settings → Instance Type) hoặc tạo lại
  Blueprint gần ngày bảo vệ.
- Gói free có giới hạn 750 giờ instance/tháng cho toàn workspace — đủ cho
  2 web service chạy liên tục trong tháng, nhưng đừng tạo thêm service thừa.
- Cân nhắc nâng **backend lên Starter** trước buổi bảo vệ: hết ngủ + mở được
  Render Shell (nạp từ điển bằng Cách A ở mục 5).

## 8. Xem log & xử lý sự cố nhanh

- Xem log: Dashboard → chọn service → tab **Logs** (backend có log migration
  `[DB] Migrations applied` ở mỗi lần khởi động).
- Backend crash ngay khi start với lỗi `[MinIO] ... bắt buộc trong production`
  → thiếu `MINIO_ACCESS_KEY`/`MINIO_SECRET_KEY` ở tab Environment của backend.
- Frontend mở được nhưng mọi API lỗi 502 → sai `BACKEND_ORIGIN` ở frontend
  (thừa dấu `/` cuối hoặc sai tên miền) — sửa biến rồi Manual Deploy frontend.
- Đăng nhập được nhưng trình duyệt báo lỗi CORS, hoặc link đặt lại mật khẩu
  trỏ sai địa chỉ → sai `FRONTEND_URL` ở backend — sửa rồi Manual Deploy backend.
- Tra từ không thấy huy hiệu CEFR/nghĩa Việt → chưa nạp từ điển (mục 5).
- Deploy lại sau khi sửa code: push lên `main` là Render tự deploy lại cả hai
  service (auto-deploy theo commit); service nào không đổi có thể Deploy tay
  bằng nút **Manual Deploy** cho nhanh.
