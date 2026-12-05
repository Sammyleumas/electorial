-- ============================================================================
-- DEPT-VOTE GLOBAL: Migration 006 — SaaS Subscription & Usage Readiness
-- ============================================================================
-- Prepares billing & usage-limit schema without blocking election operations
-- behind unfinished payment gateways.
-- ============================================================================

CREATE TABLE public.subscription_plans (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  code TEXT UNIQUE NOT NULL CHECK (code IN ('free','starter','professional','institutional','enterprise')),
  name TEXT NOT NULL,
  description TEXT NOT NULL,
  monthly_price_usd NUMERIC(10, 2) NOT NULL DEFAULT 0,
  annual_price_usd NUMERIC(10, 2) NOT NULL DEFAULT 0,
  max_voters_per_election INTEGER, -- NULL = unlimited
  max_active_elections INTEGER,
  max_admins INTEGER,
  custom_branding_enabled BOOLEAN NOT NULL DEFAULT true,
  biometrics_addon_eligible BOOLEAN NOT NULL DEFAULT false,
  custom_domain_enabled BOOLEAN NOT NULL DEFAULT false,
  is_active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE public.organization_subscriptions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID UNIQUE NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  plan_id UUID NOT NULL REFERENCES public.subscription_plans(id) ON DELETE RESTRICT,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('trialing','active','past_due','canceled')),
  billing_cycle TEXT NOT NULL DEFAULT 'monthly' CHECK (billing_cycle IN ('monthly','annual','custom')),
  current_period_start TIMESTAMPTZ NOT NULL DEFAULT now(),
  current_period_end TIMESTAMPTZ,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE public.usage_limits (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID UNIQUE NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  voters_limit INTEGER NOT NULL DEFAULT 500,
  elections_limit INTEGER NOT NULL DEFAULT 3,
  admins_limit INTEGER NOT NULL DEFAULT 5,
  sms_credits_monthly INTEGER NOT NULL DEFAULT 0,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE public.billing_accounts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID UNIQUE NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  billing_email TEXT NOT NULL,
  currency_code TEXT NOT NULL DEFAULT 'USD',
  tax_id TEXT,
  external_provider TEXT, -- e.g. 'stripe' | 'paystack' (configured in a later phase)
  external_customer_id TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE public.usage_records (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  metric_key TEXT NOT NULL, -- 'voters_imported' | 'ballots_cast' | 'sms_sent' | 'biometric_checks'
  quantity INTEGER NOT NULL DEFAULT 1,
  period_month TEXT NOT NULL, -- YYYY-MM
  recorded_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_usage_records_org_period ON public.usage_records(organization_id, period_month);

-- Enable RLS (read-only plan catalog; org-scoped subscription details)
ALTER TABLE public.subscription_plans ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.organization_subscriptions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.usage_limits ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.billing_accounts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.usage_records ENABLE ROW LEVEL SECURITY;

CREATE POLICY "public_read_plans" ON public.subscription_plans
  FOR SELECT USING (is_active = true);

CREATE POLICY "owner_read_org_subscription" ON public.organization_subscriptions
  FOR SELECT USING (public.has_org_role(organization_id, ARRAY['organization_owner','organization_admin']::organization_role_type[]));

-- Seed default SaaS tier catalog
INSERT INTO public.subscription_plans (
  code, name, description, monthly_price_usd, annual_price_usd,
  max_voters_per_election, max_active_elections, max_admins,
  custom_branding_enabled, biometrics_addon_eligible, custom_domain_enabled
) VALUES
  ('free', 'Free', 'For small clubs, class reps, and pilot elections.', 0, 0, 150, 1, 3, true, false, false),
  ('starter', 'Starter', 'For academic departments and student societies.', 29, 290, 1000, 3, 6, true, true, false),
  ('professional', 'Professional', 'For faculties, alumni groups, and mid-size associations.', 79, 790, 5000, 10, 15, true, true, true),
  ('institutional', 'Institutional', 'For full universities, polytechnics, and student unions.', 249, 2490, 25000, 50, 50, true, true, true),
  ('enterprise', 'Enterprise', 'Custom deployment, SLA, and independent audit support.', 0, 0, NULL, NULL, NULL, true, true, true)
ON CONFLICT (code) DO NOTHING;
