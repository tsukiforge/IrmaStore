import { handleCheckPaymentStatus } from '../_lib/paymentService.js';
import { extractClientIp } from '../_lib/robloxLookup.js';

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
}

export default async function handler(req: ReqLike, res: ResLike) {
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');

  if (req.method !== 'GET') {
    res.status(405).json({ error: 'Method tidak diizinkan. Gunakan GET.' });
    return;
  }

  const rawParam = req.query?.orderId;
  const rawOrderId =
    typeof rawParam === 'string'
      ? rawParam
      : Array.isArray(rawParam)
        ? String(rawParam[0] || '')
        : '';

  const clientIp = extractClientIp(req.headers, req.socket?.remoteAddress);
  const result = await handleCheckPaymentStatus(rawOrderId, clientIp);
  res.status(result.status).json(result.body);
}
