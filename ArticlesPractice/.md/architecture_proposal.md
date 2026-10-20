# ĐỀ XUẤT KIẾN TRÚC & HỆ THỐNG HÓA DỰ ÁN
## Nền Tảng Học Tiếng Anh Tích Hợp: Articles Practice & Word Chain Game

Tài liệu này được biên soạn bởi **Senior Software Architect & Full-stack Developer** nhằm mục đích chuẩn hóa cấu trúc thư mục, tối ưu hóa cơ sở dữ liệu, quy hoạch luồng xử lý và đưa ra lộ trình phát triển chi tiết cho hệ thống dự án học tiếng Anh của bạn (bao gồm 2 phân hệ: **Luyện gõ bài viết - Articles Practice** và **Game nối từ thời gian thực - Word Chain**).

---

## 1. Phân Tích Hiện Trạng Hệ Thống

Dự án hiện tại là một nền tảng học tiếng Anh tích hợp 2 phân hệ cốt lõi:
1. **Luyện nghe - gõ phím (Articles Practice)**: Người học nghe audio và gõ lại văn bản tiếng Anh tương ứng. Hệ thống tự động phân tích và sinh bài tập từ file âm thanh/video hoặc URL YouTube thông qua một pipeline AI sử dụng Whisper (Groq) để nhận diện giọng nói và Llama để dịch thuật, chia câu.
2. **Game đấu nối từ realtime (Word Chain)**: Cho phép người dùng tham gia đấu hạng (Solo Rank) tính điểm Rank (RP) hoặc tạo phòng riêng (Custom Room) chơi với bạn bè hoặc Bot.

### Tech Stack Hiện Tại
* **Frontend**: React 18, TypeScript, Vite, Tailwind CSS v3, Zustand.
* **Backend REST API**: Node.js, Express, TypeScript, PostgreSQL (pg pool), MinIO (Object Storage), Groq SDK (Whisper & Llama 3.3).
* **Game Server Realtime**: Bun, Socket.IO, TypeScript.

### Điểm Nghẽn / Vấn Đề Cần Giải Quyết
* **Định danh người dùng (Identity)**: Hai phân hệ ban đầu được thiết kế độc lập. Phân hệ gõ bài sử dụng logic guest tùy ý, trong khi Nối Từ có bảng `profiles` và lưu `guestId` (CUID) ở localStorage. Cần thống nhất mô hình định danh dùng chung `Guest ID` và hệ thống tài khoản chính thức.
* **Quyền sở hữu dữ liệu (Ownership)**: Chưa có cơ chế bảo vệ quyền sở hữu. Bất cứ ai cũng có thể gọi API xóa bài viết của người khác hoặc truy xuất thông tin lịch sử cá nhân.
* **Cấu trúc thư mục**: Code backend và frontend của 2 phân hệ đang nằm xen kẽ hoặc viết theo các quy chuẩn (convention) khác nhau, tạo cảm giác lộn xộn và khó bảo trì.
* **Bảo mật**: MinIO bucket đang để public-read toàn bộ; các secret lưu dữ liệu trận đấu (`matches/save`) vẫn đang dùng placeholder.

---

## 2. Thiết Kế Cơ Sở Dữ Liệu (PostgreSQL Database Schema)

Hệ thống sử dụng cơ sở dữ liệu quan hệ **PostgreSQL**. Dưới đây là thiết kế tối ưu hóa cấu trúc bảng, các mối quan hệ (Relations) và chỉ mục (Indexes) giúp tăng tốc độ truy vấn ở quy mô lớn.

### Sơ Đồ Quan Hệ Thực Thể (ERD - Entity-Relationship Diagram)

```mermaid
erDiagram
    accounts {
        uuid id PK
        citext email UK
        text password_hash
        text display_name
        text avatar
        timestamptz created_at
        timestamptz updated_at
    }
    
    password_reset_tokens {
        uuid id PK
        uuid account_id FK
        text token_hash
        timestamptz expires_at
        timestamptz used_at
        timestamptz created_at
    }

    profiles {
        text id PK "CUID sinh ở Client/Server"
        varchar display_name
        varchar avatar
        integer rp
        integer wins
        integer best_streak
        integer total_words
        timestamptz created_at
        timestamptz updated_at
        uuid account_id FK "NULL nếu là Guest"
    }

    practice_articles {
        uuid id PK
        text title
        text audio_url
        timestamptz created_at
        text profile_id FK "Quyền sở hữu bài viết"
    }

    segments {
        varchar id PK
        uuid article_id FK
        float start_time
        float end_time
        text text
        text translation
        text audio_clip_url
        integer sort_order
    }

    article_attempts {
        uuid id PK
        text profile_id FK
        uuid article_id FK
        integer wpm
        float accuracy
        integer time_spent
        timestamptz completed_at
    }

    jobs {
        uuid id PK
        varchar status
        uuid article_id FK
        text error_message
        timestamptz created_at
        timestamptz updated_at
    }

    matches {
        text id PK "CUID"
        varchar mode
        varchar room_code
        jsonb word_chain
        timestamptz started_at
        timestamptz ended_at
    }

    match_participants {
        text id PK
        text match_id FK
        text user_id FK "Tham chiếu profiles(id)"
        boolean is_bot
        integer placement
        integer rp_before
        integer rp_delta
        integer rp_after
        integer words_count
    }

    word_definitions {
        varchar word PK
        varchar phonetic
        text audio_url
        jsonb definitions
        varchar source
        timestamptz cached_at
    }

    user_vocabulary {
        text id PK
        text user_id FK "Tham chiếu profiles(id)"
        varchar word FK
        timestamptz added_at
    }

    accounts ||--o{ password_reset_tokens : "has"
    accounts ||--o| profiles : "has"
    profiles ||--o{ practice_articles : "creates"
    profiles ||--o{ article_attempts : "performs"
    practice_articles ||--o{ segments : "contains"
    practice_articles ||--o{ article_attempts : "has"
    matches ||--o{ match_participants : "has"
    profiles ||--o{ match_participants : "participates"
    profiles ||--o{ user_vocabulary : "saves"
    word_definitions ||--o{ user_vocabulary : "defines"
```

### Đề Xuất Tối Ưu Hóa & Ràng Buộc (Database Optimizations)

1. **Thống nhất định danh bằng bảng `profiles`**:
   * Cả người dùng đăng ký chính thức và người dùng vãng lai (Guest) đều có hồ sơ lưu ở bảng `profiles`.
   * Đối với Guest: `account_id` sẽ nhận giá trị `NULL`.
   * Đối với người dùng đã đăng ký: `account_id` tham chiếu đến `accounts(id)`. Khi Guest đăng ký tài khoản, chỉ cần cập nhật trường `account_id` trong `profiles` để giữ nguyên toàn bộ lịch sử đấu và bài luyện.
2. **Quyền sở hữu bài viết (Ownership)**:
   * Thêm trường `profile_id` vào bảng `practice_articles` tham chiếu đến `profiles(id)`. Chỉ cho phép người dùng tạo bài viết sửa hoặc xóa bài của mình.
3. **Sử dụng các kiểu dữ liệu tối ưu**:
   * Trường `email` của bảng `accounts` sử dụng kiểu dữ liệu `CITEXT` (Case-Insensitive Text) để ngăn chặn việc đăng ký trùng lặp email viết hoa/thường khác nhau và tối ưu hóa tốc độ tìm kiếm khi đăng nhập.
   * Danh sách từ của trận đấu (`word_chain` trong `matches`) và giải nghĩa từ vựng (`definitions` trong `word_definitions`) được lưu dưới dạng `JSONB` giúp tìm kiếm và trích xuất dữ liệu nhanh chóng mà không cần định dạng lại bảng.
4. **Các Chỉ Mục (Indexes) Cần Thiết Để Đảm Bảo Hiệu Năng**:
   * **Bảng xếp hạng (Leaderboard)**:
     ```sql
     CREATE INDEX idx_profiles_rp_desc ON profiles (rp DESC);
     ```
     *Lợi ích:* Đẩy nhanh tốc độ truy vấn danh sách TOP 20 người chơi có điểm RP cao nhất.
   * **Truy xuất bài luyện gõ và các câu (Practice Module)**:
     ```sql
     CREATE INDEX idx_segments_article_id_sort ON segments (article_id, sort_order);
     ```
     *Lợi ích:* Hỗ trợ lấy toàn bộ câu của một bài luyện tập theo đúng thứ tự phát mà không cần sắp xếp lại ở tầng ứng dụng.
   * **Lịch sử đấu & Lịch sử luyện tập**:
     ```sql
     CREATE INDEX idx_match_participants_user_id ON match_participants (user_id);
     CREATE INDEX idx_article_attempts_profile_id ON article_attempts (profile_id);
     ```
     *Lợi ích:* Tăng tốc độ hiển thị danh sách lịch sử trận đấu hoặc lịch sử luyện tập trong trang Hồ sơ cá nhân.
   * **Từ điển cá nhân (Vocabulary)**:
     ```sql
     CREATE UNIQUE INDEX idx_user_vocab_user_word ON user_vocabulary (user_id, word);
     ```
     *Lợi ích:* Ràng buộc duy nhất giúp một người dùng không thể lưu trùng lặp một từ vựng nhiều lần và tăng tốc độ tìm kiếm từ trong sổ tay.

---

## 3. Kiến Trúc Backend (Backend Architecture)

Kiến trúc backend đề xuất được thiết kế nhằm mục đích chia nhỏ hệ thống thành các mô-đun có nhiệm vụ rõ ràng, giảm sự chồng chéo giữa phân hệ REST API (Express) và Realtime Game Server (Bun + Socket.IO).

### Luồng Xử Lý (Workflow Diagrams)

#### A. AI Pipeline Xử Lý File Audio/Video Để Sinh Bài Luyện Tập

```mermaid
sequenceDiagram
    participant FE as Frontend (React)
    participant BE as Express Backend
    participant Storage as MinIO Bucket
    participant Groq as Groq AI API
    participant DB as PostgreSQL

    FE->>BE: POST /api/practice/upload-url (hoặc File upload)
    Note over BE: Khởi tạo Job (status: processing)
    BE-->>FE: Trả về 202 Accepted { jobId }
    
    rect rgb(10, 10, 40)
        Note over BE: Chạy nền (Background Processing)
        BE->>BE: Download (yt-dlp) & Trích xuất âm thanh (FFmpeg)
        BE->>BE: Nén WAV thành MP3 64kbps (tránh giới hạn dung lượng)
        BE->>Storage: Upload file audio đầy đủ lên MinIO
        BE->>Groq: Whisper Large v3 (Word-level timestamps transcript)
        BE->>Groq: Llama 3.3 (Tách văn bản thành các câu hoàn chỉnh)
        BE->>BE: Thuật toán Fuzzy Mapping khớp câu với timestamps
        BE->>Groq: Llama 3.3 (Dịch nghĩa từng câu sang tiếng Việt)
        BE->>DB: Lưu bài viết (practice_articles) & các phân đoạn (segments)
        BE->>DB: Cập nhật Job (status: completed, article_id)
    end

    loop Mỗi 3 giây
        FE->>BE: GET /api/practice/job/:jobId
        BE-->>FE: Trả về trạng thái Job (processing / completed / failed)
    end
    FE->>FE: Chuyển hướng sang trang /practice/:articleId
```

#### B. Game Loop Nối Từ Realtime (Socket.IO)

```mermaid
sequenceDiagram
    participant User1 as Người Chơi 1
    participant GS as Game Server (Bun)
    participant DB as Backend API / DB
    participant Bot as Bot AI

    User1->>GS: Join Queue (Tìm trận)
    Note over GS: Chờ đối thủ trong 5 giây
    alt Không có người chơi thật
        GS->>GS: Khởi tạo thực thể Bot AI
    end
    GS->>User1: Trận đấu bắt đầu (Match Start)
    
    loop Mỗi lượt chơi (10 giây)
        GS->>User1: Bắt đầu lượt của người chơi
        User1->>GS: Gửi từ gõ: submit_word(word)
        GS->>GS: Kiểm tra từ (Đúng ký tự nối, từ vựng hợp lệ trong từ điển)
        alt Từ hợp lệ
            GS->>User1: word_accepted (Cập nhật chuỗi từ)
            GS->>GS: Chuyển lượt chơi
        else Từ không hợp lệ / Hết giờ
            GS->>User1: word_rejected (Trừ 1 mạng)
        end
    end
    
    Note over GS: Hết mạng hoặc hoàn thành trận đấu
    GS->>DB: POST /api/wordchain/matches/save (Lưu kết quả trận, cộng/trừ RP)
    GS->>User1: Kết thúc trận (Match Results)
```

### Đề Xuất Tổ Chức Thư Mục (Modular MVC Architecture)

Để tránh cấu trúc dự án backend trở nên lộn xộn, ta chuyển từ cấu trúc phẳng (Flat) sang cấu trúc phân lớp theo tính năng (**Modular MVC**):

```
server/
├── src/
│   ├── config/                 # Cấu hình môi trường, cơ sở dữ liệu, dịch vụ cloud
│   │   ├── database.ts
│   │   ├── minio.ts
│   │   └── groq.ts
│   ├── middleware/             # Middleware dùng chung cho toàn bộ app
│   │   ├── auth.middleware.ts  # Xác thực JWT & Guest ID
│   │   ├── error.middleware.ts # Định dạng và bắt lỗi tập trung
│   │   └── rate-limit.ts       # Giới hạn tần suất gọi API
│   ├── db/                     # Cơ sở dữ liệu và các tập tin migrations
│   │   ├── schema.sql
│   │   ├── migrate.ts
│   │   └── index.ts
│   ├── modules/                # Chứa các Module Nghiệp Vụ độc lập
│   │   ├── auth/               # Module Xác thực tài khoản
│   │   │   ├── auth.controller.ts
│   │   │   ├── auth.service.ts
│   │   │   └── auth.route.ts
│   │   ├── practice/           # Module Luyện bài viết
│   │   │   ├── practice.controller.ts
│   │   │   ├── practice.route.ts
│   │   │   ├── practice.service.ts
│   │   │   └── pipeline/       # Các dịch vụ con của AI Pipeline
│   │   │       ├── downloader.ts
│   │   │       ├── audioExtractor.ts
│   │   │       ├── transcriber.ts
│   │   │       ├── splitter.ts
│   │   │       └── translator.ts
│   │   └── wordchain/          # Module hỗ trợ game nối từ
│   │       ├── wordchain.controller.ts
│   │       ├── wordchain.route.ts
│   │       └── wordchain.service.ts
│   ├── index.ts                # Khởi tạo Express App & Load các module
│   └── types/                  # Khai báo kiểu TypeScript dùng chung
```

### Cấu Trúc REST API Thống Nhất

Tất cả các API cần tuân thủ cấu trúc RESTful chuẩn, sử dụng tiền tố `/api` và thống nhất định dạng phản hồi lỗi (NFR-06):
* **Định dạng lỗi chuẩn**:
  ```json
  {
    "error": {
      "code": "TÊN_MÃ_LỖI",
      "message": "Thông điệp lỗi chi tiết hiển thị cho người dùng"
    }
  }
```

#### Bảng Danh Sách Endpoint Đề Xuất

| Phân hệ | Phương thức | Endpoint | Middleware | Mô tả |
| :--- | :--- | :--- | :--- | :--- |
| **Auth** | POST | `/api/auth/register` | Rate Limiter | Đăng ký tài khoản mới |
| | POST | `/api/auth/login` | Rate Limiter | Đăng nhập tài khoản, trả về JWT Cookie |
| | GET | `/api/auth/me` | `requireAuth` | Lấy thông tin tài khoản hiện tại |
| | POST | `/api/auth/logout` | Không | Đăng xuất, xóa JWT Cookie |
| | POST | `/api/auth/forgot-password`| Rate Limiter | Yêu cầu gửi email khôi phục mật khẩu |
| | POST | `/api/auth/reset-password` | Không | Đặt lại mật khẩu bằng token |
| **Practice** | GET | `/api/practice` | Không | Lấy danh sách các bài luyện tập |
| | POST | `/api/practice/upload` | `requireGuestOrAuth` | Tạo bài viết mới từ tệp audio |
| | POST | `/api/practice/upload-url` | `requireGuestOrAuth` | Tạo bài viết mới từ URL YouTube |
| | GET | `/api/practice/:id` | Không | Lấy chi tiết bài luyện tập & phân đoạn câu |
| | DELETE | `/api/practice/:id` | `enforceOwnership` | Xóa bài luyện tập (chỉ chủ sở hữu bài) |
| | GET | `/api/practice/job/:jobId` | Không | Kiểm tra tiến trình sinh bài tập tự động |
| **Wordchain**| GET | `/api/wordchain/leaderboard`| Không | Lấy bảng xếp hạng Top 20 RP |
| | GET | `/api/wordchain/matches/history`| `requireGuestOrAuth` | Lấy lịch sử đấu của người dùng hiện tại |
| | POST | `/api/wordchain/matches/save` | `verifyInternalSecret` | Game Server lưu kết quả đấu (bảo mật cao) |
| | GET | `/api/wordchain/words/lookup`| Rate Limiter | Tra cứu nghĩa từ vựng (Cache-first) |
| | POST | `/api/wordchain/vocabulary` | `requireGuestOrAuth` | Lưu từ vựng mới vào sổ tay |

### Cơ Chế Xác Thực & Phân Quyền (Authentication & Authorization)

1. **Mô hình định danh kép (Dual-Identity)**:
   * Hệ thống chấp nhận hai loại định danh: **Tài khoản đăng ký** (lưu trong JWT Cookie) và **Guest ID** (lưu trong Header `X-Guest-Id` dạng CUID).
   * Middleware `authMiddleware` sẽ kiểm tra JWT trước. Nếu có, nó sẽ phân giải `req.accountId` và truy vấn `profile_id` tương ứng. Nếu không có JWT, nó sẽ đọc `X-Guest-Id` từ header để gán quyền vãng lai.
2. **Quy trình bảo mật Cookie**:
   * Cookie chứa JWT được thiết lập với các cờ bảo mật:
     * `httpOnly: true`: Ngăn chặn mã độc JavaScript truy cập cookie (chống XSS).
     * `secure: true` (trên môi trường Production): Chỉ truyền qua HTTPS.
     * `sameSite: 'lax'` hoặc `'strict'`: Chống tấn công giả mạo yêu cầu chéo trang (CSRF).
3. **Kiểm soát quyền sở hữu (Ownership Enforcement Middleware)**:
   * Khi người dùng gọi các hành động xóa dữ liệu hoặc truy cập lịch sử nhạy cảm, middleware sẽ đối chiếu `profile_id` của tài nguyên trong DB với `profile_id` đang đăng nhập của request. Nếu không khớp, trả về ngay lỗi `403 Forbidden` (`code: "FORBIDDEN_ACTION"`).

---

## 4. Kiến Trúc Frontend (Frontend Architecture)

Kiến trúc frontend sử dụng các công nghệ hiện đại giúp tối ưu hóa hiệu năng render, tổ chức các file logic sạch sẽ và giảm thiểu số lần tải lại dữ liệu không cần thiết.

### Quản Lý State (State Management Strategy)

Chúng ta kết hợp 3 tầng quản lý State phù hợp với từng loại dữ liệu:

```
┌────────────────────────────────────────────────────────┐
│ UI State (Zustand)                                     │
│  - Socket.IO connection status & Room states           │
│  - Game play states (Lives, Timers, Active input)      │
│  - Auth state (Current account details)                │
└──────────────────────────┬─────────────────────────────┘
                           ▼
┌────────────────────────────────────────────────────────┐
│ Server Data State (TanStack Query)                     │
│  - List of practice articles (Cached & auto-refetched)  │
│  - Leaderboard tables                                  │
│  - Personal word notebook data                         │
└──────────────────────────┬─────────────────────────────┘
                           ▼
┌────────────────────────────────────────────────────────┐
│ Micro UI State (React Context / Local State)           │
│  - Sidebar open/collapsed state                        │
│  - Audio Player volume popover state                   │
│  - Active tab selectors                                │
└────────────────────────────────────────────────────────┘
```

1. **Zustand (Global Client State)**:
   * Rất nhẹ, cập nhật state cực nhanh mà không gây re-render diện rộng.
   * *Nhiệm vụ:* Lưu trữ trạng thái kết nối Socket.IO, phòng game, thông tin vòng đấu nối từ hiện tại (mạng, thời gian còn lại, danh sách từ đã nối) và phiên đăng nhập của người dùng.
2. **TanStack Query / React Query (Server Cache State)**:
   * *Nhiệm vụ:* Quản lý toàn bộ dữ liệu fetch từ REST API (danh sách bài luyện, chi tiết bài luyện tập, bảng xếp hạng, lịch sử thi đấu).
   * *Lợi ích:* Tự động cache kết quả, giảm số lượng request thừa, hỗ trợ cơ chế tự động thử lại khi mất mạng (retry on reconnect) và quản lý trạng thái loading/error rất đồng bộ.
3. **React Context API (Layout/UI Theme State)**:
   * *Nhiệm vụ:* Quản lý các trạng thái giao diện đơn giản như ẩn/hiện Sidebar, trạng thái bật/tắt của các bảng cài đặt cấu hình trên trang.

### Cấu Trúc Thành Phần (Feature-Based Components Structure)

Ta quy hoạch mã nguồn frontend theo thư mục tính năng (**Feature-based**) để lập trình viên có thể dễ dàng tìm thấy tất cả mã nguồn liên quan đến một chức năng ở cùng một nơi:

```
src/
├── assets/                 # Các tệp tĩnh (hình ảnh, icons, âm thanh)
├── components/             # Các UI Components dùng chung cho toàn bộ dự án
│   │                       # (Button, Input, Badge, Dialog, Tooltip...)
│   └── ui/                 # Thiết lập các component cơ sở theo chuẩn Design System
├── features/               # Thư mục chứa các phân hệ tính năng lớn
│   ├── auth/               # Các trang đăng ký, đăng nhập và đổi mật khẩu
│   │   ├── components/     # RegisterForm.tsx, LoginForm.tsx
│   │   └── authService.ts  # Các hàm gọi API liên quan đến tài khoản
│   ├── practice/           # Tính năng Luyện gõ bài viết
│   │   ├── components/     # TypingArea.tsx, AudioPlayer.tsx, WordLookup.tsx
│   │   ├── hooks/          # useTypingEngine.ts, useAudio.ts
│   │   └── practiceApi.ts  # Hàm fetch chi tiết bài viết, lưu tiến trình
│   └── wordchain/          # Tính năng Game đấu Nối Từ
│       ├── components/     # LobbyScreen.tsx, GameScreen.tsx, ResultsScreen.tsx
│       ├── hooks/          # useGameSocket.ts (Quản lý kết nối Socket.IO)
│       └── wordchainApi.ts # API tra từ điển, bảng xếp hạng
├── pages/                  # Các Page Component đại diện cho các route chính
│   ├── ListPage.tsx
│   ├── CreatePage.tsx
│   ├── PracticePage.tsx
│   ├── WordChainPage.tsx
│   └── SettingsPage.tsx
├── routes/                 # Định nghĩa cây điều hướng và Router của ứng dụng
├── stores/                 # Nơi chứa các Zustand Store (useAuthStore, useGameStore)
└── utils/                  # Thư mục chứa các hàm tiện ích (textParser.ts, formatTime.ts)
```

### Cách Tổ Chức Gọi API (Service Layer)

* Sử dụng **Axios** để khởi tạo một instance dùng chung, tự động thiết lập `baseURL` và cấu hình `withCredentials: true` (để tự động gửi kèm HttpOnly Cookie).
* Thêm một Axios Request Interceptor để đọc `app:guestId` từ `localStorage` và đính kèm vào Header `X-Guest-Id` trước khi gửi đi.

```typescript
// src/services/apiClient.ts
import axios from 'axios';

export const apiClient = axios.create({
  baseURL: import.meta.env.VITE_API_URL || '/api',
  withCredentials: true, // Gửi kèm cookie JWT
});

apiClient.interceptors.request.use((config) => {
  const guestId = localStorage.getItem('app:guestId');
  if (guestId) {
    config.headers['X-Guest-Id'] = guestId;
  }
  return config;
});
```

---

## 5. Hạ Tầng & Quy Trình Triển Khai (Infrastructure & Deployment)

Quy hoạch hệ thống hạ tầng sử dụng công nghệ Containerization (**Docker**) để đảm bảo ứng dụng có thể chạy đồng bộ ở cả máy cá nhân (Local) và trên môi trường Cloud thực tế.

### Cấu Hình Dockerization

#### A. Dockerfile Cho Express Backend
```dockerfile
# Step 1: Build stage
FROM node:22-alpine AS builder
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY . .
RUN npm run build

# Step 2: Run stage
FROM node:22-alpine
WORKDIR /app
# Cài đặt FFmpeg và yt-dlp cần thiết cho pipeline AI
RUN apk add --no-cache ffmpeg python3 py3-pip && \
    ln -sf python3 /usr/bin/python
COPY package*.json ./
RUN npm ci --only=production
COPY --from=builder /app/dist ./dist
EXPOSE 3001
CMD ["node", "dist/index.js"]
```

#### B. Dockerfile Cho Game Server (Bun)
```dockerfile
FROM oven/bun:1.3-alpine
WORKDIR /app
COPY package.json bun.lock ./
RUN bun install --frozen-lockfile
COPY . .
EXPOSE 3003
CMD ["bun", "src/index.ts"]
```

#### C. File Cấu Hình Docker Compose Cho Môi Trường Local (`docker-compose.yml`)
```yaml
version: '3.8'

services:
  postgres:
    image: postgres:15-alpine
    container_name: database_postgres
    ports:
      - "5432:5432"
    environment:
      POSTGRES_USER: dev_user
      POSTGRES_PASSWORD: dev_password123
      POSTGRES_DB: learning_platform
    volumes:
      - pgdata:/var/lib/postgresql/data

  minio:
    image: quay.io/minio/minio
    container_name: object_storage_minio
    ports:
      - "9000:9000"
      - "9001:9001"
    environment:
      MINIO_ROOT_USER: minioadmin
      MINIO_ROOT_PASSWORD: minioadmin123
    volumes:
      - miniodata:/data
    command: server /data --console-address ":9001"

  backend:
    build: ./server
    container_name: express_backend
    ports:
      - "3001:3001"
    environment:
      - PORT=3001
      - DATABASE_URL=postgresql://dev_user:dev_password123@postgres:5432/learning_platform
      - MINIO_ENDPOINT=minio
      - MINIO_PORT=9000
      - MINIO_ACCESS_KEY=minioadmin
      - MINIO_SECRET_KEY=minioadmin123
      - GROQ_API_KEY=${GROQ_API_KEY}
    depends_on:
      - postgres
      - minio

  game-server:
    build: ./mini-services/game-server
    container_name: socket_game_server
    ports:
      - "3003:3003"
    environment:
      - PORT=3003
      - BACKEND_INTERNAL_URL=http://backend:3001
    depends_on:
      - backend

volumes:
  pgdata:
  miniodata:
```

### Lộ Trình Tích Hợp Các Dịch Vụ Cloud (Production Deployment Roadmap)

Khi đưa ứng dụng lên môi trường Production thực tế, khuyến nghị chuyển đổi các dịch vụ nội bộ (MinIO, Postgres cục bộ) sang các dịch vụ đám mây (Managed Services) để tối ưu độ ổn định:

```
                  ┌──────────────────────────────┐
                  │   Frontend: Vercel / Netlify │
                  └──────────────┬───────────────┘
                                 │ HTTPS / WebSockets
                                 ▼
                         ┌──────────────┐
                         │ Caddy / Nginx│
                         └───────┬──────┘
                                 │
            ┌────────────────────┴────────────────────┐
            ▼ /api                                    ▼ /socket.io
┌──────────────────────────────┐          ┌──────────────────────────────┐
│ Express Backend (Render/VPS) │          │ Bun Game Server (Render/VPS) │
└──────────┬──────────────┬────┘          └──────────────────────────────┘
           │              │
           │ S3 API       │ Postgres Connection
           ▼              ▼
┌───────────────────┐    ┌───────────────────┐
│Cloudflare R2/S3   │    │Supabase/Neon DB   │
│(Object Storage)   │    │(Managed Postgres) │
└───────────────────┘    └───────────────────┘
```

1. **Database**: 
   * *Đề xuất:* Sử dụng **Supabase** hoặc **Neon DB** bản Cloud.
   * *Lý do:* Cung cấp sẵn cơ chế Connection Pooling (như PgBouncer) giúp quản lý hàng nghìn kết nối đồng thời từ backend mà không làm quá tải RAM của DB.
2. **Object Storage**:
   * *Đề xuất:* Sử dụng **Cloudflare R2** thay thế cho MinIO local.
   * *Lý do:* R2 tương thích hoàn toàn với S3 API nhưng điểm vượt trội là **không tính phí băng thông tải dữ liệu ra ngoài (Zero Egress Fees)**. Điều này cực kỳ tiết kiệm chi phí đối với hệ thống chứa nhiều tệp âm thanh nghe/gõ có dung lượng lớn.
3. **Backend & Game Server Hosting**:
   * *Đề xuất:* Sử dụng VPS riêng của **DigitalOcean** (được quản lý qua Docker Compose) hoặc dịch vụ PaaS như **Render** / **Fly.io**.
   * *Lý do:* Bun Game Server sử dụng WebSockets nên đòi hỏi máy chủ lưu trữ phải giữ kết nối liên tục (Stateful). Fly.io và Render đều hỗ trợ rất tốt cơ chế WebSocket này với độ trễ tối thiểu.
4. **Frontend Hosting**:
   * *Đề xuất:* Triển khai tĩnh trên **Vercel** hoặc **Netlify**.
   * *Lý do:* Hoàn toàn miễn phí cho các dự án phi thương mại, tự động tối ưu hóa tốc độ tải trang thông qua mạng lưới CDN toàn cầu.
5. **Reverse Proxy (Gateway)**:
   * *Đề xuất:* Sử dụng **Caddy Server** làm cổng gateway duy nhất ở cổng `:80`/`:443`.
   * *Cấu hình Caddyfile mẫu:*
     ```caddy
     example.com {
         # Frontend
         root * /var/www/frontend/dist
         file_server
         try_files {path} /index.html

         # Backend Express REST API
         handle /api/* {
             reverse_proxy localhost:3001
         }

         # Bun Game Server Socket.IO
         handle /socket.io/* {
             reverse_proxy localhost:3003
         }
     }
     ```

---

## 6. Lộ Trình Phát Triển & Thứ Tự Ưu Tiên (Prioritization Roadmap)

Để tránh bị quá tải thông tin và dàn trải nguồn lực, kế hoạch phát triển dự án được chia làm 3 giai đoạn rõ ràng:

### Giai Đoạn 1: Hoàn Thiện MVP & Bảo Mật Lõi (Thời gian dự kiến: 2-3 tuần)
*Tập trung vào việc sửa chữa lỗi kiến trúc hiện tại, vá lỗ hổng bảo mật và đồng bộ hai module.*

* [ ] **Đồng bộ hóa User Identity**:
  * Tích hợp Guest ID (cuid) chung từ localStorage cho cả hai module Articles Practice và Word Chain.
* [ ] **Bảo mật và Quyền sở hữu (Ownership)**:
  * Đóng quyền public-read của MinIO, chuyển toàn bộ việc tải file âm thanh qua endpoint Audio Proxy (`/api/audio/*`).
  * Thêm middleware kiểm tra quyền sở hữu đối với các API tác động đến DB (xóa bài luyện tập, xem lịch sử đấu cá nhân).
  * Đặt chuỗi bảo mật thật cho API lưu kết quả trận đấu `matches/save`.
* [ ] **Chuẩn hóa lỗi và Namespace API**:
  * Chuyển tất cả API về hai namespace chính: `/api/practice/*` và `/api/wordchain/*`.
  * Viết middleware tự động chuẩn hóa định dạng lỗi thành `{ error: { code, message } }`.
* [ ] **Thiết lập Testing Framework**:
  * Cài đặt Vitest cho cả frontend và backend.
  * Viết unit test cho các logic cốt lõi: phân tích văn bản (`textParser`), tính điểm RP, tính toán WPM/Accuracy.

### Giai Đoạn 2: Trải Nghiệm Học Tập & Tài Khoản (Thời gian dự kiến: 3-4 tuần)
*Tập trung nâng cao trải nghiệm học tập, chuyển từ cơ chế Guest lên tài khoản chính thức.*

* [ ] **Hệ thống Tài Khoản Chính Thức (Auth Flow)**:
  * Hoàn thiện giao diện Đăng ký, Đăng nhập, Đổi mật khẩu.
  * Thêm tính năng "Liên kết tài khoản": Khi người dùng đăng ký tài khoản chính thức, hệ thống sẽ gán `account_id` vào `profile` dạng guest cũ của họ để bảo lưu điểm RP và lịch sử.
* [ ] **Sổ Tay Từ Vựng Cá Nhân (Vocabulary Notebook)**:
  * Thiết kế màn hình "Sổ tay từ vựng" để liệt kê tất cả các từ vựng người dùng đã click tra nghĩa trong quá trình chơi game hoặc luyện gõ.
  * Cho phép người dùng học từ mới qua thẻ ghi nhớ (Flashcard) lật hai mặt.
* [ ] **Chế độ Luyện Từ Sai (Wrong Words Practice)**:
  * Lưu trữ danh sách các từ gõ sai của người dùng sau mỗi bài luyện.
  * Cho phép khởi tạo một bài luyện tập gõ mới chứa danh sách các câu có chứa các từ bị gõ sai đó để ôn tập lại.
* [ ] **Bảng Xếp Hạng & Dynamic ELO**:
  * Cải tiến hệ thống tính điểm hạng của game nối từ từ dạng cộng/trừ điểm cố định sang thuật toán tính điểm Elo động dựa trên chênh lệch cấp hạng giữa các đối thủ.

### Giai Đoạn 3: Tối Ưu Hóa & Quy Mô (Thời gian dự kiến: 2-3 tuần)
*Tập trung vào hiệu năng, nâng cấp công nghệ và mở rộng nền tảng.*

* [ ] **Nâng cấp Hệ Sinh Thái Công Nghệ**:
  * Nâng cấp Node.js lên bản 22.12+.
  * Nâng cấp Vite lên bản mới nhất, React lên phiên bản 19 và Tailwind CSS lên phiên bản 4 để tăng tốc độ biên dịch mã nguồn và tối ưu dung lượng gói build.
* [ ] **Hỗ trợ Chạy Offline (PWA - Progressive Web App)**:
  * Thiết lập service worker để cache ứng dụng frontend và cho phép mở app ngay cả khi không có kết nối Internet.
  * Hỗ trợ lưu trữ tạm thời kết quả gõ phím vào LocalStorage và tự động đồng bộ lên server khi thiết bị trực tuyến trở lại.
* [ ] **Bảng Thống Kê Học Tập Trực Quan (Analytics Dashboard)**:
  * Vẽ các biểu đồ trực quan biểu thị thời gian luyện tập mỗi ngày, sự tiến bộ về tốc độ gõ (WPM) và số lượng từ vựng mới tích lũy được theo thời gian (sử dụng Chart.js hoặc Recharts).

---

## 7. Các Lệnh Vận Hành Dự Án Nhanh (Quick Start Commands)

Dành cho lập trình viên để chạy thử nghiệm và kiểm thử hệ thống cục bộ:

```bash
# 1. Chạy các hạ tầng phụ thuộc bằng Docker (PostgreSQL & MinIO)
docker run -d -p 5432:5432 --name database_postgres -e POSTGRES_USER=dev_user -e POSTGRES_PASSWORD=dev_password123 -e POSTGRES_DB=learning_platform postgres:15-alpine
docker run -d -p 9000:9000 -p 9001:9001 --name object_storage_minio -e MINIO_ROOT_USER=minioadmin -e MINIO_ROOT_PASSWORD=minioadmin123 quay.io/minio/minio server /data --console-address ":9001"

# 2. Khởi chạy Backend Express
cd server
npm install
npm run dev

# 3. Khởi chạy Game Server (Bun)
cd mini-services/game-server
bun install
bun run dev

# 4. Khởi chạy Frontend React (Vite)
cd ../..
npm install
npm run dev

# 5. Chạy kiểm thử tự động (Unit Test)
npm run test
```

---

## 8. Kết Luận & Hành Động Tiếp Theo
> [!IMPORTANT]
> **Các bước cần thực hiện ngay lập tức để định hướng lại dự án:**
> 1. Áp dụng file SQL migration `003_add_guest_id.sql` để đưa `guest_id` làm khóa ngoại liên kết quyền sở hữu bài viết và cấu trúc lại bảng `users` thành `profiles`.
> 2. Cấu hình lại MinIO bucket ở chế độ private và sửa đổi đường dẫn gọi file âm thanh ở client về endpoint proxy `/api/audio/*`.
> 3. Tổ chức lại cấu trúc thư mục backend và frontend theo dạng **Modular MVC** và **Feature-based** như đề xuất ở trên để loại bỏ hoàn toàn sự lộn xộn của dự án.
