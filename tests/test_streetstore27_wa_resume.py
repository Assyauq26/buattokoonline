import copy
import importlib.util
from pathlib import Path
import unittest
from unittest.mock import Mock

path=Path(__file__).resolve().parents[1]/'deploy/streetstore27-wa-resume.py'
spec=importlib.util.spec_from_file_location('wa_resume',path)
m=importlib.util.module_from_spec(spec);spec.loader.exec_module(m)

class ResumeSafety(unittest.TestCase):
    def state(self):
        inventory={'old':'a','20261222040000_wa_recovery_guest_checkout':'b'}
        return {'source_sha':m.CURRENT,'migrations':inventory},{'target':m.TARGET,'status':'rolled_back_schema_review','schema_retained':True,'candidate_migrations':inventory},inventory
    def test_requires_completed_matching_schema(self):
        installed,journal,applied=self.state();m.validate_resume(installed,journal,applied)
        for key,value in [('target','other'),('status','migrating'),('schema_retained',False),('schema_review_required',True)]:
            altered=copy.deepcopy(journal);altered[key]=value
            with self.assertRaises(m.Blocked):m.validate_resume(installed,altered,applied)
        with self.assertRaises(m.Blocked):m.validate_resume(installed,journal,{'old':'a'})
        with self.assertRaises(m.Blocked):m.validate_resume({**installed,'source_sha':m.TARGET},journal,applied)
    def test_missing_migration_is_never_accepted(self):
        installed,journal,applied=self.state();installed['migrations']=journal['candidate_migrations']={'old':'a'}
        with self.assertRaises(m.Blocked):m.validate_resume(installed,journal,{'old':'a'})
    def test_mount_comparison_preserves_source_identity_and_read_only(self):
        before=[('volume','session','/private/session','/data',True),('bind','','/private/token','/run/store-whatsapp-token',False)]
        self.assertEqual(m.mount_changes(before,list(reversed(before))),[])
        after=copy.deepcopy(before);after[0]=('volume','other','/private/other','/data',True)
        self.assertEqual(m.mount_changes(before,after),['/data'])
        after=copy.deepcopy(before);after[1]=(*after[1][:-1],True)
        self.assertEqual(m.mount_changes(before,after),['/run/store-whatsapp-token'])
    def test_pairing_requires_ready_same_identity_and_new_protocol(self):
        samples=iter([{'status':'initializing','samePair':False,'protocol':True},{'status':'ready','samePair':True,'protocol':True}]);pause=Mock()
        m.wait_paired(lambda:next(samples),pause,attempts=2);pause.assert_called_once_with(5)
        for bad in ({'status':'ready','samePair':False,'protocol':True},{'status':'ready','samePair':True,'protocol':False},{'status':'disconnected','samePair':True,'protocol':True}):
            with self.assertRaises(m.Blocked):m.wait_paired(lambda:bad,lambda _:None,attempts=2)
    def test_activation_order(self):
        trace=[]
        m.activation_sequence(*[lambda name=name:trace.append(name) for name in ('wa','mounts','pairing','app','public_payment','metadata')])
        self.assertEqual(trace,['wa','mounts','pairing','app','public_payment','metadata'])
    def test_wa_failure_never_switches_app_or_metadata(self):
        for failed in range(3):
            trace=[]
            def step(index):
                trace.append(index)
                if index==failed:raise m.Blocked('synthetic')
            with self.assertRaises(m.Blocked):m.activation_sequence(*[lambda index=index:step(index) for index in range(6)])
            self.assertNotIn(3,trace);self.assertNotIn(5,trace)
    def test_post_app_failure_does_not_record_success(self):
        trace=[]
        def verify():trace.append('verify');raise m.Blocked('synthetic')
        with self.assertRaises(m.Blocked):m.activation_sequence(lambda:None,lambda:None,lambda:None,lambda:trace.append('app'),verify,lambda:trace.append('commit'))
        self.assertEqual(trace,['app','verify'])
    def test_resume_has_no_migration_or_database_restore_command(self):
        source=path.read_text()
        for forbidden in ('db:migrate','pg_restore','grant_runtime','migrate resolve','DROP TABLE'):
            self.assertNotIn(forbidden,source)

if __name__=='__main__':unittest.main()
