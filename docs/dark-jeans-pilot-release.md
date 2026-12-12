# Dark Jeans v1.9.3 — unpublished pilot candidate

Feature source: `70de20dff37b90819392b0681c6677b6e82120f4`.
Official comparison baseline: tag v1.9.2, commit
`d9baa765fb59572b2f51917a02a52b1fe30aa506`.

The candidate contains Dark Jeans, dynamic artwork/overlay/voucher banners,
voucher eligibility and footer customization. Hubify currently runs the original
feature source with installed version 1.9.2. No Hubify source or appearance
configuration was changed during this audit.

This branch prepares version 1.9.3 and restricts the initial updater range to
installed version 1.9.2 only. Older versions require separately validated paths.
No public release tag, stable publication, automatic tenant update or catalog
approval is created by this preparation. Do not publish as stable until the
owner's manual UI checks and a controlled pilot update are accepted.

## Compatibility and validation

Prisma schema, all migration SQL, installer/updater source, application package
and lockfile are unchanged from the official v1.9.2 baseline. Preserve exact
migration checksums. Do not normalize historical SQL on a tenant or edit its
migration ledger. Contract 1 and PostgreSQL 16 remain unchanged.

The original feature source passed type checking on Node 22. Full candidate
Vitest unit execution, lint and production build passed using Node 26 on this
Windows workstation. The secure fork test runner stalled with both available
Node 22 binaries; its API/UI/browser protections were retained. A temporary
thread diagnostic was reverted. Runtime support remains Node 22 as declared in
package.json. Linux Node 22 build/runtime validation of the prepared artifact is
still required before publishing; the existing Hubify image is not a substitute
for testing the new packaged release.

Unit results: 783 passed, five skipped; no browser automation. Coverage includes
Classic/Immersive configuration preservation, footer URL validation and JSON
round trips, deleted/inactive/future/expired/quota-exhausted vouchers, checkout
reservation statuses and minimum-spend/maximum-discount metadata.

Updater service unit tests: 34 passed on Linux. Agent enrollment: three passed.
Fresh-install guard: two passed. Two test fixtures needed maintenance: the
pipeline must mock its current package extractor, and all data paths must point
to temporary test storage rather than protected production media. Runtime
updater code and its safety checks were not changed to make tests pass.

## Pilot and rollback gates

Hubify is the only existing tenant allowed for theme observation. Keep its live
database, media and source intact. A fresh installer pilot needs an explicitly
identified empty VPS and test domain; never run it on the central host.

Before a pilot update: create and restore-check a private backup of DB, media,
appearance draft/published/history, runtime configuration, Compose, Caddy and
version metadata. Retain the old image and clean baseline. Confirm no carrier
mutation or operator operation is in flight, validate resources and hold the
operation lock. Build and verify before activating. Keep the updater's recovery
fence if backup/daemon completion or migration state is uncertain.

Code rollback does not require reversing migrations because none changed. The
old stable renderer does not understand Dark Jeans appearance fields; it may
fall back to neutral presentation while the original JSON remains stored.
Do not describe that as a pixel-identical rollback. Roll forward to recover new
theme behavior, or restore only the approved appearance snapshot after checking
for intervening seller edits. Never restore the whole commerce DB automatically.

Existing updater trust is retained. The new VPS has no recovered private key
matching `btos-release-202611`; no replacement key or broad trust change is made.
Distribution requires the original signer or an explicitly approved, tested key
rotation that keeps existing tenants compatible. Missing catalog/signing state
must remain a closed gate, not a reason to disable signature checks.
