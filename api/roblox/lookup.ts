import { extractClientIp, lookupRobloxUsername } from '../_lib/robloxLookup.js';

interface ReqLike {
  method?: string;
  query?: Record<string, string | string[] | undefined>;
  headers?: Record<string, string | string[] | undefined>;
  socket?: { remoteAddress?: string };
}

interface ResLike {
  setHeader: (name: string, value: string) => void;
  status: (code: number) => ResLike;
  json: (body: unknown) => void;
  end?: () => void;
}

const ALLOWED_ORIGINS = new Set([
  'https://armetstoreeee.my.id',
  'https://www.armetstoreeee.my.id',
]);

export default async function handler(req: ReqLike, res: ResLike) {
  const originHeader = req.headers?.origin;
  const origin = Array.isArray(originHeader) ? originHeader[0] : originHeader;
  if (typeof origin === 'string' && ALLOWED_ORIGINS.has(origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    res.setHeader('Vary', 'Origin');
  }

  if (req.method === 'OPTIONS') {
    const r = res.status(204);
    if (typeof r.end === 'function') {
      r.end();
    } else {
      r.json({});
    }
    return;
  }

  res.setHeader('Content-Type', 'application/json; charset=utf-8');

  if (req.method && req.method !== 'GET') {
    res.status(405).json({
      exists: false,
      errorType: 'INVALID_FORMAT',
      error: 'Method tidak diizinkan.',
    });
    return;
  }

  const rawParam = req.query?.username;
  const rawUsername =
    typeof rawParam === 'string'
      ? rawParam
      : Array.isArray(rawParam)
        ? String(rawParam[0] || '')
        : '';

  const clientIp = extractClientIp(req.headers, req.socket?.remoteAddress);
  const result = await lookupRobloxUsername(rawUsername, { clientIp });

  if (result.status === 200 && result.body.exists) {
    res.setHeader('Cache-Control', 's-maxage=60, stale-while-revalidate=300');
  } else {
    res.setHeader('Cache-Control', 'no-store');
  }

  if (result.retryAfterSeconds) {
    res.setHeader('Retry-After', String(result.retryAfterSeconds));
  }

  res.status(result.status).json(result.body);
}
