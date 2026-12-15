"""Short-lived GoPay login challenges for the admin payment screen."""
import hashlib
import json
import logging
import os
import re
import secrets
import time
from uuid import uuid4

import httpx
from fastapi import HTTPException
from qrismerchantid.core.exceptions import ApiException
from qrismerchantid.gopay import qris

from providers import gopay_client, fetch_transactions, scope_for
from engine import Conflict


logger = logging.getLogger(__name__)


def otp_failure(code, status=503, upstream=None):
    """Internal metadata only; never forward provider messages or bodies."""
    detail = {'code': code}
    if type(upstream) is int and 100 <= upstream <= 599:
        detail['upstream_status'] = upstream
    return HTTPException(status, detail)


class OtpFlow:
    def __init__(self, engine):
        self.engine = engine
        with engine.db() as db:
            db.execute('''CREATE TABLE IF NOT EXISTS gopay_challenges(
                id TEXT PRIMARY KEY, owner TEXT NOT NULL, phone_hash TEXT NOT NULL,
                payload_hash TEXT NOT NULL, encrypted TEXT NOT NULL, stage TEXT NOT NULL,
                expires_at INTEGER NOT NULL, next_request_at INTEGER NOT NULL,
                attempts INTEGER NOT NULL DEFAULT 0)''')
            db.execute('CREATE INDEX IF NOT EXISTS gopay_challenge_owner ON gopay_challenges(owner)')

    def _read(self, challenge_id, owner, stage):
        now = int(time.time())
        with self.engine.db() as db:
            row = db.execute('SELECT * FROM gopay_challenges WHERE id=? AND owner=?',
                             (challenge_id, owner)).fetchone()
        if not row or row['expires_at'] <= now or row['stage'] != stage:
            raise HTTPException(409, 'Sesi verifikasi berakhir. Mulai lagi dari nomor HP.')
        return row, json.loads(self.engine.cipher.decrypt(row['encrypted'].encode()))

    def _store(self, challenge_id, state, stage, expires_at=None):
        encrypted = self.engine.cipher.encrypt(json.dumps(state).encode()).decode()
        with self.engine.db() as db:
            db.execute('UPDATE gopay_challenges SET encrypted=?,stage=?,expires_at=? WHERE id=?',
                       (encrypted, stage, expires_at or int(time.time()) + 300, challenge_id))

    def start(self, owner, phone, payload):
        phone = re.sub(r'[^0-9]', '', phone)
        if phone.startswith('62'):
            phone = '0' + phone[2:]
        elif phone.startswith('8'):
            phone = '0' + phone
        if not re.fullmatch(r'08[0-9]{8,12}', phone):
            raise otp_failure('INVALID_PHONE', 400)
        now = int(time.time())
        phone_hash = hashlib.sha256(phone.encode()).hexdigest()
        with self.engine.db() as db:
            row = db.execute('SELECT next_request_at FROM gopay_challenges WHERE owner=? AND phone_hash=? ORDER BY next_request_at DESC LIMIT 1',
                             (owner, phone_hash)).fetchone()
        if row and row['next_request_at'] > now:
            raise otp_failure('LOCAL_COOLDOWN', 429)
        device_id = str(uuid4())
        client = None
        try:
            client = gopay_client(timeout=15, max_retries=0, otp_device_id=device_id)
            challenge = client.auth.login(method='otp', phone_number=phone)
        except ApiException as exc:
            # This is an upstream GoPay decision, not a gateway connectivity check.
            # Log the status only: provider messages/bodies may contain account data.
            status = exc.http_status if type(exc.http_status) is int else 0
            logger.warning('GoPay OTP start rejected: upstream_http_status=%s', status)
            if status == 429:
                raise otp_failure('UPSTREAM_RATE_LIMIT', 429, status) from None
            if status in (400, 422):
                raise otp_failure('UPSTREAM_REJECTED', 400, status) from None
            if status in (401, 403):
                raise otp_failure('UPSTREAM_AUTH_DENIED', 503, status) from None
            if 200 <= status < 300:
                raise otp_failure('UPSTREAM_INVALID_RESPONSE', 503, status) from None
            raise otp_failure('UPSTREAM_HTTP_ERROR', 503, status) from None
        except httpx.TimeoutException:
            logger.warning('GoPay OTP start failed: category=timeout')
            raise otp_failure('UPSTREAM_TIMEOUT', 503) from None
        except httpx.RequestError:
            logger.warning('GoPay OTP start failed: category=network')
            raise otp_failure('UPSTREAM_NETWORK', 503) from None
        except Exception as exc:
            logger.warning('GoPay OTP start failed: error_class=%s', type(exc).__name__)
            raise otp_failure('INTERNAL_ERROR', 503) from None
        finally:
            if client is not None:
                client.client.close()
        if not isinstance(challenge, dict) or not isinstance(challenge.get('otp_token'), str) or not challenge['otp_token']:
            logger.warning('GoPay OTP start failed: category=invalid_challenge')
            raise otp_failure('UPSTREAM_INVALID_RESPONSE', 503)
        challenge_id = secrets.token_urlsafe(32)
        duration = challenge.get('otp_expires_in')
        duration = min(300, max(30, duration)) if isinstance(duration, int) else 300
        expires = now + duration
        encrypted = self.engine.cipher.encrypt(json.dumps({'otp_token': challenge['otp_token'], 'otp_device_id': device_id, 'payload': payload}).encode()).decode()
        with self.engine.db() as db:
            db.execute('DELETE FROM gopay_challenges WHERE owner=? AND next_request_at<=?', (owner, now))
            db.execute('INSERT INTO gopay_challenges(id,owner,phone_hash,payload_hash,encrypted,stage,expires_at,next_request_at) VALUES(?,?,?,?,?,?,?,?)',
                       (challenge_id, owner, phone_hash, hashlib.sha256(payload.encode()).hexdigest(),
                        encrypted, 'otp', expires, now + 60))
        length = challenge.get('otp_length')
        return {'challenge_id': challenge_id, 'expires_at': expires, 'resend_at': now + 60,
                'otp_length': length if isinstance(length, int) and 4 <= length <= 8 else None,
                'masked_phone': phone[:4] + '••••' + phone[-3:]}

    def verify(self, owner, challenge_id, code):
        row, state = self._read(challenge_id, owner, 'otp')
        device_id = state.get('otp_device_id')
        if not device_id:
            raise HTTPException(409, 'Sesi verifikasi perlu diperbarui. Minta OTP baru.')
        if row['attempts'] >= 5:
            raise HTTPException(429, 'Terlalu banyak percobaan. Minta OTP baru.')
        if not re.fullmatch(r'[0-9]{4,8}', code):
            raise HTTPException(400, 'Masukkan kode OTP yang diterima.')
        with self.engine.db() as db:
            db.execute('UPDATE gopay_challenges SET attempts=attempts+1 WHERE id=?', (challenge_id,))
        client = gopay_client(timeout=15, max_retries=0, otp_device_id=device_id)
        try:
            session = client.auth.login(method='otp', otp=code, otp_token=state['otp_token'])
        except ApiException as exc:
            # Provider auth/version/host errors can also be 4xx: they do NOT
            # prove that the user mistyped a fresh OTP. Never log OTP or tokens.
            status = exc.http_status
            logger.warning('GoPay OTP exchange rejected: status=%s', status if type(status) is int else 'unknown')
            if exc.http_status == 429:
                raise HTTPException(429, 'Terlalu banyak percobaan OTP. Tunggu sebelum mencoba lagi.') from None
            if exc.http_status in (400, 401, 403, 422):
                raise HTTPException(400, 'GoPay menolak verifikasi OTP. Penyebab bisa kode, sesi, atau koneksi portal merchant.') from None
            raise HTTPException(503, 'Verifikasi GoPay belum tersedia.') from None
        except Exception:
            raise HTTPException(503, 'Verifikasi GoPay belum tersedia.') from None
        finally:
            client.client.close()
        if not isinstance(session, dict) or not session.get('access_token'):
            raise HTTPException(503, 'GoPay belum menyetujui login.')
        state = {'payload': state['payload'], 'access_token': session['access_token'],
                 'refresh_token': session.get('refresh_token') or ''}
        self._store(challenge_id, state, 'merchant')
        return {'ok': True}

    def merchants(self, owner, challenge_id, offset):
        row, state = self._read(challenge_id, owner, 'merchant')
        client = gopay_client(access_token=state['access_token'], refresh_token=state['refresh_token'], timeout=15, max_retries=0)
        try:
            page = client.merchants.search(from_=offset, size=20)
        except Exception:
            raise HTTPException(503, 'Daftar toko belum dapat dimuat.') from None
        finally:
            client.client.close()
        hits = page.get('hits') if isinstance(page, dict) else None
        if not isinstance(hits, list):
            raise HTTPException(503, 'Daftar toko belum dapat dimuat.')
        stores = [{'id': str(hit['id']), 'name': str(hit.get('merchant_name') or 'Toko tanpa nama')[:120]}
                  for hit in hits if isinstance(hit, dict) and re.fullmatch(r'[A-Za-z0-9_-]{1,128}', str(hit.get('id', '')))]
        state['seen_stores'] = {**state.get('seen_stores', {}), **{s['id']: s['name'] for s in stores}}
        self._store(challenge_id, state, 'merchant', row['expires_at'])
        total = page.get('total')
        return {'stores': stores, 'has_more': len(hits) == 20 and (not isinstance(total, int) or offset + len(hits) < total)}

    def confirm(self, owner, challenge_id, merchant_id, current_payload):
        row, state = self._read(challenge_id, owner, 'merchant')
        if hashlib.sha256(current_payload.encode()).hexdigest() != row['payload_hash']:
            raise HTTPException(409, 'QRIS berubah selama verifikasi. Mulai ulang koneksi.')
        if merchant_id not in state.get('seen_stores', []):
            raise HTTPException(400, 'Pilih toko dari daftar akun merchant.')
        qr_name = dict(qris.parse(current_payload)).get('59', '')
        account_name = state['seen_stores'][merchant_id]
        same_name = bool(qr_name) and ' '.join(qr_name.casefold().split()) == ' '.join(account_name.casefold().split())
        # Display names can legitimately differ (e.g. QRIS adds an outlet suffix).
        # Never infer ownership from a prefix, substring, or browser checkbox.
        # Only an operator who independently checked the official merchant QR
        # may approve this exact merchant ID + complete QRIS payload hash.
        binding = hashlib.sha256(('gopay:' + merchant_id + ':' + row['payload_hash']).encode()).hexdigest()
        approved = bool(qr_name) and os.environ.get('GOPAY_QRIS_NAME_OVERRIDE_BINDING', '') == binding
        if not same_name and not approved:
            logger.warning('GoPay merchant confirmation blocked: category=qris_name_mismatch')
            raise HTTPException(409, 'QRIS dan akun merchant belum dapat dipastikan sesuai.')
        credentials = {'merchant_id': merchant_id, 'merchant_name': state['seen_stores'][merchant_id], 'access_token': state['access_token'],
                       'refresh_token': state['refresh_token'], 'store_id': '', 'token': ''}
        try:
            credentials, transactions = fetch_transactions('gopay', credentials, verify=True)
            scope = scope_for('gopay', credentials)
            self.engine.configure('gopay', scope, credentials, current_payload)
            self.engine.record_poll('gopay', credentials, transactions, scope)
        except Conflict:
            raise HTTPException(409, 'Masih ada invoice aktif pada toko sebelumnya.') from None
        except Exception:
            raise HTTPException(400, 'Akses transaksi toko belum dapat diverifikasi.') from None
        with self.engine.db() as db:
            db.execute('DELETE FROM gopay_challenges WHERE id=?', (challenge_id,))
        return {'ok': True, 'merchant_id': merchant_id}
