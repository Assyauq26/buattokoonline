#!/usr/bin/env python3
"""Root-only, single-tenant deployment executor for an approved GitHub Actions SSH key.

Install outside the Git checkout as /usr/local/sbin/streetstore27-gh-deploy.
The restricted SSH wrapper passes *one* command via stdin, never a shell.
App + optional GoPay gateway code cutover only. Schema changes require a
separately reviewed migration process; no automatic DB migrations or data reset.
"""
import copy
import fcntl
import json
import os
from pathlib import Path
import re
import shutil
import socket
import sqlite3
import sys
import time

REPOSITORY = "https://github.com/Assyauq26/buattokoonline.git"
DOMAIN = "streetstore27.id"
HOSTNAME = "VM-0-17-ubuntu"
ROOT = Path("/opt/single-store")
CONFIG = Path("/etc/single-store")
LOCK = Path("/run/single-store-operation.lock")
COMMAND = re.compile(r"deploy ([0-9a-f]{40}) ([0-9a-f]{40})\Z")
GATEWAY_COMPOSE = "deploy/streetstore27-gopay/compose.yaml"
GATEWAY_SERVICE = "streetstore-gopay"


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
    core.run(["git", "-C", stage, "checkout", "--detach", "--force", sha], timeout=120)
    if core.run(["git", "-C", stage, "rev-parse", "HEAD"]) != sha:
        raise RuntimeError("Candidate SHA verification failed")
    core.run(["git", "-C", stage, "merge-base", "--is-ancestor", expected, sha], timeout=30)
    paths = set(core.run(["git", "-C", stage, "diff", "--name-only", expected, sha]).splitlines())
    if not paths:
        raise RuntimeError("Candidate contains no changes")
    if any(p.startswith("installer/") or p == "deploy/compose.yaml" or
           p == GATEWAY_COMPOSE or p.startswith("app/prisma/") for p in paths):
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
    sha, expected = parse_command(raw)
    if (ROOT / "manager").is_symlink():
        raise RuntimeError("Invalid manager directory")
    sys.path.insert(0, str(ROOT / "manager"))
    import core  # The installed/authorized store operations module.
    import updater

    installed, state = required_target(core, expected)
    with LOCK.open("a+") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        if shutil.disk_usage(ROOT).free < 6 * 1024**3:
            raise RuntimeError("Less than 6 GiB free on store filesystem")
        stage, paths = source_for(core, sha, expected)
        if core.inventory(stage) != installed["migrations"]:
            raise RuntimeError("Migration inventory differs; no automatic schema changes allowed")
        if (stage / "VERSION").read_text().strip() != installed["version"]:
            raise RuntimeError("Installed product version differs; review required")
        before = core.read_json(core.COMPOSE)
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
        next_app["services"]["app"]["build"] = {"context": str(stage / "app"), "target": "runtime"}
        next_app["services"]["app"]["image"] = "single-store-app:streetstore-gh-" + sha[:12]
        runtime = next_app["services"]["app"].setdefault("environment", {})
        if not isinstance(runtime, dict):
            raise RuntimeError("Unexpected application environment layout")
        runtime.update(STORE_BUILD_SHA=sha, STORE_UPDATE_CHANNEL="streetstore-gh-approved",
                       STORE_INSTALLED_VERSION=installed["version"])
        candidate_file = stage / "compose.app.next.json"
        core.atomic_json(candidate_file, next_app)
        core.dc(["build", "app"], file=candidate_file, timeout=2400)

        # Backup + scratch database restore before any service switch.
        backup = updater.backup()
        updater.verify_backup(backup)
        ledger_snapshot = backup_gateway_ledger(ledger_mounts[0], backup)
        journal_path = CONFIG / "streetstore-gh-deployment.json"
        journal = {"target_sha": sha, "previous": installed, "old_compose": before,
                   "backup": backup, "gateway_ledger_backup": ledger_snapshot,
                   "gateway_changed": changed_gateway,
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
            core.atomic_json(CONFIG / "version.json",
                             {**installed, "source_sha": sha, "channel": "streetstore-gh-approved"})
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
                core.atomic_json(CONFIG / "version.json", installed)
            except Exception:
                restored = False
            journal["status"] = "rolled-back" if restored else "rollback-needs-operator"
            core.atomic_json(journal_path, journal)
            if restored:
                raise RuntimeError("Cutover failed; previous app/gateway image restored, ledger preserved")
            raise RuntimeError("Cutover failed; rollback needs operator, do not run further deployments")


if __name__ == "__main__":
    try:
        main()
    except Exception as exc:
        # Don't print provider responses, secrets, SSH command, or root-only logs.
        print("STREETSTORE27_DEPLOY_BLOCKED: " + type(exc).__name__, file=sys.stderr)
        sys.exit(1)
