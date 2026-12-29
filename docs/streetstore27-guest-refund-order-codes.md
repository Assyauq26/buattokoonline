# StreetStore27: refund tamu dan kode pesanan ST

## Basis dan batas rilis

Branch pekerjaan: `feat/guest-refund-order-codes`, ditumpuk di atas PR
[#87](https://github.com/Assyauq26/buattokoonline/pull/87), commit
`edae42a1ca74fad2783521ec6feadc40a3fc724d`. Saat diperiksa, PR tersebut masih
**open/draft**, belum merge. Commit itu sudah memeriksa ulang metode verifikasi
sesudah `lockCommercePolicy` di transaksi checkout dan menguji race perubahan
kebijakan admin. Pekerjaan ini mempertahankan urutan itu dan replay pesanan sukses.
Jangan menggabungkan branch ini langsung ke branch controller/image di `main`
tanpa menyelesaikan dependensi source PR #87 dan basis source WA-nya.

Tidak ada merge, deployment, migrasi produksi, pesan WhatsApp nyata, pembatalan
customer nyata, pembayaran, atau transfer refund nyata dalam pekerjaan ini.

## Temuan audit dan alur

- `/orders/[id]/resolution` sebelumnya mengarahkan pengunjung tanpa sesi ke
  `/login`. API `/api/v1/order-resolutions` juga selalu memanggil `requireUser`;
  `resolution.service.ts` memeriksa user aktif dan kepemilikan order untuk operasi
  `bank`. Cookie tamu checkout tidak memberi akses ke halaman akun tersebut.
- Outbox WhatsApp sebelumnya hanya mengirim status refund dengan tautan umum
  `/account/orders`, yang tetap membutuhkan akun. Menghapus redirect saja tidak
  menyelesaikan otorisasi submit maupun pengiriman link.
- Seller tetap membuat kasus pembatalan dan menjalankan `confirm-cancel` melalui
  otorisasi yang sama. Pemeriksaan dana, resi aktif, barang keluar gudang, nominal,
  stok, dan ledger lama tetap dijalankan sebelum persetujuan refund.
- Definisi dana diterima kini mencakup provider yang sudah ada: `manual`,
  `midtrans`, `streetstore_gopay`, dan `cod`, hanya jika **Payment.status dan
  Order.paymentStatus sama-sama PAID**, jumlah payment cocok dengan total order,
  dan total positif. COD belum dibayar serta transfer belum diverifikasi tidak
  membuat kewajiban refund/link. Provider tak dikenal atau nominal tak cocok
  tetap memerlukan rekonsiliasi.
- Persetujuan pembatalan berbayar/retur membuat akses rekening pada kasus itu.
  Untuk kasus lama, seller membuka **Lanjutkan penanganan → Buat / ganti link
  rekening**. Tombol menghasilkan URL yang dapat dipilih/disalin; seller dapat
  mencabutnya. Link baru dikirim lewat outbox/OpenWA apabila notifikasi toko aktif
  dan penerima tidak melakukan opt-out. Jika kanal nonaktif/terganggu, seller
  dapat membagikan link melalui kanal layanan customer yang biasa digunakan.
- Customer membuka link pribadi di perangkat mana pun tanpa akun/cookie, melihat
  kode pesanan, jumlah refund dan formulir bank/e-wallet. Respons menyatakan
  **data rekening diterima, dana belum ditransfer**. Tidak ada API payout dipanggil.
- Seller berizin `payment.read` melihat rekening lewat proyeksi yang sudah ada;
  `payment.verify` tetap diperlukan untuk mengunci tujuan dan mencatat transfer
  beserta bukti. Status `TRANSFER_RECORDED` adalah catatan seller; pengakuan dana
  diterima dan penyelesaian refund tetap mengikuti workflow lama yang berotorisasi.
  Link rekening tidak memberi akses pengakuan penerimaan/penyelesaian transfer.
- Nominal refund mengikuti snapshot order/ledger aplikasi, bukan instruksi refund
  otomatis gateway. Khusus pembayaran dengan kode unik/selisih nilai di layanan
  eksternal, operator tetap harus merekonsiliasi selisih di ledger penyedia;
  perubahan ini tidak menghapus atau mengubah transaksi/invoice gateway.

## Route, berkas, dan model akses

| Area | Implementasi |
| --- | --- |
| Halaman tamu | `app/src/app/refund/[id]/page.tsx`, `refund/refund.css`, `components/storefront/guest-refund-form.tsx` |
| API tamu | `POST /api/v1/refund-access`, operasi `read` atau `bank` saja; body `id`, `token`, `operation`, opsional `data` |
| API seller | `POST /api/v1/admin/refund-links`, body `id`, `action: issue/revoke`, `requestId` UUID; sesi seller, `order.read` dan `payment.verify` |
| Otorisasi/transaksi | `modules/orders/resolution.service.ts`: `manageRefundAccess`, `readRefundAccess`, `submitRefundAccess` |
| Token/pengiriman | `modules/orders/refund-access.ts`, outbox WA dan `deploy/streetstore27-openwa/service.mjs` |
| Seller UI | `components/admin/refund-link-control.tsx`, `resolution-flow.tsx` |
| Isolasi halaman | `middleware.ts`: no-store, no-referrer, noindex/nofollow/noarchive, CSP hanya origin sendiri, tanpa frame |
| Generator/insert order | `modules/orders/order-number.ts`, `checkout/checkout.service.ts` |
| Identitas/recovery checkout | `checkout/order-identity.ts`, `whatsapp-confirmation.ts`, `verification-guard.ts` |
| Layout kode panjang | `app/admin/orders/simple.css`, `(storefront)/orders/orders.css` |

URL berbentuk `/refund/<resolutionId>#<token>`. Token acak 32 byte (256 bit),
hex 64 karakter, berlaku **7 × 24 jam sejak diterbitkan**, terikat tepat pada
kasus refund. Kode ST dan ID kasus bukan kredensial. Fragmen tidak dikirim dalam
request URL HTTP atau referrer. Sesudah hydration, UI menghapus fragmen dari
history dan menyimpan token hanya di memori komponen; refresh halaman memerlukan
membuka lagi link asli. Token dikirim hanya lewat body POST same-origin; jangan
mengaktifkan perekaman body/session replay pada halaman/API ini di proxy/APM.

Migration aditif `20261229100000_refund_guest_access` menambahkan kolom nullable
berikut ke **OrderResolution** tanpa memperbarui pesanan/refund lama:

| Kolom | Kegunaan |
| --- | --- |
| `bankAccessHash` | SHA-256 token untuk verifikasi, unique index |
| `bankAccessCipher` | Envelope pengiriman terenkripsi, agar outbox retry dapat mengirim link identik tanpa token plaintext di database |
| `bankAccessExpiresAt` | Batas waktu akses |
| `bankAccessRevokedAt` | Pencabutan eksplisit |
| `bankAccessRequestKey` | Identitas operasi issue/revoke terakhir |

Envelope memakai enkripsi authenticated yang sudah ada di `refund-bank.ts` dengan
AAD terpisah `access:<caseId>`, bukan payload rekening. Verifikasi selalu memakai
hash. Kunci memakai `ORDER_DATA_ENCRYPTION_KEY` atau fallback integrasi J&T yang
sudah digunakan aplikasi; kunci harus tersedia sebelum approval membuat link.
Jangan mengganti kunci tersebut sembarangan: rekening lama juga bergantung padanya.
Envelope dibuang pada pencabutan atau ketika seller mengunci transfer.

Operasi yang diizinkan hanya saat `WAITING_BANK`, `WAITING_RETURN`, atau `READY`,
tanpa transfer, dengan jumlah refund positif dan dana terverifikasi. Submit pada
`WAITING_RETURN` mempertahankan kewajiban retur. Semua tahap mulai
`TRANSFER_PENDING`, kasus ditutup/ditolak/tanpa refund, token kedaluwarsa/dicabut
atau token kasus lain ditolak. Token tidak dipakai untuk akses dashboard, daftar
order, alamat, bukti transfer, perubahan jumlah, atau perubahan status payment.
Proyeksi publik tidak mengembalikan nomor rekening/nama customer/bank yang sudah
tersimpan. Nomor rekening tetap string dengan 5–30 digit, termasuk nol depan;
bank dan pemilik memakai validasi server yang sudah ada.

GET halaman/HEAD/preview tidak mengonsumsi akses. POST `read` juga tidak mengubah
kasus. Submit rekening identik adalah idempoten: tanpa event/notifikasi tambahan.
Perubahan isi memerlukan revision terbaru. Semua operasi mengunci **Order** yang
sama dengan operasi seller/payment; jika seller mengunci transfer lebih dahulu,
submit rekening ditolak. Jika perubahan rekening menang, revision seller menjadi
stale dan seller harus memeriksa tujuan yang terbaru. Mengganti link mencabut
token sebelumnya. Audit `requestId` mencegah retry issue lama memutar kembali link
yang sudah diganti. Audit/event tidak berisi token atau rekening lengkap.

API membatasi JSON 4 KiB dan mewajibkan Origin sesuai `APP_ORIGIN`. Kuota PostgreSQL
bersama: baca 120/token/10 menit dan 600 global/menit; submit 15/token/15 menit dan
120 global/menit. Identity bucket berupa hash. Jalur tamu tidak menerapkan kebijakan
login/verifikasi checkout secara retroaktif dan tidak membuat sesi akun.

## WhatsApp dan retry

Outbox tetap memakai trigger transaksi, lease worker, deduplikasi fingerprint,
event ID stabil, retry terbatas dan ledger OpenWA yang sudah ada. Payload durable
berisi ID kasus + hash akses; URL/token plaintext tidak disimpan di payload outbox.
URL direkonstruksi dari envelope sesaat sebelum pengiriman. Retry mengirim event
dan link identik. Jika link dicabut/diganti/ditutup, payload lama menjadi
`superseded`; pemindai link tidak memengaruhi pengiriman/masa berlaku.

OpenWA mengiklankan `refundLinkVersion=1` dan `orderCodeVersion=1`. App tidak
menganggap link terkirim melalui service lama yang belum mendukungnya. Relay
menerima URL refund hanya pada origin instalasi, path UUID dan token hex yang
tepat. History/ledger menyimpan fingerprint, bukan link plaintext. Status
`unknown` tetap tidak dikirim ulang secara buta. STOP, pengaturan notifikasi, dan
session merchant/payment tetap dipertahankan.

## Kode pesanan dan kompatibilitas

Schema sudah memisahkan `Order.id` dan **Order.orderNumber @unique**; tidak perlu
migration/backfill kode. Pesanan baru selalu memakai `ST` + tepat 10 digit dari
`crypto.randomInt(0, 10_000_000_000)`, di-pad dengan nol. Konfirmasi WA baru juga
menggunakan format tersebut. Jalur diagnostik admin blu memakai helper insert yang
sama; PK `blu_test_...`, metode khusus uji, dan larangan pelunasan/pengiriman tetap
dipertahankan. Kode BLU-TEST lama tetap dapat dibaca. Service tetap menerima referensi `ORD-<32 hex>`
untuk challenge lama yang masih berlaku; pesanan baru dari draft lama memperoleh ST.

Insert mengandalkan unique index PostgreSQL, bukan cek ketersediaan dahulu.
Collision khusus `orderNumber` mengulang maksimal lima insert, dengan savepoint
agar transaksi PostgreSQL tetap dapat digunakan. Konflik PK/constraint lain dan
error database tidak diperlakukan sebagai collision kode. Reservasi stok,
payment, snapshot provider, konsumsi cart/intent dan audit hanya terjadi setelah
insert sukses, dalam transaksi yang sama. Gagal total me-rollback seluruh efek.

`chk_...`/`buy_...` tetap menjadi PK idempoten dari actor + request/intent; algoritma
tidak berubah, dipindahkan ke helper bersama. Recovery sesudah commit menggunakan
PK ini, sehingga collision kode WA tidak salah menemukan order lain. Saat selesai,
draft WA menyimpan kode aktual order. Replay sukses mengembalikan order yang sama
bahkan sesudah kebijakan checkout berubah.

Pesanan lama tidak ditulis ulang. Pencarian seller/customer, detail, payment,
refund, notifikasi, invoice dan label menggunakan field `orderNumber` yang sama.
URL order memakai PK yang sama. Referensi callback/webhook/payment attempt,
invoice GoPay, dan `JntShipmentRequest.externalOrderId` yang sudah tersimpan tidak
diubah. Header daftar seller membungkus kode panjang di barisnya sendiri;
thumbnail tidak menyusut dan konten mobile tidak bertumpuk dengan kode.

## Verifikasi lokal

Gunakan Node 22 untuk app dan Node 24 untuk service OpenWA. Database uji harus
PostgreSQL lokal disposable `management_v130_test`; guard test menolak target lain.
Jangan mengarahkan command ini ke database produksi.

```text
cd app
npm ci --no-audit --no-fund
npm run security:prepare
# DATABASE_URL/DIRECT_URL: PostgreSQL disposable lokal saja
npm run db:migrate
npm run typecheck
npm run lint
npm test
# TEST_DATABASE_ENABLED=yes, MANAGEMENT_TEST_DATABASE_URL=target lokal guarded
npm test -- tests/database/order-resolution.test.ts tests/database/wa-recovery-guest.test.ts tests/database/whatsapp-outbox.test.ts tests/database/jnt-cancellation.test.ts
npm run build
cd ..
node tests/guest-refund-browser.mjs
```

Di Windows, hentikan worker/test/server lokal yang memegang Prisma engine sebelum
`prisma generate`/`npm run build` agar DLL dapat diperbarui. Skenario browser
menjalankan server produksi **lokal**, membuat fixture sintetis, mematikan WA,
dan menyimpan screenshot/hasil ke `output/guest-refund-browser/` (gitignored).
Tes persiapan VPS Python memerlukan POSIX ownership/symlink dan tetap wajib di
Linux CI; wrapper tersebut ditandai skip hanya di Windows. Hasil final eksekusi
dicatat pada bagian catatan validasi di bawah.

## Penerapan dan rollback

1. Tinjau/selesaikan dependensi PR #87; cocokkan source/digest aplikasi dan WA yang
   benar-benar berjalan. Jangan memakai branch controller sebagai pengganti source.
2. Backup database dan konfigurasi sesuai prosedur operator. Pastikan `APP_ORIGIN`
   trusted HTTPS, kunci enkripsi yang sama tersedia, serta proxy/APM tidak merekam
   request body/token/rekening. Tidak ada environment secret baru yang wajib.
3. Terapkan migration aditif memakai jalur deployment yang memang mendukung schema
   change; jangan melewati guard deployment lama yang menolak migrasi.
4. Rilis OpenWA yang memahami ST dan link refund terlebih dahulu; pertahankan volume
   session/SQLite/token/tenant yang sama. Periksa capability status privat tanpa
   mencetak kredensial. Challenge ORD lama tetap didukung.
5. Rilis app, verifikasi health dan alur sintetis/staging tanpa mengirim pesan atau
   transaksi ke customer nyata. Untuk refund lama, seller menerbitkan link dari kasus
   aktif. Tidak ada backfill/rotasi massal atau pengiriman massal otomatis.

Rollback utama adalah rollback aplikasi yang **tetap memahami ST dan COD serta
saldo/refund yang sudah tercatat**. Biarkan kolom nullable migration tetap ada;
jangan drop atau restore database yang telah menerima rekening/order/payment
baru. Jangan mengganti kembali kode ST atau PK, atau memulihkan ledger WA/GoPay
dari snapshot lama. Service WA baru kompatibel dengan app lama; jangan downgrade
service ke versi yang menolak ST ketika draft ST masih aktif. Jika halaman tamu
harus dinonaktifkan, rilis perbaikan yang menolak route tamu dan mencabut token,
lalu tangani customer lewat seller; rollback app lama akan memutus link tamu yang
sudah dibagikan, walaupun data rekening/order tetap tersimpan.

## Catatan validasi

Hasil eksekusi akhir diperbarui setelah pemeriksaan selesai. Seluruh penggunaan
database, browser dan provider pada pengujian menggunakan fixture lokal/mock.
