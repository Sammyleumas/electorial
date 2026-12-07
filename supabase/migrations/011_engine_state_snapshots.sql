-- ============================================================================
-- Migration 011: Server-Side Election Engine State Snapshots (Service-Role Only)
-- Enables durable persistence across serverless cold starts and restarts when
-- SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY are configured.
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.engine_state_snapshots (
  id text PRIMARY KEY,
  schema_version integer NOT NULL DEFAULT 1,
  payload jsonb NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Enable RLS with NO anon/authenticated policies so only the backend
-- SUPABASE_SERVICE_ROLE_KEY can read or write snapshots.
ALTER TABLE public.engine_state_snapshots ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.engine_state_snapshots FROM anon, authenticated;
