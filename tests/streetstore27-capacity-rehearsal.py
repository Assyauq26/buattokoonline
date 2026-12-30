#!/usr/bin/env python3
"""Synthetic recovery rehearsal, only on a disposable GitHub-hosted runner.

Never accepts a host, image, DB URL, volume or backup path from the caller.
No production credential, production backup, WA pairing, carrier or payment IO.
"""
import hashlib
import json
import os
from pathlib import Path
import subprocess
import tempfile
import time
import uuid

BASE = "edae42a1ca74fad2783521ec6feadc40a3fc724d"
TARGET = "d234ff6489856b9836fe4088e2a7359a487f23be"
IMAGES = {
    "baseline_app": "ghcr.io/assyauq26/streetstore27-app@sha256:5bbe38510fa192af2a937d03f5d3c2ef9b51a7cc165d9905cfcb4e02f9fc516f",
    "baseline_tools": "ghcr.io/assyauq26/streetstore27-tools@sha256:43e94d162fea2536cb337642ae6b6ebebbdbb0d913db97c55d40bf2264b0ae6d",
    "candidate_app": "ghcr.io/assyauq26/streetstore27-app@sha256:65c42ee644ef59ba5d07156ab040986c0bfbb645995fd8588c50c5b4b75a1e91",
    "candidate_tools": "ghcr.io/assyauq26/streetstore27-tools@sha256:5a6cb2e2bce1b05c8e83e35be1f7ea4477b172a71bfdf2aad8b42a72bf77e375",
    "postgres": "postgres@sha256:a49f7438ba03589f9b1ca062f2da82e899b48ea1dc50d2449fa09a70be83ebca",
}


def run(args, data=None):
    p = subprocess.run(args, input=data, capture_output=True, timeout=600)
    if p.returncode:
        # Diagnostics contain only synthetic data; still avoid echoing env args.
        raise RuntimeError("Isolated operation failed: " + args[0] + " " + p.stderr.decode(errors="replace")[-1500:])
    return p.stdout


def main():
    if (os.environ.get("GITHUB_ACTIONS") != "true" or os.environ.get("RUNNER_ENVIRONMENT") != "github-hosted"
            or os.environ.get("CI_CAPACITY_REHEARSAL") != "synthetic-only"):
        raise SystemExit("Requires an explicitly selected disposable GitHub-hosted runner")
    root = Path(os.environ["RUNNER_TEMP"]).resolve(strict=True)
    prefix = "ss27-capacity-" + uuid.uuid4().hex[:12]
    network, db = prefix + "-net", prefix + "-db"
    containers = []
    password = uuid.uuid4().hex
    receipt = {"production_access": False, "synthetic_only": True, "baseline_sha": BASE,
               "candidate_sha": TARGET, "images": IMAGES, "checks": []}
    for kind, image in IMAGES.items():
        print("Pulling fixed rehearsal image: " + kind, flush=True)
        run(["docker", "pull", image])
        config = json.loads(run(["docker", "image", "inspect", image]))[0]
        if kind != "postgres":
            expected = BASE if kind.startswith("baseline") else TARGET
            if config["Config"]["Labels"]["org.opencontainers.image.revision"] != expected:
                raise RuntimeError("Image source revision mismatch")
            if image not in config["RepoDigests"]:
                raise RuntimeError("Pinned image digest mismatch")
    with tempfile.TemporaryDirectory(prefix=prefix + "-", dir=root) as folder:
        folder = Path(folder)
        media = folder / "media"
        media.mkdir(mode=0o777)
        media.chmod(0o777)  # synthetic fixture only, uid 1000 must be writable
        sentinel = media / "synthetic-retained-media.txt"
        sentinel.write_bytes(b"synthetic media retained across code recovery\n")
        media_hash = hashlib.sha256(sentinel.read_bytes()).hexdigest()
        run(["docker", "network", "create", "--internal", network])
        try:
            run(["docker", "run", "-d", "--name", db, "--network", network,
                 "--tmpfs", "/var/lib/postgresql/data:rw,size=1g", "-e", "POSTGRES_PASSWORD=" + password,
                 "-e", "POSTGRES_DB=capacity_source", IMAGES["postgres"]])
            containers.append(db)
            for _ in range(60):
                if subprocess.run(["docker", "exec", db, "pg_isready", "-U", "postgres"], capture_output=True).returncode == 0:
                    break
                time.sleep(1)
            else:
                raise RuntimeError("Synthetic PostgreSQL unavailable")

            def sql(query, database="capacity_source"):
                return run(["docker", "exec", "-i", db, "psql", "-U", "postgres", "-d", database,
                            "-At", "-v", "ON_ERROR_STOP=1"], query.encode()).decode().strip()

            def migrate(kind, database):
                url = "postgresql://postgres:" + password + "@" + db + ":5432/" + database
                run(["docker", "run", "--rm", "--network", network, "-e", "DATABASE_URL=" + url,
                     "-e", "DIRECT_URL=" + url, IMAGES[kind], "npm", "run", "db:migrate"])

            def state(database):
                return sql('SELECT md5(jsonb_agg(to_jsonb(t) ORDER BY id)::text) FROM "BankAccount" t;', database)

            def ready(kind, database):
                name = prefix + "-" + kind.replace("_", "-")
                url = "postgresql://postgres:" + password + "@" + db + ":5432/" + database
                run(["docker", "run", "-d", "--name", name, "--network", network,
                     "--mount", "type=bind,source=" + str(media) + ",target=/media",
                     "-e", "DATABASE_URL=" + url, "-e", "DIRECT_URL=" + url,
                     "-e", "STORAGE_LOCAL_ROOT=/media", "-e", "APP_ORIGIN=http://127.0.0.1:3000",
                     "-e", "JWT_SECRET=" + uuid.uuid4().hex + uuid.uuid4().hex,
                     "-e", "REFUND_GUEST_ACCESS_ENCRYPTION_KEY=" + "11" * 32,
                     "-e", "STORE_BUILD_SHA=" + (BASE if kind.startswith("baseline") else TARGET),
                     IMAGES[kind]])
                containers.append(name)
                probe = "fetch('http://127.0.0.1:3000/api/v1/ready').then(async r=>{if(!r.ok||!(await r.json()).success)process.exit(1)}).catch(()=>process.exit(1))"
                for _ in range(60):
                    if subprocess.run(["docker", "exec", name, "node", "-e", probe], capture_output=True).returncode == 0:
                        break
                    time.sleep(2)
                else:
                    raise RuntimeError("Readiness failed for " + kind)
                run(["docker", "stop", "--time", "20", name])
                run(["docker", "rm", name])
                containers.remove(name)

            migrate("baseline_tools", "capacity_source")
            count = sql('SELECT count(*) FROM "_prisma_migrations" WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL;')
            if count != "40":
                raise RuntimeError("Expected exact baseline migration inventory")
            sql('INSERT INTO "StoreAppearance" (key,draft,published,"updatedAt") VALUES (\'primary\',\'{}\',\'{}\',NOW()) ON CONFLICT DO NOTHING; '
                'INSERT INTO "FlashSaleControl" (key) VALUES (\'primary\') ON CONFLICT DO NOTHING; '
                'INSERT INTO "BankAccount" (id,"bankName","accountNumber","accountHolder","displayName","updatedAt") '
                'VALUES (\'synthetic-only\',\'SYNTHETIC\',\'000000\',\'CI ONLY\',\'Synthetic\',NOW());')
            before = state("capacity_source")
            ready("baseline_app", "capacity_source")
            receipt["checks"].append("baseline_87_tools_40_migrations_and_application_ready")

            # This simulates receiving a fresh streamed backup on another host.
            dump = run(["docker", "exec", db, "pg_dump", "-U", "postgres", "-d", "capacity_source", "-Fc"])
            (folder / "synthetic.dump").write_bytes(dump)
            sql("CREATE DATABASE capacity_restore;")
            run(["docker", "exec", "-i", db, "pg_restore", "-U", "postgres", "-d", "capacity_restore",
                 "--exit-on-error", "--no-owner"], dump)
            if state("capacity_restore") != before:
                raise RuntimeError("Synthetic backup restore changed bank fixture")
            receipt["checks"].append("external_synthetic_backup_restore_and_bank_fixture_match")
            migrate("candidate_tools", "capacity_restore")
            if sql('SELECT count(*) FROM "_prisma_migrations" WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL;', "capacity_restore") != "41":
                raise RuntimeError("Candidate migration inventory mismatch")
            ready("candidate_app", "capacity_restore")
            ready("baseline_app", "capacity_restore")
            if state("capacity_restore") != before or hashlib.sha256(sentinel.read_bytes()).hexdigest() != media_hash:
                raise RuntimeError("Recovery lost synthetic data or media")
            if sql("SELECT count(*) FROM information_schema.columns WHERE table_name='OrderResolution' AND column_name='bankAccessHash';", "capacity_restore") != "1":
                raise RuntimeError("Additive schema was lost during code recovery")
            receipt["checks"].append("candidate_ready_then_baseline_87_code_recovery_ready_on_41_migrations")
            receipt["checks"].append("bank_fixture_media_and_additive_schema_retained")
            receipt["limits"] = ["Synthetic data only; fresh production backup restore still required",
                                 "Baseline code fallback only before new ST/refund traffic; no automatic data rollback",
                                 "WA/worker/GoPay containers and pairing are retained, not recreated or rehearsed"]
            receipt["passed"] = True
        finally:
            for name in reversed(containers):
                # Names are generated locally; no force, prune or host volume deletion.
                subprocess.run(["docker", "stop", "--time", "20", name], capture_output=True)
                subprocess.run(["docker", "rm", name], capture_output=True)
            subprocess.run(["docker", "network", "rm", network], capture_output=True)
    output = Path("output/capacity-rehearsal")
    output.mkdir(parents=True, exist_ok=True)
    (output / "receipt.json").write_text(json.dumps(receipt, indent=2) + "\n")
    print(json.dumps(receipt, indent=2))


if __name__ == "__main__":
    main()
