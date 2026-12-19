-- ============================================================================
-- Migration 012: Normalized Production Voting Tables & Atomic ACID Ballot RPC
-- ============================================================================
-- Non-destructive, standalone, idempotent migration compatible with 001–011.
-- Uses TEXT IDs matching ElectionEngine identifiers directly (zero UUID mismatch).
-- Preserves 011_engine_state_snapshots.sql and adds optimistic locking version.
--
-- Security guarantees enforced inside PostgreSQL:
--   1. One accepted ballot per eligible student per election via
--      UNIQUE (election_id, student_id) + SELECT ... FOR UPDATE row locking.
--   2. Idempotent network retries via UNIQUE (election_id, idempotency_key).
--   3. Strict ballot secrecy: dv_anonymous_ballots & dv_ballot_selections contain
--      ZERO student IDs, emails, matric numbers, auth tokens, or receipt codes.
--   4. 15-minute coarsened timestamp buckets on dv_anonymous_ballots.
--   5. Immutability: BEFORE UPDATE OR DELETE triggers reject any modification
--      or deletion of accepted ballots, selections, or participation records —
--      enforced even against service_role and administrators.
--   6. Aggregate-only tally RPC (dv_get_election_tally) so admin endpoints
--      never query individual ballot rows or selections.
--   7. RLS enabled with all privileges revoked from anon & authenticated.
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- 0. Add optimistic-concurrency version column to engine_state_snapshots (non-breaking)
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.tables
    WHERE table_schema = 'public' AND table_name = 'engine_state_snapshots'
  ) THEN
    ALTER TABLE public.engine_state_snapshots
      ADD COLUMN IF NOT EXISTS version BIGINT NOT NULL DEFAULT 1;
  END IF;
END $$;

-- 1. Official Student Register
CREATE TABLE IF NOT EXISTS public.dv_students (
  id TEXT PRIMARY KEY,
  matric_number TEXT NOT NULL UNIQUE,
  full_name TEXT NOT NULL,
  department_id TEXT NOT NULL,
  department_code TEXT NOT NULL,
  department_name TEXT NOT NULL,
  academic_level INTEGER NOT NULL CHECK (academic_level IN (100, 200, 300, 400, 500)),
  verified_email TEXT,
  verified_phone TEXT,
  student_status TEXT NOT NULL DEFAULT 'active',
  is_eligible BOOLEAN NOT NULL DEFAULT true,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_dv_students_dept_level
  ON public.dv_students (department_id, academic_level);

-- 2. Student Accounts & Admin Approval Gate
CREATE TABLE IF NOT EXISTS public.dv_student_accounts (
  id TEXT PRIMARY KEY,
  student_id TEXT NOT NULL UNIQUE REFERENCES public.dv_students(id) ON DELETE RESTRICT,
  email TEXT NOT NULL UNIQUE,
  phone TEXT,
  password_hash TEXT,
  password_salt TEXT,
  account_status TEXT NOT NULL CHECK (
    account_status IN (
      'unregistered',
      'registered',
      'pending_verification',
      'pending_admin_approval',
      'approved',
      'rejected',
      'suspended',
      'revoked'
    )
  ),
  email_verified BOOLEAN NOT NULL DEFAULT false,
  phone_verified BOOLEAN NOT NULL DEFAULT false,
  approved_by_id TEXT,
  approved_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_dv_student_accounts_status
  ON public.dv_student_accounts (account_status);

-- 3. Per-Election Voter Eligibility (separate from account approval)
CREATE TABLE IF NOT EXISTS public.dv_election_eligibility (
  election_id TEXT NOT NULL,
  student_id TEXT NOT NULL REFERENCES public.dv_students(id) ON DELETE RESTRICT,
  eligibility_status TEXT NOT NULL CHECK (
    eligibility_status IN ('eligible', 'ineligible', 'not_eligible', 'pending_review', 'excluded')
  ),
  exclusion_reason TEXT,
  evaluated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (election_id, student_id)
);

CREATE INDEX IF NOT EXISTS idx_dv_election_elig_status
  ON public.dv_election_eligibility (election_id, eligibility_status);

-- 4. Short-Lived Single-Use Ballot Authorization Tokens (NO selections stored)
CREATE TABLE IF NOT EXISTS public.dv_ballot_authorizations (
  token_hash TEXT PRIMARY KEY,
  election_id TEXT NOT NULL,
  student_id TEXT NOT NULL REFERENCES public.dv_students(id) ON DELETE RESTRICT,
  expires_at TIMESTAMPTZ NOT NULL,
  consumed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_dv_ballot_auth_lookup
  ON public.dv_ballot_authorizations (election_id, student_id)
  WHERE consumed_at IS NULL;

-- 5. Voter Participation Ledger (WHO voted — NEVER what they chose, NO ballot_id)
CREATE TABLE IF NOT EXISTS public.dv_voter_participation (
  id TEXT PRIMARY KEY,
  election_id TEXT NOT NULL,
  student_id TEXT NOT NULL REFERENCES public.dv_students(id) ON DELETE RESTRICT,
  department_id TEXT NOT NULL,
  department_code TEXT NOT NULL,
  academic_level INTEGER NOT NULL,
  idempotency_key TEXT NOT NULL,
  receipt_code TEXT NOT NULL UNIQUE,
  receipt_code_hash TEXT NOT NULL UNIQUE,
  voted_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (election_id, student_id),
  UNIQUE (election_id, idempotency_key)
);

CREATE INDEX IF NOT EXISTS idx_dv_participation_turnout
  ON public.dv_voter_participation (election_id, department_id, academic_level);

-- ============================================================================
-- DETACHED ANONYMOUS BALLOT DOMAIN
-- ZERO foreign keys or columns linking to student_id, matric_number, email,
-- auth token, idempotency_key, or receipt_code.
-- ============================================================================

-- 6. Detached Anonymous Ballots (immutable, append-only)
CREATE TABLE IF NOT EXISTS public.dv_anonymous_ballots (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  election_id TEXT NOT NULL,
  submitted_bucket_at TIMESTAMPTZ NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_dv_anon_ballots_election
  ON public.dv_anonymous_ballots (election_id);

-- 7. Detached Ballot Selections (immutable, append-only)
CREATE TABLE IF NOT EXISTS public.dv_ballot_selections (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  ballot_id UUID NOT NULL REFERENCES public.dv_anonymous_ballots(id) ON DELETE RESTRICT,
  election_id TEXT NOT NULL,
  position_id TEXT NOT NULL,
  candidate_id TEXT,
  choice_type TEXT NOT NULL CHECK (choice_type IN ('candidate', 'yes', 'no', 'abstain')),
  UNIQUE (ballot_id, position_id),
  CHECK (
    (choice_type IN ('candidate', 'yes', 'no') AND candidate_id IS NOT NULL AND length(trim(candidate_id)) > 0)
    OR (choice_type = 'abstain' AND candidate_id IS NULL)
  )
);

CREATE INDEX IF NOT EXISTS idx_dv_ballot_sel_tally
  ON public.dv_ballot_selections (election_id, position_id, candidate_id, choice_type);

-- ============================================================================
-- IMMUTABILITY TRIGGERS (enforced even against service_role & administrators)
-- ============================================================================
CREATE OR REPLACE FUNCTION public.dv_prevent_ballot_mutation()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'Records in table % are immutable and cannot be modified or deleted.', TG_TABLE_NAME
    USING ERRCODE = '42501';
END;
$$;

DROP TRIGGER IF EXISTS trg_dv_immutable_participation ON public.dv_voter_participation;
CREATE TRIGGER trg_dv_immutable_participation
  BEFORE UPDATE OR DELETE ON public.dv_voter_participation
  FOR EACH ROW EXECUTE FUNCTION public.dv_prevent_ballot_mutation();

DROP TRIGGER IF EXISTS trg_dv_immutable_anonymous_ballots ON public.dv_anonymous_ballots;
CREATE TRIGGER trg_dv_immutable_anonymous_ballots
  BEFORE UPDATE OR DELETE ON public.dv_anonymous_ballots
  FOR EACH ROW EXECUTE FUNCTION public.dv_prevent_ballot_mutation();

DROP TRIGGER IF EXISTS trg_dv_immutable_ballot_selections ON public.dv_ballot_selections;
CREATE TRIGGER trg_dv_immutable_ballot_selections
  BEFORE UPDATE OR DELETE ON public.dv_ballot_selections
  FOR EACH ROW EXECUTE FUNCTION public.dv_prevent_ballot_mutation();

-- ============================================================================
-- STRICT ROW LEVEL SECURITY (service-role backend only)
-- ============================================================================
ALTER TABLE public.dv_students ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.dv_student_accounts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.dv_election_eligibility ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.dv_ballot_authorizations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.dv_voter_participation ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.dv_anonymous_ballots ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.dv_ballot_selections ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.dv_students FROM anon, authenticated;
REVOKE ALL ON TABLE public.dv_student_accounts FROM anon, authenticated;
REVOKE ALL ON TABLE public.dv_election_eligibility FROM anon, authenticated;
REVOKE ALL ON TABLE public.dv_ballot_authorizations FROM anon, authenticated;
REVOKE ALL ON TABLE public.dv_voter_participation FROM anon, authenticated;
REVOKE ALL ON TABLE public.dv_anonymous_ballots FROM anon, authenticated;
REVOKE ALL ON TABLE public.dv_ballot_selections FROM anon, authenticated;

-- ============================================================================
-- ATOMIC BALLOT SUBMISSION RPC (single ACID transaction + row locks)
-- ============================================================================
CREATE OR REPLACE FUNCTION public.dv_submit_ballot_atomic(
  p_election_id TEXT,
  p_student_id TEXT,
  p_idempotency_key TEXT,
  p_selections JSONB,
  p_election_is_open BOOLEAN,
  p_auth_token_hash TEXT DEFAULT NULL
)
RETURNS TABLE (
  receipt_code TEXT,
  voted_at TIMESTAMPTZ,
  was_duplicate_retry BOOLEAN
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions, pg_temp
AS $$
DECLARE
  v_existing RECORD;
  v_student RECORD;
  v_account RECORD;
  v_elig RECORD;
  v_auth RECORD;
  v_receipt TEXT;
  v_receipt_hash TEXT;
  v_voted_at TIMESTAMPTZ := now();
  v_bucket TIMESTAMPTZ;
  v_ballot_id UUID;
  v_item JSONB;
  v_pos_id TEXT;
  v_cand_id TEXT;
  v_choice TEXT;
BEGIN
  IF p_election_id IS NULL OR length(trim(p_election_id)) = 0 THEN
    RAISE EXCEPTION 'DV_INVALID: Election ID is required.';
  END IF;
  IF p_student_id IS NULL OR length(trim(p_student_id)) = 0 THEN
    RAISE EXCEPTION 'DV_INVALID: Student ID is required.';
  END IF;
  IF p_idempotency_key IS NULL OR length(trim(p_idempotency_key)) < 8 THEN
    RAISE EXCEPTION 'DV_INVALID: Valid idempotency key is required.';
  END IF;

  -- 1. Lock student's eligibility row FIRST to serialize concurrent submissions
  --    across all parallel serverless instances.
  SELECT * INTO v_elig
  FROM public.dv_election_eligibility e
  WHERE e.election_id = p_election_id
    AND e.student_id = p_student_id
  FOR UPDATE;

  -- 2. Check idempotent retry inside the lock so simultaneous retries converge safely
  SELECT vp.receipt_code, vp.voted_at
  INTO v_existing
  FROM public.dv_voter_participation vp
  WHERE vp.election_id = p_election_id
    AND vp.student_id = p_student_id
    AND vp.idempotency_key = p_idempotency_key;

  IF FOUND THEN
    RETURN QUERY SELECT v_existing.receipt_code, v_existing.voted_at, true;
    RETURN;
  END IF;

  -- 3. Check duplicate vote with a DIFFERENT idempotency key
  IF EXISTS (
    SELECT 1 FROM public.dv_voter_participation vp
    WHERE vp.election_id = p_election_id
      AND vp.student_id = p_student_id
  ) THEN
    RAISE EXCEPTION 'DV_ALREADY_VOTED: A ballot has already been recorded for this student in this election.'
      USING ERRCODE = '23505';
  END IF;

  -- 4. Verify manual admin voting-open gate
  IF NOT COALESCE(p_election_is_open, false) THEN
    RAISE EXCEPTION 'DV_CLOSED: Voting is not currently open for this election.';
  END IF;

  -- 5. Verify official student record, approved account, and per-election eligibility
  SELECT * INTO v_student
  FROM public.dv_students s
  WHERE s.id = p_student_id;

  IF NOT FOUND OR NOT v_student.is_eligible THEN
    RAISE EXCEPTION 'DV_INELIGIBLE: Student is not eligible on the official register.';
  END IF;

  SELECT * INTO v_account
  FROM public.dv_student_accounts a
  WHERE a.student_id = p_student_id;

  IF NOT FOUND OR v_account.account_status <> 'approved' THEN
    RAISE EXCEPTION 'DV_NOT_APPROVED: Student account must be approved by an administrator before voting.';
  END IF;

  IF NOT FOUND OR v_elig.eligibility_status IS NULL OR v_elig.eligibility_status <> 'eligible' THEN
    RAISE EXCEPTION 'DV_INELIGIBLE: Student is not marked eligible for this election.';
  END IF;

  -- 6. Validate and atomically consume single-use authorization token if provided
  IF p_auth_token_hash IS NOT NULL AND length(trim(p_auth_token_hash)) > 0 THEN
    SELECT * INTO v_auth
    FROM public.dv_ballot_authorizations ba
    WHERE ba.token_hash = p_auth_token_hash
      AND ba.election_id = p_election_id
    FOR UPDATE;

    IF NOT FOUND OR v_auth.student_id <> p_student_id THEN
      RAISE EXCEPTION 'DV_TOKEN_INVALID: Invalid or unauthorized voting authorization token.';
    END IF;
    IF v_auth.consumed_at IS NOT NULL THEN
      RAISE EXCEPTION 'DV_TOKEN_USED: This single-use voting authorization token has already been used.';
    END IF;
    IF v_auth.expires_at < v_voted_at THEN
      RAISE EXCEPTION 'DV_TOKEN_EXPIRED: Your voting authorization expired. Refresh the ballot screen.';
    END IF;

    UPDATE public.dv_ballot_authorizations
    SET consumed_at = v_voted_at
    WHERE token_hash = v_auth.token_hash;
  END IF;

  -- 7. Validate selections array
  IF p_selections IS NULL OR jsonb_typeof(p_selections) <> 'array' OR jsonb_array_length(p_selections) = 0 THEN
    RAISE EXCEPTION 'DV_INVALID: At least one ballot selection is required.';
  END IF;

  -- 8. Record voter participation (WHO voted — zero candidate selections or ballot_id)
  v_receipt := 'DV-' || upper(
    substr(replace(pg_catalog.gen_random_uuid()::text, '-', ''), 1, 12) ||
    substr(replace(pg_catalog.gen_random_uuid()::text, '-', ''), 1, 4)
  );
  v_receipt_hash := encode(pg_catalog.sha256(convert_to(v_receipt, 'UTF8')), 'hex');

  INSERT INTO public.dv_voter_participation (
    id,
    election_id,
    student_id,
    department_id,
    department_code,
    academic_level,
    idempotency_key,
    receipt_code,
    receipt_code_hash,
    voted_at
  ) VALUES (
    'vp_' ||
      substr(replace(pg_catalog.gen_random_uuid()::text, '-', ''), 1, 12) ||
      substr(replace(pg_catalog.gen_random_uuid()::text, '-', ''), 1, 4),
    p_election_id,
    p_student_id,
    v_student.department_id,
    v_student.department_code,
    v_student.academic_level,
    p_idempotency_key,
    v_receipt,
    v_receipt_hash,
    v_voted_at
  );

  -- 9. Insert DETACHED anonymous ballot (15-min coarsened timestamp, ZERO voter link)
  v_bucket := to_timestamp(floor(extract(epoch FROM v_voted_at) / 900) * 900);

  INSERT INTO public.dv_anonymous_ballots (election_id, submitted_bucket_at)
  VALUES (p_election_id, v_bucket)
  RETURNING id INTO v_ballot_id;

  -- 10. Insert detached selections (UNIQUE(ballot_id, position_id) prevents duplicates)
  FOR v_item IN SELECT * FROM jsonb_array_elements(p_selections)
  LOOP
    v_pos_id := trim(COALESCE(v_item->>'positionId', ''));
    v_choice := trim(COALESCE(v_item->>'choiceType', ''));
    v_cand_id := NULLIF(trim(COALESCE(v_item->>'candidateId', '')), '');

    IF length(v_pos_id) = 0 THEN
      RAISE EXCEPTION 'DV_INVALID: Every ballot selection must specify a positionId.';
    END IF;

    INSERT INTO public.dv_ballot_selections (
      ballot_id, election_id, position_id, candidate_id, choice_type
    ) VALUES (
      v_ballot_id, p_election_id, v_pos_id, v_cand_id, v_choice
    );
  END LOOP;

  RETURN QUERY SELECT v_receipt, v_voted_at, false;
END;
$$;

-- ============================================================================
-- AGGREGATE-ONLY TALLY RPC (admins NEVER read individual ballot rows)
-- ============================================================================
CREATE OR REPLACE FUNCTION public.dv_get_election_tally(p_election_id TEXT)
RETURNS TABLE (
  position_id TEXT,
  candidate_id TEXT,
  choice_type TEXT,
  selection_count BIGINT,
  total_ballots BIGINT
)
LANGUAGE sql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  WITH ballot_total AS (
    SELECT count(*)::BIGINT AS cnt
    FROM public.dv_anonymous_ballots
    WHERE election_id = p_election_id
  )
  SELECT
    bs.position_id,
    bs.candidate_id,
    bs.choice_type,
    count(*)::BIGINT AS selection_count,
    bt.cnt AS total_ballots
  FROM public.dv_ballot_selections bs
  CROSS JOIN ballot_total bt
  WHERE bs.election_id = p_election_id
  GROUP BY bs.position_id, bs.candidate_id, bs.choice_type, bt.cnt;
$$;

-- ============================================================================
-- AGGREGATE-ONLY TURNOUT RPC (zero PII, zero vote tallies)
-- ============================================================================
CREATE OR REPLACE FUNCTION public.dv_get_election_turnout(p_election_id TEXT)
RETURNS TABLE (
  department_id TEXT,
  department_code TEXT,
  academic_level INTEGER,
  voted_count BIGINT
)
LANGUAGE sql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT
    vp.department_id,
    vp.department_code,
    vp.academic_level,
    count(*)::BIGINT AS voted_count
  FROM public.dv_voter_participation vp
  WHERE vp.election_id = p_election_id
  GROUP BY vp.department_id, vp.department_code, vp.academic_level;
$$;

-- ============================================================================
-- ZERO-PII PUBLIC RECEIPT VERIFIER RPC (matches by SHA-256 hash only)
-- ============================================================================
CREATE OR REPLACE FUNCTION public.dv_verify_ballot_receipt(
  p_receipt_code_hash TEXT,
  p_election_id TEXT DEFAULT NULL
)
RETURNS TABLE (
  election_id TEXT,
  voted_at_bucket TIMESTAMPTZ
)
LANGUAGE sql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT
    vp.election_id,
    to_timestamp(floor(extract(epoch FROM vp.voted_at) / 900) * 900) AS voted_at_bucket
  FROM public.dv_voter_participation vp
  WHERE vp.receipt_code_hash = p_receipt_code_hash
    AND (p_election_id IS NULL OR vp.election_id = p_election_id)
  LIMIT 1;
$$;

REVOKE ALL ON FUNCTION public.dv_submit_ballot_atomic(TEXT, TEXT, TEXT, JSONB, BOOLEAN, TEXT) FROM anon, authenticated;
REVOKE ALL ON FUNCTION public.dv_get_election_tally(TEXT) FROM anon, authenticated;
REVOKE ALL ON FUNCTION public.dv_get_election_turnout(TEXT) FROM anon, authenticated;
REVOKE ALL ON FUNCTION public.dv_verify_ballot_receipt(TEXT, TEXT) FROM anon, authenticated;

-- ============================================================================
-- SAFE ROLLBACK STRATEGY (DO NOT RUN UNLESS REVERTING)
-- 1. Set environment variable DEPT_VOTE_NORMALIZED_DB="false" in Vercel/server
--    to return immediately to engine_state_snapshots without dropping data.
-- 2. All accepted votes remain safely preserved in dv_voter_participation,
--    dv_anonymous_ballots, and dv_ballot_selections for audit reconciliation.
-- ============================================================================
