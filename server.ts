import 'dotenv/config';
import express from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import { createServer as createViteServer } from 'vite';
import { extractClientIp, lookupRobloxUsername } from './api/_lib/robloxLookup';
import {
  getWebPushConfig,
  sanitizeBroadcastMessage,
  sendWebPushBroadcast,
  verifyAdminBearerToken,
} from './api/_lib/webPush';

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

  app.get('/api/push/config', (_req, res) => {
    const cfg = getWebPushConfig();
    res.setHeader('Cache-Control', 'no-store');
    res.status(200).json({
      configured: cfg.configured,
      publicKey: cfg.configured ? cfg.publicKey : null,
    });
  });

  app.post('/api/push/broadcast', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const authCheck = await verifyAdminBearerToken(req.headers.authorization);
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

    const body = req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {};
    const message = sanitizeBroadcastMessage(body);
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

    const subscriptions = Array.isArray(body.subscriptions) ? body.subscriptions : [];
    const result = await sendWebPushBroadcast(message, subscriptions);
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
