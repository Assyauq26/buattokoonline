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
import tempfile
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
MINIMUM_FREE_BYTES = 6 * 1024**3
MIB = 1024**2
IMAGE_REPOSITORIES = {
    "app": "ghcr.io/assyauq26/streetstore27-app",
    "gateway": "ghcr.io/assyauq26/streetstore27-gopay",
}
DIGEST = re.compile(r"sha256:[0-9a-f]{64}\Z")


class DeploymentBlocked(RuntimeError):
    """A static, safe guard code; the full text is never printed remotely."""
    def __init__(self, code, message):
        super().__init__(message)
        self.code = code


def failure_code(exc):
    # Unknown errors can carry tokens, payloads or subprocess output.
    # Never emit those strings, even when they look like known guard messages.
    if isinstance(exc, DeploymentBlocked) and exc.code in SAFE_GUARD_CODES:
        return exc.code
    return "UNCLASSIFIED"


SAFE_GUARD_CODES = frozenset({
    "IMAGE_INPUT_INVALID",
    "IMAGE_AUTH_FAILED",
    "IMAGE_PULL_FAILED",
    "IMAGE_REVISION_MISMATCH",
    "CHECKOUT_MODE_INVALID",
    "GATEWAY_MAINTENANCE_REQUIRED",
    "RUNTIME_FINGERPRINT_INVALID",
    "RUNTIME_FINGERPRINT_CHANGED",
    "COMPOSE_DRIFT",
    "RUNTIME_ENV_DRIFT",
    "GATEWAY_REPLACED",
    "HOST_IDENTITY_MISMATCH",
    "STORE_INSTALLATION_INVALID",
    "TENANT_IDENTITY_MISMATCH",
    "APP_ORIGIN_MISMATCH",
    "CURRENT_SHA_MISMATCH",
    "MIGRATION_INVENTORY_INVALID",
    "SOURCE_DIRECTORY_INVALID",
    "SOURCE_ORIGIN_MISMATCH",
    "CANDIDATE_SHA_MISMATCH",
    "NO_SOURCE_CHANGES",
    "RESTRICTED_PATH_CHANGED",
    "GATEWAY_CONTAINER_MISSING",
    "GATEWAY_UNHEALTHY",
    "LEDGER_MOUNT_INVALID",
    "LEDGER_DATABASE_MISSING",
    "LEDGER_BACKUP_INVALID",
    "MANAGER_DIRECTORY_INVALID",
    "DISK_FREE_BELOW_MINIMUM",
    "MIGRATION_INVENTORY_CHANGED",
    "PRODUCT_VERSION_CHANGED",
    "APP_SERVICE_MISSING",
    "APP_ROLLBACK_IMAGE_MISSING",
    "NO_DEPLOYABLE_CHANGES",
    "APP_ENV_LAYOUT_INVALID",
    "CHECKOUT_MODE_CHANGED",
    "SOURCE_ARCHIVE_HASH_FAILED",
})


def phase(name):
    # All call sites use fixed, non-secret literals.
    print("STREETSTORE27_PHASE " + name, flush=True)


def report_disk_space():
    usage = shutil.disk_usage(ROOT)
    print(
        f"STREETSTORE27_DISK free_mib={usage.free // MIB} "
        f"total_mib={usage.total // MIB} required_mib={MINIMUM_FREE_BYTES // MIB} "
        f"ready={'yes' if usage.free >= MINIMUM_FREE_BYTES else 'no'}",
        flush=True,
    )
    return usage.free


DOCKER_USAGE_TYPES = {
    "Images": "IMAGES",
    "Containers": "CONTAINERS",
    "Local Volumes": "VOLUMES",
    "Build Cache": "BUILD_CACHE",
}
DOCKER_SIZE = r"[0-9]{1,12}(?:\.[0-9]{1,4})? ?(?:B|kB|KB|MB|GB|TB)"
DOCKER_RECLAIMABLE = re.compile(DOCKER_SIZE + r"(?: \([0-9]{1,3}%\))?\Z")


def report_docker_usage(core):
    """Best-effort aggregate only. Never display image names, mounts or raw output."""
    try:
        raw = core.run(["docker", "system", "df", "--format", "{{json .}}"], timeout=30)
        reports = []
        seen = set()
        for line in raw.splitlines():
            entry = json.loads(line)
            kind = DOCKER_USAGE_TYPES.get(entry.get("Type"))
            if kind is None or kind in seen:
                continue
            size = entry.get("Size")
            reclaim = entry.get("Reclaimable")
            if not (isinstance(size, str) and re.fullmatch(DOCKER_SIZE, size)
                    and isinstance(reclaim, str) and DOCKER_RECLAIMABLE.fullmatch(reclaim)):
                continue
            seen.add(kind)
            reports.append(
                f"STREETSTORE27_DOCKER_USAGE {kind} "
                f"size={size.replace(' ', '')} reclaimable={reclaim.replace(' ', '')}"
            )
        if not reports:
            raise ValueError("Missing safe aggregate")
        for report in reports:
            print(report, flush=True)
    except Exception:
        print("STREETSTORE27_DOCKER_USAGE_UNAVAILABLE", flush=True)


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
        raise DeploymentBlocked("CHECKOUT_MODE_INVALID", "Explicit off or live checkout mode required")
    return runtime["STREETSTORE_GOPAY_CHECKOUT"]


def require_gateway_maintenance(mode, changed_gateway):
    if mode not in ("off", "live") or (changed_gateway and mode != "off"):
        raise DeploymentBlocked("GATEWAY_MAINTENANCE_REQUIRED", "Gateway backend changes require checkout off")


def check_gateway_from_app(core, mode, expected_fingerprint=None):
    """Read-only check of current runtime and provider; never output credentials."""
    if mode not in ("off", "live"):
        raise DeploymentBlocked("CHECKOUT_MODE_INVALID", "Invalid checkout mode")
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
  let merchantBinding = null;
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
    // Read the dashboard-confirmed pair; an old per-QR environment approval
    // must not prevent a client from changing merchant/QRIS independently.
    const {PrismaClient} = require('@prisma/client');
    const db = new PrismaClient({log: []});
    let setting;
    try {
      setting = await db.streetstoreQrisSetting.findUnique({where: {id: 'streetstore27'},
        select: {staticPayload: true, merchantId: true, binding: true}});
    } finally { await db.$disconnect(); }
    assert.ok(setting && typeof setting.staticPayload === 'string' && setting.staticPayload.length > 0);
    assert.match(setting.merchantId, /^[A-Za-z0-9_-]{1,128}$/);
    const scope = 'gopay:' + setting.merchantId;
    const qrHash = hash(setting.staticPayload);
    assert.equal(setting.binding, hash(scope + ':' + qrHash));
    merchantBinding = setting.binding;
    const p = providers.find(p => p && p.provider === 'gopay' &&
      p.scope === scope && p.payload_hash === qrHash);
    assert.ok(p && p.state === 'ready' && p.unit_verified === true);
    const age = Math.floor(Date.now() / 1000) - p.last_poll;
    assert.ok(Number.isInteger(p.last_poll) && age >= 0 && age <= 90);
  }
  const fingerprint = hash(JSON.stringify({environment: keys.map(k => [k, env[k]]), merchantBinding}));
  if (expected.fingerprint !== null) assert.equal(fingerprint, expected.fingerprint);
  process.stdout.write(fingerprint);
})().catch(() => process.exit(1));
"""], json.dumps({"mode": mode, "fingerprint": expected_fingerprint}).encode(), timeout=15)
    if not re.fullmatch(r"[a-f0-9]{64}", fingerprint):
        raise DeploymentBlocked("RUNTIME_FINGERPRINT_INVALID", "Runtime configuration verification failed")
    if expected_fingerprint is not None and fingerprint != expected_fingerprint:
        raise DeploymentBlocked("RUNTIME_FINGERPRINT_CHANGED", "Runtime configuration changed")
    return fingerprint


def assert_config_unchanged(core, before, runtime_digest):
    if core.read_json(core.COMPOSE) != before:
        raise DeploymentBlocked("COMPOSE_DRIFT", "Compose changed during deployment")
    if hashlib.sha256((CONFIG / "runtime.env").read_bytes()).hexdigest() != runtime_digest:
        raise DeploymentBlocked("RUNTIME_ENV_DRIFT", "Runtime environment changed during deployment")


def assert_same_gateway(core, stage, old_gateway_cid):
    if gateway_container(core, stage) != old_gateway_cid:
        raise DeploymentBlocked("GATEWAY_REPLACED", "Unexpected gateway replacement during app-only deployment")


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
        raise DeploymentBlocked("HOST_IDENTITY_MISMATCH", "Wrong execution host or privileges")
    if not (CONFIG / "installed").is_file() or (ROOT / "deploy/compose.yaml").is_symlink():
        raise DeploymentBlocked("STORE_INSTALLATION_INVALID", "Existing StreetStore27 installation not found")
    state = core.read_json(core.STATE)
    if state.get("domain") != DOMAIN or state.get("local_test"):
        raise DeploymentBlocked("TENANT_IDENTITY_MISMATCH", "Tenant identity mismatch")
    env = (CONFIG / "runtime.env").read_text(encoding="utf8").splitlines()
    if "APP_ORIGIN=https://" + DOMAIN not in env:
        raise DeploymentBlocked("APP_ORIGIN_MISMATCH", "Application origin mismatch")
    installed = core.read_json(CONFIG / "version.json")
    if installed.get("source_sha") != expected:
        raise DeploymentBlocked("CURRENT_SHA_MISMATCH", "Production SHA changed; review the live deployment before retrying")
    if not isinstance(installed.get("migrations"), dict):
        raise DeploymentBlocked("MIGRATION_INVENTORY_INVALID", "Unrecognized migration inventory")
    return installed, state


def source_for(core, sha, expected):
    stage = ROOT / "development-sources" / ("streetstore-gh-" + sha[:12])
    stage.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
    if stage.is_symlink() or (stage.exists() and not (stage / ".git").is_dir()):
        raise DeploymentBlocked("SOURCE_DIRECTORY_INVALID", "Invalid source checkout location")
    if not stage.exists():
        core.run(["git", "clone", "--no-checkout", "--filter=blob:none", REPOSITORY, stage], timeout=600)
    if core.run(["git", "-C", stage, "remote", "get-url", "origin"]) != REPOSITORY:
        raise DeploymentBlocked("SOURCE_ORIGIN_MISMATCH", "Unrecognized source origin")
    core.run(["git", "-C", stage, "fetch", "--no-tags", "origin", sha, expected], timeout=600)
    core.run(["git", "-C", stage, "checkout", "--detach", sha], timeout=120)
    if core.run(["git", "-C", stage, "rev-parse", "HEAD"]) != sha:
        raise DeploymentBlocked("CANDIDATE_SHA_MISMATCH", "Candidate SHA verification failed")
    core.run(["git", "-C", stage, "merge-base", "--is-ancestor", expected, sha], timeout=30)
    paths = set(core.run(["git", "-C", stage, "diff", "--name-only", expected, sha]).splitlines())
    if not paths:
        raise DeploymentBlocked("NO_SOURCE_CHANGES", "Candidate contains no changes")
    if any(p.startswith("installer/") or p == "deploy/compose.yaml" or
           p == GATEWAY_COMPOSE or p.startswith(("app/prisma/", ".github/")) for p in paths):
        raise DeploymentBlocked("RESTRICTED_PATH_CHANGED", "System infrastructure/DB changes require an operator-reviewed deployment")
    return stage, paths


def gateway_args(stage, override):
    return ["-f", str(stage / GATEWAY_COMPOSE), "-f", str(override)]


def gateway_container(core, stage):
    cid = core.run(["docker", "compose", "-f", stage / GATEWAY_COMPOSE,
                    "ps", "-q", GATEWAY_SERVICE], timeout=30)
    if not cid:
        raise DeploymentBlocked("GATEWAY_CONTAINER_MISSING", "Existing GoPay gateway container is missing")
    return cid


def gateway_health(core, stage):
    cid = gateway_container(core, stage)
    status = core.run(["docker", "inspect", "-f", "{{.State.Health.Status}}", cid], timeout=20)
    if status != "healthy":
        raise DeploymentBlocked("GATEWAY_UNHEALTHY", "GoPay gateway is not healthy")


def backup_gateway_ledger(mount, backup_dir):
    """Online-consistent SQLite snapshot; never copy the live DB file while writing."""
    if mount.get("Destination") != "/data" or mount.get("Type") != "volume":
        raise DeploymentBlocked("LEDGER_MOUNT_INVALID", "Gateway has no expected durable ledger mount")
    source = Path(mount.get("Source", ""))
    live = source / "gateway.sqlite3"
    if source.is_symlink() or live.is_symlink() or not live.is_file():
        raise DeploymentBlocked("LEDGER_DATABASE_MISSING", "Expected persistent GoPay ledger database not found")
    destination = Path(backup_dir) / "gateway-ledger.sqlite3"
    descriptor = os.open(destination, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
    os.close(descriptor)
    try:
        with sqlite3.connect(f"file:{live}?mode=ro", uri=True, timeout=15) as db:
            with sqlite3.connect(str(destination), timeout=15) as backup:
                db.backup(backup, pages=100, sleep=0.1)
                if backup.execute("PRAGMA integrity_check").fetchone()[0] != "ok":
                    raise DeploymentBlocked("LEDGER_BACKUP_INVALID", "Gateway ledger backup failed integrity check")
    except Exception:
        destination.unlink(missing_ok=True)
        raise
    return str(destination)


def image_audience(raw, app_digest, gateway_digest):
    if not DIGEST.fullmatch(app_digest) or (gateway_digest != "-" and not DIGEST.fullmatch(gateway_digest)):
        raise DeploymentBlocked("IMAGE_INPUT_INVALID", "Exact image digests required; local builds are disabled")
    return raw.replace(" ", ":") + ":" + app_digest + ":" + gateway_digest


def pull_image(core, kind, digest, sha, credential):
    """Pull only from the fixed registry, with an ephemeral root-only login."""
    if kind not in IMAGE_REPOSITORIES or not DIGEST.fullmatch(digest):
        raise DeploymentBlocked("IMAGE_INPUT_INVALID", "Invalid image identity")
    if not credential or len(credential) > 4096 or any(c.isspace() for c in credential):
        raise DeploymentBlocked("IMAGE_INPUT_INVALID", "Invalid temporary registry credential")
    reference = IMAGE_REPOSITORIES[kind] + "@" + digest
    with tempfile.TemporaryDirectory(prefix="streetstore-registry-") as directory:
        docker = ["docker", "--config", directory]
        result = subprocess.run(docker + ["login", "ghcr.io", "-u", "Assyauq26", "--password-stdin"],
                                input=credential.encode(), stdout=subprocess.DEVNULL,
                                stderr=subprocess.DEVNULL, timeout=30)
        if result.returncode:
            raise DeploymentBlocked("IMAGE_AUTH_FAILED", "Registry login failed")
        try:
            core.run(docker + ["pull", "--platform", "linux/amd64", reference], timeout=900)
        except Exception:
            raise DeploymentBlocked("IMAGE_PULL_FAILED", "Pinned image pull failed") from None
    metadata = json.loads(core.run(["docker", "image", "inspect", reference], timeout=30))[0]
    if (metadata.get("Os") != "linux" or metadata.get("Architecture") != "amd64" or
            metadata.get("Config", {}).get("Labels", {}).get("org.opencontainers.image.revision") != sha):
        raise DeploymentBlocked("IMAGE_REVISION_MISMATCH", "Image does not match approved source/platform")
    return image_id(core, reference)


def main():
    raw = sys.stdin.readline(160).rstrip("\n")
    check = CHECK.fullmatch(raw)
    sha, expected = (None, check[1]) if check else parse_command(raw)
    token = sys.stdin.readline(12002).removesuffix("\n")
    app_digest = gateway_digest = credential = None
    audience = raw.replace(" ", ":")
    if not check:
        app_digest = sys.stdin.readline(80).removesuffix("\n")
        gateway_digest = sys.stdin.readline(80).removesuffix("\n")
        audience = image_audience(raw, app_digest, gateway_digest)
        credential = sys.stdin.readline(4098).removesuffix("\n")
    verify_workflow_token(token, audience)
    print("STREETSTORE27_DIAGNOSTICS_VERSION 1", flush=True)
    print("STREETSTORE27_IMAGE_TRANSPORT digest-v1", flush=True)
    phase("TARGET_VALIDATION")
    if (ROOT / "manager").is_symlink():
        raise DeploymentBlocked("MANAGER_DIRECTORY_INVALID", "Invalid manager directory")
    sys.path.insert(0, str(ROOT / "manager"))
    import core  # The installed/authorized store operations module.
    import updater

    with LOCK.open("a+") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        installed, state = required_target(core, expected)
        phase("RUNTIME_CONFIGURATION")
        before = core.read_json(core.COMPOSE)
        mode = checkout_mode(before)
        runtime_digest = hashlib.sha256((CONFIG / "runtime.env").read_bytes()).hexdigest()
        phase("APP_HEALTH")
        core.healthy()
        print("STREETSTORE27_HEALTH app=ok", flush=True)
        phase("PUBLIC_HEALTH")
        core.public_health(state)
        print("STREETSTORE27_HEALTH public=ok", flush=True)
        phase("PAYMENT_RUNTIME")
        runtime_fingerprint = check_gateway_from_app(core, mode)
        print("STREETSTORE27_HEALTH payment_runtime=ok", flush=True)
        print("STREETSTORE27_CHECKOUT_PRESERVED " + mode, flush=True)
        if check:
            phase("GATEWAY_HEALTH")
            cid = core.run(["docker", "ps", "-q", "--filter",
                            "label=com.docker.compose.project=streetstore27-gopay",
                            "--filter", "label=com.docker.compose.service=streetstore-gopay"])
            if not cid or core.run(["docker", "inspect", "-f", "{{.State.Health.Status}}", cid]) != "healthy":
                raise DeploymentBlocked("GATEWAY_UNHEALTHY", "Existing GoPay gateway is unavailable")
            print("STREETSTORE27_HEALTH gateway=ok", flush=True)
            phase("DISK_CHECK")
            report_disk_space()
            phase("DOCKER_USAGE")
            report_docker_usage(core)
            print("STREETSTORE27_PREFLIGHT_SUCCESS " + expected, flush=True)
            return
        phase("DISK_CHECK")
        if report_disk_space() < MINIMUM_FREE_BYTES:
            raise DeploymentBlocked("DISK_FREE_BELOW_MINIMUM", "Less than 6 GiB free on store filesystem")
        phase("SOURCE_CHECKOUT")
        stage, paths = source_for(core, sha, expected)
        phase("MIGRATION_VERSION_CHECK")
        if core.inventory(stage) != installed["migrations"]:
            raise DeploymentBlocked("MIGRATION_INVENTORY_CHANGED", "Migration inventory differs; no automatic schema changes allowed")
        if (stage / "VERSION").read_text().strip() != installed["version"]:
            raise DeploymentBlocked("PRODUCT_VERSION_CHANGED", "Installed product version differs; review required")
        phase("ROLLBACK_IMAGE_CHECK")
        assert_config_unchanged(core, before, runtime_digest)
        if "app" not in before.get("services", {}):
            raise DeploymentBlocked("APP_SERVICE_MISSING", "Unexpected existing app Compose service")
        old_image = before["services"]["app"].get("image")
        if not old_image:
            raise DeploymentBlocked("APP_ROLLBACK_IMAGE_MISSING", "Unable to identify app rollback image")
        core.run(["docker", "image", "inspect", old_image], timeout=30)
        phase("GATEWAY_LEDGER_CHECK")
        gateway_health(core, stage)
        old_gateway_cid = gateway_container(core, stage)
        old_gateway_image = core.run(["docker", "inspect", "-f", "{{.Image}}", old_gateway_cid], timeout=20)
        # This identity check protects the persistent SQLite ledger from accidental replacement.
        mounts = json.loads(core.run(["docker", "inspect", "-f", "{{json .Mounts}}", old_gateway_cid], timeout=20))
        ledger_mounts = [m for m in mounts if m.get("Destination") == "/data" and m.get("Type") == "volume"]
        if len(ledger_mounts) != 1:
            raise DeploymentBlocked("LEDGER_MOUNT_INVALID", "GoPay SQLite ledger volume is missing or ambiguous")

        changed_gateway = gateway_changed(paths)
        changed_app = app_changed(paths)
        require_gateway_maintenance(mode, changed_gateway)
        if not changed_app and not changed_gateway:
            raise DeploymentBlocked("NO_DEPLOYABLE_CHANGES", "No deployable changes")
        old_app_id = image_id(core, old_image)
        core.run(["docker", "image", "tag", old_app_id, "single-store-app:rollback-gh-" + expected[:12]], timeout=30)
        rollback_gateway = "streetstore27-gopay:rollback-" + expected[:12]
        next_gateway = "streetstore27-gopay:gh-" + sha[:12]
        rollback_override = stage / "compose.gateway.rollback.json"
        candidate_override = stage / "compose.gateway.next.json"
        if changed_gateway:
            phase("GATEWAY_IMAGE_PULL")
            gateway_image = pull_image(core, "gateway", gateway_digest, sha, credential)
            core.run(["docker", "image", "tag", old_gateway_image, rollback_gateway], timeout=30)
            core.run(["docker", "image", "tag", gateway_image, next_gateway], timeout=30)
            core.atomic_json(rollback_override, {"services": {GATEWAY_SERVICE: {"image": rollback_gateway}}})
            core.atomic_json(candidate_override, {"services": {GATEWAY_SERVICE: {"image": next_gateway}}})

        next_app = copy.deepcopy(before)
        next_app_id = old_app_id
        if changed_app:
            phase("APP_IMAGE_PULL")
            app_tag = "single-store-app:streetstore-gh-" + sha[:12]
            next_app_id = pull_image(core, "app", app_digest, sha, credential)
            core.run(["docker", "image", "tag", next_app_id, app_tag], timeout=30)
            next_app["services"]["app"].pop("build", None)
            next_app["services"]["app"]["image"] = next_app_id
        runtime = next_app["services"]["app"].setdefault("environment", {})
        if not isinstance(runtime, dict):
            raise DeploymentBlocked("APP_ENV_LAYOUT_INVALID", "Unexpected application environment layout")
        runtime.update(STORE_BUILD_SHA=sha, STORE_UPDATE_CHANNEL="streetstore-gh-approved",
                       STORE_INSTALLED_VERSION=installed["version"])
        if checkout_mode(next_app) != mode:
            raise DeploymentBlocked("CHECKOUT_MODE_CHANGED", "Checkout mode cannot change during deployment")
        phase("SOURCE_INTEGRITY")
        baseline_path = Path(core.read_json(CONFIG / "updater/config.json")["baseline"])
        old_baseline = core.read_json(baseline_path)
        tracked = core.run(["git", "-C", stage, "ls-files", "app"]).splitlines()
        next_baseline = {"root": str(stage), "files": {
            p: hashlib.sha256((stage / p).read_bytes()).hexdigest() for p in tracked
        }}
        with subprocess.Popen(["git", "-C", stage, "archive", sha], stdout=subprocess.PIPE) as archive:
            artifact = hashlib.file_digest(archive.stdout, "sha256").hexdigest()
            if archive.wait() != 0:
                raise DeploymentBlocked("SOURCE_ARCHIVE_HASH_FAILED", "Failed to hash the exact source archive")

        # Backup + scratch database restore before any service switch.
        phase("BACKUP_RESTORE_VERIFICATION")
        backup = updater.backup()
        updater.verify_backup(backup)
        core.atomic_json(Path(backup) / "compose.app.rollback.json", before)
        ledger_snapshot = backup_gateway_ledger(ledger_mounts[0], backup)
        # Revalidate after the build and online backup, before service replacement.
        phase("PRE_CUTOVER_CHECK")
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
            phase("CUTOVER")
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
            phase("POST_CUTOVER_CHECK")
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
        except Exception as exc:
            print("STREETSTORE27_CUTOVER_REASON " + failure_code(exc), file=sys.stderr, flush=True)
            phase("ROLLBACK")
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
        # Emit a static guard code only; the preceding phase narrows unclassified errors.
        print("STREETSTORE27_DEPLOY_REASON " + failure_code(exc), file=sys.stderr, flush=True)
        print("STREETSTORE27_DEPLOY_BLOCKED: " + type(exc).__name__, file=sys.stderr)
        sys.exit(1)

