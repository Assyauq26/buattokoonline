import importlib.util
import json
from pathlib import Path
from types import SimpleNamespace
import tempfile
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location('offhost', ROOT/'deploy/streetstore27-retention/offhost-backup-client.py')
client = importlib.util.module_from_spec(spec); spec.loader.exec_module(client)


class OffhostBackupTests(unittest.TestCase):
    def test_retention_ignores_failed_unverified_and_preserves_latest_two(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            for name, passed in [('backup-1', True), ('backup-2', True), ('backup-3', True), ('backup-4', False)]:
                folder = root/name; folder.mkdir()
                (folder/'verified.json').write_text(json.dumps({'postgres16_restore_verified': passed}))
            (root/'backup-5-partial').mkdir()
            result = client.retention_candidates(root, 2)
            self.assertEqual([p.name for p in result], ['backup-1'])
            self.assertTrue(all((root/name).exists() for name in ['backup-1','backup-2','backup-3','backup-4','backup-5-partial']))
            with self.assertRaises(ValueError): client.retention_candidates(root, 1)

    def test_ssh_failure_never_runs_retention_or_hides_windows_destination_in_remote_path(self):
        with patch.object(client.subprocess, 'run', return_value=SimpleNamespace(returncode=255)):
            with self.assertRaisesRegex(ConnectionError, 'KEEP_PREVIOUS'):
                client.remote('print("synthetic probe")')
        for component in client.COMPONENTS:
            command = client.component_command(component)
            self.assertIn('all_writers_fenced', command)
            self.assertIn('single-store-operation.lock', command)
            self.assertNotIn('C:\\', command)
            self.assertNotIn('restart', command)
            self.assertNotIn('docker rm', command)
            compile(command, '<prepared_remote_component>', 'exec')
        with self.assertRaises(ValueError): client.component_command('../../arbitrary')


if __name__ == '__main__':
    unittest.main()
