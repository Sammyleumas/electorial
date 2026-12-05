-- ============================================================================
-- DEPT-VOTE: Migration 003 — Atomic Ballot Submission RPC & State Guards
-- ============================================================================
-- Executes inside a single serializable/row-locked transaction:
--   1. Validates trusted server clock & election status = 'voting_open'.
--   2. Handles idempotent network retries without creating duplicate ballots.
--   3. Locks voting_entitlement row (FOR UPDATE) to prevent race conditions.
--   4. Inserts voter_participation (receipt hash, NO selections).
--   5. Inserts detached anonymous_ballot (15-min coarsened timestamp) + selections.
-- ============================================================================

CREATE OR REPLACE FUNCTION public.cast_ballot_atomic(
  p_election_id UUID,
  p_student_id UUID,
  p_idempotency_key TEXT,
  p_selections JSONB
)
RETURNS TABLE (
  receipt_code TEXT,
  voted_at TIMESTAMPTZ,
  was_duplicate_retry BOOLEAN
)
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
  v_election RECORD;
  v_student RECORD;
  v_entitlement RECORD;
  v_existing RECORD;
  v_receipt TEXT;
  v_ballot_id UUID;
  v_bucket TIMESTAMPTZ;
  v_item JSONB;
BEGIN
  -- 1. Check for idempotent retry first
  SELECT vp.receipt_code, vp.voted_at
  INTO v_existing
  FROM public.voter_participation vp
  WHERE vp.election_id = p_election_id
    AND vp.student_id = p_student_id
    AND vp.idempotency_key = p_idempotency_key;

  IF FOUND THEN
    RETURN QUERY SELECT v_existing.receipt_code, v_existing.voted_at, true;
    RETURN;
  END IF;

  -- 2. Verify election is actively open using trusted PostgreSQL server clock
  SELECT * INTO v_election
  FROM public.elections
  WHERE id = p_election_id;

  IF NOT FOUND OR v_election.status <> 'voting_open' THEN
    RAISE EXCEPTION 'Voting is not currently open for this election.';
  END IF;

  IF now() < v_election.voting_opens_at OR now() > v_election.voting_closes_at THEN
    RAISE EXCEPTION 'Current server time is outside the configured voting window.';
  END IF;

  -- 3. Row-lock entitlement to serialize concurrent submissions
  SELECT * INTO v_entitlement
  FROM public.voting_entitlements
  WHERE election_id = p_election_id
    AND student_id = p_student_id
  FOR UPDATE;

  IF NOT FOUND OR NOT v_entitlement.can_vote THEN
    RAISE EXCEPTION 'Voter does not have an active voting entitlement.';
  END IF;

  IF v_entitlement.consumed_at IS NOT NULL THEN
    RAISE EXCEPTION 'A ballot has already been recorded for this voter.';
  END IF;

  SELECT * INTO v_student
  FROM public.students
  WHERE id = p_student_id;

  -- 4. Mark entitlement consumed & record participation (NO candidate selections)
  v_receipt := 'DV-' || upper(encode(gen_random_bytes(8), 'hex'));

  UPDATE public.voting_entitlements
  SET consumed_at = now(), updated_at = now()
  WHERE id = v_entitlement.id;

  INSERT INTO public.voter_participation (
    election_id, student_id, department_id, academic_level, idempotency_key, receipt_code
  ) VALUES (
    p_election_id, p_student_id, v_student.department_id, v_student.academic_level, p_idempotency_key, v_receipt
  );

  -- 5. Coarsen ballot timestamp to 15-minute bucket & store detached anonymous ballot
  v_bucket := to_timestamp(floor(extract(epoch FROM now()) / 900) * 900);

  INSERT INTO public.anonymous_ballots (election_id, submitted_bucket_at)
  VALUES (p_election_id, v_bucket)
  RETURNING id INTO v_ballot_id;

  FOR v_item IN SELECT * FROM jsonb_array_elements(p_selections)
  LOOP
    INSERT INTO public.ballot_selections (
      ballot_id, election_id, position_id, candidate_id, choice_type
    ) VALUES (
      v_ballot_id,
      p_election_id,
      (v_item->>'position_id')::UUID,
      NULLIF(v_item->>'candidate_id', '')::UUID,
      (v_item->>'choice_type')::ballot_choice_type
    );
  END LOOP;

  RETURN QUERY SELECT v_receipt, now(), false;
END;
$$;

-- Supabase Storage bucket policies reference (run once in Supabase SQL Editor)
-- Public bucket: candidate-portraits (committee-approved portraits only)
-- Private bucket: election-private-docs (nomination docs & manual recovery records)
INSERT INTO storage.buckets (id, name, public)
VALUES
  ('candidate-portraits', 'candidate-portraits', true),
  ('election-private-docs', 'election-private-docs', false)
ON CONFLICT (id) DO NOTHING;
