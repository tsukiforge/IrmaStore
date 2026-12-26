import { sendNotification, setVapidDetails } from 'web-push';

export interface PushSubscriptionPayload {
  endpoint: string;
  p256dh: string;
  auth: string;
}

export interface BroadcastMessagePayload {
  title: string;
  body: string;
  url?: string;
  tag?: string;
}

export interface BroadcastResult {
  status: number;
  body: {
    ok: boolean;
    configured: boolean;
    sent: number;
    failed: number;
    expiredEndpoints: string[];
    error?: string;
  };
}

const DEFAULT_PROJECT_ID = 'server-ba906';
const DEFAULT_DATABASE_ID = 'ai-studio-dd011683-6703-4df6-8b27-3c8a1fff44bd';
const MAX_SUBSCRIPTIONS_PER_BATCH = 500;
const ALLOWED_PUSH_PREFIXES = [
  'https://fcm.googleapis.com/',
  'https://updates.push.services.mozilla.com/',
  'https://web.push.apple.com/',
] as const;

export function getBootstrapAdminEmails(envValue = process.env.ADMIN_BOOTSTRAP_EMAILS): Set<string> {
  if (!envValue) return new Set();
  return new Set(
    envValue
      .split(',')
      .map((entry) => entry.trim().toLowerCase())
      .filter(Boolean)
  );
}

export function isAllowedPushEndpoint(endpoint: string): boolean {
  if (!endpoint || endpoint.length < 16 || endpoint.length > 1024) return false;
  let parsed: URL;
  try {
    parsed = new URL(endpoint);
  } catch {
    return false;
  }
  if (parsed.protocol !== 'https:' || parsed.username || parsed.password || parsed.port) {
    return false;
  }
  const hostname = parsed.hostname.toLowerCase();
  if (
    ALLOWED_PUSH_PREFIXES.some(
      (prefix) => endpoint.startsWith(prefix) && hostname === new URL(prefix).hostname
    )
  ) {
    return true;
  }
  if (
    hostname.endsWith('.notify.windows.com') &&
    hostname.length > '.notify.windows.com'.length &&
    /^[a-z0-9-]+(\.[a-z0-9-]+)*\.notify\.windows\.com$/.test(hostname)
  ) {
    return true;
  }
  return false;
}

export function getWebPushConfig(): {
  configured: boolean;
  publicKey: string | null;
  privateKey: string | null;
  subject: string;
} {
  const publicKey = (process.env.VAPID_PUBLIC_KEY || process.env.VITE_FIREBASE_VAPID_KEY || '').trim();
  const privateKey = (process.env.VAPID_PRIVATE_KEY || '').trim();
  const subject = (process.env.VAPID_SUBJECT || 'mailto:admin@armetstoreeee.my.id').trim();
  return {
    configured: Boolean(publicKey && privateKey),
    publicKey: publicKey || null,
    privateKey: privateKey || null,
    subject,
  };
}

function getFirebaseWebApiKey(): string {
  return (process.env.FIREBASE_WEB_API_KEY || process.env.VITE_FIREBASE_API_KEY || '').trim();
}

function getFirebaseProjectId(): string {
  return (process.env.FIREBASE_PROJECT_ID || process.env.VITE_FIREBASE_PROJECT_ID || DEFAULT_PROJECT_ID).trim();
}

function getFirebaseDatabaseId(): string {
  return (process.env.FIREBASE_DATABASE_ID || process.env.VITE_FIREBASE_DATABASE_ID || DEFAULT_DATABASE_ID).trim();
}

export async function verifyAdminBearerToken(authHeader?: string | string[]): Promise<{
  ok: boolean;
  uid?: string;
  email?: string;
  error?: string;
}> {
  const raw = Array.isArray(authHeader) ? authHeader[0] : authHeader;
  if (!raw || !raw.startsWith('Bearer ')) {
    return { ok: false, error: 'Token admin tidak ditemukan.' };
  }
  const idToken = raw.slice('Bearer '.length).trim();
  if (!idToken || idToken.length > 4096) {
    return { ok: false, error: 'Token admin tidak valid.' };
  }

  const apiKey = getFirebaseWebApiKey();
  if (!apiKey) {
    return { ok: false, error: 'FIREBASE_WEB_API_KEY belum diatur di server.' };
  }

  try {
    const lookupRes = await fetch(
      `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(apiKey)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ idToken }),
      }
    );
    if (!lookupRes.ok) {
      return { ok: false, error: 'Sesi admin tidak valid atau sudah berakhir.' };
    }
    const lookupData = (await lookupRes.json()) as {
      users?: Array<{ localId?: string; email?: string; emailVerified?: boolean }>;
    };
    const user = lookupData.users?.[0];
    if (!user?.localId) {
      return { ok: false, error: 'Akun tidak ditemukan.' };
    }

    const email = (user.email || '').toLowerCase();
    const bootstrapAdmins = getBootstrapAdminEmails();
    if (user.emailVerified && email && bootstrapAdmins.has(email)) {
      return { ok: true, uid: user.localId, email };
    }

    // Verify role == 'admin' in Firestore using the caller's own ID token
    const projectId = getFirebaseProjectId();
    const databaseId = getFirebaseDatabaseId();
    const adminDocRes = await fetch(
      `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
        projectId
      )}/databases/${encodeURIComponent(databaseId)}/documents/admins/${encodeURIComponent(
        user.localId
      )}`,
      {
        method: 'GET',
        headers: { Authorization: `Bearer ${idToken}` },
      }
    );
    if (!adminDocRes.ok) {
      return { ok: false, error: 'Akses ditolak: akun bukan admin.' };
    }
    const adminDoc = (await adminDocRes.json()) as {
      fields?: { role?: { stringValue?: string } };
    };
    const role = (adminDoc.fields?.role?.stringValue || '').toLowerCase();
    if (role !== 'admin') {
      return { ok: false, error: 'Akses ditolak: akun bukan admin.' };
    }
    return { ok: true, uid: user.localId, email };
  } catch {
    return { ok: false, error: 'Gagal memverifikasi sesi admin.' };
  }
}

export function sanitizePushSubscription(raw: unknown): PushSubscriptionPayload | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const endpoint = typeof obj.endpoint === 'string' ? obj.endpoint.trim() : '';
  const p256dh = typeof obj.p256dh === 'string' ? obj.p256dh.trim() : '';
  const auth = typeof obj.auth === 'string' ? obj.auth.trim() : '';

  if (!isAllowedPushEndpoint(endpoint)) return null;
  if (p256dh.length < 16 || p256dh.length > 256) return null;
  if (auth.length < 8 || auth.length > 128) return null;

  return { endpoint, p256dh, auth };
}

function getSubscriptionUpdatedMs(raw: unknown): number {
  if (!raw || typeof raw !== 'object') return 0;
  const ts = (raw as Record<string, unknown>).updatedAt;
  if (typeof ts === 'number' && Number.isFinite(ts)) return ts;
  if (typeof ts === 'string') {
    const ms = Date.parse(ts);
    return Number.isFinite(ms) ? ms : 0;
  }
  if (ts && typeof ts === 'object' && 'seconds' in ts && typeof (ts as { seconds: unknown }).seconds === 'number') {
    return (ts as { seconds: number }).seconds * 1000;
  }
  return 0;
}

export function sanitizeBroadcastMessage(raw: unknown): BroadcastMessagePayload | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const title = typeof obj.title === 'string' ? obj.title.trim().slice(0, 100) : '';
  const body = typeof obj.body === 'string' ? obj.body.trim().slice(0, 400) : '';
  if (title.length < 2 || body.length < 2) return null;

  const rawUrl = typeof obj.url === 'string' ? obj.url.trim() : '/';
  const safeUrl = rawUrl.startsWith('/') && !rawUrl.startsWith('//') ? rawUrl.slice(0, 200) : '/';
  const rawTag = typeof obj.tag === 'string' ? obj.tag.trim() : 'armettstore-promo';
  const safeTag = rawTag.replace(/[^a-zA-Z0-9_-]/g, '-').slice(0, 80) || 'armettstore-promo';

  return { title, body, url: safeUrl, tag: safeTag };
}

export async function sendWebPushBroadcast(
  message: BroadcastMessagePayload,
  rawSubscriptions: unknown[]
): Promise<BroadcastResult> {
  const cfg = getWebPushConfig();
  if (!cfg.configured || !cfg.publicKey || !cfg.privateKey) {
    return {
      status: 200,
      body: {
        ok: false,
        configured: false,
        sent: 0,
        failed: 0,
        expiredEndpoints: [],
        error: 'VAPID_PUBLIC_KEY dan VAPID_PRIVATE_KEY belum diatur di server.',
      },
    };
  }

  const sortedSubscriptions = [...rawSubscriptions].sort(
    (a, b) => getSubscriptionUpdatedMs(b) - getSubscriptionUpdatedMs(a)
  );
  const seen = new Set<string>();
  const validSubs: PushSubscriptionPayload[] = [];
  for (const item of sortedSubscriptions) {
    if (validSubs.length >= MAX_SUBSCRIPTIONS_PER_BATCH) break;
    const sub = sanitizePushSubscription(item);
    if (!sub || seen.has(sub.endpoint)) continue;
    seen.add(sub.endpoint);
    validSubs.push(sub);
  }

  if (validSubs.length === 0) {
    return {
      status: 200,
      body: {
        ok: true,
        configured: true,
        sent: 0,
        failed: 0,
        expiredEndpoints: [],
      },
    };
  }

  setVapidDetails(cfg.subject, cfg.publicKey, cfg.privateKey);
  const jsonPayload = JSON.stringify({
    title: message.title,
    body: message.body,
    url: message.url || '/',
    tag: message.tag || 'armettstore-promo',
  });

  let sent = 0;
  let failed = 0;
  const expiredEndpoints: string[] = [];

  const CHUNK_SIZE = 20;
  for (let i = 0; i < validSubs.length; i += CHUNK_SIZE) {
    const chunk = validSubs.slice(i, i + CHUNK_SIZE);
    const results = await Promise.allSettled(
      chunk.map((sub) =>
        sendNotification(
          {
            endpoint: sub.endpoint,
            keys: { p256dh: sub.p256dh, auth: sub.auth },
          },
          jsonPayload,
          { TTL: 3600, urgency: 'high' }
        )
      )
    );

    results.forEach((result, idx) => {
      if (result.status === 'fulfilled') {
        sent += 1;
        return;
      }
      failed += 1;
      const errObj = result.reason as { statusCode?: number } | undefined;
      if (errObj?.statusCode === 404 || errObj?.statusCode === 410) {
        expiredEndpoints.push(chunk[idx].endpoint);
      }
    });
  }

  return {
    status: 200,
    body: {
      ok: true,
      configured: true,
      sent,
      failed,
      expiredEndpoints,
    },
  };
}
