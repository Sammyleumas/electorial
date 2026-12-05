-- ============================================================================
-- DEPT-VOTE GLOBAL: Migration 005 — Multi-Tenant RLS & Tenant-Scoped Ballot RPC
-- ============================================================================
-- Enforces strict database-level tenant isolation using organization_id.
-- Platform owners do NOT receive automatic SELECT policies on anonymous ballots.
-- ============================================================================

DO $$
DECLARE
  tbl TEXT;
BEGIN
  FOR tbl IN
    SELECT unnest(ARRAY[
      'organizations','organization_settings','organization_roles',
      'organization_members','organization_domains','organizational_units',
      'organization_invitations','organization_verifications','voters',
      'platform_announcements','support_requests'
    ])
  LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY;', tbl);
  END LOOP;
END $$;

-- Helper functions for RLS membership checks
CREATE OR REPLACE FUNCTION public.is_org_member(p_org_id UUID)
RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.organization_members om
    WHERE om.organization_id = p_org_id
      AND om.user_id = auth.uid()
      AND om.is_active = true
  );
$$;

CREATE OR REPLACE FUNCTION public.has_org_role(p_org_id UUID, p_roles organization_role_type[])
RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.organization_members om
    WHERE om.organization_id = p_org_id
      AND om.user_id = auth.uid()
      AND om.is_active = true
      AND om.role = ANY(p_roles)
  );
$$;

-- Public read-only organization profiles (non-PII, active & public)
CREATE POLICY "public_read_organizations" ON public.organizations
  FOR SELECT USING (is_public = true AND is_active = true AND verification_status <> 'suspended');

CREATE POLICY "public_read_org_units" ON public.organizational_units
  FOR SELECT USING (
    EXISTS (
      SELECT 1 FROM public.organizations o
      WHERE o.id = organizational_units.organization_id
        AND o.is_public = true
        AND o.is_active = true
    )
  );

CREATE POLICY "public_read_platform_announcements" ON public.platform_announcements
  FOR SELECT USING (is_active = true);

-- Tenant-scoped member reads (Org A can NEVER read Org B)
CREATE POLICY "member_read_own_org_settings" ON public.organization_settings
  FOR SELECT USING (public.is_org_member(organization_id));

CREATE POLICY "member_read_own_memberships" ON public.organization_members
  FOR SELECT USING (user_id = auth.uid() OR public.is_org_member(organization_id));

CREATE POLICY "admin_read_org_voters" ON public.voters
  FOR SELECT USING (
    public.has_org_role(organization_id, ARRAY[
      'organization_owner','organization_admin','election_chairperson',
      'registration_officer','technical_officer','read_only_auditor'
    ]::organization_role_type[])
  );

CREATE POLICY "admin_read_org_invitations" ON public.organization_invitations
  FOR SELECT USING (
    public.has_org_role(organization_id, ARRAY[
      'organization_owner','organization_admin'
    ]::organization_role_type[])
  );

CREATE POLICY "admin_read_org_verifications" ON public.organization_verifications
  FOR SELECT USING (
    public.has_org_role(organization_id, ARRAY[
      'organization_owner','organization_admin'
    ]::organization_role_type[])
  );

-- Upgraded tenant-aware atomic ballot RPC preserving strict secrecy wall
CREATE OR REPLACE FUNCTION public.cast_ballot_atomic_v2(
  p_organization_id UUID,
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
  -- 1. Check idempotent retry scoped strictly to organization + election + voter
  SELECT vp.receipt_code, vp.voted_at
  INTO v_existing
  FROM public.voter_participation vp
  WHERE vp.organization_id = p_organization_id
    AND vp.election_id = p_election_id
    AND vp.student_id = p_student_id
    AND vp.idempotency_key = p_idempotency_key;

  IF FOUND THEN
    RETURN QUERY SELECT v_existing.receipt_code, v_existing.voted_at, true;
    RETURN;
  END IF;

  -- 2. Verify election belongs strictly to organization & is voting_open (UTC server clock)
  SELECT * INTO v_election
  FROM public.elections
  WHERE id = p_election_id AND organization_id = p_organization_id;

  IF NOT FOUND OR v_election.status <> 'voting_open' THEN
    RAISE EXCEPTION 'Voting is not currently open for this organization election.';
  END IF;

  IF now() < v_election.voting_opens_at OR now() > v_election.voting_closes_at THEN
    RAISE EXCEPTION 'Current server UTC time is outside the configured voting window.';
  END IF;

  -- 3. Row-lock entitlement strictly within tenant
  SELECT * INTO v_entitlement
  FROM public.voting_entitlements
  WHERE organization_id = p_organization_id
    AND election_id = p_election_id
    AND student_id = p_student_id
  FOR UPDATE;

  IF NOT FOUND OR NOT v_entitlement.can_vote THEN
    RAISE EXCEPTION 'Voter does not hold an active voting entitlement in this organization.';
  END IF;

  IF v_entitlement.consumed_at IS NOT NULL THEN
    RAISE EXCEPTION 'Duplicate submission rejected: ballot already recorded.';
  END IF;

  SELECT * INTO v_student
  FROM public.students
  WHERE id = p_student_id AND organization_id = p_organization_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Cross-tenant access denied: voter does not belong to this organization.';
  END IF;

  -- 4. Consume entitlement & record participation (NO selections)
  v_receipt := 'DV-' || upper(encode(gen_random_bytes(8), 'hex'));

  UPDATE public.voting_entitlements
  SET consumed_at = now(), updated_at = now()
  WHERE id = v_entitlement.id;

  INSERT INTO public.voter_participation (
    organization_id, election_id, student_id, department_id, academic_level, idempotency_key, receipt_code
  ) VALUES (
    p_organization_id, p_election_id, p_student_id, v_student.department_id, v_student.academic_level, p_idempotency_key, v_receipt
  );

  -- 5. Detached anonymous ballot (ONLY organization_id + election_id + coarsened bucket)
  v_bucket := to_timestamp(floor(extract(epoch FROM now()) / 900) * 900);

  INSERT INTO public.anonymous_ballots (organization_id, election_id, submitted_bucket_at)
  VALUES (p_organization_id, p_election_id, v_bucket)
  RETURNING id INTO v_ballot_id;

  FOR v_item IN SELECT * FROM jsonb_array_elements(p_selections)
  LOOP
    INSERT INTO public.ballot_selections (
      organization_id, ballot_id, election_id, position_id, candidate_id, choice_type
    ) VALUES (
      p_organization_id,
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
