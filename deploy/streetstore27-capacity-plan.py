#!/usr/bin/env python3
"""Offline arithmetic and dependency gate. No Docker, SSH, writes or deletes."""
import argparse
import json
import math

MIB = 1024 ** 2
CURRENT = "edae42a1ca74fad2783521ec6feadc40a3fc724d"
CANDIDATE = "d234ff6489856b9836fe4088e2a7359a487f23be"
RETIRE = (
    "sha256:6e83026c293350ea257844cbf0541e87a384916b7d9db92bd8ae483eb9e0fada",
    "sha256:ca549056c7c9ba81e3dc4b29827ef23dd2d3c8acec55f03ae0ce5693b46102fb",
)
KEEP = (
    "sha256:5bbe38510fa192af2a937d03f5d3c2ef9b51a7cc165d9905cfcb4e02f9fc516f",
    "sha256:43e94d162fea2536cb337642ae6b6ebebbdbb0d913db97c55d40bf2264b0ae6d",
    "sha256:ec6845e97e213875d88fe307ff2f318156a16ac737098adad773c6ec6fae512f",
    "sha256:1b95a3465f3e80aa43084e54e9b58c923c55c510b140d6e17fef16853c6fbc0c",
    "sha256:a2c7f3ae8ef41fdc5384a1d1ffe5be0e85a86c2e436a648d76ca9db7c9f916da",
    "sha256:fca420610e9d4247aebf1853f15267b98946c50e81e1ce2fa0d7b3038a4e9d55",
    "sha256:c1ffc354206ea50547086c0619bc604bcd4ec5356e140df2f0ccca1cba2bd240",
)


def unique_estimate(images, accounting, containers):
    by_id = {i["id"]: i for i in images}
    sizes = {i["Id"]: i for i in accounting}
    if not set(KEEP + RETIRE) <= by_id.keys():
        raise ValueError("Required baseline, cohort or retirement image missing")
    for c in containers:
        if c["image"] in RETIRE:
            raise ValueError("Retirement image is referenced by a container")
    for image_id in RETIRE:
        if sizes[image_id]["Containers"] != 0:
            raise ValueError("Docker accounting reports a container reference")
        if not 0 <= sizes[image_id]["SharedSize"] <= sizes[image_id]["Size"]:
            raise ValueError("Invalid shared-layer accounting")
    # Only per-image unshared bytes are added. A layer shared by the selected
    # images is deliberately NOT claimed twice or included as a group bonus.
    unique = sum(sizes[i]["Size"] - sizes[i]["SharedSize"] for i in RETIRE)
    kept_layers = set().union(*(set(i["layers"]) for i in images if i["id"] not in RETIRE))
    removed_layers = set().union(*(set(by_id[i]["layers"]) for i in RETIRE)) - kept_layers
    return {"unique_lower_estimate_bytes": unique,
            "exclusive_diffids": sorted(removed_layers),
            "actual_reclaimed_bytes": None,
            "note": "Estimate only; physical df after approved Docker GC is authoritative"}


def budget(free_bytes, reclaim_bytes, compressed_mib, unpacked_mib):
    for value in (free_bytes, reclaim_bytes, compressed_mib, unpacked_mib):
        if not math.isfinite(value) or value < 0:
            raise ValueError("Invalid storage input")
    future = (free_bytes + reclaim_bytes) / MIB
    base = compressed_mib + unpacked_mib * 1.2 + 512 + 6144
    modes = (("local_backup_and_restore", 1024),
             ("external_restore_local_backup", 512),
             ("external_backup_and_restore", 0))
    return {name: {"required_free_mib": math.ceil(base + extra),
                   "estimated_free_mib": future,
                   "shortfall_mib": max(0, math.ceil(base + extra) - future),
                   "sufficient": future >= math.ceil(base + extra)}
            for name, extra in modes}


def plan(audit, layers):
    installed = audit["journals"]["/etc/single-store/version.json"]["metadata"]
    if installed.get("source_sha") != CURRENT:
        raise ValueError("Runtime baseline changed; repeat dependency audit")
    if not audit["containers"] or any(not c["running"] or c["health"] not in (None, "healthy") for c in audit["containers"]):
        raise ValueError("Runtime must be running and healthy")
    if any(i.get("revision") != CURRENT for i in audit["images"] if i["id"] in KEEP[:3]):
        raise ValueError("Baseline app/tools/OpenWA image source differs")
    estimate = unique_estimate(audit["images"], audit["image_accounting"], audit["containers"])
    return {"candidate_sha": CANDIDATE, "production_authorized": False,
            "deletion_authorized": False,
            "blockers": ["LEGACY_HELPER_RETIREMENT_NOT_APPLIED",
                         "BASELINE_RECOVERY_RECEIPT_REQUIRES_REVIEW",
                         "FRESH_RUNTIME_AND_REFERENCE_RECHECK_REQUIRED",
                         "SEPARATE_PRODUCTION_APPROVAL_REQUIRED"],
            "accounting": estimate,
            "release_scenarios": budget(audit["free_bytes"], estimate["unique_lower_estimate_bytes"],
                                        layers["compressed_new_MiB"], layers["unpacked_tar_MiB"])}


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--audit", required=True)
    parser.add_argument("--layer-budget", required=True)
    args = parser.parse_args()
    with open(args.audit, encoding="utf-8-sig") as f:
        audit = json.load(f)
    with open(args.layer_budget, encoding="utf-8-sig") as f:
        layers = json.load(f)
    print(json.dumps(plan(audit, layers), indent=2))
