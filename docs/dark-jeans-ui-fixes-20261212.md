# Dark Jeans — perbaikan UI Hubify, 12 Desember 2026

Status: **LIVE DI HUBIFY — siap diuji UI secara manual oleh pemilik.**
Source aplikasi yang dibekukan: `df5714d473e54318f52908327acb862592b0b649`.
Branch: `codex/dark-jeans-ui-fixes`.

Paket: `output/readiness/store-v1.9.3-ui-fixes-final.tar.gz`.
SHA256: `6fbd870db7ce3f727d2e1090fd9ebac2eba4c6064899c60f42a508de13b1383e`.
Ini menggantikan kandidat UI sebelumnya untuk peninjauan berikutnya, bukan
publikasi rilis stabil. Commit sesudah source tersebut hanya menambah pengujian
operasional/laporan; source runtime aplikasi tidak berubah.

## Akar masalah dan perbaikan

| Before | After | Why |
| --- | --- | --- |
| Kategori/Brand bawaan menuju `/shop`; beberapa tautan dianggap aktif karena pathname sama | `/category` dan `/brand` memakai data service database existing; resolver memilih satu tujuan paling spesifik | Tujuan dan indikator sesuai isi halaman |
| Menu fallback muncul kembali ketika seller menyembunyikan semua menu | Konfigurasi kosong/tersembunyi dihormati; hanya nilai bawaan historis yang identik diperbaiki saat render | Tautan, label, urutan dan pilihan seller tetap terjaga tanpa menulis ulang database |
| Wishlist memakai lingkaran putih dan warna generik; status asynchronous dapat menerima klik berulang | Heart 36px, latar gelap transparan, border halus, putih/emas; request lock, pemulihan saat gagal dan sinkronisasi props/server | Branding konsisten dan satu mutasi per permintaan; mekanisme database tidak diubah |
| Selector header lama hanya menyasar anak langsung root, sementara Dark Jeans memiliki shell tambahan | Header/announcement shell dihapus dari layout pada produk mobile; topbar produk memiliki ruang yang tepat; desktop tetap memakai header Dark Jeans | Tidak ada dua lapis sticky atau gutter kosong; kontrol tersembunyi tidak dapat difokuskan |
| Galeri memiliki `aspect-ratio:1/1` untuk semua foto | Dark Jeans memakai `naturalWidth/naturalHeight` per URL aktif; resize tinggi tidak memicu snap ulang | Rasio asli, tanpa crop; swipe, thumbnail, keyboard dan fullscreen tetap tersedia |
| Menu panjang berpotensi menekan kontrol pada laptop | Navigasi desktop dapat menyusut dan scroll di areanya sendiri; drawer ditutup saat URL berubah | Tidak mendorong layout halaman keluar viewport |

Galeri menggunakan `object-fit:contain`. Rasio diketahui setelah foto didekode;
skeleton awal hanya sementara. Rasio yang sudah diketahui disimpan per URL dan
rasio sebelumnya dipertahankan selama foto berikutnya dimuat. Foto sangat tinggi
(rasio di bawah0,35) mengecilkan frame secara proporsional terhadap viewport,
bukan memotong foto atau menambah padding di dalam frame. Keyboard dan preferensi
reduced-motion tidak menjalankan transisi ukuran. Classic/Immersive tidak
mengaktifkan mode adaptif ini.

## File perubahan

- `components/dark-jeans/{navigation.ts,shell.tsx,dark-jeans.css}`:
  tujuan navigasi, active state tunggal, header mobile dan styling wishlist.
- `app/(storefront)/{category,brand}/page.tsx` dan
  `components/storefront/catalog-directory.tsx`: direktori nyata/empty state.
- `app/(storefront)/shop/page.tsx`: mempertahankan filter kategori/brand legacy
  beserta pagination; route detail `/category/[slug]` dan `/brand/[slug]` existing
  tetap digunakan.
- `components/storefront/{wishlist-button.tsx,product-card.tsx}`:
  tampilan, aksesibilitas dan siklus mutasi wishlist existing.
- `components/storefront/{product-gallery.tsx,gallery-ratio.ts,product-detail.css}`
  dan `app/(storefront)/product/[slug]/page.tsx`: galeri adaptif khusus Dark Jeans.
- `modules/appearance/schema.ts`: default URL baru; tidak ada migrasi/penulisan
  ulang konfigurasi seller yang sudah tersimpan.
- Unit tests untuk navigation, shell, directory, wishlist dan galeri;
  `installer/hubify_ui_pilot.py`, serta pengujian operasional di `tests/`.

Path frontend di atas relatif terhadap `app/src/` repository.

## Validasi non-browser

- 59 tes terarah awal lulus: navigasi, wishlist, galeri, kartu produk, promo,
  voucher dan kompatibilitas tema/footer.
- Suite Linux Node22: 107 file lulus, 814 tes lulus, 2 dilewati.
- Perubahan shell terakhir: 18 tes Linux tambahan lulus, termasuk menu kustom,
  menu tersembunyi dan perpindahan route melalui riwayat.
- TypeScript lulus; lint file terkait tanpa error. Dua import tidak terpakai
  yang terdeteksi pada pemeriksaan pertama telah dihapus.
- Build Next.js Linux berhasil mengompilasi dan memeriksa tipe. Warning utility
  easing yang ambigu merupakan warning existing; tidak ada perubahan dependensi.
- Kontrak deployment app-only lulus: database/proxy/tools, network, volume,
  secret path dan installation UUID tidak berubah.
- Tidak ada perubahan Prisma schema/migration, role, akun, produk, pesanan,
  stok, konfigurasi pembayaran/pengiriman atau konfigurasi runtime platform.
- Tidak menjalankan Playwright, browser automation atau screenshot automation.

## Deployment dan rollback

Target hanya Hubify, menggunakan operator root dengan verifikasi identitas mesin,
exact SHA/digest paket, checksum seluruh source, kompatibilitas ledger dan lock
operasi. Build dibatasi satu CPU, RAM1792MiB dan total memory/swap3072MiB.
Aktivasi memakai image digest immutable dan `compose up --no-deps --no-build`
untuk service app saja. Tidak menjalankan migrasi atau bootstrap.

Sebelum aktivasi, operator membuat backup terenkripsi lengkap, menyimpan compose,
metadata versi dan baseline sebelumnya. Kegagalan kesehatan mengembalikan app,
compose dan metadata sebelumnya tanpa restore/reset database atau sequence floor.
Konfigurasi platform, proxy, environment, secret/trust root dan DB dijaga checksum.

Rollback manual setelah aktivasi (di VPS, root terotorisasi):

```sh
sudo python3 /opt/btos-platform/operator/hubify-ui-pilot.py rollback \
  --sha df5714d473e54318f52908327acb862592b0b649 \
  --digest 6fbd870db7ce3f727d2e1090fd9ebac2eba4c6064899c60f42a508de13b1383e
```

## Checklist UI manual pemilik

- Desktop/laptop/tablet/mobile: Home, Shop, Kategori, Brand dan Promo memiliki
  tujuan benar, dan hanya satu menu aktif pada navigasi yang terlihat.
- Buka kategori/brand nyata dan periksa produk sesuai filter; empty state tidak
  menampilkan data contoh. Periksa juga menu kustom dan pilihan tersembunyi.
- Wishlist: tambah/hapus, refresh, status emas, pengguna belum login, serta klik
  gambar menuju detail tanpa terganggu tombol wishlist.
- Detail produk: satu header, kembali/logo/wishlist/share tersedia pada mobile,
  tanpa ruang kosong di atas foto; desktop tidak memiliki header produk tambahan.
- Foto persegi/landscape/portrait: rasio asli, tidak crop, tanpa frame kosong;
  swipe, thumbnail, panah keyboard, pergantian variasi dan fullscreen sinkron.
- Tombol beli/keranjang tetap terjangkau, tidak menimpa informasi, dan tidak ada
  horizontal scroll halaman akibat layout.
- Preview Classic/Immersive, hero, New Arrival, promo/voucher dan footer tetap
  sesuai. Jangan menerbitkan perubahan dekorasi yang tidak memang diinginkan.

Publikasi stabil v1.9.3 dan distribusi seller tetap menunggu persetujuan terpisah
setelah UI diperiksa pemilik.

## Hasil aktivasi dan pemeriksaan live

Image aktif: `sha256:22e7a923da0a467ad5389f2c0f00e0acc686d2efcfdb415c8b2b7d102a05f303`.
Runtime Linux Node.js22.24.0. Metadata v1.9.3 ditandai sebagai
`owner-authorized-unpublished-ui-pilot`; tidak ada tag/rilis stabil v1.9.3.
Source aktif tetap exact SHA di atas; commit pengujian/laporan berikutnya tidak
mengubah source aplikasi yang sudah dibangun.

HTTP200 terverifikasi untuk `/`, `/shop`, `/category`, `/brand`,
`/shop?flash=1`, detail kategori database dan detail produk nyata. Setiap
navigasi katalog memiliki satu `aria-current=page` sesuai route. Galeri adaptif
dan penanda kepemilikan header produk terdapat pada HTML live; stylesheet baru
berhasil dimuat. Ini pemeriksaan struktur HTTP, bukan verifikasi visual browser.
Database memiliki satu kategori dan nol brand, sehingga empty state Brand adalah
hasil data nyata. Detail brand diuji pada unit test; tidak ada brand dummy dibuat.

Wishlist anonim mempertahankan ajakan masuk dengan tautan
`/login?redirectTo=/wishlist`, sesuai kontrak existing (bukan redirect halaman
otomatis). Tidak ada mutasi wishlist pada akun production dalam pengujian ini.
Mutasi tambah/hapus, kegagalan, request ganda, sinkronisasi dan login continuation
diuji menggunakan unit test. Log container baru tidak menunjukkan error runtime
yang diperiksa.

Snapshot privat sebelum/sesudah membuktikan seluruh14 tabel terlindungi identik,
termasuk produk, stok, pelanggan, pesanan, pembayaran dan konfigurasi dekorasi.
Tidak ada migrasi database. Platform tetap pada
`cd687e61bf61193ef04030b5f3edcaecc0263fc0` dengan image/config yang sama.
Kelima container tetap berjalan, aplikasi dan kedua database sehat.

Backup sebelum aktivasi:
`/var/backups/btos-encrypted/20261212T070844Z.tar.gz.aesgcm`.
Kedua dump database benar-benar dipulihkan pada PostgreSQL16 sementara;
autentikasi dekripsi, checksum seluruh isi dan integritas SQLite lulus. Source
database production tidak direstore/reset. Salinan terenkripsi di laptop:
`C:/Users/HYPE AI/.codex/private/btos-recovery-20261212/production-ui-before-deploy-070844.tar.gz.aesgcm`.
SHA256 ciphertext cocok: `a839803eef7f605a9da07ef90d77fa08b8254f16c03f2c610afe5a1a8e69315e`.
Kunci enkripsi tetap pada custody operator/DPAPI yang telah diverifikasi sebelumnya.

Checkpoint rollback:
`/opt/single-store/ui-pilots/df5714d473e54318f52908327acb862592b0b649/checkpoint`.
Image aplikasi sebelumnya tetap tersimpan. Rollback production tidak dijalankan
karena kesehatan dan data lulus; operator rollback app-only tersedia, dan tidak
melakukan downgrade/restore database atau menghapus sequence floor updater.

Commit yang dipush di branch perbaikan: `8a9f41b` (UI utama), `50b138f`
(operator app-only), `df5714d` (menu kustom/shell final), `e369468`, `6b261bc`,
`854cede` (pemeriksaan HTTP, data guard dan kontrak login), diikuti laporan ini.
Tidak ada force push, GitHub Actions, PR otomatis, atau distribusi ke seller.

Bukti terstruktur: `assets/updater-readiness/hubify-ui-fixes-live.json`.
