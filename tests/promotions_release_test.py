"""Release contract checks only; never contacts or changes a store."""
import hashlib
import json
import os
import tempfile
from pathlib import Path
import sys
import unittest

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'installer'))
import core
import updater
import historical_migrations
import promotions_transition as transition

# Historical security contract: check immutable v1.8.0 release bytes.
# Never compare mutable current VERSION/release-policy to an old release.
V180 = Path(os.environ.get('PROMOTION_V180_ARCHIVE', ROOT / 'promotion-evidence/store-v1.8.0.tar.gz'))
V180_SOURCE = '7e81f8e60b27ab5695ac50ac6b653b63095e36d1'


@unittest.skipUnless(V180.is_file(), 'Pinned v1.8.0 archive required; management CI supplies it')
class PromotionReleaseTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.manifest, cls.files = transition.package(
            V180, transition.digest(V180.read_bytes()), V180_SOURCE, '1.8.0'
        )

    def test_version_and_conservative_upgrade_policy(self):
        self.assertEqual(self.files['VERSION'], b'1.8.0\n')
        policy = json.loads(self.files['release-policy.json'])
        self.assertEqual(self.manifest['compatibility'], policy)
        self.assertEqual(policy, {
            'db_contract': 1, 'minimum_installed_contract': 1,
            'maximum_installed_contract': 1, 'postgres_major': 16,
            'rollback_compatible': False,
            'minimum_installed_version': '1.7.4',
            'maximum_installed_version': '1.7.4',
        })
        # package.json is a private dependency/workspace version, not VERSION.
        self.assertEqual(json.loads(self.files['app/package.json'])['version'], '1.0.0')

    def test_migration_is_atomic_bounded_and_does_not_rewrite_existing_rows(self):
        sql = self.files['app/prisma/migrations/20261112050000_promotion_sku_offers/migration.sql'].decode()
        self.assertIn("BEGIN;\nSET LOCAL lock_timeout = '3s';", sql)
        self.assertIn("SET LOCAL statement_timeout = '30s';", sql)
        self.assertTrue(sql.rstrip().endswith('COMMIT;'))
        for keyword in ['UPDATE ', 'DELETE ', 'INSERT ', 'TRUNCATE ', 'DROP ']:
            self.assertNotIn(keyword, sql.replace('ON DELETE CASCADE', '').replace('ON DELETE RESTRICT', ''))
        self.assertIn('ADD COLUMN "draft" JSONB;', sql)
        self.assertIn('ADD COLUMN "flashOfferId" UUID', sql)

    def test_automatic_updater_rejects_historical_operator_only_release(self):
        sql = self.files['app/prisma/migrations/20261112050000_promotion_sku_offers/migration.sql'].decode()
        # Additive SQL is safe in isolation; its policy (rollback=false) is
        # what requires explicit operator review, not a fabricated SQL failure.
        self.assertTrue(updater.validate_additive(sql))
        with self.assertRaises(core.StoreError):
            updater.validate_additive('DROP TABLE "Payment";')
        self.assertFalse(self.manifest['compatibility']['rollback_compatible'])
        with tempfile.TemporaryDirectory() as folder:
            with self.assertRaisesRegex(core.StoreError, 'Kontrak database/rollback'):
                updater.extract_package(
                    V180,
                    Path(folder),
                    {'version': '1.8.0', 'sha': V180_SOURCE},
                    {'db_contract': 1, 'migrations': {}},
                )

    def test_existing_historical_exceptions_do_not_authorize_v180(self):
        name = '20261109120000_order_resolution_workflow'
        old = (ROOT / 'tests/fixtures/historical-eol' / (name + '.bin')).read_bytes()
        fresh = (ROOT / 'app/prisma/migrations' / name / 'migration.sql').read_bytes()
        self.assertEqual(hashlib.sha256(old).hexdigest(), historical_migrations.PAIRS[name][0])
        with self.assertRaises(core.StoreError):
            historical_migrations.authorize(
                name, old, fresh,
                {'version': '1.7.3', 'source_sha': 'c67fb49da284d51618524812d83974de70526657',
                 'db_contract': 1, 'migrations': {name: historical_migrations.PAIRS[name][0]}},
                {'installation': historical_migrations.INSTALLATION, 'origin': 'https://hubify.web.id'},
                ROOT / 'tests/fixtures/historical-eol/store-v1.7.2.tar.gz',
                target_version='1.8.0',
            )

    def test_historical_migrations_match_authenticated_v174_inventory(self):
        # A pinned public manifest permits the same check in shallow CI clones.
        baseline = json.loads((ROOT / 'tests/fixtures/promotions-v174-inventory.json').read_text())
        self.assertEqual(baseline['artifact_sha256'], '0a286296c0c85e5e320f85043e85dede0213e013dae129351a374df35f586b4e')
        self.assertEqual(len(baseline['migrations']), 29)
        for name, expected in baseline['migrations'].items():
            data = (ROOT / 'app/prisma/migrations' / name / 'migration.sql').read_bytes()
            self.assertEqual(hashlib.sha256(data.replace(b'\r\n', b'\n')).hexdigest(), expected, name)


if __name__ == '__main__':
    unittest.main()
