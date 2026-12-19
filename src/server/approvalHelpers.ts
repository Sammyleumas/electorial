import type { RegisterMatchDiscrepancy, RegisterMatchStatus, StudentRecord } from '../shared/types.ts';

export function normalizeName(name: string): string {
  return name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, '')
    .replace(/\s+/g, ' ');
}

export function normalizeMatricNumber(matric: string): string {
  return matric.trim().toUpperCase().replace(/\s+/g, '');
}

export function maskMatricNumber(matric: string): string {
  const clean = normalizeMatricNumber(matric);
  if (clean.length <= 6) return '***';
  const parts = clean.split('/');
  if (parts.length === 4) {
    return `${parts[0]}/${parts[1]}/****/***${parts[3].slice(-2)}`;
  }
  return `${clean.slice(0, 4)}***${clean.slice(-2)}`;
}

function normalizePhone(phone: string): string {
  return phone.replace(/[\s\-()]/g, '').trim();
}

/**
 * Smart Official Register Matching (Section 5).
 * Compares optional student-submitted details against the authoritative HOD-submitted
 * Engineering Faculty register. Official register fields are NEVER overwritten by browser input.
 */
export function evaluateOfficialRegisterMatch(
  official: StudentRecord,
  submitted: {
    fullName?: string;
    departmentId?: string;
    academicLevel?: number;
    email: string;
    phone?: string | null;
  }
): {
  matchStatus: RegisterMatchStatus;
  matchLabel: string;
  discrepancies: RegisterMatchDiscrepancy[];
} {
  const discrepancies: RegisterMatchDiscrepancy[] = [];

  if (submitted.fullName && submitted.fullName.trim().length > 0) {
    if (normalizeName(submitted.fullName) !== normalizeName(official.fullName)) {
      discrepancies.push({
        field: 'full_name',
        submittedValue: submitted.fullName.trim(),
        officialValue: official.fullName,
        severity: 'high',
        note: 'Submitted name does not exactly match the official student register.',
      });
    }
  }

  if (submitted.departmentId && submitted.departmentId.trim().length > 0) {
    const subDept = submitted.departmentId.trim().toUpperCase();
    if (
      submitted.departmentId !== official.departmentId &&
      subDept !== official.departmentCode.toUpperCase() &&
      subDept !== official.departmentName.toUpperCase()
    ) {
      discrepancies.push({
        field: 'department',
        submittedValue: submitted.departmentId.trim(),
        officialValue: `${official.departmentCode} — ${official.departmentName}`,
        severity: 'high',
        note: 'Submitted department differs from the official student register.',
      });
    }
  }

  if (submitted.academicLevel !== undefined && submitted.academicLevel !== official.academicLevel) {
    discrepancies.push({
      field: 'academic_level',
      submittedValue: `${submitted.academicLevel} Level`,
      officialValue: `${official.academicLevel} Level`,
      severity: 'medium',
      note: 'Submitted academic level differs from the official student register.',
    });
  }

  if (
    official.verifiedEmail &&
    official.verifiedEmail.trim().toLowerCase() !== submitted.email.trim().toLowerCase()
  ) {
    discrepancies.push({
      field: 'email',
      submittedValue: submitted.email.trim().toLowerCase(),
      officialValue: official.verifiedEmail.trim().toLowerCase(),
      severity: 'medium',
      note: 'Registered account email differs from the email listed on the official register (personal email allowed after officer review).',
    });
  }

  if (
    submitted.phone &&
    official.verifiedPhone &&
    normalizePhone(submitted.phone) !== normalizePhone(official.verifiedPhone)
  ) {
    discrepancies.push({
      field: 'phone',
      submittedValue: submitted.phone.trim(),
      officialValue: official.verifiedPhone.trim(),
      severity: 'low',
      note: 'Submitted phone number differs from the official register phone number.',
    });
  }

  if (discrepancies.length === 0) {
    return {
      matchStatus: 'exact_match',
      matchLabel: 'Eligible for Administrative Approval',
      discrepancies: [],
    };
  }

  return {
    matchStatus: 'discrepancy_flagged',
    matchLabel: `${discrepancies.length} Discrepanc${discrepancies.length === 1 ? 'y' : 'ies'} — Requires Manual Review`,
    discrepancies,
  };
}
