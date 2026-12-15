#!/usr/bin/env python3
"""Root-only, single-tenant deployment executor for an approved GitHub Actions SSH key.

Install outside the Git checkout as /usr/local/sbin/streetstore27-gh-deploy.
The restricted SSH wrapper passes *one* command via stdin, never a shell.
App + optional GoPay gateway code cutover only. Schema changes require a
separately reviewed migration process; no automatic DB migrations or data reset.
"""
import base64
import copy
import hashlib
import fcntl
import json
import os
from pathlib import Path
import re
import shutil
import socket
import sqlite3
import subprocess
import sys
import time
from urllib.request import urlopen

REPOSITORY = "https://github.com/Assyauq26/buattokoonline.git"
DOMAIN = "streetstore27.id"
HOSTNAME = "VM-0-17-ubuntu"
ROOT = Path("/opt/single-store")
CONFIG = Path("/etc/single-store")
LOCK = Path("/run/single-store-operation.lock")
COMMAND = re.compile(r"deploy ([0-9a-f]{40}) ([0-9a-f]{40})\Z")
GATEWAY_COMPOSE = "deploy/streetstore27-gopay/compose.yaml"
GATEWAY_SERVICE = "streetstore-gopay"
ISSUER = "https://token.actions.githubusercontent.com"
ENVIRONMENT = "streetstore27-production"
WORKFLOW = "Assyauq26/buattokoonline/.github/workflows/deploy-streetstore27.yml@refs/heads/main"
CHECK = re.compile(r"check ([0-9a-f]{40})\Z")


class RollbackComplete(RuntimeError):
    pass


class RollbackFailed(RuntimeError):
    pass


def decode_segment(segment):
    return base64.urlsafe_b64decode(segment + "=" * (-len(segment) % 4))


def github_keys():
    with urlopen(ISSUER + "/.well-known/jwks", timeout=10) as response:
        return json.loads(response.read(65536))["keys"]


def verify_workflow_token(token, audience, now=None):
    """Check the GitHub-hosted, approved production job before accepting an SSH request."""
    from cryptography.hazmat.primitives import hashes
    from cryptography.hazmat.primitives.asymmetric import padding, rsa

    if not re.fullmatch(r"[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+", token) or len(token) > 12000:
        raise RuntimeError("Missing or malformed workflow identity")
    header, payload, signature = token.split(".")
    metadata = json.loads(decode_segment(header))
    if metadata.get("alg") != "RS256" or not isinstance(metadata.get("kid"), str):
        raise RuntimeError("Unsupported workflow signature")
    keys = [key for key in github_keys() if key.get("kid") == metadata["kid"] and key.get("kty") == "RSA"]
    if len(keys) != 1:
        raise RuntimeError("Unknown workflow signing key")
    key = keys[0]
    n, e = (int.from_bytes(decode_segment(key[field]), "big") for field in ("n", "e"))
    rsa.RSAPublicNumbers(e, n).public_key().verify(
        decode_segment(signature), f"{header}.{payload}".encode(), padding.PKCS1v15(), hashes.SHA256()
    )
    claims = json.loads(decode_segment(payload))
    expected = {
        "iss": ISSUER,
        "aud": f"{ENVIRONMENT}:{audience}",
        "repository_id": "1446326256",
        "repository": "Assyauq26/buattokoonline",
        "ref": "refs/heads/main",
        "workflow_ref": WORKFLOW,
        "environment": ENVIRONMENT,
        "event_name": "workflow_dispatch",
        "runner_environment": "github-hosted",
    }
    if any(claims.get(name) != value for name, value in expected.items()):
        raise RuntimeError("Workflow claims did not match deployment")
    now = int(time.time()) if now is None else now
    issued, earliest, expiry = (claims.get(name) for name in ("iat", "nbf", "exp"))
    if (any(type(value) is not int for value in (issued, earliest, expiry)) or
            not now - 600 < issued <= now + 30 or not earliest <= now + 30 or
            not now < expiry <= issued + 600):
        raise RuntimeError("Workflow identity expired or not yet valid")


def app_changed(paths):
    return any(path.startswith("app/") and not path.startswith("app/tests/") for path in paths)


def image_id(core, image):
    return core.run(["docker", "image", "inspect", "--format", "{{.Id}}", image], timeout=30)


def checkout_mode(compose):
    runtime = compose.get("services", {}).get("app", {}).get("environment", {})
    if not isinstance(runtime, dict) or runtime.get("STREETSTORE_GOPAY_CHECKOUT") not in ("off", "live"):
        raise RuntimeError("Explicit off or live checkout mode required")
    return runtime["STREETSTORE_GOPAY_CHECKOUT"]


def require_gateway_maintenance(mode, changed_gateway):
    if mode not in ("off", "live") or (changed_gateway and mode != "off"):
        raise RuntimeError("Gateway backend changes require checkout off")


def check_gateway_from_app(core, mode, expected_fingerprint=None):
    """Read-only check of current runtime and provider; never output credentials."""
    if mode not in ("off", "live"):
        raise RuntimeError("Invalid checkout mode")
    fingerprint = core.dc(["exec", "-T", "app", "node", "-e", """
const assert = require('node:assert/strict');
const {createHash} = require('node:crypto');
const hash = value => createHash('sha256').update(value).digest('hex');
const expected = JSON.parse(require('node:fs').readFileSync(0, 'utf8'));
const env = process.env;
(async () => {
  assert.equal(env.APP_ORIGIN, 'https://streetstore27.id');
  assert.equal(env.STREETSTORE_GOPAY_CHECKOUT, expected.mode);
  assert.ok(env.STREETSTORE_GOPAY_API_KEY);
  const keys = Object.keys(env).filter(k => k.startsWith('STREETSTORE_GOPAY_') ||
    ['APP_ORIGIN','STREETSTORE_CUSTOMER_OTP_PAUSED','STORE_MAIL_MODE'].includes(k)).sort();
  const fingerprint = hash(JSON.stringify(keys.map(k => [k, env[k]])));
  if (expected.fingerprint !== null) assert.equal(fingerprint, expected.fingerprint);
  const response = await fetch('http://streetstore-gopay:8080/providers', {
    signal: AbortSignal.timeout(5000),
    headers: {Authorization: 'Bearer ' + env.STREETSTORE_GOPAY_API_KEY}
  });
  assert.ok(response.ok);
  const providers = await response.json();
  assert.ok(Array.isArray(providers));
  if (expected.mode === 'live') {
    assert.ok(env.STREETSTORE_GOPAY_API_KEY.length >= 32);
    assert.ok(env.STREETSTORE_GOPAY_WEBHOOK_KEY?.length >= 32);
    assert.notEqual(env.STREETSTORE_GOPAY_API_KEY, env.STREETSTORE_GOPAY_WEBHOOK_KEY);
    const approved = env.STREETSTORE_GOPAY_APPROVED_BINDING;
    assert.match(approved, /^[a-f0-9]{64}$/);
    assert.ok((env.STREETSTORE_GOPAY_REAL_PAYMENT_VERIFIED === 'true' &&
      env.STREETSTORE_GOPAY_REAL_PAYMENT_BINDING === approved) ||
      env.STREETSTORE_GOPAY_UNTESTED_LIVE_BINDING === approved);
    const p = providers.find(p => p && p.provider === 'gopay' &&
      typeof p.scope === 'string' && /^gopay:[A-Za-z0-9_-]{1,128}$/.test(p.scope) &&
      typeof p.payload_hash === 'string' && /^[a-f0-9]{64}$/.test(p.payload_hash) &&
      hash(p.scope + ':' + p.payload_hash) === approved);
    assert.ok(p && p.state === 'ready' && p.unit_verified === true);
    const age = Math.floor(Date.now() / 1000) - p.last_poll;
    assert.ok(Number.isInteger(p.last_poll) && age >= 0 && age <= 90);
  }
  process.stdout.write(fingerprint);
})().catch(() => process.exit(1));
"""], json.dumps({"mode": mode, "fingerprint": expected_fingerprint}).encode(), timeout=15)
    if not re.fullmatch(r"[a-f0-9]{64}", fingerprint):
        raise RuntimeError("Runtime configuration verification failed")
    if expected_fingerprint is not None and fingerprint != expected_fingerprint:
        raise RuntimeError("Runtime configuration changed")
    return fingerprint


def assert_config_unchanged(core, before, runtime_digest):
    if core.read_json(core.COMPOSE) != before:
        raise RuntimeError("Compose changed during deployment")
    if hashlib.sha256((CONFIG / "runtime.env").read_bytes()).hexdigest() != runtime_digest:
        raise RuntimeError("Runtime environment changed during deployment")


def assert_same_gateway(core, stage, old_gateway_cid):
    if gateway_container(core, stage) != old_gateway_cid:
        raise RuntimeError("Unexpected gateway replacement during app-only deployment")


def parse_command(raw):
    if len(raw) > 100 or "\n" in raw or "\r" in raw:
        raise RuntimeError("Invalid command length or characters")
    matched = COMMAND.fullmatch(raw)
    if not matched or matched.group(1) == matched.group(2):
        raise RuntimeError("Expected deploy <new SHA> <current SHA>; both exact and distinct")
    return matched.groups()


def gateway_changed(paths):
    return any(path.startswith("deploy/streetstore27-gopay/backend/") for path in paths)


def required_target(core, expected):
    if os.geteuid() != 0 or socket.gethostname() != HOSTNAME:
        raise RuntimeError("Wrong execution host or privileges")
    if not (CONFIG / "installed").is_file() or (ROOT / "deploy/compose.yaml").is_symlink():
        raise RuntimeError("Existing StreetStore27 installation not found")
    state = core.read_json(core.STATE)
    if state.get("domain") != DOMAIN or state.get("local_test"):
        raise RuntimeError("Tenant identity mismatch")
    env = (CONFIG / "runtime.env").read_text(encoding="utf8").splitlines()
    if "APP_ORIGIN=https://" + DOMAIN not in env:
        raise RuntimeError("Application origin mismatch")
    installed = core.read_json(CONFIG / "version.json")
    if installed.get("source_sha") != expected:
        raise RuntimeError("Production SHA changed; review the live deployment before retrying")
    if not isinstance(installed.get("migrations"), dict):
        raise RuntimeError("Unrecognized migration inventory")
    return installed, state


def source_for(core, sha, expected):
    stage = ROOT / "development-sources" / ("streetstore-gh-" + sha[:12])
    stage.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
    if stage.is_symlink() or (stage.exists() and not (stage / ".git").is_dir()):
        raise RuntimeError("Invalid source checkout location")
    if not stage.exists():
        core.run(["git", "clone", "--no-checkout", "--filter=blob:none", REPOSITORY, stage], timeout=600)
    if core.run(["git", "-C", stage, "remote", "get-url", "origin"]) != REPOSITORY:
        raise RuntimeError("Unrecognized source origin")
    core.run(["git", "-C", stage, "fetch", "--no-tags", "origin", sha, expected], timeout=600)
    core.run(["git", "-C", stage, "checkout", "--detach", sha], timeout=120)
    if core.run(["git", "-C", stage, "rev-parse", "HEAD"]) != sha:
        raise RuntimeError("Candidate SHA verification failed")
    core.run(["git", "-C", stage, "merge-base", "--is-ancestor", expected, sha], timeout=30)
    paths = set(core.run(["git", "-C", stage, "diff", "--name-only", expected, sha]).splitlines())
    if not paths:
        raise RuntimeError("Candidate contains no changes")
    if any(p.startswith("installer/") or p == "deploy/compose.yaml" or
           p == GATEWAY_COMPOSE or p.startswith(("app/prisma/", ".github/")) for p in paths):
        raise RuntimeError("System infrastructure/DB changes require an operator-reviewed deployment")
    return stage, paths


def gateway_args(stage, override):
    return ["-f", str(stage / GATEWAY_COMPOSE), "-f", str(override)]


def gateway_container(core, stage):
    cid = core.run(["docker", "compose", "-f", stage / GATEWAY_COMPOSE,
                    "ps", "-q", GATEWAY_SERVICE], timeout=30)
    if not cid:
        raise RuntimeError("Existing GoPay gateway container is missing")
    return cid


def gateway_health(core, stage):
    cid = gateway_container(core, stage)
    status = core.run(["docker", "inspect", "-f", "{{.State.Health.Status}}", cid], timeout=20)
    if status != "healthy":
        raise RuntimeError("GoPay gateway is not healthy")


def backup_gateway_ledger(mount, backup_dir):
    """Online-consistent SQLite snapshot; never copy the live DB file while writing."""
    if mount.get("Destination") != "/data" or mount.get("Type") != "volume":
        raise RuntimeError("Gateway has no expected durable ledger mount")
    source = Path(mount.get("Source", ""))
    live = source / "gateway.sqlite3"
    if source.is_symlink() or live.is_symlink() or not live.is_file():
        raise RuntimeError("Expected persistent GoPay ledger database not found")
    destination = Path(backup_dir) / "gateway-ledger.sqlite3"
    descriptor = os.open(destination, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
    os.close(descriptor)
    try:
        with sqlite3.connect(f"file:{live}?mode=ro", uri=True, timeout=15) as db:
            with sqlite3.connect(str(destination), timeout=15) as backup:
                db.backup(backup, pages=100, sleep=0.1)
                if backup.execute("PRAGMA integrity_check").fetchone()[0] != "ok":
                    raise RuntimeError("Gateway ledger backup failed integrity check")
    except Exception:
        destination.unlink(missing_ok=True)
        raise
    return str(destination)


def main():
    raw = sys.stdin.readline(160).rstrip("\n")
    check = CHECK.fullmatch(raw)
    sha, expected = (None, check[1]) if check else parse_command(raw)
    token = sys.stdin.readline(12002).removesuffix("\n")
    verify_workflow_token(token, raw.replace(" ", ":"))
    if (ROOT / "manager").is_symlink():
        raise RuntimeError("Invalid manager directory")
    sys.path.insert(0, str(ROOT / "manager"))
    import core  # The installed/authorized store operations module.
    import updater

    with LOCK.open("a+") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        installed, state = required_target(core, expected)
        before = core.read_json(core.COMPOSE)
        mode = checkout_mode(before)
        runtime_digest = hashlib.sha256((CONFIG / "runtime.env").read_bytes()).hexdigest()
        core.healthy()
        core.public_health(state)
        runtime_fingerprint = check_gateway_from_app(core, mode)
        print("STREETSTORE27_CHECKOUT_PRESERVED " + mode, flush=True)
        if check:
            cid = core.run(["docker", "ps", "-q", "--filter",
                            "label=com.docker.compose.project=streetstore27-gopay",
                            "--filter", "label=com.docker.compose.service=streetstore-gopay"])
            if not cid or core.run(["docker", "inspect", "-f", "{{.State.Health.Status}}", cid]) != "healthy":
                raise RuntimeError("Existing GoPay gateway is unavailable")
            print("STREETSTORE27_PREFLIGHT_SUCCESS " + expected, flush=True)
            return
        if shutil.disk_usage(ROOT).free < 6 * 1024**3:
            raise RuntimeError("Less than 6 GiB free on store filesystem")
        stage, paths = source_for(core, sha, expected)
        if core.inventory(stage) != installed["migrations"]:
            raise RuntimeError("Migration inventory differs; no automatic schema changes allowed")
        if (stage / "VERSION").read_text().strip() != installed["version"]:
            raise RuntimeError("Installed product version differs; review required")
        assert_config_unchanged(core, before, runtime_digest)
        if "app" not in before.get("services", {}):
            raise RuntimeError("Unexpected existing app Compose service")
        old_image = before["services"]["app"].get("image")
        if not old_image:
            raise RuntimeError("Unable to identify app rollback image")
        core.run(["docker", "image", "inspect", old_image], timeout=30)
        gateway_health(core, stage)
        old_gateway_cid = gateway_container(core, stage)
        old_gateway_image = core.run(["docker", "inspect", "-f", "{{.Image}}", old_gateway_cid], timeout=20)
        # This identity check protects the persistent SQLite ledger from accidental replacement.
        mounts = json.loads(core.run(["docker", "inspect", "-f", "{{json .Mounts}}", old_gateway_cid], timeout=20))
        ledger_mounts = [m for m in mounts if m.get("Destination") == "/data" and m.get("Type") == "volume"]
        if len(ledger_mounts) != 1:
            raise RuntimeError("GoPay SQLite ledger volume is missing or ambiguous")

        changed_gateway = gateway_changed(paths)
        changed_app = app_changed(paths)
        require_gateway_maintenance(mode, changed_gateway)
        if not changed_app and not changed_gateway:
            raise RuntimeError("No deployable changes")
        old_app_id = image_id(core, old_image)
        core.run(["docker", "image", "tag", old_app_id, "single-store-app:rollback-gh-" + expected[:12]], timeout=30)
        rollback_gateway = "streetstore27-gopay:rollback-" + expected[:12]
        next_gateway = "streetstore27-gopay:gh-" + sha[:12]
        rollback_override = stage / "compose.gateway.rollback.json"
        candidate_override = stage / "compose.gateway.next.json"
        if changed_gateway:
            core.run(["docker", "image", "tag", old_gateway_image, rollback_gateway], timeout=30)
            core.atomic_json(rollback_override, {"services": {GATEWAY_SERVICE: {"image": rollback_gateway}}})
            core.atomic_json(candidate_override, {"services": {GATEWAY_SERVICE: {"image": next_gateway}}})
            core.run(["docker", "compose", *gateway_args(stage, candidate_override),
                      "build", GATEWAY_SERVICE], timeout=2400)

        next_app = copy.deepcopy(before)
        next_app_id = old_app_id
        if changed_app:
            app_tag = "single-store-app:streetstore-gh-" + sha[:12]
            core.run(["env", "DOCKER_BUILDKIT=0", "docker", "build", "--force-rm",
                      "--memory", "1792m", "--memory-swap", "3072m",
                      "--cpu-period", "100000", "--cpu-quota", "100000",
                      "--target", "runtime", "-t", app_tag, stage / "app"], timeout=2700)
            next_app_id = image_id(core, app_tag)
            next_app["services"]["app"]["build"] = {"context": str(stage / "app"), "target": "runtime"}
            next_app["services"]["app"]["image"] = next_app_id
        runtime = next_app["services"]["app"].setdefault("environment", {})
        if not isinstance(runtime, dict):
            raise RuntimeError("Unexpected application environment layout")
        runtime.update(STORE_BUILD_SHA=sha, STORE_UPDATE_CHANNEL="streetstore-gh-approved",
                       STORE_INSTALLED_VERSION=installed["version"])
        if checkout_mode(next_app) != mode:
            raise RuntimeError("Checkout mode cannot change during deployment")
        baseline_path = Path(core.read_json(CONFIG / "updater/config.json")["baseline"])
        old_baseline = core.read_json(baseline_path)
        tracked = core.run(["git", "-C", stage, "ls-files", "app"]).splitlines()
        next_baseline = {"root": str(stage), "files": {
            p: hashlib.sha256((stage / p).read_bytes()).hexdigest() for p in tracked
        }}
        with subprocess.Popen(["git", "-C", stage, "archive", sha], stdout=subprocess.PIPE) as archive:
            artifact = hashlib.file_digest(archive.stdout, "sha256").hexdigest()
            if archive.wait() != 0:
                raise RuntimeError("Failed to hash the exact source archive")

        # Backup + scratch database restore before any service switch.
        backup = updater.backup()
        updater.verify_backup(backup)
        core.atomic_json(Path(backup) / "compose.app.rollback.json", before)
        ledger_snapshot = backup_gateway_ledger(ledger_mounts[0], backup)
        # Revalidate after the build and online backup, before service replacement.
        assert_config_unchanged(core, before, runtime_digest)
        core.healthy()
        gateway_health(core, stage)
        check_gateway_from_app(core, mode, runtime_fingerprint)
        assert_same_gateway(core, stage, old_gateway_cid)
        journal_path = CONFIG / "streetstore-gh-deployment.json"
        journal = {"target_sha": sha, "previous": installed, "old_compose": before,
                   "backup": backup, "gateway_ledger_backup": ledger_snapshot,
                   "gateway_changed": changed_gateway, "checkout_mode": mode, "old_baseline": old_baseline,
                   "old_app_image": old_app_id, "old_gateway_image": old_gateway_image,
                   "gateway_rollback_compose": str(rollback_override) if changed_gateway else None,
                   "status": "prepared", "time": int(time.time())}
        core.atomic_json(journal_path, journal)
        try:
            journal["status"] = "deploying"
            core.atomic_json(journal_path, journal)
            if changed_gateway:
                core.run(["docker", "compose", *gateway_args(stage, candidate_override),
                          "up", "-d", "--no-deps", "--no-build", "--wait",
                          "--wait-timeout", "120", GATEWAY_SERVICE], timeout=200)
                gateway_health(core, stage)
            core.atomic_json(core.COMPOSE, next_app)
            core.dc(["up", "-d", "--no-deps", "--no-build", "--wait",
                     "--wait-timeout", "120", "app"], timeout=200)
            core.healthy()
            core.public_health(state)
            gateway_health(core, stage)
            if not changed_gateway:
                assert_same_gateway(core, stage, old_gateway_cid)
            assert_config_unchanged(core, next_app, runtime_digest)
            check_gateway_from_app(core, mode, runtime_fingerprint)
            core.atomic_json(baseline_path, next_baseline)
            core.atomic_json(CONFIG / "version.json", {
                **installed, "source_sha": sha, "channel": "streetstore-gh-approved",
                "image_digest": next_app_id, "artifact_sha256": artifact,
                "app_image_source_sha": sha if changed_app else installed.get("app_image_source_sha", expected),
                "gateway_image_source_sha": sha if changed_gateway else installed.get("gateway_image_source_sha", expected),
            })
            journal["status"] = "complete"
            core.atomic_json(journal_path, journal)
            print("STREETSTORE27_DEPLOY_SUCCESS " + sha, flush=True)
            print("Backup: " + backup, flush=True)
        except Exception:
            core.atomic_json(core.COMPOSE, before)
            restored = True
            try:
                core.dc(["up", "-d", "--no-deps", "--no-build", "--wait",
                         "--wait-timeout", "120", "app"], timeout=200)
                if changed_gateway:
                    core.run(["docker", "compose", *gateway_args(stage, rollback_override),
                              "up", "-d", "--no-deps", "--no-build", "--wait",
                              "--wait-timeout", "120", GATEWAY_SERVICE], timeout=200)
                core.healthy()
                core.public_health(state)
                gateway_health(core, stage)
                # A failure after writing version metadata must restore the
                # previous SHA as well as the previous container images.
                if not changed_gateway:
                    assert_same_gateway(core, stage, old_gateway_cid)
                assert_config_unchanged(core, before, runtime_digest)
                check_gateway_from_app(core, mode, runtime_fingerprint)
                core.atomic_json(baseline_path, old_baseline)
                core.atomic_json(CONFIG / "version.json", installed)
            except Exception:
                restored = False
            journal["status"] = "rolled-back" if restored else "rollback-needs-operator"
            core.atomic_json(journal_path, journal)
            if restored:
                raise RollbackComplete()
            raise RollbackFailed()


if __name__ == "__main__":
    try:
        main()
    except RollbackComplete:
        print("STREETSTORE27_DEPLOY_ROLLED_BACK", file=sys.stderr, flush=True)
        sys.exit(2)
    except RollbackFailed:
        print("STREETSTORE27_DEPLOY_FAILED: rollback requires operator", file=sys.stderr, flush=True)
        sys.exit(3)
    except Exception as exc:
        # Don't print provider responses, secrets, SSH command, or root-only logs.
        print("STREETSTORE27_DEPLOY_BLOCKED: " + type(exc).__name__, file=sys.stderr)
        sys.exit(1)
