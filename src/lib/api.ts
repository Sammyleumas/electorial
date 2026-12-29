/**
 * Client API wrapper holding Bearer session token strictly in memory
 * (never written to localStorage or sessionStorage).
 */

let inMemoryToken: string | null = null;

export function setSessionToken(token: string | null) {
  inMemoryToken = token;
}

export function getSessionToken(): string | null {
  return inMemoryToken;
}

export function getBrowserDeviceFingerprint(): string {
  const parts = [
    navigator.userAgent || 'ua',
    navigator.language || 'en',
    `${window.screen?.width || 0}x${window.screen?.height || 0}`,
    String(Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'),
  ];
  return parts.join('|').slice(0, 200);
}

export class ApiError extends Error {
  status: number;
  retryAfterSeconds?: number;
  constructor(message: string, status: number, retryAfterSeconds?: number) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

export async function apiFetch<T>(
  url: string,
  options?: {
    method?: 'GET' | 'POST' | 'PATCH' | 'DELETE';
    body?: unknown;
  }
): Promise<T> {
  const headers: Record<string, string> = {};
  if (options?.body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }
  if (inMemoryToken) {
    headers['Authorization'] = `Bearer ${inMemoryToken}`;
  }

  const res = await fetch(url, {
    method: options?.method ?? 'GET',
    credentials: 'same-origin',
    headers,
    body: options?.body !== undefined ? JSON.stringify(options.body) : undefined,
  });

  if (!res.ok) {
    let message = `Request failed (${res.status})`;
    let retryAfterSeconds: number | undefined;
    try {
      const errData = (await res.json()) as { error?: string; retryAfterSeconds?: number };
      if (errData?.error) message = errData.error;
      if (typeof errData?.retryAfterSeconds === 'number' && Number.isFinite(errData.retryAfterSeconds) && errData.retryAfterSeconds > 0) {
        retryAfterSeconds = Math.ceil(errData.retryAfterSeconds);
      }
    } catch {
      // ignore non-JSON body
    }
    if (retryAfterSeconds === undefined) {
      const retryHeader = res.headers.get('Retry-After');
      if (retryHeader) {
        const parsed = Number.parseInt(retryHeader, 10);
        if (Number.isFinite(parsed) && parsed > 0) {
          retryAfterSeconds = parsed;
        }
      }
    }
    throw new ApiError(message, res.status, retryAfterSeconds);
  }

  return (await res.json()) as T;
}

export async function downloadAuthenticatedCsv(url: string, filename: string): Promise<void> {
  const headers: Record<string, string> = {};
  if (inMemoryToken) {
    headers['Authorization'] = `Bearer ${inMemoryToken}`;
  }
  const res = await fetch(url, {
    credentials: 'same-origin',
    headers,
  });
  if (!res.ok) {
    let message = `Download failed (${res.status})`;
    const text = await res.text().catch(() => '');
    if (text) {
      try {
        const parsed = JSON.parse(text) as { error?: string };
        message = parsed?.error || text;
      } catch {
        message = text;
      }
    }
    throw new Error(message);
  }
  const blob = await res.blob();
  const objectUrl = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = objectUrl;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(objectUrl);
}

export function formatShortDate(iso: string | null | undefined): string {
  if (!iso) return 'TBD';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return 'TBD';
  return d.toLocaleDateString('en-NG', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });
}

export function formatDateTime(iso: string | null | undefined): string {
  if (!iso) return 'TBD';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return 'TBD';
  return d.toLocaleString('en-NG', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}
