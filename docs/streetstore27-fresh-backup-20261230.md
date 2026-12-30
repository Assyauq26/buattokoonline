# StreetStore27 — backup segar dan restore lokal 30 Desember 2026

Backup data segar dan restore PostgreSQL **lulus**; layanan kembali normal.
**Rilis tetap diblokir oleh durabilitas session WA dan belum disetujui.**
Runtime tetap #87 `edae42a1ca74fad2783521ec6feadc40a3fc724d`; PR #89 tetap draft
pada kandidat `d234ff6489856b9836fe4088e2a7359a487f23be`. Digest app/tools/OpenWA
tidak berubah. Tidak merge, migrasi produksi, deploy/penggantian image, recreate,
perubahan logging atau kapasitas, penghapusan backup tambahan, maupun transaksi/
order/refund/pesan uji nyata.

## Window dan pemulihan layanan

- Maintenance ingress HTTP: **2026-12-30T03:43:11.386989+00:00 → 2026-12-30T03:44:30.394906+00:00**,
  **79.008 detik**. Ini durasi web/API 503, bukan klaim durasi gangguan WA.
- Snapshot diterima durable di komputer lokal: 2026-12-30T03:44:13.719739+00:00.
  Pemulihan layanan dimulai segera, sebelum restore lokal.
- Operation lock dipegang sepanjang fence/snapshot/pemulihan. Timer watchdog
  independen disiapkan sebelum maintenance; setelah pemulihan tidak ada timer
  tertinggal. Salinan konfigurasi proxy runtime dipulihkan; Caddyfile/env/version
  existing tetap berhash sama. Reload proxy tidak recreate/restart container.
- State awal dicatat. Timer maintenance aktif/waiting, updater aktif dengan
  RuntimeDirectoryPreserve=yes. Agent BTOS sudah activating/auto-restart sebelum
  window; dihentikan sementara lalu dikembalikan ke kondisi semula, tanpa mencoba
  memperbaiki masalah agent itu di luar cakupan.
- Ingress difence host-specific 503, timer/updater/agent dihentikan, worker WA
  dihentikan, request app/carrier didrain, kemudian app dan OpenWA dihentikan
  graceful. Tidak ada request J&T PREPARED/DISPATCHED/UNKNOWN atau client DB lain
  tersisa sebelum snapshot. Tidak ada migration/reset/seed.
- DB, GoPay dan proxy tetap berjalan, **start time ketiganya tidak berubah**.
  App/worker/OpenWA di-start pada **container dan image yang sama**. Unit/timer
  dikembalikan sesuai state awal. Health app/DB/OpenWA/GoPay sehat, worker running.
- WA sempat `qr_ready` setelah start. Pengguna memindai QR melalui dashboard
  memakai nomor pengirim yang sama; pada verifikasi akhir 2026-12-30T03:59:52.553395+00:00,
  status **ready** dan paired identity cocok. Tidak memanggil disconnect/logout,
  menghapus session, atau mengirim pesan uji untuk memulihkannya.

## Komponen dan konsistensi

Backup `Fresh-20261230T034308Z` benar-benar berada pada komputer Windows lokal dalam folder
privat operator di luar repository/sync/public. ACL hanya user Windows ini dan
SYSTEM; lokasi absolut ada di inventaris privat, tidak diperlakukan sebagai
path Linux. Transfer pinned SSH host-key checking, framing/chunk checksum dan
fsync penerima sebelum ACK. Tidak membuat arsip besar sementara di VPS. Snapshot
SQLite kecil dibuat via backup API di tmpfs `/run`, dinormalisasi DELETE mode,
di-stream, lalu temporary snapshot dibersihkan; sumber GoPay tidak diubah.

| Komponen | Byte | SHA-256 |
| --- | ---: | --- |
| `database.dump` | 890401 | `fccd305e783c833d797701e859ef831bec19c094046dc9078270563b3aa64cc8` |
| `media.tar.gz` | 72086993 | `69188585f82bc89959c79c7f4d82b89071a5bab082804910ab1d2c50e4512ac7` |
| `configuration.tar.gz` | 320960 | `7d84cecc996a3b1327783a14f324182f55f305c277f0f99d0bd8eea3db920368` |
| `openwa-data.tar.gz` | 5241 | `b0b172e0b3469c3fb9a08ab36ef02a3b39537253ddf92784f18188284ccad636` |
| `gopay-ledger.sqlite3` | 73728 | `f02b1a2e28810a4e8bdb463d588807f81c61fc6b53fb864212c73597beb9b716` |
| `openwa-ledger.sqlite3` | 57344 | `70b2ef3bebbffd6a5738a543ea1f837688a6cde383c13f481ef7a83baa3b0929` |
| `updater-state.sqlite3` | 53248 | `b1ae5b9124802ad340fb99f66a3c2f4ac0fbc35d57951a9a750b01b209bb9dbc` |
| `recovery-metadata.tar.gz` | 8623926 | `641ac01e55b1e7b029c9c878d5ef3db96bfdfa50513fac850504dbcdcc1c0952` |

Manifest **`a2f3225351f259e95bb19224bf305c48fad3e4e4bca46f140cff82d5cff2f8dc`**, total semua komponen + manifest
**82,491,157 byte (78.670 MiB)**. Manifest menyimpan hash file, metadata
recovery dan fingerprint secara privat; tidak diunggah bersama data ke GitHub.

PostgreSQL tidak berubah selama fence (fingerprint seluruh tabel sebelum/sesudah
capture cocok). Media/config/volume WA dicopy saat penulis dihentikan. GoPay
tetap polling normal; ledger diambil pada satu titik konsisten independen di
dalam window melalui **SQLite online backup API**, bukan copy database/WAL live.
Ledger OpenWA dan state updater juga memiliki snapshot SQLite terpisah.
Metadata recovery mencakup compose, konfigurasi runtime asli, environment
container secara privat, kode operator dan source yang dibutuhkan integrity
baseline updater. Config asli, bukan route maintenance, menjadi bahan recovery.

## Verifikasi lokal

- Seluruh checksum dan panjang stream cocok; **1.682 anggota arsip** diverifikasi
  metadata/integritas/hash tanpa menampilkan customer data/secret/rekening.
- **3 snapshot SQLite** lulus integrity_check dan fingerprint seluruh tabel.
- Dump direstore ke **PostgreSQL 16 lokal terisolasi**, loopback-only, auth SCRAM.
  **96 fingerprint tabel publik** dan **40 ledger migrasi beserta checksum** cocok
  snapshot. Tidak hanya membandingkan jumlah row atau beberapa sampel.
- Schema ekuivalen. Ada empat perbedaan representasi CHECK array varchar→text
  pada FlashSaleCampaign/JntIntegration/JntL3Mapping/JntShipmentRequest. Hash schema
  raw yang berbeda tidak diabaikan: definisi snapshot masing-masing diparse
  PostgreSQL 16 pada tabel **lokal kosong** bertipe sama; hasil deparse cocok
  persis dengan restore. Kolom/index/enum/policy/constraint lain identik. DDL ini
  hanya di scratch lokal dan di-rollback; tidak dijalankan terhadap produksi.
- Restore menggunakan --no-owner/--no-acl dengan role lokal; ini bukti pemulihan
  data/schema, bukan boot/rehearsal seluruh aplikasi atau bukti role runtime
  kandidat. Instance verifikasi **sudah dihentikan**, port 55693 tidak listening.
- Footprint file cluster pengujian lokal sekitar 75.044 MiB.
  Backup tetap tersimpan terverifikasi. Tidak menghapus backup sebelumnya.

## Blocker session WA yang ditemukan

Snapshot volume WA konsisten tetapi hanya berisi ledger/connect dan direktori
sessions kosong: **tidak ada capsule autentikasi `.data.json` yang dapat
dipulihkan**. Log `session_checkpoint_save_failed` dengan kode
**INCOMPLETE_NATIVE_IDENTITY** sudah tercatat sebelum window (79 kejadian dalam
interval log yang diperiksa), dan masih terjadi sesudah pairing manual.
`userDataDir` diabaikan oleh compact authentication SDK yang dipin. Status ready
dan nomor cocok **tidak membuktikan** session dapat pulih sesudah restart.

Karena itu:

1. Backup data/ledger/config valid; **backup autentikasi untuk pemulihan WA tanpa
   scan QR belum dapat dinyatakan lengkap**. Pemulihan WA saat ini terbukti
   dengan bantuan pengguna, bukan pemulihan session otomatis.
2. Jangan melakukan stop/restart/recreate WA lagi untuk sekadar smoke test.
   Provider dan package-lock auth pada kandidat identik dengan #87, sehingga
   masalah ini juga relevan untuk rencana release #89.
3. Perlu perbaikan durabilitas checkpoint yang direview dan uji simpan→restore
   yang mempertahankan paired identity. Belum diizinkan memperbaiki SDK/image
   atau mengubah pin kandidat di tahap ini. Tidak melemahkan validasi native
   identity, menebak material auth, atau mereset/menghapus ledger/session.
4. Agent operator di repository kini **fail closed sebelum maintenance bila
   capsule tidak tersedia**; perubahan ini tidak dipasang sebagai app/image.
   Agent yang benar-benar dieksekusi disimpan privat dengan hash versi aslinya
   untuk audit. Keberadaan file sendiri tetap bukan bukti restore valid.

Blocker lama backup data segar sudah terselesaikan, tetapi blocker baru
**WA_DURABLE_SESSION_CHECKPOINT_AND_RECOVERY_PROOF_REQUIRED** harus tetap terbuka.
Tidak menerbitkan ACK “full unattended recovery complete” untuk menyembunyikannya.

## Kapasitas dan keputusan berikutnya

Free akhir **14027.164 MiB**; disk tetap 40 GiB. Tidak pull/unpack image baru.
Kebutuhan berikutnya masih dedup 16 layer: compressed 1.354,269 MiB + unpack
4.330,822 ×120% MiB + growth 512 MiB + reserve **6.144 MiB** = **13.208 MiB**
dibulatkan. Backup aktual 78.670 MiB dan restore cluster
75.044 MiB sudah berada di komputer lokal, sehingga kontribusi
arsip/scratch restore di disk VPS **0 MiB** untuk alur ini.

Headroom terhadap budget off-host sekitar **819.164 MiB**; setelah
pull/unpack/growth diperkirakan tersisa 6963.164 MiB termasuk reserve.
Gunakan pengukuran baru saat apply, jangan memakai guard minimum saja atau
menganggap estimasi alokasi sebagai jaminan. Anggaran lama 14.232 MiB mengasumsikan
backup+scratch masing-masing 512 MiB di VPS dan tidak digunakan untuk alur aktual.

User baru mengizinkan maintenance/backup/restore ini. **Belum ada izin merge,
migration produksi, deploy, penggantian image atau logging recreate.** Rilis tetap
draft/blocked sampai blocker durabilitas WA ditangani dan persetujuan rilis
terpisah diberikan. Paket persetujuan dan PR #89 diperbarui sebagai metadata;
SHA/digest kandidat tidak diubah. Bukti publik hanya metadata aman, tanpa backup,
secret, data customer, QR atau nomor rekening/WA.
