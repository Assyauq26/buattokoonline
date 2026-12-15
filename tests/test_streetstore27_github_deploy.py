"""Pure, no-network regression tests for GitHub Actions deployment guards."""
import importlib.util
from pathlib import Path
import sys
import tempfile
import unittest
from unittest import mock

SOURCE = Path(__file__).resolve().parents[1] / "deploy/streetstore27-gh-deploy.py"
spec = importlib.util.spec_from_file_location("streetstore_deploy", SOURCE)
assert spec and spec.loader
deploy = importlib.util.module_from_spec(spec)
sys.modules[spec.name] = deploy
spec.loader.exec_module(deploy)

OLD = "38ddcc6ed86e0414a2d22c3f43343a2ba951be8a"
NEW = "f2765281d78a9fbf82f34ffab34c48f20949d0c8"


class DeployGuardTests(unittest.TestCase):
    def test_only_exact_single_line_command_is_accepted(self):
        self.assertEqual(deploy.parse_command(f"deploy {NEW} {OLD}"), (NEW, OLD))
        for line in [
            "", "status", f"deploy {NEW}", f"deploy {NEW} {OLD};id",
            f"deploy {NEW} {OLD}\nstatus", f"deploy {NEW.upper()} {OLD}",
            f"deploy {NEW} {NEW}", f"deploy {NEW} {OLD} ",
            "deploy " + "a" * 300, "deploy " + "a" * 40 + " " + "b" * 39,
        ]:
            with self.subTest(line=line[:30]), self.assertRaises(RuntimeError):
                deploy.parse_command(line)

    def test_gateway_rebuild_is_only_for_gateway_backend(self):
        self.assertFalse(deploy.gateway_changed({"app/src/app/page.tsx"}))
        self.assertFalse(deploy.gateway_changed({"deploy/streetstore27-gopay/README.md"}))
        self.assertTrue(deploy.gateway_changed({"deploy/streetstore27-gopay/backend/otp_flow.py"}))

    def test_wrong_tenant_or_sha_fails_before_any_docker_or_git(self):
        class Core:
            STATE = "state"
            @staticmethod
            def read_json(p):
                if p == "state":
                    return {"domain": "hubify.web.id", "local_test": False}
                return {"source_sha": OLD, "migrations": {}}
        with tempfile.TemporaryDirectory() as root:
            base = Path(root)
            (base / "installed").touch()
            (base / "runtime.env").write_text("APP_ORIGIN=https://streetstore27.id\n")
            with (mock.patch.object(deploy, "CONFIG", base),
                  mock.patch("os.geteuid", return_value=0),
                  mock.patch("socket.gethostname", return_value=deploy.HOSTNAME)):
                with self.assertRaisesRegex(RuntimeError, "Tenant identity mismatch"):
                    deploy.required_target(Core, OLD)
        self.assertNotIn("docker", SOURCE.read_text().split("def source_for(")[0])

    def test_different_production_sha_refuses_cutover(self):
        class Core:
            STATE = "state"
            @staticmethod
            def read_json(path):
                if path == "state":
                    return {"domain": "streetstore27.id", "local_test": False}
                return {"source_sha": OLD, "migrations": {}}
        with tempfile.TemporaryDirectory() as root:
            base = Path(root)
            (base / "installed").touch()
            (base / "runtime.env").write_text("APP_ORIGIN=https://streetstore27.id\n")
            with (mock.patch.object(deploy, "CONFIG", base),
                  mock.patch("os.geteuid", return_value=0),
                  mock.patch("socket.gethostname", return_value=deploy.HOSTNAME)):
                with self.assertRaisesRegex(RuntimeError, "Production SHA changed"):
                    deploy.required_target(Core, NEW)


if __name__ == "__main__":
    unittest.main()
