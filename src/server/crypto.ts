import crypto from 'node:crypto';
import type { AuthSessionUser } from '../shared/types.ts';

// Safe character alphabet (excludes ambiguous 0/O, 1/I/L)
const CODE_ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';

const fallbackSessionSecret = crypto.randomBytes(32);
const fallbackBiometricEncKey = crypto.randomBytes(32);

const MIN_PEPPER_LENGTH = 32;
const DISALLOWED_PEPPER_MARKERS = [
  'MY_VOTING_CODE_PEPPER',
  'CHANGE_ME',
  'CHANGEME',
  'REPLACE_ME',
  'DEFAULT_PEPPER',
  'PLACEHOLDER',
  'YOUR_SECRET',
  'TEST_PEPPER',
];

/**
 * Thrown when a voting credential cryptographic operation is attempted while
 * VOTING_CODE_PEPPER is missing, placeholder, or below minimum entropy length.
 * Never includes any environment variable value in its message.
 */
export class MissingPepperConfigError extends Error {
  readonly statusCode = 503;
  readonly code = 'VOTING_CODE_PEPPER_UNCONFIGURED';
  constructor() {
    super(
      'Voting credential operations are disabled because VOTING_CODE_PEPPER is not configured on the server. Set a strong random secret (minimum 32 characters, e.g. via "openssl rand -hex 32") in server environment variables before issuing, recovering, or validating voting credentials.'
    );
    this.name = 'MissingPepperConfigError';
  }
}

function getSessionSecret(): Buffer {
  const envSecret = process.env.SESSION_SECRET?.trim();
  return envSecret && envSecret.length >= 16
    ? crypto.createHash('sha256').update(envSecret, 'utf8').digest()
    : fallbackSessionSecret;
}

/**
 * Check whether a valid, high-entropy VOTING_CODE_PEPPER is configured server-side.
 * Returns only a boolean; never reveals the pepper value.
 */
export function isVotingCodePepperConfigured(): boolean {
  const envPepper = process.env.VOTING_CODE_PEPPER?.trim();
  if (!envPepper || envPepper.length < MIN_PEPPER_LENGTH) return false;
  const upper = envPepper.toUpperCase();
  if (DISALLOWED_PEPPER_MARKERS.some((marker) => upper.includes(marker))) return false;
  return true;
}

/**
 * Retrieve the server-side VOTING_CODE_PEPPER or fail closed with MissingPepperConfigError.
 * NEVER falls back to a hardcoded string, default value, ephemeral random, or Math.random().
 */
export function requireVotingCodePepper(): string {
  if (!isVotingCodePepperConfigured()) {
    throw new MissingPepperConfigError();
  }
  return process.env.VOTING_CODE_PEPPER!.trim();
}

function getBiometricEncryptionKey(): Buffer {
  const envKey = process.env.BIOMETRIC_REF_ENCRYPTION_KEY?.trim();
  return envKey && envKey.length >= 16
    ? crypto.createHash('sha256').update(envKey, 'utf8').digest()
    : fallbackBiometricEncKey;
}

/**
 * Generate a cryptographically random voting access credential using Node's CSPRNG
 * with rejection sampling (zero modulo bias).
 * 16 characters from a 32-char unambiguous alphabet = 80 bits of entropy (XXXX-XXXX-XXXX-XXXX).
 */
export function generateVotingAccessCode(length = 16): string {
  const alphabetLen = CODE_ALPHABET.length; // 32 (power of 2 -> exact mask 0x1f, zero bias)
  const maxValid = Math.floor(256 / alphabetLen) * alphabetLen;
  let raw = '';
  while (raw.length < length) {
    const buf = crypto.randomBytes(length * 2);
    for (let i = 0; i < buf.length && raw.length < length; i++) {
      if (buf[i] < maxValid) {
        raw += CODE_ALPHABET[buf[i] % alphabetLen];
      }
    }
  }
  const groups: string[] = [];
  for (let i = 0; i < raw.length; i += 4) {
    groups.push(raw.slice(i, i + 4));
  }
  return groups.join('-');
}

/** Public non-secret credential identifier (never reveals internal studentId or secret code). */
export function generatePublicCredentialId(year = 2026): string {
  const suffix = crypto.randomBytes(4).toString('hex').toUpperCase();
  return `CRD-${year}-${suffix}`;
}

export function normalizeVotingCode(code: string): string {
  return code.toUpperCase().replace(/[^A-Z0-9]/g, '');
}

/**
 * Hash an administrative passcode with salted scrypt (independent of VOTING_CODE_PEPPER
 * so candidate review and student register management work without voting credential config).
 */
export function hashPasswordWithSalt(plain: string, salt?: string): { hash: string; salt: string } {
  const usedSalt = salt ?? crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(plain, usedSalt, 32).toString('hex');
  return { hash: derived, salt: usedSalt };
}

/** Constant-time verification of a salted scrypt administrative passcode. */
export function verifyPasswordWithSalt(plain: string, expectedHash: string, salt: string): boolean {
  const { hash } = hashPasswordWithSalt(plain, salt);
  const a = Buffer.from(hash, 'hex');
  const b = Buffer.from(expectedHash, 'hex');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

/**
 * Hash a voting access credential using scrypt with a unique random salt AND the mandatory
 * server-side VOTING_CODE_PEPPER. Fails closed if VOTING_CODE_PEPPER is missing or too short.
 */
export function hashSecretWithSalt(plain: string, salt?: string): { hash: string; salt: string } {
  const pepper = requireVotingCodePepper();
  const usedSalt = salt ?? crypto.randomBytes(16).toString('hex');
  const material = `${plain}:${pepper}`;
  const derived = crypto.scryptSync(material, usedSalt, 32).toString('hex');
  return { hash: derived, salt: usedSalt };
}

/** Constant-time verification of a peppered, salted voting credential hash. */
export function verifySecretWithSalt(plain: string, expectedHash: string, salt: string): boolean {
  const { hash } = hashSecretWithSalt(plain, salt);
  const a = Buffer.from(hash, 'hex');
  const b = Buffer.from(expectedHash, 'hex');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

/** Encrypt an opaque biometric provider reference token at rest using AES-256-GCM. */
export function encryptBiometricReference(plainRef: string): string {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', getBiometricEncryptionKey(), iv);
  const encrypted = Buffer.concat([cipher.update(plainRef, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `v1:${iv.toString('base64url')}:${tag.toString('base64url')}:${encrypted.toString('base64url')}`;
}

/** Decrypt an AES-256-GCM protected biometric provider reference token strictly server-side. */
export function decryptBiometricReference(payload: string): string {
  const parts = payload.split(':');
  if (parts.length !== 4 || parts[0] !== 'v1') {
    // Backwards compatibility if a legacy unencrypted reference token exists in memory
    return payload;
  }
  const [, ivB64, tagB64, dataB64] = parts;
  const decipher = crypto.createDecipheriv(
    'aes-256-gcm',
    getBiometricEncryptionKey(),
    Buffer.from(ivB64, 'base64url')
  );
  decipher.setAuthTag(Buffer.from(tagB64, 'base64url'));
  const decrypted = Buffer.concat([
    decipher.update(Buffer.from(dataB64, 'base64url')),
    decipher.final(),
  ]);
  return decrypted.toString('utf8');
}

export function hashDeviceToken(fingerprint: string): string {
  return crypto
    .createHmac('sha256', getSessionSecret())
    .update(fingerprint.trim())
    .digest('hex');
}

export function hashOpaqueToken(token: string): string {
  return crypto.createHmac('sha256', getSessionSecret()).update(token).digest('hex');
}

export function generateOpaqueSessionToken(): string {
  return crypto.randomBytes(32).toString('base64url');
}

export function scrubCredentialFromText(text: string): string {
  // Defense-in-depth: redact any 12- or 16-char grouped voting code pattern before logging
  let scrubbed = text.replace(
    /\b[23456789ABCDEFGHJKMNPQRSTUVWXYZ]{4}(?:-[23456789ABCDEFGHJKMNPQRSTUVWXYZ]{4}){2,3}\b/g,
    '[REDACTED-CREDENTIAL]'
  );
  // Defense-in-depth: never allow configured VOTING_CODE_PEPPER to appear in logs
  const envPepper = process.env.VOTING_CODE_PEPPER?.trim();
  if (envPepper && envPepper.length >= 8 && scrubbed.includes(envPepper)) {
    scrubbed = scrubbed.split(envPepper).join('[REDACTED-PEPPER]');
  }
  return scrubbed;
}

export function generateReceiptCode(): string {
  return `DV-${crypto.randomBytes(8).toString('hex').toUpperCase()}`;
}

/** Round ISO timestamp down to 15-minute bucket to mitigate timing correlation. */
export function coarsenTimestampToBucket(date: Date = new Date()): string {
  const bucketMs = 15 * 60 * 1000;
  const rounded = Math.floor(date.getTime() / bucketMs) * bucketMs;
  return new Date(rounded).toISOString();
}

export function computeSha256Hex(payload: string): string {
  return crypto.createHash('sha256').update(payload).digest('hex');
}

interface SignedTokenPayload {
  user: AuthSessionUser;
  exp: number;
  jti: string;
}

/** Issue a short-lived HMAC-SHA256 signed Bearer token (held in client memory only). */
export function signSessionToken(user: AuthSessionUser, ttlHours = 8): string {
  const payload: SignedTokenPayload = {
    user,
    exp: Date.now() + ttlHours * 60 * 60 * 1000,
    jti: crypto.randomUUID(),
  };
  const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const signature = crypto
    .createHmac('sha256', getSessionSecret())
    .update(encoded)
    .digest('base64url');
  return `${encoded}.${signature}`;
}

export function verifySessionToken(token: string): AuthSessionUser | null {
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [encoded, sig] = parts;
  const expectedSig = crypto
    .createHmac('sha256', getSessionSecret())
    .update(encoded)
    .digest('base64url');
  const a = Buffer.from(sig, 'utf8');
  const b = Buffer.from(expectedSig, 'utf8');
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try {
    const parsed = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as SignedTokenPayload;
    if (!parsed || typeof parsed.exp !== 'number' || parsed.exp < Date.now()) {
      return null;
    }
    return parsed.user;
  } catch {
    return null;
  }
}
