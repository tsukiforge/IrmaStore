const ROBLOX_USERNAME_RE = /^[a-zA-Z0-9_]{3,20}$/;

interface ReqLike {
  method?: string;
  query?: Record<string, string | string[] | undefined>;
}

interface ResLike {
  setHeader: (name: string, value: string) => void;
  status: (code: number) => ResLike;
  json: (body: unknown) => void;
}

export default async function handler(req: ReqLike, res: ResLike) {
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 's-maxage=60, stale-while-revalidate=300');

  if (req.method && req.method !== 'GET') {
    res.status(405).json({ exists: false, error: 'Method tidak diizinkan.' });
    return;
  }

  const rawParam = req.query?.username;
  const rawUsername = typeof rawParam === 'string' ? rawParam.trim() : Array.isArray(rawParam) ? String(rawParam[0] || '').trim() : '';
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
}
