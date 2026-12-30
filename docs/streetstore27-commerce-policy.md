# StreetStore27 — checkout, COD, dan verifikasi WhatsApp

> Pembaruan read-only 30 Desember 2026: produksi sudah menjalankan SHA #87
> `edae42a1ca74fad2783521ec6feadc40a3fc724d`; 40 migrasi termasuk dua migration
> commerce/login WA sudah selesai dan checksum cocok. Bagian historis di bawah
> mencatat kondisi saat implementasi, bukan status live terbaru. Gunakan
> [paket persetujuan rilis](streetstore27-release-approval-20261230.md) untuk
> integrasi controller/main, satu migration refund yang tersisa, dan blocker disk.

Kandidat implementasi untuk ditinjau, **belum dideploy**. Tidak ada perubahan pengaturan produksi, pengiriman WA pelanggan, transaksi pembayaran nyata, build di VPS, reset session, reset database, atau perubahan konfigurasi GoPay.

## Source yang diperiksa

Pada 29 Desember 2026, remote aplikasi `feat/streetstore27-wa-recovery-guest-checkout-20261222` masih menunjuk `82dffbb232b58c34cc9d910a0b4277f7c6d74fb8`. Ref operasi image/cutover/resume juga diperiksa: tidak ada perbedaan pada `app/src`, `app/prisma`, dan `deploy/streetstore27-openwa` terhadap baseline aplikasi tersebut. Remote `main` menunjuk `056b3935e5314678d94fc254741bd7ec872500ae` dan diperlakukan sebagai controller, bukan baseline aplikasi.

Checkout baru: `feat/streetstore27-commerce-policy-20261229`, dibuat dari remote aplikasi tersebut. Working tree lama `wa-commerce-full` yang berisi perubahan staged/unstaged dipertahankan.

Probe publik `/api/v1/health` memberikan HTTP 200 dan status `ok`, tetapi tidak mengekspos SHA. Karena tidak ada akses SSH produksi dalam sesi ini, SHA image/container produksi **belum terverifikasi**. Sebelum rilis, operator wajib mencocokkan `/etc/single-store/version.json`, checkout source, OCI revision image, digest container aktif, migration ledger, dan jurnal cutover terakhir. Jika berbeda dari baseline, hentikan rilis dan rebase/review kandidat terhadap source runtime yang sebenarnya.

## Menu dan default

Menu **Admin → Pengaturan → Checkout & Verifikasi**, URL `/admin/settings/checkout`. Halaman dan endpoint POST `/api/v1/admin/commerce` memerlukan `store.customize.publish` serta pemeriksaan staff aktif. Simpan menggunakan audit existing `commerce.settings_saved` dengan konfigurasi sebelum/sesudah.

| Pengaturan | Default ketika belum disimpan |
| --- | --- |
| COD | Nonaktif |
| Non-COD | Aktif; mengikuti konfigurasi pembayaran existing |
| Wajib login sebelum order | Tidak; guest mengikuti feature flag existing |
| Pendaftaran WA | Pesan WA |
| Login WA | Perilaku lama: nomor + password |
| Konfirmasi checkout | Pesan WA |

Mode WA yang dapat dipilih per alur: OTP, pesan, atau keduanya. `legacy_password` hanya menjaga perilaku login sebelumnya; form menyediakan perpindahan eksplisit ke tiga mode baru. Menyimpan pengaturan lain tidak otomatis mengubah login produksi. Setidaknya COD atau non-COD harus aktif, diperiksa server maupun UI.

Non-COD tetap mencakup transfer bank, Midtrans, dan QRIS GoPay yang sudah tersedia. Menonaktifkan non-COD menolak order baru, bukan memutus pembayaran order lama. Backend memeriksa kebijakan kembali di transaksi yang sama dengan stok, harga, kupon, ongkir, dan pembuatan order. Beli Sekarang, keranjang, checkout guest, server action, dan API order menggunakan enforcement yang sama.

## COD dan pengiriman

COD memakai `Payment.provider=cod`, `Payment.method=cod`, payment/order payment status `PENDING_PAYMENT`, dan order status `PROCESSING`. Tidak ada gateway online, kode unik QRIS, rekening transfer, atau tenggat pembayaran online pada order COD. Stok tetap direservasi. Total final dihitung server: subtotal + ongkir − diskon. Tidak menerima nominal COD dari browser; batas nominal Rp1–Rp99.999.999.

Paket COD dapat dikemas/diserahkan/dilacak tanpa dianggap lunas. J&T menerima `cod=0` untuk non-COD dan `cod=Order.total` untuk COD; ongkir sudah masuk total dan tidak ditambahkan lagi. `Payment.amount` harus sama dengan total snapshot. Dispatch/reissue/reconciliation mengikuti ledger idempotensi existing.

Pengaturan toko, environment J&T, dan persetujuan COD production merupakan tiga hal terpisah. Untuk environment production, pembuatan order COD J&T dan AWB memerlukan `JNT_PRODUCTION_COD_APPROVED=1` di samping guard existing. Aktifkan flag tersebut hanya setelah konfirmasi resmi aktivasi akun dari J&T. Sandbox lulus tidak mengaktifkan production.

Setelah paket berstatus `DELIVERED`, admin dengan `payment.verify` melihat **Catat pelunasan COD** pada detail order. Admin harus mencocokkan dana dan referensi settlement kurir. Pencatatan mengunci order/payment, memeriksa nominal penuh, mencatat `COD_COLLECTED`, mengubah payment menjadi PAID dan mengubah reservasi menjadi penjualan tepat sekali. Tracking delivered sendiri tidak melunasi COD dan COD belum lunas tidak dapat diselesaikan secara finansial. Pembatalan sebelum penyerahan memakai resolution existing dan melepas reservasi tanpa refund fiktif. Retur COD belum dibayar setelah keluar gudang memerlukan rekonsiliasi operator; tidak ada pelunasan/refund otomatis dari status tracking.

## Login dan kepemilikan browser

Login wajib diperiksa saat memulai konfirmasi serta di transaksi pembuatan order. Guest lama tetap boleh membuka pembayaran miliknya melalui cookie dan verifikasi checkout yang sudah selesai. Guest tidak memperoleh session akun/role atau digabung dengan akun karena kesamaan nomor telepon.

Keranjang tetap dapat dibuat saat menjelajah tanpa login. Checkout mengarahkan ke login sambil mempertahankan URL intent/pilihan. Setelah pelanggan masuk dan melanjutkan checkout, hanya keranjang dan intent guest yang dibuktikan cookie browser asli yang dipindahkan ke akun yang sedang masuk. Identitas, order, dan histori pembayaran guest tidak dipindahkan. Penggabungan jumlah melebihi 99 ditolak agar tidak membuang kuantitas diam-diam. Anonymous Buy Now ketika login diwajibkan memakai cookie intent HttpOnly existing.

Login email/password serta Google/Clerk tetap tersedia. Login WA OTP tidak meminta password tambahan dan hanya menerima identitas WA customer yang telah diverifikasi; nomor kontak biasa tidak cukup. Akun admin/inaktif, nomor yang berubah, atau session version yang berubah tidak dapat menggunakan challenge customer. Reset password dan penautan WA tetap memakai purpose dan nomor tertaut existing.

## Kontrak WA dan keamanan

OpenWA tetap mengiklankan `recoveryCheckoutVersion: 1` untuk kompatibilitas, ditambah `commerceVerificationVersion: 2`. Versi 2 menambah inbound login dan OTP checkout dengan reference order. Aplikasi memeriksa service ready/versi 2 saat memilih mode baru; feature flag recovery/checkout juga harus aktif. Service lama atau gagal menghasilkan error, bukan fallback verifikasi.

Pendaftaran OTP: 4 angka, kedaluwarsa 3 menit. Login/checkout OTP: 6 angka, 3 menit. Pesan: kode 8 karakter, 10 menit. Cooldown, rate limit, lima percobaan OTP, cookie browser HttpOnly/Secure, tenant/audience, purpose, reference checkout, claim atomik, dan exchange sekali pakai digunakan kembali. Transport tersimpan di draft/challenge, tidak diambil ulang dari request verifikasi. Perubahan metode yang tidak lagi diizinkan ditolak pada penyelesaian. Request ID yang sama dengan metode/payload berbeda ditolak.

Pesan harus diterima OpenWA dari pengirim yang cocok; wa.me bukan bukti. Nomor tujuan berasal dari konfigurasi pengirim service existing. OTP/password/proof tidak ditaruh di localStorage atau log. UI hanya menyimpan metadata publik pesan pendaftaran di sessionStorage; OTP dan password berada dalam state memori sementara. Response checkout publik tidak menyertakan proof, payload internal, atau user ID.

## Schema dan rilis

Dua migrasi additive baru:

1. `20261229090000_commerce_policy`: tabel singleton `CommerceSetting`, karena penyimpanan existing adalah konfigurasi khusus integrasi atau tampilan, bukan pengaturan bisnis checkout.
2. `20261229091000_wa_login_purpose`: memperluas CHECK purpose menjadi termasuk `login`. Tidak membuat ulang atau menjalankan ulang migrasi `StoreVerification` lama; row, RLS, ledger, dan data existing dipertahankan.

Urutan rilis yang harus direview operator:

1. Verifikasi runtime identity dan source terbaru sebagaimana bagian pertama. Pertahankan guard main/controller, backup dan inventaris migrasi existing. SHA kandidat harus merupakan turunan source runtime yang cocok.
2. CI `management.yml` wajib hijau pada commit kandidat tepat. Workflow manual `commerce-images.yml` menolak build jika full management verification pada commit tersebut belum sukses. Workflow hanya membangun/publish image app/tools/OpenWA pada runner GitHub dan mengeluarkan artifact digest dengan `deployed:false`; tidak memiliki SSH/deployment produksi. Daftarkan workflow controller melalui PR terpisah yang hanya berisi file workflow, lalu dispatch ref aplikasi yang benar.
3. Gunakan image dengan digest immutable dari commit yang sama. Inventaris dua migrasi baru terhadap ledger produksi. Jalankan migrasi baru satu kali melalui image tools dalam proses operator yang direview; jangan menyentuh ledger lama atau menjalankan cutover/resume bertarget SHA lama. Guard deployment umum memang menolak perubahan schema/workflow; jangan melemahkannya untuk kandidat ini.
4. Rilis OpenWA versi 2 terlebih dahulu dengan volume/session/token/tenant/nomor existing yang sama. Pertahankan ledger. Periksa ready, dua versi protokol dan identitas pasangan; tidak menguji ke pelanggan nyata.
5. Rilis app dari image kandidat. Jaga origin, feature flags existing, volume dan container GoPay. Periksa health, akses admin, email/Google, pembayaran lama dan menu baru. Tidak ada build app/Chromium di VPS 2 GB.
6. Default tetap COD off dan metode produksi lama. Setelah review runtime, aktifkan opsi yang dipilih lewat menu. Aktivasi COD J&T production memerlukan persetujuan akun dan flag terpisah, tidak dapat digantikan toggle toko.

Rollback sebelum ada order COD: hentikan start challenge baru, biarkan challenge selesai/kedaluwarsa, pulihkan app/image/config sebelumnya sesuai jurnal operator, dan pertahankan schema additive. Service versi 2 kompatibel dengan app lama, sehingga boleh dipertahankan. Jangan mengembalikan database, migration ledger, WA session, atau GoPay ledger.

Jika sudah ada order COD, app lama tidak memahami lifecycle COD. Jangan rollback app secara buta: hentikan penerimaan COD baru, pertahankan pembayaran/pengiriman order existing, dan lakukan forward fix atau rilis rollback yang tetap mendukung COD. Konfigurasi metode baru perlu dikembalikan eksplisit sebelum service diturunkan. Pelunasan/penjualan yang sudah dicatat tidak boleh dibatalkan lewat restore data.

## Validasi

Pengujian lokal menggunakan provider WA/pembayaran/kurir mock, database PostgreSQL disposable terpisah dan Node.js 22 untuk aplikasi. OpenWA diuji dengan Node.js 24 sesuai Dockerfile. Database lokal menggunakan binary PostgreSQL 19.0; verifikasi CI PostgreSQL 16 existing tetap merupakan gerbang rilis tersendiri.

- Unit suite lengkap, pengujian UI dan kebijakan pembayaran/verifikasi.
- Regresi database: checkout/guest/recovery, akun customer, pendaftaran/login WA, resolution, J&T cancellation/reissue/tracking, serta nominal payload COD dan non-COD.
- Service OpenWA: 40 tes, termasuk sender/browser/purpose/reference, replay, expiry, attempts, pembatalan, switching transport, OTP checkout dan pesan login.
- Typecheck, lint, production build Node.js 22, validasi YAML workflow dan pemeriksaan diff.

Lihat `streetstore27-commerce-validation.md` untuk angka dan hasil final. Pengiriman WA sungguhan, transaksi nyata GoPay, aktivasi COD production, pemeriksaan pairing produksi, browser produksi dan deployment image belum dibuktikan oleh tes mock/lokal ini.
