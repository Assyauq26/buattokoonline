#!/usr/bin/env python3
"""Offline approval packet; never connects to a VPS or executes a release.

This validates consistency, not authorization. Re-read GitHub CI, OCI metadata
and runtime identity before a separately approved operator migration/cutover.
"""
import argparse
import datetime
import hashlib
import json
from pathlib import Path
import re
import subprocess

ROOT = Path(__file__).resolve().parents[1]
SOURCE = "307b8d2f4024597a5ad35df90a6a4693a85aecbc"
CURRENT = "edae42a1ca74fad2783521ec6feadc40a3fc724d"
MIGRATION = "20261229100000_refund_guest_access"
CONTROLLER_FILES = ("deploy/streetstore27-gh-deploy.py", ".github/workflows/deploy-streetstore27.yml", ".github/workflows/commerce-images.yml")
IMAGE_KINDS = ("app", "tools", "openwa")
RUNTIME_FILES = {
    "app": ("src/modules/checkout/checkout.service.ts", "src/modules/checkout/whatsapp-confirmation.ts",
            "src/modules/payments/streetstore-gopay/service.ts", "src/modules/shipping/jnt-fulfillment.service.ts", "prisma/schema.prisma"),
    "streetstore-openwa": ("service.mjs", "worker.mjs"),
}


class InvalidPlan(ValueError):
    pass


def require(value, code):
    if not value:
        raise InvalidPlan(code)


def git(*args):
    result = subprocess.run(["git", "-C", str(ROOT), *args], capture_output=True, timeout=30)
    require(result.returncode == 0, "GIT_IDENTITY_UNAVAILABLE")
    return result.stdout


def migration_inventory(ref):
    names = git("ls-tree", "-r", "--name-only", ref, "app/prisma/migrations").decode().splitlines()
    return {p.split("/")[-2]: hashlib.sha256(git("show", ref + ":" + p)).hexdigest()
            for p in names if p.endswith("/migration.sql")}


def validate_runtime(audit, inventory):
    require(audit.get("audit_version") == 1 and audit.get("read_only") is True, "AUDIT_FORMAT")
    require(audit.get("hostname") == "VM-0-17-ubuntu", "HOST_MISMATCH")
    installed = audit.get("installed") or {}
    require(installed.get("source_sha") == CURRENT, "RUNTIME_BASE_CHANGED")
    containers = audit.get("containers", [])
    def service(name):
        found = [c for c in containers if c.get("service") == name]
        require(len(found) == 1, "SERVICE_IDENTITY")
        return found[0]
    app, db, wa, gateway = (service(s) for s in ("app", "db", "streetstore-openwa", "streetstore-gopay"))
    for c in (app, db, wa, gateway):
        require(c.get("running") is True and c.get("health") == "healthy", "SERVICE_UNHEALTHY")
    require(app.get("source_revision") == wa.get("source_revision") == CURRENT, "IMAGE_SOURCE_DRIFT")
    require(app.get("image_id") == installed.get("image_digest"), "APP_IMAGE_DRIFT")
    require(app.get("app_origin") == "https://streetstore27.id", "ORIGIN_MISMATCH")
    require(app.get("refund_key_configured") is True, "REFUND_KEY_UNAVAILABLE")
    require(db.get("migration_ledger_readable") is True, "LEDGER_UNAVAILABLE")
    ledger = db.get("migration_ledger", [])
    require(bool(ledger) and all(r["finished"] == "t" and r["rolled_back"] == "f" for r in ledger), "MIGRATION_UNFINISHED")
    applied = {r["name"]: r["checksum"] for r in ledger}
    require(len(applied) == len(ledger), "MIGRATION_DUPLICATE")
    require(applied == audit.get("declared_migrations"), "INSTALLED_LEDGER_DRIFT")
    require(all(inventory.get(name) == checksum for name, checksum in applied.items()), "HISTORICAL_MIGRATION_CHANGED")
    require(set(inventory) - set(applied) == {MIGRATION}, "UNEXPECTED_PENDING_MIGRATIONS")
    require(max(applied) < MIGRATION, "MIGRATION_ORDER")
    capabilities = app.get("openwa_capabilities") or {}
    require(capabilities.get("status") == "ready" and capabilities.get("paired_identity_matches") is True, "WA_IDENTITY_UNAVAILABLE")
    return {"applied_count": len(applied), "pending": [{"name": MIGRATION, "checksum": inventory[MIGRATION]}],
            "gateway_container_preserve": gateway["id"], "gateway_image_preserve": gateway["image_id"],
            "old_app": app["image_reference"], "old_openwa": wa["image_reference"],
            "jnt_production_cod_approved": app.get("jnt_production_cod_approved") is True}


def validate_images(records, candidate):
    require(isinstance(records, list) and len(records) == 3, "IMAGE_SET")
    images = {}
    for r in records:
        kind = r.get("kind")
        require(kind in IMAGE_KINDS and kind not in images, "IMAGE_KIND")
        require(r.get("source_sha") == candidate and r.get("deployed") is False, "IMAGE_SOURCE")
        image = r.get("image", "")
        require(isinstance(image, str) and re.fullmatch(r"ghcr\.io/assyauq26/streetstore27-" + kind + r"@sha256:[a-f0-9]{64}", image), "IMAGE_REFERENCE")
        images[kind] = image
    return images


def make_plan(audit, candidate, inventory, records=None, ci=None, now=None):
    require(bool(re.fullmatch(r"[a-f0-9]{40}", candidate)), "CANDIDATE_SHA")
    runtime = validate_runtime(audit, inventory)
    blockers = ["PRODUCTION_APPROVAL_REQUIRED", "FRESH_BACKUP_AND_RESTORE_REHEARSAL_REQUIRED"]
    if audit["filesystem"]["free_mib"] < 6144:
        blockers.append("DISK_BELOW_6144_MIB")
    observed = datetime.datetime.fromisoformat(audit["observed_at_utc"])
    now = now or datetime.datetime.now(datetime.timezone.utc)
    if not observed.tzinfo or not datetime.timedelta(0) <= now - observed <= datetime.timedelta(hours=24):
        blockers.append("RUNTIME_AUDIT_STALE")
    images = validate_images(records, candidate) if records is not None else None
    if images is None:
        blockers.append("CANDIDATE_IMAGES_NOT_RECORDED")
    if not ci or ci.get("head_sha") != candidate or ci.get("status") != "completed" or ci.get("conclusion") != "success" or ci.get("workflow") != "management.yml":
        blockers.append("EXACT_SHA_CI_NOT_RECORDED")
    return {"candidate_sha": candidate, "application_sha": candidate, "openwa_sha": candidate,
            "source_feature_sha": SOURCE, "runtime_base_sha": CURRENT, "runtime_observed_at": audit["observed_at_utc"],
            "runtime": runtime, "images": images, "ci": ci, "blockers": blockers,
            "production_authorized": False, "deployed": False,
            "deployment_path": "separately approved operator migration using pinned tools image; app-only controller remains blocked",
            "order": ["capacity and fresh read-only preflight", "backup and isolated restore rehearsal", "one additive migration", "OpenWA+worker same persistent volume", "application", "metadata only after health/identity checks"],
            "rollback": "forward fix with ST/COD support; keep additive schema and current WA/GoPay ledgers; never restore transactional data"}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--audit", type=Path, required=True)
    parser.add_argument("--candidate-sha", required=True)
    parser.add_argument("--controller-sha", required=True)
    parser.add_argument("--images", type=Path, help="JSON list of the three commerce-image.json records")
    parser.add_argument("--ci", type=Path, help="Safe exact-SHA workflow metadata, not a deployment authorization")
    args = parser.parse_args()
    candidate = args.candidate_sha
    require(bool(re.fullmatch(r"[a-f0-9]{40}", args.controller_sha)), "CONTROLLER_SHA")
    for parent in (SOURCE, CURRENT, args.controller_sha):
        git("merge-base", "--is-ancestor", parent, candidate)
    require(not git("diff", SOURCE, candidate, "--", "app", "deploy/streetstore27-openwa"), "FEATURE_SOURCE_DRIFT")
    require(not git("diff", args.controller_sha, candidate, "--", *CONTROLLER_FILES), "CONTROLLER_GUARD_DRIFT")
    require(not git("diff", CURRENT, candidate, "--", "deploy/streetstore27-gopay", "deploy/compose.yaml"), "GATEWAY_OR_INFRA_DRIFT")
    load = lambda p: json.loads(p.read_text(encoding="utf-8-sig")) if p else None
    audit = load(args.audit)
    for service, prefix in (("app", "app/"), ("streetstore-openwa", "deploy/streetstore27-openwa/")):
        container = next(c for c in audit["containers"] if c["service"] == service)
        hashes = container.get("source_hashes") or {}
        require(set(hashes) == set(RUNTIME_FILES[service]) and all(hashlib.sha256(git("show", CURRENT + ":" + prefix + path)).hexdigest() == value
                                    for path, value in hashes.items()), "RUNTIME_FILE_SOURCE_DRIFT")
    print(json.dumps(make_plan(audit, candidate, migration_inventory(candidate), load(args.images), load(args.ci)), indent=2))


if __name__ == "__main__":
    try:
        main()
    except (InvalidPlan, OSError, ValueError, subprocess.TimeoutExpired):
        raise SystemExit("Release plan rejected; inspect only the supplied metadata and pinned refs") from None
