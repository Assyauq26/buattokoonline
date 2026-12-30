# StreetStore27: hasil penataan disk 30 Desember 2026

> Tahap backup maintenance berikutnya telah disetujui dan dijalankan; lihat
> [laporan backup segar](streetstore27-fresh-backup-20261230.md). Data restore
> lulus, runtime normal, tetapi durable-auth WhatsApp masih menjadi blocker.
> Tidak ada penghapusan backup tambahan pada tahap tersebut.

Selesai dalam lingkup izin pemindahan arsip, pembersihan terpilih dan kontrol
disk. Tidak merge, deploy aplikasi, migrasi, restart/recreate container/VPS,
memperbesar disk, menurunkan guard, atau memulai rilis. Kandidat tetap
`d234ff6489856b9836fe4088e2a7359a487f23be`; runtime tetap #87 / `edae42a`.

## Hasil aktual dan bukti

- Snapshot akhir `2026-12-30T03:14:53.245553+00:00`: disk fisik 40 GiB, root `/dev/vda2`, df 64%.
- Bebas **2830.777 → 13968.887 MiB**; kenaikan bersih **11138.109 MiB**
  (10.877 GiB). Angka dari df, bukan reclaimable Docker.
- Enam container mempunyai ID, image, start time, mount dan status yang sama.
  App/OpenWA/GoPay/DB healthy; worker/proxy running tanpa healthcheck.
- Metadata read-only DB: 40 migrasi selesai,
  0 belum selesai. DB 24321047 byte,
  media allocated 77373440 byte, konfigurasi 917504 byte.
- Tidak menghapus volume, DB, media pelanggan, pairing/session, ledger, secret
  atau konfigurasi aktif. Image turun 24 → 19. Cache tidak dihapus pada tahap ini.

| Kelompok tindakan | Bebas sebelum MiB | Bebas sesudah MiB | Perubahan aktual MiB |
| --- | ---: | ---: | ---: |
| image 1b95a3465f3e | 2828.430 | 4767.871 | 1939.441 |
| image 28e6dc174444 | 4767.867 | 6705.793 | 1937.926 |
| image 31f9ff9932f5 | 6705.793 | 8636.922 | 1931.129 |
| image a2c7f3ae8ef4 | 8636.922 | 11106.156 | 2469.234 |
| image fca420610e9d | 11106.152 | 12586.898 | 1480.746 |
| historical_backups | 12583.324 | 13144.965 | 561.641 |
| unreferenced_source_checkouts | 13144.961 | 13969.039 | 824.078 |

Perbedaan kecil antara penjumlahan tahap dengan kenaikan bersih awal–akhir
berasal dari aktivitas filesystem/log/DB yang tetap berjalan. Tindakan yang
mengubah host memakai global operation lock, verifikasi baseline, identitas
file/image, container termasuk stopped, serta pemeriksaan proses/fd/mmap.
Tidak ada force, prune massal atau penghapusan volume.

## Arsip lokal privat dan penghapusan VPS

Seluruh data ditransfer langsung melalui SSH host-key checking ke folder privat
Windows di luar repository/sync/public. Lokasi absolut dan inventaris lengkap
ada dalam hasil privat operator, tidak dicantumkan sebagai path Linux. ACL
hanya akun Windows ini dan SYSTEM; hanya satu drive fisik lokal tersedia.

Arsip `existing-vps-archives.tar`: 1920235520 byte,
SHA-256 `39bd38a8e60ed5e5f41f27caaae9ebc41ae59593594088db330d174d333a8ef3`. Cocok checksum stream pengirim/penerima,
47247 anggota dan seluruh hash file, 93 arsip di dalam,
32 manifest backup. **35/35 dump berhasil direstore di PostgreSQL
16 lokal terisolasi**, auth SCRAM, listen hanya loopback; setiap scratch DB
dibuang dan instance verifikasi sudah dihentikan. Isi data/secret/log restore
tidak dikirim ke GitHub atau artifact publik.

Setelah verifikasi dan scan dependensi diperbarui, 27 folder backup historis
(158 file) dan 19 checkout source tanpa pemanggil/referensi operasional
(24.935 file/symlink) dihapus berdasarkan manifest path/inode/ukuran/mtime/hash.
Tidak memakai recursive rm atau wildcard; file yang tak dikenal akan membuat
validasi/rmdir gagal. Detail tiap path ada di `DELETED-PATHS.csv` privat.

Lima backup yang masih dirujuk jurnal/helper, receipt client lama, backup commerce,
source yang masih dirujuk dan checkout integrity baseline #82 tetap di VPS.
Checksum seluruh baseline #82 diverifikasi lagi sesudah penghapusan sibling.
Arsip yang dipindahkan merupakan **backup historis existing**, bukan backup
konsisten terbaru keadaan produksi sekarang. Jangan restore DB/ledger/session
produksi otomatis dari arsip tersebut. Belum ada media lokal kedua untuk salinan
tambahan; karena itu backup terakhir dan jalur pemulihan penting tetap di VPS.

## Image yang benar-benar dihapus dari cache VPS

Kelima digest/source/platform/layer diverifikasi dari registry, lalu pull asli
lulus di [runner terpisah](https://github.com/Assyauq26/buattokoonline/actions/runs/52667675492).
Tidak ada container yang memakainya dan tidak ada job updater aktif.

- `sha256:1b95a3465f3e80aa43084e54e9b58c923c55c510b140d6e17fef16853c6fbc0c` → `ghcr.io/assyauq26/streetstore27-app@sha256:1b95a3465f3e80aa43084e54e9b58c923c55c510b140d6e17fef16853c6fbc0c`
- `sha256:28e6dc17444477ba0cc06f3de5977b85c54015fe2c8616d1e4c3bc7b177af3e9` → `ghcr.io/assyauq26/streetstore27-app@sha256:28e6dc17444477ba0cc06f3de5977b85c54015fe2c8616d1e4c3bc7b177af3e9`
- `sha256:31f9ff9932f5838690b960b5251ee0ff92d82e660dac440581a7e1488fcc67d4` → `ghcr.io/assyauq26/streetstore27-app@sha256:31f9ff9932f5838690b960b5251ee0ff92d82e660dac440581a7e1488fcc67d4`
- `sha256:a2c7f3ae8ef41fdc5384a1d1ffe5be0e85a86c2e436a648d76ca9db7c9f916da` → `ghcr.io/assyauq26/streetstore27-tools@sha256:a2c7f3ae8ef41fdc5384a1d1ffe5be0e85a86c2e436a648d76ca9db7c9f916da`
- `sha256:fca420610e9d4247aebf1853f15267b98946c50e81e1ce2fa0d7b3038a4e9d55` → `ghcr.io/assyauq26/streetstore27-openwa@sha256:fca420610e9d4247aebf1853f15267b98946c50e81e1ce2fa0d7b3038a4e9d55`

Histori #82/f146d/dac343 tetap di GHCR, disertai manifest/proof privat dan sidecar
`/etc/single-store/image-retention-20261230.json`. Sebelum memakai helper/jurnal
pemulihan kuno, image harus dipull ulang sesuai digest; jurnal historis tidak
ditulis ulang. Source #82 yang diperlukan checksum updater **tetap lokal**,
berbeda dari kebutuhan byte ketiga image Docker #82 yang sudah historis.

Set #87 app `5bbe38510fa1`, tools `43e94d162fea`, OpenWA/worker `ec6845e97e21`
dipertahankan lengkap. Ini set pemulihan rilis kandidat yang telah lulus
[rehearsal](https://github.com/Assyauq26/buattokoonline/actions/runs/52664223235)
kode #87 pada schema additive 41 migrasi dengan fixture bank/media tetap cocok.
Fallback itu terbatas sebelum traffic ST/refund baru; setelah state baru dipakai,
gunakan forward fix kompatibel, tanpa downgrade/restore data otomatis.

Image A `6e83026c2933` / `ca549056c7c9`, tools lokal `5fd6df8f0770`, semua GoPay
dan histori lain yang belum memenuhi gate tetap ada. Tidak ada Docker/Podman/WSL
lokal untuk uji `docker load`, sehingga image lokal yang tak terbukti dapat
dipull ulang tidak dihapus. Tidak perlu menambah risiko ini setelah target
kapasitas untuk skenario off-host tercapai. Image kandidat tidak dipull ke VPS;
pin/digest registry kandidat tidak diubah/dihapus.

## Retensi dan otomatisasi

**Sudah aktif:** helper `/usr/local/sbin/client-dark-jeans-upgrade` diganti
tombstone teruji exit 86. Hash asli cocok `f0f72dd...`; source asli disimpan
root-only non-executable di `/opt/single-store/retired-operations` dan lokal.
Receipt asli tidak berubah, sidecar `/etc/single-store/legacy-retirement.json`
mencatat lifecycle; guard tidak dilonggarkan.

`/usr/local/sbin/streetstore27-disk-maintenance` dan cron harian **03:17 waktu
server** sudah aktif. Peringatan 75%/85% dicatat lokal melalui logger dan JSONL,
tanpa mengirim pesan keluar. Cache allowlist hanya pkgcache.bin/srcpkgcache.bin
APT, minimal 7 hari sejak mtime/ctime, root-owned, regular single-link, lock paket
dan operation lock bebas, tanpa fd/mmap pengguna. Runtime harus sehat. Image
selalu **report-only**, termasuk proteksi container stopped, pin, GoPay serta
referensi konfigurasi/jurnal. Log milik monitor dibatasi 1 MiB + tiga arsip.

Monitor juga mencatat receipt backup off-host hilang/stale >3 hari; pemindahan
arsip historis ini sengaja tidak diakui sebagai backup produksi segar.

**Baru disiapkan:** tiga override logging per stack, JSON-file 10 MB × 3 file;
journald max 512 MB, runtime 128 MB, keep-free 1 GB, retention 14 hari. Belum
dipasang/direcreate/restart/vacuum. Logging container aktual tetap seperti awal.

`deploy/streetstore27-retention/offhost-backup-client.py` adalah client Windows
untuk backup baru sesudah izin fence penulis tersendiri. Semua komponen (dump DB,
media, config, volume WA dan ledger GoPay) di-stream ke folder lokal privat,
tanpa arsip tambahan di VPS. Tiap stream menolak receipt root-only yang tidak
fresh/tidak menyatakan semua penulis fenced. Receipt adalah attestation operator,
bukan bukti otomatis drain carrier/payment/WA; prosedur fence terkoordinasi harus
direview sebelum digunakan. Client tidak menghentikan penulis sendiri.

Client memeriksa ACL/disk lokal, kegagalan SSH, integritas arsip, SHA-256 dan
restore PostgreSQL 16. Hanya backup verified yang boleh masuk retensi lokal,
default 30, minimal dua. Retensi lokal opt-in; gagal transfer/verify tidak
menghapus backup sebelumnya dan tidak pernah menghapus backup VPS. Jika PC
mati client tidak bisa berjalan; ketiadaan receipt baru terlihat di laporan
harian VPS. Tidak memasang scheduler backup otomatis sekarang. Tes terarah:
**13 tes lokal lulus**, serta pull registry runner lulus. Client backup baru
diuji logika failure/retensi/guard; end-to-end backup produksi baru belum dijalankan.

## Kecukupan ruang rilis, belum izin rilis

Layer kandidat yang sudah tersedia tetap direferensikan image tersisa; nol
layer kandidat existing hilang akibat penghapusan. Tetap 16 layer baru,
compressed union 1.354,269 MiB, unpack tar 4.330,822 MiB × 120%, pertumbuhan
operasional 512 MiB, reserve **6.144 MiB tetap dijaga selama pekerjaan**.
DB/media/config kini sekitar 98 MiB; budget backup/scratch 512 MiB masing-masing
masih konservatif, harus diperiksa lagi saat eksekusi.

| Lokasi backup/rehearsal berikutnya | Target free MiB termasuk reserve | Free aktual MiB | Hasil |
| --- | ---: | ---: | --- |
| Keduanya di VPS | 14.232 | 13968.887 | Kurang **263.113 MiB** |
| Streaming/restore di mesin terpisah | 13.208 | 13968.887 | Sisa anggaran **760.887 MiB** |

Skenario off-host diperkirakan menyisakan 6904.887 MiB free setelah
pull/unpack/growth, termasuk reserve 6.144 MiB. Ini anggaran, bukan jaminan:
GC, allocation overhead dan pertumbuhan aktual harus diukur ulang. Jalur backup
generic lama yang menulis lokal tidak boleh memakai budget off-host.

Yang tersisa memerlukan tahap persetujuan baru: fence penulis dan backup produksi
segar/restore off-host, penerapan rotasi log yang perlu perubahan logging/recreate,
serta merge/migrasi/deploy rilis bila diminta. Disk lebih lega tidak mengizinkan
rilis otomatis. Penghapusan A tetap terhalang uji export/load lokal, bukan alasan
untuk menurunkan syarat verifikasi.

## Pemakaian client backup yang masih menunggu izin fence

Jalankan client dari Windows dengan folder privat yang ACL-nya protected hanya
untuk SID user saat ini dan SYSTEM, bukan folder repository/OneDrive. Parameter
`--pg-server-bin` menunjuk bin PostgreSQL 16 Windows yang berisi initdb/pg_ctl,
dan `--pg-client-bin` berisi pg_restore/psql 16. Semua argumen path Windows
berhenti di proses client lokal; tidak dikirim sebagai path tujuan Linux.

Client tanpa `--execute-approved-fenced-backup` selalu menolak tindakan.
Sesudah prosedur fence terkoordinasi disetujui dan diverifikasi, operator dapat
menerbitkan `/etc/single-store/offhost-backup-fence.json`, regular root-owned
0600, dengan `phase=backup_only`, `all_writers_fenced=true`, source SHA runtime
aktual dan expiry epoch maksimum 15 menit. Receipt tidak boleh dibuat hanya
untuk meloloskan guard. Tidak ada receipt tersebut yang dibuat pada tahap ini.

Contoh pemanggilan berikut merupakan bentuk parameter untuk review, belum
instruksi eksekusi sekarang:

```powershell
python deploy/streetstore27-retention/offhost-backup-client.py `
  --local-root "C:\PRIVATE_BACKUP_ROOT" `
  --pg-server-bin "C:\PG16_SERVER\bin" `
  --pg-client-bin "C:\PG16_CLIENTS\bin" `
  --execute-approved-fenced-backup
```

`backup-client-status.json` privat membedakan fase gagal dan tipe error tanpa
menuliskan SQL/data/token ke output. Exit SSH 255 dianggap koneksi tidak tersedia.
Retensi lokal tidak aktif kecuali opsi `--apply-local-retention --keep 30`
ditambahkan setelah kebijakan direview; minimal dua backup verified selalu
disimpan. Arsip historis tunggal hasil tahap ini tidak cocok pola `backup-*`
dan tidak menjadi sasaran retensi client tersebut.
