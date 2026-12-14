import express from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import { createServer as createViteServer } from 'vite';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const ROBLOX_USERNAME_RE = /^[a-zA-Z0-9_]{3,20}$/;

async function startServer() {
  const app = express();
  app.use(express.json());

  // Live Roblox username & avatar headshot proxy (avoids browser CORS blocks)
  app.get('/api/roblox/lookup', async (req, res) => {
    const rawUsername = typeof req.query.username === 'string' ? req.query.username.trim() : '';
    const username = rawUsername.replace(/^@/, '');

    if (!ROBLOX_USERNAME_RE.test(username)) {
      res.status(400).json({
        exists: false,
        error: 'Username Roblox harus 3–20 karakter (huruf, angka, atau underscore).',
      });
      return;
    }

    try {
      const userRes = await fetch('https://users.roblox.com/v1/usernames/users', {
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
        res.status(502).json({
          exists: false,
          error: 'Server Roblox sedang sibuk. Silakan coba lagi sebentar.',
        });
        return;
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
        res.status(200).json({
          exists: false,
          error: `Username "${username}" tidak ditemukan di Roblox.`,
        });
        return;
      }

      let avatarUrl: string | null = null;
      try {
        const thumbRes = await fetch(
          `https://thumbnails.roblox.com/v1/users/avatar-headshot?userIds=${encodeURIComponent(
            String(profile.id)
          )}&size=150x150&format=Png&isCircular=false`,
          {
            headers: { Accept: 'application/json' },
          }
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

      res.status(200).json({
        exists: true,
        id: profile.id,
        username: profile.name,
        displayName: profile.displayName || profile.name,
        hasVerifiedBadge: Boolean(profile.hasVerifiedBadge),
        avatarUrl,
      });
    } catch {
      res.status(502).json({
        exists: false,
        error: 'Gagal terhubung ke server Roblox. Kamu tetap bisa lanjut pesan.',
      });
    }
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
    console.log(`IrmaStore server listening on http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start IrmaStore server:', err);
  process.exit(1);
});
