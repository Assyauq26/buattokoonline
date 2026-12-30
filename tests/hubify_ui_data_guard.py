"""Explicit read-only before/after data proof. Never logs rows or credentials."""
import argparse,hashlib,json,subprocess
from pathlib import Path
ROOT=Path('/var/backups/btos-legacy-recovery')
TABLES=['Product','ProductImage','ProductVariant','Inventory','User','UserRole','Customer','Order','OrderItem','Payment','Coupon','StoreAppearance','BankAccount','ShippingSettings']
def snapshot():
    result={}
    for name in TABLES:
        sql='SELECT count(*)::text||\':\'||coalesce(string_agg(h,\'\' ORDER BY h),\'\') FROM (SELECT encode(sha256(convert_to(to_jsonb(t)::text,\'UTF8\')),\'hex\') h FROM "'+name+'" t) s;'
        raw=subprocess.check_output(['docker','exec','single-store-db-1','psql','-U','postgres','-d','store','-Atc',sql],text=True).strip()
        result[name]={'count':int(raw.split(':')[0]),'digest':hashlib.sha256(raw.encode()).hexdigest()}
    return result
if __name__=='__main__':
    parser=argparse.ArgumentParser();parser.add_argument('action',choices=['capture','compare']);args=parser.parse_args()
    path=ROOT/'hubify-ui-data-before.private.json'
    if args.action=='capture':
        with path.open('x') as out:json.dump(snapshot(),out)
        path.chmod(0o600);print('Read-only pre-deploy database fingerprint captured privately')
    else:
        after=snapshot();before=json.loads(path.read_text());changed=[name for name in TABLES if before[name]!=after[name]]
        report={'readOnly':True,'tablesChecked':len(TABLES),'unchanged':not changed,'changedTables':changed,'rowsLogged':False}
        (ROOT/'hubify-ui-data-proof.json').write_text(json.dumps(report,indent=2));print(json.dumps(report))
        if changed:raise SystemExit('Data changed during window; investigate without restoring or resetting production')
