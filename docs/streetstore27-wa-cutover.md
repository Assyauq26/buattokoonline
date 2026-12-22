# Cutover operator WA recovery dan checkout tamu

Kandidat aplikasi tetap `82dffbb232b58c34cc9d910a0b4277f7c6d74fb8`. Image app,
tools dan OpenWA dibangun pada GitHub run `51006591076` dan sudah diuji migrasi pada
salinan backup VPS. Skrip ini merupakan operasi migrasi root yang terpisah dari
executor SSH app-only. Executor, persetujuan GitHub/OIDC dan guard Prisma app-only
tidak diubah atau diperluas.

## Prasyarat

- Host `VM-0-17-ubuntu`, instalasi streetstore27.id pada source `f146d391e40b...`.
- Backup/rehearsal terakhir belum lewat 24 jam, checksum migration dan image sama.
- Ketiga image pada digest manifest sudah ada; tidak ada pull atau build pada cutover.
- Minimal 6 GiB disk kosong, aplikasi/GoPay sehat dan WA masih terhubung.
- Helper rehearsal dan helper app-only yang sebelumnya dipasang harus cocok checksum.
- Git source, source baseline, migration inventory serta runtime environment diperiksa.

Unduh skrip `deploy/streetstore27-wa-cutover.py` dari commit ops yang telah direview,
periksa checksum dan pasang sebagai root-only executable. Pemeriksaan awal:

```bash
sudo python3 /usr/local/sbin/streetstore27-wa-cutover --check
```

Pemeriksaan tersebut menyiapkan source checkout privat dan memverifikasi seluruh
prasyarat. Ia tidak menghentikan layanan atau mengubah database produksi. Source
checkout bersih yang sama dapat dipakai saat apply:

```bash
sudo python3 /usr/local/sbin/streetstore27-wa-cutover --confirm 'MIGRATE STREETSTORE27'
```

## Urutan aktivasi

Skrip memakai operation lock yang sama. Ia menyimpan jurnal pemulihan, compose dan
metadata lama sebelum menghentikan maintenance timer, aplikasi, serta dua layanan
OpenWA. Database dan GoPay tetap hidup. Selama cutover website mengalami gangguan
singkat; proses memerlukan waktu backup dan pemulihan koneksi WA.

Backup segar database/media/config dibuat dan diuji pemulihannya setelah layanan
penulis dihentikan. Sesi OpenWA lengkap dan ledger SQLite disimpan dalam backup
privat; ledger GoPay disalin melalui SQLite backup API. Hash file tambahan dicatat.
Data volume tidak ditimpa saat pemulihan otomatis.

Tools image dibatasi RAM 256 MiB dan dipakai hanya untuk migration additive yang
sudah diuji. Sesudah migration, inventory/ledger, fingerprint baris tabel lama,
RLS dan akses role aplikasi diperiksa. Aplikasi kandidat mula-mula dijalankan dengan
flag fitur nonaktif. Image OpenWA baru memakai project, network, resource limit dan
volume yang sama melalui file compose efektif root-only:
`/etc/single-store/openwa/wa-release-compose.json`.

Setelah pairing WA yang sama melaporkan protokol recovery/checkout versi 1, flag
`STORE_WHATSAPP_RECOVERY_CHECKOUT_ENABLED=1` ditulis pada environment service app di
compose efektif, kemudian app direcreate. Nomor WA, token, env_file, GoPay, database,
proxy, media dan Clerk tidak diganti. Health publik/aplikasi, identitas WA, fingerprint
pembayaran dan container GoPay diperiksa sebelum source baseline dan version.json
diperbarui. Metadata versi tetap menyebut source aplikasi yang dibangun, bukan source
skrip operator. Sukses ditandai `WA_CUTOVER_SUCCESS <sha>`.

## Kegagalan dan pemulihan

Jika aktivasi gagal setelah layanan dihentikan, kode/compose lama dipulihkan. **Tidak
ada restore database otomatis, penghapusan tabel atau pengembalian ledger/sesi WA.**
Migration additive yang sudah selesai tetap disimpan dan inventory metadata mengikuti
ledger nyata. Jurnal mengharuskan review operator sebelum percobaan berikutnya.
Migration gagal/parsial tidak ditandai sukses dan tidak dibersihkan otomatis.

Jika SSH atau VPS terputus saat cutover, setelah koneksi pulih jalankan recovery jurnal:

```bash
sudo python3 /usr/local/sbin/streetstore27-wa-cutover --recover
```

Jangan mererun apply atau deploy app-only untuk melewati keadaan tersebut. Recovery
memulihkan kode dan melaporkan bahwa schema perlu direview. Pertahankan backup privat.
Setelah sukses, gunakan nomor pelanggan yang berbeda dari nomor pengirim toko untuk
uji link/reset password dan satu checkout tamu yang diizinkan. CI tidak menggantikan
pengujian penerimaan WhatsApp/pembayaran nyata tersebut.
