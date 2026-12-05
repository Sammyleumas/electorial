import crypto from 'node:crypto';
import {
  coarsenTimestampToBucket,
  computeSha256Hex,
  decryptBiometricReference,
  encryptBiometricReference,
  generateOpaqueSessionToken,
  generatePublicCredentialId,
  generateReceiptCode,
  generateVotingAccessCode,
  hashDeviceToken,
  hashOpaqueToken,
  hashPasswordWithSalt,
  hashSecretWithSalt,
  isVotingCodePepperConfigured,
  MissingPepperConfigError,
  normalizeVotingCode,
  scrubCredentialFromText,
  verifyPasswordWithSalt,
  verifySecretWithSalt,
} from './crypto.ts';
import { canTransitionStatus, hasPermission, ROLE_PERMISSIONS } from './rbac.ts';
import {
  BIOMETRIC_PROVIDER_EVALUATION_MATRIX,
  getBiometricProvider,
  type BiometricProvider,
} from './providers/biometric.ts';
import {
  isResendConfigured,
  isTermiiConfigured,
  sendEmailNotification,
  sendSmsNotification,
} from './providers/notifications.ts';
import { isSupabaseConfigured } from './providers/supabase.ts';
import { isSafePhotoReference, sanitizePlainText, sanitizeStringArray, validatePhotoDataUri } from '../shared/sanitize.ts';
import type {
  AccreditationStatus,
  AdminRoleType,
  AdminUserAccount,
  AdminVerificationDashboardPayload,
  Announcement,
  AuditLogEntry,
  AuthSessionUser,
  BallotChoiceType,
  BallotPositionItem,
  BallotSelectionInput,
  BiometricPrivacyNoticeSummary,
  CandidateApplication,
  CandidateApplicationRevision,
  CandidateApplicationStatus,
  CandidateEligibilityCheck,
  CandidateListSnapshot,
  CandidateLockPreview,
  CandidateReviewAction,
  CandidateReviewRecord,
  CredentialAuditEventView,
  Department,
  Election,
  ElectionStatus,
  FacialVerificationOutcome,
  FacialVerificationResultView,
  Faculty,
  IntegrationStatus,
  ManifestoSections,
  ManualVerificationReviewView,
  NotificationItem,
  Phase5SecurityEventView,
  PhotoPosition,
  Position,
  PositionResultSummary,
  PublicCandidateProfile,
  ResultPublicationReport,
  StudentPhase5VerificationState,
  StudentRecord,
  VotingAuthSessionView,
  VotingCredentialMetaView,
  VotingCredentialStatus,
  VotingReceipt,
} from '../shared/types.ts';

// Internal private domain entities (NEVER linked to AnonymousBallot)
interface AccreditationRecord {
  id: string;
  electionId: string;
  studentId: string;
  status: AccreditationStatus;
  ndpaConsentAccepted: boolean;
  ndpaConsentAt: string | null;
  verificationMethod: 'biometric' | 'manual_recovery';
  manualRecoveryReason: string | null;
  accreditedAt: string | null;
  updatedAt: string;
}

interface BiometricReferenceRecord {
  id: string;
  accreditationId: string;
  studentId: string;
  providerName: string;
  providerReferenceToken: string;
  livenessPassed: boolean;
  confidence: number;
  enrolledAt: string;
  retentionExpiresAt: string;
  deletedAt: string | null;
}

interface DeviceCredentialRecord {
  id: string;
  electionId: string;
  studentId: string;
  deviceTokenHash: string;
  deviceLabel: string;
  isActive: boolean;
  revokedReason: string | null;
  registeredAt: string;
}

interface VotingCredentialRecord {
  id: string;
  publicCredentialId?: string;
  electionId: string;
  studentId: string;
  codeHash: string;
  codeSalt: string;
  status?: VotingCredentialStatus;
  isActive: boolean;
  failedAttempts: number;
  lockedUntil: number | null;
  issuedAt: string;
  expiresAt?: string | null;
  lastValidatedAt?: string | null;
  suspendedAt?: string | null;
  suspendedReason?: string | null;
  revokedAt: string | null;
  revokeReason: string | null;
  replacesCredentialId?: string | null;
  replacedByCredentialId?: string | null;
  redeemedAt?: string | null;
  verificationSessionId?: string | null;
  issuanceIdempotencyKey?: string | null;
}

interface FacialSessionInternal {
  id: string;
  sessionReference: string;
  electionId: string;
  studentId: string;
  purpose: 'enrollment' | 'credential_recovery' | 'voting_auth';
  providerName: string;
  providerSessionId: string | null;
  status: FacialVerificationOutcome | 'created';
  privacyNoticeAcknowledged: boolean;
  clientIpHash: string | null;
  createdAt: string;
  expiresAt: string;
  completedAt: string | null;
  consumedForRecovery?: boolean;
}

interface FacialResultInternal extends FacialVerificationResultView {
  electionId: string;
  studentId: string;
  confidence: number;
}

interface ManualReviewInternal extends ManualVerificationReviewView {
  studentId: string;
  departmentId: string;
}

interface VoteDayChallengeInternal {
  id: string;
  electionId: string;
  studentId: string;
  credentialId: string;
  publicCredentialId: string;
  createdAt: string;
  expiresAt: number;
  used: boolean;
  requiresBiometric: boolean;
  manualOverrideActive: boolean;
}

interface VoteAuthSessionInternal {
  id: string;
  tokenHash: string;
  electionId: string;
  studentId: string;
  credentialId: string;
  publicCredentialId: string;
  verificationSessionId: string | null;
  nonce: string;
  authMethod: 'credential_and_biometric' | 'credential_and_manual_override';
  clientIpHash: string | null;
  userAgentHash: string | null;
  issuedAt: string;
  expiresAt: number;
  expiresAtIso: string;
  invalidatedAt: string | null;
  invalidationReason: string | null;
  replayDetected: boolean;
}

interface VotingEntitlementRecord {
  id: string;
  electionId: string;
  studentId: string;
  canVote: boolean;
  biometricVerifiedForVoting: boolean;
  biometricRetryCount: number;
  manualBiometricOverride: boolean;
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
  constructor(message: string, statusCode = 400) {
    super(message);
    this.statusCode = statusCode;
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
  private biometricRefs: BiometricReferenceRecord[] = [];
  private deviceCreds: DeviceCredentialRecord[] = [];
  private votingCreds: VotingCredentialRecord[] = [];
  private entitlements: VotingEntitlementRecord[] = [];
  private participations: VoterParticipationRecord[] = [];

  // Detached anonymous ballot storage
  private anonymousBallots: AnonymousBallotRecord[] = [];
  private ballotSelections: BallotSelectionRecord[] = [];

  // Reconciled reports & publications
  private publications = new Map<string, ResultPublicationReport>();

  private auditLogs: AuditLogEntry[] = [];
  private notifications: NotificationItem[] = [];
  private securityAlerts: SecurityAlert[] = [];

  // In-flight ballot & credential issuance mutexes to serialize simultaneous concurrent hits
  private activeBallotLocks = new Set<string>();
  private activeCredentialLocks = new Set<string>();

  // Phase 5 — Facial Verification, Credential Audit, Recovery & Voting-Day Auth Sessions
  private facialSessions: FacialSessionInternal[] = [];
  private facialResults: FacialResultInternal[] = [];
  private manualReviews: ManualReviewInternal[] = [];
  private credentialEvents: CredentialAuditEventView[] = [];
  private securityEvents: Phase5SecurityEventView[] = [];
  private voteDayChallenges: VoteDayChallengeInternal[] = [];
  private voteAuthSessions: VoteAuthSessionInternal[] = [];
  private verificationRetryState = new Map<
    string,
    { failedAttempts: number; cooldownUntil: number | null; manualReviewApproved: boolean; recoveryAuthorized: boolean }
  >();
  private credentialIdempotencyKeys = new Map<string, { publicCredentialId: string; issuedAt: string }>();

  // First-run admin passcode claim hash (used only when ADMIN_BOOTSTRAP_PASSCODE env var is unset)
  private claimedAdminPasscode: { hash: string; salt: string } | null = null;

  private readonly biometricProvider: BiometricProvider;
  private nowProvider: () => Date;

  constructor(options?: { biometricProvider?: BiometricProvider; nowProvider?: () => Date }) {
    this.biometricProvider = options?.biometricProvider ?? getBiometricProvider();
    this.nowProvider = options?.nowProvider ?? (() => new Date());
    this.seedInitialData();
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
      actorName: input.actorName,
      actorRole: input.actorRole,
      action: input.action,
      targetType: input.targetType,
      targetId: input.targetId ?? null,
      details: scrubCredentialFromText(input.details),
      createdAt: this.now().toISOString(),
    });
  }

  private recordSecurityEvent(input: {
    electionId?: string | null;
    severity: Phase5SecurityEventView['severity'];
    category: string;
    actorLabel?: string | null;
    actorRole?: string | null;
    summary: string;
  }): void {
    const cleanSummary = scrubCredentialFromText(input.summary);
    this.securityEvents.unshift({
      id: `sec_${crypto.randomUUID().slice(0, 8)}`,
      electionId: input.electionId ?? null,
      severity: input.severity,
      category: input.category,
      actorLabel: input.actorLabel ?? null,
      actorRole: input.actorRole ?? null,
      summary: cleanSummary,
      createdAt: this.now().toISOString(),
    });
    if (input.severity === 'high' || input.severity === 'critical' || input.severity === 'warning') {
      this.recordAlert(
        input.severity === 'warning' ? 'warning' : 'high',
        input.category,
        cleanSummary
      );
    }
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
      try {
        const res = await sendEmailNotification({
          to: input.email,
          subject: `[DEPT-VOTE] ${input.title}`,
          text: input.body,
        });
        status = res.status;
      } catch (err) {
        console.error('[DEPT-VOTE Email Dispatch Error]', err);
        status = 'failed';
      }
      this.notifications.unshift({
        id: `ntf_${crypto.randomUUID().slice(0, 8)}`,
        channel: 'email',
        eventType: input.eventType,
        recipientLabel: input.email,
        title: input.title,
        body: input.body,
        deliveryStatus: status,
        createdAt,
      });
    }

    if (input.phone) {
      let status: NotificationItem['deliveryStatus'] = 'failed';
      try {
        const res = await sendSmsNotification({
          to: input.phone,
          message: `${input.title}: ${input.body.slice(0, 140)}`,
        });
        status = res.status;
      } catch (err) {
        console.error('[DEPT-VOTE SMS Dispatch Error]', err);
        status = 'failed';
      }
      this.notifications.unshift({
        id: `ntf_${crypto.randomUUID().slice(0, 8)}`,
        channel: 'sms',
        eventType: input.eventType,
        recipientLabel: input.phone,
        title: input.title,
        body: input.body,
        deliveryStatus: status,
        createdAt,
      });
    }
  }

  // ==========================================================================
  // SEED DATA — Realistic NUESA Faculty of Engineering
  // ==========================================================================
  private seedInitialData(): void {
    const facId = 'fac_eng';
    this.faculties = [
      {
        id: facId,
        code: 'ENG',
        name: 'Faculty of Engineering',
        tagline: 'Towards Indigenous Technological Advancement.',
        description:
          'The Nigerian Universities Engineering Students Association (NUESA) Faculty Chapter coordinates academic representation, technical innovation projects, student welfare, and transparent democratic governance across five accredited engineering departments.',
        deanName: 'Prof. Adebayo O. Ogunleye, FNSE',
      },
    ];

    this.departments = [
      { id: 'dept_cve', facultyId: facId, code: 'CVE', name: 'Civil Engineering', hodName: 'Dr. Chinedu Okeke', description: 'Structural design, geotechnical engineering, highway systems, water resources, and sustainable construction.' },
      { id: 'dept_mee', facultyId: facId, code: 'MEE', name: 'Mechanical Engineering', hodName: 'Dr. Ibrahim Musa', description: 'Thermodynamics, manufacturing processes, robotics, materials science, and energy systems.' },
      { id: 'dept_eee', facultyId: facId, code: 'EEE', name: 'Electrical & Electronics Engineering', hodName: 'Prof. Funmilayo Adeyemi', description: 'Power systems, control engineering, telecommunications, and power electronics.' },
      { id: 'dept_cpe', facultyId: facId, code: 'CPE', name: 'Computer Engineering', hodName: 'Dr. Tunde Bakare', description: 'Embedded systems, digital hardware design, computer networks, and software engineering.' },
      { id: 'dept_che', facultyId: facId, code: 'CHE', name: 'Chemical Engineering', hodName: 'Dr. Ngozi Nwosu', description: 'Process design, reaction kinetics, biochemical systems, and industrial environmental engineering.' },
    ];

    const seedStudentsRaw: Array<[string, string, string, number, string, string]> = [
      ['ENG/2021/CPE/001', 'Amina Yusuf', 'dept_cpe', 500, 'amina.yusuf@nuesa.edu.ng', '+2348031000001'],
      ['ENG/2021/EEE/002', 'Chukwudi Okafor', 'dept_eee', 500, 'chukwudi.okafor@nuesa.edu.ng', '+2348031000002'],
      ['ENG/2022/CVE/003', 'Temitope Adewale', 'dept_cve', 400, 'temitope.adewale@nuesa.edu.ng', '+2348031000003'],
      ['ENG/2022/MEE/004', 'Sadiq Bello', 'dept_mee', 400, 'sadiq.bello@nuesa.edu.ng', '+2348031000004'],
      ['ENG/2022/CHE/005', 'Nneka Eze', 'dept_che', 400, 'nneka.eze@nuesa.edu.ng', '+2348031000005'],
      ['ENG/2022/CPE/006', 'Oluwaseun Balogun', 'dept_cpe', 400, 'seun.balogun@nuesa.edu.ng', '+2348031000006'],
      ['ENG/2022/EEE/007', 'Fatima Abdullahi', 'dept_eee', 400, 'fatima.abdullahi@nuesa.edu.ng', '+2348031000007'],
      ['ENG/2023/MEE/008', 'Daniel Udoh', 'dept_mee', 300, 'daniel.udoh@nuesa.edu.ng', '+2348031000008'],
      ['ENG/2023/CVE/009', 'Zainab Lawal', 'dept_cve', 300, 'zainab.lawal@nuesa.edu.ng', '+2348031000009'],
      ['ENG/2023/CHE/010', 'Emeka Nwankwo', 'dept_che', 300, 'emeka.nwankwo@nuesa.edu.ng', '+2348031000010'],
      ['ENG/2023/CPE/011', 'Grace Oladipo', 'dept_cpe', 300, 'grace.oladipo@nuesa.edu.ng', '+2348031000011'],
      ['ENG/2023/EEE/012', 'Yusuf Danjuma', 'dept_eee', 300, 'yusuf.danjuma@nuesa.edu.ng', '+2348031000012'],
      ['ENG/2024/CVE/013', 'Ifeoma Obi', 'dept_cve', 200, 'ifeoma.obi@nuesa.edu.ng', '+2348031000013'],
      ['ENG/2024/MEE/014', 'Tobi Fashola', 'dept_mee', 200, 'tobi.fashola@nuesa.edu.ng', '+2348031000014'],
      ['ENG/2024/CHE/015', 'Halima Sani', 'dept_che', 200, 'halima.sani@nuesa.edu.ng', '+2348031000015'],
      ['ENG/2024/CPE/016', 'Samuel Akpan', 'dept_cpe', 200, 'samuel.akpan@nuesa.edu.ng', '+2348031000016'],
      ['ENG/2024/EEE/017', 'Blessing Ogbonna', 'dept_eee', 200, 'blessing.ogbonna@nuesa.edu.ng', '+2348031000017'],
      ['ENG/2025/CVE/018', 'Kelechi Nnaji', 'dept_cve', 100, 'kelechi.nnaji@nuesa.edu.ng', '+2348031000018'],
      ['ENG/2025/MEE/019', 'Mariam Aliyu', 'dept_mee', 100, 'mariam.aliyu@nuesa.edu.ng', '+2348031000019'],
      ['ENG/2025/CPE/020', 'David Ogunbiyi', 'dept_cpe', 100, 'david.ogunbiyi@nuesa.edu.ng', '+2348031000020'],
      ['ENG/2021/CVE/021', 'Babatunde Ajayi', 'dept_cve', 500, 'babatunde.ajayi@nuesa.edu.ng', '+2348031000021'],
      ['ENG/2021/MEE/022', 'Chidinma Umeh', 'dept_mee', 500, 'chidinma.umeh@nuesa.edu.ng', '+2348031000022'],
      ['ENG/2021/CHE/023', 'Kabiru Garba', 'dept_che', 500, 'kabiru.garba@nuesa.edu.ng', '+2348031000023'],
      ['ENG/2022/CPE/024', 'Esther Adebisi', 'dept_cpe', 400, 'esther.adebisi@nuesa.edu.ng', '+2348031000024'],
      ['ENG/2023/EEE/025', 'Peter Ibeh', 'dept_eee', 300, 'peter.ibeh@nuesa.edu.ng', '+2348031000025'],
    ];

    this.students = seedStudentsRaw.map(([matric, name, deptId, level, email, phone], idx) => {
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
    });

    this.adminUsers = [
      {
        id: 'adm_chair',
        fullName: 'Engr. Dr. Folake Olawale',
        email: 'chairperson@nuesa.edu.ng',
        role: 'election_chairperson',
        departmentId: null,
        departmentName: 'All Departments',
        isActive: true,
      },
      {
        id: 'adm_super',
        fullName: 'Mustapha Suleiman',
        email: 'superadmin@nuesa.edu.ng',
        role: 'super_admin',
        departmentId: null,
        departmentName: 'All Departments',
        isActive: true,
      },
      {
        id: 'adm_reg',
        fullName: 'Chioma Nwachukwu',
        email: 'registration@nuesa.edu.ng',
        role: 'registration_officer',
        departmentId: 'dept_cpe',
        departmentName: 'Computer Engineering',
        isActive: true,
      },
      {
        id: 'adm_cand',
        fullName: 'Adekunle Ojo',
        email: 'candidates@nuesa.edu.ng',
        role: 'candidate_officer',
        departmentId: null,
        departmentName: 'All Departments',
        isActive: true,
      },
      {
        id: 'adm_tech',
        fullName: 'Haruna Yakubu',
        email: 'technical@nuesa.edu.ng',
        role: 'technical_officer',
        departmentId: null,
        departmentName: 'All Departments',
        isActive: true,
      },
      {
        id: 'adm_res',
        fullName: 'Nkechi Onwuama',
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
        'Annual faculty-wide executive election for the Nigerian Universities Engineering Students Association (NUESA), open to all verified undergraduate students across the five participating engineering departments.',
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
      candidateRegOpensAt: new Date(nowMs - 14 * day).toISOString(),
      candidateRegClosesAt: new Date(nowMs + 7 * day).toISOString(),
      candidateApprovalDeadlineAt: new Date(nowMs + 8 * day).toISOString(),
      accreditationOpensAt: new Date(nowMs - 3 * day).toISOString(),
      accreditationClosesAt: new Date(nowMs + 5 * day).toISOString(),
      votingOpensAt: new Date(nowMs - 1 * day).toISOString(),
      votingClosesAt: new Date(nowMs + 10 * day).toISOString(),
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
        autoPublishApprovedCandidates: false,
        maxCandidatePhotoKb: 2048,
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
      { id: 'pos_welfare', electionId: activeElectionId, title: 'Director of Technical Innovation', description: 'Unfilled position (0 approved candidates) — automatically omitted from ballot.', displayOrder: 7, minLevel: 200 },
    ];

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

    // Pre-accredit 8 sample students for realistic dashboard metrics
    for (let i = 0; i < 8; i++) {
      const stu = this.students[i];
      const accId = `acc_seed_${i + 1}`;
      this.accreditations.push({
        id: accId,
        electionId: activeElectionId,
        studentId: stu.id,
        status: 'accredited',
        ndpaConsentAccepted: true,
        ndpaConsentAt: new Date(nowMs - 2 * day).toISOString(),
        verificationMethod: 'biometric',
        manualRecoveryReason: null,
        accreditedAt: new Date(nowMs - 2 * day).toISOString(),
        updatedAt: new Date(nowMs - 2 * day).toISOString(),
      });
      this.biometricRefs.push({
        id: `bio_seed_${i + 1}`,
        accreditationId: accId,
        studentId: stu.id,
        providerName: 'sandbox_interface',
        providerReferenceToken: encryptBiometricReference(`bio_sbx_seeded_${i + 1}`),
        livenessPassed: true,
        confidence: 0.986,
        enrolledAt: new Date(nowMs - 2 * day).toISOString(),
        retentionExpiresAt: new Date(nowMs + 40 * day).toISOString(),
        deletedAt: null,
      });
      if (isVotingCodePepperConfigured()) {
        const code = generateVotingAccessCode();
        const { hash, salt } = hashSecretWithSalt(normalizeVotingCode(code));
        const pubCredId = `CRD-2026-SEED0${i + 1}`;
        this.votingCreds.push({
          id: `vc_seed_${i + 1}`,
          publicCredentialId: pubCredId,
          electionId: activeElectionId,
          studentId: stu.id,
          codeHash: hash,
          codeSalt: salt,
          status: 'active',
          isActive: true,
          failedAttempts: 0,
          lockedUntil: null,
          issuedAt: new Date(nowMs - 2 * day).toISOString(),
          expiresAt: null,
          lastValidatedAt: null,
          revokedAt: null,
          revokeReason: null,
        });
        this.credentialEvents.push({
          id: `cev_seed_${i + 1}`,
          eventType: 'issued',
          publicCredentialId: pubCredId,
          studentMatric: stu.matricNumber,
          departmentCode: stu.departmentCode,
          actorLabel: stu.fullName,
          actorRole: 'student',
          details: 'Initial seeded voting credential issued (stored as salted scrypt hash only).',
          createdAt: new Date(nowMs - 2 * day).toISOString(),
        });
      }
      this.entitlements.push({
        id: `ent_seed_${i + 1}`,
        electionId: activeElectionId,
        studentId: stu.id,
        canVote: true,
        biometricVerifiedForVoting: false,
        biometricRetryCount: 0,
        manualBiometricOverride: false,
        votingAuthUnlockedAt: null,
        consumedAt: null,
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
        body: 'All bonafide undergraduate students across Civil, Mechanical, Electrical & Electronics, Computer, and Chemical Engineering are advised to verify their matriculation numbers and complete biometric accreditation before the announced deadline. Unique voting access codes are issued strictly during the open accreditation window.',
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
    return {
      supabaseConfigured: isSupabaseConfigured(),
      resendConfigured: isResendConfigured(),
      termiiConfigured: isTermiiConfigured(),
      biometricProvider: this.biometricProvider.name,
      biometricConfigured: this.biometricProvider.isLiveConfigured,
      votingCodePepperConfigured: isVotingCodePepperConfigured(),
      adminPasscodeConfigured: Boolean(process.env.ADMIN_BOOTSTRAP_PASSCODE?.trim()),
      adminClaimed: Boolean(this.claimedAdminPasscode),
      serverTimeIso: this.now().toISOString(),
    };
  }

  private assertVotingCodePepperConfigured(): void {
    if (!isVotingCodePepperConfigured()) {
      throw new MissingPepperConfigError();
    }
  }

  // ==========================================================================
  // AUTHENTICATION (Admin Bootstrap Claim, Admin Login, Student/Candidate Login)
  // ==========================================================================
  claimAdminPasscode(passcode: string): { claimed: boolean } {
    if (process.env.ADMIN_BOOTSTRAP_PASSCODE?.trim()) {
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

  authenticateAdmin(email: string, passcode: string): AuthSessionUser {
    const normalizedEmail = email.trim().toLowerCase();
    const account = this.adminUsers.find(
      (a) => a.email.toLowerCase() === normalizedEmail && a.isActive
    );
    if (!account) {
      throw new DomainError('Invalid officer credentials.', 401);
    }

    const envPasscode = process.env.ADMIN_BOOTSTRAP_PASSCODE?.trim();
    if (envPasscode) {
      const a = Buffer.from(passcode, 'utf8');
      const b = Buffer.from(envPasscode, 'utf8');
      if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
        this.recordAlert('warning', 'admin_auth', `Failed login attempt for officer ${normalizedEmail}.`);
        throw new DomainError('Invalid officer credentials.', 401);
      }
    } else if (this.claimedAdminPasscode) {
      if (!verifyPasswordWithSalt(passcode, this.claimedAdminPasscode.hash, this.claimedAdminPasscode.salt)) {
        this.recordAlert('warning', 'admin_auth', `Failed login attempt for officer ${normalizedEmail}.`);
        throw new DomainError('Invalid officer credentials.', 401);
      }
    } else {
      throw new DomainError('No admin passcode is set yet. Complete the first-run setup form first.', 412);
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
    const announcements = this.announcements.filter((a) => a.isPublished);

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
  // STUDENT ACCREDITATION & CRYPTOGRAPHIC VOTING ACCESS CODE ENGINE
  // ==========================================================================
  getStudentPortalState(studentId: string, electionId?: string) {
    const student = this.students.find((s) => s.id === studentId);
    if (!student) throw new DomainError('Student record not found.', 404);
    const election = this.elections.find((e) => e.id === (electionId || this.elections[0]?.id));
    if (!election) throw new DomainError('Election not found.', 404);

    const acc = this.accreditations.find(
      (a) => a.electionId === election.id && a.studentId === student.id
    );
    const bio = acc
      ? this.biometricRefs.find((b) => b.accreditationId === acc.id && !b.deletedAt)
      : undefined;
    const device = this.deviceCreds.find(
      (d) => d.electionId === election.id && d.studentId === student.id && d.isActive
    );
    const entitlement = this.entitlements.find(
      (en) => en.electionId === election.id && en.studentId === student.id
    );
    const participation = this.participations.find(
      (p) => p.electionId === election.id && p.studentId === student.id
    );
    const cred = this.votingCreds.find(
      (vc) => vc.electionId === election.id && vc.studentId === student.id && vc.isActive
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

    return {
      student,
      election,
      serverTimeIso: this.now().toISOString(),
      accreditation: {
        status: (acc?.status ?? 'not_accredited') as AccreditationStatus,
        ndpaConsentAccepted: acc?.ndpaConsentAccepted ?? false,
        verificationMethod: acc?.verificationMethod ?? null,
        accreditedAt: acc?.accreditedAt ?? null,
        biometricEnrolled: Boolean(bio),
        biometricProvider: bio?.providerName ?? this.biometricProvider.name,
        biometricRetentionExpiresAt: bio?.retentionExpiresAt ?? null,
      },
      device: device
        ? { registered: true, deviceLabel: device.deviceLabel, registeredAt: device.registeredAt }
        : { registered: false, deviceLabel: null, registeredAt: null },
      votingCredential: {
        issued: Boolean(cred),
        issuedAt: cred?.issuedAt ?? null,
        isLocked: Boolean(cred?.lockedUntil && cred.lockedUntil > this.now().getTime()),
        lockedUntilIso: cred?.lockedUntil ? new Date(cred.lockedUntil).toISOString() : null,
        failedAttempts: cred?.failedAttempts ?? 0,
      },
      voting: {
        canVote: Boolean(entitlement?.canVote && !entitlement?.consumedAt),
        ballotUnlocked: Boolean(entitlement?.votingAuthUnlockedAt && !entitlement?.consumedAt),
        manualBiometricOverride: Boolean(entitlement?.manualBiometricOverride),
        hasVoted: Boolean(participation),
        receipt,
      },
    };
  }

  async completeStudentAccreditation(input: {
    studentId: string;
    electionId: string;
    ndpaConsentAccepted: boolean;
    livenessCaptureToken: string;
    deviceLabel: string;
    deviceFingerprint: string;
  }): Promise<{
    accreditationStatus: AccreditationStatus;
    votingAccessCode: string; // Shown ONCE, never stored in plaintext!
    biometricMode: 'live' | 'sandbox';
    message: string;
  }> {
    this.assertVotingCodePepperConfigured();
    const election = this.elections.find((e) => e.id === input.electionId);
    if (!election) throw new DomainError('Election not found.', 404);

    if (election.status !== 'accreditation_open') {
      throw new DomainError(
        `Accreditation is closed. Current election status: ${election.status.replace(/_/g, ' ')}.`,
        403
      );
    }

    const now = this.now();
    if (now < new Date(election.accreditationOpensAt) || now > new Date(election.accreditationClosesAt)) {
      throw new DomainError(
        'Accreditation deadline has passed according to trusted server time. New voting access codes are blocked.',
        403
      );
    }

    const student = this.students.find((s) => s.id === input.studentId);
    if (!student || !student.isEligible) {
      throw new DomainError('Student is not eligible in the official faculty register.', 403);
    }
    if (!election.participatingDepartmentIds.includes(student.departmentId)) {
      throw new DomainError('Your department is not listed as participating in this election.', 403);
    }

    if (!input.ndpaConsentAccepted) {
      throw new DomainError('Explicit NDPA biometric privacy consent is required before enrollment.', 400);
    }

    // Prevent duplicate accreditation for the same student and election
    const existingAcc = this.accreditations.find(
      (a) => a.electionId === election.id && a.studentId === student.id && a.status === 'accredited'
    );
    if (existingAcc) {
      throw new DomainError(
        'Duplicate accreditation blocked: you are already accredited for this election. Request an audited code recovery from a Registration Officer if you lost your voting code.',
        409
      );
    }

    // Specialist biometric enrollment + liveness via abstraction
    const enroll = await this.biometricProvider.enrollFace({
      studentId: student.id,
      captureToken: input.livenessCaptureToken,
    });
    if (!enroll.success || !enroll.referenceToken) {
      this.recordAlert(
        'warning',
        'biometric_enrollment',
        `Liveness/enrollment failed for ${student.matricNumber} (${student.departmentCode}).`
      );
      throw new DomainError(enroll.message, 422);
    }

    const nowIso = now.toISOString();
    const accId = `acc_${crypto.randomUUID().slice(0, 8)}`;
    const accRecord: AccreditationRecord = {
      id: accId,
      electionId: election.id,
      studentId: student.id,
      status: 'accredited',
      ndpaConsentAccepted: true,
      ndpaConsentAt: nowIso,
      verificationMethod: 'biometric',
      manualRecoveryReason: null,
      accreditedAt: nowIso,
      updatedAt: nowIso,
    };
    this.accreditations = this.accreditations.filter(
      (a) => !(a.electionId === election.id && a.studentId === student.id)
    );
    this.accreditations.push(accRecord);

    const retentionDate = new Date(
      now.getTime() + election.settings.biometricRetentionDays * 24 * 60 * 60 * 1000
    ).toISOString();
    this.biometricRefs.push({
      id: `bio_${crypto.randomUUID().slice(0, 8)}`,
      accreditationId: accId,
      studentId: student.id,
      providerName: enroll.providerName,
      providerReferenceToken: enroll.referenceToken,
      livenessPassed: enroll.livenessPassed,
      confidence: enroll.confidence,
      enrolledAt: nowIso,
      retentionExpiresAt: retentionDate,
      deletedAt: null,
    });

    // Register trusted device hash
    const deviceHash = hashDeviceToken(input.deviceFingerprint);
    this.deviceCreds.forEach((d) => {
      if (d.electionId === election.id && d.studentId === student.id) d.isActive = false;
    });
    this.deviceCreds.push({
      id: `dev_${crypto.randomUUID().slice(0, 8)}`,
      electionId: election.id,
      studentId: student.id,
      deviceTokenHash: deviceHash,
      deviceLabel: input.deviceLabel,
      isActive: true,
      revokedReason: null,
      registeredAt: nowIso,
    });

    // Issue unique cryptographically secure access code — store HASH ONLY
    const plainCode = this.issueUniqueHashedVotingCode(election.id, student.id);

    // Activate entitlement
    this.entitlements = this.entitlements.filter(
      (en) => !(en.electionId === election.id && en.studentId === student.id)
    );
    this.entitlements.push({
      id: `ent_${crypto.randomUUID().slice(0, 8)}`,
      electionId: election.id,
      studentId: student.id,
      canVote: true,
      biometricVerifiedForVoting: false,
      biometricRetryCount: 0,
      manualBiometricOverride: false,
      votingAuthUnlockedAt: null,
      consumedAt: null,
    });

    this.recordAudit({
      electionId: election.id,
      actorName: student.fullName,
      actorRole: 'student',
      action: 'accreditation.completed',
      targetType: 'accreditation',
      targetId: accId,
      details: `Accredited ${student.matricNumber} (${student.departmentCode}) via ${enroll.providerName}; hashed voting code issued.`,
    });

    await this.dispatchNotification({
      eventType: 'accreditation_confirmed',
      recipientLabel: student.matricNumber,
      email: student.verifiedEmail,
      phone: student.verifiedPhone,
      title: 'Voter Accreditation Confirmed',
      body: `You are accredited for ${election.title}. Keep your unique voting access code confidential for voting day.`,
    });

    return {
      accreditationStatus: 'accredited',
      votingAccessCode: plainCode,
      biometricMode: enroll.mode,
      message:
        'Accreditation complete. Copy and store your unique voting access code now—it is stored only as a cryptographic hash and cannot be viewed again.',
    };
  }

  private issueUniqueHashedVotingCode(electionId: string, studentId: string): string {
    for (let attempt = 0; attempt < 10; attempt++) {
      const code = generateVotingAccessCode();
      const normalized = normalizeVotingCode(code);
      const { hash, salt } = hashSecretWithSalt(normalized);
      const collision = this.votingCreds.some(
        (vc) => vc.electionId === electionId && vc.codeHash === hash
      );
      if (!collision) {
        this.votingCreds.push({
          id: `vc_${crypto.randomUUID().slice(0, 8)}`,
          electionId,
          studentId,
          codeHash: hash,
          codeSalt: salt,
          isActive: true,
          failedAttempts: 0,
          lockedUntil: null,
          issuedAt: this.now().toISOString(),
          revokedAt: null,
          revokeReason: null,
        });
        return code;
      }
    }
    throw new DomainError('Unable to allocate unique voting code. Please retry.', 500);
  }

  // ==========================================================================
  // VOTING-DAY AUTHENTICATION & AUTO-TYPED ATOMIC BALLOT ENGINE
  // ==========================================================================
  async authenticateForBallot(input: {
    studentId: string;
    electionId: string;
    votingCode: string;
    livenessCaptureToken: string;
    deviceFingerprint: string;
  }): Promise<{ unlocked: boolean; ballot: BallotPositionItem[]; warnings: string[] }> {
    this.assertVotingCodePepperConfigured();
    const election = this.elections.find((e) => e.id === input.electionId);
    if (!election) throw new DomainError('Election not found.', 404);
    if (election.status !== 'voting_open') {
      throw new DomainError('Voting is not currently open according to trusted server status.', 403);
    }

    const now = this.now();
    if (now < new Date(election.votingOpensAt) || now > new Date(election.votingClosesAt)) {
      throw new DomainError('Current server time is outside the official voting window.', 403);
    }

    const acc = this.accreditations.find(
      (a) => a.electionId === election.id && a.studentId === input.studentId
    );
    if (!acc || acc.status !== 'accredited') {
      throw new DomainError('You must hold an active Accredited status to enter the ballot booth.', 403);
    }

    const entitlement = this.entitlements.find(
      (en) => en.electionId === election.id && en.studentId === input.studentId
    );
    if (!entitlement || !entitlement.canVote) {
      throw new DomainError('Voting entitlement is not active for your account.', 403);
    }
    if (entitlement.consumedAt) {
      throw new DomainError('You have already submitted your ballot for this election.', 409);
    }

    // Verify voting access code bound strictly to THIS student & election (rate-limited)
    const cred = this.votingCreds.find(
      (vc) => vc.electionId === election.id && vc.studentId === input.studentId && vc.isActive
    );
    if (!cred) {
      throw new DomainError('No active voting access code found. Contact a Registration Officer.', 403);
    }
    if (cred.lockedUntil && cred.lockedUntil > now.getTime()) {
      const waitSec = Math.ceil((cred.lockedUntil - now.getTime()) / 1000);
      throw new DomainError(
        `Too many invalid voting code attempts. Locked for ${waitSec}s to prevent brute-force guessing.`,
        429
      );
    }

    const normalizedCode = normalizeVotingCode(input.votingCode);
    const codeValid = verifySecretWithSalt(normalizedCode, cred.codeHash, cred.codeSalt);
    if (!codeValid) {
      cred.failedAttempts += 1;
      if (cred.failedAttempts >= election.settings.maxCodeAttempts) {
        cred.lockedUntil = now.getTime() + 15 * 60 * 1000;
        this.recordAlert(
          'high',
          'code_rate_limit',
          `Voting access code locked after ${cred.failedAttempts} failed attempts (studentId: ${input.studentId}).`
        );
        throw new DomainError(
          'Maximum invalid code attempts reached. Account temporarily locked for 15 minutes.',
          429
        );
      }
      throw new DomainError(
        `Invalid voting access code for this account (${election.settings.maxCodeAttempts - cred.failedAttempts} attempts remaining).`,
        401
      );
    }
    cred.failedAttempts = 0;
    cred.lockedUntil = null;

    // Device security check (secondary layer; device change flags warning or requires recovery)
    const warnings: string[] = [];
    const activeDevice = this.deviceCreds.find(
      (d) => d.electionId === election.id && d.studentId === input.studentId && d.isActive
    );
    const incomingHash = hashDeviceToken(input.deviceFingerprint);
    if (election.settings.requireDeviceBinding && activeDevice && activeDevice.deviceTokenHash !== incomingHash) {
      this.recordAlert(
        'warning',
        'device_mismatch',
        `Unrecognized device detected during voting authentication for studentId ${input.studentId}.`
      );
      throw new DomainError(
        'Unrecognized device detected. Because device security is enabled, ask a Technical Officer to approve an audited Device Recovery before voting from this device.',
        403
      );
    }

    // Live facial verification (unless authorized manual recovery override exists)
    if (election.settings.requireBiometricVoting && !entitlement.manualBiometricOverride) {
      if (entitlement.biometricRetryCount >= election.settings.maxBiometricRetries) {
        throw new DomainError(
          'Facial verification retry limit reached. Please request an audited Manual Identity Recovery from a Technical Officer.',
          403
        );
      }
      const bioRef = this.biometricRefs.find(
        (b) => b.accreditationId === acc.id && !b.deletedAt
      );
      if (!bioRef) {
        throw new DomainError(
          'No enrolled biometric reference found. Request Manual Identity Recovery from a Technical Officer.',
          403
        );
      }
      const verify = await this.biometricProvider.verifyFace({
        studentId: input.studentId,
        referenceToken: bioRef.providerReferenceToken,
        captureToken: input.livenessCaptureToken,
      });
      if (!verify.success || !verify.matched || !verify.livenessPassed) {
        entitlement.biometricRetryCount += 1;
        this.recordAlert(
          'warning',
          'biometric_voting_failed',
          `Voting facial verification failed (attempt ${entitlement.biometricRetryCount}/${election.settings.maxBiometricRetries}).`
        );
        throw new DomainError(verify.message, 401);
      }
      entitlement.biometricVerifiedForVoting = true;
    } else if (entitlement.manualBiometricOverride) {
      warnings.push('Authenticated using Committee-authorized Manual Identity Recovery.');
    }

    entitlement.votingAuthUnlockedAt = now.toISOString();
    return {
      unlocked: true,
      ballot: this.buildDynamicBallot(election.id),
      warnings,
    };
  }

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
   * Atomic, idempotent ballot submission with strict identity-to-ballot detachment.
   * Prevents duplicate votes across retries and simultaneous concurrent requests.
   */
  async submitBallot(input: {
    studentId: string;
    electionId: string;
    idempotencyKey: string;
    selections: BallotSelectionInput[];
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

      if (election.status !== 'voting_open') {
        throw new DomainError('Voting has closed. No further ballots can be accepted.', 403);
      }

      const entitlement = this.entitlements.find(
        (en) => en.electionId === election.id && en.studentId === student.id
      );
      if (!entitlement || !entitlement.canVote || !entitlement.votingAuthUnlockedAt) {
        throw new DomainError('Complete voting-day authentication before submitting a ballot.', 403);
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

      // ---- ATOMIC COMMIT: 1. Mark participation (no selections!) ----
      const now = this.now();
      const nowIso = now.toISOString();
      const receiptCode = generateReceiptCode();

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

      // ---- ATOMIC COMMIT: 2. Detached anonymous ballot (ZERO voter identity!) ----
      const ballotId = crypto.randomUUID();
      this.anonymousBallots.push(
        Object.freeze({
          id: ballotId,
          electionId: election.id,
          submittedBucketAt: coarsenTimestampToBucket(now),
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
    if (student.matricNumber.toUpperCase() !== payload.matricNumber.trim().toUpperCase()) {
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
          const maxBytes = (election.settings.maxCandidatePhotoKb ?? 2048) * 1024;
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
      if (cleanPlans.length < 1) {
        throw new DomainError('Add at least one proposed initiative / action plan before submission.', 400);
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
    const election = this.elections.find((e) => e.id === (electionId || this.elections[0]?.id));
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

    // NOTICE: ZERO candidate vote standings or live tallies are ever included here!
    return {
      election,
      allElections: this.elections,
      faculties: this.faculties,
      departments: this.departments,
      metrics: {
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
          scopedAcc.length > 0
            ? Number(((scopedParts.length / scopedAcc.length) * 100).toFixed(1))
            : 0,
      },
      byDepartment,
      byLevel,
      positions,
      securityAlerts: this.securityAlerts.slice(0, 12),
      recentAuditLogs: this.auditLogs.slice(0, 12),
      integrations: this.getIntegrationStatus(),
    };
  }

  getAdminStudents(
    actor: AuthSessionUser,
    filters: { electionId?: string; departmentId?: string; level?: number; q?: string }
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
        const acc = this.accreditations.find(
          (a) => a.electionId === electionId && a.studentId === s.id
        );
        const voted = this.participations.some(
          (p) => p.electionId === electionId && p.studentId === s.id
        );
        return {
          ...s,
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
      if (existingMatrics.has(matricNumber)) errors.push('Duplicate matriculation number (already in register)');
      if (seenInFile.has(matricNumber)) errors.push('Duplicate matriculation number inside uploaded CSV');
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
      const autoPublish = Boolean(election.settings.autoPublishApprovedCandidates);
      const existing = this.candidates.find((c) => c.applicationId === app.id);
      if (!existing) {
        const order =
          this.candidates.filter((c) => c.electionId === app.electionId && c.positionId === app.positionId).length + 1;
        const candId = `cand_${crypto.randomUUID().slice(0, 8)}`;
        this.candidates.push({
          id: candId,
          electionId: app.electionId,
          positionId: app.positionId,
          applicationId: app.id,
          studentId: app.studentId,
          ballotOrder: order,
          // Separate operation: approved candidates stay unpublished until explicitly published unless policy enables auto-publish
          isPublished: autoPublish,
          approvedAt: nowIso,
        });
        app.isPublished = autoPublish;
        app.publishedCandidateId = candId;
      } else {
        app.isPublished = existing.isPublished;
        app.publishedCandidateId = existing.id;
      }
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

    return this.projectApplicationForAdmin(app, true);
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
        if (!a.proposedPlans || a.proposedPlans.length === 0) missing.push('Proposed initiatives');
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

  updateElection(
    actor: AuthSessionUser,
    electionId: string,
    patch: Omit<Partial<Election>, 'settings'> & { settings?: Partial<Election['settings']> }
  ): Election {
    this.assertAdminPerm(actor, 'manage_elections');
    const election = this.elections.find((e) => e.id === electionId);
    if (!election) throw new DomainError('Election not found.', 404);

    if (patch.title !== undefined) election.title = patch.title;
    if (patch.academicSession !== undefined) election.academicSession = patch.academicSession;
    if (patch.description !== undefined) election.description = patch.description;
    if (patch.guidelines !== undefined) election.guidelines = patch.guidelines;
    if (patch.eligibilityRules !== undefined) election.eligibilityRules = patch.eligibilityRules;
    if (patch.candidateRegOpensAt !== undefined) election.candidateRegOpensAt = patch.candidateRegOpensAt;
    if (patch.candidateRegClosesAt !== undefined) election.candidateRegClosesAt = patch.candidateRegClosesAt;
    if (patch.accreditationOpensAt !== undefined) election.accreditationOpensAt = patch.accreditationOpensAt;
    if (patch.accreditationClosesAt !== undefined) election.accreditationClosesAt = patch.accreditationClosesAt;
    if (patch.votingOpensAt !== undefined) election.votingOpensAt = patch.votingOpensAt;
    if (patch.votingClosesAt !== undefined) election.votingClosesAt = patch.votingClosesAt;
    if (patch.participatingDepartmentIds !== undefined) {
      election.participatingDepartmentIds = patch.participatingDepartmentIds;
    }
    if (patch.settings) {
      election.settings = { ...election.settings, ...patch.settings };
    }

    this.recordAudit({
      electionId,
      actorName: actor.fullName,
      actorRole: actor.role!,
      action: 'election.updated',
      targetType: 'election',
      targetId: electionId,
      details: `Updated election schedule/settings (allowAbstention=${election.settings.allowAbstention}).`,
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

  createAnnouncement(
    actor: AuthSessionUser,
    input: { electionId: string; title: string; category: string; body: string }
  ): Announcement {
    this.assertAdminPerm(actor, 'manage_announcements');
    const ann: Announcement = {
      id: `ann_${crypto.randomUUID().slice(0, 8)}`,
      electionId: input.electionId,
      title: input.title,
      category: input.category,
      body: input.body,
      isPublished: true,
      publishedAt: this.now().toISOString(),
      authorLabel: actor.fullName,
    };
    this.announcements.unshift(ann);
    this.recordAudit({
      electionId: input.electionId,
      actorName: actor.fullName,
      actorRole: actor.role!,
      action: 'announcement.published',
      targetType: 'announcement',
      targetId: ann.id,
      details: `Published announcement: "${ann.title}".`,
    });
    return ann;
  }

  // ---- AUDITED RECOVERY ACTIONS (Voting Code, Device, Manual Biometric) ----
  async recoverVotingCode(
    actor: AuthSessionUser,
    input: { electionId: string; studentId: string; reason: string }
  ): Promise<{ newVotingAccessCode: string }> {
    this.assertAdminPerm(actor, 'recover_voting_code');
    this.assertVotingCodePepperConfigured();
    const student = this.students.find((s) => s.id === input.studentId);
    if (!student) throw new DomainError('Student not found.', 404);
    if (actor.departmentId && student.departmentId !== actor.departmentId) {
      throw new DomainError('Student is outside your assigned department scope.', 403);
    }

    const acc = this.accreditations.find(
      (a) => a.electionId === input.electionId && a.studentId === student.id && a.status === 'accredited'
    );
    if (!acc) throw new DomainError('Student must be accredited before a voting code can be re-issued.', 400);

    // Revoke all old voting codes immediately
    const nowIso = this.now().toISOString();
    this.votingCreds.forEach((vc) => {
      if (vc.electionId === input.electionId && vc.studentId === student.id && vc.isActive) {
        vc.isActive = false;
        vc.revokedAt = nowIso;
        vc.revokeReason = input.reason;
      }
    });

    const replacement = this.issueUniqueHashedVotingCode(input.electionId, student.id);
    this.recordAudit({
      electionId: input.electionId,
      actorName: actor.fullName,
      actorRole: actor.role!,
      action: 'voting_code.recovered',
      targetType: 'student',
      targetId: student.id,
      details: `Revoked previous voting code and issued replacement for ${student.matricNumber}. Reason: ${input.reason}`,
    });

    await this.dispatchNotification({
      eventType: 'voting_code_recovered',
      recipientLabel: student.matricNumber,
      email: student.verifiedEmail,
      phone: student.verifiedPhone,
      title: 'Replacement Voting Access Code Issued',
      body: `Your previous voting access code has been invalidated after authorized recovery. Reason recorded: ${input.reason}.`,
    });

    return { newVotingAccessCode: replacement };
  }

  recoverStudentDevice(
    actor: AuthSessionUser,
    input: { electionId: string; studentId: string; reason: string }
  ): { reset: boolean } {
    this.assertAdminPerm(actor, 'recover_device');
    const student = this.students.find((s) => s.id === input.studentId);
    if (!student) throw new DomainError('Student not found.', 404);

    this.deviceCreds.forEach((d) => {
      if (d.electionId === input.electionId && d.studentId === student.id && d.isActive) {
        d.isActive = false;
        d.revokedReason = input.reason;
      }
    });

    this.recordAudit({
      electionId: input.electionId,
      actorName: actor.fullName,
      actorRole: actor.role!,
      action: 'device.recovered',
      targetType: 'student',
      targetId: student.id,
      details: `Cleared registered device binding for ${student.matricNumber}. Reason: ${input.reason}`,
    });
    return { reset: true };
  }

  authorizeManualBiometricRecovery(
    actor: AuthSessionUser,
    input: { electionId: string; studentId: string; reason: string }
  ): { authorized: boolean } {
    this.assertAdminPerm(actor, 'manual_biometric_recovery');
    const student = this.students.find((s) => s.id === input.studentId);
    if (!student) throw new DomainError('Student not found.', 404);

    const entitlement = this.entitlements.find(
      (en) => en.electionId === input.electionId && en.studentId === student.id
    );
    if (!entitlement) {
      throw new DomainError('Student must be accredited before authorizing manual voting-day recovery.', 400);
    }

    entitlement.manualBiometricOverride = true;
    entitlement.biometricRetryCount = 0;

    this.recordAudit({
      electionId: input.electionId,
      actorName: actor.fullName,
      actorRole: actor.role!,
      action: 'biometric.manual_recovery_authorized',
      targetType: 'student',
      targetId: student.id,
      details: `Authorized manual identity verification override for ${student.matricNumber}. Reason: ${input.reason}`,
    });
    return { authorized: true };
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
      actorName: actor.fullName,
      actorRole: actor.role!,
      action: 'results.verified',
      targetType: 'result_publication',
      targetId: electionId,
      details: `Verified reconciled tally (${report.totalAnonymousBallots} ballots, hash ${report.reconciliationHash.slice(0, 12)}…).`,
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
      actorName: actor.fullName,
      actorRole: actor.role!,
      action: 'results.published',
      targetType: 'result_publication',
      targetId: electionId,
      details: `Authorized official public publication of results for ${election.title}.`,
    });

    await this.dispatchNotification({
      eventType: 'results_published',
      recipientLabel: 'All Accredited Students',
      title: `Official Results Published — ${election.title}`,
      body: `Verified election results for ${election.title} are now published on the DEPT-VOTE Results page.`,
    });

    return report;
  }

  exportResultsCsv(actor: AuthSessionUser, electionId: string): string {
    this.assertAdminPerm(actor, 'export_reports');
    const report = this.getOrComputeAdminResults(actor, electionId);
    const lines: string[] = [
      ['Position', 'Ballot Mode', 'Candidate', 'Department', 'Votes / YES', 'NO', 'Abstentions', 'Percentage (%)', 'Outcome']
        .map(escapeCsvCell)
        .join(','),
    ];
    for (const pos of report.positions) {
      for (const e of pos.entries) {
        lines.push(
          [
            pos.positionTitle,
            pos.ballotMode,
            e.displayName,
            e.departmentCode,
            pos.ballotMode === 'uncontested' ? e.yesCount : e.voteCount,
            pos.ballotMode === 'uncontested' ? e.noCount : '',
            pos.abstentionCount,
            e.percentage.toFixed(2),
            e.outcome.toUpperCase(),
          ]
            .map(escapeCsvCell)
            .join(',')
        );
      }
    }
    return '\uFEFF' + lines.join('\r\n');
  }

  getAdminAuditLogs(actor: AuthSessionUser): AuditLogEntry[] {
    this.assertAdminPerm(actor, 'view_audit_logs');
    return this.auditLogs;
  }

  getAdminRoles(actor: AuthSessionUser): AdminUserAccount[] {
    this.assertAdminPerm(actor, 'view_dashboard');
    return this.adminUsers;
  }

  getNotifications(actor: AuthSessionUser): NotificationItem[] {
    if (actor.kind === 'admin') {
      return this.notifications.slice(0, 50);
    }
    return this.notifications
      .filter(
        (n) =>
          n.recipientLabel === actor.matricNumber ||
          n.recipientLabel === actor.email ||
          n.recipientLabel === 'All Accredited Students'
      )
      .slice(0, 30);
  }

  purgeExpiredBiometrics(actor: AuthSessionUser): { purgedCount: number } {
    this.assertAdminPerm(actor, 'manage_system');
    const nowIso = this.now().toISOString();
    let count = 0;
    for (const ref of this.biometricRefs) {
      if (!ref.deletedAt && ref.retentionExpiresAt <= nowIso) {
        ref.deletedAt = nowIso;
        count++;
      }
    }
    this.recordAudit({
      actorName: actor.fullName,
      actorRole: actor.role!,
      action: 'biometrics.retention_purge',
      targetType: 'biometric_references',
      details: `Executed NDPA biometric retention sweep (${count} expired reference token(s) deleted).`,
    });
    return { purgedCount: count };
  }

  // ==========================================================================
  // PHASE 5 — FACIAL VERIFICATION, CREDENTIAL ENGINE, RECOVERY & AUTH GATE
  // ==========================================================================

  private getRetryBucket(electionId: string, studentId: string) {
    const key = `${electionId}:${studentId}`;
    let bucket = this.verificationRetryState.get(key);
    if (!bucket) {
      bucket = {
        failedAttempts: 0,
        cooldownUntil: null,
        manualReviewApproved: false,
        recoveryAuthorized: false,
      };
      this.verificationRetryState.set(key, bucket);
    }
    return bucket;
  }

  private resolveCredentialStatus(vc: VotingCredentialRecord): VotingCredentialStatus {
    if (vc.status) {
      if (vc.status === 'active' && vc.expiresAt && new Date(vc.expiresAt).getTime() <= this.now().getTime()) {
        return 'expired';
      }
      return vc.status;
    }
    if (vc.redeemedAt) return 'redeemed';
    if (vc.revokedAt) return 'revoked';
    if (!vc.isActive) return 'revoked';
    return 'active';
  }

  private toCredentialMetaView(vc: VotingCredentialRecord): VotingCredentialMetaView {
    const replaces = vc.replacesCredentialId
      ? this.votingCreds.find((x) => x.id === vc.replacesCredentialId)?.publicCredentialId ?? null
      : null;
    const replacedBy = vc.replacedByCredentialId
      ? this.votingCreds.find((x) => x.id === vc.replacedByCredentialId)?.publicCredentialId ?? null
      : null;
    return {
      publicCredentialId: vc.publicCredentialId ?? `CRD-${vc.id.toUpperCase()}`,
      electionId: vc.electionId,
      status: this.resolveCredentialStatus(vc),
      issuedAt: vc.issuedAt,
      expiresAt: vc.expiresAt ?? null,
      lastValidatedAt: vc.lastValidatedAt ?? null,
      suspendedAt: vc.suspendedAt ?? null,
      suspendedReason: vc.suspendedReason ?? null,
      revokedAt: vc.revokedAt,
      revokedReason: vc.revokeReason,
      replacesPublicCredentialId: replaces,
      replacedByPublicCredentialId: replacedBy,
      redeemedAt: vc.redeemedAt ?? null,
      failedAttempts: vc.failedAttempts,
      cooldownUntilIso:
        vc.lockedUntil && vc.lockedUntil > this.now().getTime()
          ? new Date(vc.lockedUntil).toISOString()
          : null,
    };
  }

  private buildPrivacyNotice(election: Election): BiometricPrivacyNoticeSummary {
    return {
      version: 'NDPA-2023-BIO-v1.0',
      purpose:
        'Prevent impersonation and duplicate voting by confirming one-to-one identity during voter credential issuance, credential recovery, and election-day authentication.',
      dataProcessed:
        'A live camera capture session for passive/active liveness detection and one-to-one facial template comparison. DEPT-VOTE does not store raw facial photographs in general student tables or public storage buckets.',
      providerDisplayName: this.biometricProvider.displayName,
      providerMode: this.biometricProvider.providerMode,
      retentionPolicy:
        'Only an AES-256-GCM encrypted opaque provider reference token is stored by DEPT-VOTE, strictly isolated from public candidate profiles and anonymous ballots.',
      processingRegion: this.biometricProvider.processingRegion,
      accessControl:
        'Restricted strictly to automated backend verification services. Election officers cannot browse raw facial images, facial templates, or plaintext voting credentials.',
      retentionDays: election.settings.biometricRetentionDays,
      deletionGuidance:
        'Enrolled biometric references are scheduled for deletion after the retention period. You may also request deletion/revocation from this verification page or through the Faculty Election Committee.',
      alternativeProcess:
        'Students who cannot complete facial verification or experience technical issues will not be permanently excluded automatically. Submit an Authorized Manual Verification Review request for Election Committee assessment.',
      legalAuthorizationNote:
        'Acknowledging this notice confirms you have read how facial verification works. Production biometric processing additionally requires formal Engineering Faculty Election Authority sign-off, a completed NDPA 2023 DPIA, and an executed vendor Data Processing Agreement (DPA).',
    };
  }

  private async safeNotify(input: {
    eventType: string;
    recipientLabel: string;
    email: string | null;
    phone: string | null;
    title: string;
    body: string;
  }): Promise<void> {
    try {
      await this.dispatchNotification({
        ...input,
        body: scrubCredentialFromText(input.body),
      });
    } catch {
      // Never allow notification provider failure to corrupt verification or credential transactions
    }
  }

  /**
   * Register-only accreditation step (no biometrics, no voting credential issued).
   * Lets an eligible student complete accreditation first before entering Phase 5 verification.
   */
  async registerStudentAccreditationOnly(
    studentId: string,
    electionId: string
  ): Promise<{ accreditationStatus: AccreditationStatus; accreditedAt: string; message: string }> {
    const election = this.elections.find((e) => e.id === electionId);
    if (!election) throw new DomainError('Election not found.', 404);
    if (election.status !== 'accreditation_open') {
      throw new DomainError(
        `Accreditation is currently closed (${election.status.replace(/_/g, ' ')}).`,
        403
      );
    }
    const now = this.now();
    if (now < new Date(election.accreditationOpensAt) || now > new Date(election.accreditationClosesAt)) {
      throw new DomainError('Accreditation window is not active according to trusted server time.', 403);
    }
    const student = this.students.find((s) => s.id === studentId);
    if (!student || !student.isEligible) {
      throw new DomainError('Student is not eligible in the official Engineering Faculty register.', 403);
    }
    if (!election.participatingDepartmentIds.includes(student.departmentId)) {
      throw new DomainError('Your department is not participating in this election.', 403);
    }
    const existing = this.accreditations.find(
      (a) => a.electionId === election.id && a.studentId === student.id
    );
    if (existing?.status === 'accredited') {
      return {
        accreditationStatus: 'accredited',
        accreditedAt: existing.accreditedAt ?? existing.updatedAt,
        message: 'You are already accredited. Proceed to facial verification to obtain your voting credential.',
      };
    }
    if (existing && (existing.status === 'suspended' || existing.status === 'revoked')) {
      throw new DomainError(
        `Your accreditation status is ${existing.status}. Contact the Election Committee for review.`,
        403
      );
    }

    const nowIso = now.toISOString();
    const accId = `acc_${crypto.randomUUID().slice(0, 8)}`;
    this.accreditations = this.accreditations.filter(
      (a) => !(a.electionId === election.id && a.studentId === student.id)
    );
    this.accreditations.push({
      id: accId,
      electionId: election.id,
      studentId: student.id,
      status: 'accredited',
      ndpaConsentAccepted: false,
      ndpaConsentAt: null,
      verificationMethod: 'biometric',
      manualRecoveryReason: null,
      accreditedAt: nowIso,
      updatedAt: nowIso,
    });

    this.recordAudit({
      electionId: election.id,
      actorName: student.fullName,
      actorRole: 'student',
      action: 'accreditation.register_verified',
      targetType: 'accreditation',
      targetId: accId,
      details: `Completed register accreditation for ${student.matricNumber} (${student.departmentCode}). Facial verification pending.`,
    });

    await this.safeNotify({
      eventType: 'facial_verification_required',
      recipientLabel: student.matricNumber,
      email: student.verifiedEmail,
      phone: student.verifiedPhone,
      title: 'Accreditation Completed — Facial Verification Required',
      body: `Your student accreditation for ${election.title} is complete. Complete facial identity verification in the Student Portal before receiving a voting credential.`,
    });

    return {
      accreditationStatus: 'accredited',
      accreditedAt: nowIso,
      message: 'Accreditation completed. Proceed to /student-portal/verification for facial identity verification.',
    };
  }

  /** Step 1 server-side eligibility gate before any facial verification session opens. */
  private evaluatePhase5EligibilityGate(student: StudentRecord | undefined, election: Election) {
    const reasons: string[] = [];
    if (!student) {
      return { allowed: false, accreditationStatus: 'not_accredited' as AccreditationStatus, accreditedAt: null, reasons: ['Student record not found in the official faculty register.'] };
    }
    if (!student.isEligible) {
      reasons.push('Student is marked ineligible in the official Engineering Faculty register.');
    }
    if (!election.participatingDepartmentIds.includes(student.departmentId)) {
      reasons.push('Student department is not participating in the active election.');
    }
    const acc = this.accreditations.find(
      (a) => a.electionId === election.id && a.studentId === student.id
    );
    const accStatus: AccreditationStatus = acc?.status ?? 'not_accredited';
    if (!acc || accStatus === 'not_accredited' || accStatus === 'pending_verification') {
      reasons.push('Completed student accreditation is required before facial verification.');
    } else if (accStatus === 'suspended' || accStatus === 'revoked' || accStatus === 'rejected') {
      reasons.push(`Accreditation has been ${accStatus}. Contact the Election Committee.`);
    }
    if (election.status === 'draft' || election.status === 'published' || election.status === 'voting_closed' || election.status === 'results_under_review' || election.status === 'results_verified') {
      reasons.push(`Election phase (${election.status.replace(/_/g, ' ')}) does not allow verification.`);
    }
    return {
      allowed: reasons.length === 0,
      accreditationStatus: accStatus,
      accreditedAt: acc?.accreditedAt ?? null,
      reasons,
    };
  }

  getStudentPhase5VerificationState(
    studentId: string,
    electionId?: string
  ): StudentPhase5VerificationState {
    const student = this.students.find((s) => s.id === studentId);
    if (!student) throw new DomainError('Student record not found.', 404);
    const election = this.elections.find((e) => e.id === (electionId || this.elections[0]?.id));
    if (!election) throw new DomainError('Election not found.', 404);

    const gate = this.evaluatePhase5EligibilityGate(student, election);
    const acc = this.accreditations.find(
      (a) => a.electionId === election.id && a.studentId === student.id
    );
    const bio = acc
      ? this.biometricRefs.find((b) => b.accreditationId === acc.id && !b.deletedAt)
      : undefined;
    const retry = this.getRetryBucket(election.id, student.id);
    const entitlement = this.entitlements.find(
      (en) => en.electionId === election.id && en.studentId === student.id
    );
    const manualApproved = Boolean(retry.manualReviewApproved || entitlement?.manualBiometricOverride);

    const nowMs = this.now().getTime();
    const activeSession = this.facialSessions.find(
      (s) =>
        s.electionId === election.id &&
        s.studentId === student.id &&
        s.status === 'created' &&
        new Date(s.expiresAt).getTime() > nowMs
    );
    const history: FacialVerificationResultView[] = this.facialResults
      .filter((r) => r.electionId === election.id && r.studentId === student.id)
      .slice(0, 15)
      .map(({ electionId: _e, studentId: _s, confidence: _c, ...safe }) => safe);
    const pendingReview =
      this.manualReviews.find(
        (m) => m.electionId === election.id && m.studentId === student.id && m.status === 'pending'
      ) ?? null;

    const studentCreds = this.votingCreds
      .filter((vc) => vc.electionId === election.id && vc.studentId === student.id)
      .sort((a, b) => b.issuedAt.localeCompare(a.issuedAt));
    const activeCred = studentCreds.find((vc) => {
      const st = this.resolveCredentialStatus(vc);
      return st === 'active' || st === 'issued';
    });

    let verStatus: FacialVerificationOutcome | 'not_started' = 'not_started';
    if (bio && bio.livenessPassed) {
      verStatus = 'verified';
    } else if (manualApproved) {
      verStatus = 'verified';
    } else if (pendingReview) {
      verStatus = 'requires_manual_review';
    } else if (history[0]) {
      verStatus = history[0].overallStatus;
    }

    const pepperConfigured = isVotingCodePepperConfigured();
    const canIssue =
      pepperConfigured &&
      gate.allowed &&
      !activeCred &&
      (!election.settings.requireBiometricAccreditation || Boolean(bio?.livenessPassed) || manualApproved);

    return {
      student: {
        fullName: student.fullName,
        matricNumber: student.matricNumber,
        departmentCode: student.departmentCode,
        departmentName: student.departmentName,
        academicLevel: student.academicLevel,
        isEligible: student.isEligible,
      },
      election: {
        id: election.id,
        title: election.title,
        academicSession: election.academicSession,
        status: election.status,
        accreditationClosesAt: election.accreditationClosesAt,
        votingOpensAt: election.votingOpensAt,
        votingClosesAt: election.votingClosesAt,
        requireBiometricAccreditation: election.settings.requireBiometricAccreditation,
        requireBiometricVoting: election.settings.requireBiometricVoting,
        maxBiometricRetries: election.settings.maxBiometricRetries,
        maxCodeAttempts: election.settings.maxCodeAttempts,
        biometricRetentionDays: election.settings.biometricRetentionDays,
      },
      serverTimeIso: this.now().toISOString(),
      eligibilityGate: gate,
      provider: {
        name: this.biometricProvider.name,
        displayName: this.biometricProvider.displayName,
        isLiveConfigured: this.biometricProvider.isLiveConfigured,
        mode: this.biometricProvider.providerMode,
        processingRegion: this.biometricProvider.processingRegion,
      },
      privacyNotice: this.buildPrivacyNotice(election),
      verification: {
        status: verStatus,
        enrolled: Boolean(bio),
        enrolledAt: bio?.enrolledAt ?? null,
        retentionExpiresAt: bio?.retentionExpiresAt ?? null,
        manualReviewApproved: manualApproved,
        recoveryAuthorizedByOfficer: retry.recoveryAuthorized,
        failedAttempts: retry.failedAttempts,
        maxAttempts: election.settings.maxBiometricRetries,
        cooldownUntilIso:
          retry.cooldownUntil && retry.cooldownUntil > nowMs
            ? new Date(retry.cooldownUntil).toISOString()
            : null,
        activeSessionId: activeSession?.id ?? null,
        activeSessionReference: activeSession?.sessionReference ?? null,
        activeSessionExpiresAt: activeSession?.expiresAt ?? null,
        latestResult: history[0] ?? null,
        history,
        pendingManualReview: pendingReview
          ? {
              id: pendingReview.id,
              electionId: pendingReview.electionId,
              studentMatric: pendingReview.studentMatric,
              studentName: pendingReview.studentName,
              departmentCode: pendingReview.departmentCode,
              academicLevel: pendingReview.academicLevel,
              reason: pendingReview.reason,
              status: pendingReview.status,
              reviewedBy: pendingReview.reviewedBy,
              reviewedRole: pendingReview.reviewedRole,
              reviewReason: pendingReview.reviewReason,
              reviewedAt: pendingReview.reviewedAt,
              createdAt: pendingReview.createdAt,
            }
          : null,
      },
      credential: {
        serviceConfigured: pepperConfigured,
        hasActive: Boolean(activeCred),
        canIssue,
        active: activeCred ? this.toCredentialMetaView(activeCred) : null,
        history: studentCreds.map((vc) => this.toCredentialMetaView(vc)),
      },
    };
  }

  async createFacialVerificationSession(
    studentId: string,
    input: {
      electionId: string;
      purpose: 'enrollment' | 'credential_recovery' | 'voting_auth';
      privacyNoticeAcknowledged: boolean;
      clientIp?: string;
    }
  ): Promise<{
    sessionId: string;
    sessionReference: string;
    purpose: 'enrollment' | 'credential_recovery' | 'voting_auth';
    providerName: string;
    providerMode: StudentPhase5VerificationState['provider']['mode'];
    status: FacialVerificationOutcome | 'created';
    expiresAt: string;
    message: string;
  }> {
    const election = this.elections.find((e) => e.id === input.electionId);
    if (!election) throw new DomainError('Election not found.', 404);
    const student = this.students.find((s) => s.id === studentId);
    const gate = this.evaluatePhase5EligibilityGate(student, election);
    if (!gate.allowed || !student) {
      throw new DomainError(gate.reasons[0] || 'You are not eligible to start facial verification.', 403);
    }
    if (!input.privacyNoticeAcknowledged) {
      throw new DomainError('Biometric privacy notice acknowledgement is required before starting capture.', 400);
    }

    const nowMs = this.now().getTime();
    const retry = this.getRetryBucket(election.id, student.id);
    if (retry.cooldownUntil && retry.cooldownUntil > nowMs) {
      const waitSec = Math.ceil((retry.cooldownUntil - nowMs) / 1000);
      throw new DomainError(
        `Too many failed verification attempts. Temporary cooldown active (${waitSec}s remaining), or request Manual Verification Review.`,
        429
      );
    }

    // Expire any stale open sessions for this student to prevent multiple concurrent capture sessions
    for (const s of this.facialSessions) {
      if (s.electionId === election.id && s.studentId === student.id && s.status === 'created') {
        s.status = 'expired';
      }
    }

    const init = await this.biometricProvider.createEnrollmentSession({
      subjectId: student.id,
      purpose: input.purpose,
      ttlSeconds: 300,
    });

    const sessionId = `fvs_${crypto.randomUUID().slice(0, 10)}`;
    const sessionRef = `VER-2026-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
    const nowIso = this.now().toISOString();
    const expiresAt = init.success
      ? new Date(nowMs + 5 * 60 * 1000).toISOString()
      : nowIso;

    this.facialSessions.unshift({
      id: sessionId,
      sessionReference: sessionRef,
      electionId: election.id,
      studentId: student.id,
      purpose: input.purpose,
      providerName: init.providerName,
      providerSessionId: init.providerSessionId,
      status: init.success ? 'created' : 'provider_unavailable',
      privacyNoticeAcknowledged: true,
      clientIpHash: input.clientIp ? hashOpaqueToken(input.clientIp) : null,
      createdAt: nowIso,
      expiresAt,
      completedAt: init.success ? null : nowIso,
    });

    if (!init.success) {
      this.recordSecurityEvent({
        electionId: election.id,
        severity: 'warning',
        category: 'biometric_provider_unavailable',
        actorLabel: student.matricNumber,
        actorRole: 'student',
        summary: `Facial verification session (${input.purpose}) unavailable for ${student.matricNumber}: provider ${init.providerName} not configured or offline.`,
      });
      return {
        sessionId,
        sessionReference: sessionRef,
        purpose: input.purpose,
        providerName: init.providerName,
        providerMode: init.mode,
        status: 'provider_unavailable',
        expiresAt,
        message: init.message,
      };
    }

    this.recordAudit({
      electionId: election.id,
      actorName: student.fullName,
      actorRole: 'student',
      action: 'verification.session_created',
      targetType: 'facial_verification_session',
      targetId: sessionId,
      details: `Started ${input.purpose} facial verification session ${sessionRef} via ${init.providerName} (${init.mode}).`,
    });

    return {
      sessionId,
      sessionReference: sessionRef,
      purpose: input.purpose,
      providerName: init.providerName,
      providerMode: init.mode,
      status: 'created',
      expiresAt,
      message: init.message,
    };
  }

  async submitFacialVerificationCapture(
    studentId: string,
    input: { sessionId: string; captureToken: string; clientIp?: string }
  ): Promise<FacialVerificationResultView> {
    const session = this.facialSessions.find((s) => s.id === input.sessionId);
    if (!session) throw new DomainError('Verification session not found.', 404);
    if (session.studentId !== studentId) {
      throw new DomainError('You are not authorized to submit a capture for this session.', 403);
    }

    const election = this.elections.find((e) => e.id === session.electionId);
    const student = this.students.find((s) => s.id === studentId);
    if (!election || !student) throw new DomainError('Election or student record not found.', 404);

    const gate = this.evaluatePhase5EligibilityGate(student, election);
    if (!gate.allowed) {
      throw new DomainError(gate.reasons[0] || 'Student is not eligible for verification.', 403);
    }

    if (session.status !== 'created') {
      throw new DomainError(
        `Verification session ${session.sessionReference} is already finalized (${session.status.replace(/_/g, ' ')}). Start a new session.`,
        409
      );
    }

    const now = this.now();
    const nowIso = now.toISOString();
    if (now.getTime() > new Date(session.expiresAt).getTime()) {
      session.status = 'expired';
      session.completedAt = nowIso;
      throw new DomainError('Verification session has expired. Please start a fresh session.', 410);
    }

    const retry = this.getRetryBucket(election.id, student.id);
    if (retry.cooldownUntil && retry.cooldownUntil > now.getTime()) {
      throw new DomainError('Temporary verification cooldown is active. Please wait before retrying.', 429);
    }

    const acc = this.accreditations.find(
      (a) => a.electionId === election.id && a.studentId === student.id && a.status === 'accredited'
    );
    if (!acc) throw new DomainError('Active accreditation record not found.', 403);

    const existingBio = this.biometricRefs.find(
      (b) => b.accreditationId === acc.id && !b.deletedAt
    );

    let overallStatus: FacialVerificationOutcome = 'failed';
    let livenessOutcome: FacialVerificationResultView['livenessOutcome'] = 'failed';
    let matchOutcome: FacialVerificationResultView['matchOutcome'] = 'not_applicable';
    let failureCategory: string | null = null;
    let providerResultRef: string | null = null;
    let confidence = 0;
    let message = '';

    if (session.purpose === 'enrollment') {
      const enroll = await this.biometricProvider.enrollFace({
        studentId: student.id,
        captureToken: input.captureToken,
        providerSessionId: session.providerSessionId,
      });
      overallStatus = enroll.outcome;
      providerResultRef = enroll.providerResultRef;
      confidence = enroll.confidence;
      failureCategory = enroll.failureCategory;
      message = enroll.message;
      livenessOutcome =
        enroll.outcome === 'provider_unavailable'
          ? 'unavailable'
          : enroll.livenessPassed
            ? 'passed'
            : 'failed';
      matchOutcome = enroll.success
        ? 'enrolled'
        : enroll.outcome === 'provider_unavailable'
          ? 'unavailable'
          : 'not_applicable';

      if (enroll.success && enroll.referenceToken) {
        // Retire any previous biometric ref for this accreditation
        for (const oldRef of this.biometricRefs) {
          if (oldRef.accreditationId === acc.id && !oldRef.deletedAt) {
            oldRef.deletedAt = nowIso;
          }
        }
        const retentionDate = new Date(
          now.getTime() + election.settings.biometricRetentionDays * 24 * 60 * 60 * 1000
        ).toISOString();
        this.biometricRefs.push({
          id: `bio_${crypto.randomUUID().slice(0, 8)}`,
          accreditationId: acc.id,
          studentId: student.id,
          providerName: enroll.providerName,
          providerReferenceToken: encryptBiometricReference(enroll.referenceToken),
          livenessPassed: true,
          confidence: enroll.confidence,
          enrolledAt: nowIso,
          retentionExpiresAt: retentionDate,
          deletedAt: null,
        });
        acc.ndpaConsentAccepted = true;
        acc.ndpaConsentAt = nowIso;
        acc.updatedAt = nowIso;
      }
    } else {
      // 1:1 Facial Matching against student's own enrolled encrypted reference ONLY
      if (!existingBio) {
        throw new DomainError(
          'No enrolled biometric reference found. Complete facial enrollment first or request manual review.',
          400
        );
      }
      const decryptedRef = decryptBiometricReference(existingBio.providerReferenceToken);
      const verify = await this.biometricProvider.verifyFace({
        studentId: student.id,
        referenceToken: decryptedRef,
        captureToken: input.captureToken,
        providerSessionId: session.providerSessionId,
      });
      overallStatus = verify.outcome;
      providerResultRef = verify.providerResultRef;
      confidence = verify.confidence;
      failureCategory = verify.failureCategory;
      message = verify.message;
      livenessOutcome =
        verify.outcome === 'provider_unavailable'
          ? 'unavailable'
          : verify.livenessPassed
            ? 'passed'
            : 'failed';
      matchOutcome =
        verify.outcome === 'provider_unavailable'
          ? 'unavailable'
          : verify.matched
            ? 'matched'
            : verify.livenessPassed
              ? 'mismatch'
              : 'not_applicable';
    }

    session.status = overallStatus;
    session.completedAt = nowIso;

    const resultRecord: FacialResultInternal = {
      id: `fvr_${crypto.randomUUID().slice(0, 10)}`,
      sessionId: session.id,
      sessionReference: session.sessionReference,
      electionId: election.id,
      studentId: student.id,
      purpose: session.purpose,
      providerName: session.providerName,
      providerResultRef,
      livenessOutcome,
      matchOutcome,
      overallStatus,
      failureCategory,
      confidence,
      verifiedAt: nowIso,
      message,
    };
    this.facialResults.unshift(resultRecord);

    if (overallStatus === 'verified') {
      retry.failedAttempts = 0;
      retry.cooldownUntil = null;
      this.recordAudit({
        electionId: election.id,
        actorName: student.fullName,
        actorRole: 'student',
        action: `verification.${session.purpose}_verified`,
        targetType: 'facial_verification_session',
        targetId: session.id,
        details: `Facial verification (${session.purpose}) succeeded for ${student.matricNumber} via ${session.providerName} (ref ${session.sessionReference}).`,
      });
      await this.safeNotify({
        eventType: 'facial_verification_completed',
        recipientLabel: student.matricNumber,
        email: student.verifiedEmail,
        phone: student.verifiedPhone,
        title: 'Facial Identity Verification Completed',
        body: `Your ${session.purpose.replace(/_/g, ' ')} facial check for ${election.title} was recorded as Verified (Ref: ${session.sessionReference}).`,
      });
    } else if (overallStatus === 'provider_unavailable') {
      this.recordSecurityEvent({
        electionId: election.id,
        severity: 'warning',
        category: 'biometric_provider_unavailable',
        actorLabel: student.matricNumber,
        actorRole: 'student',
        summary: `Biometric provider unavailable during ${session.purpose} for ${student.matricNumber} (${failureCategory ?? 'unavailable'}).`,
      });
    } else {
      retry.failedAttempts += 1;
      const maxRetries = Math.max(2, election.settings.maxBiometricRetries);
      if (retry.failedAttempts >= maxRetries) {
        // Temporary 2-minute cooldown (never permanent lockout on accidental failures)
        retry.cooldownUntil = now.getTime() + 2 * 60 * 1000;
        this.recordSecurityEvent({
          electionId: election.id,
          severity: 'high',
          category: 'biometric_retry_limit',
          actorLabel: student.matricNumber,
          actorRole: 'student',
          summary: `${student.matricNumber} reached ${retry.failedAttempts} failed facial verification attempts (${failureCategory ?? 'failed'}). Temporary cooldown applied.`,
        });
        await this.safeNotify({
          eventType: 'verification_requires_assistance',
          recipientLabel: student.matricNumber,
          email: student.verifiedEmail,
          phone: student.verifiedPhone,
          title: 'Verification Assistance Available',
          body: `Multiple failed facial verification attempts occurred on your account for ${election.title}. Wait for the short cooldown or submit a Manual Verification Review request.`,
        });
      } else {
        this.recordSecurityEvent({
          electionId: election.id,
          severity: 'warning',
          category: 'biometric_verification_failed',
          actorLabel: student.matricNumber,
          actorRole: 'student',
          summary: `Facial verification (${session.purpose}) failed for ${student.matricNumber}: ${failureCategory ?? 'failed'} (attempt ${retry.failedAttempts}/${maxRetries}).`,
        });
      }
    }

    const { electionId: _e, studentId: _s, confidence: _c, ...safeView } = resultRecord;
    return safeView;
  }

  async requestManualVerificationReview(
    studentId: string,
    input: { electionId: string; reason: string }
  ): Promise<ManualVerificationReviewView> {
    const election = this.elections.find((e) => e.id === input.electionId);
    if (!election) throw new DomainError('Election not found.', 404);
    const student = this.students.find((s) => s.id === studentId);
    const gate = this.evaluatePhase5EligibilityGate(student, election);
    if (!gate.allowed || !student) {
      throw new DomainError(gate.reasons[0] || 'Student is not eligible to request manual review.', 403);
    }

    const existingPending = this.manualReviews.find(
      (m) => m.electionId === election.id && m.studentId === student.id && m.status === 'pending'
    );
    if (existingPending) {
      throw new DomainError('You already have a pending manual verification review request.', 409);
    }

    const cleanReason = sanitizePlainText(input.reason, 600);
    const review: ManualReviewInternal = {
      id: `mvr_${crypto.randomUUID().slice(0, 8)}`,
      electionId: election.id,
      studentId: student.id,
      departmentId: student.departmentId,
      studentMatric: student.matricNumber,
      studentName: student.fullName,
      departmentCode: student.departmentCode,
      academicLevel: student.academicLevel,
      reason: cleanReason,
      status: 'pending',
      reviewedBy: null,
      reviewedRole: null,
      reviewReason: null,
      reviewedAt: null,
      createdAt: this.now().toISOString(),
    };
    this.manualReviews.unshift(review);

    this.recordAudit({
      electionId: election.id,
      actorName: student.fullName,
      actorRole: 'student',
      action: 'verification.manual_review_requested',
      targetType: 'manual_verification_review',
      targetId: review.id,
      details: `Manual verification assistance requested by ${student.matricNumber} (${student.departmentCode}).`,
    });

    await this.safeNotify({
      eventType: 'verification_requires_assistance',
      recipientLabel: student.matricNumber,
      email: student.verifiedEmail,
      phone: student.verifiedPhone,
      title: 'Manual Verification Review Requested',
      body: `Your assistance request (${review.id}) for ${election.title} has been queued for an authorized Election Officer.`,
    });

    const { studentId: _sid, departmentId: _did, ...safe } = review;
    return safe;
  }

  async deleteStudentBiometricReference(
    studentId: string,
    input: { electionId: string; reason: string }
  ): Promise<{ deletedCount: number; message: string }> {
    const student = this.students.find((s) => s.id === studentId);
    if (!student) throw new DomainError('Student record not found.', 404);
    const acc = this.accreditations.find(
      (a) => a.electionId === input.electionId && a.studentId === student.id
    );
    if (!acc) return { deletedCount: 0, message: 'No active biometric reference found.' };

    const activeRefs = this.biometricRefs.filter(
      (b) => b.accreditationId === acc.id && !b.deletedAt
    );
    const nowIso = this.now().toISOString();
    for (const ref of activeRefs) {
      try {
        await this.biometricProvider.deleteReference(
          decryptBiometricReference(ref.providerReferenceToken)
        );
      } catch {
        // Record local deletion regardless of remote timeout
      }
      ref.deletedAt = nowIso;
    }

    this.recordAudit({
      electionId: input.electionId,
      actorName: student.fullName,
      actorRole: 'student',
      action: 'biometrics.student_deletion_executed',
      targetType: 'biometric_reference',
      targetId: acc.id,
      details: `Student requested biometric reference deletion for ${student.matricNumber} (${activeRefs.length} reference(s) revoked). Reason: ${sanitizePlainText(input.reason, 300)}`,
    });

    return {
      deletedCount: activeRefs.length,
      message:
        activeRefs.length > 0
          ? 'Your encrypted biometric reference token has been marked deleted. You will need fresh verification before voting-day authentication unless manual review is approved.'
          : 'No active biometric reference token was present.',
    };
  }

  /**
   * Transactional Voting Credential Issuance (Section 6).
   * - Requires official register eligibility, active accreditation, and passed facial verification (or approved manual review).
   * - Uses mutex lock + idempotency key to prevent duplicate issuance during simultaneous requests.
   * - Enforces strictly ONE active credential per student per election and UNIQUE credential hashes.
   * - Returns plaintext credential ONCE — NEVER stored in plaintext, NEVER sent via SMS/email, NEVER logged.
   */
  async issueVotingCredential(
    studentId: string,
    input: { electionId: string; idempotencyKey: string; deviceLabel?: string }
  ): Promise<{
    credential: VotingCredentialMetaView;
    votingAccessCredential: string;
    displayedOnceWarning: string;
  }> {
    this.assertVotingCodePepperConfigured();
    const lockKey = `${input.electionId}:${studentId}`;
    if (this.activeCredentialLocks.has(lockKey)) {
      throw new DomainError('A credential issuance transaction is already in progress. Please wait.', 409);
    }
    this.activeCredentialLocks.add(lockKey);

    try {
      const election = this.elections.find((e) => e.id === input.electionId);
      if (!election) throw new DomainError('Election not found.', 404);
      const student = this.students.find((s) => s.id === studentId);
      const gate = this.evaluatePhase5EligibilityGate(student, election);
      if (!gate.allowed || !student) {
        throw new DomainError(gate.reasons[0] || 'Student is not eligible for a voting credential.', 403);
      }

      if (this.credentialIdempotencyKeys.has(input.idempotencyKey)) {
        throw new DomainError(
          'Duplicate credential issuance request detected (idempotency key already used). Plaintext credentials cannot be re-displayed.',
          409
        );
      }

      const existingActive = this.votingCreds.find((vc) => {
        if (vc.electionId !== election.id || vc.studentId !== student.id) return false;
        const st = this.resolveCredentialStatus(vc);
        return st === 'active' || st === 'issued';
      });
      if (existingActive) {
        throw new DomainError(
          `An active voting credential (${existingActive.publicCredentialId ?? existingActive.id}) already exists for this election. Use the secure recovery flow if you lost it.`,
          409
        );
      }

      const acc = this.accreditations.find(
        (a) => a.electionId === election.id && a.studentId === student.id && a.status === 'accredited'
      );
      if (!acc) throw new DomainError('Completed accreditation is required before credential issuance.', 403);

      const bio = this.biometricRefs.find((b) => b.accreditationId === acc.id && !b.deletedAt && b.livenessPassed);
      const retry = this.getRetryBucket(election.id, student.id);
      const entitlement = this.entitlements.find(
        (en) => en.electionId === election.id && en.studentId === student.id
      );
      const manualApproved = Boolean(retry.manualReviewApproved || entitlement?.manualBiometricOverride);

      if (election.settings.requireBiometricAccreditation && !bio && !manualApproved) {
        throw new DomainError(
          'Successful facial identity verification (or an approved manual verification review) is required before a voting credential can be issued.',
          403
        );
      }

      const latestVerifiedSession = this.facialSessions.find(
        (s) => s.electionId === election.id && s.studentId === student.id && s.status === 'verified'
      );

      const { record, plainCode } = this.mintUniqueVotingCredential({
        electionId: election.id,
        studentId: student.id,
        expiresAt: election.votingClosesAt,
        verificationSessionId: latestVerifiedSession?.id ?? null,
        idempotencyKey: input.idempotencyKey,
        replacesCredentialId: null,
      });

      this.credentialIdempotencyKeys.set(input.idempotencyKey, {
        publicCredentialId: record.publicCredentialId!,
        issuedAt: record.issuedAt,
      });

      // Ensure voting entitlement exists (still NOT consumed/redeemed until Phase 6)
      if (!entitlement) {
        this.entitlements.push({
          id: `ent_${crypto.randomUUID().slice(0, 8)}`,
          electionId: election.id,
          studentId: student.id,
          canVote: true,
          biometricVerifiedForVoting: false,
          biometricRetryCount: 0,
          manualBiometricOverride: manualApproved,
          votingAuthUnlockedAt: null,
          consumedAt: null,
        });
      } else {
        entitlement.canVote = true;
      }

      this.credentialEvents.unshift({
        id: `cev_${crypto.randomUUID().slice(0, 8)}`,
        eventType: 'issued',
        publicCredentialId: record.publicCredentialId!,
        studentMatric: student.matricNumber,
        departmentCode: student.departmentCode,
        actorLabel: student.fullName,
        actorRole: 'student',
        details: bio
          ? 'Voting credential issued after 1:1 facial enrollment & liveness verification.'
          : 'Voting credential issued after approved manual verification review.',
        createdAt: record.issuedAt,
      });

      this.recordAudit({
        electionId: election.id,
        actorName: student.fullName,
        actorRole: 'student',
        action: 'credential.issued',
        targetType: 'voting_credential',
        targetId: record.publicCredentialId!,
        details: `Issued unique hashed voting credential ${record.publicCredentialId} for ${student.matricNumber} (${student.departmentCode}). Plaintext not stored or logged.`,
      });

      await this.safeNotify({
        eventType: 'voting_credential_issued',
        recipientLabel: student.matricNumber,
        email: student.verifiedEmail,
        phone: student.verifiedPhone,
        title: 'Voting Credential Issued',
        body: `Your unique voting credential (${record.publicCredentialId}) for ${election.title} has been issued. For your security, the secret credential is never sent via email or SMS.`,
      });

      return {
        credential: this.toCredentialMetaView(record),
        votingAccessCredential: plainCode,
        displayedOnceWarning:
          'Save this voting credential securely right now. It is displayed only once, stored strictly as a salted cryptographic hash, never sent via SMS/email, and cannot be viewed by administrators.',
      };
    } finally {
      this.activeCredentialLocks.delete(lockKey);
    }
  }

  private mintUniqueVotingCredential(input: {
    electionId: string;
    studentId: string;
    expiresAt: string | null;
    verificationSessionId: string | null;
    idempotencyKey: string | null;
    replacesCredentialId: string | null;
  }): { record: VotingCredentialRecord; plainCode: string } {
    for (let attempt = 0; attempt < 12; attempt++) {
      const plainCode = generateVotingAccessCode(16);
      const normalized = normalizeVotingCode(plainCode);
      const { hash, salt } = hashSecretWithSalt(normalized);
      const collision = this.votingCreds.some(
        (vc) => vc.electionId === input.electionId && vc.codeHash === hash
      );
      if (!collision) {
        const nowIso = this.now().toISOString();
        const record: VotingCredentialRecord = {
          id: `vc_${crypto.randomUUID().slice(0, 10)}`,
          publicCredentialId: generatePublicCredentialId(2026),
          electionId: input.electionId,
          studentId: input.studentId,
          codeHash: hash,
          codeSalt: salt,
          status: 'active',
          isActive: true,
          failedAttempts: 0,
          lockedUntil: null,
          issuedAt: nowIso,
          expiresAt: input.expiresAt,
          lastValidatedAt: null,
          suspendedAt: null,
          suspendedReason: null,
          revokedAt: null,
          revokeReason: null,
          replacesCredentialId: input.replacesCredentialId,
          replacedByCredentialId: null,
          redeemedAt: null,
          verificationSessionId: input.verificationSessionId,
          issuanceIdempotencyKey: input.idempotencyKey,
        };
        this.votingCreds.push(record);
        return { record, plainCode };
      }
    }
    throw new DomainError('Unable to generate a unique voting credential hash. Please retry.', 500);
  }

  /**
   * Student Self-Service Credential Recovery (Section 8).
   * Requires fresh identity re-verification (or officer-authorized recovery).
   * Atomically revokes the previous credential and records the replacement chain.
   */
  async recoverStudentVotingCredential(
    studentId: string,
    input: {
      electionId: string;
      verificationSessionId?: string;
      captureToken?: string;
      confirmRevokePrevious: boolean;
      reason: string;
      idempotencyKey: string;
    }
  ): Promise<{
    previousPublicCredentialId: string | null;
    credential: VotingCredentialMetaView;
    votingAccessCredential: string;
    message: string;
  }> {
    this.assertVotingCodePepperConfigured();
    const lockKey = `${input.electionId}:${studentId}`;
    if (this.activeCredentialLocks.has(lockKey)) {
      throw new DomainError('A credential transaction is already in progress. Please wait.', 409);
    }
    this.activeCredentialLocks.add(lockKey);

    try {
      if (!input.confirmRevokePrevious) {
        throw new DomainError('You must confirm revocation of your previous credential.', 400);
      }
      if (this.credentialIdempotencyKeys.has(input.idempotencyKey)) {
        throw new DomainError('Duplicate recovery request blocked (idempotency key already used).', 409);
      }

      const election = this.elections.find((e) => e.id === input.electionId);
      if (!election) throw new DomainError('Election not found.', 404);
      const student = this.students.find((s) => s.id === studentId);
      const gate = this.evaluatePhase5EligibilityGate(student, election);
      if (!gate.allowed || !student) {
        throw new DomainError(gate.reasons[0] || 'Student is not eligible for credential recovery.', 403);
      }

      const participation = this.participations.find(
        (p) => p.electionId === election.id && p.studentId === student.id
      );
      if (participation) {
        throw new DomainError('A ballot has already been recorded for this account. Credential recovery is blocked.', 409);
      }

      const retry = this.getRetryBucket(election.id, student.id);
      let usedSessionId: string | null = null;

      if (input.verificationSessionId) {
        const sess = this.facialSessions.find(
          (s) =>
            s.id === input.verificationSessionId &&
            s.studentId === student.id &&
            s.electionId === election.id &&
            s.purpose === 'credential_recovery' &&
            s.status === 'verified' &&
            !s.consumedForRecovery
        );
        if (!sess) {
          throw new DomainError(
            'Fresh passed facial re-verification is required for credential recovery. Matriculation number alone is not sufficient.',
            403
          );
        }
        sess.consumedForRecovery = true;
        usedSessionId = sess.id;
      } else if (input.captureToken) {
        const acc = this.accreditations.find(
          (a) => a.electionId === election.id && a.studentId === student.id && a.status === 'accredited'
        );
        const bio = acc
          ? this.biometricRefs.find((b) => b.accreditationId === acc.id && !b.deletedAt)
          : undefined;
        if (!bio) {
          throw new DomainError(
            'No enrolled biometric reference found. Request authorized manual recovery from an Election Officer.',
            403
          );
        }
        const verify = await this.biometricProvider.verifyFace({
          studentId: student.id,
          referenceToken: decryptBiometricReference(bio.providerReferenceToken),
          captureToken: input.captureToken,
        });
        if (!verify.success) {
          throw new DomainError(verify.message, verify.outcome === 'provider_unavailable' ? 503 : 401);
        }
      } else if (!retry.recoveryAuthorized) {
        throw new DomainError(
          'Identity re-verification is required before recovering your voting credential. Complete a fresh facial check or request officer authorization.',
          403
        );
      }

      // Limit excessive recoveries (suspicious activity monitoring)
      const priorRevocations = this.votingCreds.filter(
        (vc) =>
          vc.electionId === election.id &&
          vc.studentId === student.id &&
          this.resolveCredentialStatus(vc) === 'revoked'
      ).length;
      if (priorRevocations >= 3) {
        this.recordSecurityEvent({
          electionId: election.id,
          severity: 'high',
          category: 'excessive_credential_recovery',
          actorLabel: student.matricNumber,
          actorRole: 'student',
          summary: `${student.matricNumber} exceeded self-service credential recovery threshold (${priorRevocations} prior revocations).`,
        });
        await this.safeNotify({
          eventType: 'suspicious_account_activity',
          recipientLabel: student.matricNumber,
          email: student.verifiedEmail,
          phone: student.verifiedPhone,
          title: 'Security Notice: Repeated Recovery Attempts',
          body: `Repeated credential recovery requests were blocked on your account for ${election.title}. Contact the Election Committee directly if this was you.`,
        });
        throw new DomainError(
          'Maximum self-service recovery limit reached. Please contact the Election Committee for authorized assistance.',
          429
        );
      }

      const nowIso = this.now().toISOString();
      const cleanReason = sanitizePlainText(input.reason, 400);
      let previousCred: VotingCredentialRecord | null = null;

      // Revoke ALL currently active/issued/suspended credentials for this student+election
      for (const vc of this.votingCreds) {
        if (vc.electionId === election.id && vc.studentId === student.id) {
          const st = this.resolveCredentialStatus(vc);
          if (st === 'active' || st === 'issued' || st === 'suspended') {
            previousCred = vc;
            vc.status = 'revoked';
            vc.isActive = false;
            vc.revokedAt = nowIso;
            vc.revokeReason = `Superseded by recovery: ${cleanReason}`;
          }
        }
      }

      const { record, plainCode } = this.mintUniqueVotingCredential({
        electionId: election.id,
        studentId: student.id,
        expiresAt: election.votingClosesAt,
        verificationSessionId: usedSessionId,
        idempotencyKey: input.idempotencyKey,
        replacesCredentialId: previousCred?.id ?? null,
      });

      if (previousCred) {
        previousCred.replacedByCredentialId = record.id;
        this.credentialEvents.unshift({
          id: `cev_${crypto.randomUUID().slice(0, 8)}`,
          eventType: 'revoked',
          publicCredentialId: previousCred.publicCredentialId ?? previousCred.id,
          studentMatric: student.matricNumber,
          departmentCode: student.departmentCode,
          actorLabel: student.fullName,
          actorRole: 'student',
          details: `Old credential permanently revoked during recovery (${cleanReason}).`,
          createdAt: nowIso,
        });
      }

      // Invalidate any live voting auth sessions bound to the old revoked credential
      for (const vas of this.voteAuthSessions) {
        if (vas.electionId === election.id && vas.studentId === student.id && !vas.invalidatedAt) {
          vas.invalidatedAt = nowIso;
          vas.invalidationReason = 'credential_recovered_and_rotated';
        }
      }

      // Consume one-time officer recovery authorization if used
      retry.recoveryAuthorized = false;
      this.credentialIdempotencyKeys.set(input.idempotencyKey, {
        publicCredentialId: record.publicCredentialId!,
        issuedAt: nowIso,
      });

      this.credentialEvents.unshift({
        id: `cev_${crypto.randomUUID().slice(0, 8)}`,
        eventType: 'recovered',
        publicCredentialId: record.publicCredentialId!,
        studentMatric: student.matricNumber,
        departmentCode: student.departmentCode,
        actorLabel: student.fullName,
        actorRole: 'student',
        details: `Replacement credential issued (replaced ${previousCred?.publicCredentialId ?? 'none'}). Reason: ${cleanReason}`,
        createdAt: nowIso,
      });

      this.recordAudit({
        electionId: election.id,
        actorName: student.fullName,
        actorRole: 'student',
        action: 'credential.recovered',
        targetType: 'voting_credential',
        targetId: record.publicCredentialId!,
        details: `Recovered voting credential for ${student.matricNumber}. Previous credential ${previousCred?.publicCredentialId ?? 'none'} revoked; replacement ${record.publicCredentialId} issued.`,
      });

      await this.safeNotify({
        eventType: 'voting_credential_revoked',
        recipientLabel: student.matricNumber,
        email: student.verifiedEmail,
        phone: student.verifiedPhone,
        title: 'Previous Voting Credential Revoked',
        body: `Your previous voting credential for ${election.title} was revoked and replaced with ${record.publicCredentialId}. If you did not request this, contact the Election Committee immediately.`,
      });

      return {
        previousPublicCredentialId: previousCred?.publicCredentialId ?? null,
        credential: this.toCredentialMetaView(record),
        votingAccessCredential: plainCode,
        message:
          'Your previous voting credential has been permanently revoked and a new replacement credential issued. Copy and store it now — it will not be shown again.',
      };
    } finally {
      this.activeCredentialLocks.delete(lockKey);
    }
  }

  /**
   * Election-Day Voter Authentication — Step 1: Credential Validation (Section 9).
   * Uses generic anti-enumeration error messages and NEVER redeems/consumes the credential.
   */
  async checkVoteDayCredential(input: {
    electionId: string;
    matricNumber: string;
    votingCredential: string;
    clientIp?: string;
  }): Promise<{
    challengeId: string;
    expiresAt: string;
    requiresFacialVerification: boolean;
    manualOverrideActive: boolean;
    providerMode: StudentPhase5VerificationState['provider']['mode'];
    providerDisplayName: string;
    message: string;
  }> {
    this.assertVotingCodePepperConfigured();
    const GENERIC_AUTH_ERROR =
      'Authentication details could not be verified. Check your matriculation number and voting credential or contact the Election Committee.';

    const election = this.elections.find((e) => e.id === input.electionId);
    if (!election) throw new DomainError('Election not found.', 404);
    if (election.status !== 'voting_open') {
      throw new DomainError(
        `Election-day authentication is closed. Current election status: ${election.status.replace(/_/g, ' ')}.`,
        403
      );
    }

    const now = this.now();
    const nowMs = now.getTime();
    const normalizedMatric = input.matricNumber.trim().toUpperCase();
    const student = this.students.find((s) => s.matricNumber.toUpperCase() === normalizedMatric);
    if (!student || !student.isEligible || !election.participatingDepartmentIds.includes(student.departmentId)) {
      this.recordSecurityEvent({
        electionId: election.id,
        severity: 'warning',
        category: 'vote_auth_invalid_identity',
        actorLabel: normalizedMatric,
        actorRole: 'anonymous',
        summary: `Rejected election-day credential check for unrecognized or ineligible matriculation input.`,
      });
      throw new DomainError(GENERIC_AUTH_ERROR, 401);
    }

    const acc = this.accreditations.find(
      (a) => a.electionId === election.id && a.studentId === student.id
    );
    if (!acc || acc.status !== 'accredited') {
      this.recordSecurityEvent({
        electionId: election.id,
        severity: 'warning',
        category: 'vote_auth_accreditation_blocked',
        actorLabel: student.matricNumber,
        actorRole: 'student',
        summary: `Blocked election-day auth for ${student.matricNumber}: accreditation status is ${acc?.status ?? 'not_accredited'}.`,
      });
      throw new DomainError(GENERIC_AUTH_ERROR, 403);
    }

    const studentCreds = this.votingCreds.filter(
      (vc) => vc.electionId === election.id && vc.studentId === student.id
    );
    const activeCred = studentCreds.find((vc) => {
      const st = this.resolveCredentialStatus(vc);
      return st === 'active' || st === 'issued';
    });

    if (!activeCred) {
      throw new DomainError(GENERIC_AUTH_ERROR, 401);
    }

    if (activeCred.lockedUntil && activeCred.lockedUntil > nowMs) {
      const waitSec = Math.ceil((activeCred.lockedUntil - nowMs) / 1000);
      throw new DomainError(
        `Temporary authentication cooldown active (${waitSec}s remaining) due to repeated failed attempts.`,
        429
      );
    }

    const normalizedCode = normalizeVotingCode(input.votingCredential);
    const matchesActive = verifySecretWithSalt(normalizedCode, activeCred.codeHash, activeCred.codeSalt);

    if (!matchesActive) {
      // Check if student attempted an old revoked credential (for audit only — still generic user error!)
      const matchesRevoked = studentCreds.some(
        (vc) =>
          vc.id !== activeCred.id &&
          this.resolveCredentialStatus(vc) === 'revoked' &&
          verifySecretWithSalt(normalizedCode, vc.codeHash, vc.codeSalt)
      );

      activeCred.failedAttempts += 1;
      if (activeCred.failedAttempts >= election.settings.maxCodeAttempts) {
        activeCred.lockedUntil = nowMs + 5 * 60 * 1000;
        this.recordSecurityEvent({
          electionId: election.id,
          severity: 'high',
          category: 'vote_auth_credential_lockout',
          actorLabel: student.matricNumber,
          actorRole: 'student',
          summary: `Temporary 5-minute cooldown triggered for ${student.matricNumber} after ${activeCred.failedAttempts} failed credential attempts.`,
        });
        await this.safeNotify({
          eventType: 'suspicious_account_activity',
          recipientLabel: student.matricNumber,
          email: student.verifiedEmail,
          phone: student.verifiedPhone,
          title: 'Security Alert: Failed Voting Authentication Attempts',
          body: `Multiple incorrect voting credential attempts were detected on your account for ${election.title}. A temporary 5-minute cooldown has been applied.`,
        });
      } else {
        this.recordSecurityEvent({
          electionId: election.id,
          severity: 'warning',
          category: matchesRevoked ? 'vote_auth_revoked_credential' : 'vote_auth_wrong_credential',
          actorLabel: student.matricNumber,
          actorRole: 'student',
          summary: matchesRevoked
            ? `Rejected revoked credential attempt for ${student.matricNumber}.`
            : `Incorrect voting credential attempt (${activeCred.failedAttempts}/${election.settings.maxCodeAttempts}) for ${student.matricNumber}.`,
        });
      }
      throw new DomainError(GENERIC_AUTH_ERROR, 401);
    }

    // Credential is valid — reset failed counter, record lastValidatedAt (DO NOT redeem!)
    activeCred.failedAttempts = 0;
    activeCred.lockedUntil = null;
    activeCred.lastValidatedAt = now.toISOString();

    // Expire previous unused challenges for this student
    for (const ch of this.voteDayChallenges) {
      if (ch.electionId === election.id && ch.studentId === student.id && !ch.used) {
        ch.used = true;
      }
    }

    const entitlement = this.entitlements.find(
      (en) => en.electionId === election.id && en.studentId === student.id
    );
    const retry = this.getRetryBucket(election.id, student.id);
    const manualOverrideActive = Boolean(
      entitlement?.manualBiometricOverride || retry.manualReviewApproved
    );

    const challengeExpiresMs = nowMs + 5 * 60 * 1000;
    const challenge: VoteDayChallengeInternal = {
      id: `vdc_${crypto.randomBytes(12).toString('hex')}`,
      electionId: election.id,
      studentId: student.id,
      credentialId: activeCred.id,
      publicCredentialId: activeCred.publicCredentialId ?? activeCred.id,
      createdAt: now.toISOString(),
      expiresAt: challengeExpiresMs,
      used: false,
      requiresBiometric: election.settings.requireBiometricVoting && !manualOverrideActive,
      manualOverrideActive,
    };
    this.voteDayChallenges.unshift(challenge);

    this.recordAudit({
      electionId: election.id,
      actorName: student.fullName,
      actorRole: 'student',
      action: 'vote_auth.credential_validated',
      targetType: 'voting_credential',
      targetId: challenge.publicCredentialId,
      details: `Validated active voting credential ${challenge.publicCredentialId} for ${student.matricNumber}. Awaiting fresh facial re-verification. Credential NOT redeemed.`,
    });

    return {
      challengeId: challenge.id,
      expiresAt: new Date(challengeExpiresMs).toISOString(),
      requiresFacialVerification: challenge.requiresBiometric,
      manualOverrideActive,
      providerMode: this.biometricProvider.providerMode,
      providerDisplayName: this.biometricProvider.displayName,
      message: challenge.requiresBiometric
        ? 'Voting credential validated. Complete fresh facial re-verification to establish your authenticated voting session.'
        : 'Voting credential validated with authorized manual review override. Confirm to establish your authenticated voting session.',
    };
  }

  /**
   * Election-Day Voter Authentication — Step 2: Fresh Facial Re-Verification + Session Creation.
   * Establishes a short-lived (15 min) server-controlled voting authentication session.
   * Does NOT submit or redeem any ballot (reserved for Phase 6).
   */
  async completeVoteDayAuthentication(input: {
    challengeId: string;
    captureToken: string;
    clientIp?: string;
    userAgent?: string;
  }): Promise<{ sessionToken: string; session: VotingAuthSessionView }> {
    const challenge = this.voteDayChallenges.find((c) => c.id === input.challengeId);
    if (!challenge) {
      throw new DomainError('Authentication challenge is invalid or expired. Start again.', 401);
    }
    const now = this.now();
    const nowMs = now.getTime();
    if (challenge.used) {
      this.recordSecurityEvent({
        electionId: challenge.electionId,
        severity: 'high',
        category: 'vote_auth_challenge_replay',
        summary: `Blocked replay attempt on already-used voting authentication challenge ${challenge.id}.`,
      });
      throw new DomainError('Authentication challenge has already been used. Please start again.', 401);
    }
    if (nowMs > challenge.expiresAt) {
      challenge.used = true;
      throw new DomainError('Authentication challenge expired. Please re-enter your credential.', 401);
    }

    const election = this.elections.find((e) => e.id === challenge.electionId);
    const student = this.students.find((s) => s.id === challenge.studentId);
    const cred = this.votingCreds.find((vc) => vc.id === challenge.credentialId);
    if (!election || !student || !cred) {
      throw new DomainError('Authentication record not found.', 401);
    }
    if (election.status !== 'voting_open') {
      throw new DomainError('Voting window is not currently open.', 403);
    }
    const acc = this.accreditations.find(
      (a) => a.electionId === election.id && a.studentId === student.id && a.status === 'accredited'
    );
    if (!acc || !student.isEligible) {
      throw new DomainError('Student accreditation is no longer active.', 403);
    }
    if (this.resolveCredentialStatus(cred) !== 'active') {
      throw new DomainError('Voting credential is no longer active.', 401);
    }

    let verSessionId: string | null = null;
    let authMethod: VotingAuthSessionView['authMethod'] = 'credential_and_manual_override';

    if (challenge.requiresBiometric) {
      const bio = this.biometricRefs.find(
        (b) => b.accreditationId === acc.id && !b.deletedAt
      );
      if (!bio) {
        throw new DomainError(
          'No enrolled biometric reference found. Contact a Technical Officer for authorized manual recovery.',
          403
        );
      }

      const verify = await this.biometricProvider.verifyFace({
        studentId: student.id,
        referenceToken: decryptBiometricReference(bio.providerReferenceToken),
        captureToken: input.captureToken,
      });

      const sessRef = `VAU-2026-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
      verSessionId = `fvs_${crypto.randomUUID().slice(0, 10)}`;
      const nowIso = now.toISOString();

      this.facialSessions.unshift({
        id: verSessionId,
        sessionReference: sessRef,
        electionId: election.id,
        studentId: student.id,
        purpose: 'voting_auth',
        providerName: verify.providerName,
        providerSessionId: null,
        status: verify.outcome,
        privacyNoticeAcknowledged: true,
        clientIpHash: input.clientIp ? hashOpaqueToken(input.clientIp) : null,
        createdAt: nowIso,
        expiresAt: nowIso,
        completedAt: nowIso,
      });

      this.facialResults.unshift({
        id: `fvr_${crypto.randomUUID().slice(0, 10)}`,
        sessionId: verSessionId,
        sessionReference: sessRef,
        electionId: election.id,
        studentId: student.id,
        purpose: 'voting_auth',
        providerName: verify.providerName,
        providerResultRef: verify.providerResultRef,
        livenessOutcome:
          verify.outcome === 'provider_unavailable'
            ? 'unavailable'
            : verify.livenessPassed
              ? 'passed'
              : 'failed',
        matchOutcome:
          verify.outcome === 'provider_unavailable'
            ? 'unavailable'
            : verify.matched
              ? 'matched'
              : verify.livenessPassed
                ? 'mismatch'
                : 'not_applicable',
        overallStatus: verify.outcome,
        failureCategory: verify.failureCategory,
        confidence: verify.confidence,
        verifiedAt: nowIso,
        message: verify.message,
      });

      if (!verify.success) {
        const retry = this.getRetryBucket(election.id, student.id);
        retry.failedAttempts += 1;
        this.recordSecurityEvent({
          electionId: election.id,
          severity: verify.outcome === 'provider_unavailable' ? 'warning' : 'high',
          category:
            verify.outcome === 'provider_unavailable'
              ? 'vote_auth_biometric_unavailable'
              : 'vote_auth_biometric_failed',
          actorLabel: student.matricNumber,
          actorRole: 'student',
          summary: `Election-day facial re-verification failed for ${student.matricNumber}: ${verify.failureCategory ?? verify.outcome}.`,
        });
        throw new DomainError(
          verify.outcome === 'provider_unavailable'
            ? 'Required facial verification service is currently unavailable. Please retry later or request manual recovery.'
            : 'Fresh facial verification failed. Access to the voting stage has been denied.',
          verify.outcome === 'provider_unavailable' ? 503 : 401
        );
      }

      authMethod = 'credential_and_biometric';
    }

    // Consume the one-time challenge (prevents replay)
    challenge.used = true;

    // Invalidate any prior open voting auth sessions for this student+election
    const nowIso = now.toISOString();
    for (const prev of this.voteAuthSessions) {
      if (prev.electionId === election.id && prev.studentId === student.id && !prev.invalidatedAt) {
        prev.invalidatedAt = nowIso;
        prev.invalidationReason = 'superseded_by_new_auth_session';
      }
    }

    const sessionToken = generateOpaqueSessionToken();
    const tokenHash = hashOpaqueToken(sessionToken);
    const expiresAt = nowMs + 15 * 60 * 1000; // Short-lived 15-minute session
    const expiresAtIso = new Date(expiresAt).toISOString();

    const record: VoteAuthSessionInternal = {
      id: `vas_${crypto.randomUUID().slice(0, 10)}`,
      tokenHash,
      electionId: election.id,
      studentId: student.id,
      credentialId: cred.id,
      publicCredentialId: challenge.publicCredentialId,
      verificationSessionId: verSessionId,
      nonce: crypto.randomBytes(16).toString('hex'),
      authMethod,
      clientIpHash: input.clientIp ? hashOpaqueToken(input.clientIp) : null,
      userAgentHash: input.userAgent ? hashOpaqueToken(input.userAgent) : null,
      issuedAt: nowIso,
      expiresAt,
      expiresAtIso,
      invalidatedAt: null,
      invalidationReason: null,
      replayDetected: false,
    };
    this.voteAuthSessions.unshift(record);

    this.recordAudit({
      electionId: election.id,
      actorName: student.fullName,
      actorRole: 'student',
      action: 'vote_auth.session_established',
      targetType: 'voting_auth_session',
      targetId: record.id,
      details: `Established short-lived election-day authentication session (${authMethod}) for ${student.matricNumber}. Credential remains unredeemed pending Phase 6 ballot commit.`,
    });

    return {
      sessionToken,
      session: this.toVoteAuthSessionView(record, election, student),
    };
  }

  private toVoteAuthSessionView(
    record: VoteAuthSessionInternal,
    election: Election,
    student: StudentRecord
  ): VotingAuthSessionView {
    return {
      sessionId: record.id,
      electionId: election.id,
      electionTitle: election.title,
      academicSession: election.academicSession,
      studentFullName: student.fullName,
      matricNumber: student.matricNumber,
      departmentCode: student.departmentCode,
      departmentName: student.departmentName,
      publicCredentialId: record.publicCredentialId,
      authMethod: record.authMethod,
      issuedAt: record.issuedAt,
      expiresAt: record.expiresAtIso,
      phase6HandoffReady: true,
      ballotSubmissionEnabled: false,
      message:
        'Identity and voting credential verified. Your short-lived authenticated voting session is active and ready for the Phase 6 ballot preparation stage. Your credential has NOT been consumed.',
    };
  }

  validateVoteAuthSession(sessionToken: string): VotingAuthSessionView {
    if (!sessionToken || sessionToken.length < 16) {
      throw new DomainError('No active voting authentication session found.', 401);
    }
    const tokenHash = hashOpaqueToken(sessionToken);
    const record = this.voteAuthSessions.find((s) => s.tokenHash === tokenHash);
    if (!record) {
      throw new DomainError('Voting authentication session is invalid.', 401);
    }
    if (record.invalidatedAt) {
      record.replayDetected = true;
      this.recordSecurityEvent({
        electionId: record.electionId,
        severity: 'high',
        category: 'vote_auth_session_replay',
        summary: `Rejected replay attempt on invalidated voting authentication session ${record.id} (${record.invalidationReason ?? 'invalidated'}).`,
      });
      throw new DomainError('Voting authentication session has been invalidated or already used.', 401);
    }
    if (this.now().getTime() > record.expiresAt) {
      record.invalidatedAt = this.now().toISOString();
      record.invalidationReason = 'expired';
      throw new DomainError('Voting authentication session has expired. Please authenticate again.', 401);
    }
    const election = this.elections.find((e) => e.id === record.electionId);
    const student = this.students.find((s) => s.id === record.studentId);
    const cred = this.votingCreds.find((vc) => vc.id === record.credentialId);
    if (!election || !student || !cred || this.resolveCredentialStatus(cred) !== 'active') {
      throw new DomainError('Voting authentication session is no longer valid.', 401);
    }
    const acc = this.accreditations.find(
      (a) => a.electionId === election.id && a.studentId === student.id && a.status === 'accredited'
    );
    if (!acc) {
      throw new DomainError('Accreditation status is no longer active.', 403);
    }
    return this.toVoteAuthSessionView(record, election, student);
  }

  invalidateVoteAuthSession(sessionToken: string, reason = 'user_signed_out'): void {
    if (!sessionToken) return;
    const tokenHash = hashOpaqueToken(sessionToken);
    const record = this.voteAuthSessions.find((s) => s.tokenHash === tokenHash);
    if (record && !record.invalidatedAt) {
      record.invalidatedAt = this.now().toISOString();
      record.invalidationReason = reason;
    }
  }

  /** Authorized accreditation status update (suspend / revoke / reinstate) with mandatory audit reason. */
  adminSetAccreditationStatus(
    actor: AuthSessionUser,
    electionId: string,
    studentId: string,
    status: AccreditationStatus,
    reason: string
  ): { studentId: string; status: AccreditationStatus } {
    this.assertAdminPerm(actor, 'manage_accreditation');
    if (reason.trim().length < 8) {
      throw new DomainError('A documented reason (min 8 characters) is required.', 400);
    }
    const student = this.students.find((s) => s.id === studentId);
    if (!student) throw new DomainError('Student not found.', 404);
    if (actor.departmentId && student.departmentId !== actor.departmentId) {
      throw new DomainError('You may only update accreditation for students in your assigned department.', 403);
    }
    const nowIso = this.now().toISOString();
    let acc = this.accreditations.find(
      (a) => a.electionId === electionId && a.studentId === student.id
    );
    if (!acc) {
      acc = {
        id: `acc_${crypto.randomUUID().slice(0, 8)}`,
        electionId,
        studentId: student.id,
        status,
        ndpaConsentAccepted: false,
        ndpaConsentAt: null,
        verificationMethod: 'biometric',
        manualRecoveryReason: null,
        accreditedAt: status === 'accredited' ? nowIso : null,
        updatedAt: nowIso,
      };
      this.accreditations.push(acc);
    } else {
      acc.status = status;
      acc.updatedAt = nowIso;
    }

    if (status === 'suspended' || status === 'revoked') {
      for (const vas of this.voteAuthSessions) {
        if (vas.electionId === electionId && vas.studentId === student.id && !vas.invalidatedAt) {
          vas.invalidatedAt = nowIso;
          vas.invalidationReason = `accreditation_${status}`;
        }
      }
    }

    this.recordAudit({
      electionId,
      actorName: actor.fullName,
      actorRole: actor.role!,
      action: `accreditation.status_${status}`,
      targetType: 'accreditation',
      targetId: acc.id,
      details: `Set accreditation status for ${student.matricNumber} to ${status}. Reason: ${sanitizePlainText(reason, 400)}`,
    });

    return { studentId: student.id, status };
  }

  /**
   * Administrative Verification Dashboard (Section 11).
   * Strictly aggregated + safe operational metadata:
   * - ZERO plaintext voting credentials
   * - ZERO credential hashes or salts
   * - ZERO raw facial images, templates, or provider reference tokens
   */
  getAdminVerificationDashboard(
    actor: AuthSessionUser,
    electionId?: string,
    filters?: { q?: string; departmentId?: string; level?: string; status?: string }
  ): AdminVerificationDashboardPayload {
    this.assertAdminPerm(actor, 'view_verification_dashboard');
    const election = this.elections.find((e) => e.id === (electionId || this.elections[0]?.id));
    if (!election) throw new DomainError('Election not found.', 404);

    const scopedDepts = this.departments.filter(
      (d) =>
        election.participatingDepartmentIds.includes(d.id) &&
        (!actor.departmentId || d.id === actor.departmentId)
    );
    const scopedDeptIds = new Set(scopedDepts.map((d) => d.id));
    const scopedStudents = this.students.filter((s) => scopedDeptIds.has(s.departmentId));
    const nowMs = this.now().getTime();

    const allRows = scopedStudents.map((stu) => {
      const acc = this.accreditations.find(
        (a) => a.electionId === election.id && a.studentId === stu.id
      );
      const bio = acc
        ? this.biometricRefs.find((b) => b.accreditationId === acc.id && !b.deletedAt && b.livenessPassed)
        : undefined;
      const retry = this.getRetryBucket(election.id, stu.id);
      const ent = this.entitlements.find(
        (en) => en.electionId === election.id && en.studentId === stu.id
      );
      const manualApproved = Boolean(retry.manualReviewApproved || ent?.manualBiometricOverride);
      const pendingReview = this.manualReviews.some(
        (m) => m.electionId === election.id && m.studentId === stu.id && m.status === 'pending'
      );
      const latestResult = this.facialResults.find(
        (r) => r.electionId === election.id && r.studentId === stu.id
      );
      const stuCreds = this.votingCreds
        .filter((vc) => vc.electionId === election.id && vc.studentId === stu.id)
        .sort((a, b) => b.issuedAt.localeCompare(a.issuedAt));
      const latestCred = stuCreds[0] ?? null;
      const activeCred = stuCreds.find((vc) => {
        const st = this.resolveCredentialStatus(vc);
        return st === 'active' || st === 'issued';
      });
      const revokedCount = stuCreds.filter((vc) => {
        const st = this.resolveCredentialStatus(vc);
        return st === 'revoked' || st === 'suspended';
      }).length;

      let verificationStatus: FacialVerificationOutcome | 'not_started' = 'not_started';
      if (bio || manualApproved) verificationStatus = 'verified';
      else if (pendingReview) verificationStatus = 'requires_manual_review';
      else if (latestResult) verificationStatus = latestResult.overallStatus;

      return {
        studentId: stu.id,
        matricNumber: stu.matricNumber,
        fullName: stu.fullName,
        departmentId: stu.departmentId,
        departmentCode: stu.departmentCode,
        departmentName: stu.departmentName,
        academicLevel: stu.academicLevel,
        accreditationStatus: (acc?.status ?? 'not_accredited') as AccreditationStatus,
        verificationStatus,
        biometricEnrolled: Boolean(bio),
        manualReviewApproved: manualApproved,
        recoveryAuthorized: retry.recoveryAuthorized,
        failedVerificationAttempts: retry.failedAttempts,
        cooldownUntilIso:
          retry.cooldownUntil && retry.cooldownUntil > nowMs
            ? new Date(retry.cooldownUntil).toISOString()
            : null,
        publicCredentialId: (activeCred ?? latestCred)?.publicCredentialId ?? null,
        credentialStatus: activeCred
          ? this.resolveCredentialStatus(activeCred)
          : latestCred
            ? this.resolveCredentialStatus(latestCred)
            : null,
        credentialIssuedAt: (activeCred ?? latestCred)?.issuedAt ?? null,
        credentialLastValidatedAt: (activeCred ?? latestCred)?.lastValidatedAt ?? null,
        revokedCount,
      };
    });

    const accreditedRows = allRows.filter((r) => r.accreditationStatus === 'accredited');
    const totalAccredited = accreditedRows.length;
    const successfullyVerified = accreditedRows.filter((r) => r.verificationStatus === 'verified').length;
    const requiringFacialVerification = accreditedRows.filter(
      (r) => r.verificationStatus !== 'verified'
    ).length;
    const failedAttempts = this.facialResults.filter(
      (r) =>
        r.electionId === election.id &&
        (r.overallStatus === 'failed' || r.overallStatus === 'expired')
    ).length;
    const scopedReviews = this.manualReviews.filter(
      (m) => m.electionId === election.id && scopedDeptIds.has(m.departmentId)
    );
    const pendingManualReviews = scopedReviews.filter((m) => m.status === 'pending').length;

    const scopedCreds = this.votingCreds.filter(
      (vc) =>
        vc.electionId === election.id &&
        scopedStudents.some((s) => s.id === vc.studentId)
    );
    const activeCredentials = scopedCreds.filter((vc) => {
      const st = this.resolveCredentialStatus(vc);
      return st === 'active' || st === 'issued';
    }).length;
    const suspendedOrRevokedCredentials = scopedCreds.filter((vc) => {
      const st = this.resolveCredentialStatus(vc);
      return st === 'suspended' || st === 'revoked';
    }).length;

    const byDepartment = scopedDepts.map((dept) => {
      const deptAcc = accreditedRows.filter((r) => r.departmentId === dept.id);
      const verified = deptAcc.filter((r) => r.verificationStatus === 'verified').length;
      const credAct = deptAcc.filter(
        (r) => r.credentialStatus === 'active' || r.credentialStatus === 'issued'
      ).length;
      const pend = scopedReviews.filter(
        (m) => m.departmentId === dept.id && m.status === 'pending'
      ).length;
      return {
        departmentId: dept.id,
        code: dept.code,
        name: dept.name,
        accredited: deptAcc.length,
        verified,
        credentialsActive: credAct,
        pendingReviews: pend,
        completionPct: deptAcc.length > 0 ? Math.round((verified / deptAcc.length) * 100) : 0,
      };
    });

    const levels = [100, 200, 300, 400, 500];
    const byLevel = levels.map((lvl) => {
      const lvlAcc = accreditedRows.filter((r) => r.academicLevel === lvl);
      const verified = lvlAcc.filter((r) => r.verificationStatus === 'verified').length;
      const credAct = lvlAcc.filter(
        (r) => r.credentialStatus === 'active' || r.credentialStatus === 'issued'
      ).length;
      return {
        level: lvl,
        accredited: lvlAcc.length,
        verified,
        credentialsActive: credAct,
        completionPct: lvlAcc.length > 0 ? Math.round((verified / lvlAcc.length) * 100) : 0,
      };
    });

    let filtered = allRows;
    if (filters?.q?.trim()) {
      const needle = filters.q.trim().toLowerCase();
      filtered = filtered.filter(
        (r) =>
          r.fullName.toLowerCase().includes(needle) ||
          r.matricNumber.toLowerCase().includes(needle) ||
          (r.publicCredentialId?.toLowerCase().includes(needle) ?? false)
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
    if (filters?.status) {
      if (filters.status === 'accredited_pending_verification') {
        filtered = filtered.filter(
          (r) => r.accreditationStatus === 'accredited' && r.verificationStatus !== 'verified'
        );
      } else if (filters.status === 'suspended_or_revoked') {
        filtered = filtered.filter(
          (r) => r.credentialStatus === 'suspended' || r.credentialStatus === 'revoked'
        );
      } else {
        filtered = filtered.filter((r) => r.verificationStatus === filters.status);
      }
    }

    return {
      election: {
        id: election.id,
        title: election.title,
        academicSession: election.academicSession,
        status: election.status,
      },
      serverTimeIso: this.now().toISOString(),
      votingCodePepperConfigured: isVotingCodePepperConfigured(),
      provider: {
        name: this.biometricProvider.name,
        displayName: this.biometricProvider.displayName,
        isLiveConfigured: this.biometricProvider.isLiveConfigured,
        mode: this.biometricProvider.providerMode,
        processingRegion: this.biometricProvider.processingRegion,
      },
      providerEvaluationMatrix: BIOMETRIC_PROVIDER_EVALUATION_MATRIX,
      metrics: {
        totalAccredited,
        requiringFacialVerification,
        successfullyVerified,
        failedAttempts,
        pendingManualReviews,
        credentialsIssued: scopedCreds.length,
        activeCredentials,
        suspendedOrRevokedCredentials,
      },
      byDepartment,
      byLevel,
      records: filtered.map(({ departmentId: _did, ...safe }) => safe),
      manualReviews: scopedReviews.slice(0, 50).map(({ studentId: _sid, departmentId: _did, ...safe }) => safe),
      credentialEvents: this.credentialEvents.slice(0, 60),
      securityEvents: this.securityEvents.slice(0, 60),
    };
  }

  /**
   * Officer credential management (NEVER reveals plaintext voting credential to admins!).
   */
  async adminManageCredential(
    actor: AuthSessionUser,
    electionId: string,
    studentId: string,
    input: { action: 'suspend' | 'reinstate' | 'revoke' | 'authorize_recovery'; reason: string }
  ): Promise<{ message: string; credentialStatus: VotingCredentialStatus | null }> {
    if (input.action === 'authorize_recovery') {
      if (!hasPermission(actor.role, 'manage_credentials') && !hasPermission(actor.role, 'recover_voting_code')) {
        throw new DomainError('Your role is not permitted to authorize credential recovery.', 403);
      }
    } else {
      this.assertAdminPerm(actor, 'manage_credentials');
    }

    const cleanReason = sanitizePlainText(input.reason, 500);
    if (cleanReason.length < 8) {
      throw new DomainError('A documented reason (min 8 characters) is required for this action.', 400);
    }

    const student = this.students.find((s) => s.id === studentId);
    if (!student) throw new DomainError('Student record not found.', 404);
    if (actor.departmentId && student.departmentId !== actor.departmentId) {
      throw new DomainError('You may only manage credentials for students in your assigned department.', 403);
    }

    const nowIso = this.now().toISOString();
    const stuCreds = this.votingCreds
      .filter((vc) => vc.electionId === electionId && vc.studentId === student.id)
      .sort((a, b) => b.issuedAt.localeCompare(a.issuedAt));
    const latest = stuCreds[0] ?? null;

    if (input.action === 'authorize_recovery') {
      const retry = this.getRetryBucket(electionId, student.id);
      retry.recoveryAuthorized = true;
      retry.cooldownUntil = null;
      this.credentialEvents.unshift({
        id: `cev_${crypto.randomUUID().slice(0, 8)}`,
        eventType: 'recovery_authorized',
        publicCredentialId: latest?.publicCredentialId ?? 'PENDING-RECOVERY',
        studentMatric: student.matricNumber,
        departmentCode: student.departmentCode,
        actorLabel: actor.fullName,
        actorRole: actor.role!,
        details: `Authorized controlled self-service credential recovery. Reason: ${cleanReason}`,
        createdAt: nowIso,
      });
      this.recordAudit({
        electionId,
        actorName: actor.fullName,
        actorRole: actor.role!,
        action: 'credential.recovery_authorized',
        targetType: 'student',
        targetId: student.id,
        details: `Authorized controlled credential recovery for ${student.matricNumber}. Plaintext credential remains student-only. Reason: ${cleanReason}`,
      });
      await this.safeNotify({
        eventType: 'voting_credential_recovered',
        recipientLabel: student.matricNumber,
        email: student.verifiedEmail,
        phone: student.verifiedPhone,
        title: 'Credential Recovery Authorized',
        body: `An authorized Election Officer enabled controlled voting credential recovery for your account. Sign in to the Student Portal to generate your replacement credential.`,
      });
      return {
        message: `Controlled recovery authorized for ${student.matricNumber}. The student will generate their own replacement credential (never displayed to administrators).`,
        credentialStatus: latest ? this.resolveCredentialStatus(latest) : null,
      };
    }

    if (!latest) {
      throw new DomainError('No voting credential exists for this student in the selected election.', 404);
    }

    const pubId = latest.publicCredentialId ?? latest.id;
    if (input.action === 'suspend') {
      latest.status = 'suspended';
      latest.isActive = false;
      latest.suspendedAt = nowIso;
      latest.suspendedReason = cleanReason;
      for (const vas of this.voteAuthSessions) {
        if (vas.electionId === electionId && vas.studentId === student.id && !vas.invalidatedAt) {
          vas.invalidatedAt = nowIso;
          vas.invalidationReason = 'credential_suspended';
        }
      }
      this.credentialEvents.unshift({
        id: `cev_${crypto.randomUUID().slice(0, 8)}`,
        eventType: 'suspended',
        publicCredentialId: pubId,
        studentMatric: student.matricNumber,
        departmentCode: student.departmentCode,
        actorLabel: actor.fullName,
        actorRole: actor.role!,
        details: `Credential suspended. Reason: ${cleanReason}`,
        createdAt: nowIso,
      });
      this.recordAudit({
        electionId,
        actorName: actor.fullName,
        actorRole: actor.role!,
        action: 'credential.suspended',
        targetType: 'voting_credential',
        targetId: pubId,
        details: `Suspended credential ${pubId} for ${student.matricNumber}. Reason: ${cleanReason}`,
      });
      return { message: `Credential ${pubId} suspended.`, credentialStatus: 'suspended' };
    }

    if (input.action === 'reinstate') {
      if (this.resolveCredentialStatus(latest) !== 'suspended') {
        throw new DomainError('Only a suspended credential can be reinstated. Revoked credentials are permanent.', 409);
      }
      latest.status = 'active';
      latest.isActive = true;
      latest.suspendedAt = null;
      latest.suspendedReason = null;
      this.credentialEvents.unshift({
        id: `cev_${crypto.randomUUID().slice(0, 8)}`,
        eventType: 'reinstated',
        publicCredentialId: pubId,
        studentMatric: student.matricNumber,
        departmentCode: student.departmentCode,
        actorLabel: actor.fullName,
        actorRole: actor.role!,
        details: `Suspended credential reinstated. Reason: ${cleanReason}`,
        createdAt: nowIso,
      });
      this.recordAudit({
        electionId,
        actorName: actor.fullName,
        actorRole: actor.role!,
        action: 'credential.reinstated',
        targetType: 'voting_credential',
        targetId: pubId,
        details: `Reinstated credential ${pubId} for ${student.matricNumber}. Reason: ${cleanReason}`,
      });
      return { message: `Credential ${pubId} reinstated to active.`, credentialStatus: 'active' };
    }

    // Permanent revocation
    latest.status = 'revoked';
    latest.isActive = false;
    latest.revokedAt = nowIso;
    latest.revokeReason = cleanReason;
    for (const vas of this.voteAuthSessions) {
      if (vas.electionId === electionId && vas.studentId === student.id && !vas.invalidatedAt) {
        vas.invalidatedAt = nowIso;
        vas.invalidationReason = 'credential_revoked';
      }
    }
    this.credentialEvents.unshift({
      id: `cev_${crypto.randomUUID().slice(0, 8)}`,
      eventType: 'revoked',
      publicCredentialId: pubId,
      studentMatric: student.matricNumber,
      departmentCode: student.departmentCode,
      actorLabel: actor.fullName,
      actorRole: actor.role!,
      details: `Credential permanently revoked. Reason: ${cleanReason}`,
      createdAt: nowIso,
    });
    this.recordAudit({
      electionId,
      actorName: actor.fullName,
      actorRole: actor.role!,
      action: 'credential.revoked',
      targetType: 'voting_credential',
      targetId: pubId,
      details: `Revoked credential ${pubId} for ${student.matricNumber}. Reason: ${cleanReason}`,
    });
    await this.safeNotify({
      eventType: 'voting_credential_revoked',
      recipientLabel: student.matricNumber,
      email: student.verifiedEmail,
      phone: student.verifiedPhone,
      title: 'Voting Credential Revoked',
      body: `Your voting credential (${pubId}) has been revoked by an authorized Election Officer. Contact the Election Committee for details.`,
    });
    return { message: `Credential ${pubId} permanently revoked.`, credentialStatus: 'revoked' };
  }

  /**
   * Resolve a student's manual verification review request.
   * Never alters the specialist provider's immutable match outcome; records a separate committee decision.
   */
  async adminResolveManualVerificationReview(
    actor: AuthSessionUser,
    reviewId: string,
    input: { decision: 'approved' | 'rejected'; reason: string }
  ): Promise<ManualVerificationReviewView> {
    this.assertAdminPerm(actor, 'resolve_verification_reviews');
    const cleanReason = sanitizePlainText(input.reason, 500);
    if (cleanReason.length < 8) {
      throw new DomainError('A documented review reason (min 8 characters) is required.', 400);
    }
    const review = this.manualReviews.find((m) => m.id === reviewId);
    if (!review) throw new DomainError('Manual verification review request not found.', 404);
    if (review.status !== 'pending') {
      throw new DomainError(`This review request is already ${review.status}.`, 409);
    }

    const nowIso = this.now().toISOString();
    review.status = input.decision;
    review.reviewedBy = actor.fullName;
    review.reviewedRole = actor.role!;
    review.reviewReason = cleanReason;
    review.reviewedAt = nowIso;

    const student = this.students.find((s) => s.id === review.studentId);
    const retry = this.getRetryBucket(review.electionId, review.studentId);

    if (input.decision === 'approved') {
      retry.manualReviewApproved = true;
      retry.cooldownUntil = null;
      const ent = this.entitlements.find(
        (en) => en.electionId === review.electionId && en.studentId === review.studentId
      );
      if (ent) {
        ent.manualBiometricOverride = true;
      }
    }

    this.recordAudit({
      electionId: review.electionId,
      actorName: actor.fullName,
      actorRole: actor.role!,
      action: `verification.manual_review_${input.decision}`,
      targetType: 'manual_verification_review',
      targetId: review.id,
      details: `${input.decision.toUpperCase()} manual verification review for ${review.studentMatric}. Provider results remain untouched. Reason: ${cleanReason}`,
    });

    if (student) {
      await this.safeNotify({
        eventType:
          input.decision === 'approved'
            ? 'facial_verification_completed'
            : 'verification_requires_assistance',
        recipientLabel: student.matricNumber,
        email: student.verifiedEmail,
        phone: student.verifiedPhone,
        title:
          input.decision === 'approved'
            ? 'Manual Verification Review Approved'
            : 'Manual Verification Review Update',
        body:
          input.decision === 'approved'
            ? 'Your manual identity verification review was approved. You may now return to the Student Portal to issue your voting credential.'
            : `Your manual verification review was not approved: ${cleanReason}. Contact the Election Committee for next steps.`,
      });
    }

    const { studentId: _sid, departmentId: _did, ...safe } = review;
    return safe;
  }

  /** Helper strictly for security tests to inspect whether any plaintext credential exists in memory/logs. */
  getCredentialStorageSnapshotForAudit(electionId: string) {
    return this.votingCreds
      .filter((vc) => vc.electionId === electionId)
      .map((vc) => ({
        publicCredentialId: vc.publicCredentialId,
        codeHash: vc.codeHash,
        status: this.resolveCredentialStatus(vc),
      }));
  }
}

export const electionEngine = new ElectionEngine();
