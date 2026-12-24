import {
  sanitizeBroadcastMessage,
  sendWebPushBroadcast,
  verifyAdminBearerToken,
} from '../_lib/webPush.js';

interface ReqLike {
  method?: string;
  body?: unknown;
  headers?: Record<string, string | string[] | undefined>;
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
    res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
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
  res.setHeader('Cache-Control', 'no-store');

  if (req.method !== 'POST') {
    res.status(405).json({ ok: false, configured: false, sent: 0, failed: 0, expiredEndpoints: [], error: 'Method tidak diizinkan.' });
    return;
  }

  const authCheck = await verifyAdminBearerToken(req.headers?.authorization);
  if (!authCheck.ok) {
    res.status(401).json({
      ok: false,
      configured: false,
      sent: 0,
      failed: 0,
      expiredEndpoints: [],
      error: authCheck.error || 'Tidak diizinkan.',
    });
    return;
  }

  let parsedBody: Record<string, unknown> = {};
  if (typeof req.body === 'string') {
    try {
      parsedBody = JSON.parse(req.body) as Record<string, unknown>;
    } catch {
      parsedBody = {};
    }
  } else if (req.body && typeof req.body === 'object') {
    parsedBody = req.body as Record<string, unknown>;
  }

  const message = sanitizeBroadcastMessage(parsedBody);
  if (!message) {
    res.status(400).json({
      ok: false,
      configured: false,
      sent: 0,
      failed: 0,
      expiredEndpoints: [],
      error: 'Judul atau isi notifikasi tidak valid.',
    });
    return;
  }

  const subscriptions = Array.isArray(parsedBody.subscriptions) ? parsedBody.subscriptions : [];
  const result = await sendWebPushBroadcast(message, subscriptions);
  res.status(result.status).json(result.body);
}
