import crypto from 'node:crypto';
import {
  coarsenTimestampToBucket,
  computeSha256Hex,
  generateNumericOtp,
  generateOpaqueSessionToken,
  generateReceiptCode,
  getFallbackSessionSecretHex,
  hashOpaqueToken,
  hashPasswordWithSalt,
  maskEmail,
  maskPhone,
  restoreFallbackSessionSecretHex,
  scrubSensitiveText,
  verifyPasswordWithSalt,
} from './crypto.ts';
import {
  evaluateOfficialRegisterMatch,
  maskMatricNumber,
  normalizeMatricNumber,
  normalizeName,
} from './approvalHelpers.ts';
import { canTransitionStatus, hasPermission, ROLE_PERMISSIONS } from './rbac.ts';
import {
  buildDeptVoteEmailHtml,
  checkResendRecipientPolicy,
  isResendConfigured,
  isTermiiConfigured,
  sendEmailNotification,
  sendSmsNotification,
} from './providers/notifications.ts';
import { promoteDraftPhotoToPublicPortrait } from './providers/candidateStorage.ts';
import { isSupabaseConfigured } from './providers/supabase.ts';
import {
  type PersistedEngineSnapshot,
  STATE_SNAPSHOT_SCHEMA_VERSION,
  readLocalSnapshot,
  readRemoteSnapshot,
  writeLocalSnapshotAtomic,
  writeRemoteSnapshot,
} from './providers/stateStore.ts';
import {
  type NormalizedVotingBackend,
  NormalizedStoreError,
  type TallyAggregateRow,
  hashReceiptCode,
} from './providers/votingStore.ts';
import { isSafePhotoReference, sanitizePlainText, sanitizeStringArray, validatePhotoDataUri } from '../shared/sanitize.ts';
import {
  type StoredPushSubscription,
  getPublicVapidKey,
  isWebPushConfigured,
  sendWebPushMessage,
} from './providers/webPush.ts';
import type {
  AccreditationStatus,
  AdminRoleType,
  AdminStudentVerificationDashboardPayload,
  AdminUserAccount,
  Announcement,
  AnnouncementAudience,
  AnnouncementCategory,
  AuditLogEntry,
  AuthSessionUser,
  BallotChoiceType,
  BallotPositionItem,
  BallotSelectionInput,
  CandidateApplication,
  CandidateApplicationRevision,
  CandidateApplicationStatus,
  CandidateEligibilityCheck,
  CandidateListSnapshot,
  CandidateLockPreview,
  CandidateReviewAction,
  CandidateReviewRecord,
  Department,
  DuplicateMatricReportEntry,
  Election,
  ElectionAccessCheckResult,
  ElectionEligibilityStatus,
  ElectionReportEntry,
  ElectionReportPayload,
  ElectionReportPosition,
  ElectionStatus,
  Faculty,
  IntegrationStatus,
  ManifestoSections,
  NotificationDeliveryRecord,
  NotificationItem,
  ParticipationStatus,
  PhotoPosition,
  Position,
  PositionResultSummary,
  PublicCandidateProfile,
  PublicReceiptVerificationResult,
  PublicTurnoutReport,
  PushStatusView,
  PushSubscriptionInput,
  RegisterMatchDiscrepancy,
  RegisterMatchStatus,
  RegistrationFailureEntry,
  RegistrationFailureReason,
  ResultPublicationReport,
  ResultReviewRecord,
  ResultReviewStatus,
  StudentAccountStatus,
  UserNotificationView,
  StudentApprovalActionType,
  StudentApprovalHistoryEntry,
  StudentApprovalPortalState,
  StudentBatchApprovalPreview,
  StudentBatchApprovalRecord,
  StudentCorrectionRequest,
  StudentRecord,
  StudentVerificationRowView,
  UnavailableBallotPosition,
  VotingReceipt,
} from '../shared/types.ts';
import { STUDENT_ACCOUNT_STATUS_LABELS } from '../shared/types.ts';

interface AccreditationRecord {
  id: string;
  electionId: string;
  studentId: string;
  status: AccreditationStatus;
  verificationMethod: 'admin_approval';
  accreditedAt: string | null;
  updatedAt: string;
}

interface StudentAccountInternal {
  id: string;
  studentId: string;
  email: string;
  phone: string | null;
  emailVerified: boolean;
  phoneVerified: boolean;
  passwordHash: string | null;
  passwordSalt: string | null;
  recoveryWordHash?: string | null;
  recoveryWordSalt?: string | null;
  accountStatus: StudentAccountStatus;
  registerMatchStatus: RegisterMatchStatus;
  matchLabel: string;
  submittedSnapshot: {
    fullName?: string;
    departmentId?: string;
    academicLevel?: number;
    email?: string;
    phone?: string | null;
  };
  discrepancies: RegisterMatchDiscrepancy[];
  assignedReviewerId: string | null;
  assignedReviewerName: string | null;
  latestDecisionReason: string | null;
  approvedById: string | null;
  approvedByName: string | null;
  approvedAt: string | null;
  recommendation: {
    decision: 'approve' | 'reject';
    byId: string;
    byName: string;
    reason: string;
    at: string;
  } | null;
  registeredAt: string;
  updatedAt: string;
}

interface ElectionVoterEligibilityInternal {
  electionId: string;
  studentId: string;
  eligibilityStatus: ElectionEligibilityStatus;
  participationStatus: ParticipationStatus;
  exclusionReason: string | null;
  evaluatedByName: string | null;
  evaluatedAt: string;
  votedAt: string | null;
}

interface StudentOtpChallengeInternal {
  id: string;
  studentAccountId: string;
  email: string;
  channel: 'email' | 'sms';
  purpose: 'verify_contact' | 'login' | 'password_recovery';
  otpHash: string;
  otpSalt: string;
  attempts: number;
  maxAttempts: number;
  expiresAtMs: number;
  consumedAt: string | null;
  createdAt: string;
}

interface AnonymousBallotAuthInternal {
  id: string;
  electionId: string;
  studentId: string;
  tokenHash: string;
  expiresAtMs: number;
  consumedAt: string | null;
  createdAt: string;
}

interface VotingEntitlementRecord {
  id: string;
  electionId: string;
  studentId: string;
  canVote: boolean;
  votingAuthUnlockedAt: string | null;
  consumedAt: string | null;
}

interface VoterParticipationRecord {
  id: string;
  electionId: string;
  studentId: string;
  departmentId: string;
  academicLevel: number;
  idempotencyKey: string;
  receiptCode: string;
  votedAt: string;
}

// STRICTLY DETACHED ANONYMOUS BALLOT DOMAIN
// Contains ZERO studentId, userId, matricNumber, deviceHash, or receiptCode.
interface AnonymousBallotRecord {
  id: string;
  electionId: string;
  submittedBucketAt: string;
}

interface BallotSelectionRecord {
  id: string;
  ballotId: string;
  electionId: string;
  positionId: string;
  candidateId: string | null;
  choiceType: BallotChoiceType;
}

interface ApprovedCandidateRecord {
  id: string;
  electionId: string;
  positionId: string;
  applicationId: string;
  studentId: string;
  ballotOrder: number;
  isPublished: boolean;
  approvedAt: string;
}

export class DomainError extends Error {
  statusCode: number;
  retryAfterSeconds?: number;
  constructor(message: string, statusCode = 400, retryAfterSeconds?: number) {
    super(message);
    this.statusCode = statusCode;
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

export interface CsvPreviewRow {
  rowNumber: number;
  fullName: string;
  matricNumber: string;
  departmentCode: string;
  academicLevel: number;
  verifiedEmail: string;
  verifiedPhone: string;
  valid: boolean;
  errors: string[];
}

export interface SecurityAlert {
  id: string;
  severity: 'info' | 'warning' | 'high';
  category: string;
  message: string;
  createdAt: string;
}

// Exact generated portrait asset URL strings (served from /src/assets/images/)
const PORTRAIT_URLS = {
  p1: '/src/assets/images/candidate_portrait_1_1796457058069.jpg',
  p2: '/src/assets/images/candidate_portrait_2_1796457057752.jpg',
  p3: '/src/assets/images/candidate_portrait_3_1796457059827.jpg',
  p4: '/src/assets/images/candidate_portrait_4_1796457058528.jpg',
};

export function escapeCsvCell(value: string | number | null | undefined): string {
  const raw = String(value ?? '');
  // Mitigate spreadsheet formula injection (=, +, -, @)
  const safe = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  if (/[",\n\r]/.test(safe)) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}

export function parseCsvLine(line: string): string[] {
  const result: string[] = [];
  let current = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === ',' && !inQuotes) {
      result.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }
  result.push(current.trim());
  return result;
}

export class ElectionEngine {
  private faculties: Faculty[] = [];
  private departments: Department[] = [];
  private students: StudentRecord[] = [];
  private elections: Election[] = [];
  private positions: Position[] = [];
  private applications: CandidateApplication[] = [];
  private applicationRevisions: CandidateApplicationRevision[] = [];
  private reviewRecords: CandidateReviewRecord[] = [];
  private candidateSnapshots: CandidateListSnapshot[] = [];
  private appRefSeq = 11;
  private candidates: ApprovedCandidateRecord[] = [];
  private announcements: Announcement[] = [];
  private adminUsers: AdminUserAccount[] = [];
  private accreditations: AccreditationRecord[] = [];
  private entitlements: VotingEntitlementRecord[] = [];
  private participations: VoterParticipationRecord[] = [];

  // Detached anonymous ballot storage (ZERO voter identity!)
  private anonymousBallots: AnonymousBallotRecord[] = [];
  private ballotSelections: BallotSelectionRecord[] = [];

  // Administrator-Controlled Student Approval, OTP & Anonymous Authorization state
  private studentAccounts: StudentAccountInternal[] = [];
  private approvalHistory: StudentApprovalHistoryEntry[] = [];
  private approvalBatches: StudentBatchApprovalRecord[] = [];
  private correctionRequests: StudentCorrectionRequest[] = [];
  private electionEligibilities: ElectionVoterEligibilityInternal[] = [];
  private otpChallenges: StudentOtpChallengeInternal[] = [];
  private anonymousBallotAuths: AnonymousBallotAuthInternal[] = [];
  private loginFailedBuckets = new Map<string, { attempts: number; lockedUntilMs: number | null }>();
  private recoveryFailedBuckets = new Map<string, { attempts: number; lockedUntilMs: number | null }>();
  private registrationFailures: RegistrationFailureEntry[] = [];
  private duplicateMatricReports: DuplicateMatricReportEntry[] = [];

  // Reconciled reports & publications
  private publications = new Map<string, ResultPublicationReport>();
  private resultReviews = new Map<string, ResultReviewRecord>();

  private auditLogs: AuditLogEntry[] = [];
  private notifications: NotificationItem[] = [];
  private notificationReads = new Map<string, string>(); // key: `${userId}::${notificationId}` -> readAt ISO
  private pushSubscriptions: StoredPushSubscription[] = [];
  private notificationDeliveries: NotificationDeliveryRecord[] = [];
  private securityAlerts: SecurityAlert[] = [];

  // In-flight mutexes to serialize simultaneous concurrent hits
  private activeBallotLocks = new Set<string>();
  private activeRegistrationLocks = new Set<string>();

  // First-run admin passcode claim hash (used only when ADMIN_BOOTSTRAP_PASSCODE env var is unset)
  private claimedAdminPasscode: { hash: string; salt: string } | null = null;

  // Per-officer individual credentials (scrypt-hashed; once set for an officer, replaces shared bootstrap passcode)
  private adminCredentials = new Map<
    string,
    {
      hash: string;
      salt: string;
      updatedAt: string;
      updatedBy: string;
      mustChangePassword: boolean;
      credentialVersion: number;
      failedAttempts: number;
      lockedUntilMs: number | null;
    }
  >();

  // Login failure tracking for officers still using the initial shared bootstrap passcode
  private adminBootstrapAttempts = new Map<
    string,
    { failedAttempts: number; lockedUntilMs: number | null }
  >();

  private nowProvider: () => Date;
  private persistenceFilePath: string | null = null;
  private remotePersistenceEnabled = false;
  private remotePersistTimer: ReturnType<typeof setTimeout> | null = null;
  private hydrated = false;
  private isDemoSeeded = false;
  private lastImportedSnapshotAtMs = 0;
  private lastImportedSnapshotVersion: number | null = null;
  private normalizedVotingStore: NormalizedVotingBackend | null = null;

  /** Returns true when ADMIN_SUPER_EMAIL is set to a non-empty value (never exposes the address). */
  isSuperAdminEmailConfigured(): boolean {
    return Boolean(this.readNormalizedEnv('ADMIN_SUPER_EMAIL'));
  }

  private readNormalizedEnv(
    name: 'ADMIN_SUPER_EMAIL' | 'ADMIN_BOOTSTRAP_PASSCODE'
  ): string | null {
    const raw = process.env[name];
    if (!raw) return null;
    let trimmed = raw.trim();
    if (
      trimmed.length >= 2 &&
      ((trimmed.startsWith('"') && trimmed.endsWith('"')) ||
        (trimmed.startsWith("'") && trimmed.endsWith("'")))
    ) {
      trimmed = trimmed.slice(1, -1).trim();
    }
    return trimmed.length > 0 ? trimmed : null;
  }

  private syncSuperAdminEmailFromEnv(): void {
    if (this.isDemoSeeded) return;
    const rawEmail = this.readNormalizedEnv('ADMIN_SUPER_EMAIL');
    if (!rawEmail) return;
    const configuredEmail = rawEmail.toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(configuredEmail)) return;

    const superAdmin = this.adminUsers.find(
      (a) => a.id === 'adm_super' || a.role === 'super_admin'
    );
    const conflict = this.adminUsers.find(
      (a) => a.id !== superAdmin?.id && a.email.toLowerCase() === configuredEmail
    );
    if (conflict) return;

    if (superAdmin) {
      const previousEmail = superAdmin.email.toLowerCase();
      if (previousEmail !== configuredEmail) {
        superAdmin.email = configuredEmail;
        superAdmin.isActive = true;
        this.adminBootstrapAttempts.delete(superAdmin.id);
        if (this.readNormalizedEnv('ADMIN_BOOTSTRAP_PASSCODE')) {
          this.adminCredentials.delete(superAdmin.id);
        }
      }
    } else {
      this.adminUsers.push({
        id: 'adm_super',
        fullName: 'Super Administrator',
        email: configuredEmail,
        role: 'super_admin',
        departmentId: null,
        departmentName: 'All Departments',
        isActive: true,
      });
    }
  }

  constructor(options?: {
    nowProvider?: () => Date;
    seedDemoData?: boolean;
    persistenceFilePath?: string | null;
    enableRemotePersistence?: boolean;
  }) {
    this.nowProvider = options?.nowProvider ?? (() => new Date());
    this.persistenceFilePath = options?.persistenceFilePath ?? null;
    this.remotePersistenceEnabled = Boolean(options?.enableRemotePersistence);
    this.isDemoSeeded = Boolean(options?.seedDemoData);
    this.seedInitialData(this.isDemoSeeded);
    if (this.persistenceFilePath) {
      const local = readLocalSnapshot(this.persistenceFilePath);
      if (local) {
        this.importSnapshot(local);
      }
    }
  }

  /**
   * Configures durable state persistence (called by server.ts on live startup;
   * isolated unit tests leave persistence disabled by default).
   */
  configurePersistence(options: {
    filePath: string | null;
    enableRemote?: boolean;
  }): void {
    this.persistenceFilePath = options.filePath;
    this.remotePersistenceEnabled = Boolean(options.enableRemote);
  }

  /**
   * Attaches the normalized PostgreSQL voting repository (Migration 012) or a
   * deterministic transactional test backend for atomic ACID ballot operations.
   */
  setNormalizedVotingBackend(backend: NormalizedVotingBackend | null): void {
    this.normalizedVotingStore = backend;
  }

  getNormalizedVotingBackend(): NormalizedVotingBackend | null {
    return this.normalizedVotingStore;
  }

  /** Idempotently syncs students, accounts, and election eligibilities to normalized tables. */
  async syncNormalizedIdentityAndEligibility(
    onlyStudentId?: string,
    options?: { skipStudentUpsert?: boolean }
  ): Promise<void> {
    if (!this.normalizedVotingStore) return;
    const students = onlyStudentId
      ? this.students.filter((s) => s.id === onlyStudentId)
      : this.students;
    if (students.length && !options?.skipStudentUpsert) {
      await this.normalizedVotingStore.upsertStudents(
        students.map((s) => ({
          id: s.id,
          matric_number: s.matricNumber,
          full_name: s.fullName,
          department_id: s.departmentId,
          department_code: s.departmentCode,
          department_name: s.departmentName,
          academic_level: s.academicLevel,
          verified_email: s.verifiedEmail ?? null,
          verified_phone: s.verifiedPhone ?? null,
          student_status: s.studentStatus ?? 'active',
          is_eligible: s.isEligible,
        }))
      );
    }

    const accounts = onlyStudentId
      ? this.studentAccounts.filter((a) => a.studentId === onlyStudentId)
      : this.studentAccounts;
    if (accounts.length) {
      await this.normalizedVotingStore.upsertStudentAccounts(
        accounts.map((a) => ({
          id: a.id,
          student_id: a.studentId,
          email: a.email.trim() ? a.email.trim().toLowerCase() : null,
          phone: a.phone ?? null,
          password_hash: a.passwordHash,
          password_salt: a.passwordSalt,
          account_status: a.accountStatus,
          email_verified: a.emailVerified,
          phone_verified: a.phoneVerified,
          approved_by_id: a.approvedById ?? null,
          approved_at: a.approvedAt ?? null,
        }))
      );
    }

    const eligRows: Array<{
      election_id: string;
      student_id: string;
      eligibility_status: 'eligible' | 'ineligible' | 'not_eligible' | 'pending_review' | 'excluded';
      exclusion_reason: string | null;
    }> = [];
    for (const election of this.elections) {
      for (const s of students) {
        const rec = this.electionEligibilities.find(
          (ev) => ev.electionId === election.id && ev.studentId === s.id
        );
        const computedStatus = rec
          ? rec.eligibilityStatus
          : s.isEligible && election.participatingDepartmentIds.includes(s.departmentId)
            ? 'eligible'
            : 'not_eligible';
        eligRows.push({
          election_id: election.id,
          student_id: s.id,
          eligibility_status: computedStatus,
          exclusion_reason: rec?.exclusionReason ?? null,
        });
      }
    }
    if (eligRows.length) {
      await this.normalizedVotingStore.upsertEligibilities(eligRows);
    }
  }

  /**
   * One-time idempotent backfill from hydrated snapshot into normalized tables.
   * Uses ON CONFLICT DO NOTHING so existing immutable PostgreSQL ballots are never modified.
   */
  async backfillNormalizedVotingStore(): Promise<void> {
    if (!this.normalizedVotingStore) return;
    await this.syncNormalizedIdentityAndEligibility();
    await this.normalizedVotingStore.backfillHistoricalVotingData({
      participations: this.participations.map((p) => {
        const dept = this.departments.find((d) => d.id === p.departmentId);
        return {
          id: p.id,
          election_id: p.electionId,
          student_id: p.studentId,
          department_id: p.departmentId,
          department_code: dept?.code ?? p.departmentId,
          academic_level: p.academicLevel,
          idempotency_key: p.idempotencyKey,
          receipt_code: p.receiptCode,
          receipt_code_hash: hashReceiptCode(p.receiptCode),
          voted_at: p.votedAt,
        };
      }),
      anonymousBallots: this.anonymousBallots.map((b) => ({
        id: b.id,
        election_id: b.electionId,
        submitted_bucket_at: b.submittedBucketAt,
      })),
      ballotSelections: this.ballotSelections.map((sel) => ({
        id: sel.id,
        ballot_id: sel.ballotId,
        election_id: sel.electionId,
        position_id: sel.positionId,
        candidate_id: sel.candidateId,
        choice_type: sel.choiceType,
      })),
    });
  }

  /** Hydrates state from remote Supabase snapshot (if configured) or local atomic disk file. */
  async hydrateFromPersistence(): Promise<'remote' | 'local' | 'fresh'> {
    if (this.hydrated) return 'local';
    this.hydrated = true;

    const remote = this.remotePersistenceEnabled ? await readRemoteSnapshot() : null;
    const local = this.persistenceFilePath ? readLocalSnapshot(this.persistenceFilePath) : null;

    const remoteMs = remote ? new Date(remote.savedAt).getTime() : 0;
    const localMs = local ? new Date(local.savedAt).getTime() : 0;

    if (remote && (!local || remoteMs >= localMs)) {
      this.importSnapshot(remote);
      if (this.persistenceFilePath) {
        try {
          writeLocalSnapshotAtomic(this.persistenceFilePath, remote);
        } catch (err) {
          console.warn('[DEPT-VOTE Persistence] Could not mirror remote snapshot locally:', err);
        }
      }
      return 'remote';
    }
    if (local) {
      this.importSnapshot(local);
      return 'local';
    }
    return 'fresh';
  }

  /**
   * Checks the remote Supabase snapshot and imports it when another serverless
   * instance has written a newer version or timestamp. Always re-syncs
   * ADMIN_SUPER_EMAIL from environment variables.
   */
  async refreshRemoteSnapshotIfStale(): Promise<boolean> {
    if (!this.remotePersistenceEnabled) {
      this.syncSuperAdminEmailFromEnv();
      return false;
    }
    const remote = await readRemoteSnapshot();
    if (!remote) {
      this.syncSuperAdminEmailFromEnv();
      return false;
    }
    const remoteMs = Number.isFinite(new Date(remote.savedAt).getTime())
      ? new Date(remote.savedAt).getTime()
      : 0;
    const hasNewerVersion =
      typeof remote.version === 'number' &&
      (this.lastImportedSnapshotVersion === null || remote.version > this.lastImportedSnapshotVersion);
    const hasNewerTimestamp = remoteMs > this.lastImportedSnapshotAtMs;

    if (hasNewerVersion || hasNewerTimestamp) {
      this.importSnapshot(remote);
      if (this.persistenceFilePath) {
        try {
          writeLocalSnapshotAtomic(this.persistenceFilePath, remote);
        } catch {
          // Best-effort local mirror on serverless instances
        }
      }
      return true;
    }

    this.syncSuperAdminEmailFromEnv();
    return false;
  }

  /** Exports a serializable snapshot of all engine domains (keeping ballots strictly detached). */
  exportSnapshot(): PersistedEngineSnapshot {
    return {
      schemaVersion: STATE_SNAPSHOT_SCHEMA_VERSION,
      savedAt: this.now().toISOString(),
      state: {
        faculties: this.faculties,
        departments: this.departments,
        students: this.students,
        elections: this.elections,
        positions: this.positions,
        applications: this.applications,
        applicationRevisions: this.applicationRevisions,
        reviewRecords: this.reviewRecords,
        candidateSnapshots: this.candidateSnapshots,
        appRefSeq: this.appRefSeq,
        candidates: this.candidates,
        announcements: this.announcements,
        adminUsers: this.adminUsers,
        accreditations: this.accreditations,
        entitlements: this.entitlements,
        participations: this.participations,
        anonymousBallots: this.anonymousBallots,
        ballotSelections: this.ballotSelections,
        studentAccounts: this.studentAccounts,
        approvalHistory: this.approvalHistory,
        approvalBatches: this.approvalBatches,
        correctionRequests: this.correctionRequests,
        electionEligibilities: this.electionEligibilities,
        otpChallenges: this.otpChallenges,
        anonymousBallotAuths: this.anonymousBallotAuths,
        loginFailedBuckets: Array.from(this.loginFailedBuckets.entries()),
        recoveryFailedBuckets: Array.from(this.recoveryFailedBuckets.entries()),
        registrationFailures: this.registrationFailures.slice(0, 200),
        duplicateMatricReports: this.duplicateMatricReports.slice(0, 200),
        publications: Array.from(this.publications.entries()),
        resultReviews: Array.from(this.resultReviews.entries()),
        auditLogs: this.auditLogs,
        notifications: this.notifications,
        notificationReads: Array.from(this.notificationReads.entries()),
        pushSubscriptions: this.pushSubscriptions,
        notificationDeliveries: this.notificationDeliveries.slice(0, 500),
        securityAlerts: this.securityAlerts,
        claimedAdminPasscode: this.claimedAdminPasscode,
        adminCredentials: Array.from(this.adminCredentials.entries()),
        adminBootstrapAttempts: Array.from(this.adminBootstrapAttempts.entries()),
        fallbackSessionSecretHex: getFallbackSessionSecretHex(),
      },
    };
  }

  /** Restores engine domains from a validated snapshot object. */
  importSnapshot(snapshot: PersistedEngineSnapshot): void {
    const s = snapshot.state;
    if (Array.isArray(s.faculties)) this.faculties = s.faculties as Faculty[];
    if (Array.isArray(s.departments)) this.departments = s.departments as Department[];
    if (Array.isArray(s.students)) this.students = s.students as StudentRecord[];
    if (Array.isArray(s.elections)) {
      this.elections = (s.elections as Election[]).map((el) => ({
        ...el,
        settings: {
          ...el.settings,
          autoPublishApprovedCandidates: true,
          maxCandidatePhotoKb: Math.max(el.settings?.maxCandidatePhotoKb ?? 10240, 10240),
        },
      }));
    }
    if (Array.isArray(s.positions)) this.positions = s.positions as Position[];
    if (Array.isArray(s.applications)) this.applications = s.applications as CandidateApplication[];
    if (Array.isArray(s.applicationRevisions)) {
      this.applicationRevisions = s.applicationRevisions as CandidateApplicationRevision[];
    }
    if (Array.isArray(s.reviewRecords)) this.reviewRecords = s.reviewRecords as CandidateReviewRecord[];
    if (Array.isArray(s.candidateSnapshots)) {
      this.candidateSnapshots = s.candidateSnapshots as CandidateListSnapshot[];
    }
    if (typeof s.appRefSeq === 'number') this.appRefSeq = s.appRefSeq;
    if (Array.isArray(s.candidates)) this.candidates = s.candidates as ApprovedCandidateRecord[];
    if (Array.isArray(s.announcements)) this.announcements = s.announcements as Announcement[];
    if (Array.isArray(s.adminUsers)) this.adminUsers = s.adminUsers as AdminUserAccount[];
    if (Array.isArray(s.accreditations)) this.accreditations = s.accreditations as AccreditationRecord[];
    if (Array.isArray(s.entitlements)) this.entitlements = s.entitlements as VotingEntitlementRecord[];
    if (Array.isArray(s.participations)) {
      this.participations = s.participations as VoterParticipationRecord[];
    }
    if (Array.isArray(s.anonymousBallots)) {
      this.anonymousBallots = s.anonymousBallots as AnonymousBallotRecord[];
    }
    if (Array.isArray(s.ballotSelections)) {
      this.ballotSelections = s.ballotSelections as BallotSelectionRecord[];
    }
    if (Array.isArray(s.studentAccounts)) {
      this.studentAccounts = s.studentAccounts as StudentAccountInternal[];
    }
    if (Array.isArray(s.approvalHistory)) {
      this.approvalHistory = s.approvalHistory as StudentApprovalHistoryEntry[];
    }
    if (Array.isArray(s.approvalBatches)) {
      this.approvalBatches = s.approvalBatches as StudentBatchApprovalRecord[];
    }
    if (Array.isArray(s.correctionRequests)) {
      this.correctionRequests = s.correctionRequests as StudentCorrectionRequest[];
    }
    if (Array.isArray(s.electionEligibilities)) {
      this.electionEligibilities = s.electionEligibilities as ElectionVoterEligibilityInternal[];
    }
    if (Array.isArray(s.otpChallenges)) {
      this.otpChallenges = s.otpChallenges as StudentOtpChallengeInternal[];
    }
    if (Array.isArray(s.anonymousBallotAuths)) {
      this.anonymousBallotAuths = s.anonymousBallotAuths as AnonymousBallotAuthInternal[];
    }
    if (Array.isArray(s.loginFailedBuckets)) {
      this.loginFailedBuckets = new Map(
        s.loginFailedBuckets as Array<[string, { attempts: number; lockedUntilMs: number | null }]>
      );
    }
    if (Array.isArray(s.recoveryFailedBuckets)) {
      this.recoveryFailedBuckets = new Map(
        s.recoveryFailedBuckets as Array<[string, { attempts: number; lockedUntilMs: number | null }]>
      );
    }
    if (Array.isArray(s.registrationFailures)) {
      this.registrationFailures = s.registrationFailures as RegistrationFailureEntry[];
    }
    if (Array.isArray(s.duplicateMatricReports)) {
      this.duplicateMatricReports = s.duplicateMatricReports as DuplicateMatricReportEntry[];
    }
    if (Array.isArray(s.publications)) {
      this.publications = new Map(s.publications as Array<[string, ResultPublicationReport]>);
    }
    if (Array.isArray(s.resultReviews)) {
      this.resultReviews = new Map(s.resultReviews as Array<[string, ResultReviewRecord]>);
    }
    if (Array.isArray(s.auditLogs)) this.auditLogs = s.auditLogs as AuditLogEntry[];
    if (Array.isArray(s.notifications)) this.notifications = s.notifications as NotificationItem[];
    if (Array.isArray(s.notificationReads)) {
      this.notificationReads = new Map(s.notificationReads as Array<[string, string]>);
    }
    if (Array.isArray(s.pushSubscriptions)) {
      this.pushSubscriptions = s.pushSubscriptions as StoredPushSubscription[];
    }
    if (Array.isArray(s.notificationDeliveries)) {
      this.notificationDeliveries = s.notificationDeliveries as NotificationDeliveryRecord[];
    }
    if (Array.isArray(s.securityAlerts)) this.securityAlerts = s.securityAlerts as SecurityAlert[];
    if (s.claimedAdminPasscode !== undefined) {
      this.claimedAdminPasscode = s.claimedAdminPasscode as { hash: string; salt: string } | null;
    }
    if (Array.isArray(s.adminCredentials)) {
      this.adminCredentials = new Map(
        s.adminCredentials as Array<
          [
            string,
            {
              hash: string;
              salt: string;
              updatedAt: string;
              updatedBy: string;
              mustChangePassword: boolean;
              credentialVersion: number;
              failedAttempts: number;
              lockedUntilMs: number | null;
            },
          ]
        >
      );
    }
    if (Array.isArray(s.adminBootstrapAttempts)) {
      this.adminBootstrapAttempts = new Map(
        s.adminBootstrapAttempts as Array<
          [string, { failedAttempts: number; lockedUntilMs: number | null }]
        >
      );
    }
    if (typeof s.fallbackSessionSecretHex === 'string') {
      restoreFallbackSessionSecretHex(s.fallbackSessionSecretHex);
    }
    const importedMs = new Date(snapshot.savedAt).getTime();
    if (Number.isFinite(importedMs) && importedMs > this.lastImportedSnapshotAtMs) {
      this.lastImportedSnapshotAtMs = importedMs;
    }
    if (
      typeof snapshot.version === 'number' &&
      (this.lastImportedSnapshotVersion === null || snapshot.version > this.lastImportedSnapshotVersion)
    ) {
      this.lastImportedSnapshotVersion = snapshot.version;
    }
    // Always re-apply ADMIN_SUPER_EMAIL from server environment so older snapshots never shadow it
    this.syncSuperAdminEmailFromEnv();
  }

  /** Atomically flushes the current snapshot to local disk immediately. */
  flushPersistenceSync(): void {
    if (!this.persistenceFilePath) return;
    try {
      const snapshot = this.exportSnapshot();
      writeLocalSnapshotAtomic(this.persistenceFilePath, snapshot);
    } catch (err) {
      console.error('[DEPT-VOTE Persistence] Failed to write local state snapshot:', err);
    }
  }

  /** Persists locally right away (atomic) and debounces optional remote Postgres sync. */
  schedulePersist(): void {
    const snapshot =
      this.persistenceFilePath || this.remotePersistenceEnabled ? this.exportSnapshot() : null;
    if (!snapshot) return;

    if (this.persistenceFilePath) {
      try {
        writeLocalSnapshotAtomic(this.persistenceFilePath, snapshot);
      } catch (err) {
        console.error('[DEPT-VOTE Persistence] Local snapshot write failed:', err);
      }
    }

    if (this.remotePersistenceEnabled) {
      if (this.remotePersistTimer) clearTimeout(this.remotePersistTimer);
      this.remotePersistTimer = setTimeout(() => {
        this.remotePersistTimer = null;
        void writeRemoteSnapshot(this.exportSnapshot());
      }, 250);
    }
  }

  /** Forces an immediate remote Supabase snapshot write (useful before shutdown). */
  async flushRemotePersistenceNow(): Promise<boolean> {
    if (!this.remotePersistenceEnabled) return false;
    if (this.remotePersistTimer) {
      clearTimeout(this.remotePersistTimer);
      this.remotePersistTimer = null;
    }
    return writeRemoteSnapshot(this.exportSnapshot());
  }

  /** Helper for tests to simulate trusted server clock changes. */
  setNowProvider(fn: () => Date): void {
    this.nowProvider = fn;
  }

  now(): Date {
    return this.nowProvider();
  }

  private recordAudit(input: {
    electionId?: string | null;
    actorId?: string | null;
    actorName: string;
    actorRole: string;
    action: string;
    targetType: string;
    targetId?: string | null;
    details: string;
  }): void {
    this.auditLogs.unshift({
      id: `aud_${crypto.randomUUID().slice(0, 8)}`,
      electionId: input.electionId ?? null,
      actorId: input.actorId ?? null,
      actorName: input.actorName,
      actorRole: input.actorRole,
      action: input.action,
      targetType: input.targetType,
      targetId: input.targetId ?? null,
      details: scrubSensitiveText(input.details),
      createdAt: this.now().toISOString(),
    });
  }

  private recordAlert(severity: SecurityAlert['severity'], category: string, message: string): void {
    this.securityAlerts.unshift({
      id: `alt_${crypto.randomUUID().slice(0, 8)}`,
      severity,
      category,
      message,
      createdAt: this.now().toISOString(),
    });
  }

  private async dispatchNotification(input: {
    eventType: string;
    recipientLabel: string;
    email?: string | null;
    phone?: string | null;
    title: string;
    body: string;
  }): Promise<void> {
    const createdAt = this.now().toISOString();
    this.notifications.unshift({
      id: `ntf_${crypto.randomUUID().slice(0, 8)}`,
      channel: 'in_app',
      eventType: input.eventType,
      recipientLabel: input.recipientLabel,
      title: input.title,
      body: input.body,
      deliveryStatus: 'sent',
      createdAt,
    });

    if (input.email) {
      let status: NotificationItem['deliveryStatus'] = 'failed';
      let deliveryDetail: string | null = null;
      let providerMessageId: string | null = null;
      try {
        const res = await sendEmailNotification({
          to: input.email,
          subject: `[DEPT-VOTE] ${input.title}`,
          text: input.body,
          html: buildDeptVoteEmailHtml({
            title: input.title,
            body: input.body,
            eventType: input.eventType,
          }),
        });
        status = res.status;
        deliveryDetail = res.detail ? scrubSensitiveText(res.detail) : null;
        providerMessageId = res.providerMessageId ?? null;
      } catch (err) {
        console.error('[DEPT-VOTE Email Dispatch Error]', err);
        status = 'failed';
        deliveryDetail =
          err instanceof Error ? scrubSensitiveText(err.message) : 'Unexpected email dispatch error.';
      }
      this.notifications.unshift({
        id: `ntf_${crypto.randomUUID().slice(0, 8)}`,
        channel: 'email',
        eventType: input.eventType,
        recipientLabel: input.email,
        title: input.title,
        body: input.body,
        deliveryStatus: status,
        deliveryDetail,
        providerMessageId,
        createdAt,
      });
    }

    if (input.phone) {
      let status: NotificationItem['deliveryStatus'] = 'failed';
      let deliveryDetail: string | null = null;
      let providerMessageId: string | null = null;

      if (!isTermiiConfigured()) {
        status = 'not_configured';
        deliveryDetail = 'SMS delivery is not configured (optional Termii credentials not set).';
      } else {
        try {
          const res = await sendSmsNotification({
            to: input.phone,
            message: `${input.title}: ${input.body.slice(0, 140)}`,
          });
          status = res.errorCode === 'not_configured' ? 'not_configured' : res.status;
          deliveryDetail = res.detail ? scrubSensitiveText(res.detail) : null;
          providerMessageId = res.providerMessageId ?? null;
        } catch (err) {
          console.error('[DEPT-VOTE SMS Dispatch Error]', err);
          status = 'failed';
          deliveryDetail =
            err instanceof Error ? scrubSensitiveText(err.message) : 'Unexpected SMS dispatch error.';
        }
      }

      this.notifications.unshift({
        id: `ntf_${crypto.randomUUID().slice(0, 8)}`,
        channel: 'sms',
        eventType: input.eventType,
        recipientLabel: input.phone,
        title: input.title,
        body: input.body,
        deliveryStatus: status,
        deliveryDetail,
        providerMessageId,
        createdAt,
      });
    }
  }

  // ==========================================================================
  // SEED DATA — Realistic NUESA Faculty of Engineering
  // ==========================================================================
  private seedInitialData(seedDemoData: boolean): void {
    const facId = 'fac_eng';
    this.faculties = [
      {
        id: facId,
        code: 'ENG',
        name: 'Faculty of Engineering',
        tagline: 'Towards Indigenous Technological Advancement.',
        description:
          'The Nigerian Universities Engineering Students Association (NUESA) Faculty Chapter coordinates academic representation, technical innovation projects, student welfare, and transparent democratic governance across six accredited engineering departments.',
        deanName: seedDemoData
          ? 'Prof. Adebayo O. Ogunleye, FNSE'
          : 'Office of the Dean, Faculty of Engineering',
      },
    ];

    this.departments = [
      { id: 'dept_cve', facultyId: facId, code: 'CIE', name: 'Civil Engineering', hodName: seedDemoData ? 'Dr. Chinedu Okeke' : 'Head of Department', description: 'Structural design, geotechnical engineering, highway systems, water resources, and sustainable construction.' },
      { id: 'dept_mee', facultyId: facId, code: 'MEE', name: 'Mechanical Engineering', hodName: seedDemoData ? 'Dr. Ibrahim Musa' : 'Head of Department', description: 'Thermodynamics, manufacturing processes, robotics, materials science, and energy systems.' },
      { id: 'dept_eee', facultyId: facId, code: 'EEE', name: 'Electrical & Electronics Engineering', hodName: seedDemoData ? 'Prof. Funmilayo Adeyemi' : 'Head of Department', description: 'Power systems, control engineering, telecommunications, and power electronics.' },
      { id: 'dept_cpe', facultyId: facId, code: 'COE', name: 'Computer Engineering', hodName: seedDemoData ? 'Dr. Tunde Bakare' : 'Head of Department', description: 'Embedded systems, digital hardware design, computer networks, and software engineering.' },
      { id: 'dept_che', facultyId: facId, code: 'CHE', name: 'Chemical Engineering', hodName: seedDemoData ? 'Dr. Ngozi Nwosu' : 'Head of Department', description: 'Process design, reaction kinetics, biochemical systems, and industrial environmental engineering.' },
      { id: 'dept_age', facultyId: facId, code: 'AGE', name: 'Agricultural Engineering', hodName: seedDemoData ? 'Dr. Musibau Adeyemi' : 'Head of Department', description: 'Farm power and machinery, soil and water conservation, irrigation systems, post-harvest processing, and biosystems engineering.' },
    ];

    const seedStudentsRaw: Array<[string, string, string, number, string, string]> = [
      ['ENG/COE/2021/001', 'Amina Yusuf', 'dept_cpe', 500, 'amina.yusuf@nuesa.edu.ng', '+2348031000001'],
      ['ENG/EEE/2021/002', 'Chukwudi Okafor', 'dept_eee', 500, 'chukwudi.okafor@nuesa.edu.ng', '+2348031000002'],
      ['ENG/CIE/2022/003', 'Temitope Adewale', 'dept_cve', 400, 'temitope.adewale@nuesa.edu.ng', '+2348031000003'],
      ['ENG/MEE/2022/004', 'Sadiq Bello', 'dept_mee', 400, 'sadiq.bello@nuesa.edu.ng', '+2348031000004'],
      ['ENG/CHE/2022/005', 'Nneka Eze', 'dept_che', 400, 'nneka.eze@nuesa.edu.ng', '+2348031000005'],
      ['ENG/COE/2022/006', 'Oluwaseun Balogun', 'dept_cpe', 400, 'seun.balogun@nuesa.edu.ng', '+2348031000006'],
      ['ENG/EEE/2022/007', 'Fatima Abdullahi', 'dept_eee', 400, 'fatima.abdullahi@nuesa.edu.ng', '+2348031000007'],
      ['ENG/MEE/2023/008', 'Daniel Udoh', 'dept_mee', 300, 'daniel.udoh@nuesa.edu.ng', '+2348031000008'],
      ['ENG/CIE/2023/009', 'Zainab Lawal', 'dept_cve', 300, 'zainab.lawal@nuesa.edu.ng', '+2348031000009'],
      ['ENG/CHE/2023/010', 'Emeka Nwankwo', 'dept_che', 300, 'emeka.nwankwo@nuesa.edu.ng', '+2348031000010'],
      ['ENG/COE/2023/011', 'Grace Oladipo', 'dept_cpe', 300, 'grace.oladipo@nuesa.edu.ng', '+2348031000011'],
      ['ENG/EEE/2023/012', 'Yusuf Danjuma', 'dept_eee', 300, 'yusuf.danjuma@nuesa.edu.ng', '+2348031000012'],
      ['ENG/CIE/2024/013', 'Ifeoma Obi', 'dept_cve', 200, 'ifeoma.obi@nuesa.edu.ng', '+2348031000013'],
      ['ENG/MEE/2024/014', 'Tobi Fashola', 'dept_mee', 200, 'tobi.fashola@nuesa.edu.ng', '+2348031000014'],
      ['ENG/CHE/2024/015', 'Halima Sani', 'dept_che', 200, 'halima.sani@nuesa.edu.ng', '+2348031000015'],
      ['ENG/COE/2024/016', 'Samuel Akpan', 'dept_cpe', 200, 'samuel.akpan@nuesa.edu.ng', '+2348031000016'],
      ['ENG/EEE/2024/017', 'Blessing Ogbonna', 'dept_eee', 200, 'blessing.ogbonna@nuesa.edu.ng', '+2348031000017'],
      ['ENG/CIE/2025/018', 'Kelechi Nnaji', 'dept_cve', 100, 'kelechi.nnaji@nuesa.edu.ng', '+2348031000018'],
      ['ENG/MEE/2025/019', 'Mariam Aliyu', 'dept_mee', 100, 'mariam.aliyu@nuesa.edu.ng', '+2348031000019'],
      ['ENG/COE/2025/020', 'David Ogunbiyi', 'dept_cpe', 100, 'david.ogunbiyi@nuesa.edu.ng', '+2348031000020'],
      ['ENG/CIE/2021/021', 'Babatunde Ajayi', 'dept_cve', 500, 'babatunde.ajayi@nuesa.edu.ng', '+2348031000021'],
      ['ENG/MEE/2021/022', 'Chidinma Umeh', 'dept_mee', 500, 'chidinma.umeh@nuesa.edu.ng', '+2348031000022'],
      ['ENG/CHE/2021/023', 'Kabiru Garba', 'dept_che', 500, 'kabiru.garba@nuesa.edu.ng', '+2348031000023'],
      ['ENG/COE/2022/024', 'Esther Adebisi', 'dept_cpe', 400, 'esther.adebisi@nuesa.edu.ng', '+2348031000024'],
      ['ENG/EEE/2023/025', 'Peter Ibeh', 'dept_eee', 300, 'peter.ibeh@nuesa.edu.ng', '+2348031000025'],
      ['ENG/AGE/2021/026', 'Abdulrahman Salami', 'dept_age', 500, 'abdulrahman.salami@nuesa.edu.ng', '+2348031000026'],
      ['ENG/AGE/2022/027', 'Chiamaka Okafor', 'dept_age', 400, 'chiamaka.okafor@nuesa.edu.ng', '+2348031000027'],
      ['ENG/AGE/2023/028', 'Ridwan Akinola', 'dept_age', 300, 'ridwan.akinola@nuesa.edu.ng', '+2348031000028'],
      ['ENG/AGE/2024/029', 'Deborah Ezekiel', 'dept_age', 200, 'deborah.ezekiel@nuesa.edu.ng', '+2348031000029'],
    ];

    this.students = seedDemoData
      ? seedStudentsRaw.map(([matric, name, deptId, level, email, phone], idx) => {
          const dept = this.departments.find((d) => d.id === deptId)!;
          return {
            id: `stu_${String(idx + 1).padStart(3, '0')}`,
            facultyId: facId,
            departmentId: deptId,
            departmentCode: dept.code,
            departmentName: dept.name,
            matricNumber: matric,
            fullName: name,
            academicLevel: level,
            verifiedEmail: email,
            verifiedPhone: phone,
            isEligible: true,
          };
        })
      : [];

    const envSuperEmail = !seedDemoData ? this.readNormalizedEnv('ADMIN_SUPER_EMAIL') : null;
    const configuredSuperEmail =
      envSuperEmail && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(envSuperEmail)
        ? envSuperEmail.toLowerCase()
        : 'superadmin@nuesa.edu.ng';

    this.adminUsers = [
      {
        id: 'adm_chair',
        fullName: seedDemoData ? 'Engr. Dr. Folake Olawale' : 'Election Chairperson',
        email: 'chairperson@nuesa.edu.ng',
        role: 'election_chairperson',
        departmentId: null,
        departmentName: 'All Departments',
        isActive: true,
      },
      {
        id: 'adm_super',
        fullName: seedDemoData ? 'Mustapha Suleiman' : 'Super Administrator',
        email: configuredSuperEmail,
        role: 'super_admin',
        departmentId: null,
        departmentName: 'All Departments',
        isActive: true,
      },
      {
        id: 'adm_reg',
        fullName: seedDemoData ? 'Chioma Nwachukwu' : 'Registration Officer',
        email: 'registration@nuesa.edu.ng',
        role: 'registration_officer',
        departmentId: seedDemoData ? 'dept_cpe' : null,
        departmentName: seedDemoData ? 'Computer Engineering' : 'All Departments',
        isActive: true,
      },
      {
        id: 'adm_cand',
        fullName: seedDemoData ? 'Adekunle Ojo' : 'Candidate Officer',
        email: 'candidates@nuesa.edu.ng',
        role: 'candidate_officer',
        departmentId: null,
        departmentName: 'All Departments',
        isActive: true,
      },
      {
        id: 'adm_tech',
        fullName: seedDemoData ? 'Haruna Yakubu' : 'Technical Officer',
        email: 'technical@nuesa.edu.ng',
        role: 'technical_officer',
        departmentId: null,
        departmentName: 'All Departments',
        isActive: true,
      },
      {
        id: 'adm_res',
        fullName: seedDemoData ? 'Nkechi Onwuama' : 'Results Officer',
        email: 'results@nuesa.edu.ng',
        role: 'results_officer',
        departmentId: null,
        departmentName: 'All Departments',
        isActive: true,
      },
    ];

    const nowMs = this.now().getTime();
    const day = 24 * 60 * 60 * 1000;

    // Election 1: Active 2025/2026 General Election
    const activeElectionId = 'elec_2026';
    this.elections.push({
      id: activeElectionId,
      facultyId: facId,
      title: '2025/2026 NUESA Faculty General Election',
      academicSession: '2025/2026',
      description:
        'Annual faculty-wide executive election for the Nigerian Universities Engineering Students Association (NUESA), open to all verified undergraduate students across the six participating engineering departments.',
      guidelines: [
        '1. Only students listed on the official Faculty of Engineering register submitted by Heads of Departments are eligible to accredit and vote.',
        '2. Voter accreditation must be completed before the announced accreditation deadline. No voting access codes are issued after close.',
        '3. Candidate nomination is separate from voter accreditation. Every candidate who wishes to vote must also accredit as a voter.',
        '4. Contested positions (two or more approved candidates) permit selection of exactly one candidate.',
        '5. Uncontested positions (one approved candidate) present YES and NO choices. A candidate is elected strictly when YES exceeds NO; a tie does not elect the candidate.',
        '6. Where abstention is enabled by the Election Committee, abstentions are counted separately and never treated as YES or NO.',
        '7. Each accepted ballot is immutable, stored without voter identity, and issues a non-revealing verification receipt.',
        '8. Canvassing, coercion, or credential sharing is strictly prohibited and subject to disciplinary action by the Independent Electoral Committee.',
      ].join('\n\n'),
      eligibilityRules:
        'Bonafide full-time undergraduate students (100L–500L) appearing in the official 2025/2026 Faculty of Engineering student register who complete accreditation and identity verification within the scheduled window.',
      status: 'accreditation_open',
      candidateRegOpensAt: new Date(nowMs).toISOString(),
      candidateRegClosesAt: new Date(nowMs + 20 * day).toISOString(),
      candidateApprovalDeadlineAt: new Date(nowMs + 21 * day).toISOString(),
      accreditationOpensAt: new Date(nowMs).toISOString(),
      accreditationClosesAt: new Date(nowMs + 20 * day).toISOString(),
      votingOpensAt: new Date(nowMs - 1 * day).toISOString(),
      votingClosesAt: new Date(nowMs + 25 * day).toISOString(),
      candidateListLocked: false,
      candidateListLockedAt: null,
      participatingDepartmentIds: this.departments.map((d) => d.id),
      settings: {
        allowAbstention: true,
        displayCandidateLevel: true,
        requireBiometricAccreditation: true,
        requireBiometricVoting: true,
        requireDeviceBinding: true,
        maxCodeAttempts: 5,
        maxBiometricRetries: 3,
        biometricRetentionDays: 30,
        autoPublishApprovedCandidates: true,
        maxCandidatePhotoKb: 10240,
      },
    });

    // Positions for 2025/2026 (covers 2+ contested, 1 uncontested YES/NO, and 0 omitted)
    this.positions = [
      { id: 'pos_pres', electionId: activeElectionId, title: 'Faculty President', description: 'Chief executive officer and primary student representative of NUESA Faculty Chapter.', displayOrder: 1, minLevel: 400 },
      { id: 'pos_vp', electionId: activeElectionId, title: 'Vice President', description: 'Coordinates academic welfare, inter-departmental committees, and deputizes for the President.', displayOrder: 2, minLevel: 300 },
      { id: 'pos_gensec', electionId: activeElectionId, title: 'General Secretary', description: 'Custodian of official records, minutes, correspondence, and secretariat operations.', displayOrder: 3, minLevel: 300 },
      { id: 'pos_finsec', electionId: activeElectionId, title: 'Financial Secretary', description: 'Maintains dues ledger, vouchers, and transparent quarterly financial reporting.', displayOrder: 4, minLevel: 300 },
      { id: 'pos_treas', electionId: activeElectionId, title: 'Treasurer', description: 'Safeguards faculty funds and co-signs approved expenditures with audit documentation.', displayOrder: 5, minLevel: 300 },
      { id: 'pos_pro', electionId: activeElectionId, title: 'Public Relations Officer', description: 'Leads official communications, press releases, and industry liaison visibility.', displayOrder: 6, minLevel: 200 },
      { id: 'pos_welfare', electionId: activeElectionId, title: 'Director of Technical Innovation', description: 'Coordinates student innovation labs, technical workshops, and engineering competitions.', displayOrder: 7, minLevel: 200 },
    ];

    // Live runtime starts clean without demo students, demo candidates, fake announcements, or fake archive ballots.
    if (!seedDemoData) {
      return;
    }

    // Seed approved candidates + 1 pending review application
    const seedApproved = (opts: {
      appId: string;
      candId: string;
      posId: string;
      stuId: string;
      photoUrl: string | null;
      bio: string;
      intro: string;
      manifesto: string;
      plans: string[];
      leadership: string;
      order: number;
    }) => {
      const stu = this.students.find((s) => s.id === opts.stuId)!;
      const pos = this.positions.find((p) => p.id === opts.posId)!;
      const refNum = opts.appId.replace('app_', '');
      const appRef = `DV-2026-0${refNum}`;
      const submittedAt = new Date(nowMs - 8 * day).toISOString();
      const reviewedAt = new Date(nowMs - 5 * day).toISOString();
      const manifestoSections: ManifestoSections = {
        vision: opts.intro,
        mission: `Deliver verifiable, student-first ${pos.title.toLowerCase()} stewardship across all five Engineering departments.`,
        proposedInitiatives: opts.plans.join(' '),
        accountability: 'Open semester briefings and written resolutions published to all NUESA members.',
      };
      this.applications.push({
        id: opts.appId,
        applicationReference: appRef,
        electionId: activeElectionId,
        positionId: opts.posId,
        positionTitle: pos.title,
        studentId: stu.id,
        fullName: stu.fullName,
        matricNumber: stu.matricNumber,
        facultyId: stu.facultyId,
        facultyName: 'Faculty of Engineering',
        departmentId: stu.departmentId,
        departmentCode: stu.departmentCode,
        departmentName: stu.departmentName,
        academicLevel: stu.academicLevel,
        phone: stu.verifiedPhone ?? '+2348000000000',
        email: stu.verifiedEmail ?? 'student@nuesa.edu.ng',
        photoUrl: opts.photoUrl,
        photoPosition: { x: 50, y: 30, zoom: 1 },
        biography: opts.bio,
        educationalBackground: `B.Eng. ${stu.departmentName} (${stu.academicLevel} Level), Faculty of Engineering.`,
        previousResponsibilities: opts.leadership,
        achievements: opts.plans.slice(0, 2).map((p) => `Proposed initiative lead: ${p}`),
        campaignStatement: opts.intro,
        manifestoSummary: opts.intro,
        manifestoFull: opts.manifesto,
        manifestoSections,
        proposedPlans: opts.plans,
        leadershipExperience: opts.leadership,
        declarationAccepted: true,
        declarationAcceptedAt: submittedAt,
        status: 'approved',
        isPublished: true,
        publishedCandidateId: opts.candId,
        correctionRequested: false,
        correctionFeedback: null,
        correctionRequestedAt: null,
        completenessFlagged: false,
        completenessFlagNote: null,
        revisionCount: 1,
        reviewReason: 'Verified against official 2025/2026 student register and academic standing guidelines.',
        reviewedByName: 'Adekunle Ojo',
        reviewedAt,
        submittedAt,
        updatedAt: reviewedAt,
      });
      this.applicationRevisions.push({
        id: `rev_${opts.appId}_1`,
        applicationId: opts.appId,
        revisionNumber: 1,
        changeSummary: 'Initial nomination submission',
        submittedByLabel: stu.fullName,
        createdAt: submittedAt,
        snapshot: {
          phone: stu.verifiedPhone ?? '+2348000000000',
          email: stu.verifiedEmail ?? 'student@nuesa.edu.ng',
          biography: opts.bio,
          educationalBackground: `B.Eng. ${stu.departmentName} (${stu.academicLevel} Level), Faculty of Engineering.`,
          leadershipExperience: opts.leadership,
          previousResponsibilities: opts.leadership,
          achievements: [],
          campaignStatement: opts.intro,
          manifestoSummary: opts.intro,
          manifestoFull: opts.manifesto,
          manifestoSections,
          proposedPlans: opts.plans,
          photoUrl: opts.photoUrl,
        },
      });
      this.reviewRecords.push(
        {
          id: `rr_${opts.appId}_1`,
          applicationId: opts.appId,
          electionId: activeElectionId,
          reviewerName: stu.fullName,
          reviewerRole: 'candidate',
          action: 'submitted',
          previousStatus: 'draft',
          newStatus: 'submitted',
          candidateFeedback: `Application ${appRef} submitted for committee screening.`,
          internalNote: null,
          isVisibleToCandidate: true,
          createdAt: submittedAt,
        },
        {
          id: `rr_${opts.appId}_2`,
          applicationId: opts.appId,
          electionId: activeElectionId,
          reviewerName: 'Adekunle Ojo',
          reviewerRole: 'candidate_officer',
          action: 'approved',
          previousStatus: 'pending_review',
          newStatus: 'approved',
          candidateFeedback: 'Verified against official 2025/2026 student register and academic standing guidelines.',
          internalNote: 'Confirmed matric number and academic level with HOD register sheet.',
          isVisibleToCandidate: true,
          createdAt: reviewedAt,
        },
        {
          id: `rr_${opts.appId}_3`,
          applicationId: opts.appId,
          electionId: activeElectionId,
          reviewerName: 'Adekunle Ojo',
          reviewerRole: 'candidate_officer',
          action: 'published',
          previousStatus: 'approved',
          newStatus: 'approved',
          candidateFeedback: 'Candidate profile officially published to the public directory.',
          internalNote: null,
          isVisibleToCandidate: true,
          createdAt: reviewedAt,
        }
      );
      this.candidates.push({
        id: opts.candId,
        electionId: activeElectionId,
        positionId: opts.posId,
        applicationId: opts.appId,
        studentId: stu.id,
        ballotOrder: opts.order,
        isPublished: true,
        approvedAt: reviewedAt,
      });
    };

    // President (Contested: 2)
    seedApproved({
      appId: 'app_001',
      candId: 'cand_001',
      posId: 'pos_pres',
      stuId: 'stu_001',
      photoUrl: PORTRAIT_URLS.p1,
      bio: 'Final-year Computer Engineering student researching embedded solar micro-grids and open hardware lab automation across West African campuses.',
      intro: 'Modernizing shared engineering laboratories, expanding verified SIWES placement channels, and publishing quarterly open executive budgets.',
      manifesto:
        'Engineering students deserve an association focused on practical competence, transparent stewardship, and measurable academic support. Over the past three sessions I have coordinated cross-departmental tutorials and lab equipment audits with faculty leadership.\n\nIf elected Faculty President, my administration will focus on three verifiable commitments: rehabilitating shared workshop access hours, formalizing alumni-backed SIWES and graduate internship pipelines for every department, and publishing line-item quarterly financial statements accessible to every member.\n\nTrue indigenous technological advancement starts inside our drawing studios, electronics benches, and student design teams. Together we can make NUESA an accountable partner to every student from 100 level to 500 level.',
      plans: [
        'Publish quarterly itemized faculty executive budgets within 14 days of semester milestones.',
        'Establish a five-department SIWES & Internship Desk linking 300L/400L students with NSE-accredited firms.',
        'Coordinate extended evening access to the Engineering Innovation Lab during project and exam weeks.',
        'Host an annual Faculty Design & Prototyping Expo awarding micro-grants to student teams.',
      ],
      leadership:
        'Vice Chairperson, IEEE Student Branch (2024/2025); Class Representative, Computer Engineering 2021 Cohort (3 sessions); Lead Coordinator, NUESA Embedded Systems Bootcamp (2024).',
      order: 1,
    });

    seedApproved({
      appId: 'app_002',
      candId: 'cand_002',
      posId: 'pos_pres',
      stuId: 'stu_002',
      photoUrl: PORTRAIT_URLS.p2,
      bio: 'Final-year Electrical & Electronics Engineering scholar focused on power systems reliability, student welfare advocacy, and interdisciplinary mentorship.',
      intro: 'Reliable campus reading spaces, structured peer-led exam clinics across all five departments, and stronger industry-faculty collaboration.',
      manifesto:
        'Across Civil, Mechanical, Electrical, Computer, and Chemical Engineering, students share concrete day-to-day priorities: dependable power in reading lounges, timely release of academic information, fair dues administration, and practical exposure before graduation.\n\nMy platform centers on reliable execution rather than broad promises. By working closely with Departmental Presidents and the Dean’s Office, we will upgrade solar backup lighting in the central faculty study hall, standardize 100L–300L tutorial clinics led by top-performing seniors, and negotiate subsidized CAD/simulation software workshops.\n\nEvery decision of the executive council will be guided by consultation, written resolutions, and open town-hall briefings twice each semester.',
      plans: [
        'Expand solar inverter lighting and charging bays in the Engineering Reading Lounge.',
        'Launch structured bi-weekly tutorial clinics for core mathematics, thermodynamics, and circuit theory.',
        'Hold two open faculty town-hall accountability sessions per semester with published minutes.',
        'Negotiate subsidized COREN/NSE student technical seminar registration.',
      ],
      leadership:
        'General Secretary, Society of Electrical Engineering Students (2024/2025); Member, Faculty Student Welfare Committee (2023–2025); Lead Volunteer, Solar Rural Clinic Pilot.',
      order: 2,
    });

    // Vice President (Contested: 2)
    seedApproved({
      appId: 'app_003',
      candId: 'cand_003',
      posId: 'pos_vp',
      stuId: 'stu_003',
      photoUrl: PORTRAIT_URLS.p3,
      bio: '400-level Civil Engineering student passionate about sustainable infrastructure, academic mentorship for female engineers, and inclusive welfare policy.',
      intro: 'Building a unified faculty academic repository, revitalizing freshman orientation, and championing responsive student welfare desks.',
      manifesto:
        'The office of the Vice President bridges vision and daily academic reality. My goal is to ensure no student—especially incoming 100-level and Direct Entry students—navigates the Faculty of Engineering without clear guidance, verified past questions, and responsive mentorship.\n\nI will coordinate a department-curated digital study archive, oversee transparent health-and-safety standards across student events, and pair every 100-level cohort with trained 400- and 500-level mentors.',
      plans: [
        'Launch a verified digital archive of approved lecture summaries and past examination papers.',
        'Institutionalize the 100L & Direct Entry Peer Mentorship Pairing Programme across all 5 departments.',
        'Partner with APWEN chapter to deliver quarterly career & laboratory safety clinics.',
      ],
      leadership:
        'Academic Director, Nigerian Institution of Civil Engineers Student Affiliate (2024/2025); Peer Mentor Coordinator, Women in Engineering Forum.',
      order: 1,
    });

    seedApproved({
      appId: 'app_004',
      candId: 'cand_004',
      posId: 'pos_vp',
      stuId: 'stu_004',
      photoUrl: PORTRAIT_URLS.p4,
      bio: '400-level Mechanical Engineering undergraduate leading the faculty formula-student CAD group and inter-departmental workshop coordination.',
      intro: 'Hands-on CAD & manufacturing clinics, stronger inter-departmental sports and community spirit, and transparent committee tracking.',
      manifesto:
        'Strong technical foundations must be matched by active collaboration between our five departments. As Vice President, I will align all standing committees under measurable semester checklists, organize free SolidWorks, AutoCAD, and Python-for-Engineers peer workshops, and support inter-departmental technical competitions.',
      plans: [
        'Run free monthly hands-on workshops covering SolidWorks, AutoCAD, MATLAB, and Python.',
        'Publish a public tracker showing progress on every standing committee mandate.',
        'Coordinate the annual Dean’s Cup engineering sports & design quiz week.',
      ],
      leadership:
        'Team Lead, Faculty CAD & Fabrication Study Group (2023–Present); Sports Secretary, Mechanical Engineering Students Association.',
      order: 2,
    });

    // General Secretary (Uncontested: 1 -> YES / NO ballot!)
    seedApproved({
      appId: 'app_005',
      candId: 'cand_005',
      posId: 'pos_gensec',
      stuId: 'stu_005',
      photoUrl: null,
      bio: '400-level Chemical Engineering student with three years of secretariat administration, policy drafting, and academic senate liaison experience.',
      intro: 'Digitizing official secretariat archives, publishing executive minutes within 72 hours, and enforcing clear communication standards.',
      manifesto:
        'An accountable student government relies on accurate records and disciplined documentation. As General Secretary, I will maintain a complete, searchable archive of executive resolutions, constitutions, and departmental memoranda, ensuring every approved meeting minute is published within 72 hours.',
      plans: [
        'Publish summary minutes of executive council meetings within 72 hours of ratification.',
        'Maintain a verified digital directory of faculty circulars, bylaws, and committee rosters.',
        'Standardize turnaround time on student verification letters to under 48 hours.',
      ],
      leadership:
        'Assistant General Secretary, Nigerian Society of Chemical Engineers Student Chapter (2024/2025); Secretary, Faculty Constitution Review Sub-Committee.',
      order: 1,
    });

    // Financial Secretary (Contested: 2)
    seedApproved({
      appId: 'app_006',
      candId: 'cand_006',
      posId: 'pos_finsec',
      stuId: 'stu_006',
      photoUrl: null,
      bio: '400-level Computer Engineering student experienced in digital receipting systems, budget forecasting, and non-profit financial compliance.',
      intro: 'Verifiable digital receipts for all dues, dual-signoff voucher discipline, and real-time quarterly variance reports.',
      manifesto:
        'Trust in student associations begins with how every naira of student dues is recorded. I propose automated serialized digital receipts linked to matriculation numbers, monthly ledger reconciliation with the Treasurer, and open PDF balance sheets ahead of every general congress.',
      plans: [
        'Issue serialized digital receipts for all NUESA dues with verifiable reference numbers.',
        'Publish clear income-and-expenditure statements 7 days prior to every general congress.',
        'Conduct joint monthly reconciliations with the Treasurer and Audit Committee.',
      ],
      leadership: 'Financial Clerk, Association of Computer Engineering Students (2023–2025).',
      order: 1,
    });

    seedApproved({
      appId: 'app_007',
      candId: 'cand_007',
      posId: 'pos_finsec',
      stuId: 'stu_007',
      photoUrl: null,
      bio: '400-level Electrical & Electronics Engineering student combining analytical rigor with two years of student cooperative bookkeeping.',
      intro: 'Strict voucher-before-disbursement controls, department rebate transparency, and accessible budget breakdowns for all levels.',
      manifesto:
        'Every student deserves clarity on where dues go and how departmental rebates are allocated. My commitment is disciplined documentation: no disbursement without an approved voucher, timely remittance of departmental entitlements, and plain-language visual budget summaries.',
      plans: [
        'Enforce strict voucher-first documentation across all executive committees.',
        'Publish departmental rebate schedules and disbursement dates openly.',
        'Create a dedicated student grant line supporting emergency lab/project printing costs.',
      ],
      leadership: 'Internal Auditor, Engineering Students Cooperative Society (2024/2025).',
      order: 2,
    });

    // Treasurer (Uncontested: 1 -> YES / NO ballot!)
    seedApproved({
      appId: 'app_008',
      candId: 'cand_008',
      posId: 'pos_treas',
      stuId: 'stu_008',
      photoUrl: null,
      bio: '300-level Mechanical Engineering student committed to prudent cash custody, prompt banking, and zero unreceipted cash handling.',
      intro: '100% banked collections, timely sponsor invoicing, and joint monthly bank-statement verification.',
      manifesto:
        'Sound treasury management protects student contributions from leakage and delay. I will ensure all approved revenues are lodged promptly into the official association bank account, partner closely with the Audit Committee, and eliminate undocumented cash-in-hand payouts.',
      plans: [
        'Deposit all collected fees into the official faculty account within 24 banking hours.',
        'Present verified bank reconciliation snapshots during every semester congress.',
      ],
      leadership: 'Assistant Treasurer, Mechanical Engineering Class of 2027.',
      order: 1,
    });

    // PRO (Contested: 2)
    seedApproved({
      appId: 'app_009',
      candId: 'cand_009',
      posId: 'pos_pro',
      stuId: 'stu_009',
      photoUrl: null,
      bio: '300-level Civil Engineering student, technical writer, and editor of the quarterly faculty student engineering digest.',
      intro: 'Accurate, timely official notices, spotlighting student engineering innovations, and bridging communication with alumni.',
      manifesto:
        'Misinformation thrives when official channels are slow. As Public Relations Officer, I will establish a predictable weekly faculty bulletin, showcase final-year research projects to industry partners, and ensure every official announcement carries verified dates and source attribution.',
      plans: [
        'Publish a concise weekly NUESA Engineering Bulletin summarizing deadlines and opportunities.',
        'Feature two student research or prototyping projects monthly across alumni channels.',
      ],
      leadership: 'Editor-in-Chief, Civil Engineering Student Bulletin (2024/2025).',
      order: 1,
    });

    seedApproved({
      appId: 'app_010',
      candId: 'cand_010',
      posId: 'pos_pro',
      stuId: 'stu_010',
      photoUrl: null,
      bio: '300-level Chemical Engineering student with digital media production experience across university tech conferences.',
      intro: 'Clear visual guides for student services, live event coverage, and accessible multi-department notice distribution.',
      manifesto:
        'Every student—whether in the lecture theatre or on industrial training—should receive timely, accessible faculty updates. I will coordinate departmental PRO representatives into a unified broadcast network and create plain-language guides for course registration, accreditation, and SIWES documentation.',
      plans: [
        'Coordinate a synchronized five-department PRO network for rapid verified updates.',
        'Produce accessible step-by-step infographics for academic and election milestones.',
      ],
      leadership: 'Media Coordinator, Faculty Engineering Week 2025.',
      order: 2,
    });

    // Pending application (NOT publicly visible until committee approves AND publishes!)
    const pendingStu = this.students.find((s) => s.id === 'stu_011')!;
    const pendingSubmittedAt = new Date(nowMs - 1 * day).toISOString();
    this.applications.push({
      id: 'app_011',
      applicationReference: 'DV-2026-0011',
      electionId: activeElectionId,
      positionId: 'pos_welfare',
      positionTitle: 'Director of Technical Innovation',
      studentId: pendingStu.id,
      fullName: pendingStu.fullName,
      matricNumber: pendingStu.matricNumber,
      facultyId: pendingStu.facultyId,
      facultyName: 'Faculty of Engineering',
      departmentId: pendingStu.departmentId,
      departmentCode: pendingStu.departmentCode,
      departmentName: pendingStu.departmentName,
      academicLevel: pendingStu.academicLevel,
      phone: pendingStu.verifiedPhone ?? '+2348031000011',
      email: pendingStu.verifiedEmail ?? 'grace.oladipo@nuesa.edu.ng',
      photoUrl: null,
      photoPosition: { x: 50, y: 50, zoom: 1 },
      biography: '300-level Computer Engineering student coordinating open-source campus robotics sprints.',
      educationalBackground: 'B.Eng. Computer Engineering (300 Level), Faculty of Engineering.',
      previousResponsibilities: 'Hardware Lab Volunteer (2023–2024).',
      achievements: ['1st Runner-Up, Inter-University Embedded Hackathon 2024'],
      campaignStatement: 'Equipping every engineering team with open prototyping tools.',
      manifestoSummary: 'Building an interdisciplinary makerspace lending kit for student prototypes.',
      manifestoFull:
        'Pending committee verification: I aim to create a shared component lending library containing microcontrollers, sensors, and multimeters accessible to verified engineering project teams across all five departments.',
      manifestoSections: {
        vision: 'Every engineering student graduates having built and tested real hardware or software prototypes.',
        mission: 'Operate a transparent, student-run component lending library across all five departments.',
        welfare: 'Reduce out-of-pocket prototyping costs for 200L–500L project groups.',
        accountability: 'Digital inventory log with matric-linked checkout receipts.',
      },
      proposedPlans: ['Launch a shared sensor & microcontroller lending library for 200L–500L teams.'],
      leadershipExperience: 'Coordinator, Campus Robotics Club (2024–Present).',
      declarationAccepted: true,
      declarationAcceptedAt: pendingSubmittedAt,
      status: 'pending_review',
      isPublished: false,
      publishedCandidateId: null,
      correctionRequested: false,
      correctionFeedback: null,
      correctionRequestedAt: null,
      completenessFlagged: false,
      completenessFlagNote: null,
      revisionCount: 1,
      reviewReason: null,
      reviewedByName: null,
      reviewedAt: null,
      submittedAt: pendingSubmittedAt,
      updatedAt: pendingSubmittedAt,
    });
    this.applicationRevisions.push({
      id: 'rev_app_011_1',
      applicationId: 'app_011',
      revisionNumber: 1,
      changeSummary: 'Initial nomination submission',
      submittedByLabel: pendingStu.fullName,
      createdAt: pendingSubmittedAt,
      snapshot: {
        phone: pendingStu.verifiedPhone ?? '+2348031000011',
        email: pendingStu.verifiedEmail ?? 'grace.oladipo@nuesa.edu.ng',
        biography: '300-level Computer Engineering student coordinating open-source campus robotics sprints.',
        educationalBackground: 'B.Eng. Computer Engineering (300 Level), Faculty of Engineering.',
        leadershipExperience: 'Coordinator, Campus Robotics Club (2024–Present).',
        previousResponsibilities: 'Hardware Lab Volunteer (2023–2024).',
        achievements: ['1st Runner-Up, Inter-University Embedded Hackathon 2024'],
        campaignStatement: 'Equipping every engineering team with open prototyping tools.',
        manifestoSummary: 'Building an interdisciplinary makerspace lending kit for student prototypes.',
        manifestoFull:
          'Pending committee verification: I aim to create a shared component lending library containing microcontrollers, sensors, and multimeters accessible to verified engineering project teams across all five departments.',
        manifestoSections: {
          vision: 'Every engineering student graduates having built and tested real hardware or software prototypes.',
          mission: 'Operate a transparent, student-run component lending library across all five departments.',
        },
        proposedPlans: ['Launch a shared sensor & microcontroller lending library for 200L–500L teams.'],
        photoUrl: null,
      },
    });
    this.reviewRecords.push({
      id: 'rr_app_011_1',
      applicationId: 'app_011',
      electionId: activeElectionId,
      reviewerName: pendingStu.fullName,
      reviewerRole: 'candidate',
      action: 'submitted',
      previousStatus: 'draft',
      newStatus: 'pending_review',
      candidateFeedback: 'Application DV-2026-0011 received and queued for committee review.',
      internalNote: 'Awaiting passport photograph verification before screening sign-off.',
      isVisibleToCandidate: true,
      createdAt: pendingSubmittedAt,
    });

    // Tag all seeded official register records with academicSession & active studentStatus
    for (const s of this.students) {
      s.academicSession = '2025/2026';
      s.studentStatus = 'active';
    }

    // Seed 8 pre-approved student accounts (admin-approved — NO biometric refs, NO voting codes)
    for (let i = 0; i < 8; i++) {
      const stu = this.students[i];
      const approvedIso = new Date(nowMs - 2 * day).toISOString();
      const accountId = `sacc_seed_${i + 1}`;
      this.studentAccounts.push({
        id: accountId,
        studentId: stu.id,
        email: (stu.verifiedEmail ?? `student${i + 1}@nuesa.edu.ng`).toLowerCase(),
        phone: stu.verifiedPhone,
        emailVerified: true,
        phoneVerified: Boolean(stu.verifiedPhone),
        passwordHash: null,
        passwordSalt: null,
        accountStatus: 'approved',
        registerMatchStatus: 'exact_match',
        matchLabel: 'Eligible for Administrative Approval',
        submittedSnapshot: {
          fullName: stu.fullName,
          departmentId: stu.departmentId,
          academicLevel: stu.academicLevel,
          email: stu.verifiedEmail ?? undefined,
          phone: stu.verifiedPhone,
        },
        discrepancies: [],
        assignedReviewerId: 'adm_reg',
        assignedReviewerName: 'Engr. Musa Ibrahim',
        latestDecisionReason: 'Verified against official 2025/2026 HOD student register.',
        approvedById: 'adm_reg',
        approvedByName: 'Engr. Musa Ibrahim',
        approvedAt: approvedIso,
        recommendation: null,
        registeredAt: new Date(nowMs - 3 * day).toISOString(),
        updatedAt: approvedIso,
      });
      this.approvalHistory.push(
        Object.freeze({
          id: `ah_seed_${i + 1}`,
          studentAccountId: accountId,
          studentId: stu.id,
          studentMatric: stu.matricNumber,
          studentName: stu.fullName,
          departmentCode: stu.departmentCode,
          officerId: 'adm_reg',
          officerName: 'Engr. Musa Ibrahim',
          officerRole: 'registration_officer',
          action: 'approved',
          previousStatus: 'pending_admin_approval',
          newStatus: 'approved',
          reason: 'Verified against official 2025/2026 HOD student register.',
          batchId: null,
          createdAt: approvedIso,
        })
      );
      this.accreditations.push({
        id: `acc_seed_${i + 1}`,
        electionId: activeElectionId,
        studentId: stu.id,
        status: 'accredited',
        verificationMethod: 'admin_approval',
        accreditedAt: approvedIso,
        updatedAt: approvedIso,
      });
      this.electionEligibilities.push({
        electionId: activeElectionId,
        studentId: stu.id,
        eligibilityStatus: 'eligible',
        participationStatus: 'not_yet_voted',
        exclusionReason: null,
        evaluatedByName: 'Engr. Musa Ibrahim',
        evaluatedAt: approvedIso,
        votedAt: null,
      });
      this.entitlements.push({
        id: `ent_seed_${i + 1}`,
        electionId: activeElectionId,
        studentId: stu.id,
        canVote: true,
        votingAuthUnlockedAt: null,
        consumedAt: null,
      });
    }

    // Seed 2 pending accounts so the Admin Approval Dashboard shows live Exact-Match & Exception queues
    const pendingExactStu = this.students[12]; // stu_013 (CVE 200L)
    if (pendingExactStu) {
      const regIso = new Date(nowMs - 6 * 3600 * 1000).toISOString();
      this.studentAccounts.push({
        id: 'sacc_seed_pending_exact',
        studentId: pendingExactStu.id,
        email: (pendingExactStu.verifiedEmail ?? 'ifeoma.obi@nuesa.edu.ng').toLowerCase(),
        phone: pendingExactStu.verifiedPhone,
        emailVerified: true,
        phoneVerified: false,
        passwordHash: null,
        passwordSalt: null,
        accountStatus: 'pending_admin_approval',
        registerMatchStatus: 'exact_match',
        matchLabel: 'Eligible for Administrative Approval',
        submittedSnapshot: {
          fullName: pendingExactStu.fullName,
          departmentId: pendingExactStu.departmentId,
          academicLevel: pendingExactStu.academicLevel,
          email: pendingExactStu.verifiedEmail ?? undefined,
          phone: pendingExactStu.verifiedPhone,
        },
        discrepancies: [],
        assignedReviewerId: null,
        assignedReviewerName: null,
        latestDecisionReason: null,
        approvedById: null,
        approvedByName: null,
        approvedAt: null,
        recommendation: null,
        registeredAt: regIso,
        updatedAt: regIso,
      });
    }

    const pendingDiscStu = this.students[13]; // stu_014 (MEE 200L)
    if (pendingDiscStu) {
      const regIso = new Date(nowMs - 4 * 3600 * 1000).toISOString();
      const match = evaluateOfficialRegisterMatch(pendingDiscStu, {
        fullName: pendingDiscStu.fullName,
        departmentId: pendingDiscStu.departmentId,
        academicLevel: 300, // Discrepancy vs 200L on register
        email: 'tobi.fashola.personal@gmail.com',
        phone: pendingDiscStu.verifiedPhone,
      });
      this.studentAccounts.push({
        id: 'sacc_seed_pending_disc',
        studentId: pendingDiscStu.id,
        email: 'tobi.fashola.personal@gmail.com',
        phone: pendingDiscStu.verifiedPhone,
        emailVerified: true,
        phoneVerified: false,
        passwordHash: null,
        passwordSalt: null,
        accountStatus: 'pending_admin_approval',
        registerMatchStatus: match.matchStatus,
        matchLabel: match.matchLabel,
        submittedSnapshot: {
          fullName: pendingDiscStu.fullName,
          departmentId: pendingDiscStu.departmentId,
          academicLevel: 300,
          email: 'tobi.fashola.personal@gmail.com',
          phone: pendingDiscStu.verifiedPhone,
        },
        discrepancies: match.discrepancies,
        assignedReviewerId: null,
        assignedReviewerName: null,
        latestDecisionReason: null,
        approvedById: null,
        approvedByName: null,
        approvedAt: null,
        recommendation: null,
        registeredAt: regIso,
        updatedAt: regIso,
      });
      this.correctionRequests.push({
        id: 'corr_seed_1',
        studentId: pendingDiscStu.id,
        studentMatric: pendingDiscStu.matricNumber,
        studentName: pendingDiscStu.fullName,
        departmentCode: pendingDiscStu.departmentCode,
        fieldName: 'academic_level',
        currentValue: '200 Level',
        requestedValue: '300 Level',
        supportingNote: 'Promoted to 300 Level after 2024/2025 second semester senate approval.',
        status: 'pending',
        reviewedBy: null,
        reviewedByName: null,
        reviewNote: null,
        reviewedAt: null,
        createdAt: regIso,
      });
    }

    // Election 2: Historical Published Archive (2024/2025) so public results page shows real verified format
    const archiveElectionId = 'elec_2025_archive';
    this.elections.push({
      id: archiveElectionId,
      facultyId: facId,
      title: '2024/2025 NUESA Faculty General Election',
      academicSession: '2024/2025',
      description: 'Archived and formally published results for the 2024/2025 executive session.',
      guidelines: 'Conducted under the 2024 NUESA Faculty Electoral Constitution.',
      eligibilityRules: 'Official 2024/2025 Faculty of Engineering student register.',
      status: 'published',
      candidateRegOpensAt: '2025-02-01T08:00:00.000Z',
      candidateRegClosesAt: '2025-02-14T17:00:00.000Z',
      candidateApprovalDeadlineAt: '2025-02-18T17:00:00.000Z',
      accreditationOpensAt: '2025-02-20T08:00:00.000Z',
      accreditationClosesAt: '2025-02-27T17:00:00.000Z',
      votingOpensAt: '2025-03-01T08:00:00.000Z',
      votingClosesAt: '2025-03-01T16:00:00.000Z',
      candidateListLocked: true,
      candidateListLockedAt: '2025-02-19T12:00:00.000Z',
      participatingDepartmentIds: this.departments.map((d) => d.id),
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
    });

    this.publications.set(archiveElectionId, {
      electionId: archiveElectionId,
      electionTitle: '2024/2025 NUESA Faculty General Election',
      academicSession: '2024/2025',
      totalEligible: 842,
      totalAccredited: 694,
      totalParticipations: 612,
      totalAnonymousBallots: 612,
      turnoutPercentage: 88.18,
      reconciliationMatched: true,
      reconciliationHash: computeSha256Hex('elec_2025_archive:612:612:verified'),
      reconciliationNotes: 'Voter participation ledger (612) matches anonymous ballot box count (612) with zero discrepancy.',
      verifiedByName: 'Nkechi Onwuama',
      verifiedAt: '2025-03-01T17:20:00.000Z',
      approvedByName: 'Engr. Dr. Folake Olawale',
      published: true,
      publishedAt: '2025-03-01T18:00:00.000Z',
      positions: [
        {
          positionId: 'arch_pres',
          positionTitle: 'Faculty President',
          displayOrder: 1,
          ballotMode: 'contested',
          totalBallotsForPosition: 612,
          abstentionCount: 14,
          outcomeNote: 'Contested election — highest valid vote count elected.',
          entries: [
            {
              candidateId: 'arch_c1',
              displayName: 'Oluwafemi Adesina',
              departmentCode: 'MEE',
              photoUrl: null,
              voteCount: 356,
              yesCount: 0,
              noCount: 0,
              percentage: 59.53,
              outcome: 'elected',
            },
            {
              candidateId: 'arch_c2',
              displayName: 'Adaeze Chukwu',
              departmentCode: 'CVE',
              photoUrl: null,
              voteCount: 242,
              yesCount: 0,
              noCount: 0,
              percentage: 40.47,
              outcome: 'not_elected',
            },
          ],
        },
        {
          positionId: 'arch_gensec',
          positionTitle: 'General Secretary',
          displayOrder: 2,
          ballotMode: 'uncontested',
          totalBallotsForPosition: 612,
          abstentionCount: 28,
          outcomeNote: 'Uncontested YES/NO — elected because YES (481) exceeded NO (103).',
          entries: [
            {
              candidateId: 'arch_c3',
              displayName: 'Usman Abdulkadir',
              departmentCode: 'EEE',
              photoUrl: null,
              voteCount: 481,
              yesCount: 481,
              noCount: 103,
              percentage: 82.36,
              outcome: 'elected',
            },
          ],
        },
        {
          positionId: 'arch_treas',
          positionTitle: 'Treasurer',
          displayOrder: 3,
          ballotMode: 'uncontested',
          totalBallotsForPosition: 612,
          abstentionCount: 12,
          outcomeNote: 'Uncontested YES/NO tie (300 YES vs 300 NO) — NOT elected under default rule; referred to by-election.',
          entries: [
            {
              candidateId: 'arch_c4',
              displayName: 'Kolawole Oguntimehin',
              departmentCode: 'CHE',
              photoUrl: null,
              voteCount: 300,
              yesCount: 300,
              noCount: 300,
              percentage: 50.0,
              outcome: 'tied',
            },
          ],
        },
      ],
    });

    // Announcements
    this.announcements = [
      {
        id: 'ann_001',
        electionId: activeElectionId,
        title: 'Voter Accreditation Window Now Open for 2025/2026 General Election',
        category: 'Accreditation',
        body: 'All bonafide undergraduate students across Civil, Mechanical, Electrical & Electronics, Computer, and Chemical Engineering are advised to create their individual student accounts using their matriculation number and a valid email address so the Election Committee can verify and approve their accounts before voting opens.',
        isPublished: true,
        publishedAt: new Date(nowMs - 2 * day).toISOString(),
        authorLabel: 'Office of the Election Chairperson',
      },
      {
        id: 'ann_002',
        electionId: activeElectionId,
        title: 'Official List of Cleared Candidates Published for Public Review',
        category: 'Candidates',
        body: 'Ten cleared candidates across six executive positions are now visible in the public Candidates Directory. Students can read complete biographies, leadership records, and full manifestos without creating an account. Final candidate list locking will occur before voting day.',
        isPublished: true,
        publishedAt: new Date(nowMs - 4 * day).toISOString(),
        authorLabel: 'Candidate Screening Sub-Committee',
      },
      {
        id: 'ann_003',
        electionId: activeElectionId,
        title: 'Reminder on Uncontested Positions and YES / NO Threshold Rule',
        category: 'Guidelines',
        body: 'In accordance with Section 10 of the Faculty Electoral Guidelines, positions with a single approved candidate present YES and NO choices on the ballot. A candidate is returned elected strictly when YES votes exceed NO votes. A tie does not elect the candidate.',
        isPublished: true,
        publishedAt: new Date(nowMs - 6 * day).toISOString(),
        authorLabel: 'Independent Electoral Committee',
      },
    ];

    this.recordAudit({
      electionId: activeElectionId,
      actorName: 'Engr. Dr. Folake Olawale',
      actorRole: 'election_chairperson',
      action: 'election.transition',
      targetType: 'election',
      targetId: activeElectionId,
      details: 'Opened voter accreditation window for 2025/2026 NUESA Faculty General Election.',
    });
    this.recordAudit({
      electionId: activeElectionId,
      actorName: 'Adekunle Ojo',
      actorRole: 'candidate_officer',
      action: 'candidate.batch_publish',
      targetType: 'candidates',
      targetId: activeElectionId,
      details: 'Published 10 committee-approved candidate profiles to public directory.',
    });
  }

  // ==========================================================================
  // INTEGRATION STATUS & SERVER TIME
  // ==========================================================================
  getIntegrationStatus(): IntegrationStatus {
    const resendConfigured = isResendConfigured();
    const termiiConfigured = isTermiiConfigured();
    return {
      supabaseConfigured: isSupabaseConfigured(),
      resendConfigured,
      termiiConfigured,
      otpEmailAvailable: resendConfigured,
      otpSmsAvailable: termiiConfigured,
      otpRequired: process.env.STUDENT_AUTH_REQUIRE_OTP?.trim().toLowerCase() === 'true',
      adminPasscodeConfigured: Boolean(this.readNormalizedEnv('ADMIN_BOOTSTRAP_PASSCODE')),
      adminClaimed: Boolean(this.claimedAdminPasscode),
      serverTimeIso: this.now().toISOString(),
    };
  }

  // ==========================================================================
  // AUTHENTICATION (Admin Bootstrap Claim, Admin Login, Student/Candidate Login)
  // ==========================================================================
  claimAdminPasscode(passcode: string): { claimed: boolean } {
    if (this.readNormalizedEnv('ADMIN_BOOTSTRAP_PASSCODE')) {
      throw new DomainError('Admin passcode is already configured via server environment.', 409);
    }
    if (this.claimedAdminPasscode) {
      throw new DomainError('Initial admin passcode has already been claimed.', 409);
    }
    this.claimedAdminPasscode = hashPasswordWithSalt(passcode);
    this.recordAudit({
      actorName: 'System Setup',
      actorRole: 'super_admin',
      action: 'admin.passcode_claimed',
      targetType: 'system',
      details: 'First-run Election Committee admin passcode was claimed and hashed with scrypt.',
    });
    return { claimed: true };
  }

  private matchesEnvBootstrapPasscode(candidatePassword: string): boolean {
    const envPasscode = this.readNormalizedEnv('ADMIN_BOOTSTRAP_PASSCODE');
    if (!envPasscode) return false;
    const a = Buffer.from(candidatePassword, 'utf8');
    const b = Buffer.from(envPasscode, 'utf8');
    return a.length === b.length && crypto.timingSafeEqual(a, b);
  }

  private verifyAdminPasswordForAccount(accountId: string, candidatePassword: string): boolean {
    const account = this.adminUsers.find((a) => a.id === accountId);
    const personal = this.adminCredentials.get(accountId);
    if (personal) {
      if (verifyPasswordWithSalt(candidatePassword, personal.hash, personal.salt)) {
        return true;
      }
      // For non-super-admin officers, setting an individual password strictly disables the shared bootstrap passcode.
      // For super_admin only, a server-configured ADMIN_BOOTSTRAP_PASSCODE remains usable for operator recovery.
      if (account?.role === 'super_admin' && this.readNormalizedEnv('ADMIN_BOOTSTRAP_PASSCODE')) {
        return this.matchesEnvBootstrapPasscode(candidatePassword);
      }
      return false;
    }
    if (this.readNormalizedEnv('ADMIN_BOOTSTRAP_PASSCODE')) {
      return this.matchesEnvBootstrapPasscode(candidatePassword);
    }
    if (this.claimedAdminPasscode) {
      return verifyPasswordWithSalt(
        candidatePassword,
        this.claimedAdminPasscode.hash,
        this.claimedAdminPasscode.salt
      );
    }
    throw new DomainError(
      'No admin passcode is set yet. Complete the first-run setup form first.',
      412
    );
  }

  private getAdminCredentialVersion(accountId: string): number {
    return this.adminCredentials.get(accountId)?.credentialVersion ?? 0;
  }

  isAdminCredentialVersionValid(accountId: string, tokenVersion?: number): boolean {
    const current = this.getAdminCredentialVersion(accountId);
    return (tokenVersion ?? 0) === current;
  }

  isStudentAccountPresent(studentId: string, accountId?: string): boolean {
    return this.studentAccounts.some(
      (a) => a.studentId === studentId && (!accountId || a.id === accountId)
    );
  }

  async isStudentAccountPresentAsync(studentId: string, accountId?: string): Promise<boolean> {
    if (this.isStudentAccountPresent(studentId, accountId)) return true;
    if (!this.normalizedVotingStore?.listRegisteredStudentAccounts) return false;
    try {
      const remoteMap = await this.normalizedVotingStore.listRegisteredStudentAccounts();
      const remote = remoteMap.get(studentId);
      if (!remote) return false;
      if (accountId && remote.id !== accountId) return false;
      if (remote.accountStatus === 'revoked') return false;
      return true;
    } catch {
      return false;
    }
  }

  authenticateAdmin(email: string, passcode: string): AuthSessionUser {
    this.syncSuperAdminEmailFromEnv();
    const normalizedEmail = email.trim().toLowerCase();
    const account = this.adminUsers.find(
      (a) => a.email.toLowerCase() === normalizedEmail && a.isActive
    );
    if (!account) {
      throw new DomainError('Invalid officer credentials.', 401);
    }

    const nowMs = this.now().getTime();
    const personal = this.adminCredentials.get(account.id);
    const attemptState = personal ?? this.adminBootstrapAttempts.get(account.id);
    const LOCKOUT_MS = 5 * 60 * 1000;
    if (attemptState?.lockedUntilMs && attemptState.lockedUntilMs > nowMs) {
      const retryAfterSeconds = Math.max(1, Math.ceil((attemptState.lockedUntilMs - nowMs) / 1000));
      const minsLeft = Math.max(1, Math.ceil(retryAfterSeconds / 60));
      throw new DomainError(
        `Officer account temporarily locked after repeated failed attempts. Try again in ${minsLeft} minute(s) or contact the Super Admin.`,
        429,
        retryAfterSeconds
      );
    }

    const valid = this.verifyAdminPasswordForAccount(account.id, passcode);
    if (!valid) {
      const nextAttempts = (attemptState?.failedAttempts ?? 0) + 1;
      const lockedUntilMs = nextAttempts >= 5 ? nowMs + LOCKOUT_MS : null;
      if (personal) {
        personal.failedAttempts = nextAttempts;
        personal.lockedUntilMs = lockedUntilMs;
      } else {
        this.adminBootstrapAttempts.set(account.id, {
          failedAttempts: nextAttempts,
          lockedUntilMs,
        });
      }
      this.recordAlert(
        lockedUntilMs ? 'high' : 'warning',
        'admin_auth',
        lockedUntilMs
          ? `Officer account ${normalizedEmail} locked for 5 minutes after 5 failed sign-in attempts.`
          : `Failed login attempt for officer ${normalizedEmail}.`
      );
      if (lockedUntilMs) {
        throw new DomainError(
          'Too many failed sign-in attempts. Officer account locked for 5 minutes. Contact the Super Admin for a manual reset.',
          429,
          Math.ceil(LOCKOUT_MS / 1000)
        );
      }
      throw new DomainError('Invalid officer credentials.', 401);
    }

    // Reset failure counter on successful sign-in
    if (personal) {
      personal.failedAttempts = 0;
      personal.lockedUntilMs = null;
    } else {
      this.adminBootstrapAttempts.delete(account.id);
    }

    this.recordAudit({
      actorName: account.fullName,
      actorRole: account.role,
      action: 'admin.login',
      targetType: 'user',
      targetId: account.id,
      details: `Authenticated as ${account.role}.`,
    });

    return {
      kind: 'admin',
      id: account.id,
      fullName: account.fullName,
      email: account.email,
      role: account.role,
      departmentId: account.departmentId,
      departmentName: account.departmentName,
      permissions: ROLE_PERMISSIONS[account.role],
      mustChangePassword: personal?.mustChangePassword ?? false,
      credentialVersion: personal?.credentialVersion ?? 0,
    };
  }

  /**
   * Allows any authenticated Election Committee officer to set or update their own individual password.
   * Requires verifying the officer's current password (or initial bootstrap passcode if not yet changed).
   * Immediately rotates credentialVersion so older sessions are invalidated.
   */
  changeOwnAdminPassword(
    actor: AuthSessionUser,
    input: { currentPassword: string; newPassword: string }
  ): { user: AuthSessionUser; updatedAt: string } {
    if (actor.kind !== 'admin' || !actor.role) {
      throw new DomainError('Forbidden: officer authentication required.', 403);
    }
    const account = this.adminUsers.find((a) => a.id === actor.id && a.isActive);
    if (!account) {
      throw new DomainError('Officer account not found or inactive.', 404);
    }
    if (!input.newPassword || input.newPassword.length < 8) {
      throw new DomainError('New password must be at least 8 characters long.', 400);
    }
    if (!this.verifyAdminPasswordForAccount(account.id, input.currentPassword)) {
      this.recordAlert(
        'warning',
        'admin_auth',
        `Rejected self-service password change for ${account.email} due to invalid current password.`
      );
      throw new DomainError('Current password is incorrect.', 401);
    }

    const { hash, salt } = hashPasswordWithSalt(input.newPassword);
    const nowIso = this.now().toISOString();
    const nextVersion = this.getAdminCredentialVersion(account.id) + 1;
    this.adminCredentials.set(account.id, {
      hash,
      salt,
      updatedAt: nowIso,
      updatedBy: account.fullName,
      mustChangePassword: false,
      credentialVersion: nextVersion,
      failedAttempts: 0,
      lockedUntilMs: null,
    });
    this.adminBootstrapAttempts.delete(account.id);

    this.recordAudit({
      actorName: account.fullName,
      actorRole: account.role,
      action: 'admin.password_changed',
      targetType: 'user',
      targetId: account.id,
      details: `Officer ${account.email} updated their own individual password. Previous sessions invalidated.`,
    });

    const refreshedUser: AuthSessionUser = {
      kind: 'admin',
      id: account.id,
      fullName: account.fullName,
      email: account.email,
      role: account.role,
      departmentId: account.departmentId,
      departmentName: account.departmentName,
      permissions: ROLE_PERMISSIONS[account.role],
      mustChangePassword: false,
      credentialVersion: nextVersion,
    };

    return { user: refreshedUser, updatedAt: nowIso };
  }

  /**
   * Super Admin exclusive manual password reset for any officer account.
   * Requires Super Admin re-authentication and a documented audit reason.
   * Invalidates all existing sessions for the target officer and clears any login lockout.
   */
  superAdminResetOfficerPassword(
    actor: AuthSessionUser,
    targetOfficerId: string,
    input: {
      adminPassword: string;
      newPassword: string;
      reason: string;
      requireChangeOnNextLogin?: boolean;
    }
  ): { officer: AdminUserAccount; updatedAt: string; selfUser?: AuthSessionUser } {
    if (actor.kind !== 'admin' || actor.role !== 'super_admin') {
      throw new DomainError(
        'Forbidden: only the Super Administrator may manually reset another officer’s password.',
        403
      );
    }
    const superAdminAccount = this.adminUsers.find((a) => a.id === actor.id && a.isActive);
    if (!superAdminAccount) {
      throw new DomainError('Super Administrator account not found or inactive.', 404);
    }
    if (!this.verifyAdminPasswordForAccount(superAdminAccount.id, input.adminPassword)) {
      this.recordAlert(
        'warning',
        'admin_auth',
        `Rejected Super Admin password reset attempt due to invalid re-authentication password.`
      );
      throw new DomainError('Super Admin password verification failed.', 401);
    }

    const target = this.adminUsers.find((a) => a.id === targetOfficerId && a.isActive);
    if (!target) {
      throw new DomainError('Target officer account not found.', 404);
    }
    if (!input.newPassword || input.newPassword.length < 8) {
      throw new DomainError('New password must be at least 8 characters long.', 400);
    }
    const cleanReason = input.reason.trim();
    if (cleanReason.length < 6) {
      throw new DomainError('An audit reason of at least 6 characters is required.', 400);
    }

    const { hash, salt } = hashPasswordWithSalt(input.newPassword);
    const nowIso = this.now().toISOString();
    const nextVersion = this.getAdminCredentialVersion(target.id) + 1;
    const isSelf = target.id === superAdminAccount.id;
    const mustChange = isSelf ? false : input.requireChangeOnNextLogin !== false;

    this.adminCredentials.set(target.id, {
      hash,
      salt,
      updatedAt: nowIso,
      updatedBy: `${superAdminAccount.fullName} (Super Admin)`,
      mustChangePassword: mustChange,
      credentialVersion: nextVersion,
      failedAttempts: 0,
      lockedUntilMs: null,
    });
    this.adminBootstrapAttempts.delete(target.id);

    this.recordAudit({
      actorName: superAdminAccount.fullName,
      actorRole: superAdminAccount.role,
      action: 'admin.password_reset',
      targetType: 'user',
      targetId: target.id,
      details: `Manual password reset for ${target.email} (${target.role}). Reason: ${cleanReason}. Previous sessions invalidated.`,
    });

    const officerSummary = this.toAdminRoleSummary(target);
    if (isSelf) {
      return {
        officer: officerSummary,
        updatedAt: nowIso,
        selfUser: {
          kind: 'admin',
          id: target.id,
          fullName: target.fullName,
          email: target.email,
          role: target.role,
          departmentId: target.departmentId,
          departmentName: target.departmentName,
          permissions: ROLE_PERMISSIONS[target.role],
          mustChangePassword: false,
          credentialVersion: nextVersion,
        },
      };
    }

    return { officer: officerSummary, updatedAt: nowIso };
  }

  private toAdminRoleSummary(account: AdminUserAccount): AdminUserAccount {
    const cred = this.adminCredentials.get(account.id);
    return {
      ...account,
      hasPersonalPassword: Boolean(cred),
      passwordUpdatedAt: cred?.updatedAt ?? null,
      passwordUpdatedBy: cred?.updatedBy ?? null,
      mustChangePassword: cred?.mustChangePassword ?? false,
    };
  }

  authenticateStudentOrCandidate(
    kind: 'student' | 'candidate',
    matricNumber: string,
    email: string
  ): AuthSessionUser {
    const normMatric = matricNumber.trim().toUpperCase();
    const normEmail = email.trim().toLowerCase();
    const student = this.students.find((s) => s.matricNumber.toUpperCase() === normMatric);
    if (!student) {
      throw new DomainError(
        'Matriculation number not found in the official Faculty of Engineering student register. Students cannot self-register without appearing on the HOD-submitted register.',
        403
      );
    }
    if (!student.isEligible) {
      throw new DomainError('Your student record is currently marked ineligible by the Election Committee.', 403);
    }
    if (student.verifiedEmail && student.verifiedEmail.toLowerCase() !== normEmail) {
      throw new DomainError('Email address does not match the official student register record.', 401);
    }
    if (!student.verifiedEmail) {
      student.verifiedEmail = normEmail;
    }

    return {
      kind,
      id: student.id,
      fullName: student.fullName,
      email: student.verifiedEmail,
      matricNumber: student.matricNumber,
      departmentId: student.departmentId,
      departmentCode: student.departmentCode,
      departmentName: student.departmentName,
      academicLevel: student.academicLevel,
    };
  }

  registerStudentOrCandidate(
    kind: 'student' | 'candidate',
    input: {
      fullName: string;
      matricNumber: string;
      email: string;
      departmentId: string;
      academicLevel: number;
      phone?: string | null;
    }
  ): AuthSessionUser {
    const normMatric = input.matricNumber.trim().toUpperCase();
    const normEmail = input.email.trim().toLowerCase();
    const cleanName = input.fullName.trim().replace(/\s+/g, ' ');

    const dept = this.departments.find(
      (d) => d.id === input.departmentId || d.code.toUpperCase() === input.departmentId.trim().toUpperCase()
    );
    if (!dept) {
      throw new DomainError('Selected department was not found in the Faculty of Engineering.', 400);
    }

    const emailInUse = this.students.find(
      (s) => s.verifiedEmail && s.verifiedEmail.toLowerCase() === normEmail
    );
    if (emailInUse) {
      throw new DomainError(
        'An account with this email address already exists. Please use Sign In instead.',
        409
      );
    }

    const existingMatric = this.students.find(
      (s) => s.matricNumber.toUpperCase() === normMatric
    );
    if (existingMatric) {
      if (existingMatric.verifiedEmail) {
        throw new DomainError(
          'A student account with this matriculation number already exists. Please use Sign In instead.',
          409
        );
      }
      if (!existingMatric.isEligible) {
        throw new DomainError(
          'Your student record is currently marked ineligible by the Election Committee.',
          403
        );
      }
      existingMatric.verifiedEmail = normEmail;
      if (input.phone) existingMatric.verifiedPhone = input.phone;
      this.recordAudit({
        actorName: existingMatric.fullName,
        actorRole: kind,
        action: 'student.email_claimed',
        targetType: 'student',
        targetId: existingMatric.id,
        details: `Claimed register record ${existingMatric.matricNumber} with email ${normEmail}.`,
      });
      return {
        kind,
        id: existingMatric.id,
        fullName: existingMatric.fullName,
        email: normEmail,
        matricNumber: existingMatric.matricNumber,
        departmentId: existingMatric.departmentId,
        departmentCode: existingMatric.departmentCode,
        departmentName: existingMatric.departmentName,
        academicLevel: existingMatric.academicLevel,
      };
    }

    const newStudent: StudentRecord = {
      id: `stu_${crypto.randomBytes(6).toString('hex')}`,
      facultyId: dept.facultyId,
      departmentId: dept.id,
      departmentCode: dept.code,
      departmentName: dept.name,
      matricNumber: normMatric,
      fullName: cleanName,
      academicLevel: input.academicLevel,
      verifiedEmail: normEmail,
      verifiedPhone: input.phone ?? null,
      isEligible: true,
    };
    this.students.push(newStudent);

    this.recordAudit({
      actorName: newStudent.fullName,
      actorRole: kind,
      action: 'student.signup',
      targetType: 'student',
      targetId: newStudent.id,
      details: `Registered ${newStudent.matricNumber} (${newStudent.departmentCode}, ${newStudent.academicLevel}L) via ${kind} sign-up.`,
    });

    return {
      kind,
      id: newStudent.id,
      fullName: newStudent.fullName,
      email: normEmail,
      matricNumber: newStudent.matricNumber,
      departmentId: newStudent.departmentId,
      departmentCode: newStudent.departmentCode,
      departmentName: newStudent.departmentName,
      academicLevel: newStudent.academicLevel,
    };
  }

  // ==========================================================================
  // PUBLIC READ-ONLY QUERIES (STRICTLY ZERO PII)
  // ==========================================================================
  getPublicOverview() {
    const faculty = this.faculties[0];
    const departments = this.departments.map((d) => ({
      ...d,
      studentCount: this.students.filter((s) => s.departmentId === d.id && s.isEligible).length,
    }));
    const publicElections = this.elections.filter((e) => e.status !== 'draft');
    const activeElection = publicElections[0] ?? null;
    const positions = activeElection ? this.getPositionsForElection(activeElection.id) : [];
    const approvedCount = activeElection
      ? this.candidates.filter((c) => c.electionId === activeElection.id && c.isPublished).length
      : 0;
    const announcements = this.listAnnouncementsForPublic();

    return {
      faculty,
      departments,
      elections: publicElections,
      activeElection,
      positions,
      summary: {
        eligibleStudentsCount: this.students.filter((s) => s.isEligible).length,
        participatingDepartmentsCount: activeElection ? activeElection.participatingDepartmentIds.length : 0,
        approvedCandidatesCount: approvedCount,
        positionsCount: positions.filter((p) => (p.approvedCandidateCount ?? 0) > 0).length,
      },
      announcements,
      registrationStatus: this.getEffectiveRegistrationStatus(activeElection?.id),
      serverTimeIso: this.now().toISOString(),
    };
  }

  getPositionsForElection(electionId: string): Position[] {
    return this.positions
      .filter((p) => p.electionId === electionId)
      .sort((a, b) => a.displayOrder - b.displayOrder)
      .map((p) => {
        const count = this.candidates.filter(
          (c) => c.electionId === electionId && c.positionId === p.id && c.isPublished
        ).length;
        const ballotMode: Position['ballotMode'] =
          count === 0 ? 'omitted' : count === 1 ? 'uncontested' : 'contested';
        return { ...p, approvedCandidateCount: count, ballotMode };
      });
  }

  /** Returns ONLY committee-approved, published candidate profiles with ZERO PII. */
  getPublicCandidates(filters: {
    electionId?: string;
    positionId?: string;
    departmentId?: string;
    q?: string;
  }): PublicCandidateProfile[] {
    const electionId = filters.electionId || this.elections[0]?.id;
    const election = this.elections.find((e) => e.id === electionId);
    if (!election) return [];

    const query = (filters.q ?? '').trim().toLowerCase();
    const approved = this.candidates.filter((c) => c.electionId === electionId && c.isPublished);

    const profiles: PublicCandidateProfile[] = [];
    for (const c of approved) {
      const app = this.applications.find((a) => a.id === c.applicationId && a.status === 'approved');
      const pos = this.positions.find((p) => p.id === c.positionId);
      if (!app || !pos) continue;
      if (filters.positionId && c.positionId !== filters.positionId) continue;
      if (filters.departmentId && app.departmentId !== filters.departmentId) continue;

      if (query) {
        const hay = `${app.fullName} ${pos.title} ${app.departmentName} ${app.departmentCode} ${app.biography} ${app.manifestoSummary}`.toLowerCase();
        if (!hay.includes(query)) continue;
      }

      profiles.push({
        id: c.id,
        electionId: c.electionId,
        positionId: c.positionId,
        positionTitle: pos.title,
        displayName: app.fullName,
        departmentId: app.departmentId,
        departmentName: app.departmentName,
        departmentCode: app.departmentCode,
        academicLevel: election.settings.displayCandidateLevel ? app.academicLevel : null,
        photoUrl: app.photoUrl,
        photoPosition: app.photoPosition,
        shortBiography: app.biography,
        campaignStatement: app.campaignStatement,
        educationalBackground: app.educationalBackground,
        achievements: app.achievements ? [...app.achievements] : [],
        manifestoIntro: app.manifestoSummary,
        fullManifesto: app.manifestoFull,
        manifestoSections: app.manifestoSections ? { ...app.manifestoSections } : undefined,
        leadershipExperience: app.leadershipExperience,
        proposedPlans: [...app.proposedPlans],
        ballotOrder: c.ballotOrder,
      });
    }

    const posOrder = new Map(this.positions.map((p) => [p.id, p.displayOrder]));
    return profiles.sort(
      (a, b) => (posOrder.get(a.positionId) ?? 99) - (posOrder.get(b.positionId) ?? 99) || a.ballotOrder - b.ballotOrder
    );
  }

  getPublicCandidateById(candidateId: string): PublicCandidateProfile | null {
    const all = this.elections.flatMap((e) => this.getPublicCandidates({ electionId: e.id }));
    return all.find((p) => p.id === candidateId) ?? null;
  }

  /** Strictly returns ONLY formally published results. Never leaks unpublished standings. */
  getPublicPublishedResults(electionId?: string): {
    publishedElections: Array<{ id: string; title: string; academicSession: string; publishedAt: string | null }>;
    report: ResultPublicationReport | null;
    isLocked: boolean;
    message: string;
  } {
    const publishedList = Array.from(this.publications.values())
      .filter((r) => r.published)
      .map((r) => ({
        id: r.electionId,
        title: r.electionTitle,
        academicSession: r.academicSession,
        publishedAt: r.publishedAt,
      }));

    if (!electionId) {
      const latest = Array.from(this.publications.values()).find((r) => r.published) ?? null;
      return {
        publishedElections: publishedList,
        report: latest,
        isLocked: !latest,
        message: latest
          ? 'Official authorized election results.'
          : 'No election results have been formally published yet.',
      };
    }

    const target = this.publications.get(electionId);
    if (!target || !target.published) {
      return {
        publishedElections: publishedList,
        report: null,
        isLocked: true,
        message:
          'Results for this election are strictly withheld until voting closes, reconciliation completes, and the Election Chairperson authorizes publication.',
      };
    }

    return {
      publishedElections: publishedList,
      report: target,
      isLocked: false,
      message: 'Official verified and published results.',
    };
  }

  // ==========================================================================
  // STUDENT APPROVAL PORTAL STATE (See bottom section for full approval engine)
  // ==========================================================================
  /**
   * Automatically determines ballot structure from approved candidate counts:
   *  - 0 candidates -> omitted completely
   *  - 1 candidate  -> uncontested (YES / NO, + optional ABSTAIN)
   *  - 2+ candidates -> contested single-choice (+ optional ABSTAIN)
   */
  buildDynamicBallot(electionId: string): BallotPositionItem[] {
    const election = this.elections.find((e) => e.id === electionId);
    if (!election) return [];

    const orderedPositions = this.positions
      .filter((p) => p.electionId === electionId)
      .sort((a, b) => a.displayOrder - b.displayOrder);

    const items: BallotPositionItem[] = [];
    for (const pos of orderedPositions) {
      const profiles = this.getPublicCandidates({ electionId, positionId: pos.id });
      if (profiles.length === 0) {
        // Zero approved candidates -> strictly omit from ballot
        continue;
      }
      items.push({
        positionId: pos.id,
        title: pos.title,
        description: pos.description,
        displayOrder: pos.displayOrder,
        mode: profiles.length === 1 ? 'uncontested' : 'contested',
        allowAbstention: election.settings.allowAbstention,
        candidates: profiles.map((p) => ({
          id: p.id,
          displayName: p.displayName,
          departmentCode: p.departmentCode,
          departmentName: p.departmentName,
          academicLevel: p.academicLevel,
          photoUrl: p.photoUrl,
        })),
      });
    }
    return items;
  }

  /**
   * Positions with zero approved candidates are returned separately so the UI can
   * display them as unavailable without allowing votes for them.
   */
  getUnavailableBallotPositions(electionId: string): UnavailableBallotPosition[] {
    const orderedPositions = this.positions
      .filter((p) => p.electionId === electionId)
      .sort((a, b) => a.displayOrder - b.displayOrder);

    const unavailable: UnavailableBallotPosition[] = [];
    for (const pos of orderedPositions) {
      const profiles = this.getPublicCandidates({ electionId, positionId: pos.id });
      if (profiles.length === 0) {
        unavailable.push({
          positionId: pos.id,
          title: pos.title,
          description: pos.description,
          displayOrder: pos.displayOrder,
          reason: 'No approved candidates for this position. Voting is unavailable.',
        });
      }
    }
    return unavailable;
  }

  /**
   * Atomic, idempotent ballot submission with strict identity-to-ballot detachment.
   * Prevents duplicate votes across retries and simultaneous concurrent requests.
   */
  async submitBallot(input: {
    studentId: string;
    electionId: string;
    idempotencyKey: string;
    selections: BallotSelectionInput[];
    authTokenHash?: string | null;
  }): Promise<{ receipt: VotingReceipt; wasDuplicateRetry: boolean }> {
    const lockKey = `${input.electionId}:${input.studentId}`;
    if (this.activeBallotLocks.has(lockKey)) {
      throw new DomainError('A ballot submission is already in progress for your account.', 409);
    }

    this.activeBallotLocks.add(lockKey);
    try {
      const election = this.elections.find((e) => e.id === input.electionId);
      if (!election) throw new DomainError('Election not found.', 404);
      const student = this.students.find((s) => s.id === input.studentId);
      if (!student) throw new DomainError('Student record not found.', 404);

      // Idempotent network retry returns the exact original non-revealing receipt
      const existingRetry = this.participations.find(
        (p) =>
          p.electionId === election.id &&
          p.studentId === student.id &&
          p.idempotencyKey === input.idempotencyKey
      );
      if (existingRetry) {
        return {
          wasDuplicateRetry: true,
          receipt: {
            receiptCode: existingRetry.receiptCode,
            electionTitle: election.title,
            academicSession: election.academicSession,
            votedAt: existingRetry.votedAt,
            departmentName: student.departmentName,
            status: 'accepted_immutable',
          },
        };
      }

      const access = this.evaluateElectionAccess(student.id, election.id);
      if (access.hasVoted) {
        throw new DomainError('Duplicate vote rejected: a ballot has already been recorded for this voter.', 409);
      }
      if (!access.allowed) {
        throw new DomainError(
          access.reasons[0] || 'You are not currently authorized to submit a ballot for this election.',
          403
        );
      }

      let entitlement = this.entitlements.find(
        (en) => en.electionId === election.id && en.studentId === student.id
      );
      if (!entitlement) {
        entitlement = {
          id: `ent_${crypto.randomUUID().slice(0, 8)}`,
          electionId: election.id,
          studentId: student.id,
          canVote: true,
          votingAuthUnlockedAt: this.now().toISOString(),
          consumedAt: null,
        };
        this.entitlements.push(entitlement);
      }
      if (entitlement.consumedAt) {
        throw new DomainError('Duplicate vote rejected: a ballot has already been recorded for this voter.', 409);
      }

      // Validate selections strictly against the auto-typed ballot schema
      const expectedBallot = this.buildDynamicBallot(election.id);
      const selByPosition = new Map<string, BallotSelectionInput>();
      for (const s of input.selections) {
        if (selByPosition.has(s.positionId)) {
          throw new DomainError('Multiple selections submitted for the same position.', 400);
        }
        selByPosition.set(s.positionId, s);
      }

      if (selByPosition.size !== expectedBallot.length) {
        throw new DomainError(
          `Incomplete ballot: expected ${expectedBallot.length} position selection(s), received ${selByPosition.size}.`,
          400
        );
      }

      const sanitizedSelections: Array<{
        positionId: string;
        candidateId: string | null;
        choiceType: BallotChoiceType;
      }> = [];

      for (const pos of expectedBallot) {
        const chosen = selByPosition.get(pos.positionId);
        if (!chosen) {
          throw new DomainError(`Missing selection for position: ${pos.title}.`, 400);
        }

        if (chosen.choiceType === 'abstain') {
          if (!election.settings.allowAbstention) {
            throw new DomainError(`Abstention is not enabled for ${pos.title}.`, 400);
          }
          sanitizedSelections.push({
            positionId: pos.positionId,
            candidateId: null,
            choiceType: 'abstain',
          });
        } else if (pos.mode === 'uncontested') {
          if (chosen.choiceType !== 'yes' && chosen.choiceType !== 'no') {
            throw new DomainError(`Uncontested position "${pos.title}" requires YES or NO.`, 400);
          }
          const soleCandidate = pos.candidates[0];
          sanitizedSelections.push({
            positionId: pos.positionId,
            candidateId: soleCandidate.id,
            choiceType: chosen.choiceType,
          });
        } else {
          if (chosen.choiceType !== 'candidate' || !chosen.candidateId) {
            throw new DomainError(`Contested position "${pos.title}" requires selecting one candidate.`, 400);
          }
          const exists = pos.candidates.some((c) => c.id === chosen.candidateId);
          if (!exists) {
            throw new DomainError(`Selected candidate is not valid for "${pos.title}".`, 400);
          }
          sanitizedSelections.push({
            positionId: pos.positionId,
            candidateId: chosen.candidateId,
            choiceType: 'candidate',
          });
        }
      }

      // ---- AUTHORITATIVE ATOMIC DB COMMIT (when normalized PostgreSQL store is active) ----
      const now = this.now();
      let nowIso = now.toISOString();
      let receiptCode = generateReceiptCode();

      if (this.normalizedVotingStore) {
        let dbResult;
        try {
          await this.syncNormalizedIdentityAndEligibility(student.id);
          dbResult = await this.normalizedVotingStore.submitBallotAtomic({
            electionId: election.id,
            studentId: student.id,
            idempotencyKey: input.idempotencyKey,
            selections: sanitizedSelections,
            electionIsOpen: election.status === 'voting_open',
            authTokenHash: input.authTokenHash ?? null,
          });
        } catch (err) {
          if (err instanceof NormalizedStoreError) {
            throw new DomainError(err.message, err.statusCode);
          }
          throw new DomainError(
            err instanceof Error ? err.message : 'Atomic ballot transaction failed and was rolled back.',
            500
          );
        }

        if (dbResult.wasDuplicateRetry) {
          return {
            wasDuplicateRetry: true,
            receipt: {
              receiptCode: dbResult.receiptCode,
              electionTitle: election.title,
              academicSession: election.academicSession,
              votedAt: dbResult.votedAt,
              departmentName: student.departmentName,
              status: 'accepted_immutable',
            },
          };
        }
        receiptCode = dbResult.receiptCode;
        nowIso = dbResult.votedAt;
      }

      // ---- LOCAL MIRROR WITH ATOMIC ROLLBACK SAVEPOINT ----
      const prevConsumedAt = entitlement.consumedAt;
      const partLen = this.participations.length;
      const ballotLen = this.anonymousBallots.length;
      const selLen = this.ballotSelections.length;

      try {
        entitlement.consumedAt = nowIso;
        this.participations.push({
          id: `vp_${crypto.randomUUID().slice(0, 8)}`,
          electionId: election.id,
          studentId: student.id,
          departmentId: student.departmentId,
          academicLevel: student.academicLevel,
          idempotencyKey: input.idempotencyKey,
          receiptCode,
          votedAt: nowIso,
        });

        const eligRec = this.electionEligibilities.find(
          (ev) => ev.electionId === election.id && ev.studentId === student.id
        );
        if (eligRec) {
          eligRec.participationStatus = 'vote_submitted';
          eligRec.votedAt = nowIso;
        } else {
          this.electionEligibilities.push({
            electionId: election.id,
            studentId: student.id,
            eligibilityStatus: 'eligible',
            participationStatus: 'vote_submitted',
            exclusionReason: null,
            evaluatedByName: 'System Access Control',
            evaluatedAt: nowIso,
            votedAt: nowIso,
          });
        }

        // Detached anonymous ballot (ZERO voter identity, receipt code, or auth token!)
        const ballotId = crypto.randomUUID();
        this.anonymousBallots.push(
          Object.freeze({
            id: ballotId,
            electionId: election.id,
            submittedBucketAt: coarsenTimestampToBucket(new Date(nowIso)),
          })
        );

        for (const sel of sanitizedSelections) {
          this.ballotSelections.push(
            Object.freeze({
              id: crypto.randomUUID(),
              ballotId,
              electionId: election.id,
              positionId: sel.positionId,
              candidateId: sel.candidateId,
              choiceType: sel.choiceType,
            })
          );
        }
      } catch (err) {
        entitlement.consumedAt = prevConsumedAt;
        this.participations.length = partLen;
        this.anonymousBallots.length = ballotLen;
        this.ballotSelections.length = selLen;
        throw err;
      }

      await this.dispatchNotification({
        eventType: 'vote_confirmed',
        recipientLabel: student.matricNumber,
        email: student.verifiedEmail,
        title: 'Ballot Submission Confirmed',
        body: `Your ballot for ${election.title} was recorded. Receipt reference: ${receiptCode}. Selections are not disclosed to preserve ballot secrecy.`,
      });

      return {
        wasDuplicateRetry: false,
        receipt: {
          receiptCode,
          electionTitle: election.title,
          academicSession: election.academicSession,
          votedAt: nowIso,
          departmentName: student.departmentName,
          status: 'accepted_immutable',
        },
      };
    } finally {
      this.activeBallotLocks.delete(lockKey);
    }
  }

  /** Inspection helper for automated security tests verifying zero voter PII in ballot rows. */
  inspectRawAnonymousBallotsForTest(): ReadonlyArray<Record<string, unknown>> {
    return this.anonymousBallots.map((b) => ({ ...b }));
  }

  inspectRawBallotSelectionsForTest(): ReadonlyArray<Record<string, unknown>> {
    return this.ballotSelections.map((s) => ({ ...s }));
  }

  // ==========================================================================
  // CANDIDATE NOMINATION PORTAL (SEPARATE FROM VOTER ACCREDITATION)
  // ==========================================================================
  private nextApplicationReference(election: Election): string {
    this.appRefSeq += 1;
    const yearMatch = election.academicSession.match(/(\d{4})$/);
    const yr = yearMatch ? yearMatch[1] : String(this.now().getUTCFullYear());
    return `DV-${yr}-${String(this.appRefSeq).padStart(4, '0')}`;
  }

  private sanitizeManifestoSections(raw?: ManifestoSections): ManifestoSections {
    if (!raw) return {};
    return {
      vision: sanitizePlainText(raw.vision ?? '', 1200),
      mission: sanitizePlainText(raw.mission ?? '', 1200),
      mainObjectives: sanitizePlainText(raw.mainObjectives ?? '', 1600),
      proposedInitiatives: sanitizePlainText(raw.proposedInitiatives ?? '', 1600),
      welfare: sanitizePlainText(raw.welfare ?? '', 1200),
      academics: sanitizePlainText(raw.academics ?? '', 1200),
      departmentalDevelopment: sanitizePlainText(raw.departmentalDevelopment ?? '', 1200),
      accountability: sanitizePlainText(raw.accountability ?? '', 1200),
      implementationStrategy: sanitizePlainText(raw.implementationStrategy ?? '', 1600),
    };
  }

  private isRegistrationWindowOpen(election: Election): { open: boolean; reason: string } {
    // Allow candidates to register and apply whenever either student registration is open
    // OR the voting window is actively open (even if the list was previously auto-locked or dates elapsed).
    const regOpen = this.getEffectiveRegistrationStatus(election.id) === 'open';
    if (election.status === 'voting_open') {
      return { open: true, reason: 'Voting window is open — candidate applications are accepted.' };
    }
    if (regOpen) {
      return { open: true, reason: 'Registration window is open — candidate applications are accepted.' };
    }
    if (election.candidateListLocked) {
      return { open: false, reason: 'Candidate list is locked by the Election Chairperson.' };
    }
    const acceptingStatuses: ElectionStatus[] = ['candidate_registration_open', 'accreditation_open'];
    if (!acceptingStatuses.includes(election.status)) {
      return {
        open: false,
        reason: `Election status "${election.status.replace(/_/g, ' ')}" is not accepting candidate applications.`,
      };
    }
    const nowMs = this.now().getTime();
    const openMs = new Date(election.candidateRegOpensAt).getTime();
    const closeMs = new Date(election.candidateRegClosesAt).getTime();
    if (!Number.isNaN(openMs) && nowMs < openMs) {
      return { open: false, reason: 'Candidate registration period has not opened yet.' };
    }
    if (!Number.isNaN(closeMs) && nowMs > closeMs) {
      return { open: false, reason: 'Candidate registration deadline has passed.' };
    }
    return { open: true, reason: 'Candidate registration window is currently open.' };
  }

  private recordReviewEvent(input: {
    applicationId: string;
    electionId: string;
    reviewerName: string;
    reviewerRole: string;
    action: CandidateReviewAction;
    previousStatus: CandidateApplicationStatus | null;
    newStatus: CandidateApplicationStatus | null;
    candidateFeedback?: string | null;
    internalNote?: string | null;
    isVisibleToCandidate: boolean;
  }): CandidateReviewRecord {
    const rec: CandidateReviewRecord = {
      id: `rr_${crypto.randomUUID().slice(0, 8)}`,
      applicationId: input.applicationId,
      electionId: input.electionId,
      reviewerName: input.reviewerName,
      reviewerRole: input.reviewerRole,
      action: input.action,
      previousStatus: input.previousStatus,
      newStatus: input.newStatus,
      candidateFeedback: input.candidateFeedback ? sanitizePlainText(input.candidateFeedback, 1000) : null,
      internalNote: input.internalNote ? sanitizePlainText(input.internalNote, 1200) : null,
      isVisibleToCandidate: input.isVisibleToCandidate,
      createdAt: this.now().toISOString(),
    };
    this.reviewRecords.unshift(rec);
    return rec;
  }

  private recordApplicationRevision(
    app: CandidateApplication,
    changeSummary: string,
    submittedByLabel: string
  ): CandidateApplicationRevision {
    const nextNum =
      this.applicationRevisions.filter((r) => r.applicationId === app.id).length + 1;
    const rev: CandidateApplicationRevision = {
      id: `rev_${crypto.randomUUID().slice(0, 8)}`,
      applicationId: app.id,
      revisionNumber: nextNum,
      changeSummary: sanitizePlainText(changeSummary || `Submission revision #${nextNum}`, 300),
      submittedByLabel,
      createdAt: this.now().toISOString(),
      snapshot: {
        phone: app.phone,
        email: app.email,
        biography: app.biography,
        educationalBackground: app.educationalBackground ?? '',
        leadershipExperience: app.leadershipExperience,
        previousResponsibilities: app.previousResponsibilities ?? '',
        achievements: [...(app.achievements ?? [])],
        campaignStatement: app.campaignStatement ?? '',
        manifestoSummary: app.manifestoSummary,
        manifestoFull: app.manifestoFull,
        manifestoSections: { ...(app.manifestoSections ?? {}) },
        proposedPlans: [...app.proposedPlans],
        photoUrl: app.photoUrl,
      },
    };
    this.applicationRevisions.unshift(rev);
    app.revisionCount = nextNum;
    return rev;
  }

  /** Strips internal reviewer notes & committee-only records from candidate-facing responses. */
  private projectApplicationForCandidate(app: CandidateApplication, includeHistory = false): CandidateApplication {
    const cand = this.candidates.find((c) => c.applicationId === app.id);
    const faculty = this.faculties.find((f) => f.id === app.facultyId);
    const base: CandidateApplication = {
      ...app,
      facultyName: faculty?.name ?? 'Faculty of Engineering',
      isPublished: Boolean(cand?.isPublished),
      publishedCandidateId: cand?.id ?? null,
      // Completeness internal flag note is never leaked to candidates unless formal correction requested
      completenessFlagged: undefined,
      completenessFlagNote: undefined,
    };
    if (includeHistory) {
      base.revisions = this.applicationRevisions
        .filter((r) => r.applicationId === app.id)
        .sort((a, b) => b.revisionNumber - a.revisionNumber);
      base.reviewHistory = this.reviewRecords
        .filter((r) => r.applicationId === app.id && r.isVisibleToCandidate && r.action !== 'internal_note' && r.action !== 'flag_incomplete')
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
        .map(({ internalNote: _omitted, ...safe }) => safe);
    }
    return base;
  }

  private projectApplicationForAdmin(app: CandidateApplication, includeHistory = false): CandidateApplication {
    const cand = this.candidates.find((c) => c.applicationId === app.id);
    const faculty = this.faculties.find((f) => f.id === app.facultyId);
    const base: CandidateApplication = {
      ...app,
      facultyName: faculty?.name ?? 'Faculty of Engineering',
      isPublished: Boolean(cand?.isPublished),
      publishedCandidateId: cand?.id ?? null,
    };
    if (includeHistory) {
      base.revisions = this.applicationRevisions
        .filter((r) => r.applicationId === app.id)
        .sort((a, b) => b.revisionNumber - a.revisionNumber);
      base.reviewHistory = this.reviewRecords
        .filter((r) => r.applicationId === app.id)
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    }
    return base;
  }

  /** Helper strictly for automated security/eligibility tests (e.g. non-Engineering faculty check). */
  registerStudentForTest(student: StudentRecord): void {
    if (!this.students.some((s) => s.id === student.id || s.matricNumber === student.matricNumber)) {
      this.students.push(student);
    }
  }

  checkCandidateEligibility(
    authenticatedStudentId: string,
    input: { electionId: string; matricNumber?: string; positionId?: string }
  ): CandidateEligibilityCheck {
    const checks: CandidateEligibilityCheck['checks'] = [];
    const election = this.elections.find((e) => e.id === input.electionId) ?? null;
    const authStudent = this.students.find((s) => s.id === authenticatedStudentId) ?? null;

    // 1. Register existence & matriculation match
    const requestedMatric = input.matricNumber?.trim().toUpperCase();
    const matricMatched = Boolean(
      authStudent && (!requestedMatric || authStudent.matricNumber.toUpperCase() === requestedMatric)
    );
    checks.push({
      key: 'register_match',
      label: 'Official Student Register',
      passed: Boolean(authStudent) && matricMatched,
      message: !authStudent
        ? 'Student record was not found in the official student register.'
        : !matricMatched
          ? 'Entered matriculation number does not match your authenticated official register record.'
          : `Verified in official register as ${authStudent.fullName} (${authStudent.matricNumber}).`,
    });

    // 2. Active student eligibility flag
    const studentStandingOk = Boolean(authStudent?.isEligible);
    checks.push({
      key: 'student_standing',
      label: 'Active Register Standing',
      passed: studentStandingOk,
      message: studentStandingOk
        ? 'Student record is marked active and eligible in the official register.'
        : 'Student record is not marked eligible in the official register.',
    });

    // 2b. Student account approval (separate from candidate approval — Section 10)
    const studentAccount = authStudent
      ? this.studentAccounts.find((a) => a.studentId === authStudent.id)
      : null;
    const accountBlocked = Boolean(studentAccount && studentAccount.accountStatus !== 'approved');
    checks.push({
      key: 'account_approval',
      label: 'Approved Student Account',
      passed: !accountBlocked,
      message: !accountBlocked
        ? 'Student account approval requirement satisfied.'
        : `Student account status is "${STUDENT_ACCOUNT_STATUS_LABELS[studentAccount!.accountStatus]}". Election Committee approval is required before contesting.`,
    });

    // 3. Faculty match (strictly Engineering Faculty)
    const facultyObj = authStudent ? this.faculties.find((f) => f.id === authStudent.facultyId) : null;
    const facultyMatched = Boolean(authStudent && election && authStudent.facultyId === election.facultyId);
    checks.push({
      key: 'faculty_match',
      label: 'Engineering Faculty Membership',
      passed: facultyMatched,
      message: !election
        ? 'Election not found.'
        : facultyMatched
          ? `Confirmed member of ${facultyObj?.name ?? 'Faculty of Engineering'}.`
          : 'Applicant does not belong to the Engineering Faculty required for this election.',
    });

    // 4. Participating department match (retrieved strictly from DB)
    const deptMatched = Boolean(
      authStudent &&
        election &&
        this.departments.some((d) => d.id === authStudent.departmentId && d.facultyId === election.facultyId) &&
        election.participatingDepartmentIds.includes(authStudent.departmentId)
    );
    checks.push({
      key: 'department_match',
      label: 'Official Department',
      passed: deptMatched,
      message: deptMatched && authStudent
        ? `Department verified: ${authStudent.departmentName} (${authStudent.departmentCode}) · ${authStudent.academicLevel}L.`
        : 'Applicant department is not a participating Engineering department for this election.',
    });

    // 5. Eligibility rules configured (never invent rules if absent)
    const rulesConfigured = Boolean(election && election.eligibilityRules && election.eligibilityRules.trim().length >= 10);
    checks.push({
      key: 'eligibility_rules_configured',
      label: 'Election Eligibility Policy',
      passed: rulesConfigured,
      message: rulesConfigured
        ? 'Official candidate eligibility rules are configured for this election.'
        : 'Administrative configuration required: candidate eligibility rules have not been configured for this election.',
    });

    // 6. Registration window & election acceptance
    const windowCheck = election
      ? this.isRegistrationWindowOpen(election)
      : { open: false, reason: 'Election not found.' };
    checks.push({
      key: 'registration_window',
      label: 'Registration Window',
      passed: windowCheck.open,
      message: windowCheck.reason,
    });

    // Determine eligible positions for this student
    const electionPositions = election
      ? this.positions.filter((p) => p.electionId === election.id)
      : [];

    const availablePositionIds = authStudent
      ? electionPositions
          .filter((p) => {
            if (authStudent.academicLevel < p.minLevel) return false;
            const dup = this.applications.some(
              (a) =>
                a.electionId === election?.id &&
                a.positionId === p.id &&
                a.studentId === authStudent.id &&
                a.status !== 'withdrawn' &&
                a.status !== 'draft'
            );
            return !dup;
          })
          .map((p) => p.id)
      : [];

    // 7 & 8. Optional position-specific checks (level + duplicate)
    if (input.positionId && election) {
      const pos = electionPositions.find((p) => p.id === input.positionId);
      checks.push({
        key: 'position_exists',
        label: 'Electoral Position',
        passed: Boolean(pos),
        message: pos ? `Position selected: ${pos.title} (min ${pos.minLevel}L).` : 'Selected electoral position does not exist in this election.',
      });

      if (pos && authStudent) {
        const levelOk = authStudent.academicLevel >= pos.minLevel;
        checks.push({
          key: 'academic_level',
          label: 'Minimum Academic Level',
          passed: levelOk,
          message: levelOk
            ? `Your official level (${authStudent.academicLevel}L) meets the ${pos.minLevel}L requirement.`
            : `Minimum level for ${pos.title} is ${pos.minLevel}L (your official level is ${authStudent.academicLevel}L).`,
        });

        const dupApp = this.applications.find(
          (a) =>
            a.electionId === election.id &&
            a.positionId === pos.id &&
            a.studentId === authStudent.id &&
            a.status !== 'withdrawn' &&
            a.status !== 'draft'
        );
        checks.push({
          key: 'no_duplicate',
          label: 'No Duplicate Application',
          passed: !dupApp || Boolean(dupApp.correctionRequested),
          message: dupApp && !dupApp.correctionRequested
            ? `Duplicate blocked: you already have a ${dupApp.status.replace(/_/g, ' ')} application (${dupApp.applicationReference}) for ${pos.title}.`
            : 'No conflicting application for this position.',
        });
      }
    }

    const eligible = checks.every((c) => c.passed);

    return {
      eligible,
      checks,
      student:
        authStudent && matricMatched
          ? {
              fullName: authStudent.fullName,
              matricNumber: authStudent.matricNumber,
              facultyId: authStudent.facultyId,
              facultyName: facultyObj?.name ?? 'Faculty of Engineering',
              departmentId: authStudent.departmentId,
              departmentCode: authStudent.departmentCode,
              departmentName: authStudent.departmentName,
              academicLevel: authStudent.academicLevel,
              verifiedEmail: authStudent.verifiedEmail,
              verifiedPhone: authStudent.verifiedPhone,
            }
          : null,
      electionStatus: election?.status ?? null,
      registrationOpen: windowCheck.open,
      eligibilityRulesConfigured: rulesConfigured,
      registrationClosesAt: election?.candidateRegClosesAt ?? null,
      availablePositionIds,
    };
  }

  getCandidateApplicationsForStudent(studentId: string): CandidateApplication[] {
    return this.applications
      .filter((a) => a.studentId === studentId)
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
      .map((a) => this.projectApplicationForCandidate(a, true));
  }

  getCandidateApplicationDetailForStudent(studentId: string, applicationId: string): CandidateApplication {
    const app = this.applications.find((a) => a.id === applicationId);
    if (!app) {
      throw new DomainError('Application not found.', 404);
    }
    if (app.studentId !== studentId) {
      throw new DomainError('Forbidden: you may only view your own private applications.', 403);
    }
    return this.projectApplicationForCandidate(app, true);
  }

  async upsertCandidateApplication(
    studentId: string,
    payload: {
      applicationId?: string;
      electionId: string;
      positionId: string;
      matricNumber: string;
      phone: string;
      email: string;
      photoUrl?: string | null;
      photoPosition?: PhotoPosition;
      biography: string;
      educationalBackground?: string;
      previousResponsibilities?: string;
      achievements?: string[];
      campaignStatement?: string;
      manifestoSummary: string;
      manifestoFull: string;
      manifestoSections?: ManifestoSections;
      proposedPlans: string[];
      leadershipExperience: string;
      declarationAccepted?: boolean;
      revisionSummary?: string;
      submitNow: boolean;
    }
  ): Promise<CandidateApplication> {
    const student = this.students.find((s) => s.id === studentId);
    if (!student) {
      throw new DomainError('Student record not found in the official register.', 404);
    }
    if (normalizeMatricNumber(student.matricNumber) !== normalizeMatricNumber(payload.matricNumber)) {
      throw new DomainError('Matriculation number must match your authenticated official register record.', 403);
    }
    if (!student.isEligible) {
      throw new DomainError('Your student record is not currently eligible to submit a candidate application.', 403);
    }

    const election = this.elections.find((e) => e.id === payload.electionId);
    if (!election) throw new DomainError('Election not found.', 404);

    if (student.facultyId !== election.facultyId) {
      throw new DomainError('Only students belonging to the Engineering Faculty may apply for this election.', 403);
    }
    if (!election.participatingDepartmentIds.includes(student.departmentId)) {
      throw new DomainError('Your official department is not participating in this election.', 403);
    }
    if (!election.eligibilityRules || election.eligibilityRules.trim().length < 10) {
      throw new DomainError(
        'Candidate eligibility rules have not been configured by the Election Committee. Applications are paused until rules are set.',
        412
      );
    }

    const windowCheck = this.isRegistrationWindowOpen(election);
    if (!windowCheck.open) {
      throw new DomainError(windowCheck.reason, 403);
    }

    const position = this.positions.find(
      (p) => p.id === payload.positionId && p.electionId === election.id
    );
    if (!position) throw new DomainError('Selected electoral position does not exist in this election.', 404);

    if (student.academicLevel < position.minLevel) {
      throw new DomainError(
        `Minimum academic level for ${position.title} is ${position.minLevel}L (your official level: ${student.academicLevel}L).`,
        400
      );
    }

    // Validate photo URL/data URI securely (reject executables / spoofed MIME)
    let safePhotoUrl: string | null = null;
    if (payload.photoUrl) {
      const trimmedPhoto = payload.photoUrl.trim();
      if (trimmedPhoto.startsWith('data:')) {
        try {
          const maxBytes = (election.settings.maxCandidatePhotoKb ?? 10240) * 1024;
          validatePhotoDataUri(trimmedPhoto, maxBytes);
          safePhotoUrl = trimmedPhoto;
        } catch (err) {
          throw new DomainError(
            err instanceof Error ? err.message : 'Invalid passport photograph.',
            400
          );
        }
      } else if (isSafePhotoReference(trimmedPhoto)) {
        safePhotoUrl = trimmedPhoto;
      } else {
        throw new DomainError('Invalid passport photograph format. Upload a JPG, PNG, or WebP image.', 400);
      }
    }

    // Sanitize all free-text & structured manifesto inputs to neutralize XSS/unsafe HTML
    const cleanPhone = sanitizePlainText(payload.phone, 24);
    const cleanEmail = sanitizePlainText(payload.email, 160);
    const cleanBio = sanitizePlainText(payload.biography, 1500);
    const cleanEdu = sanitizePlainText(payload.educationalBackground ?? '', 1000);
    const cleanPrevResp = sanitizePlainText(payload.previousResponsibilities ?? '', 1500);
    const cleanAchievements = sanitizeStringArray(payload.achievements, 10, 260);
    const cleanCampaignStatement = sanitizePlainText(payload.campaignStatement ?? '', 400);
    const cleanSummary = sanitizePlainText(payload.manifestoSummary, 450);
    const cleanManifestoSections = this.sanitizeManifestoSections(payload.manifestoSections);
    const cleanManifestoFull =
      sanitizePlainText(payload.manifestoFull, 10000) ||
      Object.values(cleanManifestoSections).filter(Boolean).join('\n\n').slice(0, 10000);
    const cleanPlans = sanitizeStringArray(payload.proposedPlans, 12, 300);
    const cleanLeadership = sanitizePlainText(payload.leadershipExperience, 2500);
    const cleanPhotoPos: PhotoPosition = {
      x: Math.min(100, Math.max(0, Number(payload.photoPosition?.x ?? 50))),
      y: Math.min(100, Math.max(0, Number(payload.photoPosition?.y ?? 50))),
      zoom: Math.min(2.5, Math.max(1, Number(payload.photoPosition?.zoom ?? 1))),
    };

    // Enforce completeness on final submission (also protects direct engine calls in tests)
    if (payload.submitNow) {
      if (cleanPhone.length < 8) {
        throw new DomainError('A valid phone number is required before submission.', 400);
      }
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
        throw new DomainError('A valid email address is required before submission.', 400);
      }
      if (cleanBio.length < 30) {
        throw new DomainError('Candidate biography must be at least 30 characters before submission.', 400);
      }
      if (cleanSummary.length < 20) {
        throw new DomainError('Short manifesto summary must be at least 20 characters before submission.', 400);
      }
      if (cleanManifestoFull.length < 80) {
        throw new DomainError('Manifesto content must be at least 80 characters before submission.', 400);
      }
      if (payload.declarationAccepted === false) {
        throw new DomainError('You must explicitly accept the candidate declaration before final submission.', 400);
      }
    }

    // Check IDOR if applicationId was supplied
    let existingById: CandidateApplication | undefined;
    if (payload.applicationId) {
      existingById = this.applications.find((a) => a.id === payload.applicationId);
      if (!existingById) {
        throw new DomainError('Application not found.', 404);
      }
      if (existingById.studentId !== student.id) {
        throw new DomainError('Forbidden: you cannot modify another candidate’s application.', 403);
      }
    }

    const existingForPosition = this.applications.find(
      (a) =>
        a.electionId === election.id &&
        a.positionId === position.id &&
        a.studentId === student.id &&
        a.status !== 'withdrawn'
    );

    const existing = existingById ?? existingForPosition;

    // If changing position on a draft, ensure no duplicate exists for the target position
    if (existingById && existingForPosition && existingById.id !== existingForPosition.id) {
      throw new DomainError(
        `Duplicate application blocked: you already have a ${existingForPosition.status.replace(/_/g, ' ')} application for ${position.title}.`,
        409
      );
    }

    if (existing) {
      const canEditDraft = existing.status === 'draft';
      const canReviseRequested =
        (existing.status === 'submitted' || existing.status === 'pending_review') &&
        Boolean(existing.correctionRequested);

      if (existing.status === 'approved') {
        throw new DomainError(
          'Approved applications are locked against direct changes. Contact the Election Committee to authorize any profile update.',
          403
        );
      }
      if (!canEditDraft && !canReviseRequested) {
        throw new DomainError(
          `Duplicate application blocked: you already have a ${existing.status.replace(/_/g, ' ')} application (${existing.applicationReference}) for ${position.title}.`,
          409
        );
      }

      const prevStatus = existing.status;
      const nowIso = this.now().toISOString();
      const isRevision = canReviseRequested;

      if (canEditDraft) {
        existing.positionId = position.id;
        existing.positionTitle = position.title;
      }
      existing.phone = cleanPhone;
      existing.email = cleanEmail;
      if (payload.photoUrl !== undefined) {
        existing.photoUrl = safePhotoUrl;
      }
      existing.photoPosition = cleanPhotoPos;
      existing.biography = cleanBio;
      existing.educationalBackground = cleanEdu;
      existing.previousResponsibilities = cleanPrevResp;
      existing.achievements = cleanAchievements;
      existing.campaignStatement = cleanCampaignStatement;
      existing.manifestoSummary = cleanSummary;
      existing.manifestoFull = cleanManifestoFull;
      existing.manifestoSections = cleanManifestoSections;
      existing.proposedPlans = cleanPlans;
      existing.leadershipExperience = cleanLeadership;
      existing.updatedAt = nowIso;

      if (payload.submitNow) {
        existing.declarationAccepted = true;
        existing.declarationAcceptedAt = existing.declarationAcceptedAt ?? nowIso;
        existing.status = isRevision ? 'pending_review' : 'submitted';
        existing.submittedAt = existing.submittedAt ?? nowIso;
        existing.correctionRequested = false;
        existing.correctionFeedback = null;
        existing.correctionRequestedAt = null;

        this.recordApplicationRevision(
          existing,
          payload.revisionSummary || (isRevision ? 'Candidate submitted requested revision' : 'Initial application submission'),
          student.fullName
        );
        this.recordReviewEvent({
          applicationId: existing.id,
          electionId: election.id,
          reviewerName: student.fullName,
          reviewerRole: 'candidate',
          action: isRevision ? 'revised' : 'submitted',
          previousStatus: prevStatus,
          newStatus: existing.status,
          candidateFeedback: isRevision
            ? `Revised submission #${existing.revisionCount} received: ${payload.revisionSummary || 'Corrections applied.'}`
            : `Application ${existing.applicationReference} submitted for committee screening.`,
          isVisibleToCandidate: true,
        });
        this.recordAudit({
          electionId: election.id,
          actorName: student.fullName,
          actorRole: 'candidate',
          action: isRevision ? 'candidate.application_revised' : 'candidate.application_submitted',
          targetType: 'candidate_application',
          targetId: existing.id,
          details: `${isRevision ? 'Revised' : 'Submitted'} nomination ${existing.applicationReference} for ${existing.positionTitle} (${student.matricNumber}).`,
        });
        await this.dispatchNotification({
          eventType: isRevision ? 'candidate_application_revised' : 'candidate_application_submitted',
          recipientLabel: student.matricNumber,
          email: cleanEmail,
          phone: cleanPhone,
          title: isRevision ? 'Revised Application Received' : 'Candidate Application Submitted',
          body: `Your nomination ${existing.applicationReference} for ${existing.positionTitle} in ${election.title} has been ${isRevision ? 'resubmitted' : 'submitted'} for committee review.`,
        });
      }

      this.schedulePersist();
      return this.projectApplicationForCandidate(existing, true);
    }

    const nowIso = this.now().toISOString();
    const nextStatus: CandidateApplicationStatus = payload.submitNow ? 'submitted' : 'draft';
    const appRef = this.nextApplicationReference(election);
    const facultyObj = this.faculties.find((f) => f.id === student.facultyId);

    const created: CandidateApplication = {
      id: `app_${crypto.randomUUID().slice(0, 8)}`,
      applicationReference: appRef,
      electionId: election.id,
      positionId: position.id,
      positionTitle: position.title,
      studentId: student.id,
      fullName: student.fullName,
      matricNumber: student.matricNumber,
      facultyId: student.facultyId,
      facultyName: facultyObj?.name ?? 'Faculty of Engineering',
      departmentId: student.departmentId,
      departmentCode: student.departmentCode,
      departmentName: student.departmentName,
      academicLevel: student.academicLevel,
      phone: cleanPhone,
      email: cleanEmail,
      photoUrl: safePhotoUrl,
      photoPosition: cleanPhotoPos,
      biography: cleanBio,
      educationalBackground: cleanEdu,
      previousResponsibilities: cleanPrevResp,
      achievements: cleanAchievements,
      campaignStatement: cleanCampaignStatement,
      manifestoSummary: cleanSummary,
      manifestoFull: cleanManifestoFull,
      manifestoSections: cleanManifestoSections,
      proposedPlans: cleanPlans,
      leadershipExperience: cleanLeadership,
      declarationAccepted: Boolean(payload.declarationAccepted && payload.submitNow),
      declarationAcceptedAt: payload.submitNow ? nowIso : null,
      status: nextStatus,
      isPublished: false,
      publishedCandidateId: null,
      correctionRequested: false,
      correctionFeedback: null,
      correctionRequestedAt: null,
      completenessFlagged: false,
      completenessFlagNote: null,
      revisionCount: 0,
      reviewReason: null,
      reviewedByName: null,
      reviewedAt: null,
      submittedAt: payload.submitNow ? nowIso : null,
      updatedAt: nowIso,
    };
    this.applications.unshift(created);

    if (payload.submitNow) {
      this.recordApplicationRevision(created, 'Initial application submission', student.fullName);
      this.recordReviewEvent({
        applicationId: created.id,
        electionId: election.id,
        reviewerName: student.fullName,
        reviewerRole: 'candidate',
        action: 'submitted',
        previousStatus: 'draft',
        newStatus: 'submitted',
        candidateFeedback: `Application ${appRef} submitted and received for committee review.`,
        isVisibleToCandidate: true,
      });
      this.recordAudit({
        electionId: election.id,
        actorName: student.fullName,
        actorRole: 'candidate',
        action: 'candidate.application_submitted',
        targetType: 'candidate_application',
        targetId: created.id,
        details: `Submitted nomination ${appRef} for ${position.title} (${student.matricNumber}).`,
      });
      await this.dispatchNotification({
        eventType: 'candidate_application_submitted',
        recipientLabel: student.matricNumber,
        email: cleanEmail,
        phone: cleanPhone,
        title: 'Candidate Application Submitted',
        body: `Your nomination (${appRef}) for ${position.title} in ${election.title} has been received for committee screening.`,
      });
    }

    this.schedulePersist();
    return this.projectApplicationForCandidate(created, true);
  }

  withdrawCandidateApplication(studentId: string, applicationId: string, reason?: string): CandidateApplication {
    const app = this.applications.find((a) => a.id === applicationId);
    if (!app) throw new DomainError('Application not found.', 404);
    if (app.studentId !== studentId) {
      throw new DomainError('Forbidden: you cannot withdraw another candidate’s application.', 403);
    }
    const election = this.elections.find((e) => e.id === app.electionId);
    if (election?.candidateListLocked) {
      throw new DomainError('Candidate list is locked. Contact the Election Chairperson to withdraw.', 403);
    }
    const prev = app.status;
    app.status = 'withdrawn';
    app.isPublished = false;
    app.updatedAt = this.now().toISOString();
    this.candidates = this.candidates.filter((c) => c.applicationId !== app.id);

    const cleanReason = sanitizePlainText(reason ?? 'Withdrawn by applicant.', 400);
    this.recordReviewEvent({
      applicationId: app.id,
      electionId: app.electionId,
      reviewerName: app.fullName,
      reviewerRole: 'candidate',
      action: 'withdrawn',
      previousStatus: prev,
      newStatus: 'withdrawn',
      candidateFeedback: cleanReason,
      isVisibleToCandidate: true,
    });
    this.recordAudit({
      electionId: app.electionId,
      actorName: app.fullName,
      actorRole: 'candidate',
      action: 'candidate.application_withdrawn',
      targetType: 'candidate_application',
      targetId: app.id,
      details: `Withdrew nomination ${app.applicationReference} for ${app.positionTitle}. Reason: ${cleanReason}`,
    });
    this.schedulePersist();
    return this.projectApplicationForCandidate(app, true);
  }

  // ==========================================================================
  // ADMIN CONSOLE — RBAC SCOPED, PRE-CLOSE RESULTS STRICTLY CONCEALED
  // ==========================================================================
  private assertAdminPerm(actor: AuthSessionUser, perm: Parameters<typeof hasPermission>[1]) {
    if (actor.kind !== 'admin' || !hasPermission(actor.role, perm)) {
      throw new DomainError(`Forbidden: role "${actor.role ?? 'none'}" lacks permission "${perm}".`, 403);
    }
  }

  getAdminDashboard(actor: AuthSessionUser, electionId?: string) {
    this.assertAdminPerm(actor, 'view_dashboard');
    const election =
      (electionId ? this.elections.find((e) => e.id === electionId) : undefined) ??
      this.elections[0];
    if (!election) throw new DomainError('Election not found.', 404);

    const deptScopedId = actor.departmentId ?? null;
    const scopedStudents = this.students.filter(
      (s) => s.isEligible && (!deptScopedId || s.departmentId === deptScopedId)
    );
    const scopedAcc = this.accreditations.filter(
      (a) =>
        a.electionId === election.id &&
        a.status === 'accredited' &&
        scopedStudents.some((s) => s.id === a.studentId)
    );
    const scopedParts = this.participations.filter(
      (p) => p.electionId === election.id && (!deptScopedId || p.departmentId === deptScopedId)
    );

    const byDepartment = this.departments
      .filter((d) => !deptScopedId || d.id === deptScopedId)
      .map((d) => {
        const eligible = this.students.filter((s) => s.departmentId === d.id && s.isEligible).length;
        const accredited = this.accreditations.filter(
          (a) =>
            a.electionId === election.id &&
            a.status === 'accredited' &&
            this.students.some((s) => s.id === a.studentId && s.departmentId === d.id)
        ).length;
        const voted = this.participations.filter(
          (p) => p.electionId === election.id && p.departmentId === d.id
        ).length;
        return {
          departmentId: d.id,
          code: d.code,
          name: d.name,
          eligible,
          accredited,
          voted,
          turnoutPct: accredited > 0 ? Number(((voted / accredited) * 100).toFixed(1)) : 0,
        };
      });

    const levels = [100, 200, 300, 400, 500];
    const byLevel = levels.map((lvl) => {
      const eligible = scopedStudents.filter((s) => s.academicLevel === lvl).length;
      const accredited = scopedAcc.filter((a) =>
        scopedStudents.some((s) => s.id === a.studentId && s.academicLevel === lvl)
      ).length;
      const voted = scopedParts.filter((p) => p.academicLevel === lvl).length;
      return { level: lvl, eligible, accredited, voted };
    });

    const positions = this.getPositionsForElection(election.id);
    const pendingApps = this.applications.filter(
      (a) =>
        a.electionId === election.id &&
        (a.status === 'submitted' || a.status === 'pending_review')
    ).length;

    const registeredCount = this.studentAccounts.filter((acc) => {
      const stu = this.students.find((s) => s.id === acc.studentId);
      return stu && (!deptScopedId || stu.departmentId === deptScopedId);
    }).length;

    // NOTICE: ZERO candidate vote standings or live tallies are ever included here!
    return {
      election,
      allElections: this.elections,
      faculties: this.faculties,
      departments: this.departments,
      metrics: {
        totalRegistered: registeredCount,
        totalEligible: scopedStudents.length,
        totalAccredited: scopedAcc.length,
        accreditationRatePct:
          scopedStudents.length > 0
            ? Number(((scopedAcc.length / scopedStudents.length) * 100).toFixed(1))
            : 0,
        totalApprovedCandidates: this.candidates.filter(
          (c) => c.electionId === election.id && c.isPublished
        ).length,
        pendingApplications: pendingApps,
        totalVoted: scopedParts.length,
        turnoutPct:
          scopedStudents.length > 0
            ? Number(((scopedParts.length / scopedStudents.length) * 100).toFixed(1))
            : 0,
        accreditedTurnoutPct:
          scopedAcc.length > 0
            ? Number(((scopedParts.length / scopedAcc.length) * 100).toFixed(1))
            : 0,
      },
      registrationStatus: this.getEffectiveRegistrationStatus(election.id),
      byDepartment,
      byLevel,
      positions,
      securityAlerts: this.securityAlerts.slice(0, 12),
      recentAuditLogs: this.auditLogs.slice(0, 12),
      integrations: this.getIntegrationStatus(),
    };
  }

  async getRemoteStudentAccountsMap(): Promise<
    Map<string, { id: string; accountStatus: StudentAccountStatus; email: string | null }>
  > {
    if (!this.normalizedVotingStore?.listRegisteredStudentAccounts) {
      return new Map();
    }
    try {
      return await this.normalizedVotingStore.listRegisteredStudentAccounts();
    } catch {
      return new Map();
    }
  }

  getAdminStudents(
    actor: AuthSessionUser,
    filters: { electionId?: string; departmentId?: string; level?: number; q?: string },
    remoteAccounts?: Map<string, { id: string; accountStatus: StudentAccountStatus; email: string | null }>
  ): StudentRecord[] {
    this.assertAdminPerm(actor, 'view_students');
    const electionId = filters.electionId || this.elections[0]?.id;
    const deptScope = actor.departmentId || filters.departmentId;
    const q = (filters.q ?? '').trim().toLowerCase();

    return this.students
      .filter((s) => {
        if (deptScope && s.departmentId !== deptScope) return false;
        if (filters.level && s.academicLevel !== filters.level) return false;
        if (q && !`${s.fullName} ${s.matricNumber} ${s.departmentCode} ${s.verifiedEmail ?? ''}`.toLowerCase().includes(q)) {
          return false;
        }
        return true;
      })
      .map((s) => {
        const localAccount = this.studentAccounts.find((a) => a.studentId === s.id);
        const remoteAccount = !localAccount ? remoteAccounts?.get(s.id) : undefined;
        const acc = this.accreditations.find(
          (a) => a.electionId === electionId && a.studentId === s.id
        );
        const voted = this.participations.some(
          (p) => p.electionId === electionId && p.studentId === s.id
        );
        return {
          ...s,
          accountStatus: localAccount?.accountStatus ?? remoteAccount?.accountStatus ?? 'unregistered',
          hasAccount: Boolean(localAccount || remoteAccount),
          accreditationStatus: acc?.status ?? 'not_accredited',
          hasVoted: voted,
        };
      });
  }

  previewStudentCsv(actor: AuthSessionUser, csvText: string): {
    rows: CsvPreviewRow[];
    validCount: number;
    invalidCount: number;
  } {
    this.assertAdminPerm(actor, 'import_students');
    const lines = csvText
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
    if (lines.length < 2) {
      throw new DomainError('CSV must include a header row and at least one student row.', 400);
    }

    const header = parseCsvLine(lines[0]).map((h) => h.toLowerCase().replace(/[^a-z0-9]/g, ''));
    const findCol = (names: string[]) => header.findIndex((h) => names.includes(h));

    const idxName = findCol(['fullname', 'name', 'studentname']);
    const idxMatric = findCol(['matricnumber', 'matric', 'matricno', 'regno']);
    const idxDept = findCol(['departmentcode', 'deptcode', 'department', 'dept']);
    const idxLevel = findCol(['academiclevel', 'level', 'lvl']);
    const idxEmail = findCol(['verifiedemail', 'email']);
    const idxPhone = findCol(['verifiedphone', 'phone', 'phonenumber']);

    if (idxName === -1 || idxMatric === -1 || idxDept === -1 || idxLevel === -1) {
      throw new DomainError(
        'CSV header must contain: full_name, matric_number, department_code, academic_level (plus optional email, phone).',
        400
      );
    }

    const seenInFile = new Set<string>();
    const existingMatrics = new Set(this.students.map((s) => s.matricNumber.toUpperCase()));
    const validDeptCodes = new Map(this.departments.map((d) => [d.code.toUpperCase(), d]));

    const rows: CsvPreviewRow[] = [];
    for (let i = 1; i < lines.length; i++) {
      const cols = parseCsvLine(lines[i]);
      const fullName = (cols[idxName] ?? '').trim();
      const matricNumber = (cols[idxMatric] ?? '').trim().toUpperCase();
      const departmentCode = (cols[idxDept] ?? '').trim().toUpperCase();
      const academicLevel = Number((cols[idxLevel] ?? '').replace(/L$/i, '').trim());
      const verifiedEmail = idxEmail >= 0 ? (cols[idxEmail] ?? '').trim() : '';
      const verifiedPhone = idxPhone >= 0 ? (cols[idxPhone] ?? '').trim() : '';

      const errors: string[] = [];
      if (fullName.length < 3) errors.push('Full name is required');
      if (!/^[A-Z0-9/\-_]{5,32}$/.test(matricNumber)) errors.push('Invalid matriculation number format');
      if (existingMatrics.has(matricNumber)) {
        errors.push('Duplicate matriculation number (already in register)');
        this.recordDuplicateMatricReport(
          matricNumber,
          'csv_import_existing',
          i + 1,
          'Matriculation number already exists in the official register.'
        );
      }
      if (seenInFile.has(matricNumber)) {
        errors.push('Duplicate matriculation number inside uploaded CSV');
        this.recordDuplicateMatricReport(
          matricNumber,
          'csv_import_in_file',
          i + 1,
          'Duplicate matriculation number appeared multiple times in the uploaded CSV.'
        );
      }
      if (!validDeptCodes.has(departmentCode)) errors.push(`Unknown department code "${departmentCode}"`);
      if (actor.departmentId) {
        const d = validDeptCodes.get(departmentCode);
        if (d && d.id !== actor.departmentId) errors.push('Outside your assigned department scope');
      }
      if (![100, 200, 300, 400, 500, 600].includes(academicLevel)) errors.push('Level must be 100–600');
      if (verifiedEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(verifiedEmail)) errors.push('Invalid email');

      if (matricNumber) seenInFile.add(matricNumber);
      rows.push({
        rowNumber: i + 1,
        fullName,
        matricNumber,
        departmentCode,
        academicLevel: Number.isNaN(academicLevel) ? 0 : academicLevel,
        verifiedEmail,
        verifiedPhone,
        valid: errors.length === 0,
        errors,
      });
    }

    return {
      rows,
      validCount: rows.filter((r) => r.valid).length,
      invalidCount: rows.filter((r) => !r.valid).length,
    };
  }

  commitStudentCsv(actor: AuthSessionUser, csvText: string): { imported: number; skipped: number } {
    this.assertAdminPerm(actor, 'import_students');
    const preview = this.previewStudentCsv(actor, csvText);
    const deptByCode = new Map(this.departments.map((d) => [d.code.toUpperCase(), d]));
    let imported = 0;

    for (const row of preview.rows) {
      if (!row.valid) continue;
      const dept = deptByCode.get(row.departmentCode)!;
      this.students.push({
        id: `stu_${crypto.randomUUID().slice(0, 8)}`,
        facultyId: dept.facultyId,
        departmentId: dept.id,
        departmentCode: dept.code,
        departmentName: dept.name,
        matricNumber: row.matricNumber,
        fullName: row.fullName,
        academicLevel: row.academicLevel,
        verifiedEmail: row.verifiedEmail || null,
        verifiedPhone: row.verifiedPhone || null,
        isEligible: true,
      });
      imported++;
    }

    this.recordAudit({
      actorName: actor.fullName,
      actorRole: actor.role!,
      action: 'students.csv_import',
      targetType: 'students',
      details: `Imported ${imported} verified student record(s); skipped ${preview.invalidCount} invalid/duplicate row(s).`,
    });

    return { imported, skipped: preview.invalidCount };
  }

  getRegisterDepartments(actor: AuthSessionUser): Department[] {
    this.assertAdminPerm(actor, 'import_students');
    return this.departments.map((d) => ({ ...d }));
  }

  getExistingStudentMatricsNormalized(): Set<string> {
    return new Set(this.students.map((s) => s.matricNumber.trim().toUpperCase().replace(/\s+/g, '')));
  }

  async commitOfficialRegisterImport(
    actor: AuthSessionUser,
    params: {
      fileName: string;
      rows: Array<{
        rowNumber: number;
        matricNumber: string;
        fullName: string;
        departmentId: string | null;
        departmentCode: string | null;
        departmentName: string | null;
        academicLevel: number | null;
        verifiedEmail: string | null;
        verifiedPhone: string | null;
        studentStatus: 'active' | 'deferred' | 'graduated' | 'withdrawn' | 'suspended';
        isEligible: boolean;
        status: 'valid' | 'duplicate_existing' | 'duplicate_in_file' | 'invalid';
        errors: string[];
      }>;
      sampleLimit?: number | null;
    }
  ): Promise<{
    importedCount: number;
    skippedDuplicatesCount: number;
    rejectedCount: number;
    supabaseSynced: boolean;
    supabaseMessage: string;
    auditLogId: string;
    importedAt: string;
  }> {
    this.assertAdminPerm(actor, 'import_students');

    const deptById = new Map(this.departments.map((d) => [d.id, d]));
    const existingMatrics = this.getExistingStudentMatricsNormalized();
    const seenBatch = new Set<string>();

    const validCandidates: StudentRecord[] = [];
    let skippedDuplicatesCount = 0;
    let rejectedCount = 0;

    for (const row of params.rows) {
      if (row.status === 'duplicate_existing') {
        skippedDuplicatesCount++;
        this.recordDuplicateMatricReport(
          row.matricNumber,
          'csv_import_existing',
          row.rowNumber,
          `Skipped existing matriculation number during official register import (${params.fileName}).`
        );
        continue;
      }
      if (row.status === 'duplicate_in_file') {
        skippedDuplicatesCount++;
        this.recordDuplicateMatricReport(
          row.matricNumber,
          'csv_import_in_file',
          row.rowNumber,
          `Skipped duplicate matriculation number within uploaded file (${params.fileName}).`
        );
        continue;
      }
      if (row.status !== 'valid' || !row.departmentId || !row.academicLevel) {
        rejectedCount++;
        continue;
      }

      const normMatric = row.matricNumber.trim().toUpperCase().replace(/\s+/g, '');
      if (existingMatrics.has(normMatric) || seenBatch.has(normMatric)) {
        skippedDuplicatesCount++;
        continue;
      }
      const dept = deptById.get(row.departmentId);
      if (!dept) {
        rejectedCount++;
        continue;
      }
      if (actor.departmentId && dept.id !== actor.departmentId) {
        rejectedCount++;
        continue;
      }

      seenBatch.add(normMatric);
      validCandidates.push({
        id: `stu_${crypto.randomUUID().slice(0, 8)}`,
        facultyId: dept.facultyId,
        departmentId: dept.id,
        departmentCode: dept.code,
        departmentName: dept.name,
        matricNumber: normMatric,
        fullName: row.fullName.trim().replace(/\s+/g, ' '),
        academicLevel: row.academicLevel,
        verifiedEmail: row.verifiedEmail || null,
        verifiedPhone: row.verifiedPhone || null,
        studentStatus: row.studentStatus || 'active',
        isEligible: row.isEligible,
      });
    }

    const toInsert =
      params.sampleLimit && params.sampleLimit > 0
        ? validCandidates.slice(0, params.sampleLimit)
        : validCandidates;

    let supabaseSynced = false;
    let supabaseMessage = 'Saved to application register. Supabase dv_students sync is not active in this environment.';
    let finalInsertedRecords: StudentRecord[] = [];

    if (this.normalizedVotingStore && toInsert.length > 0) {
      const normalizedRows = toInsert.map((s) => ({
        id: s.id,
        matric_number: s.matricNumber,
        full_name: s.fullName,
        department_id: s.departmentId,
        department_code: s.departmentCode,
        department_name: s.departmentName,
        academic_level: s.academicLevel,
        verified_email: s.verifiedEmail,
        verified_phone: s.verifiedPhone,
        student_status: s.studentStatus ?? 'active',
        is_eligible: s.isEligible,
      }));
      const dbResult = await this.normalizedVotingStore.insertStudentsSkipDuplicates(normalizedRows);
      supabaseSynced = true;
      if (dbResult.skipped > 0) {
        skippedDuplicatesCount += dbResult.skipped;
      }
      supabaseMessage = `Synced ${dbResult.inserted} new student(s) to public.dv_students (skipped ${dbResult.skipped} existing duplicate(s)).`;
      const existingAfterCheck = await this.normalizedVotingStore.listExistingStudentMatrics();
      finalInsertedRecords = toInsert.filter((s) =>
        existingAfterCheck.has(s.matricNumber.trim().toUpperCase())
      );
      // Only push records that aren't already in memory
      for (const s of finalInsertedRecords) {
        if (!this.students.some((curr) => curr.matricNumber.toUpperCase() === s.matricNumber.toUpperCase())) {
          this.students.push(s);
        }
      }
      // Adjust count if DB skipped any concurrent duplicates
      const insertedCount = dbResult.inserted;
      const importedAt = this.now().toISOString();
      const sampleLabel = params.sampleLimit ? ` [SAMPLE LIMIT: ${params.sampleLimit}]` : '';
      this.recordAudit({
        actorName: actor.fullName,
        actorRole: actor.role!,
        action: 'students.official_register_import',
        targetType: 'dv_students',
        details: `Official register import (${params.fileName})${sampleLabel}: imported ${insertedCount}, skipped ${skippedDuplicatesCount} duplicate(s), rejected ${rejectedCount}. ${supabaseMessage}`,
      });
      const auditLogId = this.auditLogs[0]?.id ?? 'aud_import';
      return {
        importedCount: insertedCount,
        skippedDuplicatesCount,
        rejectedCount,
        supabaseSynced,
        supabaseMessage,
        auditLogId,
        importedAt,
      };
    }

    for (const s of toInsert) {
      this.students.push(s);
      finalInsertedRecords.push(s);
    }

    const importedAt = this.now().toISOString();
    const sampleLabel = params.sampleLimit ? ` [SAMPLE LIMIT: ${params.sampleLimit}]` : '';
    this.recordAudit({
      actorName: actor.fullName,
      actorRole: actor.role!,
      action: 'students.official_register_import',
      targetType: 'dv_students',
      details: `Official register import (${params.fileName})${sampleLabel}: imported ${finalInsertedRecords.length}, skipped ${skippedDuplicatesCount} duplicate(s), rejected ${rejectedCount}.`,
    });
    const auditLogId = this.auditLogs[0]?.id ?? 'aud_import';

    return {
      importedCount: finalInsertedRecords.length,
      skippedDuplicatesCount,
      rejectedCount,
      supabaseSynced,
      supabaseMessage,
      auditLogId,
      importedAt,
    };
  }

  getAdminApplications(
    actor: AuthSessionUser,
    electionId?: string,
    filters?: {
      q?: string;
      positionId?: string;
      departmentId?: string;
      status?: string;
      dateFrom?: string;
      dateTo?: string;
    }
  ): CandidateApplication[] {
    this.assertAdminPerm(actor, 'view_candidate_applications');
    const id = electionId || this.elections[0]?.id;
    const qLower = (filters?.q ?? '').trim().toLowerCase();
    const fromMs = filters?.dateFrom ? new Date(filters.dateFrom).getTime() : NaN;
    const toMs = filters?.dateTo ? new Date(`${filters.dateTo}T23:59:59.999Z`).getTime() : NaN;

    return this.applications
      .filter((a) => {
        if (a.electionId !== id) return false;
        if (actor.departmentId && a.departmentId !== actor.departmentId) return false;
        if (filters?.positionId && a.positionId !== filters.positionId) return false;
        if (filters?.departmentId && a.departmentId !== filters.departmentId) return false;
        if (filters?.status && a.status !== filters.status) return false;
        if (qLower) {
          const hay = `${a.fullName} ${a.matricNumber} ${a.applicationReference} ${a.positionTitle} ${a.departmentCode}`.toLowerCase();
          if (!hay.includes(qLower)) return false;
        }
        if (!Number.isNaN(fromMs) || !Number.isNaN(toMs)) {
          const refDate = a.submittedAt ?? a.updatedAt;
          const refMs = new Date(refDate).getTime();
          if (!Number.isNaN(fromMs) && refMs < fromMs) return false;
          if (!Number.isNaN(toMs) && refMs > toMs) return false;
        }
        return true;
      })
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
      .map((a) => this.projectApplicationForAdmin(a, false));
  }

  getAdminApplicationDetail(actor: AuthSessionUser, applicationId: string): {
    application: CandidateApplication;
    registerVerification: {
      foundInRegister: boolean;
      facultyMatches: boolean;
      departmentMatches: boolean;
      levelMatches: boolean;
      meetsMinLevel: boolean;
      officialFullName: string | null;
      officialDepartment: string | null;
      officialLevel: number | null;
    };
  } {
    this.assertAdminPerm(actor, 'view_candidate_applications');
    const app = this.applications.find((a) => a.id === applicationId);
    if (!app) throw new DomainError('Candidate application not found.', 404);
    if (actor.departmentId && app.departmentId !== actor.departmentId) {
      throw new DomainError('Forbidden: application belongs to a department outside your role scope.', 403);
    }
    const stu = this.students.find((s) => s.id === app.studentId);
    const election = this.elections.find((e) => e.id === app.electionId);
    const pos = this.positions.find((p) => p.id === app.positionId);

    return {
      application: this.projectApplicationForAdmin(app, true),
      registerVerification: {
        foundInRegister: Boolean(stu),
        facultyMatches: Boolean(stu && election && stu.facultyId === election.facultyId),
        departmentMatches: Boolean(stu && stu.departmentId === app.departmentId),
        levelMatches: Boolean(stu && stu.academicLevel === app.academicLevel),
        meetsMinLevel: Boolean(stu && pos && stu.academicLevel >= pos.minLevel),
        officialFullName: stu?.fullName ?? null,
        officialDepartment: stu ? `${stu.departmentName} (${stu.departmentCode})` : null,
        officialLevel: stu?.academicLevel ?? null,
      },
    };
  }

  flagApplicationCompleteness(
    actor: AuthSessionUser,
    applicationId: string,
    input: { flagged: boolean; note: string }
  ): CandidateApplication {
    this.assertAdminPerm(actor, 'flag_candidate_applications');
    const app = this.applications.find((a) => a.id === applicationId);
    if (!app) throw new DomainError('Candidate application not found.', 404);
    if (actor.departmentId && app.departmentId !== actor.departmentId) {
      throw new DomainError('Forbidden: application belongs to a department outside your role scope.', 403);
    }
    const cleanNote = sanitizePlainText(input.note, 600);
    if (input.flagged && cleanNote.length < 5) {
      throw new DomainError('Provide a short note explaining the missing or incomplete item.', 400);
    }
    app.completenessFlagged = input.flagged;
    app.completenessFlagNote = input.flagged ? cleanNote : null;
    app.updatedAt = this.now().toISOString();

    this.recordReviewEvent({
      applicationId: app.id,
      electionId: app.electionId,
      reviewerName: actor.fullName,
      reviewerRole: actor.role!,
      action: 'flag_incomplete',
      previousStatus: app.status,
      newStatus: app.status,
      internalNote: input.flagged ? `Flagged incomplete: ${cleanNote}` : 'Completeness flag cleared.',
      isVisibleToCandidate: false,
    });
    this.recordAudit({
      electionId: app.electionId,
      actorName: actor.fullName,
      actorRole: actor.role!,
      action: input.flagged ? 'candidate.flagged_incomplete' : 'candidate.flag_cleared',
      targetType: 'candidate_application',
      targetId: app.id,
      details: `${app.applicationReference} (${app.fullName}): ${cleanNote || 'Cleared'}`,
    });
    this.schedulePersist();
    return this.projectApplicationForAdmin(app, true);
  }

  addInternalReviewNote(actor: AuthSessionUser, applicationId: string, note: string): CandidateApplication {
    if (!hasPermission(actor.role, 'review_candidates') && !hasPermission(actor.role, 'flag_candidate_applications')) {
      throw new DomainError(`Forbidden: role "${actor.role ?? 'none'}" cannot add reviewer notes.`, 403);
    }
    const app = this.applications.find((a) => a.id === applicationId);
    if (!app) throw new DomainError('Candidate application not found.', 404);
    if (actor.departmentId && app.departmentId !== actor.departmentId) {
      throw new DomainError('Forbidden: application belongs to a department outside your role scope.', 403);
    }
    const cleanNote = sanitizePlainText(note, 1200);
    if (cleanNote.length < 3) {
      throw new DomainError('Internal note must be at least 3 characters.', 400);
    }
    this.recordReviewEvent({
      applicationId: app.id,
      electionId: app.electionId,
      reviewerName: actor.fullName,
      reviewerRole: actor.role!,
      action: 'internal_note',
      previousStatus: app.status,
      newStatus: app.status,
      internalNote: cleanNote,
      isVisibleToCandidate: false,
    });
    this.recordAudit({
      electionId: app.electionId,
      actorName: actor.fullName,
      actorRole: actor.role!,
      action: 'candidate.internal_note_added',
      targetType: 'candidate_application',
      targetId: app.id,
      details: `Added internal committee note on ${app.applicationReference}.`,
    });
    this.schedulePersist();
    return this.projectApplicationForAdmin(app, true);
  }

  async reviewCandidateApplication(
    actor: AuthSessionUser,
    applicationId: string,
    input: {
      action: 'pending_review' | 'approved' | 'rejected' | 'disqualified' | 'request_correction';
      reason: string;
      internalNote?: string;
      overrideLock: boolean;
    }
  ): Promise<CandidateApplication> {
    this.assertAdminPerm(actor, 'review_candidates');
    const app = this.applications.find((a) => a.id === applicationId);
    if (!app) throw new DomainError('Candidate application not found.', 404);

    if (actor.departmentId && app.departmentId !== actor.departmentId) {
      throw new DomainError('Forbidden: application belongs to a department outside your role scope.', 403);
    }

    const election = this.elections.find((e) => e.id === app.electionId)!;
    if (election.candidateListLocked) {
      if (!input.overrideLock || !hasPermission(actor.role, 'override_locked_candidates')) {
        throw new DomainError(
          'Candidate list is locked. Post-lock changes require Election Chairperson or Super Admin override approval and a written audit reason.',
          403
        );
      }
      if (input.reason.trim().length < 10) {
        throw new DomainError('Provide a documented reason (minimum 10 characters) for post-lock change.', 400);
      }
    }

    const cleanReason = sanitizePlainText(input.reason, 800);
    const cleanInternalNote = input.internalNote ? sanitizePlainText(input.internalNote, 1000) : null;

    if (
      (input.action === 'rejected' || input.action === 'disqualified' || input.action === 'request_correction') &&
      cleanReason.length < 5
    ) {
      throw new DomainError(
        'A clear written reason/feedback (minimum 5 characters) is required for this action.',
        400
      );
    }

    const prevStatus = app.status;
    const nowIso = this.now().toISOString();

    if (input.action === 'request_correction') {
      if (app.status === 'withdrawn' || app.status === 'approved') {
        throw new DomainError(`Cannot request corrections on a ${app.status} application.`, 400);
      }
      app.status = 'pending_review';
      app.correctionRequested = true;
      app.correctionFeedback = cleanReason;
      app.correctionRequestedAt = nowIso;
      app.reviewedByName = actor.fullName;
      app.reviewedAt = nowIso;
      app.updatedAt = nowIso;

      this.recordReviewEvent({
        applicationId: app.id,
        electionId: app.electionId,
        reviewerName: actor.fullName,
        reviewerRole: actor.role!,
        action: 'request_correction',
        previousStatus: prevStatus,
        newStatus: 'pending_review',
        candidateFeedback: cleanReason,
        internalNote: cleanInternalNote,
        isVisibleToCandidate: true,
      });
      this.recordAudit({
        electionId: app.electionId,
        actorName: actor.fullName,
        actorRole: actor.role!,
        action: 'candidate.correction_requested',
        targetType: 'candidate_application',
        targetId: app.id,
        details: `Requested corrections on ${app.applicationReference} (${app.fullName}): ${cleanReason}`,
      });
      await this.dispatchNotification({
        eventType: 'candidate_correction_requested',
        recipientLabel: app.matricNumber,
        email: app.email,
        phone: app.phone,
        title: 'Additional Information Requested for Nomination',
        body: `The Election Committee requested corrections on ${app.applicationReference} (${app.positionTitle}): ${cleanReason}`,
      });
      this.schedulePersist();
      return this.projectApplicationForAdmin(app, true);
    }

    if (input.action === 'approved') {
      // Mandatory server-side pre-approval verification checks
      if (app.status === 'draft' || app.status === 'withdrawn') {
        throw new DomainError(`Cannot approve an application in "${app.status}" status.`, 400);
      }
      const stu = this.students.find((s) => s.id === app.studentId);
      if (!stu || !stu.isEligible) {
        throw new DomainError('Approval blocked: applicant is not active/eligible in the official student register.', 400);
      }
      if (stu.facultyId !== election.facultyId) {
        throw new DomainError('Approval blocked: applicant does not belong to the Engineering Faculty.', 400);
      }
      const pos = this.positions.find((p) => p.id === app.positionId && p.electionId === election.id);
      if (!pos) {
        throw new DomainError('Approval blocked: electoral position does not belong to the active election.', 400);
      }
      if (stu.academicLevel < pos.minLevel) {
        throw new DomainError(
          `Approval blocked: applicant level (${stu.academicLevel}L) is below minimum level (${pos.minLevel}L) for ${pos.title}.`,
          400
        );
      }
      if (!app.biography || app.biography.trim().length < 30 || !app.manifestoFull || app.manifestoFull.trim().length < 80) {
        throw new DomainError('Approval blocked: required biography and manifesto fields are incomplete.', 400);
      }
      const duplicateApproved = this.applications.find(
        (other) =>
          other.id !== app.id &&
          other.electionId === app.electionId &&
          other.positionId === app.positionId &&
          other.studentId === app.studentId &&
          other.status === 'approved'
      );
      if (duplicateApproved) {
        throw new DomainError('Approval blocked: a conflicting approved application already exists for this student and position.', 409);
      }
    }

    app.status = input.action;
    app.reviewReason = cleanReason || (input.action === 'approved' ? 'Approved by Election Committee.' : null);
    app.reviewedByName = actor.fullName;
    app.reviewedAt = nowIso;
    app.updatedAt = nowIso;
    if (input.action === 'approved' || input.action === 'rejected' || input.action === 'disqualified') {
      app.correctionRequested = false;
    }

    if (input.action === 'approved') {
      const autoPublish = election.settings.autoPublishApprovedCandidates !== false;
      let cand = this.candidates.find((c) => c.applicationId === app.id);
      if (!cand) {
        const order =
          this.candidates.filter((c) => c.electionId === app.electionId && c.positionId === app.positionId).length + 1;
        cand = {
          id: `cand_${crypto.randomUUID().slice(0, 8)}`,
          electionId: app.electionId,
          positionId: app.positionId,
          applicationId: app.id,
          studentId: app.studentId,
          ballotOrder: order,
          isPublished: autoPublish,
          approvedAt: nowIso,
        };
        this.candidates.push(cand);
      } else if (autoPublish) {
        cand.isPublished = true;
      }

      if (cand.isPublished && app.photoUrl) {
        try {
          const promotedUrl = await promoteDraftPhotoToPublicPortrait({
            candidateId: cand.id,
            photoUrl: app.photoUrl,
          });
          if (promotedUrl) {
            app.photoUrl = promotedUrl;
          }
        } catch (err) {
          console.warn('[DEPT-VOTE] Unable to promote candidate portrait on approval:', err);
        }
      }

      app.isPublished = cand.isPublished;
      app.publishedCandidateId = cand.id;
    } else {
      app.isPublished = false;
      app.publishedCandidateId = null;
      this.candidates = this.candidates.filter((c) => c.applicationId !== app.id);
    }

    this.recordReviewEvent({
      applicationId: app.id,
      electionId: app.electionId,
      reviewerName: actor.fullName,
      reviewerRole: actor.role!,
      action: input.action,
      previousStatus: prevStatus,
      newStatus: input.action,
      candidateFeedback: app.reviewReason,
      internalNote: cleanInternalNote,
      isVisibleToCandidate: true,
    });

    this.recordAudit({
      electionId: app.electionId,
      actorName: actor.fullName,
      actorRole: actor.role!,
      action: election.candidateListLocked ? `candidate.post_lock_${input.action}` : `candidate.${input.action}`,
      targetType: 'candidate_application',
      targetId: app.id,
      details: `${app.applicationReference} · ${app.fullName} (${app.positionTitle}) -> ${input.action}. Reason: ${app.reviewReason ?? 'N/A'}`,
    });

    await this.dispatchNotification({
      eventType: `candidate_${input.action}`,
      recipientLabel: app.matricNumber,
      email: app.email,
      phone: app.phone,
      title: `Candidate Application ${input.action.replace(/_/g, ' ').toUpperCase()}`,
      body: `Your nomination (${app.applicationReference}) for ${app.positionTitle} status is now "${input.action.replace(/_/g, ' ')}". ${app.reviewReason ?? ''}`,
    });

    this.schedulePersist();
    return this.projectApplicationForAdmin(app, true);
  }

  async deleteCandidateApplication(
    actor: AuthSessionUser,
    applicationId: string,
    input: { reason: string; overrideLock: boolean }
  ): Promise<{
    deleted: true;
    applicationId: string;
    applicationReference: string;
    fullName: string;
    positionTitle: string;
    reason: string;
  }> {
    this.assertAdminPerm(actor, 'review_candidates');
    const appIdx = this.applications.findIndex((a) => a.id === applicationId);
    if (appIdx === -1) throw new DomainError('Candidate application not found.', 404);
    const app = this.applications[appIdx];

    if (actor.departmentId && app.departmentId !== actor.departmentId) {
      throw new DomainError('Forbidden: application belongs to a department outside your role scope.', 403);
    }

    const cleanReason = sanitizePlainText(input.reason, 800);
    if (cleanReason.length < 6) {
      throw new DomainError(
        'Provide a clear written reason (minimum 6 characters) to delete a candidate application.',
        400
      );
    }

    const election = this.elections.find((e) => e.id === app.electionId)!;
    if (election.candidateListLocked) {
      if (!input.overrideLock || !hasPermission(actor.role, 'override_locked_candidates')) {
        throw new DomainError(
          'Candidate list is locked. Post-lock deletion requires Election Chairperson or Super Admin override approval and a written reason (at least 10 characters).',
          403
        );
      }
      if (cleanReason.length < 10) {
        throw new DomainError(
          'Provide a documented reason (minimum 10 characters) for deleting a candidate application after locking.',
          400
        );
      }
    }

    const cand = this.candidates.find((c) => c.applicationId === app.id);
    if (cand) {
      const hasLocalVotes = this.ballotSelections.some((s) => s.candidateId === cand.id);
      if (hasLocalVotes) {
        throw new DomainError(
          'Cannot delete a candidate application that already has recorded votes. Use Disqualify instead to preserve ballot integrity.',
          409
        );
      }
      if (this.normalizedVotingStore?.getElectionTally) {
        const tally = await this.normalizedVotingStore.getElectionTally(app.electionId);
        const hasRemoteVotes = tally.some(
          (row) => row.candidateId === cand.id && row.selectionCount > 0
        );
        if (hasRemoteVotes) {
          throw new DomainError(
            'Cannot delete a candidate application that already has recorded votes. Use Disqualify instead to preserve ballot integrity.',
            409
          );
        }
      }
    }

    const wasPublished = Boolean(cand?.isPublished || app.isPublished);
    const prevStatus = app.status;

    // Remove application, published candidate entry, revisions, and review records
    this.applications.splice(appIdx, 1);
    this.candidates = this.candidates.filter((c) => c.applicationId !== app.id);
    this.applicationRevisions = this.applicationRevisions.filter((r) => r.applicationId !== app.id);
    this.reviewRecords = this.reviewRecords.filter((r) => r.applicationId !== app.id);

    // Keep ballotOrder contiguous for remaining candidates in the same position
    const posCands = this.candidates
      .filter((c) => c.electionId === app.electionId && c.positionId === app.positionId)
      .sort((a, b) => a.ballotOrder - b.ballotOrder);
    posCands.forEach((c, idx) => {
      c.ballotOrder = idx + 1;
    });

    this.recordAudit({
      electionId: app.electionId,
      actorName: actor.fullName,
      actorRole: actor.role!,
      action: election.candidateListLocked
        ? 'candidate.post_lock_application_deleted'
        : 'candidate.application_deleted',
      targetType: 'candidate_application',
      targetId: app.id,
      details: `Deleted ${app.applicationReference} · ${app.fullName} (${app.matricNumber}, ${app.positionTitle}, previous status: ${prevStatus}${wasPublished ? ', was published' : ''}). Reason: ${cleanReason}`,
    });

    await this.dispatchNotification({
      eventType: 'candidate_application_deleted',
      recipientLabel: app.matricNumber,
      email: app.email,
      phone: app.phone,
      title: 'Candidate Application Deleted',
      body: `Your candidate application (${app.applicationReference}) for ${app.positionTitle} has been deleted by the Election Committee. Reason: ${cleanReason}`,
    });

    this.schedulePersist();
    return {
      deleted: true,
      applicationId: app.id,
      applicationReference: app.applicationReference,
      fullName: app.fullName,
      positionTitle: app.positionTitle,
      reason: cleanReason,
    };
  }

  /** Separate official publication operation (approved candidate -> publicly visible in Phase 2 directory). */
  async publishCandidateApplication(
    actor: AuthSessionUser,
    applicationId: string,
    input: { published: boolean; reason?: string }
  ): Promise<CandidateApplication> {
    this.assertAdminPerm(actor, 'publish_candidates');
    const app = this.applications.find((a) => a.id === applicationId);
    if (!app) throw new DomainError('Candidate application not found.', 404);
    if (app.status !== 'approved') {
      throw new DomainError('Only approved candidate applications can be published publicly.', 400);
    }
    const election = this.elections.find((e) => e.id === app.electionId)!;
    if (election.candidateListLocked && !hasPermission(actor.role, 'override_locked_candidates')) {
      throw new DomainError('Candidate list is locked. Publication changes require Election Chairperson authorization.', 403);
    }

    let cand = this.candidates.find((c) => c.applicationId === app.id);
    if (!cand) {
      const order =
        this.candidates.filter((c) => c.electionId === app.electionId && c.positionId === app.positionId).length + 1;
      cand = {
        id: `cand_${crypto.randomUUID().slice(0, 8)}`,
        electionId: app.electionId,
        positionId: app.positionId,
        applicationId: app.id,
        studentId: app.studentId,
        ballotOrder: order,
        isPublished: input.published,
        approvedAt: app.reviewedAt ?? this.now().toISOString(),
      };
      this.candidates.push(cand);
    } else {
      cand.isPublished = input.published;
    }

    if (input.published && app.photoUrl) {
      try {
        const promotedUrl = await promoteDraftPhotoToPublicPortrait({
          candidateId: cand.id,
          photoUrl: app.photoUrl,
        });
        if (promotedUrl) {
          app.photoUrl = promotedUrl;
        }
      } catch (err) {
        console.warn('[DEPT-VOTE] Unable to promote candidate portrait to public storage:', err);
      }
    }

    app.isPublished = input.published;
    app.publishedCandidateId = cand.id;
    app.updatedAt = this.now().toISOString();

    const cleanReason = sanitizePlainText(
      input.reason || (input.published ? 'Officially published to public Candidates Directory.' : 'Removed from public Candidates Directory.'),
      400
    );

    this.recordReviewEvent({
      applicationId: app.id,
      electionId: app.electionId,
      reviewerName: actor.fullName,
      reviewerRole: actor.role!,
      action: input.published ? 'published' : 'unpublished',
      previousStatus: app.status,
      newStatus: app.status,
      candidateFeedback: cleanReason,
      isVisibleToCandidate: true,
    });
    this.recordAudit({
      electionId: app.electionId,
      actorName: actor.fullName,
      actorRole: actor.role!,
      action: input.published ? 'candidate.published' : 'candidate.unpublished',
      targetType: 'candidate_profile',
      targetId: cand.id,
      details: `${app.applicationReference} · ${app.fullName} (${app.positionTitle}) -> ${input.published ? 'PUBLISHED' : 'UNPUBLISHED'}.`,
    });

    if (input.published) {
      await this.dispatchNotification({
        eventType: 'candidate_list_published',
        recipientLabel: app.matricNumber,
        email: app.email,
        title: 'Your Candidate Profile Is Now Published',
        body: `Your approved profile (${app.applicationReference}) for ${app.positionTitle} is now officially visible in the public DEPT-VOTE Candidates Directory.`,
      });
    }

    this.schedulePersist();
    return this.projectApplicationForAdmin(app, true);
  }

  async publishApprovedCandidatesBulk(
    actor: AuthSessionUser,
    input: { electionId: string; published: boolean; applicationIds?: string[] }
  ): Promise<{ updatedCount: number }> {
    this.assertAdminPerm(actor, 'publish_candidates');
    const targets = this.applications.filter(
      (a) =>
        a.electionId === input.electionId &&
        a.status === 'approved' &&
        (!input.applicationIds || input.applicationIds.includes(a.id))
    );
    let updatedCount = 0;
    for (const app of targets) {
      const cand = this.candidates.find((c) => c.applicationId === app.id);
      if (Boolean(cand?.isPublished) !== input.published) {
        await this.publishCandidateApplication(actor, app.id, {
          published: input.published,
          reason: input.published
            ? 'Bulk official publication by Election Committee.'
            : 'Bulk unpublication by Election Committee.',
        });
        updatedCount += 1;
      }
    }
    return { updatedCount };
  }

  getCandidateLockPreview(actor: AuthSessionUser, electionId: string): CandidateLockPreview {
    this.assertAdminPerm(actor, 'view_candidate_applications');
    const election = this.elections.find((e) => e.id === electionId);
    if (!election) throw new DomainError('Election not found.', 404);

    const electionApps = this.applications.filter((a) => a.electionId === electionId);
    const unresolvedIssues = electionApps
      .filter(
        (a) =>
          a.status === 'submitted' ||
          a.status === 'pending_review' ||
          a.correctionRequested ||
          a.completenessFlagged
      )
      .map((a) => ({
        applicationId: a.id,
        applicationReference: a.applicationReference,
        fullName: a.fullName,
        positionTitle: a.positionTitle,
        status: a.status,
        issue: a.correctionRequested
          ? 'Awaiting candidate revision response'
          : a.completenessFlagged
            ? `Flagged incomplete: ${a.completenessFlagNote ?? 'Review required'}`
            : `Application still in "${a.status.replace(/_/g, ' ')}" status`,
      }));

    const approvedApps = electionApps.filter((a) => a.status === 'approved');
    const missingProfileWarnings = approvedApps
      .map((a) => {
        const missing: string[] = [];
        if (!a.photoUrl) missing.push('Passport photograph');
        if (!a.leadershipExperience || a.leadershipExperience.trim().length < 5) missing.push('Leadership experience');
        if (!a.manifestoSummary || a.manifestoSummary.trim().length < 20) missing.push('Manifesto intro');
        return {
          applicationId: a.id,
          applicationReference: a.applicationReference,
          fullName: a.fullName,
          positionTitle: a.positionTitle,
          missingFields: missing,
        };
      })
      .filter((w) => w.missingFields.length > 0);

    const byPosition = this.positions
      .filter((p) => p.electionId === electionId)
      .sort((a, b) => a.displayOrder - b.displayOrder)
      .map((pos) => {
        const posCands = this.candidates
          .filter((c) => c.electionId === electionId && c.positionId === pos.id)
          .sort((a, b) => a.ballotOrder - b.ballotOrder)
          .map((c) => {
            const app = this.applications.find((a) => a.id === c.applicationId)!;
            return {
              candidateId: c.id,
              applicationId: c.applicationId,
              applicationReference: app?.applicationReference ?? c.applicationId,
              fullName: app?.fullName ?? 'Candidate',
              departmentCode: app?.departmentCode ?? 'ENG',
              academicLevel: app?.academicLevel ?? 0,
              photoUrl: app?.photoUrl ?? null,
              isPublished: c.isPublished,
              ballotOrder: c.ballotOrder,
            };
          });
        const publishedCount = posCands.filter((c) => c.isPublished).length;
        return {
          positionId: pos.id,
          positionTitle: pos.title,
          minLevel: pos.minLevel,
          approvedCount: posCands.length,
          publishedCount,
          ballotMode: (posCands.length === 0 ? 'omitted' : posCands.length === 1 ? 'uncontested' : 'contested') as
            | 'omitted'
            | 'uncontested'
            | 'contested',
          candidates: posCands,
        };
      });

    const totalApproved = byPosition.reduce((sum, p) => sum + p.approvedCount, 0);
    const totalPublished = byPosition.reduce((sum, p) => sum + p.publishedCount, 0);

    return {
      electionId: election.id,
      electionTitle: election.title,
      candidateListLocked: election.candidateListLocked,
      candidateListLockedAt: election.candidateListLockedAt,
      totalApproved,
      totalPublished,
      totalUnpublishedApproved: Math.max(0, totalApproved - totalPublished),
      unresolvedIssues,
      missingProfileWarnings,
      byPosition,
      snapshots: this.candidateSnapshots
        .filter((s) => s.electionId === electionId)
        .sort((a, b) => b.snapshotVersion - a.snapshotVersion),
    };
  }

  setCandidateListLocked(
    actor: AuthSessionUser,
    electionId: string,
    locked: boolean,
    notes?: string
  ): Election {
    this.assertAdminPerm(actor, 'lock_candidates');
    const election = this.elections.find((e) => e.id === electionId);
    if (!election) throw new DomainError('Election not found.', 404);
    const nowIso = this.now().toISOString();
    election.candidateListLocked = locked;
    election.candidateListLockedAt = locked ? nowIso : null;

    let snapshotNote = '';
    if (locked) {
      const preview = this.getCandidateLockPreview(actor, electionId);
      const nextVersion =
        this.candidateSnapshots.filter((s) => s.electionId === electionId).length + 1;
      const positionsPayload = preview.byPosition.map((p) => ({
        positionId: p.positionId,
        positionTitle: p.positionTitle,
        candidates: p.candidates.map((c) => ({
          candidateId: c.candidateId,
          applicationId: c.applicationId,
          applicationReference: c.applicationReference,
          displayName: c.fullName,
          departmentCode: c.departmentCode,
          academicLevel: c.academicLevel,
          isPublished: c.isPublished,
          ballotOrder: c.ballotOrder,
        })),
      }));
      const hash = computeSha256Hex(JSON.stringify({ electionId, nextVersion, positionsPayload }));
      this.candidateSnapshots.unshift({
        id: `snap_${crypto.randomUUID().slice(0, 8)}`,
        electionId,
        snapshotVersion: nextVersion,
        lockedByName: actor.fullName,
        totalApproved: preview.totalApproved,
        totalPublished: preview.totalPublished,
        snapshotHash: hash,
        notes: sanitizePlainText(notes ?? 'Official pre-voting candidate list lock snapshot.', 400),
        createdAt: nowIso,
        positions: positionsPayload,
      });
      snapshotNote = ` Snapshot v${nextVersion} recorded (hash ${hash.slice(0, 12)}…, ${preview.totalApproved} approved, ${preview.totalPublished} published).`;
    }

    this.recordAudit({
      electionId,
      actorName: actor.fullName,
      actorRole: actor.role!,
      action: locked ? 'candidates.list_locked' : 'candidates.list_unlocked',
      targetType: 'election',
      targetId: electionId,
      details: locked
        ? `Locked approved candidate list prior to voting.${snapshotNote}`
        : `Unlocked candidate list with authorized executive action. ${sanitizePlainText(notes ?? '', 250)}`,
    });
    this.schedulePersist();
    return election;
  }

  transitionElectionStatus(actor: AuthSessionUser, electionId: string, nextStatus: ElectionStatus): Election {
    this.assertAdminPerm(actor, 'transition_election');
    const election = this.elections.find((e) => e.id === electionId);
    if (!election) throw new DomainError('Election not found.', 404);

    if (!canTransitionStatus(election.status, nextStatus)) {
      throw new DomainError(
        `Invalid state transition from "${election.status}" to "${nextStatus}".`,
        400
      );
    }

    if (nextStatus === 'ready_for_voting' && !election.candidateListLocked) {
      // Automatically enforce locking precondition
      throw new DomainError(
        'Candidate list must be locked before advancing to Ready for Voting.',
        400
      );
    }

    if (nextStatus === 'published') {
      throw new DomainError(
        'Use the dedicated Results Publication endpoint after verification to publish an election.',
        400
      );
    }

    const prev = election.status;
    election.status = nextStatus;
    this.recordAudit({
      electionId,
      actorName: actor.fullName,
      actorRole: actor.role!,
      action: 'election.state_transition',
      targetType: 'election',
      targetId: electionId,
      details: `Transitioned election state: ${prev} -> ${nextStatus}.`,
    });
    return election;
  }

  /** Returns the authoritative independent manual registration status for an election. */
  getEffectiveRegistrationStatus(electionId?: string): 'open' | 'closed' {
    const election = electionId
      ? this.elections.find((e) => e.id === electionId)
      : this.elections[0];
    return election?.registrationStatus === 'closed' ? 'closed' : 'open';
  }

  /**
   * Independent manual control to OPEN or REOPEN student registration.
   * Never modifies election voting status, existing accounts, passwords, or official register records.
   */
  openRegistrationWindow(actor: AuthSessionUser, electionId: string): Election {
    this.assertAdminPerm(actor, 'transition_election');
    const election = this.elections.find((e) => e.id === electionId);
    if (!election) throw new DomainError('Election not found.', 404);

    const prev = this.getEffectiveRegistrationStatus(election.id);
    if (prev === 'open' && election.registrationStatus === 'open') {
      throw new DomainError('Student registration is already open.', 409);
    }

    const nowIso = this.now().toISOString();
    const isReopen = Boolean(election.registrationClosedAt);
    election.registrationStatus = 'open';
    election.registrationOpenedAt = nowIso;
    election.registrationOpenedByName = actor.fullName;

    this.recordAudit({
      electionId,
      actorId: actor.id,
      actorName: actor.fullName,
      actorRole: actor.role!,
      action: isReopen ? 'election.registration_reopened' : 'election.registration_opened',
      targetType: 'election',
      targetId: electionId,
      details: `${isReopen ? 'Reopened' : 'Opened'} student registration (${prev} -> open) at ${nowIso}. Authorised by ${actor.fullName} (${actor.id}). Voting status unchanged (${election.status}).`,
    });
    this.emitOfficialEventNotification({
      electionId,
      eventType: isReopen ? 'registration_reopened' : 'registration_opened',
      category: 'registration',
      audience: 'all_students',
      title: isReopen ? 'REGISTRATION WINDOW REOPENED' : 'REGISTRATION WINDOW OPEN',
      body: isReopen
        ? `Student registration for ${election.title} has been reopened by the Election Committee. Eligible students who have not registered can now complete registration on DEPT-VOTE.`
        : `Student registration for ${election.title} is now officially open. Eligible students can register and verify their accounts on DEPT-VOTE.`,
      actionRoute: '/register',
      dedupeKey: `reg_${isReopen ? 'reopen' : 'open'}_${electionId}_${nowIso}`,
      authorId: actor.id,
      authorLabel: actor.fullName,
      createAnnouncement: true,
      isPinned: false,
    });
    return election;
  }

  /**
   * Independent manual control to CLOSE student registration.
   * Rejects all new account creation attempts while keeping existing accounts fully usable.
   */
  closeRegistrationWindow(actor: AuthSessionUser, electionId: string): Election {
    this.assertAdminPerm(actor, 'transition_election');
    const election = this.elections.find((e) => e.id === electionId);
    if (!election) throw new DomainError('Election not found.', 404);

    const prev = this.getEffectiveRegistrationStatus(election.id);
    if (prev === 'closed') {
      throw new DomainError('Student registration is already closed.', 409);
    }

    const nowIso = this.now().toISOString();
    election.registrationStatus = 'closed';
    election.registrationClosedAt = nowIso;
    election.registrationClosedByName = actor.fullName;

    this.recordAudit({
      electionId,
      actorId: actor.id,
      actorName: actor.fullName,
      actorRole: actor.role!,
      action: 'election.registration_closed',
      targetType: 'election',
      targetId: electionId,
      details: `Closed student registration (${prev} -> closed) at ${nowIso}. Authorised by ${actor.fullName} (${actor.id}). Existing accounts remain usable; voting status unchanged (${election.status}).`,
    });
    this.emitOfficialEventNotification({
      electionId,
      eventType: 'registration_closed',
      category: 'registration',
      audience: 'all_students',
      title: 'REGISTRATION WINDOW CLOSED',
      body: `Student registration for ${election.title} is now closed. Existing registered and approved student accounts remain active and usable.`,
      actionRoute: '/student',
      dedupeKey: `reg_close_${electionId}_${nowIso}`,
      authorId: actor.id,
      authorLabel: actor.fullName,
      createAnnouncement: true,
      isPinned: false,
    });
    return election;
  }

  /**
   * Independent manual control to OPEN or REOPEN the voting window.
   * - Never modifies registration status.
   * - Preserves all previously submitted ballots, participations, and receipts when reopening.
   * - Aligns authoritative server-side timestamps so manual voting never auto-closes prematurely.
   */
  openVotingWindow(actor: AuthSessionUser, electionId: string): Election {
    this.assertAdminPerm(actor, 'transition_election');
    const election = this.elections.find((e) => e.id === electionId);
    if (!election) throw new DomainError('Election not found.', 404);

    if (election.status === 'voting_open') {
      throw new DomainError('Voting is already open for this election.', 409);
    }

    const now = this.now();
    const nowIso = now.toISOString();
    const prev = election.status;
    const isReopen =
      prev === 'voting_closed' ||
      prev === 'results_under_review' ||
      prev === 'results_verified' ||
      prev === 'published';

    if (!election.candidateListLocked) {
      election.candidateListLocked = true;
      election.candidateListLockedAt = nowIso;
    }

    // Align authoritative server-side voting dates with the admin's manual open action
    if (new Date(election.votingOpensAt).getTime() > now.getTime()) {
      election.votingOpensAt = nowIso;
    }
    if (new Date(election.votingClosesAt).getTime() <= now.getTime()) {
      election.votingClosesAt = new Date(now.getTime() + 365 * 24 * 60 * 60 * 1000).toISOString();
    }

    election.status = 'voting_open';
    election.votingOpenedAt = nowIso;
    election.votingOpenedByName = actor.fullName;

    this.recordAudit({
      electionId,
      actorId: actor.id,
      actorName: actor.fullName,
      actorRole: actor.role!,
      action: isReopen ? 'election.voting_reopened' : 'election.voting_opened',
      targetType: 'election',
      targetId: electionId,
      details: `${isReopen ? 'Reopened' : 'Opened'} voting window (${prev} -> voting_open) at ${nowIso}. Authorised by ${actor.fullName} (${actor.id}). Historical ballots preserved; registration status unchanged.`,
    });
    this.emitOfficialEventNotification({
      electionId,
      eventType: isReopen ? 'voting_reopened' : 'voting_opened',
      category: 'voting',
      audience: 'all_students',
      title: isReopen ? 'VOTING WINDOW REOPENED' : 'VOTING HAS COMMENCED!',
      body: isReopen
        ? `The ${election.title} voting window has been reopened. Eligible students who have not yet voted can log in to DEPT-VOTE and cast their ballot. Previous votes remain safely recorded.`
        : `The NUESA Faculty of Engineering election voting window for ${election.title} is now officially open. Eligible students can log in to DEPT-VOTE and cast their votes.`,
      actionRoute: '/voting',
      dedupeKey: `vote_${isReopen ? 'reopen' : 'open'}_${electionId}_${nowIso}`,
      authorId: actor.id,
      authorLabel: actor.fullName,
      createAnnouncement: true,
      isPinned: true,
    });
    return election;
  }

  /**
   * Independent manual control to CLOSE voting.
   * Immediately stops all subsequent ballot submissions using authoritative server time.
   * Leaves registration status completely untouched.
   */
  closeVotingWindow(actor: AuthSessionUser, electionId: string): Election {
    this.assertAdminPerm(actor, 'transition_election');
    const election = this.elections.find((e) => e.id === electionId);
    if (!election) throw new DomainError('Election not found.', 404);

    if (election.status !== 'voting_open') {
      throw new DomainError(
        election.status === 'voting_closed' ||
          election.status === 'results_under_review' ||
          election.status === 'results_verified' ||
          election.status === 'published'
          ? 'Voting is already closed for this election.'
          : 'Voting is not currently open.',
        409
      );
    }

    const nowIso = this.now().toISOString();
    election.status = 'voting_closed';
    election.votingClosesAt = nowIso;
    election.votingClosedAt = nowIso;
    election.votingClosedByName = actor.fullName;

    this.recordAudit({
      electionId,
      actorId: actor.id,
      actorName: actor.fullName,
      actorRole: actor.role!,
      action: 'election.voting_closed',
      targetType: 'election',
      targetId: electionId,
      details: `Closed voting window (voting_open -> voting_closed) at ${nowIso}. Authorised by ${actor.fullName} (${actor.id}). Subsequent ballot submissions will be rejected.`,
    });
    this.emitOfficialEventNotification({
      electionId,
      eventType: 'voting_closed',
      category: 'voting',
      audience: 'all_students',
      title: 'VOTING WINDOW CLOSED',
      body: `Voting for ${election.title} has officially closed. All submitted ballots are permanently preserved and awaiting Election Committee review.`,
      actionRoute: '/announcements',
      dedupeKey: `vote_close_student_${electionId}_${nowIso}`,
      authorId: actor.id,
      authorLabel: actor.fullName,
      createAnnouncement: true,
      isPinned: true,
    });
    // Strict admin-only notice: never sent to students
    this.emitOfficialEventNotification({
      electionId,
      eventType: 'results_ready_for_review',
      category: 'results',
      audience: 'admins',
      title: 'Election Results Ready for Review',
      body: `Voting has closed for ${election.title}. Final recorded totals, CSV/PDF reports, and the Administrative Result Review panel are now ready in the Admin Dashboard.`,
      actionRoute: '/admin',
      dedupeKey: `results_ready_admin_${electionId}_${nowIso}`,
      authorId: actor.id,
      authorLabel: actor.fullName,
      createAnnouncement: false,
      isPinned: false,
    });
    return election;
  }

  updateElection(
    actor: AuthSessionUser,
    electionId: string,
    patch: Omit<Partial<Election>, 'settings'> & { settings?: Partial<Election['settings']> }
  ): Election {
    this.assertAdminPerm(actor, 'manage_elections');
    const election = this.elections.find((e) => e.id === electionId);
    if (!election) throw new DomainError('Election not found.', 404);

    const parseIsoField = (value: string | undefined, fieldLabel: string): string | undefined => {
      if (value === undefined) return undefined;
      const d = new Date(value);
      if (Number.isNaN(d.getTime())) {
        throw new DomainError(`Invalid date/time provided for ${fieldLabel}.`, 400);
      }
      return d.toISOString();
    };

    const nextCandidateRegOpensAt =
      parseIsoField(patch.candidateRegOpensAt, 'candidate registration start') ??
      election.candidateRegOpensAt;
    const nextCandidateRegClosesAt =
      parseIsoField(patch.candidateRegClosesAt, 'candidate registration end') ??
      election.candidateRegClosesAt;
    const nextCandidateApprovalDeadlineAt =
      parseIsoField(patch.candidateApprovalDeadlineAt, 'candidate approval deadline') ??
      election.candidateApprovalDeadlineAt;
    const nextAccreditationOpensAt =
      parseIsoField(patch.accreditationOpensAt, 'registration/accreditation start') ??
      election.accreditationOpensAt;
    const nextAccreditationClosesAt =
      parseIsoField(patch.accreditationClosesAt, 'registration/accreditation end') ??
      election.accreditationClosesAt;
    const nextVotingOpensAt =
      parseIsoField(patch.votingOpensAt, 'voting start') ?? election.votingOpensAt;
    const nextVotingClosesAt =
      parseIsoField(patch.votingClosesAt, 'voting end') ?? election.votingClosesAt;

    if (
      (patch.candidateRegOpensAt !== undefined || patch.candidateRegClosesAt !== undefined) &&
      new Date(nextCandidateRegClosesAt).getTime() <= new Date(nextCandidateRegOpensAt).getTime()
    ) {
      throw new DomainError(
        'Candidate registration closing time must be later than its opening time.',
        400
      );
    }
    if (
      (patch.accreditationOpensAt !== undefined || patch.accreditationClosesAt !== undefined) &&
      new Date(nextAccreditationClosesAt).getTime() <= new Date(nextAccreditationOpensAt).getTime()
    ) {
      throw new DomainError(
        'Registration closing time must be later than its opening time.',
        400
      );
    }
    if (
      (patch.votingOpensAt !== undefined || patch.votingClosesAt !== undefined) &&
      new Date(nextVotingClosesAt).getTime() <= new Date(nextVotingOpensAt).getTime()
    ) {
      throw new DomainError('Voting closing time must be later than its opening time.', 400);
    }

    if (patch.title !== undefined) election.title = patch.title;
    if (patch.academicSession !== undefined) election.academicSession = patch.academicSession;
    if (patch.description !== undefined) election.description = patch.description;
    if (patch.guidelines !== undefined) election.guidelines = patch.guidelines;
    if (patch.eligibilityRules !== undefined) election.eligibilityRules = patch.eligibilityRules;
    election.candidateRegOpensAt = nextCandidateRegOpensAt;
    election.candidateRegClosesAt = nextCandidateRegClosesAt;
    election.candidateApprovalDeadlineAt = nextCandidateApprovalDeadlineAt;
    election.accreditationOpensAt = nextAccreditationOpensAt;
    election.accreditationClosesAt = nextAccreditationClosesAt;
    election.votingOpensAt = nextVotingOpensAt;
    election.votingClosesAt = nextVotingClosesAt;
    if (patch.participatingDepartmentIds !== undefined) {
      election.participatingDepartmentIds = patch.participatingDepartmentIds;
    }
    if (patch.settings) {
      election.settings = { ...election.settings, ...patch.settings };
    }

    const updatedParts: string[] = [];
    if (
      patch.accreditationOpensAt !== undefined ||
      patch.accreditationClosesAt !== undefined ||
      patch.candidateRegOpensAt !== undefined ||
      patch.candidateRegClosesAt !== undefined
    ) {
      updatedParts.push(
        `registration=${election.accreditationOpensAt}..${election.accreditationClosesAt}`
      );
    }
    if (patch.votingOpensAt !== undefined || patch.votingClosesAt !== undefined) {
      updatedParts.push(`voting=${election.votingOpensAt}..${election.votingClosesAt}`);
    }
    updatedParts.push(`allowAbstention=${election.settings.allowAbstention}`);

    this.recordAudit({
      electionId,
      actorName: actor.fullName,
      actorRole: actor.role!,
      action: 'election.updated',
      targetType: 'election',
      targetId: electionId,
      details: `Updated election schedule/settings (${updatedParts.join(', ')}).`,
    });
    return election;
  }

  createPosition(
    actor: AuthSessionUser,
    input: { electionId: string; title: string; description: string; displayOrder: number; minLevel: number }
  ): Position {
    this.assertAdminPerm(actor, 'manage_positions');
    const election = this.elections.find((e) => e.id === input.electionId);
    if (!election) throw new DomainError('Election not found.', 404);
    if (election.candidateListLocked) {
      throw new DomainError('Cannot add positions after candidate list is locked.', 403);
    }
    const pos: Position = {
      id: `pos_${crypto.randomUUID().slice(0, 8)}`,
      electionId: input.electionId,
      title: input.title,
      description: input.description,
      displayOrder: input.displayOrder,
      minLevel: input.minLevel,
    };
    this.positions.push(pos);
    this.recordAudit({
      electionId: input.electionId,
      actorName: actor.fullName,
      actorRole: actor.role!,
      action: 'position.created',
      targetType: 'position',
      targetId: pos.id,
      details: `Created electoral position "${pos.title}" (min level ${pos.minLevel}L).`,
    });
    return pos;
  }

  deletePosition(actor: AuthSessionUser, positionId: string): void {
    this.assertAdminPerm(actor, 'manage_positions');
    const pos = this.positions.find((p) => p.id === positionId);
    if (!pos) throw new DomainError('Position not found.', 404);
    const election = this.elections.find((e) => e.id === pos.electionId);
    if (election?.candidateListLocked) {
      throw new DomainError('Cannot delete positions after candidate list is locked.', 403);
    }
    const hasApproved = this.candidates.some((c) => c.positionId === positionId);
    if (hasApproved) {
      throw new DomainError('Remove or disqualify approved candidates for this position before deleting it.', 409);
    }
    this.positions = this.positions.filter((p) => p.id !== positionId);
    this.recordAudit({
      electionId: pos.electionId,
      actorName: actor.fullName,
      actorRole: actor.role!,
      action: 'position.deleted',
      targetType: 'position',
      targetId: positionId,
      details: `Removed electoral position "${pos.title}".`,
    });
  }

  private buildDefaultPositionsForElection(electionId: string): Position[] {
    const shortId = electionId.replace(/[^a-z0-9]/gi, '').slice(-8) || crypto.randomUUID().slice(0, 6);
    const defs = [
      { key: 'pres', title: 'Faculty President', description: 'Chief executive officer and primary student representative of NUESA Faculty Chapter.', displayOrder: 1, minLevel: 400 },
      { key: 'vp', title: 'Vice President', description: 'Coordinates academic welfare, inter-departmental committees, and deputizes for the President.', displayOrder: 2, minLevel: 300 },
      { key: 'gensec', title: 'General Secretary', description: 'Custodian of official records, minutes, correspondence, and secretariat operations.', displayOrder: 3, minLevel: 300 },
      { key: 'finsec', title: 'Financial Secretary', description: 'Maintains dues ledger, vouchers, and transparent quarterly financial reporting.', displayOrder: 4, minLevel: 300 },
      { key: 'treas', title: 'Treasurer', description: 'Safeguards faculty funds and co-signs approved expenditures with audit documentation.', displayOrder: 5, minLevel: 300 },
      { key: 'pro', title: 'Public Relations Officer', description: 'Leads official communications, press releases, and industry liaison visibility.', displayOrder: 6, minLevel: 200 },
      { key: 'welfare', title: 'Director of Technical Innovation', description: 'Coordinates student innovation labs, technical workshops, and engineering competitions.', displayOrder: 7, minLevel: 200 },
    ];
    return defs.map((d) => ({
      id: `pos_${shortId}_${d.key}`,
      electionId,
      title: d.title,
      description: d.description,
      displayOrder: d.displayOrder,
      minLevel: d.minLevel,
    }));
  }

  private createFreshElectionRecord(input: {
    title: string;
    academicSession: string;
    description?: string;
    copyPositionsFromElectionId?: string;
    actorName?: string;
  }): { election: Election; positions: Position[] } {
    const nowMs = this.now().getTime();
    const nowIso = new Date(nowMs).toISOString();
    const day = 24 * 60 * 60 * 1000;
    const facId = this.faculties[0]?.id ?? 'fac_eng';
    const template =
      (input.copyPositionsFromElectionId
        ? this.elections.find((e) => e.id === input.copyPositionsFromElectionId)
        : undefined) ?? this.elections[0];

    const electionId = `elec_${Date.now().toString(36)}_${crypto.randomUUID().slice(0, 6)}`;
    const election: Election = {
      id: electionId,
      facultyId: facId,
      title: sanitizePlainText(input.title, 160),
      academicSession: sanitizePlainText(input.academicSession, 32),
      description: sanitizePlainText(
        input.description?.trim() ||
          `Official faculty-wide executive election for ${input.academicSession} open to all verified undergraduate students across the participating engineering departments.`,
        2000
      ),
      guidelines:
        template?.guidelines ||
        [
          '1. Only students listed on the official Faculty of Engineering register submitted by Heads of Departments are eligible to accredit and vote.',
          '2. Voter accreditation must be completed before the announced accreditation deadline.',
          '3. Candidate nomination is separate from voter accreditation. Every candidate who wishes to vote must also accredit as a voter.',
          '4. Contested positions permit selection of exactly one candidate; uncontested positions present YES and NO choices.',
          '5. Each accepted ballot is immutable, stored without voter identity, and issues a non-revealing verification receipt.',
        ].join('\n\n'),
      eligibilityRules:
        template?.eligibilityRules ||
        `Bonafide full-time undergraduate students (100L–500L) appearing in the official ${input.academicSession} Faculty of Engineering student register who complete accreditation and identity verification.`,
      status: 'accreditation_open',
      registrationStatus: 'open',
      registrationOpenedAt: nowIso,
      registrationOpenedByName: input.actorName ?? 'System',
      registrationClosedAt: null,
      registrationClosedByName: null,
      candidateRegOpensAt: nowIso,
      candidateRegClosesAt: new Date(nowMs + 30 * day).toISOString(),
      candidateApprovalDeadlineAt: new Date(nowMs + 31 * day).toISOString(),
      accreditationOpensAt: nowIso,
      accreditationClosesAt: new Date(nowMs + 30 * day).toISOString(),
      votingOpensAt: nowIso,
      votingClosesAt: new Date(nowMs + 45 * day).toISOString(),
      votingOpenedAt: null,
      votingOpenedByName: null,
      votingClosedAt: null,
      votingClosedByName: null,
      candidateListLocked: false,
      candidateListLockedAt: null,
      participatingDepartmentIds: this.departments.map((d) => d.id),
      settings: template?.settings
        ? { ...template.settings }
        : {
            allowAbstention: true,
            displayCandidateLevel: true,
            requireBiometricAccreditation: true,
            requireBiometricVoting: true,
            requireDeviceBinding: true,
            maxCodeAttempts: 5,
            maxBiometricRetries: 3,
            biometricRetentionDays: 30,
            autoPublishApprovedCandidates: true,
            maxCandidatePhotoKb: 10240,
          },
    };

    let createdPositions: Position[];
    if (input.copyPositionsFromElectionId) {
      const sourcePositions = this.positions
        .filter((p) => p.electionId === input.copyPositionsFromElectionId)
        .sort((a, b) => a.displayOrder - b.displayOrder);
      if (sourcePositions.length > 0) {
        const shortId = electionId.replace(/[^a-z0-9]/gi, '').slice(-8);
        createdPositions = sourcePositions.map((p, idx) => ({
          id: `pos_${shortId}_${idx + 1}_${crypto.randomUUID().slice(0, 4)}`,
          electionId,
          title: p.title,
          description: p.description,
          displayOrder: p.displayOrder,
          minLevel: p.minLevel,
        }));
      } else {
        createdPositions = this.buildDefaultPositionsForElection(electionId);
      }
    } else {
      createdPositions = this.buildDefaultPositionsForElection(electionId);
    }

    // Place new election at the front so public/default views immediately point to the fresh cycle.
    this.elections.unshift(election);
    this.positions.push(...createdPositions);
    return { election, positions: createdPositions };
  }

  /** Creates a brand-new election with open registration and fresh positions so the app can be reused cleanly. */
  createNewElection(
    actor: AuthSessionUser,
    input: {
      title: string;
      academicSession: string;
      description?: string;
      copyPositionsFromElectionId?: string;
    }
  ): { election: Election; positions: Position[] } {
    this.assertAdminPerm(actor, 'manage_elections');
    const result = this.createFreshElectionRecord({
      ...input,
      actorName: actor.fullName,
    });
    this.recordAudit({
      electionId: result.election.id,
      actorId: actor.id,
      actorName: actor.fullName,
      actorRole: actor.role!,
      action: 'election.created',
      targetType: 'election',
      targetId: result.election.id,
      details: `Created new election "${result.election.title}" (${result.election.academicSession}) with ${result.positions.length} position(s) and open registration.`,
    });
    this.schedulePersist();
    return result;
  }

  /**
   * Resets/deletes local voting records for an election so voting can be re-run cleanly.
   * Preserves official student register records, student login accounts, passwords, and candidates.
   * Deletes mutable remote ballot authorization tokens and reports any immutable remote ballots.
   */
  async resetElectionVotingRecords(
    actor: AuthSessionUser,
    electionId: string,
    input: { reason: string }
  ): Promise<{
    election: Election;
    clearedParticipations: number;
    clearedBallots: number;
    clearedSelections: number;
    clearedAuths: number;
    clearedPublications: number;
    deletedRemoteAuths: number;
    remoteImmutableBallotsCount: number;
  }> {
    this.assertAdminPerm(actor, 'manage_elections');
    const election = this.elections.find((e) => e.id === electionId);
    if (!election) throw new DomainError('Election not found.', 404);
    const reason = sanitizePlainText(input.reason, 500);
    if (reason.length < 6) {
      throw new DomainError('A documented reason (at least 6 characters) is required to reset voting records.', 400);
    }

    const clearedParticipations = this.participations.filter((p) => p.electionId === electionId).length;
    const clearedBallots = this.anonymousBallots.filter((b) => b.electionId === electionId).length;
    const clearedSelections = this.ballotSelections.filter((s) => s.electionId === electionId).length;
    const clearedAuths = this.anonymousBallotAuths.filter((a) => a.electionId === electionId).length;
    const clearedPublications =
      (this.publications.has(electionId) ? 1 : 0) + (this.resultReviews.has(electionId) ? 1 : 0);

    this.participations = this.participations.filter((p) => p.electionId !== electionId);
    this.anonymousBallots = this.anonymousBallots.filter((b) => b.electionId !== electionId);
    this.ballotSelections = this.ballotSelections.filter((s) => s.electionId !== electionId);
    this.anonymousBallotAuths = this.anonymousBallotAuths.filter((a) => a.electionId !== electionId);
    this.publications.delete(electionId);
    this.resultReviews.delete(electionId);

    const nowMs = this.now().getTime();
    const nowIso = new Date(nowMs).toISOString();
    for (const ent of this.entitlements) {
      if (ent.electionId === electionId) {
        ent.canVote = true;
        ent.consumedAt = null;
      }
    }
    for (const elig of this.electionEligibilities) {
      if (elig.electionId === electionId) {
        elig.participationStatus = 'not_yet_voted';
        elig.votedAt = null;
      }
    }

    election.status = 'accreditation_open';
    election.registrationStatus = 'open';
    election.registrationOpenedAt = nowIso;
    election.registrationOpenedByName = actor.fullName;
    election.candidateListLocked = false;
    election.candidateListLockedAt = null;
    election.votingOpenedAt = null;
    election.votingOpenedByName = null;
    election.votingClosedAt = null;
    election.votingClosedByName = null;
    if (new Date(election.votingClosesAt).getTime() <= nowMs) {
      election.votingClosesAt = new Date(nowMs + 45 * 24 * 60 * 60 * 1000).toISOString();
    }

    let deletedRemoteAuths = 0;
    let remoteImmutableBallotsCount = 0;
    if (this.normalizedVotingStore?.deleteBallotAuthorizationsByElection) {
      try {
        deletedRemoteAuths = await this.normalizedVotingStore.deleteBallotAuthorizationsByElection(electionId);
      } catch {
        // Non-fatal if remote store is offline or unavailable in local mode
      }
    }
    if (this.normalizedVotingStore?.countBallotsForElection) {
      try {
        remoteImmutableBallotsCount = await this.normalizedVotingStore.countBallotsForElection(electionId);
      } catch {
        // Non-fatal
      }
    }

    this.recordAudit({
      electionId,
      actorId: actor.id,
      actorName: actor.fullName,
      actorRole: actor.role!,
      action: 'election.voting_records_reset',
      targetType: 'election',
      targetId: electionId,
      details: `Reset voting records for "${election.title}". Cleared ${clearedParticipations} participation(s), ${clearedBallots} ballot(s), ${clearedSelections} selection(s), ${clearedAuths} auth token(s), ${clearedPublications} publication/review record(s). Remote auths deleted: ${deletedRemoteAuths}. Immutable remote ballots remaining: ${remoteImmutableBallotsCount}. Reason: ${reason}`,
    });
    this.schedulePersist();
    return {
      election,
      clearedParticipations,
      clearedBallots,
      clearedSelections,
      clearedAuths,
      clearedPublications,
      deletedRemoteAuths,
      remoteImmutableBallotsCount,
    };
  }

  /**
   * Deletes a previous election and all linked positions, candidates, applications, voting records,
   * publications, and election-scoped announcements while preserving the official student register and login accounts.
   * Auto-creates a fresh open election if the deleted election was the last remaining one.
   */
  async deletePreviousElection(
    actor: AuthSessionUser,
    electionId: string,
    input: { reason: string }
  ): Promise<{
    deleted: true;
    deletedElectionId: string;
    deletedTitle: string;
    nextActiveElectionId: string;
    autoCreatedNewElection: boolean;
    remoteImmutableBallotsCount: number;
  }> {
    this.assertAdminPerm(actor, 'manage_elections');
    const target = this.elections.find((e) => e.id === electionId);
    if (!target) throw new DomainError('Election not found.', 404);
    const reason = sanitizePlainText(input.reason, 500);
    if (reason.length < 6) {
      throw new DomainError('A documented reason (at least 6 characters) is required to delete an election.', 400);
    }

    let remoteImmutableBallotsCount = 0;
    if (this.normalizedVotingStore?.deleteBallotAuthorizationsByElection) {
      try {
        await this.normalizedVotingStore.deleteBallotAuthorizationsByElection(electionId);
      } catch {
        // Non-fatal
      }
    }
    if (this.normalizedVotingStore?.countBallotsForElection) {
      try {
        remoteImmutableBallotsCount = await this.normalizedVotingStore.countBallotsForElection(electionId);
      } catch {
        // Non-fatal
      }
    }

    const removedAppIds = new Set(
      this.applications.filter((a) => a.electionId === electionId).map((a) => a.id)
    );
    const deletedTitle = target.title;

    this.elections = this.elections.filter((e) => e.id !== electionId);
    this.positions = this.positions.filter((p) => p.electionId !== electionId);
    this.applications = this.applications.filter((a) => a.electionId !== electionId);
    this.applicationRevisions = this.applicationRevisions.filter(
      (r) => !removedAppIds.has(r.applicationId)
    );
    this.reviewRecords = this.reviewRecords.filter(
      (r) => r.electionId !== electionId && !removedAppIds.has(r.applicationId)
    );
    this.candidates = this.candidates.filter((c) => c.electionId !== electionId);
    this.candidateSnapshots = this.candidateSnapshots.filter((s) => s.electionId !== electionId);
    this.participations = this.participations.filter((p) => p.electionId !== electionId);
    this.anonymousBallots = this.anonymousBallots.filter((b) => b.electionId !== electionId);
    this.ballotSelections = this.ballotSelections.filter((s) => s.electionId !== electionId);
    this.anonymousBallotAuths = this.anonymousBallotAuths.filter((a) => a.electionId !== electionId);
    this.entitlements = this.entitlements.filter((e) => e.electionId !== electionId);
    this.accreditations = this.accreditations.filter((a) => a.electionId !== electionId);
    this.electionEligibilities = this.electionEligibilities.filter((e) => e.electionId !== electionId);
    this.publications.delete(electionId);
    this.resultReviews.delete(electionId);
    this.announcements = this.announcements.filter((a) => a.electionId !== electionId);

    let autoCreatedNewElection = false;
    if (this.elections.length === 0) {
      const year = this.now().getFullYear();
      this.createFreshElectionRecord({
        title: `${year}/${year + 1} NUESA Faculty General Election`,
        academicSession: `${year}/${year + 1}`,
        actorName: actor.fullName,
      });
      autoCreatedNewElection = true;
    }

    const nextActiveElectionId = this.elections[0].id;
    this.recordAudit({
      electionId: nextActiveElectionId,
      actorId: actor.id,
      actorName: actor.fullName,
      actorRole: actor.role!,
      action: 'election.deleted',
      targetType: 'election',
      targetId: electionId,
      details: `Deleted election "${deletedTitle}" (${electionId}) and all linked positions, candidates, applications, and voting records. Student register and login accounts preserved.${autoCreatedNewElection ? ` Auto-created fresh election ${nextActiveElectionId}.` : ''} Immutable remote ballots remaining for deleted ID: ${remoteImmutableBallotsCount}. Reason: ${reason}`,
    });
    this.schedulePersist();
    return {
      deleted: true,
      deletedElectionId: electionId,
      deletedTitle,
      nextActiveElectionId,
      autoCreatedNewElection,
      remoteImmutableBallotsCount,
    };
  }

  createDepartment(
    actor: AuthSessionUser,
    input: { facultyId: string; code: string; name: string; hodName: string }
  ): Department {
    this.assertAdminPerm(actor, 'manage_departments');
    if (this.departments.some((d) => d.code.toUpperCase() === input.code.toUpperCase())) {
      throw new DomainError(`Department code "${input.code}" already exists.`, 409);
    }
    const dept: Department = {
      id: `dept_${input.code.toLowerCase()}_${crypto.randomUUID().slice(0, 4)}`,
      facultyId: input.facultyId,
      code: input.code.toUpperCase(),
      name: input.name,
      hodName: input.hodName,
    };
    this.departments.push(dept);
    this.recordAudit({
      actorName: actor.fullName,
      actorRole: actor.role!,
      action: 'department.created',
      targetType: 'department',
      targetId: dept.id,
      details: `Added department ${dept.code} — ${dept.name}.`,
    });
    return dept;
  }

  private normalizeAnnouncementCategory(raw?: string | null): AnnouncementCategory {
    const val = (raw ?? '').trim().toLowerCase();
    if (val === 'registration' || val.includes('registr')) return 'registration';
    if (val === 'voting' || val.includes('vote')) return 'voting';
    if (val === 'results' || val.includes('result')) return 'results';
    if (val === 'important' || val.includes('urgent') || val.includes('notice')) return 'important';
    return 'general';
  }

  private sanitizeActionRoute(route?: string | null): string | null {
    if (!route) return null;
    const trimmed = route.trim();
    if (!trimmed.startsWith('/') || trimmed.startsWith('//')) return null;
    return trimmed.slice(0, 120);
  }

  private publishDueScheduledAnnouncements(): void {
    const nowMs = this.now().getTime();
    for (const ann of this.announcements) {
      if (ann.status === 'scheduled' && ann.scheduledFor) {
        const dueMs = new Date(ann.scheduledFor).getTime();
        if (!Number.isNaN(dueMs) && dueMs <= nowMs) {
          ann.status = 'published';
          ann.isPublished = true;
          ann.publishedAt = ann.scheduledFor;
          ann.updatedAt = this.now().toISOString();
          const scope = ann.audience === 'admins' ? 'admins' : 'all_students';
          const dedupe = `sched_ann_${ann.id}`;
          if (!this.notifications.some((n) => n.dedupeKey === dedupe)) {
            this.pushNotificationRecord({
              electionId: ann.electionId,
              announcementId: ann.id,
              eventType: 'announcement_published',
              category: this.normalizeAnnouncementCategory(ann.category),
              recipientScope: scope,
              recipientLabel: scope === 'admins' ? 'Election Committee' : 'All Accredited Students',
              title: ann.title,
              body: ann.summary || ann.body.slice(0, 220),
              actionRoute: ann.actionRoute ?? '/announcements',
              dedupeKey: dedupe,
            });
          }
        }
      }
    }
  }

  private pushNotificationRecord(input: {
    electionId?: string | null;
    announcementId?: string | null;
    eventType: string;
    category: AnnouncementCategory;
    recipientScope: 'all_students' | 'admins' | 'user';
    recipientUserId?: string | null;
    recipientLabel: string;
    title: string;
    body: string;
    actionRoute?: string | null;
    dedupeKey?: string | null;
  }): NotificationItem | null {
    if (input.dedupeKey && this.notifications.some((n) => n.dedupeKey === input.dedupeKey)) {
      return null;
    }
    const createdAt = this.now().toISOString();
    const item: NotificationItem = {
      id: `ntf_${crypto.randomUUID().slice(0, 8)}`,
      electionId: input.electionId ?? null,
      announcementId: input.announcementId ?? null,
      channel: 'in_app',
      eventType: input.eventType,
      category: input.category,
      recipientScope: input.recipientScope,
      recipientUserId: input.recipientUserId ?? null,
      recipientLabel: input.recipientLabel,
      title: input.title,
      body: input.body,
      actionRoute: this.sanitizeActionRoute(input.actionRoute),
      dedupeKey: input.dedupeKey ?? null,
      deliveryStatus: 'sent',
      createdAt,
    };
    this.notifications.unshift(item);

    // Non-blocking fan-out to active Web Push subscriptions matching recipient scope
    void this.fanOutPushNotification(item).catch(() => {});
    return item;
  }

  private async fanOutPushNotification(item: NotificationItem): Promise<void> {
    if (!isWebPushConfigured()) {
      this.notificationDeliveries.unshift({
        id: `dlv_${crypto.randomUUID().slice(0, 8)}`,
        notificationId: item.id,
        channel: 'push',
        status: 'not_configured',
        errorDetail: 'VAPID keys not configured; delivered in-app only.',
        createdAt: this.now().toISOString(),
      });
      return;
    }

    const targets = this.pushSubscriptions.filter((sub) => {
      if (!sub.isActive) return false;
      if (item.recipientScope === 'admins') return sub.userKind === 'admin';
      if (item.recipientScope === 'user') return sub.userId === item.recipientUserId;
      return sub.userKind === 'student' || sub.userKind === 'candidate';
    });

    for (const sub of targets) {
      const result = await sendWebPushMessage(sub, {
        title: item.title,
        body: item.body.slice(0, 180),
        category: item.category ?? 'general',
        url: item.actionRoute ? `/#${item.actionRoute}` : '/#/notifications',
        tag: item.eventType,
      });
      const nowIso = this.now().toISOString();
      if (result.status === 'sent') {
        sub.failureCount = 0;
        sub.lastError = null;
        sub.lastSuccessAt = nowIso;
        sub.updatedAt = nowIso;
      } else if (result.status === 'expired') {
        sub.isActive = false;
        sub.lastError = result.errorDetail ?? 'Expired push subscription';
        sub.updatedAt = nowIso;
      } else if (result.status === 'failed') {
        sub.failureCount += 1;
        sub.lastError = result.errorDetail ?? 'Push delivery failed';
        sub.updatedAt = nowIso;
      }
      this.notificationDeliveries.unshift({
        id: `dlv_${crypto.randomUUID().slice(0, 8)}`,
        notificationId: item.id,
        subscriptionId: sub.id,
        userId: sub.userId,
        channel: 'push',
        status: result.status,
        errorDetail: result.errorDetail ?? null,
        createdAt: nowIso,
      });
    }
  }

  private emitOfficialEventNotification(input: {
    electionId: string;
    eventType: string;
    category: AnnouncementCategory;
    audience: AnnouncementAudience;
    title: string;
    body: string;
    actionRoute: string;
    dedupeKey: string;
    authorId?: string | null;
    authorLabel: string;
    createAnnouncement: boolean;
    isPinned?: boolean;
  }): { announcement: Announcement | null; notification: NotificationItem | null } {
    let announcement: Announcement | null = null;
    const nowIso = this.now().toISOString();

    if (input.createAnnouncement) {
      const existingAnn = this.announcements.find((a) => a.dedupeKey === input.dedupeKey);
      if (existingAnn) {
        announcement = existingAnn;
      } else {
        announcement = {
          id: `ann_${crypto.randomUUID().slice(0, 8)}`,
          electionId: input.electionId,
          title: input.title,
          category: input.category,
          summary: input.body.slice(0, 220),
          body: input.body,
          audience: input.audience,
          status: 'published',
          isPublished: true,
          isPinned: Boolean(input.isPinned),
          publishedAt: nowIso,
          updatedAt: nowIso,
          actionRoute: this.sanitizeActionRoute(input.actionRoute),
          dedupeKey: input.dedupeKey,
          sourceEvent: input.eventType,
          authorId: input.authorId ?? null,
          authorLabel: input.authorLabel,
        };
        this.announcements.unshift(announcement);
      }
    }

    const scope: 'all_students' | 'admins' = input.audience === 'admins' ? 'admins' : 'all_students';
    const notification = this.pushNotificationRecord({
      electionId: input.electionId,
      announcementId: announcement?.id ?? null,
      eventType: input.eventType,
      category: input.category,
      recipientScope: scope,
      recipientLabel: scope === 'admins' ? 'Election Committee' : 'All Accredited Students',
      title: input.title,
      body: input.body,
      actionRoute: input.actionRoute,
      dedupeKey: input.dedupeKey,
    });

    return { announcement, notification };
  }

  listAnnouncementsForPublic(category?: string): Announcement[] {
    this.publishDueScheduledAnnouncements();
    const filtered = this.announcements.filter((a) => {
      if (a.status === 'withdrawn' || a.status === 'draft' || a.status === 'scheduled') return false;
      if (!a.isPublished) return false;
      if (a.audience === 'admins') return false;
      if (category && category !== 'all') {
        return this.normalizeAnnouncementCategory(a.category) === this.normalizeAnnouncementCategory(category);
      }
      return true;
    });
    return filtered.sort((a, b) => {
      const pinDiff = Number(Boolean(b.isPinned)) - Number(Boolean(a.isPinned));
      if (pinDiff !== 0) return pinDiff;
      return new Date(b.publishedAt).getTime() - new Date(a.publishedAt).getTime();
    });
  }

  listAnnouncementsForAdmin(actor: AuthSessionUser): Announcement[] {
    this.assertAdminPerm(actor, 'view_dashboard');
    this.publishDueScheduledAnnouncements();
    return [...this.announcements].sort((a, b) => {
      const pinDiff = Number(Boolean(b.isPinned)) - Number(Boolean(a.isPinned));
      if (pinDiff !== 0) return pinDiff;
      return new Date(b.publishedAt || b.scheduledFor || 0).getTime() -
        new Date(a.publishedAt || a.scheduledFor || 0).getTime();
    });
  }

  createAnnouncement(
    actor: AuthSessionUser,
    input: {
      electionId: string;
      title: string;
      category: string;
      summary?: string;
      body: string;
      audience?: AnnouncementAudience;
      isPinned?: boolean;
      publishNow?: boolean;
      scheduledFor?: string | null;
      actionRoute?: string | null;
    }
  ): Announcement {
    this.assertAdminPerm(actor, 'manage_announcements');
    const nowIso = this.now().toISOString();
    const normalizedCategory = this.normalizeAnnouncementCategory(input.category);
    const audience: AnnouncementAudience = input.audience ?? 'all_students';
    const scheduledMs = input.scheduledFor ? new Date(input.scheduledFor).getTime() : NaN;
    const isFutureScheduled =
      input.publishNow === false && !Number.isNaN(scheduledMs) && scheduledMs > this.now().getTime();
    const status: Announcement['status'] = isFutureScheduled
      ? 'scheduled'
      : input.publishNow === false
        ? 'draft'
        : 'published';
    const isPublished = status === 'published';

    const ann: Announcement = {
      id: `ann_${crypto.randomUUID().slice(0, 8)}`,
      electionId: input.electionId,
      title: sanitizePlainText(input.title),
      category: normalizedCategory,
      summary: input.summary ? sanitizePlainText(input.summary) : sanitizePlainText(input.body).slice(0, 220),
      body: sanitizePlainText(input.body),
      audience,
      status,
      isPublished,
      isPinned: Boolean(input.isPinned),
      scheduledFor: input.scheduledFor ?? null,
      publishedAt: isPublished ? nowIso : input.scheduledFor ?? nowIso,
      updatedAt: nowIso,
      actionRoute: this.sanitizeActionRoute(input.actionRoute),
      authorId: actor.id,
      authorLabel: actor.fullName,
    };
    this.announcements.unshift(ann);

    if (isPublished) {
      const scope = audience === 'admins' ? 'admins' : 'all_students';
      this.pushNotificationRecord({
        electionId: ann.electionId,
        announcementId: ann.id,
        eventType: 'announcement_published',
        category: normalizedCategory,
        recipientScope: scope,
        recipientLabel: scope === 'admins' ? 'Election Committee' : 'All Accredited Students',
        title: ann.title,
        body: ann.summary || ann.body.slice(0, 220),
        actionRoute: ann.actionRoute ?? '/announcements',
        dedupeKey: `manual_ann_${ann.id}`,
      });
    }

    this.recordAudit({
      electionId: input.electionId,
      actorId: actor.id,
      actorName: actor.fullName,
      actorRole: actor.role!,
      action:
        status === 'published'
          ? 'announcement.published'
          : status === 'scheduled'
            ? 'announcement.scheduled'
            : 'announcement.draft_created',
      targetType: 'announcement',
      targetId: ann.id,
      details: `Announcement "${ann.title}" (${status}, audience=${audience}, pinned=${ann.isPinned}).`,
    });
    return ann;
  }

  updateAnnouncement(
    actor: AuthSessionUser,
    announcementId: string,
    patch: {
      title?: string;
      category?: string;
      summary?: string | null;
      body?: string;
      audience?: AnnouncementAudience;
      isPinned?: boolean;
      publishNow?: boolean;
      scheduledFor?: string | null;
      actionRoute?: string | null;
    }
  ): Announcement {
    this.assertAdminPerm(actor, 'manage_announcements');
    const ann = this.announcements.find((a) => a.id === announcementId);
    if (!ann) throw new DomainError('Announcement not found.', 404);
    if (ann.status === 'withdrawn') {
      throw new DomainError('Withdrawn announcements cannot be edited.', 409);
    }

    const wasPublished = Boolean(ann.isPublished && ann.status !== 'scheduled' && ann.status !== 'draft');
    const nowIso = this.now().toISOString();
    if (patch.title !== undefined) ann.title = sanitizePlainText(patch.title);
    if (patch.category !== undefined) ann.category = this.normalizeAnnouncementCategory(patch.category);
    if (patch.body !== undefined) {
      ann.body = sanitizePlainText(patch.body);
      if (patch.summary === undefined) ann.summary = ann.body.slice(0, 220);
    }
    if (patch.summary !== undefined) {
      ann.summary = patch.summary ? sanitizePlainText(patch.summary) : ann.body.slice(0, 220);
    }
    if (patch.audience !== undefined) ann.audience = patch.audience;
    if (patch.isPinned !== undefined) ann.isPinned = patch.isPinned;
    if (patch.actionRoute !== undefined) ann.actionRoute = this.sanitizeActionRoute(patch.actionRoute);
    if (patch.scheduledFor !== undefined) ann.scheduledFor = patch.scheduledFor;

    if (patch.publishNow === true) {
      ann.status = 'published';
      ann.isPublished = true;
      ann.publishedAt = nowIso;
    } else if (patch.scheduledFor && !wasPublished) {
      const dueMs = new Date(patch.scheduledFor).getTime();
      if (!Number.isNaN(dueMs) && dueMs > this.now().getTime()) {
        ann.status = 'scheduled';
        ann.isPublished = false;
      }
    }
    ann.updatedAt = nowIso;

    if (!wasPublished && ann.status === 'published' && ann.isPublished) {
      const scope = ann.audience === 'admins' ? 'admins' : 'all_students';
      this.pushNotificationRecord({
        electionId: ann.electionId,
        announcementId: ann.id,
        eventType: 'announcement_published',
        category: this.normalizeAnnouncementCategory(ann.category),
        recipientScope: scope,
        recipientLabel: scope === 'admins' ? 'Election Committee' : 'All Accredited Students',
        title: ann.title,
        body: ann.summary || ann.body.slice(0, 220),
        actionRoute: ann.actionRoute ?? '/announcements',
        dedupeKey: `manual_ann_${ann.id}`,
      });
    }

    this.recordAudit({
      electionId: ann.electionId,
      actorId: actor.id,
      actorName: actor.fullName,
      actorRole: actor.role!,
      action: 'announcement.updated',
      targetType: 'announcement',
      targetId: ann.id,
      details: `Updated announcement "${ann.title}" (status=${ann.status}, pinned=${ann.isPinned}).`,
    });
    return ann;
  }

  withdrawAnnouncement(
    actor: AuthSessionUser,
    announcementId: string,
    reason: string
  ): Announcement {
    this.assertAdminPerm(actor, 'manage_announcements');
    const ann = this.announcements.find((a) => a.id === announcementId);
    if (!ann) throw new DomainError('Announcement not found.', 404);
    const nowIso = this.now().toISOString();
    ann.status = 'withdrawn';
    ann.isPublished = false;
    ann.isPinned = false;
    ann.withdrawnAt = nowIso;
    ann.withdrawnReason = sanitizePlainText(reason);
    ann.updatedAt = nowIso;

    this.recordAudit({
      electionId: ann.electionId,
      actorId: actor.id,
      actorName: actor.fullName,
      actorRole: actor.role!,
      action: 'announcement.withdrawn',
      targetType: 'announcement',
      targetId: ann.id,
      details: `Withdrew announcement "${ann.title}". Reason: ${ann.withdrawnReason}`,
    });
    return ann;
  }

  // ---- LIVE RESULTS (ADMIN-ONLY, AGGREGATE-ONLY, ZERO PII) ----
  /**
   * Real-time aggregate candidate standings & horizontal bar graph data for authorized
   * administrators during AND after voting. Strictly forbidden for students and unauthorized roles.
   * Zero individual voter identities or ballot choices are ever included.
   */
  getAdminLiveResults(
    actor: AuthSessionUser,
    electionId: string
  ): import('../shared/types.ts').LiveElectionResultsReport {
    if (
      actor.kind !== 'admin' ||
      (!hasPermission(actor.role, 'reconcile_results') &&
        !hasPermission(actor.role, 'verify_results') &&
        !hasPermission(actor.role, 'publish_results'))
    ) {
      throw new DomainError(
        'Forbidden: only authorized administrators can view live election results.',
        403
      );
    }

    const election = this.elections.find((e) => e.id === electionId);
    if (!election) throw new DomainError('Election not found.', 404);

    const totalEligible = this.students.filter(
      (s) => s.isEligible && election.participatingDepartmentIds.includes(s.departmentId)
    ).length;
    const totalRegistered = this.studentAccounts.filter((acc) => {
      const stu = this.students.find((s) => s.id === acc.studentId);
      return stu && election.participatingDepartmentIds.includes(stu.departmentId);
    }).length;
    const totalSubmittedBallots = this.participations.filter(
      (p) => p.electionId === electionId
    ).length;
    const totalAnonymousBallots = this.anonymousBallots.filter(
      (b) => b.electionId === electionId
    ).length;

    const ballotDef = this.buildDynamicBallot(electionId);
    const electionSelections = this.ballotSelections.filter((s) => s.electionId === electionId);

    const positions: import('../shared/types.ts').LivePositionResult[] = ballotDef.map((pos) => {
      const posSels = electionSelections.filter((s) => s.positionId === pos.positionId);
      const abstentionCount = posSels.filter((s) => s.choiceType === 'abstain').length;

      if (pos.mode === 'uncontested') {
        const sole = pos.candidates[0];
        const yesCount = posSels.filter((s) => s.choiceType === 'yes').length;
        const noCount = posSels.filter((s) => s.choiceType === 'no').length;
        const decisiveTotal = yesCount + noCount;
        const yesPct = decisiveTotal > 0 ? Number(((yesCount / decisiveTotal) * 100).toFixed(1)) : 0;
        const noPct = decisiveTotal > 0 ? Number(((noCount / decisiveTotal) * 100).toFixed(1)) : 0;

        let outcome: 'leading' | 'elected' | 'not_elected' | 'tied' = 'not_elected';
        let note = '';
        if (decisiveTotal === 0) {
          outcome = 'not_elected';
          note = 'No YES/NO votes submitted yet.';
        } else if (yesCount > noCount) {
          outcome = election.status === 'voting_open' ? 'leading' : 'elected';
          note = `YES (${yesCount}) leads NO (${noCount}).`;
        } else if (yesCount === noCount) {
          outcome = 'tied';
          note = `Tie (${yesCount} YES vs ${noCount} NO) — not elected unless resolved by guidelines.`;
        } else {
          outcome = 'not_elected';
          note = `NO (${noCount}) leads YES (${yesCount}) — candidate would not be elected.`;
        }

        return {
          positionId: pos.positionId,
          positionTitle: pos.title,
          displayOrder: pos.displayOrder,
          ballotMode: 'uncontested',
          totalValidSelections: decisiveTotal,
          abstentionCount,
          totalBallotsForPosition: posSels.length,
          outcomeNote: note,
          candidates: [
            {
              candidateId: sole.id,
              displayName: sole.displayName,
              departmentCode: sole.departmentCode,
              photoUrl: sole.photoUrl,
              voteCount: yesCount,
              percentage: yesPct,
              yesCount,
              yesPercentage: yesPct,
              noCount,
              noPercentage: noPct,
              outcome,
            },
          ],
        };
      }

      const counts = pos.candidates.map((c) => ({
        candidate: c,
        votes: posSels.filter((s) => s.choiceType === 'candidate' && s.candidateId === c.id).length,
      }));
      const validTotal = counts.reduce((sum, item) => sum + item.votes, 0);
      const maxVotes = Math.max(0, ...counts.map((c) => c.votes));
      const leaders = counts.filter((c) => c.votes === maxVotes && maxVotes > 0);
      const isTie = leaders.length > 1;

      const candidates = counts
        .sort((a, b) => b.votes - a.votes)
        .map(({ candidate, votes }) => {
          const pct = validTotal > 0 ? Number(((votes / validTotal) * 100).toFixed(1)) : 0;
          const outcome: 'leading' | 'elected' | 'not_elected' | 'tied' =
            maxVotes === 0
              ? 'not_elected'
              : votes === maxVotes
                ? isTie
                  ? 'tied'
                  : election.status === 'voting_open'
                    ? 'leading'
                    : 'elected'
                : 'not_elected';
          return {
            candidateId: candidate.id,
            displayName: candidate.displayName,
            departmentCode: candidate.departmentCode,
            photoUrl: candidate.photoUrl,
            voteCount: votes,
            percentage: pct,
            yesCount: 0,
            yesPercentage: 0,
            noCount: 0,
            noPercentage: 0,
            outcome,
          };
        });

      return {
        positionId: pos.positionId,
        positionTitle: pos.title,
        displayOrder: pos.displayOrder,
        ballotMode: 'contested',
        totalValidSelections: validTotal,
        abstentionCount,
        totalBallotsForPosition: posSels.length,
        outcomeNote:
          validTotal === 0
            ? 'No valid votes cast yet for this position.'
            : isTie
              ? `Current tie at ${maxVotes} vote(s).`
              : `${validTotal} valid vote(s) counted.`,
        candidates,
      };
    });

    return {
      electionId: election.id,
      electionTitle: election.title,
      academicSession: election.academicSession,
      electionStatus: election.status,
      updatedAtIso: this.now().toISOString(),
      totalRegistered,
      totalEligible,
      totalSubmittedBallots,
      totalAnonymousBallots,
      reconciliationMatched: totalSubmittedBallots === totalAnonymousBallots,
      turnoutPct:
        totalEligible > 0
          ? Number(((totalSubmittedBallots / totalEligible) * 100).toFixed(1))
          : 0,
      positions,
    };
  }

  /**
   * Async variant that pulls authoritative aggregate tallies directly from PostgreSQL RPC
   * (`dv_get_election_tally`) when normalized voting persistence is active.
   */
  async getAdminLiveResultsAsync(
    actor: AuthSessionUser,
    electionId: string
  ): Promise<import('../shared/types.ts').LiveElectionResultsReport> {
    const base = this.getAdminLiveResults(actor, electionId);
    if (!this.normalizedVotingStore) return base;

    try {
      const tallyRows = await this.normalizedVotingStore.getElectionTally(electionId);
      if (!tallyRows.length) return base;

      const updatedPositions = base.positions.map((pos) => {
        const posRows = tallyRows.filter((r) => r.positionId === pos.positionId);
        const abstentionCount = posRows
          .filter((r) => r.choiceType === 'abstain')
          .reduce((s, r) => s + r.selectionCount, 0);

        if (pos.ballotMode === 'uncontested' && pos.candidates[0]) {
          const yesCount = posRows
            .filter((r) => r.choiceType === 'yes')
            .reduce((s, r) => s + r.selectionCount, 0);
          const noCount = posRows
            .filter((r) => r.choiceType === 'no')
            .reduce((s, r) => s + r.selectionCount, 0);
          const decisive = yesCount + noCount;
          const yesPct = decisive > 0 ? Number(((yesCount / decisive) * 100).toFixed(1)) : 0;
          const noPct = decisive > 0 ? Number(((noCount / decisive) * 100).toFixed(1)) : 0;
          const outcome: 'leading' | 'elected' | 'not_elected' | 'tied' =
            decisive === 0
              ? 'not_elected'
              : yesCount > noCount
                ? base.electionStatus === 'voting_open'
                  ? 'leading'
                  : 'elected'
                : yesCount === noCount
                  ? 'tied'
                  : 'not_elected';
          return {
            ...pos,
            totalValidSelections: decisive,
            abstentionCount,
            totalBallotsForPosition: decisive + abstentionCount,
            candidates: [
              {
                ...pos.candidates[0],
                voteCount: yesCount,
                percentage: yesPct,
                yesCount,
                yesPercentage: yesPct,
                noCount,
                noPercentage: noPct,
                outcome,
              },
            ],
          };
        }

        const candCounts = pos.candidates.map((c) => {
          const votes = posRows
            .filter((r) => r.choiceType === 'candidate' && r.candidateId === c.candidateId)
            .reduce((s, r) => s + r.selectionCount, 0);
          return { c, votes };
        });
        const validTotal = candCounts.reduce((s, x) => s + x.votes, 0);
        const maxVotes = Math.max(0, ...candCounts.map((x) => x.votes));
        const isTie = candCounts.filter((x) => x.votes === maxVotes && maxVotes > 0).length > 1;
        return {
          ...pos,
          totalValidSelections: validTotal,
          abstentionCount,
          totalBallotsForPosition: validTotal + abstentionCount,
          candidates: candCounts
            .sort((a, b) => b.votes - a.votes)
            .map(({ c, votes }) => {
              const outcome: 'leading' | 'elected' | 'not_elected' | 'tied' =
                maxVotes === 0
                  ? 'not_elected'
                  : votes === maxVotes
                    ? isTie
                      ? 'tied'
                      : base.electionStatus === 'voting_open'
                        ? 'leading'
                        : 'elected'
                    : 'not_elected';
              return {
                ...c,
                voteCount: votes,
                percentage: validTotal > 0 ? Number(((votes / validTotal) * 100).toFixed(1)) : 0,
                outcome,
              };
            }),
        };
      });

      return {
        ...base,
        positions: updatedPositions,
      };
    } catch {
      return base;
    }
  }

  /**
   * STRICT ADMIN-ONLY SECURITY BOUNDARY:
   * Live voting results, vote counts, percentages, and rankings are strictly forbidden
   * for students, candidates, and unauthenticated callers.
   */
  getStudentLiveResults(
    _actor: AuthSessionUser,
    _electionId: string
  ): import('../shared/types.ts').LiveElectionResultsReport {
    throw new DomainError(
      'Forbidden: live voting results and statistics are restricted strictly to authorized administrators.',
      403
    );
  }

  async getStudentLiveResultsAsync(
    _actor: AuthSessionUser,
    _electionId: string
  ): Promise<import('../shared/types.ts').LiveElectionResultsReport> {
    throw new DomainError(
      'Forbidden: live voting results and statistics are restricted strictly to authorized administrators.',
      403
    );
  }

  // ---- RESULTS RECONCILIATION, VERIFICATION & PUBLICATION ----
  /**
   * STRICT RULE: No administrator may view candidate standings before voting closes!
   */
  getOrComputeAdminResults(actor: AuthSessionUser, electionId: string): ResultPublicationReport {
    if (
      !hasPermission(actor.role, 'reconcile_results') &&
      !hasPermission(actor.role, 'verify_results') &&
      !hasPermission(actor.role, 'publish_results')
    ) {
      throw new DomainError('Forbidden: insufficient role permissions to access results reconciliation.', 403);
    }

    const election = this.elections.find((e) => e.id === electionId);
    if (!election) throw new DomainError('Election not found.', 404);

    const allowedStates: ElectionStatus[] = [
      'voting_closed',
      'results_under_review',
      'results_verified',
      'published',
    ];
    if (!allowedStates.includes(election.status)) {
      throw new DomainError(
        'Results are strictly sealed while voting is open or pending. Close the election first to reconcile ballots.',
        403
      );
    }

    const existing = this.publications.get(electionId);
    if (existing && election.status === 'published') {
      return existing;
    }

    const totalEligible = this.students.filter(
      (s) => s.isEligible && election.participatingDepartmentIds.includes(s.departmentId)
    ).length;
    const totalAccredited = this.accreditations.filter(
      (a) => a.electionId === electionId && a.status === 'accredited'
    ).length;
    const totalParticipations = this.participations.filter((p) => p.electionId === electionId).length;
    const totalAnonymousBallots = this.anonymousBallots.filter((b) => b.electionId === electionId).length;
    const matched = totalParticipations === totalAnonymousBallots;

    const ballotDef = this.buildDynamicBallot(electionId);
    const electionSelections = this.ballotSelections.filter((s) => s.electionId === electionId);

    const positionSummaries: PositionResultSummary[] = ballotDef.map((pos) => {
      const posSels = electionSelections.filter((s) => s.positionId === pos.positionId);
      const abstentionCount = posSels.filter((s) => s.choiceType === 'abstain').length;

      if (pos.mode === 'uncontested') {
        const sole = pos.candidates[0];
        const yesCount = posSels.filter((s) => s.choiceType === 'yes').length;
        const noCount = posSels.filter((s) => s.choiceType === 'no').length;
        const decisiveTotal = yesCount + noCount;
        const pct = decisiveTotal > 0 ? Number(((yesCount / decisiveTotal) * 100).toFixed(2)) : 0;

        let outcome: 'elected' | 'not_elected' | 'tied' = 'not_elected';
        let note = '';
        if (yesCount > noCount) {
          outcome = 'elected';
          note = `Uncontested YES/NO — elected because YES (${yesCount}) exceeded NO (${noCount}).`;
        } else if (yesCount === noCount) {
          outcome = 'tied';
          note = `Uncontested YES/NO tie (${yesCount} YES vs ${noCount} NO) — NOT elected under default rule; refer to faculty election guidelines.`;
        } else {
          outcome = 'not_elected';
          note = `Uncontested YES/NO — NOT elected because NO (${noCount}) exceeded YES (${yesCount}).`;
        }

        return {
          positionId: pos.positionId,
          positionTitle: pos.title,
          displayOrder: pos.displayOrder,
          ballotMode: 'uncontested',
          totalBallotsForPosition: posSels.length,
          abstentionCount,
          outcomeNote: note,
          entries: [
            {
              candidateId: sole.id,
              displayName: sole.displayName,
              departmentCode: sole.departmentCode,
              photoUrl: sole.photoUrl,
              voteCount: yesCount,
              yesCount,
              noCount,
              percentage: pct,
              outcome,
            },
          ],
        };
      }

      // Contested (2+ candidates)
      const counts = pos.candidates.map((c) => ({
        candidate: c,
        votes: posSels.filter((s) => s.choiceType === 'candidate' && s.candidateId === c.id).length,
      }));
      const validTotal = counts.reduce((sum, item) => sum + item.votes, 0);
      const maxVotes = Math.max(0, ...counts.map((c) => c.votes));
      const leaders = counts.filter((c) => c.votes === maxVotes && maxVotes > 0);
      const isTie = leaders.length > 1;

      const entries = counts
        .sort((a, b) => b.votes - a.votes)
        .map(({ candidate, votes }) => ({
          candidateId: candidate.id,
          displayName: candidate.displayName,
          departmentCode: candidate.departmentCode,
          photoUrl: candidate.photoUrl,
          voteCount: votes,
          yesCount: 0,
          noCount: 0,
          percentage: validTotal > 0 ? Number(((votes / validTotal) * 100).toFixed(2)) : 0,
          outcome: (
            maxVotes === 0
              ? 'not_elected'
              : votes === maxVotes
                ? isTie
                  ? 'tied'
                  : 'elected'
                : 'not_elected'
          ) as 'elected' | 'not_elected' | 'tied',
        }));

      const note =
        maxVotes === 0
          ? 'No valid votes cast for this position.'
          : isTie
            ? `Tie detected at ${maxVotes} vote(s) — unresolved pending committee rules.`
            : 'Contested election — highest valid vote count elected.';

      return {
        positionId: pos.positionId,
        positionTitle: pos.title,
        displayOrder: pos.displayOrder,
        ballotMode: 'contested',
        totalBallotsForPosition: posSels.length,
        abstentionCount,
        outcomeNote: note,
        entries,
      };
    });

    const hashPayload = JSON.stringify({
      electionId,
      totalParticipations,
      totalAnonymousBallots,
      positions: positionSummaries.map((p) => ({
        id: p.positionId,
        abs: p.abstentionCount,
        e: p.entries.map((x) => [x.candidateId, x.voteCount, x.yesCount, x.noCount]),
      })),
    });

    const report: ResultPublicationReport = {
      electionId,
      electionTitle: election.title,
      academicSession: election.academicSession,
      totalEligible,
      totalAccredited,
      totalParticipations,
      totalAnonymousBallots,
      turnoutPercentage:
        totalAccredited > 0 ? Number(((totalParticipations / totalAccredited) * 100).toFixed(2)) : 0,
      reconciliationMatched: matched,
      reconciliationHash: computeSha256Hex(hashPayload),
      reconciliationNotes: matched
        ? `Reconciled: ${totalParticipations} voter participation record(s) equal ${totalAnonymousBallots} detached anonymous ballot(s).`
        : `Discrepancy detected: ${totalParticipations} participations vs ${totalAnonymousBallots} anonymous ballots.`,
      verifiedByName: existing?.verifiedByName ?? null,
      verifiedAt: existing?.verifiedAt ?? null,
      approvedByName: existing?.approvedByName ?? null,
      published: false,
      publishedAt: null,
      positions: positionSummaries,
    };

    this.publications.set(electionId, report);
    return report;
  }

  verifyElectionResults(actor: AuthSessionUser, electionId: string): ResultPublicationReport {
    this.assertAdminPerm(actor, 'verify_results');
    const election = this.elections.find((e) => e.id === electionId);
    if (!election) throw new DomainError('Election not found.', 404);
    const report = this.getOrComputeAdminResults(actor, electionId);
    if (!report.reconciliationMatched) {
      throw new DomainError('Cannot verify results while voter-to-ballot reconciliation shows a discrepancy.', 409);
    }
    report.verifiedByName = actor.fullName;
    report.verifiedAt = this.now().toISOString();
    election.status = 'results_verified';
    this.publications.set(electionId, report);
    this.recordAudit({
      electionId,
      actorId: actor.id,
      actorName: actor.fullName,
      actorRole: actor.role!,
      action: 'results.verified',
      targetType: 'result_publication',
      targetId: electionId,
      details: `Verified reconciled tally (${report.totalAnonymousBallots} ballots, hash ${report.reconciliationHash.slice(0, 12)}…).`,
    });
    this.emitOfficialEventNotification({
      electionId,
      eventType: 'results_verified_admin',
      category: 'results',
      audience: 'admins',
      title: `Results Verified — ${election.title}`,
      body: `${actor.fullName} verified reconciled tallies (${report.totalAnonymousBallots} ballots). Authorized publication is now available.`,
      actionRoute: '/admin',
      dedupeKey: `results_verified_admin_${electionId}_${report.verifiedAt}`,
      authorId: actor.id,
      authorLabel: actor.fullName,
      createAnnouncement: false,
    });
    return report;
  }

  async publishElectionResults(actor: AuthSessionUser, electionId: string): Promise<ResultPublicationReport> {
    this.assertAdminPerm(actor, 'publish_results');
    const election = this.elections.find((e) => e.id === electionId);
    if (!election) throw new DomainError('Election not found.', 404);
    const report = this.publications.get(electionId);
    if (!report || !report.verifiedAt) {
      throw new DomainError('Results must be reconciled and verified before authorized publication.', 400);
    }
    report.approvedByName = actor.fullName;
    report.published = true;
    report.publishedAt = this.now().toISOString();
    election.status = 'published';
    this.publications.set(electionId, report);

    this.recordAudit({
      electionId,
      actorId: actor.id,
      actorName: actor.fullName,
      actorRole: actor.role!,
      action: 'results.published',
      targetType: 'result_publication',
      targetId: electionId,
      details: `Authorized official public publication of results for ${election.title}.`,
    });

    this.emitOfficialEventNotification({
      electionId,
      eventType: 'results_published',
      category: 'results',
      audience: 'all_students',
      title: 'OFFICIAL ELECTION RESULTS PUBLISHED',
      body: `The official, verified election results for ${election.title} have been approved and published by the Election Committee. View the official summary on the DEPT-VOTE Results page.`,
      actionRoute: '/results',
      dedupeKey: `results_published_${electionId}_${report.publishedAt}`,
      authorId: actor.id,
      authorLabel: actor.fullName,
      createAnnouncement: true,
      isPinned: true,
    });

    return report;
  }

  /**
   * Builds the authoritative, PII-free Election Report (used by Admin UI, CSV, and printable PDF).
   * Strictly distinguishes highest recorded votes from officially declared winners.
   */
  async getElectionReportAsync(
    actor: AuthSessionUser,
    electionId: string
  ): Promise<ElectionReportPayload> {
    const live = await this.getAdminLiveResultsAsync(actor, electionId);
    const election = this.elections.find((e) => e.id === electionId);
    if (!election) throw new DomainError('Election not found.', 404);

    const existingPub = this.publications.get(electionId) ?? null;
    const isPublished = Boolean(existingPub?.published && election.status === 'published');
    const review = this.resultReviews.get(electionId) ?? null;
    const statusLabels: Record<ElectionStatus, string> = {
      draft: 'Draft',
      scheduled: 'Scheduled',
      candidate_registration_open: 'Candidate Registration Open',
      accreditation_open: 'Accreditation Open',
      accreditation_closed: 'Accreditation Closed',
      ready_for_voting: 'Ready for Voting',
      voting_open: 'Voting Open',
      voting_closed: 'Closed',
      results_under_review: 'Results Under Review',
      results_verified: 'Results Verified',
      published: 'Officially Published',
    };

    const positions: ElectionReportPosition[] = live.positions.map((pos) => {
      if (pos.ballotMode === 'uncontested') {
        const sole = pos.candidates[0];
        const decisive = sole ? sole.yesCount + sole.noCount : 0;
        const isTieOrInconclusive = !sole || decisive === 0 || sole.yesCount === sole.noCount;
        const flagNote = !sole
          ? 'No candidate on ballot.'
          : decisive === 0
            ? 'Inconclusive: no decisive YES/NO votes recorded.'
            : sole.yesCount === sole.noCount
              ? `Tie flagged: ${sole.yesCount} YES vs ${sole.noCount} NO — pending election rules.`
              : sole.noCount > sole.yesCount
                ? `Majority NO (${sole.noCount} NO vs ${sole.yesCount} YES) — requires committee review.`
                : null;
        const entries: ElectionReportEntry[] = sole
          ? [
              {
                candidateId: sole.candidateId,
                displayName: sole.displayName,
                departmentCode: sole.departmentCode,
                photoUrl: sole.photoUrl,
                rank: 1,
                voteCount: sole.yesCount,
                percentage: sole.yesPercentage,
                yesCount: sole.yesCount,
                yesPercentage: sole.yesPercentage,
                noCount: sole.noCount,
                noPercentage: sole.noPercentage,
                marginFromNext: sole.yesCount - sole.noCount,
                isHighestVote: sole.yesCount > sole.noCount,
                isTied: decisive > 0 && sole.yesCount === sole.noCount,
                highestVoteLabel:
                  decisive === 0
                    ? 'No decisive votes'
                    : sole.yesCount > sole.noCount
                      ? isPublished
                        ? 'Officially Declared (YES Majority)'
                        : 'Highest Recorded (YES > NO — Pending Declaration)'
                      : sole.yesCount === sole.noCount
                        ? 'Tie (YES = NO)'
                        : 'Majority NO Recorded',
                declarationStatus: isPublished
                  ? sole.yesCount > sole.noCount
                    ? 'officially_declared'
                    : 'not_leading'
                  : isTieOrInconclusive
                    ? 'tie_inconclusive'
                    : sole.yesCount > sole.noCount
                      ? 'pending_review'
                      : 'not_leading',
              },
            ]
          : [];
        return {
          positionId: pos.positionId,
          positionTitle: pos.positionTitle,
          displayOrder: pos.displayOrder,
          ballotMode: 'uncontested',
          totalValidVotes: decisive,
          abstentionCount: pos.abstentionCount,
          totalBallotsForPosition: pos.totalBallotsForPosition,
          isTieOrInconclusive,
          flagNote,
          highestVoteSummary: sole
            ? `${sole.displayName} — ${sole.yesCount} YES / ${sole.noCount} NO${sole.yesCount > sole.noCount ? ' (YES Majority)' : sole.yesCount === sole.noCount ? ' (TIE)' : ' (NO Majority)'}`
            : 'No candidate recorded',
          entries,
        };
      }

      const sorted = [...pos.candidates].sort((a, b) => b.voteCount - a.voteCount);
      const maxVotes = sorted[0]?.voteCount ?? 0;
      const topTied = maxVotes > 0 && sorted.filter((c) => c.voteCount === maxVotes).length > 1;
      const isTieOrInconclusive = maxVotes === 0 || topTied;
      const flagNote =
        maxVotes === 0
          ? 'Inconclusive: no valid votes recorded for this position.'
          : topTied
            ? `Tie flagged at ${maxVotes} vote(s) — apply approved tie-breaking rules before declaration.`
            : null;

      let prevVotes: number | null = null;
      let currentRank = 0;
      const entries: ElectionReportEntry[] = sorted.map((c, idx) => {
        if (prevVotes === null || c.voteCount < prevVotes) {
          currentRank = idx + 1;
          prevVotes = c.voteCount;
        }
        const nextCandidate = sorted[idx + 1];
        const marginFromNext = nextCandidate ? c.voteCount - nextCandidate.voteCount : null;
        const isHighestVote = maxVotes > 0 && c.voteCount === maxVotes;
        const isTied =
          c.voteCount > 0 && sorted.filter((other) => other.voteCount === c.voteCount).length > 1;
        return {
          candidateId: c.candidateId,
          displayName: c.displayName,
          departmentCode: c.departmentCode,
          photoUrl: c.photoUrl,
          rank: currentRank,
          voteCount: c.voteCount,
          percentage: c.percentage,
          yesCount: 0,
          yesPercentage: 0,
          noCount: 0,
          noPercentage: 0,
          marginFromNext,
          isHighestVote,
          isTied,
          highestVoteLabel: !isHighestVote
            ? `Rank #${currentRank}`
            : topTied
              ? 'Tied for Highest Recorded Votes'
              : isPublished
                ? 'Officially Declared Winner'
                : 'Highest Recorded Votes (Pending Declaration)',
          declarationStatus: isPublished
            ? isHighestVote && !topTied
              ? 'officially_declared'
              : isHighestVote && topTied
                ? 'tie_inconclusive'
                : 'not_leading'
            : isHighestVote && topTied
              ? 'tie_inconclusive'
              : isHighestVote
                ? 'pending_review'
                : 'not_leading',
        };
      });

      const lead = entries[0];
      const highestVoteSummary =
        !lead || maxVotes === 0
          ? 'No valid votes recorded'
          : topTied
            ? `Tie at ${maxVotes} vote(s): ${entries
                .filter((e) => e.isHighestVote)
                .map((e) => e.displayName)
                .join(' & ')}`
            : `${lead.displayName} (${lead.voteCount} vote${lead.voteCount === 1 ? '' : 's'}, ${lead.percentage.toFixed(1)}%)`;

      return {
        positionId: pos.positionId,
        positionTitle: pos.positionTitle,
        displayOrder: pos.displayOrder,
        ballotMode: 'contested',
        totalValidVotes: pos.totalValidSelections,
        abstentionCount: pos.abstentionCount,
        totalBallotsForPosition: pos.totalBallotsForPosition,
        isTieOrInconclusive,
        flagNote,
        highestVoteSummary,
        entries,
      };
    });

    const hashPayload = JSON.stringify({
      electionId,
      totalSubmittedBallots: live.totalSubmittedBallots ?? 0,
      totalAnonymousBallots: live.totalAnonymousBallots ?? 0,
      positions: positions.map((p) => ({
        id: p.positionId,
        abs: p.abstentionCount,
        e: p.entries.map((x) => [x.candidateId, x.voteCount, x.yesCount, x.noCount]),
      })),
    });

    return {
      electionId: election.id,
      electionName: election.title,
      academicSession: election.academicSession,
      electionStatus: election.status,
      electionStatusLabel: statusLabels[election.status] ?? election.status,
      generatedAtIso: this.now().toISOString(),
      dataSource: this.normalizedVotingStore ? 'database_rpc' : 'server_store',
      totalRegisteredStudents: live.totalRegistered ?? 0,
      totalEligibleVoters: live.totalEligible ?? 0,
      totalSubmittedBallots: live.totalSubmittedBallots ?? 0,
      totalAnonymousBallots: live.totalAnonymousBallots ?? 0,
      reconciliationMatched: Boolean(live.reconciliationMatched),
      turnoutPercentage: live.turnoutPct ?? 0,
      reconciliationHash: computeSha256Hex(hashPayload),
      verifiedByName: existingPub?.verifiedByName ?? null,
      verifiedAt: existingPub?.verifiedAt ?? null,
      approvedByName: existingPub?.approvedByName ?? null,
      published: isPublished,
      publishedAt: existingPub?.publishedAt ?? null,
      review,
      positions,
    };
  }

  saveResultReview(
    actor: AuthSessionUser,
    electionId: string,
    input: { reviewStatus: ResultReviewStatus; remarks: string }
  ): ResultReviewRecord {
    if (
      actor.kind !== 'admin' ||
      (!hasPermission(actor.role, 'reconcile_results') &&
        !hasPermission(actor.role, 'verify_results') &&
        !hasPermission(actor.role, 'publish_results'))
    ) {
      throw new DomainError(
        `Forbidden: role "${actor.role ?? 'none'}" lacks permission to record result reviews.`,
        403
      );
    }
    const election = this.elections.find((e) => e.id === electionId);
    if (!election) throw new DomainError('Election not found.', 404);
    const record: ResultReviewRecord = {
      electionId,
      reviewStatus: input.reviewStatus,
      remarks: sanitizePlainText(input.remarks),
      reviewerId: actor.id,
      reviewerName: actor.fullName,
      reviewerRole: actor.role!,
      updatedAt: this.now().toISOString(),
    };
    this.resultReviews.set(electionId, record);
    this.recordAudit({
      electionId,
      actorId: actor.id,
      actorName: actor.fullName,
      actorRole: actor.role!,
      action: 'results.review_recorded',
      targetType: 'result_review',
      targetId: electionId,
      details: `Recorded result review status "${record.reviewStatus}". No vote totals were altered.`,
    });
    return record;
  }

  recordPdfReportAudit(actor: AuthSessionUser, electionId: string): { loggedAt: string } {
    this.assertAdminPerm(actor, 'export_reports');
    const election = this.elections.find((e) => e.id === electionId);
    if (!election) throw new DomainError('Election not found.', 404);
    const loggedAt = this.now().toISOString();
    this.recordAudit({
      electionId,
      actorId: actor.id,
      actorName: actor.fullName,
      actorRole: actor.role!,
      action: 'report.pdf_generated',
      targetType: 'election_report',
      targetId: electionId,
      details: `Generated printable PDF election report for ${election.title}. Zero voter PII included.`,
    });
    return { loggedAt };
  }

  async exportResultsCsvAsync(actor: AuthSessionUser, electionId: string): Promise<string> {
    this.assertAdminPerm(actor, 'export_reports');
    const report = await this.getElectionReportAsync(actor, electionId);
    const header = [
      'Election Name',
      'Electoral Position',
      'Ballot Mode',
      'Candidate Name',
      'Department',
      'Total Votes',
      'YES Votes (Uncontested)',
      'NO Votes (Uncontested)',
      'Vote Percentage (%)',
      'Candidate Ranking',
      'Vote Margin / Diff',
      'Abstentions',
      'Total Valid Ballots',
      'Total Registered Students',
      'Total Eligible Voters',
      'Total Submitted Ballots',
      'Voter Turnout Percentage (%)',
      'Election Status',
      'Highest Vote / Declaration Status',
      'Tie / Review Flag',
      'Report Generation Date',
    ];
    const lines: string[] = [header.map(escapeCsvCell).join(',')];
    for (const pos of report.positions) {
      for (const e of pos.entries) {
        lines.push(
          [
            report.electionName,
            pos.positionTitle,
            pos.ballotMode,
            e.displayName,
            e.departmentCode,
            pos.ballotMode === 'uncontested' ? e.yesCount : e.voteCount,
            pos.ballotMode === 'uncontested' ? e.yesCount : '',
            pos.ballotMode === 'uncontested' ? e.noCount : '',
            e.percentage.toFixed(2),
            e.rank,
            e.marginFromNext === null ? '' : e.marginFromNext,
            pos.abstentionCount,
            pos.totalValidVotes,
            report.totalRegisteredStudents,
            report.totalEligibleVoters,
            report.totalSubmittedBallots,
            report.turnoutPercentage.toFixed(2),
            report.electionStatusLabel,
            e.highestVoteLabel,
            pos.flagNote ?? '',
            report.generatedAtIso,
          ]
            .map(escapeCsvCell)
            .join(',')
        );
      }
    }

    this.recordAudit({
      electionId,
      actorId: actor.id,
      actorName: actor.fullName,
      actorRole: actor.role!,
      action: 'report.csv_exported',
      targetType: 'election_report',
      targetId: electionId,
      details: `Exported CSV election report for ${report.electionName} (${report.totalSubmittedBallots} ballots). Zero voter PII included.`,
    });
    return '\uFEFF' + lines.join('\r\n');
  }

  exportResultsCsv(actor: AuthSessionUser, electionId: string): string {
    this.assertAdminPerm(actor, 'export_reports');
    const report = this.getOrComputeAdminResults(actor, electionId);
    const election = this.elections.find((e) => e.id === electionId)!;
    const totalRegistered = this.studentAccounts.filter((acc) => {
      const stu = this.students.find((s) => s.id === acc.studentId);
      return stu && election.participatingDepartmentIds.includes(stu.departmentId);
    }).length;
    const generatedAtIso = this.now().toISOString();
    const lines: string[] = [
      [
        'Election Name',
        'Electoral Position',
        'Ballot Mode',
        'Candidate Name',
        'Department',
        'Total Votes',
        'YES Votes (Uncontested)',
        'NO Votes (Uncontested)',
        'Vote Percentage (%)',
        'Candidate Ranking',
        'Abstentions',
        'Total Valid Ballots',
        'Total Registered Students',
        'Total Eligible Voters',
        'Voter Turnout Percentage (%)',
        'Election Status',
        'Outcome',
        'Report Generation Date',
      ]
        .map(escapeCsvCell)
        .join(','),
    ];
    for (const pos of report.positions) {
      const validBallots = pos.entries.reduce(
        (sum, x) => sum + (pos.ballotMode === 'uncontested' ? x.yesCount + x.noCount : x.voteCount),
        0
      );
      for (let i = 0; i < pos.entries.length; i += 1) {
        const e = pos.entries[i];
        lines.push(
          [
            report.electionTitle,
            pos.positionTitle,
            pos.ballotMode,
            e.displayName,
            e.departmentCode,
            pos.ballotMode === 'uncontested' ? e.yesCount : e.voteCount,
            pos.ballotMode === 'uncontested' ? e.yesCount : '',
            pos.ballotMode === 'uncontested' ? e.noCount : '',
            e.percentage.toFixed(2),
            i + 1,
            pos.abstentionCount,
            validBallots,
            totalRegistered,
            report.totalEligible,
            report.turnoutPercentage.toFixed(2),
            election.status,
            e.outcome.toUpperCase(),
            generatedAtIso,
          ]
            .map(escapeCsvCell)
            .join(',')
        );
      }
    }
    this.recordAudit({
      electionId,
      actorId: actor.id,
      actorName: actor.fullName,
      actorRole: actor.role!,
      action: 'report.csv_exported',
      targetType: 'election_report',
      targetId: electionId,
      details: `Exported CSV election report for ${report.electionTitle}.`,
    });
    return '\uFEFF' + lines.join('\r\n');
  }

  getAdminAuditLogs(actor: AuthSessionUser): AuditLogEntry[] {
    this.assertAdminPerm(actor, 'view_audit_logs');
    return this.auditLogs;
  }

  getAdminRoles(actor: AuthSessionUser): AdminUserAccount[] {
    this.assertAdminPerm(actor, 'view_dashboard');
    return this.adminUsers.map((u) => this.toAdminRoleSummary(u));
  }

  private getScopedNotificationsForUser(actor: AuthSessionUser): NotificationItem[] {
    this.publishDueScheduledAnnouncements();
    return this.notifications.filter((n) => {
      if (n.channel !== 'in_app') return actor.kind === 'admin';
      if (actor.kind === 'admin') {
        return true;
      }
      // Strict privacy: never expose admin-only notices or unpublished results to students
      if (n.recipientScope === 'admins') return false;
      if (n.recipientScope === 'all_students') return true;
      if (n.recipientScope === 'user' && n.recipientUserId) return n.recipientUserId === actor.id;
      return (
        n.recipientLabel === actor.matricNumber ||
        n.recipientLabel === actor.email ||
        n.recipientLabel === 'All Accredited Students'
      );
    });
  }

  getUserNotifications(actor: AuthSessionUser): {
    notifications: UserNotificationView[];
    unreadCount: number;
  } {
    const scoped = this.getScopedNotificationsForUser(actor).sort(
      (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
    );
    const items: UserNotificationView[] = scoped.slice(0, 100).map((n) => {
      const readAt = this.notificationReads.get(`${actor.id}::${n.id}`) ?? null;
      return {
        ...n,
        read: Boolean(readAt),
        readAt,
      };
    });
    const unreadCount = items.filter((n) => n.channel === 'in_app' && !n.read).length;
    return { notifications: items, unreadCount };
  }

  markNotificationRead(actor: AuthSessionUser, notificationId: string): { unreadCount: number } {
    const scoped = this.getScopedNotificationsForUser(actor);
    const target = scoped.find((n) => n.id === notificationId);
    if (!target) throw new DomainError('Notification not found.', 404);
    const key = `${actor.id}::${notificationId}`;
    if (!this.notificationReads.has(key)) {
      this.notificationReads.set(key, this.now().toISOString());
    }
    return { unreadCount: this.getUserNotifications(actor).unreadCount };
  }

  markAllNotificationsRead(actor: AuthSessionUser): { unreadCount: number; markedCount: number } {
    const scoped = this.getScopedNotificationsForUser(actor);
    const nowIso = this.now().toISOString();
    let markedCount = 0;
    for (const n of scoped) {
      if (n.channel !== 'in_app') continue;
      const key = `${actor.id}::${n.id}`;
      if (!this.notificationReads.has(key)) {
        this.notificationReads.set(key, nowIso);
        markedCount += 1;
      }
    }
    return { unreadCount: 0, markedCount };
  }

  getNotifications(actor: AuthSessionUser): NotificationItem[] {
    return this.getUserNotifications(actor).notifications;
  }

  getPushStatus(actor: AuthSessionUser): PushStatusView {
    const active = this.pushSubscriptions.filter((s) => s.userId === actor.id && s.isActive);
    return {
      configured: isWebPushConfigured(),
      subscribed: active.length > 0,
      activeDevices: active.length,
      vapidPublicKey: getPublicVapidKey(),
    };
  }

  savePushSubscription(actor: AuthSessionUser, input: PushSubscriptionInput): PushStatusView {
    const nowIso = this.now().toISOString();
    const existing = this.pushSubscriptions.find((s) => s.endpoint === input.endpoint);
    if (existing) {
      existing.userId = actor.id;
      existing.userKind = actor.kind;
      existing.p256dhKey = input.keys.p256dh;
      existing.authKey = input.keys.auth;
      existing.userAgent = input.userAgent ? input.userAgent.slice(0, 300) : existing.userAgent;
      existing.isActive = true;
      existing.failureCount = 0;
      existing.lastError = null;
      existing.updatedAt = nowIso;
    } else {
      this.pushSubscriptions.push({
        id: `psb_${crypto.randomUUID().slice(0, 8)}`,
        userId: actor.id,
        userKind: actor.kind,
        endpoint: input.endpoint,
        p256dhKey: input.keys.p256dh,
        authKey: input.keys.auth,
        userAgent: input.userAgent ? input.userAgent.slice(0, 300) : null,
        isActive: true,
        failureCount: 0,
        lastError: null,
        createdAt: nowIso,
        updatedAt: nowIso,
        lastSuccessAt: null,
      });
    }
    return this.getPushStatus(actor);
  }

  removePushSubscription(actor: AuthSessionUser, endpoint: string): PushStatusView {
    const existing = this.pushSubscriptions.find(
      (s) => s.endpoint === endpoint && s.userId === actor.id
    );
    if (existing) {
      existing.isActive = false;
      existing.updatedAt = this.now().toISOString();
    }
    return this.getPushStatus(actor);
  }

  getNotificationDeliveries(actor: AuthSessionUser): NotificationDeliveryRecord[] {
    this.assertAdminPerm(actor, 'view_dashboard');
    return this.notificationDeliveries.slice(0, 100);
  }

  // ==========================================================================
  // ADMINISTRATOR-CONTROLLED STUDENT APPROVAL, PASSWORD/OTP AUTH & ACCESS GATE
  // ==========================================================================

  private getStudentStatusBannerMessage(status: StudentAccountStatus): string {
    switch (status) {
      case 'approved':
        return 'Your student account has been approved. You can access eligible election activities when the relevant election opens.';
      case 'rejected':
        return "Your registration could not be approved. Please review the committee's feedback or submit a correction request.";
      case 'suspended':
        return 'Your account is temporarily restricted. Contact the Election Committee for assistance.';
      case 'revoked':
        return 'Your student account access has been revoked by the Election Committee.';
      case 'pending_verification':
      case 'registered':
      case 'pending_admin_approval':
        return 'Your account is awaiting verification by the Election Committee.';
      case 'unregistered':
      default:
        return 'Your official register record does not yet have a registered student account.';
    }
  }

  private appendApprovalHistory(input: {
    studentAccountId: string;
    student: StudentRecord;
    officerId: string | null;
    officerName: string;
    officerRole: string;
    action: StudentApprovalActionType;
    previousStatus: StudentAccountStatus;
    newStatus: StudentAccountStatus;
    reason: string;
    batchId?: string | null;
  }): StudentApprovalHistoryEntry {
    const entry: StudentApprovalHistoryEntry = Object.freeze({
      id: `ah_${crypto.randomUUID().slice(0, 8)}`,
      studentAccountId: input.studentAccountId,
      studentId: input.student.id,
      studentMatric: input.student.matricNumber,
      studentName: input.student.fullName,
      departmentCode: input.student.departmentCode,
      officerId: input.officerId,
      officerName: input.officerName,
      officerRole: input.officerRole,
      action: input.action,
      previousStatus: input.previousStatus,
      newStatus: input.newStatus,
      reason: sanitizePlainText(input.reason, 500),
      batchId: input.batchId ?? null,
      createdAt: this.now().toISOString(),
    });
    this.approvalHistory.unshift(entry);
    return entry;
  }

  private recordRegistrationFailure(matric: string, reason: RegistrationFailureReason): void {
    this.registrationFailures.unshift({
      id: `regfail_${crypto.randomBytes(5).toString('hex')}`,
      maskedMatric: maskMatricNumber(matric || 'UNKNOWN'),
      reason,
      createdAt: this.now().toISOString(),
    });
    if (this.registrationFailures.length > 200) {
      this.registrationFailures.length = 200;
    }
  }

  private recordDuplicateMatricReport(
    matricNumber: string,
    source: DuplicateMatricReportEntry['source'],
    rowNumber: number | null,
    detail: string
  ): void {
    const cleanMatric = normalizeMatricNumber(matricNumber);
    // Avoid spamming identical report rows during preview retries in the same minute
    const recent = this.duplicateMatricReports.find(
      (r) => r.matricNumber === cleanMatric && r.source === source && r.rowNumber === rowNumber
    );
    if (recent && this.now().getTime() - new Date(recent.createdAt).getTime() < 60_000) {
      return;
    }
    this.duplicateMatricReports.unshift({
      id: `duprep_${crypto.randomBytes(5).toString('hex')}`,
      matricNumber: cleanMatric,
      source,
      rowNumber,
      detail: sanitizePlainText(detail, 240),
      createdAt: this.now().toISOString(),
    });
    if (this.duplicateMatricReports.length > 200) {
      this.duplicateMatricReports.length = 200;
    }
  }

  /**
   * Step 1 Identity Verification against the official student register.
   * - Requires matriculation number + one exact name token from the official profile.
   * - NEVER exposes student name, email, or phone on failed verification (anti-enumeration).
   * - Returns the official database fullName ONLY after identity is verified.
   * - Blocks already-registered students (strictly one account per student).
   */
  verifyStudentForRegistration(input: {
    matricNumber: string;
    verificationName?: string;
    fullName?: string;
  }): {
    verified: boolean;
    alreadyRegistered: boolean;
    student: {
      id: string;
      matricNumber: string;
      fullName: string;
      departmentId: string;
      departmentCode: string;
      departmentName: string;
      academicLevel: number;
    };
  } {
    const GENERIC_ERROR =
      'Your matriculation number and name could not be verified against the official student register.';
    if (this.getEffectiveRegistrationStatus() === 'closed') {
      throw new DomainError(
        'Student registration is currently closed. Existing student accounts can still sign in.',
        403
      );
    }
    const normMatric = normalizeMatricNumber(input.matricNumber);
    if (!normMatric || /[%_\\]/.test(normMatric)) {
      this.recordRegistrationFailure(normMatric || 'INVALID', 'not_found');
      throw new DomainError(GENERIC_ERROR, 400);
    }

    const rawName = (input.verificationName ?? '').trim();
    if (!rawName || /[%_\\]/.test(rawName)) {
      this.recordRegistrationFailure(normMatric, 'name_mismatch');
      throw new DomainError(
        'Enter one name (first name, middle name, or surname) from your official student profile to verify your identity.',
        400
      );
    }
    if (/\s/.test(rawName)) {
      this.recordRegistrationFailure(normMatric, 'name_mismatch');
      throw new DomainError(
        'Enter only one name (first name, middle name, or surname) from your official student profile.',
        400
      );
    }
    const cleanSubmitted = rawName
      .normalize('NFKD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/^[^a-zA-Z0-9]+|[^a-zA-Z0-9]+$/g, '')
      .toLowerCase();
    if (cleanSubmitted.length < 2) {
      this.recordRegistrationFailure(normMatric, 'name_mismatch');
      throw new DomainError(GENERIC_ERROR, 400);
    }

    const engFaculty = this.faculties[0];
    const stu = this.students.find((s) => normalizeMatricNumber(s.matricNumber) === normMatric);
    if (!stu) {
      this.recordRegistrationFailure(normMatric, 'not_found');
      throw new DomainError(GENERIC_ERROR, 400);
    }

    const normalizedOfficial = (stu.fullName ?? '')
      .normalize('NFKD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase();
    const spaceTokens = normalizedOfficial
      .split(/[\s,.;:/()]+/)
      .map((t) => t.replace(/^[^a-z0-9]+|[^a-z0-9]+$/g, ''))
      .filter((t) => t.length >= 2);
    const subTokens = normalizedOfficial
      .split(/[\s,.;:/()\-']+/)
      .map((t) => t.replace(/^[^a-z0-9]+|[^a-z0-9]+$/g, ''))
      .filter((t) => t.length >= 2);
    const allowedTokens = new Set([...spaceTokens, ...subTokens]);
    if (!allowedTokens.has(cleanSubmitted)) {
      this.recordRegistrationFailure(normMatric, 'name_mismatch');
      throw new DomainError(GENERIC_ERROR, 400);
    }

    if ((stu.studentStatus ?? 'active') !== 'active') {
      this.recordRegistrationFailure(normMatric, 'inactive_record');
      throw new DomainError(
        'This student record is currently inactive and cannot register. Please contact the Election Committee.',
        403
      );
    }

    if ((engFaculty && stu.facultyId !== engFaculty.id) || !stu.isEligible) {
      this.recordRegistrationFailure(normMatric, 'ineligible_record');
      throw new DomainError(
        'This student record is not currently eligible to register. Please contact the Election Committee.',
        403
      );
    }

    const existingAcc = this.studentAccounts.find((a) => {
      if (a.studentId === stu.id) return true;
      const linked = this.students.find((s) => s.id === a.studentId);
      return linked ? normalizeMatricNumber(linked.matricNumber) === normMatric : false;
    });
    if (existingAcc) {
      this.recordRegistrationFailure(normMatric, 'already_registered');
      throw new DomainError(
        'An account already exists for this matriculation number. Each student can only create one account — please sign in instead.',
        409
      );
    }

    return {
      verified: true,
      alreadyRegistered: false,
      student: {
        id: stu.id,
        matricNumber: stu.matricNumber,
        fullName: stu.fullName,
        departmentId: stu.departmentId,
        departmentCode: stu.departmentCode,
        departmentName: stu.departmentName,
        academicLevel: stu.academicLevel,
      },
    };
  }

  /**
   * Async Step 1 verification that checks the in-memory cache first and falls back to a
   * single-row read-only lookup in `public.dv_students` when Supabase normalized DB is active.
   */
  async verifyStudentForRegistrationAsync(input: {
    matricNumber: string;
    verificationName?: string;
    fullName?: string;
  }): Promise<{
    verified: boolean;
    alreadyRegistered: boolean;
    student: {
      id: string;
      matricNumber: string;
      fullName: string;
      departmentId: string;
      departmentCode: string;
      departmentName: string;
      academicLevel: number;
    };
  }> {
    const normMatric = normalizeMatricNumber(input.matricNumber);
    const localMatch = this.students.find(
      (s) => normalizeMatricNumber(s.matricNumber) === normMatric
    );
    if (!localMatch && this.normalizedVotingStore?.findStudentByMatric && normMatric) {
      const remoteRow = await this.normalizedVotingStore
        .findStudentByMatric(normMatric)
        .catch(() => null);
      if (remoteRow) {
        const engFaculty = this.faculties[0];
        const allowedStatuses = new Set(['active', 'deferred', 'graduated', 'suspended', 'withdrawn']);
        const normalizedStatus = (
          allowedStatuses.has(remoteRow.student_status) ? remoteRow.student_status : 'suspended'
        ) as StudentRecord['studentStatus'];
        this.students.push({
          id: remoteRow.id,
          matricNumber: remoteRow.matric_number,
          fullName: remoteRow.full_name,
          facultyId: engFaculty?.id ?? 'fac_eng',
          departmentId: remoteRow.department_id,
          departmentCode: remoteRow.department_code,
          departmentName: remoteRow.department_name,
          academicLevel: remoteRow.academic_level,
          academicSession: this.elections[0]?.academicSession ?? '2025/2026',
          studentStatus: normalizedStatus,
          verifiedEmail: remoteRow.verified_email ?? '',
          verifiedPhone: remoteRow.verified_phone,
          isEligible: remoteRow.is_eligible,
        });
      }
    }
    const verified = this.verifyStudentForRegistration(input);
    if (this.normalizedVotingStore?.hasStudentAccountByStudentId) {
      const existsRemotely = await this.normalizedVotingStore
        .hasStudentAccountByStudentId(verified.student.id)
        .catch(() => false);
      if (existsRemotely) {
        this.recordRegistrationFailure(normMatric, 'already_registered');
        throw new DomainError(
          'An account already exists for this matriculation number. Each student can only create one account — please sign in instead.',
          409
        );
      }
    }
    return verified;
  }

  /**
   * Look up non-PII official register match preview for registration (anti-enumeration safe).
   */
  lookupRegisterForRegistration(matricNumber: string): {
    found: boolean;
    alreadyRegistered: boolean;
    official: {
      fullName: string;
      matricNumber: string;
      departmentId: string;
      departmentCode: string;
      departmentName: string;
      academicLevel: number;
      academicSession: string;
      studentStatus: string;
    } | null;
  } {
    const norm = normalizeMatricNumber(matricNumber);
    const stu = this.students.find((s) => normalizeMatricNumber(s.matricNumber) === norm);
    if (!stu) {
      return { found: false, alreadyRegistered: false, official: null };
    }
    const existingAcc = this.studentAccounts.find((a) => a.studentId === stu.id);
    return {
      found: true,
      alreadyRegistered: Boolean(existingAcc),
      official: {
        fullName: stu.fullName,
        matricNumber: stu.matricNumber,
        departmentId: stu.departmentId,
        departmentCode: stu.departmentCode,
        departmentName: stu.departmentName,
        academicLevel: stu.academicLevel,
        academicSession: stu.academicSession ?? '2025/2026',
        studentStatus: stu.studentStatus ?? 'active',
      },
    };
  }

  /**
   * Simplified Official-Register Student Account Registration.
   * - REQUIRES an existing, active, eligible record in the official student register.
   * - Does NOT require exact full-name matching against the official student register.
   * - Saves the student-entered full name as the account profile name without modifying the official register.
   * - Strictly locks the account department to the official register record (rejects mismatches).
   * - NEVER creates or modifies official student register records from public input.
   * - Enforces strong password (min 10 chars, upper + lower + number/symbol) and salted scrypt hashing.
   * - Serializes concurrent requests with a per-matric lock to prevent duplicate accounts.
   * - Automatically activates (`approved`) the account linked to the official student ID.
   */
  async registerStudentAccount(
    kind: 'student' | 'candidate',
    input: {
      matricNumber: string;
      password: string;
      confirmPassword?: string;
      fullName?: string;
      email?: string;
      phone?: string | null;
      departmentId?: string;
      academicLevel?: number;
      verifiedStudentId?: string;
      recoveryWord?: string;
    }
  ): Promise<{
    user: AuthSessionUser;
    accountStatus: StudentAccountStatus;
    registerMatchStatus: RegisterMatchStatus;
    matchLabel: string;
    discrepancies: RegisterMatchDiscrepancy[];
    statusMessage: string;
  }> {
    const NOT_FOUND_ERROR =
      'This matriculation number could not be verified against the official student register.';
    if (this.getEffectiveRegistrationStatus() === 'closed') {
      throw new DomainError(
        'Student registration is currently closed. Existing student accounts can still sign in.',
        403
      );
    }
    const normMatric = normalizeMatricNumber(input.matricNumber);
    const normEmail = (input.email ?? '').trim().toLowerCase();
    const cleanPhone = input.phone?.trim() || null;

    if (!input.password || input.password.length < 10) {
      throw new DomainError('Password must be at least 10 characters long.', 400);
    }
    if (
      !/[A-Z]/.test(input.password) ||
      !/[a-z]/.test(input.password) ||
      !/[\d\W_]/.test(input.password)
    ) {
      throw new DomainError(
        'Password must include uppercase letters, lowercase letters, and a number or symbol.',
        400
      );
    }
    if (input.confirmPassword !== undefined && input.password !== input.confirmPassword) {
      throw new DomainError('Passwords do not match.', 400);
    }

    const normalizePhoneDigits = (raw: string | null | undefined): string =>
      (raw ?? '').replace(/\D/g, '');
    const normPhone = normalizePhoneDigits(cleanPhone);

    const lockKeys = [`matric:${normMatric}`];
    if (normEmail) lockKeys.push(`email:${normEmail}`);
    if (normPhone.length >= 7) lockKeys.push(`phone:${normPhone}`);

    if (lockKeys.some((k) => this.activeRegistrationLocks.has(k))) {
      throw new DomainError(
        'A registration request is already in progress with these details. Each student can only create one account.',
        409
      );
    }

    for (const k of lockKeys) this.activeRegistrationLocks.add(k);
    try {
      const engFaculty = this.faculties[0];
      const official = this.students.find(
        (s) => normalizeMatricNumber(s.matricNumber) === normMatric
      );
      if (!official) {
        this.recordRegistrationFailure(normMatric, 'not_found');
        throw new DomainError(NOT_FOUND_ERROR, 400);
      }

      if (input.verifiedStudentId && input.verifiedStudentId !== official.id) {
        throw new DomainError(
          'Verification token does not match the submitted matriculation number.',
          403
        );
      }

      if ((official.studentStatus ?? 'active') !== 'active') {
        this.recordRegistrationFailure(normMatric, 'inactive_record');
        throw new DomainError(
          'This student record is currently inactive and cannot register. Please contact the Election Committee.',
          403
        );
      }

      if ((engFaculty && official.facultyId !== engFaculty.id) || !official.isEligible) {
        this.recordRegistrationFailure(normMatric, 'ineligible_record');
        throw new DomainError(
          'This student record is not currently eligible to register. Please contact the Election Committee.',
          403
        );
      }

      // Enforce official department lock — students cannot assign themselves to another department
      if (input.departmentId && input.departmentId.trim() !== official.departmentId) {
        throw new DomainError(
          'Selected department does not match your official student register record.',
          400
        );
      }

      // Strictly prevent duplicate account for this official student record / matriculation number
      const existingByStudent = this.studentAccounts.find((a) => {
        if (a.studentId === official.id) return true;
        const linked = this.students.find((s) => s.id === a.studentId);
        return linked ? normalizeMatricNumber(linked.matricNumber) === normMatric : false;
      });
      if (existingByStudent) {
        this.recordRegistrationFailure(normMatric, 'already_registered');
        throw new DomainError(
          'An account already exists for this matriculation number. Each student can only create one account — please sign in instead.',
          409
        );
      }

      // Cross-instance duplicate check against persistent Supabase store (if configured)
      if (this.normalizedVotingStore?.hasStudentAccountByStudentId) {
        const existsRemotely = await this.normalizedVotingStore
          .hasStudentAccountByStudentId(official.id)
          .catch(() => false);
        if (existsRemotely) {
          this.recordRegistrationFailure(normMatric, 'already_registered');
          throw new DomainError(
            'An account already exists for this matriculation number. Each student can only create one account — please sign in instead.',
            409
          );
        }
      }

      // Enforce email uniqueness across accounts
      const accountEmail = normEmail || official.verifiedEmail?.trim().toLowerCase() || '';
      if (accountEmail) {
        const existingByEmail = this.studentAccounts.find(
          (a) => a.email && a.email.trim().toLowerCase() === accountEmail
        );
        if (existingByEmail) {
          throw new DomainError(
            'An account with this email address already exists. Each student can only create one account — please sign in or use password recovery.',
            409
          );
        }
      }

      // Enforce phone number uniqueness across accounts when provided
      const effectivePhone = cleanPhone ?? official.verifiedPhone;
      const effectivePhoneDigits = normalizePhoneDigits(effectivePhone);
      if (effectivePhoneDigits.length >= 7) {
        const existingByPhone = this.studentAccounts.find(
          (a) => a.phone && normalizePhoneDigits(a.phone) === effectivePhoneDigits
        );
        if (existingByPhone) {
          throw new DomainError(
            'An account with this phone number already exists. Each student can only create one account — please sign in or use password recovery.',
            409
          );
        }
      }

      // Always use the official full name from the student database record
      const profileFullName = official.fullName.trim().replace(/\s+/g, ' ');

      const { hash, salt } = hashPasswordWithSalt(input.password);
      const normalizedRecovery = (input.recoveryWord ?? '')
        .trim()
        .replace(/\s+/g, ' ')
        .toLowerCase();
      const recoveryCred =
        normalizedRecovery.length >= 3 ? hashPasswordWithSalt(normalizedRecovery) : null;
      const nowIso = this.now().toISOString();

      const account: StudentAccountInternal = {
        id: `sacc_${crypto.randomBytes(6).toString('hex')}`,
        studentId: official.id,
        email: accountEmail,
        phone: cleanPhone ?? official.verifiedPhone,
        emailVerified: false,
        phoneVerified: false,
        passwordHash: hash,
        passwordSalt: salt,
        recoveryWordHash: recoveryCred?.hash ?? null,
        recoveryWordSalt: recoveryCred?.salt ?? null,
        accountStatus: 'approved',
        registerMatchStatus: 'exact_match',
        matchLabel: 'Verified against Official Student Register (Matriculation Number)',
        submittedSnapshot: {
          fullName: profileFullName,
          departmentId: official.departmentId,
          academicLevel: official.academicLevel,
          email: accountEmail || undefined,
          phone: cleanPhone,
        },
        discrepancies: [],
        assignedReviewerId: null,
        assignedReviewerName: 'Automatic Official Register Verification',
        latestDecisionReason: 'Automatically activated after official register matriculation verification.',
        approvedById: 'auto_register_verified',
        approvedByName: 'Automatic Official Register Verification',
        approvedAt: nowIso,
        recommendation: null,
        registeredAt: nowIso,
        updatedAt: nowIso,
      };
      const prevEligLen = this.electionEligibilities.length;
      const prevAccrLen = this.accreditations.length;
      this.studentAccounts.push(account);

      // Ensure election eligibility is synchronized across active elections for this verified student
      for (const election of this.elections) {
        if (election.participatingDepartmentIds.includes(official.departmentId)) {
          this.syncAccreditationAndEligibilityOnApproval(
            official,
            election,
            'Automatic Official Register Verification',
            nowIso
          );
        }
      }

      // Sync ONLY the new account and eligibility — never overwrite the official dv_students record.
      // Roll back in-memory mutations if persistence fails so no ghost account remains.
      if (this.normalizedVotingStore) {
        try {
          await this.syncNormalizedIdentityAndEligibility(official.id, { skipStudentUpsert: true });
        } catch (err) {
          this.studentAccounts = this.studentAccounts.filter((a) => a.id !== account.id);
          this.electionEligibilities.length = prevEligLen;
          this.accreditations.length = prevAccrLen;
          if (err instanceof NormalizedStoreError) {
            throw new DomainError(err.message, err.statusCode);
          }
          throw err;
        }
      }

      this.appendApprovalHistory({
        studentAccountId: account.id,
        student: official,
        officerId: null,
        officerName: 'Automatic Official Register Verification',
        officerRole: 'system',
        action: 'registered',
        previousStatus: 'unregistered',
        newStatus: 'approved',
        reason: 'Matriculation number verified against official register. Account activated automatically.',
      });

      this.recordAudit({
        actorName: profileFullName,
        actorRole: kind,
        action: 'student_account.auto_registered',
        targetType: 'student_account',
        targetId: account.id,
        details: `Verified and auto-activated account for ${official.matricNumber} (${official.departmentCode}, ${official.academicLevel}L). Official register unchanged.`,
      });

      if (accountEmail) {
        void this.dispatchNotification({
          eventType: 'student_registered',
          recipientLabel: official.matricNumber,
          email: accountEmail,
          title: 'Your DEPT-VOTE Student Account Is Active',
          body: `Hello ${profileFullName}, your student account (${official.matricNumber}) has been verified against the official register and is now active.`,
        });
      }

      const user: AuthSessionUser = {
        kind,
        id: official.id,
        accountId: account.id,
        fullName: profileFullName,
        email: account.email,
        matricNumber: official.matricNumber,
        departmentId: official.departmentId,
        departmentCode: official.departmentCode,
        departmentName: official.departmentName,
        academicLevel: official.academicLevel,
        accountStatus: account.accountStatus,
      };

      this.schedulePersist();
      return {
        user,
        accountStatus: account.accountStatus,
        registerMatchStatus: account.registerMatchStatus,
        matchLabel: account.matchLabel,
        discrepancies: [],
        statusMessage: 'Your account has been created and activated. You can now access eligible elections.',
      };
    } finally {
      for (const k of lockKeys) this.activeRegistrationLocks.delete(k);
    }
  }

  /**
   * Secure Student/Candidate Login.
   * - Accepts matriculation number + password (and supports email + password for recovery compatibility).
   * - Returns generic "Invalid matriculation number or password." on invalid credentials.
   * - Verifies linked official student record remains active.
   * - Rate-limits brute-force attempts (5 consecutive failures -> 15 min lockout).
   */
  loginStudentWithPassword(
    kind: 'student' | 'candidate',
    input: { matricNumber?: string; email?: string; password: string; otpCode?: string }
  ): AuthSessionUser {
    const GENERIC_ERR = 'Invalid matriculation number or password.';
    const normMatric = input.matricNumber ? normalizeMatricNumber(input.matricNumber) : '';
    const normEmail = input.email?.trim().toLowerCase() || '';
    const bucketKey = normMatric || normEmail;
    if (!bucketKey || !input.password) {
      throw new DomainError(GENERIC_ERR, 400);
    }
    const nowMs = this.now().getTime();

    const bucket = this.loginFailedBuckets.get(bucketKey);
    if (bucket?.lockedUntilMs && bucket.lockedUntilMs > nowMs) {
      const waitSec = Math.max(1, Math.ceil((bucket.lockedUntilMs - nowMs) / 1000));
      throw new DomainError(
        `Too many failed sign-in attempts. Please wait ${waitSec}s or use password recovery.`,
        429,
        waitSec
      );
    }

    let account: StudentAccountInternal | undefined;
    if (normMatric) {
      const matchedStudent = this.students.find(
        (s) => normalizeMatricNumber(s.matricNumber) === normMatric
      );
      if (matchedStudent) {
        account = this.studentAccounts.find((a) => a.studentId === matchedStudent.id);
      }
    } else if (normEmail) {
      account = this.studentAccounts.find(
        (a) => a.email && a.email.toLowerCase() === normEmail
      );
    }

    const accountKey = account ? `acct:${account.id}` : '';
    if (accountKey) {
      const acctBucket = this.loginFailedBuckets.get(accountKey);
      if (acctBucket?.lockedUntilMs && acctBucket.lockedUntilMs > nowMs) {
        const waitSec = Math.max(1, Math.ceil((acctBucket.lockedUntilMs - nowMs) / 1000));
        throw new DomainError(
          `Too many failed sign-in attempts. Please wait ${waitSec}s or use password recovery.`,
          429,
          waitSec
        );
      }
    }

    if (!account || !account.passwordHash || !account.passwordSalt) {
      const lockedSec = this.recordFailedStudentLogin(bucketKey, nowMs);
      if (lockedSec) {
        throw new DomainError(
          `Too many failed sign-in attempts. Please wait ${lockedSec}s or use password recovery.`,
          429,
          lockedSec
        );
      }
      throw new DomainError(GENERIC_ERR, 401);
    }

    const valid = verifyPasswordWithSalt(input.password, account.passwordHash, account.passwordSalt);
    if (!valid) {
      const lockedSec = this.recordFailedStudentLogin(bucketKey, nowMs);
      const acctLockedSec = accountKey ? this.recordFailedStudentLogin(accountKey, nowMs) : null;
      const waitSec = lockedSec ?? acctLockedSec;
      if (waitSec) {
        throw new DomainError(
          `Too many failed sign-in attempts. Please wait ${waitSec}s or use password recovery.`,
          429,
          waitSec
        );
      }
      throw new DomainError(GENERIC_ERR, 401);
    }

    this.loginFailedBuckets.delete(bucketKey);
    if (accountKey) this.loginFailedBuckets.delete(accountKey);

    const official = this.students.find((s) => s.id === account!.studentId);
    if (!official) {
      throw new DomainError('Invalid matriculation number or password.', 401);
    }

    if ((official.studentStatus ?? 'active') !== 'active') {
      throw new DomainError(
        'Your official student record is not currently active. Contact the Election Committee for assistance.',
        403
      );
    }

    if (account.accountStatus === 'revoked') {
      throw new DomainError(
        'Your student account has been revoked by the Election Committee.',
        403
      );
    }

    return {
      kind,
      id: official.id,
      accountId: account.id,
      fullName: official.fullName,
      email: account.email,
      matricNumber: official.matricNumber,
      departmentId: official.departmentId,
      departmentCode: official.departmentCode,
      departmentName: official.departmentName,
      academicLevel: official.academicLevel,
      accountStatus: account.accountStatus,
    };
  }

  /**
   * Async login wrapper that checks Supabase `dv_student_accounts` whenever the
   * local in-memory snapshot is missing a student account or holds a stale password hash.
   */
  async loginStudentWithPasswordAsync(
    kind: 'student' | 'candidate',
    input: { matricNumber?: string; email?: string; password: string }
  ): Promise<AuthSessionUser> {
    if (this.normalizedVotingStore) {
      const normMatric = input.matricNumber ? normalizeMatricNumber(input.matricNumber) : '';
      const normEmail = input.email ? input.email.trim().toLowerCase() : '';
      const matchedStudent = normMatric
        ? this.students.find((s) => normalizeMatricNumber(s.matricNumber) === normMatric)
        : undefined;
      const localAcc = matchedStudent
        ? this.studentAccounts.find((a) => a.studentId === matchedStudent.id)
        : normEmail
          ? this.studentAccounts.find((a) => a.email && a.email.toLowerCase() === normEmail)
          : undefined;

      // Only hit Supabase if missing locally or if password doesn't match local hash
      const localPasswordOk =
        localAcc && localAcc.passwordHash && localAcc.passwordSalt
          ? verifyPasswordWithSalt(input.password, localAcc.passwordHash, localAcc.passwordSalt)
          : false;

      if (!localAcc || !localPasswordOk) {
        try {
          const remoteRow = matchedStudent && this.normalizedVotingStore.getStudentAccountByStudentId
            ? await this.normalizedVotingStore.getStudentAccountByStudentId(matchedStudent.id)
            : normEmail && this.normalizedVotingStore.getStudentAccountByEmail
              ? await this.normalizedVotingStore.getStudentAccountByEmail(normEmail)
              : null;
          if (remoteRow && remoteRow.password_hash && remoteRow.password_salt) {
            const official = this.students.find((s) => s.id === remoteRow.student_id);
            if (official) {
              const nowIso = this.now().toISOString();
              if (!localAcc) {
                this.studentAccounts.push({
                  id: remoteRow.id,
                  studentId: remoteRow.student_id,
                  email: remoteRow.email ?? '',
                  phone: remoteRow.phone ?? null,
                  emailVerified: remoteRow.email_verified,
                  phoneVerified: remoteRow.phone_verified,
                  passwordHash: remoteRow.password_hash,
                  passwordSalt: remoteRow.password_salt,
                  recoveryWordHash: null,
                  recoveryWordSalt: null,
                  accountStatus: remoteRow.account_status,
                  registerMatchStatus: 'exact_match',
                  matchLabel: 'Verified against Official Student Register (Matriculation Number)',
                  submittedSnapshot: {
                    fullName: official.fullName,
                    departmentId: official.departmentId,
                    academicLevel: official.academicLevel,
                    email: remoteRow.email ?? undefined,
                    phone: remoteRow.phone ?? undefined,
                  },
                  discrepancies: [],
                  assignedReviewerId: null,
                  assignedReviewerName: 'Automatic Official Register Verification',
                  latestDecisionReason: 'Synchronized from database.',
                  approvedById: remoteRow.approved_by_id ?? 'auto_register_verified',
                  approvedByName: 'Automatic Official Register Verification',
                  approvedAt: remoteRow.approved_at ?? nowIso,
                  recommendation: null,
                  registeredAt: remoteRow.approved_at ?? nowIso,
                  updatedAt: nowIso,
                });
              } else if (
                remoteRow.password_hash !== localAcc.passwordHash &&
                verifyPasswordWithSalt(input.password, remoteRow.password_hash, remoteRow.password_salt)
              ) {
                localAcc.id = remoteRow.id;
                localAcc.passwordHash = remoteRow.password_hash;
                localAcc.passwordSalt = remoteRow.password_salt;
                localAcc.accountStatus = remoteRow.account_status;
                localAcc.updatedAt = nowIso;
              }
            }
          }
        } catch {
          // Fall through to standard login check below
        }
      }
    }

    return this.loginStudentWithPassword(kind, input);
  }

  private recordFailedStudentLogin(normEmail: string, nowMs: number): number | null {
    const LOCKOUT_MS = 5 * 60 * 1000;
    const prev = this.loginFailedBuckets.get(normEmail) ?? { attempts: 0, lockedUntilMs: null };
    const nextAttempts = prev.attempts + 1;
    const lockedUntilMs = nextAttempts >= 5 ? nowMs + LOCKOUT_MS : null;
    this.loginFailedBuckets.set(normEmail, { attempts: nextAttempts, lockedUntilMs });
    if (lockedUntilMs) {
      this.recordAlert(
        'warning',
        'student_auth_lockout',
        `Account sign-in temporarily locked for 5 minutes after ${nextAttempts} failed password attempts (${maskEmail(normEmail)}).`
      );
      return Math.ceil(LOCKOUT_MS / 1000);
    }
    return null;
  }

  /**
   * Request a 6-digit CSPRNG OTP delivered via Resend (email) or Termii (SMS).
   * - Anti-enumeration: always returns a generic accepted message when account doesn't exist.
   * - Stores ONLY salted scrypt hash of the OTP code (10-minute TTL, max 5 verification attempts).
   */
  async requestStudentOtp(input: {
    email: string;
    channel: 'email' | 'sms';
    purpose: 'verify_contact' | 'login' | 'password_recovery';
  }): Promise<{
    sent: boolean;
    channel: 'email' | 'sms';
    deliveryMode: 'live';
    expiresInSeconds: number;
    message: string;
  }> {
    const normEmail = input.email.trim().toLowerCase();
    const ttlSeconds = 600;

    // Validate provider configuration & development recipient restriction BEFORE looking up
    // the account so we neither leak account existence nor falsely claim an email was sent.
    if (input.channel === 'email') {
      const policy = checkResendRecipientPolicy(normEmail);
      if (!policy.allowed) {
        const statusCode =
          policy.errorCode === 'not_configured'
            ? 503
            : policy.errorCode === 'dev_recipient_restricted'
              ? 403
              : 400;
        throw new DomainError(policy.detail ?? 'Email delivery is currently unavailable.', statusCode);
      }
    } else if (!isTermiiConfigured()) {
      throw new DomainError(
        'SMS delivery is not configured on this server. Please select Email OTP instead.',
        503
      );
    }

    const account = this.studentAccounts.find((a) => a.email.toLowerCase() === normEmail);
    const genericMsg =
      'If an account matches that email address, a 6-digit verification code has been accepted for delivery. It expires in 10 minutes.';

    if (!account) {
      return {
        sent: true,
        channel: input.channel,
        deliveryMode: 'live',
        expiresInSeconds: ttlSeconds,
        message: genericMsg,
      };
    }

    const now = this.now();
    // Invalidate previous unconsumed challenges for same account + purpose
    for (const ch of this.otpChallenges) {
      if (ch.studentAccountId === account.id && ch.purpose === input.purpose && !ch.consumedAt) {
        ch.consumedAt = now.toISOString();
      }
    }

    const plainOtp = generateNumericOtp(6);
    const { hash, salt } = hashPasswordWithSalt(plainOtp);
    const challenge: StudentOtpChallengeInternal = {
      id: `otp_${crypto.randomBytes(6).toString('hex')}`,
      studentAccountId: account.id,
      email: account.email,
      channel: input.channel,
      purpose: input.purpose,
      otpHash: hash,
      otpSalt: salt,
      attempts: 0,
      maxAttempts: 5,
      expiresAtMs: now.getTime() + ttlSeconds * 1000,
      consumedAt: null,
      createdAt: now.toISOString(),
    };

    let dispatchResult;
    if (input.channel === 'sms') {
      if (!account.phone) {
        throw new DomainError(
          'No phone number is registered on this account for SMS delivery. Use Email OTP instead.',
          400
        );
      }
      dispatchResult = await sendSmsNotification({
        to: account.phone,
        message: `DEPT-VOTE verification code: ${plainOtp}. Expires in 10 minutes. Do not share.`,
      });
    } else {
      dispatchResult = await sendEmailNotification({
        to: account.email,
        subject: 'Your DEPT-VOTE Verification Code',
        text: `Your DEPT-VOTE 6-digit verification code is ${plainOtp}. It expires in 10 minutes. If you did not request this code, ignore this message.`,
      });
    }

    // Never store or report an OTP as sent unless the provider explicitly confirmed acceptance
    if (dispatchResult.status !== 'sent' || !dispatchResult.providerMessageId) {
      this.recordAudit({
        actorName: maskEmail(account.email),
        actorRole: 'student',
        action: `otp.delivery_failed.${input.purpose}`,
        targetType: 'student_account',
        targetId: account.id,
        details: `Failed to deliver ${input.channel} OTP for ${input.purpose}: ${scrubSensitiveText(dispatchResult.detail)}`,
      });
      const statusCode =
        dispatchResult.errorCode === 'not_configured'
          ? 503
          : dispatchResult.errorCode === 'dev_recipient_restricted'
            ? 403
            : 502;
      throw new DomainError(dispatchResult.detail, statusCode);
    }

    this.otpChallenges.push(challenge);

    this.recordAudit({
      actorName: maskEmail(account.email),
      actorRole: 'student',
      action: `otp.requested.${input.purpose}`,
      targetType: 'student_account',
      targetId: account.id,
      details: `Dispatched ${input.channel} OTP for ${input.purpose} (provider ref: ${dispatchResult.providerMessageId}).`,
    });

    return {
      sent: true,
      channel: input.channel,
      deliveryMode: 'live',
      expiresInSeconds: ttlSeconds,
      message: genericMsg,
    };
  }

  private consumeOtpChallenge(
    account: StudentAccountInternal,
    purpose: 'verify_contact' | 'login' | 'password_recovery',
    otpCode: string
  ): StudentOtpChallengeInternal {
    const nowMs = this.now().getTime();
    const challenge = [...this.otpChallenges]
      .reverse()
      .find((c) => c.studentAccountId === account.id && c.purpose === purpose && !c.consumedAt);

    if (!challenge) {
      throw new DomainError('Invalid or expired verification code. Request a new code.', 401);
    }
    if (challenge.expiresAtMs < nowMs) {
      challenge.consumedAt = this.now().toISOString();
      throw new DomainError('Verification code has expired. Please request a new code.', 401);
    }
    if (challenge.attempts >= challenge.maxAttempts) {
      challenge.consumedAt = this.now().toISOString();
      throw new DomainError('Maximum OTP verification attempts exceeded. Request a new code.', 429);
    }

    const ok = verifyPasswordWithSalt(otpCode.trim(), challenge.otpHash, challenge.otpSalt);
    if (!ok) {
      challenge.attempts += 1;
      if (challenge.attempts >= challenge.maxAttempts) {
        challenge.consumedAt = this.now().toISOString();
        throw new DomainError('Maximum OTP verification attempts exceeded. Request a new code.', 429);
      }
      throw new DomainError(
        `Invalid verification code (${challenge.attempts}/${challenge.maxAttempts} attempts used).`,
        401
      );
    }

    challenge.consumedAt = this.now().toISOString();
    return challenge;
  }

  /**
   * Verify a 6-digit OTP for:
   * - `verify_contact`: marks email/phone verified; promotes `pending_verification` -> `pending_admin_approval`.
   * - `login`: returns authenticated `AuthSessionUser`.
   * - `password_recovery`: resets password (salted scrypt) and clears login lockout.
   */
  verifyStudentOtp(
    kind: 'student' | 'candidate',
    input: {
      email: string;
      purpose: 'verify_contact' | 'login' | 'password_recovery';
      otpCode: string;
      newPassword?: string;
    }
  ): { verified: boolean; user?: AuthSessionUser; message: string } {
    const normEmail = input.email.trim().toLowerCase();
    const account = this.studentAccounts.find((a) => a.email.toLowerCase() === normEmail);
    if (!account) {
      throw new DomainError('Invalid or expired verification code. Request a new code.', 401);
    }
    const official = this.students.find((s) => s.id === account.studentId);
    if (!official) {
      throw new DomainError('Official student record not found.', 404);
    }

    const challenge = this.consumeOtpChallenge(account, input.purpose, input.otpCode);
    const nowIso = this.now().toISOString();

    if (challenge.channel === 'sms') {
      account.phoneVerified = true;
    } else {
      account.emailVerified = true;
    }
    account.updatedAt = nowIso;

    if (input.purpose === 'verify_contact') {
      const prev = account.accountStatus;
      if (account.accountStatus === 'pending_verification' || account.accountStatus === 'registered') {
        account.accountStatus = 'pending_admin_approval';
      }
      this.appendApprovalHistory({
        studentAccountId: account.id,
        student: official,
        officerId: null,
        officerName: official.fullName,
        officerRole: 'student',
        action: challenge.channel === 'sms' ? 'phone_verified' : 'email_verified',
        previousStatus: prev,
        newStatus: account.accountStatus,
        reason: `Verified ${challenge.channel} contact channel via 6-digit OTP.`,
      });
      return {
        verified: true,
        message: 'Contact channel verified successfully. Your account is queued for Election Committee review.',
      };
    }

    if (input.purpose === 'password_recovery') {
      if (!input.newPassword || input.newPassword.length < 6) {
        throw new DomainError('New password must be at least 6 characters long.', 400);
      }
      const { hash, salt } = hashPasswordWithSalt(input.newPassword);
      account.passwordHash = hash;
      account.passwordSalt = salt;
      this.loginFailedBuckets.delete(normEmail);
      this.appendApprovalHistory({
        studentAccountId: account.id,
        student: official,
        officerId: null,
        officerName: official.fullName,
        officerRole: 'student',
        action: 'password_reset',
        previousStatus: account.accountStatus,
        newStatus: account.accountStatus,
        reason: `Completed account password recovery via ${challenge.channel} OTP.`,
      });
      return {
        verified: true,
        message: 'Password updated successfully. You may now sign in with your new password.',
      };
    }

    // purpose === 'login'
    this.loginFailedBuckets.delete(normEmail);
    const user: AuthSessionUser = {
      kind,
      id: official.id,
      accountId: account.id,
      fullName: official.fullName,
      email: account.email,
      matricNumber: official.matricNumber,
      departmentId: official.departmentId,
      departmentCode: official.departmentCode,
      departmentName: official.departmentName,
      academicLevel: official.academicLevel,
      accountStatus: account.accountStatus,
    };
    return { verified: true, user, message: 'Signed in via verified OTP.' };
  }

  /**
   * Self-service forgotten password recovery using the memorable recovery word/name
   * chosen at registration (stored strictly as a salted scrypt hash — never plaintext).
   * Enforces identical anti-enumeration errors and a 5-attempt 15-minute lockout.
   */
  async recoverStudentPasswordByWord(input: {
    matricNumber: string;
    recoveryWord: string;
    newPassword: string;
    confirmPassword?: string;
    kind?: 'student' | 'candidate';
  }): Promise<{ recovered: boolean; message: string }> {
    const GENERIC_ERROR = 'Invalid matriculation number or recovery word.';
    const normMatric = normalizeMatricNumber(input.matricNumber);
    const normWord = input.recoveryWord.trim().replace(/\s+/g, ' ').toLowerCase();

    if (!normMatric || normWord.length < 3) {
      throw new DomainError(GENERIC_ERROR, 400);
    }
    if (input.confirmPassword !== undefined && input.newPassword !== input.confirmPassword) {
      throw new DomainError('Passwords do not match.', 400);
    }
    if (input.newPassword.length < 6) {
      throw new DomainError('New password must be at least 6 characters long.', 400);
    }

    const bucketKey = `rec:${normMatric}`;
    const nowMs = this.now().getTime();
    const RECOVERY_LOCKOUT_MS = 5 * 60 * 1000;
    const bucket = this.recoveryFailedBuckets.get(bucketKey);
    if (bucket?.lockedUntilMs && bucket.lockedUntilMs > nowMs) {
      const retryAfterSeconds = Math.max(1, Math.ceil((bucket.lockedUntilMs - nowMs) / 1000));
      const minsLeft = Math.max(1, Math.ceil(retryAfterSeconds / 60));
      throw new DomainError(
        `Too many failed recovery attempts. Please wait ${minsLeft} minute(s) before trying again.`,
        429,
        retryAfterSeconds
      );
    }

    const recordFailure = () => {
      const prev = this.recoveryFailedBuckets.get(bucketKey) ?? { attempts: 0, lockedUntilMs: null };
      const attempts = prev.attempts + 1;
      const lockedUntilMs = attempts >= 5 ? nowMs + RECOVERY_LOCKOUT_MS : null;
      this.recoveryFailedBuckets.set(bucketKey, { attempts, lockedUntilMs });
      if (lockedUntilMs) {
        throw new DomainError(
          'Too many failed recovery attempts. Please wait 5 minutes before trying again.',
          429,
          Math.ceil(RECOVERY_LOCKOUT_MS / 1000)
        );
      }
      throw new DomainError(GENERIC_ERROR, 400);
    };

    const official = this.students.find((s) => normalizeMatricNumber(s.matricNumber) === normMatric);
    const account = official
      ? this.studentAccounts.find((a) => a.studentId === official.id)
      : undefined;

    if (!official || !account || !account.recoveryWordHash || !account.recoveryWordSalt) {
      recordFailure();
      return { recovered: false, message: GENERIC_ERROR };
    }

    const matches = verifyPasswordWithSalt(
      normWord,
      account.recoveryWordHash,
      account.recoveryWordSalt
    );
    if (!matches) {
      recordFailure();
      return { recovered: false, message: GENERIC_ERROR };
    }

    if (account.accountStatus === 'revoked') {
      throw new DomainError(
        'Your student account has been revoked by the Election Committee.',
        403
      );
    }

    const prevHash = account.passwordHash;
    const prevSalt = account.passwordSalt;
    const { hash, salt } = hashPasswordWithSalt(input.newPassword);
    account.passwordHash = hash;
    account.passwordSalt = salt;
    account.updatedAt = this.now().toISOString();

    if (this.normalizedVotingStore) {
      try {
        await this.syncNormalizedIdentityAndEligibility(official.id, { skipStudentUpsert: true });
      } catch (err) {
        account.passwordHash = prevHash;
        account.passwordSalt = prevSalt;
        if (err instanceof NormalizedStoreError) {
          throw new DomainError(err.message, err.statusCode);
        }
        throw err;
      }
    }

    // Clear both recovery and login lockout buckets on verified reset
    this.recoveryFailedBuckets.delete(bucketKey);
    this.loginFailedBuckets.delete(normMatric);
    if (account.email) this.loginFailedBuckets.delete(account.email.toLowerCase());

    this.appendApprovalHistory({
      studentAccountId: account.id,
      student: official,
      officerId: null,
      officerName: official.fullName,
      officerRole: 'student',
      action: 'password_reset',
      previousStatus: account.accountStatus,
      newStatus: account.accountStatus,
      reason: 'Completed forgotten password reset using recovery word.',
    });

    this.recordAudit({
      actorId: official.id,
      actorName: official.fullName,
      actorRole: input.kind ?? 'student',
      action: 'student.password_recovered_by_word',
      targetType: 'student_account',
      targetId: account.id,
      details: `Account password reset via recovery word for ${official.matricNumber}.`,
    });

    this.schedulePersist();
    return {
      recovered: true,
      message: 'Your password has been reset. You can now sign in with your new password.',
    };
  }

  /**
   * Lets an authenticated student/candidate set or change their memorable recovery word
   * after confirming their current password. Never stores or logs the plaintext word.
   */
  setStudentRecoveryWord(
    studentId: string,
    input: { currentPassword: string; recoveryWord: string }
  ): { saved: boolean; message: string } {
    const account = this.studentAccounts.find((a) => a.studentId === studentId);
    const official = this.students.find((s) => s.id === studentId);
    if (!account || !official || !account.passwordHash || !account.passwordSalt) {
      throw new DomainError('Student account not found.', 404);
    }

    const ok = verifyPasswordWithSalt(
      input.currentPassword,
      account.passwordHash,
      account.passwordSalt
    );
    if (!ok) {
      throw new DomainError('Current password is incorrect.', 401);
    }

    const normWord = input.recoveryWord.trim().replace(/\s+/g, ' ').toLowerCase();
    if (normWord.length < 3 || normWord.length > 48) {
      throw new DomainError('Recovery word or name must be between 3 and 48 characters.', 400);
    }

    const { hash, salt } = hashPasswordWithSalt(normWord);
    account.recoveryWordHash = hash;
    account.recoveryWordSalt = salt;
    account.updatedAt = this.now().toISOString();
    this.recoveryFailedBuckets.delete(`rec:${normalizeMatricNumber(official.matricNumber)}`);

    this.recordAudit({
      actorId: official.id,
      actorName: official.fullName,
      actorRole: 'student',
      action: 'student.recovery_word_updated',
      targetType: 'student_account',
      targetId: account.id,
      details: `Updated hashed password recovery word for ${official.matricNumber}.`,
    });

    this.schedulePersist();
    return {
      saved: true,
      message: 'Recovery word saved securely. Keep it somewhere easy for you to remember.',
    };
  }

  /**
   * Central Server-Side Election Access Control Service (Section 11).
   * Strictly separates:
   *  - accountStatus (`pending_admin_approval` | `approved` | `rejected` | `suspended` | `revoked` | ...)
   *  - eligibilityStatus (`eligible` | `ineligible` | `pending_review` | `excluded`)
   *  - participationStatus (`not_yet_voted` | `vote_submitted` | `participation_review`)
   */
  evaluateElectionAccess(studentId: string, electionId: string): ElectionAccessCheckResult {
    const reasons: string[] = [];
    const student = this.students.find((s) => s.id === studentId);
    const election = this.elections.find((e) => e.id === electionId);
    const account = this.studentAccounts.find((a) => a.studentId === studentId);
    const eligRec = this.electionEligibilities.find(
      (ev) => ev.electionId === electionId && ev.studentId === studentId
    );
    const participation = this.participations.find(
      (p) => p.electionId === electionId && p.studentId === studentId
    );

    const accountStatus: StudentAccountStatus = account?.accountStatus ?? 'unregistered';
    const hasVoted = Boolean(participation);
    const participationStatus: ParticipationStatus = hasVoted
      ? 'vote_submitted'
      : eligRec?.participationStatus ?? 'not_yet_voted';

    if (!student) {
      return {
        allowed: false,
        accountStatus: 'unregistered',
        eligibilityStatus: 'ineligible',
        participationStatus: 'not_yet_voted',
        hasVoted: false,
        electionWindowOpen: false,
        reasons: ['Student record not found in the official Faculty of Engineering register.'],
        statusMessage: 'Official register record not found.',
      };
    }

    if (!election) {
      return {
        allowed: false,
        accountStatus,
        eligibilityStatus: 'pending_review',
        participationStatus,
        hasVoted,
        electionWindowOpen: false,
        reasons: ['Election not found.'],
        statusMessage: 'Election not found.',
      };
    }

    // 1. Account approval check
    if (accountStatus !== 'approved') {
      reasons.push(this.getStudentStatusBannerMessage(accountStatus));
    }

    // 2. Official register & faculty membership check
    const engFaculty = this.faculties[0];
    let eligibilityStatus: ElectionEligibilityStatus = eligRec?.eligibilityStatus ?? 'pending_review';
    if (engFaculty && student.facultyId !== engFaculty.id) {
      eligibilityStatus = 'ineligible';
      reasons.push('Student does not belong to the Faculty of Engineering.');
    } else if (!student.isEligible || (student.studentStatus ?? 'active') !== 'active') {
      eligibilityStatus = 'ineligible';
      reasons.push('Student is marked ineligible or inactive in the official faculty register.');
    } else if (!election.participatingDepartmentIds.includes(student.departmentId)) {
      eligibilityStatus = 'excluded';
      reasons.push('Your department is not participating in this election.');
    } else if (eligRec?.eligibilityStatus === 'excluded' || eligRec?.eligibilityStatus === 'ineligible') {
      eligibilityStatus = eligRec.eligibilityStatus;
      reasons.push(
        eligRec.exclusionReason
          ? `Excluded from this election: ${eligRec.exclusionReason}`
          : 'Your account is marked ineligible for this specific election.'
      );
    } else if (accountStatus === 'approved') {
      eligibilityStatus = 'eligible';
    } else {
      eligibilityStatus = 'pending_review';
    }

    // 3. Trusted server-side election window check
    const now = this.now();
    const withinDates =
      now >= new Date(election.votingOpensAt) && now <= new Date(election.votingClosesAt);
    const electionWindowOpen = election.status === 'voting_open' && withinDates;
    if (election.status !== 'voting_open') {
      reasons.push(
        `Voting is not currently open (status: ${election.status.replace(/_/g, ' ')}).`
      );
    } else if (!withinDates) {
      reasons.push('Current server time is outside the official election voting window.');
    }

    // 4. Duplicate vote check
    if (hasVoted) {
      reasons.push('You have already submitted your ballot for this election.');
    }

    return {
      allowed:
        accountStatus === 'approved' &&
        eligibilityStatus === 'eligible' &&
        electionWindowOpen &&
        !hasVoted,
      accountStatus,
      eligibilityStatus,
      participationStatus,
      hasVoted,
      electionWindowOpen,
      reasons,
      statusMessage: this.getStudentStatusBannerMessage(accountStatus),
    };
  }

  /**
   * Student Portal State (Sections 9 & 16 — zero biometric / voting-code fields).
   */
  getStudentPortalState(studentId: string, electionId?: string): StudentApprovalPortalState {
    const student = this.students.find((s) => s.id === studentId);
    if (!student) throw new DomainError('Student record not found.', 404);
    const election = this.elections.find((e) => e.id === (electionId || this.elections[0]?.id));
    if (!election) throw new DomainError('Election not found.', 404);

    const account = this.studentAccounts.find((a) => a.studentId === student.id);
    const accessCheck = this.evaluateElectionAccess(student.id, election.id);
    const participation = this.participations.find(
      (p) => p.electionId === election.id && p.studentId === student.id
    );

    const receipt: VotingReceipt | null = participation
      ? {
          receiptCode: participation.receiptCode,
          electionTitle: election.title,
          academicSession: election.academicSession,
          votedAt: participation.votedAt,
          departmentName: student.departmentName,
          status: 'accepted_immutable',
        }
      : null;

    const status: StudentAccountStatus = account?.accountStatus ?? 'unregistered';
    const statusMessage = this.getStudentStatusBannerMessage(status);

    return {
      student: { ...student, accountStatus: status },
      account: account
        ? {
            id: account.id,
            profileName: student.fullName,
            email: account.email,
            phone: account.phone,
            emailVerified: account.emailVerified,
            phoneVerified: account.phoneVerified,
            hasRecoveryWord: Boolean(account.recoveryWordHash && account.recoveryWordSalt),
            status: account.accountStatus,
            statusLabel: STUDENT_ACCOUNT_STATUS_LABELS[account.accountStatus],
            statusMessage,
            registerMatchStatus: account.registerMatchStatus,
            matchLabel: account.matchLabel,
            discrepancies: account.discrepancies,
            latestDecisionReason: account.latestDecisionReason,
            registeredAt: account.registeredAt,
            approvedAt: account.approvedAt,
          }
        : {
            id: `unreg_${student.id}`,
            email: student.verifiedEmail ?? '',
            phone: student.verifiedPhone,
            emailVerified: false,
            phoneVerified: false,
            status: 'unregistered',
            statusLabel: STUDENT_ACCOUNT_STATUS_LABELS.unregistered,
            statusMessage,
            registerMatchStatus: 'manual_review',
            matchLabel: 'Account not yet registered',
            discrepancies: [],
            latestDecisionReason: null,
            registeredAt: this.now().toISOString(),
            approvedAt: null,
          },
      election,
      serverTimeIso: this.now().toISOString(),
      accessCheck,
      otpChannels: {
        emailAvailable: isResendConfigured(),
        smsAvailable: isTermiiConfigured(),
        otpRequired: process.env.STUDENT_AUTH_REQUIRE_OTP?.trim().toLowerCase() === 'true',
      },
      voting: {
        canVote: accessCheck.allowed,
        hasVoted: Boolean(participation),
        receipt,
      },
      availableElections: this.elections
        .filter((e) => e.status !== 'draft')
        .map((e) => {
          const acc = this.evaluateElectionAccess(student.id, e.id);
          return {
            id: e.id,
            title: e.title,
            academicSession: e.academicSession,
            status: e.status,
            votingOpensAt: e.votingOpensAt,
            votingClosesAt: e.votingClosesAt,
            allowed: acc.allowed,
            hasVoted: acc.hasVoted,
            eligibilityStatus: acc.eligibilityStatus,
            candidateCount: this.candidates.filter((c) => c.electionId === e.id && c.isPublished).length,
          };
        }),
      correctionRequests: this.correctionRequests
        .filter((r) => r.studentId === student.id)
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
      approvalHistory: this.approvalHistory
        .filter((h) => h.studentId === student.id)
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
    };
  }

  /**
   * Student submits a correction request instead of mutating official register fields directly (Section 3).
   */
  submitStudentCorrectionRequest(
    studentId: string,
    input: {
      fieldName: StudentCorrectionRequest['fieldName'];
      requestedValue: string;
      supportingNote: string;
    }
  ): StudentCorrectionRequest {
    const student = this.students.find((s) => s.id === studentId);
    if (!student) throw new DomainError('Student record not found.', 404);

    const currentValueMap: Record<StudentCorrectionRequest['fieldName'], string> = {
      full_name: student.fullName,
      department: `${student.departmentCode} — ${student.departmentName}`,
      academic_level: `${student.academicLevel} Level`,
      email: student.verifiedEmail ?? 'Not listed',
      phone: student.verifiedPhone ?? 'Not listed',
      student_status: student.studentStatus ?? 'active',
      other: 'See note',
    };

    const reqItem: StudentCorrectionRequest = {
      id: `corr_${crypto.randomBytes(5).toString('hex')}`,
      studentId: student.id,
      studentMatric: student.matricNumber,
      studentName: student.fullName,
      departmentCode: student.departmentCode,
      fieldName: input.fieldName,
      currentValue: currentValueMap[input.fieldName],
      requestedValue: sanitizePlainText(input.requestedValue, 200),
      supportingNote: sanitizePlainText(input.supportingNote, 600),
      status: 'pending',
      reviewedBy: null,
      reviewedByName: null,
      reviewNote: null,
      reviewedAt: null,
      createdAt: this.now().toISOString(),
    };
    this.correctionRequests.unshift(reqItem);

    this.recordAudit({
      actorName: student.fullName,
      actorRole: 'student',
      action: 'student.correction_requested',
      targetType: 'student_correction_request',
      targetId: reqItem.id,
      details: `Requested correction for ${input.fieldName} on ${student.matricNumber}. Official register remains unchanged until officer review.`,
    });

    return reqItem;
  }

  /**
   * Short-lived (10 min), single-use Anonymous Ballot Authorization (Section 12).
   * Issues an opaque token ONLY after central server-side access verification passes.
   */
  issueAnonymousBallotAuthorization(
    studentId: string,
    electionId: string
  ): {
    authorizationToken: string;
    expiresAt: string;
    ballot: BallotPositionItem[];
    unavailablePositions: UnavailableBallotPosition[];
  } {
    const access = this.evaluateElectionAccess(studentId, electionId);
    if (access.hasVoted) {
      throw new DomainError('You have already submitted your ballot for this election.', 409);
    }
    if (!access.allowed) {
      throw new DomainError(
        access.reasons[0] || 'Access denied: your account is not authorized to enter the voting booth.',
        403
      );
    }

    const now = this.now();
    // Invalidate any prior unused token for this student & election
    for (const auth of this.anonymousBallotAuths) {
      if (auth.electionId === electionId && auth.studentId === studentId && !auth.consumedAt) {
        auth.consumedAt = now.toISOString();
      }
    }

    const plainToken = generateOpaqueSessionToken();
    const expiresAtMs = now.getTime() + 10 * 60 * 1000;
    this.anonymousBallotAuths.push({
      id: `aba_${crypto.randomBytes(6).toString('hex')}`,
      electionId,
      studentId,
      tokenHash: hashOpaqueToken(plainToken),
      expiresAtMs,
      consumedAt: null,
      createdAt: now.toISOString(),
    });

    return {
      authorizationToken: plainToken,
      expiresAt: new Date(expiresAtMs).toISOString(),
      ballot: this.buildDynamicBallot(electionId),
      unavailablePositions: this.getUnavailableBallotPositions(electionId),
    };
  }

  /**
   * Atomically consumes a short-lived single-use anonymous authorization token, records
   * participation separately, and writes candidate selections to an unlinked anonymous ballot row
   * containing ZERO studentId, matricNumber, email, accountId, or identity hash.
   */
  async submitAnonymousBallot(input: {
    authenticatedStudentId: string;
    electionId: string;
    authorizationToken: string;
    idempotencyKey: string;
    selections: BallotSelectionInput[];
  }): Promise<{ receipt: VotingReceipt; wasDuplicateRetry: boolean }> {
    const election = this.elections.find((e) => e.id === input.electionId);
    if (!election) throw new DomainError('Election not found.', 404);

    // Check idempotent retry first
    const existingRetry = this.participations.find(
      (p) =>
        p.electionId === input.electionId &&
        p.studentId === input.authenticatedStudentId &&
        p.idempotencyKey === input.idempotencyKey
    );
    if (existingRetry) {
      const stu = this.students.find((s) => s.id === input.authenticatedStudentId);
      return {
        wasDuplicateRetry: true,
        receipt: {
          receiptCode: existingRetry.receiptCode,
          electionTitle: election.title,
          academicSession: election.academicSession,
          votedAt: existingRetry.votedAt,
          departmentName: stu?.departmentName ?? 'Engineering',
          status: 'accepted_immutable',
        },
      };
    }

    const tokenHash = hashOpaqueToken(input.authorizationToken.trim());
    const auth = this.anonymousBallotAuths.find(
      (a) => a.tokenHash === tokenHash && a.electionId === input.electionId
    );
    // When running across multiple stateless serverless instances with normalized DB,
    // the token may have been issued on another instance — PostgreSQL validates it atomically.
    if (!this.normalizedVotingStore) {
      if (!auth || auth.studentId !== input.authenticatedStudentId) {
        throw new DomainError('Invalid or unauthorized voting authorization token.', 403);
      }
      if (auth.consumedAt) {
        throw new DomainError('This single-use voting authorization token has already been used.', 409);
      }
      if (auth.expiresAtMs < this.now().getTime()) {
        auth.consumedAt = this.now().toISOString();
        throw new DomainError('Your voting authorization expired. Refresh the ballot screen to continue.', 401);
      }
    } else if (auth) {
      if (auth.studentId !== input.authenticatedStudentId) {
        throw new DomainError('Invalid or unauthorized voting authorization token.', 403);
      }
      if (auth.consumedAt) {
        throw new DomainError('This single-use voting authorization token has already been used.', 409);
      }
      if (auth.expiresAtMs < this.now().getTime()) {
        auth.consumedAt = this.now().toISOString();
        throw new DomainError('Your voting authorization expired. Refresh the ballot screen to continue.', 401);
      }
    }

    const result = await this.submitBallot({
      studentId: input.authenticatedStudentId,
      electionId: input.electionId,
      idempotencyKey: input.idempotencyKey,
      selections: input.selections,
      authTokenHash: tokenHash,
    });
    if (auth) {
      auth.consumedAt = this.now().toISOString();
    }
    return result;
  }

  /**
   * Async ballot authorization that checks authoritative DB participation and
   * persists the single-use hashed token so any serverless instance can verify it.
   */
  async issueAnonymousBallotAuthorizationAsync(
    studentId: string,
    electionId: string
  ): Promise<{
    authorizationToken: string;
    expiresAt: string;
    ballot: BallotPositionItem[];
    unavailablePositions: UnavailableBallotPosition[];
  }> {
    if (this.normalizedVotingStore) {
      try {
        await this.syncNormalizedIdentityAndEligibility(studentId, { skipStudentUpsert: true });
        const alreadyVoted = await this.normalizedVotingStore.hasStudentVoted(electionId, studentId);
        if (alreadyVoted) {
          throw new DomainError('You have already submitted your ballot for this election.', 409);
        }
      } catch (err) {
        if (err instanceof DomainError) throw err;
        if (err instanceof NormalizedStoreError) {
          throw new DomainError(err.message, err.statusCode);
        }
        throw err;
      }
    }
    const issued = this.issueAnonymousBallotAuthorization(studentId, electionId);
    if (this.normalizedVotingStore) {
      try {
        await this.normalizedVotingStore.saveBallotAuthorization({
          tokenHash: hashOpaqueToken(issued.authorizationToken),
          electionId,
          studentId,
          expiresAt: issued.expiresAt,
        });
      } catch (err) {
        if (err instanceof NormalizedStoreError) {
          throw new DomainError(err.message, err.statusCode);
        }
        throw err;
      }
    }
    return issued;
  }

  // ---- ADMINISTRATOR STUDENT VERIFICATION & APPROVAL DASHBOARD (Sections 4, 5, 13) ----

  private buildStudentVerificationRow(
    stu: StudentRecord,
    election: Election,
    remoteAccounts?: Map<string, { id: string; accountStatus: StudentAccountStatus; email: string | null }>
  ): StudentVerificationRowView {
    const acc = this.studentAccounts.find((a) => a.studentId === stu.id) ?? null;
    const remote = !acc ? remoteAccounts?.get(stu.id) ?? null : null;
    const access = this.evaluateElectionAccess(stu.id, election.id);
    const fac = this.faculties.find((f) => f.id === stu.facultyId);

    return {
      studentId: stu.id,
      accountId: acc?.id ?? remote?.id ?? null,
      fullName: stu.fullName,
      matricNumber: stu.matricNumber,
      facultyCode: fac?.code ?? 'ENG',
      departmentId: stu.departmentId,
      departmentCode: stu.departmentCode,
      departmentName: stu.departmentName,
      academicLevel: stu.academicLevel,
      academicSession: stu.academicSession ?? '2025/2026',
      studentStatus: stu.studentStatus ?? 'active',
      officialEmailMasked: maskEmail(stu.verifiedEmail),
      officialPhoneMasked: maskPhone(stu.verifiedPhone),
      registeredEmailMasked: acc
        ? maskEmail(acc.email)
        : remote?.email && !remote.email.endsWith('@no-email.dept-vote.local')
          ? maskEmail(remote.email)
          : '—',
      registeredPhoneMasked: acc ? maskPhone(acc.phone) : '—',
      emailVerified: acc?.emailVerified ?? false,
      phoneVerified: acc?.phoneVerified ?? false,
      registeredAt: acc?.registeredAt ?? null,
      accountStatus: acc?.accountStatus ?? remote?.accountStatus ?? 'unregistered',
      registerMatchStatus: acc?.registerMatchStatus ?? (remote ? 'manual_review' : null),
      matchLabel:
        acc?.matchLabel ??
        (remote ? 'Account Found in Database (Not Synced Locally)' : 'Not yet registered'),
      discrepancies: acc?.discrepancies ?? [],
      submittedSnapshot: acc ? { ...acc.submittedSnapshot } : null,
      assignedReviewerName: acc?.assignedReviewerName ?? null,
      latestDecisionReason:
        acc?.latestDecisionReason ??
        (remote
          ? 'This account exists in the persistent database. Delete it to allow the student to re-register.'
          : null),
      approvedByName: acc?.approvedByName ?? null,
      approvedAt: acc?.approvedAt ?? null,
      eligibilityStatus: access.eligibilityStatus,
      participationStatus: access.participationStatus,
      recommendation: acc?.recommendation
        ? {
            decision: acc.recommendation.decision,
            byName: acc.recommendation.byName,
            reason: acc.recommendation.reason,
            at: acc.recommendation.at,
          }
        : null,
    };
  }

  getAdminStudentVerificationDashboard(
    actor: AuthSessionUser,
    electionId?: string,
    filters?: {
      q?: string;
      departmentId?: string;
      level?: string;
      accountStatus?: string;
      matchStatus?: string;
    },
    remoteAccounts?: Map<string, { id: string; accountStatus: StudentAccountStatus; email: string | null }>
  ): AdminStudentVerificationDashboardPayload {
    this.assertAdminPerm(actor, 'view_student_verification');
    const election = this.elections.find((e) => e.id === (electionId || this.elections[0]?.id));
    if (!election) throw new DomainError('Election not found.', 404);

    // Department scoping for department-assigned Registration Officers
    const scopedStudents = actor.departmentId
      ? this.students.filter((s) => s.departmentId === actor.departmentId)
      : this.students;
    const scopedDepts = actor.departmentId
      ? this.departments.filter((d) => d.id === actor.departmentId)
      : this.departments;

    const allRows = scopedStudents.map((s) =>
      this.buildStudentVerificationRow(s, election, remoteAccounts)
    );

    const totalOfficialStudents = allRows.length;
    const totalRegisteredAccounts = allRows.filter((r) => r.accountStatus !== 'unregistered').length;
    const totalUnregistered = allRows.filter((r) => r.accountStatus === 'unregistered').length;
    const totalApproved = allRows.filter((r) => r.accountStatus === 'approved').length;
    const totalPendingApproval = allRows.filter(
      (r) =>
        r.accountStatus === 'pending_admin_approval' ||
        r.accountStatus === 'pending_verification' ||
        r.accountStatus === 'registered'
    ).length;
    const totalRejected = allRows.filter((r) => r.accountStatus === 'rejected').length;
    const totalSuspended = allRows.filter((r) => r.accountStatus === 'suspended').length;
    const totalRevoked = allRows.filter((r) => r.accountStatus === 'revoked').length;

    const exactMatchPending = allRows.filter(
      (r) =>
        (r.accountStatus === 'pending_admin_approval' || r.accountStatus === 'registered') &&
        r.registerMatchStatus === 'exact_match'
    ).length;
    const exceptionQueue = allRows.filter(
      (r) =>
        r.accountStatus !== 'unregistered' &&
        r.accountStatus !== 'approved' &&
        (r.registerMatchStatus === 'discrepancy_flagged' || r.registerMatchStatus === 'manual_review')
    );
    const discrepancyPending = exceptionQueue.length;

    const scopedCorrections = this.correctionRequests.filter((c) =>
      scopedStudents.some((s) => s.id === c.studentId)
    );
    const pendingCorrectionRequests = scopedCorrections.filter((c) => c.status === 'pending').length;
    const totalRequiringReview = discrepancyPending + pendingCorrectionRequests;

    const eligibleVoters = allRows.filter((r) => r.eligibilityStatus === 'eligible').length;
    const ineligibleVoters = allRows.filter(
      (r) => r.eligibilityStatus === 'ineligible' || r.eligibilityStatus === 'excluded'
    ).length;
    const votedCount = allRows.filter((r) => r.participationStatus === 'vote_submitted').length;
    const notVotedCount = Math.max(0, eligibleVoters - votedCount);

    const byDepartment = scopedDepts.map((dept) => {
      const dr = allRows.filter((r) => r.departmentId === dept.id);
      return {
        departmentId: dept.id,
        code: dept.code,
        name: dept.name,
        official: dr.length,
        registered: dr.filter((r) => r.accountStatus !== 'unregistered').length,
        approved: dr.filter((r) => r.accountStatus === 'approved').length,
        pending: dr.filter(
          (r) =>
            r.accountStatus === 'pending_admin_approval' ||
            r.accountStatus === 'pending_verification' ||
            r.accountStatus === 'registered'
        ).length,
        discrepancies: dr.filter(
          (r) => r.accountStatus !== 'approved' && r.registerMatchStatus === 'discrepancy_flagged'
        ).length,
        eligible: dr.filter((r) => r.eligibilityStatus === 'eligible').length,
        voted: dr.filter((r) => r.participationStatus === 'vote_submitted').length,
      };
    });

    const levels = [100, 200, 300, 400, 500];
    const byLevel = levels.map((lvl) => {
      const lr = allRows.filter((r) => r.academicLevel === lvl);
      return {
        level: lvl,
        official: lr.length,
        registered: lr.filter((r) => r.accountStatus !== 'unregistered').length,
        approved: lr.filter((r) => r.accountStatus === 'approved').length,
        pending: lr.filter(
          (r) =>
            r.accountStatus === 'pending_admin_approval' ||
            r.accountStatus === 'pending_verification' ||
            r.accountStatus === 'registered'
        ).length,
        eligible: lr.filter((r) => r.eligibilityStatus === 'eligible').length,
        voted: lr.filter((r) => r.participationStatus === 'vote_submitted').length,
      };
    });

    let filtered = allRows;
    if (filters?.q?.trim()) {
      const needle = filters.q.trim().toLowerCase();
      filtered = filtered.filter(
        (r) =>
          r.fullName.toLowerCase().includes(needle) ||
          r.matricNumber.toLowerCase().includes(needle) ||
          r.departmentCode.toLowerCase().includes(needle)
      );
    }
    if (filters?.departmentId) {
      filtered = filtered.filter((r) => r.departmentId === filters.departmentId);
    }
    if (filters?.level) {
      const lvlNum = Number(filters.level);
      if (!Number.isNaN(lvlNum)) {
        filtered = filtered.filter((r) => r.academicLevel === lvlNum);
      }
    }
    if (filters?.accountStatus) {
      filtered = filtered.filter((r) => r.accountStatus === filters.accountStatus);
    }
    if (filters?.matchStatus) {
      filtered = filtered.filter((r) => r.registerMatchStatus === filters.matchStatus);
    }

    const scopedHistory = this.approvalHistory.filter((h) =>
      scopedStudents.some((s) => s.id === h.studentId)
    );

    return {
      election: {
        id: election.id,
        title: election.title,
        academicSession: election.academicSession,
        status: election.status,
      },
      serverTimeIso: this.now().toISOString(),
      otpChannels: {
        emailAvailable: isResendConfigured(),
        smsAvailable: isTermiiConfigured(),
        otpRequired: process.env.STUDENT_AUTH_REQUIRE_OTP?.trim().toLowerCase() === 'true',
      },
      metrics: {
        totalOfficialStudents,
        totalRegisteredAccounts,
        totalUnregistered,
        totalApproved,
        totalPendingApproval,
        totalRejected,
        totalSuspended,
        totalRevoked,
        totalRequiringReview,
        exactMatchPending,
        discrepancyPending,
        pendingCorrectionRequests,
        eligibleVoters,
        ineligibleVoters,
        votedCount,
        notVotedCount,
      },
      registrationFailureStats: (() => {
        const byReason: Record<string, number> = {};
        for (const f of this.registrationFailures) {
          byReason[f.reason] = (byReason[f.reason] ?? 0) + 1;
        }
        return {
          totalFailures: this.registrationFailures.length,
          byReason,
          recent: this.registrationFailures.slice(0, 30),
        };
      })(),
      duplicateMatricReports: this.duplicateMatricReports.slice(0, 50),
      byDepartment,
      byLevel,
      records: filtered,
      exceptionQueue,
      correctionRequests: scopedCorrections,
      batchHistory: this.approvalBatches.slice(0, 30),
      approvalHistory: scopedHistory.slice(0, 100),
    };
  }

  /**
   * Individual Officer Verification & Approval Decision (Section 4).
   * - Enforces server-side RBAC (Technical, Candidate, Results officers are strictly blocked).
   * - Rejects self-approval by any non-admin.
   * - Requires documented reason for reject / request_correction / suspend / restore / revoke.
   * - Appends immutable entry to `approvalHistory`.
   */
  async adminReviewStudentAccount(
    actor: AuthSessionUser,
    studentId: string,
    input: {
      action:
        | 'recommend_approve'
        | 'recommend_reject'
        | 'approve'
        | 'reject'
        | 'request_correction'
        | 'suspend'
        | 'restore'
        | 'revoke';
      reason?: string;
    },
    electionId?: string
  ): Promise<StudentVerificationRowView> {
    if (actor.kind !== 'admin' || !actor.role) {
      throw new DomainError('Forbidden: only authorized Election Committee officers may review student accounts.', 403);
    }
    if (input.action === 'recommend_approve' || input.action === 'recommend_reject') {
      this.assertAdminPerm(actor, 'review_student_accounts');
    } else if (input.action === 'suspend' || input.action === 'restore' || input.action === 'revoke') {
      this.assertAdminPerm(actor, 'suspend_student_accounts');
    } else {
      this.assertAdminPerm(actor, 'approve_students');
    }

    const student = this.students.find((s) => s.id === studentId);
    if (!student) throw new DomainError('Official student record not found.', 404);
    if (actor.departmentId && student.departmentId !== actor.departmentId) {
      throw new DomainError('Forbidden: student is outside your assigned department scope.', 403);
    }

    const account = this.studentAccounts.find((a) => a.studentId === student.id);
    if (!account) {
      throw new DomainError('This student has not registered an account yet.', 400);
    }

    const election = this.elections.find((e) => e.id === (electionId || this.elections[0]?.id));
    if (!election) throw new DomainError('Election not found.', 404);

    const reasonClean = (input.reason ?? '').trim();
    const requiresReason = ['reject', 'request_correction', 'suspend', 'restore', 'revoke', 'recommend_reject'].includes(
      input.action
    );
    if (requiresReason && reasonClean.length < 6) {
      throw new DomainError(
        `A documented audit reason (at least 6 characters) is required for "${input.action.replace(/_/g, ' ')}".`,
        400
      );
    }

    const prevStatus = account.accountStatus;
    const nowIso = this.now().toISOString();
    account.assignedReviewerId = actor.id;
    account.assignedReviewerName = actor.fullName;
    account.updatedAt = nowIso;

    let historyAction: StudentApprovalActionType = 'approved';
    let notificationTitle = 'Student Account Status Updated';
    let notificationBody = '';

    switch (input.action) {
      case 'recommend_approve':
        account.recommendation = {
          decision: 'approve',
          byId: actor.id,
          byName: actor.fullName,
          reason: reasonClean || 'Verified against official register.',
          at: nowIso,
        };
        historyAction = 'recommended_approve';
        break;
      case 'recommend_reject':
        account.recommendation = {
          decision: 'reject',
          byId: actor.id,
          byName: actor.fullName,
          reason: reasonClean,
          at: nowIso,
        };
        historyAction = 'recommended_reject';
        break;
      case 'approve':
        if (prevStatus === 'revoked') {
          throw new DomainError('Revoked accounts cannot be approved directly.', 409);
        }
        if (
          !student.isEligible &&
          account.registerMatchStatus === 'manual_review' &&
          account.matchLabel.startsWith('Self-Registered') &&
          (student.studentStatus ?? 'active') === 'active'
        ) {
          student.isEligible = true;
        }
        account.accountStatus = 'approved';
        account.approvedById = actor.id;
        account.approvedByName = actor.fullName;
        account.approvedAt = nowIso;
        account.latestDecisionReason = reasonClean || 'Verified and approved against official register.';
        historyAction = 'approved';
        notificationTitle = 'DEPT-VOTE Account Approved';
        notificationBody = this.getStudentStatusBannerMessage('approved');
        this.syncAccreditationAndEligibilityOnApproval(student, election, actor.fullName, nowIso);
        break;
      case 'reject':
        account.accountStatus = 'rejected';
        account.latestDecisionReason = reasonClean;
        historyAction = 'rejected';
        notificationTitle = 'DEPT-VOTE Registration Not Approved';
        notificationBody = `${this.getStudentStatusBannerMessage('rejected')} Reason: ${reasonClean}`;
        break;
      case 'request_correction':
        account.accountStatus = 'pending_admin_approval';
        account.registerMatchStatus = 'manual_review';
        account.matchLabel = 'Correction Requested by Officer';
        account.latestDecisionReason = reasonClean;
        historyAction = 'correction_requested';
        notificationTitle = 'Action Needed: DEPT-VOTE Registration Correction';
        notificationBody = `The Election Committee requested clarification/correction: ${reasonClean}`;
        break;
      case 'suspend':
        account.accountStatus = 'suspended';
        account.latestDecisionReason = reasonClean;
        historyAction = 'suspended';
        notificationTitle = 'DEPT-VOTE Account Temporarily Restricted';
        notificationBody = `${this.getStudentStatusBannerMessage('suspended')} Reason: ${reasonClean}`;
        break;
      case 'restore':
        if (prevStatus !== 'suspended' && prevStatus !== 'rejected') {
          throw new DomainError('Only suspended or rejected accounts can be restored.', 400);
        }
        account.accountStatus = 'approved';
        account.approvedById = actor.id;
        account.approvedByName = actor.fullName;
        account.approvedAt = nowIso;
        account.latestDecisionReason = reasonClean;
        historyAction = 'restored';
        notificationTitle = 'DEPT-VOTE Account Restored';
        notificationBody = this.getStudentStatusBannerMessage('approved');
        this.syncAccreditationAndEligibilityOnApproval(student, election, actor.fullName, nowIso);
        break;
      case 'revoke':
        account.accountStatus = 'revoked';
        account.latestDecisionReason = reasonClean;
        historyAction = 'revoked';
        notificationTitle = 'DEPT-VOTE Account Revoked';
        notificationBody = `${this.getStudentStatusBannerMessage('revoked')} Reason: ${reasonClean}`;
        break;
    }

    this.appendApprovalHistory({
      studentAccountId: account.id,
      student,
      officerId: actor.id,
      officerName: actor.fullName,
      officerRole: actor.role,
      action: historyAction,
      previousStatus: prevStatus,
      newStatus: account.accountStatus,
      reason: reasonClean || account.latestDecisionReason || 'Officer review completed.',
    });

    this.recordAudit({
      electionId: election.id,
      actorName: actor.fullName,
      actorRole: actor.role,
      action: `student_account.${historyAction}`,
      targetType: 'student_account',
      targetId: account.id,
      details: `${student.matricNumber}: ${prevStatus} -> ${account.accountStatus}. Reason: ${reasonClean || 'Verified against official register.'}`,
    });

    if (notificationBody) {
      await this.dispatchNotification({
        eventType: `student_account_${historyAction}`,
        recipientLabel: student.matricNumber,
        email: account.email,
        title: notificationTitle,
        body: notificationBody,
      });
    }

    return this.buildStudentVerificationRow(student, election);
  }

  /**
   * Deletes a student's login account so the student can re-register again.
   *
   * Security invariants:
   * - Official student register record (`this.students` / `dv_students`) is NEVER deleted.
   * - Submitted ballots and voter participation records (`this.participations` / `dv_voter_participation`)
   *   are NEVER deleted, so re-registering cannot allow duplicate voting.
   * - Plaintext passwords and recovery words are never logged.
   */
  async adminDeleteStudentAccount(
    actor: AuthSessionUser,
    studentId: string,
    input: { reason: string; electionId?: string }
  ): Promise<{
    deleted: true;
    studentId: string;
    matricNumber: string;
    hadVoted: boolean;
    row: StudentVerificationRowView;
  }> {
    if (actor.kind !== 'admin' || !actor.role) {
      throw new DomainError(
        'Forbidden: only authorized Election Committee officers may delete student accounts.',
        403
      );
    }
    if (
      !hasPermission(actor.role, 'approve_students') &&
      !hasPermission(actor.role, 'suspend_student_accounts')
    ) {
      throw new DomainError(
        `Forbidden: role "${actor.role}" lacks permission to delete student accounts.`,
        403
      );
    }

    const student = this.students.find((s) => s.id === studentId);
    if (!student) throw new DomainError('Official student record not found.', 404);
    if (actor.departmentId && student.departmentId !== actor.departmentId) {
      throw new DomainError('Forbidden: student is outside your assigned department scope.', 403);
    }

    const reasonClean = (input.reason ?? '').trim();
    if (reasonClean.length < 6) {
      throw new DomainError(
        'A documented audit reason (at least 6 characters) is required to delete a student account.',
        400
      );
    }

    const accountIdx = this.studentAccounts.findIndex((a) => a.studentId === student.id);
    const localAccount = accountIdx !== -1 ? this.studentAccounts[accountIdx] : null;

    let remoteExists = false;
    if (!localAccount && this.normalizedVotingStore?.hasStudentAccountByStudentId) {
      remoteExists = await this.normalizedVotingStore
        .hasStudentAccountByStudentId(student.id)
        .catch(() => false);
    }

    if (!localAccount && !remoteExists) {
      throw new DomainError('This student does not have a registered account to delete.', 404);
    }

    const prevStatus: StudentAccountStatus = localAccount?.accountStatus ?? 'registered';
    const deletedAccountId = localAccount?.id ?? `remote_${student.id}`;

    const election = this.elections.find((e) => e.id === (input.electionId || this.elections[0]?.id));
    if (!election) throw new DomainError('Election not found.', 404);

    // Remove local login account in memory (rollback if remote delete fails).
    if (localAccount && accountIdx !== -1) {
      this.studentAccounts.splice(accountIdx, 1);
    }
    if (this.normalizedVotingStore?.deleteStudentAccount) {
      try {
        await this.normalizedVotingStore.deleteStudentAccount(localAccount?.id ?? '', student.id);
      } catch (err) {
        if (localAccount && accountIdx !== -1) {
          this.studentAccounts.splice(accountIdx, 0, localAccount);
        }
        if (err instanceof NormalizedStoreError) {
          throw new DomainError(err.message, err.statusCode);
        }
        throw err;
      }
    }

    // Clear any stale login/recovery lockouts so the student can immediately re-register and sign in.
    const normMatric = normalizeMatricNumber(student.matricNumber);
    this.loginFailedBuckets.delete(normMatric);
    if (localAccount) {
      this.loginFailedBuckets.delete(`acct:${localAccount.id}`);
      if (localAccount.email) this.loginFailedBuckets.delete(localAccount.email.toLowerCase());
    }
    if (student.verifiedEmail) {
      this.loginFailedBuckets.delete(student.verifiedEmail.trim().toLowerCase());
    }
    this.recoveryFailedBuckets.delete(`rec:${normMatric}`);

    const hadVoted = this.participations.some(
      (p) => p.electionId === election.id && p.studentId === student.id
    );

    this.appendApprovalHistory({
      studentAccountId: deletedAccountId,
      student,
      officerId: actor.id,
      officerName: actor.fullName,
      officerRole: actor.role,
      action: 'deleted',
      previousStatus: prevStatus,
      newStatus: 'unregistered',
      reason: reasonClean,
    });

    this.recordAudit({
      electionId: election.id,
      actorId: actor.id,
      actorName: actor.fullName,
      actorRole: actor.role,
      action: 'student_account.deleted',
      targetType: 'student_account',
      targetId: deletedAccountId,
      details: `${student.matricNumber}: ${localAccount ? 'login account' : 'orphaned database login account'} deleted (${prevStatus} -> unregistered) so student can re-register. Register record preserved. Prior vote preserved: ${hadVoted ? 'yes' : 'no'}. Reason: ${reasonClean}`,
    });

    this.schedulePersist();

    return {
      deleted: true,
      studentId: student.id,
      matricNumber: student.matricNumber,
      hadVoted,
      row: this.buildStudentVerificationRow(student, election),
    };
  }

  private syncAccreditationAndEligibilityOnApproval(
    student: StudentRecord,
    election: Election,
    officerName: string,
    nowIso: string
  ): void {
    const existingAcc = this.accreditations.find(
      (a) => a.electionId === election.id && a.studentId === student.id
    );
    if (existingAcc) {
      existingAcc.status = 'accredited';
      existingAcc.updatedAt = nowIso;
    } else {
      this.accreditations.push({
        id: `acc_${crypto.randomBytes(5).toString('hex')}`,
        electionId: election.id,
        studentId: student.id,
        status: 'accredited',
        verificationMethod: 'admin_approval',
        accreditedAt: nowIso,
        updatedAt: nowIso,
      });
    }

    const existingElig = this.electionEligibilities.find(
      (ev) => ev.electionId === election.id && ev.studentId === student.id
    );
    const deptOk = election.participatingDepartmentIds.includes(student.departmentId);
    const computedStatus: ElectionEligibilityStatus =
      !student.isEligible || (student.studentStatus ?? 'active') !== 'active'
        ? 'ineligible'
        : !deptOk
          ? 'excluded'
          : 'eligible';
    if (!existingElig) {
      this.electionEligibilities.push({
        electionId: election.id,
        studentId: student.id,
        eligibilityStatus: computedStatus,
        participationStatus: 'not_yet_voted',
        exclusionReason: null,
        evaluatedByName: officerName,
        evaluatedAt: nowIso,
        votedAt: null,
      });
    } else if (existingElig.eligibilityStatus === 'pending_review') {
      existingElig.eligibilityStatus = computedStatus;
      existingElig.evaluatedByName = officerName;
      existingElig.evaluatedAt = nowIso;
    }
  }

  /**
   * Preview Controlled Batch Approval (Section 5).
   * Strictly excludes records with discrepancies, rejected, suspended, revoked, or inactive register status.
   */
  previewBatchStudentApproval(
    actor: AuthSessionUser,
    input?: { studentIds?: string[]; departmentId?: string }
  ): StudentBatchApprovalPreview {
    this.assertAdminPerm(actor, 'batch_approve_students');

    let candidates = this.studentAccounts.filter((acc) => {
      const stu = this.students.find((s) => s.id === acc.studentId);
      if (!stu) return false;
      if (actor.departmentId && stu.departmentId !== actor.departmentId) return false;
      if (input?.departmentId && stu.departmentId !== input.departmentId) return false;
      if (input?.studentIds && input.studentIds.length > 0) {
        return input.studentIds.includes(acc.studentId);
      }
      return acc.accountStatus !== 'approved' && acc.accountStatus !== 'unregistered';
    });

    const eligibleStudents: StudentBatchApprovalPreview['eligibleStudents'] = [];
    const excludedRecords: StudentBatchApprovalPreview['excludedRecords'] = [];
    let discrepancyExcludedCount = 0;
    let ineligibleOrBlockedExcludedCount = 0;
    const deptCountMap = new Map<string, { code: string; name: string; count: number }>();

    for (const acc of candidates) {
      const stu = this.students.find((s) => s.id === acc.studentId)!;
      if (
        acc.accountStatus === 'rejected' ||
        acc.accountStatus === 'suspended' ||
        acc.accountStatus === 'revoked'
      ) {
        ineligibleOrBlockedExcludedCount++;
        excludedRecords.push({
          studentId: stu.id,
          fullName: stu.fullName,
          matricNumber: stu.matricNumber,
          departmentCode: stu.departmentCode,
          reason: `Account status is ${STUDENT_ACCOUNT_STATUS_LABELS[acc.accountStatus]} (excluded from batch approval).`,
        });
        continue;
      }
      if (!stu.isEligible || (stu.studentStatus ?? 'active') !== 'active') {
        ineligibleOrBlockedExcludedCount++;
        excludedRecords.push({
          studentId: stu.id,
          fullName: stu.fullName,
          matricNumber: stu.matricNumber,
          departmentCode: stu.departmentCode,
          reason: 'Student is marked ineligible or inactive in official register.',
        });
        continue;
      }
      if (acc.registerMatchStatus !== 'exact_match' || acc.discrepancies.length > 0) {
        discrepancyExcludedCount++;
        excludedRecords.push({
          studentId: stu.id,
          fullName: stu.fullName,
          matricNumber: stu.matricNumber,
          departmentCode: stu.departmentCode,
          reason: `${acc.discrepancies.length || 1} register discrepancy flag(s) — requires individual manual review.`,
        });
        continue;
      }

      eligibleStudents.push({
        studentId: stu.id,
        fullName: stu.fullName,
        matricNumber: stu.matricNumber,
        departmentCode: stu.departmentCode,
        academicLevel: stu.academicLevel,
        registeredEmailMasked: maskEmail(acc.email),
      });
      const existingDept = deptCountMap.get(stu.departmentCode);
      if (existingDept) {
        existingDept.count++;
      } else {
        deptCountMap.set(stu.departmentCode, {
          code: stu.departmentCode,
          name: stu.departmentName,
          count: 1,
        });
      }
    }

    return {
      totalCandidates: candidates.length,
      exactMatchCount: eligibleStudents.length,
      discrepancyExcludedCount,
      ineligibleOrBlockedExcludedCount,
      departmentsRepresented: Array.from(deptCountMap.values()).sort((a, b) =>
        a.code.localeCompare(b.code)
      ),
      eligibleStudentIds: eligibleStudents.map((e) => e.studentId),
      eligibleStudents,
      excludedRecords,
    };
  }

  /**
   * Execute Controlled Batch Approval for exact-match records ONLY (Section 5).
   * Records officer ID, timestamp, confirmation note, and per-student immutable history entry.
   */
  async executeBatchStudentApproval(
    actor: AuthSessionUser,
    input: {
      studentIds?: string[];
      departmentId?: string;
      confirmReviewed: boolean;
      confirmationNote: string;
    },
    electionId?: string
  ): Promise<{ batch: StudentBatchApprovalRecord; approvedStudentIds: string[]; excludedCount: number }> {
    this.assertAdminPerm(actor, 'batch_approve_students');
    if (!input.confirmReviewed) {
      throw new DomainError('Explicit officer confirmation is required before running batch approval.', 400);
    }

    const election = this.elections.find((e) => e.id === (electionId || this.elections[0]?.id));
    if (!election) throw new DomainError('Election not found.', 404);

    const preview = this.previewBatchStudentApproval(actor, {
      studentIds: input.studentIds,
      departmentId: input.departmentId,
    });
    if (preview.exactMatchCount === 0) {
      throw new DomainError(
        'No exact-match pending student accounts are eligible for batch approval. Discrepancy records must be reviewed individually.',
        400
      );
    }

    const nowIso = this.now().toISOString();
    const batchId = `batch_${crypto.randomBytes(5).toString('hex')}`;
    const note = sanitizePlainText(input.confirmationNote, 400);

    for (const stuId of preview.eligibleStudentIds) {
      const stu = this.students.find((s) => s.id === stuId)!;
      const acc = this.studentAccounts.find((a) => a.studentId === stuId)!;
      const prev = acc.accountStatus;
      acc.accountStatus = 'approved';
      acc.assignedReviewerId = actor.id;
      acc.assignedReviewerName = actor.fullName;
      acc.approvedById = actor.id;
      acc.approvedByName = actor.fullName;
      acc.approvedAt = nowIso;
      acc.latestDecisionReason = `Batch approved (${batchId}): ${note}`;
      acc.updatedAt = nowIso;

      this.syncAccreditationAndEligibilityOnApproval(stu, election, actor.fullName, nowIso);

      this.appendApprovalHistory({
        studentAccountId: acc.id,
        student: stu,
        officerId: actor.id,
        officerName: actor.fullName,
        officerRole: actor.role!,
        action: 'batch_approved',
        previousStatus: prev,
        newStatus: 'approved',
        reason: note,
        batchId,
      });

      await this.dispatchNotification({
        eventType: 'student_account_approved',
        recipientLabel: stu.matricNumber,
        email: acc.email,
        title: 'DEPT-VOTE Account Approved',
        body: this.getStudentStatusBannerMessage('approved'),
      });
    }

    const excludedCount =
      preview.discrepancyExcludedCount + preview.ineligibleOrBlockedExcludedCount;
    const batch: StudentBatchApprovalRecord = {
      id: batchId,
      officerId: actor.id,
      officerName: actor.fullName,
      officerRole: actor.role!,
      totalReviewed: preview.totalCandidates,
      exactMatchCount: preview.exactMatchCount,
      approvedCount: preview.eligibleStudentIds.length,
      excludedCount,
      departmentsRepresented: preview.departmentsRepresented.map((d) => d.code),
      confirmationNote: note,
      createdAt: nowIso,
    };
    this.approvalBatches.unshift(batch);

    this.recordAudit({
      electionId: election.id,
      actorName: actor.fullName,
      actorRole: actor.role!,
      action: 'student_accounts.batch_approved',
      targetType: 'student_approval_batch',
      targetId: batchId,
      details: `Batch approved ${batch.approvedCount} exact-match account(s) across [${batch.departmentsRepresented.join(', ')}]; excluded ${excludedCount} discrepancy/blocked record(s). Note: ${note}`,
    });

    return {
      batch,
      approvedStudentIds: preview.eligibleStudentIds,
      excludedCount,
    };
  }

  /**
   * Officer resolves a student's official register correction request (Section 3 & 4).
   */
  adminResolveCorrectionRequest(
    actor: AuthSessionUser,
    requestId: string,
    input: { decision: 'approved' | 'rejected'; reviewNote: string; applyToRegister?: boolean }
  ): StudentCorrectionRequest {
    this.assertAdminPerm(actor, 'resolve_correction_requests');
    const item = this.correctionRequests.find((r) => r.id === requestId);
    if (!item) throw new DomainError('Correction request not found.', 404);
    if (item.status !== 'pending') {
      throw new DomainError('Correction request has already been resolved.', 409);
    }

    const stu = this.students.find((s) => s.id === item.studentId);
    if (actor.departmentId && stu && stu.departmentId !== actor.departmentId) {
      throw new DomainError('Forbidden: student is outside your assigned department scope.', 403);
    }

    const nowIso = this.now().toISOString();
    item.status = input.decision;
    item.reviewedBy = actor.id;
    item.reviewedByName = actor.fullName;
    item.reviewNote = sanitizePlainText(input.reviewNote, 500);
    item.reviewedAt = nowIso;

    if (input.decision === 'approved' && input.applyToRegister && stu) {
      if (item.fieldName === 'full_name') stu.fullName = item.requestedValue;
      if (item.fieldName === 'email') stu.verifiedEmail = item.requestedValue.toLowerCase();
      if (item.fieldName === 'phone') stu.verifiedPhone = item.requestedValue;
      if (item.fieldName === 'academic_level') {
        const parsed = parseInt(item.requestedValue, 10);
        if ([100, 200, 300, 400, 500, 600].includes(parsed)) {
          stu.academicLevel = parsed;
        }
      }
      // Re-evaluate smart register matching on associated account if still pending
      const acc = this.studentAccounts.find((a) => a.studentId === stu.id);
      if (acc) {
        const rematch = evaluateOfficialRegisterMatch(stu, {
          fullName: acc.submittedSnapshot.fullName,
          departmentId: acc.submittedSnapshot.departmentId,
          academicLevel: acc.submittedSnapshot.academicLevel,
          email: acc.email,
          phone: acc.phone,
        });
        acc.registerMatchStatus = rematch.matchStatus;
        acc.matchLabel = rematch.matchLabel;
        acc.discrepancies = rematch.discrepancies;
        acc.updatedAt = nowIso;
      }
    }

    this.recordAudit({
      actorName: actor.fullName,
      actorRole: actor.role!,
      action: `student_correction.${input.decision}`,
      targetType: 'student_correction_request',
      targetId: item.id,
      details: `${input.decision} correction for ${item.studentMatric} (${item.fieldName}). Applied to register: ${Boolean(input.decision === 'approved' && input.applyToRegister)}. Note: ${item.reviewNote}`,
    });

    const studentAcc = this.studentAccounts.find((a) => a.studentId === item.studentId);
    const recipientEmail = studentAcc?.email ?? stu?.verifiedEmail ?? null;
    const fieldLabel = item.fieldName.replace(/_/g, ' ');
    void this.dispatchNotification({
      eventType: `student_correction_${input.decision}`,
      recipientLabel: item.studentMatric,
      email: recipientEmail,
      title:
        input.decision === 'approved'
          ? 'Profile Correction Request Approved'
          : 'Profile Correction Request Declined',
      body:
        input.decision === 'approved'
          ? `Your correction request for "${fieldLabel}" (${item.studentMatric}) has been approved by the Electoral Committee.${item.reviewNote ? ` Note: ${item.reviewNote}` : ''}`
          : `Your correction request for "${fieldLabel}" (${item.studentMatric}) was declined by the Electoral Committee.${item.reviewNote ? ` Reason: ${item.reviewNote}` : ''}`,
    });

    return item;
  }

  /**
   * Explicitly set election-specific voter eligibility independent of account approval (Section 9).
   * Example: an approved student account (or even an approved candidate!) can be marked excluded/ineligible for a specific election.
   */
  adminSetElectionEligibility(
    actor: AuthSessionUser,
    studentId: string,
    input: { electionId: string; eligibilityStatus: ElectionEligibilityStatus; reason: string }
  ): ElectionAccessCheckResult {
    this.assertAdminPerm(actor, 'approve_students');
    const student = this.students.find((s) => s.id === studentId);
    if (!student) throw new DomainError('Student not found.', 404);
    const election = this.elections.find((e) => e.id === input.electionId);
    if (!election) throw new DomainError('Election not found.', 404);

    const nowIso = this.now().toISOString();
    const existing = this.electionEligibilities.find(
      (ev) => ev.electionId === election.id && ev.studentId === student.id
    );
    const reason = sanitizePlainText(input.reason, 400);
    if (existing) {
      existing.eligibilityStatus = input.eligibilityStatus;
      existing.exclusionReason =
        input.eligibilityStatus === 'excluded' || input.eligibilityStatus === 'ineligible'
          ? reason
          : null;
      existing.evaluatedByName = actor.fullName;
      existing.evaluatedAt = nowIso;
    } else {
      this.electionEligibilities.push({
        electionId: election.id,
        studentId: student.id,
        eligibilityStatus: input.eligibilityStatus,
        participationStatus: this.participations.some(
          (p) => p.electionId === election.id && p.studentId === student.id
        )
          ? 'vote_submitted'
          : 'not_yet_voted',
        exclusionReason:
          input.eligibilityStatus === 'excluded' || input.eligibilityStatus === 'ineligible'
            ? reason
            : null,
        evaluatedByName: actor.fullName,
        evaluatedAt: nowIso,
        votedAt: null,
      });
    }

    this.recordAudit({
      electionId: election.id,
      actorName: actor.fullName,
      actorRole: actor.role!,
      action: 'election_eligibility.updated',
      targetType: 'student',
      targetId: student.id,
      details: `Set election eligibility for ${student.matricNumber} to ${input.eligibilityStatus}. Reason: ${reason}`,
    });

    return this.evaluateElectionAccess(student.id, election.id);
  }

  /** Read-only snapshot of immutable approval history (for security/audit tests). */
  getApprovalHistoryForStudent(studentId: string): ReadonlyArray<StudentApprovalHistoryEntry> {
    return this.approvalHistory.filter((h) => h.studentId === studentId);
  }

  /**
   * Public anonymous ballot receipt verification.
   * Checks ONLY the detached participation registry and returns ZERO voter identity
   * (no name, matric number, student ID, email, or department) and ZERO ballot selections.
   */
  verifyBallotReceipt(rawCode: string, electionId?: string): PublicReceiptVerificationResult {
    const normalized = String(rawCode ?? '')
      .trim()
      .toUpperCase()
      .replace(/\s+/g, '');

    if (!normalized || !/^[A-Z0-9-]{6,40}$/.test(normalized)) {
      throw new DomainError(
        'Enter a valid receipt code (for example: DV-A1B2C3D4E5F60718).',
        400
      );
    }

    const secrecyNotice =
      'Ballot secrecy protected: receipts confirm that participation was recorded without revealing voter identity or any candidate selection.';

    const targetDigest = crypto.createHash('sha256').update(normalized).digest();
    let matched: VoterParticipationRecord | null = null;

    for (const record of this.participations) {
      if (electionId && record.electionId !== electionId) continue;
      const candidateDigest = crypto
        .createHash('sha256')
        .update(record.receiptCode.trim().toUpperCase())
        .digest();
      if (crypto.timingSafeEqual(targetDigest, candidateDigest)) {
        matched = record;
      }
    }

    if (!matched) {
      return {
        verified: false,
        receiptCode: normalized,
        electionId: electionId ?? null,
        electionTitle: null,
        academicSession: null,
        recordedAt: null,
        electionStatus: null,
        message:
          'No recorded ballot receipt matched this code. Check the characters and hyphens, or ensure the correct election is selected.',
        secrecyNotice,
      };
    }

    const election = this.elections.find((e) => e.id === matched.electionId) ?? null;

    return {
      verified: true,
      receiptCode: matched.receiptCode,
      electionId: matched.electionId,
      electionTitle: election?.title ?? 'Faculty Election',
      academicSession: election?.academicSession ?? null,
      recordedAt: coarsenTimestampToBucket(new Date(matched.votedAt)),
      electionStatus: election?.status ?? null,
      message: 'Verified: this receipt code is recorded in the official immutable participation ledger.',
      secrecyNotice,
    };
  }

  /**
   * Public live turnout breakdown by participating Engineering department and academic level.
   * Strictly aggregate participation counts ONLY — ZERO candidate vote tallies and ZERO PII.
   */
  getPublicTurnout(electionId?: string): PublicTurnoutReport {
    const election =
      (electionId ? this.elections.find((e) => e.id === electionId) : undefined) ??
      this.elections[0];
    if (!election) {
      throw new DomainError('No election found.', 404);
    }

    const participatingDeptIds = new Set(election.participatingDepartmentIds);
    const activeDepartments = this.departments.filter(
      (d) => participatingDeptIds.size === 0 || participatingDeptIds.has(d.id)
    );

    const eligibleStudents = this.students.filter(
      (s) => s.isEligible && (participatingDeptIds.size === 0 || participatingDeptIds.has(s.departmentId))
    );
    const approvedStudentIds = new Set(
      this.studentAccounts.filter((a) => a.accountStatus === 'approved').map((a) => a.studentId)
    );
    const accreditedStudentIds = new Set(
      this.accreditations
        .filter((a) => a.electionId === election.id && a.status === 'accredited')
        .map((a) => a.studentId)
    );
    const electionParticipations = this.participations.filter((p) => p.electionId === election.id);

    const calcPct = (voted: number, denom: number): number =>
      denom > 0 ? Number(((voted / denom) * 100).toFixed(1)) : 0;

    const byDepartment = activeDepartments.map((dept) => {
      const deptEligible = eligibleStudents.filter((s) => s.departmentId === dept.id);
      const deptApproved = this.students.filter(
        (s) => s.departmentId === dept.id && approvedStudentIds.has(s.id)
      ).length;
      const deptAccredited = this.students.filter(
        (s) => s.departmentId === dept.id && accreditedStudentIds.has(s.id)
      ).length;
      const deptVoted = electionParticipations.filter((p) => p.departmentId === dept.id).length;
      const denominator = Math.max(deptAccredited, deptApproved, deptEligible.length);
      return {
        departmentId: dept.id,
        departmentCode: dept.code,
        departmentName: dept.name,
        eligibleCount: deptEligible.length,
        approvedAccountsCount: deptApproved,
        accreditedCount: deptAccredited,
        votedCount: deptVoted,
        turnoutPct: calcPct(deptVoted, denominator),
      };
    });

    const levels = [100, 200, 300, 400, 500];
    const byLevel = levels.map((level) => {
      const lvlEligible = eligibleStudents.filter((s) => s.academicLevel === level).length;
      const lvlApproved = this.students.filter(
        (s) => s.academicLevel === level && approvedStudentIds.has(s.id)
      ).length;
      const lvlAccredited = this.students.filter(
        (s) => s.academicLevel === level && accreditedStudentIds.has(s.id)
      ).length;
      const lvlVoted = electionParticipations.filter((p) => p.academicLevel === level).length;
      const denominator = Math.max(lvlAccredited, lvlApproved, lvlEligible);
      return {
        level,
        eligibleCount: lvlEligible,
        accreditedCount: lvlAccredited,
        votedCount: lvlVoted,
        turnoutPct: calcPct(lvlVoted, denominator),
      };
    });

    const totalEligible = eligibleStudents.length;
    const totalApproved = byDepartment.reduce((sum, d) => sum + d.approvedAccountsCount, 0);
    const totalAccredited = byDepartment.reduce((sum, d) => sum + d.accreditedCount, 0);
    const totalVoted = electionParticipations.length;
    const totalDenominator = Math.max(totalAccredited, totalApproved, totalEligible);

    return {
      electionId: election.id,
      electionTitle: election.title,
      academicSession: election.academicSession,
      electionStatus: election.status,
      serverTimeIso: this.now().toISOString(),
      votingOpensAt: election.votingOpensAt,
      votingClosesAt: election.votingClosesAt,
      totals: {
        eligibleCount: totalEligible,
        approvedAccountsCount: totalApproved,
        accreditedCount: totalAccredited,
        votedCount: totalVoted,
        turnoutPct: calcPct(totalVoted, totalDenominator),
      },
      byDepartment,
      byLevel,
      talliesNote:
        election.status === 'published'
          ? 'Official results have been published. View full position-by-position tallies on the Results page.'
          : 'Live participation counts only. Individual candidate vote tallies remain sealed until voting closes and the Electoral Committee publishes official results.',
    };
  }

  /**
   * Authoritative zero-PII ballot receipt verification querying PostgreSQL RPC
   * by SHA-256 hash when normalized persistence is enabled.
   */
  async verifyBallotReceiptAsync(
    rawCode: string,
    electionId?: string
  ): Promise<PublicReceiptVerificationResult> {
    if (!this.normalizedVotingStore) {
      return this.verifyBallotReceipt(rawCode, electionId);
    }
    const normalized = String(rawCode ?? '')
      .trim()
      .toUpperCase()
      .replace(/\s+/g, '');
    if (!/^DV-[A-Z0-9-]{6,32}$/.test(normalized)) {
      return this.verifyBallotReceipt(rawCode, electionId);
    }
    const row = await this.normalizedVotingStore.verifyReceiptByHash(
      hashReceiptCode(normalized),
      electionId
    );
    if (!row) {
      return this.verifyBallotReceipt(rawCode, electionId);
    }
    const election = this.elections.find((e) => e.id === row.electionId);
    return {
      verified: true,
      receiptCode: normalized,
      electionId: row.electionId,
      electionTitle: election?.title ?? 'Faculty Election',
      academicSession: election?.academicSession ?? null,
      recordedAt: row.votedAtBucket,
      electionStatus: election?.status ?? null,
      message: 'Verified: this ballot receipt is recorded as accepted and immutable in the authoritative ledger.',
      secrecyNotice:
        'Verified via SHA-256 hash. Zero student identity or candidate selections are linked or disclosed.',
    };
  }

  /**
   * Authoritative live department & level turnout querying PostgreSQL aggregate RPC
   * (`dv_get_election_turnout`) when normalized persistence is enabled. Zero PII, zero tallies.
   */
  async getPublicTurnoutAsync(electionId?: string): Promise<PublicTurnoutReport> {
    const base = this.getPublicTurnout(electionId);
    if (!this.normalizedVotingStore || !base.electionId) {
      return base;
    }
    const rows = await this.normalizedVotingStore.getElectionTurnout(base.electionId);
    const deptCounts = new Map<string, number>();
    const levelCounts = new Map<number, number>();
    let totalVoted = 0;
    for (const r of rows) {
      deptCounts.set(r.departmentId, (deptCounts.get(r.departmentId) ?? 0) + r.votedCount);
      levelCounts.set(r.academicLevel, (levelCounts.get(r.academicLevel) ?? 0) + r.votedCount);
      totalVoted += r.votedCount;
    }
    const calcPct = (num: number, denom: number) =>
      denom > 0 ? Math.round((num / denom) * 1000) / 10 : 0;

    const byDepartment = base.byDepartment.map((d) => {
      const voted = deptCounts.get(d.departmentId) ?? 0;
      const denom = Math.max(d.accreditedCount, d.approvedAccountsCount, d.eligibleCount);
      return { ...d, votedCount: voted, turnoutPct: calcPct(voted, denom) };
    });
    const byLevel = base.byLevel.map((l) => {
      const voted = levelCounts.get(l.level) ?? 0;
      const denom = Math.max(l.accreditedCount, l.eligibleCount);
      return { ...l, votedCount: voted, turnoutPct: calcPct(voted, denom) };
    });
    const totalDenom = Math.max(
      base.totals.accreditedCount,
      base.totals.approvedAccountsCount,
      base.totals.eligibleCount
    );
    return {
      ...base,
      totals: {
        ...base.totals,
        votedCount: totalVoted,
        turnoutPct: calcPct(totalVoted, totalDenom),
      },
      byDepartment,
      byLevel,
    };
  }

  /**
   * Returns aggregate-only vote tallies from `dv_get_election_tally` RPC.
   * Individual ballot rows or selections are NEVER exposed to admin callers.
   */
  async getAuthoritativeAggregateTally(electionId: string): Promise<TallyAggregateRow[] | null> {
    if (!this.normalizedVotingStore) return null;
    return this.normalizedVotingStore.getElectionTally(electionId);
  }
}

export const electionEngine = new ElectionEngine();
