# Pemulihan WA dan checkout tamu

## Perilaku pelanggan

- **Lupa password:** `/forgot-password` menerima email atau nomor akun, mengirim OTP
  empat digit hanya ke `WhatsAppIdentity` pelanggan yang telah diverifikasi, memvalidasi
  OTP, lalu menampilkan password baru dan konfirmasinya. Selesai reset, semua sesi lama
  dicabut dan pelanggan kembali masuk. Password akun Google/Clerk sendiri tidak diubah.
- **Akun email/Google:** pengguna harus sudah login untuk menautkan WA pada
  `/account/security`. Penautan juga memakai OTP empat digit; tidak meminta password
  fiktif dari akun yang dibuat melalui Google. Kontak telepon biasa bukan bukti kepemilikan.
- Akun tanpa WA tertaut menerima pesan pemulihan generik dan tidak menerima OTP ke
  nomor baru yang diketik. Pengguna harus menautkan WA saat masih dapat masuk.
  Ketika fitur aktif, jalur pemulihan email customer lama ditutup; pemulihan seller/admin
  tetap melalui jalur operator yang terpisah.
- **Checkout tamu:** tambah keranjang/Beli Sekarang dapat dilakukan tanpa akun atau
  cookie login. Cookie tamu hanya memberi akses ke keranjang dan transaksi milik
  browser tersebut; tidak membuka pengaturan akun atau akun lain dengan nomor sama.
- Tombol checkout berubah menjadi **Lanjut**. Halaman berikutnya meminta pelanggan
  mengirim pesan melalui tombol **Verifikasi WhatsApp**. Pesan berisi nomor pesanan
  yang disiapkan server dan kode delapan karakter. Pengirim WA yang sebenarnya, kode,
  nomor pesanan, toko penerima, browser dan pemilik checkout harus cocok.
- Setelah pesan cocok, server memeriksa kembali harga/stok/ongkir/kupon, membuat
  pesanan secara idempotent, lalu membuka pembayaran yang dipilih, termasuk QRIS.
  Membuka WA atau menekan tombol saja tidak membuat pesanan maupun pembayaran.
- Kupon yang dibatasi per akun tetap membutuhkan akun; membuat browser tamu baru
  tidak memberi jatah kupon akun yang baru. Kupon umum tetap memakai perhitungan lama.

## Penyimpanan dan batas

Migration additive `20261222040000_wa_recovery_guest_checkout` menambah tabel privat
`StoreVerification`, FK opsional ke User, indeks expiry/user-purpose, dan RLS default-deny.
Tidak mengubah Order, Payment, inventori, atau data pelanggan yang sudah ada.
Runtime database memerlukan hak table baru melalui grant/default privileges yang
memang dimiliki installer; jangan mematikan RLS untuk melewati kegagalan konfigurasi.

- OTP dikirim melalui layanan OpenWA VPS yang sudah dipasangkan. Kode disimpan sebagai
  keyed digest pada ledger privat layanan, berlaku tiga menit, dibatasi lima salah kode,
  cooldown pengiriman dan kuota lintas browser/pengiriman.
- OTP benar memberikan akses reset selama lima menit. Perubahan identitas/sesi akun
  selama proses membuat challenge lama tidak dapat mengganti password.
- Konfirmasi pesanan menunggu pesan masuk sampai sepuluh menit. Kode/order pesanan
  lain, forward, grup, pesan sendiri, identitas LID yang belum terselesaikan, serta
  penerima yang salah tidak dapat meloloskan verifikasi.
- Browser proof hanya berada di cookie Secure/HttpOnly. Database menyimpan hash-nya.
  Draft berisi snapshot checkout privat dan tidak dikirim sebagai response polling.
- Akses tamu berlaku maksimal tujuh hari pada browser yang sama. Membersihkan cookie
  menghilangkan akses tamu; nomor pesanan di URL bukan credential. Data pesanan tidak
  dipindah otomatis ke akun lain yang kebetulan memakai nomor WA yang sama.
- Record verifikasi/draft yang expiry-nya telah lewat satu hari dibersihkan bertahap,
  maksimal 500 record per giliran cleanup autentikasi. Pesanan dan User tidak dihapus.

## Pengujian

Unit tests mencakup form OTP empat digit, password tidak cocok, payload checkout yang
berubah, tidak ada order sebelum konfirmasi, receipt nomor pesanan lain, dan polling
ulang tanpa duplikasi. Service tests memakai SQLite nyata dan provider sintetis untuk
pengirim/referensi/kode/purpose, restart, expiry, replay, dan invalidasi.

Database tests `app/tests/database/wa-recovery-guest.test.ts` hanya menerima database
loopback `management_v130_test`: reset bersamaan, sesi lama, penautan, konflik pemilik,
cookie tamu lintas browser, tidak ada reservasi sebelum proof, dan satu order/reservasi
setelah proof. Browser evidence menambahkan viewport 390/1280 untuk OTP, password baru,
dan konfirmasi checkout. Tidak melakukan pengiriman WhatsApp atau pembayaran nyata.

## Rencana rilis operator

Rilis ini **bukan app-only**: ada migrasi Prisma dan penambahan kolom SQLite `reference`
pada ledger OpenWA. Workflow `deploy-streetstore27.yml` yang sekarang sengaja menolak
perubahan Prisma. Jangan rerun berulang, memodifikasi ledger Prisma secara manual,
atau melonggarkan guard deployment untuk melewatinya.

1. CI aplikasi (termasuk database/browser) dan tes OpenWA harus lulus pada SHA kandidat.
2. Periksa kapasitas VPS serta backup database/media/config. Buat backup dan jalankan
   `updater.verify_backup` seperti prosedur backup toko yang telah dipakai sebelumnya.
   Simpan image aplikasi dan OpenWA sebelumnya beserta konfigurasi efektifnya.
3. Build image aplikasi dan migration-tools kandidat **di GitHub**, pin digest dan
   source SHA. Jangan kembali membangun Next.js/Chromium di VPS 2 GiB.
4. Uji migration pada salinan pemulihan backup; pastikan runtime role dapat membaca
   tabel baru, fingerprint/migration inventory benar, dan semua tabel lama tetap utuh.
5. Melalui rilis migrasi operator yang direview, jalankan migration dengan tools image
   kandidat dan grant runtime bawaan installer, lalu aktifkan aplikasi yang cocok
   dengan schema tersebut. Pertahankan mode checkout live serta konfigurasi/proxy toko.
   Prosedur app-only biasa belum cukup untuk tahap ini.
6. Update OpenWA ke kandidat yang sama. Perubahan layanan hanya `service.mjs`; provider,
   paket, worker, session volume dan pairing tetap dipakai. Image overlay kecil dapat
   dipakai setelah pemeriksaan diff; tidak perlu apt/npm/browser rebuild pada VPS.
   Backup ledger harus dilakukan saat pemilik SQLite dihentikan atau dengan SQLite
   backup API, bukan menyalin file sqlite aktif tanpa WAL.
7. Verifikasi service `session/status` privat melaporkan `recoveryCheckoutVersion: 1`
   dan pasangan WA berstatus ready. Jangan mencetak token, QR, OTP atau payload pesan.
8. Baru aktifkan `STORE_WHATSAPP_RECOVERY_CHECKOUT_ENABLED=1` di runtime environment
   aplikasi. Pertahankan pengaturan OpenWA yang telah ada:
   `STORE_WHATSAPP_ENABLED=1`, `STORE_WHATSAPP_AUTH_ENABLED=1`, URL/token mount dan tenant.
   Recreate aplikasi melalui konfigurasi efektif yang telah direview; restart container
   saja tidak memuat ulang env_file. Tidak diperlukan perubahan GoPay maupun Clerk.
9. Uji manual memakai nomor pelanggan yang berbeda dari nomor pengirim toko: link,
   reset benar/salah/expired, tamu Beli Sekarang/keranjang, kirim pesan salah nomor/kode,
   lalu satu transaksi pembayaran yang diizinkan pemilik toko.

Flag default nonaktif menjaga perilaku produksi sampai migrasi dan layanan siap.
Saat flag aktif, putusnya OpenWA tidak mengubah aturan menjadi checkout tanpa bukti;
keranjang serta akses pembayaran tamu yang sudah terverifikasi tetap memakai cookie
browser, sementara verifikasi baru menunggu layanan pulih.

Rollback harus menjaga database, histori pesanan dan ledger yang sudah bertambah.
Schema ini additive, tetapi aplikasi lama tidak mengenal akses tamu: siapkan layanan
pelanggan untuk transaksi tamu jika rollback aplikasi diperlukan. Jangan menurunkan
database produksi otomatis atau menghapus sesi/pesanan demi melewati masalah rilis.
