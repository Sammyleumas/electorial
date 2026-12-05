-- ============================================================================
-- DEPT-VOTE: Migration 008 — Administrator-Controlled Student Approval
-- ============================================================================
-- Non-destructive transition from facial/biometric verification & voting access
-- codes to official register matching, administrator approval, password/OTP
-- authentication, separated eligibility statuses, and anonymous ballot tokens.
--
-- IMPORTANT:
-- - Does NOT delete existing election, student, candidate, or audit data.
-- - Marks obsolete biometric / voting-code tables as DEPRECATED rather than
--   blindly dropping them (see bottom of file for controlled retention/purge).
-- ============================================================================

-- 1. Enumerations for strictly separated statuses (Section 9)
DO $$ BEGIN
  CREATE TYPE public.student_account_status AS ENUM (
    'unregistered',
    'registered',
    'pending_verification',
    'pending_admin_approval',
    'approved',
    'rejected',
    'suspended',
    'revoked'
  );
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE public.register_match_status AS ENUM (
    'exact_match',
    'discrepancy_flagged',
    'manual_review'
  );
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE public.election_eligibility_status AS ENUM (
    'eligible',
    'ineligible',
    'pending_review',
    'excluded'
  );
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE public.voter_participation_status AS ENUM (
    'not_yet_voted',
    'vote_submitted',
    'participation_review'
  );
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- 2. Enrich official students register with academic_session & student_status
ALTER TABLE public.students
  ADD COLUMN IF NOT EXISTS academic_session TEXT NOT NULL DEFAULT '2025/2026',
  ADD COLUMN IF NOT EXISTS student_status TEXT NOT NULL DEFAULT 'active'
    CHECK (student_status IN ('active', 'deferred', 'graduated', 'withdrawn', 'suspended'));

-- 3. Individual Student Accounts (strictly ONE account per official student)
CREATE TABLE IF NOT EXISTS public.student_accounts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  student_id UUID NOT NULL UNIQUE REFERENCES public.students(id) ON DELETE RESTRICT,
  auth_user_id UUID UNIQUE,
  email TEXT NOT NULL,
  phone TEXT,
  email_verified BOOLEAN NOT NULL DEFAULT false,
  phone_verified BOOLEAN NOT NULL DEFAULT false,
  password_hash TEXT NOT NULL,
  password_salt TEXT NOT NULL,
  account_status public.student_account_status NOT NULL DEFAULT 'pending_admin_approval',
  register_match_status public.register_match_status NOT NULL DEFAULT 'exact_match',
  submitted_snapshot JSONB NOT NULL DEFAULT '{}'::jsonb,
  match_discrepancies JSONB NOT NULL DEFAULT '[]'::jsonb,
  assigned_reviewer_id UUID REFERENCES public.users(id) ON DELETE SET NULL,
  latest_decision_reason TEXT,
  approved_by UUID REFERENCES public.users(id) ON DELETE SET NULL,
  approved_at TIMESTAMPTZ,
  registered_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_student_accounts_email_lower
  ON public.student_accounts (LOWER(email));

CREATE INDEX IF NOT EXISTS idx_student_accounts_status
  ON public.student_accounts (account_status, register_match_status);

-- Enforce strictly ONE approved account per official student identity
CREATE UNIQUE INDEX IF NOT EXISTS idx_student_accounts_one_approved_per_student
  ON public.student_accounts (student_id)
  WHERE account_status = 'approved';

-- 4. Controlled Batch Approval Records (Section 5)
CREATE TABLE IF NOT EXISTS public.student_approval_batches (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  officer_id UUID NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
  officer_name TEXT NOT NULL,
  officer_role TEXT NOT NULL,
  total_reviewed INTEGER NOT NULL CHECK (total_reviewed >= 0),
  exact_match_count INTEGER NOT NULL CHECK (exact_match_count >= 0),
  approved_count INTEGER NOT NULL CHECK (approved_count >= 0),
  excluded_count INTEGER NOT NULL CHECK (excluded_count >= 0),
  departments_represented TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  confirmation_note TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 5. Immutable Append-Only Approval History (Section 4 & 15)
CREATE TABLE IF NOT EXISTS public.student_approval_history (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  student_account_id UUID NOT NULL REFERENCES public.student_accounts(id) ON DELETE RESTRICT,
  student_id UUID NOT NULL REFERENCES public.students(id) ON DELETE RESTRICT,
  officer_id UUID REFERENCES public.users(id) ON DELETE SET NULL,
  officer_name TEXT NOT NULL,
  officer_role TEXT NOT NULL,
  action TEXT NOT NULL CHECK (action IN (
    'registered',
    'email_verified',
    'phone_verified',
    'recommended_approve',
    'recommended_reject',
    'approved',
    'batch_approved',
    'rejected',
    'correction_requested',
    'suspended',
    'restored',
    'revoked',
    'password_reset'
  )),
  previous_status public.student_account_status NOT NULL,
  new_status public.student_account_status NOT NULL,
  reason TEXT NOT NULL,
  batch_id UUID REFERENCES public.student_approval_batches(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_student_approval_history_student
  ON public.student_approval_history (student_id, created_at DESC);

CREATE OR REPLACE FUNCTION public.prevent_approval_history_mutation()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'student_approval_history is immutable; silent modification or deletion is prohibited.';
END;
$$;

DROP TRIGGER IF EXISTS trg_immutable_student_approval_history ON public.student_approval_history;
CREATE TRIGGER trg_immutable_student_approval_history
  BEFORE UPDATE OR DELETE ON public.student_approval_history
  FOR EACH ROW EXECUTE FUNCTION public.prevent_approval_history_mutation();

-- 6. Student Correction Requests (students cannot edit official register fields directly)
CREATE TABLE IF NOT EXISTS public.student_correction_requests (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  student_id UUID NOT NULL REFERENCES public.students(id) ON DELETE RESTRICT,
  student_account_id UUID REFERENCES public.student_accounts(id) ON DELETE SET NULL,
  field_name TEXT NOT NULL CHECK (field_name IN ('full_name', 'department', 'academic_level', 'email', 'phone', 'student_status', 'other')),
  current_value TEXT NOT NULL,
  requested_value TEXT NOT NULL,
  supporting_note TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
  reviewed_by UUID REFERENCES public.users(id) ON DELETE SET NULL,
  reviewed_by_name TEXT,
  review_note TEXT,
  reviewed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_student_correction_requests_status
  ON public.student_correction_requests (status, created_at DESC);

-- 7. Separated Election-Specific Voter Eligibility & Participation Status (Section 9)
CREATE TABLE IF NOT EXISTS public.election_voter_eligibility (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  election_id UUID NOT NULL REFERENCES public.elections(id) ON DELETE CASCADE,
  student_id UUID NOT NULL REFERENCES public.students(id) ON DELETE RESTRICT,
  eligibility_status public.election_eligibility_status NOT NULL DEFAULT 'pending_review',
  participation_status public.voter_participation_status NOT NULL DEFAULT 'not_yet_voted',
  exclusion_reason TEXT,
  evaluated_by UUID REFERENCES public.users(id) ON DELETE SET NULL,
  evaluated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  voted_at TIMESTAMPTZ,
  UNIQUE (election_id, student_id)
);

CREATE INDEX IF NOT EXISTS idx_election_voter_eligibility_lookup
  ON public.election_voter_eligibility (election_id, eligibility_status, participation_status);

-- 8. Hashed OTP Challenges (email or SMS via Resend / Termii)
CREATE TABLE IF NOT EXISTS public.student_otp_challenges (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  student_account_id UUID NOT NULL REFERENCES public.student_accounts(id) ON DELETE CASCADE,
  channel TEXT NOT NULL CHECK (channel IN ('email', 'sms')),
  purpose TEXT NOT NULL CHECK (purpose IN ('verify_contact', 'login', 'password_recovery')),
  otp_hash TEXT NOT NULL,
  otp_salt TEXT NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  max_attempts INTEGER NOT NULL DEFAULT 5,
  expires_at TIMESTAMPTZ NOT NULL,
  consumed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_student_otp_active
  ON public.student_otp_challenges (student_account_id, purpose, expires_at)
  WHERE consumed_at IS NULL;

-- 9. Short-Lived Single-Use Anonymous Ballot Authorization Tokens (Section 12)
--    NOTE: Contains NO candidate selections. Consumed atomically when writing
--    an unlinked anonymous row to public.ballots (which holds ZERO student IDs).
CREATE TABLE IF NOT EXISTS public.anonymous_ballot_authorizations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  election_id UUID NOT NULL REFERENCES public.elections(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  expires_at TIMESTAMPTZ NOT NULL,
  consumed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 10. Row Level Security (Section 15)
ALTER TABLE public.student_accounts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.student_approval_batches ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.student_approval_history ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.student_correction_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.election_voter_eligibility ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.student_otp_challenges ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.anonymous_ballot_authorizations ENABLE ROW LEVEL SECURITY;

-- Students may ONLY read their own account, history, eligibility, and correction requests.
-- All mutations and OTP/token handling occur via authenticated server-side API routes.
DROP POLICY IF EXISTS "student_read_own_account" ON public.student_accounts;
CREATE POLICY "student_read_own_account" ON public.student_accounts
  FOR SELECT USING (auth.uid() IS NOT NULL AND auth_user_id = auth.uid());

DROP POLICY IF EXISTS "student_read_own_correction_requests" ON public.student_correction_requests;
CREATE POLICY "student_read_own_correction_requests" ON public.student_correction_requests
  FOR SELECT USING (
    auth.uid() IS NOT NULL AND EXISTS (
      SELECT 1 FROM public.student_accounts sa
      WHERE sa.student_id = student_correction_requests.student_id
        AND sa.auth_user_id = auth.uid()
    )
  );

DROP POLICY IF EXISTS "student_read_own_eligibility" ON public.election_voter_eligibility;
CREATE POLICY "student_read_own_eligibility" ON public.election_voter_eligibility
  FOR SELECT USING (
    auth.uid() IS NOT NULL AND EXISTS (
      SELECT 1 FROM public.student_accounts sa
      WHERE sa.student_id = election_voter_eligibility.student_id
        AND sa.auth_user_id = auth.uid()
    )
  );

-- 11. Safe Deprecation of Obsolete Biometric & Voting-Code Structures (Sections 7 & 8)
--     Do NOT blindly drop legacy tables in case historical audit logs exist.
--     After archiving/backing up and confirming zero dependency, run a scheduled
--     maintenance window to securely purge legacy rows before dropping tables.
DO $$ BEGIN
  IF to_regclass('public.biometric_references') IS NOT NULL THEN
    COMMENT ON TABLE public.biometric_references IS 'DEPRECATED by Migration 008 (biometric verification removed). Archive/backup before secure purge.';
  END IF;
  IF to_regclass('public.voting_credentials') IS NOT NULL THEN
    COMMENT ON TABLE public.voting_credentials IS 'DEPRECATED by Migration 008 (voting access codes removed). Archive/backup before secure purge.';
  END IF;
  IF to_regclass('public.facial_verification_sessions') IS NOT NULL THEN
    COMMENT ON TABLE public.facial_verification_sessions IS 'DEPRECATED by Migration 008 (facial verification removed).';
  END IF;
  IF to_regclass('public.facial_verification_results') IS NOT NULL THEN
    COMMENT ON TABLE public.facial_verification_results IS 'DEPRECATED by Migration 008 (facial verification removed).';
  END IF;
END $$;
