/**
 * Shared domain types for DEPT-VOTE (used by both Express server and React client).
 */

export type ElectionStatus =
  | 'draft'
  | 'scheduled'
  | 'candidate_registration_open'
  | 'accreditation_open'
  | 'accreditation_closed'
  | 'ready_for_voting'
  | 'voting_open'
  | 'voting_closed'
  | 'results_under_review'
  | 'results_verified'
  | 'published';

export const ELECTION_STATUS_ORDER: ElectionStatus[] = [
  'draft',
  'scheduled',
  'candidate_registration_open',
  'accreditation_open',
  'accreditation_closed',
  'ready_for_voting',
  'voting_open',
  'voting_closed',
  'results_under_review',
  'results_verified',
  'published',
];

export const ELECTION_STATUS_LABELS: Record<ElectionStatus, string> = {
  draft: 'Draft',
  scheduled: 'Scheduled',
  candidate_registration_open: 'Candidate Registration Open',
  accreditation_open: 'Accreditation Open',
  accreditation_closed: 'Accreditation Closed',
  ready_for_voting: 'Ready for Voting',
  voting_open: 'Voting Open',
  voting_closed: 'Voting Closed',
  results_under_review: 'Results Under Review',
  results_verified: 'Results Verified',
  published: 'Published',
};

export type CandidateApplicationStatus =
  | 'draft'
  | 'submitted'
  | 'pending_review'
  | 'approved'
  | 'rejected'
  | 'withdrawn'
  | 'disqualified';

export type AccreditationStatus =
  | 'not_accredited'
  | 'pending_verification'
  | 'verified'
  | 'accredited'
  | 'rejected'
  | 'suspended'
  | 'revoked';

export type AdminRoleType =
  | 'super_admin'
  | 'election_chairperson'
  | 'registration_officer'
  | 'candidate_officer'
  | 'technical_officer'
  | 'results_officer';

export const ADMIN_ROLE_LABELS: Record<AdminRoleType, string> = {
  super_admin: 'Super Administrator',
  election_chairperson: 'Election Chairperson',
  registration_officer: 'Registration Officer',
  candidate_officer: 'Candidate Officer',
  technical_officer: 'Technical Officer',
  results_officer: 'Results Officer',
};

export type BallotChoiceType = 'candidate' | 'yes' | 'no' | 'abstain';

export interface Faculty {
  id: string;
  code: string;
  name: string;
  tagline: string;
  description: string;
  deanName: string;
}

export interface Department {
  id: string;
  facultyId: string;
  code: string;
  name: string;
  hodName: string;
  description?: string;
  logoUrl?: string | null;
  studentCount?: number;
}

export interface StudentRecord {
  id: string;
  facultyId: string;
  departmentId: string;
  departmentCode: string;
  departmentName: string;
  matricNumber: string;
  fullName: string;
  academicLevel: number;
  academicSession?: string;
  studentStatus?: 'active' | 'deferred' | 'graduated' | 'withdrawn' | 'suspended';
  verifiedEmail: string | null;
  verifiedPhone: string | null;
  isEligible: boolean;
  accountStatus?: StudentAccountStatus;
  hasAccount?: boolean;
  accreditationStatus?: AccreditationStatus;
  hasVoted?: boolean;
}

export interface ElectionSettings {
  allowAbstention: boolean;
  displayCandidateLevel: boolean;
  requireBiometricAccreditation: boolean;
  requireBiometricVoting: boolean;
  requireDeviceBinding: boolean;
  maxCodeAttempts: number;
  maxBiometricRetries: number;
  biometricRetentionDays: number;
  autoPublishApprovedCandidates?: boolean;
  maxCandidatePhotoKb?: number;
}

export interface Election {
  id: string;
  facultyId: string;
  title: string;
  academicSession: string;
  description: string;
  guidelines: string;
  eligibilityRules: string;
  status: ElectionStatus;
  candidateRegOpensAt: string;
  candidateRegClosesAt: string;
  candidateApprovalDeadlineAt: string;
  accreditationOpensAt: string;
  accreditationClosesAt: string;
  votingOpensAt: string;
  votingClosesAt: string;
  votingOpenedAt?: string | null;
  votingOpenedByName?: string | null;
  votingClosedAt?: string | null;
  votingClosedByName?: string | null;
  registrationStatus?: 'open' | 'closed';
  registrationOpenedAt?: string | null;
  registrationOpenedByName?: string | null;
  registrationClosedAt?: string | null;
  registrationClosedByName?: string | null;
  candidateListLocked: boolean;
  candidateListLockedAt: string | null;
  participatingDepartmentIds: string[];
  settings: ElectionSettings;
}

export interface Position {
  id: string;
  electionId: string;
  title: string;
  description: string;
  displayOrder: number;
  minLevel: number;
  approvedCandidateCount?: number;
  ballotMode?: 'omitted' | 'uncontested' | 'contested';
}

export interface ManifestoSections {
  vision?: string;
  mission?: string;
  mainObjectives?: string;
  proposedInitiatives?: string;
  welfare?: string;
  academics?: string;
  departmentalDevelopment?: string;
  accountability?: string;
  implementationStrategy?: string;
}

export interface PhotoPosition {
  x: number; // 0..100 object-position X %
  y: number; // 0..100 object-position Y %
  zoom: number; // 1..2 scale
}

export type CandidateReviewAction =
  | 'submitted'
  | 'revised'
  | 'pending_review'
  | 'flag_incomplete'
  | 'internal_note'
  | 'request_correction'
  | 'approved'
  | 'rejected'
  | 'disqualified'
  | 'withdrawn'
  | 'published'
  | 'unpublished';

export interface CandidateApplicationRevision {
  id: string;
  applicationId: string;
  revisionNumber: number;
  changeSummary: string;
  submittedByLabel: string;
  createdAt: string;
  snapshot: {
    phone: string;
    email: string;
    biography: string;
    educationalBackground: string;
    leadershipExperience: string;
    previousResponsibilities: string;
    achievements: string[];
    campaignStatement: string;
    manifestoSummary: string;
    manifestoFull: string;
    manifestoSections: ManifestoSections;
    proposedPlans: string[];
    photoUrl: string | null;
  };
}

export interface CandidateReviewRecord {
  id: string;
  applicationId: string;
  electionId: string;
  reviewerName: string;
  reviewerRole: string;
  action: CandidateReviewAction;
  previousStatus: CandidateApplicationStatus | null;
  newStatus: CandidateApplicationStatus | null;
  candidateFeedback: string | null;
  /** Strictly stripped from candidate-facing API responses */
  internalNote?: string | null;
  isVisibleToCandidate: boolean;
  createdAt: string;
}

export interface CandidateListSnapshot {
  id: string;
  electionId: string;
  snapshotVersion: number;
  lockedByName: string;
  totalApproved: number;
  totalPublished: number;
  snapshotHash: string;
  notes: string;
  createdAt: string;
  positions: Array<{
    positionId: string;
    positionTitle: string;
    candidates: Array<{
      candidateId: string;
      applicationId: string;
      applicationReference: string;
      displayName: string;
      departmentCode: string;
      academicLevel: number;
      isPublished: boolean;
      ballotOrder: number;
    }>;
  }>;
}

export interface CandidateEligibilityCheck {
  eligible: boolean;
  checks: Array<{
    key: string;
    label: string;
    passed: boolean;
    message: string;
  }>;
  student: {
    fullName: string;
    matricNumber: string;
    facultyId: string;
    facultyName: string;
    departmentId: string;
    departmentCode: string;
    departmentName: string;
    academicLevel: number;
    verifiedEmail: string | null;
    verifiedPhone: string | null;
  } | null;
  electionStatus: ElectionStatus | null;
  registrationOpen: boolean;
  eligibilityRulesConfigured: boolean;
  registrationClosesAt: string | null;
  availablePositionIds: string[];
}

export interface CandidateLockPreview {
  electionId: string;
  electionTitle: string;
  candidateListLocked: boolean;
  candidateListLockedAt: string | null;
  totalApproved: number;
  totalPublished: number;
  totalUnpublishedApproved: number;
  unresolvedIssues: Array<{
    applicationId: string;
    applicationReference: string;
    fullName: string;
    positionTitle: string;
    status: CandidateApplicationStatus;
    issue: string;
  }>;
  missingProfileWarnings: Array<{
    applicationId: string;
    applicationReference: string;
    fullName: string;
    positionTitle: string;
    missingFields: string[];
  }>;
  byPosition: Array<{
    positionId: string;
    positionTitle: string;
    minLevel: number;
    approvedCount: number;
    publishedCount: number;
    ballotMode: 'omitted' | 'uncontested' | 'contested';
    candidates: Array<{
      candidateId: string;
      applicationId: string;
      applicationReference: string;
      fullName: string;
      departmentCode: string;
      academicLevel: number;
      photoUrl: string | null;
      isPublished: boolean;
      ballotOrder: number;
    }>;
  }>;
  snapshots: CandidateListSnapshot[];
}

/** Publicly safe candidate profile — NEVER contains phone, email, or matric PII */
export interface PublicCandidateProfile {
  id: string;
  electionId: string;
  positionId: string;
  positionTitle: string;
  displayName: string;
  departmentId: string;
  departmentName: string;
  departmentCode: string;
  academicLevel: number | null;
  photoUrl: string | null;
  photoPosition?: PhotoPosition;
  shortBiography: string;
  campaignStatement?: string;
  educationalBackground?: string;
  achievements?: string[];
  manifestoIntro: string;
  fullManifesto: string;
  manifestoSections?: ManifestoSections;
  leadershipExperience: string;
  proposedPlans: string[];
  ballotOrder: number;
}

/** Private candidate application (visible only to applicant and authorized officers) */
export interface CandidateApplication {
  id: string;
  applicationReference: string;
  electionId: string;
  positionId: string;
  positionTitle: string;
  studentId: string;
  fullName: string;
  matricNumber: string;
  facultyId: string;
  facultyName?: string;
  departmentId: string;
  departmentCode: string;
  departmentName: string;
  academicLevel: number;
  phone: string;
  email: string;
  photoUrl: string | null;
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
  declarationAcceptedAt?: string | null;
  status: CandidateApplicationStatus;
  isPublished?: boolean;
  publishedCandidateId?: string | null;
  correctionRequested?: boolean;
  correctionFeedback?: string | null;
  correctionRequestedAt?: string | null;
  completenessFlagged?: boolean;
  completenessFlagNote?: string | null;
  revisionCount?: number;
  reviewReason: string | null;
  reviewedByName: string | null;
  reviewedAt: string | null;
  submittedAt: string | null;
  updatedAt: string;
  revisions?: CandidateApplicationRevision[];
  reviewHistory?: CandidateReviewRecord[];
}

export type AnnouncementCategory =
  | 'general'
  | 'registration'
  | 'voting'
  | 'results'
  | 'important';

export const ANNOUNCEMENT_CATEGORY_LABELS: Record<AnnouncementCategory, string> = {
  general: 'General',
  registration: 'Registration',
  voting: 'Voting',
  results: 'Election Results',
  important: 'Important Notice',
};

export type AnnouncementAudience = 'all_students' | 'admins' | 'public';

export type AnnouncementStatus = 'draft' | 'scheduled' | 'published' | 'withdrawn';

export interface Announcement {
  id: string;
  electionId: string;
  title: string;
  category: AnnouncementCategory | string;
  summary?: string;
  body: string;
  imageUrl?: string | null;
  departmentId?: string | null;
  audience?: AnnouncementAudience;
  status?: AnnouncementStatus;
  isPublished: boolean;
  isPinned?: boolean;
  scheduledFor?: string | null;
  publishedAt: string;
  updatedAt?: string | null;
  withdrawnAt?: string | null;
  withdrawnReason?: string | null;
  actionRoute?: string | null;
  dedupeKey?: string | null;
  sourceEvent?: string | null;
  authorId?: string | null;
  authorLabel: string;
}


export interface BallotPositionItem {
  positionId: string;
  title: string;
  description: string;
  displayOrder: number;
  mode: 'uncontested' | 'contested';
  allowAbstention: boolean;
  candidates: Array<{
    id: string;
    displayName: string;
    departmentCode: string;
    departmentName: string;
    academicLevel: number | null;
    photoUrl: string | null;
  }>;
}

export interface UnavailableBallotPosition {
  positionId: string;
  title: string;
  description: string;
  displayOrder: number;
  reason: string;
}

export interface BallotSelectionInput {
  positionId: string;
  candidateId: string | null;
  choiceType: BallotChoiceType;
}

export interface VotingReceipt {
  receiptCode: string;
  electionTitle: string;
  academicSession: string;
  votedAt: string;
  departmentName: string;
  status: 'accepted_immutable';
}

export interface PublicReceiptVerificationResult {
  verified: boolean;
  receiptCode: string;
  electionId: string | null;
  electionTitle: string | null;
  academicSession: string | null;
  recordedAt: string | null;
  electionStatus: ElectionStatus | null;
  message: string;
  secrecyNotice: string;
}

export interface PublicTurnoutDepartmentRow {
  departmentId: string;
  departmentCode: string;
  departmentName: string;
  eligibleCount: number;
  approvedAccountsCount: number;
  accreditedCount: number;
  votedCount: number;
  turnoutPct: number;
}

export interface PublicTurnoutLevelRow {
  level: number;
  eligibleCount: number;
  accreditedCount: number;
  votedCount: number;
  turnoutPct: number;
}

export interface PublicTurnoutReport {
  electionId: string;
  electionTitle: string;
  academicSession: string;
  electionStatus: ElectionStatus;
  serverTimeIso: string;
  votingOpensAt: string;
  votingClosesAt: string;
  totals: {
    eligibleCount: number;
    approvedAccountsCount: number;
    accreditedCount: number;
    votedCount: number;
    turnoutPct: number;
  };
  byDepartment: PublicTurnoutDepartmentRow[];
  byLevel: PublicTurnoutLevelRow[];
  talliesNote: string;
}

export interface PositionResultEntry {
  candidateId: string | null;
  displayName: string;
  departmentCode: string;
  photoUrl: string | null;
  voteCount: number;
  yesCount: number;
  noCount: number;
  percentage: number;
  outcome: 'elected' | 'not_elected' | 'tied';
}

export interface PositionResultSummary {
  positionId: string;
  positionTitle: string;
  displayOrder: number;
  ballotMode: 'uncontested' | 'contested';
  totalBallotsForPosition: number;
  abstentionCount: number;
  outcomeNote: string;
  entries: PositionResultEntry[];
}

export interface ResultPublicationReport {
  electionId: string;
  electionTitle: string;
  academicSession: string;
  totalEligible: number;
  totalAccredited: number;
  totalParticipations: number;
  totalAnonymousBallots: number;
  turnoutPercentage: number;
  reconciliationMatched: boolean;
  reconciliationHash: string;
  reconciliationNotes: string;
  verifiedByName: string | null;
  verifiedAt: string | null;
  approvedByName: string | null;
  published: boolean;
  publishedAt: string | null;
  positions: PositionResultSummary[];
}

export interface AuditLogEntry {
  id: string;
  electionId: string | null;
  actorId?: string | null;
  actorName: string;
  actorRole: string;
  action: string;
  targetType: string;
  targetId: string | null;
  details: string;
  createdAt: string;
}

export interface NotificationItem {
  id: string;
  electionId?: string | null;
  announcementId?: string | null;
  channel: 'in_app' | 'email' | 'sms' | 'push';
  eventType: string;
  category?: AnnouncementCategory;
  recipientScope?: 'all_students' | 'admins' | 'user';
  recipientUserId?: string | null;
  recipientLabel: string;
  title: string;
  body: string;
  actionRoute?: string | null;
  dedupeKey?: string | null;
  deliveryStatus: 'queued' | 'sent' | 'failed' | 'not_configured' | 'sandbox' | 'read' | 'expired';
  deliveryDetail?: string | null;
  providerMessageId?: string | null;
  createdAt: string;
}

export interface UserNotificationView extends NotificationItem {
  read: boolean;
  readAt: string | null;
}

export interface NotificationDeliveryRecord {
  id: string;
  notificationId: string;
  subscriptionId?: string | null;
  userId?: string | null;
  channel: 'in_app' | 'push' | 'email' | 'sms';
  status: 'queued' | 'sent' | 'failed' | 'expired' | 'not_configured';
  errorDetail?: string | null;
  createdAt: string;
}

export interface PushSubscriptionInput {
  endpoint: string;
  keys: {
    p256dh: string;
    auth: string;
  };
  userAgent?: string | null;
}

export interface PushStatusView {
  configured: boolean;
  subscribed: boolean;
  activeDevices: number;
  vapidPublicKey: string | null;
}

export interface AdminUserAccount {
  id: string;
  fullName: string;
  email: string;
  role: AdminRoleType;
  departmentId: string | null;
  departmentName: string;
  isActive: boolean;
  hasPersonalPassword?: boolean;
  passwordUpdatedAt?: string | null;
  passwordUpdatedBy?: string | null;
  mustChangePassword?: boolean;
}

export interface IntegrationStatus {
  supabaseConfigured: boolean;
  resendConfigured: boolean;
  termiiConfigured: boolean;
  otpEmailAvailable: boolean;
  otpSmsAvailable: boolean;
  otpRequired: boolean;
  adminPasscodeConfigured: boolean;
  adminClaimed: boolean;
  serverTimeIso: string;
}

export interface AuthSessionUser {
  kind: 'student' | 'candidate' | 'admin';
  id: string;
  accountId?: string;
  fullName: string;
  email: string;
  matricNumber?: string;
  departmentId?: string | null;
  departmentCode?: string;
  departmentName?: string;
  academicLevel?: number;
  accountStatus?: StudentAccountStatus;
  role?: AdminRoleType;
  permissions?: string[];
  mustChangePassword?: boolean;
  credentialVersion?: number;
}

// ============================================================================
// ADMINISTRATOR-CONTROLLED STUDENT APPROVAL & SECURE AUTHENTICATION TYPES
// ============================================================================

export type StudentAccountStatus =
  | 'unregistered'
  | 'registered'
  | 'pending_verification'
  | 'pending_admin_approval'
  | 'approved'
  | 'rejected'
  | 'suspended'
  | 'revoked';

export const STUDENT_ACCOUNT_STATUS_LABELS: Record<StudentAccountStatus, string> = {
  unregistered: 'Unregistered',
  registered: 'Registered',
  pending_verification: 'Pending Verification',
  pending_admin_approval: 'Pending Admin Approval',
  approved: 'Approved',
  rejected: 'Rejected',
  suspended: 'Suspended',
  revoked: 'Revoked',
};

export type RegisterMatchStatus = 'exact_match' | 'discrepancy_flagged' | 'manual_review';

export type ElectionEligibilityStatus = 'eligible' | 'ineligible' | 'pending_review' | 'excluded';

export type ParticipationStatus = 'not_yet_voted' | 'vote_submitted' | 'participation_review';

export interface RegisterMatchDiscrepancy {
  field: 'full_name' | 'department' | 'academic_level' | 'email' | 'phone' | 'student_status';
  submittedValue: string;
  officialValue: string;
  severity: 'low' | 'medium' | 'high';
  note: string;
}

export type StudentApprovalActionType =
  | 'registered'
  | 'email_verified'
  | 'phone_verified'
  | 'recommended_approve'
  | 'recommended_reject'
  | 'approved'
  | 'batch_approved'
  | 'rejected'
  | 'correction_requested'
  | 'suspended'
  | 'restored'
  | 'revoked'
  | 'password_reset'
  | 'deleted';

export interface StudentApprovalHistoryEntry {
  id: string;
  studentAccountId: string;
  studentId: string;
  studentMatric: string;
  studentName: string;
  departmentCode: string;
  officerId: string | null;
  officerName: string;
  officerRole: string;
  action: StudentApprovalActionType;
  previousStatus: StudentAccountStatus;
  newStatus: StudentAccountStatus;
  reason: string;
  batchId: string | null;
  createdAt: string;
}

export interface StudentCorrectionRequest {
  id: string;
  studentId: string;
  studentMatric: string;
  studentName: string;
  departmentCode: string;
  fieldName: 'full_name' | 'department' | 'academic_level' | 'email' | 'phone' | 'student_status' | 'other';
  currentValue: string;
  requestedValue: string;
  supportingNote: string;
  status: 'pending' | 'approved' | 'rejected';
  reviewedBy: string | null;
  reviewedByName: string | null;
  reviewNote: string | null;
  reviewedAt: string | null;
  createdAt: string;
}

export interface StudentVerificationRowView {
  studentId: string;
  accountId: string | null;
  fullName: string;
  matricNumber: string;
  facultyCode: string;
  departmentId: string;
  departmentCode: string;
  departmentName: string;
  academicLevel: number;
  academicSession: string;
  studentStatus: 'active' | 'deferred' | 'graduated' | 'withdrawn' | 'suspended';
  officialEmailMasked: string;
  officialPhoneMasked: string;
  registeredEmailMasked: string;
  registeredPhoneMasked: string;
  emailVerified: boolean;
  phoneVerified: boolean;
  registeredAt: string | null;
  accountStatus: StudentAccountStatus;
  registerMatchStatus: RegisterMatchStatus | null;
  matchLabel: string;
  discrepancies: RegisterMatchDiscrepancy[];
  submittedSnapshot: {
    fullName?: string;
    departmentId?: string;
    academicLevel?: number;
    email?: string;
    phone?: string | null;
  } | null;
  assignedReviewerName: string | null;
  latestDecisionReason: string | null;
  approvedByName: string | null;
  approvedAt: string | null;
  eligibilityStatus: ElectionEligibilityStatus;
  participationStatus: ParticipationStatus;
  recommendation: {
    decision: 'approve' | 'reject';
    byName: string;
    reason: string;
    at: string;
  } | null;
}

export interface StudentBatchApprovalPreview {
  totalCandidates: number;
  exactMatchCount: number;
  discrepancyExcludedCount: number;
  ineligibleOrBlockedExcludedCount: number;
  departmentsRepresented: Array<{ code: string; name: string; count: number }>;
  eligibleStudentIds: string[];
  eligibleStudents: Array<{
    studentId: string;
    fullName: string;
    matricNumber: string;
    departmentCode: string;
    academicLevel: number;
    registeredEmailMasked: string;
  }>;
  excludedRecords: Array<{
    studentId: string;
    fullName: string;
    matricNumber: string;
    departmentCode: string;
    reason: string;
  }>;
}

export interface StudentBatchApprovalRecord {
  id: string;
  officerId: string;
  officerName: string;
  officerRole: string;
  totalReviewed: number;
  exactMatchCount: number;
  approvedCount: number;
  excludedCount: number;
  departmentsRepresented: string[];
  confirmationNote: string;
  createdAt: string;
}

export interface ElectionAccessCheckResult {
  allowed: boolean;
  accountStatus: StudentAccountStatus;
  eligibilityStatus: ElectionEligibilityStatus;
  participationStatus: ParticipationStatus;
  hasVoted: boolean;
  electionWindowOpen: boolean;
  reasons: string[];
  statusMessage: string;
}

export interface StudentApprovalPortalState {
  student: StudentRecord;
  account: {
    id: string;
    profileName?: string;
    email: string;
    phone: string | null;
    emailVerified: boolean;
    phoneVerified: boolean;
    hasRecoveryWord?: boolean;
    status: StudentAccountStatus;
    statusLabel: string;
    statusMessage: string;
    registerMatchStatus: RegisterMatchStatus;
    matchLabel: string;
    discrepancies: RegisterMatchDiscrepancy[];
    latestDecisionReason: string | null;
    registeredAt: string;
    approvedAt: string | null;
  };
  election: Election;
  serverTimeIso: string;
  accessCheck: ElectionAccessCheckResult;
  otpChannels: {
    emailAvailable: boolean;
    smsAvailable: boolean;
    otpRequired: boolean;
  };
  voting: {
    canVote: boolean;
    hasVoted: boolean;
    receipt: VotingReceipt | null;
  };
  availableElections?: Array<{
    id: string;
    title: string;
    academicSession: string;
    status: ElectionStatus;
    votingOpensAt: string;
    votingClosesAt: string;
    allowed: boolean;
    hasVoted: boolean;
    eligibilityStatus: ElectionEligibilityStatus;
    candidateCount: number;
  }>;
  correctionRequests: StudentCorrectionRequest[];
  approvalHistory: StudentApprovalHistoryEntry[];
}

export type RegistrationFailureReason =
  | 'not_found'
  | 'name_mismatch'
  | 'inactive_record'
  | 'ineligible_record'
  | 'already_registered'
  | 'invalid_format'
  | 'rate_limited';

export interface RegistrationFailureEntry {
  id: string;
  maskedMatric: string;
  reason: RegistrationFailureReason;
  createdAt: string;
}

export interface DuplicateMatricReportEntry {
  id: string;
  matricNumber: string;
  source: 'csv_import_existing' | 'csv_import_in_file' | 'register_audit';
  rowNumber: number | null;
  detail: string;
  createdAt: string;
}

export interface AdminStudentVerificationDashboardPayload {
  election: {
    id: string;
    title: string;
    academicSession: string;
    status: ElectionStatus;
  };
  serverTimeIso: string;
  otpChannels: {
    emailAvailable: boolean;
    smsAvailable: boolean;
    otpRequired: boolean;
  };
  metrics: {
    totalOfficialStudents: number;
    totalRegisteredAccounts: number;
    totalUnregistered: number;
    totalApproved: number;
    totalPendingApproval: number;
    totalRejected: number;
    totalSuspended: number;
    totalRevoked: number;
    totalRequiringReview: number;
    exactMatchPending: number;
    discrepancyPending: number;
    pendingCorrectionRequests: number;
    eligibleVoters: number;
    ineligibleVoters: number;
    votedCount: number;
    notVotedCount: number;
  };
  registrationFailureStats: {
    totalFailures: number;
    byReason: Record<string, number>;
    recent: RegistrationFailureEntry[];
  };
  duplicateMatricReports: DuplicateMatricReportEntry[];
  byDepartment: Array<{
    departmentId: string;
    code: string;
    name: string;
    official: number;
    registered: number;
    approved: number;
    pending: number;
    discrepancies: number;
    eligible: number;
    voted: number;
  }>;
  byLevel: Array<{
    level: number;
    official: number;
    registered: number;
    approved: number;
    pending: number;
    eligible: number;
    voted: number;
  }>;
  records: StudentVerificationRowView[];
  exceptionQueue: StudentVerificationRowView[];
  correctionRequests: StudentCorrectionRequest[];
  batchHistory: StudentBatchApprovalRecord[];
  approvalHistory: StudentApprovalHistoryEntry[];
}

export type StudentRegisterImportRowStatus =
  | 'valid'
  | 'duplicate_existing'
  | 'duplicate_in_file'
  | 'invalid';

export interface StudentRegisterImportDepartmentMapping {
  uploadedName: string;
  count: number;
  mapped: boolean;
  departmentId: string | null;
  departmentCode: string | null;
  departmentName: string | null;
  note: string | null;
}

export interface StudentRegisterImportPreviewRow {
  rowNumber: number;
  rawDepartment: string;
  rawLevel: string;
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
  status: StudentRegisterImportRowStatus;
  valid: boolean;
  errors: string[];
  warnings: string[];
}

export interface StudentRegisterImportPreview {
  fileName: string;
  fileType: 'csv' | 'xlsx';
  detectedHeaders: string[];
  missingRequiredColumns: string[];
  departmentMappings: StudentRegisterImportDepartmentMapping[];
  totalRows: number;
  validCount: number;
  duplicateExistingCount: number;
  duplicateInFileCount: number;
  rejectedCount: number;
  invalidCount: number;
  rows: StudentRegisterImportPreviewRow[];
  supabaseChecked: boolean;
  schemaNote: string | null;
}

export interface StudentRegisterImportCommitResult {
  fileName: string;
  importedCount: number;
  skippedDuplicatesCount: number;
  rejectedCount: number;
  sampleLimitApplied: number | null;
  supabaseSynced: boolean;
  supabaseMessage: string;
  auditLogId: string;
  importedAt: string;
  importedBy: string;
  invalidReportCsv: string;
}

export interface LivePositionResult {
  positionId: string;
  positionTitle: string;
  displayOrder: number;
  ballotMode: 'contested' | 'uncontested';
  totalValidSelections: number;
  abstentionCount: number;
  totalBallotsForPosition: number;
  outcomeNote: string;
  candidates: Array<{
    candidateId: string;
    displayName: string;
    departmentCode: string;
    photoUrl: string | null;
    voteCount: number;
    percentage: number;
    yesCount: number;
    yesPercentage: number;
    noCount: number;
    noPercentage: number;
    outcome: 'leading' | 'elected' | 'not_elected' | 'tied';
  }>;
}

export interface LiveElectionResultsReport {
  electionId: string;
  electionTitle: string;
  academicSession: string;
  electionStatus: ElectionStatus;
  updatedAtIso: string;
  totalRegistered?: number;
  totalEligible?: number;
  totalSubmittedBallots?: number;
  totalAnonymousBallots?: number;
  reconciliationMatched?: boolean;
  turnoutPct?: number;
  positions: LivePositionResult[];
}

export type ResultReviewStatus =
  | 'pending_review'
  | 'under_review'
  | 'cleared_for_declaration'
  | 'tie_unresolved'
  | 'requires_recount';

export const RESULT_REVIEW_STATUS_LABELS: Record<ResultReviewStatus, string> = {
  pending_review: 'Pending Review',
  under_review: 'Under Committee Review',
  cleared_for_declaration: 'Cleared for Declaration',
  tie_unresolved: 'Tie / Inconclusive — Pending Rules',
  requires_recount: 'Requires Audit / Recount',
};

export interface ResultReviewRecord {
  electionId: string;
  reviewStatus: ResultReviewStatus;
  remarks: string;
  reviewerId?: string | null;
  reviewerName: string;
  reviewerRole: string;
  updatedAt: string;
}

export interface ElectionReportEntry {
  candidateId: string;
  displayName: string;
  departmentCode: string;
  photoUrl: string | null;
  rank: number;
  voteCount: number;
  percentage: number;
  yesCount: number;
  yesPercentage: number;
  noCount: number;
  noPercentage: number;
  marginFromNext: number | null;
  isHighestVote: boolean;
  isTied: boolean;
  /** Strictly distinguishes highest recorded votes from officially declared winner */
  highestVoteLabel: string;
  declarationStatus: 'officially_declared' | 'pending_review' | 'tie_inconclusive' | 'not_leading';
}

export interface ElectionReportPosition {
  positionId: string;
  positionTitle: string;
  displayOrder: number;
  ballotMode: 'contested' | 'uncontested';
  totalValidVotes: number;
  abstentionCount: number;
  totalBallotsForPosition: number;
  isTieOrInconclusive: boolean;
  flagNote: string | null;
  highestVoteSummary: string;
  entries: ElectionReportEntry[];
}

export interface ElectionReportPayload {
  electionId: string;
  electionName: string;
  academicSession: string;
  electionStatus: ElectionStatus;
  electionStatusLabel: string;
  generatedAtIso: string;
  dataSource: 'database_rpc' | 'server_store';
  totalRegisteredStudents: number;
  totalEligibleVoters: number;
  totalSubmittedBallots: number;
  totalAnonymousBallots: number;
  reconciliationMatched: boolean;
  turnoutPercentage: number;
  reconciliationHash: string;
  verifiedByName: string | null;
  verifiedAt: string | null;
  approvedByName: string | null;
  published: boolean;
  publishedAt: string | null;
  review: ResultReviewRecord | null;
  positions: ElectionReportPosition[];
}


