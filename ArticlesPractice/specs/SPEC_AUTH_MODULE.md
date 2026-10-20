# SPEC_AUTH_MODULE.md — Đặc Tả Module Xác Thực Người Dùng

> **Version:** 1.0
> **Ngày viết:** 2026-07-05
> **Trạng thái:** Draft — chờ triển khai, làm TRƯỚC `CONTEXT_UI_REFACTOR.md`
> **Quyết định đã chốt với chủ dự án:**
> 1. Guest mode **tiếp tục tồn tại song song**, không bắt buộc đăng ký mới dùng được app (kể cả Nối Từ).
> 2. Khi Guest đăng ký tài khoản thật → **không migrate** dữ liệu cũ (RP, bài, lịch sử) — tài khoản mới bắt đầu từ 0.
> 3. Auth dùng **JWT lưu trong httpOnly cookie**.
> 4. Gửi email reset mật khẩu qua **Resend**.
> 5. Luồng quên mật khẩu phải **không tiết lộ email có tồn tại trong hệ thống hay không** — trả cùng 1 thông báo trong mọi trường hợp (chi tiết ở FR-06/AC-06).

---

## 1. Tổng quan & Mục tiêu

Bổ sung một hệ thống tài khoản thật (email + mật khẩu) chạy **song song** với Guest mode hiện có của Articles Practice + Nối Từ. Người dùng có thể tiếp tục chơi ẩn danh như cũ (Guest ID trong `localStorage`), hoặc đăng ký tài khoản thật để giữ tiến trình lâu dài / dùng trên nhiều thiết bị. Hai luồng danh tính này **độc lập hoàn toàn về dữ liệu** — không có cầu nối tự động giữa Guest cũ và tài khoản mới.

---

## 2. Business Requirements (BR)

| ID | Mô tả |
|---|---|
| BR-01 | Người dùng có thể tự đăng ký tài khoản bằng email + mật khẩu mà không cần xác minh email trước khi dùng |
| BR-02 | Người dùng có thể đăng nhập lại vào tài khoản đã tạo từ bất kỳ thiết bị nào |
| BR-03 | Người dùng quên mật khẩu có thể tự khôi phục qua email, không cần liên hệ admin |
| BR-04 | Người dùng đã đăng nhập có thể tự đổi mật khẩu mà không cần đăng xuất |
| BR-05 | Guest mode không bị ảnh hưởng bởi việc bổ sung tài khoản thật — người dùng ẩn danh vẫn dùng được toàn bộ tính năng hiện có |
| BR-06 | Hệ thống không được để lộ thông tin "email nào đã đăng ký" qua bất kỳ phản hồi API nào (áp dụng riêng cho forgot-password, nhưng là nguyên tắc chung) |

---

## 3. Functional Requirements (FR)

### FR-01 — Đăng ký tài khoản
Người dùng nhập email, mật khẩu, tên hiển thị. Hệ thống validate, tạo `accounts` + tạo mới 1 dòng `profiles` (RP=0, không liên kết `guest_id`), rồi tự động đăng nhập (set cookie JWT).

### FR-02 — Đăng nhập
Người dùng nhập email + mật khẩu đã đăng ký. Hệ thống xác thực, set cookie JWT nếu đúng.

### FR-03 — Lấy thông tin phiên hiện tại (`/me`)
Frontend gọi lúc khởi động app để biết người dùng đang là Guest hay đã đăng nhập tài khoản thật (vì cookie httpOnly JS không đọc trực tiếp được).

### FR-04 — Đăng xuất
Xoá cookie JWT phía server. Sau khi đăng xuất, người dùng quay về trạng thái Guest (dùng lại `X-Guest-Id` sẵn có hoặc tạo Guest ID mới, tuỳ hành vi hiện có của `App.tsx`).

### FR-05 — Đổi mật khẩu (khi đã đăng nhập)
Yêu cầu nhập đúng mật khẩu hiện tại trước khi cho đổi sang mật khẩu mới.

### FR-06 — Quên mật khẩu (yêu cầu gửi email reset)
**Luồng xử lý bắt buộc (đã chốt với chủ dự án):**
1. Người dùng nhập email vào form quên mật khẩu.
2. Server kiểm tra email có tồn tại trong `accounts` hay không (so sánh không phân biệt hoa/thường).
3. **Nếu có:** sinh token reset, hash token rồi lưu vào `password_reset_tokens` kèm hạn dùng, gửi email chứa link reset qua Resend.
4. **Nếu không có:** không sinh token, không gọi Resend, không ghi gì vào `password_reset_tokens`.
5. **Dù rơi vào trường hợp nào ở bước 3 hay 4, response trả về cho client luôn giống hệt nhau**, ví dụ:
   `"Nếu email của bạn đã được đăng ký, chúng tôi sẽ gửi hướng dẫn đặt lại mật khẩu."`
6. Thời gian phản hồi (response time) của 2 nhánh (có email / không có email) nên xấp xỉ nhau, tránh lộ thông tin qua timing attack (xem NFR-05).

### FR-07 — Đặt lại mật khẩu bằng token
Người dùng click link trong email (chứa token gốc), nhập mật khẩu mới. Hệ thống xác thực token (đúng hash, chưa hết hạn, chưa dùng), cập nhật mật khẩu, đánh dấu token đã dùng.

---

## 4. Acceptance Criteria (Given/When/Then)

**AC-01 (FR-01 — Đăng ký thành công):**
- Given email chưa tồn tại trong hệ thống, mật khẩu ≥8 ký tự
- When người dùng submit form đăng ký
- Then tài khoản được tạo, cookie JWT được set, response trả về thông tin account (không có `password_hash`)

**AC-02 (FR-01 — Đăng ký với email đã tồn tại):**
- Given email đã có trong `accounts`
- When người dùng submit đăng ký với email đó
- Then trả lỗi `409 EMAIL_ALREADY_EXISTS`, không tạo account mới, không set cookie

**AC-03 (FR-02 — Đăng nhập sai mật khẩu):**
- Given email tồn tại nhưng mật khẩu nhập sai
- When submit đăng nhập
- Then trả lỗi `401 INVALID_CREDENTIALS` — **không được nói rõ "email không tồn tại" hay "sai mật khẩu"** (gộp chung 1 thông báo để tránh lộ email đã đăng ký), không set cookie

**AC-04 (FR-03 — Gọi `/me` khi chưa đăng nhập):**
- Given không có cookie JWT hợp lệ (Guest hoặc chưa đăng nhập)
- When gọi `GET /api/auth/me`
- Then trả `401`, frontend hiểu là đang ở chế độ Guest, không hiển thị lỗi cho người dùng (đây là hành vi bình thường, không phải lỗi)

**AC-05 (FR-05 — Đổi mật khẩu sai mật khẩu hiện tại):**
- Given đã đăng nhập, nhập sai `currentPassword`
- When submit đổi mật khẩu
- Then trả `401 INVALID_CREDENTIALS`, mật khẩu không đổi

**AC-06 (FR-06 — Quên mật khẩu, đúng luồng bảo mật):**
- Given email KHÔNG tồn tại trong `accounts`
- When người dùng submit form quên mật khẩu với email đó
- Then response trả về **y hệt** như trường hợp email tồn tại: `200 {"message": "Nếu email của bạn đã được đăng ký, chúng tôi sẽ gửi hướng dẫn đặt lại mật khẩu."}`, không có token nào được tạo trong DB, không có email nào được gửi qua Resend

**AC-07 (FR-07 — Reset password với token hết hạn):**
- Given token đã quá 30 phút kể từ lúc tạo
- When người dùng submit mật khẩu mới kèm token đó
- Then trả lỗi `400 INVALID_OR_EXPIRED_TOKEN`, mật khẩu không đổi

**AC-08 (FR-07 — Reset password dùng lại token đã dùng):**
- Given token đã được dùng thành công 1 lần trước đó (`used_at IS NOT NULL`)
- When có request reset-password khác dùng lại token đó
- Then trả lỗi `400 INVALID_OR_EXPIRED_TOKEN`, không cho đổi mật khẩu lần 2

**AC-09 (BR-05 — Guest mode không bị ảnh hưởng):**
- Given người dùng chưa đăng nhập, đang dùng Guest ID như bình thường
- When họ tạo bài luyện gõ / chơi Nối Từ mà không đăng ký tài khoản
- Then mọi tính năng hoạt động y hệt như trước khi có module Auth, không có màn hình nào ép buộc đăng nhập

---

## 5. Non-Functional Requirements (NFR)

| ID | Mô tả |
|---|---|
| NFR-01 | Mật khẩu được hash bằng argon2id, không bao giờ lưu plaintext, không log ra console/log file |
| NFR-02 | JWT ký bằng secret riêng biệt (`JWT_SECRET`), không dùng chung với `WORDCHAIN_MATCHES_SAVE_SECRET` |
| NFR-03 | Cookie JWT: `httpOnly=true`, `secure=true` khi production, `sameSite=lax` |
| NFR-04 | Token reset mật khẩu chỉ lưu dạng hash (SHA-256) trong DB, hết hạn sau 30 phút, dùng được đúng 1 lần |
| NFR-05 | Thời gian xử lý `forgot-password` giữa 2 nhánh (email tồn tại / không tồn tại) không được chênh lệch rõ rệt — nhánh "không tồn tại" nên có delay giả lập tương đương thời gian hash+lookup của nhánh "tồn tại" (ví dụ dummy argon2 hash) để tránh timing attack |
| NFR-06 | Rate limit: `register`, `login` tối đa 5 request/phút/IP; `forgot-password` tối đa 3 request/giờ/IP (do có chi phí gửi email qua Resend) |
| NFR-07 | Toàn bộ endpoint auth phải hoạt động độc lập, không phá vỡ bất kỳ route `/api/practice/*` hay `/api/wordchain/*` nào đang chạy (regression) |

---

## 6. Data Model

```sql
-- Migration 004: accounts
CREATE TABLE accounts (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  email           CITEXT UNIQUE NOT NULL,
  password_hash   TEXT NOT NULL,
  display_name    TEXT NOT NULL,
  avatar          TEXT,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Migration 005: password_reset_tokens
CREATE TABLE password_reset_tokens (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id  UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  token_hash  TEXT NOT NULL,
  expires_at  TIMESTAMPTZ NOT NULL,
  used_at     TIMESTAMPTZ,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_reset_tokens_account ON password_reset_tokens(account_id);

-- Migration 006: profiles.account_id
ALTER TABLE profiles ADD COLUMN account_id UUID REFERENCES accounts(id) ON DELETE CASCADE;
CREATE UNIQUE INDEX idx_profiles_account_id ON profiles(account_id) WHERE account_id IS NOT NULL;
-- Ràng buộc logic (kiểm tra ở tầng ứng dụng): 1 row profiles chỉ có đúng 1 trong 2 (guest_id XOR account_id)
```

**Lưu ý:** 3 migration này **để riêng 3 file** (`004_accounts.sql`, `005_reset_tokens.sql`, `006_profiles_account_id.sql`) thay vì gộp 1 file, để nếu có lỗi ở bước nào thì rollback/debug dễ hơn — khớp tinh thần additive-only đã áp dụng ở các module trước.

---

## 7. API Specification

| Method | Endpoint | Request Body | Response 200/201 | Lỗi có thể có |
|---|---|---|---|---|
| POST | `/api/auth/register` | `{email, password, displayName}` | `201 {id, email, displayName}` | `409 EMAIL_ALREADY_EXISTS`, `422 VALIDATION_ERROR` |
| POST | `/api/auth/login` | `{email, password}` | `200 {id, email, displayName}` | `401 INVALID_CREDENTIALS` |
| GET | `/api/auth/me` | — | `200 {id, email, displayName, avatar}` | `401 UNAUTHENTICATED` |
| POST | `/api/auth/logout` | — | `200 {message}` | — |
| POST | `/api/auth/change-password` | `{currentPassword, newPassword}` | `200 {message}` | `401 INVALID_CREDENTIALS`, `422 WEAK_PASSWORD` |
| POST | `/api/auth/forgot-password` | `{email}` | `200 {message}` (luôn giống nhau, xem AC-06) | `422 VALIDATION_ERROR` (chỉ khi email sai định dạng) |
| POST | `/api/auth/reset-password` | `{token, newPassword}` | `200 {message}` | `400 INVALID_OR_EXPIRED_TOKEN`, `422 WEAK_PASSWORD` |

Định dạng lỗi thống nhất: `{ "error": { "code": "...", "message": "..." } }` (đúng chuẩn đã áp dụng ở refactor trước).

---

## 8. Security Requirements (SR)

| ID | Yêu cầu |
|---|---|
| SR-01 | Argon2id cho hash mật khẩu, không dùng bcrypt/MD5/SHA thuần |
| SR-02 | JWT cookie: `httpOnly`, `secure` (production), `sameSite=lax` |
| SR-03 | Token reset: lưu hash, hết hạn 30 phút, dùng 1 lần |
| SR-04 | `forgot-password` không tiết lộ sự tồn tại của email (AC-06, NFR-05) |
| SR-05 | Rate limit riêng cho `register`/`login` và `forgot-password` (NFR-06) |
| SR-06 | `change-password` bắt buộc xác nhận lại mật khẩu hiện tại |
| SR-07 | Middleware `requireAuth` chỉ tin JWT hợp lệ từ cookie, không tin bất kỳ header client tự khai (khác với Guest dùng `X-Guest-Id` — chấp nhận được vì Guest vốn không có gì để bảo vệ) |
| SR-08 | Không log mật khẩu plaintext hoặc token gốc ở bất kỳ đâu (console, file log, Sentry...) |

---

## 9. Error Handling

| Tình huống | HTTP Status | Error Code | Xử lý |
|---|---|---|---|
| Email đã tồn tại khi đăng ký | 409 | `EMAIL_ALREADY_EXISTS` | Không tạo account |
| Sai định dạng email/mật khẩu quá ngắn | 422 | `VALIDATION_ERROR` | Trả message cụ thể field nào sai |
| Sai email/mật khẩu khi đăng nhập | 401 | `INVALID_CREDENTIALS` | Không phân biệt "sai email" hay "sai mật khẩu" trong message |
| Gọi `/me` khi chưa đăng nhập | 401 | `UNAUTHENTICATED` | Frontend coi là bình thường (Guest), không hiện toast lỗi |
| Token reset sai/hết hạn/đã dùng | 400 | `INVALID_OR_EXPIRED_TOKEN` | Không nói rõ token sai hay hết hạn hay đã dùng (gộp chung để tránh dò) |
| Resend API lỗi khi gửi email reset | 200 (với client) | — | Response cho client vẫn thành công theo SR-04; log lỗi thật ở server (Sentry/console) để dev biết |
| Vượt rate limit | 429 | `RATE_LIMITED` | Trả `Retry-After` header |

---

## 10. Sequence Diagrams (dạng text)

**Đăng ký:**
```
Client → POST /api/auth/register {email, password, displayName}
Server → validate input
Server → check email tồn tại? → nếu có: 409 EMAIL_ALREADY_EXISTS, dừng
Server → argon2.hash(password)
Server → INSERT accounts
Server → INSERT profiles (account_id, guest_id=NULL, rp=0)
Server → sign JWT, set-cookie httpOnly
Server → 201 {id, email, displayName}
```

**Quên mật khẩu (đúng luồng đã chốt):**
```
Client → POST /api/auth/forgot-password {email}
Server → SELECT accounts WHERE email = ? (case-insensitive)
         ├── Có account:
         │     → sinh raw token (random 32 byte)
         │     → hash token (SHA-256), INSERT password_reset_tokens (expires_at = now()+30p)
         │     → gọi Resend gửi email chứa link chứa raw token
         └── Không có account:
               → chạy dummy delay/hash giả (NFR-05), KHÔNG tạo token, KHÔNG gọi Resend
Server → (cả 2 nhánh) trả 200 {"message": "Nếu email của bạn đã được đăng ký, chúng tôi sẽ gửi hướng dẫn đặt lại mật khẩu."}
```

**Đặt lại mật khẩu:**
```
Client → POST /api/auth/reset-password {token, newPassword}
Server → hash(token) → tìm password_reset_tokens theo token_hash
         ├── Không tìm thấy / expires_at < now() / used_at IS NOT NULL
         │     → 400 INVALID_OR_EXPIRED_TOKEN, dừng
         └── Hợp lệ:
               → argon2.hash(newPassword) → UPDATE accounts.password_hash
               → UPDATE password_reset_tokens SET used_at = now()
               → 200 {message}
```

---

## 11. Frontend Spec

| Route/Component | Mô tả |
|---|---|
| `/login` — `LoginPage.tsx` | Form email/password, link `/register`, link `/forgot-password` |
| `/register` — `RegisterPage.tsx` | Form email/password/displayName |
| `/forgot-password` — `ForgotPasswordPage.tsx` | Form email, hiển thị đúng message chung theo AC-06 dù backend trả gì |
| `/reset-password?token=...` — `ResetPasswordPage.tsx` | Đọc token từ query, form mật khẩu mới x2 |
| `ChangePasswordModal.tsx` | Chỉ hiện khi `useAuthStore().isAuthenticated === true` |
| `useAuthStore.ts` | `account`, `isAuthenticated`, `isLoading`; gọi `GET /me` lúc mount |

---

## 12. Testing Plan

**Unit test:**
- `hashPassword`/`verifyPassword` (argon2 wrapper).
- `generateResetToken`/`hashToken`/`isTokenExpired`.
- Validator: email format, độ dài mật khẩu.

**Integration test:**
- Register → Login → `/me` trả đúng thông tin.
- Register email trùng → 409.
- Login sai mật khẩu → 401, message không tiết lộ email/mật khẩu sai cái nào.
- Forgot-password với email tồn tại → có token trong DB (mock Resend, không gọi API thật).
- Forgot-password với email KHÔNG tồn tại → **verify không có token nào được tạo, response giống hệt nhánh còn lại** (đây là test quan trọng nhất của cả spec — AC-06).
- Reset-password với token hết hạn / đã dùng → 400.
- Change-password sai mật khẩu hiện tại → 401, mật khẩu DB không đổi.

**Regression test (bắt buộc trước khi merge):**
- Toàn bộ luồng Guest (tạo bài, luyện gõ, chơi Nối Từ) không cần đăng nhập vẫn hoạt động y hệt trước khi có module Auth (BR-05/AC-09).

---

## 13. Task Breakdown — Chia Nhỏ Tối Đa (giao từng phase 1, review xong mới sang phase sau)

> Mỗi phase dưới đây là 1 đơn vị công việc **độc lập, có thể review riêng**, không phase nào phụ thuộc vào phase chưa xong phía sau nó.

| Phase | Nội dung | Đầu ra kiểm tra được |
|---|---|---|
| **P0** | Cài đặt dependencies: `argon2`, `jsonwebtoken`, `cookie-parser`, `resend`, `express-rate-limit`. Thêm biến môi trường rỗng/placeholder: `JWT_SECRET`, `RESEND_API_KEY` vào `.env.example` | `npm install` chạy được, không code logic |
| **P1** | Migration `004_accounts.sql` — chỉ tạo bảng `accounts`, chưa có code dùng tới | Chạy migration thành công trên DB dev |
| **P2** | Migration `005_reset_tokens.sql` — chỉ tạo bảng `password_reset_tokens` | Chạy migration thành công |
| **P3** | Migration `006_profiles_account_id.sql` — thêm cột + index vào `profiles` | Chạy migration, xác nhận bảng `profiles` cũ (Guest) không bị ảnh hưởng dữ liệu |
| **P4** | Viết `passwordHasher.ts` (hash/verify argon2) — **không nối API** | Unit test hash/verify pass độc lập |
| **P5** | Viết `jwt.ts` (sign/verify JWT) + `cookieConfig.ts` — **không nối API** | Unit test sign→verify trả đúng payload |
| **P6** | `POST /api/auth/register` — chỉ tạo account + profiles, **chưa set cookie** | Test: gọi API, kiểm tra DB có account mới, response không có `password_hash` |
| **P7** | Nối JWT + cookie vào `register` (P6 + P5) | Test: sau register, response header có `Set-Cookie` hợp lệ |
| **P8** | `POST /api/auth/login` (dùng P4, P5) | Test: login đúng/sai mật khẩu |
| **P9** | `authMiddleware.ts`: `optionalAuth` + `requireAuth` (đọc cookie, verify JWT) | Unit test middleware với cookie giả lập hợp lệ/không hợp lệ/hết hạn |
| **P10** | `GET /api/auth/me` (dùng P9) | Test: có cookie → 200; không cookie → 401 |
| **P11** | `POST /api/auth/logout` | Test: sau logout, cookie bị xoá, gọi lại `/me` → 401 |
| **P12** | Rate limiter cho `register` + `login` (NFR-06, chưa áp cho forgot-password) | Test: gọi quá 5 lần/phút → 429 |
| **P13** | `POST /api/auth/forgot-password` — **CHỈ phần logic kiểm tra + tạo token, chưa gửi email thật** (log token ra console để dev tự test) | Test riêng: email tồn tại → có row trong `password_reset_tokens`; email không tồn tại → KHÔNG có row nào được tạo — **đây là điểm phải test kỹ nhất, làm riêng 1 phase để dễ soát** |
| **P14** | Bổ sung dummy-delay cho nhánh "email không tồn tại" (NFR-05) | So sánh thời gian phản hồi 2 nhánh không chênh lệch rõ rệt (test thủ công bằng cách đo thời gian, không cần chính xác tuyệt đối) |
| **P15** | Viết `emailService.ts` tích hợp Resend (hàm gửi email, nhận `to, subject, body`) — **test độc lập bằng cách gửi 1 email thử tới email thật của bạn**, chưa nối vào forgot-password | Xác nhận nhận được email test |
| **P16** | Nối `emailService.ts` (P15) vào `forgot-password` (P13) — thay console.log bằng gửi email thật | Test: forgot-password với email thật → nhận được email chứa link reset |
| **P17** | Rate limit riêng cho `forgot-password` (3 request/giờ/IP, NFR-06) | Test: gọi quá 3 lần/giờ → 429 |
| **P18** | `POST /api/auth/reset-password` | Test: token đúng/hết hạn/đã dùng (AC-07, AC-08) |
| **P19** | `POST /api/auth/change-password` (dùng P9 `requireAuth`) | Test: đúng/sai mật khẩu hiện tại (AC-05) |
| **P20** | Frontend: `useAuthStore.ts` gọi `/me` lúc app mount, không đổi UI gì khác | Kiểm tra Redux/Zustand devtool thấy đúng state |
| **P21** | Frontend: `LoginPage.tsx` + `RegisterPage.tsx` (route riêng, chưa động vào Header/Sidebar hiện có) | Test tay: đăng ký/đăng nhập qua UI |
| **P22** | Frontend: `ForgotPasswordPage.tsx` + `ResetPasswordPage.tsx` | Test tay: quên mật khẩu → nhận mail → reset → login lại bằng mật khẩu mới |
| **P23** | Frontend: `ChangePasswordModal.tsx` (đặt tạm 1 nút test ở đâu đó, chưa cần đẹp vì UI thật sẽ làm ở `CONTEXT_UI_REFACTOR.md`) | Test tay đổi mật khẩu thành công/thất bại |
| **P24** | Regression check toàn bộ Guest flow (BR-05/AC-09) | Chạy lại checklist Guest cũ (tạo bài, luyện gõ, chơi Nối Từ) không cần đăng nhập, xác nhận không vỡ |
| **P25** | Unit + integration test tổng hợp theo mục 12, chạy `pnpm test` toàn bộ | Toàn bộ test pass, không chỉ `tsc --noEmit` |

**Gợi ý giao việc:** mỗi lần chỉ giao 1–3 phase liền kề cho agent, yêu cầu báo cáo "Đầu ra kiểm tra được" tương ứng trước khi sang phase tiếp theo. **P13 và P14 nên được review kỹ nhất** vì đây là phần dễ bị làm sai nhất (lộ thông tin email tồn tại) và khó phát hiện bằng mắt thường nếu chỉ đọc code — phải test bằng cả 2 trường hợp email có/không tồn tại và so sánh response.

---

## 14. Risk Analysis

| Rủi ro | Xác suất | Ảnh hưởng | Biện pháp |
|---|---|---|---|
| Agent viết `forgot-password` trả response khác nhau giữa 2 nhánh (email tồn tại/không) | Trung bình | Cao (lộ email đã đăng ký, vi phạm chính BR-06) | Tách riêng P13/P14, bắt buộc có integration test so sánh 2 response y hệt nhau trước khi merge |
| Resend API quota hết hoặc lỗi mạng khi gửi email thật | Thấp | Trung bình | SR-04: client vẫn nhận response thành công, lỗi thật log riêng ở server để dev theo dõi |
| Nhầm lẫn giữa `guest_id` và `account_id` trong `profiles` khi code các route khác (matches, practice_articles) | Trung bình | Cao (dữ liệu gán sai người) | Middleware `optionalAuth` phải trả về rõ ràng 1 trong 2: `req.accountId` hoặc `req.guestId`, không được để cả 2 cùng tồn tại trong 1 request |
| Cookie JWT không hoạt động đúng qua reverse proxy (nếu sau này deploy có HTTPS + domain khác dev) | Thấp (giai đoạn dev) | Trung bình | Ghi chú riêng: cần test lại cấu hình `secure`/`sameSite` khi deploy thật, không chỉ test trên localhost |

---

## 15. Non-goals

- OAuth (Google/Facebook login).
- Xác minh email bắt buộc.
- 2FA.
- Migrate dữ liệu Guest cũ vào tài khoản mới.
- Redesign UI/Header (thuộc `CONTEXT_UI_REFACTOR.md`, làm sau khi spec này hoàn tất).

---

## 16. Links

- Kế thừa quy ước từ: `CONTEXT_REFACTOR_UNIFIED.md` (định dạng lỗi, quy ước namespace API).
- Làm trước, ảnh hưởng tới: `CONTEXT_UI_REFACTOR.md` (mục Avatar Dropdown cần cập nhật lại sau khi có tài khoản thật — thêm trạng thái "đã đăng nhập" khác "Guest").

---
*Hết spec. Triển khai theo đúng thứ tự Phase ở mục 13, không gộp phase, không nhảy cóc.*
