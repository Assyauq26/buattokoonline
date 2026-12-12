"""Explicit owner-authorized v1.8.1 -> approved v1.9.3 direct upgrade.
No installer, bootstrap, seed, DB reset, remote trust change or theme publication.
"""
import argparse,copy,fcntl,hashlib,json,os,re,secrets,shutil,subprocess,sys,tarfile,time
from pathlib import Path
SHA='df5714d473e54318f52908327acb862592b0b649'
DIGEST='6fbd870db7ce3f727d2e1090fd9ebac2eba4c6064899c60f42a508de13b1383e'
ORIGIN='https://streetstore27.id'
ROOT=Path('/opt/single-store/client-releases')/SHA
CFG=Path('/etc/single-store');COMPOSE=Path('/opt/single-store/deploy/compose.yaml')
RECEIPT=Path('/var/backups/client-dark-jeans/deployment.json')
NEW={'20261114090000_payment_evidence_review','20261115090000_blu_checkout_review','20261115120000_gopay_payment_attempt','20261115160000_midtrans_snap'}
def cmd(args,data=None,timeout=180):
    r=subprocess.run([str(a) for a in args],input=data,stdout=subprocess.PIPE,stderr=subprocess.PIPE,timeout=timeout)
    if r.returncode:
        Path('/var/backups/client-dark-jeans/operation-error.private.log').write_bytes(r.stderr)
        raise RuntimeError('command failed; private diagnostic retained')
    return r.stdout.decode().strip()
def load(p):return json.loads(Path(p).read_text())
def save(p,v):
    p=Path(p);temp=p.with_suffix('.pending')
    with temp.open('x') as f:json.dump(v,f,indent=2);f.flush();os.fsync(f.fileno())
    os.replace(temp,p)
def sha(p):return hashlib.sha256(Path(p).read_bytes()).hexdigest()
def sql(q,container='single-store-db-1'):return cmd(['docker','exec','-i',container,'psql','-U','postgres','-d','store','-At','-v','ON_ERROR_STOP=1'],q.encode())
def ledger(container='single-store-db-1'):
    return {r['name']:r['checksum'] for r in json.loads(sql('SELECT coalesce(json_agg(json_build_object(\'name\',migration_name,\'checksum\',checksum)),\'[]\') FROM "_prisma_migrations" WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL;',container))}
def snapshot(container='single-store-db-1',names=None):
    names=names or json.loads(sql("SELECT json_agg(tablename ORDER BY tablename) FROM pg_tables WHERE schemaname='public' AND tablename<>'_prisma_migrations';",container))
    result={}
    for name in names:
        assert re.fullmatch('[A-Za-z][A-Za-z0-9_]*',name)
        raw=sql('SELECT count(*)::text||\':\'||coalesce(string_agg(h,\'\' ORDER BY h),\'\') FROM (SELECT encode(sha256(convert_to(to_jsonb(t)::text,\'UTF8\')),\'hex\') h FROM "'+name+'" t) x;',container)
        result[name]=hashlib.sha256(raw.encode()).hexdigest()
    return result
def image(name):return cmd(['docker','inspect',name,'--format','{{.Image}}'])
def dc(args,file=COMPOSE):return cmd(['docker','compose','-f',file,*args],timeout=300)
def health():
    r=json.loads(cmd(['curl','-fsS','--max-time','20',ORIGIN+'/api/v1/ready']));assert r['success']
def guards():return {str(p):sha(p) for p in [CFG/'runtime.env',CFG/'migration.env',CFG/'postgres.env',CFG/'Caddyfile',CFG/'setup.json',CFG/'updater/config.json',CFG/'updater/trust.json']}
def target():
    assert os.geteuid()==0 and cmd(['hostname'])=='VM-0-17-ubuntu'
    assert Path('/etc/machine-id').read_text().strip()=='fd410411419d40079742fdbc36dec028'
    assert 'APP_ORIGIN='+ORIGIN in (CFG/'runtime.env').read_text().splitlines()
    os.umask(0o077)
def main(action):
    target()
    with open('/run/single-store-operation.lock','w') as lock:
        fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
        if action=='prepare':
            assert not RECEIPT.exists()
            archive=Path('/home/ubuntu/store-v193-approved.tar.gz');assert sha(archive)==DIGEST
            old=load(CFG/'version.json');assert old['version']=='1.8.1' and old['source_sha']=='0a4e16c2e4590c7a7413f07ff71b7523824b294d'
            assert old['migrations']==ledger()
            backup=Path('/var/backups/single-store/20261212-083736-e80c1752');assert (backup/'backup.json').exists()
            if not ROOT.exists():
                ROOT.mkdir(mode=0o700,parents=True)
                cmd(['git','init',ROOT]);cmd(['git','-C',ROOT,'remote','add','origin','https://github.com/Assyauq26/buattokoonline.git'])
                cmd(['git','-C',ROOT,'fetch','--depth','1','origin',SHA],timeout=300);cmd(['git','-C',ROOT,'checkout','--detach',SHA])
            assert cmd(['git','-C',ROOT,'rev-parse','HEAD'])==SHA
            assert not cmd(['git','-C',ROOT,'diff','HEAD','--'])
            with tarfile.open(archive) as tar:
                manifest=json.load(tar.extractfile('release.json'));assert manifest['source_sha']==SHA and manifest['version']=='1.9.3'
                for path,digest in manifest['files'].items():
                    actual=sha(ROOT/path)
                    if actual!=digest:
                        # One historical evidence JSON was packed with Windows
                        # CRLF. Exact GitHub checkout is canonical; no code/SQL
                        # normalization or generic digest exception is allowed.
                        assert path=='docs/assets/updater-readiness/candidate-integrity.json'
                        assert tar.extractfile(path).read().replace(b'\r\n',b'\n')==(ROOT/path).read_bytes()
                        manifest['files'][path]=actual
            assert all(manifest['migrations'].get(n)==h for n,h in old['migrations'].items())
            assert set(manifest['migrations'])-set(old['migrations'])==NEW
            for name in NEW:
                raw=(ROOT/'app/prisma/migrations'/name/'migration.sql').read_text().upper()
                assert not any(token in raw for token in ['DROP TABLE','DROP COLUMN','TRUNCATE','DELETE FROM'])
            save(ROOT/'manifest.operator.json',manifest)
            for name,path in [('compose.before.json',COMPOSE),('version.before.json',CFG/'version.json'),('baseline.before.json',Path(load(CFG/'updater/config.json')['baseline']))]:shutil.copy2(path,ROOT/name)
            previous=image('single-store-app-1');cmd(['docker','tag',previous,'single-store-app:client-before-v193'])
            oldtools=load(COMPOSE)['services']['tools']['image'];cmd(['docker','tag',oldtools,'single-store-tools:client-before-v193'])
            save(RECEIPT,dict(phase='prepared',sha=SHA,digest=DIGEST,backup=str(backup),previousImage=previous,guards=guards(),before=snapshot()))
            health();print('Backup verified; official exact GitHub source and four additive migrations prepared');return
        p=load(RECEIPT);assert p['sha']==SHA and guards()==p['guards']
        manifest=load(ROOT/'manifest.operator.json')
        if action=='build':
            assert p['phase']=='prepared'
            mem={r.split(':')[0]:int(r.split()[1]) for r in Path('/proc/meminfo').read_text().splitlines() if ':' in r}
            assert mem['MemAvailable']+mem['SwapFree']>=2600000 and shutil.disk_usage(ROOT).free>=6*1024**3
            with (ROOT/'build.private.log').open('wb') as log:
                r=subprocess.run(['docker','build','--force-rm','--memory','1792m','--memory-swap','3072m','--cpu-period','100000','--cpu-quota','100000','--target','runtime','-t','single-store-app:client-'+SHA,str(ROOT/'app')],env={**os.environ,'DOCKER_BUILDKIT':'0'},stdout=log,stderr=subprocess.STDOUT,timeout=3000)
            assert r.returncode==0
            text=(ROOT/'build.private.log').read_text().split('Step 14/21 : FROM base AS runtime')[0]
            intermediate=re.findall(r'^ ---> ([a-f0-9]{12})$',text,re.M)[-1]
            cfg=json.loads(cmd(['docker','image','inspect',intermediate]))[0]['Config'];assert cfg['Cmd']==['npm','run','db:migrate'] and cfg['User']=='node'
            cmd(['docker','tag',intermediate,'single-store-tools:client-'+SHA])
            p.update(phase='built',image=cmd(['docker','image','inspect','single-store-app:client-'+SHA,'--format','{{.Id}}']),tools=cmd(['docker','image','inspect','single-store-tools:client-'+SHA,'--format','{{.Id}}']))
            assert image('single-store-app-1')==p['previousImage'];health();save(RECEIPT,p);print('Bounded Node22 Docker runtime/tools build complete');return
        if action=='rehearse':
            assert p['phase']=='built'
            network='client-v193-rehearsal';db='client-v193-rehearsal-db';password=secrets.token_hex(24)
            cmd(['docker','network','create','--internal',network])
            try:
                env=ROOT/'rehearsal.env';env.write_text('POSTGRES_PASSWORD='+password+'\nPOSTGRES_DB=store\n')
                cmd(['docker','run','-d','--name',db,'--network',network,'--memory','192m','--tmpfs','/var/lib/postgresql/data:size=512m','--env-file',env,'postgres:16-bookworm'])
                for _ in range(40):
                    if subprocess.run(['docker','exec',db,'pg_isready','-h','127.0.0.1','-U','postgres','-d','store'],stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL).returncode==0:break
                    time.sleep(1)
                with Path(p['backup'],'database.dump').open('rb') as f:
                    r=subprocess.run(['docker','exec','-i',db,'pg_restore','-U','postgres','-d','store','--no-owner','--no-privileges','--exit-on-error'],stdin=f,stdout=subprocess.DEVNULL,stderr=subprocess.PIPE);assert r.returncode==0
                before=snapshot(db)
                env.write_text('DATABASE_URL=postgresql://postgres:'+password+'@'+db+':5432/store\nDIRECT_URL=postgresql://postgres:'+password+'@'+db+':5432/store\n')
                cmd(['docker','run','--rm','--network',network,'--memory','320m','--env-file',env,p['tools'],'npm','run','db:migrate'],timeout=300)
                assert ledger(db)==manifest['migrations'] and snapshot(db,list(before))==before
                env.unlink();p.update(phase='rehearsed',scratchMigrationVerified=True,existingTablesPreserved=len(before));save(RECEIPT,p)
                print('Disposable client DB restore + four migrations passed; all original rows preserved')
            finally:
                subprocess.run(['docker','rm','-f',db],stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
                subprocess.run(['docker','network','rm',network],stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
            return
        baseline=Path(load(CFG/'updater/config.json')['baseline'])
        if action=='activate':
            assert p['phase']=='rehearsed' and image('single-store-app-1')==p['previousImage']
            assert ledger()==load(ROOT/'version.before.json')['migrations']
            before=snapshot();save(ROOT/'data.before.private.json',before)
            candidate=load(COMPOSE)
            for name,image_id,target_name in [('app',p['image'],'runtime'),('tools',p['tools'],'tools')]:candidate['services'][name].update(image=image_id,build=dict(context=str(ROOT/'app'),target=target_name))
            candidate['services']['app'].setdefault('environment',{}).update(STORE_BUILD_SHA=SHA,STORE_INSTALLED_VERSION='1.9.3')
            stage=ROOT/'compose.candidate.json';save(stage,candidate)
            timer=subprocess.run(['systemctl','is-active','--quiet','single-store-maintenance.timer']).returncode==0
            cmd(['systemctl','stop','single-store-maintenance.timer'])
            try:
                for _ in range(130):
                    if subprocess.run(['systemctl','is-active','--quiet','single-store-maintenance.service']).returncode!=0:break
                    time.sleep(1)
                else:raise RuntimeError('maintenance busy')
                dc(['run','--rm','-T','--no-deps','tools','npm','run','db:migrate'],stage)
                assert ledger()==manifest['migrations'] and snapshot(names=list(before))==before
                sys.path.insert(0,'/opt/single-store/updater');import core
                core.grant_runtime()
                save(COMPOSE,candidate);dc(['up','-d','--no-deps','--no-build','--wait','--wait-timeout','90','app']);health()
                assert image('single-store-app-1')==p['image'] and guards()==p['guards']
                installed=load(ROOT/'version.before.json');installed.update(version='1.9.3',source_sha=SHA,migrations=manifest['migrations'],image_digest=p['image'],artifact_sha256=DIGEST,deployment_kind='owner-authorized-client-direct')
                save(CFG/'version.json',installed);save(baseline,dict(root=str(ROOT),files=manifest['files']))
                p.update(phase='active',productionDataPreserved=snapshot(names=list(before))==before,themeChanged=False);assert p['productionDataPreserved'];save(RECEIPT,p)
                print(json.dumps(dict(phase='active',sha=SHA,version='1.9.3',dataPreserved=True,themeChanged=False)))
            except Exception:
                save(COMPOSE,load(ROOT/'compose.before.json'));dc(['up','-d','--no-deps','--no-build','--wait','app'])
                save(CFG/'version.json',load(ROOT/'version.before.json'));save(baseline,load(ROOT/'baseline.before.json'))
                p['phase']='failed_app_restored_database_retained';save(RECEIPT,p);raise
            finally:
                if timer:cmd(['systemctl','start','single-store-maintenance.timer'])
            return
        if action=='rollback':
            assert p['phase']=='active'
            save(COMPOSE,load(ROOT/'compose.before.json'));dc(['up','-d','--no-deps','--no-build','--wait','app']);health()
            old=load(ROOT/'version.before.json');old['migrations']=ledger();save(CFG/'version.json',old);save(baseline,load(ROOT/'baseline.before.json'))
            p['phase']='rolled_back_app_database_retained';save(RECEIPT,p);print('Old application restored; additive DB migrations retained')

if __name__=='__main__':
    parser=argparse.ArgumentParser();parser.add_argument('action',choices=['prepare','build','rehearse','activate','rollback'])
    try:main(parser.parse_args().action)
    except Exception:raise SystemExit('Client deployment stopped safely; inspect root-only receipt/log; no database reset')
