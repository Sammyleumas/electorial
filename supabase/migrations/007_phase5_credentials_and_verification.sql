-- ==============================================================================
-- DEPT-VOTE — Phase 5 Migration
-- Secure Voting Credential Generation, Facial Verification & Voter Authentication
-- ==============================================================================
-- Additive migration preserving all existing Phase 1–4 tables and triggers.
-- Strictly single-faculty (Engineering Faculty / NUESA). Zero multi-tenancy.
-- NEVER stores ballot selections or candidate choices in credential/biometric tables.
-- ==============================================================================

-- 1. Biometric provider configuration (metadata only — API secrets live in env vars)
CREATE TABLE IF NOT EXISTS public.biometric_provider_configs (
  id TEXT PRIMARY KEY,
  provider_key TEXT NOT NULL UNIQUE,
  display_name TEXT NOT NULL,
  is_active BOOLEAN NOT NULL DEFAULT FALSE,
  is_live_configured BOOLEAN NOT NULL DEFAULT FALSE,
  processing_region TEXT NOT NULL DEFAULT 'Unconfigured — requires DPA review',
  retention_days INTEGER NOT NULL DEFAULT 30 CHECK (retention_days >= 1 AND retention_days <= 365),
  supports_passive_liveness BOOLEAN NOT NULL DEFAULT FALSE,
  supports_1to1_matching BOOLEAN NOT NULL DEFAULT TRUE,
  supports_deletion_api BOOLEAN NOT NULL DEFAULT TRUE,
  dpia_approved BOOLEAN NOT NULL DEFAULT FALSE,
  dpia_reference TEXT,
  updated_by TEXT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 2. Isolated biometric enrollment references (encrypted opaque tokens ONLY — no raw images)
CREATE TABLE IF NOT EXISTS public.biometric_enrollment_references (
  id TEXT PRIMARY KEY,
  election_id TEXT NOT NULL REFERENCES public.elections(id) ON DELETE RESTRICT,
  accreditation_id TEXT NOT NULL REFERENCES public.accreditations(id) ON DELETE RESTRICT,
  student_id TEXT NOT NULL REFERENCES public.students(id) ON DELETE RESTRICT,
  provider_key TEXT NOT NULL,
  encrypted_reference_token TEXT NOT NULL,
  encryption_key_version TEXT NOT NULL DEFAULT 'v1-aes-256-gcm',
  liveness_passed BOOLEAN NOT NULL DEFAULT FALSE,
  privacy_notice_version TEXT NOT NULL DEFAULT 'NDPA-2023-v1',
  privacy_notice_acknowledged_at TIMESTAMPTZ NOT NULL,
  enrolled_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  retention_expires_at TIMESTAMPTZ NOT NULL,
  deleted_at TIMESTAMPTZ,
  deletion_reason TEXT,
  deleted_by TEXT,
  CONSTRAINT uq_active_bio_ref_per_election_student UNIQUE (election_id, student_id, enrolled_at)
);

CREATE INDEX IF NOT EXISTS idx_bio_enroll_election_student
  ON public.biometric_enrollment_references (election_id, student_id)
  WHERE deleted_at IS NULL;

-- 3. Facial verification sessions (enrollment, recovery re-verify, voting-day re-verify)
CREATE TABLE IF NOT EXISTS public.facial_verification_sessions (
  id TEXT PRIMARY KEY,
  session_reference TEXT NOT NULL UNIQUE,
  election_id TEXT NOT NULL REFERENCES public.elections(id) ON DELETE RESTRICT,
  student_id TEXT NOT NULL REFERENCES public.students(id) ON DELETE RESTRICT,
  purpose TEXT NOT NULL CHECK (purpose IN ('enrollment', 'credential_recovery', 'voting_auth')),
  provider_key TEXT NOT NULL,
  provider_session_id TEXT,
  status TEXT NOT NULL CHECK (status IN ('created', 'capturing', 'verified', 'failed', 'pending', 'requires_manual_review', 'provider_unavailable', 'expired')),
  privacy_notice_acknowledged BOOLEAN NOT NULL DEFAULT FALSE,
  client_ip_hash TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at TIMESTAMPTZ NOT NULL,
  completed_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_fvs_election_student
  ON public.facial_verification_sessions (election_id, student_id, created_at DESC);

-- 4. Immutable facial verification results (append-only; provider match outcome cannot be silently altered)
CREATE TABLE IF NOT EXISTS public.facial_verification_results (
  id TEXT PRIMARY KEY,
  session_id TEXT NOT NULL REFERENCES public.facial_verification_sessions(id) ON DELETE RESTRICT,
  election_id TEXT NOT NULL REFERENCES public.elections(id) ON DELETE RESTRICT,
  student_id TEXT NOT NULL REFERENCES public.students(id) ON DELETE RESTRICT,
  provider_key TEXT NOT NULL,
  provider_result_ref TEXT,
  liveness_outcome TEXT NOT NULL CHECK (liveness_outcome IN ('passed', 'failed', 'inconclusive', 'unavailable')),
  match_outcome TEXT NOT NULL CHECK (match_outcome IN ('matched', 'mismatch', 'enrolled', 'not_applicable', 'unavailable')),
  overall_status TEXT NOT NULL CHECK (overall_status IN ('verified', 'failed', 'pending', 'requires_manual_review', 'provider_unavailable', 'expired')),
  failure_category TEXT,
  confidence_score NUMERIC(5,4),
  verified_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 5. Verification attempt history & manual review requests
CREATE TABLE IF NOT EXISTS public.facial_verification_attempts (
  id TEXT PRIMARY KEY,
  election_id TEXT NOT NULL REFERENCES public.elections(id) ON DELETE RESTRICT,
  student_id TEXT NOT NULL REFERENCES public.students(id) ON DELETE RESTRICT,
  session_id TEXT REFERENCES public.facial_verification_sessions(id) ON DELETE RESTRICT,
  purpose TEXT NOT NULL CHECK (purpose IN ('enrollment', 'credential_recovery', 'voting_auth', 'manual_review')),
  outcome TEXT NOT NULL CHECK (outcome IN ('verified', 'failed', 'pending', 'requires_manual_review', 'provider_unavailable', 'expired', 'rate_limited')),
  failure_category TEXT,
  notes TEXT,
  reviewed_by TEXT,
  reviewed_role TEXT,
  review_decision TEXT CHECK (review_decision IN ('approved', 'rejected')),
  review_reason TEXT,
  reviewed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 6. Protected voting credentials (HASH ONLY — NEVER plaintext, NEVER linked to anonymous ballots)
CREATE TABLE IF NOT EXISTS public.voting_credential_records (
  id TEXT PRIMARY KEY,
  public_credential_id TEXT NOT NULL UNIQUE,
  election_id TEXT NOT NULL REFERENCES public.elections(id) ON DELETE RESTRICT,
  student_id TEXT NOT NULL REFERENCES public.students(id) ON DELETE RESTRICT,
  credential_hash TEXT NOT NULL,
  credential_salt TEXT NOT NULL,
  hash_algorithm TEXT NOT NULL DEFAULT 'scrypt-peppered-v1',
  status TEXT NOT NULL CHECK (status IN ('issued', 'active', 'suspended', 'revoked', 'expired', 'redeemed')),
  issuance_idempotency_key TEXT UNIQUE,
  verification_session_id TEXT REFERENCES public.facial_verification_sessions(id) ON DELETE RESTRICT,
  failed_attempts INTEGER NOT NULL DEFAULT 0 CHECK (failed_attempts >= 0),
  cooldown_until TIMESTAMPTZ,
  issued_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at TIMESTAMPTZ,
  last_validated_at TIMESTAMPTZ,
  suspended_at TIMESTAMPTZ,
  suspended_reason TEXT,
  revoked_at TIMESTAMPTZ,
  revoked_reason TEXT,
  replaced_by_credential_id TEXT REFERENCES public.voting_credential_records(id) ON DELETE RESTRICT,
  replaces_credential_id TEXT REFERENCES public.voting_credential_records(id) ON DELETE RESTRICT,
  redeemed_at TIMESTAMPTZ,
  created_by_role TEXT NOT NULL DEFAULT 'student',
  CONSTRAINT uq_voting_credential_hash_per_election UNIQUE (election_id, credential_hash)
);

-- CRITICAL INVARIANT: Strictly ONE active/issued voting credential per student per election
CREATE UNIQUE INDEX IF NOT EXISTS uq_one_active_credential_per_student_election
  ON public.voting_credential_records (election_id, student_id)
  WHERE status IN ('issued', 'active');

CREATE INDEX IF NOT EXISTS idx_vcr_election_status
  ON public.voting_credential_records (election_id, status);

-- 7. Immutable credential issuance, recovery & revocation event tables
CREATE TABLE IF NOT EXISTS public.credential_issuance_events (
  id TEXT PRIMARY KEY,
  credential_id TEXT NOT NULL REFERENCES public.voting_credential_records(id) ON DELETE RESTRICT,
  public_credential_id TEXT NOT NULL,
  election_id TEXT NOT NULL REFERENCES public.elections(id) ON DELETE RESTRICT,
  student_id TEXT NOT NULL REFERENCES public.students(id) ON DELETE RESTRICT,
  verification_session_id TEXT REFERENCES public.facial_verification_sessions(id) ON DELETE RESTRICT,
  issuance_method TEXT NOT NULL CHECK (issuance_method IN ('biometric_verified', 'manual_review_approved', 'recovery_replacement')),
  actor_role TEXT NOT NULL,
  actor_label TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.credential_recovery_events (
  id TEXT PRIMARY KEY,
  election_id TEXT NOT NULL REFERENCES public.elections(id) ON DELETE RESTRICT,
  student_id TEXT NOT NULL REFERENCES public.students(id) ON DELETE RESTRICT,
  previous_credential_id TEXT REFERENCES public.voting_credential_records(id) ON DELETE RESTRICT,
  new_credential_id TEXT NOT NULL REFERENCES public.voting_credential_records(id) ON DELETE RESTRICT,
  recovery_channel TEXT NOT NULL CHECK (recovery_channel IN ('student_biometric_reverify', 'officer_authorized_recovery')),
  verification_session_id TEXT REFERENCES public.facial_verification_sessions(id) ON DELETE RESTRICT,
  reason TEXT NOT NULL,
  authorized_by_label TEXT NOT NULL,
  authorized_by_role TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.credential_revocation_events (
  id TEXT PRIMARY KEY,
  credential_id TEXT NOT NULL REFERENCES public.voting_credential_records(id) ON DELETE RESTRICT,
  election_id TEXT NOT NULL REFERENCES public.elections(id) ON DELETE RESTRICT,
  student_id TEXT NOT NULL REFERENCES public.students(id) ON DELETE RESTRICT,
  previous_status TEXT NOT NULL,
  new_status TEXT NOT NULL CHECK (new_status IN ('suspended', 'revoked', 'expired')),
  reason TEXT NOT NULL,
  actor_label TEXT NOT NULL,
  actor_role TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 8. Short-lived, server-controlled election-day voting authentication sessions
CREATE TABLE IF NOT EXISTS public.voting_auth_sessions (
  id TEXT PRIMARY KEY,
  session_token_hash TEXT NOT NULL UNIQUE,
  election_id TEXT NOT NULL REFERENCES public.elections(id) ON DELETE RESTRICT,
  student_id TEXT NOT NULL REFERENCES public.students(id) ON DELETE RESTRICT,
  credential_id TEXT NOT NULL REFERENCES public.voting_credential_records(id) ON DELETE RESTRICT,
  verification_session_id TEXT REFERENCES public.facial_verification_sessions(id) ON DELETE RESTRICT,
  nonce TEXT NOT NULL UNIQUE,
  auth_method TEXT NOT NULL CHECK (auth_method IN ('credential_and_biometric', 'credential_and_manual_override')),
  client_ip_hash TEXT,
  user_agent_hash TEXT,
  issued_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at TIMESTAMPTZ NOT NULL,
  invalidated_at TIMESTAMPTZ,
  invalidation_reason TEXT,
  replay_detected BOOLEAN NOT NULL DEFAULT FALSE
);

CREATE INDEX IF NOT EXISTS idx_vas_election_student
  ON public.voting_auth_sessions (election_id, student_id, expires_at DESC);

-- 9. Immutable security events log (never logs plaintext credentials or raw biometric data)
CREATE TABLE IF NOT EXISTS public.security_events (
  id TEXT PRIMARY KEY,
  election_id TEXT REFERENCES public.elections(id) ON DELETE RESTRICT,
  severity TEXT NOT NULL CHECK (severity IN ('info', 'warning', 'high', 'critical')),
  category TEXT NOT NULL,
  actor_label TEXT,
  actor_role TEXT,
  client_ip_hash TEXT,
  summary TEXT NOT NULL,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 10. Immutability trigger preventing UPDATE/DELETE on append-only verification & credential audit tables
CREATE OR REPLACE FUNCTION public.prevent_phase5_log_mutation()
RETURNS TRIGGER AS $$
BEGIN
  RAISE EXCEPTION 'Phase 5 verification, credential, and security event records are immutable and cannot be altered or deleted.';
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_immutable_fvr ON public.facial_verification_results;
CREATE TRIGGER trg_immutable_fvr
  BEFORE UPDATE OR DELETE ON public.facial_verification_results
  FOR EACH ROW EXECUTE FUNCTION public.prevent_phase5_log_mutation();

DROP TRIGGER IF EXISTS trg_immutable_cie ON public.credential_issuance_events;
CREATE TRIGGER trg_immutable_cie
  BEFORE UPDATE OR DELETE ON public.credential_issuance_events
  FOR EACH ROW EXECUTE FUNCTION public.prevent_phase5_log_mutation();

DROP TRIGGER IF EXISTS trg_immutable_cre ON public.credential_recovery_events;
CREATE TRIGGER trg_immutable_cre
  BEFORE UPDATE OR DELETE ON public.credential_recovery_events
  FOR EACH ROW EXECUTE FUNCTION public.prevent_phase5_log_mutation();

DROP TRIGGER IF EXISTS trg_immutable_crev ON public.credential_revocation_events;
CREATE TRIGGER trg_immutable_crev
  BEFORE UPDATE OR DELETE ON public.credential_revocation_events
  FOR EACH ROW EXECUTE FUNCTION public.prevent_phase5_log_mutation();

DROP TRIGGER IF EXISTS trg_immutable_sec_events ON public.security_events;
CREATE TRIGGER trg_immutable_sec_events
  BEFORE UPDATE OR DELETE ON public.security_events
  FOR EACH ROW EXECUTE FUNCTION public.prevent_phase5_log_mutation();

-- 11. Row-Level Security (deny public access completely; service role mediates all writes)
ALTER TABLE public.biometric_provider_configs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.biometric_enrollment_references ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.facial_verification_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.facial_verification_results ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.facial_verification_attempts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.voting_credential_records ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.credential_issuance_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.credential_recovery_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.credential_revocation_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.voting_auth_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.security_events ENABLE ROW LEVEL SECURITY;

-- Deny all anon / direct client reads on sensitive biometric & credential hashes
-- (Backend Express server with service_role key executes strictly filtered, sanitized projections)
REVOKE ALL ON public.biometric_enrollment_references FROM anon, authenticated;
REVOKE ALL ON public.voting_credential_records FROM anon, authenticated;
REVOKE ALL ON public.voting_auth_sessions FROM anon, authenticated;
REVOKE ALL ON public.credential_issuance_events FROM anon, authenticated;
REVOKE ALL ON public.credential_recovery_events FROM anon, authenticated;
REVOKE ALL ON public.credential_revocation_events FROM anon, authenticated;
REVOKE ALL ON public.security_events FROM anon, authenticated;
REVOKE ALL ON public.facial_verification_sessions FROM anon, authenticated;
REVOKE ALL ON public.facial_verification_results FROM anon, authenticated;
REVOKE ALL ON public.facial_verification_attempts FROM anon, authenticated;
