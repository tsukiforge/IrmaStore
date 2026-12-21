import { handleCreatePayment } from '../_lib/paymentService.js';
import { extractClientIp } from '../_lib/robloxLookup.js';

interface ReqLike {
  method?: string;
  body?: unknown;
  headers?: Record<string, string | string[] | undefined>;
  socket?: { remoteAddress?: string };
}

interface ResLike {
  setHeader: (name: string, value: string) => void;
  status: (code: number) => ResLike;
  json: (body: unknown) => void;
}

export default async function handler(req: ReqLike, res: ResLike) {
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');

  if (req.method !== 'POST') {
    res.status(405).json({ error: 'Method tidak diizinkan. Gunakan POST.' });
    return;
  }

  let parsedBody: Record<string, unknown> = {};
  if (req.body && typeof req.body === 'object') {
    parsedBody = req.body as Record<string, unknown>;
  } else if (typeof req.body === 'string') {
    try {
      parsedBody = JSON.parse(req.body) as Record<string, unknown>;
    } catch {
      res.status(400).json({ error: 'Format JSON tidak valid.' });
      return;
    }
  }

  const clientIp = extractClientIp(req.headers, req.socket?.remoteAddress);
  const result = await handleCreatePayment(parsedBody, clientIp);
  res.status(result.status).json(result.body);
}
