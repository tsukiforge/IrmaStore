# ArmetStore

Toko digital Robux via username Roblox untuk **https://armetstoreeee.my.id** (tanpa `www`).

## Alur Pemesanan Saat Ini

1. Pelanggan memilih paket Robux di halaman utama (`/order/:productId`) atau nominal custom (`/order/custom?robux=N`).
2. Sistem memvalidasi username Roblox lewat endpoint `/api/roblox/lookup` dan menghitung harga/promo yang tervalidasi oleh `firestore.rules`.
3. Pesanan dibuat langsung ke Cloud Firestore (`orders` + `orderPrivate` dalam satu `writeBatch`) dengan status awal `Pending`.
4. Pelanggan diarahkan ke `/pesanan/:orderId`, membayar lewat **QRIS**, lalu mengirim **bukti pembayaran secara manual melalui WhatsApp admin**.
5. Admin memeriksa kecocokan **Order ID** dan bukti transfer di `/admin` sebelum mengubah status pesanan (`Pending` → `Paid` → `Processing` → `Completed` / `Cancelled`) dan mengirim Robux.

Jam proses pesanan setiap hari: **07.00–23.00 WIB** (pesanan di luar jam tersebut diproses mulai pukul 07.00 WIB).

## Struktur Utama

- `src/pages/StorefrontPage.tsx` — Halaman utama katalog, kalkulator custom, FAQ
- `src/pages/OrderPage.tsx` — Halaman form pemesanan & validasi username/promo
- `src/pages/OrderStatusPage.tsx` — Halaman status pesanan & tombol konfirmasi WhatsApp
- `src/pages/AdminPage.tsx` — Panel admin (dimuat dengan `React.lazy`)
- `api/roblox/lookup.ts` & `api/_lib/robloxLookup.ts` — Proxy lookup profil & avatar Roblox
- `server.ts` — Server dev/produksi Express + Vite middleware
- `firestore.rules`, `firestore.indexes.json`, `firebase.json` — Konfigurasi & aturan keamanan Firestore

## Menjalankan Secara Lokal

Prasyarat: Node.js 20+ dan `npm`.

```bash
npm ci
cp .env.example .env.local
# Isi variabel VITE_FIREBASE_* jika tidak memakai firebase-applet-config.json
npm run dev
```

Server berjalan di `http://localhost:3000`.

### Skrip yang Tersedia

```bash
npm run dev    # Jalankan server dev (Express + Vite)
npm run lint   # Cek TypeScript (tsc --noEmit)
npm test       # Jalankan unit test
npm run build  # Build produksi ke dist/
```

## Environment Variables

Salin `.env.example` dan isi variabel berikut saat deploy di luar AI Studio (mis. Vercel):

| Variabel | Wajib | Keterangan |
| --- | --- | --- |
| `VITE_SITE_URL` | Opsional | Default `https://armetstoreeee.my.id` (tanpa slash akhir) |
| `VITE_FIREBASE_API_KEY` | Ya (eksternal) | Web API Key project Firebase |
| `VITE_FIREBASE_AUTH_DOMAIN` | Opsional | Default `armetstoreeee.my.id` (di lokal gunakan `server-ba906.firebaseapp.com` bila tidak mem-proxy `/__/auth/*`) |
| `VITE_FIREBASE_PROJECT_ID` | Ya (eksternal) | Project ID Firebase (`server-ba906`) |
| `VITE_FIREBASE_STORAGE_BUCKET` | Ya (eksternal) | Storage bucket Firebase |
| `VITE_FIREBASE_MESSAGING_SENDER_ID` | Ya (eksternal) | Messaging Sender ID |
| `VITE_FIREBASE_APP_ID` | Ya (eksternal) | Web App ID Firebase |
| `VITE_FIREBASE_DATABASE_ID` | Ya (eksternal) | Database ID Firestore (`ai-studio-dd011683-6703-4df6-8b27-3c8a1fff44bd`) |
| `VITE_FIREBASE_VAPID_KEY` | Opsional | Web Push VAPID key untuk FCM |

## Deploy Firestore Rules & Indexes

Pastikan Firebase CLI sudah login (`npx firebase-tools login`) dan mengarah ke project `server-ba906`. Konfigurasi database non-default sudah tertulis di `firebase.json`.

```bash
npx firebase-tools deploy --only firestore:rules --project server-ba906
# Jika ada perubahan index:
npx firebase-tools deploy --only firestore:indexes --project server-ba906
```

## Deploy Produksi (Vercel & Domain)

1. Tambahkan domain **`armetstoreeee.my.id`** (utama) dan **`www.armetstoreeee.my.id`** (redirect permanen ke domain utama lewat `vercel.json`) di **Vercel → Settings → Domains**.
2. Konfigurasi DNS sesuai instruksi Vercel (A record `@` dan CNAME `www`).
3. Tambahkan variabel `VITE_*` di **Vercel → Settings → Environment Variables**, lalu **redeploy**.
4. Pastikan **`armetstoreeee.my.id`** dan **`www.armetstoreeee.my.id`** terdaftar di **Firebase Console → Authentication → Settings → Authorized domains** agar login Google di `/admin` berjalan.
5. `vercel.json` mem-proxy `/__/auth/:path*` dan `/__/firebase/init.json` ke `server-ba906.firebaseapp.com`, serta mengirim header `X-Robots-Tag: noindex, nofollow` pada `/admin`, `/pesanan`, dan `/order`.
6. Di Google Search Console, verifikasi properti `https://armetstoreeee.my.id/` lalu kirim sitemap `https://armetstoreeee.my.id/sitemap.xml`.
