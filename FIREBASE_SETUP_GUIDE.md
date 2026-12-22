# Panduan Konfigurasi Firebase — ArmetStore

ArmetStore sudah terhubung ke project Firebase **`server-ba906`** menggunakan konfigurasi yang di-provision otomatis di `firebase-applet-config.json`.

## 1. Login Admin (Google & Email/Password)
- **Login Google** sudah aktif secara default dan dapat langsung digunakan di halaman `/admin`.
- Jika ingin menggunakan **Email & Password**:
  1. Buka [Firebase Console](https://console.firebase.google.com/project/server-ba906/authentication/providers)
  2. Pilih **Authentication → Sign-in method**
  3. Aktifkan **Email/Password**
  4. Tambahkan akun admin di tab **Users**, lalu daftarkan UID akun tersebut ke koleksi Firestore `admins/{uid}` dengan field:
     - `email`: email admin
     - `name`: nama admin
     - `role`: `"admin"`
     - `createdAt`: Timestamp saat ini

## 2. Koleksi Firestore yang Digunakan
- `admins`: Daftar UID admin yang terverifikasi.
- `products`: Paket Robux & harga real-time (100 – 500 Robux).
- `orders`: Data pesanan pelanggan (nomor WhatsApp disamarkan demi privasi).
- `orderPrivate`: Nomor WhatsApp lengkap pelanggan (hanya bisa dibaca admin).
- `notifications`: Notifikasi pesanan baru untuk admin dan perubahan status untuk pelanggan.
- `announcements`: Pengumuman toko real-time.
- `settings`: Dokumen singleton `settings/store` (nomor WhatsApp, link grup, status buka/tutup, info Midman Fee).

## 3. Keamanan & Validasi Harga
- `firestore.rules` memvalidasi setiap pembuatan pesanan di sisi server dengan membaca dokumen `products/{productId}` secara langsung (`get()`). Harga atau jumlah Robux yang dimanipulasi dari browser akan otomatis ditolak oleh Firestore.
- Nomor WhatsApp lengkap dipisahkan di koleksi `orderPrivate/{orderId}` sehingga tidak dapat di-scrape oleh publik.
- Pelanggan tidak memiliki izin `list` pada koleksi `orders`, hanya dapat mengecek pesanan tertentu melalui kode Order ID yang tepat.
- Pembuatan `order` + `orderPrivate` + `notification` dijalankan secara atomik dalam satu `writeBatch`.

## 4. Pengisian Paket Awal
Setelah login pertama kali di `/admin`, buka tab **Produk** lalu klik tombol **"Isi 5 Paket Awal"** untuk langsung memasukkan:
- 100 Robux = Rp14.500
- 200 Robux = Rp29.000
- 300 Robux = Rp43.500
- 400 Robux = Rp58.000
- 500 Robux = Rp72.500

## 5. Authorized Domains untuk Domain Produksi
Agar login Google Admin berjalan di domain baru:
1. Buka **Firebase Console → Authentication → Settings → Authorized domains**
2. Tambahkan:
   - `armetstoreeee.my.id`
   - `www.armetstoreeee.my.id`

## 6. Notifikasi Browser & FCM (Opsional)
ArmetStore sudah menyediakan notifikasi real-time di dalam aplikasi dan dukungan izin Web Notification browser. Untuk push notification latar belakang penuh (FCM), tambahkan Web Push Certificate VAPID key pada Firebase Console → Project Settings → Cloud Messaging, lalu isi `VITE_FIREBASE_VAPID_KEY` saat deploy mandiri.
