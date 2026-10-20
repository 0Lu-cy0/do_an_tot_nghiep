# Đặc tả kỹ thuật — Module "Nối Từ" (Word Chain)
### Tích hợp vào hệ thống Articles Practice hiện có

| | |
|---|---|
| **Phiên bản** | 1.1 |
| **Ngày** | 2026-07-04 (v1.1 bổ sung Acceptance Criteria, Risk Analysis, Architecture/State Diagram, Security mở rộng, Data Dictionary, Traceability Matrix) |
| **Hệ thống nền** | Articles Practice (Vite + React 18 + Express + PostgreSQL) |
| **Module tích hợp** | Nối Từ & Học Từ Mới (Next.js + Socket.IO — port sang) |
| **Chiến lược tích hợp** | Additive-only — không sửa/xóa code, route, bảng DB đã hoạt động của Articles Practice |

---

## 1. Introduction

### 1.1 Purpose

Tài liệu này đặc tả chi tiết toàn bộ chức năng, dữ liệu, API và giao diện của module **Nối Từ** để đội phát triển tích hợp vào ứng dụng **Articles Practice** đang chạy ổn định trong production. Tài liệu dùng làm nguồn tham chiếu duy nhất (single source of truth) khi implement, review code và viết test, thay thế việc phải đọc lại toàn bộ codebase Next.js gốc của Nối Từ.

Mục tiêu cụ thể:
- Chuẩn hoá lại các quyết định đã chốt ở dự án gốc (rank/RP, luật chơi, cache dictionary...) thành yêu cầu có thể kiểm chứng.
- Xác định rõ ranh giới giữa code cũ (không đụng) và code mới (thêm vào) để tránh hồi quy (regression) trên pipeline luyện gõ đang chạy.
- Làm cơ sở cho kế hoạch test, deploy và rollback.

### 1.2 Scope

**Trong phạm vi (in-scope) — port nguyên trạng từ bản Next.js, giữ nguyên hành vi:**

| Nhóm | Chức năng |
|---|---|
| Gameplay | Solo Rank (matchmaking + RP), Custom Room (mã 6 ký tự), Vocab Practice (không rank) |
| Học từ vựng | Word Hover Dictionary (EN + AI dịch VI + IPA + audio + ví dụ), 3 đoạn Luyện đọc mẫu |
| Xã hội | Chat global + room, moderation (lọc từ khoá, validate tên hiển thị) |
| Tiến trình | Rank/RP (7 hạng × 4 cấp), Hồ sơ cá nhân (stats, lịch sử 20 ván), Bảng xếp hạng top 20 |
| Điều hướng | Mục "Nối Từ" mới trong sidebar Articles Practice, sub-nav 4 màn hình con |

**Ngoài phạm vi (out-of-scope, v1):** flashcard/ôn tập từ vựng cá nhân, cửa hàng trang phục, đa ngôn ngữ UI, huy hiệu/title chat, hệ thống tài khoản thật (email/OAuth), đồng bộ đa thiết bị, PWA/offline, dark mode, ELO rating. Các mục này liệt kê chi tiết ở mục 14.

**Ràng buộc bắt buộc:** không `ALTER`/`DROP` bảng `jobs`, `practice_articles`, `segments`; không sửa các route hiện có trong `practice.route.ts`, `pipeline.route.ts`; không đổi cấu trúc `Sidebar.tsx` hiện tại ngoài việc thêm 1 item menu.

### 1.3 Definitions

| Thuật ngữ | Ý nghĩa |
|---|---|
| RP (Rank Points) | Điểm tích lũy quyết định hạng của người chơi, tăng/giảm sau mỗi ván Solo Rank |
| Tier / Rank | 1 trong 7 hạng: Đồng, Bạc, Vàng, Bạch Kim, Kim Cương, Cao Thủ, Thách Đấu — mỗi hạng có 4 cấp (IV → I), trừ Thách Đấu |
| Lives (mạng) | Số lần được sai luật trong 1 ván, mặc định 3, mất dần, không cộng lại |
| Turn (lượt) | Khoảng thời gian 1 người chơi phải nhập từ hợp lệ (10s Solo/Custom, 15s Vocab Practice) |
| Room code | Mã 6 ký tự dùng để tạo/tham gia Custom Room |
| Guest ID | Định danh ẩn danh lưu tại `localStorage`, dạng `cuid`, không cần đăng nhập thật |
| Lemmatization | Chuẩn hoá từ về dạng gốc (ví dụ running → run) — **không áp dụng** trong module này |
| Cache hit/miss | Từ đã/chưa có bản dịch lưu trong bảng `word_definitions` |

---

## 2. Business Requirements

- **BR-01**: Tăng thời gian sử dụng app (session time) bằng cách bổ sung một chế độ giải trí có tính gắn kết (rank, bảng xếp hạng) bên cạnh luyện gõ chữ đơn thuần.
- **BR-02**: Tận dụng lại hạ tầng học từ vựng (tra nghĩa khi hover) để tạo giá trị học tập kép: luyện gõ + mở rộng vốn từ qua trò chơi.
- **BR-03**: Không được làm giảm độ ổn định, hiệu năng hay trải nghiệm của luồng luyện gõ hiện tại — mọi thay đổi phải là bổ sung (additive), có thể tắt hoàn toàn (feature flag) nếu cần.
- **BR-04**: Chi phí vận hành thêm (AI dịch từ, hạ tầng realtime) phải kiểm soát được qua cơ chế cache và rate limit đã được validate ở bản gốc.
- **BR-05**: Người dùng không cần tạo tài khoản mới — tái sử dụng khái niệm "khách" (guest) tương thích với mô hình `localStorage` đã dùng ở Articles Practice.

---

## 3. Functional Requirements

| ID | Yêu cầu | Priority | Nguồn gốc quyết định |
|---|---|---|---|
| FR-01 | Hệ thống cấp một Guest ID (`cuid`) lưu tại `localStorage` key `wordchain:dbId` khi người dùng vào module Nối Từ lần đầu | P0 | Mục 8 (Quyết định đã chốt) |
| FR-02 | Lobby hiển thị 3 lựa chọn chế độ: Solo Rank, Tạo/Vào phòng riêng, Học từ mới (Vocab Practice) | P0 | Mục 3 |
| FR-03 | Solo Rank: matchmaking tối đa 5 người/phòng, bot lấp chỗ trống nếu không đủ; ván có 3 mạng, 10s/lượt, 3 lần hint/ván | P0 | Mục 3, 8 |
| FR-04 | Hint hiển thị 2 từ hợp lệ, **không trừ mạng, không trừ RP** khi dùng | P1 | Mục 8 |
| FR-05 | Người chơi sai luật (từ không hợp lệ, hết giờ) → mất 1 mạng, được nhập lại lượt mới với timer mới; loại khỏi ván khi hết 3 mạng | P0 | Mục 8 |
| FR-06 | Kết thúc ván, tính RP theo bảng cố định: #1 +30, #2 +15, #3 +5, #4 −5, #5 −15; RP floor = 0 (không âm) | P0 | Mục 8 |
| FR-07 | Custom Room: tạo phòng nhận mã 6 ký tự, người khác vào bằng mã; chỉ host được bấm Start; bot lấp chỗ trống khi start nếu thiếu người; **không tính RP** | P1 | Mục 3, 8 |
| FR-08 | Vocab Practice: 1 người chơi thật + 4 bot, 15s/lượt, không tính RP | P1 | Mục 8 |
| FR-09 | Word Hover Dictionary: hover (desktop) / tap (mobile) vào từ tiếng Anh bất kỳ trong ván hoặc bài luyện đọc → popup gồm định nghĩa EN, dịch AI sang VI, IPA, audio phát âm, ví dụ câu | P0 | Mục 3 |
| FR-10 | Tra từ **không lemmatize** — tra đúng nguyên dạng xuất hiện (running ≠ run), cache theo raw word form | P0 | Mục 8 |
| FR-11 | Cache hit trả kết quả ngay, bỏ qua rate limit; cache miss mới áp rate limit trước khi gọi Free Dictionary API + AI dịch | P1 | Mục 8 |
| FR-12 | Chat gồm 2 kênh: Global (toàn hệ thống, hiển thị ở Lobby) và Room (trong ván/phòng); có filter từ khoá và validate tên hiển thị trước khi gửi | P1 | Mục 3 |
| FR-13 | Hồ sơ cá nhân hiển thị: rank hiện tại + progress bar RP, tổng ván thắng, chuỗi thắng dài nhất, tổng số từ đã nối đúng, lịch sử 20 ván gần nhất | P1 | Mục 3 |
| FR-14 | Bảng xếp hạng hiển thị top 20 theo RP toàn hệ thống + vị trí của người chơi hiện tại (nếu ngoài top 20) | P2 | Mục 3 |
| FR-15 | 3 đoạn văn luyện đọc mẫu, mỗi từ trong đoạn văn dùng chung component Hover Dictionary như trong ván đấu | P2 | Mục 3 |
| FR-16 | NavBar con của module (Sảnh chờ / Luyện đọc / Phòng riêng / Hồ sơ) tự ẩn khi đang trong ván đấu | P2 | Mục 3 |
| FR-17 | Kết quả ván hiển thị: RP trước/sau/delta (nếu Solo Rank), vị trí xếp hạng ván, recap toàn bộ chuỗi từ đã nối | P1 | Mục 3 |

**Chú giải Priority:** P0 = phải có để module hoạt động được (MVP tối thiểu); P1 = quan trọng cho trải nghiệm đầy đủ, có thể lùi 1 sprint nếu cần; P2 = có thể cắt tạm nếu áp lực thời gian, không ảnh hưởng gameplay cốt lõi.

### 3.1 Acceptance Criteria (Given / When / Then)

Tiêu chí PASS/FAIL cho các FR có logic nghiệp vụ quan trọng nhất (P0):

**AC-FR03 — Matchmaking Solo Rank**
- Given người chơi đã có Guest ID và bấm "Solo Rank"
- When số người trong hàng chờ đạt 5 hoặc hết thời gian ghép tối đa
- Then ván bắt đầu với đúng 5 "player slot" (người thật + bot lấp chỗ trống), mỗi người có đúng 3 mạng và timer lượt là 10s
- FAIL nếu: ván bắt đầu với số slot ≠ 5, hoặc mạng khởi tạo ≠ 3

**AC-FR05 — Trừ mạng khi sai luật**
- Given người chơi đang trong lượt của mình, còn ≥1 mạng
- When nhập từ không hợp lệ (không nối được ký tự cuối, từ không có trong wordlist, hoặc hết 10s không nhập) 
- Then mạng giảm đúng 1, lượt được lặp lại cho chính người chơi đó với deadline mới, không chuyển sang người kế tiếp
- FAIL nếu: mạng giảm quá 1 lần cho 1 lỗi, hoặc lượt bị chuyển sai người

**AC-FR06 — Tính RP cuối ván (Solo Rank)**
- Given ván Solo Rank kết thúc với đủ kết quả placement 1–5
- When server tính RP delta
- Then áp đúng bảng +30/+15/+5/−5/−15 theo placement, và `rp_after = max(0, rp_before + delta)`
- FAIL nếu: RP sau ván < 0, hoặc delta không khớp bảng cố định

**AC-FR09/FR10 — Tra từ điển không lemmatize**
- Given người chơi hover vào từ "running" xuất hiện trong ván
- When gọi `GET /api/wordchain/words/lookup?word=running`
- Then kết quả trả về cache/tra đúng key `"running"` (không tự động chuyển thành `"run"`), và lần tra lại từ `"running"` sau đó phải là cache hit
- FAIL nếu: hệ thống lemmatize về `"run"` trước khi tra hoặc lưu cache

**AC-FR11 — Cache-first & rate limit**
- Given từ `X` đã có trong `word_definitions`
- When gọi lookup từ `X` lần thứ N (N ≥ 2)
- Then trả kết quả ngay từ cache, **không** tính vào bộ đếm rate limit
- FAIL nếu: cache hit vẫn bị chặn bởi rate limit, hoặc cache miss được lookup mà không qua rate limit check

---

## 4. Non-functional Requirements

| ID | Loại | Yêu cầu |
|---|---|---|
| NFR-01 | Hiệu năng realtime | Độ trễ round-trip Socket.IO cho một lượt nhập từ ≤ 150ms trong điều kiện mạng nội bộ/LAN test |
| NFR-02 | Cách ly lỗi | Game-server (Bun/Socket.IO) crash không được làm sập backend Express chính (pipeline luyện gõ) — 2 tiến trình độc lập |
| NFR-03 | Không hồi quy | Toàn bộ checklist hồi quy ở mục 12.3 phải PASS trước khi merge |
| NFR-04 | Khả năng bảo trì | Toàn bộ code mới nằm trong namespace riêng (`server/src/routes/wordchain/*`, `src/pages/WordChainPage.tsx`, `mini-services/game-server/*`), không chèn logic vào file cũ ngoài 3 điểm mount đã liệt kê ở phần trước |
| NFR-05 | Tương thích | Chạy được với Node 22.5.1+ (backend Express) và Bun 1.3.x (game-server) đồng thời trên cùng máy dev |
| NFR-06 | Khả năng tắt | Có thể ẩn hoàn toàn mục "Nối Từ" khỏi sidebar qua 1 flag cấu hình, không cần build lại nếu dùng biến môi trường phía client |
| NFR-07 | Chi phí | Số lượt gọi AI dịch từ mới phải giảm dần theo thời gian nhờ cache vĩnh viễn trong `word_definitions` |
| NFR-08 | Khả năng mở rộng | Kiến trúc phòng chơi (room) chịu được tối thiểu 50 phòng đồng thời (250 người chơi thật) trên 1 instance game-server, dựa trên quy mô test đã verify ở bản gốc |
| NFR-09 | Accessibility | Popup từ điển và các màn hình mới tuân theo cùng chuẩn WCAG 2.1 AA đã áp dụng cho phần luyện gõ (contrast, keyboard navigation cơ bản) |
| NFR-10 | i18n | UI chỉ tiếng Việt, nội dung từ điển tiếng Anh — không cần hạ tầng đa ngôn ngữ ở v1 |

### 4.1 Risk Analysis

| Rủi ro | Xác suất | Mức ảnh hưởng | Biện pháp giảm thiểu |
|---|---|---|---|
| AI dịch VI (Groq) sập/timeout | Trung bình | Thấp | EH-07: fallback trả nghĩa EN, ẩn phần VI, không chặn UX |
| Free Dictionary API sập/rate-limit từ phía họ | Thấp | Trung bình | Cache permanent giảm phụ thuộc; nếu sập kéo dài, từ mới trả trạng thái "error" có nút thử lại |
| Game-server (Bun) crash giữa ván đang chơi | Trung bình | Cao (mất ván đang chơi của nhiều người) | NFR-02 cách ly tiến trình; cần thêm giám sát tự-restart (watchdog) ở tầng deploy — **đề xuất bổ sung ở v1.1 triển khai thực tế** |
| Xung đột version dependency khi thêm zustand/socket.io-client/shadcn vào project Vite cũ | Trung bình | Trung bình | Regression checklist mục 12.3; lock version cụ thể trong `package.json`, test cài đặt trên nhánh riêng trước |
| Chi phí AI dịch tăng đột biến do spam từ mới (không cache) | Thấp | Trung bình | SR-05 rate limit theo user/IP; NFR-07 cache vĩnh viễn |
| PostgreSQL bảng mới tăng tải lên instance đang chạy pipeline luyện gõ | Thấp | Cao (ảnh hưởng cả 2 module) | Index tối thiểu (mục 6), theo dõi query time; nếu tải cao có thể tách DB instance ở giai đoạn sau |
| Người chơi giả mạo kết quả ván (gọi thẳng `matches/save`) | Thấp (nếu SR-02 áp dụng đúng) | Cao (sai lệch RP toàn hệ thống) | SR-02 shared secret + chỉ nhận request từ game-server nội bộ |
| Bot lấp chỗ chiếm áp đảo ván (custom room có 1 người thật + nhiều bot) làm giảm trải nghiệm | Trung bình | Thấp | Đã là hành vi thiết kế chủ đích (mục 8, dự án gốc); theo dõi phản hồi người dùng ở v1.1 để điều chỉnh tỉ lệ bot nếu cần |

---

## 5. User Stories / Use Cases

### 5.1 User Stories

- **US-01**: Là người dùng đã quen luyện gõ, tôi muốn có một chế độ chơi nhẹ nhàng để giải trí giữa các buổi luyện, để không phải rời khỏi app.
- **US-02**: Là người học từ vựng, tôi muốn tra nghĩa của bất kỳ từ nào chỉ bằng hover, để không bị gián đoạn mạch chơi/đọc.
- **US-03**: Là người chơi cạnh tranh, tôi muốn thấy hạng và RP của mình thay đổi sau mỗi ván, để có động lực chơi tiếp.
- **US-04**: Là người chơi muốn chơi cùng bạn, tôi muốn tạo phòng riêng và gửi mã cho bạn, để không bị ghép ngẫu nhiên với người lạ.
- **US-05**: Là người mới, tôi muốn có chế độ luyện từ vựng không áp lực thời gian/rank, để làm quen cơ chế trước khi vào Solo Rank.

### 5.2 Use Case chi tiết — "Chơi một ván Solo Rank"

| Trường | Nội dung |
|---|---|
| Actor | Người chơi (guest) |
| Tiền điều kiện | Đã có Guest ID; đã kết nối Socket.IO tới game-server |
| Luồng chính | 1. Người chơi chọn "Solo Rank" ở Lobby → 2. Client emit `queue:join` → 3. Server ghép phòng (đủ 5 hoặc bù bot sau timeout ghép) → 4. Server emit `match:start` với danh sách người chơi → 5. Server luân phiên emit `turn:start` cho từng người, đếm ngược 10s → 6. Người chơi gõ từ hợp lệ (nối ký tự cuối từ trước) → emit `word:submit` → 7. Server validate, nếu hợp lệ broadcast `word:accepted`, chuyển lượt kế; nếu không hợp lệ → trừ mạng, emit `life:lost` → 8. Lặp lại 5–7 đến khi còn ≤1 người → 9. Server tính RP, lưu `Match` + `MatchParticipant` qua `POST /api/matches/save` → 10. Emit `match:end` kèm kết quả → 11. Client chuyển sang ResultsScreen |
| Luồng phụ (hint) | Tại bước 6, người chơi có thể emit `hint:request` (tối đa 3 lần/ván) → server emit `hint:reveal` 2 từ hợp lệ, không ảnh hưởng mạng/RP |
| Luồng lỗi | Mất kết nối giữa ván → xem mục 10 (Error Handling, mã lỗi EH-04) |
| Hậu điều kiện | Bảng `matches`, `match_participants` có bản ghi mới; RP của user được cập nhật |

### 5.3 Use Case — "Tra nghĩa một từ khi hover"

| Trường | Nội dung |
|---|---|
| Actor | Người chơi / người đọc bài luyện đọc |
| Luồng chính | 1. Hover/tap vào từ → 2. Component `WordHover` gọi `GET /api/wordchain/words/lookup?word=...` → 3. Backend kiểm tra cache trong `word_definitions` → 4a. Cache hit: trả ngay, không rate limit → 4b. Cache miss: kiểm tra rate limit, gọi Free Dictionary API lấy nghĩa EN + IPA + audio, gọi AI dịch VI, lưu cache, trả kết quả → 5. `WordPopup` hiển thị 1 trong 4 trạng thái: loading / success / not-found / error |

---

## 6. Database Design

Chiến lược: **chỉ thêm bảng mới** vào PostgreSQL đang dùng cho Articles Practice, giữ nguyên `jobs`, `practice_articles`, `segments`. Kiểu dữ liệu chuyển đổi từ Prisma/SQLite gốc sang PostgreSQL.

```sql
-- users: định danh guest + tiến trình rank
CREATE TABLE users (
  id            TEXT PRIMARY KEY,             -- cuid, sinh ở client, lưu localStorage
  display_name  VARCHAR(32) NOT NULL,
  avatar        VARCHAR(16),                  -- emoji
  rp            INTEGER NOT NULL DEFAULT 0,   -- floor = 0, ràng buộc CHECK (rp >= 0)
  wins          INTEGER NOT NULL DEFAULT 0,
  best_streak   INTEGER NOT NULL DEFAULT 0,
  total_words   INTEGER NOT NULL DEFAULT 0,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT rp_non_negative CHECK (rp >= 0)
);

-- matches: 1 ván đấu
CREATE TABLE matches (
  id           TEXT PRIMARY KEY,              -- cuid
  mode         VARCHAR(16) NOT NULL,          -- 'solo_rank' | 'custom_room' | 'vocab_practice'
  room_code    VARCHAR(6),                     -- chỉ dùng cho custom_room
  word_chain   JSONB NOT NULL,                 -- danh sách từ đã nối, thứ tự
  started_at   TIMESTAMPTZ NOT NULL,
  ended_at     TIMESTAMPTZ NOT NULL
);

-- match_participants: kết quả từng người trong 1 ván
CREATE TABLE match_participants (
  id           TEXT PRIMARY KEY,
  match_id     TEXT NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
  user_id      TEXT REFERENCES users(id),      -- NULL nếu là bot
  is_bot       BOOLEAN NOT NULL DEFAULT false,
  placement    INTEGER NOT NULL,               -- 1..5
  rp_before    INTEGER,
  rp_delta     INTEGER,
  rp_after     INTEGER,
  words_count  INTEGER NOT NULL DEFAULT 0,
  UNIQUE (match_id, user_id)
);

-- word_definitions: cache tra từ điển (permanent cache)
CREATE TABLE word_definitions (
  word          VARCHAR(64) PRIMARY KEY,       -- raw word form, không lemmatize
  phonetic      VARCHAR(64),
  audio_url     TEXT,
  definitions   JSONB NOT NULL,                -- [{pos, meaning_en, meaning_vi, example}]
  source        VARCHAR(16) NOT NULL DEFAULT 'dictionaryapi',
  cached_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- user_vocabulary: bảng dự phòng cho flashcard (v2), tạo sẵn nhưng chưa có UI ở v1
CREATE TABLE user_vocabulary (
  id         TEXT PRIMARY KEY,
  user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  word       VARCHAR(64) NOT NULL REFERENCES word_definitions(word),
  added_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (user_id, word)
);

CREATE INDEX idx_users_rp ON users (rp DESC);
CREATE INDEX idx_match_participants_user ON match_participants (user_id);
```

**Ghi chú migration:** file này chạy dưới dạng migration mới (ví dụ `server/src/db/migrations/002_wordchain.sql`), append vào cơ chế `migrate.ts` hiện có (chỉ thêm câu lệnh, không sửa câu lệnh cũ tạo `jobs`/`practice_articles`/`segments`).

### 6.1 Data Dictionary

| Trường | Bảng | Quy tắc định dạng / Validation |
|---|---|---|
| `id` (user/match/participant) | `users`, `matches`, `match_participants` | `cuid` (25 ký tự, bảng chữ thường + số), sinh phía client cho `users.id`, phía server cho `matches.id`/`match_participants.id` |
| `display_name` | `users` | 2–20 ký tự (Unicode có dấu tiếng Việt được phép), **không** cho phép chuỗi toàn khoảng trắng, tự động `trim()` đầu/cuối trước khi lưu, đi qua `validateDisplayName()` (chat-moderation) để chặn từ khoá cấm |
| `avatar` | `users` | Đúng 1 emoji Unicode (grapheme cluster), giới hạn trong danh sách emoji cho phép (whitelist ~20 emoji khuôn mặt/động vật) — **không** cho phép chuỗi emoji ghép (ZWJ sequence) để tránh lỗi render |
| `rp` | `users` | Integer ≥ 0 (CHECK constraint), không có giá trị mặc định khác 0 khi tạo mới |
| `room_code` | `matches` | Regex `^[A-Z0-9]{6}$`, sinh ngẫu nhiên phía server, loại trừ ký tự dễ nhầm (`0`/`O`, `1`/`I`) khỏi bảng ký tự sinh mã |
| `mode` | `matches` | Enum chặt: chỉ nhận 1 trong 3 giá trị `solo_rank` \| `custom_room` \| `vocab_practice` — reject ở tầng API nếu giá trị khác |
| `word` (submit từ người chơi) | tham số `word:submit`, khoá `word_definitions` | Lowercase hoá trước khi so khớp; 2–24 ký tự a-z (không số, không khoảng trắng, không ký tự đặc biệt); phải tồn tại trong `words.txt`/`words-common.txt` |
| `word_chain` | `matches` | JSONB dạng `string[]`, giới hạn tối đa 500 phần tử/ván (chặn ván treo vô hạn phá vỡ giới hạn dữ liệu) |
| `message` (chat) | payload `chat:send` | Tối đa 200 ký tự, qua `filterMessage()` trước khi broadcast, reject nếu rỗng sau khi trim |
| `placement` | `match_participants` | Integer 1..5, duy nhất trong cùng 1 `match_id` (không 2 người cùng placement) |

---

## 7. API Specification

Tất cả route mới mount dưới prefix `/api/wordchain/*` trên Express backend đang chạy port 3001, để tách biệt rõ với `/api/practice/*` hiện có.

### 7.1 REST — Backend Express

| Method | Path | Request | Response thành công | Status code | Ghi chú |
|---|---|---|---|---|---|
| POST | `/api/wordchain/users` | `{ displayName, avatar }` | `{ id, displayName, avatar, rp, tier, level }` | `201 Created`; `422` nếu validation fail (mục 7.3) | Tạo guest user mới, trả `id` để client lưu localStorage |
| GET | `/api/wordchain/users/:id` | — | `{ id, displayName, rp, tier, level, wins, bestStreak, totalWords }` | `200`; `404` nếu id không tồn tại | Lấy hồ sơ |
| GET | `/api/wordchain/leaderboard` | Query: `?userId=` (optional) | `{ top: [...20], me: { rank, rp } \| null }` | `200` | Top 20 + rank cá nhân nếu ngoài top |
| POST | `/api/wordchain/matches/save` | `{ mode, roomCode?, wordChain[], startedAt, endedAt, participants[] }` | `{ matchId }` | `201`; `401` nếu thiếu/sai shared secret (SR-02); `409` nếu `matchId` đã tồn tại (double-save); `422` validation | Gọi **nội bộ từ game-server**, không public cho client browser |
| GET | `/api/wordchain/words/lookup` | Query: `?word=running` | `{ word, phonetic, audioUrl, definitions[], cached: boolean }` | `200` success; `404` not-found; `422` nếu `word` sai format (mục 7.3); `429` rate limited; `500`/`502` nếu Free Dictionary API lỗi | Cache-first, raw word, không lemmatize |

**Response lỗi chuẩn hoá** (áp dụng toàn bộ endpoint trên):
```json
{ "error": { "code": "RATE_LIMITED", "message": "Vui lòng thử lại sau" } }
```

Bảng mã lỗi chuẩn hoá dùng trong `error.code`: `VALIDATION_ERROR` (422), `NOT_FOUND` (404), `RATE_LIMITED` (429), `UNAUTHORIZED` (401), `CONFLICT` (409), `UPSTREAM_ERROR` (502), `INTERNAL_ERROR` (500).

### 7.3 Validation Rules (áp dụng ở tầng API, trước khi chạm DB)

| Field | Rule |
|---|---|
| `displayName` | Bắt buộc; 2–20 ký tự sau khi trim; reject nếu toàn khoảng trắng; qua `validateDisplayName()` |
| `avatar` | Bắt buộc; phải thuộc whitelist emoji (mục 6.1); reject ZWJ sequence |
| `word` (query lookup) | Bắt buộc; regex `^[a-zA-Z]{1,64}$`; tự động lowercase trước khi tra, **nhưng lưu/so khớp cache theo bản lowercase, không lemmatize** |
| `roomCode` | Regex `^[A-Z0-9]{6}$`, reject nếu sai độ dài/ký tự |
| `mode` (matches/save) | Enum `solo_rank`\|`custom_room`\|`vocab_practice`, reject giá trị khác |
| `participants[]` (matches/save) | Bắt buộc 2–5 phần tử; mỗi phần tử có `placement` duy nhất trong khoảng 1..5 |

### 7.2 Socket.IO — Game-server (port 3003)

**Client → Server:**

| Event | Payload | Mô tả |
|---|---|---|
| `queue:join` | `{ userId, mode }` | Vào hàng chờ ghép trận (Solo Rank) |
| `room:create` | `{ userId }` | Tạo Custom Room, server trả `roomCode` |
| `room:join` | `{ userId, roomCode }` | Vào Custom Room theo mã |
| `room:start` | `{ roomCode }` | Chỉ host được emit, bắt đầu ván (bù bot nếu thiếu) |
| `word:submit` | `{ matchId, word }` | Nộp từ ở lượt của mình |
| `hint:request` | `{ matchId }` | Yêu cầu gợi ý (tối đa 3 lần/ván) |
| `chat:send` | `{ channel: 'global'\|'room', roomCode?, message }` | Gửi chat |

**Server → Client:**

| Event | Payload | Mô tả |
|---|---|---|
| `match:start` | `{ matchId, players[] }` | Ván bắt đầu |
| `turn:start` | `{ userId, deadline }` | Bắt đầu lượt của 1 người, `deadline` là timestamp |
| `word:accepted` | `{ userId, word, chain[] }` | Từ hợp lệ, broadcast toàn phòng |
| `life:lost` | `{ userId, livesRemaining }` | Trừ mạng |
| `hint:reveal` | `{ words: [string, string] }` | 2 từ gợi ý |
| `player:eliminated` | `{ userId, placement }` | Người chơi bị loại |
| `match:end` | `{ results: [{userId, placement, rpBefore, rpDelta, rpAfter}] }` | Kết thúc ván |
| `chat:message` | `{ channel, from, message, ts }` | Tin nhắn mới |
| `error` | `{ code, message }` | Lỗi phía server (xem mục 10) |

---

## 8. UI/UX Design

### 8.1 Điều hướng

Thêm 1 item **"Nối Từ"** vào `Sidebar.tsx` hiện có của Articles Practice (không sửa cấu trúc component cũ, chỉ thêm entry mới trong danh sách item). Click vào dẫn tới route `/word-chain`, render `WordChainPage.tsx` — bên trong page này tự quản lý 8 màn hình con qua Zustand store riêng (`useWordChainStore`), độc lập với router chính:

1. **Login/tạo hồ sơ** — nhập tên hiển thị + chọn avatar emoji lần đầu
2. **Lobby** — 3 chế độ chơi + rank card + leaderboard rút gọn + chat global
3. **Queue** — màn hình chờ ghép trận (Solo Rank)
4. **Game** — 3 mạng, hint, chat room, khung nhập từ, chuỗi từ đã nối
5. **Results** — RP before/delta/after, recap chuỗi từ
6. **Reading** — 3 đoạn văn mẫu, dùng `HoverableText`
7. **Profile** — rank, thống kê, lịch sử 20 ván
8. **Custom Room** (tạo/vào bằng mã) + **Custom Lobby** (phòng chờ, nút Start cho host)

Sub-navigation con trong `WordChainPage` (NavBar riêng của module: Sảnh chờ / Luyện đọc / Phòng riêng / Hồ sơ) **tự ẩn khi đang ở màn hình Game** để tránh rời ván giữa chừng.

### 8.2 Word Hover Dictionary — lưu ý quan trọng khi tích hợp

Articles Practice **đã có sẵn** component `WordLookup.tsx` dùng `dictionaryapi.dev` cho phần luyện gõ. Module Nối Từ có bộ 3 component riêng (`HoverableText`, `WordHover`, `WordPopup`) với UX hover/tap và 4 trạng thái loading/success/notfound/error, cache qua bảng `word_definitions` (khác cơ chế cache của `WordLookup.tsx`, nếu có).

**Quyết định thiết kế cần chốt trước khi code:** giữ 2 component song song ở 2 namespace khác nhau (`src/components/WordLookup.tsx` cho luyện gõ, `src/components/dictionary/WordPopup.tsx` cho Nối Từ) để tránh rủi ro hồi quy — **không** gộp chung ngay ở v1, việc gộp (nếu muốn) nên là một hạng mục cải tiến riêng sau khi cả hai đã ổn định trong production.

### 8.3 Styling

Toàn bộ component mới port từ Tailwind 4 → Tailwind 3 (PostCSS mode, đúng config hiện có của Articles Practice), giữ nguyên bảng màu primary "emerald" của module gốc, không dùng indigo/blue để tránh trùng với màu hệ thống chính (nếu Articles Practice có palette riêng, review lại 1 lần cho đồng bộ thị giác giữa 2 khu vực).

---

## 9. Sequence Diagrams

### 9.0 Sơ đồ kiến trúc tổng thể

```mermaid
flowchart TB
    subgraph FE["Frontend — Vite + React 18"]
        A["Trang hiện có<br/>List / Create / Practice"]
        B["Trang Nối Từ (mới)<br/>Lobby / Game / Profile"]
    end

    subgraph BE["Backend Express — Node, port 3001"]
        C["Route cũ<br/>/api/practice/*"]
        D["Route mới<br/>/api/wordchain/*"]
    end

    GS["Game-server — Bun + Socket.IO<br/>port 3003"]
    PG[("PostgreSQL<br/>schema gộp")]
    DICT["Free Dictionary API"]
    AI["AI dịch VI (Groq)"]

    A -->|REST| C
    B -->|REST| D
    B -->|WebSocket| GS
    GS -->|"lưu kết quả trận"| D
    C --> PG
    D --> PG
    GS --> PG
    D --> DICT
    D --> AI
```

*Ghi chú:* đường nét từ Frontend xuống Backend/Game-server phản ánh đúng chiến lược additive-only đã mô tả ở mục 1.2 — route cũ và route mới cùng tồn tại trong 1 Express instance nhưng không giao nhau.

### 9.1 Solo Rank — một lượt chơi

```mermaid
sequenceDiagram
    participant C as Client (React)
    participant G as Game-server (Socket.IO)
    participant E as Backend Express
    participant D as PostgreSQL

    C->>G: queue:join {userId, mode: solo_rank}
    G->>G: ghép phòng (đủ 5 hoặc bù bot)
    G->>C: match:start {matchId, players[]}
    loop mỗi lượt
        G->>C: turn:start {userId, deadline}
        C->>G: word:submit {matchId, word}
        alt từ hợp lệ
            G->>C: word:accepted {chain[]}
        else từ sai / hết giờ
            G->>C: life:lost {livesRemaining}
        end
    end
    G->>E: POST /api/wordchain/matches/save
    E->>D: INSERT matches, match_participants, UPDATE users.rp
    E->>G: {matchId}
    G->>C: match:end {results[]}
```

### 9.2 Tra nghĩa từ (cache-first)

```mermaid
sequenceDiagram
    participant C as Client (WordHover)
    participant E as Backend Express
    participant D as PostgreSQL (word_definitions)
    participant F as Free Dictionary API
    participant A as AI dịch VI

    C->>E: GET /api/wordchain/words/lookup?word=running
    E->>D: SELECT * WHERE word='running'
    alt cache hit
        D-->>E: bản ghi có sẵn
        E-->>C: 200 {..., cached: true}
    else cache miss
        E->>E: kiểm tra rate limit
        E->>F: GET định nghĩa EN + IPA + audio
        E->>A: dịch nghĩa sang VI
        E->>D: INSERT word_definitions
        E-->>C: 200 {..., cached: false}
    end
```

### 9.3 Custom Room — tạo và bắt đầu ván

```mermaid
sequenceDiagram
    participant Host as Client (Host)
    participant Guest as Client (Bạn bè)
    participant G as Game-server

    Host->>G: room:create {userId}
    G-->>Host: roomCode
    Guest->>G: room:join {userId, roomCode}
    G-->>Host: player:joined
    G-->>Guest: room:state
    Host->>G: room:start {roomCode}
    G->>G: bù bot nếu thiếu người
    G-->>Host: match:start
    G-->>Guest: match:start
```

### 9.4 State Diagram — vòng đời một người chơi trong ván

```mermaid
stateDiagram-v2
    [*] --> Lobby
    Lobby --> Queue: chọn Solo Rank
    Lobby --> CustomLobby: tạo/vào Custom Room
    Queue --> Playing: match:start
    CustomLobby --> Playing: room:start (host)
    Playing --> Playing: word:accepted (lượt kế)
    Playing --> Playing: life:lost (còn mạng)
    Playing --> Eliminated: life:lost (hết mạng)
    Playing --> Result: chỉ còn 1 người / hết vòng
    Eliminated --> Result: chờ ván kết thúc
    Result --> Lobby: về sảnh chờ
    Result --> [*]: đóng tab / rời module
```

*Ghi chú:* trạng thái `Eliminated` không kết thúc ngay kết nối Socket — người chơi vẫn xem tiếp ván (spectate) tới khi `match:end`, tương ứng luồng ở UC 5.2 và EH-04 (giữ slot 15s khi mất kết nối áp dụng riêng cho trạng thái `Playing`).

---

## 10. Error Handling

| Mã | Tình huống | Xử lý |
|---|---|---|
| EH-01 | Room code không tồn tại / đã đầy | Server emit `error {code: 'ROOM_NOT_FOUND' \| 'ROOM_FULL'}`, client hiện toast, không rời màn hình hiện tại |
| EH-02 | `word:submit` với từ không có trong `words.txt`/`words-common.txt` | Coi là sai luật → trừ mạng (không phải lỗi hệ thống) |
| EH-03 | Rate limit vượt ngưỡng khi cache miss ở `words/lookup` | Trả `429` với `code: RATE_LIMITED`, `WordPopup` hiện trạng thái "error" kèm nút thử lại |
| EH-04 | Client mất kết nối Socket.IO giữa ván | Server giữ slot người chơi 15s chờ reconnect; nếu không reconnect, tính như bị loại (placement = vị trí hiện tại), ván tiếp tục với người còn lại |
| EH-05 | `matches/save` thất bại (DB lỗi) | Game-server retry 3 lần với backoff; nếu vẫn lỗi, log lỗi, vẫn emit `match:end` cho client bằng dữ liệu tính toán tại chỗ (RP không được persist — chấp nhận mất đồng bộ tạm thời, không chặn UX) |
| EH-06 | Free Dictionary API không có từ | Trả `404`, `WordPopup` hiện trạng thái "notfound", không cache (để lần sau vẫn thử lại, tránh cache âm vĩnh viễn) |
| EH-07 | AI dịch VI lỗi/timeout | Vẫn trả nghĩa EN + cache, đánh dấu `meaning_vi: null`; client hiện phần EN, ẩn phần VI |
| EH-08 | 2 tab cùng 1 Guest ID vào cùng lúc | Không khoá — cho phép, nhưng cảnh báo nhẹ ở UI ("Bạn đang chơi ở tab khác") nếu phát hiện qua `socket.id` trùng `userId` đang trong 1 match khác |

---

## 11. Security Requirements

- **SR-01**: Guest ID là tự sinh phía client, **không dùng làm cơ chế xác thực bảo mật** — chỉ dùng để cá nhân hoá trải nghiệm. Không lộ thông tin nhạy cảm nếu bị đoán/giả mạo ID người khác (rủi ro chấp nhận được ở mức MVP, ghi rõ trong mục 14 nếu cần auth thật).
- **SR-02**: `POST /api/wordchain/matches/save` chỉ được gọi từ game-server nội bộ — chặn qua kiểm tra origin/IP hoặc shared secret giữa 2 service, **không** để endpoint này public cho browser gọi trực tiếp (tránh giả mạo kết quả ván để cộng RP).
- **SR-03**: Toàn bộ input chat phải qua `chat-moderation.ts` (filter từ khoá + validate tên hiển thị) trước khi broadcast, cả kênh global và room.
- **SR-04**: Input `word:submit` phải sanitize (lowercase, trim, chặn ký tự đặc biệt/script injection) trước khi validate và trước khi lưu vào `word_chain` JSONB.
- **SR-05**: Rate limit áp dụng theo IP hoặc theo `userId` cho endpoint `words/lookup` khi cache miss, tránh lạm dụng gọi AI dịch gây tốn chi phí.
- **SR-06**: CORS giữa 3 phần (frontend Vite dev server, Express :3001, game-server Bun :3003) chỉ cho phép origin của chính ứng dụng, không mở `*`.

### 11.1 Các chủ đề bảo mật enterprise — áp dụng ở mức nào cho v1

Vì v1 chỉ dùng Guest ID (không có tài khoản thật), một số cơ chế bảo mật chuẩn enterprise chưa cần đầy đủ nhưng cần ghi rõ trạng thái để không bị hiểu nhầm là "đã an toàn tuyệt đối":

| Chủ đề | Trạng thái v1 | Ghi chú / lộ trình nâng cấp |
|---|---|---|
| **JWT / Session** | Không dùng — Guest ID tự sinh, không ký, không hết hạn | Khi có tài khoản thật (mục 14), Guest ID cần đổi thành JWT có `exp`, ký bằng secret phía server, refresh token riêng |
| **CSRF** | Rủi ro thấp ở v1 vì API không dùng cookie session (client gửi `userId` trong body/query, không phải cookie tự động đính kèm) | Nếu sau này chuyển sang cookie-based session, phải thêm CSRF token cho mọi POST |
| **Replay attack** | `matches/save` có rủi ro nếu shared secret bị lộ và request cũ bị gửi lại | Bổ sung `timestamp` + `nonce` trong payload, reject nếu `timestamp` lệch > 60s hoặc `nonce` đã dùng (lưu tạm trong bộ nhớ game-server, TTL ngắn) |
| **DoS / spam** | Giảm thiểu một phần qua SR-05 (rate limit dictionary) | Cần thêm rate limit ở tầng Socket.IO cho `word:submit`/`chat:send` (ví dụ tối đa 5 event/giây/socket) để chặn client giả mạo spam gói tin |
| **Socket Auth** | Hiện tại `queue:join`/`room:*` chỉ nhận `userId` do client tự khai, chưa xác minh chủ sở hữu | Tối thiểu nên validate `userId` tồn tại trong bảng `users` trước khi cho vào phòng (chặn giả mạo ID tuỳ ý); xác thực mạnh hơn (ký session) để ở lộ trình mục 14 |
| **Session hijacking** | Guest ID lộ (ví dụ đọc được `localStorage` qua XSS) đồng nghĩa chiếm được danh tính người chơi đó trong module này | Giảm thiểu bằng vệ sinh XSS chuẩn ở tầng React (không `dangerouslySetInnerHTML` với input người dùng, đặc biệt ở ChatPanel); vì guest ID không gắn dữ liệu nhạy cảm (không có email/thanh toán), mức rủi ro chấp nhận được cho MVP |

**Kết luận mục 11.1:** các gap trên là **chấp nhận được ở mức MVP dùng Guest ID**, nhưng phải được nhắc lại rõ ràng trước khi đưa module lên production thật với dữ liệu người dùng có giá trị (ví dụ nếu sau này gắn với tài khoản thật) — không nên coi im lặng về các mục này là "đã kiểm tra và an toàn".

---

## 12. Testing

### 12.1 Unit test

| Module | Test case |
|---|---|
| `rank-system.ts` | Tính đúng tier/level từ RP; RP không âm sau khi trừ; ranh giới chuyển hạng (ví dụ 399→400 RP) |
| `game.ts` (validateWord) | Từ hợp lệ nối đúng ký tự cuối; từ không có trong wordlist bị từ chối; từ đã dùng trong ván bị từ chối (không lặp) |
| `chat-moderation.ts` | Từ khoá cấm bị lọc; tên hiển thị rỗng/quá dài bị reject |
| `dictionary.ts` | Cache hit không gọi API ngoài; cache miss có gọi rate limiter trước khi gọi Free Dictionary API |

### 12.2 Integration test

- Toàn bộ endpoint `/api/wordchain/*` test với DB test riêng (schema giống production).
- Socket.IO: dùng lại `scripts/auto-player.mjs` (bot chơi thật) để test full luồng matchmaking → chơi → lưu kết quả.

### 12.3 Regression checklist (bắt buộc PASS trước khi merge)

- [ ] Upload file audio mới → pipeline 5 bước chạy hết → tạo bài luyện gõ thành công
- [ ] Mở bài luyện gõ cũ, gõ hết bài, xem kết quả StatsPanel — không lỗi
- [ ] Xoá bài ở ListPage — hoạt động đúng như trước
- [ ] `WordLookup.tsx` (dictionary cũ của luyện gõ) vẫn tra từ đúng, không bị ảnh hưởng bởi route/component mới
- [ ] Sidebar hiển thị đủ item cũ + item "Nối Từ" mới, không vỡ layout
- [ ] Không có xung đột alias `@/` hoặc version dependency (zustand, socket.io-client, shadcn) sau khi cài thêm

### 12.4 E2E / Manual (theo mô hình "Agent Browser" đã dùng ở bản gốc)

Lặp lại đúng bộ kịch bản đã verify PASS ở dự án Nối Từ gốc (mục 7 trong `nối_từ.md`): Login+Lobby, Solo Rank, Custom Room, Vocab Practice, Word Hover Dictionary, Chat, Rank/RP, Profile, Results, NavBar, Reading — chạy lại trên môi trường đã tích hợp để đảm bảo hành vi không đổi sau khi port framework.

### 12.5 Load test

Dựng lại kịch bản nhiều bot đồng thời (mở rộng `auto-player.mjs`) để kiểm tra game-server chịu được tối thiểu NFR-08 (50 phòng đồng thời) trước khi coi là sẵn sàng production.

---

## 13. Deployment

### 13.1 Tiến trình chạy

| Service | Lệnh | Port | Ghi chú |
|---|---|---|---|
| Frontend (Vite) | `npm run dev` | 5173 (dev) | Không đổi so với hiện tại |
| Backend Express | `npm run dev` (server/) | 3001 | Mount thêm router `wordchainRouter` tại `/api/wordchain`, không đổi route cũ |
| Game-server (Bun) | `bun run dev` (mini-services/game-server/) | 3003 | Tiến trình riêng, thêm vào script khởi động chung nhưng tách dòng lệnh |

### 13.2 Biến môi trường mới cần bổ sung

```
# server/.env — thêm vào, không sửa biến cũ
WORDCHAIN_DICTIONARY_RATE_LIMIT=30       # requests/phút khi cache miss
WORDCHAIN_AI_TRANSLATE_PROVIDER=groq     # đồng bộ provider đang dùng ở pipeline chính
WORDCHAIN_MATCHES_SAVE_SECRET=<shared-secret-giua-2-service>

# mini-services/game-server/.env
GAME_SERVER_PORT=3003
BACKEND_INTERNAL_URL=http://localhost:3001
```

### 13.3 Migration

1. Backup database production trước khi chạy migration mới.
2. Chạy file migration mục 6 (`002_wordchain.sql`) — chỉ `CREATE TABLE`, không đụng bảng cũ.
3. Verify 5 bảng mới tồn tại, dữ liệu cũ (`jobs`, `practice_articles`, `segments`) không đổi số lượng row.

### 13.4 Rollback plan

Vì kiến trúc additive-only: rollback = tắt route `/api/wordchain/*` (comment 1 dòng mount) + ẩn item sidebar (flag ở mục NFR-06) + dừng tiến trình game-server. Không cần rollback migration DB (bảng mới không được tham chiếu bởi phần code cũ nên tồn tại không gây hại nếu tạm ngưng dùng module).

---

## 14. Future Enhancements

Danh sách kế thừa từ "Câu hỏi/vấn đề còn mở" của dự án gốc, giữ nguyên trạng thái mở để quyết định sau:

| Đề xuất | Trạng thái | Ghi chú |
|---|---|---|
| Chuyển bảng RP cố định sang ELO (tính theo chênh lệch rank đối thủ) | Chưa quyết | Cần spec riêng cho công thức ELO |
| Cộng lại mạng khi đạt streak (ví dụ +1 mạng/5 từ đúng liên tiếp) | Chưa quyết | Ảnh hưởng độ khó, cần A/B test |
| Từ điển Anh-Việt tĩnh (dataset) thay AI dịch runtime | Chưa quyết | Giảm chi phí AI, đánh đổi độ phong phú nghĩa |
| Flashcard / ôn tập từ vựng cá nhân | Sẵn hạ tầng (`user_vocabulary`) | Chỉ thiếu UI, có thể làm ở v1.1 |
| Hệ thống tài khoản thật (email/OAuth) | Chưa làm | Cần spec riêng, ảnh hưởng SR-01 |
| Đồng bộ dữ liệu đa thiết bị | Phụ thuộc tài khoản thật | — |
| PWA / offline | Chưa làm | Cần spec riêng |
| Dark mode | Chưa làm | UI hiện hardcode light theme |
| Pre-warm cache top 1000 từ phổ biến | Chưa làm | Script tương tự `reset-db.mjs`, giảm cold-start cache miss |
| Gộp `WordLookup.tsx` (luyện gõ) và `WordPopup.tsx` (Nối Từ) thành 1 component chung | Đề xuất ở mục 8.2 | Chỉ làm sau khi cả 2 module ổn định độc lập |

---

## Phụ lục A — Ma trận Traceability (BR → FR → UC → Test)

| BR | FR liên quan | Use Case | Acceptance Criteria / Test |
|---|---|---|---|
| BR-01 (giữ chân người dùng) | FR-02, FR-06, FR-13, FR-14 | UC 5.2 (Solo Rank) | AC-FR06; E2E mục 12.4 (Rank/RP, Profile, Results) |
| BR-02 (học từ vựng kép) | FR-09, FR-10, FR-11, FR-15 | UC 5.3 (Tra nghĩa từ) | AC-FR09/FR10, AC-FR11; Unit test `dictionary.ts` mục 12.1 |
| BR-03 (không hồi quy luyện gõ) | NFR-02, NFR-03, NFR-04 | — | Regression checklist mục 12.3 (toàn bộ) |
| BR-04 (kiểm soát chi phí) | FR-11, NFR-07 | UC 5.3 | AC-FR11; Risk Analysis mục 4.1 (dòng "chi phí AI dịch") |
| BR-05 (không cần tài khoản mới) | FR-01 | — | Unit/Integration: kiểm tra tạo Guest ID lần đầu, tái sử dụng đúng `localStorage` key |

**Cách đọc bảng:** mỗi Business Requirement (BR) ở mục 2 phải có ít nhất 1 Functional Requirement (FR) hiện thực nó, mỗi FR quan trọng nên có Acceptance Criteria (mục 3.1) hoặc test case (mục 12) tương ứng để verify. Nếu một BR không có dòng nào trong bảng này khớp, đó là dấu hiệu spec đang thiếu yêu cầu — cần bổ sung FR mới, không nên để trống.

---

*Hết tài liệu. Mọi thay đổi với tài liệu này cần cập nhật số phiên bản ở đầu file.*
