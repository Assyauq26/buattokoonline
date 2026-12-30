# Login Google dengan Clerk

Integrasi memakai Clerk sebagai penyedia OpenID Connect (OIDC), dengan koneksi Google
di aplikasi Clerk khusus toko. Tombol Google pada login dan daftar mengarah ke halaman
autentikasi yang dihosting Clerk, kemudian kembali ke sesi pelanggan lokal StreetStore27.
Tidak memasang middleware Clerk pada seluruh toko, tidak mengganti sesi email/WhatsApp,
tidak menambah beban Chromium atau layanan baru di VPS, dan tidak memerlukan migrasi DB.

## 1. Buat aplikasi Clerk

1. Buka https://dashboard.clerk.com dan buat aplikasi khusus Street.id.
2. Aktifkan **Google** pada Social / SSO connections. Untuk alur khusus Google ini,
   gunakan Google sebagai satu-satunya metode masuk pada aplikasi Clerk tersebut.
   Metode email/password milik toko tetap berjalan di aplikasi toko sendiri.
3. Jangan wajibkan nomor telepon, username, atau atribut tambahan pada aplikasi Clerk.
4. Untuk produksi `streetstore27.id`, buat instance Production dan selesaikan konfigurasi
   domain/DNS yang ditampilkan Clerk. Jangan gunakan instance Development untuk pelanggan live.
5. Ikuti panduan Google production dari Clerk: buat OAuth client **Web application**
   di Google Cloud, siapkan consent screen dan pengguna/audience, kemudian salin
   **Authorized redirect URI yang ditampilkan Clerk** ke Google Cloud.
6. Simpan Google Client ID dan Google Client Secret di koneksi Google pada Clerk.
   URI Google ini milik Clerk, berbeda dari callback toko di langkah berikut.

## 2. Daftarkan toko sebagai OAuth client Clerk

Di **OAuth applications** pada dashboard Clerk:

- Buat aplikasi OAuth confidential (server-side client) untuk StreetStore27.
- Aktifkan authorization-code grant dan PKCE S256.
- Scopes: `openid`, `email`, `profile`.
- Redirect URI tepat: `https://streetstore27.id/api/v1/auth/google/callback`.
- Simpan **OAuth Client ID**, **OAuth Client Secret**, serta **issuer** dari discovery
  document instance tersebut. Issuer adalah origin HTTPS Clerk, tanpa path atau query.
- Gunakan autentikasi token endpoint `client_secret_basic`.

Yang dipasang di VPS adalah kredensial **OAuth application** ini, bukan Publishable Key
`pk_...`, bukan Secret API Key `sk_...`, dan bukan Google Client Secret.

## 3. Pasang konfigurasi sebelum deployment versi ini

Edit file environment yang sudah dipakai aplikasi:

```bash
sudoedit /etc/single-store/runtime.env
```

Tambahkan satu kali dan ganti seluruh placeholder (jangan kirim nilai rahasia melalui chat):

```dotenv
CLERK_GOOGLE_ENABLED=true
CLERK_ISSUER=https://ISI-ISSUER-CLERK
CLERK_OAUTH_CLIENT_ID=ISI-OAUTH-CLIENT-ID
CLERK_OAUTH_CLIENT_SECRET=ISI-OAUTH-CLIENT-SECRET
```

`APP_ORIGIN=https://streetstore27.id` dan `JWT_SECRET` yang sudah ada tetap dipakai.
Jangan mengubah JWT_SECRET, jangan menimpa runtime.env, dan jangan menambah prefiks
`NEXT_PUBLIC_` pada rahasia. Pastikan runtime.env tetap hanya dapat dibaca root.
Deploy kandidat yang CI-nya hijau melalui workflow image-pull yang sudah terpasang.
Konfigurasi dibaca saat runtime; tidak perlu membangun image dengan kredensial.
Tidak perlu memperbarui OpenWA atau GoPay.

Sebelum variabel lengkap dan benar, tombol Google tetap nonaktif dengan keterangan
“Login Google belum dikonfigurasi”. Variabel environment baru berlaku ketika container
aplikasi dibuat ulang melalui deployment; `docker restart` saja tidak membaca ulang env_file.
Jangan menjalankan Compose dengan satu file default karena dapat memilih image lama;
gunakan mekanisme deployment yang mempertahankan konfigurasi efektif saat ini.

## 4. Uji setelah konfigurasi dan deployment

1. Buka `/login` melalui tab privat. Pastikan kolom email/password tetap berfungsi.
2. Klik ikon Google. Selesaikan Google melalui Clerk dan kembali ke toko.
3. Akun Google baru mendapatkan role **Customer**, profil pelanggan, cart, dan wishlist.
4. Logout dari toko, lalu uji login Google lagi. Pastikan pesanan/cart tetap pada akun sama.
5. Uji batal di Clerk, callback kedaluwarsa, serta tombol Google di `/register` dan `/register/email`.
6. Pastikan seller/admin tetap memakai login sebelumnya. Sesi Google tidak memberikan role admin.

## Batas akun lama

Identitas lokal diikat secara stabil ke pasangan issuer dan subject Clerk, bukan
dipilih ulang dari email pada setiap login. Email harus terverifikasi oleh Clerk.
Jika email Google sudah digunakan akun lokal yang dibuat sebelumnya, login Google
ditolak dan pengguna diminta memakai email/WhatsApp sebelumnya. Integrasi ini **tidak
menggabungkan atau menautkan akun lama otomatis**. Jangan menghapus akun/pesanan lama
untuk melewati konflik ini. Penautan eksplisit akun lama belum termasuk rilis ini.
Perubahan email di Clerk tidak memindahkan kepemilikan data pelanggan lokal.

Sesi Google yang dibatalkan/kedaluwarsa tidak menerbitkan sesi toko. State, nonce,
PKCE, ID-token signature, issuer, audience, subject UserInfo, dan bukti cookie browser
divalidasi menggunakan openid-client dan jose. Callback dikonsumsi satu kali melalui
counter PostgreSQL dan cookie dibersihkan pada semua hasil. Token/kode/rahasia tidak
dimasukkan ke URL error aplikasi, log, audit metadata, atau penyimpanan browser.

## Dokumentasi resmi

- https://clerk.com/docs/guides/configure/auth-strategies/social-connections/google
- https://clerk.com/docs/guides/configure/auth-strategies/oauth/single-sign-on
- https://github.com/panva/openid-client

Pengujian lokal memakai mock provider dan browser; koneksi Google produksi harus diuji
setelah aplikasi Clerk dan kredensial nyata dikonfigurasi oleh pemilik toko.
