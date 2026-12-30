# Kandidat QRIS GoPay StreetStore27

Source adalah [KamarCoding 066eb96b32e3601b30257b6f6fbac3e8480f11b6](https://github.com/Assyauq26/kamarcoding/tree/066eb96b32e3601b30257b6f6fbac3e8480f11b6), sebelum PR #1. Gateway mempertahankan SDK QrisMerchantID yang dipin, OTP, sesi Fernet, invoice QRIS dengan kode unik, SQLite ledger, dan outbox bertanda tangan. Kode baru membaca refund dan menandai transaksi yang terlambat atau ambigu untuk pemeriksaan. Aplikasi hanya mengambil snapshot invoice dari gateway internal dan menjalankan settlement PostgreSQL yang sudah digunakan untuk stok serta pesanan.

## Persiapan operator

1. Cocokkan domain `streetstore27.id`, IP `43.173.20.10`, versi terpasang v1.9.3 dan SHA awal `38ddcc6ed86e0414a2d22c3f43343a2ba951be8a`. Uji migrasi pada restore terpisah. Siapkan backup database, media, konfigurasi dan image sebelum cutover. Pertahankan Caddy, jaringan database dan volume toko.
2. Siapkan file `/etc/single-store/streetstore27-gopay-gateway.env` dengan izin root 0600. Isi `SITE_URL=https://streetstore27.id`, `GATEWAY_DB_PATH=/data/gateway.sqlite3`, `GATEWAY_API_KEY`, `GATEWAY_WEBHOOK_SECRET`, dan `GATEWAY_ENCRYPTION_KEY`. Buat API key dan HMAC key berbeda. Fernet key harus tetap sama selama umur ledger. Gunakan kredensial dan volume baru khusus StreetStore27.
3. Tambahkan pada runtime app StreetStore27 `STREETSTORE_GOPAY_API_KEY` dan `STREETSTORE_GOPAY_WEBHOOK_KEY` yang cocok dengan gateway. Simpan pada konfigurasi rahasia, bukan source. Aplikasi memakai DNS Docker `streetstore-gopay`. Compose terhubung ke `single-store_web`; tidak mempublikasikan port gateway. Callback HMAC menuju `/api/v1/payments/streetstore-gopay/webhook` di HTTPS toko.
4. Setelah CI dan restore lulus, pasang migrasi dan kandidat app dengan checkout GoPay dalam keadaan off. Jalankan sidecar dengan Compose di folder ini. Buka **Pengaturan → Metode Pembayaran → Kelola QRIS GoPay** unggah QRIS statis, lalu ikuti OTP pemilik dan pilih merchant yang ditampilkan akun. Dashboard menyimpan payload QRIS dan identitas merchant di PostgreSQL. Sesi tetap terenkripsi di gateway. Perubahan QRIS menjeda checkout sampai pasangan baru diverifikasi.
5. Konfirmasi nilai `gross_amount`, mata uang, waktu, ID merchant, dan identitas transaksi/refund dari feed SDK dengan catatan merchant yang disamarkan. Cocokkan kepemilikan QRIS dan akun di portal merchant, kemudian gunakan referensi yang ditampilkan di dashboard sebagai `STREETSTORE_GOPAY_APPROVED_BINDING`. Referensi baru diperlukan setelah QRIS atau merchant berubah. Setelah satuannya terbukti, operator menetapkan `GOPAY_AMOUNT_UNIT_VERIFIED=idr-minor-100` di gateway. Untuk satu transaksi kecil yang diizinkan, set `STREETSTORE_GOPAY_CHECKOUT=pilot` dan isi `STREETSTORE_GOPAY_PILOT_USER_ID` dengan ID pembeli uji saja. Aktifkan melalui panel. Cocokkan dana masuk, nominal QRIS termasuk kode unik, status pesanan, dan satu pengurangan stok.
6. Untuk checkout publik, operator perlu `STREETSTORE_GOPAY_CHECKOUT=live`, `STREETSTORE_GOPAY_REAL_PAYMENT_VERIFIED=true`, `STREETSTORE_GOPAY_REAL_PAYMENT_BINDING` yang sesuai dengan referensi konfigurasi yang diuji, dan persetujuan aktif seller di panel. Snapshot pesanan menyimpan total produk, voucher, dan ongkir. QRIS memuat tambahan Rp1–999 yang ditampilkan sebelum pembeli membayar.

Rollback aplikasi memakai image dan konfigurasi sebelumnya. Matikan checkout GoPay dan periksa invoice aktif serta settlement tertunda sebelum rollback. Pertahankan tabel baru, ledger, serta kunci Fernet untuk rekonsiliasi. Backup ledger yang aktif melalui SQLite online backup. Jangan menimpa ledger aktif atau menghapus volume.

## Onboarding merchant dan pemeriksaan nominal

Login OTP dan pemilihan merchant membuktikan akses ke akun yang dipilih.
Konfirmasi pemilik atas QRIS tersimpan wajib diberikan pada tahap koneksi.
Nama tampilan QRIS tidak harus identik dengan nama akun; koneksi tidak lagi
membutuhkan environment override nama. Persetujuan tersebut bukan bukti
independen bahwa QRIS menerima dana pada akun yang sama.

Persetujuan operator atas binding QRIS/merchant, satuan nominal dan pilot/live
tetap diperlukan sebelum checkout. Dashboard menyediakan pemeriksaan sampel
QRIS settlement dari maksimum 50 baris dalam 30 hari, hanya untuk pasangan
merchant/QRIS yang terhubung. Tidak ada token, ID transaksi, atau data pembayar
dikirim ke browser. Nilai mentah dan waktu membantu membandingkan dengan
riwayat merchant resmi; hasil kosong bukan bukti satuan nominal.

## Peluncuran publik dengan persetujuan operator sebelum uji end-to-end

Jika pemilik secara eksplisit memilih membuka checkout tanpa transaksi uji sebelumnya, operator dapat memakai `STREETSTORE_GOPAY_CHECKOUT=live` dengan `STREETSTORE_GOPAY_UNTESTED_LIVE_BINDING` yang sama persis dengan `STREETSTORE_GOPAY_APPROVED_BINDING` dan pasangan QR/merchant saat ini. Tetap verifikasi kepemilikan QRIS, satuan nominal, dan koneksi gateway. Biarkan `STREETSTORE_GOPAY_REAL_PAYMENT_VERIFIED=false` sampai pembayaran end-to-end benar-benar diamati. Peringatan di dashboard dan audit aktivasi membedakan peluncuran ini dari uji yang sudah lulus. Pantau pembayaran pertama secara langsung; hentikan checkout jika dana, pesanan, atau stok tidak cocok. Jangan mengubah aturan settlement, invoice, atau ledger. Setelah pembayaran pertama terverifikasi, gunakan flag dan binding verifikasi normal, lalu hapus pengakuan untested. Workflow deploy yang ada masih mengharuskan checkout off; nonaktifkan dahulu dengan prosedur operator yang sesuai sebelum deploy berikutnya.
