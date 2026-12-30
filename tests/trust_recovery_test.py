"""Real Ed25519 recovery proofs; no network, production state or Docker."""
import base64, copy, json, subprocess, sys, tempfile, time, unittest
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'installer'))
from update_service.trust import Rejected, verify
from update_service.trust_recovery import digest, recovery_plan, state_inventory
from update_service.state import State

class RecoveryTests(unittest.TestCase):
    def setUp(self):
        self.tmp=tempfile.TemporaryDirectory();self.addCleanup(self.tmp.cleanup)
        self.p=Path(self.tmp.name)
        self.keys={}
        for key in ['old','new']:
            subprocess.run(['openssl','genpkey','-algorithm','ED25519','-out',str(self.p/key)],check=True,capture_output=True)
            self.keys[key]=subprocess.check_output(['openssl','pkey','-in',str(self.p/key),'-pubout'],text=True)
        self.raw=json.dumps({'old':self.keys['old']}).encode()
        self.config={'installation':'lab','origin':'https://lab.example'}
        self.state=State(self.p/'state.sqlite','lab')
        now=int(time.time())
        self.catalog=dict(format=2,repository='Assyauq26/buattokoonline',sequence=1,issuedAt=now,expiresAt=now+3600,releases=[],revoked=[])
    def sign(self,c,key='new'):
        raw=json.dumps(c).encode();(self.p/'payload').write_bytes(raw)
        sig=subprocess.check_output(['openssl','pkeyutl','-sign','-inkey',str(self.p/key),'-rawin','-in',str(self.p/'payload')])
        return json.dumps(dict(keyId=key,payload=base64.b64encode(raw).decode(),signature=base64.b64encode(sig).decode())).encode()
    def plan(self,c=None,**changes):
        args=dict(installation='lab',origin='https://lab.example',expected_trust=digest(self.raw));args.update(changes)
        return recovery_plan(self.config,self.raw,'new',self.keys['new'],self.sign(c or self.catalog),state_inventory(self.state.path),**args)
    def test_fresh_recovery_retains_old_key_and_state(self):
        before=state_inventory(self.state.path)
        after,receipt=self.plan()
        self.assertEqual(json.loads(after),self.keys)
        self.assertEqual(state_inventory(self.state.path),before)
        self.assertTrue(receipt['statePreserved'])
        with self.assertRaises(Rejected):verify(self.sign(self.catalog),{'old':self.keys['old']})
        self.assertEqual(verify(self.sign(self.catalog),json.loads(after)),self.catalog)
    def test_scope_hash_and_expired_catalog_rejected(self):
        for args in [dict(installation='other'),dict(origin='https://other.example'),dict(expected_trust='0'*64)]:
            with self.subTest(args=args),self.assertRaises(Rejected):self.plan(**args)
        with self.assertRaises(Rejected):self.plan(self.catalog|{'expiresAt':0})
    def test_historical_floor_requires_exact_authenticated_prior(self):
        self.state.catalog(self.catalog)
        with self.assertRaises(Rejected):self.plan(self.catalog|{'sequence':2})
        self.plan(self.catalog|{'sequence':2},prior_raw=self.sign(self.catalog,'old'))
        with self.assertRaises(Rejected):self.plan(self.catalog|{'sequence':2},prior_raw=self.sign(self.catalog|{'expiresAt':self.catalog['expiresAt']+1},'old'))
        with self.assertRaises(Rejected):self.plan(prior_raw=self.sign(self.catalog,'old'))
    def test_history_revocations_and_policy_fail_closed(self):
        prior=self.catalog|{'revoked':['a'*40]};self.state.catalog(prior)
        with self.assertRaises(Rejected):self.plan(self.catalog|{'sequence':2},prior_raw=self.sign(prior,'old'))
        self.plan(prior|{'sequence':2},prior_raw=self.sign(prior,'old'))
        with self.state.db() as db:db.execute("INSERT INTO meta VALUES('policy_sequence','1')")
        with self.assertRaises(Rejected):self.plan(prior|{'sequence':2},prior_raw=self.sign(prior,'old'))
    def test_active_job_and_forged_prior_rejected(self):
        self.state.catalog(self.catalog)
        with self.assertRaises(Rejected):self.plan(self.catalog|{'sequence':2},prior_raw=self.sign(self.catalog))
        with self.state.db() as db:
            db.execute("INSERT INTO jobs VALUES('job','lab','actor','request','queued','{}','{}',1,1)")
        with self.assertRaises(Rejected):self.plan()

if __name__=='__main__':unittest.main()
