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

const SIMPLE_EMAIL_REGEX =
  /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)+$/i;

function stripOuterQuotes(input: string): string {
  let value = input.replace(/[\r\n\0]/g, ' ').trim();
  // Unwrap repeated straight, escaped, smart, or backtick quotes copied from docs/env files
  let prev = '';
  while (value !== prev && value.length >= 2) {
    prev = value;
    if (value.startsWith('\\"') && value.endsWith('\\"') && value.length >= 4) {
      value = value.slice(2, -2).trim();
    } else if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'")) ||
      (value.startsWith('`') && value.endsWith('`')) ||
      (value.startsWith('\u201c') && value.endsWith('\u201d')) ||
      (value.startsWith('\u2018') && value.endsWith('\u2019'))
    ) {
      value = value.slice(1, -1).trim();
    }
  }
  return value;
}

function readNormalizedEnv(name: string): string | null {
  const raw = process.env[name];
  if (!raw) return null;
  const value = stripOuterQuotes(raw);
  return value.length > 0 ? value : null;
}

function cleanDisplayName(rawName: string): string {
  return stripOuterQuotes(rawName)
    .replace(/[<>"]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Normalizes a configured sender into strict `email@example.com` or
 * `Name <email@example.com>` format accepted by Resend's API.
 * Returns null if the value does not contain a valid email address.
 */
export function normalizeResendFromEmail(raw: string): string | null {
  const cleaned = stripOuterQuotes(raw).replace(/^mailto:/i, '').trim();
  if (!cleaned) return null;

  // Case 1: Plain email (or bare <email@example.com>)
  const unwrappedBare =
    cleaned.startsWith('<') && cleaned.endsWith('>')
      ? cleaned.slice(1, -1).trim()
      : cleaned;
  if (SIMPLE_EMAIL_REGEX.test(unwrappedBare)) {
    return unwrappedBare.toLowerCase();
  }

  // Case 2: Name <email@example.com> (tolerate inner quotes/whitespace inside angle brackets)
  const angleMatch = cleaned.match(/^(.*?)<\s*([^<>\s]+)\s*>$/);
  if (angleMatch) {
    const email = angleMatch[2].replace(/^mailto:/i, '').trim().toLowerCase();
    if (!SIMPLE_EMAIL_REGEX.test(email)) return null;
    const name = cleanDisplayName(angleMatch[1]);
    return name ? `${name} <${email}>` : email;
  }

  // Case 3: Name email@example.com (missing angle brackets)
  const trailingEmailMatch = cleaned.match(/^(.*?)\s+([^\s<>]+@[^\s<>]+)$/);
  if (trailingEmailMatch) {
    const email = trailingEmailMatch[2]
      .replace(/^mailto:/i, '')
      .replace(/[;,.)]+$/, '')
      .trim()
      .toLowerCase();
    if (!SIMPLE_EMAIL_REGEX.test(email)) return null;
    const name = cleanDisplayName(trailingEmailMatch[1]);
    return name ? `${name} <${email}>` : email;
  }

  return null;
}

export function getResendApiKey(): string | null {
  const key = readNormalizedEnv('RESEND_API_KEY');
  if (!key || isPlaceholderCredential(key)) return null;
  return key;
}

export function getResendFromEmail(): string | null {
  const raw = readNormalizedEnv('RESEND_FROM_EMAIL');
  if (!raw) return null;
  return normalizeResendFromEmail(raw);
}

export function getResendDevTestEmail(): string | null {
  const configured = readNormalizedEnv('RESEND_DEV_TEST_EMAIL');
  return configured ? configured.toLowerCase() : null;
}

export function isResendConfigured(): boolean {
  return Boolean(getResendApiKey() && getResendFromEmail());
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
  const apiKey = getResendApiKey();
  const rawFromEmail = readNormalizedEnv('RESEND_FROM_EMAIL');
  const fromEmail = rawFromEmail ? normalizeResendFromEmail(rawFromEmail) : null;

  if (!apiKey) {
    return {
      allowed: false,
      errorCode: 'not_configured',
      detail:
        'Email delivery is not configured: RESEND_API_KEY is missing in server environment variables.',
    };
  }
  if (!rawFromEmail) {
    return {
      allowed: false,
      errorCode: 'not_configured',
      detail:
        'Email delivery is not configured: RESEND_FROM_EMAIL is missing in server environment variables (use onboarding@resend.dev for development).',
    };
  }
  if (!fromEmail) {
    return {
      allowed: false,
      errorCode: 'not_configured',
      detail:
        'Invalid RESEND_FROM_EMAIL server environment variable. Set it to email@example.com or Name <email@example.com> (e.g. onboarding@resend.dev).',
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

const PLACEHOLDER_MARKERS = [
  'MY_TERMII',
  'YOUR_TERMII',
  'CHANGE_ME',
  'REPLACE_ME',
  'PLACEHOLDER',
];

function isPlaceholderCredential(value: string): boolean {
  const upper = value.toUpperCase();
  return PLACEHOLDER_MARKERS.some((marker) => upper.includes(marker));
}

export function isTermiiConfigured(): boolean {
  const apiKey = readNormalizedEnv('TERMII_API_KEY');
  const senderId = readNormalizedEnv('TERMII_SENDER_ID');
  if (!apiKey || !senderId) return false;
  if (isPlaceholderCredential(apiKey) || isPlaceholderCredential(senderId)) return false;
  return true;
}

export function getSmsProviderStatus(): {
  configured: boolean;
  provider: 'termii';
  message: string;
} {
  if (isTermiiConfigured()) {
    return {
      configured: true,
      provider: 'termii',
      message: 'Termii SMS delivery is active.',
    };
  }
  return {
    configured: false,
    provider: 'termii',
    message: 'SMS delivery is not configured. Please use Email delivery instead.',
  };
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

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * Generates a clean, institutional flat-editorial HTML email for automated
 * student approval, candidate review, correction resolution, and receipt notices.
 * All dynamic text is strictly HTML-escaped.
 */
export function buildDeptVoteEmailHtml(input: {
  title: string;
  body: string;
  eventType?: string;
}): string {
  const safeTitle = escapeHtml(input.title);
  const safeBody = escapeHtml(input.body).replace(/\n/g, '<br />');
  const event = input.eventType ?? '';
  const accent =
    event.includes('approved') || event.includes('ballot')
      ? '#25A937'
      : event.includes('rejected') || event.includes('revoked') || event.includes('disqualified')
        ? '#B91C1C'
        : '#E7742B';

  return `<!DOCTYPE html>
<html lang="en">
  <body style="margin:0;padding:24px;background:#F7F7F5;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;color:#242424;">
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:560px;margin:0 auto;background:#FFFFFF;border:1px solid #E5E5E2;border-top:4px solid ${accent};">
      <tr>
        <td style="padding:24px 28px 16px 28px;border-bottom:1px solid #E5E5E2;">
          <p style="margin:0;font-size:11px;font-weight:700;letter-spacing:0.08em;text-transform:uppercase;color:${accent};">
            DEPT-VOTE · NUESA Faculty of Engineering
          </p>
          <h1 style="margin:8px 0 0 0;font-size:19px;line-height:1.3;color:#242424;">
            ${safeTitle}
          </h1>
        </td>
      </tr>
      <tr>
        <td style="padding:22px 28px;font-size:14px;line-height:1.65;color:#242424;">
          <p style="margin:0;">${safeBody}</p>
        </td>
      </tr>
      <tr>
        <td style="padding:16px 28px;background:#F7F7F5;border-top:1px solid #E5E5E2;font-size:11px;line-height:1.5;color:#5C5C58;">
          Official automated message from the Independent Electoral Committee, Faculty of Engineering (Federal University Wukari). Please do not reply directly to this email.
        </td>
      </tr>
    </table>
  </body>
</html>`;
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

  const apiKey = getResendApiKey()!;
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
      detail: 'SMS delivery is not configured (optional Termii credentials not set).',
      errorCode: 'not_configured',
    };
  }

  try {
    const res = await fetch('https://api.ng.termii.com/api/sms/send', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        api_key: readNormalizedEnv('TERMII_API_KEY')!,
        to: input.to,
        from: readNormalizedEnv('TERMII_SENDER_ID')!,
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
    let data: { message_id?: unknown } = {};
    try {
      data = JSON.parse(rawBody) as { message_id?: unknown };
    } catch {
      return {
        status: 'failed',
        providerMessageId: null,
        detail: 'Termii returned an invalid non-JSON response without a message ID.',
        httpStatus: res.status,
        errorCode: 'invalid_provider_response',
      };
    }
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
