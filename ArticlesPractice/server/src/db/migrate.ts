import fs from 'fs';
import path from 'path';
import { pool } from './index';

/**
 * Tìm thư mục chứa các file migration *.sql.
 * - Dev (ts-node): file .ts chạy từ src/db nên __dirname đã chứa sẵn *.sql.
 * - Production (tsc): mã đã biên dịch nằm ở dist/db; các file *.sql được
 *   scripts/copy-sql.mjs copy sang dist/db trong bước build.
 * - Phòng hờ (chạy từ thư mục gốc dự án / cấu trúc lạ): thử thêm các đường
 *   dẫn tương đối phổ biến trước khi bỏ cuộc, thay vì crash ENOENT khó hiểu.
 */
function resolveSqlDir(): string {
  const candidates = [
    __dirname,
    path.join(__dirname, '..', '..', 'src', 'db'),
    path.join(process.cwd(), 'src', 'db'),
    path.join(process.cwd(), 'server', 'src', 'db'),
  ];
  for (const dir of candidates) {
    if (fs.existsSync(path.join(dir, 'schema.sql'))) {
      return dir;
    }
  }
  throw new Error(
    `[DB] Không tìm thấy thư mục chứa file migration .sql. Đã thử: ${candidates.join(', ')}`,
  );
}

const sqlDir = resolveSqlDir();

function readMigration(fileName: string): string {
  return fs.readFileSync(path.join(sqlDir, fileName), 'utf8');
}

export async function runMigrations(): Promise<void> {
  // Original schema migration
  const sql = readMigration('schema.sql');
  await pool.query(sql);
  
  // Migration to allow NULL audio_clip_url for segments
  await pool.query(`
    ALTER TABLE segments
    ALTER COLUMN audio_clip_url DROP NOT NULL;
  `);

  // Word Chain module migration (002)
  const wordchainSql = readMigration('002_wordchain.sql');
  await pool.query(wordchainSql);

  // Migration 003: Rename users to profiles & Add Guest ID
  const addGuestIdSql = readMigration('003_add_guest_id.sql');
  await pool.query(addGuestIdSql);

  // Migration 004: Create accounts table
  const accountsSql = readMigration('004_accounts.sql');
  await pool.query(accountsSql);

  // Migration 005: Create password_reset_tokens table
  const resetTokensSql = readMigration('005_reset_tokens.sql');
  await pool.query(resetTokensSql);

  // Migration 006: Add account_id to profiles
  const profilesAccountIdSql = readMigration('006_profiles_account_id.sql');
  await pool.query(profilesAccountIdSql);

  // Migration 007: English Learning Game Platform Refactor
  const refactorPlatformSql = readMigration('007_refactor_platform.sql');
  await pool.query(refactorPlatformSql);

  // Migration 008: Check constraints
  const checkConstraintsSql = readMigration('008_check_constraints.sql');
  await pool.query(checkConstraintsSql);

  // Migration 009: Foreign keys and data clean up
  const foreignKeysSql = readMigration('009_foreign_keys.sql');
  await pool.query(foreignKeysSql);

  // Migration 010: Indexes on foreign keys
  const indexesSql = readMigration('010_indexes.sql');
  await pool.query(indexesSql);

  // Migration 011: Practice attempts history
  const attemptsSql = readMigration('011_article_attempts.sql');
  await pool.query(attemptsSql);

  // Migration 012: Merge practice_articles guest_id into profile_id
  const mergeProfileSql = readMigration('012_merge_practice_articles_profile_id.sql');
  await pool.query(mergeProfileSql);

  // Migration 013: Hardening — jobs.profile_id, hợp nhất cột article_attempts
  // còn thiếu giữa 007/011 và bổ sung các index bị thiếu (idempotent)
  const hardeningSql = readMigration('013_hardening.sql');
  await pool.query(hardeningSql);

  // Migration 014: Bộ dữ liệu từ điển — cefr_level/family_root/level_inherited
  // trên word_definitions + bảng word_forms (ánh xạ biến hình -> từ gốc).
  // Idempotent tuyệt đối như 013 vì runner chạy lại toàn bộ mỗi lần boot.
  const dictionaryDatasetSql = readMigration('014_dictionary_dataset.sql');
  await pool.query(dictionaryDatasetSql);

  // Migration 015: Chuẩn hoá avatar mặc định của accounts về '👤'
  // (SET DEFAULT cho tài khoản mới + backfill các dòng avatar đang NULL)
  const accountsAvatarDefaultSql = readMigration('015_accounts_avatar_default.sql');
  await pool.query(accountsAvatarDefaultSql);

  // Migration 016: Token version — thêm accounts.token_version làm nền
  // cho cơ chế thu hồi phiên khi đổi/đặt lại mật khẩu (auth/tokenVersion.ts)
  const tokenVersionSql = readMigration('016_token_version.sql');
  await pool.query(tokenVersionSql);

  // Migration 017: Tiến độ tạo bài — jobs.stage/stage_index/stage_total/
  // sub_done/sub_total để pipeline ghi tiến độ và GET /job/:jobId trả về
  // cho FE hiển thị (idempotent: ADD COLUMN IF NOT EXISTS, mọi cột nullable)
  const jobProgressSql = readMigration('017_job_progress.sql');
  await pool.query(jobProgressSql);

  // Migration 018: Số liệu từ vựng/tốc độ của lượt luyện —
  // article_attempts.words_per_minute/total_words/correct_words/
  // wrong_words cho POST /attempts ghi và GET /stats/summary tổng hợp
  // (idempotent: ADD COLUMN IF NOT EXISTS, mọi cột nullable)
  const attemptWordStatsSql = readMigration('018_attempt_word_stats.sql');
  await pool.query(attemptWordStatsSql);

  // Migration 019: Dọn hai cột di sản NOT NULL của 007
  // (article_attempts.duration / mistake_count) — không code nào
  // còn đọc/ghi, mà chính NOT NULL của chúng làm POST /attempts
  // trả 500 trên DB hình 007 (idempotent: DROP COLUMN IF EXISTS)
  const attemptLegacyColumnsSql = readMigration('019_attempt_legacy_columns.sql');
  await pool.query(attemptLegacyColumnsSql);

  // Migration 020: Khoá idempotency cho tạo job — bảng
  // job_idempotency_keys (account_id, idempotency_key) -> job_id,
  // hết hạn 24 giờ, để POST /upload + /upload-url trả lại đúng
  // jobId gốc khi client retry sau lúc mất response 202 (P2-14;
  // idempotent: CREATE TABLE/INDEX IF NOT EXISTS)
  const jobIdempotencyKeysSql = readMigration('020_job_idempotency_keys.sql');
  await pool.query(jobIdempotencyKeysSql);

  // Migration 021: Cờ chế độ "Gõ cả dấu câu" (PM-01) —
  // article_attempts.punctuation_mode để POST /attempts ghi kèm chế
  // độ của buổi (hai thước đo khắt khe khác nhau, thống kê về sau
  // cần phân biệt); idempotent: ADD COLUMN IF NOT EXISTS, NOT NULL
  // DEFAULT false nên dòng cũ/client cũ đều mang nghĩa "tắt"
  const attemptPunctuationModeSql = readMigration('021_attempt_punctuation_mode.sql');
  await pool.query(attemptPunctuationModeSql);

  // Migration 022: Nền học từ vựng TT-01 + ghi vết tra cứu TT-05 —
  // mở rộng user_vocabularies (cột FSRS/sổ) + vocabulary_reviews (cột
  // nhật ký FSRS), tạo vocab_study_sessions / vocab_session_items /
  // vocab_lookup_events / vocab_study_settings (idempotent: DO block +
  // ADD COLUMN IF NOT EXISTS + CREATE TABLE/INDEX IF NOT EXISTS)
  const vocabStudyFsrsSql = readMigration('022_vocab_study_fsrs.sql');
  await pool.query(vocabStudyFsrsSql);

  // Migration 023: Trạng thái item của phiên học TT-01 —
  // vocab_session_items.self_rating (giữ ghi đè tự kiểm tra ở
  // identify sang lúc chốt grade cho item review) +
  // duration_ms cộng dồn qua các stage (nền cho thống kê thói
  // quen học); idempotent: DO block + ADD COLUMN IF NOT EXISTS
  const vocabSessionItemStateSql = readMigration('023_vocab_session_item_state.sql');
  await pool.query(vocabSessionItemStateSql);

  // Migration 024: Lớp thẻ kỳ thi/học thuật cho từ điển —
  // word_definitions.cefr_suggested (cờ cấp gợi ý của lô mở rộng,
  // nền cho đợt áp bằng chứng) + bảng word_tags (word, tag, source)
  // làm trục lọc học theo kỳ thi; idempotent: DO block +
  // ADD COLUMN IF NOT EXISTS + CREATE TABLE/INDEX IF NOT EXISTS
  const wordTagsSql = readMigration('024_word_tags.sql');
  await pool.query(wordTagsSql);

  // Migration 025: TT-02 AI Gia sư lỗi gõ — bảng chi tiết lỗi theo
  // từ của attempt (attempt_word_errors) + bảng cache chẩn đoán
  // (typing_error_diagnoses) + nới CHECK item_kind của phiên học
  // thêm 'drill' cho lượt luyện từ chẩn đoán; idempotent:
  // CREATE TABLE/INDEX IF NOT EXISTS + khối nới CHECK chỉ chạy
  // khi định nghĩa hiện tại chưa chứa 'drill'
  const typingErrorDiagnosisSql = readMigration('025_typing_error_diagnosis.sql');
  await pool.query(typingErrorDiagnosisSql);

  // Migration 026: TT-04 Nhãn độ khó cá nhân hoá — bảng hồ sơ độ
  // khó của bài (article_difficulty, dữ kiện suy ra có algo_version)
  // + vocab_study_settings.current_level (cấp tự khai báo, tầng
  // thắng tuyệt đối của cơ chế lai ba tầng); idempotent:
  // CREATE TABLE IF NOT EXISTS + DO block ADD COLUMN IF NOT EXISTS
  // và CHECK chỉ cộng khi chưa tồn tại
  const articleDifficultySql = readMigration('026_article_difficulty.sql');
  await pool.query(articleDifficultySql);

  // Migration 027: TT-03 Kiểm tra chủ động bằng AI — bảng bộ câu
  // hỏi article_quizzes + vocab_lookup_events.origin ('lookup' /
  // 'manual' / 'quiz') + nới CHECK item_kind thêm 'quiz' cho kênh
  // ôn từ câu sai; idempotent: CREATE TABLE/INDEX IF NOT EXISTS
  // + DO block ADD COLUMN IF NOT EXISTS và CHECK chỉ cộng khi
  // chưa tồn tại / định nghĩa chưa chứa 'quiz'
  const articleQuizSql = readMigration('027_article_quiz.sql');
  await pool.query(articleQuizSql);

  // Migration 028: CEFR GĐ1 — word_definitions.cefr_basis (truy vết
  // nguồn cấp: frame/evidence/efllex/family_inflection/
  // family_derivation/freq_default/llm_suggested/unknown); chỉ cộng
  // cột + CHECK, không backfill (điền basis thuộc script dữ liệu đợt
  // GĐ1 qua service tạm, có backup riêng); idempotent: DO block +
  // ADD COLUMN IF NOT EXISTS và CHECK chỉ cộng khi chưa tồn tại
  const cefrBasisSql = readMigration('028_cefr_basis.sql');
  await pool.query(cefrBasisSql);

  // Migration 029: Chẩn đoán theo job — jobs.diagnostics JSONB (số từ
  // bản chép/đầu ra, độ phủ toàn bài, provider/model/route tách câu,
  // giai đoạn lỗi) cho đợt khoá tách câu + cổng phủ cứng 2026-10-26;
  // chỉ cộng cột, không backfill; idempotent: DO block +
  // ADD COLUMN IF NOT EXISTS
  const jobDiagnosticsSql = readMigration('029_job_diagnostics.sql');
  await pool.query(jobDiagnosticsSql);

  // Migration 030: Ôn bù ngày trống (TT-01) —
  // vocab_study_settings.fill_review_enabled (công tắc theo tài
  // khoản, mặc định false giữ nguyên hành vi 409 khi gói phiên
  // rỗng); chỉ cộng cột; idempotent: DO block + ADD COLUMN
  // IF NOT EXISTS
  const fillReviewSql = readMigration('030_fill_review_setting.sql');
  await pool.query(fillReviewSql);

  // Migration 031: Gói bài tập nhẹ — bảng đếm lượt sinh câu hỏi
  // bằng AI theo (profile, ngày, dạng bài) cho trần 5 bộ/ngày/dạng
  // của Điền từ / Tìm từ sai; chỉ thêm bảng mới, idempotent:
  // CREATE TABLE IF NOT EXISTS
  const exerciseAiUsageSql = readMigration('031_exercise_ai_usage.sql');
  await pool.query(exerciseAiUsageSql);

  // Migration 032: Tiến trình học theo tài khoản — bảng
  // article_progress (vị trí học dở + thống kê khôi phục +
  // completed_at) thay cho tiến trình chỉ ở localStorage từng
  // thiết bị; chỉ thêm bảng mới, idempotent:
  // CREATE TABLE IF NOT EXISTS
  const articleProgressSql = readMigration('032_article_progress.sql');
  await pool.query(articleProgressSql);

  // Migration 033: Gói bài tập 2 — bảng exercise_sessions (lưu
  // kết quả từng phiên bài tập cho trang Thống kê) + nới CHECK
  // exercise_ai_usage.kind thêm 'mixed' cho trần AI của dạng
  // Mixed; idempotent: CREATE TABLE/INDEX IF NOT EXISTS + khối
  // nới CHECK chỉ chạy khi định nghĩa chưa chứa 'mixed'
  const exerciseSessionsSql = readMigration('033_exercise_sessions.sql');
  await pool.query(exerciseSessionsSql);

  // Migration 034: Lịch sử tra từ điển theo tài khoản — bảng
  // dictionary_lookup_history (một dòng mỗi profile+từ, đếm số lần
  // tra + mốc đầu/gần nhất) cho khối Lịch sử tra từ của trang Từ
  // điển; chỉ thêm bảng mới, idempotent: CREATE TABLE/INDEX
  // IF NOT EXISTS
  const dictionaryLookupHistorySql = readMigration('034_dictionary_lookup_history.sql');
  await pool.query(dictionaryLookupHistorySql);

  // Migration 035: Trải nghiệm khách — profiles.is_guest +
  // profiles.claimed_at cho danh tính khách ẩn danh (bài free
  // lưu phía server + tự nhận về tài khoản khi đăng ký/đăng
  // nhập); chỉ cộng cột, không bảng mới, không backfill —
  // idempotent: ADD COLUMN IF NOT EXISTS
  const guestExperienceSql = readMigration('035_guest_experience.sql');
  await pool.query(guestExperienceSql);

  // Migration 036: Index word_forms (lemma, form) — diệt Seq Scan
  // 105.529 dòng của subquery forms_list trong lookupCacheFull
  // mỗi lượt tra từ (PERF-AUDIT-2026-10-26); chỉ thêm index,
  // idempotent: CREATE INDEX IF NOT EXISTS
  const wordFormsLemmaIndexSql = readMigration('036_word_forms_lemma_index.sql');
  await pool.query(wordFormsLemmaIndexSql);

  // Migration 037: Index word_definitions (word varchar_pattern_ops)
  // — đảm bảo LIKE tiền tố của gợi ý từ điển dùng được index bất kể
  // collation DB (FETCH-INFO-OPT: Seq Scan 34–98ms với collation
  // C.UTF-8/en_US.UTF-8 trên dữ liệu cỡ production); chỉ thêm
  // index, idempotent: CREATE INDEX IF NOT EXISTS
  const wordDefinitionsWordPatternIndexSql = readMigration('037_word_definitions_word_pattern_index.sql');
  await pool.query(wordDefinitionsWordPatternIndexSql);

  // Migration 038: Đợt tích hợp TTS — bảng tts_usage đếm số câu
  // TTS đã tổng hợp thật theo (profile, ngày Asia/Saigon) cho
  // trần ngày của tính năng tạo bài từ văn bản; chỉ thêm bảng
  // mới, idempotent: CREATE TABLE IF NOT EXISTS
  const ttsUsageSql = readMigration('038_tts_usage.sql');
  await pool.query(ttsUsageSql);

  // Migration 039: B2 (Sửa cả cụm trước 7/11) — article_progress
  // keyed theo (profile_id, article_id, punctuation_mode): hai
  // tiến trình song song theo chế độ dấu câu, đổi công tắc không
  // chạm bản của mode kia; chỉ đổi ràng buộc khoá, không viết
  // lại dữ liệu; idempotent: khối DO chỉ DROP/ADD khi khoá hiện
  // tại chưa đúng bộ ba cột đích
  const articleProgressPerModeSql = readMigration('039_article_progress_per_mode.sql');
  await pool.query(articleProgressPerModeSql);

  // Migration 040: Kênh góp ý tối thiểu (mục 3.6) — bảng feedback
  // cho POST /api/feedback của tài khoản đã đăng nhập; chỉ thêm
  // bảng mới, idempotent: CREATE TABLE/INDEX IF NOT EXISTS
  const feedbackSql = readMigration('040_feedback.sql');
  await pool.query(feedbackSql);

  // Migration 041: Cho phép accounts.password_hash NULL cho
  // tài khoản tạo qua Đăng nhập Google (không có mật khẩu;
  // đặt mật khẩu lần đầu qua luồng Quên mật khẩu); chỉ nới
  // ràng buộc NOT NULL, không sửa dữ liệu — idempotent:
  // DROP NOT NULL chạy lại vô hại
  const accountsPasswordNullableSql = readMigration('041_accounts_password_nullable.sql');
  await pool.query(accountsPasswordNullableSql);

  // Migration 042: Mở góp ý cho khách (Bong bóng trợ giúp GĐ0) —
  // feedback.profile_id cho phép NULL để góp ý của khách chưa
  // đăng nhập ghi nhận không gắn tài khoản/hồ sơ khách; chỉ nới
  // ràng buộc NOT NULL, không sửa dữ liệu — idempotent:
  // DROP NOT NULL chạy lại vô hại
  const feedbackGuestSql = readMigration('042_feedback_guest.sql');
  await pool.query(feedbackGuestSql);

  // Migration 043: Daily Chain + thách đấu bất đồng bộ (Đợt 2
  // áp khuyến nghị Nối Từ, WORDCHAIN-APPLY-DESIGN mục 5c) —
  // nới CHECK chk_wcs_mode của word_chain_sessions thêm
  // 'daily_chain' + 3 bảng mới word_chain_daily_attempts /
  // word_chain_challenges / word_chain_challenge_attempts;
  // idempotent: DROP CONSTRAINT IF EXISTS trước ADD +
  // CREATE TABLE/INDEX IF NOT EXISTS
  const wordchainDailySql = readMigration('043_wordchain_daily.sql');
  await pool.query(wordchainDailySql);

  // Migration 044: Streak freeze cho Daily Chain (Đợt 3 áp
  // khuyến nghị Nối Từ, WORDCHAIN-APPLY-DESIGN mục 9) —
  // 2 bảng mới word_chain_daily_freeze_state (túi freeze +
  // mốc cấp theo hồ sơ, CHECK freezes_available 0..2) /
  // word_chain_daily_freeze_uses (ngày đã được freeze giữ,
  // UNIQUE theo hồ sơ + ngày làm chốt idempotent của
  // settle); idempotent: CREATE TABLE/INDEX IF NOT EXISTS
  const wordchainFreezeSql = readMigration('044_wordchain_streak_freeze.sql');
  await pool.query(wordchainFreezeSql);

  // Migration 045: Trần chẩn đoán lại (force) TT-02 (INP-04,
  // báo cáo bảo mật 2026-10-28) — bảng đếm
  // typing_diagnosis_force_usage theo (profile, ngày
  // Asia/Saigon) làm nguồn sự thật cho trần 5 lần force/ngày
  // + cooldown 10 phút trong typingDiagnosis; chỉ thêm bảng
  // mới, idempotent: CREATE TABLE IF NOT EXISTS
  const typingDiagnosisForceUsageSql = readMigration('045_typing_diagnosis_force_usage.sql');
  await pool.query(typingDiagnosisForceUsageSql);

  // Migration 046: Nguồn chạy lại của job URL — jobs.source_url /
  // jobs.title / jobs.resume_attempts để jobReaper ở boot TỰ CHẠY
  // LẠI job tạo bài qua URL bị tiến trình cũ chết giữa chừng (OOM
  // ở bước downloading trên Render free) thay vì đánh failed;
  // chỉ thêm cột, idempotent: DO block kiểm tra bảng tồn tại +
  // ADD COLUMN IF NOT EXISTS
  const jobResumeSourceSql = readMigration('046_job_resume_source.sql');
  await pool.query(jobResumeSourceSql);

  // Migration 047: Từ điển của tôi (MY-DICTIONARY) — 2 bảng mới
  // word_lists / word_list_items cho danh sách từ cá nhân (thêm
  // từng từ + thêm cả tập đã lọc, học qua nguồn phiên
  // sources.wordListId); chỉ thêm bảng mới, idempotent:
  // CREATE TABLE/INDEX IF NOT EXISTS
  const wordListsSql = readMigration('047_word_lists.sql');
  await pool.query(wordListsSql);

  // Migration 048: Nhịp dừng sau khi gõ xong trong phiên Học từ
  // (ADVANCE-PAUSE) — vocab_study_settings.advance_delay_ms
  // (độ trễ tự chuyển thuộc {0,500,1000,1500,2000}, mặc định
  // 1000) + advance_manual (chờ bấm tay mới chuyển, mặc định
  // false); chỉ cộng cột, không backfill; idempotent: DO block
  // + ADD COLUMN IF NOT EXISTS như 030
  const advancePauseSql = readMigration('048_advance_pause_setting.sql');
  await pool.query(advancePauseSql);

  // Migration 049: Xác thực email + vá AUTH-01 (2026-11-15) —
  // accounts.email_verified_at (NULL = chưa xác thực) +
  // accounts.google_sub + bảng email_verification_codes (mã
  // 6 số đã băm, khuôn 005 cộng bộ đếm attempts); grandfather
  // đánh dấu đã xác thực cho MỌI tài khoản hiện hữu nằm trong
  // cùng file SQL, chốt chặn bằng điều kiện cột chưa tồn tại
  // nên chỉ chạy ở boot đầu tiên áp 049; idempotent: khối DO
  // kiểm tra information_schema + CREATE TABLE/INDEX
  // IF NOT EXISTS
  const emailVerificationSql = readMigration('049_email_verification.sql');
  await pool.query(emailVerificationSql);

  // Migration 050: Streak luyện tập toàn cục (2026-11-20) —
  // ba bảng mới streak_activity / user_streaks /
  // streak_repairs cho tính năng streak (thiết kế
  // research_notes/streak-implementation); chỉ thêm bảng mới,
  // idempotent: CREATE TABLE/INDEX IF NOT EXISTS
  const streakSql = readMigration('050_streak.sql');
  await pool.query(streakSql);

  // Migration 051: Siết vòng làm lại Học từ (2026-11-21) —
  // vocab_session_items cộng wrong_total_all (tổng sai chưa
  // lọc, căn cứ ứng viên vòng làm lại) + retry_round (vòng
  // làm lại hiện tại, trần 3) + retry_passed (qua sạch khi
  // spell vòng làm lại nộp 0 sai); thiết kế
  // research_notes/vocab-strict-typing mục 5; chỉ cộng cột,
  // không backfill; idempotent: DO block kiểm tra bảng +
  // ADD COLUMN IF NOT EXISTS như 023/048
  const vocabRetryRoundsSql = readMigration('051_vocab_retry_rounds.sql');
  await pool.query(vocabRetryRoundsSql);

  console.log('[DB] Migrations applied');
}
