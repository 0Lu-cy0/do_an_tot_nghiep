/**
 * rejectionReasons — nguồn chữ DUY NHẤT phía FE cho lý do từ bị từ chối
 * trong game Nối Từ (đợt áp khuyến nghị nghiên cứu, Mục 1).
 *
 * Chữ ở đây phải KHỚP LUẬT THẬT phía server (server/src/game/game.ts):
 *  - Bộ đếm chặn ở ván CÓ CẤP: các mã NOT_IN_SYSTEM / OUT_OF_LEVEL /
 *    NOT_LEMMA đi qua `registerBlockedAttempt` — 3 lần bị chặn đầu trong
 *    một lượt KHÔNG trừ mạng, lần bị chặn thứ 4 trong cùng lượt mới trừ
 *    1 mạng (MAX_BLOCKED_ATTEMPTS_PER_TURN = 3 phía server).
 *  - NOT_LEMMA ở ván THƯỜNG trừ mạng ngay như NOT_IN_DICTIONARY.
 *  - Tên riêng / viết tắt không có kiểm tra riêng: tính hợp lệ là thuộc
 *    kho từ của phòng (xem panel Cách chơi ở LobbyScreen).
 *
 * Module này KHÔNG thay message nguyên văn của server — GameScreen vẫn
 * hiện message server làm dòng chính, module chỉ cung cấp dòng giải
 * thích 💡 phụ bên dưới và bảng luật ở sảnh.
 */

export interface RejectionReasonInfo {
  title: string;
  explanation: string;
  example: string;
}

export const REJECTION_REASONS: Record<string, RejectionReasonInfo> = {
  INVALID_LENGTH: {
    title: 'Từ quá ngắn hoặc quá dài',
    explanation: 'Từ phải có từ 2 đến 24 ký tự chữ cái tiếng Anh mới được tính.',
    example: 'Ví dụ: “a” (1 ký tự) bị từ chối, còn “apple” đạt yêu cầu về độ dài.',
  },
  NOT_IN_DICTIONARY: {
    title: 'Không có trong từ điển',
    explanation: 'Ở ván không giới hạn cấp, từ phải có trong kho từ điển đầy đủ của game mới được nối.',
    example: 'Ví dụ: nộp một chuỗi không phải từ tiếng Anh thật như “blorple” sẽ bị từ chối.',
  },
  NOT_IN_SYSTEM: {
    title: 'Chưa có trong bộ từ vựng theo cấp',
    explanation:
      'Phòng có cấp chỉ tính từ nằm trong bộ từ vựng theo cấp của hệ thống; từ bị chặn không trừ mạng ở 3 lần bị chặn đầu trong lượt, lần bị chặn thứ 4 trong cùng lượt mới trừ 1 mạng.',
    example: 'Ví dụ: một từ chưa được gán cấp trong hệ thống sẽ bị chặn ở phòng có cấp, dù từ đó có trong từ điển thường.',
  },
  OUT_OF_LEVEL: {
    title: 'Từ thuộc cấp cao hơn cấp phòng',
    explanation:
      'Từ thuộc cấp cao hơn cấp phòng nên bị chặn; bị chặn không trừ mạng ở 3 lần bị chặn đầu trong lượt, lần bị chặn thứ 4 trong cùng lượt mới trừ 1 mạng.',
    example: 'Ví dụ: nộp “university” (cấp cao) vào phòng cấp A1 sẽ bị chặn vì vượt cấp phòng.',
  },
  NOT_LEMMA: {
    title: 'Chỉ dùng dạng gốc',
    explanation:
      'Chỉ nộp dạng gốc của từ — số nhiều, các thì và dạng -ing là dạng biến thể nên bị chặn, và thông báo sẽ gợi ý dạng gốc cần nộp lại. Ở ván có cấp, bị chặn không trừ mạng ở 3 lần bị chặn đầu trong lượt (lần thứ 4 mới trừ mạng); ở ván thường, mã này trừ mạng như từ không có trong từ điển.',
    example: 'Ví dụ: “cats” là số nhiều của “cat” nên bị chặn — hãy nộp dạng gốc “cat”.',
  },
  NOT_IN_TOPIC: {
    title: 'Từ không thuộc chủ đề phòng',
    explanation:
      'Phòng theo chủ đề chỉ tính từ thuộc chủ đề của phòng — chỉ những từ thuộc chủ đề đã chọn mới được tính, từ ngoài chủ đề sẽ bị chặn dù có trong từ điển hay thuộc cấp của phòng.',
    example: 'Ví dụ: ở phòng chủ đề “Động vật”, nộp “banana” (trái cây) sẽ bị chặn vì không thuộc chủ đề Động vật.',
  },
  WRONG_START_LETTER: {
    title: 'Sai chữ cái bắt đầu',
    explanation: 'Từ phải bắt đầu bằng chữ cái cuối của từ vừa được nối trước đó; nộp sai chữ bắt đầu sẽ mất 1 mạng và được thử lại cùng chữ cái với đồng hồ mới.',
    example: 'Ví dụ: từ trước kết thúc bằng “e” thì từ tiếp theo phải bắt đầu bằng “e”, như “elephant”.',
  },
  ALREADY_USED: {
    title: 'Từ đã được dùng',
    explanation: 'Mỗi từ chỉ được dùng một lần trong ván; nộp lại từ đã có trong chuỗi sẽ mất 1 mạng.',
    example: 'Ví dụ: “apple” đã xuất hiện trong chuỗi thì không nộp lại “apple” được nữa.',
  },
  LIFELINE_UNAVAILABLE: {
    title: 'Phao không dùng được ở ván này',
    explanation: 'Phao đổi chữ chỉ có ở ván có cấp.',
    example: 'Ví dụ: ở ván thường không giới hạn cấp, phao đổi chữ không hoạt động.',
  },
  LIFELINE_EXHAUSTED: {
    title: 'Đã hết phao',
    explanation: 'Bạn đã dùng hết số phao của ván này nên không dùng thêm được nữa.',
    example: 'Ví dụ: ở Đấu hạng, mỗi ván chỉ được dùng 1 lần phao đổi chữ.',
  },
};

/** 7 mã luật từ hiện trong bảng "Vì sao từ bị từ chối?" ở panel Cách chơi. */
export const WORD_REJECTION_CODES = [
  'INVALID_LENGTH',
  'NOT_IN_DICTIONARY',
  'NOT_IN_SYSTEM',
  'OUT_OF_LEVEL',
  'NOT_LEMMA',
  'WRONG_START_LETTER',
  'ALREADY_USED',
] as const;

export function getRejectionReason(code: string | null | undefined): RejectionReasonInfo | null {
  if (!code) return null;
  return REJECTION_REASONS[code] ?? null;
}
