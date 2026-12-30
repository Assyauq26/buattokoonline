# OpenWA checkpoint durability — kandidat hardening, rilis tetap ditahan

## Source dan batas bukti

Base PR #89 terbaru yang diverifikasi: `d234ff6489856b9836fe4088e2a7359a487f23be`, branch `release/streetstore27-commerce-refund-candidate-20261230`. Branch kerja terpisah `fix/streetstore27-wa-durable-session-20261230`. Main/controller, application code, gateway, migration, lockfile dan pin SDK tidak diubah. Tidak ada akses/restart/mutasi produksi dalam pekerjaan ini; path backup Windows tidak tersedia di cloud Linux dan tidak diminta diunggah.

Deskripsi #89 serta branch prep kapasitas yang terbaru tetap menyatakan: backup data terverifikasi, WA ready/paired identity cocok setelah scan ulang, capsule tidak ada, dan checkpoint melaporkan `INCOMPLETE_NATIVE_IDENTITY` terakhir 2026-12-30T03:59:48.004Z. **phase dan detail tidak diketahui**, dikonfirmasi operator dalam chat. Tidak ada bukti bahwa field `migration.lidMigrated` atau phase tertentu merupakan kegagalan produksi. Label itu hanya fixture tes upstream. Tidak ada bukti runtime baru yang diklaim dari cloud ini.

## Akar masalah yang terbukti, dan bagian yang belum terjawab

1. `provider.mjs` hanya memeriksa runtime READY dan nomor host untuk menyatakan ready. Ia tidak mengamati acknowledgement checkpoint. Ini memungkinkan koneksi aktif dilaporkan ready meski tidak ada autentikasi durable.
2. `server.mjs` menelan kegagalan `provider.stop()` lalu keluar 0. SDK `Transport.close()` memanggil checkpoint flush sebelum menutup browser; error tersebut dapat hilang pada lapisan aplikasi. Stop/backup berhasil bukan bukti bahwa autentikasi disimpan.
3. Pada SDK yang dipin (`@open-wa/core` 5.15.2), checkpoint dibentuk oleh pre-init/native adapter; host menerima envelope opaque `{auth,data}`. `session.data` baru dipancarkan setelah `lease.write` selesai. Host store memakai temp eksklusif mode 0600 → fsync file → rename → fsync directory. Invalid envelope tidak boleh menggantikan checkpoint. `read()` pada corruption mengembalikan null, yang bisa mengantar startup ke pairing baru tanpa aplikasi membedakan corruption/missing checkpoint.
4. `/data/sessions` sudah dikonfigurasi pada source #87/#89; mengganti path tidak mengatasi kode incomplete identity. Permission/mount nyata **belum diperiksa ulang** dalam sesi ini.
5. **Penyebab konkret field native yang memunculkan `INCOMPLETE_NATIVE_IDENTITY` belum dapat ditentukan.** Publik source SDK hanya menyediakan classifier, validator envelope, dan consumer; producer native berada dalam asset pre-init. Tanpa phase/detail atau fixture schema nonrahasia yang relevan, mengisi field default, mengubah bool/migration flag, menurunkan validator atau mengganti SDK akan menjadi tebakan. Tidak dilakukan.

Referensi SDK publik yang diaudit, tag `v5.15.2`, upstream commit `80c29732b06a3858795cd4915ee7a5cfdaaa26ce`:
- https://github.com/open-wa/wa-automate-nodejs/blob/v5.15.2/packages/core/src/transport/portableSession.ts
- https://github.com/open-wa/wa-automate-nodejs/blob/v5.15.2/packages/core/src/transport/portableSessionFile.ts
- https://github.com/open-wa/wa-automate-nodejs/blob/v5.15.2/packages/core/src/transport/Transport.ts
- https://github.com/open-wa/wa-automate-nodejs/blob/v5.15.2/packages/core/test/unit/portableCheckpointDiagnostic.test.ts

## Perubahan yang siap direview

- `session/status` menambah `sessionDurability`, terpisah dari ready. `pending`, `failed`, dan `saved` berasal dari event/diagnostik SDK; **recoveryProven selalu false**. `saved` hanya berarti writer SDK acknowledged, bukan bukti no-QR recovery. Payload `session.data` tidak dibaca/dicopy/dilog oleh observer.
- Diagnostic hanya membawa code, phase whitelist, dan detail nama schema terbatas. Logger checkpoint tidak meneruskan exception/payload mentah. Tidak menebak field ketika detail hilang.
- Automatic restore ditahan bila capsule missing, corrupt, terlalu besar, terlalu terbuka permission-nya, atau symlink. Bytes tidak dihapus/diperbaiki otomatis. Envelope header yang lolos hanya berarti present; validitas native tetap milik SDK. Explicit connect tetap memungkinkan pairing pertama ketika file belum ada; corruption harus direview operator.
- Intent `connect` ditulis atomik: temp `wx`/0600, fsync, rename, fsync directory. Tidak menulis atau membuat capsule sendiri; penyimpanan autentikasi tetap writer SDK existing.
- Stop menunggu startup, mempropagasikan error dengan kode aman, dan tidak mengklaim sukses bila SDK melaporkan checkpoint failure meski SDK menelan error tersebut. Server keluar nonzero pada failure. Tidak logout atau menghapus sesi saat graceful stop.
- Identity mismatch tetap menolak ready/send dan menghentikan client; tidak lagi menjadi alasan otomatis menghapus direktori session/browser. Validasi nomor tidak dilonggarkan.

Perubahan ini memperbaiki observability, failure propagation, intent durability, dan fail-closed restoration. **Ini belum memperbaiki producer native identity yang menyebabkan kegagalan produksi.** Rilis tetap diblokir `WA_DURABLE_SESSION_CHECKPOINT_AND_RECOVERY_PROOF_REQUIRED` dan penentuan phase/detail.

## Pengujian dan batasnya

`node --test deploy/streetstore27-openwa/*.test.mjs`, Node 24. Provider/WA menggunakan fixture, tanpa browser tersambung WhatsApp. Tes tambahan meliputi belum ada acknowledgement, incomplete identity metadata, stale runtime events, corruption/permission, gagal tulis intent, graceful stop, swallowed flush failure, serta restore envelope ke identity fixture yang sama.

`sdk-durability.test.mjs` memakai implementasi host dari SDK terpasang yang dipin. Untuk tes saja, salinan modul sementara mengekspor kelas privat host; modul asli tidak diubah dan salinan dihapus. Tes menjalankan atomic writer/fsync/rename, penolakan envelope incomplete, write failure, corruption, bridge diagnostic sanitization dan flush failure dengan fake page. String envelope sintetis **bukan autentikasi WhatsApp valid**. Ini bukti host storage SDK, bukan bukti native export/import atau pemulihan pasangan produksi.

Workflow `openwa-durability.yml` menjalankan tes pada Node 24, kemudian menunggu full management CI pada SHA head yang tepat sebelum membangun/publish tiga image app/tools/OpenWA by exact SHA. Hanya artifact identitas image/digest; tidak ada SSH/deploy/secret produksi. Paket image lama `d234ff6` bukan bukti SHA baru. Tidak mengubah workflow/controller deployment lama atau migration guard.

## Metadata minimum yang diperlukan selanjutnya

Dengan akses produksi yang dikonfigurasi dan izin read-only terpisah, operator cukup mengekstrak dari log existing event `session_checkpoint_save_failed`: code, phase (jika ada), detail nama field (jika ada), dan frekuensi/last timestamp. Jangan mengunggah baris log mentah; context dapat mengandung informasi lain. Script `checkpoint-diagnostics.mjs` menerima JSON lines dari stdin dan hanya mengeluarkan whitelist label/count; log non-JSON dihitung unparsed tanpa di-echo. Jika formatter tidak menyimpan phase/detail, laporkan unavailable, jangan menebak dari error code.

Selain label: permission/owner numerik dan tipe file/direktori sessions, mount tujuan `/data`, package versions/integrity hash, dan boolean keberadaan capsule cukup untuk audit filesystem. Tidak perlu isi capsule, QR, nomor telepon, auth key, private key, env, database atau backup pelanggan.

## Prosedur pembuktian produksi yang MEMERLUKAN persetujuan berikutnya

1. Selesaikan audit schema minimum dan perbaiki producer incomplete identity berbasis bukti terlebih dahulu; review ulang source/CI/image exact SHA. Jangan deploy hardening ini sebagai klaim solusi native identity. Guard kandidat lama yang mem-pin source #88 tidak boleh dilewati; persetujuan manifest source baru terpisah diperlukan.
2. Sebelum restart, wajib ada checkpoint durable asli dari SDK, matched identity, permission/path benar, dan bukti acknowledgement baru tanpa failure setelahnya. Audit lokal privat menguji envelope/checksum tanpa mengungkap isinya. `ready` atau envelope present saja tidak cukup.
3. Ajukan window WA-only, pause/drain worker dan operasi WA dengan operation lock existing; app/DB/GoPay tidak direcreate. Tidak menggandakan atau menjalankan salinan session bersamaan. Snapshot privat dilakukan sesuai fasilitas existing hanya jika diperlukan, tanpa mengulang cleanup disk/backup data yang selesai.
4. Pada window yang disetujui, satu graceful stop → pastikan exit checkpoint tidak gagal → satu start pada image/volume/token/tenant yang disetujui. Batas waktu operator 180 detik; catat status/checkpoint metadata privat, paired identity equality sebagai boolean, dan apakah QR diminta. Jangan membuka endpoint QR atau scan QR untuk meluluskan uji.
5. Sukses hanya bila startup tanpa pairing/QR, matched identity yang sama, lalu acknowledgement checkpoint baru pada proses hasil restore. Tidak mengirim pesan/transaksi customer. Uji no-QR ini masih harus membuktikan native SDK, bukan fixture.
6. Jika checkpoint gagal, identity berbeda, atau QR muncul: hentikan penilaian sebagai FAILED, pertahankan data dan jurnal; jangan logout/reset/delete/retry massal. Recovery operator terpisah, termasuk restart/rollback tambahan, harus mengikuti persetujuan window. Jangan memulihkan database/GoPay ledger atau memperbesar disk untuk menyamarkan blocker.

Tidak ada persetujuan restart, merge, migration atau deploy yang diperoleh melalui dokumentasi ini. Blocker belum tertutup.

### Hasil lokal kandidat ini

61/61 tes service/provider/host SDK lulus pada Node 24.24.0, termasuk suite existing. `node --check` provider/server dan parsing YAML workflow lulus; `git diff --check` bersih. Tidak ada uji pairing browser/SDK native atau pemulihan session WhatsApp sungguhan. CI management dan image baru harus dibaca pada SHA PR ini, bukan pada #89 lama.
