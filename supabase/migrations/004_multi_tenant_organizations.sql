-- ============================================================================
-- DEPT-VOTE GLOBAL: Migration 004 — Multi-Tenant Organizations & Safe Backfill
-- ============================================================================
-- Additive, NON-DESTRUCTIVE migration. Preserves all existing tables and rows
-- by creating the initial verified NUESA organization workspace and linking
-- every existing record to its organization_id.
-- ============================================================================

CREATE TYPE organization_type AS ENUM (
  'university',
  'college_of_education',
  'polytechnic',
  'faculty',
  'department',
  'student_union',
  'student_association',
  'professional_association',
  'club_society',
  'alumni_association',
  'other'
);

CREATE TYPE organization_verification_status AS ENUM (
  'unverified',
  'pending_review',
  'verified',
  'rejected',
  'suspended'
);

CREATE TYPE organization_role_type AS ENUM (
  'organization_owner',
  'organization_admin',
  'election_chairperson',
  'registration_officer',
  'candidate_officer',
  'technical_officer',
  'results_officer',
  'read_only_auditor'
);

-- 1. organizations
CREATE TABLE public.organizations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  slug TEXT UNIQUE NOT NULL CHECK (slug ~ '^[a-z0-9][a-z0-9-]{1,62}[a-z0-9]$'),
  name TEXT NOT NULL,
  org_type organization_type NOT NULL DEFAULT 'other',
  country_code TEXT NOT NULL DEFAULT 'NG',
  country_name TEXT NOT NULL DEFAULT 'Nigeria',
  state_region TEXT,
  city TEXT,
  timezone TEXT NOT NULL DEFAULT 'Africa/Lagos',
  currency_code TEXT NOT NULL DEFAULT 'NGN',
  language_code TEXT NOT NULL DEFAULT 'en',
  privacy_framework TEXT NOT NULL DEFAULT 'NDPA',
  description TEXT,
  tagline TEXT,
  logo_url TEXT,
  website_url TEXT,
  contact_email TEXT NOT NULL,
  contact_phone TEXT,
  unit_terminology TEXT NOT NULL DEFAULT 'Department',
  identifier_terminology TEXT NOT NULL DEFAULT 'Matriculation Number',
  verification_status organization_verification_status NOT NULL DEFAULT 'unverified',
  verification_notes TEXT,
  verified_at TIMESTAMPTZ,
  is_public BOOLEAN NOT NULL DEFAULT true,
  is_active BOOLEAN NOT NULL DEFAULT true,
  created_by UUID REFERENCES public.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_organizations_country ON public.organizations(country_code, verification_status);

-- 2. organization_settings (branding, verification defaults, sender identity)
CREATE TABLE public.organization_settings (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID UNIQUE NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  brand_primary_color TEXT NOT NULL DEFAULT '#E7742B',
  brand_success_color TEXT NOT NULL DEFAULT '#25A937',
  brand_dark_color TEXT NOT NULL DEFAULT '#242424',
  show_powered_by BOOLEAN NOT NULL DEFAULT true,
  default_require_biometrics BOOLEAN NOT NULL DEFAULT false,
  default_verification_methods JSONB NOT NULL DEFAULT '["access_code","email_otp"]'::jsonb,
  email_sender_name TEXT,
  sms_sender_id TEXT,
  notification_templates JSONB NOT NULL DEFAULT '{}'::jsonb,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 3. organization_roles (reference permission catalog)
CREATE TABLE public.organization_roles (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  role organization_role_type NOT NULL,
  permission_key TEXT NOT NULL,
  description TEXT,
  UNIQUE (role, permission_key)
);

-- 4. organization_members (users can belong to multiple organizations)
CREATE TABLE public.organization_members (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  role organization_role_type NOT NULL,
  unit_scope_id UUID,
  is_active BOOLEAN NOT NULL DEFAULT true,
  invited_by UUID REFERENCES public.users(id) ON DELETE SET NULL,
  joined_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (organization_id, user_id)
);
CREATE INDEX idx_org_members_user ON public.organization_members(user_id, is_active);

-- 5. organization_domains (optional custom domain verification)
CREATE TABLE public.organization_domains (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  domain TEXT UNIQUE NOT NULL,
  verification_token TEXT NOT NULL,
  is_verified BOOLEAN NOT NULL DEFAULT false,
  verified_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 6. organizational_units (flexible hierarchy: Faculty/Dept/Chapter/Division/Club)
CREATE TABLE public.organizational_units (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  parent_unit_id UUID REFERENCES public.organizational_units(id) ON DELETE SET NULL,
  unit_type TEXT NOT NULL DEFAULT 'department',
  code TEXT NOT NULL,
  name TEXT NOT NULL,
  lead_name TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (organization_id, code)
);
CREATE INDEX idx_org_units_org ON public.organizational_units(organization_id, parent_unit_id);

-- 7. organization_invitations
CREATE TABLE public.organization_invitations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  email TEXT,
  role organization_role_type NOT NULL DEFAULT 'registration_officer',
  invite_code TEXT UNIQUE NOT NULL,
  max_uses INTEGER NOT NULL DEFAULT 1,
  uses_count INTEGER NOT NULL DEFAULT 0,
  expires_at TIMESTAMPTZ NOT NULL,
  created_by UUID REFERENCES public.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 8. organization_verifications (Platform Owner review history)
CREATE TABLE public.organization_verifications (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  submitted_by UUID REFERENCES public.users(id) ON DELETE SET NULL,
  evidence_summary TEXT NOT NULL,
  document_storage_path TEXT,
  status organization_verification_status NOT NULL DEFAULT 'pending_review',
  reviewer_user_id UUID REFERENCES public.users(id) ON DELETE SET NULL,
  review_reason TEXT,
  submitted_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  reviewed_at TIMESTAMPTZ
);

-- 9. voters (generalized voter table supporting non-university IDs)
CREATE TABLE public.voters (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  unit_id UUID REFERENCES public.organizational_units(id) ON DELETE SET NULL,
  legacy_student_id UUID UNIQUE REFERENCES public.students(id) ON DELETE SET NULL,
  identifier_type TEXT NOT NULL DEFAULT 'member_id',
  identifier_value TEXT NOT NULL,
  full_name TEXT NOT NULL,
  level_or_tier TEXT,
  verified_email TEXT,
  verified_phone TEXT,
  is_eligible BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (organization_id, identifier_value)
);
CREATE INDEX idx_voters_org_unit ON public.voters(organization_id, unit_id);

-- Add platform_owner flag and email verification to users
ALTER TABLE public.users
  ADD COLUMN IF NOT EXISTS is_platform_owner BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS email_verified BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS email_verified_at TIMESTAMPTZ;

-- ============================================================================
-- NON-DESTRUCTIVE BACKFILL: Migrate existing NUESA records into org #1
-- ============================================================================
INSERT INTO public.organizations (
  slug, name, org_type, country_code, country_name, timezone, currency_code,
  privacy_framework, description, tagline, contact_email,
  unit_terminology, identifier_terminology, verification_status, verified_at
) VALUES (
  'nuesa-engineering',
  'NUESA — Faculty of Engineering',
  'faculty',
  'NG',
  'Nigeria',
  'Africa/Lagos',
  'NGN',
  'NDPA',
  'Nigerian Universities Engineering Students Association (NUESA) Faculty Chapter uniting accredited undergraduate engineering departments.',
  'Towards Indigenous Technological Advancement.',
  'elections@nuesa-faculty.edu.ng',
  'Department',
  'Matriculation Number',
  'verified',
  now()
)
ON CONFLICT (slug) DO NOTHING;

INSERT INTO public.organization_settings (
  organization_id, brand_primary_color, brand_success_color, brand_dark_color,
  default_require_biometrics, default_verification_methods, email_sender_name, sms_sender_id
)
SELECT id, '#E7742B', '#25A937', '#242424', true, '["access_code","biometric"]'::jsonb, 'NUESA Electoral Committee', 'DEPTVOTE'
FROM public.organizations WHERE slug = 'nuesa-engineering'
ON CONFLICT (organization_id) DO NOTHING;

-- Add nullable organization_id to existing tenant tables, backfill, then enforce NOT NULL
DO $$
DECLARE
  nuesa_org_id UUID;
  tbl TEXT;
BEGIN
  SELECT id INTO nuesa_org_id FROM public.organizations WHERE slug = 'nuesa-engineering';

  FOR tbl IN
    SELECT unnest(ARRAY[
      'faculties','departments','students','elections','positions',
      'candidate_applications','candidates','accreditations',
      'biometric_references','device_credentials','voting_credentials',
      'voting_entitlements','voter_participation','anonymous_ballots',
      'ballot_selections','results','result_publications','notifications',
      'audit_logs','announcements'
    ])
  LOOP
    EXECUTE format('ALTER TABLE public.%I ADD COLUMN IF NOT EXISTS organization_id UUID REFERENCES public.organizations(id) ON DELETE RESTRICT;', tbl);
    EXECUTE format('UPDATE public.%I SET organization_id = $1 WHERE organization_id IS NULL;', tbl) USING nuesa_org_id;
    IF tbl NOT IN ('audit_logs', 'notifications') THEN
      EXECUTE format('ALTER TABLE public.%I ALTER COLUMN organization_id SET NOT NULL;', tbl);
    END IF;
    EXECUTE format('CREATE INDEX IF NOT EXISTS idx_%I_org ON public.%I(organization_id);', tbl, tbl);
  END LOOP;
END $$;

-- Extend elections with explicit voting_method, category, and verification_methods
ALTER TABLE public.elections
  ADD COLUMN IF NOT EXISTS category TEXT NOT NULL DEFAULT 'Executive Election',
  ADD COLUMN IF NOT EXISTS voting_method TEXT NOT NULL DEFAULT 'standard_single_choice'
    CHECK (voting_method IN ('standard_single_choice','yes_no_referendum','multiple_choice','ranked_choice','approval')),
  ADD COLUMN IF NOT EXISTS verification_methods JSONB NOT NULL DEFAULT '["access_code","email_otp"]'::jsonb,
  ADD COLUMN IF NOT EXISTS timezone TEXT NOT NULL DEFAULT 'Africa/Lagos';

-- Add campaign_statement to candidate_applications & candidate_profiles
ALTER TABLE public.candidate_applications
  ADD COLUMN IF NOT EXISTS campaign_statement TEXT;
ALTER TABLE public.candidate_profiles
  ADD COLUMN IF NOT EXISTS campaign_statement TEXT;

-- Platform-level announcements & support requests
CREATE TABLE public.platform_announcements (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  is_active BOOLEAN NOT NULL DEFAULT true,
  created_by UUID REFERENCES public.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE public.support_requests (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID REFERENCES public.organizations(id) ON DELETE SET NULL,
  requester_email TEXT NOT NULL,
  subject TEXT NOT NULL,
  message TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','in_progress','resolved')),
  resolution_note TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  resolved_at TIMESTAMPTZ
);
