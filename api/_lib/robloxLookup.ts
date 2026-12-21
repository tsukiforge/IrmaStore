export const ROBLOX_USERNAME_RE = /^[a-zA-Z0-9_]{3,20}$/;

export type RobloxLookupErrorType =
  | 'INVALID_FORMAT'
  | 'NOT_FOUND'
  | 'UNAVAILABLE'
  | 'RATE_LIMITED';

export interface RobloxLookupResult {
  exists: boolean;
  id?: number;
  username?: string;
  displayName?: string;
  hasVerifiedBadge?: boolean;
  avatarUrl?: string | null;
  error?: string;
  errorType?: RobloxLookupErrorType;
}

export interface RobloxLookupResponse {
  status: number;
  body: RobloxLookupResult;
  retryAfterSeconds?: number;
}

interface RateBucket {
  count: number;
  resetAt: number;
}

const RATE_LIMIT_WINDOW_MS = 60_000;
const RATE_LIMIT_MAX_REQUESTS = 20;
const CACHE_TTL_MS = 60_000;
const MAX_BUCKETS = 5_000;

const rateBuckets = new Map<string, RateBucket>();
const profileCache = new Map<string, { expiresAt: number; body: RobloxLookupResult }>();

export function extractClientIp(
  headers: Record<string, string | string[] | undefined> | undefined,
  fallbackIp?: string
): string {
  const forwarded = headers?.['x-forwarded-for'];
  const raw = Array.isArray(forwarded) ? forwarded[0] : forwarded;
  if (typeof raw === 'string' && raw.trim()) {
    return raw.split(',')[0].trim();
  }
  const realIp = headers?.['x-real-ip'];
  if (typeof realIp === 'string' && realIp.trim()) {
    return realIp.trim();
  }
  return fallbackIp || 'unknown';
}

export function checkRateLimit(
  bucketKey: string,
  maxRequests = RATE_LIMIT_MAX_REQUESTS,
  windowMs = RATE_LIMIT_WINDOW_MS
): { allowed: boolean; retryAfterSeconds?: number } {
  const now = Date.now();

  if (rateBuckets.size > MAX_BUCKETS) {
    for (const [k, v] of rateBuckets) {
      if (v.resetAt <= now) rateBuckets.delete(k);
    }
  }

  const existing = rateBuckets.get(bucketKey);
  if (!existing || existing.resetAt <= now) {
    rateBuckets.set(bucketKey, { count: 1, resetAt: now + windowMs });
    return { allowed: true };
  }

  if (existing.count >= maxRequests) {
    return {
      allowed: false,
      retryAfterSeconds: Math.max(1, Math.ceil((existing.resetAt - now) / 1000)),
    };
  }

  existing.count += 1;
  return { allowed: true };
}

async function fetchWithTimeout(url: string, init: RequestInit, timeoutMs = 8_000): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

export async function lookupRobloxUsername(
  rawUsername: string,
  options?: { clientIp?: string; bypassRateLimit?: boolean }
): Promise<RobloxLookupResponse> {
  const username = String(rawUsername || '').trim().replace(/^@/, '');

  if (!ROBLOX_USERNAME_RE.test(username)) {
    return {
      status: 400,
      body: {
        exists: false,
        errorType: 'INVALID_FORMAT',
        error: 'Username Roblox harus 3–20 karakter (huruf, angka, atau underscore).',
      },
    };
  }

  if (!options?.bypassRateLimit) {
    const ip = options?.clientIp || 'unknown';
    const limit = checkRateLimit(`roblox:${ip}`, RATE_LIMIT_MAX_REQUESTS, RATE_LIMIT_WINDOW_MS);
    if (!limit.allowed) {
      return {
        status: 429,
        retryAfterSeconds: limit.retryAfterSeconds,
        body: {
          exists: false,
          errorType: 'RATE_LIMITED',
          error: `Terlalu banyak permintaan cek username. Coba lagi dalam ${limit.retryAfterSeconds ?? 10} detik.`,
        },
      };
    }
  }

  const cacheKey = username.toLowerCase();
  const cached = profileCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return { status: 200, body: cached.body };
  }

  try {
    const userRes = await fetchWithTimeout('https://users.roblox.com/v1/usernames/users', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify({
        usernames: [username],
        excludeBannedUsers: false,
      }),
    });

    if (!userRes.ok) {
      return {
        status: 502,
        body: {
          exists: false,
          errorType: 'UNAVAILABLE',
          error:
            'Server Roblox sedang sibuk/gangguan. Centang konfirmasi username jika kamu yakin sudah benar.',
        },
      };
    }

    const userData = (await userRes.json()) as {
      data?: Array<{
        id: number;
        name: string;
        displayName: string;
        hasVerifiedBadge?: boolean;
      }>;
    };

    const profile = userData.data?.[0];
    if (!profile) {
      const notFoundBody: RobloxLookupResult = {
        exists: false,
        errorType: 'NOT_FOUND',
        error: `Username "${username}" tidak ditemukan di Roblox.`,
      };
      profileCache.set(cacheKey, { expiresAt: Date.now() + CACHE_TTL_MS, body: notFoundBody });
      return { status: 200, body: notFoundBody };
    }

    let avatarUrl: string | null = null;
    try {
      const thumbRes = await fetchWithTimeout(
        `https://thumbnails.roblox.com/v1/users/avatar-headshot?userIds=${encodeURIComponent(
          String(profile.id)
        )}&size=150x150&format=Png&isCircular=false`,
        {
          headers: { Accept: 'application/json' },
        },
        6_000
      );

      if (thumbRes.ok) {
        const thumbData = (await thumbRes.json()) as {
          data?: Array<{ imageUrl?: string; state?: string }>;
        };
        const imageUrl = thumbData.data?.[0]?.imageUrl;
        if (imageUrl && imageUrl.startsWith('https://')) {
          avatarUrl = imageUrl;
        }
      }
    } catch {
      // Return profile metadata even if thumbnail fetch momentarily fails
    }

    const successBody: RobloxLookupResult = {
      exists: true,
      id: profile.id,
      username: profile.name,
      displayName: profile.displayName || profile.name,
      hasVerifiedBadge: Boolean(profile.hasVerifiedBadge),
      avatarUrl,
    };
    profileCache.set(cacheKey, { expiresAt: Date.now() + CACHE_TTL_MS, body: successBody });
    return { status: 200, body: successBody };
  } catch {
    return {
      status: 502,
      body: {
        exists: false,
        errorType: 'UNAVAILABLE',
        error:
          'Gagal terhubung ke server Roblox. Centang konfirmasi username jika kamu yakin sudah benar.',
      },
    };
  }
}
