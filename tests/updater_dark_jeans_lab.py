"""Explicit Linux operator lab: official v1.9.2 -> unpublished v1.9.3.

No production DB, environment, media, network or Docker volumes are cloned.
Uses the actual Controller/Engine/SQLite/package/migration/fence/backup pipeline.
Only artifact transport, host paths, timer names and already-built image tags
are isolated. Image source bytes are checked against package file inventories.
Not a browser test. Requires root and prebuilt official/candidate Node22 images.
"""
import argparse,base64,hashlib,io,json,os,secrets,subprocess,sys,tarfile,time
from pathlib import Path
from unittest.mock import patch
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'installer'))
import core,updater
import updater_linux_lab as lab
from update_service.engine import Engine
from update_service.server import Controller
from update_service.state import State

BASE=Path('/opt/btos-upgrade-readiness')
CASE='1930abcd'

def command(args,data=None):return lab.command(args,data)

def manifest(archive):
    with tarfile.open(archive) as tar:
        m=json.load(tar.extractfile('release.json'))
        for name,digest in m['files'].items():
            p=Path(name)
            assert not p.is_absolute() and '..' not in p.parts
            assert hashlib.sha256(tar.extractfile(name).read()).hexdigest()==digest
    return m

def image_proof(image,files):
    expected={name:sha for name,sha in files.items() if name.startswith('app/') and not name.startswith(('app/tests/','app/resources/','.env'))}
    js="const f=require('fs'),c=require('crypto');let s='';process.stdin.on('data',v=>s+=v);process.stdin.on('end',()=>{let o={};for(let p of JSON.parse(s)){try{o[p]=c.createHash('sha256').update(f.readFileSync('/app/'+p.slice(4))).digest('hex')}catch{o[p]=null}}console.log(JSON.stringify(o))})"
    got=json.loads(command(['docker','run','--rm','-i','--network','none','--memory','128m','--entrypoint','node',image,'-e',js],json.dumps(list(expected)).encode()))
    assert got==expected,'prebuilt image source differs from authenticated artifact'
    return command(['docker','image','inspect',image,'--format','{{.Id}}'])

def prepare(archive):
    os.umask(0o077)
    root=BASE/'cases'/CASE;root.mkdir(mode=0o700,parents=True,exist_ok=False)
    old=json.loads((BASE/'baseline/release.json').read_text());new=manifest(archive)
    assert old['version']=='1.9.2' and new['version']=='1.9.3' and old['migrations']==new['migrations']
    for name in ['app','tools']:
        image='btos-upgrade-baseline:'+('runtime' if name=='app' else 'tools')
        image_proof(image,old['files'])
    for image in ['single-store-app:dark-jeans-pilot-fdef2c9','single-store-tools:dark-jeans-pilot-fdef2c9']:image_proof(image,new['files'])
    config=root/'etc';config.mkdir();(config/'updater').mkdir()
    data=root/'data';(data/'media').mkdir(parents=True)
    (data/'media').chmod(0o755);os.chown(data/'media',1000,1000)
    with patch('core.CONFIG',config):core.create_secrets('disposable.example')
    identity=secrets.token_hex(16);origin='http://127.0.0.1:3198'
    runtime=(config/'runtime.env').read_text().replace('https://disposable.example',origin)
    runtime+='\nSTORE_UPDATER_ENABLED=1\nSTORE_INSTALLATION_ID='+identity+'\n'
    (config/'runtime.env').write_text(runtime)
    # Only the public checked-in template is used, never live compose/env.
    compose=json.loads((BASE/'baseline/deploy/compose.yaml').read_text())
    compose.update(name='updater-lab-'+CASE,networks={'database':{'internal':True},'web':{'internal':True}})
    compose.pop('volumes',None)
    for name in ['app','tools']:
        compose['services'][name].update(image='btos-upgrade-baseline:'+('runtime' if name=='app' else 'tools'),env_file=str(config/('runtime.env' if name=='app' else 'migration.env')))
        compose['services'][name].pop('build',None)
        compose['services'][name]['mem_limit']='320m'
    compose['services']['app'].update(ports=[],volumes=[str(data/'media')+':/media'],environment=dict(STORE_INSTALLED_VERSION='1.9.2',STORE_BUILD_SHA=old['source_sha'],STORE_UPDATER_ENABLED='1',STORE_INSTALLATION_ID=identity))
    compose['services']['db'].update(env_file=str(config/'postgres.env'),volumes=[str(data/'postgres')+':/var/lib/postgresql/data',str(config/'init.sql')+':/docker-entrypoint-initdb.d/01-store.sql:ro'],mem_limit='192m')
    compose['services']['proxy'].update(ports=[],volumes=[str(config/'Caddyfile')+':/etc/caddy/Caddyfile:ro'],mem_limit='32m')
    cp=root/'compose.json';cp.write_text(json.dumps(compose));dc=['docker','compose','-f',str(cp)]
    command(dc+['up','-d','--no-build','--wait','db'])
    command(dc+['run','--rm','-T','tools','npm','run','db:migrate'])
    command(dc+['run','--rm','-T','tools','npm','run','bootstrap'],('Disposable upgrade store\0lab-admin@example.invalid\0'+secrets.token_urlsafe(28)).encode())
    with patch('core.COMPOSE',cp):core.grant_runtime()
    seed="""const P=require('@prisma/client').PrismaClient,p=new P(),b=require('bcryptjs');(async()=>{const role=await p.role.findUniqueOrThrow({where:{name:'Customer'}});const u=await p.user.create({data:{name:'Synthetic buyer',email:'lab-customer@example.invalid',passwordHash:await b.hash('Synthetic-Lab-Only-123',10),emailVerifiedAt:new Date(),roles:{create:{roleId:role.id}},customer:{create:{fullName:'Synthetic buyer'}}}});const item=await p.product.create({data:{name:'Synthetic denim',slug:'synthetic-denim',basePrice:250000,images:{create:{url:'/media/lab.png'}},variants:{create:{sku:'LAB-DENIM-M',size:'M',inventory:{create:{onHand:17,reserved:2}}}}},include:{variants:true}});await p.order.create({data:{orderNumber:'ORD-SYNTHETIC-193',userId:u.id,subtotal:500000,total:510000,shippingCost:10000,items:{create:{variantId:item.variants[0].id,productName:item.name,variantLabel:'M',unitPrice:250000,quantity:2,lineTotal:500000}},payment:{create:{provider:'manual',method:'bank_transfer',amount:510000}}}});await p.coupon.create({data:{code:'LAB193',discountType:'PERCENT',discountValue:10}});await p.bankAccount.create({data:{bankName:'Synthetic Bank',accountNumber:'00000000193',accountHolder:'Synthetic store',displayName:'Lab bank'}});await p.shippingSettings.upsert({where:{id:1},create:{id:1,manualFlat:10000},update:{manualFlat:10000}});await p.$disconnect()})().catch(()=>process.exit(1));"""
    command(dc+['run','--rm','-T','tools','node','-e',seed])
    (data/'media/lab.png').write_bytes(base64.b64decode('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Wl6kT8AAAAASUVORK5CYII='))
    (data/'media/lab.png').chmod(0o644)
    live=(origin+' {\n  handle {\n    reverse_proxy app:3000\n  }\n}\nhttp://unrelated-lab.invalid {\n respond "unchanged" 200\n}\n').encode()
    maintenance=live.replace(b'reverse_proxy app:3000',b'respond "Toko sedang disiapkan oleh pemilik server." 503')
    (config/'Caddyfile').write_bytes(live)
    (config/'setup.json').write_text(json.dumps(dict(domain='disposable.example',local_test=True)))
    (config/'version.json').write_text(json.dumps(dict(version='1.9.2',source_sha=old['source_sha'],db_contract=1,migrations=old['migrations'])))
    (config/'updater/baseline.json').write_text(json.dumps(dict(root=str(BASE/'baseline'),files=old['files'])))
    key=root/'test-key.pem';command(['openssl','genpkey','-algorithm','ED25519','-out',key])
    pub=command(['openssl','pkey','-in',key,'-pubout'])+'\n';(config/'updater/trust.json').write_text(json.dumps({'lab-test':pub}))
    release=dict(version='1.9.3',sha=new['source_sha'],digest=hashlib.sha256(archive.read_bytes()).hexdigest(),size=archive.stat().st_size,url='https://github.com/Assyauq26/buattokoonline/releases/download/v1.9.3/store-v1.9.3.tar.gz',channel='pilot',minimumUpdater=3,minimumInstalledVersion='1.9.2',maximumInstalledVersion='1.9.2',rollbackCompatible=True,dbContract=1,notes='Unpublished disposable candidate only')
    now=int(time.time());cat=dict(format=2,repository=core.REPO,sequence=1,issuedAt=now,expiresAt=now+86400,releases=[release],revoked=[])
    payload=root/'payload';payload.write_text(json.dumps(cat));sig=command(['openssl','pkeyutl','-sign','-inkey',key,'-rawin','-in',payload,'-out',root/'signature'])
    (root/'catalog.json').write_text(json.dumps(dict(keyId='lab-test',payload=base64.b64encode(payload.read_bytes()).decode(),signature=base64.b64encode((root/'signature').read_bytes()).decode())))
    cfg=dict(installation=identity,origin=origin,channel='pilot',catalog='https://catalog.disposable.example/catalog',trust=str(config/'updater/trust.json'),baseline=str(config/'updater/baseline.json'),database=str(data/'state.sqlite'),jobs=str(data/'jobs'),proxyPort=3198,approvedProxyHashes=dict(live=hashlib.sha256(live).hexdigest(),maintenance=hashlib.sha256(maintenance).hexdigest()))
    (config/'updater/config.json').write_text(json.dumps(cfg));State(cfg['database'],identity)
    (root/'blu-profile.json').write_text(json.dumps(dict(archive=str(archive),digest=release['digest'])))
    unit='single-store-rehearsal-'+CASE
    service=Path('/etc/systemd/system')/(unit+'.service');assert not service.exists()
    service.write_text('[Unit]\nDescription=Disposable upgrade maintenance drain\n[Service]\nType=oneshot\nExecStart=/bin/sleep 1\n')
    service.with_suffix('.timer').write_text('[Unit]\nDescription=Disposable upgrade timer\n[Timer]\nOnBootSec=999999\nUnit='+unit+'.service\n')
    command(['systemctl','daemon-reload'])
    command(dc+['up','-d','--no-build','--wait','app','proxy'])
    return root,new

def snapshot(root):
    tables=['Product','ProductImage','ProductVariant','Inventory','User','UserRole','Customer','Order','OrderItem','Payment','Coupon','StoreAppearance','BankAccount','ShippingSettings']
    hashes={}
    for table in tables:
        value=core.sql('SELECT count(*)::text||\':\'||coalesce(string_agg(h,\'\' ORDER BY h),\'\') FROM (SELECT encode(sha256(convert_to(to_jsonb(t)::text,\'UTF8\')),\'hex\') h FROM "'+table+'" t) s;')
        hashes[table]=dict(count=int(value.split(':')[0]),digest=hashlib.sha256(value.encode()).hexdigest())
    return dict(tables=hashes,media={p.name:hashlib.sha256(p.read_bytes()).hexdigest() for p in (root/'data/media').rglob('*') if p.is_file()},env=hashlib.sha256((root/'etc/runtime.env').read_bytes()).hexdigest(),ledger=Engine(None,{}).ledger())

def run(archive,resume=False):
    assert os.geteuid()==0
    production=command(['docker','inspect','single-store-app-1','--format','{{.Image}}'])
    if resume:
        root=BASE/'cases'/CASE;new=manifest(archive)
        assert (root/'etc/version.json').is_file()
        assert json.loads((root/'etc/version.json').read_text())['version']=='1.9.2'
        assert json.loads((root/'blu-profile.json').read_text())['digest']==hashlib.sha256(archive.read_bytes()).hexdigest()
    else:root,new=prepare(archive)
    lab.BASE=BASE/'cases'
    def build(engine,source,tag,target):
        image='single-store-tools:dark-jeans-pilot-fdef2c9' if target=='tools' else 'single-store-app:dark-jeans-pilot-fdef2c9'
        image_proof(image,new['files']);command(['docker','tag',image,tag])
    real_subprocess_run=subprocess.run
    def isolated_run(args,*a,**kwargs):
        if args and str(args[0])=='systemctl':args=[str(v).replace('single-store-maintenance','single-store-rehearsal-'+CASE) for v in args]
        return real_subprocess_run(args,*a,**kwargs)
    with lab.context(CASE) as (root,cfg),patch.object(Engine,'build',build),patch('subprocess.run',isolated_run):
        before=snapshot(root);(root/'before.json').write_text(json.dumps(before))
        assert all(before['tables'][t]['count']>=1 for t in ['Product','Customer','Order','Coupon','StoreAppearance','BankAccount','ShippingSettings'])
        control=Controller(cfg);control.checked(True)
        offered=control.status()['release']
        if not offered:raise RuntimeError('Preflight blocked: '+json.dumps(control.forward_ready))
        assert offered['sha']==new['source_sha']
        job=control.state.start('synthetic-admin','request-193',control.catalog['releases'][0]);control.engine.process(job)
        final=control.state.jobs()[0]
        if final['state']!='succeeded':raise RuntimeError('Updater pipeline did not succeed: '+json.dumps(json.loads(final['detail'])))
        after=snapshot(root);assert before==after,'synthetic tenant data changed'
        journal=json.loads((Path(cfg['jobs'])/job['id']/'operation.json').read_text())
        candidate=json.loads((root/'compose.json').read_text())
        # App rollback rehearsal keeps the same database and media, then restores
        # the candidate. No database downgrade, schema reset or volume deletion.
        core.atomic_json(core.COMPOSE,journal['old_compose'])
        core.dc(['up','-d','--no-deps','--no-build','--wait','app']);core.healthy()
        assert snapshot(root)==before
        core.atomic_json(core.COMPOSE,candidate)
        core.dc(['up','-d','--no-deps','--no-build','--wait','app']);core.healthy()
        assert snapshot(root)==before
        result=dict(passed=True,fromVersion='1.9.2',toVersion='1.9.3',baselineSha='d9baa765fb59572b2f51917a02a52b1fe30aa506',candidateSha=new['source_sha'],artifactSha256=hashlib.sha256(archive.read_bytes()).hexdigest(),actualUpdaterEngine=True,actualMigration=True,actualBackupRestore=True,appRollbackRehearsed=True,syntheticDataOnly=True,preserved=before,unpublishedArtifactTransport=True,prebuiltImagesSourceVerified=True,publicTlsNotTestedInLab=True,browserUsed=False,productionImageUnchanged=command(['docker','inspect','single-store-app-1','--format','{{.Image}}'])==production)
        (BASE/'upgrade-result.json').write_text(json.dumps(result,indent=2));print(json.dumps(result))
    command(['docker','compose','-f',str(root/'compose.json'),'stop'])

if __name__=='__main__':
    parser=argparse.ArgumentParser();parser.add_argument('archive',type=Path);parser.add_argument('--resume-preflight',action='store_true');args=parser.parse_args();run(args.archive,args.resume_preflight)
