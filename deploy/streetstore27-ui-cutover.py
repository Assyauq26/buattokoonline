#!/usr/bin/env python3
"""One-tenant UI-only candidate deployment. No new seller installation or DB migration.

Run on the existing authorized StreetStore27 VPS:
  sudo python3 streetstore27-ui-cutover.py <exact-reviewed-commit-sha>

Builds a distinct Docker image first. Backs up & verifies the live store before
switching ONLY the app service. Rolls back compose/image on failed health.
"""
import copy
import fcntl
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import socket
import sys
import time

sys.path.insert(0, "/opt/single-store/manager")
import core
import updater

HOST = "VM-0-17-ubuntu"
DOMAIN = "streetstore27.id"
BASE_SHA = "df5714d473e54318f52908327acb862592b0b649"
REPOSITORY = "https://github.com/Assyauq26/buattokoonline.git"
BRANCH = "fix/admin-control-contrast-20261214"
ALLOWED_CHANGES = {
    ".github/workflows/admin-ui-nonbrowser-verify.yml",
    ".github/workflows/management.yml",
    "tests/promotions_release_test.py",
    "tests/promotions_transition_test.py",
    "app/src/app/admin/orders/orders.css",
    "app/src/app/admin/orders/simple.css",
    "app/src/app/globals.css",
    "app/src/components/admin/admin-nav.css",
    "app/src/components/admin/product-bulk-editor.tsx",
    "app/src/components/admin/product-editor.tsx",
    "app/src/components/admin/promotion-flash-workspace.tsx",
    "app/src/components/admin/promotion-voucher-workspace.tsx",
    "app/src/components/admin/promotions.css",
    "app/src/components/admin/settings.css",
    "app/src/components/admin/variation-sku-grid.tsx",
    "app/src/components/ui/rupiah-input.tsx",
    "app/src/lib/rupiah-amount.ts",
    "app/tests/unit/rupiah-input.test.ts",
    "app/tests/database/rupiah-amount-persistence.test.ts",
    "app/tests/database/blu-checkout.test.ts",
    "app/tests/database/payment-evidence.test.ts",
    "app/tests/database-target.ts",
    "deploy/streetstore27-ui-cutover.py",
    "docs/assets/updater-readiness/hubify-ui-fixes-live.json",
    "docs/dark-jeans-ui-fixes-20261212.md",
    "docs/dark-jeans-v193-ui-review.md",
    "tests/hubify_ui_data_guard.py",
    "tests/hubify_ui_pilot_http.py",
}


def require_target():
    if os.geteuid() != 0 or socket.gethostname() != HOST:
        raise RuntimeError("Refusing deploy: authorized StreetStore27 VPS/root required")
    if not (core.CONFIG / "installed").exists():
        raise RuntimeError("Refusing deploy: existing installed store not found")
    state = core.read_json(core.STATE)
    if state.get("domain") != DOMAIN or state.get("local_test"):
        raise RuntimeError("Refusing deploy: store identity mismatch")
    lines = (core.CONFIG / "runtime.env").read_text(encoding="utf8").splitlines()
    if "APP_ORIGIN=https://" + DOMAIN not in lines:
        raise RuntimeError("Refusing deploy: APP_ORIGIN mismatch")
    old = core.read_json(core.CONFIG / "version.json")
    if old.get("version") != "1.9.3" or old.get("source_sha") != BASE_SHA:
        raise RuntimeError("Refusing deploy: unexpected current version/SHA")
    return old, state


def source_checkout(sha):
    location = core.ROOT / "development-sources" / ("streetstore-ui-" + sha[:12])
    location.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
    if location.is_symlink():
        raise RuntimeError("Refusing deploy: source path is a symlink")
    if not location.exists():
        core.run([
            "git", "clone", "--depth", "100", "--filter=blob:none",
            "--branch", BRANCH, REPOSITORY, location
        ], timeout=300)
    remote = core.run(["git", "-C", location, "remote", "get-url", "origin"])
    if remote != REPOSITORY:
        raise RuntimeError("Refusing deploy: repository remote mismatch")
    core.run(["git", "-C", location, "fetch", "--depth", "100", "origin", sha], timeout=300)
    core.run(["git", "-C", location, "checkout", "--detach", sha], timeout=45)
    if core.run(["git", "-C", location, "rev-parse", "HEAD"]) != sha:
        raise RuntimeError("Refusing deploy: target SHA mismatch")
    core.run(["git", "-C", location, "fetch", "--depth", "100", "origin", BASE_SHA], timeout=300)
    core.run(["git", "-C", location, "merge-base", "--is-ancestor", BASE_SHA, sha])
    changed = set(core.run([
        "git", "-C", location, "diff", "--name-only", BASE_SHA, sha
    ]).splitlines())
    if not changed or changed - ALLOWED_CHANGES:
        raise RuntimeError("Refusing deploy: unreviewed files in candidate")
    if (location / "VERSION").read_text().strip() != "1.9.3":
        raise RuntimeError("Refusing deploy: stable version changed")
    return location


def main():
    if len(sys.argv) != 2 or not re.fullmatch(r"[a-f0-9]{40}", sys.argv[1]):
        raise RuntimeError("Supply exact 40-character commit SHA")
    sha = sys.argv[1]
    old_version, state = require_target()

    # Share the same operation lock as the official updater; don't overlap.
    lock_path = Path("/run/single-store-operation.lock")
    with lock_path.open("a+") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        if shutil.disk_usage("/opt").free < 6 * 1024**3:
            raise RuntimeError("Insufficient free disk space: require 6 GiB")
        stage = source_checkout(sha)
        if core.inventory(stage) != old_version.get("migrations"):
            raise RuntimeError("Schema/migration inventory changed; refusing deploy")

        previous = core.read_json(core.COMPOSE)
        if not isinstance(previous.get("services", {}).get("app"), dict):
            raise RuntimeError("Unexpected Compose app service")
        old_image = previous["services"]["app"].get("image")
        if not old_image:
            raise RuntimeError("Old application image not defined")
        core.run(["docker", "image", "inspect", old_image], timeout=20)

        candidate = copy.deepcopy(previous)
        candidate["services"]["app"]["build"] = {
            "context": str(stage / "app"), "target": "runtime"
        }
        candidate["services"]["app"]["image"] = "single-store-app:streetstore-ui-" + sha[:12]
        runtime = candidate["services"]["app"].setdefault("environment", {})
        if not isinstance(runtime, dict):
            raise RuntimeError("Unexpected Compose environment format")
        runtime.update(
            STORE_INSTALLED_VERSION="1.9.3",
            STORE_UPDATE_CHANNEL="client-ui-hotfix",
            STORE_BUILD_SHA=sha,
        )
        candidate_file = stage / "compose.client-ui.json"
        core.atomic_json(candidate_file, candidate)
        print("Building UI-only candidate", sha, flush=True)
        os.environ["DOCKER_BUILDKIT"] = "0"
        core.run([
            "docker", "build", "--force-rm", "--memory", "1792m",
            "--memory-swap", "3072m", "--cpu-period", "100000", "--cpu-quota", "100000",
            "--target", "runtime", "-t", candidate["services"]["app"]["image"], str(stage / "app"),
        ], timeout=2400, capture=False)
        print("Build passed. Backing up original store.", flush=True)
        backup = updater.backup()
        updater.verify_backup(backup)
        print("Backup and scratch restore verified.", flush=True)
        journal_file = core.CONFIG / "streetstore-ui-cutover.json"
        baseline_file = Path(core.read_json(core.CONFIG / "updater/config.json")["baseline"])
        old_baseline = core.read_json(baseline_file)
        journal = {
            "sha": sha,
            "previous": old_version,
            "old_compose": previous,
            "backup": backup,
            "status": "prepared",
            "created_at": int(time.time()),
            "baseline_file": str(baseline_file),
            "old_baseline": old_baseline,
        }
        core.atomic_json(journal_file, journal)

        try:
            journal["status"] = "deploying"
            core.atomic_json(journal_file, journal)
            core.atomic_json(core.COMPOSE, candidate)
            core.dc([
                "up", "-d", "--no-deps", "--no-build", "--wait",
                "--wait-timeout", "90", "app",
            ], timeout=180)
            core.healthy()
            core.public_health(state)
            image_id = core.run(["docker", "image", "inspect", candidate["services"]["app"]["image"], "--format", "{{.Id}}"])
            if core.run(["docker", "inspect", core.dc(["ps", "-q", "app"]), "--format", "{{.Image}}"] ) != image_id:
                raise RuntimeError("Active image mismatch")
            names = core.run(["git", "-C", stage, "ls-files"]).splitlines()
            files = {name: hashlib.sha256((stage / name).read_bytes()).hexdigest()
                     for name in names if name.startswith("app/")}
            core.atomic_json(baseline_file, {"root": str(stage), "files": files})
            core.atomic_json(
                core.CONFIG / "version.json",
                {**old_version, "source_sha": sha, "channel": "client-ui-hotfix", "image_digest": image_id},
            )
            journal["status"] = "complete"
            core.atomic_json(journal_file, journal)
            print("STREETSTORE27_UI_LIVE", sha, flush=True)
            print("Backup:", backup, flush=True)
        except Exception:
            core.atomic_json(core.COMPOSE, previous)
            core.atomic_json(core.CONFIG / "version.json", old_version)
            core.atomic_json(baseline_file, old_baseline)
            try:
                core.dc([
                    "up", "-d", "--no-deps", "--no-build", "--wait",
                    "--wait-timeout", "90", "app",
                ], timeout=180)
                core.healthy()
                journal["status"] = "rolled-back"
                core.atomic_json(journal_file, journal)
            except Exception:
                journal["status"] = "rollback-needs-operator"
                core.atomic_json(journal_file, journal)
            raise


if __name__ == "__main__":
    try:
        main()
    except Exception as error:
        # Don't print secrets, env files, or raw subprocess output.
        print("UI cutover blocked:", type(error).__name__, str(error), file=sys.stderr)
        sys.exit(1)
