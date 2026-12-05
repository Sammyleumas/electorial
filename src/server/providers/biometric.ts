import crypto from 'node:crypto';
import type {
  BiometricProviderEvaluationItem,
  BiometricProviderMode,
  FacialVerificationOutcome,
} from '../../shared/types.ts';

/**
 * Provider-Independent Specialist Facial Verification & Liveness Abstraction (Phase 5).
 *
 * CRITICAL SECURITY & HONESTY RULES:
 * 1. DEPT-VOTE does NOT perform homemade liveness (e.g., blink-only) or raw pixel comparison.
 * 2. No external provider API endpoints are fabricated. Live verification is activated ONLY
 *    when BIOMETRIC_PROVIDER + HTTPS BIOMETRIC_API_URL + BIOMETRIC_API_KEY are configured
 *    after formal procurement, DPA execution, and NDPA 2023 DPIA approval.
 * 3. In production (`NODE_ENV === 'production'`) or when `BIOMETRIC_ALLOW_SANDBOX === 'false'`,
 *    an unconfigured provider returns an honest `provider_unavailable` outcome — NEVER a
 *    silent mock pass.
 */

export interface BiometricSessionInitResult {
  success: boolean;
  providerName: string;
  providerSessionId: string | null;
  mode: BiometricProviderMode;
  status: FacialVerificationOutcome | 'created';
  expiresAt: string;
  message: string;
}

export interface BiometricEnrollResult {
  success: boolean;
  providerName: string;
  providerResultRef: string | null;
  referenceToken: string | null;
  livenessPassed: boolean;
  confidence: number;
  outcome: FacialVerificationOutcome;
  failureCategory: string | null;
  mode: 'live' | 'sandbox';
  providerMode: BiometricProviderMode;
  message: string;
}

export interface BiometricVerifyResult {
  success: boolean;
  providerName: string;
  providerResultRef: string | null;
  livenessPassed: boolean;
  matched: boolean;
  confidence: number;
  outcome: FacialVerificationOutcome;
  failureCategory: string | null;
  mode: 'live' | 'sandbox';
  providerMode: BiometricProviderMode;
  message: string;
}

export interface BiometricStatusResult {
  providerName: string;
  providerSessionId: string;
  status: FacialVerificationOutcome | 'created';
  livenessOutcome: 'passed' | 'failed' | 'inconclusive' | 'unavailable';
  matchOutcome: 'matched' | 'mismatch' | 'enrolled' | 'not_applicable' | 'unavailable';
  message: string;
}

export interface BiometricProvider {
  readonly name: string;
  readonly displayName: string;
  readonly isLiveConfigured: boolean;
  readonly providerMode: BiometricProviderMode;
  readonly processingRegion: string;

  createEnrollmentSession(input: {
    subjectId: string;
    purpose: 'enrollment' | 'credential_recovery' | 'voting_auth';
    ttlSeconds?: number;
  }): Promise<BiometricSessionInitResult>;

  enrollFace(input: {
    studentId: string;
    captureToken: string;
    providerSessionId?: string | null;
  }): Promise<BiometricEnrollResult>;

  verifyFace(input: {
    studentId: string;
    referenceToken: string;
    captureToken: string;
    providerSessionId?: string | null;
  }): Promise<BiometricVerifyResult>;

  getVerificationStatus(providerSessionId: string): Promise<BiometricStatusResult>;

  deleteReference(referenceToken: string): Promise<{ deleted: boolean; message?: string }>;
}

/**
 * Honest pre-procurement evaluation matrix for candidate specialist facial verification
 * & liveness providers serving ~500–1,000 Engineering Faculty students in Nigeria.
 * No vendor is marked selected or live-integrated until university legal/DPIA sign-off.
 */
export const BIOMETRIC_PROVIDER_EVALUATION_MATRIX: BiometricProviderEvaluationItem[] = [
  {
    providerKey: 'smile_id',
    displayName: 'Smile ID (SmartSelfie™ Authentication)',
    status: 'candidate_for_review',
    oneToOneVerification: 'Supported (1:1 selfie-to-enrolled reference)',
    livenessAndPad: 'Active & passive liveness, anti-spoofing, screen/print detection',
    videoInjectionResistance: 'Requires vendor SDK review (web & mobile browser)',
    lightingAndSkinTone: 'Benchmarked extensively for African / diverse skin tones',
    mobileBrowserSupport: 'Android Chrome & iOS Safari Web SDK (requires live device test)',
    nigeriaAvailability: 'Available in Nigeria; strong local presence',
    estimatedPricingNote: 'Per-verification tier; contact vendor for academic/500–1,000 student quote',
    dataProcessingAndRetention: 'Confirm EU/regional hosting, retention schedule & deletion SLA in DPA',
    complianceStatus: 'Pending formal university DPA, NDPA 2023 DPIA, and API sandbox sign-off',
  },
  {
    providerKey: 'aws_rekognition',
    displayName: 'AWS Rekognition Face Liveness + CompareFaces',
    status: 'candidate_for_review',
    oneToOneVerification: 'Supported (1:1 comparison against stored collection vector)',
    livenessAndPad: 'ISO/IEC 30107-3 oriented PAD against prints, screens & masks',
    videoInjectionResistance: 'Challenge-response color illumination + session encryption',
    lightingAndSkinTone: 'Broad demographic evaluation; requires controlled faculty lighting test',
    mobileBrowserSupport: 'Amplify FaceLivenessDetector supports modern iOS/Android browsers',
    nigeriaAvailability: 'Accessible from Nigeria via AWS regions (e.g., eu-west-1 / af-south-1 check)',
    estimatedPricingNote: 'Pay-as-you-go per liveness session; low volume cost-effective for ~1,000 students',
    dataProcessingAndRetention: 'Cross-border transfer requires NDPA 2023 adequacy/safeguard review',
    complianceStatus: 'Pending formal DPA, regional endpoint verification, and DPIA approval',
  },
  {
    providerKey: 'azure_face_liveness',
    displayName: 'Microsoft Azure AI Face (Liveness Detection)',
    status: 'candidate_for_review',
    oneToOneVerification: 'Supported (gated Limited Access feature)',
    livenessAndPad: 'iBeta Level 1/2 PAD passive & active liveness',
    videoInjectionResistance: 'Session-bound encrypted SDK payloads',
    lightingAndSkinTone: 'Requires institutional testing across varied campus lighting',
    mobileBrowserSupport: 'Web/Mobile SDK available after Limited Access approval',
    nigeriaAvailability: 'Accessible globally; requires Microsoft Limited Access application',
    estimatedPricingNote: 'Per-transaction Azure metering; academic pricing possible',
    dataProcessingAndRetention: 'Configurable region; cross-border transfer assessment required',
    complianceStatus: 'Requires Microsoft Limited Access approval + NDPA 2023 DPIA',
  },
  {
    providerKey: 'custom_webhook',
    displayName: 'University-Vetted Specialist Provider Adapter (HTTPS)',
    status: 'adapter_ready_unconfigured',
    oneToOneVerification: 'Delegated via standardized HTTPS provider contract',
    livenessAndPad: 'Delegated to selected ISO 30107-3 specialist vendor',
    videoInjectionResistance: 'Must be verified during vendor security assessment',
    lightingAndSkinTone: 'Must pass pilot test with Engineering Faculty students',
    mobileBrowserSupport: 'Must support Android Chrome & iOS Safari WebRTC camera',
    nigeriaAvailability: 'Must support low-bandwidth Nigerian campus mobile networks',
    estimatedPricingNote: 'Per institutional procurement contract',
    dataProcessingAndRetention: 'Zero raw images stored by DEPT-VOTE; opaque encrypted references only',
    complianceStatus: 'Activated only when BIOMETRIC_API_URL (https) + BIOMETRIC_API_KEY are set',
  },
];

/**
 * Honest fail-closed provider used in production (or when sandbox is disabled)
 * whenever no real external facial verification provider has been configured.
 */
export class UnconfiguredBiometricProvider implements BiometricProvider {
  readonly name = 'unconfigured';
  readonly displayName = 'No Live Facial Verification Provider Configured';
  readonly isLiveConfigured = false;
  readonly providerMode: BiometricProviderMode = 'unavailable';
  readonly processingRegion = 'None (fail-closed — provider unavailable)';

  async createEnrollmentSession(): Promise<BiometricSessionInitResult> {
    return {
      success: false,
      providerName: this.name,
      providerSessionId: null,
      mode: 'unavailable',
      status: 'provider_unavailable',
      expiresAt: new Date().toISOString(),
      message:
        'Facial verification service is unavailable because no live specialist provider is configured. Contact the Election Committee or request manual review assistance.',
    };
  }

  async enrollFace(): Promise<BiometricEnrollResult> {
    return {
      success: false,
      providerName: this.name,
      providerResultRef: null,
      referenceToken: null,
      livenessPassed: false,
      confidence: 0,
      outcome: 'provider_unavailable',
      failureCategory: 'provider_unconfigured',
      mode: 'sandbox',
      providerMode: 'unavailable',
      message:
        'Facial verification provider is not configured. DEPT-VOTE will not substitute a fake verification result.',
    };
  }

  async verifyFace(): Promise<BiometricVerifyResult> {
    return {
      success: false,
      providerName: this.name,
      providerResultRef: null,
      livenessPassed: false,
      matched: false,
      confidence: 0,
      outcome: 'provider_unavailable',
      failureCategory: 'provider_unconfigured',
      mode: 'sandbox',
      providerMode: 'unavailable',
      message:
        'Facial verification provider is currently unavailable. Please retry later or request authorized manual recovery.',
    };
  }

  async getVerificationStatus(providerSessionId: string): Promise<BiometricStatusResult> {
    return {
      providerName: this.name,
      providerSessionId,
      status: 'provider_unavailable',
      livenessOutcome: 'unavailable',
      matchOutcome: 'unavailable',
      message: 'No live biometric provider is configured.',
    };
  }

  async deleteReference(): Promise<{ deleted: boolean; message?: string }> {
    return { deleted: false, message: 'No live biometric provider configured for remote deletion.' };
  }
}

/**
 * Deterministic development/test adapter used ONLY when NODE_ENV !== 'production'
 * and BIOMETRIC_ALLOW_SANDBOX !== 'false'. Never treated as production verification.
 *
 * Supported deterministic test tokens:
 * - "FAIL_LIVENESS*" -> liveness failure (spoof/print/replay)
 * - "FAIL_MISMATCH*" -> liveness passed, 1:1 face mismatch
 * - "FAIL_UNAVAILABLE*" -> simulated provider outage (provider_unavailable)
 * - "FAIL_EXPIRED*" -> simulated expired capture session
 * - "FAIL*" -> generic liveness/verification failure
 * - Any other non-empty token -> sandbox test pass (clearly labeled sandbox_dev_only)
 */
export class SandboxBiometricProvider implements BiometricProvider {
  readonly name = 'sandbox_interface';
  readonly displayName = 'Development Sandbox Adapter (Non-Production)';
  readonly isLiveConfigured = false;
  readonly providerMode: BiometricProviderMode = 'sandbox_dev_only';
  readonly processingRegion = 'Local development runtime only (no external biometric transfer)';

  async createEnrollmentSession(input: {
    subjectId: string;
    purpose: 'enrollment' | 'credential_recovery' | 'voting_auth';
    ttlSeconds?: number;
  }): Promise<BiometricSessionInitResult> {
    const ttl = input.ttlSeconds ?? 300;
    return {
      success: true,
      providerName: this.name,
      providerSessionId: `sbx_sess_${crypto.randomBytes(10).toString('hex')}`,
      mode: 'sandbox_dev_only',
      status: 'created',
      expiresAt: new Date(Date.now() + ttl * 1000).toISOString(),
      message: 'Sandbox verification session created for development testing only.',
    };
  }

  async enrollFace(input: {
    studentId: string;
    captureToken: string;
    providerSessionId?: string | null;
  }): Promise<BiometricEnrollResult> {
    const upper = input.captureToken.trim().toUpperCase();
    const resRef = `sbx_res_${crypto.randomBytes(8).toString('hex')}`;

    if (upper.startsWith('FAIL_UNAVAILABLE')) {
      return {
        success: false,
        providerName: this.name,
        providerResultRef: resRef,
        referenceToken: null,
        livenessPassed: false,
        confidence: 0,
        outcome: 'provider_unavailable',
        failureCategory: 'provider_timeout',
        mode: 'sandbox',
        providerMode: 'sandbox_dev_only',
        message: 'Simulated provider outage: facial verification service is temporarily unavailable.',
      };
    }

    if (upper.startsWith('FAIL_EXPIRED')) {
      return {
        success: false,
        providerName: this.name,
        providerResultRef: resRef,
        referenceToken: null,
        livenessPassed: false,
        confidence: 0,
        outcome: 'expired',
        failureCategory: 'session_expired',
        mode: 'sandbox',
        providerMode: 'sandbox_dev_only',
        message: 'Capture session expired before completion. Please start a fresh verification session.',
      };
    }

    if (upper.startsWith('FAIL_LIVENESS') || upper.startsWith('FAIL')) {
      return {
        success: false,
        providerName: this.name,
        providerResultRef: resRef,
        referenceToken: null,
        livenessPassed: false,
        confidence: 0.21,
        outcome: 'failed',
        failureCategory: 'liveness_check_failed',
        mode: 'sandbox',
        providerMode: 'sandbox_dev_only',
        message: 'Liveness check failed in sandbox verification. Please improve lighting, avoid photos/screens, or request manual review.',
      };
    }

    const opaqueToken = `bio_sbx_${crypto.randomBytes(16).toString('hex')}`;
    return {
      success: true,
      providerName: this.name,
      providerResultRef: resRef,
      referenceToken: opaqueToken,
      livenessPassed: true,
      confidence: 0.985,
      outcome: 'verified',
      failureCategory: null,
      mode: 'sandbox',
      providerMode: 'sandbox_dev_only',
      message: 'Enrolled via development sandbox interface (configure a vetted live provider before production).',
    };
  }

  async verifyFace(input: {
    studentId: string;
    referenceToken: string;
    captureToken: string;
    providerSessionId?: string | null;
  }): Promise<BiometricVerifyResult> {
    const upper = input.captureToken.trim().toUpperCase();
    const resRef = `sbx_res_${crypto.randomBytes(8).toString('hex')}`;

    if (upper.startsWith('FAIL_UNAVAILABLE')) {
      return {
        success: false,
        providerName: this.name,
        providerResultRef: resRef,
        livenessPassed: false,
        matched: false,
        confidence: 0,
        outcome: 'provider_unavailable',
        failureCategory: 'provider_timeout',
        mode: 'sandbox',
        providerMode: 'sandbox_dev_only',
        message: 'Facial verification service is temporarily unavailable. Retry shortly or contact a Technical Officer.',
      };
    }

    if (upper.startsWith('FAIL_EXPIRED')) {
      return {
        success: false,
        providerName: this.name,
        providerResultRef: resRef,
        livenessPassed: false,
        matched: false,
        confidence: 0,
        outcome: 'expired',
        failureCategory: 'session_expired',
        mode: 'sandbox',
        providerMode: 'sandbox_dev_only',
        message: 'Verification session expired. Please start a fresh capture session.',
      };
    }

    if (upper.startsWith('FAIL_MISMATCH')) {
      return {
        success: false,
        providerName: this.name,
        providerResultRef: resRef,
        livenessPassed: true,
        matched: false,
        confidence: 0.38,
        outcome: 'failed',
        failureCategory: 'face_mismatch',
        mode: 'sandbox',
        providerMode: 'sandbox_dev_only',
        message: 'One-to-one facial match failed against your enrolled reference. Retry under clear lighting or request manual review.',
      };
    }

    if (upper.startsWith('FAIL_LIVENESS') || upper.startsWith('FAIL')) {
      return {
        success: false,
        providerName: this.name,
        providerResultRef: resRef,
        livenessPassed: false,
        matched: false,
        confidence: 0.24,
        outcome: 'failed',
        failureCategory: 'liveness_check_failed',
        mode: 'sandbox',
        providerMode: 'sandbox_dev_only',
        message: 'Facial liveness or identity match failed. Retry or contact a Technical Officer for manual recovery.',
      };
    }

    if (!input.referenceToken) {
      return {
        success: false,
        providerName: this.name,
        providerResultRef: resRef,
        livenessPassed: false,
        matched: false,
        confidence: 0,
        outcome: 'failed',
        failureCategory: 'missing_enrolled_reference',
        mode: 'sandbox',
        providerMode: 'sandbox_dev_only',
        message: 'No enrolled biometric reference found for this student.',
      };
    }

    return {
      success: true,
      providerName: this.name,
      providerResultRef: resRef,
      livenessPassed: true,
      matched: true,
      confidence: 0.979,
      outcome: 'verified',
      failureCategory: null,
      mode: 'sandbox',
      providerMode: 'sandbox_dev_only',
      message: 'One-to-one verification passed via development sandbox interface.',
    };
  }

  async getVerificationStatus(providerSessionId: string): Promise<BiometricStatusResult> {
    return {
      providerName: this.name,
      providerSessionId,
      status: 'pending',
      livenessOutcome: 'inconclusive',
      matchOutcome: 'not_applicable',
      message: 'Sandbox session awaiting capture submission.',
    };
  }

  async deleteReference(_referenceToken: string): Promise<{ deleted: boolean; message?: string }> {
    return { deleted: true, message: 'Sandbox opaque reference deleted.' };
  }
}

/**
 * External HTTPS adapter for a formally procured specialist facial verification vendor.
 * Validates URL scheme strictly (https only). Does NOT hardcode any unverified third-party endpoint.
 */
class ExternalWebhookBiometricProvider implements BiometricProvider {
  readonly name: string;
  readonly displayName: string;
  readonly isLiveConfigured = true;
  readonly providerMode: BiometricProviderMode = 'live_configured';
  readonly processingRegion: string;
  private readonly apiUrl: string;
  private readonly apiKey: string;

  constructor(name: string, apiUrl: string, apiKey: string, region: string) {
    this.name = name;
    this.displayName = `Configured Specialist Provider (${name})`;
    this.apiUrl = apiUrl.replace(/\/+$/, '');
    this.apiKey = apiKey;
    this.processingRegion = region;
  }

  async createEnrollmentSession(input: {
    subjectId: string;
    purpose: 'enrollment' | 'credential_recovery' | 'voting_auth';
    ttlSeconds?: number;
  }): Promise<BiometricSessionInitResult> {
    try {
      const res = await fetch(`${this.apiUrl}/sessions`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${this.apiKey}`,
        },
        body: JSON.stringify(input),
      });
      if (!res.ok) {
        return {
          success: false,
          providerName: this.name,
          providerSessionId: null,
          mode: 'live_configured',
          status: 'provider_unavailable',
          expiresAt: new Date().toISOString(),
          message: `Biometric provider session endpoint returned status ${res.status}.`,
        };
      }
      const data = (await res.json()) as { sessionId?: string; expiresAt?: string; message?: string };
      return {
        success: Boolean(data.sessionId),
        providerName: this.name,
        providerSessionId: data.sessionId ?? null,
        mode: 'live_configured',
        status: data.sessionId ? 'created' : 'provider_unavailable',
        expiresAt: data.expiresAt ?? new Date(Date.now() + 300_000).toISOString(),
        message: data.message ?? 'Provider verification session ready.',
      };
    } catch {
      return {
        success: false,
        providerName: this.name,
        providerSessionId: null,
        mode: 'live_configured',
        status: 'provider_unavailable',
        expiresAt: new Date().toISOString(),
        message: 'Unable to reach specialist biometric provider.',
      };
    }
  }

  async enrollFace(input: {
    studentId: string;
    captureToken: string;
    providerSessionId?: string | null;
  }): Promise<BiometricEnrollResult> {
    try {
      const res = await fetch(`${this.apiUrl}/enroll`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${this.apiKey}`,
        },
        body: JSON.stringify({
          subjectId: input.studentId,
          captureToken: input.captureToken,
          sessionId: input.providerSessionId ?? undefined,
        }),
      });
      if (!res.ok) {
        return {
          success: false,
          providerName: this.name,
          providerResultRef: null,
          referenceToken: null,
          livenessPassed: false,
          confidence: 0,
          outcome: 'provider_unavailable',
          failureCategory: `http_${res.status}`,
          mode: 'live',
          providerMode: 'live_configured',
          message: `Biometric provider returned status ${res.status}.`,
        };
      }
      const data = (await res.json()) as {
        resultRef?: string;
        referenceToken?: string;
        livenessPassed?: boolean;
        confidence?: number;
        failureCategory?: string;
        message?: string;
      };
      const ok = Boolean(data.referenceToken && data.livenessPassed);
      return {
        success: ok,
        providerName: this.name,
        providerResultRef: data.resultRef ?? null,
        referenceToken: data.referenceToken ?? null,
        livenessPassed: Boolean(data.livenessPassed),
        confidence: Number(data.confidence ?? 0),
        outcome: ok ? 'verified' : 'failed',
        failureCategory: ok ? null : (data.failureCategory ?? 'liveness_check_failed'),
        mode: 'live',
        providerMode: 'live_configured',
        message: data.message ?? (ok ? 'Enrollment completed.' : 'Enrollment failed.'),
      };
    } catch {
      return {
        success: false,
        providerName: this.name,
        providerResultRef: null,
        referenceToken: null,
        livenessPassed: false,
        confidence: 0,
        outcome: 'provider_unavailable',
        failureCategory: 'network_error',
        mode: 'live',
        providerMode: 'live_configured',
        message: 'Biometric provider request failed due to a network error.',
      };
    }
  }

  async verifyFace(input: {
    studentId: string;
    referenceToken: string;
    captureToken: string;
    providerSessionId?: string | null;
  }): Promise<BiometricVerifyResult> {
    try {
      const res = await fetch(`${this.apiUrl}/verify`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${this.apiKey}`,
        },
        body: JSON.stringify({
          subjectId: input.studentId,
          referenceToken: input.referenceToken,
          captureToken: input.captureToken,
          sessionId: input.providerSessionId ?? undefined,
        }),
      });
      if (!res.ok) {
        return {
          success: false,
          providerName: this.name,
          providerResultRef: null,
          livenessPassed: false,
          matched: false,
          confidence: 0,
          outcome: 'provider_unavailable',
          failureCategory: `http_${res.status}`,
          mode: 'live',
          providerMode: 'live_configured',
          message: `Biometric verification service returned status ${res.status}.`,
        };
      }
      const data = (await res.json()) as {
        resultRef?: string;
        livenessPassed?: boolean;
        matched?: boolean;
        confidence?: number;
        failureCategory?: string;
        message?: string;
      };
      const ok = Boolean(data.livenessPassed && data.matched);
      return {
        success: ok,
        providerName: this.name,
        providerResultRef: data.resultRef ?? null,
        livenessPassed: Boolean(data.livenessPassed),
        matched: Boolean(data.matched),
        confidence: Number(data.confidence ?? 0),
        outcome: ok ? 'verified' : 'failed',
        failureCategory: ok
          ? null
          : (data.failureCategory ?? (!data.livenessPassed ? 'liveness_check_failed' : 'face_mismatch')),
        mode: 'live',
        providerMode: 'live_configured',
        message: data.message ?? (ok ? 'Verification completed.' : 'Verification failed.'),
      };
    } catch {
      return {
        success: false,
        providerName: this.name,
        providerResultRef: null,
        livenessPassed: false,
        matched: false,
        confidence: 0,
        outcome: 'provider_unavailable',
        failureCategory: 'network_error',
        mode: 'live',
        providerMode: 'live_configured',
        message: 'Unable to reach specialist biometric verification service.',
      };
    }
  }

  async getVerificationStatus(providerSessionId: string): Promise<BiometricStatusResult> {
    try {
      const res = await fetch(`${this.apiUrl}/sessions/${encodeURIComponent(providerSessionId)}`, {
        headers: { Authorization: `Bearer ${this.apiKey}` },
      });
      if (!res.ok) {
        return {
          providerName: this.name,
          providerSessionId,
          status: 'provider_unavailable',
          livenessOutcome: 'unavailable',
          matchOutcome: 'unavailable',
          message: `Status query returned HTTP ${res.status}.`,
        };
      }
      const data = (await res.json()) as Partial<BiometricStatusResult>;
      return {
        providerName: this.name,
        providerSessionId,
        status: data.status ?? 'pending',
        livenessOutcome: data.livenessOutcome ?? 'inconclusive',
        matchOutcome: data.matchOutcome ?? 'not_applicable',
        message: data.message ?? 'Retrieved provider session status.',
      };
    } catch {
      return {
        providerName: this.name,
        providerSessionId,
        status: 'provider_unavailable',
        livenessOutcome: 'unavailable',
        matchOutcome: 'unavailable',
        message: 'Failed to contact specialist biometric provider.',
      };
    }
  }

  async deleteReference(referenceToken: string): Promise<{ deleted: boolean; message?: string }> {
    try {
      const res = await fetch(`${this.apiUrl}/references/${encodeURIComponent(referenceToken)}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${this.apiKey}` },
      });
      return { deleted: res.ok, message: res.ok ? 'Reference deleted.' : `HTTP ${res.status}` };
    } catch {
      return { deleted: false, message: 'Network error during reference deletion.' };
    }
  }
}

export function getBiometricProvider(): BiometricProvider {
  const providerName = (process.env.BIOMETRIC_PROVIDER || 'sandbox').trim();
  const apiUrl = process.env.BIOMETRIC_API_URL?.trim();
  const apiKey = process.env.BIOMETRIC_API_KEY?.trim();
  const region =
    process.env.BIOMETRIC_PROCESSING_REGION?.trim() || 'Configured vendor region (verify DPA)';

  if (providerName !== 'sandbox' && apiUrl?.startsWith('https://') && apiKey) {
    return new ExternalWebhookBiometricProvider(providerName, apiUrl, apiKey, region);
  }

  const isProduction = process.env.NODE_ENV === 'production';
  const sandboxDisabled = process.env.BIOMETRIC_ALLOW_SANDBOX?.trim().toLowerCase() === 'false';

  if (isProduction || sandboxDisabled) {
    return new UnconfiguredBiometricProvider();
  }

  return new SandboxBiometricProvider();
}
