#!/usr/bin/env python3
"""Resume service activation after a completed WA schema migration. Never migrates DB."""
import argparse
import copy
import fcntl
import hashlib
import importlib.util
from importlib.machinery import SourceFileLoader
import json
import os
from pathlib import Path
import shutil
import socket
import subprocess
import sys
import time

CONFIG = Path('/etc/single-store')
CURRENT = 'f146d391e40b3fd62563b76375441182783566d3'
TARGET = '82dffbb232b58c34cc9d910a0b4277f7c6d74fb8'
HELPER_SHA = 'b1ca0261179f8c390252c28140a3e30c5a849976d6115f34aa64a5f90be248a5'
STATE = CONFIG / 'wa-resume.json'
WA_NEXT = CONFIG / 'openwa/wa-resume-compose.json'

class Blocked(Exception):
    pass

def require(ok, code):
    if not ok: raise Blocked(code)

def load_cutover():
    path = '/usr/local/sbin/streetstore27-wa-cutover'
    require(not Path(path).is_symlink() and hashlib.sha256(Path(path).read_bytes()).hexdigest() == HELPER_SHA, 'CUTOVER_HELPER_CHECKSUM')
    spec = importlib.util.spec_from_loader('cutover', SourceFileLoader('cutover', path))
    module = importlib.util.module_from_spec(spec); spec.loader.exec_module(module)
    return module

def validate_resume(installed, journal, applied):
    require(journal.get('target') == TARGET and journal.get('status') == 'rolled_back_schema_review'
        and journal.get('schema_retained') is True and not journal.get('schema_review_required'), 'JOURNAL_NOT_COMPLETED_SCHEMA')
    require(installed.get('source_sha') == CURRENT, 'CURRENT_SOURCE')
    require(installed.get('migrations') == journal.get('candidate_migrations') == applied, 'SCHEMA_INVENTORY')
    require('20261222040000_wa_recovery_guest_checkout' in applied, 'MIGRATION_MISSING')

def mount_changes(before, after):
    old = {item[3]: item for item in before}; new = {item[3]: item for item in after}
    return sorted(name for name in old.keys() | new.keys() if old.get(name) != new.get(name))

def wait_paired(probe, pause, attempts=18):
    last = {'status':'unavailable','samePair':False,'protocol':False}
    for attempt in range(attempts):
        last = probe()
        if last.get('status') == 'ready' and last.get('samePair') is True and last.get('protocol') is True:
            return
        if attempt + 1 < attempts: pause(5)
    raise Blocked('WA_NOT_READY_' + str(last.get('status','unknown')).upper())

def pairing_attempts(seconds):
    require(type(seconds) is int and 90 <= seconds <= 600, 'PAIRING_WINDOW')
    return (seconds + 4) // 5

def pairing_action(status):
    return {'qr_ready':'SCAN_QR_IN_STORE_SETTINGS', 'authenticating':'WAIT_FOR_WHATSAPP_AUTHENTICATION'}.get(status)

def activation_sequence(start_wa, verify_mounts, wait_wa, switch_app, verify_app, commit):
    start_wa(); verify_mounts(); wait_wa(); switch_app(); verify_app(); commit()


def probe(core, fingerprint):
    try:
        raw = core.dc(['exec','-T','app','node','-e',r'''
const fs=require('fs'),{createHash}=require('crypto');
const expected=JSON.parse(fs.readFileSync(0,'utf8'));
(async()=>{const token=fs.readFileSync('/run/store-whatsapp-token','utf8').trim();
const url=new URL(process.env.STORE_WHATSAPP_URL||'http://streetstore-openwa:8091/');
if(url.protocol!=='http:'||url.hostname!=='streetstore-openwa'||url.port!=='8091'||url.pathname!=='/'||url.username||url.password||url.search||url.hash)throw Error();
const res=await fetch(new URL('session/status',url),{method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:'{}',signal:AbortSignal.timeout(12000)});
if(!res.ok)throw Error();const s=await res.json();
const allowed=['ready','initializing','disconnected','failed','qr','qr_ready','authenticating','disconnecting','connecting','starting','unpaired'];
const fp=createHash('sha256').update(JSON.stringify([s.phone,s.expectedPhone,process.env.STORE_WHATSAPP_TENANT_ID,token])).digest('hex');
process.stdout.write(JSON.stringify({status:allowed.includes(s.status)?s.status:'unknown',samePair:fp===expected.fingerprint,protocol:s.recoveryCheckoutVersion===1}));
})().catch(()=>{process.stdout.write(JSON.stringify({status:'unavailable',samePair:false,protocol:false}));});
'''],json.dumps({'fingerprint':fingerprint}).encode(),timeout=20)
        result=json.loads(raw)
        require(set(result)=={'status','samePair','protocol'},'PROBE_RESPONSE')
        require(result['status'] in ('ready','initializing','disconnected','failed','qr','qr_ready','authenticating','disconnecting','connecting','starting','unpaired','unknown','unavailable'),'PROBE_STATUS')
        return result
    except Exception:
        return {'status':'unavailable','samePair':False,'protocol':False}


def service_states(core):
    result={}
    for label,name in (('app','single-store-app-1'),('openwa','streetstore27-openwa-streetstore-openwa-1'),('worker','streetstore27-openwa-whatsapp-worker-1')):
        try:
            value=json.loads(core.run(['docker','inspect','-f','{{json .State}}',name]))
            status=value.get('Status','unknown');health=value.get('Health',{}).get('Status','none')
            result[label]={'status':status if status in ('created','running','paused','restarting','removing','exited','dead') else 'unknown',
                'health':health if health in ('starting','healthy','unhealthy','none') else 'unknown', 'oom':value.get('OOMKilled') is True}
        except Exception:result[label]={'status':'unavailable'}
    return result


def main(args):
    os.umask(0o077)
    require(os.geteuid()==0 and socket.gethostname()=='VM-0-17-ubuntu','HOST')
    require(args.check or args.confirm=='RESUME STREETSTORE27','CONFIRMATION')
    attempts=pairing_attempts(args.pairing_seconds)
    cutover=load_cutover()
    sys.path.insert(0,'/opt/single-store/manager')
    import core
    controller=cutover.load_helper('approved_controller','/usr/local/sbin/streetstore27-gh-deploy')
    base=cutover.load_helper('wa_rehearsal','/usr/local/sbin/streetstore27-wa-rehearsal')
    with open('/run/single-store-operation.lock','a') as lock:
        fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
        print('WA_RESUME CHECK_COMPLETED_SCHEMA',flush=True)
        installed,store=controller.required_target(core,CURRENT)
        journal=core.read_json(cutover.JOURNAL)
        validate_resume(installed,journal,cutover.ledger(core))
        require(shutil.disk_usage('/opt/single-store').free>=6*1024**3,'DISK')
        before=core.read_json(core.COMPOSE)
        require(before==journal['old_compose'],'APP_COMPOSE_DRIFT')
        require(not Path(core.COMPOSE).is_symlink(),'COMPOSE_PATH')
        runtime_digest=cutover.digest(CONFIG/'runtime.env')
        core.healthy();core.public_health(store)
        core.sql('BEGIN; SET LOCAL ROLE store_app; SELECT "id" FROM "StoreVerification" LIMIT 0; ROLLBACK;')
        require(core.sql('SELECT relrowsecurity FROM pg_class WHERE oid=\'public."StoreVerification"\'::regclass;')=='t','RLS')
        mode=controller.checkout_mode(before)
        payment=controller.check_gateway_from_app(core,mode)
        old_pair=cutover.wa_status(core)
        images=base.image_references(core.read_json(CONFIG/'wa-release-images.json'))
        for image in images.values():
            metadata=json.loads(core.run(['docker','image','inspect',image]))[0]
            require(metadata['Os']=='linux' and metadata['Architecture']=='amd64' and metadata['Config']['Labels']['org.opencontainers.image.revision']==TARGET,'IMAGE_REVISION')
        app_id=core.run(['docker','image','inspect','-f','{{.Id}}',images['app']])
        stage=Path('/opt/single-store/development-sources/streetstore-gh-'+TARGET[:12])
        require(not stage.is_symlink() and core.run(['git','-C',stage,'rev-parse','HEAD'])==TARGET,'SOURCE_SHA')
        require(core.run(['git','-C',stage,'remote','get-url','origin'])==cutover.REPO and not core.run(['git','-C',stage,'status','--porcelain']),'SOURCE_DRIFT')
        require(core.inventory(stage)==installed['migrations'],'SOURCE_INVENTORY')
        require((stage/'VERSION').read_text().strip()==installed['version'],'PRODUCT_VERSION')
        gateway=controller.gateway_container(core,stage);controller.gateway_health(core,stage)
        wa_old=Path(journal['wa_rollback'])
        require(wa_old.resolve().is_relative_to(CONFIG) and not wa_old.is_symlink(),'WA_ROLLBACK_PATH')
        require(core.run(['docker','inspect','-f','{{index .Config.Labels "com.docker.compose.project.config_files"}}','streetstore27-openwa-streetstore-openwa-1'])==str(wa_old),'WA_COMPOSE_DRIFT')
        wa_config=json.loads(core.dc(['config','--format','json'],file=wa_old))
        old_mounts=cutover.mounts(core,'streetstore27-openwa-streetstore-openwa-1')
        next_app=cutover.app_plan(before,app_id,installed['version'],True)
        require(controller.checkout_mode(next_app)==mode,'CHECKOUT_CHANGED')
        next_wa=cutover.wa_plan(wa_config,images['openwa'])
        baseline_path=Path(journal['baseline_path'])
        require(baseline_path.resolve().is_relative_to(CONFIG) and core.read_json(baseline_path)==journal['old_baseline'],'BASELINE_DRIFT')
        tracked=core.run(['git','-C',stage,'ls-files','app']).splitlines()
        baseline={'root':str(stage),'files':{path:cutover.digest(stage/path) for path in tracked}}
        with subprocess.Popen(['git','-C',stage,'archive',TARGET],stdout=subprocess.PIPE) as archive:
            artifact=hashlib.file_digest(archive.stdout,'sha256').hexdigest();require(archive.wait()==0,'SOURCE_ARCHIVE')
        if args.check:
            print('WA_RESUME_CHECK_OK');return
        if STATE.exists():
            require(core.read_json(STATE).get('status')=='failed_services_restored','PREVIOUS_RESUME_REVIEW')
        state={'status':'prepared','stage':'prepared','app_switched':False,'source_sha':TARGET,'started_at':int(time.time()),'schema_migrated_by_resume':False}
        core.atomic_json(STATE,state)
        core.atomic_json(CONFIG/'wa-resume-original-journal.json',journal)
        def phase(value):
            state['stage']=value;core.atomic_json(STATE,state);print('WA_RESUME '+value,flush=True)
        def start_wa():
            phase('START_OPENWA');core.atomic_json(WA_NEXT,next_wa);cutover.wa_up(core,WA_NEXT)
        def verify_mounts():
            phase('CHECK_MOUNTS')
            changed=mount_changes(old_mounts,cutover.mounts(core,'streetstore27-openwa-streetstore-openwa-1'))
            state['changed_mount_destinations']=changed;core.atomic_json(STATE,state)
            if changed:print('WA_RESUME_MOUNT_CHANGES '+json.dumps(changed),flush=True)
            require(not changed,'WA_MOUNTS_CHANGED')
        def wait_wa():
            phase('CHECK_PAIRING')
            samples=0
            def sample():
                nonlocal samples
                result=probe(core,old_pair)
                changed=result!=state.get('wa_status')
                state['wa_status']=result;core.atomic_json(STATE,state)
                if changed or samples%6==0:
                    print('WA_RESUME_PROBE '+json.dumps(result,sort_keys=True),flush=True)
                action=pairing_action(result.get('status'))
                if action and action!=state.get('last_action'):
                    state['last_action']=action;core.atomic_json(STATE,state)
                    print('WA_RESUME_ACTION '+action,flush=True)
                samples+=1
                return result
            wait_paired(sample,time.sleep,attempts=attempts)
        def switch_app():
            phase('SWITCH_APP');controller.assert_config_unchanged(core,before,runtime_digest)
            state['app_switched']=True;core.atomic_json(STATE,state)
            core.atomic_json(core.COMPOSE,next_app)
            core.dc(['up','-d','--no-deps','--no-build','--wait','--wait-timeout','120','app'],timeout=180)
        def verify_app():
            phase('CHECK_PUBLIC_PAYMENT');core.healthy();core.public_health(store)
            cutover.wa_status(core,old_pair,1)
            controller.check_gateway_from_app(core,mode,payment)
            controller.assert_same_gateway(core,stage,gateway)
            controller.assert_config_unchanged(core,next_app,runtime_digest)
        def commit():
            phase('RECORD_VERSION')
            core.atomic_json(baseline_path,baseline)
            core.atomic_json(CONFIG/'version.json',{**installed,'source_sha':TARGET,'channel':'streetstore-gh-approved','image_digest':app_id,'artifact_sha256':artifact,'app_image_source_sha':TARGET,'openwa_image_source_sha':TARGET})
            updated={**journal,'status':'complete','resumed_at':int(time.time()),'resume_journal':str(STATE)}
            core.atomic_json(cutover.JOURNAL,updated)
            state['status']='complete';core.atomic_json(STATE,state)
        try:
            activation_sequence(start_wa,verify_mounts,wait_wa,switch_app,verify_app,commit)
        except Exception as exc:
            state['failure_code']=str(exc) if isinstance(exc,Blocked) else type(exc).__name__
            state['service_states']=service_states(core)
            print('WA_RESUME_CONTAINERS '+json.dumps(state['service_states'],sort_keys=True),flush=True)
            core.atomic_json(STATE,state)
            try:
                if state['app_switched']:
                    cutover.restore(core,copy.deepcopy(journal))
                else:
                    cutover.wa_up(core,wa_old);core.healthy();core.public_health(store)
                state['status']='failed_services_restored';core.atomic_json(STATE,state)
                print('WA_RESUME_RESTORED '+state['stage']+' '+state['failure_code'],flush=True)
            except Exception:
                state['status']='recovery_requires_operator';core.atomic_json(STATE,state)
                raise Blocked('RECOVERY_REQUIRES_OPERATOR') from None
            raise Blocked('SERVICE_ACTIVATION_FAILED') from None
        print('WA_CUTOVER_SUCCESS '+TARGET,flush=True)

if __name__=='__main__':
    parser=argparse.ArgumentParser(description=__doc__);parser.add_argument('--check',action='store_true');parser.add_argument('--confirm');parser.add_argument('--pairing-seconds',type=int,default=300)
    try:main(parser.parse_args())
    except Exception as exc:
        print('WA_RESUME_STOP '+(str(exc) if isinstance(exc,Blocked) else type(exc).__name__),file=sys.stderr);sys.exit(1)
