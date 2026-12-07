/**
 * Configurable Notification Provider Interfaces (Resend for Email, Termii for SMS).
 * All API keys are read strictly from server-side process.env — never exposed to clients.
 *
 * Email delivery uses RESEND_FROM_EMAIL directly so switching from Resend's development
 * sender (onboarding@resend.dev) to a verified custom domain requires only updating
 * environment variables with zero code or architectural changes.
 */

import { scrubSensitiveText } from '../crypto.ts';

export type EmailErrorCode =
  | 'not_configured'
  | 'dev_recipient_restricted'
  | 'provider_rejected'
  | 'invalid_provider_response'
  | 'network_error';

export interface DispatchResult {
  status: 'sent' | 'failed';
  providerMessageId: string | null;
  detail: string;
  httpStatus?: number;
  errorCode?: EmailErrorCode;
}

const RESEND_API_URL = 'https://api.resend.com/emails';
const RESEND_SANDBOX_ADDRESS = 'onboarding@resend.dev';

function extractEmailAddress(value: string): string {
  const angleMatch = value.match(/<([^>]+)>/);
  return (angleMatch ? angleMatch[1] : value).trim().toLowerCase();
}

export function getResendFromEmail(): string | null {
  const configured = process.env.RESEND_FROM_EMAIL?.trim();
  return configured && configured.length > 0 ? configured : null;
}

export function getResendDevTestEmail(): string | null {
  const configured = process.env.RESEND_DEV_TEST_EMAIL?.trim().toLowerCase();
  return configured && configured.length > 0 ? configured : null;
}

export function isResendConfigured(): boolean {
  return Boolean(process.env.RESEND_API_KEY?.trim() && getResendFromEmail());
}

export function isResendSandboxSender(fromAddress?: string | null): boolean {
  const from = fromAddress ?? getResendFromEmail();
  if (!from) return false;
  return extractEmailAddress(from) === RESEND_SANDBOX_ADDRESS;
}

export function isDevelopmentEmailRestrictionActive(): boolean {
  return process.env.NODE_ENV !== 'production' || isResendSandboxSender();
}

/**
 * Validates that email delivery is allowed for the target recipient before contacting Resend.
 * In development (or when using onboarding@resend.dev), restricts test delivery strictly to
 * RESEND_DEV_TEST_EMAIL (the email address associated with the Resend account).
 */
export function checkResendRecipientPolicy(to: string): {
  allowed: boolean;
  errorCode?: EmailErrorCode;
  detail?: string;
} {
  const apiKey = process.env.RESEND_API_KEY?.trim();
  const fromEmail = getResendFromEmail();

  if (!apiKey) {
    return {
      allowed: false,
      errorCode: 'not_configured',
      detail:
        'Email delivery is not configured: RESEND_API_KEY is missing in server environment variables.',
    };
  }
  if (!fromEmail) {
    return {
      allowed: false,
      errorCode: 'not_configured',
      detail:
        'Email delivery is not configured: RESEND_FROM_EMAIL is missing in server environment variables (use onboarding@resend.dev for development).',
    };
  }

  if (isDevelopmentEmailRestrictionActive()) {
    const allowedTestEmail = getResendDevTestEmail();
    if (!allowedTestEmail) {
      return {
        allowed: false,
        errorCode: 'dev_recipient_restricted',
        detail:
          'Development email delivery requires RESEND_DEV_TEST_EMAIL to be set to your Resend account email address so test emails are restricted during development.',
      };
    }
    const target = extractEmailAddress(to);
    if (target !== allowedTestEmail) {
      return {
        allowed: false,
        errorCode: 'dev_recipient_restricted',
        detail:
          'Development email delivery is restricted to your configured Resend account test email address. Verify a custom domain and update RESEND_FROM_EMAIL to send to other recipients.',
      };
    }
  }

  return { allowed: true };
}

export function isTermiiConfigured(): boolean {
  return Boolean(process.env.TERMII_API_KEY?.trim() && process.env.TERMII_SENDER_ID?.trim());
}

function parseResendErrorBody(rawText: string, status: number): string {
  const trimmed = rawText.trim();
  if (!trimmed) {
    return `Resend rejected the email request (HTTP ${status}).`;
  }
  try {
    const parsed = JSON.parse(trimmed) as {
      message?: string;
      error?: string | { message?: string };
      name?: string;
    };
    const msg =
      (typeof parsed.message === 'string' && parsed.message) ||
      (typeof parsed.error === 'string' && parsed.error) ||
      (typeof parsed.error === 'object' && parsed.error?.message) ||
      '';
    if (msg) {
      const prefix = parsed.name ? `Resend error (${parsed.name}, HTTP ${status}): ` : `Resend error (HTTP ${status}): `;
      return scrubSensitiveText(`${prefix}${msg}`);
    }
  } catch {
    // Non-JSON response body from Resend
  }
  return scrubSensitiveText(`Resend error (HTTP ${status}): ${trimmed.slice(0, 300)}`);
}

export async function sendEmailNotification(input: {
  to: string;
  subject: string;
  text: string;
  html?: string;
}): Promise<DispatchResult> {
  const policy = checkResendRecipientPolicy(input.to);
  if (!policy.allowed) {
    return {
      status: 'failed',
      providerMessageId: null,
      detail: policy.detail ?? 'Email delivery blocked by server policy.',
      errorCode: policy.errorCode,
    };
  }

  const apiKey = process.env.RESEND_API_KEY!.trim();
  const fromEmail = getResendFromEmail()!;

  try {
    const res = await fetch(RESEND_API_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        from: fromEmail,
        to: [input.to.trim()],
        subject: input.subject,
        text: input.text,
        ...(input.html ? { html: input.html } : {}),
      }),
    });

    const rawBody = await res.text();

    if (!res.ok) {
      const detail = parseResendErrorBody(rawBody, res.status);
      console.error('[DEPT-VOTE Resend Delivery Failed]', {
        httpStatus: res.status,
        detail,
      });
      return {
        status: 'failed',
        providerMessageId: null,
        detail,
        httpStatus: res.status,
        errorCode: 'provider_rejected',
      };
    }

    let data: { id?: unknown } = {};
    try {
      data = JSON.parse(rawBody) as { id?: unknown };
    } catch {
      const detail = 'Resend returned an invalid non-JSON response without a message ID.';
      console.error('[DEPT-VOTE Resend Delivery Failed]', { httpStatus: res.status, detail });
      return {
        status: 'failed',
        providerMessageId: null,
        detail,
        httpStatus: res.status,
        errorCode: 'invalid_provider_response',
      };
    }

    if (typeof data.id !== 'string' || data.id.trim().length === 0) {
      const detail = 'Resend response did not confirm acceptance with a valid message ID.';
      console.error('[DEPT-VOTE Resend Delivery Failed]', { httpStatus: res.status, detail });
      return {
        status: 'failed',
        providerMessageId: null,
        detail,
        httpStatus: res.status,
        errorCode: 'invalid_provider_response',
      };
    }

    return {
      status: 'sent',
      providerMessageId: data.id.trim(),
      detail: 'Accepted by Resend',
      httpStatus: res.status,
    };
  } catch (err) {
    const message = scrubSensitiveText(
      err instanceof Error ? err.message : 'Network error contacting Resend API'
    );
    console.error('[DEPT-VOTE Resend Network Error]', { detail: message });
    return {
      status: 'failed',
      providerMessageId: null,
      detail: `Unable to reach Resend email service: ${message}`,
      errorCode: 'network_error',
    };
  }
}

export async function sendSmsNotification(input: {
  to: string;
  message: string;
}): Promise<DispatchResult> {
  if (!isTermiiConfigured()) {
    return {
      status: 'failed',
      providerMessageId: null,
      detail: 'SMS delivery is not configured: TERMII_API_KEY or TERMII_SENDER_ID is missing.',
      errorCode: 'not_configured',
    };
  }

  try {
    const res = await fetch('https://api.ng.termii.com/api/sms/send', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        api_key: process.env.TERMII_API_KEY!.trim(),
        to: input.to,
        from: process.env.TERMII_SENDER_ID!.trim(),
        sms: input.message,
        type: 'plain',
        channel: 'generic',
      }),
    });
    const rawBody = await res.text();
    if (!res.ok) {
      return {
        status: 'failed',
        providerMessageId: null,
        detail: scrubSensitiveText(`Termii error (HTTP ${res.status}): ${rawBody.slice(0, 200)}`),
        httpStatus: res.status,
        errorCode: 'provider_rejected',
      };
    }
    const data = JSON.parse(rawBody) as { message_id?: unknown };
    if (typeof data.message_id !== 'string' || !data.message_id.trim()) {
      return {
        status: 'failed',
        providerMessageId: null,
        detail: 'Termii response did not confirm acceptance with a message ID.',
        httpStatus: res.status,
        errorCode: 'invalid_provider_response',
      };
    }
    return {
      status: 'sent',
      providerMessageId: data.message_id.trim(),
      detail: 'Accepted by Termii',
      httpStatus: res.status,
    };
  } catch (err) {
    return {
      status: 'failed',
      providerMessageId: null,
      detail: scrubSensitiveText(err instanceof Error ? err.message : 'SMS dispatch error'),
      errorCode: 'network_error',
    };
  }
}
