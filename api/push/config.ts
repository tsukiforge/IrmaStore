import { getWebPushConfig } from '../_lib/webPush.js';

interface ReqLike {
  method?: string;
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
  res.setHeader('Cache-Control', 'no-store');

  if (req.method && req.method !== 'GET') {
    res.status(405).json({ configured: false, publicKey: null });
    return;
  }

  const cfg = getWebPushConfig();
  res.status(200).json({
    configured: cfg.configured,
    publicKey: cfg.configured ? cfg.publicKey : null,
  });
}
