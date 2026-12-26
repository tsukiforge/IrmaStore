# ArmetStore

Web toko digital Robux via username Roblox dengan pembayaran QRIS dan konfirmasi manual melalui WhatsApp admin.

Website: [https://armetstoreeee.my.id](https://armetstoreeee.my.id)

## Fitur

- Katalog paket Robux dan kalkulator nominal custom.
- Cek profil dan avatar username Roblox secara real-time.
- Dukungan kode promo dan flash sale.
- Pembayaran QRIS dengan konfirmasi manual via WhatsApp admin.
- Pelacakan status pesanan dengan masa berlaku tautan 24 jam dan bukti pesanan berbentuk gambar (PNG).
- Dukungan Progressive Web App (PWA) dan notifikasi promo (opsional).
- Dukungan bahasa Indonesia dan Inggris untuk halaman pembeli.
- Informasi jam proses operasional setiap hari pukul **07.00–23.00 WIB**.

## Teknologi

- React & TypeScript
- Vite & Tailwind CSS
- Firebase (Firestore & Authentication)
- Vercel (hosting & serverless API)

## Alur Pemesanan

1. Pelanggan memilih paket Robux atau nominal custom.
2. Sistem memvalidasi username Roblox dan menghitung harga/promo yang berlaku.
3. Pesanan dibuat dengan status awal `Pending`.
4. Pelanggan membayar lewat **QRIS**, lalu mengirim bukti pembayaran secara manual melalui WhatsApp admin.
5. Admin memeriksa **Order ID** dan bukti transfer sebelum mengubah status pesanan hingga `Completed`.

Jam proses pesanan setiap hari: **07.00–23.00 WIB**. Pesanan di luar jam tersebut diproses mulai pukul 07.00 WIB.

## Menjalankan Lokal

Prasyarat: **Node.js `>=24.12.0`** dan `npm`.

```bash
npm ci
cp .env.example .env.local
# Isi seluruh variabel lingkungan dengan konfigurasi project Anda sendiri
npm run dev
```

Server berjalan di `http://localhost:3000`.

### Skrip

```bash
npm run dev    # Jalankan server dev (Express + Vite)
npm run lint   # Cek TypeScript (tsc --noEmit)
npm test       # Jalankan unit test
npm run build  # Build produksi ke dist/
```

## Environment Variables

Salin `.env.example` dan atur variabel berikut sesuai environment Anda. Jangan pernah menyimpan nilai secret, API key privat, atau kredensial ke dalam repositori.

| Variabel | Wajib | Keterangan |
| --- | --- | --- |
| `VITE_SITE_URL` | Opsional | URL domain produksi (tanpa slash akhir) |
| `VITE_FIREBASE_API_KEY` | Ya (deploy eksternal) | Web API Key Firebase |
| `VITE_FIREBASE_AUTH_DOMAIN` | Opsional | Auth domain Firebase |
| `VITE_FIREBASE_PROJECT_ID` | Ya (deploy eksternal) | Project ID Firebase Anda |
| `VITE_FIREBASE_STORAGE_BUCKET` | Ya (deploy eksternal) | Storage bucket Firebase Anda |
| `VITE_FIREBASE_MESSAGING_SENDER_ID` | Ya (deploy eksternal) | Messaging Sender ID |
| `VITE_FIREBASE_APP_ID` | Ya (deploy eksternal) | Web App ID Firebase |
| `VITE_FIREBASE_DATABASE_ID` | Ya (deploy eksternal) | Database ID Firestore Anda |
| `VITE_FIREBASE_VAPID_KEY` | Opsional | Public VAPID key untuk Web Push |
| `VAPID_PUBLIC_KEY` | Opsional | Public VAPID key (server) |
| `VAPID_PRIVATE_KEY` | Opsional | Private VAPID key (server, rahasia) |
| `VAPID_SUBJECT` | Opsional | Kontak `mailto:` untuk Web Push |
| `FIREBASE_WEB_API_KEY` | Opsional | Web API key untuk verifikasi token di server |
| `ADMIN_BOOTSTRAP_EMAILS` | Opsional | Daftar email bootstrap admin dipisah koma (kosongkan bila dikelola lewat database) |

## Deploy

1. Pastikan seluruh environment variable produksi sudah dikonfigurasi di dashboard hosting (misalnya Vercel → Environment Variables).
2. Pastikan domain produksi terdaftar di daftar *Authorized domains* pada Firebase Authentication.
3. Deploy aturan dan indeks Firestore menggunakan Firebase CLI dengan project Anda sendiri:

```bash
npx firebase-tools deploy --only firestore:rules --project <PROJECT_ID>
npx firebase-tools deploy --only firestore:indexes --project <PROJECT_ID>
```

## Keamanan

- Jangan pernah commit file `.env`, `.env.local`, private key, token, atau kredensial layanan ke repositori.
- Validasi harga, promo, dan hak akses dilakukan di sisi server melalui aturan keamanan database dan endpoint backend.
- Data kontak pembeli dipisahkan dari tampilan publik dan dibatasi hanya untuk admin.
- Admin tidak pernah meminta password akun Roblox pelanggan.
