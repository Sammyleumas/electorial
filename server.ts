import 'dotenv/config';
import express, { type NextFunction, type Request, type Response } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  isVotingCodePepperConfigured,
  MissingPepperConfigError,
  signSessionToken,
  verifySessionToken,
} from './src/server/crypto.ts';
import { DomainError, electionEngine } from './src/server/engine.ts';
import { uploadCandidatePassportPhoto } from './src/server/providers/candidateStorage.ts';
import {
  fetchPublicCandidateDetail,
  fetchPublicCandidates,
  fetchPublicOverview,
  fetchPublicPublishedResults,
} from './src/server/providers/publicRepository.ts';
import type { AuthSessionUser, ElectionStatus } from './src/shared/types.ts';
import {
  accreditationCompleteSchema,
  adminClaimSchema,
  adminCredentialStatusSchema,
  adminLoginSchema,
  adminManualReviewResolveSchema,
  announcementCreateSchema,
  ballotSubmitSchema,
  candidateApplicationSchema,
  candidateBulkPublishSchema,
  candidateEligibilitySchema,
  candidateFlagCompletenessSchema,
  candidateInternalNoteSchema,
  candidatePhotoUploadSchema,
  candidatePublishSchema,
  candidateReviewSchema,
  departmentCreateSchema,
  electionUpdateSchema,
  phase5BiometricDeleteSchema,
  phase5CredentialIssueSchema,
  phase5CredentialRecoverSchema,
  phase5FacialSubmitSchema,
  phase5ManualReviewRequestSchema,
  phase5SessionCreateSchema,
  positionCreateSchema,
  recoveryActionSchema,
  studentLoginSchema,
  studentSignupSchema,
  voteDayCompleteAuthSchema,
  voteDayCredentialCheckSchema,
  votingAuthSchema,
} from './src/shared/validation.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

interface AuthedRequest extends Request {
  sessionUser?: AuthSessionUser;
}

// Lightweight in-memory sliding-window rate limiters (per-IP and per-account)
const ipBuckets = new Map<string, number[]>();
const accountBuckets = new Map<string, number[]>();

function rateLimit(maxRequests: number, windowMs: number) {
  return (req: Request, res: Response, next: NextFunction) => {
    const key = `${req.ip || 'local'}:${req.path}`;
    const now = Date.now();
    const recent = (ipBuckets.get(key) ?? []).filter((ts) => now - ts < windowMs);
    if (recent.length >= maxRequests) {
      res.status(429).json({
        error: 'Too many requests from this network address. Please wait before retrying.',
      });
      return;
    }
    recent.push(now);
    ipBuckets.set(key, recent);
    next();
  };
}

function rateLimitByAccount(maxRequests: number, windowMs: number) {
  return (req: AuthedRequest, res: Response, next: NextFunction) => {
    const acct =
      req.sessionUser?.id ||
      (typeof req.body?.matricNumber === 'string'
        ? req.body.matricNumber.trim().toUpperCase()
        : 'anon');
    const key = `${acct}:${req.path}`;
    const now = Date.now();
    const recent = (accountBuckets.get(key) ?? []).filter((ts) => now - ts < windowMs);
    if (recent.length >= maxRequests) {
      res.status(429).json({
        error: 'Too many verification attempts for this account. Temporary cooldown active.',
      });
      return;
    }
    recent.push(now);
    accountBuckets.set(key, recent);
    next();
  };
}

const VOTE_AUTH_COOKIE_NAME = 'dv_vote_auth_session';

function parseCookieValue(cookieHeader: string | undefined, name: string): string | null {
  if (!cookieHeader) return null;
  const parts = cookieHeader.split(';');
  for (const part of parts) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const k = part.slice(0, idx).trim();
    if (k === name) {
      return decodeURIComponent(part.slice(idx + 1).trim());
    }
  }
  return null;
}

function setVoteAuthCookie(req: Request, res: Response, token: string, maxAgeSeconds: number) {
  const isSecure =
    req.secure ||
    req.headers['x-forwarded-proto'] === 'https' ||
    process.env.NODE_ENV === 'production';
  const sameSite = isSecure ? 'None' : 'Lax';
  const attrs = [
    `${VOTE_AUTH_COOKIE_NAME}=${encodeURIComponent(token)}`,
    'HttpOnly',
    'Path=/',
    `Max-Age=${maxAgeSeconds}`,
    `SameSite=${sameSite}`,
  ];
  if (isSecure) attrs.push('Secure');
  res.setHeader('Set-Cookie', attrs.join('; '));
}

function clearVoteAuthCookie(req: Request, res: Response) {
  setVoteAuthCookie(req, res, '', 0);
}

function requireAuth(allowedKinds?: Array<AuthSessionUser['kind']>) {
  return (req: AuthedRequest, res: Response, next: NextFunction) => {
    const header = req.headers.authorization;
    if (!header || !header.startsWith('Bearer ')) {
      res.status(401).json({ error: 'Authentication required. Please sign in.' });
      return;
    }
    const token = header.slice('Bearer '.length).trim();
    const user = verifySessionToken(token);
    if (!user) {
      res.status(401).json({ error: 'Session expired or invalid. Please sign in again.' });
      return;
    }
    if (allowedKinds && !allowedKinds.includes(user.kind)) {
      res.status(403).json({ error: 'Your account role does not have access to this portal.' });
      return;
    }
    req.sessionUser = user;
    next();
  };
}

function handleError(res: Response, err: unknown) {
  if (err instanceof MissingPepperConfigError) {
    res.status(err.statusCode).json({ error: err.message, code: err.code });
    return;
  }
  if (err instanceof DomainError) {
    res.status(err.statusCode).json({ error: err.message });
    return;
  }
  console.error('[DEPT-VOTE API Error]', err);
  res.status(500).json({ error: 'An unexpected server error occurred. Please try again.' });
}

export function createApp() {
  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '4mb' }));

  // Security headers (iframe-compatible)
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    next();
  });

  // ==========================================================================
  // PUBLIC READ-ONLY ROUTES (NO LOGIN REQUIRED — STRICTLY ZERO PII)
  // ==========================================================================
  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, serverTimeIso: electionEngine.now().toISOString() });
  });

  app.get('/api/public/overview', async (_req, res) => {
    try {
      res.json(await fetchPublicOverview());
    } catch (err) {
      handleError(res, err);
    }
  });

  app.get('/api/public/candidates', async (req, res) => {
    try {
      const sortRaw = typeof req.query.sort === 'string' ? req.query.sort : 'ballot_order';
      const sort =
        sortRaw === 'name_asc' || sortRaw === 'name_desc' ? sortRaw : 'ballot_order';
      const page = req.query.page ? Number(req.query.page) : 1;
      const pageSize = req.query.pageSize ? Number(req.query.pageSize) : 24;
      const result = await fetchPublicCandidates({
        electionId: typeof req.query.electionId === 'string' ? req.query.electionId : undefined,
        positionId: typeof req.query.positionId === 'string' ? req.query.positionId : undefined,
        departmentId: typeof req.query.departmentId === 'string' ? req.query.departmentId : undefined,
        q: typeof req.query.q === 'string' ? req.query.q : undefined,
        sort,
        page: Number.isNaN(page) ? 1 : page,
        pageSize: Number.isNaN(pageSize) ? 24 : pageSize,
      });
      res.json(result);
    } catch (err) {
      handleError(res, err);
    }
  });

  app.get('/api/public/candidates/:id', async (req, res) => {
    try {
      const id = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
      const detail = await fetchPublicCandidateDetail(id);
      if (!detail.candidate) {
        res.status(404).json({ error: 'Candidate profile not found or not published.' });
        return;
      }
      res.json(detail);
    } catch (err) {
      handleError(res, err);
    }
  });

  app.get('/api/public/results', async (req, res) => {
    try {
      const electionId = typeof req.query.electionId === 'string' ? req.query.electionId : undefined;
      res.json(await fetchPublicPublishedResults(electionId));
    } catch (err) {
      handleError(res, err);
    }
  });

  app.get('/api/auth/admin/status', (_req, res) => {
    const status = electionEngine.getIntegrationStatus();
    res.json({
      requiresInitialClaim: !status.adminPasscodeConfigured && !status.adminClaimed,
      supabaseConfigured: status.supabaseConfigured,
    });
  });

  // ==========================================================================
  // AUTHENTICATION ROUTES
  // ==========================================================================
  app.post('/api/auth/student/login', rateLimit(30, 5 * 60 * 1000), (req, res) => {
    try {
      const parsed = studentLoginSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid login input.' });
        return;
      }
      const user = electionEngine.authenticateStudentOrCandidate(
        'student',
        parsed.data.matricNumber,
        parsed.data.email
      );
      const token = signSessionToken(user);
      res.json({ token, user });
    } catch (err) {
      handleError(res, err);
    }
  });

  app.post('/api/auth/candidate/login', rateLimit(30, 5 * 60 * 1000), (req, res) => {
    try {
      const parsed = studentLoginSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid login input.' });
        return;
      }
      const user = electionEngine.authenticateStudentOrCandidate(
        'candidate',
        parsed.data.matricNumber,
        parsed.data.email
      );
      const token = signSessionToken(user);
      res.json({ token, user });
    } catch (err) {
      handleError(res, err);
    }
  });

  app.post('/api/auth/student/signup', rateLimit(20, 10 * 60 * 1000), (req, res) => {
    try {
      const parsed = studentSignupSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid sign-up details.' });
        return;
      }
      const user = electionEngine.registerStudentOrCandidate('student', parsed.data);
      const token = signSessionToken(user);
      res.status(201).json({ token, user });
    } catch (err) {
      handleError(res, err);
    }
  });

  app.post('/api/auth/candidate/signup', rateLimit(20, 10 * 60 * 1000), (req, res) => {
    try {
      const parsed = studentSignupSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid sign-up details.' });
        return;
      }
      const user = electionEngine.registerStudentOrCandidate('candidate', parsed.data);
      const token = signSessionToken(user);
      res.status(201).json({ token, user });
    } catch (err) {
      handleError(res, err);
    }
  });

  app.post('/api/auth/admin/claim', rateLimit(10, 10 * 60 * 1000), (req, res) => {
    try {
      const parsed = adminClaimSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid passcode.' });
        return;
      }
      res.json(electionEngine.claimAdminPasscode(parsed.data.passcode));
    } catch (err) {
      handleError(res, err);
    }
  });

  app.post('/api/auth/admin/login', rateLimit(20, 5 * 60 * 1000), (req, res) => {
    try {
      const parsed = adminLoginSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid credentials.' });
        return;
      }
      const user = electionEngine.authenticateAdmin(parsed.data.email, parsed.data.passcode);
      const token = signSessionToken(user);
      res.json({ token, user });
    } catch (err) {
      handleError(res, err);
    }
  });

  app.get('/api/auth/me', requireAuth(), (req: AuthedRequest, res) => {
    res.json({ user: req.sessionUser });
  });

  app.get('/api/notifications', requireAuth(), (req: AuthedRequest, res) => {
    res.json({ notifications: electionEngine.getNotifications(req.sessionUser!) });
  });

  // ==========================================================================
  // STUDENT / VOTER PORTAL ROUTES
  // ==========================================================================
  app.get('/api/student/state', requireAuth(['student']), (req: AuthedRequest, res) => {
    try {
      const electionId = typeof req.query.electionId === 'string' ? req.query.electionId : undefined;
      res.json(electionEngine.getStudentPortalState(req.sessionUser!.id, electionId));
    } catch (err) {
      handleError(res, err);
    }
  });

  app.post(
    '/api/student/accreditation/complete',
    requireAuth(['student']),
    rateLimit(15, 5 * 60 * 1000),
    async (req: AuthedRequest, res) => {
      try {
        const parsed = accreditationCompleteSchema.safeParse(req.body);
        if (!parsed.success) {
          res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid accreditation payload.' });
          return;
        }
        const result = await electionEngine.completeStudentAccreditation({
          studentId: req.sessionUser!.id,
          ...parsed.data,
        });
        res.status(201).json(result);
      } catch (err) {
        handleError(res, err);
      }
    }
  );

  app.post(
    '/api/student/voting/authenticate',
    requireAuth(['student']),
    rateLimit(25, 5 * 60 * 1000),
    async (req: AuthedRequest, res) => {
      try {
        const parsed = votingAuthSchema.safeParse(req.body);
        if (!parsed.success) {
          res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid voting authentication input.' });
          return;
        }
        const result = await electionEngine.authenticateForBallot({
          studentId: req.sessionUser!.id,
          ...parsed.data,
        });
        res.json(result);
      } catch (err) {
        handleError(res, err);
      }
    }
  );

  app.get('/api/student/voting/ballot', requireAuth(['student']), (req: AuthedRequest, res) => {
    try {
      const electionId = typeof req.query.electionId === 'string' ? req.query.electionId : 'elec_2026';
      const state = electionEngine.getStudentPortalState(req.sessionUser!.id, electionId);
      if (!state.voting.ballotUnlocked) {
        res.status(403).json({ error: 'Authenticate with your voting access code and live face check first.' });
        return;
      }
      res.json({ ballot: electionEngine.buildDynamicBallot(electionId) });
    } catch (err) {
      handleError(res, err);
    }
  });

  app.post(
    '/api/student/voting/submit',
    requireAuth(['student']),
    rateLimit(15, 5 * 60 * 1000),
    async (req: AuthedRequest, res) => {
      try {
        const parsed = ballotSubmitSchema.safeParse(req.body);
        if (!parsed.success) {
          res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid ballot selections.' });
          return;
        }
        const result = await electionEngine.submitBallot({
          studentId: req.sessionUser!.id,
          ...parsed.data,
        });
        res.status(result.wasDuplicateRetry ? 200 : 201).json(result);
      } catch (err) {
        handleError(res, err);
      }
    }
  );

  // ==========================================================================
  // CANDIDATE NOMINATION PORTAL ROUTES (SEPARATE FROM ACCREDITATION)
  // ==========================================================================
  app.post(
    '/api/candidate/eligibility',
    requireAuth(['candidate']),
    rateLimit(40, 5 * 60 * 1000),
    (req: AuthedRequest, res) => {
      try {
        const parsed = candidateEligibilitySchema.safeParse(req.body);
        if (!parsed.success) {
          res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid eligibility request.' });
          return;
        }
        res.json(electionEngine.checkCandidateEligibility(req.sessionUser!.id, parsed.data));
      } catch (err) {
        handleError(res, err);
      }
    }
  );

  app.post(
    '/api/candidate/photo-upload',
    requireAuth(['candidate']),
    rateLimit(20, 5 * 60 * 1000),
    async (req: AuthedRequest, res) => {
      try {
        const parsed = candidatePhotoUploadSchema.safeParse(req.body);
        if (!parsed.success) {
          res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid photograph upload.' });
          return;
        }
        const uploaded = await uploadCandidatePassportPhoto({
          studentId: req.sessionUser!.id,
          dataUri: parsed.data.dataUri,
        });
        res.status(201).json(uploaded);
      } catch (err) {
        if (err instanceof Error && !(err instanceof DomainError)) {
          res.status(400).json({ error: err.message });
          return;
        }
        handleError(res, err);
      }
    }
  );

  app.get('/api/candidate/applications', requireAuth(['candidate']), (req: AuthedRequest, res) => {
    try {
      res.json({
        applications: electionEngine.getCandidateApplicationsForStudent(req.sessionUser!.id),
      });
    } catch (err) {
      handleError(res, err);
    }
  });

  app.get('/api/candidate/applications/:id', requireAuth(['candidate']), (req: AuthedRequest, res) => {
    try {
      const id = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
      res.json({
        application: electionEngine.getCandidateApplicationDetailForStudent(req.sessionUser!.id, id),
      });
    } catch (err) {
      handleError(res, err);
    }
  });

  app.post(
    '/api/candidate/applications',
    requireAuth(['candidate']),
    rateLimit(40, 5 * 60 * 1000),
    async (req: AuthedRequest, res) => {
      try {
        const parsed = candidateApplicationSchema.safeParse(req.body);
        if (!parsed.success) {
          res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid application data.' });
          return;
        }
        const application = await electionEngine.upsertCandidateApplication(
          req.sessionUser!.id,
          parsed.data
        );
        res.status(201).json({ application });
      } catch (err) {
        handleError(res, err);
      }
    }
  );

  app.post(
    '/api/candidate/applications/:id/withdraw',
    requireAuth(['candidate']),
    rateLimit(15, 5 * 60 * 1000),
    (req: AuthedRequest, res) => {
      try {
        const id = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
        const reason = typeof req.body?.reason === 'string' ? req.body.reason : undefined;
        const application = electionEngine.withdrawCandidateApplication(
          req.sessionUser!.id,
          id,
          reason
        );
        res.json({ application });
      } catch (err) {
        handleError(res, err);
      }
    }
  );

  // ==========================================================================
  // ELECTION COMMITTEE / ADMIN CONSOLE ROUTES (RBAC LEAST-PRIVILEGE)
  // ==========================================================================
  app.get('/api/admin/dashboard', requireAuth(['admin']), (req: AuthedRequest, res) => {
    try {
      const electionId = typeof req.query.electionId === 'string' ? req.query.electionId : undefined;
      res.json(electionEngine.getAdminDashboard(req.sessionUser!, electionId));
    } catch (err) {
      handleError(res, err);
    }
  });

  app.get('/api/admin/students', requireAuth(['admin']), (req: AuthedRequest, res) => {
    try {
      const level = req.query.level ? Number(req.query.level) : undefined;
      const students = electionEngine.getAdminStudents(req.sessionUser!, {
        electionId: typeof req.query.electionId === 'string' ? req.query.electionId : undefined,
        departmentId: typeof req.query.departmentId === 'string' ? req.query.departmentId : undefined,
        level: level && !Number.isNaN(level) ? level : undefined,
        q: typeof req.query.q === 'string' ? req.query.q : undefined,
      });
      res.json({ students });
    } catch (err) {
      handleError(res, err);
    }
  });

  app.post('/api/admin/students/preview-csv', requireAuth(['admin']), (req: AuthedRequest, res) => {
    try {
      const csvText = typeof req.body?.csvText === 'string' ? req.body.csvText : '';
      res.json(electionEngine.previewStudentCsv(req.sessionUser!, csvText));
    } catch (err) {
      handleError(res, err);
    }
  });

  app.post('/api/admin/students/import-csv', requireAuth(['admin']), (req: AuthedRequest, res) => {
    try {
      const csvText = typeof req.body?.csvText === 'string' ? req.body.csvText : '';
      res.status(201).json(electionEngine.commitStudentCsv(req.sessionUser!, csvText));
    } catch (err) {
      handleError(res, err);
    }
  });

  app.get('/api/admin/applications', requireAuth(['admin']), (req: AuthedRequest, res) => {
    try {
      const electionId = typeof req.query.electionId === 'string' ? req.query.electionId : undefined;
      const all = electionEngine.getAdminApplications(req.sessionUser!, electionId, {
        q: typeof req.query.q === 'string' ? req.query.q : undefined,
        positionId: typeof req.query.positionId === 'string' ? req.query.positionId : undefined,
        departmentId: typeof req.query.departmentId === 'string' ? req.query.departmentId : undefined,
        status: typeof req.query.status === 'string' ? req.query.status : undefined,
        dateFrom: typeof req.query.dateFrom === 'string' ? req.query.dateFrom : undefined,
        dateTo: typeof req.query.dateTo === 'string' ? req.query.dateTo : undefined,
      });
      const page = Math.max(1, Number(req.query.page || 1) || 1);
      const pageSize = Math.min(100, Math.max(1, Number(req.query.pageSize || 25) || 25));
      const total = all.length;
      const totalPages = Math.max(1, Math.ceil(total / pageSize));
      const safePage = Math.min(page, totalPages);
      const start = (safePage - 1) * pageSize;
      res.json({
        applications: all.slice(start, start + pageSize),
        total,
        page: safePage,
        pageSize,
        totalPages,
      });
    } catch (err) {
      handleError(res, err);
    }
  });

  app.get('/api/admin/applications/:id', requireAuth(['admin']), (req: AuthedRequest, res) => {
    try {
      const id = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
      res.json(electionEngine.getAdminApplicationDetail(req.sessionUser!, id));
    } catch (err) {
      handleError(res, err);
    }
  });

  app.post('/api/admin/applications/:id/review', requireAuth(['admin']), async (req: AuthedRequest, res) => {
    try {
      const parsed = candidateReviewSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid review payload.' });
        return;
      }
      const id = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
      const application = await electionEngine.reviewCandidateApplication(
        req.sessionUser!,
        id,
        parsed.data
      );
      res.json({ application });
    } catch (err) {
      handleError(res, err);
    }
  });

  app.post('/api/admin/applications/:id/internal-note', requireAuth(['admin']), (req: AuthedRequest, res) => {
    try {
      const parsed = candidateInternalNoteSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid internal note.' });
        return;
      }
      const id = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
      const application = electionEngine.addInternalReviewNote(req.sessionUser!, id, parsed.data.note);
      res.json({ application });
    } catch (err) {
      handleError(res, err);
    }
  });

  app.post('/api/admin/applications/:id/flag', requireAuth(['admin']), (req: AuthedRequest, res) => {
    try {
      const parsed = candidateFlagCompletenessSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid flag payload.' });
        return;
      }
      const id = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
      const application = electionEngine.flagApplicationCompleteness(req.sessionUser!, id, parsed.data);
      res.json({ application });
    } catch (err) {
      handleError(res, err);
    }
  });

  app.post('/api/admin/applications/:id/publish', requireAuth(['admin']), async (req: AuthedRequest, res) => {
    try {
      const parsed = candidatePublishSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid publication payload.' });
        return;
      }
      const id = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
      const application = await electionEngine.publishCandidateApplication(req.sessionUser!, id, parsed.data);
      res.json({ application });
    } catch (err) {
      handleError(res, err);
    }
  });

  app.post('/api/admin/candidates/publish-bulk', requireAuth(['admin']), async (req: AuthedRequest, res) => {
    try {
      const parsed = candidateBulkPublishSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid bulk publish payload.' });
        return;
      }
      res.json(await electionEngine.publishApprovedCandidatesBulk(req.sessionUser!, parsed.data));
    } catch (err) {
      handleError(res, err);
    }
  });

  app.get('/api/admin/elections/:id/candidate-lock-preview', requireAuth(['admin']), (req: AuthedRequest, res) => {
    try {
      const id = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
      res.json({ preview: electionEngine.getCandidateLockPreview(req.sessionUser!, id) });
    } catch (err) {
      handleError(res, err);
    }
  });

  app.post('/api/admin/elections/:id/lock-candidates', requireAuth(['admin']), (req: AuthedRequest, res) => {
    try {
      const id = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
      const locked = Boolean(req.body?.locked);
      const notes = typeof req.body?.notes === 'string' ? req.body.notes : undefined;
      res.json({ election: electionEngine.setCandidateListLocked(req.sessionUser!, id, locked, notes) });
    } catch (err) {
      handleError(res, err);
    }
  });

  app.post('/api/admin/elections/:id/transition', requireAuth(['admin']), (req: AuthedRequest, res) => {
    try {
      const id = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
      const nextStatus = req.body?.nextStatus as ElectionStatus;
      res.json({ election: electionEngine.transitionElectionStatus(req.sessionUser!, id, nextStatus) });
    } catch (err) {
      handleError(res, err);
    }
  });

  app.patch('/api/admin/elections/:id', requireAuth(['admin']), (req: AuthedRequest, res) => {
    try {
      const parsed = electionUpdateSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid election update.' });
        return;
      }
      const id = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
      res.json({ election: electionEngine.updateElection(req.sessionUser!, id, parsed.data) });
    } catch (err) {
      handleError(res, err);
    }
  });

  app.post('/api/admin/positions', requireAuth(['admin']), (req: AuthedRequest, res) => {
    try {
      const parsed = positionCreateSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid position input.' });
        return;
      }
      res.status(201).json({ position: electionEngine.createPosition(req.sessionUser!, parsed.data) });
    } catch (err) {
      handleError(res, err);
    }
  });

  app.delete('/api/admin/positions/:id', requireAuth(['admin']), (req: AuthedRequest, res) => {
    try {
      const id = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
      electionEngine.deletePosition(req.sessionUser!, id);
      res.json({ deleted: true });
    } catch (err) {
      handleError(res, err);
    }
  });

  app.post('/api/admin/departments', requireAuth(['admin']), (req: AuthedRequest, res) => {
    try {
      const parsed = departmentCreateSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid department input.' });
        return;
      }
      res.status(201).json({ department: electionEngine.createDepartment(req.sessionUser!, parsed.data) });
    } catch (err) {
      handleError(res, err);
    }
  });

  app.post('/api/admin/announcements', requireAuth(['admin']), (req: AuthedRequest, res) => {
    try {
      const parsed = announcementCreateSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid announcement.' });
        return;
      }
      res.status(201).json({ announcement: electionEngine.createAnnouncement(req.sessionUser!, parsed.data) });
    } catch (err) {
      handleError(res, err);
    }
  });

  // Audited recovery endpoints
  app.post('/api/admin/recovery/voting-code', requireAuth(['admin']), async (req: AuthedRequest, res) => {
    try {
      const parsed = recoveryActionSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid recovery request.' });
        return;
      }
      res.json(await electionEngine.recoverVotingCode(req.sessionUser!, parsed.data));
    } catch (err) {
      handleError(res, err);
    }
  });

  app.post('/api/admin/recovery/device', requireAuth(['admin']), (req: AuthedRequest, res) => {
    try {
      const parsed = recoveryActionSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid recovery request.' });
        return;
      }
      res.json(electionEngine.recoverStudentDevice(req.sessionUser!, parsed.data));
    } catch (err) {
      handleError(res, err);
    }
  });

  app.post('/api/admin/recovery/biometric', requireAuth(['admin']), (req: AuthedRequest, res) => {
    try {
      const parsed = recoveryActionSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid recovery request.' });
        return;
      }
      res.json(electionEngine.authorizeManualBiometricRecovery(req.sessionUser!, parsed.data));
    } catch (err) {
      handleError(res, err);
    }
  });

  // Results reconciliation, verification, publication & CSV/Excel export
  app.get('/api/admin/results/:electionId', requireAuth(['admin']), (req: AuthedRequest, res) => {
    try {
      const electionId = Array.isArray(req.params.electionId) ? req.params.electionId[0] : req.params.electionId;
      res.json({ report: electionEngine.getOrComputeAdminResults(req.sessionUser!, electionId) });
    } catch (err) {
      handleError(res, err);
    }
  });

  app.post('/api/admin/results/:electionId/verify', requireAuth(['admin']), (req: AuthedRequest, res) => {
    try {
      const electionId = Array.isArray(req.params.electionId) ? req.params.electionId[0] : req.params.electionId;
      res.json({ report: electionEngine.verifyElectionResults(req.sessionUser!, electionId) });
    } catch (err) {
      handleError(res, err);
    }
  });

  app.post('/api/admin/results/:electionId/publish', requireAuth(['admin']), async (req: AuthedRequest, res) => {
    try {
      const electionId = Array.isArray(req.params.electionId) ? req.params.electionId[0] : req.params.electionId;
      res.json({ report: await electionEngine.publishElectionResults(req.sessionUser!, electionId) });
    } catch (err) {
      handleError(res, err);
    }
  });

  app.get('/api/admin/results/:electionId/export-csv', requireAuth(['admin']), (req: AuthedRequest, res) => {
    try {
      const electionId = Array.isArray(req.params.electionId) ? req.params.electionId[0] : req.params.electionId;
      const csv = electionEngine.exportResultsCsv(req.sessionUser!, electionId);
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="dept-vote-results-${electionId}.csv"`);
      res.send(csv);
    } catch (err) {
      handleError(res, err);
    }
  });

  app.get('/api/admin/audit-logs', requireAuth(['admin']), (req: AuthedRequest, res) => {
    try {
      res.json({ logs: electionEngine.getAdminAuditLogs(req.sessionUser!) });
    } catch (err) {
      handleError(res, err);
    }
  });

  app.get('/api/admin/roles', requireAuth(['admin']), (req: AuthedRequest, res) => {
    try {
      res.json({ roles: electionEngine.getAdminRoles(req.sessionUser!) });
    } catch (err) {
      handleError(res, err);
    }
  });

  app.post('/api/admin/biometrics/purge-expired', requireAuth(['admin']), (req: AuthedRequest, res) => {
    try {
      res.json(electionEngine.purgeExpiredBiometrics(req.sessionUser!));
    } catch (err) {
      handleError(res, err);
    }
  });

  // ==========================================================================
  // PHASE 5 — STUDENT FACIAL VERIFICATION, CREDENTIAL ENGINE & RECOVERY
  // ==========================================================================
  app.post(
    '/api/student/accreditation/register-only',
    requireAuth(['student']),
    rateLimit(15, 10 * 60 * 1000),
    rateLimitByAccount(10, 10 * 60 * 1000),
    async (req: AuthedRequest, res) => {
      try {
        const electionId =
          typeof req.body?.electionId === 'string' && req.body.electionId.trim()
            ? req.body.electionId.trim()
            : 'elec_2026';
        const result = await electionEngine.registerStudentAccreditationOnly(
          req.sessionUser!.id,
          electionId
        );
        res.json(result);
      } catch (err) {
        handleError(res, err);
      }
    }
  );

  app.get(
    '/api/student/verification/state',
    requireAuth(['student']),
    (req: AuthedRequest, res) => {
      try {
        const electionId =
          typeof req.query.electionId === 'string' ? req.query.electionId : undefined;
        res.json(
          electionEngine.getStudentPhase5VerificationState(req.sessionUser!.id, electionId)
        );
      } catch (err) {
        handleError(res, err);
      }
    }
  );

  app.post(
    '/api/student/verification/sessions',
    requireAuth(['student']),
    rateLimit(25, 10 * 60 * 1000),
    rateLimitByAccount(12, 10 * 60 * 1000),
    async (req: AuthedRequest, res) => {
      try {
        const parsed = phase5SessionCreateSchema.safeParse(req.body);
        if (!parsed.success) {
          res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid session request.' });
          return;
        }
        const session = await electionEngine.createFacialVerificationSession(
          req.sessionUser!.id,
          {
            electionId: parsed.data.electionId,
            purpose: parsed.data.purpose,
            privacyNoticeAcknowledged: parsed.data.privacyNoticeAcknowledged,
            clientIp: req.ip,
          }
        );
        res.status(session.status === 'provider_unavailable' ? 503 : 201).json(session);
      } catch (err) {
        handleError(res, err);
      }
    }
  );

  app.post(
    '/api/student/verification/submit',
    requireAuth(['student']),
    rateLimit(25, 10 * 60 * 1000),
    rateLimitByAccount(12, 10 * 60 * 1000),
    async (req: AuthedRequest, res) => {
      try {
        const parsed = phase5FacialSubmitSchema.safeParse(req.body);
        if (!parsed.success) {
          res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid verification capture.' });
          return;
        }
        const result = await electionEngine.submitFacialVerificationCapture(
          req.sessionUser!.id,
          {
            sessionId: parsed.data.sessionId,
            captureToken: parsed.data.captureToken,
            clientIp: req.ip,
          }
        );
        res.json({ result });
      } catch (err) {
        handleError(res, err);
      }
    }
  );

  app.post(
    '/api/student/verification/manual-review',
    requireAuth(['student']),
    rateLimit(10, 15 * 60 * 1000),
    rateLimitByAccount(5, 15 * 60 * 1000),
    async (req: AuthedRequest, res) => {
      try {
        const parsed = phase5ManualReviewRequestSchema.safeParse(req.body);
        if (!parsed.success) {
          res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid review request.' });
          return;
        }
        const review = await electionEngine.requestManualVerificationReview(
          req.sessionUser!.id,
          parsed.data
        );
        res.status(201).json({ review });
      } catch (err) {
        handleError(res, err);
      }
    }
  );

  app.post(
    '/api/student/verification/delete-biometric',
    requireAuth(['student']),
    rateLimit(10, 15 * 60 * 1000),
    async (req: AuthedRequest, res) => {
      try {
        const parsed = phase5BiometricDeleteSchema.safeParse(req.body);
        if (!parsed.success) {
          res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid deletion request.' });
          return;
        }
        const out = await electionEngine.deleteStudentBiometricReference(
          req.sessionUser!.id,
          parsed.data
        );
        res.json(out);
      } catch (err) {
        handleError(res, err);
      }
    }
  );

  app.post(
    '/api/student/credentials/issue',
    requireAuth(['student']),
    rateLimit(15, 10 * 60 * 1000),
    rateLimitByAccount(8, 10 * 60 * 1000),
    async (req: AuthedRequest, res) => {
      try {
        const parsed = phase5CredentialIssueSchema.safeParse(req.body);
        if (!parsed.success) {
          res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid credential request.' });
          return;
        }
        res.setHeader('Cache-Control', 'no-store');
        const issued = await electionEngine.issueVotingCredential(
          req.sessionUser!.id,
          parsed.data
        );
        res.status(201).json(issued);
      } catch (err) {
        handleError(res, err);
      }
    }
  );

  app.post(
    '/api/student/credentials/recover',
    requireAuth(['student']),
    rateLimit(12, 15 * 60 * 1000),
    rateLimitByAccount(6, 15 * 60 * 1000),
    async (req: AuthedRequest, res) => {
      try {
        const parsed = phase5CredentialRecoverSchema.safeParse(req.body);
        if (!parsed.success) {
          res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid recovery request.' });
          return;
        }
        res.setHeader('Cache-Control', 'no-store');
        const recovered = await electionEngine.recoverStudentVotingCredential(
          req.sessionUser!.id,
          parsed.data
        );
        res.json(recovered);
      } catch (err) {
        handleError(res, err);
      }
    }
  );

  // ==========================================================================
  // PHASE 5 — ELECTION-DAY VOTER AUTHENTICATION GATE (/vote/authenticate)
  // Short-lived HttpOnly cookie session; ZERO ballot submission in Phase 5.
  // ==========================================================================
  app.post(
    '/api/vote-auth/check-credential',
    rateLimit(25, 5 * 60 * 1000),
    rateLimitByAccount(10, 5 * 60 * 1000),
    async (req, res) => {
      try {
        const parsed = voteDayCredentialCheckSchema.safeParse(req.body);
        if (!parsed.success) {
          res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid authentication details.' });
          return;
        }
        res.setHeader('Cache-Control', 'no-store');
        const out = await electionEngine.checkVoteDayCredential({
          electionId: parsed.data.electionId,
          matricNumber: parsed.data.matricNumber,
          votingCredential: parsed.data.votingCredential,
          clientIp: req.ip,
        });
        res.json(out);
      } catch (err) {
        handleError(res, err);
      }
    }
  );

  app.post(
    '/api/vote-auth/complete',
    rateLimit(25, 5 * 60 * 1000),
    async (req, res) => {
      try {
        const parsed = voteDayCompleteAuthSchema.safeParse(req.body);
        if (!parsed.success) {
          res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid verification payload.' });
          return;
        }
        res.setHeader('Cache-Control', 'no-store');
        const { sessionToken, session } = await electionEngine.completeVoteDayAuthentication({
          challengeId: parsed.data.challengeId,
          captureToken: parsed.data.captureToken,
          clientIp: req.ip,
          userAgent: req.headers['user-agent'],
        });
        // Establish HttpOnly, SameSite, Secure (in prod/HTTPS) short-lived cookie (15 min)
        setVoteAuthCookie(req, res, sessionToken, 15 * 60);
        res.json({ session });
      } catch (err) {
        handleError(res, err);
      }
    }
  );

  app.get('/api/vote-auth/session', (req, res) => {
    try {
      const token = parseCookieValue(req.headers.cookie, VOTE_AUTH_COOKIE_NAME);
      if (!token) {
        res.status(401).json({ error: 'No active voting authentication session.' });
        return;
      }
      res.setHeader('Cache-Control', 'no-store');
      const session = electionEngine.validateVoteAuthSession(token);
      res.json({ session });
    } catch (err) {
      clearVoteAuthCookie(req, res);
      handleError(res, err);
    }
  });

  app.post('/api/vote-auth/logout', (req, res) => {
    const token = parseCookieValue(req.headers.cookie, VOTE_AUTH_COOKIE_NAME);
    if (token) {
      electionEngine.invalidateVoteAuthSession(token, 'user_logged_out');
    }
    clearVoteAuthCookie(req, res);
    res.json({ ok: true });
  });

  // ==========================================================================
  // PHASE 5 — ADMIN VERIFICATION & CREDENTIAL MONITORING (/admin/verification)
  // Strictly ZERO plaintext credentials, ZERO hashes, ZERO biometric images.
  // ==========================================================================
  app.get(
    '/api/admin/verification/dashboard',
    requireAuth(['admin']),
    (req: AuthedRequest, res) => {
      try {
        const electionId =
          typeof req.query.electionId === 'string' ? req.query.electionId : undefined;
        const payload = electionEngine.getAdminVerificationDashboard(req.sessionUser!, electionId, {
          q: typeof req.query.q === 'string' ? req.query.q : undefined,
          departmentId:
            typeof req.query.departmentId === 'string' ? req.query.departmentId : undefined,
          level: typeof req.query.level === 'string' ? req.query.level : undefined,
          status: typeof req.query.status === 'string' ? req.query.status : undefined,
        });
        res.json(payload);
      } catch (err) {
        handleError(res, err);
      }
    }
  );

  app.post(
    '/api/admin/verification/credentials/:studentId',
    requireAuth(['admin']),
    async (req: AuthedRequest, res) => {
      try {
        const parsed = adminCredentialStatusSchema.safeParse(req.body);
        if (!parsed.success) {
          res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid credential action.' });
          return;
        }
        const electionId =
          typeof req.body?.electionId === 'string' && req.body.electionId.trim()
            ? req.body.electionId.trim()
            : 'elec_2026';
        const out = await electionEngine.adminManageCredential(
          req.sessionUser!,
          electionId,
          String(req.params.studentId),
          parsed.data
        );
        res.json(out);
      } catch (err) {
        handleError(res, err);
      }
    }
  );

  app.post(
    '/api/admin/verification/manual-reviews/:reviewId',
    requireAuth(['admin']),
    async (req: AuthedRequest, res) => {
      try {
        const parsed = adminManualReviewResolveSchema.safeParse(req.body);
        if (!parsed.success) {
          res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid review decision.' });
          return;
        }
        const review = await electionEngine.adminResolveManualVerificationReview(
          req.sessionUser!,
          String(req.params.reviewId),
          parsed.data
        );
        res.json({ review });
      } catch (err) {
        handleError(res, err);
      }
    }
  );

  return app;
}

async function startServer() {
  const app = createApp();
  const isProd = process.env.NODE_ENV === 'production';
  const distDir = path.resolve(__dirname, 'dist');

  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else if (fs.existsSync(distDir)) {
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  if (isProd && !isVotingCodePepperConfigured()) {
    console.warn(
      '[DEPT-VOTE Security Warning] VOTING_CODE_PEPPER is not configured (minimum 32 random characters required). ' +
        'Voting credential issuance, recovery, and validation are disabled (fail-closed HTTP 503) until configured. ' +
        'Unrelated modules remain operational.'
    );
  }

  const port = Number(process.env.PORT || 3000);
  app.listen(port, '0.0.0.0', () => {
    console.log(`DEPT-VOTE server listening on http://0.0.0.0:${port}`);
  });
}

// Only start HTTP server when executed directly (not when imported by tests or Vercel serverless)
const isMainModule =
  !process.env.VERCEL &&
  Boolean(process.argv[1]) &&
  path.resolve(process.argv[1]) === path.resolve(__filename);
if (isMainModule) {
  startServer().catch((err) => {
    console.error('Failed to start DEPT-VOTE server:', err);
    process.exit(1);
  });
}
