# Articles Practice — Luyện gõ bài viết tiếng Anh

**Articles Practice** là dự án đồ án tốt nghiệp xây dựng một ứng dụng web hỗ trợ luyện nghe — luyện gõ tiếng Anh từ bài viết được tạo tự động từ video/audio. Người dùng tải lên một file video/audio hoặc dán liên kết video, hệ thống tự động tách âm thanh, chuyển giọng nói thành văn bản (speech-to-text), chia câu, dịch sang tiếng Việt và tạo thành một bài luyện gõ tương tác kèm phát lại âm thanh theo từng đoạn.

Ngoài tính năng luyện gõ chính, dự án còn có tính năng tra từ điển khi luyện tập, thống kê kết quả, quản lý tài khoản người dùng và trò chơi nối từ tiếng Anh **Word Chain** chơi thời gian thực nhiều người (multiplayer).

> **Phạm vi tài liệu này:** README này chỉ mô tả dự án con `ArticlesPractice/` nằm trong repo đồ án. Đây là tài liệu dành cho người dùng cuối, giảng viên chấm đồ án và lập trình viên muốn cài đặt, chạy thử hoặc phát triển tiếp dự án.

---

## Mục lục

- [1. Tính năng chính](#1-tính-năng-chính)
- [2. Kiến trúc hệ thống](#2-kiến-trúc-hệ-thống)
- [3. Công nghệ sử dụng](#3-công-nghệ-sử-dụng)
- [4. Yêu cầu hệ thống](#4-yêu-cầu-hệ-thống)
- [5. Cài đặt](#5-cài-đặt)
- [6. Biến môi trường](#6-biến-môi-trường)
- [7. Chạy dự án](#7-chạy-dự-án)
- [8. Hướng dẫn sử dụng nhanh](#8-hướng-dẫn-sử-dụng-nhanh)
- [9. Cấu trúc thư mục](#9-cấu-trúc-thư-mục)
- [10. API chính](#10-api-chính)
- [11. Kiểm thử (test)](#11-kiểm-thử-test)
- [12. Lưu ý và giới hạn đã biết](#12-lưu-ý-và-giới-hạn-đã-biết)
- [13. Tác giả và ghi chú đồ án](#13-tác-giả-và-ghi-chú-đồ-án)

---

## 1. Tính năng chính

### 1.1. Tạo bài luyện từ video / audio

- Tải lên file video/audio trực tiếp. Các định dạng được backend chấp nhận: `video/mp4`, `video/webm`, `video/quicktime` (MOV), `audio/mpeg` (MP3), `audio/wav`, `audio/ogg`, `audio/mp4`, `audio/x-m4a`, `audio/aac`. Dung lượng tối đa **500 MB/file** (giới hạn cấu hình trong `multer` ở `server/src/routes/practice.route.ts`).
- Tạo bài từ **liên kết (URL) video**: hệ thống dùng `yt-dlp` để lấy thông tin và tải nội dung từ URL công khai được hỗ trợ.
- Quá trình xử lý chạy **bất đồng bộ (background job)**: API trả về `202 Accepted` kèm `jobId`, giao diện kiểm tra trạng thái job (`processing` / `completed` / `failed`) cho đến khi bài luyện sẵn sàng — người dùng không phải chờ pipeline xử lý xong trong một request.
- Quản lý danh sách bài đã tạo: xem danh sách (kèm số đoạn, thời lượng), mở bài để luyện, xoá bài của mình (backend kiểm tra quyền sở hữu, chống truy cập trái phép — IDOR).

### 1.2. Pipeline xử lý âm thanh bằng AI

Khi một bài được tạo, pipeline ở `server/src/pipeline/` chạy tuần tự các bước:

1. **Tách audio** khỏi video bằng FFmpeg, chuẩn hoá về WAV 16 kHz mono.
2. **Nén** WAV sang MP3 để tránh vượt giới hạn dung lượng của API nhận dạng giọng nói.
3. **Tải audio đầy đủ lên MinIO** (lưu trữ đối tượng tương thích S3).
4. **Chuyển giọng nói thành văn bản** bằng Groq Whisper (model `whisper-large-v3`, định dạng `verbose_json`, có mốc thời gian theo từng từ; file lớn được tự chia đoạn khoảng 10 phút).
5. **Chia câu** từ văn bản thô bằng mô hình ngôn ngữ Llama 3.3 trên Groq.
6. **Gắn mốc thời gian** cho từng câu dựa trên timestamp của từng từ.
7. **Dịch** từng câu từ tiếng Anh sang tiếng Việt theo batch bằng Groq `llama-3.3-70b-versatile`.
8. **Lưu kết quả vào PostgreSQL**: bài luyện, các đoạn (segment) kèm bản dịch và đoạn audio tương ứng; đồng thời tách từ vựng của từng đoạn để phục vụ tra từ.

### 1.3. Luyện gõ bài viết

- Giao diện luyện gõ hiển thị bài viết theo từng câu/đoạn, người dùng gõ lại nội dung tiếng Anh và nhận **phản hồi theo thời gian thực** (ký tự/từ đúng — sai).
- Trình phát audio tích hợp: nghe lại toàn bài hoặc từng đoạn, hỗ trợ tua (seek) nhờ HTTP Range Request qua API proxy audio của backend.
- **Lưu và tiếp tục tiến độ:** tiến độ đang luyện dở được lưu ở trình duyệt (`localStorage`); khi mở lại bài chưa học xong, hệ thống hỏi người dùng có muốn học tiếp hay không.
- **Tra từ điển ngay khi luyện:** nhấn/hover vào một từ để xem định nghĩa, phiên âm và nghe phát âm (dữ liệu tra cứu được cache ở backend trong bảng `word_definitions`).
- Tuỳ chỉnh khi luyện (trang cài đặt / panel cài đặt): các tuỳ chọn liên quan đến trải nghiệm gõ, âm thanh gõ phím, hiển thị bản dịch,… theo cấu hình của người dùng.

### 1.4. Thống kê

- Trang **Thống kê** (`/stats`) tổng hợp kết quả luyện tập của người dùng (số bài đã luyện, tốc độ gõ, độ chính xác,… tuỳ theo dữ liệu bài luyện đã hoàn thành).

### 1.5. Tài khoản người dùng và chế độ khách

- Đăng ký / đăng nhập bằng email và mật khẩu. Mật khẩu được băm bằng **Argon2id**, phiên đăng nhập dùng **JWT** lưu trong cookie (thời hạn 7 ngày).
- Quên mật khẩu / đặt lại mật khẩu qua email (gửi bằng dịch vụ Resend), đổi mật khẩu khi đã đăng nhập.
- **Chế độ khách (Guest):** người dùng chưa đăng nhập vẫn dùng được các tính năng cơ bản; hệ thống tự tạo một định danh khách (`Guest_xxxx`) lưu ở trình duyệt và đăng ký hồ sơ khách với backend.

### 1.6. Trò chơi Word Chain (nối từ) thời gian thực

- Trò chơi nối từ tiếng Anh nhiều người chơi qua **Socket.IO**: người chơi nối từ bắt đầu bằng chữ cái cuối của từ trước, trong thời gian giới hạn của lượt.
- Các chế độ/màn hình: đăng nhập khách, sảnh chờ (lobby), hàng đợi ghép trận (queue), phòng tự tạo (custom room), màn hình chơi, kết quả trận, màn hình đọc từ, hồ sơ cá nhân.
- Có người chơi máy (bot), ghép trận tự động, gợi ý từ (hint), trò chuyện (chat) trong kênh toàn cục và trong phòng (có kiểm duyệt nội dung chat ở phía server).
- **Xếp hạng:** điểm RP, hạng (tier), cấp độ, số trận thắng, chuỗi nối từ dài nhất, tổng số từ đã nối; bảng xếp hạng (leaderboard) toàn hệ thống.
- Kết thúc trận, module game chạy trong cùng server chính lưu trực tiếp lịch sử trận và cập nhật điểm xếp hạng vào PostgreSQL — không còn tiến trình game riêng hay API nội bộ giữa hai server.

---

## 2. Kiến trúc hệ thống

Hệ thống gồm 2 tiến trình — frontend và **server chính** (backend API và game Word Chain chạy chung một tiến trình, một cổng) — cộng 2 dịch vụ hạ tầng (cơ sở dữ liệu và lưu trữ file):

```text
┌─────────────────────────────────────────────────────────────┐
│  Trình duyệt — Frontend (React + Vite)        Cổng 5173     │
│  src/ : trang luyện gõ, tạo bài, thống kê, Word Chain, auth │
└──────────────┬───────────────────────────┬──────────────────┘
               │ /api  (Vite proxy)        │ /socket.io (Vite proxy, WebSocket)
               ▼                           ▼
┌─────────────────────────────────────────────────────────────┐
│ Server chính (Express + Socket.IO, TypeScript)  Cổng 3001   │
│ server/src/                                                 │
│ - /api/auth                                                 │
│ - /api/practice  (+ pipeline)                               │
│ - /api/wordchain                                            │
│ - /api/audio/* (proxy MinIO)                                │
│ - Socket.IO Word Chain (server/src/game/): ghép trận,       │
│   phòng, bot, luật chơi, chat, gợi ý, đếm giờ lượt;         │
│   kết quả trận được lưu trực tiếp trong cùng tiến trình     │
└──────┬───────────────┬──────────────────────────────────────┘
       │               │
       ▼               ▼
┌──────────────────┐   ┌──────────────────┐   ┌────────────────────────┐
│ PostgreSQL       │   │ MinIO (S3)       │   │ Dịch vụ ngoài          │
│ Cổng 5432        │   │ Cổng 9000 / 9001 │   │ - Groq: Whisper (STT)  │
│ articles_practice│   │ Bucket:          │   │   + Llama 3.3 (chia    │
│ - jobs, articles │   │ dictation-app    │   │   câu, dịch EN -> VI)  │
│ - segments, ...  │   │ (audio bài luyện)│   │ - Resend: gửi email    │
│ - accounts, ...  │   │                  │   │ - yt-dlp + FFmpeg      │
│ - wordchain, từ  │   │                  │   │   (tải / tách audio)   │
│   điển, xếp hạng │   │                  │   │                        │
└──────────────────┘   └──────────────────┘   └────────────────────────┘
```

**Luồng xử lý chính khi tạo bài:** Frontend gửi file/URL lên `POST /api/practice/upload` (hoặc `/upload-url`) → Backend tạo job trong PostgreSQL và chạy pipeline bất đồng bộ → Pipeline tách audio (FFmpeg), tải audio lên MinIO, gọi Groq Whisper để nhận dạng giọng nói, gọi Llama 3.3 để chia câu và dịch → Kết quả lưu vào PostgreSQL → Frontend hỏi trạng thái qua `GET /api/practice/job/:jobId`, khi `completed` thì mở bài luyện.

**Luồng phát audio:** Trình duyệt không truy cập trực tiếp MinIO mà gọi `GET /api/audio/*` ở backend; backend stream file từ MinIO về, chuyển tiếp header `Range` và trả `200`/`206` kèm `Cache-Control`, giúp nghe/tua audio ổn định và tránh lỗi CORS/403.

---

## 3. Công nghệ sử dụng

| Thành phần | Công nghệ |
|---|---|
| Frontend | React 18.3, TypeScript 5.6, Vite 5, React Router 7, Zustand 5, Tailwind CSS 3 + PostCSS/Autoprefixer, socket.io-client 4 |
| Backend API | Node.js + Express 4, TypeScript 5.7, `pg` (PostgreSQL, SQL thuần — không ORM), JWT (`jsonwebtoken`), Argon2 (`argon2`), `multer` (tải file), `express-rate-limit`, `cookie-parser`, Resend (gửi email) |
| Game Word Chain | Socket.IO 4 tích hợp trong server chính (`server/src/game/`), gắn vào cùng HTTP server với Express và dùng chung cổng 3001; xác thực socket bằng JWT dùng chung với backend |
| Cơ sở dữ liệu | PostgreSQL (database mặc định `articles_practice`, migration SQL chạy tự động khi backend khởi động) |
| Lưu trữ file | MinIO (tương thích S3), bucket mặc định `dictation-app` |
| AI / xử lý media | Groq API — Whisper `whisper-large-v3` (nhận dạng giọng nói), Llama 3.3 `llama-3.3-70b-versatile` (chia câu, dịch EN→VI); FFmpeg / `fluent-ffmpeg` (tách, nén audio); `yt-dlp` (tải video từ URL) |
| Kiểm thử | Vitest (frontend; có test đơn vị, ví dụ `src/__tests__/unit/textParser.test.ts` và các test phía server trong `server/src/__tests__/`) |
| Quản lý gói | Frontend có `pnpm-lock.yaml` (khuyến nghị dùng pnpm); backend (đã gồm game Word Chain) cài bằng npm |

> Một số gói ở frontend như `groq-sdk`, `minio`, `fluent-ffmpeg`, `ytdl-core`, `@google/generative-ai` vẫn còn khai báo trong `ArticlesPractice/package.json` dù logic tương ứng chủ yếu nằm ở phía backend. Xem thêm mục [12. Lưu ý và giới hạn đã biết](#12-lưu-ý-và-giới-hạn-đã-biết).

---

## 4. Yêu cầu hệ thống

| Yêu cầu | Ghi chú |
|---|---|
| Node.js | Bản LTS mới (khuyến nghị Node 20 trở lên) — chạy frontend và backend |
| npm hoặc pnpm | Cài dependencies. Frontend có sẵn `pnpm-lock.yaml` nên pnpm cho kết quả cài đặt khớp lockfile nhất |
| PostgreSQL | Đang chạy ở `localhost:5432` (hoặc chỉnh trong `.env`), đã tạo database `articles_practice` |
| MinIO | Đang chạy ở `localhost:9000`, console quản trị ở `localhost:9001`. Có thể chạy bằng Docker (xem mục 5.2) |
| FFmpeg | Bắt buộc cho pipeline tách/nén audio. Backend tự kiểm tra khi khởi động và chỉ cảnh báo nếu thiếu |
| yt-dlp | Cần cho tính năng tạo bài từ URL (`pip install yt-dlp` hoặc `winget install yt-dlp`). Nếu thiếu, tính năng URL không hoạt động nhưng server vẫn chạy |
| Groq API Key | Lấy miễn phí/có hạn mức tại <https://console.groq.com/keys> — bắt buộc để transcribe và dịch |
| (Tuỳ chọn) Resend API Key | Chỉ cần khi muốn gửi email đặt lại mật khẩu thật. Không có key này, backend chạy chế độ dev và in link đặt lại mật khẩu ra console của server |

Hệ điều hành: dự án chạy được trên Windows / macOS / Linux miễn là cài đủ các công cụ trên.

---

## 5. Cài đặt

### 5.1. Tải mã nguồn

```bash
git clone https://github.com/0Lu-cy0/do_an_tot_nghiep.git
cd do_an_tot_nghiep/ArticlesPractice
```

Toàn bộ các lệnh dưới đây đều thực hiện bên trong thư mục `ArticlesPractice/` (trừ khi có ghi rõ thư mục con).

### 5.2. Chuẩn bị PostgreSQL và MinIO

Tạo database cho dự án (bằng `psql` hoặc công cụ quản trị PostgreSQL như pgAdmin):

```sql
CREATE DATABASE articles_practice;
```

Bảng dữ liệu **không cần tạo thủ công** — backend tự chạy migration SQL khi khởi động (`server/src/db/migrate.ts`, gồm `schema.sql` và các file `002_...sql` đến `012_...sql` trong `server/src/db/`).

Chạy MinIO bằng Docker (lệnh mẫu cho môi trường local, thông tin đăng nhập mặc định chỉ dùng cho dev):

```bash
docker run -p 9000:9000 -p 9001:9001 \
  -e MINIO_ROOT_USER=minioadmin \
  -e MINIO_ROOT_PASSWORD=<mat_khau_minio_cua_ban> \
  quay.io/minio/minio server /data --console-address ":9001"
```

Bucket `dictation-app` cũng **không cần tạo thủ công** — backend tự tạo bucket và thiết lập chính sách đọc khi khởi động nếu MinIO truy cập được.

### 5.3. Cấu hình biến môi trường cho backend

```bash
cd server
cp .env.example .env
```

Sau đó mở file `server/.env` và điền giá trị thật của bạn (xem bảng ở [mục 6](#6-biến-môi-trường)). **Tuyệt đối không commit file `.env` chứa key thật lên Git.**

### 5.4. Cài dependencies

Frontend (tại thư mục `ArticlesPractice/`):

```bash
pnpm install
# hoặc: npm install
```

Backend (tại thư mục `ArticlesPractice/server/`, đã gồm cả game Word Chain):

```bash
npm install
```

---

## 6. Biến môi trường

Các biến dưới đây lấy từ `server/.env.example` — đây là nguồn cấu hình chính thức của backend. Giá trị trong bảng là **giá trị mẫu/placeholder cho môi trường local**, không phải khoá thật.

| Biến | Giá trị mẫu | Ý nghĩa |
|---|---|---|
| `GROQ_API_KEY` | `<groq_api_key_cua_ban>` | Khoá Groq API, dùng cho Whisper (transcribe) và Llama 3.3 (chia câu, dịch) |
| `MINIO_ENDPOINT` | `localhost` | Địa chỉ máy chủ MinIO |
| `MINIO_PORT` | `9000` | Cổng API của MinIO |
| `MINIO_ACCESS_KEY` | `<access_key_minio>` | Access key MinIO (local dev thường là tài khoản root MinIO) |
| `MINIO_SECRET_KEY` | `<secret_key_minio>` | Secret key MinIO tương ứng |
| `MINIO_USE_SSL` | `false` | Có dùng HTTPS tới MinIO hay không |
| `MINIO_BUCKET` | `dictation-app` | Tên bucket chứa file audio |
| `PORT` | `3001` | Cổng của backend API |
| `PG_HOST` | `localhost` | Địa chỉ PostgreSQL |
| `PG_PORT` | `5432` | Cổng PostgreSQL |
| `PG_DATABASE` | `articles_practice` | Tên database |
| `PG_USER` | `postgres` | Người dùng PostgreSQL |
| `PG_PASSWORD` | `<mat_khau_postgres_cua_ban>` | Mật khẩu PostgreSQL |

Một số biến **tuỳ chọn** khác được code backend đọc nếu có:

| Biến | Mặc định trong code | Nơi dùng |
|---|---|---|
| `FRONTEND_URL` | `http://localhost:5173` | Backend: cấu hình CORS (cho phép frontend gọi API kèm cookie) |
| `VITE_API_URL` | _(không bắt buộc)_ | Frontend: khai báo kiểu trong `src/env.d.ts`; khi chạy dev, frontend gọi API qua Vite proxy nên thường không cần đặt biến này |

Frontend khi chạy dev **không gọi thẳng** cổng 3001: `vite.config.ts` đã cấu hình proxy `/api` → `http://localhost:3001` và `/socket.io` → `http://localhost:3001` (kèm WebSocket) — Socket.IO của Word Chain chạy cùng server chính với API nên không còn cổng game riêng.

---

## 7. Chạy dự án

Mở **2 cửa sổ terminal** riêng và chạy theo thứ tự: (0) PostgreSQL + MinIO trước, rồi (1) Backend (đã gồm sẵn game Word Chain), (2) Frontend.

### 7.1. Backend — cổng 3001

```bash
cd ArticlesPractice/server
npm run dev
```

- Địa chỉ: <http://localhost:3001>
- Socket.IO của Word Chain gắn cùng HTTP server này (mã nguồn ở `server/src/game/`, nạp sẵn danh sách từ vựng từ `server/src/game/data/` khi khởi động) và dùng chung cổng 3001 — không cần chạy tiến trình game riêng.
- Kiểm tra sống: <http://localhost:3001/health> → trả về `{ "status": "ok", ... }`
- Khi khởi động, backend kiểm tra `yt-dlp` và `ffmpeg`, chạy migration database và khởi tạo bucket MinIO. Nếu migration/MinIO lỗi, server vẫn khởi động nhưng sẽ in cảnh báo (các tính năng phụ thuộc phần lỗi đó sẽ không hoạt động cho tới khi khắc phục).
- Build bản production: `npm run build` (biên dịch TypeScript ra `dist/`), chạy: `npm start`.

### 7.2. Frontend — cổng 5173

```bash
cd ArticlesPractice
pnpm dev
# hoặc: npm run dev
```

- Địa chỉ: <http://localhost:5173>
- Build bản production: `npm run build` (chạy `tsc -b && vite build`), xem thử bản build: `npm run preview`.

---

## 8. Hướng dẫn sử dụng nhanh

1. Mở <http://localhost:5173>. Bạn có thể dùng ngay ở **chế độ khách**, hoặc vào **Đăng ký / Đăng nhập** để dữ liệu gắn với tài khoản của mình.
2. Vào trang **Tạo bài** (`/create`): tải lên file video/audio, hoặc dán URL video, đặt tiêu đề (tối thiểu 3 ký tự) và gửi.
3. Chờ pipeline xử lý xong (trạng thái job chuyển sang hoàn thành) — bài mới sẽ xuất hiện ở **trang danh sách bài** (`/`).
4. Mở bài để **luyện gõ**: nghe audio, gõ lại nội dung theo từng đoạn, tra từ khi cần, luyện dở có thể quay lại học tiếp.
5. Xem kết quả ở trang **Thống kê** (`/stats`), chỉnh tuỳ chọn ở **Cài đặt** (`/settings`).
6. Muốn giải trí và luyện từ vựng: vào **Word Chain** (`/word-chain`), chọn vào hàng đợi ghép trận hoặc tạo phòng chơi cùng bạn bè.

---

## 9. Cấu trúc thư mục

```text
ArticlesPractice/
├── index.html                  # Trang HTML gốc, tiêu đề "Articles Practice — Luyện gõ bài viết tiếng Anh" (lang="vi")
├── package.json                # Frontend: React 18 + Vite + TypeScript, script dev/build/preview/test
├── vite.config.ts              # Vite + plugin React, proxy /api và /socket.io -> 3001 (cùng server chính)
├── tailwind.config.js          # Cấu hình Tailwind CSS (nếu có ở root dự án)
├── tsconfig*.json              # Cấu hình TypeScript cho frontend
├── public/                     # Tài nguyên tĩnh (favicon.svg, icons.svg,...)
├── src/                        # Mã nguồn frontend
│   ├── main.tsx                # Điểm vào: gắn <App/> trong BrowserRouter
│   ├── App.tsx                 # Khai báo route, Sidebar, khởi tạo Guest ID, kiểm tra phiên đăng nhập
│   ├── index.css               # CSS toàn cục / Tailwind
│   ├── pages/                  # Các trang chính
│   │   ├── ListPage.tsx        # Danh sách bài luyện (/)
│   │   ├── CreatePage.tsx      # Tạo bài từ file / URL (/create)
│   │   ├── PracticePage.tsx    # Luyện gõ (/practice/:articleId)
│   │   ├── StatsPage.tsx       # Thống kê (/stats)
│   │   ├── SettingsPage.tsx    # Cài đặt (/settings)
│   │   ├── WordChainPage.tsx   # Trò chơi Word Chain (/word-chain)
│   │   └── auth/               # LoginPage, RegisterPage, ForgotPasswordPage, ResetPasswordPage
│   ├── components/             # AppHeader, Sidebar, AudioPlayer, TypingArea, TypingWord,
│   │                           # WordLookup, StatsPanel, SettingsPanel, ChangePasswordModal,
│   │   ├── dictionary/         # HoverableText, WordPopup (tra từ)
│   │   └── wordchain/          # Các màn hình/thành phần của Word Chain (lobby, phòng, chat,...)
│   ├── hooks/                  # useAudio, useTypingEngine, useProgress, useSettings,
│   │                           # useKeyboardSound, useSidebarContext
│   ├── stores/                 # Zustand: useAuthStore (tài khoản), wordChainStore (trò chơi)
│   ├── types/                  # Kiểu dữ liệu TypeScript dùng chung
│   ├── utils/                  # Tiện ích, ví dụ textParser.ts (xử lý văn bản luyện gõ)
│   └── __tests__/              # Test đơn vị của frontend (Vitest)
└── server/                     # Backend API (Express + TypeScript) — đã gồm game Word Chain ở src/game/
│   ├── package.json            # Script dev (nodemon + ts-node), build (tsc), start (node dist/)
│   ├── .env.example            # Mẫu biến môi trường — sao chép thành .env khi cài đặt
│   ├── tsconfig.json
│   └── src/
│       ├── index.ts            # Điểm vào: middleware, route, proxy audio, health check, gắn Socket.IO Word Chain, khởi động
│       ├── routes/             # auth.route.ts, practice.route.ts, wordchain/ (users, matches,
│       │                       # leaderboard, words, dictionary, rank-system, validation,...)
│       ├── auth/               # jwt, passwordHasher (Argon2id), cookieConfig, emailService,
│       │                       # resetToken, validators
│       ├── middleware/         # auth.ts (authenticateProfile, checkOwnership), authMiddleware.ts
│       ├── db/                 # index.ts (Pool), migrate.ts, schema.sql + migration 002..012,
│       │                       # articles.ts, jobs.ts
│       ├── pipeline/           # index.ts, runner.ts, urlRunner.ts, downloader.ts (yt-dlp),
│       │                       # audioExtractor.ts (FFmpeg), transcriber.ts (Whisper),
│       │                       # sentenceSplitter.ts, translator.ts (Llama 3.3), uploader.ts (MinIO)
│       ├── types/              # Kiểu dữ liệu của pipeline
│       ├── game/               # Word Chain thời gian thực (Socket.IO) — xem cây riêng bên dưới
│       └── __tests__/          # Test đơn vị phía server
```

Phần game Word Chain nằm trong cây backend ở trên, tại `server/src/game/`:

```text
server/src/game/                # Word Chain thời gian thực (Socket.IO gắn cùng HTTP server với Express)
├── index.ts                    # Khởi tạo Socket.IO, sự kiện phòng/hàng đợi/chat, lưu kết quả trận
├── game.ts                     # Luật chơi, xử lý nộp từ, gợi ý, mất kết nối
├── matchmaking.ts              # Ghép trận, hàng đợi, tạo trận luyện từ vựng với bot
├── room.ts                     # Quản lý phòng tự tạo và các trận đang diễn ra
├── bot.ts                      # Người chơi máy
├── chat.ts                     # Lọc tin nhắn chat, kiểm tra tên hiển thị
├── words.ts                    # Nạp và tra cứu danh sách từ vựng
├── auth.ts                     # Xác thực JWT cho kết nối socket (dùng chung secret với backend)
└── data/                       # Dữ liệu từ vựng cho trò chơi (words.txt, words-common.txt,...)
```

Các tuyến (route) giao diện được khai báo trong `src/App.tsx`:

| Đường dẫn | Trang |
|---|---|
| `/` | Danh sách bài luyện |
| `/create` | Tạo bài mới |
| `/practice/:articleId` | Luyện gõ một bài |
| `/stats` | Thống kê |
| `/settings` | Cài đặt |
| `/word-chain` | Trò chơi Word Chain |
| `/login`, `/register`, `/forgot-password`, `/reset-password` | Đăng nhập, đăng ký, quên mật khẩu, đặt lại mật khẩu |
| `*` (đường dẫn lạ) | Tự động chuyển về `/` |

---

## 10. API chính

Tất cả API của backend đều nằm dưới tiền tố `/api`, chạy ở cổng 3001. Các endpoint cần danh tính người dùng nhận diện qua JWT cookie, header `Authorization: Bearer`, hoặc header `X-Guest-Id` (hồ sơ khách) — tuỳ endpoint.

### 10.1. Xác thực — `/api/auth`

| Phương thức & đường dẫn | Mô tả |
|---|---|
| `POST /api/auth/register` | Đăng ký tài khoản (tạo đồng thời tài khoản + hồ sơ), đặt cookie JWT, trả `201`. Email đã tồn tại → `409 EMAIL_ALREADY_EXISTS` |
| `POST /api/auth/login` | Đăng nhập, đặt cookie JWT. Sai thông tin → `401 INVALID_CREDENTIALS` |
| `GET /api/auth/me` | Lấy thông tin tài khoản hiện tại từ JWT (cần đăng nhập) |
| `POST /api/auth/logout` | Đăng xuất, xoá cookie |
| `POST /api/auth/forgot-password` | Tạo mã đặt lại mật khẩu và gửi email (giới hạn 3 lần/giờ) |
| `POST /api/auth/reset-password` | Đặt lại mật khẩu bằng mã được gửi qua email |
| `POST /api/auth/change-password` | Đổi mật khẩu (cần đăng nhập) |

Nhóm `/api/auth` có giới hạn tần suất (rate limit) chặt hơn các nhóm khác, ví dụ khoảng 5 yêu cầu/phút cho các endpoint nhạy cảm.

### 10.2. Bài luyện — `/api/practice`

| Phương thức & đường dẫn | Mô tả |
|---|---|
| `GET /api/practice` | Lấy danh sách bài luyện |
| `POST /api/practice/upload` | Tải lên file video/audio (multipart, trường `file`, kèm `title` tối thiểu 3 ký tự, tối đa 500 MB). Trả `202 { jobId }`, pipeline chạy nền |
| `POST /api/practice/upload-url` | Tạo bài từ URL video (body JSON `{ url, title }`). Trả `202 { jobId }` |
| `GET /api/practice/url-info?url=<url>` | Lấy thông tin (metadata) của một URL video trước khi tạo bài |
| `GET /api/practice/job/:jobId` | Kiểm tra trạng thái job: `{ status: "processing" }`, `{ status: "completed", articleId }` hoặc `{ status: "failed", message }` |
| `GET /api/practice/:articleId` | Lấy dữ liệu một bài luyện (các đoạn, bản dịch, audio) để luyện gõ |
| `DELETE /api/practice/:articleId` | Xoá bài luyện — chỉ chủ sở hữu mới xoá được, sai quyền trả `403` |
| `GET /api/audio/*` | Proxy phát audio từ MinIO qua backend, hỗ trợ Range Request (`200`/`206`), cache 24 giờ |

### 10.3. Word Chain — `/api/wordchain`

| Phương thức & đường dẫn | Mô tả |
|---|---|
| `POST /api/wordchain/users` | Tạo/đăng ký hồ sơ khách cho Word Chain |
| `GET /api/wordchain/leaderboard` | Bảng xếp hạng (top 20 theo RP), kèm hạng cá nhân khi truyền `?userId=` |
| `GET /api/wordchain/matches/history` | Lịch sử trận của người dùng |
| `POST /api/wordchain/matches/save` | Đã loại bỏ khi gộp server — module game (`server/src/game/`) lưu kết quả trận trực tiếp trong cùng tiến trình, không còn API nội bộ giữa hai server |
| `GET /api/wordchain/words/lookup?word=<tu>` | Tra từ điển (ưu tiên dữ liệu đã cache trong DB) |

### 10.4. Khác

| Phương thức & đường dẫn | Mô tả |
|---|---|
| `GET /health` | Kiểm tra backend còn sống: `{ status: "ok", timestamp }` |
| Socket.IO (cùng cổng 3001 với backend, đường dẫn `/socket.io`) | Kênh thời gian thực của Word Chain: đăng ký người dùng, vào/rời hàng đợi, tạo/vào/bắt đầu phòng, nộp từ, chat; server phát các sự kiện như `turn:start`, `word:accepted`, `life:lost`, `player:eliminated`, `hint:reveal`, `match:start`, `match:end`, `room:created`, `room:state` |

---

## 11. Kiểm thử (test)

**Frontend** (tại thư mục `ArticlesPractice/`):

```bash
npm run test
# tương đương: vitest run
```

- Test nằm trong `src/__tests__/` (ví dụ test đơn vị cho `utils/textParser.ts`).
- Kiểm tra biên dịch + đóng gói: `npm run build`.

**Backend** (tại thư mục `ArticlesPractice/server/`):

- Mã nguồn có thư mục test `server/src/__tests__/` (test cho middleware xác thực, tiện ích auth, từ điển, luật chơi, chống IDOR, hệ thống hạng,…).
- **Lưu ý:** `server/package.json` hiện **chưa khai báo script `test`**, vì vậy chưa có lệnh test backend chuẩn hoá để ghi vào tài liệu này. Cách kiểm tra backend hiện tại: `npm run build` để kiểm tra biên dịch TypeScript và chạy thử `npm run dev` rồi gọi `GET /health`.

**Game Word Chain:** module game nằm trong cùng mã nguồn backend (`server/src/game/`), hiện chưa có test tự động riêng; kiểm tra thủ công bằng cách chạy backend và frontend rồi kết nối từ trang `/word-chain`.

---

## 12. Lưu ý và giới hạn đã biết

- **README gốc của thư mục này trước đây chỉ là mẫu mặc định của Vite** (React + TypeScript + Vite template) — tài liệu này thay thế nội dung đó.
- Thiếu `yt-dlp` hoặc `ffmpeg` trên máy chạy backend: server vẫn khởi động và chỉ in cảnh báo, nhưng tính năng tạo bài từ URL (thiếu yt-dlp) hoặc toàn bộ pipeline audio (thiếu FFmpeg) sẽ không hoạt động.
- Lỗi migration PostgreSQL hoặc lỗi khởi tạo bucket MinIO lúc khởi động cũng chỉ được ghi log cảnh báo — hãy kiểm tra log backend nếu tính năng lưu bài/audio không chạy.
- Tính năng tạo bài phụ thuộc **Groq API** (Whisper + Llama): hết hạn mức (quota) hoặc key không hợp lệ sẽ khiến job chuyển sang trạng thái `failed`.
- File tải lên tối đa **500 MB**; bài xử lý càng dài, thời gian pipeline càng lâu vì Whisper phải chia đoạn và dịch theo batch.
- Frontend (`ArticlesPractice/package.json`) còn khai báo một số gói vốn thuộc về phía server/AI (`groq-sdk`, `minio`, `fluent-ffmpeg`, `@ffmpeg-installer/ffmpeg`, `ytdl-core`, `@google/generative-ai`, `dotenv`, `uuid`) — khi phát triển tiếp nên rà soát và dọn các dependencies không còn dùng ở frontend để giảm dung lượng cài đặt.
- Ở chế độ chưa cấu hình Resend, link đặt lại mật khẩu được in ra console của backend — chỉ phù hợp cho môi trường dev, không dùng cho triển khai thật.

---

## 13. Tác giả và ghi chú đồ án

| Thông tin | Nội dung |
|---|---|
| Tên đồ án | Articles Practice — Ứng dụng luyện gõ bài viết tiếng Anh từ video/audio |
| Loại dự án | Đồ án tốt nghiệp |
| Sinh viên thực hiện | _[CẦN BỔ SUNG: họ tên sinh viên]_ |
| Mã số sinh viên | _[CẦN BỔ SUNG]_ |
| Trường / Khoa | _[CẦN BỔ SUNG: tên trường, khoa/ngành]_ |
| Lớp / Khoá | _[CẦN BỔ SUNG]_ |
| Giảng viên hướng dẫn | _[CẦN BỔ SUNG: họ tên giảng viên hướng dẫn]_ |
| Năm thực hiện | _[CẦN BỔ SUNG]_ |
| Repo GitHub | <https://github.com/0Lu-cy0/do_an_tot_nghiep> (thư mục `ArticlesPractice/`) |
| Tài khoản GitHub của chủ repo | `0Lu-cy0` |

**Ghi chú:** Các thông tin hành chính về sinh viên, trường và giảng viên hướng dẫn **không có trong mã nguồn**, vì vậy tài liệu này để ở dạng placeholder để tác giả tự bổ sung trước khi nộp đồ án. Không có thông tin nào trong mục này được suy đoán hay tự điền.
