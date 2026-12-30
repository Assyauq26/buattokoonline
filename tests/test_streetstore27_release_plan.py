"""No network/production access. Reject misleading or unsafe approval packets."""
import copy
import datetime
import importlib.util
import json
from pathlib import Path
import unittest

ROOT = Path(__file__).resolve().parents[1]


def module(name, filename):
    spec = importlib.util.spec_from_file_location(name, ROOT / "deploy" / filename)
    value = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(value)
    return value


plan = module("release_plan", "streetstore27-release-plan.py")
audit_module = module("release_audit", "streetstore27-release-audit.py")
SHA = "f" * 40


class ReleasePlanTests(unittest.TestCase):
    def setUp(self):
        self.audit = json.loads((ROOT / "docs/evidence/streetstore27-release/runtime-20261230.json").read_text())
        self.inventory = {**self.audit["declared_migrations"], plan.MIGRATION: "a" * 64}
        self.images = [{"kind": kind, "source_sha": SHA, "deployed": False,
                        "image": "ghcr.io/assyauq26/streetstore27-" + kind + "@sha256:" + "b" * 64}
                       for kind in plan.IMAGE_KINDS]
        self.now = datetime.datetime.fromisoformat(self.audit["observed_at_utc"]) + datetime.timedelta(hours=1)
        self.ci = {"head_sha": SHA, "workflow": "management.yml", "status": "completed", "conclusion": "success"}

    def make(self):
        return plan.make_plan(self.audit, SHA, self.inventory, self.images, self.ci, self.now)

    def test_real_observation_requires_exactly_one_additive_migration_and_keeps_disk_guard(self):
        result = self.make()
        self.assertEqual(result["runtime"]["applied_count"], 40)
        self.assertEqual(result["runtime"]["pending"][0]["name"], plan.MIGRATION)
        self.assertIn("DISK_BELOW_6144_MIB", result["blockers"])
        self.assertFalse(result["production_authorized"])
        self.assertFalse(result["deployed"])
        self.assertFalse(result["runtime"]["jnt_production_cod_approved"])

    def test_high_disk_or_green_ci_never_implies_approval_or_backup(self):
        self.audit["filesystem"]["free_mib"] = 8192
        result = self.make()
        self.assertNotIn("DISK_BELOW_6144_MIB", result["blockers"])
        self.assertEqual(result["blockers"], ["PRODUCTION_APPROVAL_REQUIRED", "FRESH_BACKUP_AND_RESTORE_REHEARSAL_REQUIRED"])

    def test_runtime_or_image_revision_drift_is_rejected(self):
        for field in ("source_revision", "image_id", "app_origin"):
            with self.subTest(field=field):
                changed = copy.deepcopy(self.audit)
                app = next(c for c in changed["containers"] if c["service"] == "app")
                app[field] = "changed"
                with self.assertRaises(plan.InvalidPlan):
                    plan.validate_runtime(changed, self.inventory)

    def test_old_checksums_unknown_migrations_and_partial_ledgers_are_rejected(self):
        for mode in ("checksum", "extra", "unfinished", "declared"):
            changed, inventory = copy.deepcopy(self.audit), dict(self.inventory)
            if mode == "checksum": inventory[min(inventory)] = "c" * 64
            if mode == "extra": inventory["20270101000000_unreviewed"] = "c" * 64
            if mode == "unfinished": next(c for c in changed["containers"] if c["service"] == "db")["migration_ledger"][0]["finished"] = "f"
            if mode == "declared": changed["declared_migrations"].pop(min(changed["declared_migrations"]))
            with self.subTest(mode=mode), self.assertRaises(plan.InvalidPlan):
                plan.validate_runtime(changed, inventory)

    def test_mutable_wrong_repository_wrong_sha_or_incomplete_images_are_rejected(self):
        for field, value in (("source_sha", "e" * 40), ("deployed", True), ("image", "ghcr.io/assyauq26/streetstore27-app:latest"),
                             ("image", "ghcr.io/elsewhere/app@sha256:" + "a" * 64)):
            records = copy.deepcopy(self.images); records[0][field] = value
            with self.subTest(field=field), self.assertRaises(plan.InvalidPlan): plan.validate_images(records, SHA)
        with self.assertRaises(plan.InvalidPlan): plan.validate_images(self.images[:2], SHA)

    def test_stale_runtime_or_ci_from_another_sha_remains_blocked(self):
        self.now += datetime.timedelta(days=1)
        self.ci["head_sha"] = "d" * 40
        result = self.make()
        self.assertIn("RUNTIME_AUDIT_STALE", result["blockers"])
        self.assertIn("EXACT_SHA_CI_NOT_RECORDED", result["blockers"])

    def test_docker_projection_excludes_env_credentials_phone_and_unrelated_labels(self):
        container = {"Id": "c" * 64, "Name": "/single-store-app-1", "Image": "sha256:" + "b" * 64,
                     "Config": {"Image": "fixture", "Labels": {"com.docker.compose.service": "app", "secret": "private-label"},
                                "Env": ["JWT_SECRET=private-jwt", "ORDER_DATA_ENCRYPTION_KEY=private-bank-key", "PHONE=private-phone"]},
                     "State": {"Running": True}, "Mounts": []}
        image = {"Config": {"Labels": {"org.opencontainers.image.revision": SHA, "secret": "private-image-label"}}}
        projected = audit_module.project_container(container, image, "single-store")
        text = json.dumps(projected)
        self.assertTrue(projected["refund_key_configured"])
        for value in ("private-jwt", "private-bank-key", "private-phone", "private-label", "private-image-label"):
            self.assertNotIn(value, text)
        self.assertTrue(audit_module.MIGRATION_QUERY.startswith("BEGIN READ ONLY;"))
        self.assertNotIn("logs", audit_module.MIGRATION_QUERY)


if __name__ == "__main__":
    unittest.main()
