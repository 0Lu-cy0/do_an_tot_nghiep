# Cấu Trúc Cơ Sở Dữ Liệu (PostgreSQL Database Schema)

Dưới đây là sơ đồ quan hệ thực thể (ER Diagram) và thông tin cấu trúc chi tiết của tất cả các bảng trong cơ sở dữ liệu dự án của bạn.

---

## 1. Sơ đồ Quan hệ Thực thể (Entity-Relationship Diagram)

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
        text id PK
        varchar display_name
        varchar avatar
        integer rp
        integer wins
        integer best_streak
        integer total_words
        timestamptz created_at
        timestamptz updated_at
        uuid account_id FK
    }

    practice_articles {
        uuid id PK
        text title
        text audio_url
        timestamptz created_at
        text guest_id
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

    jobs {
        uuid id PK
        varchar status
        uuid article_id
        text error_message
        timestamptz created_at
        timestamptz updated_at
    }

    matches {
        text id PK
        varchar mode
        varchar room_code
        jsonb word_chain
        timestamptz started_at
        timestamptz ended_at
    }

    match_participants {
        text id PK
        text match_id FK
        text user_id FK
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
        text user_id FK
        varchar word FK
        timestamptz added_at
    }

    accounts ||--o{ password_reset_tokens : "has"
    accounts ||--o| profiles : "has"
    practice_articles ||--o{ segments : "contains"
    matches ||--o{ match_participants : "has"
    profiles ||--o{ match_participants : "participates"
    profiles ||--o{ user_vocabulary : "saves"
    word_definitions ||--o{ user_vocabulary : "defines"
```

---

## 2. Chi tiết các bảng (Table Schema Details)

### 2.1 Bảng `accounts` (Tài khoản người dùng đăng ký)
Lưu trữ thông tin xác thực chính của tài khoản (email/mật khẩu).
- **Khóa chính**: `id`
- **Khóa duy nhất**: `email`

| Tên Cột | Kiểu Dữ Liệu | Ràng Buộc | Mô tả |
| :--- | :--- | :--- | :--- |
| `id` | `UUID` | `PRIMARY KEY`, Default `gen_random_uuid()` | ID duy nhất của tài khoản đăng ký. |
| `email` | `CITEXT` | `UNIQUE NOT NULL` | Email (không phân biệt chữ hoa/thường). |
| `password_hash` | `TEXT` | `NOT NULL` | Hash mật khẩu (Argon2). |
| `display_name` | `TEXT` | `NOT NULL` | Tên hiển thị người dùng đăng ký. |
| `avatar` | `TEXT` | `NULL` | Đường dẫn ảnh đại diện hoặc icon đại diện. |
| `created_at` | `TIMESTAMPTZ` | `NOT NULL DEFAULT now()` | Thời gian tạo tài khoản. |
| `updated_at` | `TIMESTAMPTZ` | `NOT NULL DEFAULT now()` | Thời gian cập nhật gần nhất. |

### 2.2 Bảng `profiles` (Hồ sơ học tập / Game Word Chain)
Chứa thông tin game và học tập (guest hoặc tài khoản đã liên kết).
- **Khóa chính**: `id` (sử dụng CUID được sinh ở client)
- **Khóa ngoại**: `account_id` tham chiếu `accounts(id)` ON DELETE CASCADE
- **Chỉ mục**: `idx_profiles_account_id` (Unique trên `account_id` nếu không NULL)

| Tên Cột | Kiểu Dữ Liệu | Ràng Buộc | Mô tả |
| :--- | :--- | :--- | :--- |
| `id` | `TEXT` | `PRIMARY KEY` | CUID (được lưu ở localStorage của Client). |
| `display_name` | `VARCHAR(32)` | `NOT NULL` | Tên hiển thị trong game/hệ thống. |
| `avatar` | `VARCHAR(16)` | `NULL` | Emoji đại diện người dùng. |
| `rp` | `INTEGER` | `NOT NULL DEFAULT 0` | Rank points (điểm hạng). Lớn hơn hoặc bằng 0. |
| `wins` | `INTEGER` | `NOT NULL DEFAULT 0` | Tổng số trận thắng. |
| `best_streak` | `INTEGER` | `NOT NULL DEFAULT 0` | Chuỗi thắng dài nhất. |
| `total_words` | `INTEGER` | `NOT NULL DEFAULT 0` | Tổng số từ đã chơi hợp lệ. |
| `created_at` | `TIMESTAMPTZ` | `NOT NULL DEFAULT now()` | Thời gian tạo hồ sơ. |
| `updated_at` | `TIMESTAMPTZ` | `NOT NULL DEFAULT now()` | Thời gian cập nhật hồ sơ. |
| `account_id` | `UUID` | `REFERENCES accounts(id)` | Liên kết với tài khoản đăng ký (NULL đối với Guest). |

### 2.3 Bảng `password_reset_tokens` (Token khôi phục mật khẩu)
Quản lý các yêu cầu đổi mật khẩu qua email.
- **Khóa chính**: `id`
- **Khóa ngoại**: `account_id` tham chiếu `accounts(id)` ON DELETE CASCADE

| Tên Cột | Kiểu Dữ Liệu | Ràng Buộc | Mô tả |
| :--- | :--- | :--- | :--- |
| `id` | `UUID` | `PRIMARY KEY`, Default `gen_random_uuid()` | ID của Token. |
| `account_id` | `UUID` | `NOT NULL REFERENCES accounts(id)` | Tài khoản yêu cầu khôi phục. |
| `token_hash` | `TEXT` | `NOT NULL` | Hash của token gửi qua email. |
| `expires_at` | `TIMESTAMPTZ` | `NOT NULL` | Thời gian hết hạn của token. |
| `used_at` | `TIMESTAMPTZ` | `NULL` | Thời gian token được sử dụng để đổi mật khẩu. |
| `created_at` | `TIMESTAMPTZ` | `NOT NULL DEFAULT now()` | Thời gian yêu cầu đổi mật khẩu. |

### 2.4 Bảng `practice_articles` (Bài luyện nghe / Dictation)
- **Khóa chính**: `id`

| Tên Cột | Kiểu Dữ Liệu | Ràng Buộc | Mô tả |
| :--- | :--- | :--- | :--- |
| `id` | `UUID` | `PRIMARY KEY` | ID duy nhất bài luyện. |
| `title` | `TEXT` | `NOT NULL` | Tiêu đề của bài viết luyện tập. |
| `audio_url` | `TEXT` | `NOT NULL` | URL dẫn tới tệp âm thanh đầy đủ. |
| `created_at` | `TIMESTAMPTZ` | `NOT NULL DEFAULT now()` | Thời gian tải lên bài luyện tập. |
| `guest_id` | `TEXT` | `NULL` | CUID của Guest tải bài luyện tập lên. |

### 2.5 Bảng `segments` (Các phân đoạn hội thoại/câu trong bài nghe)
- **Khóa chính**: `id`
- **Khóa ngoại**: `article_id` tham chiếu `practice_articles(id)` ON DELETE CASCADE

| Tên Cột | Kiểu Dữ Liệu | Ràng Buộc | Mô tả |
| :--- | :--- | :--- | :--- |
| `id` | `VARCHAR(50)` | `PRIMARY KEY` | ID duy nhất của phân đoạn. |
| `article_id` | `UUID` | `NOT NULL REFERENCES practice_articles(id)` | Bài luyện tập chứa phân đoạn này. |
| `start_time` | `FLOAT` | `NOT NULL` | Thời gian bắt đầu trong file audio (giây). |
| `end_time` | `FLOAT` | `NOT NULL` | Thời gian kết thúc trong file audio (giây). |
| `text` | `TEXT` | `NOT NULL` | Đoạn text tiếng Anh nguyên bản cần viết. |
| `translation` | `TEXT` | `NOT NULL` | Bản dịch tiếng Việt của phân đoạn. |
| `audio_clip_url` | `TEXT` | `NULL` | URL file audio cắt riêng cho phân đoạn. |
| `sort_order` | `INT` | `NOT NULL` | Thứ tự hiển thị/phát âm thanh của câu. |

### 2.6 Bảng `jobs` (Hàng đợi xử lý tách âm thanh / AI transcript)
- **Khóa chính**: `id`

| Tên Cột | Kiểu Dữ Liệu | Ràng Buộc | Mô tả |
| :--- | :--- | :--- | :--- |
| `id` | `UUID` | `PRIMARY KEY` | ID tiến trình xử lý. |
| `status` | `VARCHAR(20)` | `NOT NULL DEFAULT 'processing'` | Trạng thái: `'processing'`, `'completed'`, `'failed'`. |
| `article_id` | `UUID` | `NULL` | ID bài viết đích sau khi tạo thành công. |
| `error_message` | `TEXT` | `NULL` | Chi tiết lỗi nếu trạng thái là `'failed'`. |
| `created_at` | `TIMESTAMPTZ` | `NOT NULL DEFAULT NOW()` | Thời điểm bắt đầu xử lý. |
| `updated_at` | `TIMESTAMPTZ` | `NOT NULL DEFAULT NOW()` | Thời điểm cập nhật trạng thái gần nhất. |

### 2.7 Bảng `matches` (Lịch sử trận đấu nối từ - Word Chain)
- **Khóa chính**: `id`

| Tên Cột | Kiểu Dữ Liệu | Ràng Buộc | Mô tả |
| :--- | :--- | :--- | :--- |
| `id` | `TEXT` | `PRIMARY KEY` | CUID của trận đấu. |
| `mode` | `VARCHAR(16)` | `NOT NULL` | Chế độ: `'solo_rank'`, `'custom_room'`, `'vocab_practice'`. |
| `room_code` | `VARCHAR(6)` | `NULL` | Mã phòng (nếu chơi phòng tùy chỉnh). |
| `word_chain` | `JSONB` | `NOT NULL` | Danh sách các từ đã chơi sắp xếp theo thứ tự. |
| `started_at` | `TIMESTAMPTZ` | `NOT NULL` | Thời điểm bắt đầu trận đấu. |
| `ended_at` | `TIMESTAMPTZ` | `NOT NULL` | Thời điểm kết thúc trận đấu. |

### 2.8 Bảng `match_participants` (Chi tiết người chơi tham gia trận đấu)
- **Khóa chính**: `id`
- **Khóa ngoại**: 
  - `match_id` tham chiếu `matches(id)` ON DELETE CASCADE
  - `user_id` tham chiếu `profiles(id)`
- **Ràng buộc**: `UNIQUE(match_id, user_id)` (Mỗi người chơi chỉ có một kết quả duy nhất trong trận đấu)

| Tên Cột | Kiểu Dữ Liệu | Ràng Buộc | Mô tả |
| :--- | :--- | :--- | :--- |
| `id` | `TEXT` | `PRIMARY KEY` | ID bản ghi. |
| `match_id` | `TEXT` | `NOT NULL REFERENCES matches(id)` | Trận đấu tham gia. |
| `user_id` | `TEXT` | `REFERENCES profiles(id)` | ID của người chơi (NULL nếu là bot). |
| `is_bot` | `BOOLEAN` | `NOT NULL DEFAULT false` | Xác định đối thủ có phải robot không. |
| `placement` | `INTEGER` | `NOT NULL` | Vị trí xếp hạng trong trận đấu (1 - 5). |
| `rp_before` | `INTEGER` | `NULL` | Điểm RP trước trận. |
| `rp_delta` | `INTEGER` | `NULL` | Điểm số thay đổi (RP cộng thêm hoặc bị trừ). |
| `rp_after` | `INTEGER` | `NULL` | Điểm RP sau khi áp dụng kết quả. |
| `words_count` | `INTEGER` | `NOT NULL DEFAULT 0` | Số từ hợp lệ người này chơi trong trận đấu. |

### 2.9 Bảng `word_definitions` (Bộ nhớ đệm tra cứu từ điển)
- **Khóa chính**: `word`

| Tên Cột | Kiểu Dữ Liệu | Ràng Buộc | Mô tả |
| :--- | :--- | :--- | :--- |
| `word` | `VARCHAR(64)` | `PRIMARY KEY` | Từ vựng dạng thô viết thường. |
| `phonetic` | `VARCHAR(64)` | `NULL` | Phiên âm IPA. |
| `audio_url` | `TEXT` | `NULL` | File âm thanh phát âm từ vựng. |
| `definitions` | `JSONB` | `NOT NULL` | Mảng các định nghĩa: `[{pos, meaning_en, meaning_vi, example}]`. |
| `source` | `VARCHAR(16)` | `NOT NULL DEFAULT 'dictionaryapi'` | Nguồn dữ liệu tra cứu. |
| `cached_at` | `TIMESTAMPTZ` | `NOT NULL DEFAULT now()` | Thời gian lưu cache từ vựng. |

### 2.10 Bảng `user_vocabulary` (Sổ tay từ vựng cá nhân)
Lưu trữ các từ đã lưu để ôn tập/flashcard.
- **Khóa chính**: `id`
- **Khóa ngoại**:
  - `user_id` tham chiếu `profiles(id)` ON DELETE CASCADE
  - `word` tham chiếu `word_definitions(word)`
- **Ràng buộc**: `UNIQUE(user_id, word)` (Mỗi từ chỉ lưu một lần trong sổ tay của một người dùng)

| Tên Cột | Kiểu Dữ Liệu | Ràng Buộc | Mô tả |
| :--- | :--- | :--- | :--- |
| `id` | `TEXT` | `PRIMARY KEY` | ID bản ghi sổ tay. |
| `user_id` | `TEXT` | `NOT NULL REFERENCES profiles(id)` | Chủ sở hữu sổ tay từ vựng. |
| `word` | `VARCHAR(64)` | `NOT NULL REFERENCES word_definitions(word)` | Từ vựng được lưu. |
| `added_at` | `TIMESTAMPTZ` | `NOT NULL DEFAULT now()` | Thời điểm thêm vào sổ tay. |
