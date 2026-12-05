-- ============================================================================
-- Migration 009: Add Agricultural Engineering (AGE) & Align Department Codes
-- Matriculation Pattern: ENG/(COE|CHE|AGE|CIE|MEE|EEE)/<YEAR>/<NUMBER>
-- Non-destructive update preserving existing student & candidate foreign keys.
-- ============================================================================

-- 1. Align Computer Engineering (CPE -> COE) and Civil Engineering (CVE -> CIE)
UPDATE public.departments
SET code = 'COE'
WHERE code = 'CPE' AND NOT EXISTS (SELECT 1 FROM public.departments WHERE code = 'COE');

UPDATE public.departments
SET code = 'CIE'
WHERE code = 'CVE' AND NOT EXISTS (SELECT 1 FROM public.departments WHERE code = 'CIE');

-- 2. Add Agricultural Engineering (AGE) to the Engineering Faculty
INSERT INTO public.departments (faculty_id, code, name, hod_name, description)
SELECT
  f.id,
  'AGE',
  'Agricultural Engineering',
  'Dr. Musibau Adeyemi',
  'Farm power and machinery, soil and water conservation, irrigation systems, post-harvest processing, and biosystems engineering.'
FROM public.faculties f
WHERE f.code = 'ENG'
  AND NOT EXISTS (SELECT 1 FROM public.departments d WHERE d.code = 'AGE')
LIMIT 1;

-- 3. Document official matriculation number pattern on public.students
COMMENT ON COLUMN public.students.matric_number IS
  'Official format: ENG/DEPT/YEAR/NUMBER (e.g. ENG/COE/2023/001, ENG/CHE/2023/010, ENG/AGE/2023/028, ENG/CIE/2023/009, ENG/MEE/2023/008, ENG/EEE/2023/012).';
