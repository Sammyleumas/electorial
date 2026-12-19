-- ============================================================================
-- Migration 014: Simplified Student Registration & Automatic Activation
-- ============================================================================
-- Safe, backward-compatible, idempotent migration compatible with 001–013.
-- Preserves all existing elections, students, accounts, ballots, selections,
-- receipts, immutability triggers, and audit logs.
--
-- Changes:
--   1. Case-insensitive unique index on dv_students(UPPER(matric_number)) so
--      matriculation number uniqueness cannot be bypassed by casing.
--   2. Allows dv_student_accounts.email to be nullable (for matric + password
--      registration without mandatory email) while keeping case-insensitive
--      uniqueness for all non-empty email addresses.
--   3. Adds public.dv_registration_failures for aggregate failure analytics
--      (stores masked matriculation numbers only — never plaintext passwords).
--   4. Enables strict RLS on dv_registration_failures (service-role only).
--   5. Adds transactional student account registration RPC enforcing unique
--      official student links and duplicate prevention inside PostgreSQL.
-- ============================================================================

-- 1. Enforce case-insensitive uniqueness of matriculation numbers in official register
CREATE UNIQUE INDEX IF NOT EXISTS idx_dv_students_matric_upper
  ON public.dv_students (UPPER(trim(matric_number)));

-- 2. Allow optional email on simplified student accounts (keep uniqueness for populated emails)
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'dv_student_accounts'
      AND column_name = 'email'
  ) THEN
    ALTER TABLE public.dv_student_accounts
      ALTER COLUMN email DROP NOT NULL;

    -- Drop inline unnamed unique constraint if present so partial unique index governs empty/null emails
    IF EXISTS (
      SELECT 1 FROM pg_constraint
      WHERE conrelid = 'public.dv_student_accounts'::regclass
        AND conname = 'dv_student_accounts_email_key'
    ) THEN
      ALTER TABLE public.dv_student_accounts
        DROP CONSTRAINT dv_student_accounts_email_key;
    END IF;
  END IF;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS idx_dv_student_accounts_email_lower_nonempty
  ON public.dv_student_accounts (LOWER(trim(email)))
  WHERE email IS NOT NULL AND length(trim(email)) > 0;

-- Ensure strictly ONE student account per official student ID
CREATE UNIQUE INDEX IF NOT EXISTS idx_dv_student_accounts_one_per_student
  ON public.dv_student_accounts (student_id);

-- 3. Registration failure analytics (no plaintext passwords or sensitive PII)
CREATE TABLE IF NOT EXISTS public.dv_registration_failures (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  masked_matric TEXT NOT NULL,
  reason TEXT NOT NULL CHECK (
    reason IN (
      'not_found',
      'name_mismatch',
      'inactive_record',
      'ineligible_record',
      'already_registered',
      'invalid_format',
      'rate_limited'
    )
  ),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_dv_registration_failures_created
  ON public.dv_registration_failures (created_at DESC);

ALTER TABLE public.dv_registration_failures ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.dv_registration_failures FROM anon, authenticated;

-- 4. Duplicate matriculation number report table (populated during admin CSV imports)
CREATE TABLE IF NOT EXISTS public.dv_duplicate_matric_reports (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  matric_number TEXT NOT NULL,
  source TEXT NOT NULL CHECK (source IN ('csv_import_existing', 'csv_import_in_file', 'register_audit')),
  row_number INTEGER,
  detail TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_dv_duplicate_matric_created
  ON public.dv_duplicate_matric_reports (created_at DESC);

ALTER TABLE public.dv_duplicate_matric_reports ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.dv_duplicate_matric_reports FROM anon, authenticated;

-- 5. Transactional student account creation RPC (guards concurrent duplicate registrations)
CREATE OR REPLACE FUNCTION public.dv_register_student_account_atomic(
  p_account_id TEXT,
  p_student_id TEXT,
  p_email TEXT,
  p_phone TEXT,
  p_password_hash TEXT,
  p_password_salt TEXT
)
RETURNS TABLE (
  account_id TEXT,
  account_status TEXT
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_student RECORD;
  v_norm_email TEXT := NULLIF(LOWER(trim(COALESCE(p_email, ''))), '');
BEGIN
  -- Lock official student row to serialize concurrent registration requests
  SELECT * INTO v_student
  FROM public.dv_students s
  WHERE s.id = p_student_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'DV_NOT_FOUND: Student record not found in official register.';
  END IF;

  IF COALESCE(v_student.student_status, 'active') <> 'active' OR NOT COALESCE(v_student.is_eligible, false) THEN
    RAISE EXCEPTION 'DV_INACTIVE: Student record is not active or eligible for registration.';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.dv_student_accounts a
    WHERE a.student_id = p_student_id
  ) THEN
    RAISE EXCEPTION 'DV_ALREADY_REGISTERED: An account already exists for this student.'
      USING ERRCODE = '23505';
  END IF;

  IF v_norm_email IS NOT NULL AND EXISTS (
    SELECT 1 FROM public.dv_student_accounts a
    WHERE LOWER(trim(a.email)) = v_norm_email
  ) THEN
    RAISE EXCEPTION 'DV_EMAIL_IN_USE: An account with this email address already exists.'
      USING ERRCODE = '23505';
  END IF;

  INSERT INTO public.dv_student_accounts (
    id,
    student_id,
    email,
    phone,
    password_hash,
    password_salt,
    account_status,
    email_verified,
    phone_verified,
    approved_by_id,
    approved_at,
    updated_at
  ) VALUES (
    p_account_id,
    p_student_id,
    v_norm_email,
    NULLIF(trim(COALESCE(p_phone, '')), ''),
    p_password_hash,
    p_password_salt,
    'approved',
    false,
    false,
    'auto_register_verified',
    now(),
    now()
  );

  RETURN QUERY SELECT p_account_id, 'approved'::TEXT;
END;
$$;

REVOKE ALL ON FUNCTION public.dv_register_student_account_atomic(TEXT, TEXT, TEXT, TEXT, TEXT, TEXT) FROM anon, authenticated;
