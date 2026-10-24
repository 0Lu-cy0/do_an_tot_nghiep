import { describe, it, expect } from 'vitest';
import { getRankInfo, getRpDelta, calculateNewRp, calculateRankRp, getRareConnectionBonus, withRpPreview, RARE_CONNECTION_RP_BONUS, RARE_CONNECTION_RP_BONUS_CAP } from '../../routes/wordchain/rank-system';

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

    it('rpDeltaNominal là delta danh nghĩa trước kẹp sàn', () => {
      // Sàn chặn: nominal -15 nhưng delta thực chỉ -10 (10 -> 0).
      expect(calculateNewRp(10, 5).rpDeltaNominal).toBe(-15);
      // Không chạm sàn: nominal === delta thực.
      expect(calculateNewRp(100, 5).rpDeltaNominal).toBe(-15);
      expect(calculateNewRp(100, 1).rpDeltaNominal).toBe(30);
    });
  });

  // Bảng điểm hai nhánh theo thành phần trận (quyết định user
  // 2026-10-24): ván solo_rank đúng 1 người thật (còn lại bot) dùng
  // bảng NHẸ TAY (hạng 4 = 0, hạng 5 = -5); ≥2 người thật giữ bảng
  // chuẩn (+30/+15/+5/-5/-15). calculateNewRp là nguồn sự thật duy
  // nhất — withRpPreview và saveMatchResult đều đi qua nó.
  describe('bảng điểm theo số người thật', () => {
    it('getRpDelta: 1 người thật → hạng 4 = 0, hạng 5 = -5; ba hạng đầu giữ nguyên', () => {
      expect(getRpDelta(1, 1)).toBe(30);
      expect(getRpDelta(2, 1)).toBe(15);
      expect(getRpDelta(3, 1)).toBe(5);
      expect(getRpDelta(4, 1)).toBe(0);
      expect(getRpDelta(5, 1)).toBe(-5);
    });

    it('getRpDelta: ≥2 người thật (hoặc không truyền) → bảng chuẩn', () => {
      expect(getRpDelta(4, 2)).toBe(-5);
      expect(getRpDelta(5, 2)).toBe(-15);
      expect(getRpDelta(4, 5)).toBe(-5);
      expect(getRpDelta(5)).toBe(-15);
    });

    it('calculateNewRp ván toàn bot: hạng 4 delta THỰC 0 và nominal cũng 0 (0 theo bảng, không phải do sàn)', () => {
      const result = calculateNewRp(50, 4, 1);
      expect(result.rpDeltaNominal).toBe(0);
      expect(result.rpDelta).toBe(0);
      expect(result.rpAfter).toBe(50);
    });

    it('calculateNewRp ván toàn bot: hạng 5 trừ đúng -5 khi còn RP', () => {
      const result = calculateNewRp(50, 5, 1);
      expect(result.rpDeltaNominal).toBe(-5);
      expect(result.rpDelta).toBe(-5);
      expect(result.rpAfter).toBe(45);
    });

    it('calculateNewRp ván toàn bot: hạng 5 ở 0 RP → nominal -5 nhưng delta thực 0 do sàn', () => {
      const result = calculateNewRp(0, 5, 1);
      expect(result.rpDeltaNominal).toBe(-5);
      expect(result.rpDelta).toBe(0);
      expect(result.rpAfter).toBe(0);
    });

    it('calculateNewRp ≥2 người thật: hạng 4/5 vẫn trừ theo bảng chuẩn', () => {
      expect(calculateNewRp(100, 4, 2)).toEqual({ rpDelta: -5, rpAfter: 95, rpDeltaNominal: -5 });
      expect(calculateNewRp(100, 5, 2)).toEqual({ rpDelta: -15, rpAfter: 85, rpDeltaNominal: -15 });
    });
  });

  describe('withRpPreview — chọn bảng theo thành phần results', () => {
    const bot = (placement: number) => ({ userId: `bot-${placement}`, isBot: true, placement });

    it('ván 1 người thật: preview hạng 4 nominal 0, hạng 5 nominal -5 (khớp saveMatchResult)', () => {
      const results = [
        { userId: 'u1', isBot: false, placement: 4 },
        bot(1), bot(2), bot(3), bot(5),
      ];
      const [mine] = withRpPreview(results, 'solo_rank', new Map([['u1', 50]]));
      expect(mine.rpDeltaNominal).toBe(0);
      expect(mine.rpDelta).toBe(0);
      expect(mine.rpAfter).toBe(50);

      const results5 = [
        { userId: 'u1', isBot: false, placement: 5 },
        bot(1), bot(2), bot(3), bot(4),
      ];
      const [last] = withRpPreview(results5, 'solo_rank', new Map([['u1', 50]]));
      expect(last.rpDeltaNominal).toBe(-5);
      expect(last.rpDelta).toBe(-5);
      expect(last.rpAfter).toBe(45);
    });

    it('ván ≥2 người thật: preview dùng bảng chuẩn', () => {
      const results = [
        { userId: 'u1', isBot: false, placement: 5 },
        { userId: 'u2', isBot: false, placement: 1 },
        bot(2), bot(3), bot(4),
      ];
      const preview = withRpPreview(results, 'solo_rank', new Map([['u1', 100], ['u2', 0]]));
      expect(preview[0].rpDeltaNominal).toBe(-15);
      expect(preview[0].rpDelta).toBe(-15);
      expect(preview[1].rpDelta).toBe(30);
    });

    it('chế độ không tính RP: mọi trường RP đều null (kể cả nominal)', () => {
      const results = [{ userId: 'u1', isBot: false, placement: 1 }, bot(2)];
      const [mine] = withRpPreview(results, 'custom_room', new Map([['u1', 100]]));
      expect(mine.rpBefore).toBeNull();
      expect(mine.rpDelta).toBeNull();
      expect(mine.rpAfter).toBeNull();
      expect(mine.rpDeltaNominal).toBeNull();
      expect(mine.rareConnections).toBeNull();
      expect(mine.rareConnectionRpBonus).toBeNull();
    });
  });

  // Pha 3 — RP THƯỞNG NỐI CHỮ HIẾM ở ranked (user chốt 2026-10-24):
  // +2 RP/lần TỰ nối chữ hiếm, trần +6 RP/ván/người, cộng SAU bảng
  // hạng, CHỈ ván solo_rank có ≥2 người thật. calculateRankRp là
  // nguồn sự thật duy nhất — withRpPreview và saveMatchResult cùng
  // đi qua nó (ca preview-khớp-ghi-thật ở wordchain-matches-save).
  describe('thưởng nối chữ hiếm (Pha 3)', () => {
    const bot = (placement: number) => ({ userId: `bot-${placement}`, isBot: true, placement });

    it('hằng số đúng quyết định đã chốt: +2 RP/lần, trần +6', () => {
      expect(RARE_CONNECTION_RP_BONUS).toBe(2);
      expect(RARE_CONNECTION_RP_BONUS_CAP).toBe(6);
    });

    it('getRareConnectionBonus: 1 lần → +2, 3 lần → +6, 4 lần → vẫn +6 (trần)', () => {
      expect(getRareConnectionBonus(1, 2)).toBe(2);
      expect(getRareConnectionBonus(2, 3)).toBe(4);
      expect(getRareConnectionBonus(3, 2)).toBe(6);
      expect(getRareConnectionBonus(4, 2)).toBe(6);
      expect(getRareConnectionBonus(10, 5)).toBe(6);
      expect(getRareConnectionBonus(0, 2)).toBe(0);
    });

    it('getRareConnectionBonus: ván 1 người thật / không rõ số người thật → 0 (chống farm với bot)', () => {
      expect(getRareConnectionBonus(3, 1)).toBe(0);
      expect(getRareConnectionBonus(3, 0)).toBe(0);
      expect(getRareConnectionBonus(3)).toBe(0);
    });

    it('calculateRankRp ván ≥2 người thật: thưởng cộng SAU bảng, nominal giữ nguyên delta hạng', () => {
      // Hạng 3 (nominal +5), RP 100: 1 lần hiếm → +2; 3 lần → +6; 4 lần → +6 (trần).
      expect(calculateRankRp(100, 3, 2, 1)).toEqual({ rpDelta: 7, rpAfter: 107, rpDeltaNominal: 5, rareConnectionBonus: 2 });
      expect(calculateRankRp(100, 3, 2, 3)).toEqual({ rpDelta: 11, rpAfter: 111, rpDeltaNominal: 5, rareConnectionBonus: 6 });
      expect(calculateRankRp(100, 3, 2, 4)).toEqual({ rpDelta: 11, rpAfter: 111, rpDeltaNominal: 5, rareConnectionBonus: 6 });
      // Không nối hiếm lần nào → y hệt calculateNewRp.
      expect(calculateRankRp(100, 3, 2, 0)).toEqual({ rpDelta: 5, rpAfter: 105, rpDeltaNominal: 5, rareConnectionBonus: 0 });
    });

    it('calculateRankRp ván 1 người thật: có nối hiếm vẫn thưởng 0, bảng nhẹ tay nguyên trạng', () => {
      expect(calculateRankRp(50, 5, 1, 4)).toEqual({ rpDelta: -5, rpAfter: 45, rpDeltaNominal: -5, rareConnectionBonus: 0 });
      expect(calculateRankRp(50, 4, 1, 3)).toEqual({ rpDelta: 0, rpAfter: 50, rpDeltaNominal: 0, rareConnectionBonus: 0 });
    });

    it('calculateRankRp gặp SÀN 0 / delta âm: thưởng cộng vào rpAfter đã kẹp sàn, bất biến before+delta=after giữ nguyên', () => {
      // RP 3, hạng 5 bảng chuẩn (nominal -15) bị sàn kẹp về 0; 3 lần
      // nối hiếm +6 → rpAfter 6, delta THỰC +3 (không phải -15+6=-9).
      const r = calculateRankRp(3, 5, 2, 3);
      expect(r).toEqual({ rpDelta: 3, rpAfter: 6, rpDeltaNominal: -15, rareConnectionBonus: 6 });
      expect(3 + r.rpDelta).toBe(r.rpAfter);
      // RP 0, hạng 5, 1 lần hiếm: sàn giữ phần trừ, thưởng vẫn cộng đủ.
      expect(calculateRankRp(0, 5, 2, 1)).toEqual({ rpDelta: 2, rpAfter: 2, rpDeltaNominal: -15, rareConnectionBonus: 2 });
    });

    it('withRpPreview: ván ≥2 người thật mang rareConnections + thưởng theo từng người; BOT luôn null dù đầu vào có số lần', () => {
      const results = [
        { userId: 'u1', isBot: false, placement: 2, rareConnections: 3 },
        { userId: 'u2', isBot: false, placement: 1, rareConnections: 1 },
        { userId: 'bot-3', isBot: true, placement: 3, rareConnections: 9 },
        bot(4), bot(5),
      ];
      const preview = withRpPreview(results, 'solo_rank', new Map([['u1', 100], ['u2', 100]]));
      // u1: hạng 2 (+15) + trần thưởng 6 → 121; u2: hạng 1 (+30) + 2 → 132.
      expect(preview[0]).toMatchObject({ rareConnections: 3, rareConnectionRpBonus: 6, rpDelta: 21, rpAfter: 121, rpDeltaNominal: 15 });
      expect(preview[1]).toMatchObject({ rareConnections: 1, rareConnectionRpBonus: 2, rpDelta: 32, rpAfter: 132, rpDeltaNominal: 30 });
      // Bot không có RP: cả hai trường hiếm đều null — bot không nhận thưởng.
      expect(preview[2].rareConnections).toBeNull();
      expect(preview[2].rareConnectionRpBonus).toBeNull();
      expect(preview[2].rpDelta).toBeNull();
    });

    it('withRpPreview: ván 1 người thật có nối hiếm → hiện số lần nhưng thưởng 0 (FE ghi chú huy hiệu)', () => {
      const results = [
        { userId: 'u1', isBot: false, placement: 5, rareConnections: 4 },
        bot(1), bot(2), bot(3), bot(4),
      ];
      const [mine] = withRpPreview(results, 'solo_rank', new Map([['u1', 50]]));
      expect(mine.rareConnections).toBe(4);
      expect(mine.rareConnectionRpBonus).toBe(0);
      expect(mine.rpDelta).toBe(-5); // bảng nhẹ tay nguyên trạng
      expect(mine.rpAfter).toBe(45);
    });

    it('withRpPreview: người thật ranked KHÔNG có trường rareConnections (client/harness cũ) → 0 lần, thưởng 0', () => {
      const results = [
        { userId: 'u1', isBot: false, placement: 1 },
        { userId: 'u2', isBot: false, placement: 2 },
        bot(3), bot(4), bot(5),
      ];
      const preview = withRpPreview(results, 'solo_rank', new Map([['u1', 0], ['u2', 0]]));
      expect(preview[0].rareConnections).toBe(0);
      expect(preview[0].rareConnectionRpBonus).toBe(0);
      expect(preview[0].rpDelta).toBe(30);
    });
  });
});
