import { doc, serverTimestamp, setDoc } from 'firebase/firestore';
import { db } from '../lib/firebase';

export interface StoredPushSubscription {
  id: string;
  endpoint: string;
  p256dh: string;
  auth: string;
  userAgent?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface WebPushConfigResponse {
  configured: boolean;
  publicKey: string | null;
}

export interface WebPushBroadcastResponse {
  ok: boolean;
  configured: boolean;
  sent: number;
  failed: number;
  expiredEndpoints: string[];
  error?: string;
}

export async function fetchWebPushConfig(): Promise<WebPushConfigResponse> {
  try {
    const res = await fetch('/api/push/config', { cache: 'no-store' });
    if (!res.ok) return { configured: false, publicKey: null };
    const data = (await res.json()) as Partial<WebPushConfigResponse>;
    if (data.configured && typeof data.publicKey === 'string' && data.publicKey.trim()) {
      return { configured: true, publicKey: data.publicKey.trim() };
    }
    return { configured: false, publicKey: null };
  } catch {
    return { configured: false, publicKey: null };
  }
}

function urlBase64ToUint8Array(base64String: string): Uint8Array<ArrayBuffer> {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = window.atob(base64);
  const buffer = new ArrayBuffer(rawData.length);
  const outputArray = new Uint8Array(buffer);
  for (let i = 0; i < rawData.length; i += 1) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

async function hashEndpointToDocId(endpoint: string): Promise<string> {
  if (typeof crypto !== 'undefined' && crypto.subtle) {
    const data = new TextEncoder().encode(endpoint);
    const digest = await crypto.subtle.digest('SHA-256', data);
    const hex = Array.from(new Uint8Array(digest))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
    return `sub_${hex.slice(0, 40)}`;
  }
  let hash = 0;
  for (let i = 0; i < endpoint.length; i += 1) {
    hash = (hash * 31 + endpoint.charCodeAt(i)) >>> 0;
  }
  return `sub_${hash.toString(16).padStart(8, '0')}`;
}

export async function subscribeCurrentDeviceToWebPush(): Promise<
  'subscribed' | 'not_configured' | 'unsupported' | 'denied' | 'error'
> {
  if (
    typeof window === 'undefined' ||
    !('serviceWorker' in navigator) ||
    !('PushManager' in window) ||
    !('Notification' in window)
  ) {
    return 'unsupported';
  }
  if (Notification.permission !== 'granted') {
    return 'denied';
  }

  const cfg = await fetchWebPushConfig();
  if (!cfg.configured || !cfg.publicKey) {
    return 'not_configured';
  }

  try {
    const registration = await Promise.race<ServiceWorkerRegistration | null>([
      navigator.serviceWorker.ready,
      new Promise<null>((resolve) => window.setTimeout(() => resolve(null), 4000)),
    ]);
    if (!registration?.pushManager) return 'unsupported';

    let sub = await registration.pushManager.getSubscription();
    if (!sub) {
      sub = await registration.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(cfg.publicKey),
      });
    }

    const json = sub.toJSON();
    const endpoint = json.endpoint || '';
    const p256dh = json.keys?.p256dh || '';
    const authKey = json.keys?.auth || '';
    const isAllowedEndpoint = (() => {
      try {
        const parsed = new URL(endpoint);
        const host = parsed.hostname.toLowerCase();
        if (parsed.protocol !== 'https:' || parsed.username || parsed.password || parsed.port) {
          return false;
        }
        return (
          (endpoint.startsWith('https://fcm.googleapis.com/') && host === 'fcm.googleapis.com') ||
          (endpoint.startsWith('https://updates.push.services.mozilla.com/') &&
            host === 'updates.push.services.mozilla.com') ||
          (endpoint.startsWith('https://web.push.apple.com/') && host === 'web.push.apple.com') ||
          (host.endsWith('.notify.windows.com') &&
            host.length > '.notify.windows.com'.length &&
            /^[a-z0-9-]+(\.[a-z0-9-]+)*\.notify\.windows\.com$/.test(host))
        );
      } catch {
        return false;
      }
    })();
    if (!isAllowedEndpoint || !p256dh || !authKey) {
      return 'error';
    }

    const docId = await hashEndpointToDocId(endpoint);
    const nowTs = serverTimestamp();
    await setDoc(doc(db, 'pushSubscriptions', docId), {
      endpoint: endpoint.slice(0, 1024),
      p256dh: p256dh.slice(0, 256),
      auth: authKey.slice(0, 128),
      userAgent: (navigator.userAgent || '').slice(0, 200),
      createdAt: nowTs,
      updatedAt: nowTs,
    });

    return 'subscribed';
  } catch {
    return 'error';
  }
}

export async function broadcastWebPushFromAdmin(params: {
  idToken: string;
  subscriptions: Array<{ endpoint: string; p256dh: string; auth: string; updatedAt?: unknown }>;
  title: string;
  body: string;
  url?: string;
  tag?: string;
}): Promise<WebPushBroadcastResponse> {
  try {
    const res = await fetch('/api/push/broadcast', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${params.idToken}`,
      },
      body: JSON.stringify({
        title: params.title,
        body: params.body,
        url: params.url || '/',
        tag: params.tag || 'armettstore-promo',
        subscriptions: params.subscriptions,
      }),
    });
    const data = (await res.json()) as Partial<WebPushBroadcastResponse>;
    return {
      ok: Boolean(data.ok),
      configured: Boolean(data.configured),
      sent: Number(data.sent) || 0,
      failed: Number(data.failed) || 0,
      expiredEndpoints: Array.isArray(data.expiredEndpoints) ? data.expiredEndpoints : [],
      error: typeof data.error === 'string' ? data.error : undefined,
    };
  } catch {
    return {
      ok: false,
      configured: false,
      sent: 0,
      failed: 0,
      expiredEndpoints: [],
      error: 'Gagal menghubungi endpoint Web Push.',
    };
  }
}
