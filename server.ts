import 'dotenv/config';
import express, { type NextFunction, type Request, type Response } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  revokeSessionToken,
  signRegistrationToken,
  signSessionToken,
  verifyRegistrationToken,
  verifySessionToken,
} from './src/server/crypto.ts';
import { normalizeMatricNumber } from './src/server/approvalHelpers.ts';
import { DomainError, electionEngine } from './src/server/engine.ts';
import {
  confirmCandidatePhotoSignedUpload,
  createCandidatePhotoSignedUpload,
  uploadCandidatePassportPhoto,
} from './src/server/providers/candidateStorage.ts';
import {
  fetchPublicCandidateDetail,
  fetchPublicCandidates,
  fetchPublicOverview,
  fetchPublicPublishedResults,
} from './src/server/providers/publicRepository.ts';
import { isResendConfigured, isTermiiConfigured } from './src/server/providers/notifications.ts';
import { getPublicVapidKey, isWebPushConfigured } from './src/server/providers/webPush.ts';
import { resolveDefaultStateFilePath } from './src/server/providers/stateStore.ts';
import { isSupabaseConfigured } from './src/server/providers/supabase.ts';
import {
  buildInvalidRowsCsv,
  buildStudentRegisterImportPreview,
  parseRegisterFileToMatrix,
} from './src/server/studentRegisterImport.ts';
import {
  SupabaseNormalizedVotingStore,
  isNormalizedDbEnabled,
} from './src/server/providers/votingStore.ts';
import type { AuthSessionUser, ElectionStatus } from './src/shared/types.ts';
import {
  adminBatchApproveSchema,
  adminChangePasswordSchema,
  adminClaimSchema,
  adminLoginSchema,
  adminResetPasswordSchema,
  adminResolveCorrectionSchema,
  adminSetElectionEligibilitySchema,
  adminStudentDecisionSchema,
  announcementCreateSchema,
  announcementUpdateSchema,
  announcementWithdrawSchema,
  anonymousBallotAuthorizeSchema,
  anonymousBallotSubmitSchema,
  ballotSubmitSchema,
  candidateApplicationSchema,
  candidateBulkPublishSchema,
  candidateDeleteSchema,
  candidateEligibilitySchema,
  candidateFlagCompletenessSchema,
  candidateInternalNoteSchema,
  candidatePhotoConfirmSchema,
  candidatePhotoSignedUrlSchema,
  candidatePhotoUploadSchema,
  candidatePublishSchema,
  candidateReviewSchema,
  departmentCreateSchema,
  electionCreateSchema,
  electionDeleteSchema,
  electionResetVotesSchema,
  electionUpdateSchema,
  positionCreateSchema,
  pushSubscribeSchema,
  pushUnsubscribeSchema,
  resultReviewSchema,
  studentCorrectionRequestSchema,
  studentOtpRequestSchema,
  studentOtpVerifySchema,
  studentPasswordLoginSchema,
  studentRegisterSchema,
  studentRecoverByWordSchema,
  studentSetRecoveryWordSchema,
  studentVerifyIdentitySchema,
} from './src/shared/validation.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

interface AuthedRequest extends Request {
  sessionUser?: AuthSessionUser;
}

// Lightweight in-memory sliding-window rate limiters (per-IP and per-account)
const ipBuckets = new Map<string, number[]>();
const accountBuckets = new Map<string, number[]>();

function pruneBucketMap(map: Map<string, number[]>, cutoffMs: number) {
  if (map.size < 2000) return;
  for (const [k, timestamps] of map.entries()) {
    const active = timestamps.filter((ts) => ts >= cutoffMs);
    if (active.length === 0) {
      map.delete(k);
    } else if (active.length !== timestamps.length) {
      map.set(k, active);
    }
  }
}

function rateLimit(maxRequests: number, windowMs: number) {
  return (req: Request, res: Response, next: NextFunction) => {
    const key = `${req.ip || 'local'}:${req.path}`;
    const now = Date.now();
    pruneBucketMap(ipBuckets, now - windowMs);
    const recent = (ipBuckets.get(key) ?? []).filter((ts) => now - ts < windowMs);
    if (recent.length >= maxRequests) {
      const oldest = recent[0] ?? now;
      const retryAfterSeconds = Math.max(1, Math.ceil((oldest + windowMs - now) / 1000));
      const minsLeft = Math.max(1, Math.ceil(retryAfterSeconds / 60));
      res.setHeader('Retry-After', String(retryAfterSeconds));
      res.status(429).json({
        error: `Too many requests from this network address. Please wait ${minsLeft} minute(s) before retrying.`,
        retryAfterSeconds,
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
    pruneBucketMap(accountBuckets, now - windowMs);
    const recent = (accountBuckets.get(key) ?? []).filter((ts) => now - ts < windowMs);
    if (recent.length >= maxRequests) {
      const oldest = recent[0] ?? now;
      const retryAfterSeconds = Math.max(1, Math.ceil((oldest + windowMs - now) / 1000));
      const minsLeft = Math.max(1, Math.ceil(retryAfterSeconds / 60));
      res.setHeader('Retry-After', String(retryAfterSeconds));
      res.status(429).json({
        error: `Too many verification attempts for this account. Please wait ${minsLeft} minute(s) before retrying.`,
        retryAfterSeconds,
      });
      return;
    }
    recent.push(now);
    accountBuckets.set(key, recent);
    next();
  };
}

const SESSION_COOKIE_NAME = 'dv_session';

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

function emitSessionCookie(req: Request, res: Response, token: string, maxAgeSeconds = 8 * 60 * 60) {
  const forwardedProto = String(req.headers['x-forwarded-proto'] ?? '')
    .split(',')[0]
    .trim()
    .toLowerCase();
  const isHttps = req.secure || forwardedProto === 'https';
  const sameSite = isHttps ? 'None' : 'Lax';
  const attrs = [
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}`,
    'HttpOnly',
    'Path=/',
    `Max-Age=${maxAgeSeconds}`,
    `SameSite=${sameSite}`,
  ];
  if (isHttps) {
    attrs.push('Secure');
    attrs.push('Partitioned');
  }
  res.setHeader('Set-Cookie', attrs.join('; '));
}

function clearSessionCookie(req: Request, res: Response) {
  emitSessionCookie(req, res, '', 0);
}

function extractRequestToken(req: Request): string | null {
  const header = req.headers.authorization;
  if (header && header.startsWith('Bearer ')) {
    const t = header.slice('Bearer '.length).trim();
    if (t) return t;
  }
  return parseCookieValue(req.headers.cookie, SESSION_COOKIE_NAME);
}

function requireAuth(allowedKinds?: Array<AuthSessionUser['kind']>) {
  return async (req: AuthedRequest, res: Response, next: NextFunction) => {
    const token = extractRequestToken(req);
    if (!token) {
      res.status(401).json({ error: 'Authentication required. Please sign in.' });
      return;
    }
    let user = verifySessionToken(token);
    const shouldSyncRemote =
      process.env.NODE_ENV !== 'test' &&
      (Boolean(process.env.VERCEL) || process.env.NODE_ENV === 'production') &&
      isSupabaseConfigured();
    if (!user && shouldSyncRemote) {
      await electionEngine.refreshRemoteSnapshotIfStale().catch(() => false);
      user = verifySessionToken(token);
    }
    if (!user) {
      res.status(401).json({ error: 'Session expired or invalid. Please sign in again.' });
      return;
    }
    if (
      user.kind === 'admin' &&
      !electionEngine.isAdminCredentialVersionValid(user.id, user.credentialVersion)
    ) {
      if (shouldSyncRemote) {
        await electionEngine.refreshRemoteSnapshotIfStale().catch(() => false);
      }
      if (!electionEngine.isAdminCredentialVersionValid(user.id, user.credentialVersion)) {
        res.status(401).json({
          error: 'Your password was updated. Please sign in again with your new password.',
        });
        return;
      }
    }
    if (
      (user.kind === 'student' || user.kind === 'candidate') &&
      !electionEngine.isStudentAccountPresent(user.id, user.accountId)
    ) {
      if (shouldSyncRemote) {
        await electionEngine.refreshRemoteSnapshotIfStale().catch(() => false);
      }
      const stillPresent = await electionEngine.isStudentAccountPresentAsync(
        user.id,
        user.accountId
      );
      if (!stillPresent) {
        res.status(401).json({
          error: 'This account is no longer active. Please register again or contact the Election Committee.',
        });
        return;
      }
    }
    if (allowedKinds && !allowedKinds.includes(user.kind)) {
      res.status(403).json({ error: 'Your account role does not have access to this portal.' });
      return;
    }
    req.sessionUser = user;
    next();
  };
}

function assertSameOriginIfCookieAuth(req: Request, res: Response): boolean {
  const hasBearer = Boolean(req.headers.authorization?.startsWith('Bearer '));
  if (hasBearer) return true;
  const origin = req.headers.origin;
  if (!origin) return true;
  const expectedHost = (req.headers['x-forwarded-host'] ?? req.headers.host ?? '')
    .toString()
    .split(',')[0]
    .trim()
    .toLowerCase();
  if (!expectedHost) return true;
  try {
    const parsedOrigin = new URL(origin);
    if (parsedOrigin.host.toLowerCase() !== expectedHost) {
      res.status(403).json({ error: 'Cross-origin request rejected.' });
      return false;
    }
  } catch {
    res.status(403).json({ error: 'Invalid request origin.' });
    return false;
  }
  return true;
}

function handleError(res: Response, err: unknown) {
  if (err instanceof DomainError) {
    if (err.retryAfterSeconds && err.retryAfterSeconds > 0) {
      res.setHeader('Retry-After', String(Math.ceil(err.retryAfterSeconds)));
      res.status(err.statusCode).json({
        error: err.message,
        retryAfterSeconds: Math.ceil(err.retryAfterSeconds),
      });
      return;
    }
    res.status(err.statusCode).json({ error: err.message });
    return;
  }
  console.error('[DEPT-VOTE API Error]', err);
  res.status(500).json({ error: 'An unexpected server error occurred. Please try again.' });
}

export function createApp() {
  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '16mb' }));

  // Security headers (iframe-compatible)
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    next();
  });

  // Configure durable state persistence (atomic local disk + optional Supabase Postgres snapshot)
  if (process.env.NODE_ENV !== 'test') {
    electionEngine.configurePersistence({
      filePath: resolveDefaultStateFilePath(),
      enableRemote: isSupabaseConfigured(),
    });
  }

  let hydratePromise: Promise<unknown> | null = null;
  const initializeNormalizedVotingStore = async () => {
    if (!isSupabaseConfigured() || !isNormalizedDbEnabled()) return;
    if (electionEngine.getNormalizedVotingBackend()) return;
    const store = new SupabaseNormalizedVotingStore();
    const ready = await store.probeReady();
    if (ready) {
      electionEngine.setNormalizedVotingBackend(store);
      await electionEngine.backfillNormalizedVotingStore().catch((err) => {
        console.warn('[DEPT-VOTE Persistence] Normalized backfill warning:', err);
      });
    }
  };

  app.use('/api', (req, res, next) => {
    const startHydrate = () => {
      if (process.env.NODE_ENV === 'test') return Promise.resolve();
      if (!hydratePromise) {
        hydratePromise = electionEngine
          .hydrateFromPersistence()
          .then(() => initializeNormalizedVotingStore())
          .catch((err) => {
            console.error('[DEPT-VOTE Persistence] Startup hydration failed:', err);
          });
      }
      return hydratePromise;
    };

    const isMutating =
      req.method === 'POST' ||
      req.method === 'PUT' ||
      req.method === 'PATCH' ||
      req.method === 'DELETE';

    const shouldFlushRemoteSync =
      (Boolean(process.env.VERCEL) || process.env.NODE_ENV === 'production') &&
      isSupabaseConfigured();

    if (isMutating && process.env.NODE_ENV !== 'test') {
      if (shouldFlushRemoteSync) {
        const origJson = res.json.bind(res);
        res.json = ((body: unknown) => {
          if (res.statusCode < 400) {
            electionEngine.flushPersistenceSync();
            let timeoutHandle: ReturnType<typeof setTimeout> | null = null;
            const timeoutPromise = new Promise<boolean>((resolve) => {
              timeoutHandle = setTimeout(() => resolve(false), 4000);
            });
            void Promise.race([
              electionEngine.flushRemotePersistenceNow().catch(() => false),
              timeoutPromise,
            ]).finally(() => {
              if (timeoutHandle) clearTimeout(timeoutHandle);
              origJson(body);
            });
            return res;
          }
          return origJson(body);
        }) as typeof res.json;
      } else {
        res.on('finish', () => {
          if (res.statusCode < 400) {
            electionEngine.schedulePersist();
          }
        });
      }
    }

    void startHydrate().then(() => next(), next);
  });

  // ==========================================================================
  // PUBLIC READ-ONLY ROUTES (NO LOGIN REQUIRED — STRICTLY ZERO PII)
  // ==========================================================================
  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, serverTimeIso: electionEngine.now().toISOString() });
  });

  app.get('/api/public/overview', async (_req, res) => {
    try {
      const overview = await fetchPublicOverview();
      res.json({
        ...overview,
        notificationChannels: {
          emailAvailable: isResendConfigured(),
          smsAvailable: isTermiiConfigured(),
        },
      });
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

  app.get('/api/public/receipts/verify', rateLimit(25, 5 * 60 * 1000), async (req, res) => {
    try {
      const code = typeof req.query.code === 'string' ? req.query.code : '';
      const electionId =
        typeof req.query.electionId === 'string' && req.query.electionId.trim()
          ? req.query.electionId.trim()
          : undefined;
      if (
        (Boolean(process.env.VERCEL) || process.env.NODE_ENV === 'production') &&
        isSupabaseConfigured() &&
        !isNormalizedDbEnabled()
      ) {
        await electionEngine.refreshRemoteSnapshotIfStale().catch(() => false);
      }
      res.setHeader('Cache-Control', 'no-store');
      res.json(await electionEngine.verifyBallotReceiptAsync(code, electionId));
    } catch (err) {
      handleError(res, err);
    }
  });

  app.get('/api/public/turnout', async (req, res) => {
    try {
      const electionId =
        typeof req.query.electionId === 'string' && req.query.electionId.trim()
          ? req.query.electionId.trim()
          : undefined;
      res.setHeader('Cache-Control', 'no-store');
      res.json(await electionEngine.getPublicTurnoutAsync(electionId));
    } catch (err) {
      handleError(res, err);
    }
  });

  app.get('/api/auth/admin/status', async (_req, res) => {
    if (
      (Boolean(process.env.VERCEL) || process.env.NODE_ENV === 'production') &&
      isSupabaseConfigured()
    ) {
      await electionEngine.refreshRemoteSnapshotIfStale().catch(() => false);
    }
    const status = electionEngine.getIntegrationStatus();
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      requiresInitialClaim: !status.adminPasscodeConfigured && !status.adminClaimed,
      supabaseConfigured: status.supabaseConfigured,
      adminPasscodeConfigured: status.adminPasscodeConfigured,
      superAdminEmailConfigured: electionEngine.isSuperAdminEmailConfigured(),
      emailConfigured: isResendConfigured(),
    });
  });

  // ==========================================================================
  // AUTHENTICATION & STUDENT ACCOUNT REGISTRATION ROUTES
  // ==========================================================================
  app.post(
    '/api/auth/register/verify-student',
    rateLimit(25, 5 * 60 * 1000),
    rateLimitByAccount(12, 5 * 60 * 1000),
    async (req, res) => {
      try {
        const parsed = studentVerifyIdentitySchema.safeParse(req.body);
        res.setHeader('Cache-Control', 'no-store');
        if (!parsed.success) {
          const issueMsg = parsed.error.issues[0]?.message;
          res.status(400).json({
            error:
              issueMsg && /one name/i.test(issueMsg)
                ? issueMsg
                : 'Your matriculation number and name could not be verified against the official student register.',
          });
          return;
        }
        const result = await electionEngine.verifyStudentForRegistrationAsync({
          matricNumber: parsed.data.matricNumber,
          verificationName: parsed.data.verificationName,
        });
        const registrationToken = signRegistrationToken({
          studentId: result.student.id,
          matricNumber: result.student.matricNumber,
          departmentId: result.student.departmentId,
        });
        res.json({
          verified: true,
          alreadyRegistered: false,
          registrationToken,
          student: {
            matricNumber: result.student.matricNumber,
            fullName: result.student.fullName,
            departmentId: result.student.departmentId,
            departmentCode: result.student.departmentCode,
            departmentName: result.student.departmentName,
            academicLevel: result.student.academicLevel,
          },
        });
      } catch (err) {
        handleError(res, err);
      }
    }
  );

  // Legacy lookup route hardened so unauthorized callers cannot enumerate student names or records
  app.get('/api/auth/register/lookup', rateLimit(20, 10 * 60 * 1000), (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.status(410).json({
      error:
        'Please enter your matriculation number and click "Verify Matriculation Number".',
    });
  });

  const handleStudentRegister =
    (kind: 'student' | 'candidate') => async (req: Request, res: Response) => {
      try {
        res.setHeader('Cache-Control', 'no-store');
        const parsed = studentRegisterSchema.safeParse(req.body);
        if (!parsed.success) {
          res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid registration details.' });
          return;
        }
        if (!parsed.data.registrationToken) {
          res.status(400).json({
            error: 'Please verify your matriculation number before creating your account.',
          });
          return;
        }
        const verified = verifyRegistrationToken(parsed.data.registrationToken);
        if (!verified) {
          res.status(400).json({
            error: 'Your matriculation verification has expired. Please verify your matriculation number again.',
          });
          return;
        }
        if (normalizeMatricNumber(verified.matricNumber) !== normalizeMatricNumber(parsed.data.matricNumber)) {
          res.status(403).json({
            error: 'Verification token does not match the submitted matriculation number.',
          });
          return;
        }
        if (parsed.data.departmentId && parsed.data.departmentId !== verified.departmentId) {
          res.status(400).json({
            error: 'Selected department does not match your official student register record.',
          });
          return;
        }
        const result = await electionEngine.registerStudentAccount(kind, {
          ...parsed.data,
          matricNumber: verified.matricNumber,
          departmentId: verified.departmentId,
          verifiedStudentId: verified.studentId,
        });
        const token = signSessionToken(result.user);
        emitSessionCookie(req, res, token);
        res.status(201).json({ token, ...result });
      } catch (err) {
        handleError(res, err);
      }
    };

  app.post(
    '/api/auth/student/register',
    rateLimit(20, 5 * 60 * 1000),
    rateLimitByAccount(12, 5 * 60 * 1000),
    handleStudentRegister('student')
  );
  app.post(
    '/api/auth/candidate/register',
    rateLimit(20, 5 * 60 * 1000),
    rateLimitByAccount(12, 5 * 60 * 1000),
    handleStudentRegister('candidate')
  );
  app.post(
    '/api/auth/student/signup',
    rateLimit(20, 5 * 60 * 1000),
    rateLimitByAccount(12, 5 * 60 * 1000),
    handleStudentRegister('student')
  );
  app.post(
    '/api/auth/candidate/signup',
    rateLimit(20, 5 * 60 * 1000),
    rateLimitByAccount(12, 5 * 60 * 1000),
    handleStudentRegister('candidate')
  );

  const handleStudentLogin = (kind: 'student' | 'candidate') => async (req: Request, res: Response) => {
    try {
      const parsed = studentPasswordLoginSchema.safeParse(req.body);
      res.setHeader('Cache-Control', 'no-store');
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid matriculation number or password.' });
        return;
      }
      if (
        (Boolean(process.env.VERCEL) || process.env.NODE_ENV === 'production') &&
        isSupabaseConfigured()
      ) {
        await electionEngine.refreshRemoteSnapshotIfStale().catch(() => false);
      }
      const user = await electionEngine.loginStudentWithPasswordAsync(kind, parsed.data);
      const token = signSessionToken(user);
      emitSessionCookie(req, res, token);
      res.json({ token, user });
    } catch (err) {
      handleError(res, err);
    }
  };

  app.post(
    '/api/auth/student/login',
    rateLimit(25, 5 * 60 * 1000),
    rateLimitByAccount(15, 5 * 60 * 1000),
    handleStudentLogin('student')
  );
  app.post(
    '/api/auth/candidate/login',
    rateLimit(25, 5 * 60 * 1000),
    rateLimitByAccount(15, 5 * 60 * 1000),
    handleStudentLogin('candidate')
  );

  app.post(
    '/api/auth/student/otp/request',
    rateLimit(15, 5 * 60 * 1000),
    async (req: Request, res: Response) => {
      try {
        const parsed = studentOtpRequestSchema.safeParse(req.body);
        if (!parsed.success) {
          res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid OTP request.' });
          return;
        }
        res.setHeader('Cache-Control', 'no-store');
        const out = await electionEngine.requestStudentOtp(parsed.data);
        res.json(out);
      } catch (err) {
        handleError(res, err);
      }
    }
  );

  app.post(
    '/api/auth/student/otp/verify',
    rateLimit(25, 5 * 60 * 1000),
    (req: Request, res: Response) => {
      try {
        const parsed = studentOtpVerifySchema.safeParse(req.body);
        if (!parsed.success) {
          res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid verification code.' });
          return;
        }
        const kind = req.body?.kind === 'candidate' ? 'candidate' : 'student';
        const result = electionEngine.verifyStudentOtp(kind, parsed.data);
        res.setHeader('Cache-Control', 'no-store');
        if (result.user) {
          const token = signSessionToken(result.user);
          emitSessionCookie(req, res, token);
          res.json({ ...result, token });
          return;
        }
        res.json(result);
      } catch (err) {
        handleError(res, err);
      }
    }
  );

  app.post(
    '/api/auth/student/recover-by-word',
    rateLimit(12, 5 * 60 * 1000),
    rateLimitByAccount(8, 5 * 60 * 1000),
    async (req: Request, res: Response) => {
      try {
        res.setHeader('Cache-Control', 'no-store');
        const parsed = studentRecoverByWordSchema.safeParse(req.body);
        if (!parsed.success) {
          res.status(400).json({
            error: parsed.error.issues[0]?.message ?? 'Invalid recovery details.',
          });
          return;
        }
        if (
          (Boolean(process.env.VERCEL) || process.env.NODE_ENV === 'production') &&
          isSupabaseConfigured()
        ) {
          await electionEngine.refreshRemoteSnapshotIfStale().catch(() => false);
        }
        const out = await electionEngine.recoverStudentPasswordByWord(parsed.data);
        res.json(out);
      } catch (err) {
        handleError(res, err);
      }
    }
  );

  app.post(
    '/api/student/recovery-word',
    requireAuth(['student', 'candidate']),
    rateLimit(15, 5 * 60 * 1000),
    async (req: AuthedRequest, res: Response) => {
      try {
        res.setHeader('Cache-Control', 'no-store');
        const parsed = studentSetRecoveryWordSchema.safeParse(req.body);
        if (!parsed.success) {
          res.status(400).json({
            error: parsed.error.issues[0]?.message ?? 'Invalid recovery word details.',
          });
          return;
        }
        if (
          (Boolean(process.env.VERCEL) || process.env.NODE_ENV === 'production') &&
          isSupabaseConfigured()
        ) {
          await electionEngine.refreshRemoteSnapshotIfStale().catch(() => false);
        }
        const out = electionEngine.setStudentRecoveryWord(req.sessionUser!.id, parsed.data);
        res.json(out);
      } catch (err) {
        handleError(res, err);
      }
    }
  );

  app.post('/api/auth/admin/claim', rateLimit(10, 5 * 60 * 1000), async (req, res) => {
    try {
      const parsed = adminClaimSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid passcode.' });
        return;
      }
      if (
        (Boolean(process.env.VERCEL) || process.env.NODE_ENV === 'production') &&
        isSupabaseConfigured()
      ) {
        await electionEngine.refreshRemoteSnapshotIfStale().catch(() => false);
      }
      res.json(electionEngine.claimAdminPasscode(parsed.data.passcode));
    } catch (err) {
      handleError(res, err);
    }
  });

  app.post('/api/auth/admin/login', rateLimit(20, 5 * 60 * 1000), async (req, res) => {
    try {
      const parsed = adminLoginSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid credentials.' });
        return;
      }
      if (
        (Boolean(process.env.VERCEL) || process.env.NODE_ENV === 'production') &&
        isSupabaseConfigured()
      ) {
        await electionEngine.refreshRemoteSnapshotIfStale().catch(() => false);
      }
      const user = electionEngine.authenticateAdmin(parsed.data.email, parsed.data.passcode);
      const token = signSessionToken(user);
      emitSessionCookie(req, res, token);
      res.setHeader('Cache-Control', 'no-store');
      res.json({ token, user });
    } catch (err) {
      handleError(res, err);
    }
  });

  app.post('/api/auth/logout', (req, res) => {
    const token = extractRequestToken(req);
    if (token) {
      revokeSessionToken(token);
    }
    clearSessionCookie(req, res);
    res.json({ ok: true });
  });

  app.get('/api/auth/me', requireAuth(), (req: AuthedRequest, res) => {
    res.json({ user: req.sessionUser });
  });

  app.get('/api/public/announcements', rateLimit(120, 60 * 1000), (req, res) => {
    const category = typeof req.query.category === 'string' ? req.query.category : undefined;
    res.setHeader('Cache-Control', 'no-store');
    res.json({ announcements: electionEngine.listAnnouncementsForPublic(category) });
  });

  app.get('/api/notifications', requireAuth(), (req: AuthedRequest, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json(electionEngine.getUserNotifications(req.sessionUser!));
  });

  app.post('/api/notifications/:id/read', requireAuth(), (req: AuthedRequest, res) => {
    if (!assertSameOriginIfCookieAuth(req, res)) return;
    try {
      const id = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
      res.json(electionEngine.markNotificationRead(req.sessionUser!, id));
    } catch (err) {
      handleError(res, err);
    }
  });

  app.post('/api/notifications/read-all', requireAuth(), (req: AuthedRequest, res) => {
    if (!assertSameOriginIfCookieAuth(req, res)) return;
    try {
      res.json(electionEngine.markAllNotificationsRead(req.sessionUser!));
    } catch (err) {
      handleError(res, err);
    }
  });

  app.get('/api/push/vapid-public-key', (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      configured: isWebPushConfigured(),
      publicKey: getPublicVapidKey(),
    });
  });

  app.get('/api/push/status', requireAuth(), (req: AuthedRequest, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json(electionEngine.getPushStatus(req.sessionUser!));
  });

  app.post('/api/push/subscribe', requireAuth(), rateLimit(30, 10 * 60 * 1000), (req: AuthedRequest, res) => {
    if (!assertSameOriginIfCookieAuth(req, res)) return;
    try {
      const parsed = pushSubscribeSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid push subscription.' });
        return;
      }
      res.status(201).json(electionEngine.savePushSubscription(req.sessionUser!, parsed.data));
    } catch (err) {
      handleError(res, err);
    }
  });

  app.post('/api/push/unsubscribe', requireAuth(), rateLimit(30, 10 * 60 * 1000), (req: AuthedRequest, res) => {
    if (!assertSameOriginIfCookieAuth(req, res)) return;
    try {
      const parsed = pushUnsubscribeSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid endpoint.' });
        return;
      }
      res.json(electionEngine.removePushSubscription(req.sessionUser!, parsed.data.endpoint));
    } catch (err) {
      handleError(res, err);
    }
  });

  // ==========================================================================
  // STUDENT / VOTER PORTAL ROUTES (OWN-RECORD AUTHORIZATION ONLY)
  // ==========================================================================
  app.get('/api/student/state', requireAuth(['student']), (req: AuthedRequest, res) => {
    try {
      const electionId = typeof req.query.electionId === 'string' ? req.query.electionId : undefined;
      res.setHeader('Cache-Control', 'no-store');
      res.json(electionEngine.getStudentPortalState(req.sessionUser!.id, electionId));
    } catch (err) {
      handleError(res, err);
    }
  });

  app.get('/api/student/access-check', requireAuth(['student']), (req: AuthedRequest, res) => {
    try {
      const electionId = typeof req.query.electionId === 'string' ? req.query.electionId : 'elec_2026';
      res.json(electionEngine.evaluateElectionAccess(req.sessionUser!.id, electionId));
    } catch (err) {
      handleError(res, err);
    }
  });

  app.post(
    '/api/student/correction-requests',
    requireAuth(['student']),
    rateLimit(12, 5 * 60 * 1000),
    (req: AuthedRequest, res) => {
      try {
        const parsed = studentCorrectionRequestSchema.safeParse(req.body);
        if (!parsed.success) {
          res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid correction request.' });
          return;
        }
        const request = electionEngine.submitStudentCorrectionRequest(
          req.sessionUser!.id,
          parsed.data
        );
        res.status(201).json({ request });
      } catch (err) {
        handleError(res, err);
      }
    }
  );

  app.post(
    '/api/student/ballot/authorize',
    requireAuth(['student']),
    rateLimit(20, 5 * 60 * 1000),
    async (req: AuthedRequest, res) => {
      try {
        const parsed = anonymousBallotAuthorizeSchema.safeParse(req.body);
        if (!parsed.success) {
          res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid election selection.' });
          return;
        }
        res.setHeader('Cache-Control', 'no-store');
        const auth = await electionEngine.issueAnonymousBallotAuthorizationAsync(
          req.sessionUser!.id,
          parsed.data.electionId
        );
        res.status(201).json(auth);
      } catch (err) {
        handleError(res, err);
      }
    }
  );

  app.post(
    '/api/student/ballot/submit',
    requireAuth(['student']),
    rateLimit(15, 5 * 60 * 1000),
    async (req: AuthedRequest, res) => {
      try {
        const parsed = anonymousBallotSubmitSchema.safeParse(req.body);
        if (!parsed.success) {
          res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid ballot submission.' });
          return;
        }
        res.setHeader('Cache-Control', 'no-store');
        const result = await electionEngine.submitAnonymousBallot({
          authenticatedStudentId: req.sessionUser!.id,
          electionId: parsed.data.electionId,
          authorizationToken: parsed.data.authorizationToken,
          idempotencyKey: parsed.data.idempotencyKey,
          selections: parsed.data.selections.map((s) => ({
            positionId: s.positionId,
            choiceType: s.choiceType,
            candidateId: s.candidateId ?? null,
          })),
        });
        res.status(result.wasDuplicateRetry ? 200 : 201).json(result);
      } catch (err) {
        handleError(res, err);
      }
    }
  );

  app.post(
    '/api/student/voting/submit',
    requireAuth(['student']),
    rateLimit(15, 5 * 60 * 1000),
    async (req: AuthedRequest, res) => {
      try {
        if (typeof req.body?.authorizationToken === 'string') {
          const parsed = anonymousBallotSubmitSchema.safeParse(req.body);
          if (!parsed.success) {
            res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid ballot submission.' });
            return;
          }
          res.setHeader('Cache-Control', 'no-store');
          const result = await electionEngine.submitAnonymousBallot({
            authenticatedStudentId: req.sessionUser!.id,
            electionId: parsed.data.electionId,
            authorizationToken: parsed.data.authorizationToken,
            idempotencyKey: parsed.data.idempotencyKey,
            selections: parsed.data.selections.map((s) => ({
              positionId: s.positionId,
              choiceType: s.choiceType,
              candidateId: s.candidateId ?? null,
            })),
          });
          res.status(result.wasDuplicateRetry ? 200 : 201).json(result);
          return;
        }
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
    '/api/candidate/photo-upload-url',
    requireAuth(['candidate']),
    rateLimit(20, 5 * 60 * 1000),
    async (req: AuthedRequest, res) => {
      try {
        const parsed = candidatePhotoSignedUrlSchema.safeParse(req.body);
        if (!parsed.success) {
          res
            .status(400)
            .json({ error: parsed.error.issues[0]?.message ?? 'Invalid photograph metadata.' });
          return;
        }
        const target = await createCandidatePhotoSignedUpload({
          studentId: req.sessionUser!.id,
          mimeType: parsed.data.mimeType,
          sizeBytes: parsed.data.sizeBytes,
        });
        if (!target) {
          res.json({ mode: 'direct_data_uri' as const });
          return;
        }
        res.json(target);
      } catch (err) {
        if (err instanceof Error && !(err instanceof DomainError)) {
          res.status(400).json({ error: err.message });
          return;
        }
        handleError(res, err);
      }
    }
  );

  app.post(
    '/api/candidate/photo-upload/confirm',
    requireAuth(['candidate']),
    rateLimit(20, 5 * 60 * 1000),
    async (req: AuthedRequest, res) => {
      try {
        const parsed = candidatePhotoConfirmSchema.safeParse(req.body);
        if (!parsed.success) {
          res
            .status(400)
            .json({ error: parsed.error.issues[0]?.message ?? 'Invalid storage reference.' });
          return;
        }
        const verified = await confirmCandidatePhotoSignedUpload({
          studentId: req.sessionUser!.id,
          storagePath: parsed.data.storagePath,
        });
        res.status(201).json(verified);
      } catch (err) {
        if (err instanceof Error && !(err instanceof DomainError)) {
          res.status(400).json({ error: err.message });
          return;
        }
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

  app.get('/api/admin/students', requireAuth(['admin']), async (req: AuthedRequest, res) => {
    try {
      const level = req.query.level ? Number(req.query.level) : undefined;
      const remoteAccounts = await electionEngine.getRemoteStudentAccountsMap();
      const students = electionEngine.getAdminStudents(
        req.sessionUser!,
        {
          electionId: typeof req.query.electionId === 'string' ? req.query.electionId : undefined,
          departmentId: typeof req.query.departmentId === 'string' ? req.query.departmentId : undefined,
          level: level && !Number.isNaN(level) ? level : undefined,
          q: typeof req.query.q === 'string' ? req.query.q : undefined,
        },
        remoteAccounts
      );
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

  // ==========================================================================
  // OFFICIAL STUDENT REGISTER IMPORT (.xlsx / .csv -> public.dv_students)
  // ==========================================================================
  app.get(
    '/api/admin/student-register/departments',
    requireAuth(['admin']),
    (req: AuthedRequest, res) => {
      try {
        const departments = electionEngine.getRegisterDepartments(req.sessionUser!);
        res.setHeader('Cache-Control', 'no-store');
        res.json({
          departments,
          supabaseConfigured: isSupabaseConfigured(),
          normalizedDbReady: Boolean(electionEngine.getNormalizedVotingBackend()),
        });
      } catch (err) {
        handleError(res, err);
      }
    }
  );

  app.post(
    '/api/admin/student-register/import/preview',
    requireAuth(['admin']),
    rateLimit(20, 10 * 60 * 1000),
    async (req: AuthedRequest, res) => {
      try {
        if (!assertSameOriginIfCookieAuth(req, res)) return;
        const departments = electionEngine.getRegisterDepartments(req.sessionUser!);
        const fileName = typeof req.body?.fileName === 'string' ? req.body.fileName.trim() : 'register.csv';
        const fileBase64 = typeof req.body?.fileBase64 === 'string' ? req.body.fileBase64 : undefined;
        const csvText = typeof req.body?.csvText === 'string' ? req.body.csvText : undefined;

        const { fileType, matrix } = await parseRegisterFileToMatrix({
          fileName,
          fileBase64,
          csvText,
        });

        // Merge in-memory register + live Supabase dv_students matric numbers for duplicate detection
        const existingMatrics = electionEngine.getExistingStudentMatricsNormalized();
        let supabaseChecked = false;
        const store = electionEngine.getNormalizedVotingBackend();
        if (store) {
          const remoteMatrics = await store.listExistingStudentMatrics();
          for (const m of remoteMatrics) existingMatrics.add(m);
          supabaseChecked = true;
        }

        const preview = buildStudentRegisterImportPreview({
          fileName,
          fileType,
          matrix,
          departments,
          existingMatrics,
          scopedDepartmentId: req.sessionUser!.departmentId,
          supabaseChecked,
        });

        res.setHeader('Cache-Control', 'no-store');
        res.json(preview);
      } catch (err) {
        if (err instanceof DomainError) {
          handleError(res, err);
          return;
        }
        res.status(400).json({
          error: err instanceof Error ? err.message : 'Unable to parse uploaded student register file.',
        });
      }
    }
  );

  app.post(
    '/api/admin/student-register/import/commit',
    requireAuth(['admin']),
    rateLimit(10, 10 * 60 * 1000),
    async (req: AuthedRequest, res) => {
      try {
        if (!assertSameOriginIfCookieAuth(req, res)) return;
        const departments = electionEngine.getRegisterDepartments(req.sessionUser!);
        if (req.body?.confirmImport !== true) {
          res.status(400).json({
            error: 'Please confirm that you have reviewed the preview before importing records.',
          });
          return;
        }

        const fileName = typeof req.body?.fileName === 'string' ? req.body.fileName.trim() : 'register.csv';
        const fileBase64 = typeof req.body?.fileBase64 === 'string' ? req.body.fileBase64 : undefined;
        const csvText = typeof req.body?.csvText === 'string' ? req.body.csvText : undefined;
        const sampleLimitRaw = Number(req.body?.sampleLimit);
        const sampleLimit =
          Number.isFinite(sampleLimitRaw) && sampleLimitRaw > 0
            ? Math.min(50, Math.floor(sampleLimitRaw))
            : null;

        // Always re-parse and re-validate on the server — never trust client preview payloads
        const { fileType, matrix } = await parseRegisterFileToMatrix({
          fileName,
          fileBase64,
          csvText,
        });

        const existingMatrics = electionEngine.getExistingStudentMatricsNormalized();
        let supabaseChecked = false;
        const store = electionEngine.getNormalizedVotingBackend();
        if (store) {
          const remoteMatrics = await store.listExistingStudentMatrics();
          for (const m of remoteMatrics) existingMatrics.add(m);
          supabaseChecked = true;
        }

        const preview = buildStudentRegisterImportPreview({
          fileName,
          fileType,
          matrix,
          departments,
          existingMatrics,
          scopedDepartmentId: req.sessionUser!.departmentId,
          supabaseChecked,
        });

        if (preview.missingRequiredColumns.length > 0) {
          res.status(400).json({
            error: `Missing required columns: ${preview.missingRequiredColumns.join(', ')}`,
          });
          return;
        }

        const outcome = await electionEngine.commitOfficialRegisterImport(req.sessionUser!, {
          fileName,
          rows: preview.rows,
          sampleLimit,
        });

        res.setHeader('Cache-Control', 'no-store');
        res.status(201).json({
          fileName,
          ...outcome,
          sampleLimitApplied: sampleLimit,
          importedBy: req.sessionUser!.fullName,
          invalidReportCsv: buildInvalidRowsCsv(preview.rows),
        });
      } catch (err) {
        if (err instanceof DomainError) {
          handleError(res, err);
          return;
        }
        res.status(400).json({
          error: err instanceof Error ? err.message : 'Official student register import failed.',
        });
      }
    }
  );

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

  app.delete('/api/admin/applications/:id', requireAuth(['admin']), async (req: AuthedRequest, res) => {
    try {
      const parsed = candidateDeleteSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({
          error: parsed.error.issues[0]?.message ?? 'A valid written reason is required to delete this application.',
        });
        return;
      }
      const id = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
      const result = await electionEngine.deleteCandidateApplication(
        req.sessionUser!,
        id,
        parsed.data
      );
      res.json(result);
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

  app.post(
    '/api/admin/elections/:id/open-registration',
    requireAuth(['admin']),
    rateLimit(15, 5 * 60 * 1000),
    (req: AuthedRequest, res) => {
      try {
        const id = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
        res.setHeader('Cache-Control', 'no-store');
        const election = electionEngine.openRegistrationWindow(req.sessionUser!, id);
        res.json({
          election,
          registrationStatus: 'open',
          serverTimeIso: new Date().toISOString(),
          message: 'Student registration is now open. Eligible students can create accounts.',
        });
      } catch (err) {
        handleError(res, err);
      }
    }
  );

  app.post(
    '/api/admin/elections/:id/close-registration',
    requireAuth(['admin']),
    rateLimit(15, 5 * 60 * 1000),
    (req: AuthedRequest, res) => {
      try {
        const id = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
        res.setHeader('Cache-Control', 'no-store');
        const election = electionEngine.closeRegistrationWindow(req.sessionUser!, id);
        res.json({
          election,
          registrationStatus: 'closed',
          serverTimeIso: new Date().toISOString(),
          message:
            'Student registration is now closed. Existing student accounts remain usable.',
        });
      } catch (err) {
        handleError(res, err);
      }
    }
  );

  app.post(
    '/api/admin/elections/:id/open-voting',
    requireAuth(['admin']),
    rateLimit(15, 5 * 60 * 1000),
    (req: AuthedRequest, res) => {
      try {
        const id = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
        res.setHeader('Cache-Control', 'no-store');
        const election = electionEngine.openVotingWindow(req.sessionUser!, id);
        res.json({
          election,
          serverTimeIso: new Date().toISOString(),
          message: 'Voting has commenced. Eligible students can now cast their votes.',
        });
      } catch (err) {
        handleError(res, err);
      }
    }
  );

  app.post(
    '/api/admin/elections/:id/close-voting',
    requireAuth(['admin']),
    rateLimit(15, 5 * 60 * 1000),
    (req: AuthedRequest, res) => {
      try {
        const id = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
        res.setHeader('Cache-Control', 'no-store');
        const election = electionEngine.closeVotingWindow(req.sessionUser!, id);
        res.json({
          election,
          serverTimeIso: new Date().toISOString(),
          message: 'Voting has closed. All subsequent ballot submissions will be rejected.',
        });
      } catch (err) {
        handleError(res, err);
      }
    }
  );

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

  app.post('/api/admin/elections', requireAuth(['admin']), (req: AuthedRequest, res) => {
    try {
      const parsed = electionCreateSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid election input.' });
        return;
      }
      const created = electionEngine.createNewElection(req.sessionUser!, parsed.data);
      res.status(201).json(created);
    } catch (err) {
      handleError(res, err);
    }
  });

  app.post('/api/admin/elections/:id/reset-votes', requireAuth(['admin']), async (req: AuthedRequest, res) => {
    try {
      const parsed = electionResetVotesSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'A written reason (min 6 characters) is required.' });
        return;
      }
      const id = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
      const result = await electionEngine.resetElectionVotingRecords(req.sessionUser!, id, parsed.data);
      res.json(result);
    } catch (err) {
      handleError(res, err);
    }
  });

  app.delete('/api/admin/elections/:id', requireAuth(['admin']), async (req: AuthedRequest, res) => {
    try {
      const parsed = electionDeleteSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'A written reason (min 6 characters) is required.' });
        return;
      }
      const id = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
      const result = await electionEngine.deletePreviousElection(req.sessionUser!, id, parsed.data);
      res.json(result);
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

  app.get('/api/admin/announcements', requireAuth(['admin']), (req: AuthedRequest, res) => {
    try {
      res.setHeader('Cache-Control', 'no-store');
      res.json({ announcements: electionEngine.listAnnouncementsForAdmin(req.sessionUser!) });
    } catch (err) {
      handleError(res, err);
    }
  });

  app.post('/api/admin/announcements', requireAuth(['admin']), (req: AuthedRequest, res) => {
    if (!assertSameOriginIfCookieAuth(req, res)) return;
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

  app.patch('/api/admin/announcements/:id', requireAuth(['admin']), (req: AuthedRequest, res) => {
    if (!assertSameOriginIfCookieAuth(req, res)) return;
    try {
      const parsed = announcementUpdateSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid announcement update.' });
        return;
      }
      const id = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
      res.json({ announcement: electionEngine.updateAnnouncement(req.sessionUser!, id, parsed.data) });
    } catch (err) {
      handleError(res, err);
    }
  });

  app.post('/api/admin/announcements/:id/withdraw', requireAuth(['admin']), (req: AuthedRequest, res) => {
    if (!assertSameOriginIfCookieAuth(req, res)) return;
    try {
      const parsed = announcementWithdrawSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Provide a withdrawal reason.' });
        return;
      }
      const id = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
      res.json({
        announcement: electionEngine.withdrawAnnouncement(req.sessionUser!, id, parsed.data.reason),
      });
    } catch (err) {
      handleError(res, err);
    }
  });

  app.get('/api/admin/notifications/deliveries', requireAuth(['admin']), (req: AuthedRequest, res) => {
    try {
      res.setHeader('Cache-Control', 'no-store');
      res.json({ deliveries: electionEngine.getNotificationDeliveries(req.sessionUser!) });
    } catch (err) {
      handleError(res, err);
    }
  });

  // Results reconciliation, verification, publication & CSV/PDF reports

  // STRICT ADMIN-ONLY SECURITY: students & public can NEVER access live voting results
  app.get(
    '/api/student/results/:electionId/live',
    requireAuth(['student', 'candidate', 'admin']),
    (_req: AuthedRequest, res) => {
      res.setHeader('Cache-Control', 'no-store');
      res.status(403).json({
        error: 'Live voting results and statistics are restricted strictly to authorized administrators.',
      });
    }
  );

  app.get(
    '/api/admin/results/:electionId/live',
    requireAuth(['admin']),
    rateLimit(90, 60 * 1000),
    async (req: AuthedRequest, res) => {
      try {
        const electionId = Array.isArray(req.params.electionId)
          ? req.params.electionId[0]
          : req.params.electionId;
        res.setHeader('Cache-Control', 'no-store');
        const live = await electionEngine.getAdminLiveResultsAsync(
          req.sessionUser!,
          electionId
        );
        res.json({ report: live, live });
      } catch (err) {
        handleError(res, err);
      }
    }
  );

  app.get(
    '/api/admin/results/:electionId/report',
    requireAuth(['admin']),
    rateLimit(60, 60 * 1000),
    async (req: AuthedRequest, res) => {
      try {
        const electionId = Array.isArray(req.params.electionId)
          ? req.params.electionId[0]
          : req.params.electionId;
        res.setHeader('Cache-Control', 'no-store');
        const report = await electionEngine.getElectionReportAsync(req.sessionUser!, electionId);
        res.json({ report });
      } catch (err) {
        handleError(res, err);
      }
    }
  );

  app.post(
    '/api/admin/results/:electionId/review',
    requireAuth(['admin']),
    rateLimit(30, 60 * 1000),
    (req: AuthedRequest, res) => {
      if (!assertSameOriginIfCookieAuth(req, res)) return;
      try {
        const parsed = resultReviewSchema.safeParse(req.body);
        if (!parsed.success) {
          res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid review input.' });
          return;
        }
        const electionId = Array.isArray(req.params.electionId)
          ? req.params.electionId[0]
          : req.params.electionId;
        res.json({
          review: electionEngine.saveResultReview(req.sessionUser!, electionId, parsed.data),
        });
      } catch (err) {
        handleError(res, err);
      }
    }
  );

  app.post(
    '/api/admin/results/:electionId/pdf-audit',
    requireAuth(['admin']),
    rateLimit(30, 60 * 1000),
    (req: AuthedRequest, res) => {
      if (!assertSameOriginIfCookieAuth(req, res)) return;
      try {
        const electionId = Array.isArray(req.params.electionId)
          ? req.params.electionId[0]
          : req.params.electionId;
        res.json(electionEngine.recordPdfReportAudit(req.sessionUser!, electionId));
      } catch (err) {
        handleError(res, err);
      }
    }
  );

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

  app.get('/api/admin/results/:electionId/export-csv', requireAuth(['admin']), async (req: AuthedRequest, res) => {
    try {
      const electionId = Array.isArray(req.params.electionId) ? req.params.electionId[0] : req.params.electionId;
      const csv = await electionEngine.exportResultsCsvAsync(req.sessionUser!, electionId);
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

  app.post(
    '/api/admin/password/change',
    rateLimit(10, 10 * 60 * 1000),
    requireAuth(['admin']),
    (req: AuthedRequest, res) => {
      if (!assertSameOriginIfCookieAuth(req, res)) return;
      try {
        const parsed = adminChangePasswordSchema.safeParse(req.body);
        if (!parsed.success) {
          res.status(400).json({
            error: parsed.error.issues[0]?.message ?? 'Invalid password change request.',
          });
          return;
        }
        const prevToken = extractRequestToken(req);
        const { user, updatedAt } = electionEngine.changeOwnAdminPassword(req.sessionUser!, {
          currentPassword: parsed.data.currentPassword,
          newPassword: parsed.data.newPassword,
        });
        if (prevToken) {
          revokeSessionToken(prevToken);
        }
        const token = signSessionToken(user);
        emitSessionCookie(req, res, token);
        res.setHeader('Cache-Control', 'no-store');
        res.json({ ok: true, token, user, updatedAt });
      } catch (err) {
        handleError(res, err);
      }
    }
  );

  app.post(
    '/api/admin/roles/:officerId/reset-password',
    rateLimit(15, 10 * 60 * 1000),
    requireAuth(['admin']),
    (req: AuthedRequest, res) => {
      if (!assertSameOriginIfCookieAuth(req, res)) return;
      try {
        const parsed = adminResetPasswordSchema.safeParse(req.body);
        if (!parsed.success) {
          res.status(400).json({
            error: parsed.error.issues[0]?.message ?? 'Invalid password reset request.',
          });
          return;
        }
        const officerId = Array.isArray(req.params.officerId)
          ? req.params.officerId[0]
          : req.params.officerId;
        const result = electionEngine.superAdminResetOfficerPassword(
          req.sessionUser!,
          officerId,
          {
            adminPassword: parsed.data.adminPassword,
            newPassword: parsed.data.newPassword,
            reason: parsed.data.reason,
            requireChangeOnNextLogin: parsed.data.requireChangeOnNextLogin,
          }
        );
        let refreshedToken: string | undefined;
        if (result.selfUser) {
          const prevToken = extractRequestToken(req);
          if (prevToken) revokeSessionToken(prevToken);
          refreshedToken = signSessionToken(result.selfUser);
          emitSessionCookie(req, res, refreshedToken);
        }
        res.setHeader('Cache-Control', 'no-store');
        res.json({
          ok: true,
          officer: result.officer,
          updatedAt: result.updatedAt,
          ...(refreshedToken ? { token: refreshedToken, user: result.selfUser } : {}),
        });
      } catch (err) {
        handleError(res, err);
      }
    }
  );

  // ==========================================================================
  // ADMIN STUDENT VERIFICATION & APPROVAL ROUTES (/admin/student-verification)
  // Least-privilege RBAC: only registration_officer, election_chairperson, super_admin.
  // Technical, Candidate, and Results officers have ZERO student approval privileges.
  // ==========================================================================
  const handleAdminVerificationDashboard = async (req: AuthedRequest, res: Response) => {
    try {
      const electionId =
        typeof req.query.electionId === 'string' ? req.query.electionId : undefined;
      const remoteAccounts = await electionEngine.getRemoteStudentAccountsMap();
      const payload = electionEngine.getAdminStudentVerificationDashboard(
        req.sessionUser!,
        electionId,
        {
          q: typeof req.query.q === 'string' ? req.query.q : undefined,
          departmentId:
            typeof req.query.departmentId === 'string' ? req.query.departmentId : undefined,
          level: typeof req.query.level === 'string' ? req.query.level : undefined,
          accountStatus:
            typeof req.query.accountStatus === 'string'
              ? req.query.accountStatus
              : typeof req.query.status === 'string'
                ? req.query.status
                : undefined,
          matchStatus:
            typeof req.query.matchStatus === 'string' ? req.query.matchStatus : undefined,
        },
        remoteAccounts
      );
      res.setHeader('Cache-Control', 'no-store');
      res.json(payload);
    } catch (err) {
      handleError(res, err);
    }
  };

  app.get(
    '/api/admin/student-verification/dashboard',
    requireAuth(['admin']),
    handleAdminVerificationDashboard
  );
  app.get(
    '/api/admin/verification/dashboard',
    requireAuth(['admin']),
    handleAdminVerificationDashboard
  );

  app.post(
    '/api/admin/student-verification/:studentId/decision',
    requireAuth(['admin']),
    async (req: AuthedRequest, res) => {
      try {
        const parsed = adminStudentDecisionSchema.safeParse(req.body);
        if (!parsed.success) {
          res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid approval decision.' });
          return;
        }
        const studentId = Array.isArray(req.params.studentId)
          ? req.params.studentId[0]
          : req.params.studentId;
        const electionId =
          typeof req.body?.electionId === 'string' && req.body.electionId.trim()
            ? req.body.electionId.trim()
            : undefined;
        const out = await electionEngine.adminReviewStudentAccount(
          req.sessionUser!,
          studentId,
          parsed.data,
          electionId
        );
        res.json(out);
      } catch (err) {
        handleError(res, err);
      }
    }
  );

  app.delete(
    '/api/admin/student-verification/:studentId/account',
    requireAuth(['admin']),
    async (req: AuthedRequest, res) => {
      try {
        const studentId = Array.isArray(req.params.studentId)
          ? req.params.studentId[0]
          : req.params.studentId;
        const reason = typeof req.body?.reason === 'string' ? req.body.reason.trim() : '';
        if (reason.length < 6) {
          res.status(400).json({
            error: 'A documented audit reason (at least 6 characters) is required to delete a student account.',
          });
          return;
        }
        const electionId =
          typeof req.body?.electionId === 'string' && req.body.electionId.trim()
            ? req.body.electionId.trim()
            : undefined;
        const result = await electionEngine.adminDeleteStudentAccount(req.sessionUser!, studentId, {
          reason,
          electionId,
        });
        res.json(result);
      } catch (err) {
        handleError(res, err);
      }
    }
  );

  app.post(
    '/api/admin/student-verification/batch/preview',
    requireAuth(['admin']),
    (req: AuthedRequest, res) => {
      try {
        const studentIds = Array.isArray(req.body?.studentIds)
          ? req.body.studentIds.filter((v: unknown): v is string => typeof v === 'string')
          : undefined;
        const departmentId =
          typeof req.body?.departmentId === 'string' && req.body.departmentId.trim()
            ? req.body.departmentId.trim()
            : undefined;
        const preview = electionEngine.previewBatchStudentApproval(req.sessionUser!, {
          studentIds,
          departmentId,
        });
        res.json({ preview });
      } catch (err) {
        handleError(res, err);
      }
    }
  );

  app.post(
    '/api/admin/student-verification/batch/approve',
    requireAuth(['admin']),
    async (req: AuthedRequest, res) => {
      try {
        const parsed = adminBatchApproveSchema.safeParse(req.body);
        if (!parsed.success) {
          res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid batch approval request.' });
          return;
        }
        const electionId =
          typeof req.body?.electionId === 'string' && req.body.electionId.trim()
            ? req.body.electionId.trim()
            : undefined;
        const result = await electionEngine.executeBatchStudentApproval(
          req.sessionUser!,
          parsed.data,
          electionId
        );
        res.status(201).json(result);
      } catch (err) {
        handleError(res, err);
      }
    }
  );

  app.post(
    '/api/admin/student-verification/corrections/:requestId/resolve',
    requireAuth(['admin']),
    (req: AuthedRequest, res) => {
      try {
        const parsed = adminResolveCorrectionSchema.safeParse(req.body);
        if (!parsed.success) {
          res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid resolution payload.' });
          return;
        }
        const requestId = Array.isArray(req.params.requestId)
          ? req.params.requestId[0]
          : req.params.requestId;
        const request = electionEngine.adminResolveCorrectionRequest(
          req.sessionUser!,
          requestId,
          parsed.data
        );
        res.json({ request });
      } catch (err) {
        handleError(res, err);
      }
    }
  );

  app.post(
    '/api/admin/student-verification/:studentId/eligibility',
    requireAuth(['admin']),
    (req: AuthedRequest, res) => {
      try {
        const parsed = adminSetElectionEligibilitySchema.safeParse(req.body);
        if (!parsed.success) {
          res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid eligibility update.' });
          return;
        }
        const studentId = Array.isArray(req.params.studentId)
          ? req.params.studentId[0]
          : req.params.studentId;
        const access = electionEngine.adminSetElectionEligibility(
          req.sessionUser!,
          studentId,
          parsed.data
        );
        res.json({ access });
      } catch (err) {
        handleError(res, err);
      }
    }
  );

  // Return JSON 404 for any unmatched /api/* route instead of falling through to Vite/SPA HTML
  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'API endpoint not found.' });
  });

  return app;
}

async function startServer() {
  const app = createApp();
  const isProd = process.env.NODE_ENV === 'production';
  const distDir = path.resolve(__dirname, 'dist');

  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true, allowedHosts: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else if (fs.existsSync(distDir)) {
    app.use(express.static(distDir));
    app.get('*', (req, res) => {
      if (
        req.path.startsWith('/api/') ||
        req.path.startsWith('/assets/') ||
        req.path.startsWith('/src/assets/') ||
        /\.[a-z0-9]{2,8}$/i.test(req.path)
      ) {
        res.status(404).send('Not found');
        return;
      }
      res.sendFile(path.join(distDir, 'index.html'));
    });
  } else {
    console.error('[DEPT-VOTE] Production dist directory not found at', distDir);
    app.get('*', (_req, res) => {
      res
        .status(503)
        .send('DEPT-VOTE frontend build is missing. Run "npm run build" before starting production.');
    });
  }

  const port = Number(process.env.PORT || 3000);
  const source = await electionEngine.hydrateFromPersistence();
  const server = app.listen(port, '0.0.0.0', () => {
    console.log(`DEPT-VOTE server listening on http://0.0.0.0:${port} (state=${source})`);
  });
  server.keepAliveTimeout = 65000;
  server.headersTimeout = 66000;

  const gracefulFlush = async (signal: string) => {
    console.log(`[DEPT-VOTE] Received ${signal}, flushing election state…`);
    server.close(() => undefined);
    electionEngine.flushPersistenceSync();
    let timer: ReturnType<typeof setTimeout> | null = null;
    await Promise.race([
      electionEngine.flushRemotePersistenceNow().catch(() => false),
      new Promise<boolean>((resolve) => {
        timer = setTimeout(() => resolve(false), 2000);
      }),
    ]);
    if (timer) clearTimeout(timer);
    process.exit(0);
  };
  process.once('SIGINT', () => void gracefulFlush('SIGINT'));
  process.once('SIGTERM', () => void gracefulFlush('SIGTERM'));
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
