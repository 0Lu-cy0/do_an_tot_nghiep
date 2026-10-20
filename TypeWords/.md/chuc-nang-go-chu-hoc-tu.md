# 🎯 Danh Sách Các File Liên Quan Đến Chức Năng Gõ Chữ Để Học Từ Mới

> Tài liệu này lọc ra tất cả các file trong dự án TypeWords liên quan đến **chức năng gõ chữ để học từ mới** và các chức năng phụ trợ như: lưu từ đã học, hover hiển thị nghĩa, phát âm, đánh dấu từ yêu thích/đã biết/sai, thuật toán FSRS ôn tập, xử lý sự kiện bàn phím, v.v.
>
> 📅 Ngày tạo: 06/07/2026

---

## Mục lục

1. [Tổng quan kiến trúc chức năng](#1-tổng-quan-kiến-trúc-chức-năng)
2. [Nhóm 1 — Trang (Pages) luyện từ](#2-nhóm-1--trang-pages-luyện-từ)
3. [Nhóm 2 — Components gõ từ & hiển thị từ](#3-nhóm-2--components-gõ-từ--hiển-thị-từ)
4. [Nhóm 3 — Hooks (Logic nghiệp vụ cốt lõi)](#4-nhóm-3--hooks-logic-nghiệp-vụ-cốt-lõi)
5. [Nhóm 4 — Stores (Quản lý trạng thái)](#5-nhóm-4--stores-quản-lý-trạng-thái)
6. [Nhóm 5 — Types/Enums (Định nghĩa kiểu dữ liệu)](#6-nhóm-5--typesenums-định-nghĩa-kiểu-dữ-liệu)
7. [Nhóm 6 — Utils (Tiện ích hỗ trợ)](#7-nhóm-6--utils-tiện-ích-hỗ-trợ)
8. [Nhóm 7 — Composables (Persistence & Sync)](#8-nhóm-7--composables-persistence--sync)
9. [Nhóm 8 — APIs](#9-nhóm-8--apis)
10. [Nhóm 9 — Components cài đặt liên quan](#10-nhóm-9--components-cài-đặt-liên-quan)
11. [Nhóm 10 — Layout, Plugin & Khởi tạo](#11-nhóm-10--layout-plugin--khởi-tạo)
12. [Nhóm 11 — Base Components (UI cơ sở được sử dụng)](#12-nhóm-11--base-components-ui-cơ-sở-được-sử-dụng)
13. [Sơ đồ quan hệ giữa các file](#13-sơ-đồ-quan-hệ-giữa-các-file)
14. [Tổng hợp nhanh](#14-tổng-hợp-nhanh)

---

## 1. Tổng quan kiến trúc chức năng

Chức năng "gõ chữ để học từ mới" là **tính năng cốt lõi** của TypeWords. Luồng hoạt động chính:

```
Người dùng chọn từ điển → Vào trang luyện từ → Hệ thống lấy từ mới + từ ôn tập (FSRS)
    → Hiển thị từ trên TypeWord.vue → Người dùng gõ phím → So sánh đúng/sai
    → Đánh giá FSRS → Lưu tiến trình → Cập nhật từ yêu thích/sai/đã biết
```

Các file được phân thành **11 nhóm chức năng** từ tầng UI đến tầng dữ liệu.

---

## 2. Nhóm 1 — Trang (Pages) luyện từ

> Các trang Nuxt trực tiếp phục vụ chức năng luyện từ vựng.

| # | File | Size | Vai trò |
|---|------|------|---------|
| 1 | `apps/nuxt/app/pages/(words)/practice-words/[id].vue` | 41KB | ⭐ **Trang luyện từ chính** — Nơi người dùng thực sự gõ phím học từ. Tích hợp TypeWord.vue, xử lý routing, quản lý phiên luyện tập |
| 2 | `apps/nuxt/app/pages/(words)/words.vue` | 32KB | Trang danh sách từ điển & quản lý từ vựng — Nơi xem, tìm kiếm, đánh dấu từ |
| 3 | `apps/nuxt/app/pages/(words)/dict.vue` | 29KB | Trang chi tiết từ điển — Xem thông tin từ điển, danh sách từ, tiến trình học |
| 4 | `apps/nuxt/app/pages/(words)/dict-list.vue` | 6KB | Trang danh sách tất cả từ điển — Chọn từ điển để bắt đầu học |
| 5 | `apps/nuxt/app/pages/(words)/words-test/[id].vue` | 6KB | Trang kiểm tra từ vựng — Bài test sau khi học |
| 6 | `apps/nuxt/app/pages/fsrs.vue` | 1.4KB | Trang xem dữ liệu FSRS — Hiển thị lịch ôn tập |

---

## 3. Nhóm 2 — Components gõ từ & hiển thị từ

> Các Vue components trong `packages/core/src/components/word/` — trái tim của chức năng gõ chữ.

| # | File | Size | Vai trò |
|---|------|------|---------|
| 7 | `packages/core/src/components/word/TypeWord.vue` | 36KB | ⭐⭐ **Component gõ từ chính** — Xử lý toàn bộ logic gõ chữ: hiển thị từ, nhận input, so sánh đúng/sai, chuyển giai đoạn, tính điểm FSRS. Đây là file quan trọng nhất |
| 8 | `packages/core/src/components/word/Footer.vue` | 14KB | Thanh footer điều khiển — Chứa các nút: phát âm, yêu thích, đã biết, bỏ qua, tiến/lùi từ, hiện/ẩn bản dịch |
| 9 | `packages/core/src/components/word/Statistics.vue` | 10KB | Thống kê kết quả phiên học — Hiển thị: số từ đã học, số lần sai, thời gian, danh sách từ sai |
| 10 | `packages/core/src/components/word/WordItem.vue` | 2.6KB | Hiển thị một từ đơn lẻ — Bao gồm: từ, phiên âm, nghĩa, trạng thái (đúng/sai) |
| 11 | `packages/core/src/components/word/WordLookupPopover.vue` | 5.7KB | ⭐ **Popup tra từ (hover hiển thị nghĩa)** — Khi hover/click vào từ, hiện popover chứa: nghĩa, phiên âm, câu ví dụ, cụm từ, từ đồng nghĩa |
| 12 | `packages/core/src/components/word/WordMarkPickList.vue` | 5.6KB | ⭐ **Đánh dấu từ** — Cho phép đánh dấu từ là: yêu thích, đã biết, từ sai. Liên quan trực tiếp đến việc lưu từ đã học |
| 13 | `packages/core/src/components/word/TranslationList.vue` | 2.9KB | Danh sách bản dịch/nghĩa của từ — Hiển thị tất cả nghĩa theo từ loại (n., v., adj...) |
| 14 | `packages/core/src/components/word/GroupList.vue` | 3.6KB | Danh sách nhóm từ — Hiển thị các nhóm từ (chapters/groups) trong từ điển |
| 15 | `packages/core/src/components/word/PracticeSettingDialog.vue` | 6.2KB | Dialog cài đặt luyện tập — Chọn chế độ luyện, số từ mỗi ngày, tỷ lệ ôn tập |
| 16 | `packages/core/src/components/word/ShufflePracticeSettingDialog.vue` | 9.2KB | Dialog cài đặt ôn tập ngẫu nhiên — Cấu hình riêng cho chế độ Shuffle |
| 17 | `packages/core/src/components/word/PracticeWordListDialog.vue` | 2.1KB | Dialog xem danh sách từ đang luyện — Xem nhanh các từ trong phiên hiện tại |
| 18 | `packages/core/src/components/word/VolumeSettingMiniDialog.vue` | 3.9KB | Dialog cài đặt âm lượng nhanh — Điều chỉnh âm lượng phát âm từ |
| 19 | `packages/core/src/components/word/ChangeLastPracticeIndexDialog.vue` | 1.6KB | Dialog thay đổi vị trí học — Nhảy đến vị trí từ khác trong từ điển |
| 20 | `packages/core/src/components/word/ClickableEnglishText.vue` | 1.7KB | ⭐ **Text tiếng Anh có thể click** — Khi click vào từ trong văn bản sẽ hiện popup nghĩa (liên quan đến hover hiển thị nghĩa) |
| 21 | `packages/core/src/components/word/ClickableWord.vue` | 0.6KB | Từ có thể click — Component con, hiển thị một từ đơn lẻ có thể tương tác |
| 22 | `packages/core/src/components/word/SentenceHightLightWord.vue` | 0.7KB | Highlight từ trong câu — Đánh dấu từ đang học trong câu ví dụ |

### Components layout & hỗ trợ

| # | File | Size | Vai trò |
|---|------|------|---------|
| 23 | `packages/core/src/components/PracticeLayout.vue` | 2.7KB | Layout chung cho các trang luyện tập — Bọc ngoài TypeWord.vue |
| 24 | `packages/core/src/components/StageProgress.vue` | 1.5KB | Hiển thị tiến trình giai đoạn luyện tập (FollowWrite → Listen → Dictation...) |
| 25 | `packages/core/src/components/Panel.vue` | 1.8KB | Panel bên phải — Hiển thị thông tin bổ sung (nghĩa, câu ví dụ, từ liên quan) |
| 26 | `packages/core/src/components/Empty.vue` | 0.8KB | Component trạng thái rỗng — Khi không có từ để học |

---

## 4. Nhóm 3 — Hooks (Logic nghiệp vụ cốt lõi)

> Các custom hooks trong `packages/core/src/hooks/` — chứa toàn bộ business logic.

| # | File | Size | Vai trò chi tiết |
|---|------|------|-------------------|
| 27 | `packages/core/src/hooks/event.ts` | 13.7KB | ⭐⭐ **Xử lý sự kiện bàn phím** — Đây là file cực kỳ quan trọng. Chứa: `useStartKeyboardEventListener()` (bắt sự kiện toàn cục), `useEventListener()` (wrapper hỗ trợ mobile/IME), mapping KeyCode ↔ ký tự, xử lý IME composition, phân loại typing input vs shortcut, hỗ trợ từ có dấu cách (ví dụ "ice cream"), event bus (`EventKey.onTyping`) |
| 28 | `packages/core/src/hooks/dict.ts` | 8.7KB | ⭐⭐ **Logic từ điển & lấy từ học** — Chứa: `getCurrentStudyWord()` (lấy danh sách từ mới + từ ôn tập FSRS), `useWordOptions()` (toggle yêu thích, đã biết, xoá từ sai), `useGetDict()` (load từ điển theo route) |
| 29 | `packages/core/src/hooks/sound.ts` | 7.2KB | ⭐ **Hệ thống âm thanh** — Chứa: `usePlayWordAudio()` (phát âm từ qua Youdao API + TTS fallback), `usePlayKeyboardAudio()` (âm bàn phím khi gõ, 5 loại), `usePlayBeep()` (âm khi sai), `usePlayCorrect()` (âm khi đúng) |
| 30 | `packages/core/src/hooks/fsrs.ts` | 0.9KB | ⭐ **Tích hợp FSRS** — Chứa: `useGetGradeByWrongTimes()` (chuyển số lần sai → Rating: Easy/Good/Hard/Again), `useNextCard()` (tính toán thẻ ôn tập tiếp theo). Sử dụng thư viện `ts-fsrs` |
| 31 | `packages/core/src/hooks/useWordLookup.ts` | 2.4KB | ⭐ **Hook tra từ** — Logic tra cứu từ (tìm nghĩa, phiên âm...) khi hover hoặc click. Cung cấp dữ liệu cho `WordLookupPopover.vue` |
| 32 | `packages/core/src/hooks/translate.ts` | 4.4KB | Hỗ trợ dịch thuật — Dịch nghĩa từ, hỗ trợ hiển thị bản dịch |

---

## 5. Nhóm 4 — Stores (Quản lý trạng thái)

> Pinia stores trong `packages/core/src/stores/` — quản lý toàn bộ state liên quan.

| # | File | Size | Vai trò chi tiết |
|---|------|------|-------------------|
| 33 | `packages/core/src/stores/base.ts` | 10KB | ⭐⭐ **Store dữ liệu chính** — Chứa: danh sách từ điển (`bookList`), index từ đang học (`studyIndex`), 3 từ điển hệ thống (yêu thích `collectWord`, sai `wrong`, đã biết `known`), dữ liệu FSRS (`fsrsData`), ghi chú cho từng từ (`noteData`), `knownWordsSet` (set từ đã thành thạo), `currentGroup` (nhóm từ hiện tại), `currentStudyProgress` (% hoàn thành) |
| 34 | `packages/core/src/stores/practice.ts` | 2.5KB | ⭐ **Store phiên luyện tập** — Quản lý trạng thái phiên hiện tại: giai đoạn (`stage`), thời gian bắt đầu/đã dùng, số từ mới/ôn tập, số từ đã gõ, số lần sai, timer |
| 35 | `packages/core/src/stores/setting.ts` | 6.4KB | ⭐ **Store cài đặt** — Chứa toàn bộ cài đặt liên quan: `repeatCount` (số lần lặp), `dictation` (chế độ chép chính tả), `translate` (hiện bản dịch), `ignoreCase`, `autoNextWord`, `wordPracticeMode` (System/Free/Shuffle...), `wordPracticeType` (FollowWrite/Spell/Dictation...), `wordReviewRatio`, cài đặt FSRS (`fsrsEasyLimit`, `fsrsGoodLimit`, `fsrsHardLimit`, `fsrsParameters`), cài đặt âm thanh (`wordSound`, `keyboardSound`...), `shortcutKeyMap` (phím tắt) |
| 36 | `packages/core/src/stores/runtime.ts` | 1.3KB | Store runtime — Trạng thái runtime: `disableEventListener`, `modalList`, `editDict` |
| 37 | `packages/core/src/stores/index.ts` | 0.1KB | File export tổng hợp các stores |

---

## 6. Nhóm 5 — Types/Enums (Định nghĩa kiểu dữ liệu)

> Các TypeScript types trong `packages/core/src/types/` — định nghĩa cấu trúc dữ liệu.

| # | File | Size | Vai trò chi tiết |
|---|------|------|-------------------|
| 38 | `packages/core/src/types/types.ts` | 5.1KB | ⭐⭐ **Các interface chính** — `Word` (cấu trúc từ vựng: word, phonetic, trans, sentences, phrases, synos, relWords, etymology), `Dict` (cấu trúc từ điển: lastLearnIndex, perDayStudyNumber, words, statistics, fsrsData), `PracticeData` (dữ liệu phiên luyện: index, words, wrongWords, wrongTimesMap, ratingMap), `Statistics` (thống kê), `Question` (câu hỏi tự kiểm tra) |
| 39 | `packages/core/src/types/enum.ts` | 2.9KB | ⭐ **Các enum quan trọng** — `WordPracticeMode` (System/Free/IdentifyOnly/DictationOnly/ListenOnly/Shuffle/Review...), `WordPracticeType` (FollowWrite/Spell/Identify/Listen/Dictation), `WordPracticeStage` (các giai đoạn luyện tập), `Stage` (New/Review), `Frequency` (Rare/Uncommon/Common) |
| 40 | `packages/core/src/types/func.ts` | 1.9KB | Helper type functions — Hàm hỗ trợ xử lý kiểu dữ liệu |
| 41 | `packages/core/src/types/index.ts` | 0.1KB | File export tổng hợp các types |

---

## 7. Nhóm 6 — Utils (Tiện ích hỗ trợ)

> Các hàm tiện ích trong `packages/core/src/utils/`.

| # | File | Size | Vai trò chi tiết |
|---|------|------|-------------------|
| 42 | `packages/core/src/utils/index.ts` | 27KB | ⭐ **Utility functions chính** — Chứa rất nhiều hàm hỗ trợ: xử lý text, so sánh chuỗi, format dữ liệu, migration dữ liệu (`checkAndUpgradeSaveDict`, `checkAndUpgradeSaveSetting`), xử lý từ vựng, parse JSON an toàn |
| 43 | `packages/core/src/utils/wordLookup.ts` | 2.8KB | ⭐ **Logic tra từ** — Hàm tìm kiếm và tra cứu từ vựng, cung cấp dữ liệu cho popup hiển thị nghĩa |
| 44 | `packages/core/src/utils/word-test.ts` | 4KB | ⭐ **Logic kiểm tra từ** — So sánh từ người dùng gõ với từ gốc, tính điểm, sử dụng thư viện `string-comparison` |
| 45 | `packages/core/src/utils/cache.ts` | 4.3KB | Quản lý cache — Lưu/đọc cache phiên luyện tập từ IndexedDB |
| 46 | `packages/core/src/utils/eventBus.ts` | 1.2KB | Event bus — Sử dụng `mitt` để giao tiếp giữa các component (`EventKey.onTyping`, `EventKey.keydown`, `EventKey.keyup`) |

---

## 8. Nhóm 7 — Composables (Persistence & Sync)

> Các Vue composables trong `packages/core/src/composables/`.

| # | File | Size | Vai trò chi tiết |
|---|------|------|-------------------|
| 47 | `packages/core/src/composables/useDataSyncPersistence.ts` | 20KB | ⭐⭐ **Đồng bộ & lưu trữ dữ liệu** — Lưu dữ liệu vào IndexedDB (`idb-keyval`), đồng bộ với Supabase, quản lý backup, xử lý conflict. Đây là file đảm bảo từ đã học được lưu lại |
| 48 | `packages/core/src/composables/usePracticePersistence.ts` | 7KB | ⭐ **Lưu trữ cache luyện tập** — Lưu/phục hồi trạng thái phiên luyện tập khi người dùng rời trang và quay lại |
| 49 | `packages/core/src/composables/useInit.ts` | 4.5KB | ⭐ **Khởi tạo ứng dụng** — Load dữ liệu từ điển từ IndexedDB, khởi tạo stores, đăng ký auto-save watchers |

---

## 9. Nhóm 8 — APIs

> Các API calls trong `packages/core/src/apis/`.

| # | File | Size | Vai trò |
|---|------|------|---------|
| 50 | `packages/core/src/apis/dict.ts` | 0.6KB | API từ điển — Fetch dữ liệu từ điển từ server |
| 51 | `packages/core/src/apis/words.ts` | 0.4KB | API từ vựng — Fetch danh sách từ |
| 52 | `packages/core/src/apis/index.ts` | 2KB | API tổng hợp — Export và cấu hình chung |

---

## 10. Nhóm 9 — Components cài đặt liên quan

> Các component cài đặt ảnh hưởng đến chức năng gõ chữ.

| # | File | Size | Vai trò |
|---|------|------|---------|
| 53 | `packages/core/src/components/setting/WordSetting.vue` | 4KB | ⭐ Cài đặt luyện từ — Số từ/ngày, chế độ luyện, tỷ lệ ôn tập, bỏ qua hoa/thường |
| 54 | `packages/core/src/components/setting/SoundSetting.vue` | 6.4KB | Cài đặt âm thanh — Giọng US/UK, âm lượng, loại âm bàn phím |
| 55 | `packages/core/src/components/setting/FsrsSetting.vue` | 2.5KB | Cài đặt FSRS — Ngưỡng Easy/Good/Hard, tham số thuật toán |
| 56 | `packages/core/src/components/setting/CommonSetting.vue` | 1.6KB | Cài đặt chung — Theme, font size, toolbar |
| 57 | `packages/core/src/components/setting/SettingDialog.vue` | 3.7KB | Dialog cài đặt tổng — Bọc ngoài các tab cài đặt |
| 58 | `packages/core/src/components/setting/SettingItem.vue` | 2.3KB | Component item cài đặt — UI cho mỗi dòng cài đặt |

### Components danh sách liên quan

| # | File | Size | Vai trò |
|---|------|------|---------|
| 59 | `packages/core/src/components/list/WordList.vue` | 1.1KB | Danh sách từ vựng — Hiển thị danh sách từ trong một nhóm |
| 60 | `packages/core/src/components/list/DictList.vue` | 2.1KB | Danh sách từ điển — Hiển thị các từ điển có sẵn |
| 61 | `packages/core/src/components/list/DictGroup.vue` | 2.2KB | Nhóm từ điển — Phân nhóm từ điển (CET-4, IELTS, TOEFL...) |
| 62 | `packages/core/src/components/list/BaseList.vue` | 3.5KB | Danh sách cơ sở — Component danh sách tái sử dụng |
| 63 | `packages/core/src/components/list/List.vue` | 4.5KB | Component danh sách chính — Bao gồm tìm kiếm, lọc |

### Components dialog liên quan

| # | File | Size | Vai trò |
|---|------|------|---------|
| 64 | `packages/core/src/components/dialog/CollectNotice.vue` | 3.6KB | Thông báo thu thập từ — Khi thêm từ vào danh sách yêu thích/sai |
| 65 | `packages/core/src/components/dialog/IeDialog.vue` | 1.7KB | Dialog Import/Export — Nhập/xuất dữ liệu từ vựng |

---

## 11. Nhóm 10 — Layout, Plugin & Khởi tạo

> Các file cấp ứng dụng hỗ trợ chức năng gõ chữ.

| # | File | Size | Vai trò |
|---|------|------|---------|
| 66 | `apps/nuxt/app/layouts/default.vue` | 10.5KB | Layout chính — Sidebar + content area, quản lý điều hướng |
| 67 | `apps/nuxt/app/plugins/02.init.client.ts` | 1.9KB | Plugin khởi tạo — Gọi `useInit()` khi app load, khởi tạo dữ liệu từ IndexedDB |
| 68 | `apps/nuxt/app/plugins/03.directives.client.ts` | 1.5KB | Custom directives — Có thể chứa directive liên quan đến keyboard/input |
| 69 | `apps/nuxt/app/components/FsrsRecordsTable.client.vue` | 3.4KB | Bảng dữ liệu FSRS — Hiển thị chi tiết lịch sử ôn tập |

### Config

| # | File | Size | Vai trò |
|---|------|------|---------|
| 70 | `packages/core/src/config/env.ts` | 7.6KB | ⭐ Biến môi trường & hằng số — Chứa các constant liên quan: URL API phát âm, key IndexedDB, version schema |

### Supabase (đồng bộ đám mây)

| # | File | Size | Vai trò |
|---|------|------|---------|
| 71 | `packages/core/src/utils/supabase.ts` | 4.2KB | Supabase client wrapper — Kết nối đến Supabase để đồng bộ dữ liệu từ đã học |
| 72 | `packages/core/src/utils/http.ts` | 2.4KB | HTTP client — Axios wrapper cho API calls |

---

## 12. Nhóm 11 — Base Components (UI cơ sở được sử dụng)

> Các component UI trong `packages/base/src/` được sử dụng bởi chức năng gõ chữ.

| # | File | Size | Vai trò |
|---|------|------|---------|
| 73 | `packages/base/src/Tooltip.vue` | 1.9KB | Tooltip — Dùng cho hover hiển thị nghĩa nhanh |
| 74 | `packages/base/src/Progress.vue` | 2.6KB | Thanh tiến trình — Hiển thị % hoàn thành phiên học |
| 75 | `packages/base/src/BaseButton.vue` | 2.8KB | Nút bấm — Dùng trong footer, dialog |
| 76 | `packages/base/src/BaseInput.vue` | 5.5KB | Input text — Dùng cho các form cài đặt |
| 77 | `packages/base/src/Switch.vue` | 2.6KB | Toggle switch — Bật/tắt cài đặt (phát âm, chép chính tả...) |
| 78 | `packages/base/src/Slider.vue` | 12KB | Thanh trượt — Điều chỉnh âm lượng |
| 79 | `packages/base/src/MiniDialog.vue` | 1.3KB | Dialog nhỏ — Dùng cho cài đặt nhanh |
| 80 | `packages/base/src/Audio.vue` | 19KB | Player audio — Phát âm từ vựng |

---

## 13. Sơ đồ quan hệ giữa các file

```
┌─────────────────────────────────────────────────────────────────────────┐
│                        TẦNG PAGES (Nuxt)                                │
│                                                                         │
│  practice-words/[id].vue ──────────────────────────────────────┐       │
│  words.vue ── dict.vue ── dict-list.vue ── words-test/[id].vue │       │
└───────────────────────────────┬─────────────────────────────────┘       │
                                │ sử dụng                                 │
┌───────────────────────────────▼─────────────────────────────────────────┐
│                    TẦNG COMPONENTS (Core)                                │
│                                                                         │
│  ┌──────────────────────────────────────────────────────────────────┐   │
│  │ TypeWord.vue (⭐ CORE)                                          │   │
│  │  ├── WordItem.vue (hiển thị từ)                                 │   │
│  │  ├── TranslationList.vue (hiển thị nghĩa)                      │   │
│  │  ├── Footer.vue (điều khiển: phát âm, yêu thích, skip...)      │   │
│  │  ├── WordLookupPopover.vue (hover tra từ)                      │   │
│  │  ├── WordMarkPickList.vue (đánh dấu từ)                        │   │
│  │  ├── ClickableEnglishText.vue (click hiện nghĩa)               │   │
│  │  ├── SentenceHightLightWord.vue (highlight từ trong câu)       │   │
│  │  └── Statistics.vue (kết quả phiên học)                        │   │
│  └──────────────────────────────────────────────────────────────────┘   │
│                                                                         │
│  PracticeLayout.vue ── StageProgress.vue ── Panel.vue                  │
│  PracticeSettingDialog.vue ── ShufflePracticeSettingDialog.vue          │
│  GroupList.vue ── PracticeWordListDialog.vue                            │
└───────────────────────────────┬─────────────────────────────────────────┘
                                │ gọi
┌───────────────────────────────▼─────────────────────────────────────────┐
│                      TẦNG HOOKS (Business Logic)                        │
│                                                                         │
│  event.ts ─── Bắt phím → emit EventKey.onTyping                       │
│      │                                                                  │
│      ▼                                                                  │
│  dict.ts ──── getCurrentStudyWord() → lấy từ mới + từ ôn tập          │
│      │        useWordOptions() → toggle yêu thích/đã biết/sai         │
│      │                                                                  │
│      ▼                                                                  │
│  fsrs.ts ─── getGradeByWrongTimes() → Rating → nextCard()             │
│  sound.ts ── usePlayWordAudio() + usePlayKeyboardAudio()               │
│  useWordLookup.ts ── Tra từ cho popup nghĩa                           │
│  translate.ts ── Hỗ trợ dịch                                          │
└───────────────────────────────┬─────────────────────────────────────────┘
                                │ đọc/ghi
┌───────────────────────────────▼─────────────────────────────────────────┐
│                      TẦNG STATE (Pinia Stores)                          │
│                                                                         │
│  base.ts ────── bookList, fsrsData, collectWord, wrong, known          │
│  practice.ts ── stage, spend, total, wrong, inputWordNumber            │
│  setting.ts ─── wordPracticeMode, wordPracticeType, repeatCount...     │
│  runtime.ts ─── disableEventListener, modalList                        │
└───────────────────────────────┬─────────────────────────────────────────┘
                                │ persist
┌───────────────────────────────▼─────────────────────────────────────────┐
│                  TẦNG PERSISTENCE & SYNC                                │
│                                                                         │
│  useDataSyncPersistence.ts ─── IndexedDB (idb-keyval) + Supabase      │
│  usePracticePersistence.ts ─── Cache phiên luyện tập                   │
│  useInit.ts ─────────────────── Load data khi khởi tạo                 │
│  supabase.ts ────────────────── Supabase client                        │
│  cache.ts ───────────────────── Quản lý cache                          │
└─────────────────────────────────────────────────────────────────────────┘
```

---

## 14. Tổng hợp nhanh

### Theo mức độ quan trọng

#### ⭐⭐ Cốt lõi (PHẢI đọc/hiểu):
1. `packages/core/src/components/word/TypeWord.vue` — Component gõ từ chính (36KB)
2. `packages/core/src/hooks/event.ts` — Xử lý sự kiện bàn phím (13.7KB)
3. `packages/core/src/hooks/dict.ts` — Logic lấy từ học & đánh dấu (8.7KB)
4. `packages/core/src/stores/base.ts` — Store dữ liệu chính (10KB)
5. `packages/core/src/types/types.ts` — Định nghĩa cấu trúc dữ liệu (5.1KB)
6. `packages/core/src/composables/useDataSyncPersistence.ts` — Lưu trữ & đồng bộ (20KB)
7. `apps/nuxt/app/pages/(words)/practice-words/[id].vue` — Trang luyện từ (41KB)

#### ⭐ Quan trọng:
8. `packages/core/src/hooks/sound.ts` — Âm thanh (7.2KB)
9. `packages/core/src/hooks/fsrs.ts` — Thuật toán FSRS (0.9KB)
10. `packages/core/src/hooks/useWordLookup.ts` — Tra từ (2.4KB)
11. `packages/core/src/stores/setting.ts` — Cài đặt (6.4KB)
12. `packages/core/src/stores/practice.ts` — Phiên luyện tập (2.5KB)
13. `packages/core/src/types/enum.ts` — Enum chế độ luyện (2.9KB)
14. `packages/core/src/components/word/WordLookupPopover.vue` — Popup nghĩa (5.7KB)
15. `packages/core/src/components/word/WordMarkPickList.vue` — Đánh dấu từ (5.6KB)
16. `packages/core/src/components/word/Footer.vue` — Thanh điều khiển (14KB)

### Theo chức năng

| Chức năng | Các file chính |
|-----------|---------------|
| **Gõ chữ (typing)** | `TypeWord.vue`, `event.ts`, `practice-words/[id].vue` |
| **Hiển thị từ & nghĩa** | `WordItem.vue`, `TranslationList.vue`, `types.ts` |
| **Hover/Click hiện nghĩa** | `WordLookupPopover.vue`, `useWordLookup.ts`, `wordLookup.ts`, `ClickableEnglishText.vue`, `ClickableWord.vue` |
| **Lưu từ đã học** | `useDataSyncPersistence.ts`, `base.ts` (store), `cache.ts` |
| **Đánh dấu yêu thích/sai/đã biết** | `WordMarkPickList.vue`, `dict.ts` (`useWordOptions`), `base.ts` (`collectWord`, `wrong`, `known`) |
| **Thuật toán ôn tập FSRS** | `fsrs.ts`, `base.ts` (`fsrsData`), `setting.ts` (FSRS params) |
| **Phát âm từ** | `sound.ts`, `Audio.vue`, `VolumeSettingMiniDialog.vue` |
| **Âm thanh bàn phím** | `sound.ts` (`usePlayKeyboardAudio`), `SoundSetting.vue` |
| **Kiểm tra từ** | `word-test.ts`, `words-test/[id].vue` |
| **Cài đặt chế độ luyện** | `PracticeSettingDialog.vue`, `ShufflePracticeSettingDialog.vue`, `setting.ts`, `enum.ts` |
| **Phím tắt** | `event.ts`, `setting.ts` (`shortcutKeyMap`) |
| **Thống kê kết quả** | `Statistics.vue`, `practice.ts` |
| **Tiến trình học** | `StageProgress.vue`, `GroupList.vue`, `base.ts` (`currentStudyProgress`) |

### Tổng số file: **80 file** liên quan trực tiếp và gián tiếp đến chức năng gõ chữ học từ mới.

---

> 📝 **Ghi chú:** Danh sách này được lọc từ bài phân tích dự án kết hợp với việc duyệt trực tiếp cấu trúc file. Các file được sắp xếp theo mức độ liên quan từ trực tiếp đến gián tiếp.
