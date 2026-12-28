-- ============================================================================
-- DEPT-VOTE Migration 017: Hashed Password Recovery Word Columns
-- ============================================================================
-- Non-destructive migration. Adds nullable salted-hash columns so students can
-- set a memorable recovery word or name during registration (or in their
-- portal settings) and securely reset a forgotten password without storing
-- any plaintext word or password.
-- ============================================================================

ALTER TABLE public.dv_student_accounts
  ADD COLUMN IF NOT EXISTS recovery_word_hash TEXT,
  ADD COLUMN IF NOT EXISTS recovery_word_salt TEXT;

COMMENT ON COLUMN public.dv_student_accounts.recovery_word_hash IS 'Salted scrypt hash of the student''s memorable password recovery word/name (never plaintext).';
COMMENT ON COLUMN public.dv_student_accounts.recovery_word_salt IS 'Per-account random salt for recovery_word_hash.';
