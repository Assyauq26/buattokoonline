# StreetStore27 — paket persetujuan rilis 30 Desember 2026

> **Update setelah maintenance yang disetujui:** backup data segar dan restore
> PostgreSQL 16 sudah lulus (96 tabel/40 migrasi). Runtime kembali normal,
> tetapi WA perlu QR ulang dan checkpoint auth masih gagal
> `INCOMPLETE_NATIVE_IDENTITY`; durabilitas session menjadi blocker rilis.
> Free akhir sekitar 14.027 MiB, memenuhi budget off-host 13.208 MiB termasuk
> reserve 6.144 MiB. Lihat [hasil backup terbaru](streetstore27-fresh-backup-20261230.md)
> dan [metadata aman](evidence/streetstore27-release/fresh-backup-verification-20261230.json).
> SHA/digest kandidat tetap d234ff6. **Belum diizinkan merge/migrate/deploy.**
> Bagian audit/runbook di bawah merekam keadaan dan rencana sebelum operasi;
> angka disk/izin backup lamanya bukan status akhir. Paket output operator dan
> deskripsi PR #89 sudah diperbarui; jangan menggantinya dengan snapshot audit
> historis hanya dengan menjalankan ulang contoh generator lama.

Status: **persiapan saja, belum diizinkan merge/migrate/deploy**. Pada sesi ini hanya
repository, CI dan metadata runtime yang diperiksa. Tidak ada restart, perubahan
konfigurasi, pengiriman WhatsApp, pembayaran, refund, atau perubahan order produksi.
SHA kandidat final dan digest image dicantumkan di deskripsi PR kandidat/artifact
CI, agar dokumentasi tidak mengubah SHA image yang sedang disetujui.

## Ref yang diverifikasi dan keputusan integrasi

| Peran | Ref/SHA |
| --- | --- |
| Runtime app dan OpenWA yang teramati | `edae42a1ca74fad2783521ec6feadc40a3fc724d` |
| PR #87, masih open/draft, mergeable, tanpa review thread terbuka | `feat/streetstore27-commerce-policy-20261229`, SHA `edae42a1ca74fad2783521ec6feadc40a3fc724d` |
| Base #87 | `feat/streetstore27-wa-recovery-guest-checkout-20261222`, `82dffbb232b58c34cc9d910a0b4277f7c6d74fb8` |
| PR #88, masih open/draft, mergeable, tanpa review thread terbuka | `feat/guest-refund-order-codes`, SHA `307b8d2f4024597a5ad35df90a6a4693a85aecbc` |
| Controller main yang diverifikasi | `fce47fb9b0dd85ca25f81dec73ddb5db3dc082d8` |
| Common ancestor source/controller | `d9baa765fb59572b2f51917a02a52b1fe30aa506` |
| Kandidat integrasi | `release/streetstore27-commerce-refund-candidate-20261230` |

Handover sebelumnya menyebut #87 belum live. Audit terbaru membuktikan **source
#87 sudah berjalan di produksi meski PR masih draft**; status GitHub bukan bukti
status deployment. Jangan menjalankan ulang migrasi commerce/login WA.

Kandidat dibuat dari SHA #88 yang tepat, kemudian merge lokal `main` yang dipin.
Tidak ada konflik. Secara bersih, `main` menyumbang empat berkas controller yang
belum ada di source: workflow `deploy-streetstore27.yml`, executor
`streetstore27-gh-deploy.py`, tes guard-nya, dan runbook controller. Perbaikan CI
lama di main sudah tercakup pada versi source yang lebih baru. Tidak memilih
seluruh ours/theirs dan tidak mengubah branch fitur/produksi atau force-push.

Kontrak kandidat memastikan seluruh `app/` dan `deploy/streetstore27-openwa/`
**identik dengan #88 `307b8d2`**. Tiga berkas controller penting, termasuk
`commerce-images.yml`, harus identik dengan main `fce47fb`. Gateway GoPay dan
Compose dasar tidak berubah dari runtime #87. Workflow management mempertahankan
tes source dan menambahkan audit kontrak kandidat serta guard controller.

Perbaikan `307b8d2` tetap utuh: browser proof/pemilik divalidasi dahulu; order yang
sudah commit dipulihkan lewat PK checkout + user sebelum enforcement kebijakan
baru. Draft tanpa order masih mengikuti kebijakan terbaru. Pemeriksaan setelah
`lockCommercePolicy` dan idempotensi order/payment/stok tidak dihapus.

**Urutan penggabungan yang direkomendasikan:** tinjau/setujui perilaku #87,
kemudian #88, lalu merge **PR kandidat integrasi ke main saja** setelah disetujui.
Isi kedua PR beserta source pendahulunya sudah merupakan ancestor kandidat;
tidak perlu menulis ulang base #87/#88 atau menggabungkannya ke controller satu
per satu. Biarkan keduanya menjadi bukti review stack sampai keputusan integrasi.
Jika reviewer memilih merge terpisah, source/main berubah, atau memakai squash
yang menghasilkan SHA baru, buat kandidat ulang dan jalankan CI/image untuk SHA
baru. CI lama tidak boleh dipakai mengklaim SHA baru telah diuji.

## Bukti runtime read-only

Snapshot lengkap whitelist metadata:
[`evidence/streetstore27-release/runtime-20261230.json`](evidence/streetstore27-release/runtime-20261230.json).
Pemeriksaan lewat SSH existing dengan `BatchMode=yes`, host-key checking aktif,
hostname cocok `VM-0-17-ubuntu`; hanya `docker inspect`, hash source, status privat
WA, dan transaksi PostgreSQL **BEGIN READ ONLY** atas `_prisma_migrations`.
Tidak membaca row order/customer/rekening atau mencetak env/token/nomor WA.

| Komponen | Identitas teramati |
| --- | --- |
| App | container `8612a17ba779`, healthy; OCI revision `edae42a...`; `ghcr.io/assyauq26/streetstore27-app@sha256:5bbe38510fa192af2a937d03f5d3c2ef9b51a7cc165d9905cfcb4e02f9fc516f` |
| OpenWA | container `cfee670f259e`, healthy; OCI revision `edae42a...`; `ghcr.io/assyauq26/streetstore27-openwa@sha256:ec6845e97e213875d88fe307ff2f318156a16ac737098adad773c6ec6fae512f` |
| WA worker | container `a87ef7a05aea`, berjalan dengan image OpenWA yang sama |
| GoPay | container `047404885fd8`, healthy; image ID `sha256:c1ffc354206ea50547086c0619bc604bcd4ec5356e140df2f0ccca1cba2bd240`; jangan recreate |
| Database | container `d7c5f685d71d`, PostgreSQL 16, healthy; volume `single-store_postgres` |
| WA persistence | volume `streetstore27-openwa_openwa_data` pada `/data`; pertahankan token, tenant, pairing, SQLite dan file session |
| GoPay persistence | volume `streetstore27-gopay_ledger` pada `/data`; tidak diganti/di-restore |

Lima hash source app (checkout, konfirmasi WA, GoPay, J&T, schema) dan dua hash
source OpenWA/worker cocok dengan blob Git SHA runtime. `version.json`, OCI label,
image/container dan ledger saling cocok. Status WA `ready`, paired identity cocok,
`recoveryCheckoutVersion=1`, `commerceVerificationVersion=2`; kapabilitas
`refundLinkVersion`/`orderCodeVersion` belum ada. Origin cocok; kunci refund sudah
terkonfigurasi, guest checkout aktif. `JNT_PRODUCTION_COD_APPROVED` **tidak aktif**;
jangan mengaktifkannya berdasarkan toggle toko.

Ledger nyata berisi **40 migrasi finished, nol unfinished/rolled-back**, semua
checksum cocok dengan blob Git dan inventory installed. Hanya migrasi berikut
yang belum diterapkan pada snapshot:

```text
20261229100000_refund_guest_access
sha256:5ad14eed75502d79dd1200ee239fd3f2b537839aacd87351f5e6de120ab3e3c4
```

Migrasi ini menambah lima kolom nullable + unique index pada `OrderResolution`;
tidak mengubah PK/kode lama, rekening, payment, shipment atau row refund lama.

**Blocker kapasitas:** sekitar 2.668 MiB kosong, di bawah minimum **6.144 MiB**.
Docker melaporkan images 27,08 GB, reclaimable 19,49 GB, tetapi angka reclaimable
bukan daftar yang aman dihapus: sebagian bisa merupakan rollback image. Tidak
menjalankan prune/cleanup. Sebelum rilis, setujui penambahan kapasitas atau
inventaris/pembersihan image tertentu dengan mempertahankan image aktif, rollback
ST/COD, seluruh volume dan backup. Ukuran backup + pull/unpack ketiga image juga
harus muat; lolos minimum 6 GiB saja bukan jaminan kapasitas memadai.

## CI dan image yang harus disetujui

CI #87 pada `edae42a` dan #88 pada `307b8d2` sudah diverifikasi sukses. Itu bukti
fitur asal, **bukan pengganti CI kandidat integrasi**. PR kandidat menjalankan full
management suite pada SHA head kandidat, dengan pembandingan tree terhadap
checkout PR merge agar source yang dibangun tidak bergeser. Tes guard deployment
dan tujuh tes paket persetujuan berjalan pada CI Linux; tidak menjalankan deploy.

Setelah CI kandidat tepat sukses, workflow manual **commerce-images.yml** dapat
dijalankan pada ref kandidat yang HEAD-nya masih SHA tersebut. Workflow hanya
build/publish app, tools dan OpenWA di GitHub; tidak memiliki langkah SSH/deploy.
Gate workflow memeriksa management run pada SHA yang sama sebelum build. Jangan
menjalankan `deploy-streetstore27.yml` untuk kandidat ini.

Artifact per kind: `commerce-image-app-<SHA>`, `commerce-image-tools-<SHA>`,
`commerce-image-openwa-<SHA>`, masing-masing `commerce-image.json` dengan
`source_sha`, `kind`, `image=<fixed-repository>@sha256:...`, `deployed:false`.
Gabungkan tiga record menjadi JSON array; jangan memakai tag mutable sebagai
input deploy. Verifikasi run berasal dari repository/ref/SHA tepat dan sukses.
Sesudah pull oleh operator yang sudah disetujui, periksa `docker image inspect`:
OS linux, architecture amd64, OCI revision sama dengan candidate SHA, source
repository benar, serta RepoDigest cocok. App/tools/OpenWA memakai SHA kandidat
yang sama. Jangan build app/Chromium di VPS.

Paket persetujuan lokal dapat dihasilkan tanpa akses produksi:

```text
python deploy/streetstore27-release-plan.py --audit docs/evidence/streetstore27-release/runtime-20261230.json --candidate-sha <FULL_CANDIDATE_SHA> --controller-sha fce47fb9b0dd85ca25f81dec73ddb5db3dc082d8 --images <THREE_IMAGE_RECORDS_JSON> --ci <EXACT_SHA_CI_METADATA_JSON>
```

CI metadata memakai `head_sha`, `workflow:"management.yml"`, `status:"completed"`,
`conclusion:"success"`, dan URL run bila tersedia. Tool menolak pergeseran source,
histori migration/checksum, image repository/tag/SHA, atau runtime identity.
Kapasitas, snapshot lebih tua 24 jam, backup/restore baru dan persetujuan produksi
tetap dinyatakan blocker. Tool tidak mengotorisasi atau mengeksekusi deployment.

## Prosedur operator schema change — belum dijalankan

Guard app-only tetap menolak Prisma/.github/installer/infrastruktur. Helper WA
lama juga dipin pada SHA/migrasi historis; **jangan** mererun atau mengganti
konstantanya untuk melewati guard. Jalur yang dipilih adalah prosedur migrasi
operator terpisah berikut dengan tiga image immutable dan satu migration allowlist.
Ini memerlukan persetujuan window maintenance dan tindakan produksi tersendiri.

1. Setelah kapasitas cukup, ambil audit baru memakai skrip read-only. Source, image,
   migration ledger, container GoPay, origin, kunci enkripsi existing, volume/token
   WA harus tetap cocok. Konfirmasi source kandidat descendant runtime, satu
   migration pending, CI dan image exact SHA. Pastikan role aplikasi dapat
   membaca/menulis kolom baru; jangan mengganti secret lewat chat.
2. Ambil `/run/single-store-operation.lock` dan recheck semua precondition di bawah
   lock. Pertahankan Compose/env_file, network, volume, memory limit, database,
   proxy, key/session/tenant dan GoPay yang sekarang. Siapkan jurnal root-only
   berisi current/candidate SHA, tiga digest, Compose/metadata sebelum dan rencana
   pemulihan. Jangan hanya mengandalkan jurnal `streetstore-gh-deployment.json`
   yang masih menyebut rilis lama: sumber kebenaran harus runtime + ledger nyata.
3. Pull tiga image **by digest** dan verifikasi metadata seperti di atas. Siapkan
   manifest tools pada network `single-store_database`, env file existing
   `/etc/single-store/migration.env`, non-root image user, read-only rootfs, tmpfs
   `/tmp`, no-new-privileges/cap_drop ALL dan memory limit 256 MiB. Tidak ada port
   publik, tidak memasukkan DSN ke command-line/log, tidak ada local build.
4. Pada window yang disetujui, hentikan penulis app/worker/OpenWA dan job maintenance
   yang dapat menulis sesuai jurnal; **database dan container GoPay tetap hidup**.
   Buat backup baru database/media/Compose/metadata/config dengan akses root-only,
   snapshot konsisten SQLite GoPay via backup API, serta session/ledger OpenWA
   setelah prosesnya berhenti. Gunakan fasilitas backup/verify existing dan uji
   restore pada DB scratch terpisah, bukan restore ke produksi. Hapus hanya scratch
   yang identitasnya telah diverifikasi. Cadangan belum dibuat pada sesi ini.
5. Jalankan migration kandidat pada DB scratch memakai tools image yang sama;
   periksa hanya satu migration baru, 40 checksum lama tetap, row lama tetap,
   fungsi role aplikasi, refund guest/race dan pemulihan checkout. Setelah hasil
   cocok, jalankan `npm run db:migrate` dari tools image terhadap produksi melalui
   env file migrasi existing. Sebelum dan sesudah command, cocokkan ledger nyata
   dengan allowlist satu migration dan checksum di atas. Tidak menjalankan
   bootstrap/seed, `db push`, reset atau mengedit histori migration. Jika gagal
   parsial, berhenti untuk pemeriksaan; jangan menandai sukses otomatis.
6. **Migration aditif → OpenWA + worker baru → app baru.** Terapkan image OpenWA
   baru pada Compose efektif existing, project dan volume yang sama, tanpa build
   dan tanpa membuat session/ledger kosong. Pertahankan pairing/nomor/token/tenant.
   Wajib `ready`, paired identity sama, recovery=1, commerce=2, refundLink=1 dan
   orderCode=1. Jika pairing hilang, berhenti; jangan kirim OTP/pesan uji produksi.
7. Jalankan aplikasi image kandidat dengan konfigurasi checkout/COD/WA/GoPay yang
   sama. Jangan menyalakan COD J&T production atau mengubah metode checkout saat
   rilis. Konfirmasi health `/api/v1/health` dan `/api/v1/ready`, OCI/source SHA,
   image/container dan ledger 41 migration, mount/secret sama, GoPay container ID
   tidak berubah. Aktifkan kembali timer/worker yang dihentikan sesuai jurnal.
   Hanya setelah semua cocok, perbarui metadata installed/source baseline/jurnal
   ke SHA dan inventory baru secara atomik; simpan bukti privat operator.
8. Pemeriksaan aplikasi read-only: akses login/admin tanpa perubahan pengaturan,
   tampilan kode lama, form refund token tidak valid menolak aman, status pembayaran
   dan menu baru. Uji guest bank/checkout end-to-end tetap di staging/sintetis;
   jangan membuat order, refund, pembayaran atau WhatsApp customer nyata untuk smoke
   test tanpa persetujuan tambahan.

## Rollback dan keputusan persetujuan

Sebelum migration, kegagalan tidak boleh mengubah schema/volume. Setelah migration,
biarkan schema aditif dan ledger migration tetap; jangan drop kolom/restore DB.
Jika service gagal sebelum menerima traffic baru, Compose lama dapat dipulihkan
sesuai jurnal, dengan kesadaran link ST/refund baru tidak didukung app #87.
Sesudah ada order ST/COD atau rekening refund baru, pemulihan utama **forward fix
yang tetap memahami format/state tersebut**, bukan downgrade buta ke #87.
OpenWA baru kompatibel dengan app lama; jangan menurunkannya ketika challenge ST
masih aktif. Tidak mengembalikan session, volume, payment/GoPay/WA ledger dari
backup. Backup adalah bukti pemulihan bencana yang memerlukan keputusan terpisah.

Keputusan yang belum diberikan: setujui integrasi PR kandidat; pilih/otorisasi
penyelesaian kapasitas; kemudian setujui maintenance, backup/rehearsal, satu
migration, penggantian OpenWA/worker dan app by digest. Persetujuan merge bukan
persetujuan deploy. COD J&T production tetap memerlukan persetujuan layanan akun
dan konfigurasi terpisah. Tidak ada blocker akses SSH; blocker aktual saat audit
adalah kapasitas, serta tindakan backup/migration/deploy yang memang belum diizinkan.
