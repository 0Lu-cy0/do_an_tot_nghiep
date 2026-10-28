/**
 * Word Chain — Leaderboard route
 * GET /api/wordchain/leaderboard   — top 20 + personal rank (FR-14)
 * Yêu cầu tài khoản (authenticateProfile); hạng cá nhân lấy từ hồ sơ do
 * server resolve (req.profileId), không còn nhận ?userId= tự khai.
 *
 * Chính sách lọc hiển thị (B4b, user duyệt — thay cho chính sách cũ "không
 * lọc"): bảng xếp hạng công khai LOẠI các hồ sơ sau khỏi tập xếp hạng —
 * chỉ ở tầng truy vấn/hiển thị, dữ liệu gốc trong DB giữ nguyên không
 * sửa/xoá:
 *   (1) Hồ sơ khách chưa claim: (is_guest = true AND claimed_at IS NULL)
 *       HOẶC account_id IS NULL (nhánh bắt buộc cho hồ sơ khách LỊCH SỬ
 *       trước migration 035: is_guest=false nhưng account_id NULL và chưa
 *       bao giờ được claim — cả hai nhánh cùng mang nghĩa "khách chưa
 *       claim").
 *   (2) Tài khoản kiểm thử do agent tạo, khớp theo EMAIL tài khoản
 *       (profiles.account_id → accounts.email, không phân biệt hoa thường).
 *   (3) Hồ sơ kiểm thử khớp theo PROFILE ID cụ thể.
 * Danh sách (2)+(3) nằm ở leaderboardExclusions.ts (nguồn lập danh sách:
 * SUA-CA-CUM-CHECKPOINT.md). Bộ lọc áp TRƯỚC ROW_NUMBER nên "hạng của tôi"
 * cũng tính trên đúng tập đã lọc; người gọi thuộc tập bị lọc → me = null.
 */

import { Router, Request, Response } from 'express';
import { pool } from '../../db';
import { getRankInfo } from './rank-system';
import { getWeeklyLeague } from '../../services/wordchainLeague';
import { authenticateProfile } from '../../middleware/auth';
import {
  LEADERBOARD_EXCLUDED_EMAILS,
  LEADERBOARD_EXCLUDED_PROFILE_IDS,
} from './leaderboardExclusions';

const router = Router();

// GET /leaderboard/week?week=current|previous — League tuần
// (Đợt 3, WORDCHAIN-APPLY-DESIGN mục 10): RP tuần của các
// phiên solo_rank trong cửa sổ tuần VN (thứ Hai → Chủ nhật),
// lọc B4b y nguyên route '/' bên dưới, top 50 + me + lastWeek
// cho từng dòng. Logic ở services/wordchainLeague (trả
// { status, body } như khuôn daily); route chỉ chuyển tiếp.
// Khai trước '/' — hai đường không xung đột (path khác nhau).
router.get('/week', authenticateProfile, async (req: Request, res: Response) => {
  const result = await getWeeklyLeague(req.profileId ?? '', req.query.week);
  res.status(result.status).json(result.body);
});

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
    //
    // B4b: CTE `eligible` áp bộ lọc hiển thị (xem comment đầu file) TRƯỚC
    // khi xếp hạng — ROW_NUMBER chạy trên tập đã lọc nên cả top lẫn
    // me.rank đều nhất quán trên cùng một tập; người gọi bị lọc thì không
    // có hàng nào khớp id = $1 → me = null ở phía dưới.
    const result = await pool.query(
      `WITH eligible AS (
         SELECT p.id, p.display_name, p.avatar, p.rp, p.wins,
                p.best_streak, p.total_words, p.created_at
         FROM profiles p
         LEFT JOIN accounts a ON a.id = p.account_id
         WHERE
           -- (1) Khách chưa claim — giữ CẢ HAI nhánh: nhánh is_guest là
           -- công thức đã chốt cho khách đợt trải nghiệm khách (035);
           -- nhánh account_id IS NULL bắt hồ sơ khách LỊCH SỬ trước 035
           -- (is_guest=false nhưng không gắn tài khoản, chưa từng claim).
           NOT (
             (p.is_guest = true AND p.claimed_at IS NULL)
             OR p.account_id IS NULL
           )
           -- (2) Tài khoản kiểm thử theo email (không phân biệt hoa thường)
           AND NOT (
             a.email IS NOT NULL
             AND LOWER(a.email::text) = ANY($2::text[])
           )
           -- (3) Hồ sơ kiểm thử theo profile id cụ thể
           AND p.id <> ALL($3::text[])
       ),
       ranked AS (
         SELECT id, display_name, avatar, rp, wins, best_streak, total_words,
                ROW_NUMBER() OVER (
                  ORDER BY rp DESC, wins DESC, created_at ASC, id ASC
                ) AS rn
         FROM eligible
       )
       SELECT id, display_name, avatar, rp, wins, best_streak, total_words, rn
       FROM ranked
       WHERE rn <= 20 OR id = $1
       ORDER BY rn ASC`,
      [userId ?? '', [...LEADERBOARD_EXCLUDED_EMAILS], [...LEADERBOARD_EXCLUDED_PROFILE_IDS]]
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
