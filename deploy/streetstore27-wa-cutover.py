#!/usr/bin/env python3
"""Reviewed root-only WA migration cutover; no builds or database rollback."""
import argparse
import copy
import fcntl
import hashlib
import importlib.util
from importlib.machinery import SourceFileLoader
import json
import os
from pathlib import Path
import secrets
import shutil
import socket
import sqlite3
import subprocess
import sys
import tarfile
import tempfile
import time

ROOT = Path('/opt/single-store')
CONFIG = Path('/etc/single-store')
JOURNAL = CONFIG / 'wa-cutover.json'
WA_COMPOSE = Path('/opt/streetstore27-openwa-c2c5d9d89dbd/deploy/streetstore27-openwa/compose.yaml')
WA_NEXT = CONFIG / 'openwa/wa-release-compose.json'
CURRENT = 'f146d391e40b3fd62563b76375441182783566d3'
TARGET = '82dffbb232b58c34cc9d910a0b4277f7c6d74fb8'
REPO = 'https://github.com/Assyauq26/buattokoonline.git'
HELPERS = {
    '/usr/local/sbin/streetstore27-wa-rehearsal': '018eb1ba8a68c2d9d3695fabee78c3ecddad2a4c59782fba63f3f83b96db6d0e',
    '/usr/local/sbin/streetstore27-gh-deploy': 'b1f5541919848ab2b017efd0a0bd663f972fd770cd3e7ed2fc91e6ba4755ba87',
}

class Blocked(Exception):
    pass

def require(value, code):
    if not value:
        raise Blocked(code)

def digest(path):
    with open(path, 'rb') as file:
        return hashlib.file_digest(file, 'sha256').hexdigest()

def load_helper(name, path):
    require(not Path(path).is_symlink() and digest(path) == HELPERS[path], 'HELPER_CHECKSUM')
    spec = importlib.util.spec_from_loader(name, SourceFileLoader(name, path))
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module

def app_plan(before, image, version, enabled):
    result = copy.deepcopy(before)
    service = result['services']['app']
    require(isinstance(service.get('environment', {}), dict), 'APP_ENV_LAYOUT')
    service.pop('build', None)
    service['image'] = image
    service.setdefault('environment', {}).update(STORE_BUILD_SHA=TARGET,
        STORE_UPDATE_CHANNEL='streetstore-gh-approved', STORE_INSTALLED_VERSION=version,
        STORE_WHATSAPP_RECOVERY_CHECKOUT_ENABLED='1' if enabled else '0')
    return result

def wa_plan(before, image):
    result = copy.deepcopy(before)
    require(result.get('name') == 'streetstore27-openwa', 'WA_PROJECT')
    require(set(result['services']) == {'streetstore-openwa', 'whatsapp-worker'}, 'WA_SERVICES')
    for service in result['services'].values():
        service.pop('build', None)
        service['image'] = image
    return result

def migration_plan(image):
    return {'services': {'migration': {'image': image, 'env_file': ['/etc/single-store/migration.env'],
        'environment': {'NODE_OPTIONS': '--max-old-space-size=160'}, 'networks': ['database'],
        'mem_limit': '256m', 'pids_limit': 64, 'read_only': True, 'tmpfs': ['/tmp:rw,nosuid,size=64m'],
        'cap_drop': ['ALL'], 'security_opt': ['no-new-privileges:true']}},
        'networks': {'database': {'external': True, 'name': 'single-store_database'}}}

def row_fingerprints(core, tables):
    return {table: core.sql('SELECT count(*)::text || \':\' || md5(coalesce(string_agg(md5(row_to_json(t)::text), \'\' ORDER BY "' + key + '"),\'\')) FROM "' + table + '" t;') for table, key in tables.items()}

def ledger(core):
    require(core.sql('SELECT count(*) FROM "_prisma_migrations" WHERE finished_at IS NULL AND rolled_back_at IS NULL;') == '0', 'UNFINISHED_MIGRATION')
    return json.loads(core.sql('SELECT coalesce(json_object_agg(migration_name,checksum),\'{}\') FROM "_prisma_migrations" WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL;'))

def wa_status(core, fingerprint=None, version=None):
    return core.dc(['exec', '-T', 'app', 'node', '-e', r'''
const fs=require('fs'),assert=require('assert/strict'),{createHash}=require('crypto');
const expected=JSON.parse(fs.readFileSync(0,'utf8'));
(async()=>{assert.equal(process.env.STORE_WHATSAPP_ENABLED,'1');assert.equal(process.env.STORE_WHATSAPP_AUTH_ENABLED,'1');
const token=fs.readFileSync('/run/store-whatsapp-token','utf8').trim();assert.match(token,/^[a-f0-9]{64}$/);
const url=new URL(process.env.STORE_WHATSAPP_URL||'http://streetstore-openwa:8091/');
assert.equal(url.protocol,'http:');assert.equal(url.hostname,'streetstore-openwa');assert.equal(url.port,'8091');
assert.equal(url.pathname,'/');assert.ok(!url.username&&!url.password&&!url.search&&!url.hash);
const res=await fetch(new URL('session/status',url),{method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:'{}',signal:AbortSignal.timeout(12000)});
assert.ok(res.ok);const state=await res.json();assert.equal(state.status,'ready');assert.equal(state.phone,state.expectedPhone);assert.ok(state.phone);
if(expected.version!==null)assert.equal(state.recoveryCheckoutVersion,expected.version);
const fp=createHash('sha256').update(JSON.stringify([state.phone,state.expectedPhone,process.env.STORE_WHATSAPP_TENANT_ID,token])).digest('hex');
if(expected.fingerprint!==null)assert.equal(fp,expected.fingerprint);process.stdout.write(fp);
})().catch(()=>process.exit(1));
'''], json.dumps({'fingerprint': fingerprint, 'version': version}).encode(), timeout=20)

def wa_up(core, compose):
    core.dc(['up', '-d', '--no-deps', '--no-build', '--wait', '--wait-timeout', '120', 'streetstore-openwa', 'whatsapp-worker'], file=compose, timeout=180)

def stop_wa(core, compose):
    core.dc(['stop', '-t', '30', 'whatsapp-worker', 'streetstore-openwa'], file=compose, timeout=90)

def mounts(core, name):
    value = json.loads(core.run(['docker', 'inspect', '-f', '{{json .Mounts}}', name]))
    return sorted((item.get('Type'), item.get('Name', ''), item['Source'], item['Destination'], item.get('RW')) for item in value)

def restore(core, journal):
    # Never restore the database or overwrite session/ledger data automatically.
    core.atomic_json(core.COMPOSE, journal['old_compose'])
    wa_up(core, journal['wa_rollback'])
    core.dc(['up', '-d', '--no-deps', '--no-build', '--wait', '--wait-timeout', '120', 'app'], timeout=180)
    core.healthy()
    core.public_health(core.read_json(core.STATE))
    old = copy.deepcopy(journal['installed'])
    try:
        if ledger(core) == journal['candidate_migrations']:
            old['migrations'] = journal['candidate_migrations']
            journal['schema_retained'] = True
    except Exception:
        journal['schema_review_required'] = True
    core.atomic_json(CONFIG / 'version.json', old)
    core.atomic_json(journal['baseline_path'], journal['old_baseline'])
    journal['status'] = 'rolled_back_schema_review' if journal.get('schema_retained') or journal.get('schema_review_required') else 'rolled_back'
    core.atomic_json(JOURNAL, journal)
    if journal.get('timer_active'):
        core.run(['systemctl', 'start', 'single-store-maintenance.timer'])

def main(args):
    os.umask(0o077)
    require(os.geteuid() == 0 and socket.gethostname() == 'VM-0-17-ubuntu', 'HOST')
    require(not (ROOT / 'manager').is_symlink(), 'MANAGER_PATH')
    sys.path.insert(0, str(ROOT / 'manager'))
    import core
    import updater
    base = load_helper('wa_rehearsal', '/usr/local/sbin/streetstore27-wa-rehearsal')
    controller = load_helper('approved_controller', '/usr/local/sbin/streetstore27-gh-deploy')
    with open('/run/single-store-operation.lock', 'a') as lock:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        if args.recover:
            require(JOURNAL.exists(), 'NO_JOURNAL')
            journal = core.read_json(JOURNAL)
            require(journal.get('target') == TARGET and journal.get('status') not in ('complete', 'rolled_back'), 'RECOVERY_STATE')
            restore(core, journal)
            print('WA_CUTOVER_RECOVERED_SCHEMA_REVIEW_REQUIRED')
            return
        require(args.check or args.confirm == 'MIGRATE STREETSTORE27', 'CONFIRMATION')
        if JOURNAL.exists():
            require(core.read_json(JOURNAL).get('status') == 'complete', 'PREVIOUS_OPERATION_REQUIRES_REVIEW')
        print('WA_CUTOVER CHECK_CONFIGURATION', flush=True)
        installed, state = controller.required_target(core, CURRENT)
        require(shutil.disk_usage(ROOT).free >= 6 * 1024**3, 'DISK')
        before = core.read_json(core.COMPOSE)
        require(not Path(core.COMPOSE).is_symlink(), 'COMPOSE_PATH')
        mode = controller.checkout_mode(before)
        runtime_digest = digest(CONFIG / 'runtime.env')
        core.healthy(); core.public_health(state)
        payment_fingerprint = controller.check_gateway_from_app(core, mode)
        wa_fingerprint = wa_status(core)
        report_path = Path(args.backup) / 'wa-rehearsal.json'
        require(report_path.resolve().parent.parent == Path('/var/backups/single-store') and not report_path.is_symlink(), 'REHEARSAL_PATH')
        report = core.read_json(report_path)
        images = base.image_references(core.read_json('/etc/single-store/wa-release-images.json'))
        require(report.get('images') == images and report.get('source_sha') == TARGET and report.get('current_sha') == CURRENT
            and report.get('production_migrated') is False and report.get('existing_rows_preserved') is True
            and report.get('runtime_access_verified') is True and 0 <= time.time() - report['time'] <= 86400, 'REHEARSAL_REPORT')
        for image in images.values():
            metadata = json.loads(core.run(['docker', 'image', 'inspect', image]))[0]
            require(metadata['Os'] == 'linux' and metadata['Architecture'] == 'amd64'
                and metadata['Config']['Labels']['org.opencontainers.image.revision'] == TARGET, 'IMAGE_REVISION')
        print('WA_CUTOVER SOURCE_PREPARATION', flush=True)
        stage = ROOT / 'development-sources' / ('streetstore-gh-' + TARGET[:12])
        require(not stage.is_symlink() and not stage.parent.is_symlink(), 'SOURCE_STAGE_PATH')
        created_source = not stage.exists()
        if created_source:
            core.run(['git', 'clone', '--filter=blob:none', '--no-checkout', REPO, stage], timeout=600)
        require((stage / '.git').is_dir() and core.run(['git', '-C', stage, 'remote', 'get-url', 'origin']) == REPO, 'SOURCE_ORIGIN')
        if not created_source:
            require(core.run(['git', '-C', stage, 'rev-parse', 'HEAD']) == TARGET, 'SOURCE_STAGE_SHA')
            require(not core.run(['git', '-C', stage, 'status', '--porcelain']), 'SOURCE_DIRTY')
        core.run(['git', '-C', stage, 'fetch', '--no-tags', 'origin', TARGET, CURRENT], timeout=600)
        core.run(['git', '-C', stage, 'checkout', '--detach', TARGET], timeout=120)
        require(core.run(['git', '-C', stage, 'rev-parse', 'HEAD']) == TARGET, 'SOURCE_SHA')
        require(core.run(['git', '-C', stage, 'remote', 'get-url', 'origin']) == REPO, 'SOURCE_ORIGIN')
        core.run(['git', '-C', stage, 'merge-base', '--is-ancestor', CURRENT, TARGET])
        require((stage / 'VERSION').read_text().strip() == installed['version'], 'PRODUCT_VERSION')
        paths = core.run(['git', '-C', stage, 'diff', '--name-only', CURRENT, TARGET]).splitlines()
        require(paths and not any(path.startswith(('installer/', '.github/')) or path in ('deploy/compose.yaml', 'deploy/streetstore27-gopay/compose.yaml') or path.startswith('deploy/streetstore27-gopay/backend/') for path in paths), 'INFRASTRUCTURE_CHANGED')
        candidate = core.inventory(stage)
        base.validate_inventory(installed['migrations'], candidate)
        migration_env = dict(line.split('=', 1) for line in (CONFIG / 'migration.env').read_text().splitlines() if line and not line.startswith('#'))
        for key in ('DATABASE_URL', 'DIRECT_URL'):
            base.scratch_url(migration_env[key], 'wa_rehearsal_' + 'a' * 16)
        require(ledger(core) == installed['migrations'] and report['migration_sha256'] == candidate[base.MIGRATION], 'MIGRATION_INVENTORY')
        require(core.sql("SELECT to_regclass('public.\"StoreVerification\"') IS NULL;") == 't', 'NEW_TABLE_EXISTS')
        old_wa = json.loads(core.dc(['config', '--format', 'json'], file=WA_COMPOSE))
        wa_cid = core.run(['docker', 'inspect', '-f', '{{.Id}}', 'streetstore27-openwa-streetstore-openwa-1'])
        require(core.run(['docker', 'inspect', '-f', '{{index .Config.Labels "com.docker.compose.project.config_files"}}', wa_cid]) == str(WA_COMPOSE), 'WA_COMPOSE_DRIFT')
        old_wa_image = core.run(['docker', 'inspect', '-f', '{{.Image}}', wa_cid])
        old_wa['services']['streetstore-openwa']['image'] = old_wa_image
        old_wa['services']['whatsapp-worker']['image'] = core.run(['docker', 'inspect', '-f', '{{.Image}}', 'streetstore27-openwa-whatsapp-worker-1'])
        require(old_wa['services']['whatsapp-worker']['image'] == old_wa_image, 'WA_WORKER_IMAGE_DRIFT')
        old_app = core.run(['docker', 'inspect', '-f', '{{.Image}}', 'single-store-app-1'])
        app_id = core.run(['docker', 'image', 'inspect', '-f', '{{.Id}}', images['app']])
        old_mounts = mounts(core, wa_cid)
        data_mount = [item for item in old_mounts if item[0] == 'volume' and item[3] == '/data']
        require(len(data_mount) == 1, 'WA_VOLUME')
        volume = Path(data_mount[0][2])
        require(volume.resolve().is_relative_to('/var/lib/docker/volumes') and not volume.is_symlink(), 'WA_VOLUME_PATH')
        gateway_cid = controller.gateway_container(core, stage)
        controller.gateway_health(core, stage)
        gateway_mounts = json.loads(core.run(['docker', 'inspect', '-f', '{{json .Mounts}}', gateway_cid]))
        gateway_data = [m for m in gateway_mounts if m.get('Destination') == '/data' and m.get('Type') == 'volume']
        require(len(gateway_data) == 1, 'GATEWAY_LEDGER_MOUNT')
        require(controller.checkout_mode(app_plan(before, app_id, installed['version'], True)) == mode, 'CHECKOUT_CHANGED')
        baseline_path = Path(core.read_json(CONFIG / 'updater/config.json')['baseline'])
        require(baseline_path.resolve().is_relative_to(CONFIG) and not baseline_path.is_symlink(), 'BASELINE_PATH')
        old_baseline = core.read_json(baseline_path)
        tracked = core.run(['git', '-C', stage, 'ls-files', 'app']).splitlines()
        baseline = {'root': str(stage), 'files': {p: digest(stage / p) for p in tracked}}
        with subprocess.Popen(['git', '-C', stage, 'archive', TARGET], stdout=subprocess.PIPE) as archive:
            artifact = hashlib.file_digest(archive.stdout, 'sha256').hexdigest()
            require(archive.wait() == 0, 'SOURCE_ARCHIVE')
        require(not WA_NEXT.exists(), 'WA_NEXT_EXISTS_REVIEW')
        if args.check:
            print('WA_CUTOVER_CHECK_OK')
            print('Prepared source:', stage)
            return
        # Apply may reuse only the exact clean checkout prepared by --check.
        controller.assert_config_unchanged(core, before, runtime_digest)
        core.run(['docker', 'tag', old_app, 'single-store-app:rollback-gh-' + CURRENT[:12]])
        core.run(['docker', 'tag', old_wa_image, 'streetstore27-openwa:before-wa-recovery-checkout'])
        timer_active = subprocess.run(['systemctl', 'is-active', '--quiet', 'single-store-maintenance.timer']).returncode == 0
        rollback_dir = CONFIG / 'wa-cutover-state'
        rollback_dir.mkdir(mode=0o700, exist_ok=False)
        wa_rollback = rollback_dir / 'compose.openwa.rollback.json'
        core.atomic_json(wa_rollback, wa_plan(old_wa, old_wa_image))
        journal = {'status': 'prepared', 'target': TARGET, 'installed': installed, 'old_compose': before,
            'old_baseline': old_baseline, 'baseline_path': str(baseline_path), 'wa_rollback': str(wa_rollback),
            'candidate_migrations': candidate, 'backup': None, 'timer_active': timer_active}
        core.atomic_json(JOURNAL, journal)
        backup = None
        try:
            print('WA_CUTOVER QUIESCE_AND_BACKUP', flush=True)
            core.run(['systemctl', 'stop', 'single-store-maintenance.timer', 'single-store-maintenance.service'])
            core.dc(['stop', '-t', '30', 'app'], timeout=90)
            stop_wa(core, WA_COMPOSE)
            backup = Path(updater.backup())
            updater.verify_backup(str(backup))
            controller.backup_gateway_ledger(gateway_data[0], backup)
            with tarfile.open(backup / 'openwa-session.tar.gz', 'w:gz') as archive:
                archive.add(volume, arcname='openwa-data')
            # Consistent SQLite snapshot; keep the complete stopped session volume too.
            with sqlite3.connect(f'file:{volume / "ledger.sqlite"}?mode=ro', uri=True) as source:
                with sqlite3.connect(backup / 'openwa-ledger.sqlite') as destination:
                    source.backup(destination)
                    require(destination.execute('PRAGMA integrity_check').fetchone()[0] == 'ok', 'WA_LEDGER_BACKUP')
            core.atomic_json(backup / 'compose.openwa.rollback.json', wa_plan(old_wa, old_wa_image))
            core.atomic_json(backup / 'compose.app.rollback.json', before)
            core.atomic_json(backup / 'wa-supplemental.json', {'source_sha': CURRENT, 'files': {name: digest(backup / name) for name in ('openwa-session.tar.gz', 'openwa-ledger.sqlite', 'compose.openwa.rollback.json', 'compose.app.rollback.json')}})
            journal['backup'] = str(backup)
            journal['status'] = 'migrating'
            core.atomic_json(JOURNAL, journal)
            before_rows = row_fingerprints(core, base.TABLES)
            print('WA_CUTOVER MIGRATE_PRODUCTION', flush=True)
            with tempfile.TemporaryDirectory(prefix='streetstore-wa-migration-') as directory:
                migration = Path(directory) / 'compose.json'
                core.atomic_json(migration, migration_plan(images['tools']))
                core.dc(['-p', 'streetstore-wa-migration', 'run', '--rm', '--no-deps', '--pull', 'never', '-T', 'migration', 'npm', 'run', 'db:migrate'], file=migration, timeout=300)
            require(ledger(core) == candidate, 'MIGRATION_RESULT')
            require(row_fingerprints(core, base.TABLES) == before_rows, 'EXISTING_ROWS_CHANGED')
            require(core.sql('SELECT relrowsecurity FROM pg_class WHERE oid=\'public."StoreVerification"\'::regclass;') == 't', 'RLS')
            core.grant_runtime()
            core.sql('BEGIN; SET LOCAL ROLE store_app; SELECT "id" FROM "StoreVerification" LIMIT 0; ROLLBACK;')
            core.atomic_json(core.COMPOSE, app_plan(before, app_id, installed['version'], False))
            core.atomic_json(WA_NEXT, wa_plan(old_wa, images['openwa']))
            wa_up(core, WA_NEXT)
            require(mounts(core, 'streetstore27-openwa-streetstore-openwa-1') == old_mounts, 'WA_MOUNTS_CHANGED')
            core.dc(['up', '-d', '--no-deps', '--no-build', '--wait', '--wait-timeout', '120', 'app'], timeout=180)
            core.healthy()
            for attempt in range(18):
                try:
                    wa_status(core, wa_fingerprint, 1)
                    break
                except Exception:
                    if attempt == 17: raise Blocked('WA_PAIRING_NOT_READY')
                    time.sleep(5)
            print('WA_CUTOVER ACTIVATE', flush=True)
            enabled = app_plan(before, app_id, installed['version'], True)
            core.atomic_json(core.COMPOSE, enabled)
            core.dc(['up', '-d', '--no-deps', '--no-build', '--wait', '--wait-timeout', '120', 'app'], timeout=180)
            core.healthy(); core.public_health(state)
            wa_status(core, wa_fingerprint, 1)
            controller.check_gateway_from_app(core, mode, payment_fingerprint)
            controller.assert_same_gateway(core, stage, gateway_cid)
            controller.assert_config_unchanged(core, enabled, runtime_digest)
            core.atomic_json(baseline_path, baseline)
            core.atomic_json(CONFIG / 'version.json', {**installed, 'source_sha': TARGET, 'migrations': candidate,
                'channel': 'streetstore-gh-approved', 'image_digest': app_id, 'artifact_sha256': artifact,
                'app_image_source_sha': TARGET, 'openwa_image_source_sha': TARGET})
            journal['status'] = 'complete'
            core.atomic_json(JOURNAL, journal)
            print('WA_CUTOVER_SUCCESS ' + TARGET, flush=True)
            print('Backup:', backup, flush=True)
        except Exception:
            try:
                restore(core, journal)
            except Exception:
                journal['status'] = 'rollback_needs_operator'
                core.atomic_json(JOURNAL, journal)
                raise Blocked('ROLLBACK_NEEDS_OPERATOR') from None
            raise Blocked('ROLLED_BACK_SCHEMA_REVIEW_REQUIRED') from None
        else:
            if timer_active:
                core.run(['systemctl', 'start', 'single-store-maintenance.timer'])

if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--backup', default='/var/backups/single-store/20261222-080131-3bb77257')
    parser.add_argument('--check', action='store_true')
    parser.add_argument('--confirm')
    parser.add_argument('--recover', action='store_true')
    try:
        main(parser.parse_args())
    except Exception as exc:
        print('WA_CUTOVER_STOP ' + (str(exc) if isinstance(exc, Blocked) else type(exc).__name__), file=sys.stderr)
        sys.exit(1)
