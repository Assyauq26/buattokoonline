#!/usr/bin/env python3
"""Operator-only rehearsal. Migrates a restored scratch DB, never production."""
import argparse
import fcntl
import hashlib
import json
import os
from pathlib import Path
import re
import secrets
import shutil
import socket
import subprocess
import sys
import tempfile
import time
from urllib.parse import urlsplit, urlunsplit

CURRENT = 'f146d391e40b3fd62563b76375441182783566d3'
TARGET = '82dffbb232b58c34cc9d910a0b4277f7c6d74fb8'
MIGRATION = '20261222040000_wa_recovery_guest_checkout'
MIGRATION_SHA256 = '7b658a1f610fb2ff429294e3e015dbbe1ac4015223220247a8d653ae4f324613'
BACKUPS = Path('/var/backups/single-store')
TABLES = {'User': 'id', 'Product': 'id', 'ProductVariant': 'id', 'Inventory': 'id', 'Order': 'id', 'OrderItem': 'id', 'Payment': 'id', 'WhatsAppIdentity': 'userId'}


class Blocked(Exception):
    pass


def require(ok, code):
    if not ok:
        raise Blocked(code)


def image_references(record):
    require(record.get('source_sha') == TARGET and record.get('deployed') is False, 'MANIFEST_SOURCE')
    images = record.get('images', {})
    require(set(images) == {'app', 'tools', 'openwa'}, 'MANIFEST_IMAGES')
    for kind, reference in images.items():
        require(isinstance(reference, str) and re.fullmatch(
            r'ghcr\.io/assyauq26/streetstore27-' + kind + r'@sha256:[a-f0-9]{64}', reference), 'IMAGE_REFERENCE')
    return images


def validate_inventory(installed, candidate):
    require(isinstance(installed, dict) and bool(installed), 'INSTALLED_INVENTORY')
    require(all(re.fullmatch(r'[a-f0-9]{64}', value) for value in installed.values()), 'INSTALLED_INVENTORY')
    require(set(candidate) - set(installed) == {MIGRATION}, 'MIGRATION_SET')
    require(all(candidate.get(name) == digest for name, digest in installed.items()), 'MIGRATION_HISTORY')
    require(max(installed) < MIGRATION, 'MIGRATION_ORDER')
    require(candidate[MIGRATION] == MIGRATION_SHA256, 'MIGRATION_CONTENT')


def scratch_url(value, database):
    require(bool(re.fullmatch(r'wa_rehearsal_[a-f0-9]{16}', database)), 'SCRATCH_NAME')
    url = urlsplit(value)
    require(url.scheme == 'postgresql' and url.hostname == 'db' and url.port == 5432
            and url.username == 'store_owner' and url.path == '/store' and bool(url.password), 'MIGRATION_DSN')
    return urlunsplit(url._replace(path='/' + database))


def main(args):
    os.umask(0o077)
    require(os.geteuid() == 0 and socket.gethostname() == 'VM-0-17-ubuntu', 'HOST')
    with open('/run/single-store-operation.lock', 'a') as lock:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        sys.path.insert(0, '/opt/single-store/manager')
        import core
        installed = core.read_json('/etc/single-store/version.json')
        require(installed.get('source_sha') == CURRENT, 'CURRENT_SOURCE')
        require(core.read_json(core.STATE).get('domain') == 'streetstore27.id', 'STORE')
        require(shutil.disk_usage('/opt/single-store').free >= 6 * 1024**3, 'DISK')
        images = image_references(core.read_json(args.images))
        backup = Path(args.backup)
        require(not backup.is_symlink() and backup.resolve().parent == BACKUPS.resolve(), 'BACKUP_PATH')
        manifest = core.read_json(backup / 'backup.json')
        require(manifest.get('version', {}).get('source_sha') == CURRENT, 'BACKUP_SOURCE')
        require(set(manifest['files']) == {'database.dump', 'media.tar.gz', 'configuration.tar.gz'}, 'BACKUP_FILES')
        for name, digest in manifest['files'].items():
            require(not (backup / name).is_symlink(), 'BACKUP_SYMLINK')
            h = hashlib.sha256()
            with open(backup / name, 'rb') as file:
                for chunk in iter(lambda: file.read(1024 * 1024), b''):
                    h.update(chunk)
            require(h.hexdigest() == digest, 'BACKUP_CHECKSUM')
        # Pull is optional and never accepts tags or alternate registries.
        for image in images.values():
            if args.pull:
                core.run(['docker', 'pull', image], timeout=900)
            revision = core.run(['docker', 'image', 'inspect', '--format',
                '{{ index .Config.Labels "org.opencontainers.image.revision" }}', image])
            require(revision == TARGET, 'IMAGE_REVISION')
        require(shutil.disk_usage('/opt/single-store').free >= 2 * 1024**3, 'DISK_AFTER_PULL')
        candidate = json.loads(core.run(['docker', 'run', '--rm', '--network', 'none', '--memory', '128m',
            '--pids-limit', '64', '--read-only', '--cap-drop', 'ALL', images['tools'], 'node', '-e',
            "const fs=require('fs'),c=require('crypto');const p='/app/prisma/migrations';"
            "console.log(JSON.stringify(Object.fromEntries(fs.readdirSync(p).sort().filter(n=>fs.existsSync(p+'/'+n+'/migration.sql')).map(n=>[n,c.createHash('sha256').update(fs.readFileSync(p+'/'+n+'/migration.sql')).digest('hex')]))));"]))
        validate_inventory(installed['migrations'], candidate)
        ledger = lambda: json.loads(core.sql('SELECT coalesce(json_object_agg(migration_name,checksum),\'{}\') FROM "_prisma_migrations" WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL;'))
        require(ledger() == installed['migrations'], 'LIVE_LEDGER')
        require(core.sql('SELECT count(*) FROM "_prisma_migrations" WHERE finished_at IS NULL AND rolled_back_at IS NULL;') == '0', 'UNFINISHED_MIGRATION')
        require(core.sql("SELECT to_regclass('public.\"StoreVerification\"') IS NULL;") == 't', 'NEW_TABLE_EXISTS')
        env = dict(line.split('=', 1) for line in Path('/etc/single-store/migration.env').read_text().splitlines() if line and not line.startswith('#'))
        database = 'wa_rehearsal_' + secrets.token_hex(8)
        migration_env = {key: scratch_url(env[key], database) for key in ('DATABASE_URL', 'DIRECT_URL')}
        created = False
        def sql(query):
            return core.dc(['exec', '-T', 'db', 'psql', '-U', 'postgres', '-d', database, '-At', '-v', 'ON_ERROR_STOP=1'], query.encode())
        def snapshot():
            return {table: sql('SELECT count(*)::text || \':\' || md5(coalesce(string_agg(md5(row_to_json(t)::text), \'\' ORDER BY "' + key + '"),\'\')) FROM "' + table + '" t;') for table, key in TABLES.items()}
        try:
            print('WA_REHEARSAL RESTORE_SCRATCH', flush=True)
            core.dc(['exec', '-T', 'db', 'createdb', '-U', 'postgres', '-O', 'store_owner', database])
            created = True
            with open(backup / 'database.dump', 'rb') as file:
                result = subprocess.run(['docker', 'compose', '-f', str(core.COMPOSE), 'exec', '-T', 'db', 'pg_restore', '-U', 'postgres', '--role=store_owner', '-d', database, '--exit-on-error', '--no-owner'], stdin=file, stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=300)
            require(result.returncode == 0, 'SCRATCH_RESTORE')
            before = snapshot()
            config = {'services': {'rehearsal': {'image': images['tools'], 'environment': {**migration_env, 'NODE_OPTIONS': '--max-old-space-size=160'},
                'networks': ['database'], 'mem_limit': '256m', 'pids_limit': 64, 'read_only': True,
                'tmpfs': ['/tmp:rw,nosuid,size=64m'], 'cap_drop': ['ALL'], 'security_opt': ['no-new-privileges:true']}},
                'networks': {'database': {'external': True, 'name': 'single-store_database'}}}
            with tempfile.TemporaryDirectory(prefix='streetstore-wa-rehearsal-') as directory:
                compose = Path(directory) / 'compose.json'
                core.atomic_json(compose, config)
                print('WA_REHEARSAL MIGRATE_SCRATCH', flush=True)
                core.dc(['-p', 'streetstore-wa-rehearsal', 'run', '--rm', '--no-deps', '--pull', 'never', '-T', 'rehearsal', 'npm', 'run', 'db:migrate'], file=compose, timeout=300)
            require(snapshot() == before, 'EXISTING_ROWS_CHANGED')
            applied = json.loads(sql('SELECT json_object_agg(migration_name,checksum) FROM "_prisma_migrations" WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL;'))
            require(applied == candidate, 'SCRATCH_LEDGER')
            require(sql('SELECT relrowsecurity FROM pg_class WHERE oid=\'public."StoreVerification"\'::regclass;') == 't', 'RLS')
            sql('GRANT USAGE ON SCHEMA public TO store_app; GRANT SELECT, INSERT, UPDATE, DELETE ON "StoreVerification" TO store_app;')
            sql('BEGIN; SET LOCAL ROLE store_app; SELECT "id" FROM "StoreVerification" LIMIT 0; ROLLBACK;')
            require(ledger() == installed['migrations'] and core.read_json('/etc/single-store/version.json') == installed, 'LIVE_STATE_CHANGED')
            report = {'source_sha': TARGET, 'current_sha': CURRENT, 'backup': str(backup), 'images': images,
                'migration': MIGRATION, 'migration_sha256': candidate[MIGRATION], 'existing_rows_preserved': True,
                'runtime_access_verified': True, 'production_migrated': False, 'time': int(time.time())}
            core.atomic_json(backup / 'wa-rehearsal.json', report)
            print('WA_MIGRATION_REHEARSAL_OK', flush=True)
        finally:
            if created:
                core.dc(['exec', '-T', 'db', 'dropdb', '-U', 'postgres', database])


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--images', required=True)
    parser.add_argument('--backup', required=True)
    parser.add_argument('--pull', action='store_true', help='Pull exact images using existing Docker registry authentication')
    try:
        main(parser.parse_args())
    except Exception as exc:
        print('WA_REHEARSAL_STOP ' + (str(exc) if isinstance(exc, Blocked) else type(exc).__name__), file=sys.stderr)
        sys.exit(1)
