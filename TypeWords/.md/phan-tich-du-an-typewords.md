# 📖 Phân Tích Dự Án TypeWords

> **TypeWords** (词文记) — Ứng dụng luyện từ vựng tiếng Anh mã nguồn mở, cho phép người dùng ghi nhớ từ thông qua việc **gõ phím** (typing), kết hợp thuật toán **FSRS** (Free Spaced Repetition Scheduler) để ôn tập thông minh.
>
> 🌐 Website chính thức: [https://typewords.cc](https://typewords.cc)
>
> 📦 GitHub: [https://github.com/zyronon/TypeWords](https://github.com/zyronon/TypeWords)

---

## Mục lục

1. [Tổng quan dự án](#1-tổng-quan-dự-án)
2. [Công nghệ sử dụng (Tech Stack)](#2-công-nghệ-sử-dụng-tech-stack)
3. [Kiến trúc Monorepo](#3-kiến-trúc-monorepo)
4. [Cấu trúc thư mục chi tiết](#4-cấu-trúc-thư-mục-chi-tiết)
5. [Luồng dữ liệu (Data Flow)](#5-luồng-dữ-liệu-data-flow)
6. [Hệ thống quản lý trạng thái (State Management)](#6-hệ-thống-quản-lý-trạng-thái-state-management)
7. [Các module chức năng chính](#7-các-module-chức-năng-chính)
8. [Hệ thống Type/Interface chính](#8-hệ-thống-typeinterface-chính)
9. [Hệ thống Hooks & Composables](#9-hệ-thống-hooks--composables)
10. [Hệ thống đồng bộ dữ liệu (Data Sync)](#10-hệ-thống-đồng-bộ-dữ-liệu-data-sync)
11. [Đa ngôn ngữ (i18n)](#11-đa-ngôn-ngữ-i18n)
12. [Hệ thống Routes & Pages](#12-hệ-thống-routes--pages)
13. [Component UI cơ sở (Base Components)](#13-component-ui-cơ-sở-base-components)
14. [Triển khai (Deployment)](#14-triển-khai-deployment)
15. [Tóm tắt đánh giá](#15-tóm-tắt-đánh-giá)

---

## 1. Tổng quan dự án

### 1.1 Mục đích

TypeWords là một nền tảng luyện tiếng Anh trực tuyến, tập trung vào phương pháp **gõ phím để ghi nhớ từ vựng** (typing-based memorization). Thay vì chỉ đơn giản nhìn và chọn đáp án như các ứng dụng truyền thống (Anki, Quizlet), TypeWords yêu cầu người dùng thực sự **gõ từng chữ cái** của từ vựng, từ đó tạo "trí nhớ cơ bắp" (muscle memory) mạnh mẽ hơn.

### 1.2 Tính năng chính

| Tính năng | Mô tả |
|-----------|-------|
| **Luyện từ vựng** | 7 chế độ: Gõ theo (FollowWrite), Tự kiểm tra (Identify), Nghe viết (Listen), Chép chính tả (Dictation), Tự do (Free), Ôn tập ngẫu nhiên (Shuffle), Ôn tập (Review) |
| **Luyện bài viết** | Gõ theo câu, chép chính tả từng câu, so sánh song ngữ Anh-Trung |
| **Thuật toán FSRS** | Lên lịch ôn tập thông minh dựa trên đường cong ghi nhớ |
| **Từ yêu thích / Từ sai / Đã thành thạo** | Tự động phân loại từ trong quá trình học |
| **Kho từ vựng phong phú** | CET-4, CET-6, GMAT, GRE, IELTS, SAT, TOEFL, v.v. |
| **Âm thanh bàn phím** | Hiệu ứng âm thanh bàn phím đa dạng (cơ khí, laptop...) |
| **Phím tắt tuỳ chỉnh** | Người dùng có thể tuỳ chỉnh shortcut |
| **Đa ngôn ngữ** | Hỗ trợ 14 ngôn ngữ UI (Anh, Trung, Việt, Nhật, Hàn, v.v.) |
| **Đồng bộ đám mây** | Qua Supabase (tuỳ chọn, người dùng tự cung cấp instance) |
| **Chế độ tối** | Hỗ trợ light/dark mode tự động |
| **VSCode Extension** | Plugin cho VSCode, luyện từ ngay trong IDE |

### 1.3 Đối tượng sử dụng

- Sinh viên chuẩn bị thi CET-4/6, IELTS, TOEFL, GRE...
- Lập trình viên muốn nâng cao vốn từ tiếng Anh kỹ thuật
- Bất kỳ ai muốn luyện từ vựng tiếng Anh bằng phương pháp gõ phím

---

## 2. Công nghệ sử dụng (Tech Stack)

### 2.1 Frontend Framework

| Công nghệ | Phiên bản | Vai trò |
|-----------|-----------|---------|
| **Nuxt 4** | `^4.2.1` | Framework fullstack Vue.js, hỗ trợ SSR/SSG |
| **Vue 3** | `^3.5.25` | UI framework chính |
| **Vue Router** | `^4.6.3` | Điều hướng SPA |
| **Pinia** | `^3.0.3` | State management |
| **Vue I18n** | `^11.2.8` | Đa ngôn ngữ |
| **UnoCSS** | `^66.5.10` | Atomic CSS engine (utility-first) |
| **Vite** | `^7.0.3` | Build tool & Dev server |
| **TypeScript** | `^5.9.3` | Ngôn ngữ lập trình chính |

### 2.2 Thư viện đáng chú ý

| Thư viện | Vai trò |
|----------|---------|
| `ts-fsrs` | Thuật toán lặp lại ngắt quãng FSRS cho ôn tập thông minh |
| `@supabase/supabase-js` | Kết nối Supabase để đồng bộ dữ liệu đám mây |
| `idb-keyval` | Lưu trữ dữ liệu local bằng IndexedDB |
| `compromise` | Xử lý ngôn ngữ tự nhiên tiếng Anh |
| `string-comparison` | So sánh độ tương đồng chuỗi (dùng cho bài kiểm tra từ) |
| `dayjs` | Xử lý ngày tháng |
| `mitt` | Event bus nhẹ cho giao tiếp component |
| `nanoid` | Tạo ID ngẫu nhiên |
| `vue-virtual-scroller` | Cuộn ảo cho danh sách dài |
| `vxe-table` | Component bảng nâng cao |
| `@rrweb/record` | Ghi lại thao tác người dùng (rrweb) |
| `@floating-ui/dom` | Positioning cho tooltips/popovers |
| `axios` | HTTP client |
| `file-saver` | Xuất/tải file |
| `node-forge` | Mã hoá RSA cho mật khẩu |

### 2.3 Dev Tools

| Tool | Vai trò |
|------|---------|
| `unplugin-icons` | Auto-import icons (Iconify) |
| `unplugin-vue-components` | Tự động import Vue components |
| `unplugin-auto-import` | Tự động import APIs |
| `vue-macros` | Macro Vue (Reactivity Transform: `$ref`, `$computed`...) |
| `sass` | CSS preprocessor |
| `prettier` | Code formatter |
| `husky` | Git hooks |
| `commitizen` | Chuẩn hoá commit message |
| `rollup-plugin-visualizer` | Phân tích kích thước bundle |
| `gulp` | Task runner (dùng cho scripts) |

---

## 3. Kiến trúc Monorepo

Dự án sử dụng kiến trúc **pnpm workspace monorepo**, chia thành nhiều package độc lập:

```
TypeWords/
├── apps/                     # Các ứng dụng chạy được
│   ├── nuxt/                 # 🌐 Web app chính (Nuxt 4)
│   ├── vscode/               # 🔌 VSCode Extension (native)
│   └── vscode-web/           # 🔌 VSCode Web Extension (Vite)
│
├── packages/                 # Các package chia sẻ
│   ├── core/                 # 💡 Logic nghiệp vụ chính
│   ├── base/                 # 🧱 UI components cơ sở
│   ├── utils/                # 🛠️ Tiện ích dùng chung
│   └── libs/                 # 📚 Thư viện bên ngoài
│
├── pnpm-workspace.yaml       # Cấu hình workspace
├── package.json              # Root package.json
└── tsconfig.json             # Root TypeScript config
```

### Mối quan hệ giữa các package:

```
apps/nuxt ──────────┐
apps/vscode-web ────┤
                    ├──▶ packages/core (logic nghiệp vụ)
                    │       ├──▶ packages/base (UI components)
                    │       └──▶ packages/utils (tiện ích)
                    │
                    └──▶ packages/libs (thư viện ngoài)
```

**Ý nghĩa kiến trúc:**
- `packages/core`: Chứa toàn bộ logic nghiệp vụ (stores, hooks, types, composables, APIs) — được chia sẻ giữa web app và VSCode extension
- `packages/base`: Chứa các UI component tái sử dụng (Button, Input, Dialog, Toast...) — không phụ thuộc business logic
- `apps/nuxt`: Ứng dụng web chính, kết hợp các package trên thành sản phẩm hoàn chỉnh
- `apps/vscode` + `apps/vscode-web`: Plugin VSCode, cùng dùng `packages/core` để đồng nhất logic

---

## 4. Cấu trúc thư mục chi tiết

### 4.1 `apps/nuxt/` — Ứng dụng web chính

```
apps/nuxt/
├── app/
│   ├── app.vue                        # Entry component
│   ├── error.vue                      # Trang lỗi
│   ├── router.options.ts              # Cấu hình router
│   ├── assets/css/main.scss           # CSS chính
│   ├── components/                    # Components riêng app Nuxt
│   │   ├── FsrsRecordsTable.client.vue   # Bảng dữ liệu FSRS
│   │   ├── MiniProgram.vue               # Mini program component
│   │   └── import/                       # Components import dữ liệu
│   ├── layouts/
│   │   ├── default.vue                # Layout chính (sidebar + content)
│   │   └── empty.vue                  # Layout trống
│   ├── pages/                         # Trang (file-based routing)
│   │   ├── index.vue                  # 🏠 Trang chủ (landing page)
│   │   ├── setting.vue                # ⚙️ Cài đặt
│   │   ├── import.vue                 # 📥 Nhập dữ liệu
│   │   ├── help.vue                   # ❓ Trợ giúp
│   │   ├── about.vue                  # ℹ️ Giới thiệu
│   │   ├── feedback.vue               # 💬 Phản hồi
│   │   ├── doc.vue                    # 📄 Tài liệu
│   │   ├── fsrs.vue                   # 📊 Xem dữ liệu FSRS
│   │   ├── rrweb.vue                  # 🎬 Phát lại thao tác (rrweb)
│   │   ├── test.vue                   # 🧪 Trang test
│   │   ├── nce.vue                    # 📖 New Concept English
│   │   ├── (words)/                   # 📝 Module luyện từ vựng
│   │   │   ├── words.vue              # Danh sách từ điển + từ vựng
│   │   │   ├── dict.vue               # Chi tiết từ điển
│   │   │   ├── dict-list.vue          # Danh sách tất cả từ điển
│   │   │   ├── practice-words/
│   │   │   │   └── [id].vue           # 🎯 Trang luyện từ chính
│   │   │   └── words-test/            # Trang kiểm tra từ
│   │   ├── (articles)/                # 📚 Module luyện bài viết
│   │   │   ├── articles.vue           # Danh sách sách/bài viết
│   │   │   ├── book-list.vue          # Danh sách sách
│   │   │   ├── batch-edit-article.vue # Chỉnh sửa bài hàng loạt
│   │   │   ├── book/                  # Chi tiết sách
│   │   │   └── practice-articles/
│   │   │       └── [id].vue           # 🎯 Trang luyện bài viết chính
│   │   └── (user)/                    # 👤 Module người dùng
│   │       ├── login.vue              # Đăng nhập
│   │       ├── user.vue               # Trang cá nhân
│   │       └── vip.vue                # Gói VIP
│   └── plugins/                       # Nuxt plugins
│       ├── 01.error.client.ts         # Xử lý lỗi global
│       ├── 02.init.client.ts          # Khởi tạo ứng dụng
│       ├── 03.directives.client.ts    # Custom directives (client)
│       └── 04.directives.server.ts    # Custom directives (server)
├── i18n/
│   ├── i18n.xlsx                      # File Excel quản lý bản dịch
│   └── locales/                       # File JSON ngôn ngữ
├── nuxt.config.ts                     # ⚙️ Cấu hình Nuxt
├── server/                            # Server-side code (Nitro)
├── public/                            # Static assets
├── scripts/                           # Build/deploy scripts
├── uno.config.ts                      # Cấu hình UnoCSS
└── gulpfile.js                        # Gulp tasks
```

### 4.2 `packages/core/` — Logic nghiệp vụ

```
packages/core/src/
├── index.ts                           # Entry point (exports)
├── apis/                              # API calls
│   ├── index.ts                       # API tổng hợp
│   ├── dict.ts                        # API từ điển
│   ├── member.ts                      # API thành viên
│   ├── user.ts                        # API người dùng
│   └── words.ts                       # API từ vựng
├── components/                        # Core Vue components
│   ├── word/                          # 📝 Components luyện từ
│   │   ├── TypeWord.vue               # ⭐ Component gõ từ chính (36KB)
│   │   ├── Footer.vue                 # Thanh footer điều khiển
│   │   ├── Statistics.vue             # Thống kê kết quả học
│   │   ├── WordItem.vue               # Hiển thị một từ
│   │   ├── GroupList.vue              # Danh sách nhóm từ
│   │   ├── WordLookupPopover.vue      # Popup tra từ
│   │   ├── WordMarkPickList.vue       # Đánh dấu từ
│   │   ├── TranslationList.vue        # Danh sách bản dịch
│   │   ├── PracticeSettingDialog.vue  # Cài đặt luyện tập
│   │   ├── ShufflePracticeSettingDialog.vue  # Cài đặt ôn tập ngẫu nhiên
│   │   ├── PracticeWordListDialog.vue # Xem danh sách từ đang luyện
│   │   ├── VolumeSettingMiniDialog.vue # Cài đặt âm lượng
│   │   └── ChangeLastPracticeIndexDialog.vue
│   ├── article/                       # 📚 Components luyện bài viết
│   │   ├── TypingArticle.vue          # ⭐ Component gõ bài viết chính (31KB)
│   │   ├── EditArticle.vue            # Chỉnh sửa bài viết (31KB)
│   │   ├── EditBook.vue               # Chỉnh sửa sách
│   │   ├── TypingWord.vue             # Gõ từ trong bài viết
│   │   ├── Space.vue                  # Khoảng trắng
│   │   ├── ArticleAudio.vue           # Audio bài viết
│   │   ├── QuestionForm.vue           # Form câu hỏi
│   │   └── QuestionItem.vue           # Mục câu hỏi
│   ├── dialog/                        # Hộp thoại
│   ├── list/                          # Components danh sách
│   ├── setting/                       # Components cài đặt
│   ├── slide/                         # Slide components
│   ├── user/                          # Components người dùng
│   ├── channel-icons/                 # Icons kênh
│   ├── About.vue                      # Giới thiệu
│   ├── BaseTable.vue                  # Bảng dữ liệu cơ sở
│   ├── Book.vue                       # Sách
│   ├── EditAbleText.vue               # Text có thể chỉnh sửa
│   ├── Empty.vue                      # Trạng thái rỗng
│   ├── Header.vue                     # Header
│   ├── ImportBanner.vue               # Banner nhập dữ liệu
│   ├── Logo.vue                       # Logo
│   ├── Panel.vue                      # Panel bên phải
│   ├── PracticeLayout.vue             # Layout luyện tập
│   ├── ResourceCard.vue               # Card tài nguyên
│   └── StageProgress.vue              # Tiến trình giai đoạn
├── composables/                       # Vue composables
│   ├── useDataSyncPersistence.ts      # ⭐ Đồng bộ & lưu trữ dữ liệu (20KB)
│   ├── useInit.ts                     # Khởi tạo ứng dụng
│   ├── usePracticePersistence.ts      # Lưu trữ tiến trình luyện tập
│   └── useRrweb.ts                    # Ghi/phát lại thao tác
├── config/                            # Cấu hình
│   ├── env.ts                         # ⭐ Biến môi trường & hằng số (7.6KB)
│   └── auth.ts                        # Cấu hình xác thực
├── hooks/                             # Custom hooks
│   ├── event.ts                       # ⭐ Xử lý sự kiện bàn phím (13.7KB)
│   ├── dict.ts                        # ⭐ Logic từ điển & lấy từ học (8.7KB)
│   ├── sound.ts                       # ⭐ Hệ thống âm thanh (7.2KB)
│   ├── article.ts                     # ⭐ Logic bài viết (16KB)
│   ├── theme.ts                       # Quản lý theme
│   ├── translate.ts                   # Dịch thuật
│   ├── export.ts                      # Xuất dữ liệu
│   ├── fsrs.ts                        # Tích hợp FSRS
│   └── useWordLookup.ts              # Tra từ
├── stores/                            # Pinia stores
│   ├── index.ts                       # Exports
│   ├── base.ts                        # ⭐ Store chính: từ điển, danh sách sách
│   ├── setting.ts                     # ⭐ Store cài đặt
│   ├── practice.ts                    # Store phiên luyện tập
│   ├── runtime.ts                     # Store trạng thái runtime
│   └── user.ts                        # Store người dùng
├── types/                             # TypeScript types
│   ├── index.ts                       # Exports
│   ├── types.ts                       # ⭐ Các interface chính (Word, Article, Dict...)
│   ├── enum.ts                        # ⭐ Enums (chế độ luyện, giai đoạn...)
│   └── func.ts                        # Helper type functions
└── utils/                             # Tiện ích
    ├── index.ts                       # ⭐ Utility functions chính (27KB)
    ├── cache.ts                       # Cache management
    ├── supabase.ts                    # ⭐ Supabase client wrapper
    ├── http.ts                        # HTTP client (axios wrapper)
    ├── base-url.ts                    # Base URL handling
    ├── eventBus.ts                    # Event bus (mitt)
    ├── MessageBox.tsx                 # Message box component
    ├── validation.ts                  # Validation utilities
    ├── rsa-password.ts                # RSA password encryption
    ├── word-test.ts                   # Logic kiểm tra từ
    └── wordLookup.ts                  # Tra từ
```

### 4.3 `packages/base/` — UI Components cơ sở

```
packages/base/src/
├── Audio.vue              # Player audio
├── BaseButton.vue         # Nút bấm
├── BaseIcon.vue           # Icon
├── BaseInput.vue          # Input text
├── Calendar.vue           # Lịch
├── Collapse.vue           # Thu gọn/mở rộng
├── InputNumber.vue        # Input số
├── Loading.vue            # Loading spinner
├── MiniDialog.vue         # Hộp thoại nhỏ
├── OptionButton.vue       # Nút tuỳ chọn
├── Pagination.vue         # Phân trang
├── PopConfirm.vue         # Xác nhận popup
├── Progress.vue           # Thanh tiến trình
├── Slider.vue             # Thanh trượt
├── Switch.vue             # Công tắc bật/tắt
├── Textarea.vue           # Vùng nhập text
├── Tooltip.vue            # Tooltip
├── UploadButton.vue       # Nút upload file
├── checkbox/              # Checkbox components
├── dialog/                # Dialog components
├── form/                  # Form components
├── icon/                  # Icon components
├── radio/                 # Radio button components
├── select/                # Select/dropdown components
├── toast/                 # Toast notification components
├── index.ts               # Exports
└── types.ts               # Component types
```

---

## 5. Luồng dữ liệu (Data Flow)

### 5.1 Luồng khởi tạo ứng dụng

```
Plugin 02.init.client.ts
    │
    ▼
useInit() composable
    │
    ├──▶ ensureHashGuardBeforeInit()    ← Backup dữ liệu khi phát hiện version mới
    │
    ├──▶ store.init()                   ← Load dữ liệu từ điển từ IndexedDB
    │       └──▶ idb-keyval.get('typing-word-dict')
    │           └──▶ parseJsonStr() → checkAndUpgradeSaveDict()
    │               └──▶ setState() → shallowReactive()
    │
    ├──▶ settingStore.init()            ← Load cài đặt từ IndexedDB
    │       └──▶ idb-keyval.get('typing-word-setting')
    │
    ├──▶ dataSync.syncData()            ← Đồng bộ với Supabase (nếu cấu hình)
    │       ├──▶ fetchServerMeta()      ← Lấy metadata từ server
    │       ├──▶ compareResultByType()  ← So sánh local vs remote
    │       ├──▶ Nếu remote mới hơn → pull
    │       └──▶ Nếu local mới hơn → push
    │
    └──▶ Đăng ký $subscribe()           ← Tự động lưu khi state thay đổi
            ├──▶ store.$subscribe → debounce(1000ms) → saveDictState()
            └──▶ settingStore.$subscribe → debounce(1000ms) → saveLocalAndSync()
```

### 5.2 Luồng luyện từ vựng

```
Người dùng chọn từ điển → changeDict()
    │
    ▼
Vào trang /practice-words/[id]
    │
    ▼
getCurrentStudyWord()
    ├──▶ Lấy từ mới: words[lastLearnIndex..lastLearnIndex+perDayStudyNumber]
    │       └──▶ Bỏ qua từ đã thành thạo (ignoreSet)
    └──▶ Lấy từ ôn tập (FSRS):
            ├──▶ Lọc fsrsData theo due <= now
            ├──▶ Sắp xếp theo due tăng dần
            └──▶ Bổ sung thêm nếu không đủ (từ đã học trước đó)
    │
    ▼
TypeWord.vue nhận danh sách từ
    │
    ▼
Chế độ System (7 giai đoạn):
    FollowWriteNewWord → ListenNewWord → DictationNewWord
    → IdentifyReview → ListenReview → DictationReview
    → Complete
    │
    ▼
Mỗi từ: Người dùng gõ → so sánh → đúng/sai
    ├──▶ Đúng: Chuyển từ tiếp theo
    ├──▶ Sai: Đếm wrongTimes, thêm vào wrongWords
    │         └──▶ Tự động thêm vào sổ từ sai (wrong book)
    └──▶ FSRS đánh giá: wrongTimes → Rating (Easy/Good/Hard/Again)
            └──▶ fsrs.next(card, new Date(), grade) → Cập nhật fsrsData
    │
    ▼
Hoàn thành: Cập nhật lastLearnIndex, lưu Statistics
```

### 5.3 Luồng lưu trữ dữ liệu

```
State thay đổi (Pinia store)
    │
    ▼
$subscribe callback (debounce 1s)
    │
    ├──▶ [Local] persistLocalState()
    │       └──▶ idb-keyval.set(key, JSON.stringify({val, version, updated_at}))
    │
    └──▶ [Remote] Supabase sync (nếu cấu hình)
            ├──▶ fetchServerMeta() → So sánh updated_at
            ├──▶ Remote mới hơn? → Kéo về & apply
            └──▶ Local mới hơn? → Đẩy lên upsert()
```

---

## 6. Hệ thống quản lý trạng thái (State Management)

Dự án sử dụng **Pinia** với 5 stores chính:

### 6.1 `useBaseStore` — Store dữ liệu chính

**File:** `packages/core/src/stores/base.ts`

```typescript
interface BaseState {
  simpleWords: string[]       // Danh sách từ đơn giản mặc định (a, an, i, the...)
  load: boolean               // Đã load dữ liệu xong chưa
  word: {
    studyIndex: number         // Index từ điển đang học
    bookList: Dict[]           // Danh sách từ điển (bao gồm 3 hệ thống: Yêu thích, Sai, Đã thành thạo)
  }
  article: {
    bookList: Dict[]           // Danh sách sách bài viết
    studyIndex: number         // Index sách đang học
  }
  dictListVersion: number      // Phiên bản danh sách từ điển
  fsrsData: Record<string, Card>  // Dữ liệu FSRS (đường cong ghi nhớ cho mỗi từ)
  noteData: Record<string, string>  // Ghi chú cho từng từ
}
```

**Getters quan trọng:**
- `sdict`: Từ điển đang được học hiện tại
- `collectWord`, `wrong`, `known`: 3 từ điển hệ thống (yêu thích, từ sai, đã thành thạo)
- `knownWordsSet`: Set từ đã thành thạo (dùng để bỏ qua khi luyện)
- `currentGroup`: Nhóm từ hiện tại đang học
- `currentStudyProgress`: Phần trăm hoàn thành
- `getDictCompleteDate`: Ước tính số ngày còn lại để hoàn thành

**Actions quan trọng:**
- `init()`: Load dữ liệu từ IndexedDB
- `changeDict(val)`: Chuyển sang từ điển khác
- `changeBook(val)`: Chuyển sang sách khác
- `setState(obj)`: Khôi phục toàn bộ state (dùng khi sync/import)

### 6.2 `useSettingStore` — Store cài đặt

**File:** `packages/core/src/stores/setting.ts`

```typescript
interface SettingState {
  // Âm thanh
  soundType: string              // 'us' hoặc 'uk' (giọng Mỹ/Anh)
  wordSound: boolean             // Bật/tắt phát âm từ
  wordSoundVolume: number        // Âm lượng phát âm
  keyboardSound: boolean         // Bật/tắt âm bàn phím
  keyboardSoundFile: string      // File âm bàn phím (cơ khí, laptop...)
  effectSound: boolean           // Bật/tắt âm hiệu ứng

  // Luyện tập
  repeatCount: number            // Số lần lặp lại mỗi từ
  dictation: boolean             // Chế độ chép chính tả
  translate: boolean             // Hiện bản dịch
  ignoreCase: boolean            // Bỏ qua hoa/thường
  autoNextWord: boolean          // Tự động chuyển từ kế tiếp
  wordPracticeMode: WordPracticeMode  // Chế độ luyện (System/Free/Shuffle...)
  wordPracticeType: WordPracticeType  // Loại luyện (FollowWrite/Spell/Dictation...)
  wordReviewRatio: number        // Tỷ lệ từ ôn tập so với từ mới

  // FSRS
  fsrsEasyLimit: number          // Ngưỡng Easy (≤0 sai → Easy)
  fsrsGoodLimit: number          // Ngưỡng Good (≤3 sai → Good)
  fsrsHardLimit: number          // Ngưỡng Hard (≤6 sai → Hard, >6 → Again)
  fsrsParameters: FSRSParameters // Tham số thuật toán FSRS

  // Giao diện
  theme: string                  // 'auto' / 'light' / 'dark'
  showToolbar: boolean           // Hiện thanh công cụ
  showPanel: boolean             // Hiện panel bên phải
  fontSize: {...}                // Kích thước font

  // Phím tắt
  shortcutKeyMap: Record<string, string>  // Map phím tắt tuỳ chỉnh
}
```

### 6.3 `usePracticeStore` — Store phiên luyện tập

**File:** `packages/core/src/stores/practice.ts`

Quản lý trạng thái của phiên luyện tập hiện tại:

```typescript
interface PracticeState {
  stage: WordPracticeStage    // Giai đoạn hiện tại
  startDate: number           // Thời điểm bắt đầu
  spend: number               // Thời gian đã dùng (giây)
  total: number               // Tổng số từ
  newWordNumber: number       // Số từ mới
  reviewWordNumber: number    // Số từ ôn tập
  inputWordNumber: number     // Số từ đã gõ
  wrong: number               // Số lần sai
  timerPaused: boolean        // Timer tạm dừng
  segments: [number, number][]  // Các đoạn thời gian học
}
```

### 6.4 `useRuntimeStore` — Store runtime

Quản lý trạng thái runtime không cần persist:

```typescript
interface RuntimeState {
  disableEventListener: boolean   // Tắt listener sự kiện
  modalList: Array<{id, close}>   // Danh sách modal đang mở
  editDict: Dict                  // Từ điển đang chỉnh sửa
  showDictModal: boolean          // Hiện modal từ điển
  isNew: boolean                  // Có phiên bản mới
  isError: boolean                // Có lỗi đồng bộ
  globalLoading: boolean          // Đang loading global
}
```

### 6.5 `useUserStore` — Store người dùng

Quản lý thông tin đăng nhập và profile (dùng cho phiên bản chính thức với backend).

---

## 7. Các module chức năng chính

### 7.1 Module luyện từ vựng

#### Chế độ luyện tập (`WordPracticeMode`)

| Chế độ | Giá trị | Mô tả | Các giai đoạn |
|--------|---------|-------|---------------|
| `System` | 0 | Học thông minh (mặc định) | FollowWrite → Listen → Dictation (mới) → Identify → Listen → Dictation (ôn) → Hoàn thành |
| `Free` | 1 | Tự do, không ràng buộc | FollowWrite → Hoàn thành |
| `IdentifyOnly` | 2 | Chỉ tự kiểm tra | Identify (mới) → Identify (ôn) → Hoàn thành |
| `DictationOnly` | 3 | Chỉ chép chính tả | Dictation (mới) → Dictation (ôn) → Hoàn thành |
| `ListenOnly` | 4 | Chỉ nghe viết | Listen (mới) → Listen (ôn) → Hoàn thành |
| `Shuffle` | 5 | Ôn tập ngẫu nhiên | Shuffle → Hoàn thành |
| `Review` | 6 | Ôn tập | Identify → Listen → Dictation (ôn) → Hoàn thành |
| `ShuffleWordsTest` | 7 | Kiểm tra ngẫu nhiên | Bài kiểm tra |
| `ReviewWordsTest` | 8 | Kiểm tra ôn tập | Bài kiểm tra |

#### Loại luyện tập (`WordPracticeType`)

| Loại | Mô tả |
|------|-------|
| `FollowWrite` | Gõ theo: Nhìn từ và gõ lại |
| `Spell` | Đánh vần: Nhìn nghĩa và gõ từ |
| `Identify` | Tự kiểm tra: Xem từ, tự đánh giá biết/không biết |
| `Listen` | Nghe viết: Nghe phát âm và gõ từ |
| `Dictation` | Chép chính tả: Xem nghĩa, gõ từ (không nhìn từ gốc) |

#### Thuật toán FSRS

Dự án sử dụng thư viện `ts-fsrs` để triển khai thuật toán Free Spaced Repetition Scheduler:

```typescript
// hooks/fsrs.ts
function getGradeByWrongTimes(wrongTimes: number): Rating {
  if (wrongTimes <= fsrsEasyLimit)  return Rating.Easy    // ≤0 sai
  if (wrongTimes <= fsrsGoodLimit)  return Rating.Good    // ≤3 sai
  if (wrongTimes <= fsrsHardLimit)  return Rating.Hard    // ≤6 sai
  return Rating.Again                                      // >6 sai
}

function nextCard(card: Card, grade: Grade): Card {
  return fsrs.next(card, new Date(), grade).card
  // → Tính toán ngày ôn tập tiếp theo (due date)
}
```

**Cách hoạt động:**
1. Khi người dùng gõ một từ, hệ thống đếm số lần sai (`wrongTimes`)
2. Dựa trên `wrongTimes`, chuyển thành Rating (Easy/Good/Hard/Again)
3. FSRS tính toán ngày ôn tập tiếp theo (`due`) cho từ đó
4. Khi `due <= now`, từ sẽ xuất hiện trong danh sách ôn tập

### 7.2 Module luyện bài viết

#### Xử lý văn bản

File `hooks/article.ts` chứa logic phức tạp để phân tích câu tiếng Anh:

- **`parseSentence()`**: Tokenize câu thành các từ/ký hiệu
  - Nhận diện: tiền tệ ($1,000), số (3.14), viết tắt (U.S.A.), từ có dấu nháy (it's, mother-in-law)
  - Phân loại: `Word`, `Number`, `Symbol`
  - Tính toán `nextSpace` (có khoảng trắng sau từ không)

- **`splitEnArticle2()`**: Tách đoạn văn thành câu
  - Xử lý viết tắt (Mr., Dr., U.S.)
  - Xử lý dấu ngoặc kép thông minh
  - Xử lý số thập phân, phần trăm

- **`genArticleSectionData()`**: Tạo dữ liệu cấu trúc cho bài viết
  - Chia thành sections (đoạn) → sentences (câu) → words (từ)
  - Ghép bản dịch tương ứng
  - Ghép vị trí audio (LRC timestamps)

### 7.3 Hệ thống âm thanh

File `hooks/sound.ts` quản lý toàn bộ âm thanh:

| Hook | Chức năng |
|------|-----------|
| `useSound()` | Quản lý audio cơ bản (load, play) |
| `usePlayKeyboardAudio()` | Âm bàn phím khi gõ (5 loại: cơ khí 1-2, cũ, laptop...) |
| `usePlayBeep()` | Âm "beep" khi sai |
| `usePlayCorrect()` | Âm khi đúng |
| `usePlayWordAudio()` | Phát âm từ (qua Youdao API + TTS fallback) |
| `useTTsPlayAudio()` | Text-to-Speech (Web Speech API) |

**API phát âm:** `https://dict.youdao.com/dictvoice?audio={word}&type=2` (Mỹ) / `type=1` (Anh)

**Fallback TTS:** Khi API Youdao lỗi, tự động chuyển sang Web Speech API của trình duyệt.

### 7.4 Hệ thống sự kiện bàn phím

File `hooks/event.ts` là một trong những file phức tạp nhất, xử lý toàn bộ input bàn phím:

**Tính năng:**
- Mapping `KeyCode` ↔ Ký tự (bao gồm Shift variants)
- Hỗ trợ mobile: Tạo hidden input để bắt sự kiện bàn phím ảo
- Xử lý IME (Input Method Editor): Phát hiện composition (gõ tiếng Trung/Nhật) và cảnh báo
- Phân loại sự kiện: Typing input vs Shortcut keys
- Hỗ trợ từ có chứa dấu cách (ví dụ: "ice cream")
- Event bus (`mitt`): `EventKey.onTyping`, `EventKey.keydown`, `EventKey.keyup`

**Phím tắt mặc định:**

| Phím tắt | Chức năng |
|----------|-----------|
| `Escape` | Hiện/ẩn từ |
| `Tab` | Bỏ qua từ |
| `Enter` | Thêm/bỏ yêu thích |
| `` ` `` | Đánh dấu đã biết |
| `Ctrl+→/←` | Từ tiếp theo/trước |
| `Alt+→/←` | Chương tiếp/trước |
| `Ctrl+P` | Phát âm từ |
| `Ctrl+Z` | Hiện/ẩn bản dịch |
| `Ctrl+I` | Bật/tắt chép chính tả |
| `Ctrl+Q` | Đổi theme |
| `Ctrl+M` | Chế độ tối giản |
| `1/2/3/4` | Chọn đáp án (khi tự kiểm tra) |

---

## 8. Hệ thống Type/Interface chính

### 8.1 `Word` — Cấu trúc dữ liệu từ vựng

```typescript
type Word = {
  id?: string
  custom?: boolean              // Từ tuỳ chỉnh
  word: string                  // Từ tiếng Anh
  phonetic0: string             // Phiên âm Mỹ
  phonetic1: string             // Phiên âm Anh
  trans: {                      // Các nghĩa
    pos: string                 // Từ loại (n., v., adj....)
    cn: string                  // Nghĩa tiếng Trung
    frequency?: Frequency       // Tần suất sử dụng (Rare/Uncommon/Common)
  }[]
  sentences: {c: string, cn: string}[]    // Câu ví dụ
  phrases: {c: string, cn: string}[]      // Cụm từ
  synos: {pos: string, cn: string, ws: string[]}[]  // Từ đồng nghĩa
  relWords: {                   // Từ liên quan
    root: string                // Gốc từ
    rels: {pos: string, words: {c: string, cn: string}[]}[]
  }
  etymology: {t: string, d: string}[]     // Từ nguyên
}
```

### 8.2 `Dict` — Cấu trúc từ điển

```typescript
interface Dict extends DictResource {
  lastLearnIndex: number       // Vị trí đã học đến
  perDayStudyNumber: number    // Số từ mỗi ngày
  words: Word[]                // Danh sách từ
  articles: Article[]          // Danh sách bài viết
  statistics: Statistics[]     // Thống kê các phiên học
  custom: boolean              // Từ điển tuỳ chỉnh
  system?: boolean             // Từ điển hệ thống (yêu thích/sai/đã biết)
  complete: boolean            // Đã hoàn thành
  // ... các trường backend
}
```

### 8.3 `Article` — Cấu trúc bài viết

```typescript
interface Article {
  id?: number | string
  title: string                // Tiêu đề
  titleTranslate: string       // Tiêu đề dịch
  text: string                 // Nội dung văn bản
  textTranslate: string        // Nội dung dịch
  newWords: Word[]             // Từ mới trong bài
  sections: Sentence[][]       // Các đoạn → câu
  audioSrc: string             // URL audio
  audioFileId: string          // ID file audio local
  lrcPosition?: number[][]     // Vị trí LRC (timestamp audio)
  questions?: {...}[]          // Câu hỏi trắc nghiệm
}
```

### 8.4 `Sentence` — Cấu trúc câu

```typescript
interface Sentence {
  text: string                 // Văn bản câu
  translate: string            // Bản dịch
  words: ArticleWord[]         // Các từ đã tokenize
  audioPosition: number[]      // Vị trí audio [start, end]
}
```

### 8.5 `PracticeData` — Dữ liệu phiên luyện

```typescript
interface PracticeData {
  index: number                // Vị trí từ hiện tại
  words: Word[]                // Danh sách từ luyện
  wrongWords: Word[]           // Từ gõ sai
  excludeWords: string[]       // Từ được bỏ qua
  wrongTimesMap: Record<string, number>  // Map từ → số lần sai
  ratingMap: Record<string, Rating>      // Map từ → FSRS rating
  question: Question           // Câu hỏi tự kiểm tra
}
```

---

## 9. Hệ thống Hooks & Composables

### 9.1 Hooks (packages/core/src/hooks/)

| File | Hook chính | Chức năng |
|------|-----------|-----------|
| `event.ts` | `useStartKeyboardEventListener()` | Bắt và phân phối sự kiện bàn phím toàn cục |
| | `useEventListener()` | Wrapper cho addEventListener hỗ trợ mobile/IME |
| | `useOnKeyboardEventListener()` | Lắng nghe keydown/keyup qua event bus |
| `dict.ts` | `useWordOptions()` | Toggle yêu thích, đã biết, xoá từ sai |
| | `useArticleOptions()` | Toggle yêu thích bài viết |
| | `getCurrentStudyWord()` | ⭐ Lấy danh sách từ mới + từ ôn tập cho phiên hiện tại |
| | `useGetDict()` | Load từ điển theo route params |
| `sound.ts` | `usePlayKeyboardAudio()` | Phát âm bàn phím khi gõ |
| | `usePlayWordAudio()` | Phát âm từ (Youdao + TTS fallback) |
| | `usePlayBeep()` | Phát âm khi sai |
| | `usePlayCorrect()` | Phát âm khi đúng |
| `article.ts` | `parseSentence()` | Tokenize câu tiếng Anh |
| | `genArticleSectionData()` | Tạo cấu trúc dữ liệu bài viết |
| | `splitEnArticle2()` | Tách đoạn văn thành câu |
| | `usePlaySentenceAudio()` | Phát audio từng câu |
| `fsrs.ts` | `useGetGradeByWrongTimes()` | Chuyển số lần sai → FSRS Rating |
| | `useNextCard()` | Tính toán thẻ FSRS tiếp theo |
| `theme.ts` | Theme management | Quản lý chế độ sáng/tối |
| `translate.ts` | Translation helpers | Hỗ trợ dịch thuật |

### 9.2 Composables (packages/core/src/composables/)

| File | Composable | Chức năng |
|------|-----------|-----------|
| `useInit.ts` | `useInit()` | ⭐ Khởi tạo toàn bộ ứng dụng: load data, sync, đăng ký watchers |
| `useDataSyncPersistence.ts` | `useDataSyncPersistence()` | ⭐ Đồng bộ dữ liệu local ↔ Supabase |
| `usePracticePersistence.ts` | Practice cache | Lưu/phục hồi cache luyện tập |
| `useRrweb.ts` | Recording | Ghi lại thao tác người dùng bằng rrweb |

---

## 10. Hệ thống đồng bộ dữ liệu (Data Sync)

### 10.1 Lưu trữ local

- **Công nghệ:** IndexedDB thông qua thư viện `idb-keyval`
- **Các key chính:**

| Key | Nội dung | Phiên bản |
|-----|----------|-----------|
| `typing-word-dict` | Toàn bộ dữ liệu từ điển, sách, từ yêu thích/sai/đã biết, thống kê, FSRS | v4 |
| `typing-word-setting` | Cài đặt người dùng | v22 |
| `practice_word_cache` | Cache phiên luyện từ vựng | — |
| `practice_article_cache` | Cache phiên luyện bài viết | — |
| `type-words-app-version` | Phiên bản ứng dụng | v3 |
| `type-words-backup-*` | Bản sao lưu tự động (tối đa 15) | — |

### 10.2 Đồng bộ Supabase

Người dùng có thể tự cung cấp Supabase instance (URL + API Key) để đồng bộ dữ liệu giữa các thiết bị.

**Bảng dữ liệu:** `typewords_data`

| Column | Type | Mô tả |
|--------|------|-------|
| `type` | enum | `dict` / `setting` / `practice_word` / `practice_article` |
| `data` | jsonb | Dữ liệu |
| `data_version` | integer | Phiên bản schema |
| `updated_at` | timestamp | Thời gian cập nhật cuối |

**Chiến lược đồng bộ:**
1. Khi ứng dụng khởi tạo: So sánh `updated_at` local vs remote
2. Remote mới hơn → Pull về local
3. Local mới hơn → Push lên remote
4. Khi tab visibility thay đổi (người dùng quay lại): Pull để đảm bảo dữ liệu mới nhất
5. Khi state thay đổi: Debounce 1s → Lưu local → So sánh & sync remote

### 10.3 Hệ thống backup

- Tự động tạo snapshot khi phát hiện phiên bản mới (dựa trên git commit hash)
- Lưu tối đa 15 bản backup trong IndexedDB
- Mỗi bản chứa: dict, setting, practice caches

### 10.4 Nâng cấp dữ liệu (Migration)

Các hàm `checkAndUpgradeSaveDict()` và `checkAndUpgradeSaveSetting()` xử lý migration khi phiên bản schema thay đổi, đảm bảo tương thích ngược.

---

## 11. Đa ngôn ngữ (i18n)

### Cấu hình

- **Thư viện:** `@nuxtjs/i18n` + `vue-i18n`
- **Chiến lược:** `no_prefix` (không thêm prefix ngôn ngữ vào URL)
- **Ngôn ngữ mặc định:** Tiếng Trung (`zh`)

### Các ngôn ngữ hỗ trợ

| Code | Ngôn ngữ |
|------|----------|
| `en` | English |
| `zh` | 中文 (Trung giản thể) |
| `tw` | 繁體中文 (Trung phồn thể) |
| `vi` | Tiếng Việt |
| `ja` | 日本語 (Nhật) |
| `ko` | 한국어 (Hàn) |
| `es` | Español |
| `fr` | Français |
| `de` | Deutsch |
| `pt` | Português |
| `ru` | Русский |
| `uk` | Українська |
| `th` | ไทย |
| `id` | Bahasa Indonesia |

### Quản lý bản dịch

- File bản dịch nằm tại `apps/nuxt/i18n/locales/*.json`
- File Excel `i18n.xlsx` dùng để quản lý tập trung các bản dịch
- Có script (gulp) tự động chuyển đổi Excel ↔ JSON

---

## 12. Hệ thống Routes & Pages

### File-based routing (Nuxt 4)

| Route | File | Mô tả |
|-------|------|-------|
| `/` | `pages/index.vue` (55KB) | Trang chủ / Landing page |
| `/words` | `pages/(words)/words.vue` (32KB) | Danh sách từ điển & quản lý từ |
| `/dict-list` | `pages/(words)/dict-list.vue` | Thư viện từ điển |
| `/dict/:id` | `pages/(words)/dict.vue` (29KB) | Chi tiết từ điển |
| `/practice-words/:id` | `pages/(words)/practice-words/[id].vue` (41KB) | ⭐ **Trang luyện từ chính** |
| `/words-test/:id` | `pages/(words)/words-test/` | Bài kiểm tra từ |
| `/articles` | `pages/(articles)/articles.vue` (13KB) | Danh sách sách & bài viết |
| `/book-list` | `pages/(articles)/book-list.vue` | Thư viện sách |
| `/book/:id` | `pages/(articles)/book/` | Chi tiết sách |
| `/practice-articles/:id` | `pages/(articles)/practice-articles/[id].vue` (23KB) | ⭐ **Trang luyện bài viết** |
| `/batch-edit-article` | `pages/(articles)/batch-edit-article.vue` | Chỉnh sửa bài hàng loạt |
| `/setting` | `pages/setting.vue` (33KB) | Cài đặt |
| `/import` | `pages/import.vue` (55KB) | Nhập dữ liệu |
| `/login` | `pages/(user)/login.vue` (24KB) | Đăng nhập |
| `/user` | `pages/(user)/user.vue` (20KB) | Trang cá nhân |
| `/vip` | `pages/(user)/vip.vue` (18KB) | Gói VIP |
| `/help` | `pages/help.vue` | Trợ giúp |
| `/about` | `pages/about.vue` | Giới thiệu |
| `/doc` | `pages/doc.vue` (13KB) | Tài liệu |
| `/fsrs` | `pages/fsrs.vue` | Xem dữ liệu FSRS |
| `/rrweb` | `pages/rrweb.vue` (11KB) | Phát lại thao tác |

### Route Rules

```typescript
routeRules: {
  '/words': { ssr: false },       // Client-side rendering
  '/articles': { ssr: false },    // Client-side rendering
  '/setting': { ssr: false },     // Client-side rendering
  '/rrweb': { ssr: false },       // Client-side rendering
  '/book/nce1': { prerender: true },  // Static pre-render
  '/book/nce2': { prerender: true },
  '/book/nce3': { prerender: true },
  '/book/nce4': { prerender: true },
}
```

---

## 13. Component UI cơ sở (Base Components)

Package `@typewords/base` cung cấp bộ UI components tự xây dựng (không dùng thư viện UI ngoài):

| Component | File | Chức năng |
|-----------|------|-----------|
| `BaseButton` | BaseButton.vue | Nút bấm (primary/secondary/text...) |
| `BaseInput` | BaseInput.vue | Input text |
| `BaseIcon` | BaseIcon.vue | Icon wrapper |
| `Audio` | Audio.vue (19KB) | Player audio phức tạp |
| `Calendar` | Calendar.vue (7KB) | Lịch (streak tracking) |
| `Collapse` | Collapse.vue | Thu gọn/mở rộng |
| `InputNumber` | InputNumber.vue (5KB) | Input số |
| `Loading` | Loading.vue | Spinner |
| `MiniDialog` | MiniDialog.vue | Dialog nhỏ |
| `OptionButton` | OptionButton.vue | Nút tuỳ chọn |
| `Pagination` | Pagination.vue (7KB) | Phân trang |
| `PopConfirm` | PopConfirm.vue (4KB) | Popup xác nhận |
| `Progress` | Progress.vue | Thanh tiến trình |
| `Slider` | Slider.vue (12KB) | Thanh trượt |
| `Switch` | Switch.vue | Toggle switch |
| `Textarea` | Textarea.vue | Textarea |
| `Tooltip` | Tooltip.vue | Tooltip |
| `UploadButton` | UploadButton.vue | Upload file |
| `Dialog` | dialog/ | Hệ thống dialog |
| `Select` | select/ | Dropdown select |
| `Checkbox` | checkbox/ | Checkbox |
| `Radio` | radio/ | Radio button |
| `Toast` | toast/ | Thông báo toast |
| `Form` | form/ | Form wrapper |

---

## 14. Triển khai (Deployment)

### 14.1 Development

```bash
pnpm install          # Cài đặt dependencies
pnpm run dev          # Khởi chạy dev server (port 5567)
```

### 14.2 Production Build

```bash
pnpm run build        # Build static site (SSG)
pnpm run generate     # Tương tự build
```

### 14.3 Docker

```dockerfile
# Dockerfile sử dụng multi-stage build
# Build → nginx serve static files → Port 80
docker build -t typewords .
docker run -d -p 3000:80 --name typewords typewords
```

```yaml
# docker-compose.yml
services:
  typewords:
    image: zyronon/typewords:latest
    ports:
      - "3000:80"
```

### 14.4 VSCode Extension

```bash
pnpm -F @typewords/vscode-web build    # Build VSCode Web Extension
```

### 14.5 SEO

Dự án có cấu hình SEO rất kỹ lưỡng:
- Structured data (JSON-LD): WebSite, SoftwareApplication, FAQPage
- Open Graph meta tags
- Twitter Card meta tags
- Canonical URL
- Sitemap generation
- Prerender cho các trang tĩnh (New Concept English books)

---

## 15. Tóm tắt đánh giá

### 15.1 Điểm mạnh

| Khía cạnh | Đánh giá |
|-----------|----------|
| **Kiến trúc** | ✅ Monorepo rõ ràng, tách biệt logic nghiệp vụ (core) và UI (base), dễ mở rộng |
| **Tech Stack** | ✅ Hiện đại: Nuxt 4, Vue 3, Pinia, TypeScript, Vite 7, UnoCSS |
| **Type Safety** | ✅ TypeScript toàn bộ, interfaces chi tiết cho Word, Article, Dict... |
| **Offline-first** | ✅ Dữ liệu lưu IndexedDB, hoạt động hoàn toàn offline |
| **Data Sync** | ✅ Đồng bộ Supabase tuỳ chọn, chiến lược merge thông minh |
| **Thuật toán** | ✅ FSRS state-of-the-art cho ôn tập ngắt quãng |
| **Đa ngôn ngữ** | ✅ 14 ngôn ngữ, quản lý bằng Excel |
| **Đa nền tảng** | ✅ Web + VSCode Extension, chia sẻ core logic |
| **SEO** | ✅ Cấu hình SEO kỹ lưỡng (structured data, meta tags, sitemap) |
| **DX** | ✅ Auto-import, hot reload, Vue macros, prettier, husky |
| **Tự xây dựng UI** | ✅ Bộ base components tự phát triển, không phụ thuộc UI library |
| **Backup** | ✅ Tự động backup khi phát hiện version mới (15 bản) |

### 15.2 Điểm cần lưu ý

| Khía cạnh | Nhận xét |
|-----------|----------|
| **Kích thước file** | ⚠️ Một số file Vue rất lớn (practice-words: 41KB, import: 55KB, index: 55KB) — có thể cần tách nhỏ hơn |
| **TypeScript** | ⚠️ `strict: false`, `typeCheck: false` — bỏ qua type checking khi build |
| **Testing** | ⚠️ Không thấy unit test hoặc e2e test (`"test": ""` trong package.json) |
| **Comment** | ⚠️ Comment chủ yếu bằng tiếng Trung — có thể gây khó khăn cho contributor quốc tế |
| **Backend dependency** | ⚠️ Một số tính năng (login, VIP, sync qua API) phụ thuộc backend riêng (`api.typewords.cc`) |

### 15.3 Tóm tắt kiến trúc tổng quan

```
┌───────────────────────────────────────────────────────┐
│                    USER (Browser)                      │
├───────────────────────────────────────────────────────┤
│  ┌─────────────┐  ┌─────────────┐  ┌──────────────┐  │
│  │  Nuxt App   │  │  VSCode Web │  │ VSCode Native│  │
│  │  (apps/nuxt)│  │  Extension  │  │  Extension   │  │
│  └──────┬──────┘  └──────┬──────┘  └──────┬───────┘  │
│         │                │                │           │
│  ┌──────▼────────────────▼────────────────▼───────┐  │
│  │              packages/core                      │  │
│  │  ┌──────┐ ┌───────┐ ┌─────┐ ┌──────────────┐  │  │
│  │  │Stores│ │ Hooks │ │Types│ │ Composables  │  │  │
│  │  └──┬───┘ └───┬───┘ └──┬──┘ └──────┬───────┘  │  │
│  │     │         │        │           │           │  │
│  │  ┌──▼─────────▼────────▼───────────▼────────┐  │  │
│  │  │           Business Logic                  │  │  │
│  │  │  • FSRS Scheduling  • Keyboard Events     │  │  │
│  │  │  • Sound System     • Article Parsing     │  │  │
│  │  │  • Data Migration   • Word Lookup         │  │  │
│  │  └──────────────────────────────────────────┘  │  │
│  └────────────────────────────────────────────────┘  │
│                                                       │
│  ┌────────────────────────────────────────────────┐  │
│  │              packages/base                      │  │
│  │  Button, Input, Dialog, Toast, Select...        │  │
│  └────────────────────────────────────────────────┘  │
├───────────────────────────────────────────────────────┤
│                    DATA LAYER                          │
│  ┌──────────────┐  ┌──────────────┐  ┌────────────┐  │
│  │  IndexedDB   │  │   Supabase   │  │  Youdao    │  │
│  │  (idb-keyval)│  │  (Optional)  │  │  Dict API  │  │
│  │  Local Store │  │  Cloud Sync  │  │  TTS API   │  │
│  └──────────────┘  └──────────────┘  └────────────┘  │
└───────────────────────────────────────────────────────┘
```

---

> 📝 **Ghi chú:** Tài liệu này được tạo bằng cách phân tích toàn bộ mã nguồn dự án TypeWords. Mọi thông tin được trích xuất trực tiếp từ source code, không có suy đoán.
>
> 📅 Ngày phân tích: 22/06/2026
