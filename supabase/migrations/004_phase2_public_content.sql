-- ============================================================================
-- DEPT-VOTE: Migration 004 — Phase 2 Public Website, Profiles & Storage Rules
-- ============================================================================
-- Additive, non-destructive enhancements reusing existing Phase 1 tables.
-- ============================================================================

-- 1. Enrich departments with public description & optional logo URL
ALTER TABLE public.departments
  ADD COLUMN IF NOT EXISTS description TEXT,
  ADD COLUMN IF NOT EXISTS logo_url TEXT;

-- 2. Enrich sanitized public candidate_profiles (STRICTLY ZERO PII)
ALTER TABLE public.candidate_profiles
  ADD COLUMN IF NOT EXISTS campaign_statement TEXT,
  ADD COLUMN IF NOT EXISTS educational_background TEXT,
  ADD COLUMN IF NOT EXISTS achievements JSONB NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS manifesto_sections JSONB NOT NULL DEFAULT '{}'::jsonb;

-- 3. Enrich announcements with summary, optional image & optional department link
ALTER TABLE public.announcements
  ADD COLUMN IF NOT EXISTS summary TEXT,
  ADD COLUMN IF NOT EXISTS image_url TEXT,
  ADD COLUMN IF NOT EXISTS department_id UUID REFERENCES public.departments(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS author_label TEXT NOT NULL DEFAULT 'Independent Electoral Committee';

CREATE INDEX IF NOT EXISTS idx_announcements_published_date
  ON public.announcements(is_published, published_at DESC);

CREATE INDEX IF NOT EXISTS idx_announcements_department
  ON public.announcements(department_id)
  WHERE is_published = true;

-- 4. Provision additional public storage buckets with strict file size & MIME limits
--    (Blocks executable uploads; private candidate docs remain in election-private-docs)
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES
  (
    'brand-assets',
    'brand-assets',
    true,
    2097152,
    ARRAY['image/png', 'image/jpeg', 'image/webp', 'image/svg+xml']
  ),
  (
    'announcement-images',
    'announcement-images',
    true,
    2097152,
    ARRAY['image/png', 'image/jpeg', 'image/webp']
  )
ON CONFLICT (id) DO UPDATE SET
  file_size_limit = EXCLUDED.file_size_limit,
  allowed_mime_types = EXCLUDED.allowed_mime_types;

UPDATE storage.buckets
SET
  file_size_limit = 2097152,
  allowed_mime_types = ARRAY['image/png', 'image/jpeg', 'image/webp']
WHERE id = 'candidate-portraits';

-- Public read-only storage policies for approved public buckets
DROP POLICY IF EXISTS "public_read_candidate_portraits" ON storage.objects;
CREATE POLICY "public_read_candidate_portraits" ON storage.objects
  FOR SELECT USING (bucket_id IN ('candidate-portraits', 'brand-assets', 'announcement-images'));
