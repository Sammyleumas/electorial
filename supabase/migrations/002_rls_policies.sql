-- ============================================================================
-- DEPT-VOTE: Migration 002 — Supabase Row Level Security (RLS) Policies
-- ============================================================================
-- Default-deny posture on every table. Public reads are strictly scoped to
-- non-PII, committee-published records only.
-- ============================================================================

DO $$
DECLARE
  tbl TEXT;
BEGIN
  FOR tbl IN
    SELECT unnest(ARRAY[
      'users','faculties','departments','students','elections',
      'election_departments','election_settings','positions',
      'candidate_applications','candidates','candidate_profiles',
      'candidate_documents','accreditations','biometric_references',
      'device_credentials','voting_credentials','voting_entitlements',
      'voter_participation','anonymous_ballots','ballot_selections',
      'results','result_publications','notifications','admin_roles',
      'admin_permissions','audit_logs','announcements'
    ])
  LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY;', tbl);
  END LOOP;
END $$;

-- Public read-only transparency tables (ZERO PII)
CREATE POLICY "public_read_faculties" ON public.faculties
  FOR SELECT USING (true);

CREATE POLICY "public_read_departments" ON public.departments
  FOR SELECT USING (true);

CREATE POLICY "public_read_elections" ON public.elections
  FOR SELECT USING (status <> 'draft');

CREATE POLICY "public_read_election_departments" ON public.election_departments
  FOR SELECT USING (true);

CREATE POLICY "public_read_positions" ON public.positions
  FOR SELECT USING (true);

CREATE POLICY "public_read_announcements" ON public.announcements
  FOR SELECT USING (is_published = true);

-- Only committee-approved AND published candidates are publicly readable
CREATE POLICY "public_read_published_candidates" ON public.candidates
  FOR SELECT USING (is_published = true);

CREATE POLICY "public_read_published_candidate_profiles" ON public.candidate_profiles
  FOR SELECT USING (
    EXISTS (
      SELECT 1 FROM public.candidates c
      WHERE c.id = candidate_profiles.candidate_id
        AND c.is_published = true
    )
  );

-- Published results are ONLY readable when formally authorized & published
CREATE POLICY "public_read_published_publications" ON public.result_publications
  FOR SELECT USING (published = true);

CREATE POLICY "public_read_published_results" ON public.results
  FOR SELECT USING (
    EXISTS (
      SELECT 1 FROM public.result_publications rp
      WHERE rp.election_id = results.election_id
        AND rp.published = true
    )
  );

-- Authenticated users can read only their own user profile & notifications
CREATE POLICY "self_read_user" ON public.users
  FOR SELECT USING (auth.uid() = id);

CREATE POLICY "self_read_notifications" ON public.notifications
  FOR SELECT USING (auth.uid() = user_id);

-- Applicants can read only their own candidate applications (never self-approve)
CREATE POLICY "self_read_applications" ON public.candidate_applications
  FOR SELECT USING (auth.uid() = applicant_user_id);

-- Students can view only their own participation receipt (never other voters)
CREATE POLICY "self_read_participation" ON public.voter_participation
  FOR SELECT USING (
    EXISTS (
      SELECT 1 FROM public.students s
      WHERE s.id = voter_participation.student_id
        AND s.user_id = auth.uid()
    )
  );

-- Anonymous ballots, ballot selections, voting credentials, biometric references,
-- audit logs, and device credentials have NO client-side SELECT/INSERT/UPDATE/DELETE
-- policies: they are strictly managed by server-side Express + SECURITY DEFINER RPCs.

-- Immutability guards: nobody can UPDATE or DELETE accepted ballots or audit logs
CREATE OR REPLACE FUNCTION public.prevent_mutation()
RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Records in table % are immutable and cannot be modified or deleted.', TG_TABLE_NAME;
END;
$$;

CREATE TRIGGER trg_immutable_anonymous_ballots
  BEFORE UPDATE OR DELETE ON public.anonymous_ballots
  FOR EACH ROW EXECUTE FUNCTION public.prevent_mutation();

CREATE TRIGGER trg_immutable_ballot_selections
  BEFORE UPDATE OR DELETE ON public.ballot_selections
  FOR EACH ROW EXECUTE FUNCTION public.prevent_mutation();

CREATE TRIGGER trg_immutable_audit_logs
  BEFORE UPDATE OR DELETE ON public.audit_logs
  FOR EACH ROW EXECUTE FUNCTION public.prevent_mutation();
