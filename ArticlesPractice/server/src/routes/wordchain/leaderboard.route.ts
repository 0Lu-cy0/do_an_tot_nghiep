/**
 * Word Chain — Leaderboard route
 * GET /api/wordchain/leaderboard   — top 20 + personal rank (FR-14)
 * Yêu cầu tài khoản (authenticateProfile); hạng cá nhân lấy từ hồ sơ do
 * server resolve (req.profileId), không còn nhận ?userId= tự khai.
 * Bảng top 20 KHÔNG lọc hồ sơ khách lịch sử — dữ liệu cũ giữ nguyên.
 */

import { Router, Request, Response } from 'express';
import { pool } from '../../db';
import { getRankInfo } from './rank-system';
import { authenticateProfile } from '../../middleware/auth';

const router = Router();

// GET /leaderboard
router.get('/', authenticateProfile, async (req: Request, res: Response) => {
  try {
    const userId = req.profileId;

    // L1+L2: MỘT thứ tự toàn cục duy nhất cho cả bảng lẫn hạng cá nhân:
    //   rp DESC, wins DESC, created_at ASC, id ASC
    // - created_at ASC: hoà tuyệt đối thì hồ sơ tạo trước xếp trước — thâm
    //   niên là tiêu chí hoà giải công bằng và bất biến theo thời gian.
    // - id ASC: khoá cuối để thứ tự XÁC ĐỊNH tuyệt đối. Thiếu tie-break,
    //   Postgres được phép trả các dòng hoà nhau theo bất kỳ thứ tự vật lý
    //   nào → thành phần Top 20 trồi sụt giữa hai lần gọi (L2), và công thức
    //   COUNT cũ (chỉ đếm người hơn rp/wins) cho rank = 1 với MỌI người
    //   chơi 0 điểm đứng ngoài bảng dù phía trước có hàng chục người hoà
    //   (L1).
    // Hạng của mọi hồ sơ lấy bằng ROW_NUMBER() trên đúng thứ tự này, trong
    // CÙNG một truy vấn với Top 20 — hai phần của response không thể bất
    // đồng được nữa, và chỉ còn 1 truy vấn thay cho 2 (top + COUNT hạng).
    // Hàng của người gọi được lấy kèm (id = $1) kể cả khi ngoài Top 20.
    const result = await pool.query(
      `WITH ranked AS (
         SELECT id, display_name, avatar, rp, wins, best_streak, total_words,
                ROW_NUMBER() OVER (
                  ORDER BY rp DESC, wins DESC, created_at ASC, id ASC
                ) AS rn
         FROM profiles
       )
       SELECT id, display_name, avatar, rp, wins, best_streak, total_words, rn
       FROM ranked
       WHERE rn <= 20 OR id = $1
       ORDER BY rn ASC`,
      [userId ?? '']
    );

    const top = result.rows
      .filter((row) => parseInt(row.rn, 10) <= 20)
      .map((row) => {
        const rankInfo = getRankInfo(row.rp);
        return {
          rank: parseInt(row.rn, 10),
          id: row.id,
          displayName: row.display_name,
          avatar: row.avatar,
          rp: row.rp,
          tier: rankInfo.tier,
          level: rankInfo.level,
          rankName: rankInfo.name,
          wins: row.wins,
          bestStreak: row.best_streak,
          totalWords: row.total_words,
        };
      });

    // Hạng cá nhân = vị trí của chính hồ sơ trong cùng thứ tự toàn cục —
    // trả kể cả khi đang nằm trong Top 20 để me.rank luôn khớp vị trí
    // trên bảng (FE chỉ in footer khi người chơi không có dòng trong
    // danh sách đang xem, nên không trùng hiển thị).
    let me: { rank: number; rp: number; displayName: string; tier: string; rankName: string } | null = null;

    if (userId) {
      const myRow = result.rows.find((row) => row.id === userId);
      if (myRow) {
        const rankInfo = getRankInfo(myRow.rp);
        me = {
          rank: parseInt(myRow.rn, 10),
          rp: myRow.rp,
          displayName: myRow.display_name,
          tier: rankInfo.tier,
          rankName: rankInfo.name,
        };
      }
    }

    res.json({ top, me });
  } catch (err) {
    console.error('[WordChain] GET /leaderboard error:', err);
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: 'Lỗi lấy bảng xếp hạng' } });
  }
});

export default router;
