/**
 * topicRooms — LỚP TƯƠNG THÍCH (đời trước của roomTopics.ts).
 *
 * Danh sách tĩnh 14 lựa chọn phòng theo chủ đề nay sống ở
 * `roomTopics.ts` (module chuẩn: ROOM_TOPIC_OPTIONS / isRoomTopicKey /
 * roomTopicLabel). File này chỉ re-export dưới các tên cũ
 * (TOPIC_ROOM_OPTIONS / isTopicRoomKey / topicRoomLabel) để các
 * import đời trước không gãy. KHÔNG thêm/sửa danh sách ở đây —
 * sửa ở roomTopics.ts.
 */
export {
  TOPIC_ROOM_OPTIONS,
  TOPIC_ROOM_GROUP_LABELS,
  SINGLE_TOPIC_ROOM_OPTIONS,
  GROUP_TOPIC_ROOM_OPTIONS,
  isTopicRoomKey,
  getTopicRoomOption,
  topicRoomLabel,
} from './roomTopics';
export type { TopicRoomGroup, TopicRoomOption } from './roomTopics';
