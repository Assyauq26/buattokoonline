"""Pure, no-network regression tests for GitHub Actions deployment guards."""
import base64
import contextlib
import io
import importlib.util
import hashlib
import json
from pathlib import Path
import sys
import sqlite3
import tempfile
import subprocess
import shutil
import time
from types import SimpleNamespace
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

    def test_approved_identity_binds_exact_command(self):
        from cryptography.hazmat.primitives import hashes
        from cryptography.hazmat.primitives.asymmetric import padding, rsa

        def encode(value):
            return base64.urlsafe_b64encode(value).rstrip(b"=").decode()

        def number(value):
            return encode(value.to_bytes((value.bit_length() + 7) // 8, "big"))

        key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
        public = key.public_key().public_numbers()
        jwk = {"kid": "synthetic", "kty": "RSA", "n": number(public.n), "e": number(public.e)}
        command = f"deploy:{NEW}:{OLD}"
        now = 1800000000
        claims = {
            "iss": deploy.ISSUER, "aud": f"{deploy.ENVIRONMENT}:{command}",
            "repository": "Assyauq26/buattokoonline", "repository_id": "1446326256",
            "ref": "refs/heads/main", "workflow_ref": deploy.WORKFLOW,
            "environment": deploy.ENVIRONMENT, "event_name": "workflow_dispatch",
            "runner_environment": "github-hosted", "iat": now, "nbf": now, "exp": now + 300,
        }

        def token(data, signing_key=key):
            header = encode(b'{"alg":"RS256","kid":"synthetic"}')
            content = f"{header}.{encode(json.dumps(data).encode())}"
            signature = signing_key.sign(content.encode(), padding.PKCS1v15(), hashes.SHA256())
            return f"{content}.{encode(signature)}"

        from cryptography.exceptions import InvalidSignature
        with mock.patch.object(deploy, "github_keys", return_value=[jwk]):
            deploy.verify_workflow_token(token(claims), command, now)
            for field, value in [
                ("repository_id", "0"), ("environment", "test"),
                ("workflow_ref", "other"), ("event_name", "pull_request"),
                ("ref", "refs/heads/other"), ("runner_environment", "self-hosted"),
                ("aud", "deployment-for-other-sha"), ("exp", now),
            ]:
                with self.subTest(field=field), self.assertRaises(RuntimeError):
                    deploy.verify_workflow_token(token({**claims, field: value}), command, now)
            with self.assertRaises(InvalidSignature):
                other = rsa.generate_private_key(public_exponent=65537, key_size=2048)
                deploy.verify_workflow_token(token(claims, other), command, now)

    def test_gateway_rebuild_is_only_for_gateway_backend(self):
        self.assertFalse(deploy.gateway_changed({"app/src/app/page.tsx"}))
        self.assertFalse(deploy.gateway_changed({"deploy/streetstore27-gopay/README.md"}))
        self.assertTrue(deploy.gateway_changed({"deploy/streetstore27-gopay/backend/otp_flow.py"}))
        self.assertFalse(deploy.app_changed({"deploy/streetstore27-gopay/backend/otp_flow.py", "app/tests/unit.test.ts"}))
        self.assertTrue(deploy.app_changed({"app/src/app/page.tsx"}))

    def test_live_checkout_allowed_only_without_gateway_backend_changes(self):
        for mode in ("off", "live"):
            self.assertEqual(deploy.checkout_mode({"services": {"app": {"environment": {"STREETSTORE_GOPAY_CHECKOUT": mode}}}}), mode)
            deploy.require_gateway_maintenance(mode, False)
        deploy.require_gateway_maintenance("off", True)
        with self.assertRaisesRegex(RuntimeError, "checkout off"):
            deploy.require_gateway_maintenance("live", True)
        for mode in ("pilot", "", None, "LIVE"):
            with self.assertRaises(RuntimeError):
                deploy.checkout_mode({"services": {"app": {"environment": {"STREETSTORE_GOPAY_CHECKOUT": mode}}}})
            with self.assertRaises(RuntimeError):
                deploy.require_gateway_maintenance(mode, False)

    def test_runtime_fingerprint_preserves_mode_and_rejects_changes(self):
        core = mock.Mock()
        core.dc.return_value = "a" * 64
        fingerprint = deploy.check_gateway_from_app(core, "live")
        self.assertEqual(fingerprint, "a" * 64)
        self.assertEqual(json.loads(core.dc.call_args.args[1]), {"mode": "live", "fingerprint": None})
        deploy.check_gateway_from_app(core, "live", fingerprint)
        self.assertEqual(json.loads(core.dc.call_args.args[1]), {"mode": "live", "fingerprint": fingerprint})
        core.dc.return_value = "b" * 64
        with self.assertRaisesRegex(RuntimeError, "configuration changed"):
            deploy.check_gateway_from_app(core, "live", fingerprint)
        core.dc.return_value = "not a fingerprint"
        with self.assertRaises(RuntimeError):
            deploy.check_gateway_from_app(core, "off")

    def test_runtime_file_and_compose_drift_block_cutover(self):
        import hashlib
        with tempfile.TemporaryDirectory() as directory:
            base = Path(directory)
            env = base / "runtime.env"
            env.write_text("synthetic")
            digest = hashlib.sha256(env.read_bytes()).hexdigest()
            core = mock.Mock()
            before = {"services": {"app": {"environment": {"STREETSTORE_GOPAY_CHECKOUT": "live"}}}}
            core.read_json.return_value = before
            with mock.patch.object(deploy, "CONFIG", base):
                deploy.assert_config_unchanged(core, before, digest)
                env.write_text("changed")
                with self.assertRaisesRegex(RuntimeError, "Runtime environment changed"):
                    deploy.assert_config_unchanged(core, before, digest)
                core.read_json.return_value = {}
                with self.assertRaisesRegex(RuntimeError, "Compose changed"):
                    deploy.assert_config_unchanged(core, before, digest)

    def test_app_only_deployment_requires_same_gateway_container(self):
        core = mock.Mock()
        with mock.patch.object(deploy, "gateway_container", return_value="existing"):
            deploy.assert_same_gateway(core, Path("/synthetic"), "existing")
            with self.assertRaisesRegex(RuntimeError, "Unexpected gateway"):
                deploy.assert_same_gateway(core, Path("/synthetic"), "replacement")

    def test_sqlite_ledger_snapshot_preserves_rows_and_integrity(self):
        with tempfile.TemporaryDirectory() as tmp:
            volume = Path(tmp) / "ledger-volume"
            backup = Path(tmp) / "backup"
            volume.mkdir()
            backup.mkdir()
            with sqlite3.connect(volume / "gateway.sqlite3") as db:
                db.execute("CREATE TABLE invoices(id TEXT PRIMARY KEY, amount INTEGER NOT NULL)")
                db.execute("INSERT INTO invoices VALUES('synthetic', 42)")
            saved = deploy.backup_gateway_ledger(
                {"Destination": "/data", "Type": "volume", "Source": str(volume)},
                backup,
            )
            self.assertEqual(Path(saved).stat().st_mode & 0o777, 0o600)
            with sqlite3.connect(saved) as db:
                self.assertEqual(db.execute("PRAGMA integrity_check").fetchone()[0], "ok")
                self.assertEqual(db.execute("SELECT amount FROM invoices").fetchone()[0], 42)
            with self.assertRaises(FileExistsError):
                deploy.backup_gateway_ledger(
                    {"Destination": "/data", "Type": "volume", "Source": str(volume)},
                    backup,
                )

    def test_ledger_snapshot_rejects_missing_and_wrong_mount(self):
        with tempfile.TemporaryDirectory() as tmp:
            mount = {"Destination": "/data", "Type": "volume", "Source": tmp}
            with self.assertRaisesRegex(RuntimeError, "not found"):
                deploy.backup_gateway_ledger(mount, tmp)
            with self.assertRaisesRegex(RuntimeError, "durable"):
                deploy.backup_gateway_ledger({**mount, "Type": "bind"}, tmp)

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
                  mock.patch.object(deploy, "ROOT", base),
                  mock.patch("os.geteuid", return_value=0),
                  mock.patch("socket.gethostname", return_value=deploy.HOSTNAME)):
                with self.assertRaisesRegex(RuntimeError, "Tenant identity mismatch"):
                    deploy.required_target(Core, OLD)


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
                  mock.patch.object(deploy, "ROOT", base),
                  mock.patch("os.geteuid", return_value=0),
                  mock.patch("socket.gethostname", return_value=deploy.HOSTNAME)):
                with self.assertRaisesRegex(RuntimeError, "Production SHA changed"):
                    deploy.required_target(Core, NEW)


class PrebuiltImageTests(unittest.TestCase):
    def test_exact_digests_are_bound_to_the_operation(self):
        digest = "sha256:" + "a" * 64
        raw = f"deploy {NEW} {OLD}"
        self.assertEqual(deploy.image_audience(raw, digest, "-"),
                         raw.replace(" ", ":") + ":" + digest + ":-")
        self.assertNotEqual(deploy.image_audience(raw, digest, "-"),
                            deploy.image_audience(raw, "sha256:" + "b" * 64, "-"))
        for bad in ["", "latest", "sha256:" + "A" * 64, digest + "\n", "evil.io/image@" + digest]:
            with self.subTest(bad=bad), self.assertRaises(deploy.DeploymentBlocked):
                deploy.image_audience(raw, bad, "-")
            with self.subTest(gateway=bad), self.assertRaises(deploy.DeploymentBlocked):
                deploy.image_audience(raw, digest, bad)

    def metadata(self, revision=NEW, architecture="amd64"):
        return json.dumps([{"Os": "linux", "Architecture": architecture,
            "Config": {"Labels": {"org.opencontainers.image.revision": revision}}}])

    def test_pull_pins_registry_digest_and_removes_temporary_credentials(self):
        core = mock.Mock()
        core.run.side_effect = ["pulled", self.metadata(), "sha256:" + "c" * 64]
        digest = "sha256:" + "a" * 64
        with mock.patch.object(deploy.subprocess, "run", return_value=SimpleNamespace(returncode=0)) as login:
            result = deploy.pull_image(core, "app", digest, NEW, "synthetic-token")
        self.assertEqual(result, "sha256:" + "c" * 64)
        args = login.call_args.args[0]
        config = Path(args[2])
        self.assertFalse(config.exists())
        self.assertNotIn("synthetic-token", " ".join(args))
        self.assertEqual(login.call_args.kwargs["input"], b"synthetic-token")
        self.assertEqual(login.call_args.kwargs["stderr"], subprocess.DEVNULL)
        self.assertEqual(core.run.call_args_list[0].args[0],
            ["docker", "--config", str(config), "pull", "--platform", "linux/amd64",
             deploy.IMAGE_REPOSITORIES["app"] + "@" + digest])

    def test_pull_rejects_wrong_revision_or_platform(self):
        for metadata in [self.metadata(OLD), self.metadata(architecture="arm64")]:
            core = mock.Mock()
            core.run.side_effect = ["pulled", metadata]
            with mock.patch.object(deploy.subprocess, "run", return_value=SimpleNamespace(returncode=0)):
                with self.assertRaises(deploy.DeploymentBlocked) as error:
                    deploy.pull_image(core, "app", "sha256:" + "a" * 64, NEW, "synthetic-token")
            self.assertEqual(error.exception.code, "IMAGE_REVISION_MISMATCH")
            self.assertEqual(core.run.call_count, 2)

    def test_auth_failure_or_pull_failure_never_falls_back_to_build(self):
        core = mock.Mock()
        for rc, expected in [(1, "IMAGE_AUTH_FAILED"), (0, "IMAGE_PULL_FAILED")]:
            core.reset_mock()
            core.run.side_effect = RuntimeError("synthetic-private-registry-detail")
            with mock.patch.object(deploy.subprocess, "run", return_value=SimpleNamespace(returncode=rc)) as login:
                with self.assertRaises(deploy.DeploymentBlocked) as error:
                    deploy.pull_image(core, "app", "sha256:" + "a" * 64, NEW, "synthetic-token")
            self.assertEqual(error.exception.code, expected)
            self.assertNotIn("synthetic-private", str(error.exception))
            self.assertFalse(Path(login.call_args.args[0][2]).exists())
            if rc:
                core.run.assert_not_called()
            else:
                self.assertEqual(core.run.call_count, 1)

    def test_bad_input_cannot_start_docker(self):
        for kind, digest, credential in [("other", "sha256:" + "a" * 64, "token"),
            ("app", "latest", "token"), ("app", "sha256:" + "a" * 64, ""),
            ("app", "sha256:" + "a" * 64, "token\nextra")]:
            with mock.patch.object(deploy.subprocess, "run") as run:
                with self.assertRaises(deploy.DeploymentBlocked):
                    deploy.pull_image(mock.Mock(), kind, digest, NEW, credential)
                run.assert_not_called()


class DeployDiagnosticsTests(unittest.TestCase):
    def test_disk_reports_exact_threshold_without_mutations(self):
        for free, expected in [(deploy.MINIMUM_FREE_BYTES - 1, "no"),
                               (deploy.MINIMUM_FREE_BYTES, "yes")]:
            with self.subTest(free=free), mock.patch.object(
                deploy.shutil, "disk_usage", return_value=SimpleNamespace(
                    free=free, total=32 * 1024**3)
            ) as usage, contextlib.redirect_stdout(io.StringIO()) as out:
                self.assertEqual(deploy.report_disk_space(), free)
                usage.assert_called_once_with(deploy.ROOT)
                self.assertEqual(
                    out.getvalue().strip(),
                    f"STREETSTORE27_DISK free_mib={free // deploy.MIB} "
                    f"total_mib=32768 required_mib=6144 ready={expected}",
                )

    def test_docker_aggregate_only_and_read_only_command(self):
        rows = [
            {"Type": "Images", "Size": "12.3GB", "Reclaimable": "5GB (40%)",
             "Name": "PRIVATE_IMAGE"},
            {"Type": "Local Volumes", "Size": "2 GB", "Reclaimable": "0B (0%)"},
            {"Type": "Containers", "Size": "PRIVATE_SIZE", "Reclaimable": "2GB"},
            {"Type": "Build Cache", "Size": "1GB\\nPRIVATE", "Reclaimable": "2GB"},
            {"Type": "PRIVATE_TYPE", "Size": "1GB", "Reclaimable": "1GB"},
        ]
        core = mock.Mock()
        core.run.return_value = "\n".join(json.dumps(row) for row in rows)
        with contextlib.redirect_stdout(io.StringIO()) as out:
            deploy.report_docker_usage(core)
        core.run.assert_called_once_with(
            ["docker", "system", "df", "--format", "{{json .}}"], timeout=30)
        self.assertEqual(out.getvalue().splitlines(), [
            "STREETSTORE27_DOCKER_USAGE IMAGES size=12.3GB reclaimable=5GB(40%)",
            "STREETSTORE27_DOCKER_USAGE VOLUMES size=2GB reclaimable=0B(0%)",
        ])

    def test_docker_diagnostic_error_is_nonfatal_and_redacted(self):
        for effect in [RuntimeError("PRIVATE_TOKEN"), None]:
            with self.subTest(effect=type(effect).__name__):
                core = mock.Mock()
                core.run.side_effect = effect
                core.run.return_value = "PRIVATE_INVALID_RESPONSE"
                with contextlib.redirect_stdout(io.StringIO()) as out:
                    deploy.report_docker_usage(core)
                self.assertEqual(out.getvalue().strip(),
                                 "STREETSTORE27_DOCKER_USAGE_UNAVAILABLE")

    def test_failure_codes_only_allow_explicit_static_guards(self):
        self.assertEqual(deploy.failure_code(deploy.DeploymentBlocked(
            "DISK_FREE_BELOW_MINIMUM", "PRIVATE_DETAIL")), "DISK_FREE_BELOW_MINIMUM")
        for error in [RuntimeError("DISK_FREE_BELOW_MINIMUM"),
                      RuntimeError("PRIVATE_TOKEN"),
                      deploy.DeploymentBlocked("PRIVATE_CODE", "PRIVATE_DETAIL")]:
            self.assertEqual(deploy.failure_code(error), "UNCLASSIFIED")


@unittest.skipUnless(shutil.which("node"), "Node is required for the inline runtime guard")
class SelfServiceRuntimeGuardTests(unittest.TestCase):
    def check(self, changes=None, expected=None, env_changes=None):
        payload = "synthetic-confirmed-qr"
        digest = lambda value: hashlib.sha256(value.encode()).hexdigest()
        setting = {"staticPayload": payload, "merchantId": "CLIENT",
                   "binding": digest("gopay:CLIENT:" + digest(payload))}
        provider = {"provider": "gopay", "scope": "gopay:CLIENT",
                    "payload_hash": digest(payload), "state": "ready",
                    "unit_verified": True, "last_poll": int(time.time())}
        if changes:
            changes(setting, provider)
        fixture = {"setting": setting, "providers": [provider]}
        prefix = """
const fixture = FIXTURE;
const Module = require('node:module');
const originalLoad = Module._load;
Module._load = function(id, ...args) {
  if (id === '@prisma/client') return {PrismaClient: class {
    constructor() { this.streetstoreQrisSetting = {findUnique: async () => fixture.setting}; }
    async $disconnect() {}
  }};
  return originalLoad.call(this, id, ...args);
};
global.fetch = async () => ({ok: true, json: async () => fixture.providers});
""".replace("FIXTURE", json.dumps(fixture))
        env = {"APP_ORIGIN": "https://streetstore27.id",
               "STREETSTORE_GOPAY_CHECKOUT": "live",
               "STREETSTORE_GOPAY_API_KEY": "synthetic-api-key-" + "a" * 32,
               "STREETSTORE_GOPAY_WEBHOOK_KEY": "synthetic-webhook-key-" + "b" * 32,
               "STREETSTORE_GOPAY_APPROVED_BINDING": "old-qr-not-current",
               "STREETSTORE_GOPAY_REAL_PAYMENT_VERIFIED": "false"}
        env.update(env_changes or {})
        class Core:
            def dc(self, args, body, timeout):
                result = subprocess.run([shutil.which("node"), "-e", prefix + args[-1]],
                    input=body, capture_output=True, timeout=timeout, env=env)
                if result.returncode:
                    raise RuntimeError("Runtime guard rejected synthetic state")
                return result.stdout.decode()
        return deploy.check_gateway_from_app(Core(), "live", expected)

    def test_confirmed_new_pair_does_not_require_per_qr_operator_pins(self):
        self.assertRegex(self.check(), r"^[a-f0-9]{64}$")

    def test_wrong_confirmation_or_provider_state_is_rejected(self):
        mutations = [
            lambda s, p: s.update(binding="previous-pair"),
            lambda s, p: s.update(merchantId="OTHER"),
            lambda s, p: p.update(scope="gopay:OTHER"),
            lambda s, p: p.update(payload_hash="a" * 64),
            lambda s, p: p.update(unit_verified=False),
            lambda s, p: p.update(state="reauth_required"),
            lambda s, p: p.update(last_poll=int(time.time()) - 120),
        ]
        for mutate in mutations:
            with self.subTest(mutate=mutations.index(mutate)), self.assertRaises(RuntimeError):
                self.check(mutate)

    def test_environment_drift_still_blocks_cutover(self):
        fingerprint = self.check()
        self.assertEqual(self.check(expected=fingerprint), fingerprint)
        with self.assertRaises(RuntimeError):
            self.check(expected=fingerprint, env_changes={"STREETSTORE_GOPAY_API_KEY": "different-" + "c" * 32})

    def test_confirmed_pair_drift_still_blocks_cutover(self):
        fingerprint = self.check()
        def changed_pair(setting, provider):
            setting["staticPayload"] = "another-confirmed-qr"
            qr_hash = hashlib.sha256(setting["staticPayload"].encode()).hexdigest()
            setting["binding"] = hashlib.sha256(("gopay:CLIENT:" + qr_hash).encode()).hexdigest()
            provider["payload_hash"] = qr_hash
        self.assertRegex(self.check(changes=changed_pair), r"^[a-f0-9]{64}$")
        with self.assertRaises(RuntimeError):
            self.check(changes=changed_pair, expected=fingerprint)


if __name__ == "__main__":
    unittest.main()

