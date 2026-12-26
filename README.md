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
