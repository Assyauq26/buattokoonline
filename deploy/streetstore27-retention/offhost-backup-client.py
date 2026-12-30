#!/usr/bin/env python3
"""Prepared Windows pull client for a FUTURE, separately approved fenced backup.

No scheduler is installed by this client. It cannot fence/restart writers,
deploy, migrate, delete VPS backups or place Windows paths on the VPS. The
operator must first establish and attest a consistent snapshot window.
"""
import argparse
import base64
import datetime
import hashlib
import json
import os
from pathlib import Path
import secrets
import shutil
import subprocess
import tarfile
import tempfile
import uuid

SSH = ['ssh', '-C', '-o', 'BatchMode=yes', '-o', 'StrictHostKeyChecking=yes',
       '-o', 'ConnectTimeout=10', 'ubuntu@43.173.20.10']
COMPONENTS = ('database.dump', 'media.tar.gz', 'configuration.tar.gz',
              'openwa-data.tar.gz', 'gopay-ledger.sqlite3')


def remote(code, output=None):
    encoded = base64.b64encode(code.encode()).decode()
    command = "sudo -n python3 -c 'import base64;exec(base64.b64decode(\"" + encoded + "\").decode())'"
    with tempfile.TemporaryFile() as error:
        p = subprocess.run([*SSH, command], stdout=output or subprocess.PIPE,
                           stderr=error, timeout=1800)
    if p.returncode == 255:
        raise ConnectionError('SSH_UNAVAILABLE_KEEP_PREVIOUS')
    if p.returncode:
        raise RuntimeError('REMOTE_GUARD_OR_STREAM_FAILED_KEEP_PREVIOUS')
    return p.stdout


def retention_candidates(root, keep):
    if keep < 2:
        raise ValueError('Keep at least two verified backups')
    verified = []
    for folder in root.glob('backup-*'):
        if folder.is_symlink() or not folder.is_dir() or folder.resolve().parent != root.resolve():
            continue
        receipt = folder / 'verified.json'
        if receipt.is_file():
            data = json.loads(receipt.read_text())
            if data.get('postgres16_restore_verified') is True:
                verified.append(folder)
    return sorted(verified, key=lambda p: p.name, reverse=True)[keep:]


def pg_restore_verify(dump, server, clients, root):
    # All role/password/database operations below affect only this temporary
    # loopback PostgreSQL instance. Never accepts a production DB URL.
    password = secrets.token_hex(32)
    with tempfile.TemporaryDirectory(prefix='verify-pg16-', dir=root) as temp:
        temp = Path(temp).resolve()
        if temp.parent != root.resolve():
            raise RuntimeError('Invalid local verification path')
        pw = temp / 'pw'; pw.write_text(password)
        data = temp / 'data'
        env = {**os.environ, 'PGHOST': '127.0.0.1', 'PGPORT': '55692',
               'PGUSER': 'archive_verify', 'PGPASSWORD': password, 'PGCONNECT_TIMEOUT': '5'}
        def run(args):
            if Path(args[0]).name == 'pg_ctl.exe':
                # Background postgres must not retain PIPE handles on Windows.
                with (temp/'pg-ctl.private.log').open('ab') as log:
                    p = subprocess.run([str(x) for x in args], env=env, stdout=log, stderr=log, timeout=120)
                if p.returncode:
                    raise RuntimeError('ISOLATED_POSTGRES16_CONTROL_FAILED_KEEP_PREVIOUS')
                return b''
            p = subprocess.run([str(x) for x in args], env=env, capture_output=True, timeout=600)
            if p.returncode:
                raise RuntimeError('ISOLATED_POSTGRES16_VERIFY_FAILED_KEEP_PREVIOUS')
            return p.stdout
        run([server/'initdb.exe', '-D', data, '-U', 'archive_verify', '--locale=C',
             '--encoding=UTF8', '--auth=scram-sha-256', '--pwfile', pw])
        run([server/'pg_ctl.exe', '-D', data, '-l', temp/'postgres.private.log', '-o',
             '-h 127.0.0.1 -p 55692 -c log_min_error_statement=panic -c log_statement=none', '-w', 'start'])
        try:
            def sql(query):
                return run([clients/'psql.exe', '-X', '-d', 'postgres', '-At', '-v', 'ON_ERROR_STOP=1', '-c', query])
            version = int(sql('SHOW server_version_num;').strip())
            if not 160000 <= version < 170000:
                raise RuntimeError('PostgreSQL 16 required')
            sql('CREATE ROLE store_owner NOLOGIN; CREATE ROLE store_app NOLOGIN BYPASSRLS;')
            run([clients/'pg_restore.exe', '-d', 'postgres', '--no-owner', '--no-acl', '--exit-on-error', dump])
            if sql("SELECT to_regclass('\"Order\"') IS NOT NULL AND to_regclass('\"StoreAppearance\"') IS NOT NULL;").strip() != b't':
                raise RuntimeError('Restored store tables missing')
        finally:
            run([server/'pg_ctl.exe', '-D', data, '-w', 'stop', '-m', 'fast'])


def component_command(component):
    if component not in COMPONENTS:
        raise ValueError('Unknown backup component')
    # Root-owned receipt is an operator attestation, not an automatic proof
    # that carrier/payment/WA jobs have stopped. Never manufacture it here.
    guard = r'''
import fcntl,json,os,stat,subprocess,sys,time,tarfile
from pathlib import Path
lock=open('/run/single-store-operation.lock','a');fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
p=Path('/etc/single-store/offhost-backup-fence.json');s=p.lstat()
assert stat.S_ISREG(s.st_mode) and s.st_uid==0 and stat.S_IMODE(s.st_mode)==0o600
r=json.loads(p.read_text());assert r['all_writers_fenced'] is True and r['phase']=='backup_only'
assert 0 < r['expires_epoch']-time.time() <= 900
assert json.loads(Path('/etc/single-store/version.json').read_text())['source_sha']==r['source_sha']
'''
    if component == 'database.dump':
        return guard + "\nsubprocess.run(['docker','compose','-f','/opt/single-store/deploy/compose.yaml','exec','-T','db','pg_dump','-U','postgres','-d','store','-Fc'],stdout=sys.stdout.buffer,check=True)\n"
    if component == 'gopay-ledger.sqlite3':
        return guard + '''
import sqlite3,tempfile
from contextlib import closing
v=json.loads(subprocess.check_output(['docker','volume','inspect','streetstore27-gopay_ledger']))[0]
live=Path(v['Mountpoint'])/'gateway.sqlite3';assert live.is_file() and not live.is_symlink()
with tempfile.TemporaryDirectory(prefix='ss27-ledger-',dir='/run') as d:
 target=Path(d)/'ledger.sqlite3'
 with closing(sqlite3.connect('file:'+str(live)+'?mode=ro',uri=True,timeout=15)) as source:
  with closing(sqlite3.connect(target)) as dest:
   source.backup(dest,pages=100,sleep=0.05);dest.execute('PRAGMA journal_mode=DELETE')
   assert dest.execute('PRAGMA integrity_check').fetchone()[0]=='ok'
 sys.stdout.buffer.write(target.read_bytes())
'''
    if component == 'media.tar.gz':
        source, arc = '/var/lib/single-store/media', 'media'
    elif component == 'configuration.tar.gz':
        source, arc = '/etc/single-store', 'configuration'
    else:
        name = 'streetstore27-openwa_openwa_data'
        guard += "\nv=json.loads(subprocess.check_output(['docker','volume','inspect'," + repr(name) + "]))[0]\nsource=Path(v['Mountpoint']);assert source.is_dir() and not source.is_symlink()\n"
        return guard + "with tarfile.open(mode='w|gz',fileobj=sys.stdout.buffer,compresslevel=1) as t:t.add(source,arcname='volume')\n"
    return guard + "\nwith tarfile.open(mode='w|gz',fileobj=sys.stdout.buffer,compresslevel=1) as t:t.add(" + repr(source) + ',arcname=' + repr(arc) + ')\n'


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument('--local-root', required=True, type=Path)
    p.add_argument('--pg-server-bin', required=True, type=Path)
    p.add_argument('--pg-client-bin', required=True, type=Path)
    p.add_argument('--execute-approved-fenced-backup', action='store_true')
    p.add_argument('--apply-local-retention', action='store_true')
    p.add_argument('--keep', type=int, default=30)
    args = p.parse_args()
    if args.keep < 2:
        raise SystemExit('Keep at least two verified backups')
    if not args.execute_approved_fenced_backup:
        raise SystemExit('Prepared only. Requires separate approval and a fresh operator fence receipt.')
    if os.name != 'nt' or not args.local_root.is_absolute():
        raise SystemExit('A real local Windows destination is required')
    root = args.local_root.resolve(strict=True)
    if 'onedrive' in str(root).lower() or any((x/'.git').exists() for x in (root, *root.parents)):
        raise SystemExit('Use private local storage outside repository/sync folders')
    # Fail unless destination ACL grants only the current Windows SID and SYSTEM.
    check = "$a=Get-Acl -LiteralPath $env:SS27_PRIVATE_ROOT; $sid=[Security.Principal.WindowsIdentity]::GetCurrent().User.Value; $ok=$a.AreAccessRulesProtected; foreach($r in $a.Access){if($r.IdentityReference.Translate([Security.Principal.SecurityIdentifier]).Value -notin @($sid,'S-1-5-18')){$ok=$false}}; if(-not $ok){exit 1}"
    subprocess.run(['powershell.exe', '-NoProfile', '-NonInteractive', '-Command', check],
                   env={**os.environ, 'SS27_PRIVATE_ROOT': str(root)}, check=True, capture_output=True)
    if shutil.disk_usage(root).free < 4*1024**3:
        raise SystemExit('Insufficient local space; previous backups retained')
    folder = root / ('backup-' + datetime.datetime.now(datetime.timezone.utc).strftime('%Y%m%dT%H%M%SZ') + '-' + uuid.uuid4().hex[:8])
    folder.mkdir()
    status = root / 'backup-client-status.json'
    phase = 'transfer'
    try:
        hashes = {}
        for component in COMPONENTS:
            phase = 'transfer_' + component
            partial = folder / (component + '.partial')
            with partial.open('xb') as stream:
                remote(component_command(component), stream)
            target = folder / component; partial.rename(target)
            if component.endswith('.tar.gz'):
                with tarfile.open(target, 'r|gz') as archive:
                    for member in archive:
                        if member.isfile():
                            stream = archive.extractfile(member)
                            while stream.read(1024*1024): pass
            elif component.endswith('.sqlite3'):
                import sqlite3
                from contextlib import closing
                with closing(sqlite3.connect('file:'+str(target)+'?mode=ro',uri=True)) as db:
                    if db.execute('PRAGMA integrity_check').fetchone()[0] != 'ok':
                        raise RuntimeError('SQLite backup integrity failed')
            with target.open('rb') as stream: hashes[component] = hashlib.file_digest(stream, 'sha256').hexdigest()
        phase = 'postgres16_restore_verification'
        pg_restore_verify(folder/'database.dump', args.pg_server_bin, args.pg_client_bin, root)
        receipt = {'postgres16_restore_verified': True, 'sha256': hashes,
                   'time_utc': datetime.datetime.now(datetime.timezone.utc).isoformat(), 'source': 'operator-fenced-existing-VPS'}
        (folder/'verified.json').write_text(json.dumps(receipt, indent=2))
        # A receipt acknowledges a verified fresh backup only. Historical archive
        # transfers deliberately do not manufacture this heartbeat.
        ack = json.dumps(receipt).encode()
        encoded_ack = base64.b64encode(ack).decode()
        remote("import base64,os,uuid;from pathlib import Path;"
               "p=Path('/etc/single-store/offhost-backup-last-verified.json');"
               "assert not p.is_symlink();t=p.with_name('.offhost-ack-'+uuid.uuid4().hex);"
               "fd=os.open(t,os.O_WRONLY|os.O_CREAT|os.O_EXCL,0o600);"
               "f=os.fdopen(fd,'wb');f.write(base64.b64decode('" + encoded_ack + "'));"
               "f.flush();os.fsync(f.fileno());f.close();os.replace(t,p)")
        removed = []
        if args.apply_local_retention:
            phase = 'verified_local_retention'
            for old in retention_candidates(root, args.keep):
                if old.resolve().parent != root or old.is_symlink() or old == folder:
                    raise RuntimeError('Unsafe local retention target')
                shutil.rmtree(old); removed.append(old.name)
        status.write_text(json.dumps({'success': True, 'backup': folder.name, 'removed_local': removed}))
        print(json.dumps({'success': True, 'verified_backup': str(folder)}))
    except Exception as error:
        status.write_text(json.dumps({'success': False, 'reason': 'TRANSFER_OR_VERIFY_FAILED_KEEP_PREVIOUS',
                                      'phase': phase, 'error_type': type(error).__name__, 'partial': folder.name}))
        raise SystemExit('Backup failed; previous local and VPS backups retained. Inspect private status file.') from None


if __name__ == '__main__':
    main()
