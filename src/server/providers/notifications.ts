/**
 * Configurable Notification Provider Interfaces (Resend for Email, Termii for SMS).
 * Only sends real external requests when credentials are configured in process.env.
 */

export interface DispatchResult {
  status: 'sent' | 'sandbox' | 'failed';
  providerMessageId: string | null;
  detail: string;
}

export function isResendConfigured(): boolean {
  return Boolean(process.env.RESEND_API_KEY?.trim() && process.env.RESEND_FROM_EMAIL?.trim());
}

export function isTermiiConfigured(): boolean {
  return Boolean(process.env.TERMII_API_KEY?.trim() && process.env.TERMII_SENDER_ID?.trim());
}

export async function sendEmailNotification(input: {
  to: string;
  subject: string;
  text: string;
}): Promise<DispatchResult> {
  if (!isResendConfigured()) {
    return {
      status: 'sandbox',
      providerMessageId: null,
      detail: 'RESEND_API_KEY not configured; recorded in local notification log only.',
    };
  }

  try {
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${process.env.RESEND_API_KEY!.trim()}`,
      },
      body: JSON.stringify({
        from: process.env.RESEND_FROM_EMAIL!.trim(),
        to: [input.to],
        subject: input.subject,
        text: input.text,
      }),
    });
    if (!res.ok) {
      return { status: 'failed', providerMessageId: null, detail: `Resend HTTP ${res.status}` };
    }
    const data = (await res.json()) as { id?: string };
    return { status: 'sent', providerMessageId: data.id ?? null, detail: 'Delivered via Resend' };
  } catch (err) {
    return {
      status: 'failed',
      providerMessageId: null,
      detail: err instanceof Error ? err.message : 'Email dispatch error',
    };
  }
}

export async function sendSmsNotification(input: {
  to: string;
  message: string;
}): Promise<DispatchResult> {
  if (!isTermiiConfigured()) {
    return {
      status: 'sandbox',
      providerMessageId: null,
      detail: 'TERMII_API_KEY not configured; recorded in local notification log only.',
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
    if (!res.ok) {
      return { status: 'failed', providerMessageId: null, detail: `Termii HTTP ${res.status}` };
    }
    const data = (await res.json()) as { message_id?: string };
    return {
      status: 'sent',
      providerMessageId: data.message_id ?? null,
      detail: 'Delivered via Termii',
    };
  } catch (err) {
    return {
      status: 'failed',
      providerMessageId: null,
      detail: err instanceof Error ? err.message : 'SMS dispatch error',
    };
  }
}
