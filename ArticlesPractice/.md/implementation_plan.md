# Tách chức năng Luyện Bài Viết thành Web App React độc lập

Xây dựng web app "Articles Practice" từ TypeWords, viết lại hoàn toàn bằng React + TypeScript + Vite + Tailwind CSS. Tham khảo logic gốc từ Vue nhưng không copy code.

## Tổng quan kiến trúc

Dựa trên phân tích code gốc TypeWords, đây là các thành phần chính cần tái hiện:

| Nguồn gốc (Vue) | Đích (React) | Vai trò |
|---|---|---|
| `TypingArticle.vue` (1066 dòng) | `TypingArea.tsx` + `useTypingEngine.ts` | Vùng gõ chính + logic engine |
| `TypingWord.vue` (114 dòng) | `TypingWord.tsx` | Render 1 từ với highlight đúng/sai |
| `Space.vue` (95 dòng) | Inline trong `TypingWord.tsx` | Dấu cách giữa các từ |
| `ArticleAudio.vue` (133 dòng) | `AudioPlayer.tsx` + `useAudio.ts` | Player audio từng câu |
| `useWordLookup.ts` | `WordLookup.tsx` | Popup tra từ (dictionaryapi.dev) |
| Inline trong `[id].vue` | `StatsPanel.tsx` | Thống kê điểm, thời gian |
| `sound.ts` (hooks) | `useKeyboardSound.ts` | Âm thanh bàn phím cơ học |
| `article.ts` → `parseSentence()` | `textParser.ts` | Tách câu thành Word objects |

## Proposed Changes

### 1. Khởi tạo dự án Vite + React + TypeScript

#### [NEW] Vite project scaffold

```bash
npx -y create-vite@latest ./ --template react-ts
```

Sau đó cài Tailwind CSS v4 (phiên bản mới nhất).

---

### 2. Types & Utils

#### [NEW] [index.ts](file:///D:/DoAnTotNghiep/Ý tưởng 2/Du_an_mau/ArticlesPractice/src/types/index.ts)

Định nghĩa interfaces chính, lấy từ context.md:
- `WordType = 'word' | 'symbol' | 'number' | 'space'`
- `Word` (id, raw, word, type, input, status)
- `Segment` (id, startTime, endTime, text, translation, audioClipUrl, words)
- `PracticeData` (id, title, audioUrl, segments)
- `Stats` (totalWords, correctWords, wrongWords, accuracy, timeSpent, wordsPerMinute)
- `Progress` (segmentIndex, wordIndex, stats, savedAt)

#### [NEW] [textParser.ts](file:///D:/DoAnTotNghiep/Ý tưởng 2/Du_an_mau/ArticlesPractice/src/utils/textParser.ts)

Port logic `parseSentence()` từ [article.ts](file:///D:/DoAnTotNghiep/Ý tưởng 2/Du_an_mau/TypeWords/packages/core/src/hooks/article.ts#L10-L85):
- Tách chuỗi text thành mảng `Word[]`
- Xử lý: currency + numbers, abbreviations (U.S., e.g.), contractions (it's, we'll), symbols
- Tính `nextSpace` giữa các token
- Phân loại `word | symbol | number`

---

### 3. Core Hooks

#### [NEW] [useTypingEngine.ts](file:///D:/DoAnTotNghiep/Ý tưởng 2/Du_an_mau/ArticlesPractice/src/hooks/useTypingEngine.ts)

Port logic từ [TypingArticle.vue](file:///D:/DoAnTotNghiep/Ý tưởng 2/Du_an_mau/TypeWords/packages/core/src/components/article/TypingArticle.vue#L400-L473):

State: `segmentIndex`, `wordIndex`, `charIndex`, `isSpace`, `isEnd`

Logic flow:
1. Nhận `keydown` → so sánh `key` với `word[charIndex]` (case insensitive)
2. Đúng → `charIndex++`, phát keyboard sound
3. Sai → đánh dấu wrong, không tăng index, phát beep
4. Hết từ → `wordIndex++`, auto-skip symbol/number
5. Hết câu → `segmentIndex++`, emit play audio câu tiếp
6. Hết bài → `isEnd = true`, hiện StatsPanel
7. Hỗ trợ `Backspace` (xóa ký tự) theo logic [del()](file:///D:/DoAnTotNghiep/Ý tưởng 2/Du_an_mau/TypeWords/packages/core/src/components/article/TypingArticle.vue#L502-L549)

#### [NEW] [useAudio.ts](file:///D:/DoAnTotNghiep/Ý tưởng 2/Du_an_mau/ArticlesPractice/src/hooks/useAudio.ts)

- Quản lý `HTMLAudioElement` cho từng segment
- Mỗi segment có `audioClipUrl` riêng → auto play khi chuyển câu
- Replay câu hiện tại (`Tab`)
- Tốc độ phát: 0.75x / 1x / 1.25x
- Volume control

#### [NEW] [useProgress.ts](file:///D:/DoAnTotNghiep/Ý tưởng 2/Du_an_mau/ArticlesPractice/src/hooks/useProgress.ts)

- Key localStorage: `practice_progress_${articleId}`
- Auto-save khi chuyển câu
- Load lại khi mở cùng `articleId`
- Lưu: `{ segmentIndex, wordIndex, stats, savedAt }`

#### [NEW] [useKeyboardSound.ts](file:///D:/DoAnTotNghiep/Ý tưởng 2/Du_an_mau/ArticlesPractice/src/hooks/useKeyboardSound.ts)

- Dùng `Web Audio API` (`AudioContext`)
- Load file `.mp3` từ `/public/sounds/`
- Phát mỗi khi gõ đúng
- Toggle on/off

---

### 4. Components

#### [NEW] [TypingArea.tsx](file:///D:/DoAnTotNghiep/Ý tưởng 2/Du_an_mau/ArticlesPractice/src/components/TypingArea.tsx)

Component chính, render toàn bộ bài luyện:
- Header: title + translation toggle
- Danh sách segments, mỗi segment render danh sách `TypingWord`
- Bản dịch tiếng Việt bên dưới mỗi câu (toggle)
- Chế độ Follow (hiện text) / Dictation (ẩn text, hiện `_`)
- Cursor blinking tại vị trí hiện tại
- Khi hoàn thành → hiện `StatsPanel`

#### [NEW] [TypingWord.tsx](file:///D:/DoAnTotNghiep/Ý tưởng 2/Du_an_mau/ArticlesPractice/src/components/TypingWord.tsx)

Port từ [TypingWord.vue](file:///D:/DoAnTotNghiep/Ý tưởng 2/Du_an_mau/TypeWords/packages/core/src/components/article/TypingWord.vue):
- Render từng ký tự với màu: xanh (đúng), đỏ (sai), xám (chưa gõ)
- Hỗ trợ dictation mode (ẩn text gốc)
- Click vào từ → trigger WordLookup

#### [NEW] [AudioPlayer.tsx](file:///D:/DoAnTotNghiep/Ý tưởng 2/Du_an_mau/ArticlesPractice/src/components/AudioPlayer.tsx)

- Hiển thị audio controls compact
- Nút replay, speed selector
- Volume slider
- Hiển thị segment hiện tại

#### [NEW] [WordLookup.tsx](file:///D:/DoAnTotNghiep/Ý tưởng 2/Du_an_mau/ArticlesPractice/src/components/WordLookup.tsx)

- Popup/Popover khi click vào từ
- Gọi API: `https://api.dictionaryapi.dev/api/v2/entries/en/:word`
- Hiện: nghĩa, phiên âm (IPA), loại từ (noun/verb/adj), ví dụ
- Loading state, error state ("Không tìm thấy")
- Đóng khi click ngoài hoặc `Escape`

#### [NEW] [StatsPanel.tsx](file:///D:/DoAnTotNghiep/Ý tưởng 2/Du_an_mau/ArticlesPractice/src/components/StatsPanel.tsx)

- Hiển thị sau khi hoàn thành bài
- Stats: totalWords, correctWords, wrongWords, accuracy %, timeSpent, WPM
- Nút "Luyện lại" / "Tiếp tục"

---

### 5. Main App

#### [NEW] [App.tsx](file:///D:/DoAnTotNghiep/Ý tưởng 2/Du_an_mau/ArticlesPractice/src/App.tsx)

- Load sample data (hard-coded JSON cho demo)
- Render `TypingArea` + `AudioPlayer` + toolbar
- Keyboard shortcuts: `Tab` (replay), `Escape` (show hint), `Enter` (skip)
- Settings bar: toggle Dictation, toggle Translation, toggle Keyboard Sound
- Responsive layout

---

### 6. Styling & Assets

#### [NEW] Tailwind CSS config

Cấu hình Tailwind v4 với:
- Dark mode
- Custom color palette (premium look)
- Typography plugin cho font chữ đẹp (Inter, JetBrains Mono)

#### [NEW] [/public/sounds/](file:///D:/DoAnTotNghiep/Ý tưởng 2/Du_an_mau/ArticlesPractice/public/sounds/)

- File `.mp3` cho keyboard sound (sẽ dùng Web Audio API tạo âm thanh thay vì file ngoài)

---

## Dữ liệu Demo

Sẽ hard-code 1 bài mẫu với 5-6 segments để test:
- Title: "CNN 10 - Daily News (Demo)"
- Mỗi segment có text EN + translation VN
- audioClipUrl để trống (TTS fallback)

---

## User Review Required

> [!IMPORTANT]
> **Tailwind CSS**: Context.md yêu cầu dùng Tailwind CSS. Tôi sẽ dùng Tailwind CSS v4 (phiên bản mới nhất). Bạn có muốn dùng phiên bản khác không?

> [!IMPORTANT]
> **Audio files**: Vì không có file audio thực, keyboard sound sẽ được tạo bằng Web Audio API (oscillator tone) thay vì load file `.mp3`. Khi tích hợp vào dự án chính, có thể thay bằng file audio thực.

> [!IMPORTANT]
> **Sample data**: Sẽ hard-code dữ liệu demo trong `App.tsx`. Khi nhúng vào dự án NextJS chính, sẽ nhận data qua props/API.

## Open Questions

> [!NOTE]
> Không có câu hỏi nào cần làm rõ. Tất cả yêu cầu đã rõ ràng trong context.md.

## Verification Plan

### Manual Verification
1. Chạy `npm run dev` → mở trên browser
2. Test gõ từng từ, kiểm tra highlight đúng/sai
3. Test auto-skip symbol/number
4. Test chế độ Dictation (ẩn text)
5. Test toggle translation
6. Test Backspace (xóa ký tự)
7. Test Word Lookup popup (click vào từ)
8. Test keyboard sound toggle
9. Test Stats Panel sau khi hoàn thành
10. Test lưu/load tiến trình localStorage
11. Test phím tắt: Tab, Escape, Enter
12. Kiểm tra responsive trên mobile viewport
