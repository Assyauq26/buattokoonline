# SMTP mandiri StreetStore27 (Brevo)

Opt-in khusus `APP_ORIGIN=https://streetstore27.id`. Tidak ada perubahan skema DB,
OTP, rate limit, atau QRIS. Mode ini mengabaikan token relay pusat lama; kegagalan
SMTP tidak pernah otomatis mengirim ulang lewat relay.

1. Operator membuat akun Brevo milik toko, autentikasi domain streetstore27.id
   menggunakan record DNS yang diberikan Brevo (jangan mengganti record website/MX),
   buat sender otp@streetstore27.id, lalu buat SMTP key khusus toko. Matikan click
   tracking untuk email reset password.
2. Simpan konfigurasi pada /etc/single-store/runtime.env (root-only 0600):
   STORE_MAIL_MODE=streetstore-smtp
   STREETSTORE_SMTP_USER=<login SMTP Brevo>
   STREETSTORE_SMTP_PASSWORD=<SMTP key, bukan API key>
   STREETSTORE_SMTP_FROM=otp@streetstore27.id
   STREETSTORE_SMTP_PORT=587
   Port 2525 (STARTTLS) dan 465 (implicit TLS) juga didukung. TLS dan sertifikat wajib.
   Jangan masukkan kredensial ke Git, log, browser, atau chat. Jangan ubah token relay
   lama sampai rollback tidak lagi diperlukan.
3. Periksa apakah environment Compose app menimpa nilai runtime.env. Jangan ubah
   konfigurasi QRIS yang aktif. Recreate hanya app dengan image kandidat yang
   telah diuji, tanpa build atau restart DB/gateway pada tahap konfigurasi.
4. Buka Pengaturan > Email & OTP. SMTP terhubung berarti autentikasi berhasil,
   bukan bukti delivery. Klik Kirim Email Test dan cek inbox/spam. Uji OTP registrasi
   customer dan reset akun yang berwenang. Jangan log isi email atau token.
5. Rollback: kembalikan konfigurasi runtime sebelumnya dan image app yang diketahui,
   tanpa menghapus data, ledger atau kredensial merchant. Deployment GitHub yang ada
   mengharuskan checkout QRIS off: rencanakan jeda checkout singkat yang disetujui
   dan pertahankan invoice/ledger serta konfigurasi binding saat cutover.

Tidak ada layanan SMTP yang dibuat atau diaktifkan otomatis oleh commit ini.
