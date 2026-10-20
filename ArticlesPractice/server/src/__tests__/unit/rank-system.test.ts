import { describe, it, expect } from 'vitest';
import { getRankInfo, getRpDelta, calculateNewRp } from '../../routes/wordchain/rank-system';

describe('Rank System', () => {
  describe('getRankInfo', () => {
    it('should return Bronze IV for 0 RP', () => {
      const info = getRankInfo(0);
      expect(info.tier).toBe('Đồng');
      expect(info.level).toBe(4);
      expect(info.name).toBe('Đồng IV');
      expect(info.progress).toBe(0);
    });

    it('should return Bronze III for 150 RP', () => {
      const info = getRankInfo(150);
      expect(info.tier).toBe('Đồng');
      expect(info.level).toBe(3);
      expect(info.name).toBe('Đồng III');
      expect(info.progress).toBe(0.5);
    });

    it('should return Silver IV for 400 RP', () => {
      const info = getRankInfo(400);
      expect(info.tier).toBe('Bạc');
      expect(info.level).toBe(4);
      expect(info.name).toBe('Bạc IV');
      expect(info.progress).toBe(0);
    });

    it('should return Challenger for 2500 RP', () => {
      const info = getRankInfo(2500);
      expect(info.tier).toBe('Thách Đấu');
      expect(info.level).toBe(0);
      expect(info.name).toBe('Thách Đấu');
      expect(info.progress).toBe(1.0);
    });
  });

  describe('getRpDelta', () => {
    it('should return +30 for 1st place', () => {
      expect(getRpDelta(1)).toBe(30);
    });

    it('should return -15 for 5th place', () => {
      expect(getRpDelta(5)).toBe(-15);
    });

    it('should return 0 for unknown placement', () => {
      expect(getRpDelta(10)).toBe(0);
    });
  });

  describe('calculateNewRp', () => {
    it('should not go below 0 RP', () => {
      const result = calculateNewRp(10, 5); // 10 - 15 = -5 -> 0
      // WC-19: rpDelta là thay đổi THỰC TẾ sau khi chạm sàn 0 (10 -> 0 = -10),
      // không phải giá trị danh nghĩa -15 của bảng điểm.
      expect(result.rpDelta).toBe(-10);
      expect(result.rpAfter).toBe(0);
    });

    it('should add points correctly for win', () => {
      const result = calculateNewRp(100, 1); // 100 + 30 = 130
      expect(result.rpDelta).toBe(30);
      expect(result.rpAfter).toBe(130);
    });
  });
});
