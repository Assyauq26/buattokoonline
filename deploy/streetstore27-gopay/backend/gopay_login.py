"""Interactive owner login. Run inside the gateway container from a trusted terminal."""
import argparse
import getpass
import hashlib
import hmac
import os
import re
import sys
import time

import httpx
from qrismerchantid.core.exceptions import ApiException
from providers import gopay_client

from engine import validate_qr


class SetupError(Exception):
    pass


def otp_exchange(client, stage, **fields):
    """Report the stage and safe status. Provider messages can contain credentials."""
    try:
        return client.auth.login(method="otp", **fields)
    except ApiException as exc:
        status = exc.http_status
        if status == 429:
            hint = "Batas permintaan tercapai. Tunggu sebelum mencoba lagi."
        elif status in (401, 403):
            hint = "Akses ditolak. Periksa apakah akun dapat masuk melalui aplikasi resmi GoPay Merchant."
        elif status in (400, 422):
            hint = "Periksa nomor yang terdaftar." if "phone_number" in fields else "Periksa kode dan masa berlakunya."
        elif isinstance(status, int) and 500 <= status <= 599:
            hint = "Layanan GoPay bermasalah. Coba kembali nanti."
        else:
            hint = "SDK tidak dapat memakai respons ini."
        raise SetupError(f"{stage}: GoPay menjawab HTTP {status}. {hint}") from None
    except httpx.TimeoutException:
        raise SetupError(f"{stage}: waktu tunggu koneksi habis. Periksa apakah OTP sudah diterima sebelum mengulang.") from None
    except httpx.RequestError:
        raise SetupError(f"{stage}: koneksi jaringan ke GoPay gagal. Periksa koneksi VPS.") from None
    except ValueError:
        hint = "Periksa format nomor HP Indonesia." if "phone_number" in fields else "SDK tidak dapat memakai hasil verifikasi."
        raise SetupError(f"{stage}: {hint}") from None
    except Exception:
        raise SetupError(f"{stage}: terjadi kesalahan internal SDK. Hubungi pengelola gateway.") from None


def saved_qris():
    origin = os.environ["SITE_URL"].rstrip("/")
    if not origin.startswith("https://"):
        raise SetupError("SITE_URL harus memakai HTTPS.")
    body = b'{"operation":"read-gopay-setup"}'
    timestamp = str(int(time.time()))
    secret = os.environ["GATEWAY_WEBHOOK_SECRET"].encode()
    signature = hmac.new(secret, timestamp.encode() + b"." + body, hashlib.sha256).hexdigest()
    headers = {
        "Content-Type": "application/json",
        "X-Gateway-Timestamp": timestamp,
        "X-Gateway-Signature": signature,
    }
    if os.environ.get("SITE_SERVICE_TOKEN"):
        headers["OAI-Sites-Authorization"] = "Bearer " + os.environ["SITE_SERVICE_TOKEN"]
    response = httpx.post(origin + "/api/gateway/setup/gopay", content=body, headers=headers,
                          follow_redirects=False, trust_env=False, timeout=15)
    if response.status_code == 409:
        raise SetupError("Simpan QRIS GoPay dahulu di halaman admin /admin/qris.")
    response.raise_for_status()
    payload = response.json()["payload"]
    validate_qr(payload)
    return payload


def safe_label(value):
    return "".join(c for c in str(value) if c.isprintable())[:120]


def choose_merchant(client):
    offset = 0
    while True:
        page = client.merchants.search(from_=offset, size=20)
        hits = page.get("hits")
        if page.get("success") is False or not isinstance(hits, list) or not hits:
            raise SetupError("Tidak ada toko yang bisa dipilih pada akun ini.")
        for index, hit in enumerate(hits, start=1):
            print(f"{index}. {safe_label(hit.get('merchant_name', ''))} ({safe_label(hit['id'])})")
        total = page.get("total")
        has_more = len(hits) == 20 and (not isinstance(total, int) or offset + len(hits) < total)
        prompt = "Nomor toko" + (" atau n untuk halaman berikutnya" if has_more else "")
        choice = input(prompt + " (Enter untuk batal): ").strip()
        if not choice:
            raise SetupError("Dibatalkan.")
        if choice.lower() == "n" and has_more:
            offset += len(hits)
            continue
        if choice.isascii() and choice.isdigit() and len(choice) <= 2 and 1 <= int(choice) <= len(hits):
            merchant = hits[int(choice)-1]
            if not re.fullmatch(r"[A-Za-z0-9_-]{1,128}", str(merchant["id"])):
                raise SetupError("ID toko dari provider tidak valid.")
            return merchant
        raise SetupError("Pilihan toko tidak valid. Koneksi sebelumnya tetap berlaku.")


def connect():
    payload = saved_qris()
    tags = validate_qr(payload)
    print(f"QRIS tersimpan: {safe_label(tags['59'])}, {safe_label(tags['60'])}")
    phone = input("Nomor HP GoPay Merchant Anda (Enter untuk batal): ").strip()
    if not phone:
        raise SetupError("Dibatalkan.")
    client = gopay_client(timeout=15, max_retries=0)
    try:
        challenge = otp_exchange(client, "Meminta OTP", phone_number=phone)
        if not isinstance(challenge, dict) or not challenge.get("otp_token"):
            raise SetupError("Meminta OTP: respons GoPay tidak memuat konfirmasi untuk melanjutkan.")
        code = getpass.getpass("OTP dari GoPay (tersembunyi): ").strip()
        if not code:
            raise SetupError("Dibatalkan.")
        session = otp_exchange(client, "Memverifikasi OTP", otp=code, otp_token=challenge["otp_token"])
        if not isinstance(session, dict) or not session.get("access_token"):
            raise SetupError("GoPay belum menyetujui login.")
        merchant = choose_merchant(client)
        print(f"Toko pilihan: {safe_label(merchant.get('merchant_name', ''))} ({safe_label(merchant['id'])})")
        if input("Toko ini menerima pembayaran dari QRIS di atas? Ketik YA: ").strip() != "YA":
            raise SetupError("Dibatalkan.")
        if saved_qris() != payload:
            raise SetupError("QRIS tersimpan berubah. Ulangi agar toko dan QRIS cocok.")
        response = httpx.post(
            "http://127.0.0.1:8080/providers/gopay",
            headers={"Authorization": "Bearer " + os.environ["GATEWAY_API_KEY"]},
            json={"merchant_id": merchant["id"], "payload": payload,
                  "access_token": session["access_token"], "refresh_token": session.get("refresh_token") or ""},
            timeout=120, follow_redirects=False, trust_env=False,
        )
        if response.status_code == 409:
            raise SetupError("Gateway menolak pergantian toko. Periksa invoice yang masih berjalan.")
        response.raise_for_status()
        if response.json().get("ok") is not True:
            raise SetupError("Gateway belum mengonfirmasi koneksi.")
        print("GoPay terhubung. Perbarui status koneksi di halaman admin.")
    finally:
        client.client.close()


def main():
    parser = argparse.ArgumentParser(description="Hubungkan toko GoPay menggunakan OTP.")
    parser.add_argument("--check", action="store_true", help="Periksa QRIS tersimpan tanpa meminta OTP")
    args = parser.parse_args()
    try:
        if args.check:
            saved_qris()
            print("QRIS tersimpan dan bisa dibaca. Login dapat dimulai.")
        elif sys.stdin.isatty() and sys.stderr.isatty():
            connect()
        else:
            raise SetupError("Gunakan terminal SSH interaktif untuk login.")
        return 0
    except SetupError as exc:
        print(str(exc), file=sys.stderr)
    except (KeyboardInterrupt, EOFError):
        print("Dibatalkan.", file=sys.stderr)
    except Exception:
        # SDK exception messages can include provider response data.
        print("Koneksi gagal. Periksa nomor, OTP, atau status layanan sebelum mengulang.", file=sys.stderr)
    return 1


if __name__ == "__main__":
    sys.exit(main())
