#!/usr/bin/env python3
"""Prepare private OpenWA files; never restart containers or change runtime.env."""
import argparse
import json
import os
from pathlib import Path
import re
import secrets
import uuid
from urllib.parse import urlsplit


def read_env(path):
    result = {}
    for line in path.read_text().splitlines():
        line = line.strip()
        if not line or line.startswith('#'):
            continue
        key, sep, value = line.partition('=')
        if not sep or key in result:
            raise ValueError('Ambiguous environment file')
        if len(value) >= 2 and value[0] == value[-1] and value[0] in "\"'":
            value = value[1:-1]
        result[key] = value
    return result


def private_file(path, value, uid=0):
    # Refuse symlinks and non-regular paths; replace an ordinary file atomically.
    if path.is_symlink() or path.exists() and not path.is_file():
        raise ValueError('Unsafe configuration path')
    candidate = path.with_name('.' + path.name + '.' + secrets.token_hex(8))
    try:
        fd = os.open(candidate, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o400)
        with os.fdopen(fd, 'w') as output:
            output.write(value)
            output.flush()
            os.fsync(output.fileno())
        os.chown(candidate, uid, uid)
        os.replace(candidate, path)
    finally:
        candidate.unlink(missing_ok=True)


def prepare(root, phone=None, uid=1000):
    if phone and not re.fullmatch(r'\+[1-9]\d{7,14}', phone):
        raise ValueError('Use international phone format, for example +6281234567890')
    runtime = read_env(root / 'runtime.env')
    origin = runtime.get('APP_ORIGIN', '')
    url = urlsplit(origin)
    cron = runtime.get('CRON_SECRET', '')
    if url.scheme != 'https' or not url.netloc or url.path or url.query or url.fragment or url.username or url.password:
        raise ValueError('APP_ORIGIN must be a bare HTTPS origin')
    if len(cron) < 32 or '\n' in cron or '\r' in cron:
        raise ValueError('Existing CRON_SECRET is missing or invalid; configure it first')
    directory = root / 'openwa'
    if directory.is_symlink():
        raise ValueError('Unsafe OpenWA directory')
    directory.mkdir(mode=0o700, exist_ok=True)
    os.chmod(directory, 0o700)
    token_file = directory / 'token'
    if token_file.is_symlink():
        raise ValueError('Unsafe token path')
    token = token_file.read_text().strip() if token_file.exists() else secrets.token_hex(32)
    if not re.fullmatch(r'[a-f0-9]{64}', token):
        raise ValueError('Existing token has an invalid format')
    service_file = directory / 'service.env'
    if service_file.is_symlink():
        raise ValueError('Unsafe service path')
    existing = read_env(service_file) if service_file.exists() else {}
    # A paired installation cannot silently switch its expected phone or origin.
    if existing and ((phone and existing.get('OPENWA_PHONE') != phone) or existing.get('APP_ORIGIN') != origin):
        raise ValueError('Disconnect and review the existing OpenWA configuration before changing its phone/origin')
    phone = existing.get('OPENWA_PHONE', '') if existing else (phone or '')
    tenant = str(uuid.UUID(existing['STORE_WHATSAPP_TENANT_ID'])) if existing else str(uuid.uuid4())
    private_file(token_file, token + '\n', uid)
    private_file(directory / 'cron-secret', cron + '\n', uid)
    private_file(service_file, f'OPENWA_PHONE={phone}\nAPP_ORIGIN={origin}\nSTORE_WHATSAPP_TENANT_ID={tenant}\n')
    private_file(directory / 'app.env',
                 'STORE_WHATSAPP_ENABLED=1\nSTORE_WHATSAPP_AUTH_ENABLED=1\nSTORE_WHATSAPP_NOTIFICATIONS_ENABLED=1\n'
                 f'STORE_WHATSAPP_TENANT_ID={tenant}\nSTORE_WHATSAPP_URL=http://streetstore-openwa:8091/\n')
    override = {'services': {'app': {
        'env_file': [str(root / 'runtime.env'), str(directory / 'app.env')],
        'volumes': [f'{token_file}:/run/store-whatsapp-token:ro'],
    }}}
    private_file(directory / 'app.override.json', json.dumps(override, indent=2) + '\n')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--phone', help='Optional initial phone; future changes are saved in the admin dashboard')
    args = parser.parse_args()
    if os.geteuid() != 0:
        raise SystemExit('Run this preparation with sudo')
    os.umask(0o077)
    try:
        prepare(Path('/etc/single-store'), args.phone)
    except (OSError, ValueError, KeyError):
        raise SystemExit('Preparation failed. Check the phone, APP_ORIGIN, CRON_SECRET and existing private configuration. No containers were restarted.')
    print('Private OpenWA configuration prepared. Runtime and containers have not been changed.')
