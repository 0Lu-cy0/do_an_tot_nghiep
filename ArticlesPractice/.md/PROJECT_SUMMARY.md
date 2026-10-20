# Articles Practice — Project Summary

> **Mục đích file này:** Tài liệu tổng hợp toàn bộ dự án. Đọc file này trước khi tiếp tục phát triển để tiết kiệm thời gian và token.
>
> **Ngày tạo:** 2026-06-22  
> **Cập nhật:** 2026-06-29  
> **Trạng thái:** Hoàn tất toàn bộ các tính năng cốt lõi. Gồm: Sidebar navigation trái với các trang danh sách bài, tạo bài, thống kê và cài đặt; Pipeline 5 bước (extract → compress → upload → transcribe/split/map → translate) với word-level timestamp mapping; Continuous full-audio playback (không cắt clip); AudioPlayer compact 1 hàng với volume popover + speed dropdown; Giao diện gõ chữ hỗ trợ Accessibility WCAG 2.1 AA.

---

## 1. Nguồn gốc & Mục tiêu

**Yêu cầu gốc** (xem `context.md`):
- Tách **duy nhất** chức năng "Luyện Bài Viết" (`/practice-articles/:id`) từ dự án **TypeWords** (Nuxt 4 + Vue 3 monorepo) thành web app **độc lập**.
- Viết lại hoàn toàn bằng **React + TypeScript + Vite** — không copy code Vue.
- Tham khảo TypeWords về logic và UX.

**Dự án gốc TypeWords** nằm tại:
```
D:\DoAnTotNghiep\Ý tưởng 2\Du_an_mau\TypeWords\
```

**Các file gốc đã tham khảo:**
| File gốc (Vue) | Vai trò | File React tương ứng |
|----------------|---------|---------------------|
| `packages/core/src/components/article/TypingArticle.vue` (1066 dòng) | Typing engine chính, keystrokes, cursor, dictation | `src/hooks/useTypingEngine.ts` |
| `packages/core/src/components/article/TypingWord.vue` | Highlight đúng/sai từng ký tự | `src/components/TypingWord.tsx` |
| `packages/core/src/hooks/article.ts` → `parseSentence()` | Text tokenizer (regex) | `src/utils/textParser.ts` |
| `packages/core/src/hooks/sound.ts` | Web Audio API keyboard sounds | `src/hooks/useKeyboardSound.ts` |
| `packages/core/src/types/types.ts` | Interface definitions | `src/types/index.ts` |
| `apps/nuxt/app/pages/(articles)/practice-articles/[id].vue` | Page entry, lifecycle | `src/App.tsx` |

---

## 2. Tech Stack

| Layer | Thư viện | Version | Ghi chú |
|-------|---------|---------|---------|
| Build | Vite | 5.4.x | Dùng v5 vì Node 22.5.1 không tương thích Vite 8 |
| UI | React | 18.3.x | Dùng v18 cho ổn định với Vite 5 |
| Language | TypeScript | ~5.6 | |
| Styling | Tailwind CSS | 3.4.x | PostCSS plugin mode (không phải v4 Vite plugin) |
| Audio | Web Audio API | native | Tổng hợp sound bằng code, không cần file audio |
| Dictionary | dictionaryapi.dev | free | REST API, không cần key |
| Persistence | localStorage | native | Debounced save, key: `practice_progress_{articleId}` |

**Node.js yêu cầu:** v22.5.1+ (đã test). Nếu nâng lên Node 22.12+, có thể upgrade lên Vite 8 + React 19 + Tailwind v4.

---

## 3. Cấu trúc thư mục

```
ArticlesPractice/
├── .md/                        # ← Bạn đang ở đây
│   └── PROJECT_SUMMARY.md
├── context/
│   ├── context.md              # Yêu cầu gốc frontend (đừng xóa)
│   ├── context2.md             # Yêu cầu backend pipeline
│   ├── context3.md             # Yêu cầu Create Flow + Pipeline Integration
│   ├── CONTEXT_URL_FEATURE.md  # Yêu cầu URL download feature
│   ├── CONTEXT_REPLACE_GEMINI_WITH_GROQ.md  # Thay Gemini bằng Groq
│   ├── CONTEXT_LIST_PAGE_AND_REMAINING.md   # ListPage + Settings + Wrong Words
│   ├── CONTEXT_AUDIT_DELETE_LISTPAGE.md      # Kiểm tra chức năng xóa bài
│   ├── CONTEXT_AUDIT_PIPELINE_ROBUSTNESS.md  # Tăng cường pipeline
│   ├── CONTEXT_WHISPER_PROMPT_SEGMENTATION.md  # Prompt Whisper tách câu
│   ├── CONTEXT_WORD_LEVEL_TIMESTAMP_PIPELINE.md  # Word-level timestamp
│   ├── CONTEXT_FIX_SENTENCE_SPLITTER.md      # Fix lỗi tách câu
│   ├── CONTEXT_ADD_SIDEBAR_NAVIGATION.md     # Thêm sidebar navigation
│   ├── CONTEXT_DEBUG_AUDIO_PLAYER.md         # Debug AudioPlayer popover
│   ├── CONTEXT_REFACTOR_AUDIO_CONTINUOUS.md   # Refactor phát full audio
│   └── CONTEXT_REMOVE_CLIP_PIPELINE.md        # Xóa bước cắt clip
├── index.html                  # Entry HTML (frontend)
├── package.json                # Frontend dependencies
├── vite.config.ts              # Vite config (React plugin + API proxy)
├── tailwind.config.js          # Tailwind v3 config
├── postcss.config.js           # PostCSS → Tailwind + Autoprefixer
├── tsconfig.json               # TS project references
├── tsconfig.app.json           # TS config cho src/
├── tsconfig.node.json          # TS config cho vite.config
├── src/                        # ★ Frontend React source
│   ├── main.tsx                # React root mount (BrowserRouter)
│   ├── App.tsx                 # ★ Router: /, /create, /practice/:id
│   ├── env.d.ts                # Vite client type declarations
│   ├── index.css               # Tailwind directives + custom CSS
│   ├── types/
│   │   └── index.ts            # Tất cả type definitions
│   ├── utils/
│   │   └── textParser.ts       # parseSentence → Word[]
│   ├── hooks/
│   │   ├── useTypingEngine.ts  # ★ Core state machine (580 dòng)
│   │   ├── useAudio.ts         # HTMLAudioElement wrapper
│   │   ├── useProgress.ts      # localStorage CRUD
│   │   ├── useSettings.ts      # App settings localStorage
│   │   ├── useKeyboardSound.ts # AudioContext synthesizer
│   │   └── useSidebarContext.ts # React Sidebar Context & Hook
│   ├── pages/
│   │   ├── ListPage.tsx        # ★ Home/list articles + delete
│   │   ├── CreatePage.tsx      # ★ Upload form + async job polling
│   │   ├── PracticePage.tsx    # ★ Practice UI (API-driven)
│   │   ├── StatsPage.tsx       # ★ Study statistics page (placeholder MVP)
│   │   └── SettingsPage.tsx     # ★ Full app settings page
│   └── components/
│       ├── Sidebar.tsx         # ★ Fixed left sidebar navigation
│       ├── AppHeader.tsx       # Shared header/navigation
│       ├── TypingArea.tsx      # Layout tất cả segments + words
│       ├── TypingWord.tsx      # Highlight per-character
│       ├── AudioPlayer.tsx     # Controls bar (speed, volume)
│       ├── SettingsPanel.tsx   # Slide-in settings sidebar
│       ├── WordLookup.tsx      # Dictionary popup
│       └── StatsPanel.tsx      # Kết quả + wrong words review
└── server/                     # ★ Backend pipeline (Node.js)
    ├── .env.example            # Template biến môi trường
    ├── .gitignore
    ├── package.json            # Backend dependencies
    ├── tsconfig.json
    └── src/
        ├── index.ts            # Express app entry (port 3001)
        ├── db/
        │   ├── index.ts        # PostgreSQL Pool connection
        │   ├── schema.sql      # Tables: jobs, practice_articles, segments
        │   ├── migrate.ts      # Auto-run schema on startup
        │   ├── jobs.ts         # Job CRUD (create/update/get)
        │   └── articles.ts     # Article + Segments CRUD (transaction)
        ├── types/
        │   └── pipeline.ts     # PracticeData, Segment, JobContext interfaces
        ├── pipeline/
        │   ├── index.ts        # ★ Orchestrator (5 bước) + runPipelineFromFile
        │   ├── runner.ts       # ★ Async wrapper (fire-and-forget, file upload)
        │   ├── urlRunner.ts    # ★ Async wrapper (URL download → pipeline)
        │   ├── downloader.ts   # ★ yt-dlp: fetchUrlMetadata + downloadUrl
        │   ├── audioExtractor.ts  # FFmpeg: extract + cut clips
        │   ├── transcriber.ts     # Groq Whisper
        │   ├── sentenceSplitter.ts # ★ Llama split sentences + fuzzy mapping timestamps
        │   ├── translator.ts      # Groq batch translate
        │   └── uploader.ts        # MinIO upload
        └── routes/
            ├── pipeline.route.ts  # POST /api/pipeline/upload (legacy)
            └── practice.route.ts  # ★ list/delete/upload/url-info/job/article
```

---

## 4. Data Flow (Practice Page)

```
┌──────────────────────────────────────────────────────────┐
│  PracticePage.tsx                                        │
│  fetch GET /api/practice/:articleId                      │
│    ↓                                                     │
│  PracticeData { id, title, audioUrl, segments[] }        │
│    ↓                                                     │
│  ┌───────────────┐  ┌──────────────────┐  ┌───────────┐ │
│  │ PracticeUI    │  │ useTypingEngine  │  │TypingArea │ │
│  │               │─→│                  │─→│ TypingWord│ │
│  │ useSettings   │  │ state:           │  │ TypingWord│ │
│  │ useAudio      │  │  segmentIndex    │  │ ...       │ │
│  │ useKeyboard   │  │  wordIndex       │  └───────────┘ │
│  │   Sound       │  │  charIndex       │                 │
│  └───────────────┘  │  isSpace/isEnd   │  ┌───────────┐ │
│                     │  segments[]      │─→│AudioPlayer│ │
│                     │                  │  │ progress  │ │
│                     │ callbacks:       │  │ popover   │ │
│                     │  onCorrectKey ──→│  └───────────┘ │
│                     │  onWrongKey  ──→ │                 │
│                     │  onComplete ──→  │─→ StatsPanel    │
│                     │  onSegmentChange │─→ useAudio      │
│                     └──────────────────┘                 │
│                                                          │
│  window.keydown ──→ useTypingEngine.handleKeyDown        │
│  Tab            ──→ audio.replaySegment()                │
│  Escape         ──→ showHint (1.5s)                      │
│  word.onClick   ──→ WordLookup (dictionaryapi.dev)       │
└──────────────────────────────────────────────────────────┘
```

---

## 5. Chi tiết từng file

### 5.1 `src/types/index.ts`
Định nghĩa tất cả interfaces:
- **`Word`**: `{ id, raw, word, type, input, status, nextSpace }` — đơn vị typing nhỏ nhất
- **`WordType`**: `'word' | 'symbol' | 'number'`
- **`WordStatus`**: `'pending' | 'correct' | 'wrong' | 'skipped'`
- **`Segment`**: 1 câu audio + text + translation + `words: Word[]`
- **`SegmentInput`**: Raw JSON input (trước khi parse)
- **`PracticeData`**: `{ id, title, audioUrl, segments[] }`
- **`Stats`**: `{ totalWords, correctWords, wrongWords, accuracy, timeSpent, wordsPerMinute }`
- **`Progress`**: Saved state cho localStorage
- **`Dictionary*`**: Response types từ dictionaryapi.dev
- **`PracticeMode`**: `'follow' | 'dictation'`
- **`Settings`**: User preferences
- **`AppSettings`**: Default preferences lưu trong `localStorage` (`app_settings`): speed, volume, autoplay, mode, translation, sound, hover tip, font size, audioModeDefault ('continuous' | 'segmented')

### 5.2 `src/utils/textParser.ts`

**Hàm chính: `parseText(sentence: string): Word[]`**

Tokenize câu tiếng Anh thành mảng `Word` objects. Thứ tự ưu tiên regex:
1. Currency + number: `$1,000.50`, `€100`
2. Number/decimal/percent: `80%`, `3.14`
3. Dotted abbreviations: `U.S.A.`, `e.g.`, `Ph.D.`
4. Word (với apostrophe/hyphen): `it's`, `o'clock`, `mother-in-law`
5. Symbol: `,`, `.`, `!`, `"`, etc.

**Quan trọng:** `nextSpace` được tính bằng cách check whitespace giữa token hiện tại và token kế tiếp.

**Hàm phụ:**
- `shouldAutoSkip(word)` → `true` nếu `type === 'symbol' | 'number'` — những token này tự động "gõ" xong, user không cần gõ.

### 5.3 `src/hooks/useTypingEngine.ts` ★ (582 dòng — file quan trọng nhất)

**State machine quản lý:**
```typescript
interface TypingState {
  segmentIndex: number;  // Câu hiện tại (0-based)
  wordIndex: number;     // Từ hiện tại trong câu
  charIndex: number;     // Ký tự hiện tại trong từ
  isSpace: boolean;      // Đang chờ user gõ space giữa 2 từ
  isEnd: boolean;        // Đã hoàn thành toàn bộ
  segments: Segment[];   // Parsed data (có words[])
}
```

**Luồng xử lý keydown:**
```
keydown event
  ├── isEnd? → return (không xử lý)
  ├── Tab → return (handled by PracticePage — replay audio)
  ├── Escape → return (handled by PracticePage — show hint)
  ├── Enter → return (không làm gì — đã vô hiệu hóa skip)
  ├── Backspace → handleBackspace()
  └── Character key:
       ├── isSpace === true?
       │    ├── key === ' ' → moveToNextWord() + onCorrectKey()
       │    └── key !== ' ' → moveToNextWord() + re-dispatch key cho từ mới
       └── isSpace === false?
            ├── Compare key vs expectedChar (case-insensitive)
            ├── Update word.input += key
            ├── word complete?
            │    ├── word.nextSpace? → set isSpace = true
            │    └── !nextSpace? → moveToNextWord() directly
            ├── isCorrect? → onCorrectKey()
            └── !isCorrect? → onWrongKey() + add to wrongWordsSet
```

**moveToNextWord():** Tự động skip symbols/numbers, chuyển segment nếu hết từ.

**initialize():** Parse raw segments → `parseText()`, load progress từ localStorage, auto-skip leading symbols.

**Stats tracking:** `correctCount`, `wrongCount`, `wrongWordsSet` (Set<string>), `elapsedRef` (seconds).
`wrongWordsSet` được expose ra ngoài để `StatsPanel` hiển thị danh sách từ cần ôn lại sau khi hoàn thành bài.

### 5.4 `src/hooks/useAudio.ts` — Full Audio Playback Mode (Continuous vs Segmented)
- Dùng `HTMLAudioElement` (không phải Web Audio API — đó cho keyboard sounds)
- **Luôn dùng `mainAudioUrl`** (full audio), KHÔNG ưu tiên `audioClipUrl` riêng lẻ — chỉ set `src` 1 lần, tránh reload khi đổi câu
- **Cơ chế dừng**: Lắng nghe sự kiện `timeupdate` để dừng chính xác tại `boundary`.
  - Ở mode `continuous`: `boundary = segEndRef.current` (dừng đúng vị trí kết thúc câu).
  - Ở mode `segmented`: `boundary = segEndRef.current - 0.05` (có trừ buffer 0.05s).
- **API trả ra**:
  - `playSegment(segment, mainAudioUrl)`:
    - Ở mode `continuous`: Chỉ cập nhật boundary refs, giữ nguyên vị trí phát hiện tại (không seek lại đầu câu trừ khi currentTime nằm ngoài phạm vi câu) và phát tiếp.
    - Ở mode `segmented`: Seek về `startTime` và play câu mới.
  - `loadSegment(segment, mainAudioUrl)`: Tương tự `playSegment` nhưng không phát âm thanh.
  - `replaySegment()`: Seek về `startTime` câu hiện tại, phát lại (áp dụng cho cả 2 mode).
  - `togglePlay()`: Bật hoặc tạm dừng phát âm thanh tương ứng với trạng thái hiện tại.
  - `pause()`: Tạm dừng
  - `seek(fraction)`:
    - Ở mode `continuous`: Tua tự do theo **toàn bộ file** (`fraction * duration`).
    - Ở mode `segmented`: Tua giới hạn trong phạm vi câu hiện tại (`startTime` đến `endTime`).
  - `changeSpeed(speed)` / `changeVolume(volume)`
- **Progress tracking**: `currentTime`, `duration`, `progress` (0–1):
  - Ở mode `continuous`: Tính toán giá trị thực theo **toàn bộ file audio**.
  - Ở mode `segmented`: Tính toán giá trị tương đối trong **phạm vi câu hiện tại**.
- `segStartRef`, `segEndRef` — refs nội bộ để track segment boundaries
- `resolveUrl()` — hàm nội bộ phân giải URL tương đối/tuyệt đối để so sánh tránh reload audio
- Cleanup: cancel rAF + remove timeupdate listener on unmount

### 5.5 `src/hooks/useKeyboardSound.ts`
- **AudioContext** + synthesized buffers (không cần file audio external)
- `generateKeyClickBuffer()`: Noise + tone (3500Hz + 5200Hz) × exponential decay → mechanical keyboard click
- `generateBeepBuffer()`: 440Hz sine × decay → error beep
- Mỗi buffer chỉ tạo 1 lần, cache trong `useRef`
- `playKeySound()` / `playBeep()`: Tạo `BufferSource` mới mỗi lần → hỗ trợ overlapping sounds khi gõ nhanh

### 5.6 `src/hooks/useProgress.ts`
- Key format: `practice_progress_{articleId}`
- `saveProgress()`: Debounced 500ms
- `saveProgressImmediate()`: Cho unmount
- `loadProgress()`: Trả `Progress | null`
- `clearProgress()`: Xóa khi hoàn thành bài

### 5.6b `src/hooks/useSettings.ts`
- Key localStorage: `app_settings`
- `DEFAULT_SETTINGS`: speed `1`, volume `80`, autoplay `true`, mode `follow`, translation `true`, keyboard sound `true`, hover tip `false`, font size `md`, audioModeDefault `continuous`
- `updateSettings(partial)`: merge settings và persist ngay
- `resetSettings()`: xóa localStorage và đưa về default

### 5.7 `src/components/AppHeader.tsx`
- Header dùng chung cho `ListPage`, `CreatePage`, `PracticePage`
- Logo/title click về `/`
- `showBackButton` dùng `navigate(-1)`
- `rightContent` cho nút tạo bài hoặc settings

### 5.8 `src/components/TypingWord.tsx`
- Nhận `word: Word`, `isActive`, `isDictation`
- Tạo `CharSegment[]` bằng cách so sánh `word.input` vs `word.word` character-by-character
- Chèn **cursor element** (blinking `|`) tại vị trí `charIndex` nếu `isActive`
- Colors: emerald-400 = correct, red-400 + bg = wrong, opacity-35 = pending
- Dictation mode: Các ký tự chưa gõ (pending) được render ẩn (`dictation-char-hidden` có `text-transparent` để giữ nguyên độ rộng tự nhiên của ký tự) kèm border-bottom để biểu thị khoảng trống gõ. Khi hover (nếu bật gợi ý), hiển thị ký tự thực màu xanh lá và ẩn gạch chân.
- Click vào từ đã hoàn thành → trigger `onClick` cho Word Lookup

### 5.9 `src/components/TypingArea.tsx`
- Render tất cả segments, mỗi segment = 1 block
- Segment states: completed (opacity-30), active (opacity-100), future (opacity-50)
- Active segment có badge `1/6` indicator
- Active word có class `active-word` → subtle emerald glow background
- Space cursor: Hiện khi `isSpace === true` — border-bottom blinking animation
- Auto-scroll: `scrollIntoView({ behavior: 'smooth', block: 'center' })` khi word ra khỏi viewport
- Translation: Hiện bên dưới mỗi segment, violet-300 với opacity khác nhau theo state
- Nhận prop `allowHoverTip`. Thêm class `.allow-hover-tip` cho container `.typing-area`. Thêm các class `.is-pending` / `.is-completed` cho `.word-wrapper` và `.dictation-underline` cho đường kẻ gầm trong chế độ dictation.

### 5.10 `src/components/AudioPlayer.tsx` — Compact Fixed Bottom Bar
- **Vị trí cố định**: Ghim cứng ở đáy viewport (`fixed bottom-0 left-0 md:left-[60px] right-0 z-40`), có viền trên ngăn cách nhẹ, nền tối kết hợp kính mờ (`bg-[#0a0a1a]/95 backdrop-blur-md`). Chỉ hiển thị khi đang luyện tập (`!stats`), tự động ẩn khi hoàn tất bài viết.
- **Layout 1 hàng**: `[Play] [═══Progress Bar═══] [Time] [🔊] [Mode] [1x]`
- **Progress bar**: `flex-1`, gradient violet→emerald, click/keyboard seek, hover mở rộng (h-1.5 → h-2) + thumb dot trắng, có `role="slider"` + `aria-valuemin/max/now/text` + keyboard Arrow keys ±5%
- **Time display**: `formatTime(currentTime) / formatTime(duration)` — font mono tabular-nums (ở mode continuous là thời gian toàn bộ bài viết, mode segmented là thời gian của câu).
- **Volume popover**: Click icon loa → hiện popover nổi phía dưới (`top-full mt-2`) với thanh kéo ngang (`w-20`) dễ dàng kéo qua kéo lại để tăng giảm âm lượng + phần trăm hiển thị. Click ngoài → tự đóng.
- **Playback Mode Toggle**: Click nút chế độ (`≋ Liền mạch` / `≡ Tách câu`) để chuyển chế độ phát nhanh chóng. Có tooltip giải thích hành vi cụ thể khi hover vào nút.
- **Speed dropdown**: Click nút tốc độ (`1x`) → hiện dropdown thả xuống phía dưới (`top-full mt-2`) để tránh bị che bởi thanh công cụ/topbar, gồm 4 mốc `0.75x / 1x / 1.25x / 1.5x` kèm dấu tick `✓` mốc hiện tại. Click chọn → đóng ngay. Click ngoài → tự đóng
- Play button: Toggle icon (play ▶ / pause ⏸ với animate-pulse). Gọi `onPlayPause` (togglePlay)
- Props: `isPlaying`, `speed`, `volume`, `currentTime`, `duration`, `progress`, `onPlayPause`, `onSpeedChange`, `onVolumeChange`, `onSeek`, `audioMode`, `onAudioModeChange`
- Helper: `formatTime(seconds)` → `m:ss`
- Internal states: `showVolume`, `showSpeed`, `prevVolume` (để khôi phục volume khi unmute)

### 5.11 `src/components/SettingsPanel.tsx`
- Slide-in sidebar từ bên phải, width tối đa 320px
- Có backdrop click để đóng
- Cho chỉnh default playback speed, volume, autoplay, default mode, translation, keyboard sound, hover tip, font size
- Settings lưu ngay vào localStorage. `keyboardSoundEnabled` và `fontSize` áp dụng realtime; các default khác áp dụng cho bài mở sau

### 5.12 `src/components/WordLookup.tsx`
- Fetch `https://api.dictionaryapi.dev/api/v2/entries/en/{word}`
- Popup glassmorphism (backdrop-blur-xl, bg-[#1a1a2e]/95)
- Hiện: phonetic, audio buttons, meanings (partOfSpeech → definitions + examples)
- Close: Escape key hoặc click outside
- Position: `position: fixed` tại click coordinates, clamped trong viewport

### 5.13 `src/components/StatsPanel.tsx`
- Props: `stats: Stats`, `wrongWords: string[]`, `onRestart`, `onClose?`
- Grid 3 cột: Tổng từ, Chính xác, Sai
- Big accuracy display: Color-coded (≥90 emerald, ≥70 amber, <70 red)
- Thời gian + WPM
- Wrong Words Review:
  - Nếu có từ sai: hiện section "Từ cần ôn lại", các pill màu đỏ có thể click để mở `WordLookup`
  - Component tự render `WordLookup` riêng cho wrong word click (tách biệt với lookup ở PracticePage)
  - Nút copy danh sách từ sai vào clipboard, trạng thái "Đã copy" trong 2 giây
  - Nếu không có từ sai: hiện badge "Không có từ sai"
- Nút "Luyện lại" → gradient violet-to-indigo
- Helper: `StatCard` component, `formatTime()` util

### 5.14 `src/pages/ListPage.tsx`
- Trang chủ `/`
- Fetch `GET /api/practice` để hiển thị danh sách bài đã tạo
- Card hiển thị title, duration, số câu, ngày tạo
- Nút "Luyện tập" → `/practice/:id`
- Nút xóa có inline confirm, gọi `DELETE /api/practice/:id`, remove card khỏi list
- Có skeleton loading, empty state và responsive 2 cột desktop / 1 cột mobile

### 5.15 `src/pages/CreatePage.tsx`
- Form tạo bài bằng upload file hoặc URL
- Upload file: validate title, file type, max 500MB, drag/drop
- URL tab: fetch metadata bằng `GET /api/practice/url-info`, preview thumbnail/duration, submit `POST /api/practice/upload-url`
- Upload thành công → polling `GET /api/practice/job/:jobId` mỗi 3s → redirect `/practice/:articleId`
- Dùng `AppHeader` với back button

### 5.16 `src/pages/PracticePage.tsx`
- **Cấu trúc**: Export default `PracticePage` (fetch + loading/error) → inner `PracticeUI` component (toàn bộ practice logic)
- `PracticePage`: Fetch data từ `GET /api/practice/:articleId`, loading spinner, error state với nút quay lại
- `PracticeUI`: Nhận `data: PracticeData`, khởi tạo hooks:
  - `useTypingEngine` + `useAudio` + `useKeyboardSound` + `useSettings`
- Keyboard shortcuts (window-level):
  - `Tab` → `audio.replaySegment()` (phát lại câu hiện tại)
  - `Escape` → show hint (temporarily switch to follow mode 1.5s)
- **Initial segment load**: useEffect theo `data.audioUrl` → nếu autoplay ON gọi `audio.playSegment(segments[0])`, nếu OFF gọi `audio.loadSegment(segments[0])`
- **handleSegmentChange**: Khi `useTypingEngine` chuyển câu → nếu autoplay ON gọi `playSegment`, nếu OFF gọi `loadSegment`
- **handleReplay**: Gọi `audio.replaySegment()` — seek về startTime câu hiện tại và phát
- State: `mode`, `showTranslation`, `stats`, `lookupWord`, `showHint`, `displayTime`, `allowHoverTip`, `settingsOpen`, `audioMode` (continuous hoặc segmented, khởi tạo từ `settings.audioModeDefault`)
- Settings defaults áp dụng khi mở bài; `keyboardSoundEnabled` và `fontSize` áp dụng realtime
- `StatsPanel` nhận `wrongWords={Array.from(engine.wrongWordsSet)}` — convert `Set<string>` thành `string[]`
- `AudioPlayer` nhận `currentTime`, `duration`, `progress`, `onSeek`, `audioMode`, `onAudioModeChange` từ UI
- Layout: Header (title + timer + settings gear) → Toolbar (mode/translation/sound/hover-tip toggles + shortcuts hint) → AudioPlayer (1 hàng compact với Mode toggle) → TypingArea | StatsPanel → Footer + SettingsPanel sidebar

### 5.17 `src/App.tsx`
- Wrap toàn bộ layout bằng `SidebarContext.Provider` (quản lý state `mobileOpen` cho sidebar)
- `Sidebar` collapsed khi đang ở `/practice/:id` (chỉ hiện icon), mở rộng ở các trang khác
- Main content area dịch `ml-[220px]` (sidebar mở) hoặc `ml-[60px]` (collapsed)
- Router:
  - `/` → `ListPage`
  - `/create` → `CreatePage`
  - `/practice/:articleId` → `PracticePage`
  - `/stats` → `StatsPage`
  - `/settings` → `SettingsPage`
  - `*` → redirect `/`

### 5.18 `src/index.css`
- `@tailwind base/components/utilities` (v3 syntax)
- Google Fonts: Inter (UI text), JetBrains Mono (monospace)
- Animations: `blink` (cursor), `fadeIn`, `slideUp`, `pulse-glow`, `shake`, `shimmer`
- `.active-word .word-wrapper`: Subtle emerald bg glow
- `.skeleton-shimmer`: skeleton loader cho ListPage
- `.font-size-sm/md/lg .typing-area`: font size tùy settings
- Range slider custom thumb: Violet, scale on hover
- Custom scrollbar: Thin 6px, semi-transparent
- Responsive: `max-width: 768px` → smaller font size + audio player wrap
- Dictation Hover Reveal: Quy định việc hiển thị nền xanh lá mờ, hiện chữ thực màu xanh emerald `#34d399` và ẩn gạch chân khi hover vào từ chưa gõ nếu bật gợi ý hover.

---

## 6. Keyboard Shortcuts

| Key | Hành vi |
|-----|---------|
| Ký tự a-z, A-Z | Gõ ký tự, so sánh case-insensitive |
| Space | Chuyển sang từ kế tiếp (khi đang chờ space) |
| Backspace | Xóa ký tự cuối, quay lại từ/câu trước |
| Enter | Không làm gì (đã vô hiệu hóa skip câu) |
| Tab | Phát lại audio câu hiện tại (`replaySegment`) |
| Escape | Hiện gợi ý (tạm chuyển sang follow mode 1.5s) |
| Arrow Left/Down | Tua lùi 5% trong câu hiện tại (trên AudioPlayer) |
| Arrow Right/Up | Tua tới 5% trong câu hiện tại (trên AudioPlayer) |

---

## 7. Cách chạy

```bash
cd "D:\DoAnTotNghiep\Ý tưởng 2\Du_an_mau\ArticlesPractice"
npm install    # Chỉ cần lần đầu
npm run dev    # → http://localhost:5173/
```

---

## 8. Known Issues & Limitations

1. ~~**SAMPLE_DATA hardcoded**~~ — ✅ Đã thay bằng fetch từ API (`GET /api/practice/:articleId`).
2. ~~**Không có routing**~~ — ✅ Đã thêm React Router: `/create` + `/practice/:articleId`.
3. ~~**413 Request Entity Too Large (Groq)**~~ — ✅ Đã fix: nén WAV→MP3 64kbps trước khi gửi Groq + auto-chunking nếu file >24MB.
4. ~~**yt-dlp 403 Forbidden (YouTube)**~~ — ✅ Đã fix: retry với `--cookies-from-browser chrome` + `--extractor-args "youtube:player_client=web"`.
5. ~~**Audio không phát (MinIO 403)**~~ — ✅ Đã fix: thêm public read policy cho MinIO bucket + audio proxy endpoint `/api/audio/*` + rewrite URL trong `getArticle()` từ MinIO trực tiếp sang proxy.
6. **Node version constraint** — Dùng Vite 5 / React 18 / Tailwind v3 vì Node 22.5.1 không tương thích Vite 8+. Nếu nâng Node lên 22.12+, có thể upgrade cả stack.
7. **Text parser** chỉ hỗ trợ English — regex patterns dành cho a-z, abbreviations, contractions.
8. **elapsedRef timer** — Mỗi giây tăng 1, không pause khi user không gõ (giống TypeWords gốc).
9. **PostgreSQL required** — Backend cần PostgreSQL chạy sẵn. Nếu DB chưa có, server vẫn khởi động nhưng API practice sẽ không hoạt động.
10. **yt-dlp cookies** — Cần đăng nhập YouTube trên Chrome để `--cookies-from-browser chrome` hoạt động. Nếu dùng Edge/Firefox, cần đổi tham số trong `downloader.ts`.

---

## 9. Hướng phát triển tiếp

### Priority cao
- [x] Thay `SAMPLE_DATA` bằng fetch từ API (`GET /api/practice/:articleId`)
- [x] Thêm React Router: `/create` + `/practice/:articleId`
- [x] **Backend pipeline** tự động tạo dữ liệu từ video/audio (xem Section 12)
- [x] **PostgreSQL** lưu trữ articles + segments + async job tracking
- [x] **Create Page** — form upload + async job polling
- [x] **List Page** — trang chủ `/`, danh sách bài, xóa bài
- [x] **Wrong Words Review** — xem/copy/lookup từ sai sau khi hoàn thành
- [x] **Settings Panel** — lưu default preferences vào localStorage
- [x] Responsive cơ bản cho list/audio/toolbar mobile

### Priority trung bình
- [ ] Test end-to-end với PostgreSQL + MinIO + API keys thật
- [ ] Wrong words practice mode riêng (tạo bài luyện chỉ gồm từ sai)
- [ ] Dark/Light mode toggle

### Priority thấp
- [ ] PWA support (offline)
- [ ] Leaderboard / history tracking
- [ ] Import bài từ URL (paste link article)

---

## 10. Quick Reference: Thay đổi data

Data bài luyện tập hiện lấy từ API `GET /api/practice/:articleId`, không còn `SAMPLE_DATA` hardcoded. Nếu muốn tạo bài thủ công để test, insert vào PostgreSQL hoặc trả response mock theo schema sau:

```typescript
const SAMPLE_DATA = {
  id: 'unique-article-id',
  title: 'Article Title',
  audioUrl: '/api/audio/dictation-app/{id}/full_audio.wav',
  segments: [
    {
      id: 'seg-001',
      startTime: 0,
      endTime: 4.5,
      text: "English sentence here.",
      translation: 'Câu tiếng Việt.',
      // audioClipUrl không còn dùng — luôn dùng full audio + startTime/endTime
    },
  ],
};
```

---

## 10.5 Luồng logic chi tiết từng chức năng (FE → BE → DB → BE → FE)

### 10.5.1 Tạo bài mới bằng Upload File

```
FE (CreatePage.tsx)                        BE (practice.route.ts)                  DB (PostgreSQL)
─────────────────────                      ──────────────────────                  ─────────────────
1. User chọn file + nhập title
2. Click "Generate Practice"
3. POST /api/practice/upload
   body: FormData { file, title }
                                           4. Multer lưu file vào temp/
                                           5. createJob(jobId) ──────────────────→ INSERT INTO jobs (id, status='processing')
                                           6. Trả ngay 202 { jobId }
                                           7. runPipelineAsync() chạy background:
                                              a. Copy file vào temp/{jobId}/
                                              b. [Step 1] FFmpeg extract WAV 16kHz mono
                                              c. [Step 1.5] FFmpeg compress WAV→MP3 64kbps
                                              d. [Step 2] Upload full_audio.wav lên MinIO
                                              e. [Step 3] Groq Whisper transcribe (word-level)
                                                 - Nếu MP3 > 24MB → tự chia chunks 10 phút
                                              f. [Step 3.5] Llama 3.3 tách câu
                                              g. [Step 3.6] Fuzzy map câu → timestamps
                                              h. [Step 4] Llama dịch batch (40 câu/batch)
                                              i. Build segments[] (không cắt clip)
                                              j. saveArticle() ──────────────────→ INSERT INTO practice_articles
                                                                                   INSERT INTO segments × N
                                              k. updateJobCompleted() ───────────→ UPDATE jobs SET status='completed'
                                              l. Cleanup temp dir

8. FE polling GET /api/practice/job/:jobId
   mỗi 3 giây (timeout 10 phút)
                                           9. getJob(jobId) ─────────────────────→ SELECT status FROM jobs
                                          10. Trả { status: 'completed', articleId }
11. navigate(`/practice/${articleId}`)
```

### 10.5.2 Tạo bài mới bằng URL (YouTube/Direct)

```
FE (CreatePage.tsx)                        BE (practice.route.ts)                  DB / External
─────────────────────                      ──────────────────────                  ─────────────────
1. User nhập URL
2. Click "Fetch Info"
3. GET /api/practice/url-info?url=...
                                           4. yt-dlp --dump-json (retry with cookies)
                                           5. Trả { title, duration, thumbnail }
6. FE hiển thị preview, auto-fill title
7. Click "Generate Practice"
8. POST /api/practice/upload-url
   body: { url, title }
                                           9. createJob(jobId) ──────────────────→ INSERT INTO jobs
                                          10. Trả ngay 202 { jobId }
                                          11. runUrlPipeline() chạy background:
                                              a. yt-dlp download bestaudio
                                                 (retry with --cookies-from-browser)
                                              b. runPipelineFromFile() → cùng pipeline Step 1–4
                                              c. saveArticle() → DB
                                              d. updateJobCompleted() → DB
                                              e. Cleanup temp dir

12. FE polling → redirect (giống Upload File)
```

### 10.5.3 Xem danh sách bài luyện tập

```
FE (ListPage.tsx)                          BE (practice.route.ts)                  DB (PostgreSQL)
─────────────────────                      ──────────────────────                  ─────────────────
1. useEffect mount
2. GET /api/practice
                                           3. listArticles() ───────────────────→ SELECT pa.*, COUNT(s.id), MAX(s.end_time)
                                                                                   FROM practice_articles pa
                                                                                   LEFT JOIN segments s
                                                                                   GROUP BY pa.id
                                                                                   ORDER BY created_at DESC
                                           4. Trả ArticleListItem[]
5. Render grid cards
   - title, duration, segment_count, created_at
   - Nút "Luyện tập" → /practice/:id
   - Nút xóa (inline confirm)
```

### 10.5.4 Xóa bài luyện tập

```
FE (ListPage.tsx)                          BE (practice.route.ts)                  DB / MinIO
─────────────────────                      ──────────────────────                  ─────────────────
1. User click xóa → inline confirm
2. DELETE /api/practice/:articleId
                                           3. deleteArticle(id) ────────────────→ DELETE FROM segments WHERE article_id
                                                                                   DELETE FROM practice_articles WHERE id
                                           4. deleteArticleFiles(id) ───────────→ MinIO: xóa folder {id}/*
                                           5. Trả 204 No Content
6. localStorage.removeItem(`practice_progress_${id}`)
7. Fade-out card → remove khỏi state
```

### 10.5.5 Mở bài luyện tập (Practice Page)

```
FE (PracticePage.tsx)                      BE (practice.route.ts)                  DB (PostgreSQL)
─────────────────────                      ──────────────────────                  ─────────────────
1. useEffect mount, đọc articleId từ URL
2. GET /api/practice/:articleId
                                           3. getArticle(id) ───────────────────→ SELECT * FROM practice_articles
                                                                                   SELECT * FROM segments
                                                                                   ORDER BY sort_order
                                           4. toProxyUrl(): Chuyển MinIO URL
                                              http://localhost:9000/bucket/path
                                              → /api/audio/bucket/path
                                           5. Trả PracticeData JSON
6. Khởi tạo hooks:
   a. useSettings → đọc localStorage `app_settings`
   b. useTypingEngine(segments) → parseText() tách câu thành Word[]
      → loadProgress() từ localStorage → restore trạng thái nếu có
   c. useAudio → tạo HTMLAudioElement
      → loadSegment/playSegment(segments[0], audioUrl)
   d. useKeyboardSound → tạo AudioContext + buffers
7. Render: Header + Toolbar + AudioPlayer + TypingArea
8. User gõ → handleKeyDown() → cập nhật state
   → onSegmentChange → playSegment/loadSegment câu mới
   → onComplete → hiện StatsPanel
```

### 10.5.6 Phát Audio trong Practice

```
useAudio.ts (trong PracticePage)
─────────────────────────────────
1. Khi mở bài:
   - loadSegment(segment[0], audioUrl) hoặc playSegment() tùy autoplay
   - Set audio.src = mainAudioUrl (chỉ load 1 lần)
   - audio.currentTime = segment.startTime
   - segStartRef = startTime, segEndRef = endTime

2. Khi phát:
   - audio.play()
   - requestAnimationFrame loop cập nhật progress
   - timeupdate event kiểm tra: currentTime >= endTime - 0.05 → pause()
   - Progress/currentTime/duration = giá trị tương đối trong câu

3. Khi chuyển câu:
   - KHÔNG reload file audio (vẫn cùng src)
   - Chỉ cập nhật segStartRef/segEndRef → seek tới startTime mới

4. Seek:
   - Clamp trong [startTime, endTime]
   - Tua ngược → tự động play
   - Tua tới → giữ nguyên play/pause

5. Speed thay đổi:
   - audio.playbackRate = newSpeed
   - timeupdate vẫn check endTime đúng vì dùng currentTime thực
```

### 10.5.7 Tra từ (Word Lookup)

```
FE (TypingWord.tsx → WordLookup.tsx)       External API
─────────────────────────────────────      ──────────────
1. User click vào từ đã gõ xong
   (hoặc Tab focus + Enter/Space)
2. PracticePage set lookupWord + lookupPosition
3. WordLookup mount
4. GET https://api.dictionaryapi.dev/api/v2/entries/en/{word}
                                           5. Trả DictionaryEntry[]
6. Render popup glassmorphism:
   - Phonetic + audio buttons
   - Meanings: partOfSpeech → definitions + examples
7. Close: Escape / click outside / click X
```

### 10.5.8 Lưu & Khôi phục tiến trình

```
useProgress.ts + useTypingEngine.ts (localStorage)
──────────────────────────────────────────────────
Lưu (debounced 500ms sau mỗi thay đổi):
  localStorage[`practice_progress_${articleId}`] = {
    segmentIndex, wordIndex, charIndex,
    stats: { correct, wrong, wrongWordsSet[] },
    timeSpent, savedAt
  }

Khôi phục (khi mở bài):
  1. loadProgress() → đọc từ localStorage
  2. Nếu có saved progress:
     - Mark tất cả từ trước savedPosition = 'correct'
     - Restore correctCount, wrongCount, wrongWordsSet, elapsedTime
     - Auto-skip symbols/numbers tại vị trí hiện tại
  3. Nếu không có → bắt đầu từ đầu

Xóa:
  - clearProgress() khi hoàn thành bài
  - localStorage.removeItem() khi xóa bài
```

**Quy tắc text:**
- Mỗi segment = 1 câu hoàn chỉnh (kết thúc bằng `.` `!` `?`)
- Symbols (`,` `.` `!` `"` v.v.) và numbers (`80%`, `$100`) sẽ tự động skip
- Contractions (`it's`, `we'll`) được parse đúng
- Abbreviations (`U.S.`, `e.g.`) được parse đúng

---

## 11. Dependencies (package.json)

```json
{
  "dependencies": {
    "react": "^18.3.1",
    "react-dom": "^18.3.1"
  },
  "devDependencies": {
    "@types/react": "^18.3.12",
    "@types/react-dom": "^18.3.1",
    "@vitejs/plugin-react": "^4.3.4",
    "autoprefixer": "^10.4.20",
    "postcss": "^8.4.49",
    "tailwindcss": "^3.4.17",
    "typescript": "~5.6.2",
    "vite": "^5.4.11"
  }
}
```

Không có dependency ngoài React — audio, persistence, dictionary đều dùng browser native APIs.

---

## 12. Backend Pipeline (server/)

> **Xem thêm:** `context/context2.md` — spec đầy đủ.

### 12.1 Mục đích
Pipeline Node.js + TypeScript + Express nhận upload video/audio (hoặc URL), tự động:
1. **[Step 1]** FFmpeg → extract 16kHz mono WAV
1.5. **[Step 1.5]** FFmpeg → compress WAV→MP3 64kbps (cho Groq upload)
2. **[Step 2]** MinIO → upload full audio WAV
3. **[Step 3]** Groq Whisper `whisper-large-v3` → transcribe + **word-level** timestamps
3.5. **[Step 3.5]** Groq Llama 3.3 → tách câu từ full text
3.6. **[Step 3.6]** Fuzzy map câu → word-level timestamps (2-pass: exact → partial match)
4. **[Step 4]** Groq Llama 3.3 → dịch batch (40 câu/batch) sang tiếng Việt
5. Build `PracticeData` JSON (segments[] với startTime/endTime) — **không cắt clip**

> **Lưu ý**: Step 5 cũ (FFmpeg cắt clip) đã bị loại bỏ. Frontend luôn dùng full audio + timestamp boundaries.

### 12.2 Tech Stack Backend

| Layer | Thư viện | Ghi chú |
|-------|----------|---------|
| Runtime | Node.js + TypeScript | CommonJS, ES2020 |
| HTTP | Express 4.x | CORS, JSON, Multer |
| Audio | fluent-ffmpeg 2.x | Cần FFmpeg cài sẵn trên máy |
| Transcribe | groq-sdk 0.9.x | model: whisper-large-v3 |
| Translate | groq-sdk 0.9.x | model: llama-3.3-70b-versatile |
| Storage | minio 8.x | Docker local |
| Utils | uuid, multer, dotenv, cors | |

### 12.3 Cách chạy

**Bước 1 — Setup MinIO (Docker):**
```bash
docker run -d -p 9000:9000 -p 9001:9001 --name minio \
  -e MINIO_ROOT_USER=minioadmin \
  -e MINIO_ROOT_PASSWORD=minioadmin123 \
  quay.io/minio/minio server /data --console-address ":9001"
```

**Bước 2 — Tạo file .env:**
```bash
cd server
copy .env.example .env
# Mở .env và điền GROQ_API_KEY thật
```

**Bước 3 — Chạy server:**
```bash
cd server
npm run dev   # → http://localhost:3001
```

**Bước 4 — Test upload (async):**
```bash
curl -X POST http://localhost:3001/api/practice/upload \
  -F "file=@video.mp4" \
  -F "title=CNN 10 - June 22"
# → 202 { "jobId": "..." }
# Sau đó polling: GET /api/practice/job/{jobId}
```

### 12.4 API Endpoint

| Method | Path | Body | Response |
|--------|------|------|----------|
| `POST` | `/api/pipeline/upload` | `multipart`: `file` + `title` | `PracticeData` JSON (sync) |
| `GET` | `/api/practice` | — | `ArticleListItem[]` |
| `POST` | `/api/practice/upload` | `multipart`: `file` + `title` | `202 { jobId }` (async) |
| `POST` | `/api/practice/upload-url` | JSON: `{ url, title }` | `202 { jobId }` (async) |
| `GET` | `/api/practice/url-info` | Query: `?url=...` | `UrlMetadata` JSON |
| `GET` | `/api/practice/job/:jobId` | — | `{ status, articleId?, message? }` |
| `GET` | `/api/practice/:articleId` | — | `PracticeData` JSON |
| `DELETE` | `/api/practice/:articleId` | — | `204 No Content` |
| `GET` | `/api/audio/*` | — | Audio stream (proxy MinIO) |
| `GET` | `/health` | — | `{ status: "ok" }` |

**Response schema** (`PracticeData`):
```json
{
  "id": "uuid",
  "title": "Article Title",
  "audioUrl": "/api/audio/dictation-app/{jobId}/full_audio.wav",
  "segments": [
    {
      "id": "seg-001",
      "startTime": 0.0,
      "endTime": 4.5,
      "text": "English sentence here.",
      "translation": "Câu tiếng Việt."
    }
  ]
}
```
> **Lưu ý**: `audioClipUrl` không còn được tạo mới. Bài cũ có thể vẫn có giá trị này nhưng frontend bỏ qua, luôn dùng `audioUrl + startTime/endTime`.

**Response schema** (`ArticleListItem[]`):
```json
[
  {
    "id": "uuid",
    "title": "Article Title",
    "created_at": "2026-06-24T00:00:00.000Z",
    "segment_count": 12,
    "duration_seconds": 95.4
  }
]
```

### 12.5 Environment Variables

```env
GROQ_API_KEY=gsk_xxx          # https://console.groq.com/keys
MINIO_ENDPOINT=localhost
MINIO_PORT=9000
MINIO_ACCESS_KEY=minioadmin
MINIO_SECRET_KEY=minioadmin123
MINIO_USE_SSL=false
MINIO_BUCKET=dictation-app
PORT=3001
PG_HOST=localhost
PG_PORT=5432
PG_DATABASE=articles_practice
PG_USER=postgres
PG_PASSWORD=
```

### 12.6 Ghi chú kỹ thuật

- FFmpeg phải được **cài sẵn trên máy** (không phải npm package) — kiểm tra: `ffmpeg -version`
- yt-dlp phải được **cài sẵn trên máy** — kiểm tra: `yt-dlp --version`
- Groq Whisper dùng `response_format: verbose_json` + `timestamp_granularities: ['segment', 'word']`
- **Groq file size limit: 25MB** — Pipeline tự động nén WAV→MP3 64kbps (Step 1.5) trước khi gửi. Nếu MP3 vẫn >24MB (audio >50 phút), tự chia thành chunks 10 phút và merge timestamps.
- **yt-dlp YouTube 403**: Dùng retry 2 lần — lần 1 không cookies, lần 2 `--cookies-from-browser chrome`. Cần Chrome đã đăng nhập YouTube.
- Groq dịch **batch 1 lần** — prompt yêu cầu trả numbered list cùng thứ tự, parse lại thành mảng translation
- Mỗi job có `jobId` (uuid), thư mục `temp/{jobId}/` tự xóa sau khi xong (dù thành công hay lỗi)
- MinIO bucket `dictation-app` tự tạo nếu chưa có + **auto-set public read policy** (`s3:GetObject` cho `*`) tại startup
- **Audio proxy**: Endpoint `GET /api/audio/*` stream audio từ MinIO qua backend — tránh CORS và 403 từ browser
- **URL rewrite**: `toProxyUrl()` trong `articles.ts` — chuyển MinIO URL (`http://localhost:9000/...`) thành proxy URL (`/api/audio/...`) khi trả `PracticeData`
- Upload file tối đa **500 MB**
- Supported formats: mp4, webm, mov, mp3, wav, ogg, m4a

### 12.7 Known Issues (Backend)

1. **FFmpeg path** — Trên Windows, nếu FFmpeg không có trong PATH, cần set `ffmpeg.setFfmpegPath('C:/ffmpeg/bin/ffmpeg.exe')` trong `audioExtractor.ts`
2. **fluent-ffmpeg deprecated** — Package không còn được maintain nhưng vẫn hoạt động. Có thể thay bằng `@ffmpeg-installer/ffmpeg` + `ffmpeg-static` nếu cần.
3. **Multer 1.x deprecated** — Có thể nâng lên Multer 2.x sau (breaking change API)
4. **MinIO URL** — Nếu frontend và backend chạy khác máy, cần đổi `MINIO_ENDPOINT` thành IP thật thay vì `localhost`

---

## 13. Nhật ký cập nhật

### Phiên làm việc: 2026-06-30 (Chuyển AudioPlayer Thành Thanh Cố Định Ở Đáy Màn Hình)
- **Tác vụ**: Ghim thanh AudioPlayer cố định ở dưới đáy màn hình để tránh bị cuộn mất khỏi màn hình khi gõ các bài học dài.
- **Nội dung hoàn thành**:
  * **PracticePage Layout**: Di chuyển component `<AudioPlayer>` từ bên trong khối `<main>` ra ngoài làm một thanh fixed bottom (`fixed bottom-0 left-0 md:left-[60px] right-0 z-40`), căn chỉnh thẳng lề khi sidebar thu nhỏ (`ml-[60px]`) trên máy tính.
  * **Visual Padding**: Thêm padding bottom `pb-28` vào khối `<main>` của [PracticePage.tsx](file:///d:/DoAnTotNghiep/Ý%20tưởng%202/Du_an_mau/ArticlesPractice/src/pages/PracticePage.tsx) để chừa khoảng trống hiển thị thanh audio, tránh đè che mất câu cuối cùng của TypingArea khi cuộn xuống.
  * **Conditional Footer & Player visibility**: Chỉ hiển thị thanh AudioPlayer khi đang gõ (`!stats`), đồng thời ẩn `<footer>` đi để tránh bị chồng đè dưới thanh audio, và chỉ hiện lại `<footer>` khi kết thúc bài học (`stats` hiển thị).
  * **Verification**: Biên dịch thử nghiệm `npx tsc --noEmit` thành công hoàn toàn ở cả frontend và backend.

### Phiên làm việc: 2026-06-30 (Sửa Lỗi Domino Effect Trong mapSentencesToTimestamps)
- **Tác vụ**: Khắc phục lỗi lan truyền (domino effect) khiến hầu hết các câu bị cảnh báo và dùng timestamp fallback sai lệch khi trích xuất tiến trình khớp từ.
- **Nội dung hoàn thành**:
  * **Bidirectional Search**: Cập nhật hàm `findWordIndex` trong [sentenceSplitter.ts](file:///d:/DoAnTotNghiep/Ý%20tưởng%202/Du_an_mau/ArticlesPractice/server/src/pipeline/sentenceSplitter.ts) hỗ trợ tìm hai chiều xung quanh `fromIdx` thay vì chỉ tìm tiến, ưu tiên so khớp chính xác gần nhất dựa trên khoảng cách tăng dần.
  * **N-gram Phrase Matching**: Thêm hàm `findPhraseIndex` để so khớp các cụm 2-3 từ liên tiếp đầu câu trước khi fallback về so khớp 1 từ đơn lẻ, tăng đáng kể độ chính xác và giảm thiểu tỷ lệ khớp nhầm các từ cực kỳ phổ biến.
  * **Safe Anchor**: Thay thế việc cộng dồn cursor ước tính khi xảy ra fallback bằng biến `safeAnchor` chỉ cập nhật khi so khớp thực tế thành công. Giữ nguyên điểm xuất phát thực của câu trước đó cho câu kế tiếp để triệt tiêu lỗi domino cộng dồn.
  * **Verification**: Biên dịch thành công dự án `npx tsc --noEmit` và chạy thử nghiệm trơn tru.

### Phiên làm việc: 2026-06-29 (Sửa Lỗi Không Tạm Dừng Được Audio Từ AudioPlayer)
- **Tác vụ**: Sửa lỗi nút Play/Pause trên thanh trình phát AudioPlayer không thể dùng để tạm dừng phát nhạc khi đang phát dở bài học.
- **Nội dung hoàn thành**:
  * **useAudio Hook**: Thêm hàm `togglePlay()` vào [useAudio.ts](file:///d:/DoAnTotNghiep/Ý%20tưởng%202/Du_an_mau/ArticlesPractice/src/hooks/useAudio.ts). Hàm này kiểm tra trạng thái `isPlaying` hiện tại, nếu đang phát thì gọi `audio.pause()`, nếu đang tạm dừng thì tiếp tục phát tiếp (hoặc phát lại từ đầu segment nếu thời gian hiện tại đã chạm mốc kết thúc câu).
  * **AudioPlayer Interface**: Đổi prop `onReplay` của [AudioPlayer.tsx](file:///d:/DoAnTotNghiep/Ý%20tưởng%202/Du_an_mau/ArticlesPractice/src/components/AudioPlayer.tsx) thành `onPlayPause` để phản ánh đúng hành vi điều khiển bật/tắt luồng âm thanh.
  * **PracticePage Integration**: Cấu hình nút Play/Pause trên AudioPlayer gọi qua `audio.togglePlay` ở [PracticePage.tsx](file:///d:/DoAnTotNghiep/Ý%20tưởng%202/Du_an_mau/ArticlesPractice/src/pages/PracticePage.tsx). Phím tắt `Tab` vẫn hoạt động độc lập để phát lại từ đầu câu thông qua `audio.replaySegment()`.
  * **Verification**: Đã biên dịch thử nghiệm thành công `npx tsc --noEmit`.

### Phiên làm việc: 2026-06-29 (Sửa Lỗi Kéo Âm Thanh & Che Menu Tốc Độ Trên AudioPlayer)
- **Tác vụ**: Sửa lỗi thanh âm lượng không thể kéo (do đặt dọc và chiều rộng hẹp) và menu chọn tốc độ phát bị che mất bởi thanh topbar phía trên.
- **Nội dung hoàn thành**:
  * **Volume Popover**: Thiết kế lại thanh kéo âm lượng thành dạng **trượt ngang (`w-20`)**, hiển thị trực quan trong một popover đổ xuống bên dưới (`top-full mt-2`), giúp người dùng dễ dàng rê chuột kéo qua kéo lại (trái-phải) tự nhiên và chính xác.
  * **Speed Dropdown**: Chuyển hướng dropdown chọn tốc độ phát thành **đổ xuống phía dưới (`top-full mt-2`)**, loại bỏ hoàn toàn hiện tượng menu bị che khuất hoặc bị đè lên bởi topbar/header của trang web.
  * **Verification**: Đã kiểm tra biên dịch dự án không có bất kỳ cảnh báo hay lỗi kiểu nào.

### Phiên làm việc: 2026-06-29 (Thêm Chức Năng Kiểm Tra Tiến Trình & Modal Lựa Chọn Khi Vào Bài Học)
- **Tác vụ**: Thêm tính năng kiểm tra tiến trình đang học dở trong localStorage khi người dùng mở bài học, hiển thị modal chọn Học tiếp / Học lại từ đầu và hiển thị các badge trạng thái (Đang học, Đã xong) trên ListPage.
- **Nội dung hoàn thành**:
  * **Frontend — Resume/Restart Selection Modal**: Cập nhật [PracticePage.tsx](file:///d:/DoAnTotNghiep/Ý%20tưởng%202/Du_an_mau/ArticlesPractice/src/pages/PracticePage.tsx) tự động kiểm tra key tiến trình `practice_progress_{id}` trước khi mount giao diện luyện tập. Nếu phát hiện tiến trình cũ, hiển thị hộp thoại Glassmorphism chi tiết thông báo phần trăm hoàn thành, thời lượng đã gõ và mốc thời gian lưu.
  * **Frontend — Initial Audio Offset**: Sửa đổi `PracticeUI` để nhận prop `resumeSegmentIndex`. Thay đổi `useEffect` load audio ban đầu để tự động seek đến đoạn âm thanh dở dang thay vì phát lại từ câu đầu tiên.
  * **Frontend — ListPage Badges**: Cập nhật [ListPage.tsx](file:///d:/DoAnTotNghiep/Ý%20tưởng%202/Du_an_mau/ArticlesPractice/src/pages/ListPage.tsx) để đọc cả key tiến trình (`practice_progress_`) và key hoàn thành (`practice_completed_`) của từng bài từ localStorage. Hiển thị badge Amber `🔖 Đang học (X%)` hoặc Badge Emerald `✅ Đã xong` tương ứng trên card bài học.
  * **Frontend — Completed Marker**: Cập nhật [useTypingEngine.ts](file:///d:/DoAnTotNghiep/Ý%20tưởng%202/Du_an_mau/ArticlesPractice/src/hooks/useTypingEngine.ts) tự động lưu mốc thời gian hoàn thành vào key `practice_completed_{id}` khi hoàn tất bài học, và xóa nó đi khi người dùng chọn nút Restart hoặc bấm "Luyện lại".
  * **Verification**: Biên dịch thử nghiệm `npx tsc --noEmit` thành công hoàn toàn ở cả frontend và backend.

### Phiên làm việc: 2026-06-29 (Sửa Lỗi NOT NULL — audio_clip_url trong segments)
- **Tác vụ**: Sửa lỗi ràng buộc constraint cột `audio_clip_url` trong bảng `segments` khi không còn cắt clip âm thanh (theo yêu cầu).
- **Nội dung hoàn thành**:
  - **Backend — Database Schema**: Cập nhật [schema.sql](file:///d:/DoAnTotNghiep/Ý%20tưởng%202/Du_an_mau/ArticlesPractice/server/src/db/schema.sql) loại bỏ ràng buộc `NOT NULL` của cột `audio_clip_url`.
  - **Backend — Auto Migration**: Thêm câu lệnh `ALTER TABLE segments ALTER COLUMN audio_clip_url DROP NOT NULL;` vào [migrate.ts](file:///d:/DoAnTotNghiep/Ý%20tưởng%202/Du_an_mau/ArticlesPractice/server/src/db/migrate.ts) để tự động hạ ràng buộc constraint đối với cơ sở dữ liệu hiện tại khi khởi động server.
  - **Verification**: Đã biên dịch thử nghiệm thành công `npx tsc --noEmit` cho toàn bộ dự án.

### Phiên làm việc: 2026-06-29 (Debug 3 Lỗi AudioPlayer)
- **Tác vụ**: Sửa đổi cơ chế điều chỉnh Volume và Speed của AudioPlayer sang dạng Popover/Dropdown tiện lợi, hỗ trợ tự tắt khi click ngoài (theo file [CONTEXT_DEBUG_AUDIO_PLAYER.md](file:///d:/DoAnTotNghiep/Ý%20tưởng%202/Du_an_mau/ArticlesPractice/context/CONTEXT_DEBUG_AUDIO_PLAYER.md)).
- **Nội dung hoàn thành**:
  - **Frontend — Volume Popover**: Cập nhật [AudioPlayer.tsx](file:///d:/DoAnTotNghiep/Ý%20tưởng%202/Du_an_mau/ArticlesPractice/src/components/AudioPlayer.tsx) hiển thị thanh kéo dọc chỉnh âm lượng từ `0 -> 100` đặt trong một popover nổi bên trên khi click biểu tượng loa.
  - **Frontend — Speed Dropdown**: Đổi từ nút cycle xoay vòng sang nút hiển thị bảng chọn dropdown trực tiếp 4 mốc tốc độ phát (`0.75x`, `1x`, `1.25x`, `1.5x`) kèm dấu tick xác nhận mốc đang phát.
  - **Frontend — Click Outside Hooks**: Gắn bộ lắng nghe sự kiện click toàn trang để tự động ẩn/đóng bảng âm lượng hoặc bảng tốc độ khi click chuột ra ngoài vùng điều khiển.
  - **Verification**: Đã biên dịch thử nghiệm thành công `npx tsc --noEmit` cho toàn bộ dự án.

### Phiên làm việc: 2026-06-29 (Phát Full Audio Liên Tục Thay Vì Clip Rời)
- **Tác vụ**: Chuyển cơ chế audio từ phát clip riêng lẻ từng câu sang phát full audio liên tục và tự dừng tại `endTime` câu hiện tại (theo file [CONTEXT_REFACTOR_AUDIO_CONTINUOUS.md](file:///d:/DoAnTotNghiep/Ý%20tưởng%202/Du_an_mau/ArticlesPractice/context/CONTEXT_REFACTOR_AUDIO_CONTINUOUS.md)).
- **Nội dung hoàn thành**:
  - **Frontend — Audio Core Hook**: Cải tiến [useAudio.ts](file:///d:/DoAnTotNghiep/Ý%20tưởng%202/Du_an_mau/ArticlesPractice/src/hooks/useAudio.ts) để luôn load tệp âm thanh chính (`mainAudioUrl`), tránh reload tệp khi đổi câu. Chuyển cơ chế tự ngắt từ `setTimeout` sang lắng nghe sự kiện `timeupdate` với buffer ngắt sớm `0.05s`.
  - **Frontend — Clamped Seek & Progress**: Giới hạn thao tác tua (seek) chỉ được phép chạy trong khoảng `[startTime, endTime]` của câu hiện tại. Nếu tua ngược, hệ thống tự động kích hoạt play để phát tới điểm kết thúc câu. Căn chỉnh các thông số tiến trình (`currentTime`, `duration`, `progress`) trả ra ở mức tương đối trong câu hiện tại.
  - **Frontend — Practice Integration**: Tích hợp các hàm điều khiển mới (`loadSegment`, `playSegment`, `replaySegment`) vào [PracticePage.tsx](file:///d:/DoAnTotNghiep/Ý%20tưởng%202/Du_an_mau/ArticlesPractice/src/pages/PracticePage.tsx), thiết lập tự động chuẩn bị (load) hoặc phát âm thanh câu đầu tiên ngay khi mở trang tùy thuộc vào cấu hình autoplay của người học.
  - **Verification**: Đã biên dịch thử nghiệm thành công `npx tsc --noEmit` cho toàn bộ dự án.

### Phiên làm việc: 2026-06-29 (Redesign AudioPlayer — Giao diện 1 hàng tinh giản)
- **Tác vụ**: Chuyển đổi giao diện AudioPlayer sang layout 1 hàng gọn nhẹ và trực quan (theo yêu cầu).
- **Nội dung hoàn thành**:
  - **Frontend — AudioPlayer Compact**: Tái thiết kế [AudioPlayer.tsx](file:///d:/DoAnTotNghiep/Ý%20tưởng%202/Du_an_mau/ArticlesPractice/src/components/AudioPlayer.tsx) gom các nút điều khiển, thanh tiến trình `flex-1`, nhãn thời gian, biểu tượng tắt tiếng (Mute toggle) và nút đổi tốc độ (Speed cycle) chung trên 1 hàng ngang duy nhất. Loại bỏ bộ đếm segment.
  - **Frontend — PracticePage Cleanup**: Cập nhật [PracticePage.tsx](file:///d:/DoAnTotNghiep/Ý%20tưởng%202/Du_an_mau/ArticlesPractice/src/pages/PracticePage.tsx) để dọn dẹp các props không dùng và lược bỏ hướng dẫn shortcut Enter.
  - **Verification**: Đã biên dịch thử nghiệm thành công `npx tsc --noEmit` cho toàn bộ dự án.

### Phiên làm việc: 2026-06-29 (Xóa Tác Dụng Phím Enter — Không Skip Câu)
- **Tác vụ**: Loại bỏ hành vi phím Enter tự động skip câu trong `useTypingEngine.ts` (theo yêu cầu).
- **Nội dung hoàn thành**:
  - **Frontend — Key Listener**: Cập nhật hàm lắng nghe sự kiện keydown trong [useTypingEngine.ts](file:///d:/DoAnTotNghiep/Ý%20tưởng%202/Du_an_mau/ArticlesPractice/src/hooks/useTypingEngine.ts) để khi người dùng nhấn phím `Enter` thì chỉ thực hiện `return` mà không gọi hàm `skipSentence()`.
  - **Verification**: Đã biên dịch thử nghiệm thành công `npx tsc --noEmit` cho toàn bộ dự án.

### Phiên làm việc: 2026-06-29 (Sửa Lỗi Toggle Switch — Thumb Trôi Ra Ngoài Container)
- **Tác vụ**: Sửa lỗi nút tròn trắng (thumb) của toggle switch bị trượt ra ngoài thanh khi ở trạng thái bật (ON) (theo yêu cầu).
- **Nội dung hoàn thành**:
  - **Frontend — Toggle Bounds**: Cập nhật hàm `ToggleRow` ở cả [SettingsPanel.tsx](file:///d:/DoAnTotNghiep/Ý%20tưởng%202/Du_an_mau/ArticlesPractice/src/components/SettingsPanel.tsx) và [SettingsPage.tsx](file:///d:/DoAnTotNghiep/Ý%20tưởng%202/Du_an_mau/ArticlesPractice/src/pages/SettingsPage.tsx) thay thế cấu trúc absolute top/left tùy ý bằng mô hình `inline-flex` kết hợp padding cố định `p-0.5` (2px), kích thước thumb `w-5 h-5` (20px), và khoảng trượt chuẩn `translate-x-5` (20px) / `translate-x-0`.
  - **Verification**: Đã biên dịch thử nghiệm thành công `npx tsc --noEmit` cho toàn bộ dự án.

### Phiên làm việc: 2026-06-29 (Cải Thiện Giao Diện UI/UX & Khả Năng Tiếp Cận WCAG 2.1 AA)
- **Tác vụ**: Tối ưu hóa UI/UX các thành phần và nâng cấp khả năng tương tác bằng bàn phím/trình đọc màn hình (theo kỹ năng `frontend-ui-engineering`).
- **Nội dung hoàn thành**:
  - **Frontend — Keyboard Audio Navigation**: Cấu hình thanh tiến trình trong [AudioPlayer.tsx](file:///d:/DoAnTotNghiep/Ý%20tưởng%202/Du_an_mau/ArticlesPractice/src/components/AudioPlayer.tsx) thành một thanh trượt hoàn chỉnh (`role="slider"`, `tabIndex={0}`) hỗ trợ tua nhanh/lùi chậm bằng phím mũi tên Trái/Phải (mỗi lần +/- 5% độ dài âm thanh).
  - **Frontend — Keyboard Word Lookup**: Nâng cấp các từ có thể click trong [TypingWord.tsx](file:///d:/DoAnTotNghiep/Ý%20tưởng%202/Du_an_mau/ArticlesPractice/src/components/TypingWord.tsx) để hỗ trợ focus qua phím `Tab` (`tabIndex={0}`, `role="button"`) và nhấn phím `Space` hoặc `Enter` để kích hoạt popup tra cứu định nghĩa từ.
  - **Frontend — Focus Outline Rings**: Đồng bộ hóa hiển thị vòng tập trung (`focus-visible:ring-2 focus-visible:ring-violet-500`) trên tất cả các thành phần tương tác như header link, sidebar button, delete button, control button và typing words.
  - **Frontend — ARIA Labels & Screen Readers**: Thêm các thuộc tính ngữ nghĩa (`aria-label`, `aria-busy` cho skeleton card ở [ListPage.tsx](file:///d:/DoAnTotNghiep/Ý%20tưởng%202/Du_an_mau/ArticlesPractice/src/pages/ListPage.tsx), `aria-current`, và `aria-pressed`) giúp trình đọc màn hình dễ dàng giải nghĩa và phát âm cấu trúc trang.
  - **Verification**: Đã biên dịch thử nghiệm thành công `npx tsc --noEmit` cho toàn bộ dự án.

### Phiên làm việc: 2026-06-29 (Thêm Sidebar Navigation Trái)
- **Tác vụ**: Thêm thanh điều hướng sidebar bên trái và các trang Thống kê/Cài đặt (theo file [CONTEXT_ADD_SIDEBAR_NAVIGATION.md](file:///d:/DoAnTotNghiep/Ý%20tưởng%202/Du_an_mau/ArticlesPractice/context/CONTEXT_ADD_SIDEBAR_NAVIGATION.md)).
- **Nội dung hoàn thành**:
  - **Frontend — Sidebar Component**: Tạo mới [Sidebar.tsx](file:///d:/DoAnTotNghiep/Ý%20tưởng%202/Du_an_mau/ArticlesPractice/src/components/Sidebar.tsx) hỗ trợ hiển thị 4 mục điều hướng (Danh sách bài, Tạo bài mới, Thống kê, Cài đặt), chế độ thu gọn (`collapsed: 60px`) ở trang luyện tập, và sidebar dạng overlay ở màn hình di động.
  - **Frontend — Sidebar Context**: Tạo mới [useSidebarContext.ts](file:///d:/DoAnTotNghiep/Ý%20tưởng%202/Du_an_mau/ArticlesPractice/src/hooks/useSidebarContext.ts) để đồng bộ trạng thái đóng/mở menu hamburger trên điện thoại.
  - **Frontend — App Layout**: Thiết lập cấu trúc wrapper `AppLayout` trong [App.tsx](file:///d:/DoAnTotNghiep/Ý%20tưởng%202/Du_an_mau/ArticlesPractice/src/App.tsx) để dãn phần nội dung chính cách sidebar (`ml-[220px]` hoặc `ml-[60px]` tùy màn hình).
  - **Frontend — New Pages**: 
    - Tạo mới trang thống kê [StatsPage.tsx](file:///d:/DoAnTotNghiep/Ý%20tưởng%202/Du_an_mau/ArticlesPractice/src/pages/StatsPage.tsx) (giai đoạn placeholder MVP).
    - Tạo mới trang cài đặt [SettingsPage.tsx](file:///d:/DoAnTotNghiep/Ý%20tưởng%202/Du_an_mau/ArticlesPractice/src/pages/SettingsPage.tsx) hiển thị các tùy chọn cấu hình mặc định (tốc độ, âm lượng, font chữ, gợi ý hover...).
  - **Frontend — AppHeader & ListPage**: Cập nhật [AppHeader.tsx](file:///d:/DoAnTotNghiep/Ý%20tưởng%202/Du_an_mau/ArticlesPractice/src/components/AppHeader.tsx) để hiển thị menu hamburger di động khi không có nút Back, đồng thời ẩn nút "+ Tạo bài mới" trên header của [ListPage.tsx](file:///d:/DoAnTotNghiep/Ý%20tưởng%202/Du_an_mau/ArticlesPractice/src/pages/ListPage.tsx).
  - **Verification**: Đã biên dịch thử nghiệm thành công `npx tsc --noEmit` toàn bộ frontend.

### Phiên làm việc: 2026-06-29 (Tối Ưu & Tăng Cường Độ Bền Pipeline Xử Lý)
- **Tác vụ**: Kiểm tra và fix các vấn đề tiềm ẩn trong pipeline xử lý audio/translation (theo file [CONTEXT_AUDIT_PIPELINE_ROBUSTNESS.md](file:///d:/DoAnTotNghiep/Ý%20tưởng%202/Du_an_mau/ArticlesPractice/context/CONTEXT_AUDIT_PIPELINE_ROBUSTNESS.md)).
- **Nội dung hoàn thành**:
  - **Backend — Dọn dẹp temp**: Cập nhật [runner.ts](file:///d:/DoAnTotNghiep/Ý%20tưởng%202/Du_an_mau/ArticlesPractice/server/src/pipeline/runner.ts) bổ sung khối `try/finally` tối thượng, đảm bảo thư mục tạm `temp/{jobId}` luôn được xóa sạch kể cả khi pipeline gặp sự cố trước khi chạy Orchestrator hoặc trong quá trình ghi DB.
  - **Backend — Translator Batching**: Tái cấu trúc [translator.ts](file:///d:/DoAnTotNghiep/Ý%20tưởng%202/Du_an_mau/ArticlesPractice/server/src/pipeline/translator.ts) để phân chia mảng câu cần dịch thành từng nhóm nhỏ (`BATCH_SIZE = 40` câu/batch). Thiết lập cơ chế fallback dịch riêng cho từng batch để nếu có một batch bị lỗi, cả pipeline vẫn tiếp tục chạy bằng cách dùng văn bản gốc thay vì crash toàn bộ.
  - **Backend — Groq Client Config**: Cấu hình `timeout` (2 phút cho chat translate) và `maxRetries: 3` cho Groq client trong `translator.ts`.
  - **Backend — Detailed Logging**: Bọc riêng lẻ từng bước xử lý trong hàm `_runPipeline` ([index.ts](file:///d:/DoAnTotNghiep/Ý%20tưởng%202/Du_an_mau/ArticlesPractice/server/src/pipeline/index.ts)) bằng các khối `try/catch` tường minh để ghi log lỗi chi tiết từng bước (Step 1 -> 5) giúp dễ dàng theo dõi và debug lỗi trên hệ thống.
  - **Verification**: Đã biên dịch thử nghiệm thành công `npx tsc --noEmit` mà không có lỗi.

### Phiên làm việc: 2026-06-29 (Sửa Lỗi Tách Câu Trong SentenceSplitter)
- **Tác vụ**: Sửa lỗi `Cannot find start word` khiến một số câu bị bỏ sót (theo file [CONTEXT_FIX_SENTENCE_SPLITTER.md](file:///d:/DoAnTotNghiep/Ý%20tưởng%202/Du_an_mau/ArticlesPractice/context/CONTEXT_FIX_SENTENCE_SPLITTER.md)).
- **Nội dung hoàn thành**:
  - **Backend — Sentence Splitter (Prompt)**: Cập nhật system prompt của Llama 3.3 trong `splitIntoSentences()` để ngăn việc tự ý chèn thêm các liên từ (như "However", "Therefore", ...) không có trong audio gốc.
  - **Backend — Sentence Splitter (Fuzzy Search)**: Tăng kích thước cửa sổ tìm kiếm từ của câu (`search window`) trong `findWordIndex()` từ 30 lên 60 từ.
  - **Backend — Sentence Splitter (Fallback)**: Cải thiện hàm `mapSentencesToTimestamps()`, thay thế lệnh `continue` bằng cơ chế sử dụng timestamp fallback của con trỏ từ hiện tại để tránh việc bỏ qua hoàn toàn các câu không khớp.
  - **Verification**: Đã biên dịch thử nghiệm thành công `npx tsc --noEmit` mà không có lỗi.

### Phiên làm việc: 2026-06-29 (Tách Câu Chính Xác Bằng Word-Level Timestamp)
- **Tác vụ**: Refactor pipeline để dùng word-level timestamp từ Whisper + Llama tách câu (theo file [CONTEXT_WORD_LEVEL_TIMESTAMP_PIPELINE.md](file:///d:/DoAnTotNghiep/Ý%20tưởng%202/Du_an_mau/ArticlesPractice/context/CONTEXT_WORD_LEVEL_TIMESTAMP_PIPELINE.md)).
- **Nội dung hoàn thành**:
  - **Backend — Types**: Định nghĩa interfaces `WhisperWord` và `TranscribeResult` trong [pipeline.ts](file:///d:/DoAnTotNghiep/Ý%20tưởng%202/Du_an_mau/ArticlesPractice/server/src/types/pipeline.ts).
  - **Backend — Whisper Transcriber**: Cấu hình `timestamp_granularities` lấy cả `segment` và `word` trong [transcriber.ts](file:///d:/DoAnTotNghiep/Ý%20tưởng%202/Du_an_mau/ArticlesPractice/server/src/pipeline/transcriber.ts). Cập nhật trả về kiểu `TranscribeResult` và hỗ trợ ghép offset word-level timestamps khi gộp file lớn chia nhỏ (chunks).
  - **Backend — Sentence Splitter**: Tạo mới [sentenceSplitter.ts](file:///d:/DoAnTotNghiep/Ý%20tưởng%202/Du_an_mau/ArticlesPractice/server/src/pipeline/sentenceSplitter.ts) chứa hàm gọi Llama 3.3 tách câu (`splitIntoSentences`) và thuật toán so khớp fuzzy mapping 2-pass khớp từ của câu vào timestamps (`mapSentencesToTimestamps`).
  - **Backend — Pipeline Orchestration**: Tích hợp các bước mới 3.5, 3.6 vào bộ điều phối chính trong [index.ts](file:///d:/DoAnTotNghiep/Ý%20tưởng%202/Du_an_mau/ArticlesPractice/server/src/pipeline/index.ts).
  - **Verification**: Đã biên dịch thử nghiệm thành công `npx tsc --noEmit` mà không có lỗi.

### Phiên làm việc: 2026-06-29 (Cải Thiện Tách Câu Whisper Bằng Prompt Parameter)
- **Tác vụ**: Thêm `prompt` vào Whisper API call để cải thiện chất lượng tách câu (theo file [CONTEXT_WHISPER_PROMPT_SEGMENTATION.md](file:///d:/DoAnTotNghiep/Ý%20tưởng%202/Du_an_mau/ArticlesPractice/context/CONTEXT_WHISPER_PROMPT_SEGMENTATION.md)).
- **Nội dung hoàn thành**:
  - **Backend — Whisper Transcriber**: Cập nhật hàm `transcribeSingle()` trong [transcriber.ts](file:///d:/DoAnTotNghiep/Ý%20tưởng%202/Du_an_mau/ArticlesPractice/server/src/pipeline/transcriber.ts#L25) để truyền thêm tham số `prompt` vào cuộc gọi `groq.audio.transcriptions.create`.
  - **Verification**: Biên dịch thử nghiệm `npx tsc --noEmit` thành công không có lỗi TypeScript.

### Phiên làm việc: 2026-06-27 (Kiểm tra & Hoàn thiện Chức năng Xóa Bài — ListPage)
- **Tác vụ**: Hoàn thành kiểm tra và hoàn thiện chức năng xóa bài theo spec tại [CONTEXT_AUDIT_DELETE_LISTPAGE.md](file:///d:/DoAnTotNghiep/Ý%20tưởng%202/Du_an_mau/ArticlesPractice/context/CONTEXT_AUDIT_DELETE_LISTPAGE.md).
- **Nội dung hoàn thành**:
  - **Backend — DB Query Update**: Đã kiểm tra [schema.sql](file:///d:/DoAnTotNghiep/Ý%20tưởng%202/Du_an_mau/ArticlesPractice/server/src/db/schema.sql#L20) và xác nhận bảng `segments` đã cấu hình `ON DELETE CASCADE`. Cập nhật hàm `deleteArticle()` trong [articles.ts](file:///d:/DoAnTotNghiep/Ý%20tưởng%202/Du_an_mau/ArticlesPractice/server/src/db/articles.ts#L108) để trả về `Promise<string | null>` (chứa `id` của bài học đã xóa, tương ứng với `jobId`) thay vì kiểu `boolean`.
  - **Backend — MinIO uploader**: Thêm hàm `deleteArticleFiles(jobId)` trong [uploader.ts](file:///d:/DoAnTotNghiep/Ý%20tưởng%202/Du_an_mau/ArticlesPractice/server/src/pipeline/uploader.ts) để xóa toàn bộ các đối tượng âm thanh (bản thu toàn bộ và các clip nhỏ) dưới prefix thư mục `{jobId}/`.
  - **Backend — DELETE Route**: Cập nhật route handler `DELETE /api/practice/:articleId` trong [practice.route.ts](file:///d:/DoAnTotNghiep/Ý%20tưởng%202/Du_an_mau/ArticlesPractice/server/src/routes/practice.route.ts) để gọi hàm `deleteArticleFiles` bằng `deletedId` trả về từ DB nhằm dọn dẹp các files lưu trữ trên MinIO bên cạnh việc xóa bản ghi PostgreSQL (xóa DB trước, sau đó xóa MinIO dưới dạng best-effort và có bắt/log lỗi nếu có).
  - **Frontend — localStorage Progress Cleanup**: Cập nhật hàm `handleDelete` trong [ListPage.tsx](file:///d:/DoAnTotNghiep/Ý%20tưởng%202/Du_an_mau/ArticlesPractice/src/pages/ListPage.tsx) để xóa khoá lưu trữ `practice_progress_{articleId}` khỏi `localStorage` sau khi nhận được phản hồi xóa thành công từ API.
  - **Verification**: Đã biên dịch kiểm tra thành công `tsc --noEmit` cho cả frontend và backend mà không có lỗi.

### Phiên làm việc: 2026-06-24 (Fix Audio Playback + Progress Bar)
- **Tác vụ**: Debug và fix lỗi audio không phát khi nhấn nút play trên PracticePage; sau đó thêm thanh tiến trình audio.
- **Nguyên nhân gốc (audio không phát)**: MinIO bucket `dictation-app` không có public read policy → browser nhận 403 Forbidden khi fetch audio URL trực tiếp (`http://localhost:9000/...`).
- **Nội dung hoàn thành**:
  - **Backend — Bucket Policy**: Sửa `ensureBucket()` trong `server/src/pipeline/uploader.ts` để set S3 public read policy (`s3:GetObject` cho `*`) sau khi tạo/kiểm tra bucket.
  - **Backend — Audio Proxy**: Thêm endpoint `GET /api/audio/*` trong `server/src/index.ts` — stream audio từ MinIO qua backend, tránh CORS và 403 từ browser.
  - **Backend — URL Rewrite**: Thêm `toProxyUrl()` trong `server/src/db/articles.ts` — rewrite MinIO URL (`http://localhost:9000/bucket/path`) thành proxy URL (`/api/audio/bucket/path`) khi trả `PracticeData`.
  - **Backend — Startup**: Gọi `ensureBucket()` tại server startup (sau migrations) để bucket policy được set ngay.
  - **Frontend — Audio Progress Bar**: Thêm `currentTime`/`duration`/`progress`/`seek` vào `useAudio.ts` (dùng `requestAnimationFrame`); redesign `AudioPlayer.tsx` với progress bar gradient (click-to-seek, hover expand + thumb dot) + hiển thị thời gian `0:01 / 0:02`; pass thêm props trong `PracticePage.tsx`.
  - **Verification**: TypeScript build thành công, test qua PowerShell + browser xác nhận audio phát thành công + progress bar hoạt động.
  - Cập nhật `PROJECT_SUMMARY.md`.

### Phiên làm việc: 2026-06-24 (List Page + Remaining UX)
- **Tác vụ**: Triển khai các tính năng còn lại theo `context/CONTEXT_LIST_PAGE_AND_REMAINING.md`: trang danh sách bài, navigation chung, wrong words review, settings panel và responsive cơ bản.
- **Nội dung hoàn thành**:
  - **Backend — Article list/delete**: Thêm `listArticles()` và `deleteArticle()` trong `server/src/db/articles.ts`; thêm `GET /api/practice` và `DELETE /api/practice/:articleId` trong `practice.route.ts`.
  - **Frontend — Shared Header**: Thêm `src/components/AppHeader.tsx`, dùng trong `CreatePage` và `PracticePage`.
  - **Frontend — List Page**: Tạo `src/pages/ListPage.tsx`; route `/` hiển thị danh sách bài, skeleton loading, empty state, card metadata, inline delete confirm.
  - **Routing**: Cập nhật `src/App.tsx`: `/` → `ListPage`, wildcard redirect về `/` thay vì `/create`.
  - **Wrong Words Review**: Expose `wrongWordsSet` từ `useTypingEngine`; cập nhật `StatsPanel` để hiển thị pill từ sai, click lookup, copy danh sách và badge không có từ sai.
  - **Settings Panel**: Thêm `AppSettings`, `useSettings`, `SettingsPanel`; tích hợp default playback speed/volume/autoplay/mode/translation/sound/hover-tip/font-size vào `PracticePage`.
  - **Responsive/CSS**: Thêm skeleton shimmer, font-size classes cho typing area, audio player wrap trên mobile.
  - **Verification**: Chạy `npm run build` ở frontend và `server/npm run build` thành công.
  - Cập nhật `PROJECT_SUMMARY.md`.

### Phiên làm việc: 2026-06-23 (Replace Gemini with Groq Translation)
- **Tác vụ**: Thay Gemini API bằng Groq cho bước dịch transcript sang tiếng Việt (theo file `context/CONTEXT_REPLACE_GEMINI_WITH_GROQ.md`).
- **Nội dung hoàn thành**:
  - **Backend — Translator**: Rewrite `server/src/pipeline/translator.ts` để dùng `groq-sdk` với model `llama-3.3-70b-versatile`, prompt trả numbered list cùng thứ tự input.
  - **Backward compatibility**: Thêm export `translateSegments()` và giữ alias `translateBatch = translateSegments` để `pipeline/index.ts` hiện tại không cần thay đổi.
  - **Pipeline log**: Cập nhật comment/log Step 4 trong `pipeline/index.ts` từ Gemini sang Groq để khớp translator mới.
  - **Dependencies**: Gỡ `@google/generative-ai` khỏi `server/package.json` và cập nhật `server/package-lock.json` bằng `npm uninstall @google/generative-ai`.
  - **Env example**: Xóa `GEMINI_API_KEY` khỏi `server/.env.example`; backend translation hiện chỉ cần `GROQ_API_KEY`.
  - **Verification**: Chạy `npm run build` trong `server/` thành công.
  - Cập nhật `PROJECT_SUMMARY.md`.

### Phiên làm việc: 2026-06-23 (Fix 413 + 403)
- **Tác vụ**: Fix lỗi **413 Request Entity Too Large** (Groq Whisper) và **403 Forbidden** (yt-dlp YouTube) khi Generate Practice.
- **Nội dung hoàn thành**:
  - **Fix 413 — Audio Compression**: Thêm `compressAudio()` vào `audioExtractor.ts` — nén WAV→MP3 64kbps mono 16kHz (giảm ~10x kích thước). Pipeline thêm Step 1.5 nén trước khi gửi Groq.
  - **Fix 413 — Auto-Chunking**: Cập nhật `transcriber.ts` — nếu file >24MB, dùng `splitAudio()` chia thành chunks 10 phút, transcribe từng chunk qua Groq, merge kết quả với timestamps đã điều chỉnh.
  - **Fix 413 — New Helpers**: Thêm `splitAudio()` + `getAudioDuration()` (ffprobe) vào `audioExtractor.ts`.
  - **Fix 403 — Retry with Cookies**: Cập nhật `downloader.ts` — retry 2 lần: lần 1 không cookies, lần 2 `--cookies-from-browser chrome`. Áp dụng cho cả `fetchUrlMetadata()` và `downloadUrl()`.
  - **Fix 403 — YouTube Extractor Args**: Thêm `--extractor-args "youtube:player_client=web"` cho ổn định hơn.
  - Cập nhật `PROJECT_SUMMARY.md`.

### Phiên làm việc: 2026-06-23 (URL Feature)
- **Tác vụ**: Thêm tính năng **URL-based Practice Generation** (theo file `context/CONTEXT_URL_FEATURE.md`).
- **Nội dung hoàn thành**:
  - **Backend — Downloader**: Tạo `pipeline/downloader.ts` — wrapper cho `yt-dlp` (fetchUrlMetadata + downloadUrl). Hỗ trợ YouTube, direct URL, và các site yt-dlp supports.
  - **Backend — URL Runner**: Tạo `pipeline/urlRunner.ts` — async fire-and-forget wrapper: download → runPipelineFromFile → save DB.
  - **Backend — Pipeline Refactor**: Refactor `pipeline/index.ts` — extract `_runPipeline()` internal function, thêm `runPipelineFromFile()` entry point cho URL pipeline.
  - **Backend — New Endpoints**: Thêm `GET /api/practice/url-info` (yt-dlp metadata) và `POST /api/practice/upload-url` (async URL download + pipeline).
  - **Backend — Startup Check**: Thêm `checkDependencies()` trong `index.ts` — verify yt-dlp và ffmpeg có sẵn.
  - **Frontend — URL Tab**: Thêm tab switcher (Upload File / From URL) vào CreatePage. URL tab: input + Fetch Info button → metadata preview (thumbnail + duration) → editable title → Generate Practice → Downloading... → polling → redirect.
  - Cập nhật `PROJECT_SUMMARY.md`.

### Phiên làm việc: 2026-06-23 (Context 3)
- **Tác vụ**: Triển khai **Create Flow + Pipeline Integration** (theo file `context/context3.md`).
- **Nội dung hoàn thành**:
  - **Backend — PostgreSQL**: Tạo database layer (`server/src/db/`) với Pool connection, schema 3 bảng (jobs, practice_articles, segments), auto-migration, CRUD functions cho jobs và articles.
  - **Backend — Async Job System**: Tạo `pipeline/runner.ts` — async wrapper gọi pipeline orchestrator, lưu kết quả vào DB, cập nhật trạng thái job.
  - **Backend — Practice Routes**: Tạo `routes/practice.route.ts` — 3 endpoints: `POST /api/practice/upload` (async, 202), `GET /api/practice/job/:jobId` (polling), `GET /api/practice/:articleId` (fetch data).
  - **Frontend — Routing**: Thêm `react-router-dom`, wrap BrowserRouter, chuyển `App.tsx` thành router (`/create`, `/practice/:articleId`, `*` → redirect).
  - **Frontend — PracticePage**: Move toàn bộ practice UI từ `App.tsx` vào `src/pages/PracticePage.tsx`, fetch data từ API theo `articleId` URL param, loading/error states.
  - **Frontend — CreatePage**: Tạo `src/pages/CreatePage.tsx` — form upload (title + drag-and-drop file), validation, upload → polling job status mỗi 3s → auto-redirect khi hoàn thành.
  - **Vite Proxy**: Thêm proxy `/api` → `localhost:3001` trong `vite.config.ts`.
  - **Xóa SAMPLE_DATA**: App.tsx không còn hardcoded data, tất cả data từ API.
  - Cập nhật `PROJECT_SUMMARY.md` với files mới, endpoints mới, env vars mới.

### Phiên làm việc: 2026-06-22
- **Tác vụ**: Xây dựng **Backend Audio Learning Pipeline** (theo file `context/context2.md`).
- **Nội dung hoàn thành**:
  - Tạo cấu trúc thư mục `server/` chứa toàn bộ backend Express + TypeScript.
  - Viết module FFmpeg (`audioExtractor.ts`) hỗ trợ trích xuất và cắt audio.
  - Viết module Groq Whisper (`transcriber.ts`) để transcribe tiếng Anh với segment timestamps.
  - Viết module dịch (`translator.ts`) batch dịch các đoạn hội thoại tiếng Anh sang tiếng Việt. Ban đầu dùng Gemini, hiện đã thay bằng Groq.
  - Viết module MinIO (`uploader.ts`) lưu trữ và quản lý link files full audio và clips.
  - Viết Express Router (`pipeline.route.ts`) và app entry (`index.ts`) lắng nghe port 3001.
  - Đã install dependencies và build thành công không lỗi cú pháp.
  - Viết file tài liệu hướng dẫn cấu hình và chạy backend vào `PROJECT_SUMMARY.md` (Mục 12).
