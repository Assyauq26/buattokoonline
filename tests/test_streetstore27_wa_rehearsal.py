import importlib.util
from pathlib import Path
import unittest

spec = importlib.util.spec_from_file_location('wa_rehearsal', Path(__file__).resolve().parents[1] / 'deploy/streetstore27-wa-rehearsal.py')
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)

class RehearsalGuards(unittest.TestCase):
    def manifest(self):
        return {'source_sha': module.TARGET, 'deployed': False, 'images': {kind: 'ghcr.io/assyauq26/streetstore27-' + kind + '@sha256:' + 'a' * 64 for kind in ('app', 'tools', 'openwa')}}
    def test_exact_digest_registry_and_source(self):
        value = self.manifest()
        self.assertEqual(set(module.image_references(value)), {'app', 'tools', 'openwa'})
        for replacement in ('ghcr.io/assyauq26/streetstore27-tools:latest', 'other.example/tools@sha256:' + 'a' * 64):
            value = self.manifest(); value['images']['tools'] = replacement
            with self.assertRaises(module.Blocked): module.image_references(value)
        for key, replacement in (('source_sha', module.CURRENT), ('deployed', True)):
            value = self.manifest(); value[key] = replacement
            with self.assertRaises(module.Blocked): module.image_references(value)
    def test_only_exact_additive_migration(self):
        installed = {'20260101000000_initial': 'a' * 64}
        candidate = {**installed, module.MIGRATION: module.MIGRATION_SHA256}
        module.validate_inventory(installed, candidate)
        for altered in ({module.MIGRATION: module.MIGRATION_SHA256},
                        {**candidate, '20260101000000_initial': 'b' * 64},
                        {**candidate, module.MIGRATION: 'b' * 64},
                        {**candidate, '20261223000000_extra': 'b' * 64}):
            with self.assertRaises(module.Blocked): module.validate_inventory(installed, altered)
    def test_dsn_can_only_target_generated_scratch_database(self):
        original = 'postgresql://store_owner:synthetic-only@db:5432/store?schema=public'
        name = 'wa_rehearsal_' + 'a' * 16
        self.assertEqual(module.scratch_url(original, name), original.replace('/store?', '/' + name + '?'))
        for target in ('store', 'postgres', 'wa_rehearsal_a;DROP DATABASE store', '../store'):
            with self.assertRaises(module.Blocked): module.scratch_url(original, target)
        for dsn in (original.replace('@db:', '@external.example:'), original.replace('store_owner:', 'store_app:'), original.replace('/store?', '/other?')):
            with self.assertRaises(module.Blocked): module.scratch_url(dsn, name)

if __name__ == '__main__': unittest.main()
