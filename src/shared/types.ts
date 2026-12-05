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
  verifiedEmail: string | null;
  verifiedPhone: string | null;
  isEligible: boolean;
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

export interface Announcement {
  id: string;
  electionId: string;
  title: string;
  category: string;
  summary?: string;
  body: string;
  imageUrl?: string | null;
  departmentId?: string | null;
  isPublished: boolean;
  publishedAt: string;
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
  channel: 'in_app' | 'email' | 'sms';
  eventType: string;
  recipientLabel: string;
  title: string;
  body: string;
  deliveryStatus: 'queued' | 'sent' | 'failed' | 'sandbox' | 'read';
  createdAt: string;
}

export interface AdminUserAccount {
  id: string;
  fullName: string;
  email: string;
  role: AdminRoleType;
  departmentId: string | null;
  departmentName: string;
  isActive: boolean;
}

export interface IntegrationStatus {
  supabaseConfigured: boolean;
  resendConfigured: boolean;
  termiiConfigured: boolean;
  biometricProvider: string;
  biometricConfigured: boolean;
  adminPasscodeConfigured: boolean;
  adminClaimed: boolean;
  votingCodePepperConfigured: boolean;
  serverTimeIso: string;
}

export interface AuthSessionUser {
  kind: 'student' | 'candidate' | 'admin';
  id: string;
  fullName: string;
  email: string;
  matricNumber?: string;
  departmentId?: string | null;
  departmentCode?: string;
  departmentName?: string;
  academicLevel?: number;
  role?: AdminRoleType;
  permissions?: string[];
}

// ============================================================================
// PHASE 5 — FACIAL VERIFICATION, CREDENTIAL ENGINE & VOTER AUTHENTICATION
// ============================================================================

export type BiometricProviderMode = 'live_configured' | 'sandbox_dev_only' | 'unavailable';

export type FacialVerificationOutcome =
  | 'verified'
  | 'failed'
  | 'pending'
  | 'requires_manual_review'
  | 'provider_unavailable'
  | 'expired';

export type VotingCredentialStatus =
  | 'issued'
  | 'active'
  | 'suspended'
  | 'revoked'
  | 'expired'
  | 'redeemed';

export interface BiometricProviderEvaluationItem {
  providerKey: string;
  displayName: string;
  status: 'candidate_for_review' | 'adapter_ready_unconfigured' | 'approved_live';
  oneToOneVerification: string;
  livenessAndPad: string;
  videoInjectionResistance: string;
  lightingAndSkinTone: string;
  mobileBrowserSupport: string;
  nigeriaAvailability: string;
  estimatedPricingNote: string;
  dataProcessingAndRetention: string;
  complianceStatus: string;
}

export interface BiometricPrivacyNoticeSummary {
  version: string;
  purpose: string;
  dataProcessed: string;
  providerDisplayName: string;
  providerMode: BiometricProviderMode;
  retentionPolicy: string;
  processingRegion: string;
  accessControl: string;
  retentionDays: number;
  deletionGuidance: string;
  alternativeProcess: string;
  legalAuthorizationNote: string;
}

/** Student-safe facial verification outcome (NEVER includes raw template or encrypted reference token) */
export interface FacialVerificationResultView {
  id: string;
  sessionId: string;
  sessionReference: string;
  purpose: 'enrollment' | 'credential_recovery' | 'voting_auth';
  providerName: string;
  providerResultRef: string | null;
  livenessOutcome: 'passed' | 'failed' | 'inconclusive' | 'unavailable';
  matchOutcome: 'matched' | 'mismatch' | 'enrolled' | 'not_applicable' | 'unavailable';
  overallStatus: FacialVerificationOutcome;
  failureCategory: string | null;
  verifiedAt: string;
  message: string;
}

/** Public-safe credential metadata (NEVER contains plaintext code or cryptographic hash) */
export interface VotingCredentialMetaView {
  publicCredentialId: string;
  electionId: string;
  status: VotingCredentialStatus;
  issuedAt: string;
  expiresAt: string | null;
  lastValidatedAt: string | null;
  suspendedAt: string | null;
  suspendedReason: string | null;
  revokedAt: string | null;
  revokedReason: string | null;
  replacesPublicCredentialId: string | null;
  replacedByPublicCredentialId: string | null;
  redeemedAt: string | null;
  failedAttempts: number;
  cooldownUntilIso: string | null;
}

export interface ManualVerificationReviewView {
  id: string;
  electionId: string;
  studentMatric: string;
  studentName: string;
  departmentCode: string;
  academicLevel: number;
  reason: string;
  status: 'pending' | 'approved' | 'rejected';
  reviewedBy: string | null;
  reviewedRole: string | null;
  reviewReason: string | null;
  reviewedAt: string | null;
  createdAt: string;
}

export interface Phase5SecurityEventView {
  id: string;
  electionId: string | null;
  severity: 'info' | 'warning' | 'high' | 'critical';
  category: string;
  actorLabel: string | null;
  actorRole: string | null;
  summary: string;
  createdAt: string;
}

export interface CredentialAuditEventView {
  id: string;
  eventType: 'issued' | 'recovered' | 'suspended' | 'reinstated' | 'revoked' | 'recovery_authorized';
  publicCredentialId: string;
  studentMatric: string;
  departmentCode: string;
  actorLabel: string;
  actorRole: string;
  details: string;
  createdAt: string;
}

export interface StudentPhase5VerificationState {
  student: {
    fullName: string;
    matricNumber: string;
    departmentCode: string;
    departmentName: string;
    academicLevel: number;
    isEligible: boolean;
  };
  election: {
    id: string;
    title: string;
    academicSession: string;
    status: ElectionStatus;
    accreditationClosesAt: string;
    votingOpensAt: string;
    votingClosesAt: string;
    requireBiometricAccreditation: boolean;
    requireBiometricVoting: boolean;
    maxBiometricRetries: number;
    maxCodeAttempts: number;
    biometricRetentionDays: number;
  };
  serverTimeIso: string;
  eligibilityGate: {
    allowed: boolean;
    accreditationStatus: AccreditationStatus;
    accreditedAt: string | null;
    reasons: string[];
  };
  provider: {
    name: string;
    displayName: string;
    isLiveConfigured: boolean;
    mode: BiometricProviderMode;
    processingRegion: string;
  };
  privacyNotice: BiometricPrivacyNoticeSummary;
  verification: {
    status: FacialVerificationOutcome | 'not_started';
    enrolled: boolean;
    enrolledAt: string | null;
    retentionExpiresAt: string | null;
    manualReviewApproved: boolean;
    recoveryAuthorizedByOfficer: boolean;
    failedAttempts: number;
    maxAttempts: number;
    cooldownUntilIso: string | null;
    activeSessionId: string | null;
    activeSessionReference: string | null;
    activeSessionExpiresAt: string | null;
    latestResult: FacialVerificationResultView | null;
    history: FacialVerificationResultView[];
    pendingManualReview: ManualVerificationReviewView | null;
  };
  credential: {
    serviceConfigured: boolean;
    hasActive: boolean;
    canIssue: boolean;
    active: VotingCredentialMetaView | null;
    history: VotingCredentialMetaView[];
  };
}

export interface VotingAuthSessionView {
  sessionId: string;
  electionId: string;
  electionTitle: string;
  academicSession: string;
  studentFullName: string;
  matricNumber: string;
  departmentCode: string;
  departmentName: string;
  publicCredentialId: string;
  authMethod: 'credential_and_biometric' | 'credential_and_manual_override';
  issuedAt: string;
  expiresAt: string;
  phase6HandoffReady: boolean;
  ballotSubmissionEnabled: false;
  message: string;
}

export interface AdminVerificationDashboardPayload {
  election: {
    id: string;
    title: string;
    academicSession: string;
    status: ElectionStatus;
  };
  serverTimeIso: string;
  votingCodePepperConfigured: boolean;
  provider: {
    name: string;
    displayName: string;
    isLiveConfigured: boolean;
    mode: BiometricProviderMode;
    processingRegion: string;
  };
  providerEvaluationMatrix: BiometricProviderEvaluationItem[];
  metrics: {
    totalAccredited: number;
    requiringFacialVerification: number;
    successfullyVerified: number;
    failedAttempts: number;
    pendingManualReviews: number;
    credentialsIssued: number;
    activeCredentials: number;
    suspendedOrRevokedCredentials: number;
  };
  byDepartment: Array<{
    departmentId: string;
    code: string;
    name: string;
    accredited: number;
    verified: number;
    credentialsActive: number;
    pendingReviews: number;
    completionPct: number;
  }>;
  byLevel: Array<{
    level: number;
    accredited: number;
    verified: number;
    credentialsActive: number;
    completionPct: number;
  }>;
  records: Array<{
    studentId: string;
    matricNumber: string;
    fullName: string;
    departmentCode: string;
    departmentName: string;
    academicLevel: number;
    accreditationStatus: AccreditationStatus;
    verificationStatus: FacialVerificationOutcome | 'not_started';
    biometricEnrolled: boolean;
    manualReviewApproved: boolean;
    recoveryAuthorized: boolean;
    failedVerificationAttempts: number;
    cooldownUntilIso: string | null;
    publicCredentialId: string | null;
    credentialStatus: VotingCredentialStatus | null;
    credentialIssuedAt: string | null;
    credentialLastValidatedAt: string | null;
    revokedCount: number;
  }>;
  manualReviews: ManualVerificationReviewView[];
  credentialEvents: CredentialAuditEventView[];
  securityEvents: Phase5SecurityEventView[];
}

