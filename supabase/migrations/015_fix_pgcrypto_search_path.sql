-- ============================================================================
-- Migration 015: Fix gen_random_bytes / digest lookup inside dv_submit_ballot_atomic
-- ============================================================================
-- Root cause:
--   On Supabase PostgreSQL, the `pgcrypto` extension lives in the `extensions`
--   schema. `dv_submit_ballot_atomic` previously set `search_path = public, pg_temp`,
--   causing ballot submission to fail with:
--     function gen_random_bytes(integer) does not exist
--
-- Fix (safe, idempotent, preserves all tables, votes, and immutability triggers):
--   1. Include `extensions` in `search_path`.
--   2. Use built-in `pg_catalog.gen_random_uuid()` and `pg_catalog.sha256(...)`
--      so receipt/ID generation and hashing work on every PostgreSQL 13+ / Supabase
--      instance regardless of which schema `pgcrypto` is installed in.
--   3. Keep exact receipt format (`DV-` + 16 uppercase hex chars) and exact
--      lowercase SHA-256 hex hash matching Node.js `crypto.createHash('sha256')`.
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS pgcrypto;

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
  --    Uses built-in pg_catalog functions (no dependency on pgcrypto schema path).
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

REVOKE ALL ON FUNCTION public.dv_submit_ballot_atomic(TEXT, TEXT, TEXT, JSONB, BOOLEAN, TEXT) FROM anon, authenticated;
