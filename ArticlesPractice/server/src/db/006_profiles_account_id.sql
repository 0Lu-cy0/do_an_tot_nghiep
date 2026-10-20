-- =====================================================
-- Migration 006: Add account_id to profiles
-- =====================================================

-- Add account_id column linking profiles to accounts
ALTER TABLE profiles ADD COLUMN IF NOT EXISTS account_id UUID REFERENCES accounts(id) ON DELETE CASCADE;

-- Unique index: each account can only have one profile
-- Partial index allows multiple NULLs (Guest profiles without account)
CREATE UNIQUE INDEX IF NOT EXISTS idx_profiles_account_id ON profiles(account_id) WHERE account_id IS NOT NULL;
