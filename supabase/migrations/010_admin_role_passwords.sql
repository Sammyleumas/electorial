-- 010: Per-officer Election Committee password credentials (salted scrypt hashes)
-- Server-side service role only; never exposed to public or anon clients.

CREATE TABLE IF NOT EXISTS public.admin_role_credentials (
  officer_id TEXT PRIMARY KEY,
  officer_email TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  password_salt TEXT NOT NULL,
  must_change_password BOOLEAN NOT NULL DEFAULT FALSE,
  credential_version INTEGER NOT NULL DEFAULT 1,
  updated_by TEXT NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.admin_role_credentials ENABLE ROW LEVEL SECURITY;

-- Restrict direct client access completely; mutations occur strictly via server-side API.
DROP POLICY IF EXISTS admin_role_credentials_deny_all ON public.admin_role_credentials;
CREATE POLICY admin_role_credentials_deny_all
  ON public.admin_role_credentials
  FOR ALL
  USING (FALSE)
  WITH CHECK (FALSE);
