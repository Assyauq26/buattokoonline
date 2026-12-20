import importlib.util
import json
import os
from pathlib import Path
import stat
import tempfile
import unittest
from unittest.mock import patch

spec = importlib.util.spec_from_file_location('prepare_openwa', Path(__file__).with_name('prepare.py'))
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)


class PreparationTest(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.root = Path(self.temp.name)
        self.runtime = 'APP_ORIGIN=https://store.example.test\nCRON_SECRET=' + 'c' * 64 + '\n'
        (self.root / 'runtime.env').write_text(self.runtime)
        self.chown = patch.object(module.os, 'chown')
        self.chown.start()

    def tearDown(self):
        self.chown.stop()
        self.temp.cleanup()

    def prepare(self):
        module.prepare(self.root, '+6281111111111')

    def test_idempotent_preparation_preserves_runtime_token_and_tenant(self):
        self.prepare()
        first = {p.name: p.read_text() for p in (self.root / 'openwa').iterdir()}
        self.prepare()
        second = {p.name: p.read_text() for p in (self.root / 'openwa').iterdir()}
        self.assertEqual(first, second)
        self.assertEqual((self.root / 'runtime.env').read_text(), self.runtime)
        self.assertEqual(len(first['token'].strip()), 64)
        self.assertIn('STORE_WHATSAPP_URL=http://streetstore-openwa:8091/', first['app.env'])
        override = json.loads(first['app.override.json'])
        self.assertEqual(set(override['services']), {'app'})
        for p in (self.root / 'openwa').iterdir():
            self.assertEqual(stat.S_IMODE(p.stat().st_mode), 0o400)

    def test_refuses_missing_cron_and_invalid_phone_without_writing(self):
        with self.assertRaises(ValueError):
            module.prepare(self.root, '081111111111')
        (self.root / 'runtime.env').write_text('APP_ORIGIN=https://store.example.test\n')
        with self.assertRaises(ValueError):
            self.prepare()
        self.assertFalse((self.root / 'openwa').exists())

    def test_cannot_silently_switch_paired_identity(self):
        self.prepare()
        original = (self.root / 'openwa/service.env').read_text()
        with self.assertRaises(ValueError):
            module.prepare(self.root, '+6282222222222')
        self.assertEqual((self.root / 'openwa/service.env').read_text(), original)

    def test_refuses_symlink_token(self):
        (self.root / 'openwa').mkdir()
        (self.root / 'openwa/token').symlink_to(self.root / 'runtime.env')
        with self.assertRaises(ValueError):
            self.prepare()
        self.assertEqual((self.root / 'runtime.env').read_text(), self.runtime)

    def test_duplicate_env_and_untrusted_origin_are_rejected(self):
        (self.root / 'runtime.env').write_text(self.runtime + 'APP_ORIGIN=https://other.example.test\n')
        with self.assertRaises(ValueError):
            self.prepare()
        (self.root / 'runtime.env').write_text(self.runtime.replace('https://store.example.test', 'https://store.example.test/path'))
        with self.assertRaises(ValueError):
            self.prepare()

    def test_new_installation_does_not_require_a_fixed_sender_phone(self):
        module.prepare(self.root)
        self.assertIn('OPENWA_PHONE=\n', (self.root / 'openwa/service.env').read_text())
        module.prepare(self.root)


if __name__ == '__main__':
    unittest.main()
