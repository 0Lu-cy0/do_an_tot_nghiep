-- =====================================================
-- Migration 008: Check constraints for profiles, matches, jobs, and sessions
-- =====================================================

-- Profiles: drop old constraint names (from 007) and unify naming
ALTER TABLE profiles DROP CONSTRAINT IF EXISTS profiles_wins_check;
ALTER TABLE profiles DROP CONSTRAINT IF EXISTS profiles_best_streak_check;
ALTER TABLE profiles DROP CONSTRAINT IF EXISTS profiles_total_words_check;

ALTER TABLE profiles DROP CONSTRAINT IF EXISTS chk_profiles_rp;
ALTER TABLE profiles DROP CONSTRAINT IF EXISTS chk_profiles_wins;
ALTER TABLE profiles DROP CONSTRAINT IF EXISTS chk_profiles_best_streak;
ALTER TABLE profiles DROP CONSTRAINT IF EXISTS chk_profiles_total_words;

ALTER TABLE profiles ADD CONSTRAINT chk_profiles_rp CHECK (rp >= 0);
ALTER TABLE profiles ADD CONSTRAINT chk_profiles_wins CHECK (wins >= 0);
ALTER TABLE profiles ADD CONSTRAINT chk_profiles_best_streak CHECK (best_streak >= 0);
ALTER TABLE profiles ADD CONSTRAINT chk_profiles_total_words CHECK (total_words >= 0);

-- Enforce check constraint on jobs
ALTER TABLE jobs DROP CONSTRAINT IF EXISTS chk_jobs_status;
ALTER TABLE jobs ADD CONSTRAINT chk_jobs_status CHECK (status IN ('processing', 'completed', 'failed'));

-- Enforce check constraints on legacy matches & match_participants (if they exist)
DO $$
BEGIN
    IF EXISTS (SELECT FROM pg_tables WHERE schemaname = 'public' AND tablename = 'matches') THEN
        ALTER TABLE matches DROP CONSTRAINT IF EXISTS chk_matches_mode;
        ALTER TABLE matches ADD CONSTRAINT chk_matches_mode CHECK (mode IN ('solo_rank', 'custom_room', 'vocab_practice'));
    END IF;
    
    IF EXISTS (SELECT FROM pg_tables WHERE schemaname = 'public' AND tablename = 'match_participants') THEN
        ALTER TABLE match_participants DROP CONSTRAINT IF EXISTS chk_mp_placement;
        ALTER TABLE match_participants ADD CONSTRAINT chk_mp_placement CHECK (placement BETWEEN 1 AND 5);

        ALTER TABLE match_participants DROP CONSTRAINT IF EXISTS chk_mp_words_count;
        ALTER TABLE match_participants ADD CONSTRAINT chk_mp_words_count CHECK (words_count >= 0);

        ALTER TABLE match_participants DROP CONSTRAINT IF EXISTS chk_mp_rp_math;
        ALTER TABLE match_participants ADD CONSTRAINT chk_mp_rp_math CHECK (
            rp_after IS NULL OR rp_before IS NULL OR rp_delta IS NULL OR rp_after = rp_before + rp_delta
        );
    END IF;
END $$;

-- Enforce check constraint on new word_chain_sessions
-- Tập mode đầy đủ khớp migration 043 (có thêm 'daily_chain'). Câu
-- ADD được bọc DO/EXCEPTION: nếu dữ liệu hiện hữu có mode ngoài
-- tập này thì chỉ bỏ qua constraint (RAISE NOTICE) — một constraint
-- không được phép làm chết cả chuỗi migration phía sau (runner
-- chạy nối tiếp từng migration ở mỗi boot; lỗi ở đây từng chặn
-- migration 046 áp lên production).
ALTER TABLE word_chain_sessions DROP CONSTRAINT IF EXISTS chk_wcs_mode;
DO $$
BEGIN
    ALTER TABLE word_chain_sessions ADD CONSTRAINT chk_wcs_mode CHECK (mode IN ('solo_rank', 'custom_room', 'vocab_practice', 'daily_chain'));
EXCEPTION WHEN check_violation THEN
    RAISE NOTICE 'chk_wcs_mode: bỏ qua — dữ liệu word_chain_sessions hiện hữu vi phạm tập mode chuẩn';
END $$;


/* Rollback SQL:
ALTER TABLE profiles DROP CONSTRAINT IF EXISTS chk_profiles_rp;
ALTER TABLE profiles DROP CONSTRAINT IF EXISTS chk_profiles_wins;
ALTER TABLE profiles DROP CONSTRAINT IF EXISTS chk_profiles_best_streak;
ALTER TABLE profiles DROP CONSTRAINT IF EXISTS chk_profiles_total_words;
ALTER TABLE jobs DROP CONSTRAINT IF EXISTS chk_jobs_status;
ALTER TABLE matches DROP CONSTRAINT IF EXISTS chk_matches_mode;
ALTER TABLE match_participants DROP CONSTRAINT IF EXISTS chk_mp_placement;
ALTER TABLE match_participants DROP CONSTRAINT IF EXISTS chk_mp_words_count;
ALTER TABLE match_participants DROP CONSTRAINT IF EXISTS chk_mp_rp_math;
ALTER TABLE word_chain_sessions DROP CONSTRAINT IF EXISTS chk_wcs_mode;
*/
