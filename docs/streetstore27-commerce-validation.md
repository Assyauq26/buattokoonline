# Validasi kandidat commerce StreetStore27

> Status terbaru 30 Desember 2026: runtime app/OpenWA dan ledger sudah
> diverifikasi read-only cocok dengan `edae42a` (#87), meskipun PR masih draft.
> CI SHA #87 dan #88 `307b8d2` sukses; kandidat integrasi memerlukan CI exact SHA
> tersendiri. Angka lokal di bawah tetap catatan historis. Bukti runtime dan
> prosedur rilis terbaru: [paket persetujuan](streetstore27-release-approval-20261230.md).

Tanggal: 29 Desember 2026. Status: kandidat review, belum live.

| Pemeriksaan | Hasil |
| --- | --- |
| Unit suite lengkap aplikasi, Node 22.24.0 | 136 file; 1.018 lulus, 2 skipped existing |
| Regresi database PostgreSQL disposable | 5 file; 82 lulus |
| Service OpenWA, Node 24.24.0 | 40 lulus |
| Typecheck | Lulus |
| ESLint seluruh src | 0 error; 49 warning existing (img dan unused declarations) |
| Production build Next.js, Node 22 | Lulus |
| Workflow candidate image YAML | Valid; tanpa SSH/deployment; exact-commit CI gate |
| Repository boundary | Lulus |
| git diff --check | Lulus |

Perintah aplikasi: `npm run typecheck`, `npm run lint`, `npm test`, `npm run build`, dijalankan dari `app` dengan Node 22. Service: `node --test deploy/streetstore27-openwa/service.test.mjs` dengan Node 24 sesuai image service. `node tests/repository-boundary.mjs` memeriksa batas source/secret. Tidak ada dependency produksi baru; binary PostgreSQL dan Node lokal dipasang di scratch di luar repository untuk pengujian saja.

Regresi database menjalankan lima suite existing yang diperluas: `wa-recovery-guest`, `phone-account`, `jnt-cancellation`, `order-resolution`, dan `customer-account`. Database `management_v130_test` baru/disposable pada loopback port 5549, binary PostgreSQL 19.0. Seluruh migrasi diterapkan ke database uji, bukan produksi. Dalam rilis nyata, ledger existing tidak diulang; hanya dua migrasi baru yang belum tercatat dijalankan. Suite CI existing memakai PostgreSQL 16 dan tetap wajib lulus pada SHA kandidat.

Cakupan tambahan: tiga kombinasi COD/non-COD, backend method allowlist, idempotensi request paralel, reservasi dan commit stok, kupon berubah/kuota terakhir, nominal COD final, payload J&T COD=total/non-COD=0 dan handover tetap belum lunas, perubahan pembayaran/login/metode saat challenge aktif, akses pembayaran guest existing, browser-only cart/intent claim, permission dan audit pengaturan, capability mismatch, OTP dan pesan pendaftaran/login/checkout, verified identity dibanding nomor kontak, purpose berbeda, replay, expiry, batas percobaan, wrong sender/browser, serta pelunasan COD tepat sekali oleh staff berwenang.

UI diuji dengan jsdom: metode pembayaran yang tersedia, selector mode WA, login OTP tanpa password, konfirmasi kode, error/expired, profil pendaftaran, serta regresi email/Google dan pengiriman. Ini bukan uji visual browser produksi atau bukti responsivitas pada perangkat nyata.

Seluruh provider WA, kurir dan pembayaran dalam tes merupakan mock. Tidak mengirim OTP/pesan ke pelanggan nyata, tidak memanggil transaksi GoPay/J&T production, tidak mengaktifkan COD production, tidak membangun image pada VPS, dan tidak mengklaim pairing/settlement production telah terbukti.

Probe `/api/v1/health` publik memberikan HTTP 200/status ok tanpa source SHA. Identitas image/container dan SHA runtime produksi masih harus diverifikasi operator sebelum rilis. Tidak ada workflow image atau deployment produksi yang dipicu dalam sesi ini. PR/CI GitHub merupakan pemeriksaan terpisah dari hasil lokal ini.

## Regresi race kebijakan checkout — PR #87

Validasi proof (browser-owned operation/purpose/user/payload/expiry) tetap dilakukan sebelum pencarian replay. Pemeriksaan mode saat ini ditunda sampai sesudah `lockCommercePolicy(tx)` didapat. Guard dipanggil ulang memakai transaction client yang sama sebelum order, payment, stok atau keranjang dimutasi. Replay yang cocok dikembalikan sebelum enforcement kebijakan baru; proof/payload berbeda tetap ditolak.

Tes memakai dua transaksi PostgreSQL: admin memegang advisory lock, checkout melewati validasi awal dan mencapai lock, lalu admin menyimpan mode baru dan commit. Perubahan pesan → OTP menggagalkan pembuatan order tanpa efek stok/payment/cart; perubahan pesan → keduanya tetap mengizinkan pesan. Setelah sukses, perubahan mode/pembayaran/login tidak menduplikasi atau menghalangi replay order tersebut.

Hasil pemeriksaan perbaikan: 23 tes database recovery/guest/commerce lulus; 9 unit test guard/confirmation lulus; typecheck Node 22 lulus. Lint src dijalankan terpisah. Kontrol negatif dengan menghilangkan pemanggilan guard setelah lock membuat tes pesan → OTP gagal sebagaimana diharapkan, lalu kode perbaikan dipulihkan dan suite database diluluskan. Database disposable PostgreSQL 19.0 dan provider mock; tidak ada perubahan produksi atau transaksi/pesan nyata.
