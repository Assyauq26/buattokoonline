#!/usr/bin/env python3
"""Root-only disk observation and narrowly allowlisted, age-gated cache cleanup.

Never deletes images, volumes, logs, backups, sources, media or store data.
Image candidates are reports only, including every stopped-container reference.
"""
import argparse
import datetime
import fcntl
import json
import math
import os
from pathlib import Path
import re
import shutil
import stat
import subprocess
import time

ROOT = Path('/opt/single-store')
LOG = Path('/var/log/streetstore27-disk-maintenance.jsonl')
CACHES = (Path('/var/cache/apt/pkgcache.bin'), Path('/var/cache/apt/srcpkgcache.bin'))
AGE_SECONDS = 7 * 86400
MAX_LOG_BYTES = 1024 * 1024
OFFHOST_RECEIPT = Path('/etc/single-store/offhost-backup-last-verified.json')
PINNED = {
    'sha256:5bbe38510fa192af2a937d03f5d3c2ef9b51a7cc165d9905cfcb4e02f9fc516f',
    'sha256:43e94d162fea2536cb337642ae6b6ebebbdbb0d913db97c55d40bf2264b0ae6d',
    'sha256:ec6845e97e213875d88fe307ff2f318156a16ac737098adad773c6ec6fae512f',
    'sha256:1b95a3465f3e80aa43084e54e9b58c923c55c510b140d6e17fef16853c6fbc0c',
    'sha256:a2c7f3ae8ef41fdc5384a1d1ffe5be0e85a86c2e436a648d76ca9db7c9f916da',
    'sha256:fca420610e9d4247aebf1853f15267b98946c50e81e1ce2fa0d7b3038a4e9d55',
    'sha256:65c42ee644ef59ba5d07156ab040986c0bfbb645995fd8588c50c5b4b75a1e91',
    'sha256:5a6cb2e2bce1b05c8e83e35be1f7ea4477b172a71bfdf2aad8b42a72bf77e375',
    'sha256:edacac754055f9704419ea93f8230ddca183eae3a9e746d344d18ed03931bb5c',
}


def disk():
    total, used, free = shutil.disk_usage(ROOT)
    percent = math.ceil(100 * used / (used + free))
    return {'total_bytes': total, 'used_bytes': used, 'free_bytes': free,
            'df_use_percent': percent,
            'severity': 'critical' if percent >= 85 else 'warning' if percent >= 75 else 'ok'}


def offhost_state(now=None):
    if not OFFHOST_RECEIPT.is_file() or OFFHOST_RECEIPT.is_symlink():
        return {'state': 'no_fresh_offhost_backup_receipt'}
    try:
        data = json.loads(OFFHOST_RECEIPT.read_text())
        verified = datetime.datetime.fromisoformat(data['time_utc'])
        now = now or datetime.datetime.now(datetime.timezone.utc)
        age = (now - verified).total_seconds()
        if verified.tzinfo is None or age < 0 or data.get('postgres16_restore_verified') is not True:
            raise ValueError('invalid receipt')
        return {'state': 'current' if age < 3*86400 else 'stale_local_pull_due_or_computer_unavailable',
                'age_seconds': int(age)}
    except (ValueError, KeyError, TypeError):
        return {'state': 'invalid_offhost_receipt'}


def json_command(args):
    result = subprocess.run(args, capture_output=True, timeout=45, check=True)
    return json.loads(result.stdout)


def image_report(images, containers, journal_strings):
    protected = set(PINNED) | {c['Image'] for c in containers}
    report = []
    for image in images:
        refs = set((image.get('RepoTags') or []) + (image.get('RepoDigests') or []))
        image_id = image['Id']
        reasons = []
        if image_id in protected:
            reasons.append('pinned_or_container_reference')
        if any('gopay' in ref.lower() for ref in refs):
            reasons.append('gopay_retained')
        if any(ref in journal_strings for ref in refs | {image_id}):
            reasons.append('configuration_or_journal_reference')
        report.append({'image_id': image_id, 'protected': bool(reasons), 'reasons': reasons,
                       'action': 'retain' if reasons else 'review_only_no_automatic_delete'})
    return report


def open_files():
    paths = set()
    for proc in Path('/proc').iterdir():
        if not proc.name.isdigit():
            continue
        try:
            name = (proc / 'comm').read_text().strip()
            if name in ('apt', 'apt-get', 'apt-cache', 'apt-check', 'dpkg', 'apt.systemd.dai'):
                return None
            maps = (proc / 'maps').read_text()
            for path in CACHES:
                if str(path) in maps:
                    paths.add(str(path))
            for fd in (proc / 'fd').iterdir():
                try:
                    paths.add(os.readlink(fd))
                except FileNotFoundError:
                    pass
        except (FileNotFoundError, ProcessLookupError):
            pass
    return paths


def cache_eligible(path, info, now, in_use):
    return (path in CACHES and stat.S_ISREG(info.st_mode) and info.st_uid == 0
            and info.st_nlink == 1 and now - max(info.st_mtime, info.st_ctime) >= AGE_SECONDS
            and str(path) not in in_use and path.resolve() == path)


def clean_caches(apply):
    locks = []
    result = []
    try:
        for name in ('/var/lib/apt/lists/lock', '/var/cache/apt/archives/lock',
                     '/var/lib/dpkg/lock-frontend', '/var/lib/dpkg/lock'):
            fd = os.open(name, os.O_RDWR | os.O_NOFOLLOW)
            locks.append(fd)
            fcntl.lockf(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
        in_use = open_files()
        if in_use is None:
            return [{'action': 'skip', 'reason': 'package_operation_active'}]
        for path in CACHES:
            if not path.exists():
                continue
            info = path.lstat()
            if not cache_eligible(path, info, time.time(), in_use):
                result.append({'path': str(path), 'action': 'retain'})
                continue
            if apply:
                latest = path.lstat()
                if (info.st_dev, info.st_ino, info.st_size, info.st_mtime_ns, info.st_ctime_ns) != (
                        latest.st_dev, latest.st_ino, latest.st_size, latest.st_mtime_ns, latest.st_ctime_ns):
                    raise RuntimeError('cache_changed')
                # Recheck active descriptors immediately before each unlink.
                again = open_files()
                if again is None or str(path) in again:
                    result.append({'path': str(path), 'action': 'retain', 'reason': 'became_active'})
                    continue
                path.unlink()
            result.append({'path': str(path), 'action': 'deleted' if apply else 'report_only',
                           'allocated_bytes': info.st_blocks * 512})
    except BlockingIOError:
        result.append({'action': 'skip', 'reason': 'package_lock_busy'})
    finally:
        for fd in locks:
            os.close(fd)
    return result


def write_log(value):
    if LOG.is_symlink() or (LOG.exists() and not LOG.is_file()):
        raise RuntimeError('invalid_log_path')
    if LOG.exists() and LOG.stat().st_size > MAX_LOG_BYTES:
        oldest = LOG.with_name(LOG.name + '.3')
        if oldest.exists():
            if oldest.is_symlink() or not oldest.is_file():
                raise RuntimeError('invalid_rotated_log')
            oldest.unlink()
        for index in (2, 1):
            source = LOG.with_name(LOG.name + '.' + str(index))
            if source.exists():
                if source.is_symlink() or not source.is_file():
                    raise RuntimeError('invalid_rotated_log')
                source.rename(LOG.with_name(LOG.name + '.' + str(index + 1)))
        LOG.rename(LOG.with_name(LOG.name + '.1'))
    fd = os.open(LOG, os.O_WRONLY | os.O_APPEND | os.O_CREAT | os.O_NOFOLLOW, 0o600)
    with os.fdopen(fd, 'a') as f:
        f.write(json.dumps(value) + '\n')


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--apply-cache', action='store_true')
    args = parser.parse_args()
    if os.geteuid() != 0:
        raise SystemExit('root required')
    os.umask(0o077)
    value = {'time_utc': datetime.datetime.now(datetime.timezone.utc).isoformat(),
             'before': disk(), 'image_deletion_enabled': False, 'cache_min_age_days': 7,
             'offhost_backup': offhost_state()}
    with open('/run/single-store-operation.lock', 'a') as lock:
        try:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            value['skipped'] = 'store_operation_busy'
            write_log(value)
            return
        ids = subprocess.check_output(['docker', 'ps', '-aq'], text=True).split()
        cs = json_command(['docker', 'inspect', *ids]) if ids else []
        image_ids = sorted(set(subprocess.check_output(['docker', 'image', 'ls', '-aq', '--no-trunc'], text=True).split()))
        images = json_command(['docker', 'image', 'inspect', *image_ids]) if image_ids else []
        # Do not log config contents. Exact image strings only affect retention.
        strings = set()
        def collect(v):
            if isinstance(v, str):
                strings.add(v)
            elif isinstance(v, dict):
                for child in v.values(): collect(child)
            elif isinstance(v, list):
                for child in v: collect(child)
        for p in Path('/etc/single-store').rglob('*.json'):
            if p.is_file() and not p.is_symlink() and p.stat().st_size < 8 * 1024 * 1024:
                try: collect(json.loads(p.read_text()))
                except ValueError: pass
        value['images'] = image_report(images, cs, strings)
        healthy = bool(cs) and all(c['State']['Running'] and c['State'].get('Health', {}).get('Status') in (None, 'healthy') for c in cs)
        value['cache_actions'] = clean_caches(args.apply_cache) if healthy else [{'action': 'skip', 'reason': 'runtime_not_healthy'}]
        value['after'] = disk()
        write_log(value)
    subprocess.run(['logger', '-t', 'streetstore27-disk', '--',
                    'severity=' + value['after']['severity'] + ' use=' + str(value['after']['df_use_percent'])
                    + '% free_mib=' + str(value['after']['free_bytes'] // 1048576)
                    + ' offhost=' + value['offhost_backup']['state']], check=True)
    print(json.dumps(value))


if __name__ == '__main__':
    main()
