"""App-only deployment contract; no Docker, DB, network or root operations."""
import copy,importlib.util,json,sys,types,unittest
from pathlib import Path
if sys.platform=='win32':sys.modules['fcntl']=types.SimpleNamespace()
spec=importlib.util.spec_from_file_location('pilot',Path(__file__).resolve().parents[1]/'installer/hubify_ui_pilot.py')
pilot=importlib.util.module_from_spec(spec);spec.loader.exec_module(pilot)

class AppOnlyTests(unittest.TestCase):
    def test_candidate_preserves_all_database_proxy_network_mount_and_secret_paths(self):
        original=json.loads((Path(__file__).resolve().parents[1]/'deploy/compose.yaml').read_text())
        original['services']['app']['environment']={'STORE_INSTALLATION_ID':'existing','STORE_UPDATER_ENABLED':'1'}
        before=copy.deepcopy(original)
        candidate=pilot.candidate_compose(original,Path('/isolated/source'),'sha256:'+'1'*64,'a'*40)
        self.assertEqual(original,before)
        for field in ['name','volumes','networks']:self.assertEqual(candidate[field],before[field])
        for service in ['db','proxy','tools']:self.assertEqual(candidate['services'][service],before['services'][service])
        app=candidate['services']['app'];old=before['services']['app']
        for field in old:
            if field not in ['image','build','environment']:self.assertEqual(app[field],old[field])
        self.assertEqual(app['environment']['STORE_INSTALLATION_ID'],'existing')
        self.assertEqual(app['environment']['STORE_UPDATER_ENABLED'],'1')
        self.assertEqual(app['environment']['STORE_BUILD_SHA'],'a'*40)

if __name__=='__main__':unittest.main()
