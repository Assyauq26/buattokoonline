# OpenWA checkpoint durability — kandidat hardening, rilis tetap ditahan

## Source dan batas bukti

Base PR #89 terbaru yang diverifikasi: `d234ff6489856b9836fe4088e2a7359a487f23be`, branch `release/streetstore27-commerce-refund-candidate-20261230`. Branch kerja terpisah `fix/streetstore27-wa-durable-session-20261230`. Main/controller, application code, gateway, migration, lockfile dan pin SDK tidak diubah. Tidak ada akses/restart/mutasi produksi dalam pekerjaan ini; path backup Windows tidak tersedia di cloud Linux dan tidak diminta diunggah.

Bukti operator terbaru dari audit produksi read-only: `INCOMPLETE_NATIVE_IDENTITY`, phase `checkpoint-exporting-identity`, detail `migration.lidMigrated`, count **7387** dalam log yang diperiksa. Ini menggantikan informasi sebelumnya bahwa phase/detail tidak tersedia. Cloud ini tidak membaca produksi dan tidak menerima payload autentikasi. Label tersebut memastikan gate producer yang gagal, tetapi belum memastikan nilai atau kegagalan pembacaan preference native.

## Akar masalah yang terbukti, dan bagian yang belum terjawab

1. `provider.mjs` hanya memeriksa runtime READY dan nomor host untuk menyatakan ready. Ia tidak mengamati acknowledgement checkpoint. Ini memungkinkan koneksi aktif dilaporkan ready meski tidak ada autentikasi durable.
2. `server.mjs` menelan kegagalan `provider.stop()` lalu keluar 0. SDK `Transport.close()` memanggil checkpoint flush sebelum menutup browser; error tersebut dapat hilang pada lapisan aplikasi. Stop/backup berhasil bukan bukti bahwa autentikasi disimpan.
3. Pada SDK yang dipin (`@open-wa/core` 5.15.2), checkpoint dibentuk oleh pre-init/native adapter; host menerima envelope opaque `{auth,data}`. `session.data` baru dipancarkan setelah `lease.write` selesai. Host store memakai temp eksklusif mode 0600 → fsync file → rename → fsync directory. Invalid envelope tidak boleh menggantikan checkpoint. `read()` pada corruption mengembalikan null, yang bisa mengantar startup ke pairing baru tanpa aplikasi membedakan corruption/missing checkpoint.
4. `/data/sessions` sudah dikonfigurasi pada source #87/#89; mengganti path tidak mengatasi kode incomplete identity. Permission/mount nyata **belum diperiksa ulang** dalam sesi ini.
5. Producer **asset asli yang dipin** `@open-wa/core` 5.15.2 membaca `WAWebUserPrefsIndexedDBStorage.userPrefsIdb.get('WAIsAccountLidFieldMigrated')` secara sinkron, tanpa `await` dan tanpa memanggil `init()`. Regresi menjalankan asset unchanged dalam VM tanpa browser/network, dengan native module fixture. Boolean `true` melewati gate `migration.lidMigrated`; `false`, null/undefined, string, number, object, dan Promise ditolak dengan label yang sama. Kegagalan getter adalah jalur error berbeda. Tes berhenti pada kegagalan serialisasi synthetic noise key setelah gate; tidak membuat autentikasi atau mengklaim export native lengkap.
6. Ada gap inisialisasi yang dapat direproduksi: cache native belum diinisialisasi mengembalikan null dan menghasilkan error persis di atas. Memanggil native `init()` lalu membaca kembali menghilangkan **penyebab cache dingin** ketika nilai persisten memang true. Nilai false/hilang tetap ditolak. Bukti log produksi saja belum membuktikan bahwa cache dingin adalah penyebab produksi; cache siap dengan nilai false/hilang/tipe salah juga konsisten dengan label tersebut. Tidak ada default/coercion yang sah dari bukti ini.

Kontrak cache native ditelusuri pada snapshot modul `WAWebUserPrefsIndexedDBStorage` (referensi versi Web, **bukan jaminan bytes native produksi**): `loadedUserPrefs` awal null; `init()` membaca `allUserPrefsIdb()` ke cache; `get()` sinkron mengembalikan null sebelum init/ketika entri tidak ada; operasi tulis terpisah di `set`/`setOrThrow`/`remove`. LID gating juga memakai getter sinkron. Adapter dibatasi ke bentuk cache own-property/get/init tersebut; kontrak berbeda dilaporkan `contract_mismatch`. Source SDK/npm tetap 5.15.2, bukan upgrade ke versi lain. Laporan upstream #3621 menguatkan adanya kegagalan identik pada 5.15.2, tetapi tidak membuktikan penyebab produksi ini.

- https://github.com/vinikjkkj/wa-diff/blob/6c4ab6f84ec94675407f0ea8f1eb9651779135fe/files/WAWebUserPrefsIndexedDBStorage.js
- https://github.com/vinikjkkj/wa-diff/blob/6c4ab6f84ec94675407f0ea8f1eb9651779135fe/files/WAWebLid1X1MigrationGating.js
- https://github.com/open-wa/wa-automate-nodejs/issues/3621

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

- Setelah READY dan paired identity cocok, adapter memuat cache hanya jika `loadedUserPrefs === null`, melalui native `init()` dengan batas 3 detik. Tidak menulis preference/flag, mengubah validator, mengubah producer SDK, memanggil pairing, atau membuat capsule. Retry checkpoint tetap milik SDK. Cache yang sudah siap tidak diinisialisasi ulang. `sessionDurability.nativeMigration` hanya enum aman: `cache_not_ready`, `missing`, `type_mismatch`, `async_getter`, `read_failed`, `initialization_failed`, `contract_mismatch`, `module_unavailable`, `not_migrated`, atau `migrated`; `hydrated:true` hanya berarti init selesai, **bukan checkpoint saved**.

Perubahan memperbaiki gap cache-initialization yang dibuktikan fixture producer serta observability/failure propagation/storage guards. Efek terhadap error produksi belum terbukti. `migrated` tetap tidak berarti durable: hanya acknowledgement writer SDK dapat memberi `saved`. Rilis tetap diblokir `WA_DURABLE_SESSION_CHECKPOINT_AND_RECOVERY_PROOF_REQUIRED`.

## Pengujian dan batasnya

`node --test deploy/streetstore27-openwa/*.test.mjs`, Node 24. Provider/WA menggunakan fixture, tanpa browser tersambung WhatsApp. Tes tambahan meliputi belum ada acknowledgement, incomplete identity metadata, stale runtime events, corruption/permission, gagal tulis intent, graceful stop, swallowed flush failure, serta restore envelope ke identity fixture yang sama.

`sdk-durability.test.mjs` memakai implementasi host dari SDK terpasang yang dipin. Untuk tes saja, salinan modul sementara mengekspor kelas privat host; modul asli tidak diubah dan salinan dihapus. Tes menjalankan atomic writer/fsync/rename, penolakan envelope incomplete, write failure, corruption, bridge diagnostic sanitization dan flush failure dengan fake page. String envelope sintetis **bukan autentikasi WhatsApp valid**. Ini bukti host storage SDK, bukan bukti native export/import atau pemulihan pasangan produksi.

Workflow `openwa-durability.yml` menjalankan tes pada Node 24, kemudian menunggu full management CI pada SHA head yang tepat sebelum membangun/publish tiga image app/tools/OpenWA by exact SHA. Hanya artifact identitas image/digest; tidak ada SSH/deploy/secret produksi. Paket image lama `d234ff6` bukan bukti SHA baru. Tidak mengubah workflow/controller deployment lama atau migration guard.

## Metadata minimum yang diperlukan selanjutnya

Phase/detail sudah tersedia. Metadata berikutnya cukup **satu enum hasil read-only**, bukan nilai mentah: cache belum siap, preference hilang, boolean true/false, Promise, tipe lain, gagal baca, atau kontrak modul tidak tersedia. `readNativeMigration(runtime, false)` tidak memanggil init dan hanya memproyeksikan enum whitelist. Jalankan hanya lewat akses operator yang disetujui; tidak menyediakan endpoint evaluasi JavaScript umum. Jangan menampilkan hasil require/store/object mentah atau auth/session/QR/nomor. Pembacaan aman tambahan belum dilakukan ke produksi. Setelah kandidat kelak disetujui, status terautentikasi existing memuat enum nativeMigration yang diamati saat startup.

Script `checkpoint-diagnostics.mjs` tetap hanya memproyeksikan label/count JSON log; konteks non-JSON tidak di-echo.
Selain label: permission/owner numerik dan tipe file/direktori sessions, mount tujuan `/data`, package versions/integrity hash, dan boolean keberadaan capsule cukup untuk audit filesystem. Tidak perlu isi capsule, QR, nomor telepon, auth key, private key, env, database atau backup pelanggan.

## Probe getter read-only — disiapkan, BELUM dijalankan ke produksi

`deploy/streetstore27-openwa/native-migration-probe.mjs` adalah helper operator terpisah, bukan endpoint service. Ia menemukan debugger loopback dari metadata `/proc` Chromium utama di container, menghubungkan `puppeteer.connect` ke **browser yang sudah aktif**, lalu memilih tepat satu halaman `https://web.whatsapp.com/`. Tidak ada `launch`, `newPage`, navigasi/reload, `init`, set IndexedDB/preference, export/checkpoint, logout atau restart. Profile/debugger address/command line tidak dicetak. Bila tidak ada debugger yang bisa diakses, browser ambigu, atau target tidak tunggal, helper gagal tertutup; jangan menyalakan port debugger atau browser baru untuk memaksanya berhasil.

Di halaman aktif, getter dipanggil **satu kali**. `direct` mengklasifikasi hasil langsung; `awaited` mengklasifikasi hasil setelah Promise assimilation dengan timeout **3 detik**. Getter sinkron yang melempar atau `then` accessor yang melempar menghasilkan `read_failed`; rejection async hanya mengubah `awaited`. Tidak membaca seluruh store/identity, tidak mengeluarkan nilai string/objek atau exception. Hasil dibatasi ke `boolean_true`, `boolean_false`, `undefined`, `null`, `promise_thenable`, `other_type`, `read_failed`, `timeout`. Contoh sintetis: `{"direct":"promise_thenable","awaited":"boolean_true"}`. Boolean true setelah await **tidak** membuktikan producer SDK sinkron bisa memakainya; jangan mengganti nilai/adapter otomatis.

**Perintah untuk operator pada host VPS dengan akses existing yang disetujui. Belum dieksekusi dari cloud.** Gunakan checkout PR #90 yang telah ditinjau pada komputer operator/host dengan file helper tersedia, tanpa memasukkan session/kredensial ke checkout. Isi nama container dari inventory existing; jangan recreate/copy session atau membuka browser kedua. Script dikirim melalui stdin dan tidak disalin ke filesystem container:

```bash
OPENWA_CONTAINER='nama-container-openwa-aktif-yang-sudah-diverifikasi'
PROBE_SCRIPT='deploy/streetstore27-openwa/native-migration-probe.mjs'
# Jalankan dari root checkout review. timeout di dalam container hanya membatasi proses helper.
PROBE_RESULT=$(docker exec --user node --workdir /service -i "$OPENWA_CONTAINER" \
  timeout --signal=TERM --kill-after=2s 15s node --input-type=module \
  < "$PROBE_SCRIPT" 2>/dev/null) && PROBE_EXIT=0 || PROBE_EXIT=$?
case "$PROBE_EXIT" in
  0|1)
    if [ -n "$PROBE_RESULT" ]; then printf '%s\n' "$PROBE_RESULT"
    else printf '%s\n' '{"direct":"read_failed","awaited":"read_failed"}'; fi ;;
  124|137) printf '%s\n' '{"direct":"timeout","awaited":"timeout"}' ;;
  *) printf '%s\n' '{"direct":"read_failed","awaited":"read_failed"}' ;;
esac
```

`timeout`/Node/puppeteer-core harus sudah tersedia dalam container existing. Jangan menginstal paket, mengubah konfigurasi Chromium, atau menjalankan helper sebagai root untuk melewati akses gagal. CDP protocol timeout 5 detik dan pembatas helper 15 detik melengkapi timeout await. Getter sinkron tidak bisa dipreempt timer JavaScript; pembatas proses hanya menghentikan helper, tidak mematikan browser. Helper selalu `disconnect()`, tidak `close()`. Kode keluar 0 berarti observasi selesai (bukan berarti checkpoint valid); 1 berarti transport/seleksi gagal, sehingga pasangan `read_failed` tidak membuktikan getter native gagal. Timeout transport/proses juga tidak membuktikan nilai preference. Tidak mengulang otomatis; laporkan hanya dua label dan exit code bila diperlukan.

Pemanggilan lain **hanya bila DevTools runtime yang sama sudah dapat diakses**: evaluasi fungsi `probeMigrationGetter` dari helper di Console halaman WhatsApp aktif dan jalankan `await probeMigrationGetter()`. Jangan menempelkan seluruh file Node ke Console atau mencetak require/store. Jangan membuka port debug publik atau membuat akses browser baru. Perintah `docker exec` di atas menghindari kebutuhan akses UI/QR.

Tes probe memakai VM/native getter fixture dan browser connector fixture, bukan akses CDP produksi nyata. Mencakup direct vs awaited, false/null/undefined/objek, getter/then accessor/rejection gagal, timeout, getter tepat sekali, stripping payload tambahan, target ambigu dan detach tanpa close/newPage.

## Prosedur pembuktian produksi yang MEMERLUKAN persetujuan berikutnya

1. Selesaikan audit schema minimum dan perbaiki producer incomplete identity berbasis bukti terlebih dahulu; review ulang source/CI/image exact SHA. Jangan deploy hardening ini sebagai klaim solusi native identity. Guard kandidat lama yang mem-pin source #88 tidak boleh dilewati; persetujuan manifest source baru terpisah diperlukan.
2. Sebelum restart, wajib ada checkpoint durable asli dari SDK, matched identity, permission/path benar, dan bukti acknowledgement baru tanpa failure setelahnya. Audit lokal privat menguji envelope/checksum tanpa mengungkap isinya. `ready` atau envelope present saja tidak cukup.
3. Ajukan window WA-only, pause/drain worker dan operasi WA dengan operation lock existing; app/DB/GoPay tidak direcreate. Tidak menggandakan atau menjalankan salinan session bersamaan. Snapshot privat dilakukan sesuai fasilitas existing hanya jika diperlukan, tanpa mengulang cleanup disk/backup data yang selesai.
4. Pada window yang disetujui, satu graceful stop → pastikan exit checkpoint tidak gagal → satu start pada image/volume/token/tenant yang disetujui. Batas waktu operator 180 detik; catat status/checkpoint metadata privat, paired identity equality sebagai boolean, dan apakah QR diminta. Jangan membuka endpoint QR atau scan QR untuk meluluskan uji.
5. Sukses hanya bila startup tanpa pairing/QR, matched identity yang sama, lalu acknowledgement checkpoint baru pada proses hasil restore. Tidak mengirim pesan/transaksi customer. Uji no-QR ini masih harus membuktikan native SDK, bukan fixture.
6. Jika checkpoint gagal, identity berbeda, atau QR muncul: hentikan penilaian sebagai FAILED, pertahankan data dan jurnal; jangan logout/reset/delete/retry massal. Recovery operator terpisah, termasuk restart/rollback tambahan, harus mengikuti persetujuan window. Jangan memulihkan database/GoPay ledger atau memperbesar disk untuk menyamarkan blocker.

Tidak ada persetujuan restart, merge, migration atau deploy yang diperoleh melalui dokumentasi ini. Blocker belum tertutup.

### Hasil lokal kandidat ini

82/82 tes service/provider/host SDK lulus pada Node 24.24.0, termasuk suite existing. `node --check` provider/server dan parsing YAML workflow lulus; `git diff --check` bersih. Asset producer SDK asli dijalankan dengan native fixture (hash asset dipin dalam tes), tanpa mengubah/deobfuscate asset. Tidak ada uji pairing browser/native WhatsApp nyata atau pemulihan session sungguhan. CI management dan image baru harus dibaca pada SHA PR ini, bukan pada #89 lama.
