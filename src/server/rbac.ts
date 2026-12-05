import type { AdminRoleType, ElectionStatus } from '../shared/types.ts';

export type PermissionKey =
  | 'view_dashboard'
  | 'manage_system'
  | 'manage_faculties'
  | 'manage_departments'
  | 'manage_roles'
  | 'view_audit_logs'
  | 'manage_elections'
  | 'transition_election'
  | 'lock_candidates'
  | 'override_locked_candidates'
  | 'publish_results'
  | 'manage_announcements'
  | 'import_students'
  | 'view_students'
  | 'manage_accreditation'
  | 'view_student_verification'
  | 'review_student_accounts'
  | 'approve_students'
  | 'batch_approve_students'
  | 'suspend_student_accounts'
  | 'resolve_correction_requests'
  | 'view_candidate_applications'
  | 'flag_candidate_applications'
  | 'review_candidates'
  | 'publish_candidates'
  | 'manage_positions'
  | 'view_security_alerts'
  | 'reconcile_results'
  | 'verify_results'
  | 'export_reports';

export const ROLE_PERMISSIONS: Record<AdminRoleType, PermissionKey[]> = {
  super_admin: [
    'view_dashboard',
    'manage_system',
    'manage_faculties',
    'manage_departments',
    'manage_roles',
    'view_audit_logs',
    'view_students',
    'view_security_alerts',
    'manage_announcements',
    'manage_elections',
    'transition_election',
    'lock_candidates',
    'override_locked_candidates',
    'import_students',
    'manage_accreditation',
    'view_student_verification',
    'review_student_accounts',
    'approve_students',
    'batch_approve_students',
    'suspend_student_accounts',
    'resolve_correction_requests',
    'view_candidate_applications',
    'flag_candidate_applications',
    'review_candidates',
    'publish_candidates',
    'manage_positions',
    'reconcile_results',
    'verify_results',
    'publish_results',
    'export_reports',
  ],
  election_chairperson: [
    'view_dashboard',
    'view_audit_logs',
    'view_students',
    'manage_elections',
    'transition_election',
    'lock_candidates',
    'override_locked_candidates',
    'manage_announcements',
    'manage_positions',
    'view_student_verification',
    'review_student_accounts',
    'approve_students',
    'batch_approve_students',
    'suspend_student_accounts',
    'resolve_correction_requests',
    'view_candidate_applications',
    'flag_candidate_applications',
    'review_candidates',
    'publish_candidates',
    'verify_results',
    'publish_results',
    'export_reports',
  ],
  // Reviews registrations, compares official register, manages discrepancies & approves students
  registration_officer: [
    'view_dashboard',
    'view_students',
    'import_students',
    'manage_accreditation',
    'view_student_verification',
    'review_student_accounts',
    'approve_students',
    'batch_approve_students',
    'resolve_correction_requests',
    'view_candidate_applications',
    'flag_candidate_applications',
  ],
  // Candidate approval is strictly separated from student/voter approval
  candidate_officer: [
    'view_dashboard',
    'view_students',
    'view_candidate_applications',
    'flag_candidate_applications',
    'review_candidates',
    'publish_candidates',
    'manage_positions',
  ],
  // Technical configuration only — CANNOT approve students
  technical_officer: [
    'view_dashboard',
    'view_students',
    'view_security_alerts',
    'view_audit_logs',
  ],
  // Results reconciliation & verification only — NO student approval privileges
  results_officer: [
    'view_dashboard',
    'reconcile_results',
    'verify_results',
    'export_reports',
    'view_audit_logs',
  ],
};

export function hasPermission(role: AdminRoleType | undefined, permission: PermissionKey): boolean {
  if (!role) return false;
  return ROLE_PERMISSIONS[role]?.includes(permission) ?? false;
}

/** Guarded election state machine transitions (prevents unauthorized jumps). */
export const ALLOWED_STATUS_TRANSITIONS: Record<ElectionStatus, ElectionStatus[]> = {
  draft: ['scheduled'],
  scheduled: ['candidate_registration_open', 'draft'],
  candidate_registration_open: ['accreditation_open'],
  accreditation_open: ['accreditation_closed'],
  accreditation_closed: ['ready_for_voting', 'accreditation_open'],
  ready_for_voting: ['voting_open', 'accreditation_closed'],
  voting_open: ['voting_closed'],
  voting_closed: ['results_under_review'],
  results_under_review: ['results_verified'],
  results_verified: ['published', 'results_under_review'],
  published: [],
};

export function canTransitionStatus(from: ElectionStatus, to: ElectionStatus): boolean {
  return ALLOWED_STATUS_TRANSITIONS[from]?.includes(to) ?? false;
}
