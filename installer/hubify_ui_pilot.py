"""Owner-authorized Hubify-only app pilot. Never publishes or migrates a DB.

Explicit SHA/digest from the reviewed unpublished package are required. Build,
activation and rollback are separate operator steps. Shared platform/proxy and
database containers/configuration are identity-checked and never recreated.
"""
import argparse,copy,fcntl,hashlib,json,os,re,shutil,subprocess,sys,time
from pathlib import Path

BASE=Path('/opt/single-store/ui-pilots')
CONFIG=Path('/etc/single-store')
COMPOSE=Path('/opt/single-store/deploy/compose.yaml')
PREVIOUS_SHA='70de20dff37b90819392b0681c6677b6e82120f4'
PLATFORM_SHA='cd687e61bf61193ef04030b5f3edcaecc0263fc0'

def run(args,**kwargs):return subprocess.check_output([str(v) for v in args],text=True,stderr=subprocess.DEVNULL,**kwargs).strip()
def load(path):return json.loads(Path(path).read_text())
def atomic(path,value):
    path=Path(path);temp=path.with_suffix(path.suffix+'.pilot-pending')
    with temp.open('x') as out:json.dump(value,out,indent=2);out.flush();os.fsync(out.fileno())
    os.replace(temp,path)
def digest(path):return hashlib.sha256(Path(path).read_bytes()).hexdigest()
def image(name):return run(['docker','inspect',name,'--format','{{.Image}}'])
def candidate_compose(previous,source,image_digest,sha):
    candidate=copy.deepcopy(previous)
    app=candidate['services']['app']
    app.update(image=image_digest,build=dict(context=str(source/'app'),target='runtime'))
    app.setdefault('environment',{}).update(STORE_BUILD_SHA=sha,STORE_INSTALLED_VERSION='1.9.3')
    return candidate
def target():
    if os.geteuid()!=0:raise RuntimeError('root required')
    os.umask(0o077)
    run(['python3','/opt/btos-platform/operator/verify-target.py'])
    assert (Path('/etc/btos-platform/deployed-sha').read_text().strip())==PLATFORM_SHA
    assert load(CONFIG/'updater/config.json')['origin']=='https://hubify.web.id'
def dc(args):return run(['docker','compose','-f',COMPOSE,*args],timeout=180)
def health():
    for url in ['https://hubify.web.id/api/v1/ready','https://buattokosendiri.web.id/api/platform/health']:
        raw=json.loads(run(['curl','--fail','--silent','--show-error','--max-time','15',url]))
        assert raw.get('success') or raw.get('ok')
def guards():
    return dict(platform=image('btos-platform-app-1'),db=image('single-store-db-1'),proxy=image('single-store-proxy-1'),
        caddy=digest(CONFIG/'Caddyfile'),platformEnv=digest('/etc/btos-platform/runtime.env'),
        storeEnv=digest(CONFIG/'runtime.env'),migrationEnv=digest(CONFIG/'migration.env'),
        trust=digest(CONFIG/'updater/trust.json'),updaterConfig=digest(CONFIG/'updater/config.json'))
def resources():
    mem={line.split(':')[0]:int(line.split()[1]) for line in Path('/proc/meminfo').read_text().splitlines() if ':' in line}
    assert mem['MemAvailable']+mem['SwapFree']>=2600000,'insufficient bounded build resources'
    assert shutil.disk_usage(BASE).free>=6*1024**3,'insufficient build/rollback disk'

def main(args):
    target()
    assert re.fullmatch('[a-f0-9]{40}',args.sha) and re.fullmatch('[a-f0-9]{64}',args.digest)
    BASE.mkdir(mode=0o700,exist_ok=True);folder=BASE/args.sha;source=folder/'source';receipt=folder/'receipt.json'
    if args.action=='activate':
        # The existing encrypted backup operator owns both operation locks itself.
        run(['/opt/btos-platform/operator/backup-platform-and-hubify.sh'],timeout=900)
    with open('/run/single-store-operation.lock','w') as lock,open('/run/btos-platform-deploy.lock','w') as platform_lock:
        fcntl.flock(platform_lock,fcntl.LOCK_EX|fcntl.LOCK_NB);fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
        if args.action=='prepare':
            assert args.archive and digest(args.archive)==args.digest
            assert load(CONFIG/'version.json')['source_sha']==PREVIOUS_SHA
            cfg=load(CONFIG/'updater/config.json')
            sys.path.insert(0,'/opt/single-store/updater')
            from update_service.state import State,ACTIVE
            state=State(cfg['database'],cfg['installation'])
            assert not any(j['state'] in ACTIVE for j in state.jobs())
            from update_service.package import extract
            folder.mkdir(mode=0o700,exist_ok=False);source.mkdir(mode=0o755)
            manifest=extract(args.archive,source,{'version':'1.9.3','sha':args.sha},load(CONFIG/'version.json'),cfg)
            assert manifest['migrations']==load(CONFIG/'version.json')['migrations']
            health()
            atomic(folder/'manifest.json',manifest)
            atomic(receipt,dict(phase='prepared',sha=args.sha,digest=args.digest,guards=guards(),previousImage=image('single-store-app-1')))
            print('Exact unpublished package and existing migration compatibility verified');return
        proof=load(receipt);assert proof['sha']==args.sha and proof['digest']==args.digest
        assert guards()==proof['guards'],'live configuration changed; review required'
        for name,sha in load(folder/'manifest.json')['files'].items():assert digest(source/name)==sha,'prepared source changed'
        if args.action=='build':
            assert proof['phase']=='prepared' and image('single-store-app-1')==proof['previousImage']
            resources()
            with (folder/'build.log').open('wb') as log:
                result=subprocess.run(['docker','build','--force-rm','--memory','1792m','--memory-swap','3072m',
                    '--cpu-period','100000','--cpu-quota','100000','--target','runtime','-t','single-store-app:ui-'+args.sha,str(source/'app')],
                    env={**os.environ,'DOCKER_BUILDKIT':'0'},stdout=log,stderr=subprocess.STDOUT,timeout=2400)
            assert result.returncode==0,'bounded Linux build failed; root-only build log retained'
            assert image('single-store-app-1')==proof['previousImage'] and guards()==proof['guards']
            health();proof.update(phase='built',image=run(['docker','image','inspect','single-store-app:ui-'+args.sha,'--format','{{.Id}}']))
            atomic(receipt,proof);print('Linux Node22 runtime built; live applications unchanged');return
        checkpoint=folder/'checkpoint';baseline=Path(load(CONFIG/'updater/config.json')['baseline'])
        if args.action=='activate':
            assert proof['phase']=='built' and image('single-store-app-1')==proof['previousImage']
            assert load(CONFIG/'version.json')['source_sha']==PREVIOUS_SHA
            checkpoint.mkdir(mode=0o700,exist_ok=False)
            for name,path in [('compose.json',COMPOSE),('version.json',CONFIG/'version.json'),('baseline.json',baseline)]:
                shutil.copy2(path,checkpoint/name)
            proof.update(phase='activating',encryptedBackup=Path('/var/backups/btos-encrypted/latest').read_text().strip())
            atomic(receipt,proof)
            candidate=candidate_compose(load(COMPOSE),source,proof['image'],args.sha)
            try:
                atomic(COMPOSE,candidate)
                dc(['up','-d','--no-deps','--no-build','--wait','--wait-timeout','90','app'])
                assert image('single-store-app-1')==proof['image'];health()
                installed=load(checkpoint/'version.json')
                installed.update(version='1.9.3',candidate_version='1.9.3',source_sha=args.sha,image_digest=proof['image'],artifact_sha256=args.digest,deployment_kind='owner-authorized-unpublished-ui-pilot')
                atomic(CONFIG/'version.json',installed)
                atomic(baseline,dict(root=str(source),files=load(folder/'manifest.json')['files']))
                assert guards()==proof['guards'];health()
                proof.update(phase='active',databaseMigrationsExecuted=False,platformChanged=False)
                atomic(receipt,proof)
                print(json.dumps({k:proof[k] for k in ['phase','sha','image','databaseMigrationsExecuted','platformChanged']}));return
            except Exception:
                for name,path in [('compose.json',COMPOSE),('version.json',CONFIG/'version.json'),('baseline.json',baseline)]:atomic(path,load(checkpoint/name))
                dc(['up','-d','--no-deps','--no-build','--wait','--wait-timeout','90','app']);health()
                proof['phase']='failed_restored_previous_app';atomic(receipt,proof)
                raise
        if args.action=='rollback':
            assert proof['phase']=='active' and image('single-store-app-1')==proof['image']
            for name,path in [('compose.json',COMPOSE),('version.json',CONFIG/'version.json'),('baseline.json',baseline)]:atomic(path,load(checkpoint/name))
            dc(['up','-d','--no-deps','--no-build','--wait','--wait-timeout','90','app']);health()
            assert image('single-store-app-1')==proof['previousImage'] and guards()==proof['guards']
            proof['phase']='rolled_back_app_only';atomic(receipt,proof);print('Previous application restored; database and updater floors preserved')

if __name__=='__main__':
    parser=argparse.ArgumentParser();parser.add_argument('action',choices=['prepare','build','activate','rollback'])
    parser.add_argument('--sha',required=True);parser.add_argument('--digest',required=True);parser.add_argument('--archive',type=Path)
    try:main(parser.parse_args())
    except Exception:raise SystemExit('Hubify UI pilot stopped; inspect private operator receipt/log. No forced migration or trust bypass.')
