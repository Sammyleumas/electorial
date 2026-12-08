import { getSupabaseAdminClient, isSupabaseConfigured } from './supabase.ts';
import { DomainError, electionEngine } from '../engine.ts';
import type {
  Announcement,
  Department,
  Election,
  Faculty,
  Position,
  PublicCandidateProfile,
  ResultPublicationReport,
} from '../../shared/types.ts';

/**
 * Server-side Public Data Repository.
 *
 * Queries Supabase PostgreSQL directly when SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY
 * are configured in process.env, enforcing strict publication rules at the query layer:
 *   - Only `status <> 'draft'` elections
 *   - Only `is_published = true` approved candidates from `candidate_profiles` (ZERO PII)
 *   - Only `is_published = true` announcements sorted by `published_at DESC`
 *   - Only `published = true` result publications
 *
 * Falls back transparently to the seeded local ElectionEngine when Supabase
 * credentials are not yet configured, or in non-production when migrations have
 * not yet been applied to the connected Supabase project.
 */

export type DataSourceMode = 'supabase' | 'local_seed';

const SCHEMA_NOT_READY_CODES = new Set([
  'PGRST205', // table not found in PostgREST schema cache
  'PGRST204', // column not found in PostgREST schema cache
  'PGRST200', // relationship not found in schema cache
  '42P01', // PostgreSQL undefined_table
  '42703', // PostgreSQL undefined_column
]);

let lastFallbackWarning = '';
let legacyPublicTablesMissing = false;

function resolveEngineDataSource(): DataSourceMode {
  return isSupabaseConfigured() ? 'supabase' : 'local_seed';
}

function summarizeSupabaseError(err: unknown): { code: string; message: string; schemaMissing: boolean } {
  if (err && typeof err === 'object') {
    const rec = err as Record<string, unknown>;
    const code = typeof rec.code === 'string' ? rec.code : '';
    const message =
      typeof rec.message === 'string'
        ? rec.message
        : err instanceof Error
          ? err.message
          : 'Unknown Supabase error';
    const schemaMissing =
      SCHEMA_NOT_READY_CODES.has(code) ||
      /schema cache|does not exist|Could not find the table/i.test(message);
    return { code, message, schemaMissing };
  }
  return { code: '', message: String(err), schemaMissing: false };
}

function logFallbackWarning(scope: string, summary: { code: string; message: string; schemaMissing: boolean }) {
  const key = `${summary.code}:${summary.message}`;
  if (key === lastFallbackWarning) return;
  lastFallbackWarning = key;
  const reason = summary.schemaMissing
    ? 'Legacy public tables (001–005) are not present; serving public data from the hydrated ElectionEngine state.'
    : `Supabase query failed (${summary.code || 'error'}: ${summary.message}).`;
  console.warn(`[DEPT-VOTE ${scope}] ${reason}`);
}

export async function fetchPublicOverview(): Promise<{
  dataSource: DataSourceMode;
  faculty: Faculty;
  departments: Department[];
  elections: Election[];
  activeElection: Election | null;
  positions: Position[];
  summary: {
    eligibleStudentsCount: number;
    participatingDepartmentsCount: number;
    approvedCandidatesCount: number;
    positionsCount: number;
  };
  announcements: Announcement[];
  serverTimeIso: string;
}> {
  if (!isSupabaseConfigured() || legacyPublicTablesMissing) {
    return { dataSource: resolveEngineDataSource(), ...electionEngine.getPublicOverview() };
  }

  const sb = getSupabaseAdminClient()!;
  try {
    const [facRes, deptRes, elecRes, annRes] = await Promise.all([
      sb.from('faculties').select('id, code, name, tagline, description, dean_name').limit(1).maybeSingle(),
      sb.from('departments').select('*').order('name'),
      sb.from('elections').select('*').neq('status', 'draft').order('created_at', { ascending: false }),
      sb.from('announcements').select('*').eq('is_published', true).order('published_at', { ascending: false }),
    ]);

    if (facRes.error || deptRes.error || elecRes.error || annRes.error) {
      throw facRes.error || deptRes.error || elecRes.error || annRes.error;
    }

    if (!facRes.data) {
      // Legacy public tables exist but are empty — serve hydrated ElectionEngine state (011/012)
      return { dataSource: resolveEngineDataSource(), ...electionEngine.getPublicOverview() };
    }

    const faculty: Faculty = {
      id: facRes.data.id,
      code: facRes.data.code,
      name: facRes.data.name,
      tagline: facRes.data.tagline,
      description: facRes.data.description ?? '',
      deanName: facRes.data.dean_name ?? '',
    };

    const elections: Election[] = (elecRes.data ?? []).map((e) => ({
      id: e.id,
      facultyId: e.faculty_id,
      title: e.title,
      academicSession: e.academic_session,
      description: e.description ?? '',
      guidelines: e.guidelines ?? '',
      eligibilityRules: e.eligibility_rules ?? '',
      status: e.status,
      candidateRegOpensAt: e.candidate_reg_opens_at,
      candidateRegClosesAt: e.candidate_reg_closes_at,
      candidateApprovalDeadlineAt: e.candidate_approval_deadline_at ?? e.candidate_reg_closes_at,
      accreditationOpensAt: e.accreditation_opens_at,
      accreditationClosesAt: e.accreditation_closes_at,
      votingOpensAt: e.voting_opens_at,
      votingClosesAt: e.voting_closes_at,
      candidateListLocked: Boolean(e.candidate_list_locked),
      candidateListLockedAt: e.candidate_list_locked_at ?? null,
      participatingDepartmentIds: (deptRes.data ?? []).map((d) => d.id),
      settings: {
        allowAbstention: true,
        displayCandidateLevel: true,
        requireBiometricAccreditation: true,
        requireBiometricVoting: true,
        requireDeviceBinding: true,
        maxCodeAttempts: 5,
        maxBiometricRetries: 3,
        biometricRetentionDays: 30,
      },
    }));

    const activeElection = elections[0] ?? null;
    let positions: Position[] = [];
    let approvedCandidatesCount = 0;

    if (activeElection) {
      const [posRes, candRes, settingsRes] = await Promise.all([
        sb.from('positions').select('*').eq('election_id', activeElection.id).order('display_order'),
        sb.from('candidates').select('id, position_id').eq('election_id', activeElection.id).eq('is_published', true),
        sb.from('election_settings').select('*').eq('election_id', activeElection.id).maybeSingle(),
      ]);

      if (settingsRes.data) {
        activeElection.settings = {
          allowAbstention: Boolean(settingsRes.data.allow_abstention),
          displayCandidateLevel: Boolean(settingsRes.data.display_candidate_level),
          requireBiometricAccreditation: Boolean(settingsRes.data.require_biometric_accreditation),
          requireBiometricVoting: Boolean(settingsRes.data.require_biometric_voting),
          requireDeviceBinding: Boolean(settingsRes.data.require_device_binding),
          maxCodeAttempts: Number(settingsRes.data.max_code_attempts ?? 5),
          maxBiometricRetries: Number(settingsRes.data.max_biometric_retries ?? 3),
          biometricRetentionDays: Number(settingsRes.data.biometric_retention_days ?? 30),
        };
      }

      const publishedCands = candRes.data ?? [];
      approvedCandidatesCount = publishedCands.length;
      positions = (posRes.data ?? []).map((p) => {
        const count = publishedCands.filter((c) => c.position_id === p.id).length;
        return {
          id: p.id,
          electionId: p.election_id,
          title: p.title,
          description: p.description ?? '',
          displayOrder: p.display_order,
          minLevel: p.min_level,
          approvedCandidateCount: count,
          ballotMode: count === 0 ? 'omitted' : count === 1 ? 'uncontested' : 'contested',
        };
      });
    }

    const { count: eligibleCount } = await sb
      .from('students')
      .select('id', { count: 'exact', head: true })
      .eq('is_eligible', true);

    const departments: Department[] = (deptRes.data ?? []).map((d) => ({
      id: d.id,
      facultyId: d.faculty_id,
      code: d.code,
      name: d.name,
      hodName: d.hod_name ?? '',
      description: d.description ?? undefined,
      logoUrl: d.logo_url ?? null,
    }));

    const announcements: Announcement[] = (annRes.data ?? []).map((a) => ({
      id: a.id,
      electionId: a.election_id,
      title: a.title,
      category: a.category,
      summary: a.summary ?? undefined,
      body: a.body,
      imageUrl: a.image_url ?? null,
      departmentId: a.department_id ?? null,
      isPublished: true,
      publishedAt: a.published_at,
      authorLabel: a.author_label ?? 'Independent Electoral Committee',
    }));

    return {
      dataSource: 'supabase',
      faculty,
      departments,
      elections,
      activeElection,
      positions,
      summary: {
        eligibleStudentsCount: eligibleCount ?? 0,
        participatingDepartmentsCount: departments.length,
        approvedCandidatesCount,
        positionsCount: positions.filter((p) => (p.approvedCandidateCount ?? 0) > 0).length,
      },
      announcements,
      serverTimeIso: new Date().toISOString(),
    };
  } catch (err) {
    const summary = summarizeSupabaseError(err);
    if (summary.schemaMissing) {
      legacyPublicTablesMissing = true;
      logFallbackWarning('Public Overview', summary);
      return { dataSource: resolveEngineDataSource(), ...electionEngine.getPublicOverview() };
    }
    if (process.env.NODE_ENV !== 'production') {
      logFallbackWarning('Public Overview', summary);
      return { dataSource: 'local_seed', ...electionEngine.getPublicOverview() };
    }
    console.error(`[Supabase Public Overview Error] ${summary.code || 'ERR'}: ${summary.message}`);
    throw new DomainError(
      'Unable to load election overview from the database. Please try again later.',
      503
    );
  }
}

export async function fetchPublicCandidates(filters: {
  electionId?: string;
  positionId?: string;
  departmentId?: string;
  q?: string;
  sort?: 'ballot_order' | 'name_asc' | 'name_desc';
  page?: number;
  pageSize?: number;
}): Promise<{
  dataSource: DataSourceMode;
  candidates: PublicCandidateProfile[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
}> {
  const page = Math.max(1, filters.page ?? 1);
  const pageSize = Math.min(50, Math.max(1, filters.pageSize ?? 24));
  const sort = filters.sort ?? 'ballot_order';

  let list: PublicCandidateProfile[] = [];
  let dataSource: DataSourceMode = 'local_seed';

  if (!isSupabaseConfigured() || legacyPublicTablesMissing) {
    dataSource = resolveEngineDataSource();
    list = electionEngine.getPublicCandidates({
      electionId: filters.electionId,
      positionId: filters.positionId,
      departmentId: filters.departmentId,
      q: filters.q,
    });
  } else {
    dataSource = 'supabase';
    const sb = getSupabaseAdminClient()!;
    try {
      let query = sb
        .from('candidates')
        .select(
          `
          id,
          election_id,
          position_id,
          ballot_order,
          positions!inner(title, display_order),
          candidate_profiles!inner(*)
        `
        )
        .eq('is_published', true);

      if (filters.electionId) query = query.eq('election_id', filters.electionId);
      if (filters.positionId) query = query.eq('position_id', filters.positionId);

      const { data, error } = await query;
      if (error) throw error;

      const qLower = (filters.q ?? '').trim().toLowerCase();
      list = (data ?? [])
        .map((row: Record<string, any>) => {
          const prof = Array.isArray(row.candidate_profiles)
            ? row.candidate_profiles[0]
            : row.candidate_profiles;
          const pos = Array.isArray(row.positions) ? row.positions[0] : row.positions;
          return {
            id: row.id,
            electionId: row.election_id,
            positionId: row.position_id,
            positionTitle: pos?.title ?? 'Position',
            displayName: prof?.display_name ?? '',
            departmentId: prof?.department_code ?? '',
            departmentName: prof?.department_name ?? '',
            departmentCode: prof?.department_code ?? '',
            academicLevel: prof?.academic_level ?? null,
            photoUrl: prof?.photo_public_url ?? null,
            shortBiography: prof?.short_biography ?? '',
            manifestoIntro: prof?.manifesto_intro ?? '',
            fullManifesto: prof?.full_manifesto ?? '',
            leadershipExperience: prof?.leadership_experience ?? '',
            proposedPlans: Array.isArray(prof?.proposed_plans) ? prof.proposed_plans : [],
            campaignStatement: prof?.campaign_statement ?? undefined,
            educationalBackground: prof?.educational_background ?? undefined,
            achievements: Array.isArray(prof?.achievements) ? prof.achievements : [],
            manifestoSections: prof?.manifesto_sections ?? undefined,
            ballotOrder: Number(row.ballot_order ?? 0),
          } as PublicCandidateProfile;
        })
        .filter((c) => {
          if (filters.departmentId && c.departmentCode !== filters.departmentId && c.departmentId !== filters.departmentId) {
            return false;
          }
          if (qLower) {
            const hay = `${c.displayName} ${c.positionTitle} ${c.departmentName} ${c.departmentCode} ${c.shortBiography} ${c.manifestoIntro}`.toLowerCase();
            return hay.includes(qLower);
          }
          return true;
        });
    } catch (err) {
      const summary = summarizeSupabaseError(err);
      if (summary.schemaMissing) {
        legacyPublicTablesMissing = true;
        logFallbackWarning('Public Candidates', summary);
        dataSource = resolveEngineDataSource();
        list = electionEngine.getPublicCandidates({
          electionId: filters.electionId,
          positionId: filters.positionId,
          departmentId: filters.departmentId,
          q: filters.q,
        });
      } else if (process.env.NODE_ENV !== 'production') {
        logFallbackWarning('Public Candidates', summary);
        dataSource = 'local_seed';
        list = electionEngine.getPublicCandidates({
          electionId: filters.electionId,
          positionId: filters.positionId,
          departmentId: filters.departmentId,
          q: filters.q,
        });
      } else {
        console.error(`[Supabase Public Candidates Error] ${summary.code || 'ERR'}: ${summary.message}`);
        throw new DomainError(
          'Unable to load published candidates from the database.',
          503
        );
      }
    }
  }

  if (sort === 'name_asc') {
    list = [...list].sort((a, b) => a.displayName.localeCompare(b.displayName));
  } else if (sort === 'name_desc') {
    list = [...list].sort((a, b) => b.displayName.localeCompare(a.displayName));
  }

  const total = list.length;
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const safePage = Math.min(page, totalPages);
  const start = (safePage - 1) * pageSize;

  return {
    dataSource,
    candidates: list.slice(start, start + pageSize),
    total,
    page: safePage,
    pageSize,
    totalPages,
  };
}

export async function fetchPublicCandidateDetail(candidateId: string): Promise<{
  candidate: PublicCandidateProfile | null;
  previous: { id: string; displayName: string; positionTitle: string } | null;
  next: { id: string; displayName: string; positionTitle: string } | null;
  related: PublicCandidateProfile[];
}> {
  const { candidates } = await fetchPublicCandidates({ pageSize: 50 });
  const idx = candidates.findIndex((c) => c.id === candidateId);
  if (idx === -1) {
    return { candidate: null, previous: null, next: null, related: [] };
  }
  const candidate = candidates[idx];
  const prev = idx > 0 ? candidates[idx - 1] : null;
  const next = idx < candidates.length - 1 ? candidates[idx + 1] : null;
  const samePos = candidates.filter((c) => c.id !== candidate.id && c.positionId === candidate.positionId);
  const others = candidates.filter((c) => c.id !== candidate.id && c.positionId !== candidate.positionId);
  const related = [...samePos, ...others].slice(0, 3);

  return {
    candidate,
    previous: prev ? { id: prev.id, displayName: prev.displayName, positionTitle: prev.positionTitle } : null,
    next: next ? { id: next.id, displayName: next.displayName, positionTitle: next.positionTitle } : null,
    related,
  };
}

export async function fetchPublicAnnouncementById(id: string): Promise<Announcement | null> {
  const overview = await fetchPublicOverview();
  return overview.announcements.find((a) => a.id === id) ?? null;
}

export async function fetchPublicPublishedResults(electionId?: string): Promise<{
  publishedElections: Array<{ id: string; title: string; academicSession: string; publishedAt: string | null }>;
  report: ResultPublicationReport | null;
  isLocked: boolean;
  message: string;
}> {
  if (!isSupabaseConfigured() || legacyPublicTablesMissing) {
    return electionEngine.getPublicPublishedResults(electionId);
  }
  // Strict query: ONLY rows where published = true
  const sb = getSupabaseAdminClient()!;
  try {
    const { data: pubs, error } = await sb
      .from('result_publications')
      .select('*, elections!inner(title, academic_session)')
      .eq('published', true)
      .order('published_at', { ascending: false });
    if (error) throw error;

    const publishedElections = (pubs ?? []).map((p: Record<string, any>) => ({
      id: p.election_id,
      title: p.elections?.title ?? 'Election',
      academicSession: p.elections?.academic_session ?? '',
      publishedAt: p.published_at ?? null,
    }));

    const target = electionId
      ? (pubs ?? []).find((p: Record<string, any>) => p.election_id === electionId)
      : (pubs ?? [])[0];

    if (!target) {
      return {
        publishedElections,
        report: null,
        isLocked: true,
        message: 'Election results have not yet been officially published.',
      };
    }

    const { data: resultRows, error: resErr } = await sb
      .from('results')
      .select('*, positions!inner(title, display_order), candidates(candidate_profiles(display_name, department_code, photo_public_url))')
      .eq('election_id', target.election_id);
    if (resErr) throw resErr;

    const grouped = new Map<string, any[]>();
    for (const r of resultRows ?? []) {
      const list = grouped.get(r.position_id) ?? [];
      list.push(r);
      grouped.set(r.position_id, list);
    }

    const positions = Array.from(grouped.entries())
      .map(([posId, rows]) => {
        const first = rows[0];
        return {
          positionId: posId,
          positionTitle: first.positions?.title ?? 'Position',
          displayOrder: Number(first.positions?.display_order ?? 0),
          ballotMode: first.ballot_mode as 'uncontested' | 'contested',
          totalBallotsForPosition: target.total_anonymous_ballots,
          abstentionCount: Number(first.abstention_count ?? 0),
          outcomeNote:
            first.ballot_mode === 'uncontested'
              ? 'Uncontested YES/NO — elected only when YES exceeds NO.'
              : 'Contested election — highest valid vote count elected.',
          entries: rows.map((r) => {
            const prof = r.candidates?.candidate_profiles;
            return {
              candidateId: r.candidate_id,
              displayName: prof?.display_name ?? 'Candidate',
              departmentCode: prof?.department_code ?? 'ENG',
              photoUrl: prof?.photo_public_url ?? null,
              voteCount: Number(r.vote_count ?? 0),
              yesCount: Number(r.yes_count ?? 0),
              noCount: Number(r.no_count ?? 0),
              percentage: Number(r.percentage ?? 0),
              outcome: r.outcome,
            };
          }),
        };
      })
      .sort((a, b) => a.displayOrder - b.displayOrder);

    const report: ResultPublicationReport = {
      electionId: target.election_id,
      electionTitle: target.elections?.title ?? 'Election',
      academicSession: target.elections?.academic_session ?? '',
      totalEligible: Number(target.total_eligible),
      totalAccredited: Number(target.total_accredited),
      totalParticipations: Number(target.total_participations),
      totalAnonymousBallots: Number(target.total_anonymous_ballots),
      turnoutPercentage:
        target.total_accredited > 0
          ? Number(((target.total_participations / target.total_accredited) * 100).toFixed(2))
          : 0,
      reconciliationMatched: Boolean(target.reconciliation_matched),
      reconciliationHash: target.reconciliation_hash,
      reconciliationNotes: target.reconciliation_notes ?? '',
      verifiedByName: 'Results Officer',
      verifiedAt: target.verified_at,
      approvedByName: 'Election Chairperson',
      published: true,
      publishedAt: target.published_at,
      positions,
    };

    return {
      publishedElections,
      report,
      isLocked: false,
      message: 'Official verified and published results.',
    };
  } catch (err) {
    const summary = summarizeSupabaseError(err);
    if (summary.schemaMissing) {
      legacyPublicTablesMissing = true;
      logFallbackWarning('Public Results', summary);
      return electionEngine.getPublicPublishedResults(electionId);
    }
    if (process.env.NODE_ENV !== 'production') {
      logFallbackWarning('Public Results', summary);
      return electionEngine.getPublicPublishedResults(electionId);
    }
    console.error(`[Supabase Public Results Error] ${summary.code || 'ERR'}: ${summary.message}`);
    throw new DomainError(
      'Unable to load published results from the database.',
      503
    );
  }
}
