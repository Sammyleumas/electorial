-- ============================================================================
-- DEPT-VOTE Phase 3 Migration: Candidate Registration, Revisions, Reviews,
-- Separate Publication, Candidate List Snapshots & Private Draft Photo Bucket
-- Additive only — preserves all Phase 1 & Phase 2 tables and constraints.
-- ============================================================================

-- 1. Extend candidate_applications with structured Phase 3 workflow columns
ALTER TABLE public.candidate_applications
  ADD COLUMN IF NOT EXISTS application_reference TEXT UNIQUE,
  ADD COLUMN IF NOT EXISTS educational_background TEXT,
  ADD COLUMN IF NOT EXISTS previous_responsibilities TEXT,
  ADD COLUMN IF NOT EXISTS achievements JSONB NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS campaign_statement TEXT,
  ADD COLUMN IF NOT EXISTS manifesto_sections JSONB NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS photo_position JSONB NOT NULL DEFAULT '{"x":50,"y":50,"zoom":1}'::jsonb,
  ADD COLUMN IF NOT EXISTS declaration_accepted BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS declaration_accepted_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS correction_requested BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS correction_feedback TEXT,
  ADD COLUMN IF NOT EXISTS correction_requested_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS completeness_flagged BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS completeness_flag_note TEXT,
  ADD COLUMN IF NOT EXISTS revision_count INTEGER NOT NULL DEFAULT 0;

CREATE INDEX IF NOT EXISTS idx_cand_apps_reference
  ON public.candidate_applications(application_reference);

CREATE INDEX IF NOT EXISTS idx_cand_apps_submitted_at
  ON public.candidate_applications(election_id, submitted_at DESC);

-- Prevent duplicate active applications per student/position/election while allowing re-apply after withdrawal
ALTER TABLE public.candidate_applications
  DROP CONSTRAINT IF EXISTS candidate_applications_election_id_position_id_student_id_key;

CREATE UNIQUE INDEX IF NOT EXISTS uq_cand_apps_active_per_position
  ON public.candidate_applications(election_id, position_id, student_id)
  WHERE status <> 'withdrawn';

-- 2. Immutable candidate_application_revisions (preserves original & revised versions)
CREATE TABLE IF NOT EXISTS public.candidate_application_revisions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  application_id UUID NOT NULL REFERENCES public.candidate_applications(id) ON DELETE CASCADE,
  revision_number INTEGER NOT NULL,
  change_summary TEXT NOT NULL DEFAULT 'Application submission',
  submitted_by_user_id UUID REFERENCES public.users(id) ON DELETE SET NULL,
  submitted_by_label TEXT NOT NULL,
  snapshot JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (application_id, revision_number)
);

CREATE INDEX IF NOT EXISTS idx_cand_revisions_app
  ON public.candidate_application_revisions(application_id, revision_number DESC);

-- 3. Immutable candidate_review_records (strictly separates internal_note from candidate_feedback)
CREATE TABLE IF NOT EXISTS public.candidate_review_records (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  application_id UUID NOT NULL REFERENCES public.candidate_applications(id) ON DELETE CASCADE,
  election_id UUID NOT NULL REFERENCES public.elections(id) ON DELETE CASCADE,
  reviewer_user_id UUID REFERENCES public.users(id) ON DELETE SET NULL,
  reviewer_name TEXT NOT NULL,
  reviewer_role TEXT NOT NULL,
  action TEXT NOT NULL CHECK (action IN (
    'submitted',
    'revised',
    'pending_review',
    'flag_incomplete',
    'internal_note',
    'request_correction',
    'approved',
    'rejected',
    'disqualified',
    'withdrawn',
    'published',
    'unpublished'
  )),
  previous_status TEXT,
  new_status TEXT,
  candidate_feedback TEXT,
  internal_note TEXT,
  is_visible_to_candidate BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_cand_reviews_app
  ON public.candidate_review_records(application_id, created_at DESC);

-- 4. Immutable candidate_list_snapshots (recorded whenever Chairperson locks the list)
CREATE TABLE IF NOT EXISTS public.candidate_list_snapshots (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  election_id UUID NOT NULL REFERENCES public.elections(id) ON DELETE CASCADE,
  snapshot_version INTEGER NOT NULL,
  locked_by_user_id UUID REFERENCES public.users(id) ON DELETE SET NULL,
  locked_by_name TEXT NOT NULL,
  total_approved INTEGER NOT NULL,
  total_published INTEGER NOT NULL,
  snapshot_hash TEXT NOT NULL,
  positions_payload JSONB NOT NULL,
  notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (election_id, snapshot_version)
);

CREATE INDEX IF NOT EXISTS idx_cand_snapshots_election
  ON public.candidate_list_snapshots(election_id, snapshot_version DESC);

-- 5. Immutability guards preventing silent deletion/alteration of revision, review, and snapshot history
CREATE OR REPLACE FUNCTION public.prevent_candidate_history_mutation()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'Candidate workflow history tables are append-only and cannot be modified or deleted.';
END;
$$;

DROP TRIGGER IF EXISTS trg_immutable_cand_revisions ON public.candidate_application_revisions;
CREATE TRIGGER trg_immutable_cand_revisions
  BEFORE UPDATE OR DELETE ON public.candidate_application_revisions
  FOR EACH ROW EXECUTE FUNCTION public.prevent_candidate_history_mutation();

DROP TRIGGER IF EXISTS trg_immutable_cand_reviews ON public.candidate_review_records;
CREATE TRIGGER trg_immutable_cand_reviews
  BEFORE UPDATE OR DELETE ON public.candidate_review_records
  FOR EACH ROW EXECUTE FUNCTION public.prevent_candidate_history_mutation();

DROP TRIGGER IF EXISTS trg_immutable_cand_snapshots ON public.candidate_list_snapshots;
CREATE TRIGGER trg_immutable_cand_snapshots
  BEFORE UPDATE OR DELETE ON public.candidate_list_snapshots
  FOR EACH ROW EXECUTE FUNCTION public.prevent_candidate_history_mutation();

-- 6. Row-Level Security (RLS) for new Phase 3 tables
ALTER TABLE public.candidate_application_revisions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.candidate_review_records ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.candidate_list_snapshots ENABLE ROW LEVEL SECURITY;

-- Candidates can read ONLY their own application revisions
DROP POLICY IF EXISTS "cand_revisions_owner_read" ON public.candidate_application_revisions;
CREATE POLICY "cand_revisions_owner_read"
  ON public.candidate_application_revisions FOR SELECT
  USING (
    EXISTS (
      SELECT 1 FROM public.candidate_applications ca
      WHERE ca.id = application_id
        AND ca.applicant_user_id = auth.uid()
    )
  );

-- Candidates can read ONLY candidate-visible review records for their own applications (internal notes excluded by server projection)
DROP POLICY IF EXISTS "cand_reviews_owner_read_visible" ON public.candidate_review_records;
CREATE POLICY "cand_reviews_owner_read_visible"
  ON public.candidate_review_records FOR SELECT
  USING (
    is_visible_to_candidate = true
    AND internal_note IS NULL
    AND EXISTS (
      SELECT 1 FROM public.candidate_applications ca
      WHERE ca.id = application_id
        AND ca.applicant_user_id = auth.uid()
    )
  );

-- Authorized officers manage reviews/revisions/snapshots via server-side service role (RBAC enforced in API)
-- No direct public access to candidate_list_snapshots
DROP POLICY IF EXISTS "cand_snapshots_deny_public" ON public.candidate_list_snapshots;
CREATE POLICY "cand_snapshots_deny_public"
  ON public.candidate_list_snapshots FOR SELECT
  USING (false);

-- 7. Private Storage bucket for draft/pending candidate passport photographs
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'candidate-draft-photos',
  'candidate-draft-photos',
  false,
  2097152, -- 2 MB
  ARRAY['image/jpeg', 'image/png', 'image/webp']
)
ON CONFLICT (id) DO UPDATE SET
  public = false,
  file_size_limit = 2097152,
  allowed_mime_types = ARRAY['image/jpeg', 'image/png', 'image/webp'];

-- Ensure public candidate-portraits bucket enforces image-only MIME types & 2 MB cap
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'candidate-portraits',
  'candidate-portraits',
  true,
  2097152,
  ARRAY['image/jpeg', 'image/png', 'image/webp']
)
ON CONFLICT (id) DO UPDATE SET
  public = true,
  file_size_limit = 2097152,
  allowed_mime_types = ARRAY['image/jpeg', 'image/png', 'image/webp'];

-- Restrict candidate-draft-photos so authenticated students may only upload/read inside their own folder ({auth.uid()}/*)
DROP POLICY IF EXISTS "draft_photos_owner_insert" ON storage.objects;
CREATE POLICY "draft_photos_owner_insert"
  ON storage.objects FOR INSERT
  WITH CHECK (
    bucket_id = 'candidate-draft-photos'
    AND auth.role() = 'authenticated'
    AND (storage.foldername(name))[1] = auth.uid()::text
  );

DROP POLICY IF EXISTS "draft_photos_owner_select" ON storage.objects;
CREATE POLICY "draft_photos_owner_select"
  ON storage.objects FOR SELECT
  USING (
    bucket_id = 'candidate-draft-photos'
    AND auth.role() = 'authenticated'
    AND (storage.foldername(name))[1] = auth.uid()::text
  );

DROP POLICY IF EXISTS "draft_photos_owner_update" ON storage.objects;
CREATE POLICY "draft_photos_owner_update"
  ON storage.objects FOR UPDATE
  USING (
    bucket_id = 'candidate-draft-photos'
    AND auth.role() = 'authenticated'
    AND (storage.foldername(name))[1] = auth.uid()::text
  );
