# Street.id — candidate review and operator runbook, 31 December 2026

This is a review package, not production authorization. The exact final SHA, CI
URLs, immutable images and final verdict belong in draft PR #91 so updating a
result does not silently change the commit that was tested or built.

## Source and existing production

- Repository: `Assyauq26/buattokoonline`.
- Imported local work: `58144613836fdaa72b4d42961d294dd7be853dde`, branch
  `feat/street-id-storefront-checkout-local`; 45 files, 1,328 additions/211 removals.
- Feature base and last operator-confirmed production source:
  `d234ff6489856b9836fe4088e2a7359a487f23be` (PR #89).
- Main after #89: `ad47e27d2308faa6cb228c369229511eacfde8b1`.
- PR #90 head `02790c7b37da3269b64b0b8f8d49030960e4ccf9` is separate,
  draft and not included. Neither its cache initialization nor this candidate
  establishes WhatsApp checkpoint durability.

PR #89 is already merged and its deployment was finalized in the operator's
terminal. Its older runbook's draft/runtime-#87/40-migration/capacity statements
are historical. The last supplied production result was 41 completed migrations,
healthy/ready app, ready WA with matching paired identity, and 8,057 MiB free on
the unchanged 40 GiB VPS. These are historical operator observations, not a fresh
SSH audit from this review environment. Hubify's `43.173.1.205`/VM-0-14 is a
different installation from StreetStore27's VM-0-17; do not apply this release to
Hubify during admin recovery.

## Intended behavior and review

The native BottomNav continues to own four fixed destinations, editable labels,
icons, order and pill/bar style. No arbitrary href or visibility option was added.
Dark Jeans uses the same component and configuration. Its visibility now matches
the mobile header through 1,023 px; other themes retain their 768 px breakpoint.
Checkout and product routes exclude the bottom bar. The hamburger supplies
secondary policy/help/tracking links. Cart badges hide at zero and cap at 99+.

Guest wishlist IDs are bounded to 80, validated, deduplicated and stored in an
HttpOnly SameSite cookie. Only published products are merged into the current
server-authenticated user's wishlist, with duplicate inserts skipped. The client
provider is keyed by account ID; login/logout/account switches reset local state.
No account identity is accepted from the browser as authorization.

The checkout form opens verification in a dialog without discarding address,
cart or selected rate. Verification method is selected from the existing admin
policy, not a browser override. A cancelled pending/exchanging/verified challenge
cannot advance back to verified after the cancellation transition. A completing
order cannot be cancelled through this dialog; the customer must check status.
Browser proof, owner, expiry, server repricing and the existing transactional
verification guard still apply. Successful request/intent replays recover the
same order/payment rather than recomputing a new order under changed settings.

The shipping adapter's `tariffBasis` remains metadata, not an eligibility gate.
The owner explicitly authorized a merchant-funded discount on the actual official
J&T quote, including absent/unknown/normal/contract_net basis values. A quote of
Rp10,000 with an active 30% voucher gives Rp3,000 shippingDiscount and Rp7,000
buyer shippingCost. No normal/pre-contract rate or contractual saving is inferred.

The automatic voucher uses the existing admin validation, starts/expiry,
minSpend, cap, total/per-user limits and cancelled/expired reservation semantics.
Valid manual coupons take priority; they do not stack with this shipping voucher.
Preview does not consume quota. Order creation locks eligible coupon rows in
deterministic order and checks quotas and the exact accepted total inside the
same transaction as stock reservation/order/payment. Payment amount equals order
total. J&T shipment records retain gross quoted shippingCost + shippingDiscount;
this is an estimate, not a settled courier invoice.

Admin: **Promosi → Voucher → Ongkir J&T otomatis**. Change the percentage or disable
the existing voucher there; never reseed it to 30% or reactivate an edited record.

## Migration and configuration

One new migration follows production's 41 migrations:

`20261231090000_automatic_jnt_shipping_voucher`

SHA-256: `e53344309191f47c50f9cf48a8557518ae788823c5403c96579be97f9d658691`.

It adds Order.shippingDiscount INTEGER NOT NULL DEFAULT 0 and inserts the fixed-ID
automatic voucher only if that ID is absent. Existing orders get zero; historical
IDs, totals, payment references, ST codes, bank records and ledgers are not rewritten.
The DDL and seed are one PostgreSQL transaction, with a 5-second lock timeout and
60-second statement timeout. A conflicting code under another ID is a preflight
blocker, not permission to rename/delete an existing voucher. A disabled 17%
fixed-ID record must survive replay unchanged. Do not edit any historical migration.

No new production environment variable is required. Existing encryption keys,
GoPay configuration, region mapping, shipping revision and commerce/WA switches
must remain intact. Clerk/Google still needs an authorized configured test
environment for real OAuth; disabled-provider UI tests do not prove OAuth E2E.
Do not enable an unconfigured Google provider during release.

## Validation and evidence boundaries

Use Node `>=22 <23` and pinned npm dependencies. Historical local results in
`street-id-storefront-local-review.md` precede this review; they are not final
candidate evidence. Exact-SHA results and counts are recorded in PR #91.

The initial imported commit passed 1,291 CI tests (2 skipped) but its historical
v1.7.4→v1.8.0 rehearsal failed: a current Prisma model inserted the new defaulted
Order field into the intentionally old schema. The fixture now inserts only
historical Order/OrderItem columns using bound SQL. This preserves original
baseline bytes/schema/ledger and does not weaken the migration checks.

New PostgreSQL regression checks exercise two buyers racing for one remaining
automatic voucher slot, exact order/payment/stock snapshots, same-request replay,
and migration replay with an inactive 17% voucher. Checkout tests use mocked
WhatsApp/payment/shipping boundaries; no real messages or transactions are sent.

Management CI also runs `tests/street-id-storefront-browser.mjs` on a separate
PostgreSQL 16 service/database at loopback port 5576. It operates the actual
Decoration controls for labels, icons, order and style, saves and publishes, and
asserts one configured navigation on the storefront. Both Chromium and WebKit
exercise 320/360/390/430/768/1023/1024/1440 widths, wishlist account switching,
focus, keyboard and route exclusions. Uncaught page errors now fail the check
and retain stacks rather than being listed as a successful browser result.

Screenshots and browser results: CI artifact `management-evidence-<tested ref>`,
directory `output/street-id-local/`. Chromium autofill is a CDP simulation.
Physical phone autofill, real keyboard occlusion and real Google OAuth are not
claimed. A local Playwright download was blocked by network policy; CI performs
browser execution. The local audit detector returned no findings on the five
changed interactive components; this is not a whole-site WCAG certification.
The requested local Emil skill is not installed in this environment.

## Capacity and backup gates before production approval

Do not reuse the old 13,208 MiB estimate as a budget for new images. Record a fresh
read-only production snapshot of free bytes, effective compose, image digests,
mounts, source revision, migration names/checksums, app role grants and WA protocol
status. No SSH credentials were available in this review environment, so fresh
capacity/runtime checks remain an operator dependency.

After exact-SHA management CI passes, the existing image-only workflow may build
app/tools/OpenWA. It has no SSH or production deploy step. Verify source SHA,
linux/amd64 and immutable repository@sha256 identities. An old #89/#90 digest is
not a new candidate digest. Current code does not change OpenWA/worker sources or
protocol: keep their deployed #89 digest/session volume during a future app
cutover unless a separately reviewed reason requires replacement. Do not restart
WA just to make image revisions uniform.

Peak budget must include missing compressed image layers after deduplication,
unpacked layers, pull/unpack temporary overlap, source/metadata, migration and
operational growth, the chosen backup/rehearsal workspace and **6,144 MiB reserve**.
Record inputs and uncertainty from actual candidate manifests and runtime layer
inventory. If peak remaining space falls below reserve, stop; no prune, backup
deletion or disk expansion is authorized here. Off-host backup avoids storing a
second full dump on the VPS but does not remove pull/unpack needs.

Existing Fresh-20261230T034308Z restored PostgreSQL 16 and checked 40 migrations;
the later pre-refund snapshot was structurally checked but not separately
restore-tested. Neither proves a fresh 41→42 production backup or WA no-QR
recovery. Prepare a new off-host consistent backup and isolated restore rehearsal
for separate maintenance approval; do not execute that maintenance now. Preserve
database/media/config/encryption keys, WA volume/pairing/SQLite and GoPay ledger.
Never upload private backups or authentication to GitHub.

## Proposed cutover — requires later explicit approval

1. Review final PR, exact-SHA CI, images, actual capacity plan and backup/rehearsal
   evidence. Freeze the candidate; do not change #89's pins. Merge approval alone
   is not maintenance/deploy approval.
2. Under the existing operation lock, recheck baseline source, 41 finished and zero
   unfinished migrations, all old checksums, pinned images, grants, volumes and
   account/WA identity. Create a private journal of before/after configuration and
   recovery commands. Preserve GoPay/database/proxy identities.
3. During separately approved maintenance, fence relevant writers and make/verify
   the fresh off-host backup. Rehearse only the additive 42nd migration on a
   restored scratch database and verify default-zero old orders, unchanged totals,
   unchanged disabled/edited voucher settings, grants and checksum inventory.
4. Pull verified app/tools digests only when the peak disk budget passes. Apply
   the allowlisted migration with the existing migration role; no seed, reset,
   db-push, resolve or history repair. Stop on any partial/failed ledger state.
5. Replace the app with its pinned candidate image and existing environment/mounts.
   Keep WA/worker/GoPay/database/proxy intact. Require health=ok/readiness=ready,
   correct source/digest, 42 finished/zero unfinished migrations and matching old
   checksums. Require WA ready with the same identity and existing capabilities.
6. Perform read-only UI smoke checks, resume only fenced writers, and atomically
   finalize installed/updater metadata to the verified source/schema inventory.
   No real checkout, payment, refund or WA message is authorized as a smoke test.

Stop for identity/mount drift, absent WA capability, failed readiness, unknown
image, changed historical checksum, insufficient reserve or migration failure.
The owner accepted manual pairing for #89; do not call that automatic recovery.
If a future authorized operation loses pairing, pause verification-dependent
checkout until manual pairing and matching identity are confirmed.

## Recovery

Before migration, leave baseline schema/volumes untouched. After migration, keep
the additive column and migration ledger; do not roll back the database or restore
old payment/session ledgers. Before any new discounted order, app rollback to the
journaled #89 image can be considered with explicit operator approval. After new
shippingDiscount snapshots exist, prefer a forward fix retaining net/gross
shipping, voucher reservations and payment totals; old fulfillment code does not
understand the new gross-shipping reconstruction. Refund/ST compatibility remains
mandatory. Never solve a failed deployment by deleting customer data or pairing.

The final verdict is **not approved for live** until PR #91's final evidence and
the production gates above are satisfied. This runbook authorizes no production
action and makes no claim that automatic WhatsApp session recovery is solved.
