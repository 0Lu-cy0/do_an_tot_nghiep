/**
 * Kiểu dùng chung cho bộ sinh bài tập nhẹ (2026-10-26).
 *
 * Generator chỉ cần văn bản câu + vị trí của câu trong bài (để nút
 * nghe lại phát đúng đoạn) — không phụ thuộc kiểu Segment của trang
 * luyện, nên test thuần không phải dựng dữ liệu audio/thời gian.
 */
export interface ExerciseSentence {
  text: string;
}
