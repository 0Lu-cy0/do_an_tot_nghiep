import { Router, Request, Response } from 'express';
import { pool } from '../../db';
import { validateDisplayName, validateAvatar } from './validation';
import { validateChatDisplayName } from './chat-moderation';
import { getRankInfo } from './rank-system';
import { verifyToken } from '../../auth/jwt';
import { getTokenVersion } from '../../auth/tokenVersion';
import { authenticateProfile } from '../../middleware/auth';
import { randomUUID as uuidv4 } from 'node:crypto';

const router = Router();

// Resolve accountId từ token tài khoản (cookie hoặc Authorization Bearer)
// kèm đối chiếu token version (thu hồi phiên, migration 016) — dùng chung
// cho POST / (resolve/ghi) và GET /me (thuần đọc). Fail-closed: token
// thiếu/không hợp lệ, token khách, version lệch hoặc không đọc được
// version → undefined.
async function resolveAccountId(req: Request): Promise<string | undefined> {
  const tokenFromCookie = req.cookies?.auth_token;
  let tokenFromHeader: string | undefined;
  if (req.headers.authorization) {
    const parts = req.headers.authorization.split(' ');
    if (parts.length === 2 && parts[0].toLowerCase() === 'bearer') {
      tokenFromHeader = parts[1];
    }
  }
  const activeToken = tokenFromCookie || tokenFromHeader;
  if (!activeToken) return undefined;

  try {
    const payload = verifyToken(activeToken);
    if (!payload.accountId) return undefined;
    try {
      const currentVersion = await getTokenVersion(payload.accountId);
      const tokenVersion = typeof payload.tv === 'number' ? payload.tv : 0;
      return tokenVersion === currentVersion ? payload.accountId : undefined;
    } catch {
      // Không đọc được token_version — fail-closed, không resolve.
      return undefined;
    }
  } catch {
    // Token không hợp lệ — không resolve.
    return undefined;
  }
}

// Shape ĐẦY ĐỦ của hồ sơ game — MỘT nguồn duy nhất cho GET /users/me,
// GET /users/:id và POST /users (P1-17): hạng + thống kê + lịch sử đấu
// nhúng (20 trận gần nhất). Trả null khi hồ sơ không tồn tại.
async function buildFullProfile(profileId: string) {
  const result = await pool.query(
    'SELECT id, display_name, avatar, rp, wins, best_streak, total_words FROM profiles WHERE id = $1',
    [profileId]
  );
  if (result.rows.length === 0) return null;

  const user = result.rows[0];
  const rankInfo = getRankInfo(user.rp);

  // Get match history (last 20)
  // NOTE: placement nằm ở game_session_players (migration 007), KHÔNG có
  // trong word_chain_session_players — truy vấn wcsp.placement làm
  // PostgreSQL ném lỗi 42703 → endpoint trả 500 cho mọi hồ sơ.
  const historyResult = await pool.query(
    `SELECT wcs.session_id AS id, wcs.mode, gs.started_at, gs.ended_at,
            gsp.placement, wcsp.rp_before, wcsp.rp_delta, wcsp.rp_after, wcsp.words_count
     FROM word_chain_session_players wcsp
     JOIN word_chain_sessions wcs ON wcs.session_id = wcsp.session_id
     JOIN game_sessions gs ON gs.id = wcs.session_id
     JOIN game_session_players gsp
       ON gsp.session_id = wcsp.session_id AND gsp.profile_id = wcsp.profile_id
     WHERE wcsp.profile_id = $1
     ORDER BY gs.ended_at DESC
     LIMIT 20`,
    [profileId]
  );

  return {
    id: user.id,
    displayName: user.display_name,
    avatar: user.avatar,
    rp: user.rp,
    tier: rankInfo.tier,
    level: rankInfo.level,
    rankName: rankInfo.name,
    progress: rankInfo.progress,
    wins: user.wins,
    bestStreak: user.best_streak,
    totalWords: user.total_words,
    matchHistory: historyResult.rows.map(row => ({
      matchId: row.id,
      mode: row.mode,
      startedAt: row.started_at,
      endedAt: row.ended_at,
      placement: row.placement,
      rpBefore: row.rp_before,
      rpDelta: row.rp_delta,
      rpAfter: row.rp_after,
      wordsCount: row.words_count,
    })),
  };
}

// POST /users — Resolve/create the game profile LINKED TO the caller's account
// and update its display name/avatar. Chính sách (mức chặt): Word Chain yêu
// cầu tài khoản — hồ sơ khách không còn được tạo qua endpoint này, và hồ sơ
// chỉ được resolve từ account token (cookie/Bearer), không từ body.
router.post('/', async (req: Request, res: Response) => {
  try {
    // 0. Kiểm tra tài khoản LÊN ĐẦU (trước mọi validate): chỉ chấp nhận
    // token tài khoản hợp lệ (cookie hoặc Authorization Bearer). JWT khách,
    // body id do client tự khai (compat-shim cũ) đều không còn hiệu lực.
    const accountIdFromToken = await resolveAccountId(req);

    if (!accountIdFromToken) {
      res.status(401).json({
        error: {
          code: 'UNAUTHENTICATED',
          message: 'Tính năng này yêu cầu đăng nhập bằng tài khoản',
        },
      });
      return;
    }

    const { displayName, avatar } = req.body;

    // Validate displayName
    const nameResult = validateDisplayName(displayName);
    if (!nameResult.valid) {
      res.status(422).json({ error: { code: 'VALIDATION_ERROR', message: nameResult.error } });
      return;
    }

    // Check display name against moderation
    const moderationError = validateChatDisplayName(displayName.trim());
    if (moderationError) {
      res.status(422).json({ error: { code: 'VALIDATION_ERROR', message: moderationError } });
      return;
    }

    // Validate avatar
    const avatarResult = validateAvatar(avatar);
    if (!avatarResult.valid) {
      res.status(422).json({ error: { code: 'VALIDATION_ERROR', message: avatarResult.error } });
      return;
    }

    const trimmedName = displayName.trim();

    // Resolve hồ sơ liên kết với tài khoản
    let profileId: string | undefined;
    const accResult = await pool.query('SELECT id FROM profiles WHERE account_id = $1', [accountIdFromToken]);
    if (accResult.rows.length > 0) {
      profileId = accResult.rows[0].id;
    }

    // Tài khoản legacy: token tài khoản HỢP LỆ nhưng không tìm thấy
    // profile liên kết (tài khoản tạo trước khi register tự tạo profile,
    // hoặc profile liên kết đã bị xoá) → tạo ngay profile LIÊN KẾT tại
    // đây (account_id set, display_name/avatar lấy từ body đã validate).
    let user: any;
    if (!profileId) {
      try {
        profileId = uuidv4();
        const insertRes = await pool.query(
          `INSERT INTO profiles (id, display_name, avatar, rp, wins, best_streak, total_words, account_id)
           VALUES ($1, $2, $3, 0, 0, 0, 0, $4)
           RETURNING id, display_name, avatar, rp, wins, best_streak, total_words, account_id`,
          [profileId, trimmedName, avatar, accountIdFromToken]
        );
        user = insertRes.rows[0];
      } catch (err: any) {
        if (err?.code !== '23505') throw err;
        // Hai request đồng thời cùng tạo profile liên kết: request thua
        // chạm UNIQUE — resolve lại profile vừa được tạo và đi tiếp
        // theo nhánh cập nhật thông thường thay vì trả 500.
        const retryResult = await pool.query('SELECT id FROM profiles WHERE account_id = $1', [accountIdFromToken]);
        if (retryResult.rows.length === 0) throw err;
        profileId = retryResult.rows[0].id;
      }
    }

    if (!user) {
      // Cập nhật tên/avatar cho hồ sơ đã tồn tại trong MỘT transaction.
      // Nếu hồ sơ thuộc về một tài khoản, ghi xuyên sang accounts để
      // đường sửa trong game và PATCH /api/auth/me không còn lệch nhau.
      // Hồ sơ lịch sử không gắn tài khoản vẫn giữ hành vi chỉ ghi profiles.
      const client = await pool.connect();
      try {
        await client.query('BEGIN');

        const updateRes = await client.query(
          `UPDATE profiles
           SET display_name = $1, avatar = $2, updated_at = now()
           WHERE id = $3
           RETURNING id, display_name, avatar, rp, wins, best_streak, total_words, account_id`,
          [trimmedName, avatar, profileId]
        );
        if (updateRes.rows.length === 0) {
          await client.query('ROLLBACK');
          res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Hồ sơ không tồn tại' } });
          return;
        }
        user = updateRes.rows[0];

        if (user.account_id) {
          await client.query(
            `UPDATE accounts
             SET display_name = $1, avatar = $2, updated_at = now()
             WHERE id = $3`,
            [trimmedName, avatar, user.account_id]
          );
        }

        await client.query('COMMIT');
      } catch (txErr) {
        try { await client.query('ROLLBACK'); } catch { /* transaction đã kết thúc */ }
        throw txErr;
      } finally {
        client.release();
      }
    }

    // P1-17: POST trả CÙNG shape đầy đủ như GET /users/me và GET /users/:id
    // (thống kê + lịch sử nhúng) — FE không còn phải hợp nhất hai shape.
    const full = await buildFullProfile(user.id);
    if (!full) {
      res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Hồ sơ không tồn tại' } });
      return;
    }

    // WC-17: hồ sơ thuộc ACCOUNT → response luôn trả token = null, KHÔNG
    // ký guest JWT và KHÔNG đụng cookie phiên tài khoản.
    res.status(200).json({ ...full, token: null });
  } catch (err) {
    console.error('[WordChain] POST /users error:', err);
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: 'Lỗi tạo người dùng' } });
  }
});

// GET /users/me — Resolve the game profile of the CALLER'S OWN account
// from the session, READ-ONLY (P1-17): không INSERT/UPDATE gì — tài khoản
// chưa có hồ sơ liên kết nhận 404 PROFILE_NOT_FOUND, và việc tạo hồ sơ vẫn
// thuộc về POST /users như trước. Route này phải khai báo TRƯỚC /:id để
// 'me' không bị nuốt thành một profile id.
// KHÔNG dùng authenticateProfile: middleware đó trả 401 khi tài khoản
// chưa có profile, còn ở đây "chưa có hồ sơ" là một trạng thái hợp lệ
// cần phân biệt bằng 404 riêng.
router.get('/me', async (req: Request, res: Response) => {
  try {
    const accountId = await resolveAccountId(req);
    if (!accountId) {
      res.status(401).json({
        error: {
          code: 'UNAUTHENTICATED',
          message: 'Tính năng này yêu cầu đăng nhập bằng tài khoản',
        },
      });
      return;
    }

    const accResult = await pool.query('SELECT id FROM profiles WHERE account_id = $1', [accountId]);
    if (accResult.rows.length === 0) {
      res.status(404).json({
        error: {
          code: 'PROFILE_NOT_FOUND',
          message: 'Tài khoản chưa có hồ sơ game',
        },
      });
      return;
    }

    const full = await buildFullProfile(accResult.rows[0].id);
    if (!full) {
      res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Hồ sơ không tồn tại' } });
      return;
    }

    res.json(full);
  } catch (err) {
    console.error('[WordChain] GET /users/me error:', err);
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: 'Lỗi lấy hồ sơ' } });
  }
});

// GET /users/:id — Get OWN user profile (yêu cầu tài khoản; chỉ đọc hồ sơ
// của chính mình — FE chỉ gọi endpoint này cho hồ sơ hiện tại của user,
// thông tin người chơi khác đi qua socket/leaderboard, không qua REST này)
router.get('/:id', authenticateProfile, async (req: Request, res: Response) => {
  try {
    const { id } = req.params;

    if (id !== req.profileId) {
      res.status(403).json({
        error: {
          code: 'FORBIDDEN',
          message: 'Bạn chỉ có thể xem hồ sơ của chính mình',
        },
      });
      return;
    }

    const full = await buildFullProfile(id);
    if (!full) {
      res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Người dùng không tồn tại' } });
      return;
    }

    res.json(full);
  } catch (err) {
    console.error('[WordChain] GET /users/:id error:', err);
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: 'Lỗi lấy hồ sơ' } });
  }
});

export default router;
