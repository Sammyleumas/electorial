import crypto from 'node:crypto';
import type { AuthSessionUser } from '../shared/types.ts';

let fallbackSessionSecret = crypto.randomBytes(32);

export function getFallbackSessionSecretHex(): string {
  return fallbackSessionSecret.toString('hex');
}

export function restoreFallbackSessionSecretHex(hex: string): void {
  if (typeof hex === 'string' && /^[0-9a-f]{64}$/i.test(hex)) {
    fallbackSessionSecret = Buffer.from(hex, 'hex');
  }
}

function getSessionSecret(): Buffer {
  const raw = process.env.SESSION_SECRET;
  let envSecret = raw ? raw.trim() : '';
  if (
    envSecret.length >= 2 &&
    ((envSecret.startsWith('"') && envSecret.endsWith('"')) ||
      (envSecret.startsWith("'") && envSecret.endsWith("'")))
  ) {
    envSecret = envSecret.slice(1, -1).trim();
  }
  return envSecret.length >= 16
    ? crypto.createHash('sha256').update(envSecret, 'utf8').digest()
    : fallbackSessionSecret;
}

/**
 * Hash a password or passcode with salted scrypt (128-bit random salt, 512-bit key).
 * Used for both student account passwords and administrative passcodes.
 */
export function hashPasswordWithSalt(plainPassword: string, existingSalt?: string): { hash: string; salt: string } {
  const salt = existingSalt ?? crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(plainPassword, salt, 64).toString('hex');
  return { hash: derived, salt };
}

/**
 * Constant-time verification of a password or passcode against a salted scrypt hash.
 */
export function verifyPasswordWithSalt(plainPassword: string, expectedHash: string, salt: string): boolean {
  const derived = crypto.scryptSync(plainPassword, salt, 64);
  const expected = Buffer.from(expectedHash, 'hex');
  if (derived.length !== expected.length) return false;
  return crypto.timingSafeEqual(derived, expected);
}

/**
 * Generate an unbiased 6-digit numeric OTP using Node's CSPRNG (rejection-free crypto.randomInt).
 */
export function generateNumericOtp(digits = 6): string {
  const min = 10 ** (digits - 1);
  const max = 10 ** digits;
  return String(crypto.randomInt(min, max));
}

/**
 * Generate a 256-bit opaque token for short-lived single-use anonymous ballot authorizations
 * or recovery tokens. Store ONLY its SHA-256 hash server-side.
 */
export function generateOpaqueSessionToken(): string {
  return crypto.randomBytes(32).toString('base64url');
}

export function hashOpaqueToken(token: string): string {
  return crypto.createHash('sha256').update(token, 'utf8').digest('hex');
}

/** Generate an anonymous voting confirmation receipt code (never reveals candidate choices). */
export function generateReceiptCode(): string {
  return `DV-${crypto.randomBytes(8).toString('hex').toUpperCase()}`;
}

export function hashDeviceToken(rawFingerprint: string): string {
  return crypto
    .createHmac('sha256', getSessionSecret())
    .update(rawFingerprint.trim())
    .digest('hex');
}

export function computeSha256Hex(payload: string): string {
  return crypto.createHash('sha256').update(payload, 'utf8').digest('hex');
}

/** Coarsen timestamp to a 15-minute bucket to prevent timing correlation attacks on anonymous ballots. */
export function coarsenTimestampToBucket(date: Date, minutes = 15): string {
  const ms = minutes * 60 * 1000;
  const floored = Math.floor(date.getTime() / ms) * ms;
  return new Date(floored).toISOString();
}

/** Mask an email address for data-minimized display in admin tables (e.g. am***@gmail.com). */
export function maskEmail(email: string | null | undefined): string {
  if (!email) return '—';
  const trimmed = email.trim();
  const atIdx = trimmed.indexOf('@');
  if (atIdx <= 0) return '***';
  const local = trimmed.slice(0, atIdx);
  const domain = trimmed.slice(atIdx + 1);
  const prefix = local.length <= 2 ? local[0] : local.slice(0, 2);
  return `${prefix}***@${domain}`;
}

/** Mask a phone number for data-minimized display (e.g. +234***5678). */
export function maskPhone(phone: string | null | undefined): string {
  if (!phone) return '—';
  const clean = phone.trim();
  if (clean.length <= 4) return '****';
  return `${clean.slice(0, Math.min(4, clean.length - 4))}***${clean.slice(-4)}`;
}

/** Remove accidental OTP codes or long secret tokens from audit log text. */
export function scrubSensitiveText(text: string): string {
  return text.replace(/\b\d{6}\b/g, '[REDACTED_OTP]');
}

// ============================================================================
// SIGNED STATELESS + REVOCABLE SESSION TOKENS (HMAC-SHA256 with jti)
// ============================================================================
interface SignedTokenPayload {
  jti: string;
  user: AuthSessionUser;
  iat: number;
  exp: number;
}

const revokedTokenIds = new Map<string, number>();

export function revokeSessionToken(token: string | undefined): void {
  if (!token) return;
  const parts = token.split('.');
  if (parts.length !== 2) return;
  try {
    const payload = JSON.parse(Buffer.from(parts[0], 'base64url').toString('utf8')) as SignedTokenPayload;
    if (payload.jti) {
      revokedTokenIds.set(payload.jti, payload.exp || Date.now() + 8 * 60 * 60 * 1000);
    }
  } catch {
    // Ignore malformed token on logout
  }
}

export function signSessionToken(user: AuthSessionUser, ttlSeconds = 60 * 60 * 8): string {
  const nowSec = Math.floor(Date.now() / 1000);
  const payload: SignedTokenPayload = {
    jti: crypto.randomBytes(12).toString('hex'),
    user,
    iat: nowSec,
    exp: nowSec + ttlSeconds,
  };
  const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', getSessionSecret()).update(encoded).digest('base64url');
  return `${encoded}.${sig}`;
}

export function verifySessionToken(token: string | undefined): AuthSessionUser | null {
  if (!token || typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [encoded, sig] = parts;
  if (!encoded || !sig) return null;

  const expectedSig = crypto
    .createHmac('sha256', getSessionSecret())
    .update(encoded)
    .digest('base64url');
  const a = Buffer.from(sig, 'utf8');
  const b = Buffer.from(expectedSig, 'utf8');
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;

  try {
    const payload = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as SignedTokenPayload;
    const nowSec = Math.floor(Date.now() / 1000);
    if (!payload.exp || payload.exp < nowSec) return null;
    if (payload.jti && revokedTokenIds.has(payload.jti)) return null;
    return payload.user ?? null;
  } catch {
    return null;
  }
}

export interface RegistrationVerificationPayload {
  studentId: string;
  matricNumber: string;
  departmentId: string;
}

interface SignedRegistrationTokenPayload extends RegistrationVerificationPayload {
  purpose: 'student_registration';
  iat: number;
  exp: number;
}

export function signRegistrationToken(
  data: RegistrationVerificationPayload,
  ttlSeconds = 15 * 60
): string {
  const nowSec = Math.floor(Date.now() / 1000);
  const payload: SignedRegistrationTokenPayload = {
    purpose: 'student_registration',
    studentId: data.studentId,
    matricNumber: data.matricNumber,
    departmentId: data.departmentId,
    iat: nowSec,
    exp: nowSec + ttlSeconds,
  };
  const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', getSessionSecret()).update(encoded).digest('base64url');
  return `${encoded}.${sig}`;
}

export function verifyRegistrationToken(
  token: string | undefined
): RegistrationVerificationPayload | null {
  if (!token || typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [encoded, sig] = parts;
  if (!encoded || !sig) return null;

  const expectedSig = crypto
    .createHmac('sha256', getSessionSecret())
    .update(encoded)
    .digest('base64url');
  const a = Buffer.from(sig, 'utf8');
  const b = Buffer.from(expectedSig, 'utf8');
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;

  try {
    const payload = JSON.parse(
      Buffer.from(encoded, 'base64url').toString('utf8')
    ) as Partial<SignedRegistrationTokenPayload>;
    const nowSec = Math.floor(Date.now() / 1000);
    if (payload.purpose !== 'student_registration') return null;
    if (!payload.exp || payload.exp < nowSec) return null;
    if (!payload.studentId || !payload.matricNumber || !payload.departmentId) return null;
    return {
      studentId: payload.studentId,
      matricNumber: payload.matricNumber,
      departmentId: payload.departmentId,
    };
  } catch {
    return null;
  }
}

