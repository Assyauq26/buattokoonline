# Authorized signer recovery, 2026-12-12

The original `btos-release-202611` private key was not recovered. Its public key
remains trusted. The additional `btos-release-202612-recovery` public key is an
owner-authorized root recovery, **not** a cross-signature from the missing key.
An existing old-only tenant must reject the new catalog until its owner performs
an authenticated root operation on that tenant. Do not fetch trust from a catalog.

The recovery CLI is `python3 -m update_service.trust_recovery plan|apply|rollback`.
Supply an explicit root-owned config, new public key, signed fresh catalog,
installation UUID, origin, checkpoint and expected SHA256 of the original trust
file. Run `plan`, review the receipt, then `apply` with the same exact inputs.
Authenticate the VPS/machine independently before invoking it. Never send private
signing keys to a tenant or mount them into the web application.

Fresh tenants with no authenticated history require an empty genesis catalog.
Tenants with history additionally require the exact previously trusted signed
catalog matching their persisted sequence and digest. Immutable releases and
revocations must be retained. Separate policy history blocks this helper and
requires independent policy-feed recovery; it is never silently reset.

`apply` holds the global operation lock, refuses active/recovery-required jobs,
saves original trust/config and a consistent SQLite backup, then adds the new
root atomically. The existing database, sequence floors, tickets and jobs remain.
Do not restore that SQLite backup to roll back trust: doing so could erase replay
protection. `rollback` restores only the original trust file on the same machine
and installation and keeps the current floors intact. A rollback therefore closes
access to the new catalog; it does not authorize old stale catalogs.

Hubify's verified pre-recovery state had no release/catalog/policy history and no
jobs. Its exact original trust hash was
`2d0fa526c9c00069b3c39a01d8a5f5ca02212960301cd5dd5086b0ce9e5ac826`.
The new public PEM SHA256 is
`f033bc1069d767a95d4ac6e5eabeb2f4b1b7eb99114aeb8e6f5c15b6759b53e0`.
The key is additive for future approved installations. Existing installations
are never rewritten by a bootstrap retry.

The platform serves a signed **empty** catalog with a two-day expiry and refreshes
it every six hours. Refresh authenticates previous content and preserves release
history/revocations. No v1.9.3 release is approved or published by this recovery.

Proofs: five real Ed25519 security tests plus 34 updater tests pass on Linux;
root apply/idempotency/rollback was rehearsed in an isolated temporary directory
with a real SQLite floor created after apply. The floor remained after rollback.
The installed Hubify updater authenticated the new catalog; old-only trust and
forged signatures were rejected. Production app/source images were unchanged.
