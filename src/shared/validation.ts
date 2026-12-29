import { z } from 'zod';

export const MATRIC_NUMBER_REGEX = /^ENG\/(COE|CHE|AGE|CIE|MEE|EEE)\/\d{2,4}\/\d{2,6}$/i;

export const matricNumberSchema = z
  .string()
  .trim()
  .transform((val) => val.replace(/\s+/g, '').toUpperCase())
  .pipe(
    z
      .string()
      .min(10, 'Use format ENG/DEPT/YEAR/NUMBER (e.g. ENG/COE/22/008 or ENG/COE/2023/001)')
      .max(32, 'Matriculation number is too long')
      .regex(
        MATRIC_NUMBER_REGEX,
        'Invalid matric number format. Use ENG/COE/YEAR/NUMBER, ENG/CHE/YEAR/NUMBER, ENG/AGE/YEAR/NUMBER, ENG/CIE/YEAR/NUMBER, ENG/MEE/YEAR/NUMBER, or ENG/EEE/YEAR/NUMBER.'
      )
  );

export const studentLoginSchema = z.object({
  matricNumber: matricNumberSchema,
  email: z.string().trim().email('Enter a valid email address'),
});

export const studentSignupSchema = z.object({
  fullName: z
    .string()
    .trim()
    .min(3, 'Enter your full name (at least 3 characters)')
    .max(120, 'Full name is too long'),
  matricNumber: matricNumberSchema,
  email: z
    .string()
    .trim()
    .email('Enter a valid email address')
    .max(160, 'Email address is too long')
    .transform((val) => val.toLowerCase()),
  departmentId: z.string().trim().min(1, 'Select your department'),
  academicLevel: z.coerce
    .number()
    .int()
    .refine((lvl) => [100, 200, 300, 400, 500, 600].includes(lvl), {
      message: 'Select a valid academic level (100–600)',
    }),
  phone: z
    .string()
    .trim()
    .max(32, 'Phone number is too long')
    .optional()
    .transform((val) => (val && val.length > 0 ? val : null)),
});

export const adminLoginSchema = z.object({
  email: z.string().trim().email('Enter a valid officer email'),
  passcode: z.string().min(6, 'Passcode must be at least 6 characters'),
});

export const adminClaimSchema = z.object({
  passcode: z.string().min(8, 'Choose a passcode of at least 8 characters').max(128),
  confirmPasscode: z.string(),
}).refine((d) => d.passcode === d.confirmPasscode, {
  message: 'Passcodes do not match',
  path: ['confirmPasscode'],
});

export const adminChangePasswordSchema = z
  .object({
    currentPassword: z.string().min(1, 'Enter your current password').max(128),
    newPassword: z
      .string()
      .min(8, 'New password must be at least 8 characters')
      .max(128, 'Password is too long'),
    confirmPassword: z.string(),
  })
  .refine((d) => d.newPassword === d.confirmPassword, {
    message: 'New passwords do not match',
    path: ['confirmPassword'],
  })
  .refine((d) => d.currentPassword !== d.newPassword, {
    message: 'New password must be different from your current password',
    path: ['newPassword'],
  });

export const adminResetPasswordSchema = z
  .object({
    adminPassword: z.string().min(1, 'Re-enter your Super Admin password to confirm').max(128),
    newPassword: z
      .string()
      .min(8, 'New password must be at least 8 characters')
      .max(128, 'Password is too long'),
    confirmPassword: z.string(),
    reason: z
      .string()
      .trim()
      .min(6, 'Provide an audit reason (at least 6 characters)')
      .max(400),
    requireChangeOnNextLogin: z.boolean().optional().default(true),
  })
  .refine((d) => d.newPassword === d.confirmPassword, {
    message: 'New passwords do not match',
    path: ['confirmPassword'],
  });

export const accreditationStartSchema = z.object({
  electionId: z.string().min(1),
  matricNumber: matricNumberSchema,
});

export const accreditationCompleteSchema = z.object({
  electionId: z.string().min(1),
  ndpaConsentAccepted: z.literal(true, {
    error: 'Explicit biometric privacy consent is required under NDPA guidelines.',
  }),
  livenessCaptureToken: z.string().min(4, 'Complete the live facial capture check first.'),
  deviceLabel: z.string().trim().min(2).max(120).default('Web Browser'),
  deviceFingerprint: z.string().trim().min(8).max(256),
});

export const ballotSubmitSchema = z.object({
  electionId: z.string().min(1),
  idempotencyKey: z.string().trim().min(8).max(128),
  selections: z.array(
    z.object({
      positionId: z.string().min(1),
      candidateId: z.string().nullable(),
      choiceType: z.enum(['candidate', 'yes', 'no', 'abstain']),
    })
  ).min(1, 'At least one ballot selection is required.'),
});

export const manifestoSectionsSchema = z.object({
  vision: z.string().trim().max(1200).optional().default(''),
  mission: z.string().trim().max(1200).optional().default(''),
  mainObjectives: z.string().trim().max(1600).optional().default(''),
  proposedInitiatives: z.string().trim().max(1600).optional().default(''),
  welfare: z.string().trim().max(1200).optional().default(''),
  academics: z.string().trim().max(1200).optional().default(''),
  departmentalDevelopment: z.string().trim().max(1200).optional().default(''),
  accountability: z.string().trim().max(1200).optional().default(''),
  implementationStrategy: z.string().trim().max(1600).optional().default(''),
});

export const photoPositionSchema = z.object({
  x: z.number().min(0).max(100).default(50),
  y: z.number().min(0).max(100).default(50),
  zoom: z.number().min(1).max(2.5).default(1),
});

export const candidateEligibilitySchema = z.object({
  electionId: z.string().min(1),
  matricNumber: matricNumberSchema.optional(),
  positionId: z.string().optional(),
});

export const candidatePhotoUploadSchema = z.object({
  dataUri: z.string().min(32).max(15_000_000, 'Image payload exceeds 10 MB limit.'),
  fileName: z.string().trim().max(140).optional().default('passport.jpg'),
});

export const candidatePhotoSignedUrlSchema = z.object({
  fileName: z.string().trim().max(140).optional().default('passport.jpg'),
  mimeType: z.enum(['image/jpeg', 'image/png', 'image/webp']),
  sizeBytes: z
    .number()
    .int()
    .min(1, 'Selected photograph is empty.')
    .max(10 * 1024 * 1024, 'Photograph exceeds the maximum allowed size of 10.0 MB.'),
});

export const candidatePhotoConfirmSchema = z.object({
  storagePath: z.string().trim().min(5).max(320),
});

export const candidateApplicationSchema = z
  .object({
    applicationId: z.string().optional(),
    electionId: z.string().min(1),
    positionId: z.string().min(1, 'Select an electoral position'),
    matricNumber: matricNumberSchema,
    phone: z.string().trim().max(24).default(''),
    email: z.string().trim().max(160).default(''),
    photoUrl: z.string().trim().max(15_000_000).nullable().optional(),
    photoPosition: photoPositionSchema.optional(),
    biography: z.string().trim().max(1500).default(''),
    educationalBackground: z.string().trim().max(1000).optional().default(''),
    previousResponsibilities: z.string().trim().max(1500).optional().default(''),
    achievements: z.array(z.string().trim().max(260)).max(10).optional().default([]),
    campaignStatement: z.string().trim().max(400).optional().default(''),
    manifestoSummary: z.string().trim().max(450).default(''),
    manifestoFull: z.string().trim().max(10000).default(''),
    manifestoSections: manifestoSectionsSchema.optional().default({
      vision: '',
      mission: '',
      mainObjectives: '',
      proposedInitiatives: '',
      welfare: '',
      academics: '',
      departmentalDevelopment: '',
      accountability: '',
      implementationStrategy: '',
    }),
    proposedPlans: z.array(z.string().trim().max(300)).max(12).default([]),
    leadershipExperience: z.string().trim().max(2500).default(''),
    declarationAccepted: z.boolean().optional().default(false),
    revisionSummary: z.string().trim().max(300).optional().default(''),
    submitNow: z.boolean().default(false),
  })
  .superRefine((data, ctx) => {
    if (!data.submitNow) return; // Drafts can be partially complete and autosaved freely
    if (data.phone.trim().length < 8) {
      ctx.addIssue({ code: 'custom', path: ['phone'], message: 'Enter a valid phone number (min 8 digits).' });
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(data.email.trim())) {
      ctx.addIssue({ code: 'custom', path: ['email'], message: 'Enter a valid email address.' });
    }
    if (data.biography.trim().length < 30) {
      ctx.addIssue({ code: 'custom', path: ['biography'], message: 'Biography must be at least 30 characters before submission.' });
    }
    if (data.manifestoSummary.trim().length < 20) {
      ctx.addIssue({ code: 'custom', path: ['manifestoSummary'], message: 'Short manifesto intro must be at least 20 characters.' });
    }
    const sectionTextLen = Object.values(data.manifestoSections ?? {}).join('').trim().length;
    if (data.manifestoFull.trim().length < 80 && sectionTextLen < 80) {
      ctx.addIssue({
        code: 'custom',
        path: ['manifestoFull'],
        message: 'Provide at least 80 characters in your full manifesto or structured manifesto sections.',
      });
    }
    if (!data.declarationAccepted) {
      ctx.addIssue({
        code: 'custom',
        path: ['declarationAccepted'],
        message: 'You must accept the candidate declaration before final submission.',
      });
    }
  });

export const candidateReviewSchema = z.object({
  action: z.enum(['pending_review', 'approved', 'rejected', 'disqualified', 'request_correction']),
  reason: z.string().trim().max(800).default(''),
  internalNote: z.string().trim().max(1000).optional().default(''),
  overrideLock: z.boolean().default(false),
});

export const candidateDeleteSchema = z.object({
  reason: z
    .string()
    .trim()
    .min(6, 'Provide a written reason (at least 6 characters) to delete this candidate application.')
    .max(800),
  overrideLock: z.boolean().default(false),
});

export const candidateInternalNoteSchema = z.object({
  note: z.string().trim().min(3, 'Enter an internal note (min 3 characters).').max(1200),
});

export const candidateFlagCompletenessSchema = z.object({
  flagged: z.boolean(),
  note: z.string().trim().max(600).default(''),
});

export const candidatePublishSchema = z.object({
  published: z.boolean(),
  reason: z.string().trim().max(400).optional().default(''),
});

export const candidateBulkPublishSchema = z.object({
  electionId: z.string().min(1),
  published: z.boolean().default(true),
  applicationIds: z.array(z.string()).optional(),
});

export const positionCreateSchema = z.object({
  electionId: z.string().min(1),
  title: z.string().trim().min(3).max(100),
  description: z.string().trim().max(400).default(''),
  displayOrder: z.number().int().min(1).max(100).default(1),
  minLevel: z.number().int().refine((v) => [100, 200, 300, 400, 500].includes(v), {
    message: 'Level must be 100, 200, 300, 400, or 500',
  }).default(200),
});

export const electionUpdateSchema = z.object({
  title: z.string().trim().min(4).max(160).optional(),
  academicSession: z.string().trim().min(4).max(32).optional(),
  description: z.string().trim().max(2000).optional(),
  guidelines: z.string().trim().max(5000).optional(),
  eligibilityRules: z.string().trim().max(2000).optional(),
  candidateRegOpensAt: z.string().optional(),
  candidateRegClosesAt: z.string().optional(),
  candidateApprovalDeadlineAt: z.string().optional(),
  accreditationOpensAt: z.string().optional(),
  accreditationClosesAt: z.string().optional(),
  votingOpensAt: z.string().optional(),
  votingClosesAt: z.string().optional(),
  participatingDepartmentIds: z.array(z.string()).optional(),
  settings: z.object({
    allowAbstention: z.boolean().optional(),
    displayCandidateLevel: z.boolean().optional(),
    requireBiometricAccreditation: z.boolean().optional(),
    requireBiometricVoting: z.boolean().optional(),
    requireDeviceBinding: z.boolean().optional(),
    maxCodeAttempts: z.number().int().min(1).max(10).optional(),
    maxBiometricRetries: z.number().int().min(1).max(10).optional(),
    biometricRetentionDays: z.number().int().min(7).max(365).optional(),
  }).optional(),
});

export const electionCreateSchema = z.object({
  title: z.string().trim().min(4, 'Election title must be at least 4 characters.').max(160),
  academicSession: z.string().trim().min(4, 'Academic session is required (e.g. 2026/2027).').max(32),
  description: z.string().trim().max(2000).optional(),
  copyPositionsFromElectionId: z.string().trim().optional(),
});

export const electionResetVotesSchema = z.object({
  reason: z.string().trim().min(6, 'Please provide a written reason (at least 6 characters).').max(500),
});

export const electionDeleteSchema = z.object({
  reason: z.string().trim().min(6, 'Please provide a written reason (at least 6 characters).').max(500),
});

export const studentImportRowSchema = z.object({
  fullName: z.string().trim().min(3),
  matricNumber: matricNumberSchema,
  departmentCode: z.string().trim().min(2).max(12).transform((v) => v.toUpperCase()),
  academicLevel: z.coerce.number().int().refine((v) => [100, 200, 300, 400, 500, 600].includes(v)),
  verifiedEmail: z.string().trim().email().optional().or(z.literal('')),
  verifiedPhone: z.string().trim().max(24).optional().or(z.literal('')),
});

export const announcementCategorySchema = z.enum([
  'general',
  'registration',
  'voting',
  'results',
  'important',
]);

export const announcementAudienceSchema = z.enum(['all_students', 'admins', 'public']);

export const announcementCreateSchema = z.object({
  electionId: z.string().min(1),
  title: z.string().trim().min(4).max(160),
  category: z.string().trim().min(2).max(40).default('general'),
  summary: z.string().trim().max(320).optional(),
  body: z.string().trim().min(10).max(4000),
  audience: announcementAudienceSchema.default('all_students'),
  isPinned: z.boolean().default(false),
  publishNow: z.boolean().default(true),
  scheduledFor: z.string().datetime().optional().nullable(),
  actionRoute: z.string().trim().max(120).optional().nullable(),
});

export const announcementUpdateSchema = z.object({
  title: z.string().trim().min(4).max(160).optional(),
  category: z.string().trim().min(2).max(40).optional(),
  summary: z.string().trim().max(320).optional().nullable(),
  body: z.string().trim().min(10).max(4000).optional(),
  audience: announcementAudienceSchema.optional(),
  isPinned: z.boolean().optional(),
  publishNow: z.boolean().optional(),
  scheduledFor: z.string().datetime().optional().nullable(),
  actionRoute: z.string().trim().max(120).optional().nullable(),
});

export const announcementWithdrawSchema = z.object({
  reason: z.string().trim().min(5, 'Provide a clear withdrawal reason (min 5 characters).').max(400),
});

export const resultReviewSchema = z.object({
  reviewStatus: z.enum([
    'pending_review',
    'under_review',
    'cleared_for_declaration',
    'tie_unresolved',
    'requires_recount',
  ]),
  remarks: z.string().trim().max(2000).default(''),
});

export const pushSubscribeSchema = z.object({
  endpoint: z
    .string()
    .trim()
    .url('Invalid push endpoint URL.')
    .refine(
      (u) => u.startsWith('https://') || u.startsWith('http://localhost'),
      'Push endpoint must use HTTPS.'
    ),
  keys: z.object({
    p256dh: z.string().trim().min(10).max(512),
    auth: z.string().trim().min(6).max(256),
  }),
  userAgent: z.string().trim().max(300).optional().nullable(),
});

export const pushUnsubscribeSchema = z.object({
  endpoint: z.string().trim().min(5).max(2000),
});


export const departmentCreateSchema = z.object({
  facultyId: z.string().min(1),
  code: z.string().trim().min(2).max(10).transform((v) => v.toUpperCase()),
  name: z.string().trim().min(3).max(120),
  hodName: z.string().trim().min(3).max(120).default('TBD'),
});

export const recoveryActionSchema = z.object({
  electionId: z.string().min(1),
  studentId: z.string().min(1),
  reason: z.string().trim().min(8, 'Provide a clear audit reason (minimum 8 characters)').max(400),
});

// ============================================================================
// SIMPLIFIED OFFICIAL-REGISTER STUDENT REGISTRATION & LOGIN SCHEMAS
// ============================================================================

const normalizedMatricLookupSchema = z
  .string()
  .trim()
  .transform((val) => val.replace(/\s+/g, '').toUpperCase())
  .pipe(
    z
      .string()
      .min(3, 'This matriculation number could not be verified against the official student register.')
      .max(32, 'Matriculation number is too long')
  );

export const strongPasswordSchema = z
  .string()
  .min(10, 'Password must be at least 10 characters long.')
  .max(128, 'Password is too long')
  .refine((val) => /[A-Z]/.test(val) && /[a-z]/.test(val) && /[\d\W_]/.test(val), {
    message: 'Password must include uppercase letters, lowercase letters, and a number or symbol.',
  });

export const recoveryPasswordSchema = z
  .string()
  .min(6, 'New password must be at least 6 characters long.')
  .max(128, 'Password is too long');

export const studentVerifyIdentitySchema = z.object({
  matricNumber: normalizedMatricLookupSchema,
  verificationName: z
    .string()
    .trim()
    .min(2, 'Enter one name from your official student profile (at least 2 letters).')
    .max(60, 'Enter only one name from your official student profile.')
    .refine(
      (val) => !/\s/.test(val.trim()),
      'Enter only one name (first name, middle name, or surname) from your official student profile.'
    ),
});

export const studentRegisterSchema = z
  .object({
    registrationToken: z.string().trim().min(10).max(2048).optional(),
    matricNumber: normalizedMatricLookupSchema,
    fullName: z
      .string()
      .trim()
      .min(2, 'Enter your full name (at least 2 characters)')
      .max(120, 'Full name is too long')
      .optional(),
    email: z
      .string()
      .trim()
      .email('Enter a valid email address')
      .max(160, 'Email address is too long')
      .transform((val) => val.toLowerCase())
      .optional()
      .or(z.literal('')),
    password: strongPasswordSchema,
    confirmPassword: z.string().max(128).optional(),
    phone: z
      .string()
      .trim()
      .max(32, 'Phone number is too long')
      .optional()
      .transform((val) => (val && val.length > 0 ? val : null)),
    departmentId: z.string().trim().max(64).optional(),
    academicLevel: z.coerce.number().int().optional(),
    recoveryWord: z
      .string()
      .trim()
      .min(3, 'Recovery word or name must be at least 3 characters.')
      .max(48, 'Recovery word or name is too long (max 48 characters).')
      .optional()
      .or(z.literal('')),
  })
  .refine(
    (d) => d.confirmPassword === undefined || d.password === d.confirmPassword,
    {
      message: 'Passwords do not match.',
      path: ['confirmPassword'],
    }
  );

export const studentRecoverByWordSchema = z
  .object({
    matricNumber: normalizedMatricLookupSchema,
    recoveryWord: z
      .string()
      .trim()
      .min(3, 'Enter the recovery word or name you set when registering.')
      .max(48, 'Recovery word or name is too long.'),
    newPassword: recoveryPasswordSchema,
    confirmPassword: z.string().max(128).optional(),
    kind: z.enum(['student', 'candidate']).optional(),
  })
  .refine(
    (d) => d.confirmPassword === undefined || d.newPassword === d.confirmPassword,
    {
      message: 'Passwords do not match.',
      path: ['confirmPassword'],
    }
  );

export const studentSetRecoveryWordSchema = z.object({
  currentPassword: z.string().min(1, 'Enter your current password to confirm this change.').max(128),
  recoveryWord: z
    .string()
    .trim()
    .min(3, 'Recovery word or name must be at least 3 characters.')
    .max(48, 'Recovery word or name is too long (max 48 characters).'),
});

export const studentPasswordLoginSchema = z
  .object({
    matricNumber: z
      .string()
      .trim()
      .min(3, 'Enter your matriculation number.')
      .max(32, 'Matriculation number is too long')
      .transform((val) => val.toUpperCase().replace(/\s+/g, ''))
      .optional(),
    email: z
      .string()
      .trim()
      .email('Enter a valid email address')
      .transform((val) => val.toLowerCase())
      .optional(),
    password: z.string().min(1, 'Enter your password').max(128),
    otpCode: z
      .string()
      .trim()
      .regex(/^\d{6}$/, 'OTP must be a 6-digit code')
      .optional(),
  })
  .refine((d) => Boolean(d.matricNumber || d.email), {
    message: 'Enter your matriculation number and password.',
    path: ['matricNumber'],
  });

export const studentOtpRequestSchema = z.object({
  email: z
    .string()
    .trim()
    .email('Enter a valid email address')
    .transform((val) => val.toLowerCase()),
  channel: z.enum(['email', 'sms']).default('email'),
  purpose: z.enum(['verify_contact', 'login', 'password_recovery']).default('login'),
});

export const studentOtpVerifySchema = z.object({
  email: z
    .string()
    .trim()
    .email('Enter a valid email address')
    .transform((val) => val.toLowerCase()),
  purpose: z.enum(['verify_contact', 'login', 'password_recovery']).default('login'),
  otpCode: z
    .string()
    .trim()
    .regex(/^\d{6}$/, 'Enter the 6-digit verification code'),
  newPassword: z
    .string()
    .min(6, 'New password must be at least 6 characters long.')
    .max(128)
    .optional(),
});

export const studentCorrectionRequestSchema = z.object({
  fieldName: z.enum([
    'full_name',
    'department',
    'academic_level',
    'email',
    'phone',
    'student_status',
    'other',
  ]),
  requestedValue: z.string().trim().min(1, 'Enter the requested correct value').max(200),
  supportingNote: z
    .string()
    .trim()
    .min(8, 'Briefly explain the discrepancy (min 8 characters)')
    .max(600),
});

export const adminStudentDecisionSchema = z.object({
  action: z.enum([
    'recommend_approve',
    'recommend_reject',
    'approve',
    'reject',
    'request_correction',
    'suspend',
    'restore',
    'revoke',
  ]),
  reason: z.string().trim().max(500).optional().default(''),
});

export const adminBatchApproveSchema = z.object({
  studentIds: z.array(z.string().min(1)).optional(),
  departmentId: z.string().trim().optional(),
  confirmReviewed: z.literal(true, {
    error: 'You must explicitly confirm that exact-match records were reviewed before batch approval.',
  }),
  confirmationNote: z
    .string()
    .trim()
    .min(6, 'Provide an audit confirmation note (min 6 characters)')
    .max(400),
});

export const adminResolveCorrectionSchema = z.object({
  decision: z.enum(['approved', 'rejected']),
  reviewNote: z.string().trim().min(6, 'Provide a review note (min 6 characters)').max(500),
  applyToRegister: z.boolean().optional().default(false),
});

export const adminSetElectionEligibilitySchema = z.object({
  electionId: z.string().min(1),
  eligibilityStatus: z.enum(['eligible', 'ineligible', 'pending_review', 'excluded']),
  reason: z.string().trim().min(6, 'Provide an audit reason (min 6 characters)').max(400),
});

export const anonymousBallotAuthorizeSchema = z.object({
  electionId: z.string().min(1),
});

export const anonymousBallotSubmitSchema = z.object({
  electionId: z.string().min(1),
  authorizationToken: z.string().trim().min(16, 'Valid voting authorization token is required.'),
  idempotencyKey: z.string().trim().min(8).max(128),
  selections: z.array(
    z.object({
      positionId: z.string().min(1),
      choiceType: z.enum(['candidate', 'yes', 'no', 'abstain']),
      candidateId: z.string().nullable().optional(),
    })
  ),
});


