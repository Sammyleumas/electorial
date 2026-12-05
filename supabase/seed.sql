-- ============================================================================
-- DEPT-VOTE: Seed Script — Faculty of Engineering (NUESA) Sample Data
-- ============================================================================
-- Populates default role permissions, Faculty of Engineering, 5 departments,
-- and an active 2025/2026 General Election for development & verification.
-- ============================================================================

INSERT INTO public.admin_permissions (role, permission_key, description) VALUES
  ('super_admin', 'manage_system', 'Configure global platform settings and faculties'),
  ('super_admin', 'manage_roles', 'Assign and revoke election officer roles'),
  ('super_admin', 'view_audit_logs', 'Inspect immutable audit logs'),
  ('election_chairperson', 'manage_elections', 'Create, schedule, and transition election states'),
  ('election_chairperson', 'lock_candidates', 'Lock final approved candidate lists before voting'),
  ('election_chairperson', 'publish_results', 'Authorize and publish verified election results'),
  ('election_chairperson', 'manage_announcements', 'Publish official election notices'),
  ('registration_officer', 'import_students', 'Upload and validate official student registers'),
  ('registration_officer', 'manage_accreditation', 'Review, suspend, or verify student accreditations'),
  ('registration_officer', 'recover_voting_code', 'Issue audited replacement voting access codes'),
  ('candidate_officer', 'review_candidates', 'Approve, reject, or disqualify candidate applications'),
  ('candidate_officer', 'manage_positions', 'Create, edit, and order electoral positions'),
  ('technical_officer', 'recover_device', 'Approve audited device recovery requests'),
  ('technical_officer', 'manual_biometric_recovery', 'Authorize audited manual identity verification'),
  ('technical_officer', 'view_security_alerts', 'Monitor rate-limits and failed verification alerts'),
  ('results_officer', 'reconcile_results', 'Run post-close voter-to-ballot reconciliation'),
  ('results_officer', 'export_reports', 'Download verified PDF and Excel/CSV election reports')
ON CONFLICT DO NOTHING;

WITH fac AS (
  INSERT INTO public.faculties (code, name, tagline, description, dean_name)
  VALUES (
    'ENG',
    'Faculty of Engineering',
    'Towards Indigenous Technological Advancement.',
    'Nigerian Universities Engineering Students Association (NUESA) Faculty Chapter uniting five accredited undergraduate engineering departments.',
    'Prof. Adebayo O. Ogunleye, FNSE'
  )
  ON CONFLICT (code) DO UPDATE SET name = EXCLUDED.name
  RETURNING id
)
INSERT INTO public.departments (faculty_id, code, name, hod_name)
SELECT fac.id, d.code, d.name, d.hod
FROM fac, (VALUES
  ('CVE', 'Civil Engineering', 'Dr. Chinedu Okeke'),
  ('MEE', 'Mechanical Engineering', 'Dr. Ibrahim Musa'),
  ('EEE', 'Electrical & Electronics Engineering', 'Prof. Funmilayo Adeyemi'),
  ('CPE', 'Computer Engineering', 'Dr. Tunde Bakare'),
  ('CHE', 'Chemical Engineering', 'Dr. Ngozi Nwosu')
) AS d(code, name, hod)
ON CONFLICT (faculty_id, code) DO NOTHING;
