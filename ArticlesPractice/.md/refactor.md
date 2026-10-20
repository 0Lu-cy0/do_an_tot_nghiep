1. Project Overview
Articles Practice là web app luyện nghe – gõ phím tiếng Anh (Typing & Listening), sinh bài luyện tự động từ file audio/video hoặc link YouTube thông qua pipeline AI (Whisper → tách câu → dịch). Ban đầu được tách ra từ dự án Nuxt/Vue "TypeWords", viết lại hoàn toàn bằng React + TypeScript + Vite.

Nối Từ (Word Chain) là module thứ hai, được port nguyên trạng từ một dự án Next.js độc lập vào Articles Practice theo chiến lược additive-only: thêm một chế độ chơi nối từ có rank/RP, phòng riêng, chat, tra từ điển — không sửa/xóa code, route, bảng DB đang chạy của module gốc.

Hiện tại hệ thống gồm 2 module chức năng, 3 tiến trình runtime (Vite frontend, Express backend, Bun game-server), 1 PostgreSQL dùng chung, nhưng được viết bởi hai "luồng tư duy" khác nhau (thấy rõ qua 2 spec và 2 bản tóm tắt triển khai) nên còn nhiều điểm chưa thống nhất về convention, bảo mật và mô hình định danh người dùng. Đây là lý do cần refactor.

2. Business Problem
Hai module được xây theo hai bộ quy ước riêng (định dạng lỗi API khác nhau, mô hình định danh người dùng khác nhau, chiến lược cache từ điển khác nhau) khiến hệ thống khó bảo trì lâu dài dù mỗi module riêng lẻ đều hoạt động được.

Một số quyết định bảo mật quan trọng được đặc tả (spec) nhưng chưa được hiện thực đúng hoặc chưa hoàn thiện khi bàn giao (MinIO bucket bị mở public-read toàn bộ; secret bảo vệ endpoint matches/save vẫn là placeholder).

Kế hoạch test rất đầy đủ trong cả hai spec, nhưng thực tế triển khai mới dừng ở mức type-check/build — chưa có bằng chứng test logic nghiệp vụ (WPM, sentence mapping, rank/RP, validateWord...) đã chạy.

Một số endpoint/tính năng phát sinh trong lúc code (route cũ /api/pipeline/upload, endpoint mới GET /matches/history, phím tắt tua audio...) chưa được phản ánh ngược lại tài liệu spec, gây lệch giữa "tài liệu" và "code thật".

Không có mô hình sở hữu dữ liệu (ownership) rõ ràng: bất kỳ ai cũng có thể xóa bài luyện gõ của người khác, hoặc (nếu không kiểm tra) xem lịch sử ván đấu của người khác qua matches/history.

Mục tiêu của việc refactor lần này là giải quyết đúng các vấn đề trên — không phải viết lại tính năng, mà là thống nhất cấu hình, quy ước và vá các lỗ hổng đã biết.

3. Goals (Mục tiêu cụ thể)
#	Mục tiêu	Mô tả	Ưu tiên
G1	Thống nhất định dạng lỗi API	Chọn 1 chuẩn duy nhất { error: { code, message } } cho toàn bộ /api/*.	Cao
G2	Thống nhất mô hình định danh người dùng	Dùng chung Guest ID (cuid) lưu ở localStorage key app:guestId cho cả 2 module. Articles Practice sẽ thêm guest_id vào bảng practice_articles; Nối Từ đổi users.id (cuid) và đặt tên bảng profiles để tránh nhầm lẫn.	Cao
G3	Áp dụng ownership cho tất cả API write	Kiểm tra X-Guest-Id header trước khi cho phép DELETE, UPDATE, hay truy xuất lịch sử cá nhân.	Cao
G4	Vá các lỗ hổng bảo mật đã biết	Đóng public-read MinIO bucket, đặt secret thật cho matches/save, thêm rate-limit cho dictionary lookup.	Cao
G5	Dọn dẹp code chết / API trùng lặp	Xác nhận route /api/pipeline/upload (legacy) — nếu không dùng → xóa; nếu vẫn cần → tài liệu hóa và có test.	Trung bình
G6	Thiết lập testing framework	Dùng Vitest (tích hợp Vite) viết unit test cho logic nhạy cảm (WPM, mapping timestamp, rank/RP, validateWord) và integration test cho các API chính.	Cao
G7	Giữ nguyên tắc additive-only	Không sửa/xóa code, route, bảng DB đã hoạt động của Articles Practice, trừ khi có lý do refactor mạnh (ví dụ thêm guest_id là phép ALTER TABLE có kiểm soát).	Trung bình
G8	Không tạo tính năng mới	Chỉ tổ chức lại, thống nhất, vá lỗi — không thêm gameplay hay UI mới.	Cao
4. Architecture
(Giữ nguyên sơ đồ kiến trúc như đã có, bổ sung chú thích về Guest ID và ownership)

text
┌──────────────────────────────────────────────────────────────────┐
│  Frontend — Vite + React 18 (port 5173)                          │
│  ┌────────────────────────┐   ┌────────────────────────────────┐ │
│  │ Articles Practice      │   │ Word Chain (Nối Từ)            │ │
│  │ List / Create / Practice│   │ Login → Lobby → Game → Results │ │
│  └───────────┬────────────┘   └────────┬──────────┬────────────┘ │
│              │ REST                    │ REST     │ WebSocket    │
│              │ (kèm X-Guest-Id header) │ (kèm X-Guest-Id header)│
└──────────────┼─────────────────────────┼──────────┼──────────────┘
               ▼                         ▼          ▼
┌─────────────────────────────┐  ┌───────────────────────────────┐
│ Express Backend (port 3001) │  │ Game Server (Bun + Socket.IO)  │
│  /api/practice/*            │  │  port 3003                     │
│  /api/pipeline/* (LEGACY)   │  │  Matchmaking, Game Logic,      │
│  /api/audio/* (proxy MinIO) │◄─┤  Bot AI, Chat, Room Mgmt       │
│  /api/wordchain/*           │  │  POST /api/wordchain/matches/save
│  (kiểm tra guest_id)        │  │  (internal, secret bắt buộc)   │
└──────────────┬───────────────┘  └───────────────────────────────┘
               ▼
   ┌───────────────────────┐        ┌─────────────────────┐
   │ PostgreSQL (schema gộp)│       │ MinIO (audio storage)│
   │ jobs, practice_articles│       │ ⚠ tắt public-read    │
   │ (có guest_id),         │       │  (xem mục 14)         │
   │ segments, profiles,    │       └─────────────────────┘
   │ matches (guest_id),    │
   │ match_participants,    │
   │ word_definitions,      │
   │ user_vocabulary        │
   └───────────────────────┘
Nguyên tắc kiến trúc sau refactor:

Backend Express vẫn là 1 tiến trình duy nhất, chia route theo namespace rõ ràng (/api/practice/*, /api/wordchain/*), không giao nhau về code logic.

Game-server (Bun) là tiến trình độc lập — crash không được làm sập Express (giữ nguyên NFR-02).

PostgreSQL dùng chung 1 instance, nhưng schema của 2 module không tham chiếu chéo ngoại trừ khái niệm guest_id dùng chung (được sinh và quản lý bởi frontend, lưu ở localStorage). Migration bổ sung sẽ thêm guest_id vào practice_articles và đổi tên users → profiles.

5. Tech Stack
(Giữ nguyên bảng tech stack, bổ sung Vitest và dòng lưu ý về việc dùng chung Guest ID)

Layer	Công nghệ	Version chốt	Ghi chú thống nhất
Build	Vite	5.4.x	Không nâng lên Vite 8 cho tới khi Node ≥22.12
UI	React	18.3.x	
Ngôn ngữ	TypeScript	~5.6	Strict mode cho toàn bộ code mới
Styling	Tailwind CSS	3.4.x (PostCSS mode)	Nối Từ đã port từ Tailwind 4 → 3 để khớp cấu hình này
State (Word Chain)	Zustand	5.0.14	Chỉ dùng trong namespace Nối Từ
Realtime	socket.io-client	4.8.3	
Guest ID	@paralleldrive/cuid2	3.3.0	Dùng chung cho cả 2 module – lưu key app:guestId
Backend	Express	4.x	Node 22.5.1+
Game-server	Bun	1.3.x + Socket.IO	Tiến trình riêng
Audio	fluent-ffmpeg	2.x	Deprecated — cân nhắc thay bằng @ffmpeg-installer/ffmpeg
Transcribe/Dịch	groq-sdk	0.9.x	whisper-large-v3, llama-3.3-70b-versatile
Storage	MinIO	8.x (S3-compatible)	Xem mục 14 về public-read policy
DB	PostgreSQL	—	1 schema gộp
Upload	Multer	1.x	Deprecated, nâng cấp riêng 1 PR
Dictionary	dictionaryapi.dev	free, no key	2 component tách biệt (xem mục 14)
Testing	Vitest	latest	Bổ sung mới – tích hợp với Vite, viết unit/integration test
6. Folder Structure
(Thêm thư mục __tests__ và các file test)

text
ArticlesPractice/
├── src/                              # Frontend (Vite + React)
│   ├── __tests__/                    # (MỚI) Unit & integration test cho frontend
│   │   ├── unit/
│   │   │   ├── textParser.test.ts
│   │   │   └── useTypingEngine.test.ts
│   │   └── integration/
│   │       └── api.practice.test.ts  # dùng MSW hoặc fetch mock
│   ├── pages/
│   │   ├── ListPage.tsx / CreatePage.tsx / PracticePage.tsx
│   │   └── WordChainPage.tsx
│   ├── components/
│   │   ├── (component cũ: TypingArea, AudioPlayer, StatsPanel, WordLookup.tsx...)
│   │   └── wordchain/                # Gom components Nối Từ vào 1 thư mục
│   │       ├── LoginScreen, LobbyScreen, GameScreen, ResultsScreen, ...
│   │       └── dictionary/WordPopup.tsx, HoverableText.tsx
│   ├── stores/
│   │   └── wordChainStore.ts
│   ├── hooks/                        # useTypingEngine, useAudio, ...
│   └── types/                        # Cân nhắc tách types dùng chung (guestId) và types riêng
├── server/
│   ├── src/
│   │   ├── __tests__/                # (MỚI) Test cho backend
│   │   │   ├── unit/
│   │   │   │   ├── rank-system.test.ts
│   │   │   │   ├── game-validate.test.ts
│   │   │   │   └── dictionary.test.ts
│   │   │   └── integration/
│   │   │       ├── api.practice.test.ts
│   │   │       └── api.wordchain.test.ts
│   │   ├── routes/
│   │   │   ├── practice.route.ts
│   │   │   ├── pipeline.route.ts     # ⚠ rà soát, xóa hoặc giữ có tài liệu
│   │   │   └── wordchain/            # /api/wordchain/*
│   │   ├── pipeline/                 # downloader, audioExtractor, ...
│   │   ├── db/
│   │   │   ├── schema.sql
│   │   │   ├── 002_wordchain.sql
│   │   │   ├── 003_add_guest_id.sql  # (MỚI) migration bổ sung
│   │   │   └── migrate.ts
│   │   └── index.ts                  # mount các router + middleware guest-id
├── mini-services/
│   └── game-server/                  # Bun + Socket.IO
│       ├── src/ ...
│       └── __tests__/                # (MỚI) Test game-server
├── specs/                            # (đổi tên từ context/) chứa toàn bộ spec
│   ├── SPEC_LUYEN_GO_BAI_VIET.md
│   ├── SPEC_NOI_TU_MODULE.md
│   ├── PROJECT_SUMMARY.md
│   ├── NOI_TU_IMPLEMENTATION_SUMMARY.md
│   └── CONTEXT_TONG.md               # File này
└── package.json (thêm scripts test)
7. Main Features
(Giữ nguyên mô tả tính năng của 2 module – không thay đổi)

8. User Flow
(Giữ nguyên – không thay đổi)

9. Data Flow
(Giữ nguyên – không thay đổi)

10. Development Workflow
(Bổ sung lệnh test và cách chạy)

bash
# Terminal 1 — Frontend
npm install && npm run dev

# Terminal 2 — Backend Express
cd server && npm install && npm run dev

# Terminal 3 — Game Server (chỉ khi phát triển Nối Từ)
cd mini-services/game-server && bun install && bun run dev

# Hạ tầng phụ thuộc (chạy trước cả 3)
docker run -d -p 9000:9000 -p 9001:9001 --name minio \
  -e MINIO_ROOT_USER=minioadmin -e MINIO_ROOT_PASSWORD=minioadmin123 \
  quay.io/minio/minio server /data --console-address ":9001"
# PostgreSQL chạy sẵn

# Chạy test (mới)
npm run test                    # chạy unit test
npm run test:integration        # chạy integration test (cần DB test)
npm run test:coverage           # coverage
Quy trình migration DB: chạy tuần tự schema.sql → 002_wordchain.sql → 003_add_guest_id.sql. Không ALTER/DROP 3 bảng gốc trừ migration có kiểm soát (như thêm guest_id).

Verification tối thiểu trước khi merge (nâng cấp so với hiện tại):

npx tsc --noEmit (frontend + server) — điều kiện cần.

Chạy unit test cho logic nhạy cảm: textParser, rank-system, game-validate, dictionary.

Chạy integration test cho API chính: POST /api/practice/upload, POST /api/wordchain/matches/save (với secret).

Regression checklist (mục 12.3 spec Nối Từ) — chạy thủ công và đánh dấu PASS.

11. External Services
(Giữ nguyên, bổ sung lưu ý về dịch vụ Free Dictionary API đang có 2 cách dùng)

12. Deployment
(Bổ sung yêu cầu về secret, MinIO và reverse proxy)

Nguyên tắc additive-only cho Nối Từ vẫn giữ nguyên: rollback = comment 1 dòng mount router + xóa item sidebar + dừng game-server, không cần rollback DB.

Biến môi trường cần rà soát lại thành 1 file .env.example tổng hợp thay vì rải rác:

text
GROQ_API_KEY=...
PGHOST=localhost PGPORT=5432 PGUSER=... PGPASSWORD=... PGDATABASE=articles_practice
MINIO_ENDPOINT=... MINIO_PORT=... MINIO_ACCESS_KEY=... MINIO_SECRET_KEY=...
WORDCHAIN_DICTIONARY_RATE_LIMIT=30
WORDCHAIN_AI_TRANSLATE_PROVIDER=groq
WORDCHAIN_MATCHES_SAVE_SECRET=<đổi thành secret thật, giống nhau ở cả server và game-server>
GAME_SERVER_PORT=3003
BACKEND_INTERNAL_URL=http://localhost:3001
Trước khi deploy production, bắt buộc:

Đổi WORDCHAIN_MATCHES_SAVE_SECRET thành chuỗi bí mật thật.

Tắt public-read policy của MinIO bucket, chuyển hẳn sang chỉ truy cập qua /api/audio/* proxy.

Cấu hình giới hạn upload ở tầng reverse proxy khớp với 500MB.

Reverse proxy cần route đủ 3 cổng: 5173 (dev)/build tĩnh, 3001 (Express), 3003 (Bun game-server) + WebSocket upgrade.

13. Coding Convention (Thống nhất)
Định dạng lỗi API (thống nhất):

json
{ "error": { "code": "VALIDATION_ERROR", "message": "Mô tả lỗi" } }
Áp dụng cho tất cả endpoint /api/practice/* và /api/wordchain/*.

Lộ trình: Không sửa ngay tất cả endpoint cũ. Thêm middleware chuyển đổi để tạm hỗ trợ cả 2 định dạng trong quá trình chuyển đổi:

Nếu response cũ có { error: string } → chuyển thành { error: { code: "UNKNOWN", message: string } }.

Frontend sẽ được cập nhật dần để xử lý format mới.

Sau khi tất cả frontend đã dùng format mới, gỡ middleware.

Namespace route: Mọi route mới phải nằm trong 1 trong 2 prefix /api/practice/* hoặc /api/wordchain/*. Không tạo prefix thứ 3.

Ownership & Guest ID:

Tất cả API write (POST, PUT, DELETE) và API truy xuất dữ liệu cá nhân (lịch sử, profile) phải nhận header X-Guest-Id.

Backend kiểm tra header có hợp lệ (tồn tại trong DB) và có quyền truy cập tài nguyên hay không.

Nếu thiếu hoặc sai → trả về 401 hoặc 403 với code UNAUTHORIZED / FORBIDDEN.

API public (danh sách bài, leaderboard) không yêu cầu header, nhưng vẫn nên log guestId nếu có để theo dõi.

Naming component: Dictionary component của 2 module đặt tên phân biệt:

src/components/WordLookup.tsx (Articles Practice)

src/components/wordchain/dictionary/WordPopup.tsx (Nối Từ)

Giữ tách biệt trong đợt refactor này (xem mục 14).

TypeScript strict cho mọi file mới; không thêm any không cần thiết.

Mọi thay đổi hành vi/API phát sinh trong lúc code phải được cập nhật ngược lại spec tương ứng trong cùng PR.

14. Important Notes (Nợ kỹ thuật và kế hoạch xử lý)
#	Vấn đề	Nguồn phát hiện	Mức ưu tiên	Kế hoạch xử lý
1	MinIO bucket đang public-read s3:GetObject cho *	PROJECT_SUMMARY.md	Cao	Sửa ngay: xóa policy public-read, chỉ truy cập qua /api/audio/* proxy. Thêm middleware kiểm tra X-Guest-Id (không bắt buộc) để log.
2	WORDCHAIN_MATCHES_SAVE_SECRET vẫn là placeholder	NOI_TU_IMPLEMENTATION_SUMMARY.md	Cao	Sửa ngay: tạo secret mạnh (32+ ký tự) và đặt ở cả 2 file .env. Bổ sung kiểm tra trong code rằng secret không phải mặc định.
3	Không có kiểm tra ownership cho DELETE /api/practice/:articleId	Đối chiếu SPEC	Cao	Sửa: thêm guest_id vào bảng practice_articles (migration 003), và kiểm tra X-Guest-Id header trước khi xóa.
4	GET /api/wordchain/matches/history endpoint mới, chưa có spec	NOI_TU_IMPLEMENTATION_SUMMARY.md	Trung bình	Sửa: tích hợp vào spec và thêm kiểm tra X-Guest-Id để chỉ trả về lịch sử của chính người dùng.
5	Route legacy /api/pipeline/upload (sync) còn tồn tại	PROJECT_SUMMARY.md	Trung bình	Quyết định: xóa hẳn sau khi xác nhận không còn client nào gọi. Nếu vẫn cần, đánh dấu @deprecated và có test riêng.
6	Định dạng lỗi API không đồng nhất	Đối chiếu 2 spec	Trung bình	Sửa: áp dụng middleware chuyển đổi (mục 13) và dần dần cập nhật frontend.
7	2 implementation tra từ điển riêng biệt	SPEC 2 mục 8.2	Thấp	Hoãn: tạo ticket backlog để gộp sau khi cả 2 module ổn định.
8	Kế hoạch test chưa thực thi	Cả 2 summary	Cao	Sửa: thiết lập Vitest, viết unit test cho các module nhạy cảm trước, tích hợp CI.
9	fluent-ffmpeg và Multer 1.x deprecated	PROJECT_SUMMARY.md	Thấp	Theo dõi: nâng cấp riêng 1 PR sau khi refactor chính hoàn tất.
10	Watchdog/restart cho game-server chưa có	SPEC 2 mục 4.1	Trung bình	Làm sau: thêm cơ chế systemd hoặc PM2 restart khi crash (không thuộc phạm vi refactor code, nhưng cần ghi nhớ).
11	Chênh lệch spec vs implementation về số màn hình Nối Từ	Đối chiếu spec + summary	Thấp	Đồng bộ: cập nhật spec để khớp với code (9 screen states).
12	Chưa có rate-limit cho dictionary lookup ở tất cả endpoint	SPEC 2	Trung bình	Sửa: đảm bảo rate limit áp dụng đúng cho cache miss (đã có trong spec, kiểm tra lại code).
15. Links
Spec gốc module 1: specs/SPEC_LUYEN_GO_BAI_VIET.md

Spec gốc module 2: specs/SPEC_NOI_TU_MODULE.md

Tóm tắt triển khai module 1: PROJECT_SUMMARY.md

Tóm tắt triển khai module 2: NOI_TU_IMPLEMENTATION_SUMMARY.md

File này: specs/CONTEXT_TONG.md (sống, cập nhật khi có quyết định mới)

16. Kế hoạch Refactor chi tiết (thứ tự thực hiện)
Để đảm bảo tiến độ và giảm rủi ro, các công việc được sắp xếp theo thứ tự ưu tiên và phụ thuộc:

Giai đoạn 1 — Nền tảng (sprint 1)
Migration 003_add_guest_id.sql: thêm cột guest_id vào practice_articles, đổi tên users → profiles (có xử lý dữ liệu cũ).

Middleware ensureGuestId và enforceOwnership:

Đọc X-Guest-Id header, validate tồn tại trong bảng profiles (nếu không → tự tạo? hay bắt client gửi? Quyết định: client phải gửi, server không tự tạo).

Thêm hàm checkOwnership(table, recordId, guestId) dùng chung.

Sửa DELETE /api/practice/:articleId: tích hợp kiểm tra ownership.

Sửa GET /api/wordchain/matches/history: chỉ trả về lịch sử của guestId hiện tại.

Giai đoạn 2 — Bảo mật (sprint 2)
Tắt public-read của MinIO bucket qua script hoặc console, kiểm tra /api/audio/* proxy vẫn hoạt động.

Đổi WORDCHAIN_MATCHES_SAVE_SECRET thành secret thật, đảm bảo giống nhau ở 2 service.

Thêm rate-limit cho words/lookup (nếu chưa có) và kiểm tra cache-first hoạt động.

Giai đoạn 3 — Thống nhất API và dọn dẹp (sprint 3)
Thêm middleware chuyển đổi lỗi để hỗ trợ cả 2 định dạng.

Xác nhận và xóa route /api/pipeline/upload (nếu không dùng) hoặc đánh dấu deprecated.

Cập nhật spec để khớp với implementation hiện tại (endpoint mới, phím tắt, v.v.).

Giai đoạn 4 — Testing (sprint 4, chạy song song với các giai đoạn khác nếu có thể)
Cài đặt Vitest, cấu hình cho cả frontend và server.

Viết unit test cho: textParser, rank-system, game-validate, dictionary (cache-first).

Viết integration test cho: POST /api/practice/upload, POST /api/wordchain/matches/save (với secret), GET /api/practice/:articleId.

Tích hợp CI (GitHub Actions hoặc tương tự) chạy test mỗi khi push.

Giai đoạn 5 — Hoàn thiện và tài liệu
Cập nhật README với hướng dẫn chạy test và cấu hình mới.

Đồng bộ spec với code (ghi nhận tất cả thay đổi phát sinh).

Kiểm tra regression checklist (mục 12.3 spec Nối Từ) và đánh dấu PASS.

Hết tài liệu. Mọi cập nhật/quyết định mới phải được phản ánh vào file này và thông báo cho toàn đội.
