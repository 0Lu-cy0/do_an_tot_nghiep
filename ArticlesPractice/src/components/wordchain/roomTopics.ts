/**
 * roomTopics — danh sách tĩnh 14 lựa chọn PHÒNG THEO CHỦ ĐỀ của game
 * Nối Từ phía FE (đợt Phòng theo chủ đề, mục 2 + mục 6 của thiết kế
 * WORDCHAIN-TOPIC-ROOMS-DESIGN.md).
 *
 * Hợp đồng key dùng chung BE/FE — phải khớp TUYỆT ĐỐI với bảng mục 2
 * của thiết kế và với TOPIC_ROOM_OPTIONS phía server
 * (server/src/game/topicPool.ts):
 *  - 10 chủ đề ĐƠN: key `topic:<key>` — đúng một thẻ dữ liệu
 *    `topic:<key>` trong word_tags.
 *  - 4 phòng GỘP: key `topic-group:<key>` — KHÔNG phải thẻ dữ liệu;
 *    là hợp tập (union) các thẻ thành viên, chỉ sống ở tầng game và
 *    do server tính. Nhãn của phòng gộp mang hậu tố "(gộp)" ngay
 *    trong nhãn (đúng cột "Nhãn FE" của bảng thiết kế).
 *
 * Các chủ đề đơn còn lại (family, education, home, clothing, money,
 * nature, weather, society) và topic:science / topic:technology CÓ
 * thẻ dữ liệu + vào catalog Học từ nhưng KHÔNG mở phòng đơn — chỉ
 * tới được qua phòng gộp — nên cố ý KHÔNG có trong danh sách này.
 *
 * Đây là module CHUẨN phía FE cho đợt này. Module cũ `topicRooms.ts`
 * chỉ còn là lớp tương thích (re-export) để các import đời trước
 * không gãy — không thêm/sửa danh sách ở đó nữa.
 */

export type RoomTopicGroup = 'single' | 'group';

export interface RoomTopicOption {
  /** Key hợp đồng BE/FE: `topic:<key>` hoặc `topic-group:<key>`. */
  key: string;
  /** Nhãn hiển thị tiếng Việt (phòng gộp kèm hậu tố "(gộp)"). */
  label: string;
  /** Nhóm hiển thị ở form tạo phòng: chủ đề đơn hay phòng gộp. */
  group: RoomTopicGroup;
}

/** Nhãn hai nhóm hiển thị ở form tạo phòng. */
export const ROOM_TOPIC_GROUP_LABELS: Record<RoomTopicGroup, string> = {
  single: 'Chủ đề đơn',
  group: 'Phòng gộp',
};

/** 14 lựa chọn phòng theo chủ đề: 10 đơn (theo thứ tự bảng thiết kế) + 4 gộp. */
export const ROOM_TOPIC_OPTIONS: RoomTopicOption[] = [
  { key: 'topic:entertainment', label: 'Giải trí', group: 'single' },
  { key: 'topic:sports', label: 'Thể thao', group: 'single' },
  { key: 'topic:travel', label: 'Du lịch', group: 'single' },
  { key: 'topic:emotions', label: 'Cảm xúc', group: 'single' },
  { key: 'topic:work', label: 'Công việc', group: 'single' },
  { key: 'topic:health', label: 'Sức khoẻ', group: 'single' },
  { key: 'topic:language', label: 'Ngôn ngữ', group: 'single' },
  { key: 'topic:animals', label: 'Động vật', group: 'single' },
  { key: 'topic:food', label: 'Ẩm thực', group: 'single' },
  { key: 'topic:plants', label: 'Thực vật', group: 'single' },
  { key: 'topic-group:natural-world', label: 'Thế giới tự nhiên (gộp)', group: 'group' },
  { key: 'topic-group:daily-life', label: 'Đời sống hằng ngày (gộp)', group: 'group' },
  { key: 'topic-group:work-money', label: 'Công việc & Tiền bạc (gộp)', group: 'group' },
  { key: 'topic-group:society-culture', label: 'Xã hội & Văn hoá (gộp)', group: 'group' },
];

/** 10 lựa chọn chủ đề đơn (nhóm hiển thị "Chủ đề đơn"). */
export const SINGLE_ROOM_TOPIC_OPTIONS: RoomTopicOption[] = ROOM_TOPIC_OPTIONS.filter(
  (o) => o.group === 'single',
);

/** 4 lựa chọn phòng gộp (nhóm hiển thị "Phòng gộp"). */
export const GROUP_ROOM_TOPIC_OPTIONS: RoomTopicOption[] = ROOM_TOPIC_OPTIONS.filter(
  (o) => o.group === 'group',
);

const ROOM_TOPIC_KEY_SET: ReadonlySet<string> = new Set(ROOM_TOPIC_OPTIONS.map((o) => o.key));

/**
 * Key có thuộc 14 lựa chọn phòng tĩnh hay không — dùng để validate
 * mọi giá trị từ payload server / localStorage trước khi tin.
 */
export function isRoomTopicKey(value: unknown): value is string {
  return typeof value === 'string' && ROOM_TOPIC_KEY_SET.has(value);
}

/** Tra lựa chọn theo key; key lạ / thiếu → null. */
export function getRoomTopicOption(key: string | null | undefined): RoomTopicOption | null {
  if (!key) return null;
  return ROOM_TOPIC_OPTIONS.find((o) => o.key === key) ?? null;
}

/** Tra NHÃN theo key; key lạ / thiếu → null (nơi gọi ẩn nhãn). */
export function roomTopicLabel(key: string | null | undefined): string | null {
  return getRoomTopicOption(key)?.label ?? null;
}

// ─── Tên tương thích với module topicRooms.ts đời trước ─────
// Giữ các bí danh này để topicRooms.ts re-export nguyên vẹn và mọi
// nơi đang dùng tên cũ không phải đổi hai lần. Nguồn sự thật DUY
// NHẤT vẫn là các hằng/hàm ở trên.
export type TopicRoomGroup = RoomTopicGroup;
export type TopicRoomOption = RoomTopicOption;
export const TOPIC_ROOM_OPTIONS = ROOM_TOPIC_OPTIONS;
export const TOPIC_ROOM_GROUP_LABELS = ROOM_TOPIC_GROUP_LABELS;
export const SINGLE_TOPIC_ROOM_OPTIONS = SINGLE_ROOM_TOPIC_OPTIONS;
export const GROUP_TOPIC_ROOM_OPTIONS = GROUP_ROOM_TOPIC_OPTIONS;
export const isTopicRoomKey = isRoomTopicKey;
export const getTopicRoomOption = getRoomTopicOption;
export const topicRoomLabel = roomTopicLabel;
