import fs from 'fs';
import path from 'path';
import { pool } from './index';

export async function runMigrations(): Promise<void> {
  // Original schema migration
  const sql = fs.readFileSync(path.join(__dirname, 'schema.sql'), 'utf8');
  await pool.query(sql);
  
  // Migration to allow NULL audio_clip_url for segments
  await pool.query(`
    ALTER TABLE segments
    ALTER COLUMN audio_clip_url DROP NOT NULL;
  `);

  // Word Chain module migration (002)
  const wordchainSql = fs.readFileSync(path.join(__dirname, '002_wordchain.sql'), 'utf8');
  await pool.query(wordchainSql);

  // Migration 003: Rename users to profiles & Add Guest ID
  const addGuestIdSql = fs.readFileSync(path.join(__dirname, '003_add_guest_id.sql'), 'utf8');
  await pool.query(addGuestIdSql);

  // Migration 004: Create accounts table
  const accountsSql = fs.readFileSync(path.join(__dirname, '004_accounts.sql'), 'utf8');
  await pool.query(accountsSql);

  // Migration 005: Create password_reset_tokens table
  const resetTokensSql = fs.readFileSync(path.join(__dirname, '005_reset_tokens.sql'), 'utf8');
  await pool.query(resetTokensSql);

  // Migration 006: Add account_id to profiles
  const profilesAccountIdSql = fs.readFileSync(path.join(__dirname, '006_profiles_account_id.sql'), 'utf8');
  await pool.query(profilesAccountIdSql);

  // Migration 007: English Learning Game Platform Refactor
  const refactorPlatformSql = fs.readFileSync(path.join(__dirname, '007_refactor_platform.sql'), 'utf8');
  await pool.query(refactorPlatformSql);

  // Migration 008: Check constraints
  const checkConstraintsSql = fs.readFileSync(path.join(__dirname, '008_check_constraints.sql'), 'utf8');
  await pool.query(checkConstraintsSql);

  // Migration 009: Foreign keys and data clean up
  const foreignKeysSql = fs.readFileSync(path.join(__dirname, '009_foreign_keys.sql'), 'utf8');
  await pool.query(foreignKeysSql);

  // Migration 010: Indexes on foreign keys
  const indexesSql = fs.readFileSync(path.join(__dirname, '010_indexes.sql'), 'utf8');
  await pool.query(indexesSql);

  // Migration 011: Practice attempts history
  const attemptsSql = fs.readFileSync(path.join(__dirname, '011_article_attempts.sql'), 'utf8');
  await pool.query(attemptsSql);

  // Migration 012: Merge practice_articles guest_id into profile_id
  const mergeProfileSql = fs.readFileSync(path.join(__dirname, '012_merge_practice_articles_profile_id.sql'), 'utf8');
  await pool.query(mergeProfileSql);

  console.log('[DB] Migrations applied');
}
