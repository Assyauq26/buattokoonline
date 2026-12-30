"""Isolated tests: no connection to production, no Docker required."""
import ast
import copy
import importlib.util
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
from types import SimpleNamespace
import unittest
from unittest.mock import Mock, mock_open, patch

ROOT = Path(__file__).resolve().parents[1]


def load(name, file):
    spec = importlib.util.spec_from_file_location(name, file)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


capacity = load("capacity", ROOT / "deploy/streetstore27-capacity-plan.py")
core = load("legacy_core", ROOT / "installer/core.py")


class LegacyRetirementTests(unittest.TestCase):
    def test_activated_updater_does_not_replay_bootstrap_compose_snapshots(self):
        # Execute the real function body with isolated IO. The installed activate
        # module was byte-identical to this revision during the read-only audit.
        path = ROOT / "installer/update_service/activate.py"
        tree = ast.parse(path.read_text())
        function = next(n for n in tree.body if isinstance(n, ast.FunctionDef) and n.name == "activate")
        with tempfile.TemporaryDirectory() as folder:
            config = Path(folder)
            (config / "updater").mkdir()
            (config / "updater/activated.json").write_text("{}")
            (config / "updater/status-route.caddy").write_text("synthetic route")
            (config / "Caddyfile").write_text("synthetic route")
            operations = SimpleNamespace(CONFIG=config, run=Mock(), read_json=Mock(return_value={"synthetic": True}))
            listener = Mock()
            scope = {"core": operations, "os": SimpleNamespace(geteuid=lambda: 0),
                     "fcntl": SimpleNamespace(flock=Mock(), LOCK_EX=1, LOCK_NB=2),
                     "open": mock_open(), "listener_ready": listener}
            exec(compile(ast.Module(body=[function], type_ignores=[]), str(path), "exec"), scope)
            scope["activate"](Path("unused-service-unit"))
            operations.read_json.assert_called_once_with(config / "updater/config.json")
            operations.run.assert_called_once_with(["systemctl", "is-active", "--quiet", "single-store-updater.service"])
            listener.assert_called_once()

    def test_all_legacy_actions_fail_without_writing_or_executing_tools(self):
        with tempfile.TemporaryDirectory() as folder:
            marker = Path(folder) / "retained-config"
            marker.write_bytes(b"synthetic retained configuration")
            before = {p.name: p.read_bytes() for p in Path(folder).iterdir()}
            for action in ("prepare", "build", "rehearse", "activate", "rollback", "--help", ""):
                result = subprocess.run([sys.executable, str(ROOT / "deploy/streetstore27-retired-client-upgrade.py"), action],
                                        cwd=folder, env={**os.environ, "PATH": folder}, capture_output=True)
                self.assertEqual(result.returncode, 86)
                self.assertIn(b"retired", result.stderr)
            self.assertEqual(before, {p.name: p.read_bytes() for p in Path(folder).iterdir()})

    def test_manager_template_alias_is_overwritten_by_real_compose_for(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            (root / "manager").mkdir()
            template = {"services": {name: {"image": "single-store-" + name + ":installed"}
                                     for name in ("app", "tools")}}
            path = root / "manager/compose-base.json"
            path.write_text(json.dumps(template))
            source = root / "source"
            source.mkdir()
            (source / "VERSION").write_text("1.9.3")
            with patch.object(core, "ROOT", root):
                result = core.compose_for(source, "reviewed-future-build")
            self.assertEqual(result["services"]["app"]["image"], "single-store-app:reviewed-future-build")
            self.assertEqual(result["services"]["tools"]["image"], "single-store-tools:reviewed-future-build")
            self.assertEqual(json.loads(path.read_text()), template)

    def fixture(self):
        images = [{"id": i, "layers": ["shared", i]} for i in capacity.KEEP + capacity.RETIRE]
        accounting = [{"Id": i, "Size": 200, "SharedSize": 50, "Containers": 0} for i in capacity.RETIRE]
        return images, accounting, []

    def test_shared_layers_not_double_counted_and_estimate_is_not_reclaimed(self):
        images, sizes, containers = self.fixture()
        result = capacity.unique_estimate(images, sizes, containers)
        self.assertEqual(result["unique_lower_estimate_bytes"], 300)
        self.assertNotIn("shared", result["exclusive_diffids"])
        self.assertIsNone(result["actual_reclaimed_bytes"])

    def test_stopped_container_or_missing_rollback_blocks_retirement(self):
        for mode in ("stopped", "missing", "accounting"):
            images, sizes, cs = self.fixture()
            if mode == "stopped": cs.append({"image": capacity.RETIRE[0], "running": False})
            if mode == "missing": images.pop(0)
            if mode == "accounting": sizes[0]["Containers"] = 1
            with self.assertRaises(ValueError): capacity.unique_estimate(images, sizes, cs)

    def test_external_backup_never_removes_image_or_reserve_budget(self):
        result = capacity.budget(2833 * capacity.MIB, 3745 * capacity.MIB, 1354.2685, 4330.822265625)
        local = result["local_backup_and_restore"]
        external = result["external_backup_and_restore"]
        self.assertEqual(local["required_free_mib"], 14232)
        self.assertEqual(external["required_free_mib"], 13208)
        self.assertEqual(local["required_free_mib"] - external["required_free_mib"], 1024)
        self.assertFalse(external["sufficient"])
        self.assertGreater(external["required_free_mib"], 6144)

    def test_observed_packet_cannot_authorize_deletion_and_rejects_baseline_drift(self):
        evidence = ROOT / "docs/evidence/streetstore27-release"
        audit = json.loads((evidence / "capacity-dependencies-20261230.json").read_text())
        layers = json.loads((evidence / "capacity-layer-budget-20261230.json").read_text())
        result = capacity.plan(audit, layers)
        self.assertFalse(result["production_authorized"])
        self.assertFalse(result["deletion_authorized"])
        self.assertFalse(result["release_scenarios"]["external_backup_and_restore"]["sufficient"])
        for mode in ("installed", "revision", "health"):
            changed = copy.deepcopy(audit)
            if mode == "installed":
                changed["journals"]["/etc/single-store/version.json"]["metadata"]["source_sha"] = "bad"
            if mode == "revision":
                next(i for i in changed["images"] if i["id"] == capacity.KEEP[1])["revision"] = "bad"
            if mode == "health":
                changed["containers"][0]["health"] = "unhealthy"
            with self.assertRaises(ValueError): capacity.plan(changed, layers)


if __name__ == "__main__":
    unittest.main()
