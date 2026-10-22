import { Router, Request, Response } from 'express';
import { pool } from '../../db';
import { validateDisplayName, validateAvatar } from './validation';
import { validateChatDisplayName } from './chat-moderation';
import { getRankInfo } from './rank-system';
import { signToken, verifyToken } from '../../auth/jwt';
import { setAuthCookie } from '../../auth/cookieConfig';
import { randomUUID as uuidv4 } from 'node:crypto';

const router = Router();

// POST /users — Create guest user
router.post('/', async (req: Request, res: Response) => {
  try {
    const { id, displayName, avatar } = req.body;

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

    let profileId: string | undefined;
    // WC-17: đánh dấu profile được resolve từ ACCOUNT token để không ghi đè
    // cookie phiên tài khoản bằng guest JWT ở cuối handler.
    let resolvedViaAccount = false;
    // accountId lấy từ token tài khoản đã verify (nếu có) — dùng ở nhánh
    // tài khoản legacy bên dưới.
    let accountIdFromToken: string | undefined;

    // Try resolving from token (cookie or Authorization header)
    const tokenFromCookie = req.cookies?.auth_token;
    let tokenFromHeader: string | undefined;
    if (req.headers.authorization) {
      const parts = req.headers.authorization.split(' ');
      if (parts.length === 2 && parts[0].toLowerCase() === 'bearer') {
        tokenFromHeader = parts[1];
      }
    }
    const activeToken = tokenFromCookie || tokenFromHeader;

    if (activeToken) {
      try {
        const payload = verifyToken(activeToken);
        if (payload.isGuest && payload.profileId) {
          profileId = payload.profileId;
        } else if (payload.accountId) {
          accountIdFromToken = payload.accountId;
          const accResult = await pool.query('SELECT id FROM profiles WHERE account_id = $1', [payload.accountId]);
          if (accResult.rows.length > 0) {
            profileId = accResult.rows[0].id;
            resolvedViaAccount = true;
          }
        }
      } catch (err) {
        // ignore invalid token
      }
    }

    // Tài khoản legacy: token tài khoản HỢP LỆ nhưng không tìm thấy
    // profile liên kết (tài khoản tạo trước khi register tự tạo profile,
    // hoặc profile liên kết đã bị xoá). Trước đây handler rơi xuống nhánh
    // khách bên dưới: tạo hồ sơ KHÔNG có account_id rồi ký guest JWT ghi
    // đè cookie — phá phiên của user đã đăng nhập. Nay tạo ngay profile
    // LIÊN KẾT tại đây (account_id set, display_name/avatar lấy từ body
    // đã validate) và đánh dấu resolvedViaAccount = true để cuối handler
    // trả token = null theo WC-17, giữ nguyên cookie tài khoản.
    let user: any;
    if (!profileId && accountIdFromToken) {
      try {
        profileId = uuidv4();
        const insertRes = await pool.query(
          `INSERT INTO profiles (id, display_name, avatar, rp, wins, best_streak, total_words, account_id)
           VALUES ($1, $2, $3, 0, 0, 0, 0, $4)
           RETURNING id, display_name, avatar, rp, wins, best_streak, total_words, account_id`,
          [profileId, trimmedName, avatar, accountIdFromToken]
        );
        user = insertRes.rows[0];
        resolvedViaAccount = true;
      } catch (err: any) {
        if (err?.code !== '23505') throw err;
        // Hai request đồng thời cùng tạo profile liên kết: request thua
        // chạm UNIQUE — resolve lại profile vừa được tạo và đi tiếp
        // theo nhánh cập nhật thông thường thay vì trả 500.
        const accResult = await pool.query('SELECT id FROM profiles WHERE account_id = $1', [accountIdFromToken]);
        if (accResult.rows.length === 0) throw err;
        profileId = accResult.rows[0].id;
        resolvedViaAccount = true;
      }
    }

    let isNewRegistration = false;

    // If not authenticated, check body id (compat-shim for legacy client localstorage guest IDs)
    // NOTE: This is a temporary compat-shim. Target design is to ignore req.body.id entirely
    // and generate all guest IDs on the server once all active clients have migrated.
    // Recommended deprecation timeline: after 30 days of active cookie/Bearer token adoption.
    if (!profileId) {
      isNewRegistration = true;
      if (id && typeof id === 'string') {
        const existCheck = await pool.query('SELECT id FROM profiles WHERE id = $1', [id]);
        if (existCheck.rows.length > 0) {
          res.status(403).json({ error: { code: 'FORBIDDEN', message: 'Hồ sơ đã tồn tại và bạn không sở hữu nó.' } });
          return;
        }
        profileId = id;
      } else {
        profileId = uuidv4();
      }
    }

    if (user) {
      // Nhánh tài khoản legacy ở trên đã INSERT profile liên kết và có
      // sẵn bản ghi đầy đủ — không insert/update thêm.
    } else if (isNewRegistration) {
      // 1. Strict insert for new guest profiles (handles race conditions with UNIQUE constraint)
      try {
        const insertRes = await pool.query(
          `INSERT INTO profiles (id, display_name, avatar, rp, wins, best_streak, total_words)
           VALUES ($1, $2, $3, 0, 0, 0, 0)
           RETURNING id, display_name, avatar, rp, wins, best_streak, total_words`,
          [profileId, trimmedName, avatar]
        );
        user = insertRes.rows[0];
      } catch (err: any) {
        if (err.code === '23505') { // Unique violation
          res.status(409).json({ error: { code: 'CONFLICT', message: 'Hồ sơ đã tồn tại' } });
          return;
        }
        throw err;
      }
    } else {
      // 2. Safe update for already authenticated profile
      const updateRes = await pool.query(
        `UPDATE profiles 
         SET display_name = $1, avatar = $2, updated_at = now()
         WHERE id = $3
         RETURNING id, display_name, avatar, rp, wins, best_streak, total_words, account_id`,
        [trimmedName, avatar, profileId]
      );
      if (updateRes.rows.length === 0) {
        res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Hồ sơ không tồn tại' } });
        return;
      }
      user = updateRes.rows[0];
    }

    const rankInfo = getRankInfo(user.rp);

    // WC-17: profile thuộc ACCOUNT thật → giữ nguyên phiên tài khoản,
    // KHÔNG ký guest JWT và KHÔNG ghi đè cookie (trước đây user đã đăng nhập
    // bị "đăng xuất ngầm" mỗi khi gọi POST /users để cập nhật hồ sơ game).
    const isAccountProfile = resolvedViaAccount || !!user.account_id;
    let token: string | null = null;
    if (!isAccountProfile) {
      // Sign guest JWT and set secure cookie
      token = signToken({ profileId: user.id, isGuest: true });
      setAuthCookie(res, token);
    }

    res.status(isNewRegistration ? 201 : 200).json({
      id: user.id,
      displayName: user.display_name,
      avatar: user.avatar,
      rp: user.rp,
      tier: rankInfo.tier,
      level: rankInfo.level,
      rankName: rankInfo.name,
      progress: rankInfo.progress,
      token,
    });
  } catch (err) {
    console.error('[WordChain] POST /users error:', err);
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: 'Lỗi tạo người dùng' } });
  }
});

// GET /users/:id — Get user profile
router.get('/:id', async (req: Request, res: Response) => {
  try {
    const { id } = req.params;

    const result = await pool.query(
      'SELECT id, display_name, avatar, rp, wins, best_streak, total_words FROM profiles WHERE id = $1',
      [id]
    );

    if (result.rows.length === 0) {
      res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Người dùng không tồn tại' } });
      return;
    }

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
      [id]
    );

    res.json({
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
    });
  } catch (err) {
    console.error('[WordChain] GET /users/:id error:', err);
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: 'Lỗi lấy hồ sơ' } });
  }
});

export default router;
