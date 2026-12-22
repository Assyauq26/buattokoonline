# Melanjutkan aktivasi setelah migrasi WA selesai

Pada percobaan cutover pertama database telah selesai dimigrasikan, sementara kode
lama berhasil dipulihkan. Jangan mengulang migrasi, menghapus tabel, mengubah ledger
Prisma atau mengosongkan jurnal untuk melewati guard.

Skrip `deploy/streetstore27-wa-resume.py` hanya menerima keadaan tersebut: jurnal
`rolled_back_schema_review` dengan `schema_retained: true`, tidak ada migrasi gagal,
source aplikasi lama tetap `f146d391e40b...`, dan inventory metadata/database/source
kandidat sama persis. RLS dan akses tabel baru juga diperiksa. Image serta source
aplikasi tetap kandidat yang dibangun pada run `51006591076`.

Skrip membutuhkan cutover helper asli dengan checksum yang sama. Tidak ada perintah
migrasi, grant, restore database, rebuild atau pull image di jalur resume.

Pemeriksaan tanpa perubahan layanan:

```bash
sudo python3 /usr/local/sbin/streetstore27-wa-resume --check
```

Melanjutkan aktivasi yang sudah diizinkan:

```bash
sudo python3 /usr/local/sbin/streetstore27-wa-resume --confirm 'RESUME STREETSTORE27'
```

Aplikasi lama tetap hidup ketika OpenWA kandidat dijalankan. Seluruh identitas volume
serta mode read-only mount dibandingkan dengan sebelumnya. Pasangan WA, token dan
installation scope yang sama harus berstatus ready dan melaporkan protokol versi 1.
Hanya setelah pemeriksaan tersebut lulus, aplikasi kandidat dengan flag fitur aktif
direcreate. Kesehatan publik/aplikasi, pembayaran dan identitas container GoPay diperiksa
sebelum source baseline dan metadata diperbarui.

Jika gagal sebelum app diganti, hanya OpenWA lama dipulihkan; app lama tetap hidup.
Jika gagal setelah app diganti, mekanisme pemulihan kode cutover sebelumnya dipakai.
Tidak ada restore data atau downgrade schema. Jurnal awal disimpan dan jurnal resume
mencatat tahap, kode kegagalan, status/health/OOM container dan hasil probe WA tanpa
nomor telepon, token, QR atau payload pesan. Sukses tetap ditandai
`WA_CUTOVER_SUCCESS 82dffbb232b58c34cc9d910a0b4277f7c6d74fb8`.

Jika koneksi terputus atau muncul `recovery_requires_operator`, pertahankan kedua
jurnal dan gunakan recovery cutover yang sudah tersedia setelah review operator;
jangan menjalankan kembali apply/migrasi atau memodifikasi status jurnal secara manual.

## Pairing saat image baru berjalan

Probe mengenali status provider `qr_ready`, `authenticating` dan `disconnecting`.
Status tersebut tidak pernah dianggap terhubung dan tidak dapat meloloskan aktivasi.
Saat `WA_RESUME_ACTION SCAN_QR_IN_STORE_SETTINGS` muncul, pemilik membuka Pengaturan
→ Integrasi WhatsApp pada aplikasi yang masih hidup, menekan **Periksa status** agar
status lama pada halaman diperbarui, lalu memindai QR dari nomor pengirim toko. QR hanya ditampilkan di dashboard pemilik, tidak di terminal/jurnal.

Jendela tunggu default 300 detik; `--pairing-seconds` hanya menerima 90–600 detik.
Pairing tetap memerlukan status ready, identitas pasangan yang sama, dan protokol 1.
Probe dicetak saat status berubah atau setiap 30 detik agar tidak membanjiri terminal.
Jika tidak selesai, layanan lama dipulihkan seperti sebelumnya.
