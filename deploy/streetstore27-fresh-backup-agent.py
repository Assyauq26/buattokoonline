#!/usr/bin/env python3
"""One approved backup window. Chunked stdout goes only to a private SSH receiver.

No image pull/build, compose up, migration, data restore, volume deletion or test
transaction. Database and GoPay are never stopped. A transient watchdog and a
durable /run journal restore the same containers/proxy if the receiver fails.
"""
import datetime
from contextlib import closing
import hashlib
import io
import json
import os
from pathlib import Path
import signal
import shutil
import sqlite3
import struct
import subprocess
import sys
import tarfile
import tempfile
import time

CURRENT = 'edae42a1ca74fad2783521ec6feadc40a3fc724d'
CANDIDATE = 'd234ff6489856b9836fe4088e2a7359a487f23be'
APP = 'single-store-app-1'
WA = 'streetstore27-openwa-streetstore-openwa-1'
WORKER = 'streetstore27-openwa-whatsapp-worker-1'
DB = 'single-store-db-1'
GOPAY = 'streetstore27-gopay-streetstore-gopay-1'
PROXY = 'single-store-proxy-1'
UNITS = ('single-store-maintenance.timer', 'single-store-updater.service', 'btos-agent.service')
SCHEMA_SQL = """SELECT json_build_object(
'columns',(SELECT json_agg(x ORDER BY t,c) FROM (SELECT cl.relname t,a.attname c,a.attnum n,format_type(a.atttypid,a.atttypmod) typ,a.attnotnull nn,pg_get_expr(d.adbin,d.adrelid) def FROM pg_class cl JOIN pg_namespace ns ON ns.oid=cl.relnamespace JOIN pg_attribute a ON a.attrelid=cl.oid LEFT JOIN pg_attrdef d ON d.adrelid=cl.oid AND d.adnum=a.attnum WHERE ns.nspname='public' AND cl.relkind='r' AND a.attnum>0 AND NOT a.attisdropped) x),
'constraints',(SELECT json_agg(x ORDER BY t,n) FROM (SELECT c.relname t,k.conname n,pg_get_constraintdef(k.oid) def FROM pg_constraint k JOIN pg_class c ON c.oid=k.conrelid JOIN pg_namespace ns ON ns.oid=c.relnamespace WHERE ns.nspname='public') x),
'indexes',(SELECT json_agg(x ORDER BY t,n) FROM (SELECT tablename t,indexname n,indexdef def FROM pg_indexes WHERE schemaname='public') x),
'enums',(SELECT json_agg(x ORDER BY t,n) FROM (SELECT t.typname t,e.enumsortorder n,e.enumlabel v FROM pg_enum e JOIN pg_type t ON t.oid=e.enumtypid JOIN pg_namespace ns ON ns.oid=t.typnamespace WHERE ns.nspname='public') x),
'policies',(SELECT json_agg(x ORDER BY t,n) FROM (SELECT tablename t,policyname n,permissive,roles,cmd,qual,with_check FROM pg_policies WHERE schemaname='public') x));"""


def digest(data): return hashlib.sha256(data).hexdigest()
def canonical(v): return json.dumps(v, sort_keys=True, separators=(',', ':')).encode()
def utc(): return datetime.datetime.now(datetime.timezone.utc).isoformat()


def require_session_capsule(directory):
    """Necessary presence gate; a separate recovery test must prove validity.

    Added after the approved window exposed a ready-but-not-durable session.
    Never stop a paired process again merely because /session/status is ready.
    """
    capsules=[p for p in Path(directory).glob('*.data.json') if p.is_file() and not p.is_symlink() and p.stat().st_size>0]
    if not capsules:
        raise RuntimeError('WA_AUTH_CAPSULE_MISSING_DO_NOT_STOP')
    return [{'sha256':digest(p.read_bytes()),'bytes':p.stat().st_size} for p in capsules]


def maintenance_config(original):
    candidate = json.loads(json.dumps(original))
    servers = candidate['apps']['http']['servers']
    found = False
    for server in servers.values():
        # A host-scoped first terminal route leaves unrelated sites untouched.
        if any('streetstore27.id' in match.get('host', []) for route in server.get('routes', []) for match in route.get('match', [])):
            server.setdefault('routes', []).insert(0, {
                'match': [{'host': ['streetstore27.id']}],
                'handle': [{'handler': 'static_response', 'status_code': 503,
                            'headers': {'Retry-After': ['120']}, 'body': 'Maintenance singkat. Silakan coba kembali.'}],
                'terminal': True})
            found = True
    if not found: raise RuntimeError('expected_proxy_host_missing')
    return candidate


def sqlite_snapshot(path):
    # Capture live GoPay through SQLite's online backup API, never raw-copy WAL.
    # A tiny tmpfs destination allows SQLite itself to normalize WAL mode into
    # a self-contained DELETE-mode file. Serializing a WAL-mode :memory: backup
    # preserves WAL header flags and is not independently deserializable.
    with tempfile.TemporaryDirectory(prefix='ss27-sqlite-', dir='/run' if os.name=='posix' else None) as folder:
        snapshot=Path(folder)/'snapshot.sqlite3'
        with closing(sqlite3.connect('file:' + str(path) + '?mode=ro', uri=True, timeout=15)) as source:
            with closing(sqlite3.connect(snapshot)) as target:
                source.backup(target, pages=100, sleep=0.05)
                target.execute('PRAGMA journal_mode=DELETE')
                if target.execute('PRAGMA integrity_check').fetchone()[0] != 'ok':
                    raise RuntimeError('sqlite_integrity_failed')
        return snapshot.read_bytes()


def sqlite_fingerprint(data):
    with closing(sqlite3.connect(':memory:')) as db:
        db.deserialize(data)
        result = {}
        for (name,) in db.execute("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name"):
            quoted = '"' + name.replace('"', '""') + '"'
            rows = []
            for row in db.execute('SELECT * FROM ' + quoted):
                normalized = [({'bytes_hex': v.hex()} if isinstance(v, bytes) else v) for v in row]
                rows.append(digest(canonical(normalized)))
            result[name] = digest(canonical(sorted(rows)))
        return result


def run(args, data=None, timeout=120):
    p = subprocess.run(args, input=data, capture_output=True, timeout=timeout)
    if p.returncode: raise RuntimeError('command_failed_' + Path(args[0]).name)
    return p.stdout


def sql(query):
    return run(['docker', 'exec', '-i', DB, 'psql', '-X', '-qAt', '-U', 'postgres', '-d', 'store', '-v', 'ON_ERROR_STOP=1'],
               ("BEGIN READ ONLY; SET LOCAL TIME ZONE 'UTC'; SET LOCAL DateStyle='ISO,YMD'; " + query + ' COMMIT;').encode()).decode().strip()


def pg_fingerprint():
    names = json.loads(sql("SELECT json_agg(tablename ORDER BY tablename) FROM pg_tables WHERE schemaname='public';"))
    tables = {}
    for name in names:
        quoted = '"' + name.replace('"', '""') + '"'
        raw = sql("SELECT count(*)::text||':'||coalesce(string_agg(h,'' ORDER BY h),'') FROM "
                  "(SELECT encode(sha256(convert_to(to_jsonb(t)::text,'UTF8')),'hex') h FROM " + quoted + ' t) x;')
        tables[name] = digest(raw.encode())
    schema = json.loads(sql(SCHEMA_SQL))
    ledger = json.loads(sql("SELECT json_agg(json_build_object('name',migration_name,'checksum',checksum,'finished',finished_at IS NOT NULL,'rolled_back',rolled_back_at IS NOT NULL) ORDER BY migration_name) FROM \"_prisma_migrations\";"))
    return {'tables': tables, 'schema_sha256': digest(canonical(schema)), 'migration_ledger': ledger}


def inspect_all():
    ids = run(['docker', 'ps', '-aq']).decode().split()
    return json.loads(run(['docker', 'inspect', *ids]))


def states():
    return {c['Name'].lstrip('/'): {'id': c['Id'], 'image': c['Image'], 'started': c['State']['StartedAt'],
            'running': c['State']['Running'], 'health': c['State'].get('Health', {}).get('Status')} for c in inspect_all()}


def unit_state(name):
    fields = run(['systemctl', 'show', name, '--property=ActiveState,SubState,UnitFileState']).decode().splitlines()
    return dict(line.split('=', 1) for line in fields if '=' in line)


def active(name):
    return unit_state(name)['ActiveState'] in ('active', 'activating', 'reloading')


def save(folder, value):
    tmp = folder/'journal.tmp'
    fd = os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    with os.fdopen(fd, 'w') as f:
        json.dump(value, f, indent=2); f.flush(); os.fsync(f.fileno())
    os.replace(tmp, folder/'journal.json')


def proxy_load(data, path):
    run(['docker', 'exec', '-i', PROXY, 'sh', '-c', 'umask 077; cat > ' + path], canonical(data))
    run(['docker', 'exec', PROXY, 'caddy', 'validate', '--config', path])
    run(['docker', 'exec', PROXY, 'caddy', 'reload', '--config', path])


def wa_status():
    js = """const fs=require('fs');(async()=>{const token=fs.readFileSync('/run/store-whatsapp-token','utf8').trim();const r=await fetch('http://streetstore-openwa:8091/session/status',{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+token},body:'{}',signal:AbortSignal.timeout(10000)});if(!r.ok)process.exit(2);const s=await r.json();console.log(JSON.stringify({status:s.status,paired_identity_matches:!!s.phone&&s.phone===s.expectedPhone,recoveryCheckoutVersion:s.recoveryCheckoutVersion,commerceVerificationVersion:s.commerceVerificationVersion}));})().catch(()=>process.exit(3));"""
    return json.loads(run(['docker', 'exec', APP, 'node', '-e', js], timeout=15))


def wait_healthy(name, seconds=100):
    end = time.monotonic() + seconds
    while time.monotonic() < end:
        s = states()[name]
        if s['running'] and s['health'] in (None, 'healthy'): return
        time.sleep(2)
    raise RuntimeError('health_timeout_' + name)


def recover(folder):
    j = json.loads((folder/'journal.json').read_text())
    if j.get('phase') == 'restored': return j
    j['phase']='restoring';save(folder,j)
    problems = []
    # Restore the same container objects; never compose up/recreate/pull.
    for name in (APP, WA, WORKER):
        try:
            if j['containers'][name]['running'] and not states()[name]['running']:
                run(['docker', 'start', j['containers'][name]['id']])
        except Exception: problems.append('start_' + name)
    for name in (APP, WA):
        try: wait_healthy(name, 100)
        except Exception: problems.append('health_' + name)
    try:
        proxy_load(json.loads((folder/'proxy.original.private.json').read_text()), '/tmp/' + folder.name + '-original.json')
        j['maintenance_ended_at'] = utc()
    except Exception: problems.append('proxy_restore')
    for unit in UNITS:
        try:
            desired = j['units'][unit]['ActiveState'] in ('active', 'activating', 'reloading')
            if desired: run(['systemctl', 'start', unit])
        except Exception: problems.append('unit_' + unit)
    try:
        end = time.monotonic() + 90
        while True:
            try:
                status = wa_status()
                if status.get('status') == 'ready' and status.get('paired_identity_matches'): break
            except Exception: pass
            if time.monotonic() > end: raise RuntimeError('wa_status_timeout')
            time.sleep(3)
        j['wa_after'] = status
    except Exception: problems.append('wa_pairing_not_confirmed')
    after = states()
    j['containers_after'] = after
    for name, initial in j['containers'].items():
        current = after[name]
        if (current['id'], current['image'], current['running']) != (initial['id'], initial['image'], initial['running']):
            problems.append('identity_or_running_' + name)
    for name in (DB, GOPAY, PROXY):
        if after[name]['started'] != j['containers'][name]['started']: problems.append('unexpected_restart_' + name)
    j['units_after'] = {u: unit_state(u) for u in UNITS}
    j['recovery_problems'] = problems
    j['phase'] = 'restored' if not problems else 'recovery_attention_required'
    j['recovered_at'] = utc(); save(folder, j)
    return j


def emit(value):
    sys.stdout.buffer.write(canonical(value) + b'\n'); sys.stdout.buffer.flush()


class Sink:
    def __init__(self, name):
        self.name = name; self.sha = hashlib.sha256(); self.size = 0
        emit({'event': 'component_start', 'name': name})
    def write(self, data):
        self.sha.update(data); self.size += len(data)
        for start in range(0, len(data), 65536):
            chunk = data[start:start+65536]
            sys.stdout.buffer.write(struct.pack('>I', len(chunk))); sys.stdout.buffer.write(chunk)
        return len(data)
    def flush(self): sys.stdout.buffer.flush()
    def finish(self):
        sys.stdout.buffer.write(struct.pack('>I', 0)); self.flush()
        record = {'name': self.name, 'bytes': self.size, 'sha256': self.sha.hexdigest()}
        emit({'event': 'component_end', **record}); return record


def tar_component(name, paths, extra=None):
    sink = Sink(name); entries = []
    with tarfile.open(fileobj=sink, mode='w|gz', compresslevel=1, format=tarfile.PAX_FORMAT) as archive:
        seen = set()
        def add(path):
            path = Path(path)
            if str(path) in seen: return
            seen.add(str(path))
            # Avoid backing up a runtime maintenance autosave as the live config.
            if str(path).endswith('/caddy/autosave.json'): return
            info = archive.gettarinfo(str(path), arcname=str(path).lstrip('/'))
            item = {'name': info.name, 'size': info.size, 'mode': info.mode & 0o7777, 'type': 'other'}
            if info.isfile():
                before = path.stat(); h = hashlib.sha256()
                class Reader:
                    def read(self, size=-1):
                        data = source.read(size); h.update(data); return data
                with path.open('rb') as source: archive.addfile(info, Reader())
                after = path.stat()
                if (before.st_ino,before.st_size,before.st_mtime_ns)!=(after.st_ino,after.st_size,after.st_mtime_ns):
                    raise RuntimeError('archive_source_changed')
                item.update(type='file', sha256=h.hexdigest())
            else:
                archive.addfile(info)
                item.update(type='dir' if info.isdir() else 'symlink' if info.issym() else 'hardlink', target=info.linkname)
            entries.append(item)
            if info.isdir():
                for child in sorted(path.iterdir()): add(child)
        for path in paths: add(path)
        for filename, data in (extra or {}).items():
            info = tarfile.TarInfo(filename); info.size=len(data); info.mode=0o600
            archive.addfile(info, io.BytesIO(data))
            entries.append({'name': filename, 'size': len(data), 'mode': 0o600, 'type': 'file', 'sha256': digest(data)})
    record = sink.finish(); record['members'] = entries
    record['unpacked_file_bytes'] = sum(e['size'] for e in entries if e['type']=='file')
    return record


def perform(folder):
    import fcntl
    os.umask(0o077)
    if os.geteuid()!=0 or folder.parent!=Path('/run') or not folder.name.startswith('streetstore27-fresh-backup-'):
        raise RuntimeError('invalid_execution_scope')
    with open('/run/single-store-operation.lock','a') as lock:
        fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
        if json.loads(Path('/etc/single-store/version.json').read_text())['source_sha']!=CURRENT: raise RuntimeError('baseline_changed')
        initial=states()
        if set(initial)!={APP,WA,WORKER,DB,GOPAY,PROXY} or any(not s['running'] or s['health'] not in (None,'healthy') for s in initial.values()): raise RuntimeError('runtime_not_healthy')
        if initial[APP]['image']!='sha256:5bbe38510fa192af2a937d03f5d3c2ef9b51a7cc165d9905cfcb4e02f9fc516f' or initial[WA]['image']!='sha256:ec6845e97e213875d88fe307ff2f318156a16ac737098adad773c6ec6fae512f':raise RuntimeError('runtime_image_changed')
        require_session_capsule('/var/lib/docker/volumes/streetstore27-openwa_openwa_data/_data/sessions')
        if not initial[GOPAY]['id'].startswith('047404885fd8') or initial[GOPAY]['image']!='sha256:c1ffc354206ea50547086c0619bc604bcd4ec5356e140df2f0ccca1cba2bd240':raise RuntimeError('gopay_identity_changed')
        if sql("SELECT count(*) FROM \"JntShipmentRequest\" WHERE state IN ('PREPARED','DISPATCHED','UNKNOWN');")!='0': raise RuntimeError('carrier_work_pending')
        cfg=json.loads(Path('/etc/single-store/updater/config.json').read_text())
        with sqlite3.connect('file:'+cfg['database']+'?mode=ro',uri=True) as db:
            if db.execute('SELECT count(*) FROM jobs').fetchone()[0]!=0: raise RuntimeError('updater_jobs_present')
        if 'RuntimeDirectoryPreserve=yes' not in run(['systemctl','show','single-store-updater.service','--property=RuntimeDirectoryPreserve']).decode(): raise RuntimeError('updater_runtime_not_preserved')
        original=json.loads(run(['docker','exec',PROXY,'wget','-q','-O','-','http://127.0.0.1:2019/config/']))
        maintenance=maintenance_config(original)
        (folder/'proxy.original.private.json').write_bytes(canonical(original))
        journal={'phase':'prepared','pid':os.getpid(),'pid_start':Path('/proc/self/stat').read_text().split()[21], 'containers':initial,'units':{u:unit_state(u) for u in UNITS},'started_at':utc(),'source_sha':CURRENT,'candidate_sha':CANDIDATE,'config_sha256':{str(p):digest(p.read_bytes()) for p in [Path('/etc/single-store/Caddyfile'),Path('/etc/single-store/runtime.env'),Path('/etc/single-store/migration.env'),Path('/etc/single-store/version.json')]},'wa_before':wa_status()}
        if journal['wa_before'].get('status')!='ready' or not journal['wa_before'].get('paired_identity_matches'):raise RuntimeError('pairing_not_ready_before')
        save(folder,journal)
        watchdog=folder.name+'-watchdog'
        run(['systemd-run','--quiet','--unit='+watchdog,'--on-active=8m','--timer-property=AccuracySec=1s','/usr/bin/python3',str(Path(__file__).resolve()),'recover'])
        try:
            proxy_load(maintenance,'/tmp/'+folder.name+'-maintenance.json')
            journal['maintenance_started_at']=utc();journal['phase']='maintenance';save(folder,journal)
            # Confirm ingress is fenced before stopping any writer.
            import urllib.request,urllib.error
            try: urllib.request.urlopen('https://streetstore27.id/api/v1/ready',timeout=10);raise RuntimeError('maintenance_not_active')
            except urllib.error.HTTPError as e:
                if e.code!=503:raise RuntimeError('maintenance_wrong_status')
            emit({'event':'maintenance_started'})
            for unit in UNITS:
                if journal['units'][unit]['ActiveState'] in ('active','activating','reloading'):run(['systemctl','stop',unit])
            end=time.monotonic()+180
            while active('single-store-maintenance.service'):
                if time.monotonic()>end:raise RuntimeError('maintenance_job_busy')
                time.sleep(2)
            run(['docker','stop','--time','30',initial[WORKER]['id']],timeout=45)
            idle_js=r"const f=require('fs');let n=0;for(const p of ['/proc/net/tcp','/proc/net/tcp6'])for(const l of f.readFileSync(p,'utf8').trim().split('\n').slice(1)){const a=l.trim().split(/\s+/);if(a[3]==='01'&&!a[2].endsWith(':1538'))n++}console.log(n);"
            end=time.monotonic()+100;stable=0
            while stable<3:
                if time.monotonic()>end:raise RuntimeError('active_requests_pending')
                idle=run(['docker','exec',APP,'node','-e',idle_js]).strip()==b'0'
                carrier=sql("SELECT count(*) FROM \"JntShipmentRequest\" WHERE state IN ('PREPARED','DISPATCHED','UNKNOWN');")=='0'
                stable=stable+1 if idle and carrier else 0;time.sleep(2)
            for name in (APP,WA):run(['docker','stop','--time','90',initial[name]['id']],timeout=105)
            if sql("SELECT count(*) FROM pg_stat_activity WHERE datname='store' AND backend_type='client backend' AND pid<>pg_backend_pid();")!='0':raise RuntimeError('database_client_still_present')
            journal['phase']='writers_fenced';save(folder,journal);emit({'event':'writers_fenced'})
            fingerprint=pg_fingerprint()
            if len(fingerprint['migration_ledger'])!=40 or any(not r['finished'] or r['rolled_back'] for r in fingerprint['migration_ledger']):raise RuntimeError('migration_ledger_changed')
            components=[]
            sink=Sink('database.dump')
            with tempfile_stderr() as error:
                process=subprocess.Popen(['docker','exec',DB,'pg_dump','-U','postgres','-d','store','-Fc'],stdout=subprocess.PIPE,stderr=error)
                for data in iter(lambda:process.stdout.read(65536),b''):sink.write(data)
                if process.wait(timeout=30):raise RuntimeError('database_dump_failed')
            components.append(sink.finish())
            components.append(tar_component('media.tar.gz',['/var/lib/single-store/media']))
            components.append(tar_component('configuration.tar.gz',['/etc/single-store']))
            wa_path=Path('/var/lib/docker/volumes/streetstore27-openwa_openwa_data/_data')
            components.append(tar_component('openwa-data.tar.gz',[wa_path]))
            sqlite_meta={}
            for name,path in [('gopay-ledger.sqlite3',Path('/var/lib/docker/volumes/streetstore27-gopay_ledger/_data/gateway.sqlite3')),('openwa-ledger.sqlite3',wa_path/'ledger.sqlite'),('updater-state.sqlite3',Path(cfg['database']))]:
                data=sqlite_snapshot(path);sink=Sink(name);sink.write(data);components.append(sink.finish())
                sqlite_meta[name]={'captured_at':utc(),'tables':sqlite_fingerprint(data),'method':'sqlite_online_backup_api'}
            # Include original runtime config, full inspect/env privately, compose,
            # installed operator code and source files needed by updater integrity.
            containers=inspect_all();paths=['/opt/single-store/manager','/opt/single-store/updater','/opt/single-store/retired-operations']
            for c in containers:
                for path in c['Config']['Labels'].get('com.docker.compose.project.config_files','').split(','):
                    if path and Path(path).is_file():paths.append(path)
            baseline=json.loads(Path(cfg['baseline']).read_text())
            paths += [str(Path(baseline['root'])/name) for name in baseline['files']]
            for volume in ['single-store_caddy_data','single-store_caddy_config']:
                paths.append(json.loads(run(['docker','volume','inspect',volume]))[0]['Mountpoint'])
            # Full current environment is private recovery material, never logged.
            extras={'metadata/docker-inspect.private.json':canonical(containers),'metadata/proxy.original.private.json':canonical(original),'metadata/schema-and-data-fingerprint.json':canonical(fingerprint),'metadata/initial-state.json':canonical(journal),'metadata/SCHEMA_SQL.txt':SCHEMA_SQL.encode()}
            components.append(tar_component('recovery-metadata.tar.gz',paths,extras))
            if pg_fingerprint()!=fingerprint:raise RuntimeError('database_changed_during_fence')
            for path,h in journal['config_sha256'].items():
                if digest(Path(path).read_bytes())!=h:raise RuntimeError('configuration_changed')
            manifest={'backup_version':1,'captured_at':utc(),'source_sha':CURRENT,'candidate_sha':CANDIDATE,'components':components,'postgres':fingerprint,'sqlite':sqlite_meta,'database_bytes':int(sql("SELECT pg_database_size('store');")),'gopay_kept_running':True,'db_kept_running':True,'consistency':'App/WA/worker/updater/agent/timer fenced; PostgreSQL unchanged; GoPay independent online-consistent SQLite point within window'}
            manifest_bytes=canonical(manifest);(folder/'manifest.private.json').write_bytes(manifest_bytes)
            sink=Sink('manifest.json');sink.write(manifest_bytes);sink.finish()
            ack=json.loads(sys.stdin.buffer.readline())
            if ack.get('manifest_sha256')!=digest(manifest_bytes) or ack.get('all_components_durable') is not True:raise RuntimeError('receiver_did_not_confirm')
            journal=json.loads((folder/'journal.json').read_text());journal['snapshot_received_at']=utc();journal['manifest_sha256']=digest(manifest_bytes);save(folder,journal)
        finally:
            restored=recover(folder)
            if restored['phase']=='restored':run(['systemctl','stop',watchdog+'.timer'])
        emit({'event':'runtime_restored','receipt':restored,'free_bytes':shutil.disk_usage('/opt/single-store').free})


def tempfile_stderr():
    # Small diagnostics are not emitted to stdout or stored with customer output.
    import tempfile
    return tempfile.TemporaryFile(dir='/run' if os.name=='posix' else None)


def watchdog_recover(folder):
    import fcntl
    j=json.loads((folder/'journal.json').read_text())
    if j.get('phase')=='restored':return
    pid=j.get('pid')
    try:
        stat=Path('/proc/'+str(pid)+'/stat').read_text().split()
        if j.get('phase')!='restoring' and stat[21]==j['pid_start'] and str(folder).encode() in Path('/proc/'+str(pid)+'/cmdline').read_bytes():os.kill(pid,signal.SIGTERM)
    except (FileNotFoundError,ProcessLookupError):pass
    with open('/run/single-store-operation.lock','a') as lock:
        end=time.monotonic()+40
        while True:
            try:fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB);break
            except BlockingIOError:
                if time.monotonic()>end:return
                time.sleep(1)
        recover(folder)


if __name__=='__main__':
    folder=Path(__file__).resolve().parent
    signal.signal(signal.SIGTERM,lambda *_:(_ for _ in ()).throw(InterruptedError('watchdog_or_disconnect')))
    if hasattr(signal,'SIGHUP'):signal.signal(signal.SIGHUP,lambda *_:(_ for _ in ()).throw(InterruptedError('ssh_disconnected')))
    try:
        if len(sys.argv)>1 and sys.argv[1]=='recover':watchdog_recover(folder)
        else:perform(folder)
    except BaseException as e:
        # Never serialize exception text: a provider or SQL error can contain data.
        try:emit({'event':'failed','error_type':type(e).__name__})
        except BaseException:pass
        raise SystemExit(1)
