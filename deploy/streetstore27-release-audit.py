#!/usr/bin/env python3
"""Read-only runtime metadata. Pipe over pinned SSH to sudo python3 -.

No install/restart/pull/migration, customer queries, environment dump or raw errors.
The private session/status endpoint is a status probe, not a send/auth operation.
"""
import datetime
import json
from pathlib import Path
import shutil
import socket
import subprocess

PROJECTS = ("single-store", "streetstore27-openwa", "streetstore27-gopay")
SOURCE_FILES = {
    "app": ("src/modules/checkout/checkout.service.ts", "src/modules/checkout/whatsapp-confirmation.ts",
            "src/modules/payments/streetstore-gopay/service.ts", "src/modules/shipping/jnt-fulfillment.service.ts", "prisma/schema.prisma"),
    "streetstore-openwa": ("service.mjs", "worker.mjs"),
}
INSTALLED_FIELDS = ("source_sha", "version", "image_digest", "channel", "deployment_kind")
MIGRATION_QUERY = '''BEGIN READ ONLY;
SELECT migration_name, checksum, finished_at IS NOT NULL, rolled_back_at IS NOT NULL
FROM "_prisma_migrations" ORDER BY migration_name;
COMMIT;'''
CAPABILITY_PROBE = r'''
const fs=require('fs');
(async()=>{
 const token=fs.readFileSync('/run/store-whatsapp-token','utf8').trim();
 const response=await fetch('http://streetstore-openwa:8091/session/status',{
  method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+token},
  body:'{}',signal:AbortSignal.timeout(12000)});
 if(!response.ok)process.exit(2);
 const s=await response.json();
 console.log(JSON.stringify({status:s.status,paired_identity_matches:!!s.phone&&s.phone===s.expectedPhone,
  recoveryCheckoutVersion:s.recoveryCheckoutVersion,commerceVerificationVersion:s.commerceVerificationVersion,
  refundLinkVersion:s.refundLinkVersion,orderCodeVersion:s.orderCodeVersion}));
})().catch(()=>process.exit(3));
'''


def command(args):
    try:
        result = subprocess.run(args, capture_output=True, text=True, timeout=30)
        return result.stdout if result.returncode == 0 else None
    except (OSError, subprocess.TimeoutExpired):
        return None


def json_value(raw, fallback=None):
    try:
        return json.loads(raw) if raw is not None else fallback
    except (TypeError, ValueError):
        return fallback


def read_json(path):
    try:
        return json_value(Path(path).read_text())
    except OSError:
        return None


def project_container(container, image, project):
    """Explicit projection: never return Docker's Config/Env or arbitrary labels."""
    config, state = container.get("Config", {}), container.get("State", {})
    labels = image.get("Config", {}).get("Labels") or {}
    item = {
        "id": container["Id"][:12], "name": container["Name"].lstrip("/"),
        "project": project, "service": (config.get("Labels") or {}).get("com.docker.compose.service"),
        "image_reference": config.get("Image"), "image_id": container["Image"],
        "repo_digests": image.get("RepoDigests") or [],
        "source_revision": labels.get("org.opencontainers.image.revision"),
        "running": state.get("Running"), "health": state.get("Health", {}).get("Status"),
        "started_at": state.get("StartedAt"),
        "mounts": [{"type": m["Type"], "destination": m["Destination"], "name": m.get("Name")}
                   for m in container.get("Mounts", [])],
    }
    if item["service"] == "app":
        env = dict(line.split("=", 1) for line in config.get("Env", []) if "=" in line)
        item.update(app_origin=env.get("APP_ORIGIN"),
                    refund_key_configured=bool(env.get("ORDER_DATA_ENCRYPTION_KEY") or env.get("JNT_INTEGRATION_ENCRYPTION_KEY")),
                    guest_checkout_enabled=env.get("STORE_WHATSAPP_RECOVERY_CHECKOUT_ENABLED") == "1",
                    jnt_production_cod_approved=env.get("JNT_PRODUCTION_COD_APPROVED") == "1")
    return item


def audit():
    installed = read_json("/etc/single-store/version.json")
    result = {"audit_version": 1, "observed_at_utc": datetime.datetime.now(datetime.timezone.utc).isoformat(),
              "hostname": socket.gethostname(), "read_only": True,
              "installed": {k: installed[k] for k in INSTALLED_FIELDS if k in installed} if isinstance(installed, dict) else None,
              "declared_migrations": installed.get("migrations") if isinstance(installed, dict) else None,
              "containers": []}
    for project in PROJECTS:
        ids = (command(["docker", "ps", "-aq", "--filter", "label=com.docker.compose.project=" + project]) or "").split()
        for cid in ids:
            values = json_value(command(["docker", "inspect", cid]), [])
            if len(values) != 1:
                continue
            container = values[0]
            images = json_value(command(["docker", "image", "inspect", container["Image"]]), [])
            item = project_container(container, images[0] if images else {}, project)
            if item["service"] in SOURCE_FILES:
                files = SOURCE_FILES[item["service"]]
                directory = "/app/" if item["service"] == "app" else "/service/"
                probe = "const fs=require('fs'),c=require('crypto');const files=" + json.dumps(files) + ";console.log(JSON.stringify(Object.fromEntries(files.map(p=>[p,c.createHash('sha256').update(fs.readFileSync(" + json.dumps(directory) + "+p)).digest('hex')]))))"
                item["source_hashes"] = json_value(command(["docker", "exec", cid, "node", "-e", probe]), {})
            if item["service"] == "app":
                item["openwa_capabilities"] = json_value(command(["docker", "exec", cid, "node", "-e", CAPABILITY_PROBE]), {"probe": "unavailable"})
            if item["service"] == "db":
                rows = command(["docker", "exec", cid, "psql", "-X", "--no-password", "-U", "postgres", "-d", "store",
                                "-At", "-F", "\t", "-v", "ON_ERROR_STOP=1", "-c", MIGRATION_QUERY])
                item["migration_ledger_readable"] = rows is not None
                item["migration_ledger"] = [dict(zip(("name", "checksum", "finished", "rolled_back"), row.split("\t")))
                                            for row in (rows or "").splitlines() if "\t" in row]
            result["containers"].append(item)
    usage = shutil.disk_usage("/opt/single-store")
    result["filesystem"] = {"free_mib": usage.free // 1048576, "total_mib": usage.total // 1048576}
    return result


if __name__ == "__main__":
    try:
        print(json.dumps(audit(), indent=2))
    except Exception:
        raise SystemExit("Release audit unavailable; no raw diagnostics emitted") from None
