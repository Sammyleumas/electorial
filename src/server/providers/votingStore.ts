/**
 * Normalized PostgreSQL Voting & Identity Persistence Adapter (Migration 012).
 *
 * Uses Supabase PostgreSQL tables (`dv_students`, `dv_student_accounts`,
 * `dv_election_eligibility`, `dv_ballot_authorizations`, `dv_voter_participation`,
 * `dv_anonymous_ballots`, `dv_ballot_selections`) and atomic SECURITY DEFINER
 * RPCs (`dv_submit_ballot_atomic`, `dv_get_election_tally`,
 * `dv_get_election_turnout`, `dv_verify_ballot_receipt`).
 *
 * All queries are parameterized via the Supabase client RPC / builder API.
 * Ballot secrecy: `dv_anonymous_ballots` and `dv_ballot_selections` contain
 * ZERO student IDs, emails, matric numbers, auth tokens, or receipt codes.
 * Admins only receive aggregated counts from `dv_get_election_tally`.
 */

import crypto from 'node:crypto';
import type { BallotSelectionInput, StudentAccountStatus } from '../../shared/types.ts';
import { getSupabaseAdminClient, isSupabaseConfigured } from './supabase.ts';

export interface NormalizedStudentRow {
  id: string;
  matric_number: string;
  full_name: string;
  department_id: string;
  department_code: string;
  department_name: string;
  academic_level: number;
  verified_email: string | null;
  verified_phone: string | null;
  student_status: string;
  is_eligible: boolean;
}

export interface NormalizedStudentAccountRow {
  id: string;
  student_id: string;
  email: string | null;
  phone: string | null;
  password_hash: string | null;
  password_salt: string | null;
  account_status: StudentAccountStatus;
  email_verified: boolean;
  phone_verified: boolean;
  approved_by_id: string | null;
  approved_at: string | null;
}

export interface NormalizedEligibilityRow {
  election_id: string;
  student_id: string;
  eligibility_status: 'eligible' | 'ineligible' | 'not_eligible' | 'pending_review' | 'excluded';
  exclusion_reason: string | null;
}

export interface NormalizedParticipationRow {
  id: string;
  election_id: string;
  student_id: string;
  department_id: string;
  department_code: string;
  academic_level: number;
  idempotency_key: string;
  receipt_code: string;
  receipt_code_hash: string;
  voted_at: string;
}

export interface NormalizedAnonymousBallotRow {
  id: string;
  election_id: string;
  submitted_bucket_at: string;
}

export interface NormalizedBallotSelectionRow {
  id: string;
  ballot_id: string;
  election_id: string;
  position_id: string;
  candidate_id: string | null;
  choice_type: 'candidate' | 'yes' | 'no' | 'abstain';
}

export interface AtomicBallotSubmitParams {
  electionId: string;
  studentId: string;
  idempotencyKey: string;
  selections: BallotSelectionInput[];
  electionIsOpen: boolean;
  authTokenHash?: string | null;
}

export interface AtomicBallotSubmitResult {
  receiptCode: string;
  votedAt: string;
  wasDuplicateRetry: boolean;
}

export interface TallyAggregateRow {
  positionId: string;
  candidateId: string | null;
  choiceType: 'candidate' | 'yes' | 'no' | 'abstain';
  selectionCount: number;
  totalBallots: number;
}

export interface TurnoutAggregateRow {
  departmentId: string;
  departmentCode: string;
  academicLevel: number;
  votedCount: number;
}

export interface ReceiptVerificationRow {
  electionId: string;
  votedAtBucket: string;
}

export class NormalizedStoreError extends Error {
  statusCode: number;
  code: string;
  constructor(message: string, statusCode: number, code: string) {
    super(message);
    this.statusCode = statusCode;
    this.code = code;
  }
}

export interface NormalizedVotingBackend {
  upsertStudents(rows: NormalizedStudentRow[]): Promise<void>;
  findStudentByMatric?(matricNumber: string): Promise<NormalizedStudentRow | null>;
  hasStudentAccountByStudentId?(studentId: string): Promise<boolean>;
  getStudentAccountByStudentId?(studentId: string): Promise<NormalizedStudentAccountRow | null>;
  getStudentAccountByEmail?(email: string): Promise<NormalizedStudentAccountRow | null>;
  listRegisteredStudentAccounts?(): Promise<
    Map<string, { id: string; accountStatus: StudentAccountStatus; email: string | null }>
  >;
  listExistingStudentMatrics(): Promise<Set<string>>;
  insertStudentsSkipDuplicates(
    rows: NormalizedStudentRow[]
  ): Promise<{ inserted: number; skipped: number }>;
  upsertStudentAccounts(rows: NormalizedStudentAccountRow[]): Promise<void>;
  deleteStudentAccount?(accountId: string, studentId: string): Promise<void>;
  upsertEligibilities(rows: NormalizedEligibilityRow[]): Promise<void>;
  saveBallotAuthorization(input: {
    tokenHash: string;
    electionId: string;
    studentId: string;
    expiresAt: string;
  }): Promise<void>;
  deleteBallotAuthorizationsByElection?(electionId: string): Promise<number>;
  countBallotsForElection?(electionId: string): Promise<number>;
  hasStudentVoted(electionId: string, studentId: string): Promise<boolean>;
  submitBallotAtomic(params: AtomicBallotSubmitParams): Promise<AtomicBallotSubmitResult>;
  getElectionTally(electionId: string): Promise<TallyAggregateRow[]>;
  getElectionTurnout(electionId: string): Promise<TurnoutAggregateRow[]>;
  verifyReceiptByHash(
    receiptCodeHash: string,
    electionId?: string
  ): Promise<ReceiptVerificationRow | null>;
  backfillHistoricalVotingData(input: {
    participations: NormalizedParticipationRow[];
    anonymousBallots: NormalizedAnonymousBallotRow[];
    ballotSelections: NormalizedBallotSelectionRow[];
  }): Promise<void>;
}

export function hashReceiptCode(receiptCode: string): string {
  return crypto.createHash('sha256').update(receiptCode.trim().toUpperCase()).digest('hex');
}

export function isNormalizedDbEnabled(): boolean {
  const flag = process.env.DEPT_VOTE_NORMALIZED_DB?.trim().toLowerCase();
  if (flag === 'false' || flag === '0' || flag === 'disabled') return false;
  return true;
}

function isSchemaMissingError(err: { code?: string; message?: string } | null): boolean {
  if (!err) return false;
  const code = err.code ?? '';
  const msg = err.message ?? '';
  return (
    code === '42P01' ||
    code === '42883' ||
    code === 'PGRST205' ||
    code === 'PGRST202' ||
    /does not exist|Could not find the (table|function)/i.test(msg)
  );
}

function mapRpcError(err: { code?: string; message?: string }): NormalizedStoreError {
  const msg = err.message ?? 'Database ballot transaction failed.';
  if (err.code === '23505' || msg.includes('DV_ALREADY_VOTED')) {
    return new NormalizedStoreError(
      'A ballot has already been recorded for this student in this election.',
      409,
      'already_voted'
    );
  }
  if (msg.includes('DV_TOKEN_USED')) {
    return new NormalizedStoreError(
      'This single-use voting authorization token has already been used.',
      409,
      'token_used'
    );
  }
  if (msg.includes('DV_TOKEN_EXPIRED')) {
    return new NormalizedStoreError(
      'Your voting authorization expired. Refresh the ballot screen to continue.',
      401,
      'token_expired'
    );
  }
  if (msg.includes('DV_TOKEN_INVALID')) {
    return new NormalizedStoreError(
      'Invalid or unauthorized voting authorization token.',
      403,
      'token_invalid'
    );
  }
  if (msg.includes('DV_CLOSED')) {
    return new NormalizedStoreError(
      'Voting is not currently open for this election.',
      403,
      'voting_closed'
    );
  }
  if (msg.includes('DV_NOT_APPROVED')) {
    return new NormalizedStoreError(
      'Your student account must be approved by an administrator before voting.',
      403,
      'not_approved'
    );
  }
  if (msg.includes('DV_INELIGIBLE')) {
    return new NormalizedStoreError(
      'You are not eligible to vote in this election.',
      403,
      'ineligible'
    );
  }
  if (err.code === '23514' || msg.includes('DV_INVALID')) {
    return new NormalizedStoreError(
      msg.replace(/^DV_INVALID:\s*/i, ''),
      400,
      'invalid_ballot'
    );
  }
  if (err.code === '23502') {
    return new NormalizedStoreError(
      'Required account record data is missing in the database schema. Please contact the Election Committee.',
      400,
      'not_null_violation'
    );
  }
  if (err.code === '23503') {
    return new NormalizedStoreError(
      'Official student record link could not be verified in the database. Please verify your matriculation number again.',
      400,
      'foreign_key_violation'
    );
  }
  if (err.code === '42501') {
    return new NormalizedStoreError(
      'Accepted ballot records are immutable and cannot be modified or deleted.',
      403,
      'immutable'
    );
  }
  if (err.code === '42883' && /gen_random_bytes|digest\(/i.test(msg)) {
    console.error('[DEPT-VOTE Persistence] Database RPC missing pgcrypto search_path (run migration 015_fix_pgcrypto_search_path.sql):', msg);
    return new NormalizedStoreError(
      'Voting database setup needs a quick update before ballots can be submitted. Please ask the administrator to apply migration 015_fix_pgcrypto_search_path.sql in Supabase.',
      503,
      'rpc_pgcrypto_missing'
    );
  }
  return new NormalizedStoreError(msg, 500, 'db_transaction_error');
}

/**
 * Production Supabase PostgreSQL backend backed by migration 012.
 */
export class SupabaseNormalizedVotingStore implements NormalizedVotingBackend {
  private schemaAvailable: boolean | null = null;
  private emailNotNullFallback = false;

  private placeholderEmailFor(studentId: string): string {
    const safeId = studentId.trim().toLowerCase().replace(/[^a-z0-9_-]/g, '_');
    return `${safeId}@no-email.dept-vote.local`;
  }

  async probeReady(): Promise<boolean> {
    if (!isSupabaseConfigured() || !isNormalizedDbEnabled()) return false;
    if (this.schemaAvailable === true) return true;
    const client = getSupabaseAdminClient();
    if (!client) return false;
    const { error } = await client.from('dv_students').select('id').limit(1);
    if (error && isSchemaMissingError(error)) {
      this.schemaAvailable = false;
      console.warn(
        '[DEPT-VOTE Persistence] Normalized tables (migration 012) not yet applied in Supabase.'
      );
      return false;
    }
    if (error) {
      console.warn(`[DEPT-VOTE Persistence] Normalized DB probe warning: ${error.message}`);
      return false;
    }
    this.schemaAvailable = true;
    return true;
  }

  async upsertStudents(rows: NormalizedStudentRow[]): Promise<void> {
    if (!rows.length) return;
    const client = getSupabaseAdminClient();
    if (!client) return;
    const { error } = await client
      .from('dv_students')
      .upsert(rows, { onConflict: 'id' });
    if (error) {
      if (isSchemaMissingError(error)) {
        this.schemaAvailable = false;
        return;
      }
      // Preserve existing official register records if matric_number already exists under another id
      if (error.code === '23505') {
        console.warn(`[DEPT-VOTE Persistence] Skipping student upsert conflict: ${error.message}`);
        return;
      }
      throw mapRpcError(error);
    }
  }

  async findStudentByMatric(matricNumber: string): Promise<NormalizedStudentRow | null> {
    const client = getSupabaseAdminClient();
    if (!client) return null;
    const normalized = matricNumber.trim().replace(/\s+/g, '').toUpperCase();
    if (!normalized || /[%_\\]/.test(normalized)) return null;
    const { data, error } = await client
      .from('dv_students')
      .select(
        'id,matric_number,full_name,department_id,department_code,department_name,academic_level,verified_email,verified_phone,student_status,is_eligible'
      )
      .ilike('matric_number', normalized)
      .limit(1)
      .maybeSingle();
    if (error) {
      if (isSchemaMissingError(error)) {
        this.schemaAvailable = false;
        return null;
      }
      throw mapRpcError(error);
    }
    const row = (data as NormalizedStudentRow | null) ?? null;
    if (!row || row.matric_number.trim().replace(/\s+/g, '').toUpperCase() !== normalized) {
      return null;
    }
    return row;
  }

  async hasStudentAccountByStudentId(studentId: string): Promise<boolean> {
    const client = getSupabaseAdminClient();
    if (!client || !studentId) return false;
    const { data, error } = await client
      .from('dv_student_accounts')
      .select('id')
      .eq('student_id', studentId)
      .limit(1)
      .maybeSingle();
    if (error) {
      if (isSchemaMissingError(error)) {
        this.schemaAvailable = false;
        return false;
      }
      throw mapRpcError(error);
    }
    return Boolean(data?.id);
  }

  async getStudentAccountByStudentId(studentId: string): Promise<NormalizedStudentAccountRow | null> {
    const client = getSupabaseAdminClient();
    if (!client) return null;
    const { data, error } = await client
      .from('dv_student_accounts')
      .select('id,student_id,email,phone,password_hash,password_salt,account_status,email_verified,phone_verified,approved_by_id,approved_at')
      .eq('student_id', studentId)
      .limit(1)
      .maybeSingle();
    if (error) {
      if (isSchemaMissingError(error)) {
        this.schemaAvailable = false;
        return null;
      }
      throw mapRpcError(error);
    }
    if (!data) return null;
    return {
      id: String(data.id),
      student_id: String(data.student_id),
      email: typeof data.email === 'string' ? data.email : null,
      phone: typeof data.phone === 'string' ? data.phone : null,
      password_hash: typeof data.password_hash === 'string' ? data.password_hash : null,
      password_salt: typeof data.password_salt === 'string' ? data.password_salt : null,
      account_status: (typeof data.account_status === 'string' ? data.account_status : 'approved') as StudentAccountStatus,
      email_verified: Boolean(data.email_verified),
      phone_verified: Boolean(data.phone_verified),
      approved_by_id: typeof data.approved_by_id === 'string' ? data.approved_by_id : null,
      approved_at: typeof data.approved_at === 'string' ? data.approved_at : null,
    };
  }

  async getStudentAccountByEmail(email: string): Promise<NormalizedStudentAccountRow | null> {
    const client = getSupabaseAdminClient();
    if (!client) return null;
    const normEmail = email.trim().toLowerCase();
    if (!normEmail) return null;
    const { data, error } = await client
      .from('dv_student_accounts')
      .select('id,student_id,email,phone,password_hash,password_salt,account_status,email_verified,phone_verified,approved_by_id,approved_at')
      .eq('email', normEmail)
      .limit(1)
      .maybeSingle();
    if (error) {
      if (isSchemaMissingError(error)) {
        this.schemaAvailable = false;
        return null;
      }
      throw mapRpcError(error);
    }
    if (!data) return null;
    return {
      id: String(data.id),
      student_id: String(data.student_id),
      email: typeof data.email === 'string' ? data.email : null,
      phone: typeof data.phone === 'string' ? data.phone : null,
      password_hash: typeof data.password_hash === 'string' ? data.password_hash : null,
      password_salt: typeof data.password_salt === 'string' ? data.password_salt : null,
      account_status: (typeof data.account_status === 'string' ? data.account_status : 'approved') as StudentAccountStatus,
      email_verified: Boolean(data.email_verified),
      phone_verified: Boolean(data.phone_verified),
      approved_by_id: typeof data.approved_by_id === 'string' ? data.approved_by_id : null,
      approved_at: typeof data.approved_at === 'string' ? data.approved_at : null,
    };
  }

  async listRegisteredStudentAccounts(): Promise<
    Map<string, { id: string; accountStatus: StudentAccountStatus; email: string | null }>
  > {
    const out = new Map<
      string,
      { id: string; accountStatus: StudentAccountStatus; email: string | null }
    >();
    const client = getSupabaseAdminClient();
    if (!client) return out;

    const pageSize = 1000;
    let from = 0;
    while (true) {
      const { data, error } = await client
        .from('dv_student_accounts')
        .select('id,student_id,account_status,email')
        .range(from, from + pageSize - 1);
      if (error) {
        if (isSchemaMissingError(error)) {
          this.schemaAvailable = false;
          return out;
        }
        throw mapRpcError(error);
      }
      if (!data || data.length === 0) break;
      for (const row of data) {
        const studentId = typeof row.student_id === 'string' ? row.student_id : '';
        const id = typeof row.id === 'string' ? row.id : '';
        if (!studentId || !id) continue;
        const rawStatus =
          typeof row.account_status === 'string'
            ? (row.account_status as StudentAccountStatus)
            : 'registered';
        out.set(studentId, {
          id,
          accountStatus: rawStatus,
          email: typeof row.email === 'string' ? row.email : null,
        });
      }
      if (data.length < pageSize) break;
      from += pageSize;
    }
    return out;
  }

  async listExistingStudentMatrics(): Promise<Set<string>> {
    const existing = new Set<string>();
    const client = getSupabaseAdminClient();
    if (!client) return existing;

    const pageSize = 1000;
    let from = 0;
    while (true) {
      const { data, error } = await client
        .from('dv_students')
        .select('matric_number')
        .range(from, from + pageSize - 1);
      if (error) {
        if (isSchemaMissingError(error)) {
          this.schemaAvailable = false;
          return existing;
        }
        throw mapRpcError(error);
      }
      if (!data || data.length === 0) break;
      for (const row of data) {
        const m = typeof row.matric_number === 'string' ? row.matric_number.trim().toUpperCase() : '';
        if (m) existing.add(m);
      }
      if (data.length < pageSize) break;
      from += pageSize;
    }
    return existing;
  }

  async insertStudentsSkipDuplicates(
    rows: NormalizedStudentRow[]
  ): Promise<{ inserted: number; skipped: number }> {
    if (!rows.length) return { inserted: 0, skipped: 0 };
    const client = getSupabaseAdminClient();
    if (!client) return { inserted: 0, skipped: rows.length };

    const existing = await this.listExistingStudentMatrics();
    const toInsert = rows.filter((r) => !existing.has(r.matric_number.trim().toUpperCase()));
    const skipped = rows.length - toInsert.length;

    let inserted = 0;
    const batchSize = 100;
    for (let i = 0; i < toInsert.length; i += batchSize) {
      const batch = toInsert.slice(i, i + batchSize);
      const { data, error } = await client
        .from('dv_students')
        .upsert(batch, { onConflict: 'matric_number', ignoreDuplicates: true })
        .select('id');
      if (error) {
        if (isSchemaMissingError(error)) {
          this.schemaAvailable = false;
          return { inserted, skipped: rows.length - inserted };
        }
        throw mapRpcError(error);
      }
      inserted += data ? data.length : batch.length;
    }
    return { inserted, skipped: rows.length - inserted };
  }

  async upsertStudentAccounts(rows: NormalizedStudentAccountRow[]): Promise<void> {
    if (!rows.length) return;
    const client = getSupabaseAdminClient();
    if (!client) return;
    const normalizeRows = (usePlaceholder: boolean): NormalizedStudentAccountRow[] =>
      rows.map((r) => {
        const cleaned = typeof r.email === 'string' ? r.email.trim().toLowerCase() : '';
        return {
          ...r,
          email: cleaned ? cleaned : usePlaceholder ? this.placeholderEmailFor(r.student_id) : null,
        };
      });

    let { error } = await client
      .from('dv_student_accounts')
      .upsert(normalizeRows(this.emailNotNullFallback), { onConflict: 'id' });

    // Migration 012 had `email TEXT NOT NULL UNIQUE` before Migration 014 made it nullable.
    // Automatically satisfy NOT NULL + UNIQUE with an internal unique placeholder when needed.
    if (
      error &&
      !this.emailNotNullFallback &&
      error.code === '23502' &&
      /email/i.test(error.message ?? '')
    ) {
      this.emailNotNullFallback = true;
      console.warn(
        '[DEPT-VOTE Persistence] dv_student_accounts.email is NOT NULL (migration 014 not yet applied); using internal unique placeholder for email-less accounts.'
      );
      const retry = await client
        .from('dv_student_accounts')
        .upsert(normalizeRows(true), { onConflict: 'id' });
      error = retry.error;
    }

    if (error) {
      if (isSchemaMissingError(error)) {
        this.schemaAvailable = false;
        return;
      }
      // If a stale row with the same student_id already exists under a different account id,
      // update password/status by student_id safely rather than crashing with 500/23505.
      if (error.code === '23505' && /student_id/i.test(error.message ?? '')) {
        const fallbackRows = normalizeRows(this.emailNotNullFallback);
        for (const r of fallbackRows) {
          const { id: _ignoredId, ...updatable } = r;
          const { error: updErr } = await client
            .from('dv_student_accounts')
            .update(updatable)
            .eq('student_id', r.student_id);
          if (updErr) throw mapRpcError(updErr);
        }
        return;
      }
      throw mapRpcError(error);
    }
  }

  async deleteStudentAccount(accountId: string, studentId: string): Promise<void> {
    const client = getSupabaseAdminClient();
    if (!client) return;
    const { error } = await client
      .from('dv_student_accounts')
      .delete()
      .eq('student_id', studentId);
    if (error) {
      if (isSchemaMissingError(error)) {
        this.schemaAvailable = false;
        return;
      }
      throw mapRpcError(error);
    }
    if (accountId) {
      const { error: idErr } = await client
        .from('dv_student_accounts')
        .delete()
        .eq('id', accountId);
      if (idErr && !isSchemaMissingError(idErr)) {
        throw mapRpcError(idErr);
      }
    }
  }

  async upsertEligibilities(rows: NormalizedEligibilityRow[]): Promise<void> {
    if (!rows.length) return;
    const client = getSupabaseAdminClient();
    if (!client) return;
    const { error } = await client
      .from('dv_election_eligibility')
      .upsert(rows, { onConflict: 'election_id,student_id' });
    if (error) {
      if (isSchemaMissingError(error)) {
        this.schemaAvailable = false;
        return;
      }
      throw mapRpcError(error);
    }
  }

  async saveBallotAuthorization(input: {
    tokenHash: string;
    electionId: string;
    studentId: string;
    expiresAt: string;
  }): Promise<void> {
    const client = getSupabaseAdminClient();
    if (!client) return;
    const nowIso = new Date().toISOString();
    // Invalidate any prior unused token for this student + election
    await client
      .from('dv_ballot_authorizations')
      .update({ consumed_at: nowIso })
      .eq('election_id', input.electionId)
      .eq('student_id', input.studentId)
      .is('consumed_at', null);

    const { error } = await client.from('dv_ballot_authorizations').insert({
      token_hash: input.tokenHash,
      election_id: input.electionId,
      student_id: input.studentId,
      expires_at: input.expiresAt,
      consumed_at: null,
    });
    if (error) throw mapRpcError(error);
  }

  async deleteBallotAuthorizationsByElection(electionId: string): Promise<number> {
    const client = getSupabaseAdminClient();
    if (!client) return 0;
    const { data, error } = await client
      .from('dv_ballot_authorizations')
      .delete()
      .eq('election_id', electionId)
      .select('token_hash');
    if (error) throw mapRpcError(error);
    return Array.isArray(data) ? data.length : 0;
  }

  async countBallotsForElection(electionId: string): Promise<number> {
    const client = getSupabaseAdminClient();
    if (!client) return 0;
    const { count, error } = await client
      .from('dv_anonymous_ballots')
      .select('id', { count: 'exact', head: true })
      .eq('election_id', electionId);
    if (error) throw mapRpcError(error);
    return count ?? 0;
  }

  async hasStudentVoted(electionId: string, studentId: string): Promise<boolean> {
    const client = getSupabaseAdminClient();
    if (!client) return false;
    const { data, error } = await client
      .from('dv_voter_participation')
      .select('id')
      .eq('election_id', electionId)
      .eq('student_id', studentId)
      .maybeSingle();
    if (error) throw mapRpcError(error);
    return Boolean(data);
  }

  async submitBallotAtomic(params: AtomicBallotSubmitParams): Promise<AtomicBallotSubmitResult> {
    const client = getSupabaseAdminClient();
    if (!client) {
      throw new NormalizedStoreError('Supabase database client is not configured.', 503, 'not_configured');
    }
    const { data, error } = await client.rpc('dv_submit_ballot_atomic', {
      p_election_id: params.electionId,
      p_student_id: params.studentId,
      p_idempotency_key: params.idempotencyKey,
      p_selections: params.selections.map((s) => ({
        positionId: s.positionId,
        choiceType: s.choiceType,
        candidateId: s.candidateId ?? null,
      })),
      p_election_is_open: params.electionIsOpen,
      p_auth_token_hash: params.authTokenHash ?? null,
    });
    if (error) {
      throw mapRpcError(error);
    }
    const row = Array.isArray(data) ? data[0] : data;
    if (!row || typeof row.receipt_code !== 'string') {
      throw new NormalizedStoreError(
        'Atomic ballot RPC returned an invalid response without a receipt code.',
        500,
        'invalid_rpc_response'
      );
    }
    return {
      receiptCode: row.receipt_code,
      votedAt: typeof row.voted_at === 'string' ? row.voted_at : new Date().toISOString(),
      wasDuplicateRetry: Boolean(row.was_duplicate_retry),
    };
  }

  async getElectionTally(electionId: string): Promise<TallyAggregateRow[]> {
    const client = getSupabaseAdminClient();
    if (!client) return [];
    const { data, error } = await client.rpc('dv_get_election_tally', {
      p_election_id: electionId,
    });
    if (error) throw mapRpcError(error);
    if (!Array.isArray(data)) return [];
    return data.map((r: Record<string, unknown>) => ({
      positionId: String(r.position_id),
      candidateId: r.candidate_id ? String(r.candidate_id) : null,
      choiceType: String(r.choice_type) as TallyAggregateRow['choiceType'],
      selectionCount: Number(r.selection_count ?? 0),
      totalBallots: Number(r.total_ballots ?? 0),
    }));
  }

  async getElectionTurnout(electionId: string): Promise<TurnoutAggregateRow[]> {
    const client = getSupabaseAdminClient();
    if (!client) return [];
    const { data, error } = await client.rpc('dv_get_election_turnout', {
      p_election_id: electionId,
    });
    if (error) throw mapRpcError(error);
    if (!Array.isArray(data)) return [];
    return data.map((r: Record<string, unknown>) => ({
      departmentId: String(r.department_id),
      departmentCode: String(r.department_code),
      academicLevel: Number(r.academic_level ?? 0),
      votedCount: Number(r.voted_count ?? 0),
    }));
  }

  async verifyReceiptByHash(
    receiptCodeHash: string,
    electionId?: string
  ): Promise<ReceiptVerificationRow | null> {
    const client = getSupabaseAdminClient();
    if (!client) return null;
    const { data, error } = await client.rpc('dv_verify_ballot_receipt', {
      p_receipt_code_hash: receiptCodeHash,
      p_election_id: electionId ?? null,
    });
    if (error) throw mapRpcError(error);
    const row = Array.isArray(data) ? data[0] : data;
    if (!row || typeof row.election_id !== 'string') return null;
    return {
      electionId: row.election_id,
      votedAtBucket:
        typeof row.voted_at_bucket === 'string'
          ? row.voted_at_bucket
          : new Date().toISOString(),
    };
  }

  async backfillHistoricalVotingData(input: {
    participations: NormalizedParticipationRow[];
    anonymousBallots: NormalizedAnonymousBallotRow[];
    ballotSelections: NormalizedBallotSelectionRow[];
  }): Promise<void> {
    const client = getSupabaseAdminClient();
    if (!client) return;
    // Append-only ON CONFLICT DO NOTHING so existing immutable rows are never touched.
    if (input.participations.length) {
      await client
        .from('dv_voter_participation')
        .upsert(input.participations, { onConflict: 'election_id,student_id', ignoreDuplicates: true });
    }
    if (input.anonymousBallots.length) {
      await client
        .from('dv_anonymous_ballots')
        .upsert(input.anonymousBallots, { onConflict: 'id', ignoreDuplicates: true });
    }
    if (input.ballotSelections.length) {
      await client
        .from('dv_ballot_selections')
        .upsert(input.ballotSelections, { onConflict: 'ballot_id,position_id', ignoreDuplicates: true });
    }
  }
}

/**
 * Deterministic in-memory ACID transaction simulator mirroring Migration 012's
 * exact PostgreSQL row locks (`FOR UPDATE`), UNIQUE/CHECK constraints,
 * immutability triggers, and rollback-on-error semantics for automated tests.
 */
export class InMemoryTransactionalVotingStore implements NormalizedVotingBackend {
  students = new Map<string, NormalizedStudentRow>();
  accounts = new Map<string, NormalizedStudentAccountRow>();
  eligibilities = new Map<string, NormalizedEligibilityRow>();
  authorizations = new Map<
    string,
    { tokenHash: string; electionId: string; studentId: string; expiresAt: string; consumedAt: string | null }
  >();
  participations: NormalizedParticipationRow[] = [];
  anonymousBallots: NormalizedAnonymousBallotRow[] = [];
  ballotSelections: NormalizedBallotSelectionRow[] = [];

  private rowLocks = new Map<string, Promise<void>>();
  /** Optional fault-injection hook for testing mid-transaction atomic rollbacks. */
  injectFailureAfterBallotInsert: (() => Error | null) | null = null;
  /** Optional async delay (ms) to force overlapping Promise.all concurrency windows. */
  simulatedIoDelayMs = 0;

  private async withRowLock<T>(lockKey: string, fn: () => Promise<T>): Promise<T> {
    const prev = this.rowLocks.get(lockKey) ?? Promise.resolve();
    let release!: () => void;
    const next = new Promise<void>((resolve) => {
      release = resolve;
    });
    const chained = prev.then(() => next);
    this.rowLocks.set(lockKey, chained);
    await prev;
    try {
      return await fn();
    } finally {
      release();
      if (this.rowLocks.get(lockKey) === chained) {
        this.rowLocks.delete(lockKey);
      }
    }
  }

  async upsertStudents(rows: NormalizedStudentRow[]): Promise<void> {
    for (const r of rows) this.students.set(r.id, { ...r });
  }

  async listExistingStudentMatrics(): Promise<Set<string>> {
    const out = new Set<string>();
    for (const s of this.students.values()) {
      out.add(s.matric_number.trim().toUpperCase());
    }
    return out;
  }

  async insertStudentsSkipDuplicates(
    rows: NormalizedStudentRow[]
  ): Promise<{ inserted: number; skipped: number }> {
    const existing = await this.listExistingStudentMatrics();
    let inserted = 0;
    let skipped = 0;
    for (const r of rows) {
      const m = r.matric_number.trim().toUpperCase();
      if (existing.has(m)) {
        skipped++;
        continue;
      }
      this.students.set(r.id, { ...r });
      existing.add(m);
      inserted++;
    }
    return { inserted, skipped };
  }

  async upsertStudentAccounts(rows: NormalizedStudentAccountRow[]): Promise<void> {
    for (const r of rows) this.accounts.set(r.student_id, { ...r });
  }

  async deleteStudentAccount(accountId: string, studentId: string): Promise<void> {
    this.accounts.delete(studentId);
    if (accountId) {
      for (const [k, row] of this.accounts.entries()) {
        if (row.id === accountId) this.accounts.delete(k);
      }
    }
  }

  async hasStudentAccountByStudentId(studentId: string): Promise<boolean> {
    return this.accounts.has(studentId);
  }

  async getStudentAccountByStudentId(studentId: string): Promise<NormalizedStudentAccountRow | null> {
    const row = this.accounts.get(studentId);
    return row ? { ...row } : null;
  }

  async getStudentAccountByEmail(email: string): Promise<NormalizedStudentAccountRow | null> {
    const normEmail = email.trim().toLowerCase();
    for (const row of this.accounts.values()) {
      if (row.email && row.email.trim().toLowerCase() === normEmail) {
        return { ...row };
      }
    }
    return null;
  }

  async listRegisteredStudentAccounts(): Promise<
    Map<string, { id: string; accountStatus: StudentAccountStatus; email: string | null }>
  > {
    const out = new Map<
      string,
      { id: string; accountStatus: StudentAccountStatus; email: string | null }
    >();
    for (const [studentId, row] of this.accounts.entries()) {
      out.set(studentId, {
        id: row.id,
        accountStatus: row.account_status,
        email: row.email,
      });
    }
    return out;
  }

  async upsertEligibilities(rows: NormalizedEligibilityRow[]): Promise<void> {
    for (const r of rows) this.eligibilities.set(`${r.election_id}::${r.student_id}`, { ...r });
  }

  async saveBallotAuthorization(input: {
    tokenHash: string;
    electionId: string;
    studentId: string;
    expiresAt: string;
  }): Promise<void> {
    const nowIso = new Date().toISOString();
    for (const auth of this.authorizations.values()) {
      if (auth.electionId === input.electionId && auth.studentId === input.studentId && !auth.consumedAt) {
        auth.consumedAt = nowIso;
      }
    }
    this.authorizations.set(input.tokenHash, { ...input, consumedAt: null });
  }

  async hasStudentVoted(electionId: string, studentId: string): Promise<boolean> {
    return this.participations.some(
      (p) => p.election_id === electionId && p.student_id === studentId
    );
  }

  async deleteBallotAuthorizationsByElection(electionId: string): Promise<number> {
    let removed = 0;
    for (const [tokenHash, auth] of this.authorizations.entries()) {
      if (auth.electionId === electionId) {
        this.authorizations.delete(tokenHash);
        removed += 1;
      }
    }
    return removed;
  }

  async countBallotsForElection(electionId: string): Promise<number> {
    return this.anonymousBallots.filter((b) => b.election_id === electionId).length;
  }

  /** Simulates PostgreSQL BEFORE UPDATE OR DELETE trigger (dv_prevent_ballot_mutation). */
  attemptMutateAcceptedBallot(): never {
    throw new NormalizedStoreError(
      'Records in table dv_anonymous_ballots are immutable and cannot be modified or deleted.',
      403,
      'immutable'
    );
  }

  attemptDeleteParticipation(): never {
    throw new NormalizedStoreError(
      'Records in table dv_voter_participation are immutable and cannot be modified or deleted.',
      403,
      'immutable'
    );
  }

  async submitBallotAtomic(params: AtomicBallotSubmitParams): Promise<AtomicBallotSubmitResult> {
    const lockKey = `${params.electionId}::${params.studentId}`;
    return this.withRowLock(lockKey, async () => {
      if (this.simulatedIoDelayMs > 0) {
        await new Promise((r) => setTimeout(r, this.simulatedIoDelayMs));
      }

      // Take transactional savepoint snapshot so ANY failure rolls back completely
      const partLen = this.participations.length;
      const ballotLen = this.anonymousBallots.length;
      const selLen = this.ballotSelections.length;
      const prevAuth = params.authTokenHash
        ? this.authorizations.get(params.authTokenHash)
          ? { ...this.authorizations.get(params.authTokenHash)! }
          : null
        : null;

      try {
        // 1. Idempotent retry inside lock
        const retry = this.participations.find(
          (p) =>
            p.election_id === params.electionId &&
            p.student_id === params.studentId &&
            p.idempotency_key === params.idempotencyKey
        );
        if (retry) {
          return {
            receiptCode: retry.receipt_code,
            votedAt: retry.voted_at,
            wasDuplicateRetry: true,
          };
        }

        // 2. UNIQUE(election_id, student_id)
        if (
          this.participations.some(
            (p) => p.election_id === params.electionId && p.student_id === params.studentId
          )
        ) {
          throw new NormalizedStoreError(
            'A ballot has already been recorded for this student in this election.',
            409,
            'already_voted'
          );
        }

        // 3. Manual admin voting_open gate
        if (!params.electionIsOpen) {
          throw new NormalizedStoreError(
            'Voting is not currently open for this election.',
            403,
            'voting_closed'
          );
        }

        const student = this.students.get(params.studentId);
        if (!student || !student.is_eligible) {
          throw new NormalizedStoreError(
            'You are not eligible to vote in this election.',
            403,
            'ineligible'
          );
        }
        const account = this.accounts.get(params.studentId);
        if (!account || account.account_status !== 'approved') {
          throw new NormalizedStoreError(
            'Your student account must be approved by an administrator before voting.',
            403,
            'not_approved'
          );
        }
        const elig = this.eligibilities.get(lockKey);
        if (!elig || elig.eligibility_status !== 'eligible') {
          throw new NormalizedStoreError(
            'You are not eligible to vote in this election.',
            403,
            'ineligible'
          );
        }

        const now = new Date();
        const votedAt = now.toISOString();

        // 4. Consume single-use token inside transaction
        if (params.authTokenHash) {
          const auth = this.authorizations.get(params.authTokenHash);
          if (!auth || auth.electionId !== params.electionId || auth.studentId !== params.studentId) {
            throw new NormalizedStoreError(
              'Invalid or unauthorized voting authorization token.',
              403,
              'token_invalid'
            );
          }
          if (auth.consumedAt) {
            throw new NormalizedStoreError(
              'This single-use voting authorization token has already been used.',
              409,
              'token_used'
            );
          }
          if (new Date(auth.expiresAt).getTime() < now.getTime()) {
            throw new NormalizedStoreError(
              'Your voting authorization expired. Refresh the ballot screen to continue.',
              401,
              'token_expired'
            );
          }
          auth.consumedAt = votedAt;
        }

        if (!params.selections.length) {
          throw new NormalizedStoreError(
            'At least one ballot selection is required.',
            400,
            'invalid_ballot'
          );
        }

        // 5. Insert voter_participation (ZERO candidate selections / ZERO ballot_id)
        const receiptCode = `DV-${crypto.randomBytes(8).toString('hex').toUpperCase()}`;
        this.participations.push({
          id: `vp_${crypto.randomBytes(8).toString('hex')}`,
          election_id: params.electionId,
          student_id: params.studentId,
          department_id: student.department_id,
          department_code: student.department_code,
          academic_level: student.academic_level,
          idempotency_key: params.idempotencyKey,
          receipt_code: receiptCode,
          receipt_code_hash: hashReceiptCode(receiptCode),
          voted_at: votedAt,
        });

        // 6. Insert DETACHED anonymous ballot (15-min coarsened timestamp, ZERO voter link)
        const bucketMs = Math.floor(now.getTime() / (15 * 60 * 1000)) * (15 * 60 * 1000);
        const ballotId = crypto.randomUUID();
        this.anonymousBallots.push({
          id: ballotId,
          election_id: params.electionId,
          submitted_bucket_at: new Date(bucketMs).toISOString(),
        });

        if (this.injectFailureAfterBallotInsert) {
          const err = this.injectFailureAfterBallotInsert();
          if (err) throw err;
        }

        // 7. Insert detached selections with UNIQUE(ballot_id, position_id) + CHECK constraint
        const seenPositions = new Set<string>();
        for (const s of params.selections) {
          if (seenPositions.has(s.positionId)) {
            throw new NormalizedStoreError(
              `Duplicate selection for position ${s.positionId}.`,
              400,
              'invalid_ballot'
            );
          }
          seenPositions.add(s.positionId);
          const candId = s.candidateId?.trim() || null;
          if (s.choiceType === 'abstain' && candId !== null) {
            throw new NormalizedStoreError(
              'Abstain selection cannot specify a candidateId.',
              400,
              'invalid_ballot'
            );
          }
          if (s.choiceType !== 'abstain' && !candId) {
            throw new NormalizedStoreError(
              `Selection for ${s.positionId} requires a candidateId.`,
              400,
              'invalid_ballot'
            );
          }
          this.ballotSelections.push({
            id: crypto.randomUUID(),
            ballot_id: ballotId,
            election_id: params.electionId,
            position_id: s.positionId,
            candidate_id: candId,
            choice_type: s.choiceType,
          });
        }

        return { receiptCode, votedAt, wasDuplicateRetry: false };
      } catch (err) {
        // FULL ATOMIC ROLLBACK
        this.participations.length = partLen;
        this.anonymousBallots.length = ballotLen;
        this.ballotSelections.length = selLen;
        if (params.authTokenHash && prevAuth) {
          this.authorizations.set(params.authTokenHash, prevAuth);
        }
        throw err;
      }
    });
  }

  async getElectionTally(electionId: string): Promise<TallyAggregateRow[]> {
    const totalBallots = this.anonymousBallots.filter((b) => b.election_id === electionId).length;
    const grouped = new Map<string, TallyAggregateRow>();
    for (const s of this.ballotSelections) {
      if (s.election_id !== electionId) continue;
      const key = `${s.position_id}::${s.candidate_id ?? ''}::${s.choice_type}`;
      const existing = grouped.get(key);
      if (existing) {
        existing.selectionCount += 1;
      } else {
        grouped.set(key, {
          positionId: s.position_id,
          candidateId: s.candidate_id,
          choiceType: s.choice_type,
          selectionCount: 1,
          totalBallots,
        });
      }
    }
    return Array.from(grouped.values());
  }

  async getElectionTurnout(electionId: string): Promise<TurnoutAggregateRow[]> {
    const grouped = new Map<string, TurnoutAggregateRow>();
    for (const p of this.participations) {
      if (p.election_id !== electionId) continue;
      const key = `${p.department_id}::${p.academic_level}`;
      const existing = grouped.get(key);
      if (existing) {
        existing.votedCount += 1;
      } else {
        grouped.set(key, {
          departmentId: p.department_id,
          departmentCode: p.department_code,
          academicLevel: p.academic_level,
          votedCount: 1,
        });
      }
    }
    return Array.from(grouped.values());
  }

  async verifyReceiptByHash(
    receiptCodeHash: string,
    electionId?: string
  ): Promise<ReceiptVerificationRow | null> {
    const match = this.participations.find(
      (p) =>
        p.receipt_code_hash === receiptCodeHash &&
        (!electionId || p.election_id === electionId)
    );
    if (!match) return null;
    const ms = new Date(match.voted_at).getTime();
    const bucketMs = Math.floor(ms / (15 * 60 * 1000)) * (15 * 60 * 1000);
    return {
      electionId: match.election_id,
      votedAtBucket: new Date(bucketMs).toISOString(),
    };
  }

  async backfillHistoricalVotingData(input: {
    participations: NormalizedParticipationRow[];
    anonymousBallots: NormalizedAnonymousBallotRow[];
    ballotSelections: NormalizedBallotSelectionRow[];
  }): Promise<void> {
    for (const p of input.participations) {
      if (!this.participations.some((x) => x.election_id === p.election_id && x.student_id === p.student_id)) {
        this.participations.push({ ...p });
      }
    }
    for (const b of input.anonymousBallots) {
      if (!this.anonymousBallots.some((x) => x.id === b.id)) {
        this.anonymousBallots.push({ ...b });
      }
    }
    for (const s of input.ballotSelections) {
      if (!this.ballotSelections.some((x) => x.ballot_id === s.ballot_id && x.position_id === s.position_id)) {
        this.ballotSelections.push({ ...s });
      }
    }
  }
}
