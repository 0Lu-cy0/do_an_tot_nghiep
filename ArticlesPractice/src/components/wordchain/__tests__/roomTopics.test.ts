// @vitest-environment jsdom
/**
 * Test MỚI (lượt 2) cho module chuẩn roomTopics.ts — đặc tả đợt
 * Phòng Nối Từ theo chủ đề (thiết kế WORDCHAIN-TOPIC-ROOMS-DESIGN.md
 * mục 2 + mục 6):
 *  - đủ 14 lựa chọn (10 đơn + 4 gộp), key/nhãn khớp bảng thiết kế;
 *  - hai nhóm hiển thị "Chủ đề đơn" / "Phòng gộp";
 *  - isRoomTopicKey validate; roomTopicLabel tra nhãn, key lạ/thiếu → null;
 *  - lớp tương thích topicRooms.ts trả CÙNG dữ liệu (một nguồn sự thật);
 *  - rejectionReasons có NOT_IN_TOPIC.
 */
import { describe, it, expect } from 'vitest';
import {
  ROOM_TOPIC_OPTIONS,
  ROOM_TOPIC_GROUP_LABELS,
  SINGLE_ROOM_TOPIC_OPTIONS,
  GROUP_ROOM_TOPIC_OPTIONS,
  isRoomTopicKey,
  getRoomTopicOption,
  roomTopicLabel,
} from '../roomTopics';
import {
  TOPIC_ROOM_OPTIONS,
  isTopicRoomKey,
  topicRoomLabel,
} from '../topicRooms';
import { REJECTION_REASONS, getRejectionReason } from '../rejectionReasons';

describe('roomTopics — danh sách tĩnh 14 lựa chọn phòng', () => {
  it('đủ 14 lựa chọn: 10 đơn + 4 gộp, key/nhãn khớp bảng mục 2 của thiết kế', () => {
    expect(ROOM_TOPIC_OPTIONS).toHaveLength(14);
    expect(SINGLE_ROOM_TOPIC_OPTIONS).toHaveLength(10);
    expect(GROUP_ROOM_TOPIC_OPTIONS).toHaveLength(4);
    expect(ROOM_TOPIC_OPTIONS.map((o) => [o.key, o.label, o.group])).toEqual([
      ['topic:entertainment', 'Giải trí', 'single'],
      ['topic:sports', 'Thể thao', 'single'],
      ['topic:travel', 'Du lịch', 'single'],
      ['topic:emotions', 'Cảm xúc', 'single'],
      ['topic:work', 'Công việc', 'single'],
      ['topic:health', 'Sức khoẻ', 'single'],
      ['topic:language', 'Ngôn ngữ', 'single'],
      ['topic:animals', 'Động vật', 'single'],
      ['topic:food', 'Ẩm thực', 'single'],
      ['topic:plants', 'Thực vật', 'single'],
      ['topic-group:natural-world', 'Thế giới tự nhiên (gộp)', 'group'],
      ['topic-group:daily-life', 'Đời sống hằng ngày (gộp)', 'group'],
      ['topic-group:work-money', 'Công việc & Tiền bạc (gộp)', 'group'],
      ['topic-group:society-culture', 'Xã hội & Văn hoá (gộp)', 'group'],
    ]);
  });

  it('hai nhóm hiển thị là "Chủ đề đơn" / "Phòng gộp"', () => {
    expect(ROOM_TOPIC_GROUP_LABELS).toEqual({ single: 'Chủ đề đơn', group: 'Phòng gộp' });
  });

  it('isRoomTopicKey chỉ nhận đúng 14 key tĩnh', () => {
    expect(isRoomTopicKey('topic:animals')).toBe(true);
    expect(isRoomTopicKey('topic-group:natural-world')).toBe(true);
    // Có thẻ dữ liệu nhưng KHÔNG mở phòng (thiết kế mục 2).
    expect(isRoomTopicKey('topic:science')).toBe(false);
    expect(isRoomTopicKey('topic:technology')).toBe(false);
    expect(isRoomTopicKey('topic:family')).toBe(false);
    expect(isRoomTopicKey('topic:animals ')).toBe(false);
    expect(isRoomTopicKey('')).toBe(false);
    expect(isRoomTopicKey(null)).toBe(false);
    expect(isRoomTopicKey(undefined)).toBe(false);
    expect(isRoomTopicKey(42)).toBe(false);
  });

  it('roomTopicLabel tra nhãn theo key; key lạ/thiếu → null', () => {
    expect(roomTopicLabel('topic:food')).toBe('Ẩm thực');
    expect(roomTopicLabel('topic:animals')).toBe('Động vật');
    expect(roomTopicLabel('topic-group:work-money')).toBe('Công việc & Tiền bạc (gộp)');
    expect(roomTopicLabel('topic:science')).toBeNull();
    expect(roomTopicLabel('khong-co-key-nay')).toBeNull();
    expect(roomTopicLabel(null)).toBeNull();
    expect(roomTopicLabel(undefined)).toBeNull();
    expect(getRoomTopicOption('topic:travel')?.label).toBe('Du lịch');
    expect(getRoomTopicOption(null)).toBeNull();
  });

  it('lớp tương thích topicRooms.ts dùng chung cùng một dữ liệu', () => {
    expect(TOPIC_ROOM_OPTIONS).toBe(ROOM_TOPIC_OPTIONS);
    expect(isTopicRoomKey('topic:plants')).toBe(true);
    expect(topicRoomLabel('topic:plants')).toBe('Thực vật');
  });
});

describe('rejectionReasons — NOT_IN_TOPIC', () => {
  it('có đủ title/explanation/example theo đặc tả', () => {
    const info = REJECTION_REASONS.NOT_IN_TOPIC;
    expect(info).toBeDefined();
    expect(info.title).toBe('Từ không thuộc chủ đề phòng');
    expect(info.explanation).toContain('chỉ tính');
    expect(info.explanation).toContain('chủ đề đã chọn');
    expect(info.example).toContain('Ví dụ:');
    expect(getRejectionReason('NOT_IN_TOPIC')).toEqual(info);
  });
});
