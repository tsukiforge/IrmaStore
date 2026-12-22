# ArmetStore — Domain Produksi & Deploy

Website resmi **ArmetStore**: **https://armetstoreeee.my.id** (tanpa `www`).

## Konstanta Domain

Seluruh URL absolut menggunakan konstanta terpusat di `src/config/site.ts`:

- `SITE_URL` — membaca env `VITE_SITE_URL`, default `https://armetstoreeee.my.id`
- `OG_IMAGE_URL` — `${SITE_URL}/og-image.png`
- `SITE_LOGO_URL` — `${SITE_URL}/pwa-512x512.png`
- `INSTAGRAM_URL` — `https://www.instagram.com/armettstore/`

## 1. Menambahkan Domain di Vercel

1. Buka **Vercel Dashboard → Project → Settings → Domains**.
2. Tambahkan `armetstoreeee.my.id` sebagai **domain utama**.
3. Tambahkan `www.armetstoreeee.my.id` (akan otomatis di-redirect permanen ke `https://armetstoreeee.my.id` oleh `vercel.json`).
4. Pastikan environment variable di **Vercel → Settings → Environment Variables** mencakup `VITE_SITE_URL=https://armetstoreeee.my.id` (plus variabel `VITE_FIREBASE_*` jika deploy eksternal).
5. **Redeploy** project setelah mengubah variabel `VITE_*`.

## 2. Pengaturan DNS

Di panel registrar domain `armetstoreeee.my.id`, ikuti nilai DNS yang ditampilkan Vercel (umumnya):

- **A Record** — Name: `@`, Value: `76.76.21.21` (atau IP terbaru dari dashboard Vercel)
- **CNAME Record** — Name: `www`, Value: `cname.vercel-dns.com` (atau target CNAME dari dashboard Vercel)

Tunggu propagasi DNS (biasanya 5–60 menit, maksimal 24 jam) sampai status SSL/TLS di Vercel menjadi **Valid Configuration**.

## 3. Authorized Domains Firebase (Wajib untuk Login Google Admin)

1. Buka **Firebase Console → Project `server-ba906` → Authentication → Settings → Authorized domains**.
2. Klik **Add domain** lalu tambahkan:
   - `armetstoreeee.my.id`
   - `www.armetstoreeee.my.id`

## 4. Google Search Console

1. Buka [Google Search Console](https://search.google.com/search-console) dan tambahkan properti **`https://armetstoreeee.my.id`** (atau properti Domain `armetstoreeee.my.id`).
2. Verifikasi kepemilikan domain (lewat TXT record DNS atau tag verifikasi).
3. Kirim sitemap: **`https://armetstoreeee.my.id/sitemap.xml`**.
4. Pastikan `/admin`, `/pesanan`, dan `/order` mengembalikan header HTTP `X-Robots-Tag: noindex, nofollow`.

## 5. Langkah Tes Login Admin Google di Domain Baru

1. Pastikan `armetstoreeee.my.id` sudah terdaftar di **Firebase Authorized domains**.
2. Buka `https://armetstoreeee.my.id/admin` di tab Incognito/baru.
3. Klik **Masuk dengan Google** dan pilih akun admin yang terdaftar.
4. Pastikan popup login Google terbuka, berhasil tertutup otomatis, dan dashboard admin langsung muncul (tanpa error `auth/unauthorized-domain`).
5. Buka `https://www.armetstoreeee.my.id/` dan pastikan langsung redirect permanen ke `https://armetstoreeee.my.id/`.
6. Cek `https://armetstoreeee.my.id/robots.txt`, `https://armetstoreeee.my.id/sitemap.xml`, dan `https://armetstoreeee.my.id/og-image.png` semuanya termuat langsung (bukan `index.html`).

## Skrip Pengembangan

```bash
npm run lint   # Cek TypeScript (tsc --noEmit)
npm test       # Jalankan unit test
npm run build  # Build produksi ke dist/
```
