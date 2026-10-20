# Đặc tả kỹ thuật — Module "Luyện Gõ Bài Viết" (Articles Practice)
### Hệ thống gốc của Articles Practice

| | |
|---|---|
| **Phiên bản** | 1.0 |
| **Ngày** | 2026-07-04 |
| **Hệ thống** | Articles Practice (Vite + React 18 + Express + PostgreSQL + MinIO) |
| **Module cốt lõi** | Luyện gõ phím tiếng Anh qua bài viết dịch & Audio Processing Pipeline |
| **Công nghệ xử lý** | FFmpeg, yt-dlp, Groq Whisper (transcription), Llama 3.3 (sentence splitting), Groq Llama 3 (translation) |

---

## 1. Introduction

### 1.1 Purpose
Tài liệu này cung cấp tài liệu đặc tả kỹ thuật chi tiết cho Module cốt lõi **"Luyện Gõ Bài Viết" (Articles Practice)** của dự án. Module này cho phép người dùng cải thiện kỹ năng nghe và gõ phím tiếng Anh (Typing & Listening) bằng cách gõ lại các câu thoại từ các bài viết tiếng Anh được sinh tự động từ file âm thanh/video tải lên hoặc qua link chia sẻ. 

Tài liệu này mô tả chi tiết từ luồng xử lý dữ liệu ngầm (pipeline), cấu trúc cơ sở dữ liệu, các REST API, thiết kế UI/UX đến cách thức kiểm thử, vận hành và triển khai thực tế.

### 1.2 Scope
*   **Trong phạm vi (in-scope):**
    *   **Pipeline xử lý Audio/Video:**
        *   Tải video/audio từ YouTube bằng `yt-dlp`.
        *   Trích xuất âm thanh, chuyển đổi định dạng và nén bằng `ffmpeg`.
        *   Nhận dạng giọng nói tiếng Anh thành văn bản kèm mốc thời gian chi tiết từng từ (word-level timestamps) qua Groq Whisper API.
        *   Phân tách văn bản thành câu hoàn chỉnh bằng Llama 3.3.
        *   Khớp mốc thời gian của từng câu dựa trên mốc thời gian của các từ tương ứng.
        *   Dịch nghĩa các câu tiếng Anh sang tiếng Việt theo lô (batch) bằng Groq.
        *   Lưu trữ file âm thanh đầy đủ lên MinIO.
    *   **Hệ thống Luyện gõ phím (Typing Engine):**
        *   Chế độ "Follow" (nhìn chữ gõ) và "Dictation" (nghe âm thanh gõ).
        *   Kiểm tra tính chính xác của ký tự gõ theo thời gian thực.
        *   Tự động bỏ qua các ký tự không thể gõ (dấu câu, chữ số tùy cấu hình).
        *   Lưu trữ tiến trình luyện tập của từng bài viết vào `localStorage` để có thể học tiếp (resume) khi quay lại.
        *   Thống kê trực quan WPM (Từ gõ mỗi phút), độ chính xác (Accuracy), thời gian luyện tập và danh sách các từ gõ sai sau khi hoàn thành.
        *   Bộ điều khiển âm thanh nâng cao (tốc độ phát, âm lượng, chế độ liên tục hoặc chế độ theo phân đoạn).
    *   **Tra từ điển nhanh (Word Lookup):** Hover hoặc click trực tiếp vào từ tiếng Anh bất kỳ trong giao diện luyện tập để tra phiên âm, định nghĩa tiếng Anh, dịch nghĩa tiếng Việt và âm thanh phát âm.
    *   **Quản lý bài viết:** Danh sách bài viết, tìm kiếm, xóa bài viết và xóa kèm tài nguyên tương ứng trên MinIO.

*   **Ngoài phạm vi (out-of-scope, v1):**
    *   Hệ thống xác thực tài khoản đầy đủ (Đăng nhập, Đăng ký qua email/OAuth) — Toàn bộ tiến trình lưu trữ trên `localStorage`.
    *   Hỗ trợ đa ngôn ngữ giao diện (UI) — Mặc định giao diện tiếng Việt.
    *   Chế độ kiểm tra (Exam Mode) có tính thời gian nghiêm ngặt không cho phép sửa lỗi gõ.

### 1.3 Definitions

| Thuật ngữ | Ý nghĩa |
|---|---|
| **WPM (Words Per Minute)** | Số từ gõ đúng được tính trong một phút: `WPM = (Số ký tự gõ đúng / 5) / (Thời gian gõ tính bằng giây / 60)`. |
| **Accuracy** | Độ chính xác khi gõ phím, tính theo tỉ lệ phần trăm giữa số phím gõ đúng trên tổng số phím đã gõ. |
| **Segment** | Một phân đoạn âm thanh tương ứng với một câu nói hoàn chỉnh trong bài viết luyện tập. |
| **Word-level Timestamps** | Thời gian bắt đầu và kết thúc của từng từ đơn lẻ trong đoạn âm thanh được Whisper trả về. |
| **Forced Alignment** | Thuật toán khớp nối văn bản với dòng thời gian của file âm thanh để xác định mốc bắt đầu/kết thúc chính xác của từng câu. |
| **MinIO** | Hệ thống lưu trữ đối tượng (Object Storage) mã nguồn mở tương thích với S3, dùng để lưu file âm thanh `.wav` của các bài viết. |
| **Audio Proxy** | Bộ đệm streaming âm thanh từ MinIO qua backend để tránh lỗi CORS và hỗ trợ Range Request trên trình duyệt. |

---

## 2. Business Requirements

*   **BR-01 (Nâng cao kỹ năng đa giác quan):** Cung cấp giải pháp học tiếng Anh kết hợp đồng thời giữa kỹ năng Nghe (Listening) và kỹ năng Gõ phím (Typing) giúp tăng hiệu quả ghi nhớ từ vựng.
*   **BR-02 (Cá nhân hóa nguồn tài liệu):** Cho phép người học tự do tải lên bất kỳ tài liệu âm thanh/video nào họ muốn hoặc dùng liên kết YouTube để sinh ra bài luyện tập cá nhân chỉ trong vài phút.
*   **BR-03 (Tối ưu hóa tài nguyên & Chi phí):** Sử dụng các mô hình nguồn mở cấu hình chạy qua dịch vụ Groq (Whisper-large-v3, Llama-3.3) để đảm bảo tốc độ xử lý nhanh dưới 1 phút cho bài viết dài mà chi phí gọi API tối thiểu.
*   **BR-04 (Trải nghiệm mượt mà không rào cản):** Cho phép người dùng trải nghiệm luyện tập ngay lập tức không cần đăng ký tài khoản (sử dụng định danh ẩn danh và `localStorage`).

---

## 3. Functional Requirements

| ID | Yêu cầu chức năng | Độ ưu tiên | Nguồn gốc quyết định |
|---|---|---|---|
| **FR-01** | Người dùng tải lên file âm thanh/video local (MP3, WAV, MP4,...) giới hạn tối đa 500MB để tạo bài viết. | P0 | `CreatePage.tsx`, `pipeline.route.ts` |
| **FR-02** | Người dùng dán link YouTube để hệ thống tự động tải file âm thanh chất lượng tốt nhất bằng `yt-dlp` và tự động lấy metadata (tiêu đề, thời lượng, ảnh thumb). | P0 | `downloader.ts`, `urlRunner.ts` |
| **FR-03** | Trích xuất âm thanh từ file gốc sang định dạng chuẩn 16kHz mono WAV phục vụ lưu trữ, và nén sang MP3 64kbps để tối ưu dung lượng khi gửi lên Whisper API. | P0 | `audioExtractor.ts` |
| **FR-04** | Nhận dạng giọng nói tự động (ASR) bằng Groq Whisper `whisper-large-v3` thu về file text thô và danh sách từ kèm timestamp chi tiết. | P0 | `transcriber.ts` |
| **FR-05** | Tách văn bản thô thành các câu đơn độc lập bằng mô hình `llama-3.3-70b-versatile`. | P0 | `sentenceSplitter.ts` |
| **FR-06** | Khớp nối logic (Mapping) câu đã tách ngược lại danh sách từ của Whisper để gán mốc thời gian bắt đầu và kết thúc của câu. | P0 | `sentenceSplitter.ts` |
| **FR-07** | Dịch nghĩa các câu tiếng Anh sang tiếng Việt theo lô (batch) tối đa 40 câu bằng mô hình Llama 3 trên Groq để tiết kiệm số lần gọi API và token. | P0 | `translator.ts` |
| **FR-08** | Hiển thị danh sách các bài viết luyện tập hiện có trong hệ thống, cho phép xem thời lượng, số câu và ngày tạo bài viết. | P0 | `ListPage.tsx` |
| **FR-09** | Xóa bài viết luyện tập: Xóa thông tin lưu trong DB PostgreSQL đồng thời xóa thư mục chứa file âm thanh tương ứng trên hệ thống lưu trữ MinIO. | P0 | `articles.ts`, `uploader.ts` |
| **FR-10** | Chế độ luyện gõ **Follow Mode**: Hiển thị rõ ràng đoạn văn bản tiếng Anh cần gõ, ký tự hiện tại cần gõ được highlight nổi bật. | P0 | `PracticePage.tsx`, `TypingArea.tsx` |
| **FR-11** | Chế độ luyện gõ **Dictation Mode**: Ẩn văn bản tiếng Anh, người dùng nghe âm thanh của câu để tự gõ lại, hỗ trợ nút bấm hoặc phím tắt Esc để mở gợi ý xem chữ tạm thời. | P0 | `PracticePage.tsx`, `TypingArea.tsx` |
| **FR-12** | Nhấn phím **Tab** để phát lại (replay) âm thanh của phân đoạn hiện tại ngay lập tức. | P0 | `PracticePage.tsx` |
| **FR-13** | Tự động phát âm thanh của phân đoạn mới ngay khi người dùng gõ hoàn thành câu trước đó (có thể bật/tắt cài đặt này). | P1 | `useTypingEngine.ts` |
| **FR-14** | Lưu trữ tiến trình gõ dở dang (segment đang gõ, số từ gõ sai/đúng, thời gian đã học) vào `localStorage` theo key bài viết. Hiển thị modal hỏi "Học tiếp" hay "Học lại từ đầu" khi người dùng truy cập lại bài gõ đó. | P0 | `useTypingEngine.ts`, `useProgress.ts` |
| **FR-15** | Hiển thị bảng tổng kết kết quả luyện gõ gồm: số từ đúng/sai, độ chính xác (%), tốc độ WPM, tổng thời gian luyện tập và highlight danh sách các từ gõ sai để ôn tập. | P0 | `StatsPanel.tsx` |
| **FR-16** | Click/Hover vào từ vựng bất kỳ trên màn hình luyện tập để hiển thị popup giải nghĩa từ qua dịch vụ API từ điển ngoài. | P0 | `WordLookup.tsx` |

### 3.1 Acceptance Criteria (Tiêu chí nghiệm thu)

*   **AC-FR02 (Trích xuất thông tin YouTube):**
    *   *Given* liên kết video YouTube hợp lệ được cung cấp.
    *   *When* người dùng bấm "Fetch Info".
    *   *Then* hệ thống trả về chính xác tiêu đề, ảnh thumbnail hiển thị trực quan và thời lượng video mà không xảy ra lỗi kết nối.
*   **AC-FR06 (Độ chính xác của Timestamp Mapping):**
    *   *Given* danh sách câu đã tách và danh sách từ có timestamp từ Whisper.
    *   *When* thực hiện khớp nối câu.
    *   *Then* câu đầu tiên phải bắt đầu gần mốc 0s, câu cuối cùng phải kết thúc bằng mốc thời gian kết thúc của từ cuối cùng của bài viết. Nếu gặp lỗi từ không khớp, hệ thống phải tự động nội suy mốc thời gian tạm thời và tự đồng bộ lại ở câu kế tiếp để không làm lỗi dữ liệu.
*   **AC-FR10 (Typing Engine):**
    *   *Given* phân đoạn chữ tiếng Anh cần gõ.
    *   *When* người dùng gõ phím.
    *   *Then* nếu gõ đúng ký tự dự kiến -> ký tự chuyển màu sáng và tiến hành gõ ký tự tiếp theo. Nếu gõ sai -> phát âm thanh cảnh báo lỗi gõ (beep), ký tự chuyển đỏ và ghi nhận từ hiện tại vào danh sách từ gõ lỗi.
*   **AC-FR14 (Lưu/Khôi phục tiến trình):**
    *   *Given* người dùng đang luyện gõ ở câu thứ 10 của một bài gõ gồm 30 câu.
    *   *When* người dùng tải lại trang hoặc thoát trình duyệt và quay lại sau đó.
    *   *Then* hệ thống hiển thị chính xác thông báo tiến trình cũ đã hoàn thành 33% và cho phép bấm nút "Học tiếp" để tiếp tục gõ từ câu thứ 10 với số liệu thống kê thời gian, từ sai được khôi phục nguyên vẹn.

---

## 4. Non-functional Requirements

| ID | Thể loại | Yêu cầu phi chức năng |
|---|---|---|
| **NFR-01** | Tốc độ xử lý Pipeline | Thời gian hoàn tất chạy toàn bộ Pipeline xử lý âm thanh đối với video/audio thời lượng 5 phút phải $\le$ 90 giây trong môi trường mạng ổn định. |
| **NFR-02** | Trải nghiệm gõ phím | Độ trễ phản hồi ký tự khi người dùng nhập liệu trên bàn phím phải $\le$ 16ms (đáp ứng tần số quét 60Hz của màn hình) để mang lại cảm giác gõ mượt mà nhất. |
| **NFR-03** | Khả năng hoạt động ngoại tuyến tạm thời | Tiến trình gõ hiện tại của người dùng phải được lưu tự động xuống client sau mỗi câu gõ xong để đề phòng mất điện hoặc mất mạng đột ngột. |
| **NFR-04** | Hỗ trợ Streaming âm thanh mượt mà | Audio Player phải hỗ trợ Range Requests thông qua API proxy để người dùng có thể tùy ý click kéo tua âm thanh đến các đoạn bất kỳ mà không bị đơ, giật hoặc bắt đầu tải lại từ đầu file. |
| **NFR-05** | Dung lượng lưu trữ tối ưu | File âm thanh WAV đầy đủ được lưu trên MinIO, nhưng việc gửi đi nhận dạng phải được nén trước sang định dạng MP3 64kbps để hạn chế băng thông mạng và tránh lỗi vượt giới hạn 25MB (HTTP Payload Too Large) của dịch vụ cloud API. |
| **NFR-06** | Khả năng mở rộng dung lượng | Cho phép dễ dàng chuyển đổi cấu hình lưu trữ MinIO sang các dịch vụ đám mây AWS S3, Cloudflare R2 thông qua thay đổi các biến môi trường cấu hình mà không cần sửa code logic. |

---

## 5. User Stories / Use Cases

### 5.1 User Stories

*   **US-01:** Là một người học tiếng Anh giao tiếp, tôi muốn luyện gõ lại các bản tin tiếng Anh chậm như CNN 10 để vừa làm quen ngữ điệu nói vừa rèn phản xạ nhận diện từ vựng.
*   **US-02:** Là một người dùng bận rộn, tôi muốn tiến trình luyện gõ của tôi được lưu tự động để nếu tôi đang gõ dở một bài viết dài mà phải đi họp, tôi vẫn có thể quay lại tiếp tục bài gõ của mình mà không cần gõ lại từ đầu.
*   **US-03:** Là một người thích tự học qua YouTube, tôi muốn chỉ cần dán liên kết video thú vị trên mạng vào là có ngay một bài viết luyện nghe gõ hoàn chỉnh tự động mà không phải đi tìm file mp3 tải xuống.
*   **US-04:** Là một người học từ vựng trực quan, tôi muốn khi gặp một từ lạ trong bài nghe, tôi có thể hover chuột vào đó để biết nghĩa ngay lập tức thay vì phải copy từ đó sang trang từ điển khác tra cứu thủ công.

### 5.2 Use Case Chi tiết — "Tạo bài gõ mới từ liên kết YouTube"

*   **Actor:** Người dùng (Học viên)
*   **Tiền điều kiện:** Người dùng có liên kết video YouTube công khai và hợp lệ.
*   **Luồng chính:**
    1.  Người dùng truy cập màn hình "Tạo bài mới" (`CreatePage.tsx`).
    2.  Người dùng chuyển sang tab "From URL".
    3.  Người dùng dán liên kết YouTube và bấm nút "Fetch Info".
    4.  Client gửi yêu cầu `GET /api/practice/url-info?url=...` đến backend Express.
    5.  Backend gọi `yt-dlp` lấy thông tin tiêu đề, thời lượng và ảnh thumbnail của video, trả về dạng JSON cho client.
    6.  Client nhận thông tin và hiển thị ảnh thumbnail, tự động điền tiêu đề vào ô "Title".
    7.  Người dùng chỉnh sửa tiêu đề (nếu cần) và bấm nút "Generate Practice".
    8.  Client gửi request `POST /api/practice/upload-url` kèm link và tiêu đề.
    9.  Backend tạo bản ghi công việc (job) mới trong bảng `jobs` với trạng thái `processing`, trả về mã `202 Accepted` kèm `jobId`.
    10. Backend khởi chạy tiến trình xử lý bất tuần tự (async pipeline) ngầm.
    11. Client nhận về `jobId` và liên tục gửi yêu cầu thăm dò (polling) `GET /api/practice/job/:jobId` mỗi 3 giây một lần.
    12. Backend hoàn thành tải file bằng `yt-dlp`, chạy trích xuất âm thanh, chạy nhận dạng Whisper, tách câu, dịch nghĩa tiếng Việt, lưu trữ file lên MinIO và lưu thông tin chi tiết vào bảng `practice_articles` cùng `segments`.
    13. Backend cập nhật trạng thái job thành `completed` và gắn kèm `articleId`.
    14. Ở lần polling tiếp theo, Client nhận thấy trạng thái `completed` của job sẽ dừng polling và tự động chuyển hướng người dùng sang giao diện luyện tập (`/practice/:articleId`).
*   **Luồng lỗi:**
    *   *Tại bước 5, YouTube chặn request hoặc link bị lỗi:* Backend trả lỗi `422 Unprocessable Entity`, client hiển thị thông báo lỗi chi tiết dạng toast và cho phép nhập lại link.
    *   *Tại bước 12, một trong các bước pipeline bị lỗi (ví dụ API Groq sập):* Backend cập nhật trạng thái job thành `failed` kèm thông tin lỗi. Client nhận trạng thái `failed` khi polling, hiển thị màn hình thông báo lỗi và cung cấp nút bấm "Thử lại".

---

## 6. Database Design

Hệ thống lưu trữ cơ sở dữ liệu sử dụng PostgreSQL để lưu giữ thông tin bài viết và tiến trình xử lý. Sơ đồ cơ sở dữ liệu được định nghĩa như sau:

```sql
-- jobs: Theo dõi trạng thái tiến trình xử lý bất tuần tự (background pipeline)
CREATE TABLE IF NOT EXISTS jobs (
  id             UUID PRIMARY KEY,
  status         VARCHAR(20) NOT NULL DEFAULT 'processing', -- 'processing' | 'completed' | 'failed'
  article_id     UUID REFERENCES practice_articles(id) ON DELETE SET NULL,
  error_message  TEXT,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at     TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- practice_articles: Thông tin cơ bản của bài viết luyện gõ
CREATE TABLE IF NOT EXISTS practice_articles (
  id          UUID PRIMARY KEY,
  title       TEXT NOT NULL,
  audio_url   TEXT NOT NULL, -- Đường dẫn file âm thanh đầy đủ lưu trên MinIO
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- segments: Các câu phân đoạn của bài viết kèm mốc thời gian và dịch nghĩa
CREATE TABLE IF NOT EXISTS segments (
  id              VARCHAR(50) PRIMARY KEY, -- Định dạng: {articleId}_seg_{index}
  article_id      UUID NOT NULL REFERENCES practice_articles(id) ON DELETE CASCADE,
  start_time      FLOAT NOT NULL, -- Mốc thời gian bắt đầu phát âm thanh (giây)
  end_time        FLOAT NOT NULL, -- Mốc thời gian kết thúc phát âm thanh (giây)
  text            TEXT NOT NULL, -- Nội dung chữ tiếng Anh
  translation     TEXT NOT NULL, -- Bản dịch tiếng Việt tương ứng
  audio_clip_url  TEXT, -- URL audio cắt nhỏ (nếu có, mặc định v1 stream trực tiếp từ file full)
  sort_order      INT NOT NULL -- Thứ tự hiển thị câu trong bài viết
);

-- Tạo các Index phục vụ truy vấn tối ưu
CREATE INDEX IF NOT EXISTS idx_segments_article_id ON segments(article_id);
CREATE INDEX IF NOT EXISTS idx_jobs_article_id ON jobs(article_id);
```

### 6.1 Data Dictionary (Từ điển dữ liệu)

| Bảng | Trường dữ liệu | Kiểu dữ liệu | Ràng buộc / Quy tắc dữ liệu |
|---|---|---|---|
| `jobs` | `id` | UUID | Khóa chính. Tự sinh bằng thuật toán `uuidv4` phía server khi nhận yêu cầu upload. |
| `jobs` | `status` | VARCHAR(20) | Chỉ chấp nhận: `processing`, `completed`, `failed`. Mặc định khi tạo mới là `processing`. |
| `practice_articles` | `id` | UUID | Khóa chính. Trùng khớp với `jobId` tạo ra ban đầu để dễ dàng đối chiếu. |
| `practice_articles` | `title` | TEXT | Tiêu đề bài viết. Trim khoảng trắng thừa, độ dài tối thiểu 3 ký tự. |
| `practice_articles` | `audio_url` | TEXT | Đường dẫn tuyệt đối của file âm thanh trên MinIO (được che đậy qua Proxy URL khi trả về client). |
| `segments` | `id` | VARCHAR(50) | Khóa chính. Cấu trúc định danh: `{jobId}_seg_{3 chữ số thứ tự tăng dần}`, ví dụ: `550e8400-e29b-41d4-a716-446655440000_seg_001`. |
| `segments` | `start_time` / `end_time` | FLOAT | Mốc thời gian giây. Đảm bảo quy tắc logic: `start_time < end_time` và `start_time >= 0`. |
| `segments` | `sort_order` | INT | Thứ tự sắp xếp câu từ 0 tăng dần, tương ứng với vị trí xuất hiện của câu trong bài viết. |

---

## 7. API Specification

Tất cả các tuyến endpoint REST API được định tuyến với prefix `/api/practice/*` trên backend chạy cổng 3001.

### 7.1 REST API endpoints

| HTTP Method | Path | Request Payload | Response thành công | Status Code | Mô tả chức năng |
|---|---|---|---|---|---|
| **GET** | `/api/practice` | Không có | `ArticleListItem[]` | `200 OK` | Lấy danh sách toàn bộ các bài viết luyện gõ trong hệ thống xếp theo thứ tự mới nhất. |
| **POST** | `/api/practice/upload` | Multipart/Form-data:<br>- `file`: Audio/Video file<br>- `title`: string | `{ "jobId": "uuid" }` | `202 Accepted` | Tải file âm thanh/video từ máy khách lên để chạy pipeline xử lý ngầm. |
| **GET** | `/api/practice/job/:jobId` | Không có | `{ "status": "completed", "articleId": "uuid" }` hoặc `{ "status": "failed", "message": "error msg" }` | `200 OK` | Thăm dò (polling) trạng thái tiến trình xử lý công việc. |
| **GET** | `/api/practice/url-info` | Query: `?url=...` | `{ "title": "...", "duration": 120, "thumbnail": "url" }` | `200 OK` | Lấy metadata từ liên kết YouTube (tiêu đề, ảnh thumb, thời lượng). |
| **POST** | `/api/practice/upload-url` | `{ "url": "...", "title": "..." }` | `{ "jobId": "uuid" }` | `202 Accepted` | Yêu cầu tạo bài tập luyện gõ bằng cách tải xuống âm thanh từ liên kết YouTube cung cấp. |
| **GET** | `/api/practice/:articleId` | Không có | `PracticeData` (gồm danh sách `segments` chi tiết) | `200 OK` | Lấy thông tin nội dung chi tiết của một bài viết luyện gõ. |
| **DELETE** | `/api/practice/:articleId` | Không có | Rỗng | `204 No Content` | Xóa bài viết luyện gõ khỏi database PostgreSQL và xóa dữ liệu file liên quan trên MinIO. |
| **GET** | `/api/audio/*` | Không có | Stream audio binary (WAV) | `200 OK` / `206 Partial Content` | Proxy streaming file âm thanh từ MinIO, hỗ trợ Range Requests phục vụ tua nhanh audio. |

### 7.2 Định dạng Response lỗi chuẩn (Error JSON Schema)
```json
{
  "error": "Mô tả chi tiết nguyên nhân gây lỗi hệ thống bằng tiếng Việt hoặc tiếng Anh."
}
```

---

## 8. UI/UX Design

### 8.1 Điều hướng giao diện (Navigation Flow)
Hệ thống sử dụng thanh Sidebar bên trái làm công cụ điều hướng chính. 
1.  Người dùng click **"Danh sách bài"** $\rightarrow$ Dẫn tới trang `ListPage.tsx` hiển thị lưới các bài viết kèm thông tin tiến độ học tập (Đang học bao nhiêu %, Đã hoàn thành).
2.  Bấm nút **"Tạo bài mới" (+)** $\rightarrow$ Mở trang `CreatePage.tsx` có giao diện kéo thả file hoặc ô nhập link YouTube trực quan.
3.  Bấm nút **"Luyện tập"** tại một bài viết $\rightarrow$ Dẫn tới trang `PracticePage.tsx` chính.

### 8.2 Chi tiết màn hình Luyện tập (Practice Giao diện)
Giao diện luyện gõ được thiết kế mang phong cách tối giản với tông màu tối huyền ảo chủ đạo (`#0a0a1a`) để giảm mỏi mắt khi nhìn lâu:

1.  **Phần trên (Header & Toolbars):**
    *   Hiển thị tiêu đề bài luyện gõ, nút quay lại trang danh sách bài viết.
    *   Đồng hồ đo thời gian thực hiện bài gõ (phút:giây).
    *   Thanh Toolbar chứa các nút tùy chọn chế độ nhanh:
        *   Chuyển đổi chế độ gõ: **Follow** (hiện chữ) / **Dictation** (ẩn chữ).
        *   Bật/Tắt hiển thị bản dịch tiếng Việt ở dưới câu gõ.
        *   Bật/Tắt âm thanh bàn phím cơ ảo.
        *   Tùy chọn hiển thị gợi ý khi di chuột (hover tip) ở chế độ ẩn chữ.
        *   Nút cài đặt bánh răng mở rộng (⚙) để tinh chỉnh font chữ, cài đặt chế độ tự phát âm thanh.
2.  **Phần giữa (Không gian gõ chữ - Typing Area):**
    *   Hiển thị câu hiện tại cần gõ.
    *   Các ký tự đã gõ đúng sẽ được chuyển sang màu sáng (trắng sữa).
    *   Ký tự chuẩn bị gõ tiếp theo sẽ được highlight nổi bật bằng con trỏ nhấp nháy.
    *   Nếu gõ sai ký tự, chữ đó sẽ đổi màu đỏ thẫm. Người dùng phải nhấn Backspace để xóa ký tự sai rồi mới gõ tiếp được.
    *   Bên dưới hiển thị câu dịch tiếng Việt mờ để hỗ trợ hiểu nghĩa câu thoại.
3.  **Phần dưới (Trình điều khiển âm thanh - Audio Player):**
    *   Thanh tiến trình phát nhạc toàn ván học và thanh tiến trình riêng của câu hiện tại.
    *   Bộ nút điều hướng: Phát/Tạm dừng, Phát lại phân đoạn (Tab), Tùy chỉnh tốc độ phát âm thanh (0.5x, 0.75x, 1x, 1.25x, 1.5x) và âm lượng phát.
    *   Nút chuyển đổi chế độ phát âm thanh: **Continuous** (phát liên tục toàn file) hoặc **Segmented** (phát lặp lại duy nhất một câu hiện tại cho tới khi gõ xong).

---

## 9. Sequence Diagrams

### 9.1 Sơ đồ tuần tự: Luồng xử lý Pipeline khi tạo bài viết từ YouTube

```mermaid
sequenceDiagram
    autonumber
    participant Client as Client (React)
    participant Server as Backend (Express)
    participant JobDB as DB (jobs)
    participant YT as Downloader (yt-dlp)
    participant FF as FFmpeg Extractor
    participant MinIO as Object Storage
    participant GroqW as Groq Whisper API
    participant Llama as Llama 3.3 (Sentence Splitter)
    participant GroqT as Groq Llama 3 (Translator)
    participant AppDB as DB (articles & segments)

    Client->>Server: POST /api/practice/upload-url {url, title}
    Server->>JobDB: INSERT INTO jobs (id, status = 'processing')
    Server-->>Client: 202 Accepted {jobId}
    
    Note over Server, AppDB: Chạy ngầm xử lý bất tuần tự (Async Pipeline)
    
    Server->>YT: downloadUrl(url, tempDir)
    YT-->>Server: Trả về file âm thanh nguồn (bestaudio)
    
    Server->>FF: extractAudio() & compressAudio()
    FF-->>Server: WAV (16kHz PCM) & MP3 (64kbps)
    
    Server->>MinIO: uploadFile(full_audio.wav)
    MinIO-->>Server: Trả về Public Audio URL
    
    Server->>GroqW: transcribe(full_audio_compressed.mp3)
    GroqW-->>Server: Trả về Text thô & Word-level Timestamps JSON
    
    Server->>Llama: splitIntoSentences(fullText)
    Llama-->>Server: Danh sách câu văn bản tiếng Anh tách riêng
    
    Server->>Server: mapSentencesToTimestamps()
    Note over Server: Tính mốc start_time/end_time chính xác cho từng câu
    
    Server->>GroqT: translateBatch(sentences)
    GroqT-->>Server: Trả về danh sách câu dịch tiếng Việt
    
    Server->>AppDB: saveArticle() (INSERT practice_articles & segments)
    Server->>JobDB: UPDATE jobs SET status = 'completed', article_id = jobId
    
    loop Cứ mỗi 3 giây
        Client->>Server: GET /api/practice/job/:jobId
        Server->>JobDB: SELECT status FROM jobs WHERE id = jobId
        JobDB-->>Server: Trả về status ('processing' hoặc 'completed')
        Server-->>Client: Trả về kết quả status
    end
    
    Note over Client: Nhận status = completed -> Chuyển hướng tới bài học mới
```

### 9.2 Sơ đồ gõ phím và cập nhật trạng thái trong Typing Engine

```mermaid
sequenceDiagram
    autonumber
    participant User as Người dùng
    participant Engine as Typing Engine (useTypingEngine)
    participant LS as Local Storage
    participant Audio as Audio Player

    User->>Engine: Nhấn một phím ký tự
    Engine->>Engine: So sánh phím nhấn với ký tự mong đợi
    alt Phím gõ đúng
        Engine->>Engine: Cập nhật charIndex + 1, phát âm phím gõ đúng
        alt Đạt ký tự cuối của từ
            Engine->>Engine: Chờ người dùng gõ phím Space (dấu cách)
        end
    else Phím gõ sai
        Engine->>Engine: Ghi nhận từ gõ sai vào wrongWordsSet
        Engine->>Engine: Phát âm thanh beep cảnh báo lỗi gõ
    end

    alt Người dùng gõ xong phân đoạn (Segment)
        Engine->>Engine: segmentIndex + 1, reset charIndex/wordIndex = 0
        Engine->>LS: saveProgress(tiến trình mới)
        Engine->>Audio: playSegment(phân đoạn mới)
    end
```

---

## 10. Error Handling (Xử lý lỗi)

| Mã lỗi | Tình huống xảy ra | Biện pháp xử lý của hệ thống |
|---|---|---|
| **EH-01** | Dung lượng file tải lên vượt quá giới hạn 500MB. | Bộ lọc Multer chặn trước ở tầng route backend, trả lỗi `400 Bad Request` kèm thông báo vượt dung lượng cho phép. |
| **EH-02** | File tải lên không thuộc định dạng âm thanh/video cho phép. | Multer kiểm tra MIME type của file, từ chối và trả lỗi trực tiếp trước khi ghi file vào đĩa đệm. |
| **EH-03** | Không tải được âm thanh từ YouTube do bị chặn IP hoặc lỗi bản quyền. | `yt-dlp` ném lỗi ngoại lệ $\rightarrow$ Runner bắt lỗi ngoại lệ, cập nhật trạng thái job thành `failed` kèm chi tiết lỗi $\rightarrow$ Giao diện client hiển thị thông tin lỗi YouTube cụ thể để người dùng biết. |
| **EH-04** | File audio quá dài khiến kích thước WAV lớn gây tràn bộ nhớ Whisper API. | Sử dụng file nén MP3 64kbps để gửi lên API. Nếu file nén MP3 vẫn vượt quá 24MB, hàm `transcribe` tự động chia nhỏ file thành các phân đoạn 10 phút, gửi xử lý song song và gộp lại mốc thời gian sau đó. |
| **EH-05** | Mô hình AI dịch trả về số dòng kết quả dịch khác số dòng câu gốc tiếng Anh gửi đi. | Bắt sự kiện lệch số lượng dòng (mismatch) $\rightarrow$ Không ghép lệch dòng $\rightarrow$ Tự động dùng chính câu tiếng Anh gốc làm fallback hiển thị tạm thời cho các câu bị thiếu bản dịch để tránh lỗi giao diện. |
| **EH-06** | Kết nối mạng bị ngắt giữa chừng khi client đang thăm dò (polling) kết quả xử lý. | Polling catch lỗi kết nối mạng, tạm dừng hiển thị thông báo lỗi mất mạng tạm thời nhưng không hủy tiến trình trên server. Khi có mạng lại sẽ tự động tiếp tục polling. |
| **EH-07** | Trình duyệt không thể phát âm thanh trực tiếp từ link MinIO do lỗi chính sách CORS. | Sử dụng endpoint trung gian `/api/audio/*` trên backend làm audio proxy, nhận request từ client, đính kèm đầy đủ tiêu đề HTTP Range Requests rồi stream dữ liệu từ MinIO về client. |

---

## 11. Security Requirements

*   **SR-01 (Sanitization đầu vào):** Tất cả các ký tự đầu vào từ tiêu đề bài viết phải được khử độc (sanitize) ngăn chặn các hành vi tấn công XSS hoặc chèn mã độc HTML qua input.
*   **SR-02 (Cấu hình MinIO bảo mật):** Mặc định MinIO được cấu hình bảo mật thông tin truy cập bằng tài khoản admin thông qua các biến môi trường cấu hình kín trên backend, tuyệt đối không lộ thông tin `accessKey` và `secretKey` về phía mã nguồn client.
*   **SR-03 (Phân tách tài nguyên):** Thư mục lưu trữ file tạm trên đĩa cứng backend (`temp/`) được tạo lập riêng biệt cho từng mã job khác nhau bằng UUID ngẫu nhiên. Khi kết thúc xử lý hoặc có lỗi xảy ra, thư mục tạm này bắt buộc phải được dọn dẹp xóa sạch vĩnh viễn khỏi server để đề phòng lộ lọt thông tin tệp tin của người dùng.
*   **SR-04 (Giới hạn tài nguyên tải lên):** Cài đặt cấu hình kích thước file tải lên tối đa ở tầng máy chủ web (nginx hoặc reverse proxy nếu có) tương ứng với giới hạn 500MB của ứng dụng để ngăn chặn các vụ tấn công từ chối dịch vụ (DoS) bằng cách gửi các tệp tin khổng lồ làm đầy bộ nhớ máy chủ.

---

## 12. Testing

### 12.1 Kiểm thử đơn vị (Unit Test)
*   **Kiểm thử parser văn bản (`textParser.ts`):** Kiểm tra tính đúng đắn khi phân tích chuỗi văn bản gốc chứa dấu câu đặc biệt thành danh sách các từ có thể gõ và các ký tự tự động bỏ qua (ví dụ: `"hello, world!"` $\rightarrow$ `['hello', ',', 'world', '!']` kèm thuộc tính skip tương ứng).
*   **Kiểm thử khớp nối thời gian (`sentenceSplitter.ts`):** Đảm bảo thuật toán gán timestamp khớp chính xác mốc thời gian cho câu kể cả khi gặp các từ đồng âm hoặc dấu câu đặc biệt.
*   **Kiểm thử công thức tính WPM:** Đảm bảo thời gian ngắn hoặc số từ cực ít không gây ra lỗi chia cho 0 hoặc trả về kết quả WPM âm hay vô hạn.

### 12.2 Kiểm thử tích hợp (Integration Test)
*   **Kiểm thử trích xuất & nén âm thanh:** Chạy tích hợp các dòng lệnh của FFmpeg để chuyển đổi file mp4 mẫu thành định dạng WAV và MP3, kiểm tra các thông số đầu ra (16kHz, mono) có đạt tiêu chuẩn hay không.
*   **Kiểm thử đầu cuối Pipeline:** Giả lập chạy upload file, chạy thử đầy đủ luồng từ tải xuống -> giải mã -> nhận dạng Whisper -> dịch thuật -> ghi DB thành công.

### 12.3 Hướng dẫn tự kiểm thử thủ công trên giao diện
1.  Truy cập giao diện tạo bài viết, dán thử link YouTube bất kỳ.
2.  Bấm tạo bài gõ và đợi cho tới khi hệ thống tự chuyển hướng sang màn hình luyện tập thành công.
3.  Thực hiện luyện gõ ở chế độ "Follow" trong vài câu thoại, kiểm tra xem âm thanh có tự động phát đúng đoạn câu thoại đang hiển thị không.
4.  Nhấn nút **Tab** xem âm thanh phân đoạn hiện tại có được phát lại ngay lập tức hay không.
5.  Nhấn nút **F5** tải lại trang hoặc thoát khỏi trang, sau đó truy cập lại bài viết xem hệ thống có hiển thị modal thông báo khôi phục lại tiến trình đã gõ hay không.
6.  Gõ hoàn thành toàn bộ bài viết, xác nhận bảng thống kê kết quả hiển thị đầy đủ các chỉ số WPM, Accuracy chính xác và danh sách từ gõ sai hiển thị trực quan.

---

## 13. Deployment (Triển khai & Vận hành)

### 13.1 Các dịch vụ phụ thuộc yêu cầu cài đặt trên máy chủ (External Dependencies)
Để module xử lý video/audio hoạt động ổn định trên máy chủ chạy backend, bắt buộc phải cài đặt sẵn các gói công cụ dòng lệnh sau:
1.  **FFmpeg (kèm FFprobe):** Dùng để cắt ghép, chuyển đổi định dạng và trích xuất thông tin tệp tin âm thanh.
2.  **yt-dlp:** Công cụ tải video/audio nguồn mở từ các trang web chia sẻ video. Cần được cập nhật thường xuyên để tránh bị YouTube chặn cơ chế tải.

### 13.2 Biến môi trường yêu cầu (Environment Variables)

*   **Backend Server (`server/.env`):**
    ```bash
    PORT=3001
    
    # Cấu hình kết nối cơ sở dữ liệu PostgreSQL
    PGHOST=localhost
    PGPORT=5432
    PGUSER=postgres
    PGPASSWORD=your_password
    PGDATABASE=articles_practice
    
    # Cấu hình Groq API Cloud
    GROQ_API_KEY=gsk_your_groq_api_key_here
    
    # Cấu hình kết nối lưu trữ đối tượng MinIO
    MINIO_ENDPOINT=localhost
    MINIO_PORT=9000
    MINIO_USE_SSL=false
    MINIO_ACCESS_KEY=minioadmin
    MINIO_SECRET_KEY=minioadmin123
    MINIO_BUCKET=dictation-app
    ```

### 13.3 Hướng dẫn khởi động các tiến trình phát triển local
1.  Khởi chạy cơ sở dữ liệu PostgreSQL và dịch vụ MinIO trên máy tính phát triển.
2.  Truy cập thư mục `server/`, cài đặt thư viện và khởi chạy backend Express:
    ```bash
    npm install
    npm run dev
    ```
3.  Truy cập thư mục gốc dự án frontend, cài đặt thư viện và khởi chạy Vite dev server:
    ```bash
    npm install
    npm run dev
    ```
4.  Mở trình duyệt truy cập địa chỉ mặc định `http://localhost:5173`.

---

## 14. Future Enhancements (Các cải tiến trong tương lai)

*   **FE-01 (Tối ưu hóa chi phí dịch thuật):** Tích hợp thêm bộ từ điển dịch Anh-Việt offline dạng bộ dữ liệu tĩnh (Static Dataset) cài đặt trực tiếp trên server để tra cứu nghĩa từ vựng nhanh mà không cần gọi API dịch trực tuyến bên ngoài nhằm tiết kiệm chi phí dịch thuật.
*   **FE-02 (Hệ thống đồng bộ tài khoản):** Xây dựng module xác thực phân quyền tài khoản hoàn chỉnh để người dùng có thể đồng bộ kết quả luyện gõ, lưu danh sách từ vựng yêu thích (Flashcards) học tập đồng thời trên nhiều thiết bị khác nhau.
*   **FE-03 (Chế độ thi đấu PvP realtime):** Kết nối với hệ thống Game-server Socket.IO để tổ chức các phòng thi đấu gõ phím trực diện thời gian thực giữa nhiều người chơi, ai hoàn thành bài gõ chính xác nhất và nhanh nhất sẽ giành chiến thắng.
*   **FE-04 (Hỗ trợ nhiều ngôn ngữ nguồn):** Cải tiến pipeline và cấu hình Whisper để hỗ trợ luyện nghe gõ thêm các ngôn ngữ phổ biến khác như tiếng Trung, tiếng Nhật, tiếng Hàn và tiếng Tây Ban Nha ngoài tiếng Anh hiện có.

---
*Hết tài liệu.*
