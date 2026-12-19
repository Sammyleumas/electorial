import * as webpush from 'web-push';

export interface StoredPushSubscription {
  id: string;
  userId: string;
  userKind: 'student' | 'candidate' | 'admin';
  endpoint: string;
  p256dhKey: string;
  authKey: string;
  userAgent: string | null;
  isActive: boolean;
  failureCount: number;
  lastError: string | null;
  createdAt: string;
  updatedAt: string;
  lastSuccessAt: string | null;
}

export interface WebPushSendResult {
  status: 'sent' | 'expired' | 'failed' | 'not_configured';
  errorDetail?: string;
}

let vapidInitializedForKey: string | null = null;

export function isWebPushConfigured(): boolean {
  const pub = process.env.VAPID_PUBLIC_KEY?.trim();
  const priv = process.env.VAPID_PRIVATE_KEY?.trim();
  return Boolean(pub && priv);
}

export function getPublicVapidKey(): string | null {
  if (!isWebPushConfigured()) return null;
  return process.env.VAPID_PUBLIC_KEY!.trim();
}

function ensureVapidConfigured(): boolean {
  if (!isWebPushConfigured()) return false;
  const pub = process.env.VAPID_PUBLIC_KEY!.trim();
  const priv = process.env.VAPID_PRIVATE_KEY!.trim();
  const subject = process.env.VAPID_SUBJECT?.trim() || 'mailto:elections@nuesa.edu.ng';
  const fingerprint = `${pub}:${subject}`;
  if (vapidInitializedForKey !== fingerprint) {
    webpush.setVapidDetails(subject, pub, priv);
    vapidInitializedForKey = fingerprint;
  }
  return true;
}

export async function sendWebPushMessage(
  sub: Pick<StoredPushSubscription, 'endpoint' | 'p256dhKey' | 'authKey'>,
  payload: {
    title: string;
    body: string;
    category?: string;
    url?: string;
    tag?: string;
  }
): Promise<WebPushSendResult> {
  if (!ensureVapidConfigured()) {
    return { status: 'not_configured', errorDetail: 'VAPID keys are not configured on the server.' };
  }

  try {
    await webpush.sendNotification(
      {
        endpoint: sub.endpoint,
        keys: {
          p256dh: sub.p256dhKey,
          auth: sub.authKey,
        },
      },
      JSON.stringify({
        title: payload.title,
        body: payload.body,
        category: payload.category ?? 'general',
        url: payload.url ?? '/#/notifications',
        tag: payload.tag ?? 'dept-vote-update',
      }),
      { TTL: 86400 }
    );
    return { status: 'sent' };
  } catch (err: unknown) {
    const statusCode =
      typeof err === 'object' && err !== null && 'statusCode' in err
        ? Number((err as { statusCode?: unknown }).statusCode)
        : 0;
    const message = err instanceof Error ? err.message : 'Push delivery failed.';
    if (statusCode === 404 || statusCode === 410) {
      return { status: 'expired', errorDetail: `Subscription expired (HTTP ${statusCode}).` };
    }
    return { status: 'failed', errorDetail: message };
  }
}
