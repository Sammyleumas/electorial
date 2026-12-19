import { apiFetch } from './api.ts';
import type { PushStatusView } from '../shared/types.ts';

function urlBase64ToUint8Array(base64String: string): Uint8Array<ArrayBuffer> {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = window.atob(base64);
  const outputArray = new Uint8Array(new ArrayBuffer(rawData.length));
  for (let i = 0; i < rawData.length; i += 1) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

export function isPushSupported(): boolean {
  return (
    typeof window !== 'undefined' &&
    'serviceWorker' in navigator &&
    'PushManager' in window &&
    'Notification' in window
  );
}

export function getBrowserNotificationPermission(): NotificationPermission | 'unsupported' {
  if (!isPushSupported()) return 'unsupported';
  return Notification.permission;
}

export async function registerDeptVoteServiceWorker(): Promise<ServiceWorkerRegistration | null> {
  if (typeof window === 'undefined' || !('serviceWorker' in navigator)) return null;
  try {
    return await navigator.serviceWorker.register('/sw.js', { scope: '/' });
  } catch {
    return null;
  }
}

export async function enableWebPushNotifications(): Promise<{
  ok: boolean;
  message: string;
  status?: PushStatusView;
}> {
  if (!isPushSupported()) {
    return {
      ok: false,
      message:
        'Your browser does not support Web Push notifications. You will still receive every official update inside your DEPT-VOTE Notification Centre.',
    };
  }

  const keyInfo = await apiFetch<{ configured: boolean; publicKey: string | null }>(
    '/api/push/vapid-public-key'
  );
  if (!keyInfo.configured || !keyInfo.publicKey) {
    return {
      ok: false,
      message:
        'Phone push delivery is not yet enabled on the server. In-app notifications remain active so you will never miss an official update.',
    };
  }

  const permission = await Notification.requestPermission();
  if (permission !== 'granted') {
    return {
      ok: false,
      message:
        permission === 'denied'
          ? 'Browser notifications are blocked. You can re-enable them in your browser site settings anytime. In-app notifications remain active.'
          : 'Notification permission was dismissed. You can enable push alerts later whenever you are ready.',
    };
  }

  const registration = (await registerDeptVoteServiceWorker()) ?? (await navigator.serviceWorker.ready);
  let subscription = await registration.pushManager.getSubscription();
  if (!subscription) {
    subscription = await registration.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: urlBase64ToUint8Array(keyInfo.publicKey),
    });
  }

  const json = subscription.toJSON();
  const p256dh = json.keys?.p256dh;
  const auth = json.keys?.auth;
  if (!subscription.endpoint || !p256dh || !auth) {
    return { ok: false, message: 'Could not read push subscription keys from browser.' };
  }

  const status = await apiFetch<PushStatusView>('/api/push/subscribe', {
    method: 'POST',
    body: {
      endpoint: subscription.endpoint,
      keys: { p256dh, auth },
      userAgent: navigator.userAgent.slice(0, 280),
    },
  });

  return {
    ok: true,
    message: 'Phone push notifications enabled! Important election updates will alert this device.',
    status,
  };
}

export async function disableWebPushNotifications(): Promise<{
  ok: boolean;
  message: string;
  status?: PushStatusView;
}> {
  if (!isPushSupported()) {
    return { ok: true, message: 'In-app notification history remains available.' };
  }
  try {
    const registration = await navigator.serviceWorker.ready;
    const subscription = await registration.pushManager.getSubscription();
    let status: PushStatusView | undefined;
    if (subscription) {
      status = await apiFetch<PushStatusView>('/api/push/unsubscribe', {
        method: 'POST',
        body: { endpoint: subscription.endpoint },
      });
      await subscription.unsubscribe().catch(() => false);
    }
    return {
      ok: true,
      message:
        'Push alerts disabled for this device. Your in-app notification history is completely preserved.',
      status,
    };
  } catch {
    return {
      ok: false,
      message: 'Unable to unsubscribe right now. In-app notification history remains active.',
    };
  }
}
