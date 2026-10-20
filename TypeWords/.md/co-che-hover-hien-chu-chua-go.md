# 🔍 Cơ chế Hover hiển thị chữ chưa gõ (Chế độ Dictation)

Trong chế độ **Chép chính tả (Dictation)** của trang luyện bài viết (`/practice-articles/:id`), khi người dùng rê chuột (hover) vào từ chưa gõ, chữ sẽ tạm thời hiện lên và biến mất khi di chuột ra ngoài. Chức năng này được hiện thực bằng cách kết hợp giữa quản lý **Trạng thái Vue (Vue State)** và các quy tắc **CSS/SCSS** trong hai component:

* **Component con:** [TypingWord.vue](file:///d:/DoAnTotNghiep/Ý%20tưởng%202/Du_an_mau/TypeWords/packages/core/src/components/article/TypingWord.vue)
* **Component cha:** [TypingArticle.vue](file:///d:/DoAnTotNghiep/Ý%20tưởng%202/Du_an_mau/TypeWords/packages/core/src/components/article/TypingArticle.vue)

---

## 1. Cơ chế ẩn chữ ban đầu trong `TypingWord.vue`

Trong [TypingWord.vue](file:///d:/DoAnTotNghiep/Ý%20tưởng%202/Du_an_mau/TypeWords/packages/core/src/components/article/TypingWord.vue), khi chế độ默写 (`dictation`) được bật, các ký tự của từ chưa được gõ (loại phần tử `'word-end'`) sẽ được gán class ẩn `.hide`:

### Đoạn logic xác định class ẩn:
```typescript
const isHide = $computed(() => {
  if (settingStore.dictation && props.word.type === PracticeArticleWordType.Word) return 'hide'
  return ''
})
```

### Cách render trong template:
```tsx
if (item.type === 'word-end') {
  return <span className={'word-end ' + isHide}>{item.val}</span>
}
```

### Style ẩn mặc định (CSS):
```css
.hide {
  opacity: 0;
}
```
*Lưu ý: Dự án sử dụng `opacity: 0` (độ mờ bằng 0) chứ không dùng `display: none` để ký tự ẩn đi nhưng vẫn giữ nguyên diện tích chiếm dụng trên màn hình, giúp bố cục không bị xáo trộn khi gõ.*

---

## 2. Lắng nghe sự kiện chuột trong `TypingArticle.vue`

Tại component cha [TypingArticle.vue](file:///d:/DoAnTotNghiep/Ý%20tưởng%202/Du_an_mau/TypeWords/packages/core/src/components/article/TypingArticle.vue), mỗi từ hiển thị được bao bọc bởi thẻ `<span class="word-wrap">`. Thẻ này lắng nghe các sự kiện chuột `@mouseenter` và `@mouseleave` để thiết lập vị trí đang hover thông qua biến trạng thái `hoverIndex`:

### Template lắng nghe sự kiện:
```html
<span
  class="word-wrap"
  @mouseenter="settingStore.allowWordTip && showSentence(indexI, indexJ, indexW)"
  @mouseleave="hideSentence"
  :class="[
    hoverIndex.sectionIndex === indexI &&
      hoverIndex.sentenceIndex === indexJ &&
      hoverIndex.wordIndex === indexW &&
      'hover-show',
    word.type === PracticeArticleWordType.Number && 'font-family text-xl',
  ]"
  @click.stop="onArticleWordClick($event, word.word)"
>
  <TypingWord :word="word" :is-typing="true" v-if="isCurrent(indexI, indexJ, indexW) && !isSpace" />
  <TypingWord :word="word" :is-typing="false" v-else />
  <span class="border-bottom" v-if="settingStore.dictation"></span>
</span>
```

### Hàm xử lý sự kiện:
```typescript
// Khi chuột di vào từ: Gán hoverIndex bằng tọa độ của từ đang hover
function showSentence(i1: number = sectionIndex, i2: number = sentenceIndex, i3: number = wordIndex) {
  hoverIndex = { sectionIndex: i1, sentenceIndex: i2, wordIndex: i3 }
}

// Khi chuột di ra ngoài: Reset hoverIndex về giá trị mặc định -1
function hideSentence() {
  hoverIndex = { sectionIndex: -1, sentenceIndex: -1, wordIndex: -1 }
}
```

---

## 3. Hiển thị chữ tạm thời bằng CSS / SCSS

Khi `hoverIndex` khớp với tọa độ của từ, class `.hover-show` được thêm vào thẻ `.word-wrap`. 

Trong phần style của [TypingArticle.vue](file:///d:/DoAnTotNghiep/Ý%20tưởng%202/Du_an_mau/TypeWords/packages/core/src/components/article/TypingArticle.vue), các thuộc tính SCSS quy định việc hiển thị chữ như sau:

```scss
    .wrote,
    .hover-show {
      // 1. Cho phép hiển thị lại các phần tử con có class .hide bằng cách đổi opacity về 1
      :deep(.hide) {
        opacity: 1 !important;
      }

      // 2. Ẩn đường gạch chân (border-bottom) bên dưới từ
      .border-bottom {
        display: none !important;
      }
    }

    .hover-show {
      // 3. Tô màu nền highlight xanh dịu cho từ đang hover và bo tròn nhẹ góc nền
      border-radius: 0.2rem;
      @apply bg-green/70!;

      :deep(.hide) {
        opacity: 1 !important;
      }
    }
```

---

## 🔁 Tóm tắt luồng hoạt động:
1. **Ở trạng thái ẩn:** Khi bật chế độ默写 (`dictation = true`), các chữ chưa gõ có class `.hide` và bị ẩn đi bằng `opacity: 0`. Phía dưới từ hiển thị đường gạch chân `.border-bottom` để người dùng biết vị trí từ cần gõ.
2. **Khi trỏ chuột vào (Hover):**
   * Sự kiện `@mouseenter` kích hoạt hàm `showSentence(...)` để gán giá trị cho trạng thái `hoverIndex`.
   * Thẻ `.word-wrap` nhận thêm class `.hover-show`.
   * CSS áp dụng: Tìm class con `.hide` và đổi `opacity: 1 !important` (hiện chữ lên), đồng thời ẩn `.border-bottom` đi và thêm nền highlight màu xanh lá mờ (`bg-green/70!`).
3. **Khi bỏ chuột ra (Leave):**
   * Sự kiện `@mouseleave` kích hoạt hàm `hideSentence()`, đưa trạng thái `hoverIndex` về mặc định.
   * Class `.hover-show` bị xóa khỏi thẻ.
   * Các thuộc tính CSS trở lại bình thường: chữ biến mất (`opacity: 0`), đường gạch chân xuất hiện trở lại.
