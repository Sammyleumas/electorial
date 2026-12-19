-- ============================================================================
-- DEPT-VOTE Migration 016: Notifications, Official Announcements, Push
-- Subscriptions, Delivery Records, and Administrative Result Reviews
--
-- Non-destructive migration. Preserves all existing tables, ballots, receipts,
-- accounts, and election records. Enables RLS on all new tables and revokes
-- anon/authenticated access so all reads/writes pass through the authoritative
-- server backend using the service role key.
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.dv_announcements (
  id                TEXT PRIMARY KEY,
  election_id       TEXT REFERENCES public.dv_elections(id) ON DELETE CASCADE,
  title             TEXT NOT NULL,
  category          TEXT NOT NULL DEFAULT 'general'
                      CHECK (category IN ('general', 'registration', 'voting', 'results', 'important')),
  summary           TEXT,
  body              TEXT NOT NULL,
  image_url         TEXT,
  department_id     TEXT,
  audience          TEXT NOT NULL DEFAULT 'all_students'
                      CHECK (audience IN ('all_students', 'admins', 'public')),
  status            TEXT NOT NULL DEFAULT 'published'
                      CHECK (status IN ('draft', 'scheduled', 'published', 'withdrawn')),
  is_published      BOOLEAN NOT NULL DEFAULT TRUE,
  is_pinned         BOOLEAN NOT NULL DEFAULT FALSE,
  scheduled_for     TIMESTAMPTZ,
  published_at      TIMESTAMPTZ,
  withdrawn_at      TIMESTAMPTZ,
  withdrawn_reason  TEXT,
  action_route      TEXT,
  dedupe_key        TEXT UNIQUE,
  source_event      TEXT,
  author_id         TEXT,
  author_label      TEXT NOT NULL DEFAULT 'Election Committee',
  created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_dv_announcements_status_pub
  ON public.dv_announcements (status, is_pinned DESC, published_at DESC);

CREATE INDEX IF NOT EXISTS idx_dv_announcements_election
  ON public.dv_announcements (election_id, category);

CREATE TABLE IF NOT EXISTS public.dv_notifications (
  id                TEXT PRIMARY KEY,
  election_id       TEXT REFERENCES public.dv_elections(id) ON DELETE CASCADE,
  announcement_id   TEXT REFERENCES public.dv_announcements(id) ON DELETE SET NULL,
  channel           TEXT NOT NULL DEFAULT 'in_app'
                      CHECK (channel IN ('in_app', 'email', 'sms', 'push')),
  event_type        TEXT NOT NULL,
  category          TEXT NOT NULL DEFAULT 'general'
                      CHECK (category IN ('general', 'registration', 'voting', 'results', 'important')),
  recipient_scope   TEXT NOT NULL DEFAULT 'all_students'
                      CHECK (recipient_scope IN ('all_students', 'admins', 'user')),
  recipient_user_id TEXT,
  recipient_label   TEXT NOT NULL,
  title             TEXT NOT NULL,
  body              TEXT NOT NULL,
  action_route      TEXT,
  dedupe_key        TEXT UNIQUE,
  delivery_status   TEXT NOT NULL DEFAULT 'sent',
  delivery_detail   TEXT,
  provider_msg_id   TEXT,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_dv_notifications_scope_created
  ON public.dv_notifications (recipient_scope, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_dv_notifications_user_created
  ON public.dv_notifications (recipient_user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS public.dv_notification_reads (
  notification_id   TEXT NOT NULL REFERENCES public.dv_notifications(id) ON DELETE CASCADE,
  user_id           TEXT NOT NULL,
  user_kind         TEXT NOT NULL CHECK (user_kind IN ('student', 'candidate', 'admin')),
  read_at           TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (notification_id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_dv_notification_reads_user
  ON public.dv_notification_reads (user_id, read_at DESC);

CREATE TABLE IF NOT EXISTS public.dv_push_subscriptions (
  id                TEXT PRIMARY KEY,
  user_id           TEXT NOT NULL,
  user_kind         TEXT NOT NULL CHECK (user_kind IN ('student', 'candidate', 'admin')),
  endpoint          TEXT NOT NULL UNIQUE,
  p256dh_key        TEXT NOT NULL,
  auth_key          TEXT NOT NULL,
  user_agent        TEXT,
  is_active         BOOLEAN NOT NULL DEFAULT TRUE,
  failure_count     INTEGER NOT NULL DEFAULT 0,
  last_error        TEXT,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_success_at   TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_dv_push_subscriptions_user
  ON public.dv_push_subscriptions (user_id, is_active);

CREATE TABLE IF NOT EXISTS public.dv_notification_deliveries (
  id                TEXT PRIMARY KEY,
  notification_id   TEXT NOT NULL REFERENCES public.dv_notifications(id) ON DELETE CASCADE,
  subscription_id   TEXT REFERENCES public.dv_push_subscriptions(id) ON DELETE SET NULL,
  user_id           TEXT,
  channel           TEXT NOT NULL CHECK (channel IN ('in_app', 'push', 'email', 'sms')),
  status            TEXT NOT NULL CHECK (status IN ('queued', 'sent', 'failed', 'expired', 'not_configured')),
  error_detail      TEXT,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_dv_notification_deliveries_notif
  ON public.dv_notification_deliveries (notification_id, channel);

CREATE TABLE IF NOT EXISTS public.dv_result_reviews (
  election_id       TEXT PRIMARY KEY REFERENCES public.dv_elections(id) ON DELETE CASCADE,
  review_status     TEXT NOT NULL DEFAULT 'pending_review'
                      CHECK (review_status IN (
                        'pending_review',
                        'under_review',
                        'cleared_for_declaration',
                        'tie_unresolved',
                        'requires_recount'
                      )),
  remarks           TEXT NOT NULL DEFAULT '',
  reviewer_id       TEXT,
  reviewer_name     TEXT NOT NULL,
  reviewer_role     TEXT NOT NULL,
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Enable Row Level Security and lock direct client access (backend service role only).
ALTER TABLE public.dv_announcements ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.dv_notifications ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.dv_notification_reads ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.dv_push_subscriptions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.dv_notification_deliveries ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.dv_result_reviews ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.dv_announcements FROM anon, authenticated;
REVOKE ALL ON TABLE public.dv_notifications FROM anon, authenticated;
REVOKE ALL ON TABLE public.dv_notification_reads FROM anon, authenticated;
REVOKE ALL ON TABLE public.dv_push_subscriptions FROM anon, authenticated;
REVOKE ALL ON TABLE public.dv_notification_deliveries FROM anon, authenticated;
REVOKE ALL ON TABLE public.dv_result_reviews FROM anon, authenticated;

COMMENT ON TABLE public.dv_announcements IS 'Official DEPT-VOTE announcements (never contains individual voting selections).';
COMMENT ON TABLE public.dv_notifications IS 'Chronological notification feed strictly separated between admin and student scopes.';
COMMENT ON TABLE public.dv_notification_reads IS 'Per-user read receipts preserving full announcement and notification history.';
COMMENT ON TABLE public.dv_push_subscriptions IS 'Web Push endpoint subscriptions encrypted in transit via VAPID; zero private keys stored.';
COMMENT ON TABLE public.dv_result_reviews IS 'Administrative result review remarks and declaration readiness without altering vote totals.';
