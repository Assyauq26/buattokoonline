# StreetStore27: audit dependensi image lama dan rencana pensiun

> Catatan historis sebelum tindakan. Tahap penataan berikutnya telah diizinkan
> dan diselesaikan: lihat [hasil aktual](streetstore27-disk-cleanup-result-20261230.md).
> Image #82 kini tersimpan di registry terverifikasi; source integrity #82 tetap
> di VPS. Angka kapasitas dan daftar image pada audit di bawah bukan status akhir.

Status: persiapan repository saja. Belum mengubah konfigurasi/helper/image VPS,
restart, backup produksi, merge, migrasi atau deploy. Disk tetap 40 GiB.
Kandidat tetap `d234ff6489856b9836fe4088e2a7359a487f23be` (PR #89),
terpisah dari branch `prep/streetstore27-capacity-retirement-20261230` ini.

## Identitas image dan cakupan bukti

| Nama | Full image ID pada VPS |
| --- | --- |
| A-app | `sha256:6e83026c293350ea257844cbf0541e87a384916b7d9db92bd8ae483eb9e0fada` |
| A-tools | `sha256:ca549056c7c9ba81e3dc4b29827ef23dd2d3c8acec55f03ae0ce5693b46102fb` |

A-app memiliki alias `single-store-app:installed` dan
`single-store-app:client-before-v193`; A-tools mempunyai dua alias tools setara.
Kedua full ID cocok inventaris sebelumnya, tidak dipakai container berjalan
atau berhenti. Tetapi hal itu sendiri bukan izin penghapusan.

[CSV peta lengkap](evidence/streetstore27-release/capacity-reference-map-20261230.csv)
memuat **100 path berbeda / 199 hubungan path-image**, termasuk path anggota
arsip (`archive!member`), full image ID, alias, fungsi, status jalur dan usulan.
[Bukti metadata](evidence/streetstore27-release/capacity-dependencies-20261230.json)
berisi runtime, hash source terpasang, image/layer/accounting; tanpa isi env,
token, rekening atau row pelanggan. Pemeriksaan SSH read-only, SQLite updater
`mode=ro`, dan pembacaan arsip konfigurasi streaming tanpa ekstraksi.

Pemindaian awal 35.351 file/anggota pada konfigurasi, source, script operator,
systemd, cron dan backup single-store; tambahan 990 file/anggota pada
`/var/backups`, tanpa error. Ini bukan klaim semua byte disk dipindai:
node_modules/.git/.next, media, dump DB, file besar dan biner tidak diperiksa.
Tidak membaca shell history atau customer rows. Tidak menemukan pemanggil
terjadwal helper lama dalam unit/cron/wrapper yang diperiksa; pemanggilan manual
tetap mungkin sampai entry point dipensiunkan.

## Jalur, fungsi dan keputusan

| Path/jalur | Fungsi dan status aktual | Keputusan persiapan |
| --- | --- | --- |
| `/usr/local/sbin/client-dark-jeans-upgrade` | Helper sekali pakai v1.8.1 `0a4e16c` → v1.9.3 `df5714d`. `prepare` menolak baseline selain 0a4e16c. Aksi berikutnya memerlukan receipt/guard lama; pemeriksaan aktual menemukan guard runtime.env tidak cocok, sehingga rollback **terblokir saat ini**. Tidak ada pemeriksaan source live khusus pada cabang rollback. Manual executable, bukan unit terjadwal. | **Layak dipensiunkan** secara khusus, setelah jalur pemulihan #87 direview. Ganti entry point dengan tombstone yang selalu menolak aksi; arsipkan source asli non-executable. Jangan mengubah target atau melonggarkan guard agar helper dapat dijalankan. |
| `/var/backups/client-dark-jeans/deployment.json` | Receipt lama masih `phase=active`, `sha=df5714d`; `previousImage` adalah A-app. Ini bukti upgrade pernah aktif, bukan bukti deployment saat ini. Helper membacanya untuk build/rehearse/activate/rollback. | Pertahankan byte asli. Setelah helper dipensiunkan, tandai *di catatan sidecar baru* bahwa replay jalur ini sudah berakhir. Jangan mengedit status histori menjadi seolah belum pernah aktif. |
| `/var/backups/client-dark-jeans/baseline.private.json` dan `/opt/single-store/client-releases/df5714d473e54318f52908327acb862592b0b649/compose.before.json` | Snapshot instalasi v1.8.1, termasuk A-app/A-tools. Dapat dipakai helper rollback lama, tidak dibaca deployment #87 biasa. | Pertahankan sebagai arsip. Tidak mengganti alias di snapshot dengan image #87; itu akan memalsukan arti backup lama. |
| `/etc/single-store/updater/compose.before.json` dan `compose.prepared.json` | Snapshot bootstrap updater pada source 0a4e16c. Updater sudah activated. `activate()` pada jalur activated hanya memeriksa service/route; tidak memuat kedua snapshot itu. | **Replay bootstrap sudah selesai**. Pertahankan snapshot; tidak perlu menghapus atau memperbarui image historis di dalamnya. Jangan menghapus marker `activated.json`. |
| `/opt/single-store/manager/compose-base.json` | Template generic manager/installer masih dipakai `core.compose_for()`. Fungsi tersebut menimpa app/tools image dengan tag build target. `apply_release()` memberikan tag versi/SHA lalu membangun image; tidak menjalankan A-image dari template. Setup wizard inactive/disabled. | **Jangan pensiunkan manager/template.** Alias template bukan ketergantungan pada byte A-image. Tidak retag `installed` ke #87, tidak ubah template generic untuk satu VPS. |
| 27 `/opt/single-store/development-sources/*/deploy/compose.yaml`, tiga compose pada client-releases | Source historis immutable, bukan compose live. Khusus checkout `streetstore-gh-82dffbb232b5` masih menjadi root integrity baseline updater. | Pertahankan seluruh source. Jangan hapus #82 atau mengubah byte checkout agar pencarian alias menjadi kosong. |
| 64 anggota `configuration.tar.gz` pada 32 backup | Salinan kedua snapshot bootstrap tadi. Tidak dipanggil service live. | Pertahankan semua arsip. Tanpa A-image lokal, pemulihan *instalasi kuno* perlu image yang benar dari salinan eksternal; ini kehilangan kemampuan rollback lokal yang harus diterima eksplisit. |

Updater **tetap active/enabled**, `/opt/single-store/updater`, tanpa job updater
di SQLite saat diamati. Maintenance timer active dan menggunakan compose live
yang menunjuk app #87; bukan A-image. Generic updater, maintenance dan backup
tetap diperlukan. Tidak ada alasan untuk menonaktifkan service tersebut.

`activate.py` terpasang identik byte dengan source yang diuji. Modul core,
updater dan engine terpasang mempunyai perubahan lain dibanding repo; audit
tidak menyamakan seluruh modul. Body `compose_for()` terpasang diperiksa dan
identik dengan fungsi yang diuji. Engine terpasang membuat candidate dari
**compose live**, menyimpan `old_compose` per job, dan memulihkannya per job;
tidak memakai snapshot bootstrap lama. Hash modul terpasang disimpan pada bukti.

Kesimpulan: jalur upgrade 0a4e16c → df5714d sudah tidak diperlukan bagi produksi
#87. Mengarahkan helper itu ke #87 bukan perubahan kompatibel: kontrak migrasi,
source dan rollback-nya khusus sejarah lama. Gantinya adalah jalur pemulihan
image #87 yang terpisah, bukan sekadar menghilangkan teks referensi.

## Perubahan yang disiapkan, belum dipasang di VPS

- `deploy/streetstore27-retired-client-upgrade.py`: tombstone khusus helper lama,
  exit 86 untuk semua argumen, tanpa subprocess, pembacaan konfigurasi atau IO
  produksi. Source asli dan receipt harus dipertahankan.
- `deploy/streetstore27-capacity-plan.py`: perhitungan offline, menolak image
  hilang/masih dipakai, baseline bergeser atau runtime tidak sehat. Menghitung
  shared layer konservatif; selalu `production_authorized=false` dan
  `deletion_authorized=false`. Tidak mempunyai mode apply/SSH/delete.
- `tests/test_streetstore27_legacy_retirement.py`: tes terisolasi tombstone,
  activated fast path, perilaku template manager dan perhitungan/gate kapasitas.
- `tests/streetstore27-capacity-rehearsal.py` dan workflow khusus: runner GitHub
  sementara, image immutable, data sintetis, jaringan Docker internal. Tidak
  menggunakan secret VPS atau backup produksi. Tidak membangun ulang atau
  mengganti pin image kandidat.

Urutan penerapan yang harus direview dan disetujui kemudian:

1. Audit ulang runtime #87, kesehatan, semua container termasuk stopped, semua
   tag/full ID, job updater kosong dan tidak ada operasi berjalan. Ambil global
   operation lock. Jangan hanya bergantung pada angka CSV lama.
2. Simpan receipt pemulihan #87: source SHA, app/tools/OpenWA pinned digest,
   compose live yang utuh (root-only, secret tetap di host), metadata volume,
   checksum konfigurasi dan ledger migrasi. Tidak merekonstruksi compose dari
   subset audit. Catat bahwa updater integrity baseline #82 dipertahankan.
3. Verifikasi helper lama masih berhash
   `f0f72dd2566d7f88fadff97726a5b359d85f87ce3061db96a6c4824b0a6a145c`;
   simpan salinan root-only non-executable, pasang tombstone pada **path entry
   point lama saja**, tulis sidecar retirement dengan source #87 dan receipt
   rehearsal. Jangan edit receipt/backup/source/snapshot lama. Jalankan stub
   dan pastikan exit 86 tanpa efek. Langkah ini perubahan produksi dan **belum
   diizinkan dalam tahap ini**.
4. Bila pemulihan instalasi v1.8.1 tetap ingin dipertahankan, terlebih dahulu
   ekspor kedua image A melalui stream ke storage eksternal dan verifikasi
   checksum serta `docker load` di mesin terpisah. Image lokal `installed` tidak
   diasumsikan bisa dipull kembali dari GHCR. Ekspor belum dilakukan/diizinkan.
5. Baru setelah retirement diterima dan penghapusan disetujui terpisah,
   pertimbangkan menghapus seluruh referensi Docker kedua image A secara
   spesifik, tanpa force/prune, lalu ukur df. Jangan jalankan proposal penghapus
   lama yang hanya memeriksa container/tag; proposal itu belum memeriksa lifecycle.

Tidak ada perintah otomatis pemasangan tombstone atau penghapusan pada paket
ini. Peta referensi tetap lengkap agar reviewer melihat dependensi yang
dipensiunkan, termasuk histori yang sengaja tidak dihapus.

## Jalur pemulihan yang dipertahankan dan batas pembuktiannya

Pertahankan #87: app `5bbe38510fa1...`, tools `43e94d162fea...`, OpenWA/worker
`ec6845e97e21...`, database/proxy dan semua GoPay; seluruh full digest ada di
bukti. Cohort #82 tetap utuh dan diperlukan oleh baseline updater/histori.
Image lain yang disebut jurnal pemulihan sebelumnya juga tetap tersedia.

**Hasil: lulus** pada [GitHub Actions run 52664223235](https://github.com/Assyauq26/buattokoonline/actions/runs/52664223235),
source persiapan `c44c97cc465c3272829e5bfd2530bdc7b5fe309b`.
[Receipt](evidence/streetstore27-release/capacity-recovery-receipt-20261230.json)
menyertakan digest dan hash file stub/runner yang diuji. Perubahan berikutnya
hanya menambah audit, validasi offline dan dokumentasi; stub/runner image tetap
identik dengan yang lulus. Lima tes offline lulus dalam CI awal; tujuh tes
offline final lulus lokal, termasuk perilaku activated snapshot dan gate audit.

Rehearsal menggunakan image app/tools #87 asli untuk 40 migrasi, data bank dan
media **sintetis**, backup custom-format PostgreSQL, restore ke DB scratch,
tools kandidat tepat untuk 41 migrasi, readiness app kandidat, lalu readiness
app #87 kembali pada schema additive yang sama. Fingerprint data bank/media
dan kolom refund baru tetap ada. Tidak ada down migration/data restore
sesudah code recovery.

Ini membuktikan fallback kode #87 pada fixture sebelum traffic fitur baru,
bukan keselamatan menjalankan #87 setelah order ST/refund baru masuk. Setelah
state baru dipakai, gunakan forward fix yang kompatibel. Rehearsal produksi
segar, konsistensi backup dan kredensial role runtime aktual masih harus
diverifikasi setelah izin berikutnya. Tes sintetis memakai role PostgreSQL
sementara, bukan role produksi. Tidak menguji pairing atau menghidupkan WA/
GoPay; container/session/ledger tersebut justru harus tetap dipertahankan.

## Ruang unik dan kebutuhan puncak

Verifikasi akhir 2026-12-30T09:41:43.66046+07:00: bebas **2.832,762 MiB** setelah
pembersihan cache pada tahap sebelumnya. Tidak ada reclaim image/file pada
tahap audit ini. Keenam container, image, waktu mulai dan status kesehatan
tidak berubah; 24 image dan hash helper lama tetap sama. Perbedaan kecil ruang
dibanding awal audit 2.832,453 MiB berasal dari aktivitas filesystem bersamaan,
bukan reclaim yang diklaim oleh audit.

| Item | Penuh accounting MiB | Unik Size-SharedSize MiB | Container |
| --- | ---: | ---: | ---: |
| A-app | 1.943,5 | 1.619,0 | 0 |
| A-tools | 2.450,9 | 2.126,4 | 0 |
| Total unik konservatif | — | **3.745,385** | 0 |

Ada 12 diffID eksklusif gabungan A; base/shared layer tidak dihitung ulang.
Tidak mengklaim tambahan reclaim layer yang dibagi antara kedua image.
Layer kandidat yang sudah tersedia semuanya tetap direferensikan image yang
dipertahankan sesudah A; kebutuhan layer baru tidak bertambah. Accounting
Docker containerd menggunakan Size/SharedSize API `/system/df`, bukan sekadar
compressed Size dari `image inspect`. **Actual freed belum ada**: angka adalah
estimasi konservatif; GC/reference lain dapat menunda reclaim, harus ukur df
setelah penghapusan yang kelak disetujui.

Jika retirement dan penghapusan A kelak disetujui, estimasi bebas menjadi
**6.578,147 MiB**. Dengan image tetap dipertahankan sekarang, tetap sekitar
2.832 MiB. Anggaran layer tetap 1.354,269 MiB compressed baru, 4.330,822 MiB
tar unpacked baru × 120%, 512 MiB growth, reserve 6.144 MiB. Ukuran union layer
diukur streaming/dekompresi lokal, dedup digest/diffID, tidak pull ke VPS.

| Skenario setelah A (bersyarat, belum dijalankan) | Kebutuhan free MiB | Estimasi free MiB | Kekurangan MiB |
| --- | ---: | ---: | ---: |
| Backup dan restore rehearsal di VPS | 14.232 | 6.578,147 | **7.653,853** |
| Backup lokal, restore rehearsal di mesin terpisah | 13.720 | 6.578,147 | **7.141,853** |
| Backup streaming dan restore rehearsal di mesin terpisah | 13.208 | 6.578,147 | **6.629,853** |

Pengurangan 1.024 MiB hanya berlaku bila backup 512 MiB dan scratch restore
512 MiB benar-benar tidak pernah ditulis di VPS. Streaming harus melalui SSH
existing ke storage privat pada mesin terpisah, bukan GitHub artifact publik;
checksum harus diverifikasi di penerima dan restore dilakukan pada PostgreSQL
16 terisolasi. Tidak membuka port DB publik atau menaruh pairing/secret dalam
log CI. Konsistensi DB/media/config serta ledger GoPay/WA perlu prosedur
snapshot/fence terkoordinasi yang disetujui; dump DB tunggal bukan backup toko
lengkap. Jalur backup generic saat ini menulis lokal, sehingga anggaran lebih
rendah **tidak boleh** diterapkan dengan sekadar mengganti angka guard.

Tidak menurunkan reserve, menambah kapasitas, menghapus cohort #82, atau
menghapus tools kandidat setelah migrasi untuk membuat angka lolos.
**Pensiun opsi A ditambah off-host backup/rehearsal tetap tidak mencukupi**;
masih kurang sekitar **6,47 GiB**. Belum ditemukan tambahan ruang terverifikasi
yang aman sebesar itu dalam batas retensi yang diminta. Rilis tetap terblokir.

Perhitungan dapat diulang tanpa akses VPS:

```bash
python3 deploy/streetstore27-capacity-plan.py \
  --audit docs/evidence/streetstore27-release/capacity-dependencies-20261230.json \
  --layer-budget docs/evidence/streetstore27-release/capacity-layer-budget-20261230.json
python3 -m unittest discover -s tests -p test_streetstore27_legacy_retirement.py -v
```
