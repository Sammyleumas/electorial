-- ============================================================================
-- DEPT-VOTE: Migration 001 — Normalized 26-Table PostgreSQL Schema (Supabase)
-- ============================================================================
-- Strict separation between:
--   1. Identity, Governance & Entitlement Domain (PII)
--   2. Anonymous Ballot & Results Domain (NO FK to students/users/biometrics)
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- ----------------------------------------------------------------------------
-- ENUM TYPES
-- ----------------------------------------------------------------------------
CREATE TYPE election_status AS ENUM (
  'draft',
  'scheduled',
  'candidate_registration_open',
  'accreditation_open',
  'accreditation_closed',
  'ready_for_voting',
  'voting_open',
  'voting_closed',
  'results_under_review',
  'results_verified',
  'published'
);

CREATE TYPE candidate_application_status AS ENUM (
  'draft',
  'submitted',
  'pending_review',
  'approved',
  'rejected',
  'withdrawn',
  'disqualified'
);

CREATE TYPE accreditation_status AS ENUM (
  'not_accredited',
  'pending_verification',
  'verified',
  'accredited',
  'rejected',
  'suspended'
);

CREATE TYPE admin_role_type AS ENUM (
  'super_admin',
  'election_chairperson',
  'registration_officer',
  'candidate_officer',
  'technical_officer',
  'results_officer'
);

CREATE TYPE ballot_choice_type AS ENUM (
  'candidate',
  'yes',
  'no',
  'abstain'
);

CREATE TYPE notification_channel AS ENUM (
  'in_app',
  'email',
  'sms'
);

-- ============================================================================
-- SECTION A: IDENTITY, ORGANIZATION & GOVERNANCE DOMAIN
-- ============================================================================

-- 1. users (linked to Supabase auth.users.id)
CREATE TABLE public.users (
  id UUID PRIMARY KEY,
  email TEXT UNIQUE NOT NULL,
  full_name TEXT NOT NULL,
  phone TEXT,
  user_kind TEXT NOT NULL CHECK (user_kind IN ('student', 'candidate', 'admin')),
  is_active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 2. faculties (multi-faculty ready)
CREATE TABLE public.faculties (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  code TEXT UNIQUE NOT NULL,
  name TEXT NOT NULL,
  tagline TEXT NOT NULL DEFAULT 'Towards Indigenous Technological Advancement.',
  description TEXT,
  dean_name TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 3. departments
CREATE TABLE public.departments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  faculty_id UUID NOT NULL REFERENCES public.faculties(id) ON DELETE RESTRICT,
  code TEXT NOT NULL,
  name TEXT NOT NULL,
  hod_name TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (faculty_id, code)
);
CREATE INDEX idx_departments_faculty ON public.departments(faculty_id);

-- 4. students (official committee-imported student register)
CREATE TABLE public.students (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID UNIQUE REFERENCES public.users(id) ON DELETE SET NULL,
  faculty_id UUID NOT NULL REFERENCES public.faculties(id) ON DELETE RESTRICT,
  department_id UUID NOT NULL REFERENCES public.departments(id) ON DELETE RESTRICT,
  matric_number TEXT NOT NULL,
  full_name TEXT NOT NULL,
  academic_level INTEGER NOT NULL CHECK (academic_level IN (100, 200, 300, 400, 500, 600)),
  verified_email TEXT,
  verified_phone TEXT,
  is_eligible BOOLEAN NOT NULL DEFAULT true,
  import_batch_id TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (faculty_id, matric_number)
);
CREATE INDEX idx_students_dept_level ON public.students(department_id, academic_level);
CREATE INDEX idx_students_matric ON public.students(matric_number);

-- 5. elections
CREATE TABLE public.elections (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  faculty_id UUID NOT NULL REFERENCES public.faculties(id) ON DELETE RESTRICT,
  title TEXT NOT NULL,
  academic_session TEXT NOT NULL,
  description TEXT,
  guidelines TEXT,
  eligibility_rules TEXT,
  status election_status NOT NULL DEFAULT 'draft',
  candidate_reg_opens_at TIMESTAMPTZ NOT NULL,
  candidate_reg_closes_at TIMESTAMPTZ NOT NULL,
  candidate_approval_deadline_at TIMESTAMPTZ,
  accreditation_opens_at TIMESTAMPTZ NOT NULL,
  accreditation_closes_at TIMESTAMPTZ NOT NULL,
  voting_opens_at TIMESTAMPTZ NOT NULL,
  voting_closes_at TIMESTAMPTZ NOT NULL,
  candidate_list_locked BOOLEAN NOT NULL DEFAULT false,
  candidate_list_locked_at TIMESTAMPTZ,
  candidate_list_locked_by UUID REFERENCES public.users(id),
  created_by UUID REFERENCES public.users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_elections_faculty_status ON public.elections(faculty_id, status);

-- 6. election_departments
CREATE TABLE public.election_departments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  election_id UUID NOT NULL REFERENCES public.elections(id) ON DELETE CASCADE,
  department_id UUID NOT NULL REFERENCES public.departments(id) ON DELETE RESTRICT,
  UNIQUE (election_id, department_id)
);

-- 7. election_settings
CREATE TABLE public.election_settings (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  election_id UUID UNIQUE NOT NULL REFERENCES public.elections(id) ON DELETE CASCADE,
  allow_abstention BOOLEAN NOT NULL DEFAULT true,
  display_candidate_level BOOLEAN NOT NULL DEFAULT true,
  require_biometric_accreditation BOOLEAN NOT NULL DEFAULT true,
  require_biometric_voting BOOLEAN NOT NULL DEFAULT true,
  require_device_binding BOOLEAN NOT NULL DEFAULT true,
  max_code_attempts INTEGER NOT NULL DEFAULT 5 CHECK (max_code_attempts BETWEEN 1 AND 10),
  max_biometric_retries INTEGER NOT NULL DEFAULT 3 CHECK (max_biometric_retries BETWEEN 1 AND 10),
  biometric_retention_days INTEGER NOT NULL DEFAULT 30 CHECK (biometric_retention_days BETWEEN 7 AND 365),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 8. positions
CREATE TABLE public.positions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  election_id UUID NOT NULL REFERENCES public.elections(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  description TEXT,
  display_order INTEGER NOT NULL DEFAULT 0,
  min_level INTEGER NOT NULL DEFAULT 100,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (election_id, title)
);
CREATE INDEX idx_positions_election_order ON public.positions(election_id, display_order);

-- 9. candidate_applications (private review workflow)
CREATE TABLE public.candidate_applications (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  election_id UUID NOT NULL REFERENCES public.elections(id) ON DELETE CASCADE,
  position_id UUID NOT NULL REFERENCES public.positions(id) ON DELETE RESTRICT,
  student_id UUID NOT NULL REFERENCES public.students(id) ON DELETE RESTRICT,
  applicant_user_id UUID REFERENCES public.users(id) ON DELETE SET NULL,
  full_name TEXT NOT NULL,
  matric_number TEXT NOT NULL,
  faculty_id UUID NOT NULL REFERENCES public.faculties(id) ON DELETE RESTRICT,
  department_id UUID NOT NULL REFERENCES public.departments(id) ON DELETE RESTRICT,
  academic_level INTEGER NOT NULL,
  phone TEXT NOT NULL,
  email TEXT NOT NULL,
  photo_storage_path TEXT,
  biography TEXT NOT NULL,
  manifesto_summary TEXT,
  manifesto_full TEXT NOT NULL,
  proposed_plans JSONB NOT NULL DEFAULT '[]'::jsonb,
  leadership_experience TEXT,
  status candidate_application_status NOT NULL DEFAULT 'draft',
  review_reason TEXT,
  reviewed_by UUID REFERENCES public.users(id),
  reviewed_at TIMESTAMPTZ,
  submitted_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (election_id, position_id, student_id)
);
CREATE INDEX idx_cand_apps_election_status ON public.candidate_applications(election_id, status);

-- 10. candidates (approved candidates eligible for ballot)
CREATE TABLE public.candidates (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  election_id UUID NOT NULL REFERENCES public.elections(id) ON DELETE CASCADE,
  position_id UUID NOT NULL REFERENCES public.positions(id) ON DELETE RESTRICT,
  application_id UUID UNIQUE NOT NULL REFERENCES public.candidate_applications(id) ON DELETE RESTRICT,
  student_id UUID NOT NULL REFERENCES public.students(id) ON DELETE RESTRICT,
  ballot_order INTEGER NOT NULL DEFAULT 0,
  is_published BOOLEAN NOT NULL DEFAULT false,
  approved_by UUID REFERENCES public.users(id),
  approved_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (election_id, position_id, student_id)
);
CREATE INDEX idx_candidates_public ON public.candidates(election_id, position_id, is_published);

-- 11. candidate_profiles (sanitized public display — ZERO PII)
CREATE TABLE public.candidate_profiles (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  candidate_id UUID UNIQUE NOT NULL REFERENCES public.candidates(id) ON DELETE CASCADE,
  display_name TEXT NOT NULL,
  department_name TEXT NOT NULL,
  department_code TEXT NOT NULL,
  academic_level INTEGER,
  photo_public_url TEXT,
  short_biography TEXT NOT NULL,
  manifesto_intro TEXT NOT NULL,
  full_manifesto TEXT NOT NULL,
  leadership_experience TEXT,
  proposed_plans JSONB NOT NULL DEFAULT '[]'::jsonb,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 12. candidate_documents (private bucket references)
CREATE TABLE public.candidate_documents (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  application_id UUID NOT NULL REFERENCES public.candidate_applications(id) ON DELETE CASCADE,
  document_type TEXT NOT NULL,
  storage_path TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  file_size_bytes INTEGER NOT NULL,
  uploaded_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 13. accreditations
CREATE TABLE public.accreditations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  election_id UUID NOT NULL REFERENCES public.elections(id) ON DELETE CASCADE,
  student_id UUID NOT NULL REFERENCES public.students(id) ON DELETE RESTRICT,
  status accreditation_status NOT NULL DEFAULT 'not_accredited',
  ndpa_consent_accepted BOOLEAN NOT NULL DEFAULT false,
  ndpa_consent_at TIMESTAMPTZ,
  verification_method TEXT NOT NULL DEFAULT 'biometric',
  manual_recovery_reason TEXT,
  reviewed_by UUID REFERENCES public.users(id),
  accredited_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (election_id, student_id)
);
CREATE INDEX idx_accreditations_election_status ON public.accreditations(election_id, status);

-- 14. biometric_references (opaque provider tokens ONLY — isolated from ballots)
CREATE TABLE public.biometric_references (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  accreditation_id UUID UNIQUE NOT NULL REFERENCES public.accreditations(id) ON DELETE CASCADE,
  student_id UUID NOT NULL REFERENCES public.students(id) ON DELETE RESTRICT,
  provider_name TEXT NOT NULL,
  provider_reference_token TEXT NOT NULL,
  liveness_passed BOOLEAN NOT NULL DEFAULT false,
  liveness_confidence NUMERIC(5, 4),
  enrolled_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  retention_expires_at TIMESTAMPTZ NOT NULL,
  deleted_at TIMESTAMPTZ
);

-- 15. device_credentials
CREATE TABLE public.device_credentials (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  election_id UUID NOT NULL REFERENCES public.elections(id) ON DELETE CASCADE,
  student_id UUID NOT NULL REFERENCES public.students(id) ON DELETE RESTRICT,
  device_token_hash TEXT NOT NULL,
  device_label TEXT,
  is_active BOOLEAN NOT NULL DEFAULT true,
  revoked_reason TEXT,
  revoked_by UUID REFERENCES public.users(id),
  revoked_at TIMESTAMPTZ,
  registered_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_device_creds_active ON public.device_credentials(election_id, student_id, is_active);

-- 16. voting_credentials (cryptographic HASH ONLY — NEVER plaintext codes)
CREATE TABLE public.voting_credentials (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  election_id UUID NOT NULL REFERENCES public.elections(id) ON DELETE CASCADE,
  student_id UUID NOT NULL REFERENCES public.students(id) ON DELETE RESTRICT,
  code_hash TEXT NOT NULL,
  code_salt TEXT NOT NULL,
  is_active BOOLEAN NOT NULL DEFAULT true,
  failed_attempts INTEGER NOT NULL DEFAULT 0,
  locked_until TIMESTAMPTZ,
  issued_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  revoked_at TIMESTAMPTZ,
  revoked_by UUID REFERENCES public.users(id),
  revoke_reason TEXT,
  UNIQUE (election_id, code_hash)
);
CREATE INDEX idx_voting_creds_student ON public.voting_credentials(election_id, student_id, is_active);

-- 17. voting_entitlements (server-side authorization gate)
CREATE TABLE public.voting_entitlements (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  election_id UUID NOT NULL REFERENCES public.elections(id) ON DELETE CASCADE,
  student_id UUID NOT NULL REFERENCES public.students(id) ON DELETE RESTRICT,
  can_vote BOOLEAN NOT NULL DEFAULT false,
  biometric_verified_for_voting BOOLEAN NOT NULL DEFAULT false,
  biometric_retry_count INTEGER NOT NULL DEFAULT 0,
  consumed_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (election_id, student_id)
);

-- 18. voter_participation (records THAT student voted — NEVER what they chose)
CREATE TABLE public.voter_participation (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  election_id UUID NOT NULL REFERENCES public.elections(id) ON DELETE CASCADE,
  student_id UUID NOT NULL REFERENCES public.students(id) ON DELETE RESTRICT,
  department_id UUID NOT NULL REFERENCES public.departments(id) ON DELETE RESTRICT,
  academic_level INTEGER NOT NULL,
  idempotency_key TEXT NOT NULL,
  receipt_code TEXT UNIQUE NOT NULL,
  voted_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (election_id, student_id),
  UNIQUE (election_id, idempotency_key)
);
CREATE INDEX idx_voter_part_election_dept ON public.voter_participation(election_id, department_id);

-- ============================================================================
-- SECTION B: ANONYMOUS BALLOT & RESULTS DOMAIN
-- CRITICAL: ZERO foreign keys or columns referencing students, users, devices,
--           biometrics, matriculation numbers, or receipt codes.
-- ============================================================================

-- 19. anonymous_ballots (immutable, append-only)
CREATE TABLE public.anonymous_ballots (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  election_id UUID NOT NULL REFERENCES public.elections(id) ON DELETE RESTRICT,
  -- Rounded to 15-minute buckets to mitigate timing correlation
  submitted_bucket_at TIMESTAMPTZ NOT NULL
);
CREATE INDEX idx_anon_ballots_election ON public.anonymous_ballots(election_id);

-- 20. ballot_selections (immutable, append-only)
CREATE TABLE public.ballot_selections (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  ballot_id UUID NOT NULL REFERENCES public.anonymous_ballots(id) ON DELETE RESTRICT,
  election_id UUID NOT NULL REFERENCES public.elections(id) ON DELETE RESTRICT,
  position_id UUID NOT NULL REFERENCES public.positions(id) ON DELETE RESTRICT,
  candidate_id UUID REFERENCES public.candidates(id) ON DELETE RESTRICT,
  choice_type ballot_choice_type NOT NULL,
  UNIQUE (ballot_id, position_id),
  CHECK (
    (choice_type = 'candidate' AND candidate_id IS NOT NULL) OR
    (choice_type IN ('yes', 'no') AND candidate_id IS NOT NULL) OR
    (choice_type = 'abstain' AND candidate_id IS NULL)
  )
);
CREATE INDEX idx_ballot_sel_election_pos ON public.ballot_selections(election_id, position_id);

-- 21. results (computed ONLY after election closes)
CREATE TABLE public.results (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  election_id UUID NOT NULL REFERENCES public.elections(id) ON DELETE CASCADE,
  position_id UUID NOT NULL REFERENCES public.positions(id) ON DELETE CASCADE,
  candidate_id UUID REFERENCES public.candidates(id) ON DELETE CASCADE,
  ballot_mode TEXT NOT NULL CHECK (ballot_mode IN ('uncontested', 'contested')),
  vote_count INTEGER NOT NULL DEFAULT 0,
  yes_count INTEGER NOT NULL DEFAULT 0,
  no_count INTEGER NOT NULL DEFAULT 0,
  abstention_count INTEGER NOT NULL DEFAULT 0,
  percentage NUMERIC(6, 2) NOT NULL DEFAULT 0,
  outcome TEXT NOT NULL CHECK (outcome IN ('elected', 'not_elected', 'tied', 'pending')),
  computed_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_results_election ON public.results(election_id, position_id);

-- 22. result_publications
CREATE TABLE public.result_publications (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  election_id UUID UNIQUE NOT NULL REFERENCES public.elections(id) ON DELETE CASCADE,
  total_eligible INTEGER NOT NULL,
  total_accredited INTEGER NOT NULL,
  total_participations INTEGER NOT NULL,
  total_anonymous_ballots INTEGER NOT NULL,
  reconciliation_matched BOOLEAN NOT NULL,
  reconciliation_notes TEXT,
  reconciliation_hash TEXT NOT NULL,
  verified_by UUID REFERENCES public.users(id),
  verified_at TIMESTAMPTZ,
  approved_by UUID REFERENCES public.users(id),
  published BOOLEAN NOT NULL DEFAULT false,
  published_at TIMESTAMPTZ
);

-- ============================================================================
-- SECTION C: NOTIFICATIONS, RBAC & AUDIT LOGS
-- ============================================================================

-- 23. notifications
CREATE TABLE public.notifications (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  election_id UUID REFERENCES public.elections(id) ON DELETE CASCADE,
  user_id UUID REFERENCES public.users(id) ON DELETE CASCADE,
  channel notification_channel NOT NULL,
  event_type TEXT NOT NULL,
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  delivery_status TEXT NOT NULL DEFAULT 'queued' CHECK (delivery_status IN ('queued', 'sent', 'failed', 'sandbox', 'read')),
  provider_message_id TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_notifications_user ON public.notifications(user_id, created_at DESC);

-- 24. admin_roles (least-privilege, optional department scoping)
CREATE TABLE public.admin_roles (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  faculty_id UUID NOT NULL REFERENCES public.faculties(id) ON DELETE CASCADE,
  department_id UUID REFERENCES public.departments(id) ON DELETE CASCADE,
  role admin_role_type NOT NULL,
  assigned_by UUID REFERENCES public.users(id),
  assigned_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (user_id, faculty_id, department_id, role)
);

-- 25. admin_permissions
CREATE TABLE public.admin_permissions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  role admin_role_type NOT NULL,
  permission_key TEXT NOT NULL,
  description TEXT,
  UNIQUE (role, permission_key)
);

-- 26. audit_logs (immutable append-only trail)
CREATE TABLE public.audit_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  election_id UUID REFERENCES public.elections(id) ON DELETE SET NULL,
  actor_user_id UUID REFERENCES public.users(id) ON DELETE SET NULL,
  actor_role TEXT,
  action TEXT NOT NULL,
  target_type TEXT NOT NULL,
  target_id TEXT,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  ip_address TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_audit_logs_election_time ON public.audit_logs(election_id, created_at DESC);

-- Extra support table for public announcements (managed by committee)
CREATE TABLE public.announcements (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  election_id UUID REFERENCES public.elections(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  category TEXT NOT NULL DEFAULT 'General',
  body TEXT NOT NULL,
  is_published BOOLEAN NOT NULL DEFAULT true,
  published_by UUID REFERENCES public.users(id),
  published_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
