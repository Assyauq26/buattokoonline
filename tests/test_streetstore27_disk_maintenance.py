import importlib.util
import datetime
import json
import os
from pathlib import Path
import stat
import sys
import tempfile
from types import SimpleNamespace
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location('disk_maintenance', ROOT / 'deploy/streetstore27-disk-maintenance.py')
monitor = importlib.util.module_from_spec(spec)
if os.name == 'nt':
    with patch.dict(sys.modules, {'fcntl': SimpleNamespace()}):
        spec.loader.exec_module(monitor)
else:
    spec.loader.exec_module(monitor)


class DiskMaintenanceTests(unittest.TestCase):
    def test_stopped_containers_pins_and_gopay_are_protected_unknown_is_report_only(self):
        pin = next(iter(monitor.PINNED))
        images = [{'Id': pin}, {'Id': 'stopped'}, {'Id': 'gateway', 'RepoTags': ['streetstore27-gopay:old']},
                  {'Id': 'journal'}, {'Id': 'unknown'}]
        report = monitor.image_report(images, [{'Image': 'stopped'}], {'journal'})
        self.assertTrue(all(x['protected'] for x in report[:4]))
        self.assertEqual(report[-1]['action'], 'review_only_no_automatic_delete')

    def test_cache_must_be_allowlisted_old_regular_root_owned_single_link_and_closed(self):
        with tempfile.TemporaryDirectory() as folder:
            path = (Path(folder) / 'pkgcache.bin').resolve()
            path.write_bytes(b'synthetic cache')
            now = 1000000
            good = {'st_mode': stat.S_IFREG | 0o644, 'st_uid': 0, 'st_nlink': 1,
                    'st_mtime': now - monitor.AGE_SECONDS - 1, 'st_ctime': now - monitor.AGE_SECONDS - 1}
            with patch.object(monitor, 'CACHES', (path,)):
                self.assertTrue(monitor.cache_eligible(path, SimpleNamespace(**good), now, set()))
                self.assertFalse(monitor.cache_eligible(path, SimpleNamespace(**good), now, {str(path)}))
                self.assertFalse(monitor.cache_eligible(path.with_name('other'), SimpleNamespace(**good), now, set()))
                for field, value in [('st_mode', stat.S_IFLNK | 0o777), ('st_uid', 1000), ('st_nlink', 2), ('st_mtime', now), ('st_ctime', now)]:
                    changed = {**good, field: value}
                    self.assertFalse(monitor.cache_eligible(path, SimpleNamespace(**changed), now, set()))

    def test_thresholds_match_df_denominator(self):
        with patch.object(monitor.shutil, 'disk_usage', return_value=(1000, 850, 150)):
            self.assertEqual(monitor.disk()['severity'], 'critical')
        with patch.object(monitor.shutil, 'disk_usage', return_value=(1000, 750, 250)):
            self.assertEqual(monitor.disk()['severity'], 'warning')
        with patch.object(monitor.shutil, 'disk_usage', return_value=(1000, 740, 260)):
            self.assertEqual(monitor.disk()['severity'], 'ok')

    def test_offhost_missing_or_stale_is_reported_without_running_backups(self):
        with tempfile.TemporaryDirectory() as folder:
            receipt = Path(folder)/'receipt.json'
            now = datetime.datetime(2026,12,30,tzinfo=datetime.timezone.utc)
            with patch.object(monitor,'OFFHOST_RECEIPT',receipt):
                self.assertEqual(monitor.offhost_state(now)['state'],'no_fresh_offhost_backup_receipt')
                receipt.write_text(json.dumps({'time_utc':now.isoformat(),'postgres16_restore_verified':True}))
                self.assertEqual(monitor.offhost_state(now)['state'],'current')
                self.assertIn('stale',monitor.offhost_state(now+datetime.timedelta(days=4))['state'])


if __name__ == '__main__':
    unittest.main()
