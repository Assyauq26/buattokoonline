"""Out-of-band root recovery only; never downloaded or invoked by the daemon.

Losing a signer cannot authorize a new key cryptographically. The owner must
authenticate to each tenant VPS. Existing state/floors are read and preserved.
"""
import base64
import hashlib
import json
import os
from pathlib import Path
import re
import sqlite3
import subprocess
import tempfile
import time
from .trust import Rejected, verify, strict_json
from .state import ACTIVE


def digest(raw):
    return hashlib.sha256(raw).hexdigest()


def state_inventory(path):
    with sqlite3.connect('file:'+str(Path(path).resolve())+'?mode=ro',uri=True) as db:
        return {'meta':dict(db.execute('SELECT key,value FROM meta')),
                'releases':list(db.execute('SELECT version,sha,digest FROM releases')),
                'active':db.execute('SELECT count(*) FROM jobs WHERE state IN ('+','.join('?' for _ in ACTIVE)+')',ACTIVE).fetchone()[0]}


def public_key(pem):
    if not pem.startswith('-----BEGIN PUBLIC KEY-----') or 'PRIVATE KEY' in pem:
        raise Rejected('public_key_required')
    with tempfile.TemporaryDirectory() as folder:
        path=Path(folder)/'public.pem';path.write_text(pem)
        result=subprocess.run(['openssl','pkey','-pubin','-in',str(path),'-text','-noout'],capture_output=True,timeout=10)
    if result.returncode or b'ED25519' not in result.stdout:
        raise Rejected('ed25519_public_key_required')


def recovery_plan(config, roots_raw, key_id, pem, catalog_raw, state, *, installation, origin, expected_trust, prior_raw=None):
    if config['installation']!=installation or config['origin']!=origin or state['meta'].get('installation')!=installation:
        raise Rejected('installation_mismatch')
    if digest(roots_raw)!=expected_trust:raise Rejected('trust_changed')
    if state['active']:raise Rejected('active_update')
    roots=strict_json(roots_raw)
    if not roots or not re.fullmatch('[a-z0-9-]{1,64}',key_id) or key_id in roots:raise Rejected('new_key_id_required')
    public_key(pem)
    if pem in roots.values():raise Rejected('new_key_material_required')
    if state['meta'].get('policy_sequence'):raise Rejected('separate_policy_trust_recovery_required')
    new=verify(catalog_raw,{key_id:pem})
    if json.loads(catalog_raw)['keyId']!=key_id:raise Rejected('new_catalog_key_mismatch')
    floor=int(state['meta'].get('sequence','0'))
    has_history=bool(floor or state['releases'] or state['meta'].get('policy_sequence'))
    if has_history:
        if not prior_raw:raise Rejected('authenticated_history_required')
        # Historical proof, not acceptance as a fresh network catalog. Verify
        # with an existing trusted key at its signed issuance time, then bind it
        # to the exact persisted floor/digest. Never reset or guess that floor.
        raw=json.loads(base64.b64decode(json.loads(prior_raw)['payload'],validate=True))
        old=verify(prior_raw,roots,now=raw['issuedAt'])
        if old['sequence']!=floor or digest(json.dumps(old,sort_keys=True).encode())!=state['meta'].get('catalog_digest'):
            raise Rejected('history_does_not_match_state')
        old_releases={r['version']:(r['sha'],r['digest']) for r in old['releases']}
        if any(old_releases.get(v)!=(s,d) for v,s,d in state['releases']):raise Rejected('immutable_release_history')
        new_releases={r['version']:(r['sha'],r['digest']) for r in new['releases']}
        if any(new_releases.get(v)!=identity for v,identity in old_releases.items()) or not set(old['revoked'])<=set(new['revoked']):
            raise Rejected('history_or_revocations_removed')
    elif new['releases'] or new['revoked']:
        raise Rejected('fresh_recovery_requires_empty_catalog')
    if new['sequence']<=floor:raise Rejected('catalog_rollback')
    after=json.dumps({**roots,key_id:pem},sort_keys=True,indent=2).encode()+b'\n'
    return after,{'installation':installation,'origin':origin,'before':digest(roots_raw),'after':digest(after),
                  'keyId':key_id,'publicKeySha256':digest(pem.encode()),'priorSequence':floor,
                  'catalogSequence':new['sequence'],'catalogSha256':digest(catalog_raw),'statePreserved':True}


def atomic(path,raw,mode=0o600):
    path=Path(path)
    temp=path.with_name(path.name+'.recovery.pending')
    fd=os.open(temp,os.O_WRONLY|os.O_CREAT|os.O_EXCL|os.O_NOFOLLOW,mode)
    try:
        with os.fdopen(fd,'wb') as file:file.write(raw);file.flush();os.fsync(file.fileno())
        os.replace(temp,path)
        folder=os.open(path.parent,os.O_RDONLY|os.O_DIRECTORY)
        try:os.fsync(folder)
        finally:os.close(folder)
    finally:
        if temp.exists():temp.unlink()


def main():
    import argparse,fcntl
    parser=argparse.ArgumentParser()
    parser.add_argument('action',choices=['plan','apply','rollback'])
    parser.add_argument('--config',required=True,type=Path)
    parser.add_argument('--checkpoint',required=True,type=Path)
    parser.add_argument('--installation',required=True)
    parser.add_argument('--origin',required=True)
    parser.add_argument('--expected-trust-sha256')
    parser.add_argument('--key-id')
    parser.add_argument('--public-key',type=Path)
    parser.add_argument('--catalog',type=Path)
    parser.add_argument('--prior-catalog',type=Path)
    args=parser.parse_args()
    if os.geteuid()!=0:raise Rejected('root_operator_required')
    os.umask(0o077)
    for path in [args.config,args.config.parent]:
        if path.is_symlink() or path.stat().st_uid!=0 or path.stat().st_mode&0o022:raise Rejected('unsafe_operator_path')
    config=json.loads(args.config.read_text());trust=Path(config['trust'])
    if trust.is_symlink() or trust.stat().st_uid!=0 or trust.stat().st_mode&0o022:raise Rejected('unsafe_trust_path')
    with open('/run/single-store-operation.lock','w') as lock:
        fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
        state=state_inventory(config['database'])
        if config['installation']!=args.installation or config['origin']!=args.origin or state['active']:raise Rejected('scope_or_active_update')
        if args.checkpoint.exists() and (args.checkpoint.is_symlink() or args.checkpoint.stat().st_uid!=0 or args.checkpoint.stat().st_mode&0o077):raise Rejected('unsafe_checkpoint_path')
        receipt=args.checkpoint/'receipt.json'
        if args.action=='rollback':
            saved=json.loads(receipt.read_text())
            if saved['installation']!=args.installation or saved['origin']!=args.origin or saved['machineId']!=Path('/etc/machine-id').read_text().strip():raise Rejected('checkpoint_scope')
            before=(args.checkpoint/'trust.before.json').read_bytes()
            if digest(before)!=saved['before'] or digest(trust.read_bytes())!=saved['after']:raise Rejected('trust_changed')
            atomic(trust,before);saved['state']='rolled_back_state_floors_retained'
            atomic(receipt,json.dumps(saved,indent=2).encode())
            print('Trust rollback complete; updater state and data preserved');return
        if args.action=='apply' and receipt.exists():
            saved=json.loads(receipt.read_text())
            if saved.get('state')=='applied' and saved['installation']==args.installation and saved['origin']==args.origin and saved['machineId']==Path('/etc/machine-id').read_text().strip() and saved['after']==digest(trust.read_bytes()):
                print('Previously applied trust recovery is unchanged');return
            raise Rejected('existing_checkpoint_review')
        if not all([args.key_id,args.public_key,args.catalog,args.expected_trust_sha256]):raise Rejected('explicit_plan_inputs_required')
        raw=trust.read_bytes()
        after,report=recovery_plan(config,raw,args.key_id,args.public_key.read_text(),args.catalog.read_bytes(),state,
            installation=args.installation,origin=args.origin,expected_trust=args.expected_trust_sha256,
            prior_raw=args.prior_catalog.read_bytes() if args.prior_catalog else None)
        if args.action=='apply':
            args.checkpoint.mkdir(mode=0o700,parents=False,exist_ok=False)
            (args.checkpoint/'trust.before.json').write_bytes(raw)
            (args.checkpoint/'config.before.json').write_bytes(args.config.read_bytes())
            with sqlite3.connect('file:'+str(Path(config['database']).resolve())+'?mode=ro',uri=True) as original,sqlite3.connect(args.checkpoint/'state.before.sqlite') as backup:original.backup(backup)
            report.update(state='prepared',machineId=Path('/etc/machine-id').read_text().strip(),authorizedBy='out-of-band root owner recovery',createdAt=int(time.time()))
            atomic(receipt,json.dumps(report,indent=2).encode())
            if state_inventory(config['database'])!=state or trust.read_bytes()!=raw:raise Rejected('state_changed')
            atomic(trust,after);report['state']='applied';atomic(receipt,json.dumps(report,indent=2).encode())
        print(json.dumps(report))


if __name__=='__main__':
    try:main()
    except Exception as error:
        raise SystemExit(str(error) if isinstance(error,Rejected) else 'Trust recovery failed; inspect private checkpoint')
