# Persiapan image dan uji migrasi StreetStore27

Kandidat aplikasi tetap `82dffbb232b58c34cc9d910a0b4277f7c6d74fb8`, yang lulus
CI aplikasi/database/browser. Branch ops hanya menambah prosedur persiapan.

## Build di GitHub

Pada workflow **Management release verification**, pilih branch
`ops/streetstore27-wa-release-images-20261222` dan centang
**Build ONLY pinned WA recovery/guest checkout images; no VPS deployment**.

Job ops memeriksa CI pada SHA tetap di atas, menjalankan tes OpenWA dengan Node 24,
lalu membangun tiga image linux/amd64: app/runtime, app/tools, dan OpenWA. Semua image
memiliki label revision SHA kandidat. Manifest `wa-release-images.json` dicatat pada
ringkasan dan artifact. Digest wajib dipakai saat pull; jangan gunakan tag latest.
Job ini tidak memiliki akses SSH/VPS dan tidak menjalankan migrasi produksi.

## Pemeriksaan operator pada VPS

Skrip `deploy/streetstore27-wa-rehearsal.py` hanya menerima VPS toko yang sudah ada,
source produksi `f146d391e40b3fd62563b76375441182783566d3`, dan tiga referensi GHCR
pada digest tetap. Gunakan script dari commit ops yang telah direview dan periksa
checksum unduhannya sebelum menjalankannya sebagai root.

Simpan manifest dari run build yang sukses sebagai file lokal root-only. Jalankan:

```bash
sudo python3 /path/to/streetstore27-wa-rehearsal.py \
  --images /path/to/wa-release-images.json \
  --backup /var/backups/single-store/20261222-080131-3bb77257 \
  --pull
```

Jika GHCR meminta autentikasi, pemilik memasukkan kredensial registry melalui prompt
Docker pada VPS; jangan kirim token melalui chat atau menaruhnya di argumen shell.
Skrip tidak membuat kredensial atau mengubah visibility package. Flag `--pull` opsional
jika semua image pada digest yang diminta sudah berada di VPS.

Skrip mengambil operation lock yang sama, memverifikasi checksum backup, label image,
ledger produksi, riwayat migrasi lama dan checksum persis satu migration baru.
Database scratch dibuat dengan nama acak `wa_rehearsal_<hex>`, dipulihkan dari backup,
lalu dimigrasikan menggunakan tools image dengan batas RAM 256 MiB. DSN diubah secara
internal agar hanya menunjuk database scratch. Seluruh output perintah yang dapat
memuat DSN ditangkap secara privat oleh executor bawaan; tidak dicetak ke chat.

Pemeriksaan mencakup fingerprint baris tabel pelanggan/produk/stok/pesanan/pembayaran,
ledger kandidat, RLS tabel baru, serta akses role runtime. Database scratch dibersihkan
pada akhir proses. Hasil sukses: `WA_MIGRATION_REHEARSAL_OK`, dengan laporan privat di
folder backup sebagai `wa-rehearsal.json`.

**Skrip ini tidak memigrasikan database produksi, mengganti container, mengubah env,
mengaktifkan fitur, mengubah pairing WhatsApp, atau menulis metadata versi produksi.**
Cutover produksi memerlukan langkah operator berikutnya yang direview setelah laporan
rehearsal dan kapasitas VPS diperiksa. Ikuti panduan rilis utama
`streetstore27-wa-recovery-guest-checkout.md`; app-only workflow tetap tidak digunakan.
