import copy
import importlib.util
import json
from pathlib import Path
import tempfile
from types import SimpleNamespace
import unittest
from unittest.mock import patch

spec = importlib.util.spec_from_file_location('wa_cutover', Path(__file__).resolve().parents[1] / 'deploy/streetstore27-wa-cutover.py')
m = importlib.util.module_from_spec(spec)
spec.loader.exec_module(m)

class CutoverGuards(unittest.TestCase):
    def app(self):
        return {'name': 'single-store', 'services': {'app': {'image': 'previous', 'build': {'context':'old'}, 'environment': {'STREETSTORE_GOPAY_CHECKOUT':'live','JWT_SECRET':'synthetic-only','STORE_WHATSAPP_URL':'http://streetstore-openwa:8091'}, 'env_file':['private.env'], 'volumes':['media:/media','token:/run/store-whatsapp-token:ro'], 'networks':['web','database']}, 'db': {'image':'postgres:16'}, 'proxy': {'image':'caddy:2'}}, 'volumes':{'media':{}}, 'networks':{'web':{},'database':{}}}
    def wa(self):
        return {'name':'streetstore27-openwa','services':{'streetstore-openwa':{'image':'old','build':'.','environment':{'OPENWA_PHONE':'synthetic'},'volumes':['session:/data'], 'mem_limit':'1g'}, 'whatsapp-worker':{'image':'old','volumes':['cron:/run/cron-secret:ro'],'command':['node','/service/worker.mjs'],'mem_limit':'128m'}},'volumes':{'session':{'name':'existing_session'}},'networks':{'store':{'external':True,'name':'single-store_web'}}}
    def test_app_plan_preserves_database_payments_mounts_and_existing_environment(self):
        before=self.app(); original=copy.deepcopy(before)
        result=m.app_plan(before,'pinned','1.9.3',True)
        self.assertEqual(before,original)
        for key in ('db','proxy'): self.assertEqual(result['services'][key],before['services'][key])
        app=result['services']['app']; self.assertEqual(app['environment']['STREETSTORE_GOPAY_CHECKOUT'],'live')
        self.assertEqual(app['environment']['JWT_SECRET'],'synthetic-only')
        self.assertEqual(app['volumes'],before['services']['app']['volumes']);self.assertEqual(app['env_file'],['private.env'])
        self.assertNotIn('build',app);self.assertEqual(app['image'],'pinned')
        self.assertEqual(app['environment']['STORE_WHATSAPP_RECOVERY_CHECKOUT_ENABLED'],'1')
        self.assertEqual(m.app_plan(before,'pinned','1.9.3',False)['services']['app']['environment']['STORE_WHATSAPP_RECOVERY_CHECKOUT_ENABLED'],'0')
    def test_list_environment_is_rejected(self):
        before=self.app();before['services']['app']['environment']=['A=B']
        with self.assertRaises(m.Blocked):m.app_plan(before,'pinned','1',True)
    def test_openwa_plan_keeps_sessions_resources_and_worker_command(self):
        before=self.wa();result=m.wa_plan(before,'pinned')
        self.assertEqual(result['volumes'],before['volumes']);self.assertEqual(result['networks'],before['networks'])
        for name,service in result['services'].items():
            self.assertEqual(service['image'],'pinned');self.assertNotIn('build',service)
            for key,value in before['services'][name].items():
                if key not in ('image','build'): self.assertEqual(service[key],value)
        for bad in ({**before,'name':'other-store'}, {**before,'services':{}}):
            with self.assertRaises(m.Blocked):m.wa_plan(bad,'pinned')
    def test_migration_container_has_no_build_no_host_network_and_bounded_memory(self):
        plan=m.migration_plan('pinned');service=plan['services']['migration']
        self.assertEqual(service['image'],'pinned');self.assertNotIn('build',service)
        self.assertEqual(service['mem_limit'],'256m');self.assertEqual(service['pids_limit'],64)
        self.assertEqual(service['networks'],['database']);self.assertTrue(service['read_only'])
        self.assertEqual(service['cap_drop'],['ALL']);self.assertNotIn('volumes',service)
        self.assertEqual(plan['networks']['database']['name'],'single-store_database')
    def test_rollback_restores_code_but_keeps_applied_schema_inventory(self):
        writes={};calls=[];candidate={'old':'a','new':'b'}
        journal={'old_compose':self.app(),'wa_rollback':'private-rollback.json','installed':{'source_sha':m.CURRENT,'migrations':{'old':'a'}},'candidate_migrations':candidate,'baseline_path':'baseline.json','old_baseline':{'root':'old'},'timer_active':True}
        core=SimpleNamespace(COMPOSE='compose.json',STATE='setup.json',atomic_json=lambda p,v:writes.update({str(p):copy.deepcopy(v)}),
            dc=lambda *a,**k:calls.append(('dc',a,k)),healthy=lambda:None,public_health=lambda s:None,read_json=lambda p:{'domain':'streetstore27.id'},run=lambda a:calls.append(('run',a)))
        with patch.object(m,'ledger',return_value=candidate): m.restore(core,journal)
        self.assertEqual(writes[str(m.CONFIG/'version.json')]['source_sha'],m.CURRENT)
        self.assertEqual(writes[str(m.CONFIG/'version.json')]['migrations'],candidate)
        self.assertEqual(writes['compose.json'],self.app());self.assertEqual(writes['baseline.json'],{'root':'old'})
        self.assertEqual(journal['status'],'rolled_back_schema_review')
        self.assertTrue(all('pg_restore' not in str(call) and 'db:migrate' not in str(call) for call in calls))
    def test_unfinished_schema_cannot_be_claimed_rolled_back(self):
        journal={'old_compose':{},'wa_rollback':'old.json','installed':{'migrations':{'old':'a'}},'candidate_migrations':{'old':'a','new':'b'},'baseline_path':'base.json','old_baseline':{},'timer_active':False}
        core=SimpleNamespace(COMPOSE='compose.json',STATE='setup.json',atomic_json=lambda *a:None,dc=lambda *a,**k:None,healthy=lambda:None,public_health=lambda s:None,read_json=lambda p:{})
        with patch.object(m,'ledger',side_effect=m.Blocked('UNFINISHED_MIGRATION')):m.restore(core,journal)
        self.assertTrue(journal['schema_review_required']);self.assertEqual(journal['status'],'rolled_back_schema_review')

if __name__ == '__main__':unittest.main()
