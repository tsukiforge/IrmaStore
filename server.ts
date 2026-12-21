import 'dotenv/config';
import express from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import { createServer as createViteServer } from 'vite';
import { extractClientIp, lookupRobloxUsername } from './api/_lib/robloxLookup';
import {
  handleCheckPaymentStatus,
  handleCreatePayment,
  handlePaymentWebhook,
} from './api/_lib/paymentService';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;

async function startServer() {
  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '1mb' }));

  // Live Roblox username & avatar headshot proxy (shared module with rate limiting)
  app.get('/api/roblox/lookup', async (req, res) => {
    const rawUsername = typeof req.query.username === 'string' ? req.query.username : '';
    const clientIp = extractClientIp(
      req.headers as Record<string, string | string[] | undefined>,
      req.socket?.remoteAddress
    );
    const result = await lookupRobloxUsername(rawUsername, { clientIp });

    if (result.retryAfterSeconds) {
      res.setHeader('Retry-After', String(result.retryAfterSeconds));
    }
    res.setHeader('Cache-Control', result.status === 200 && result.body.exists ? 'public, max-age=60' : 'no-store');
    res.status(result.status).json(result.body);
  });

  // Payment QRIS routes (identical logic to Vercel api/payment/* functions)
  app.post('/api/payment/create', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const clientIp = extractClientIp(
      req.headers as Record<string, string | string[] | undefined>,
      req.socket?.remoteAddress
    );
    const result = await handleCreatePayment(req.body as Record<string, unknown>, clientIp);
    res.status(result.status).json(result.body);
  });

  app.post('/api/payment/webhook', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const result = await handlePaymentWebhook(req.body as Record<string, unknown>);
    res.status(result.status).json(result.body);
  });

  app.get('/api/payment/status', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const rawOrderId = typeof req.query.orderId === 'string' ? req.query.orderId : '';
    const clientIp = extractClientIp(
      req.headers as Record<string, string | string[] | undefined>,
      req.socket?.remoteAddress
    );
    const result = await handleCheckPaymentStatus(rawOrderId, clientIp);
    res.status(result.status).json(result.body);
  });

  if (process.env.NODE_ENV === 'production') {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.use((_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  } else {
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: false,
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`ArmetStore server listening on http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start ArmetStore server:', err);
  process.exit(1);
});
