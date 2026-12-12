# Dark Jeans v1.9.3: ready for owner UI review

Historical first candidate. The subsequent owner-reported UI bugs are fixed and
live on Hubify at `df5714d473e54318f52908327acb862592b0b649`. Use
[the current UI fix report](dark-jeans-ui-fixes-20261212.md) for the new package,
deployment evidence and manual review checklist. The original package below is
retained for history and is superseded for the next release review.

Frozen candidate source: `0eafb82da8f39d9429425f95b67f992a35d5e1d1`.
Artifact: `output/readiness/store-v1.9.3-candidate-recovery.tar.gz`.
SHA256: `1193b79cdddc86742d54957fdd63a79993b7ca4c3bc6ec08254dfb5be2a8b295`.
Size: 14,815,622 bytes. All 1,096 manifest file digests verified.
Later test/documentation commits do not change this frozen package. Do not
silently repackage it under the same digest or publish a different source SHA.

Hubify remains on source `70de20dff37b90819392b0681c6677b6e82120f4`, installed
metadata v1.9.2. Its application source and services match this candidate's UI;
there was no redeployment or theme switch just to obtain a readiness claim.

## Technical proof

The prior Linux Node22 validation remains applicable: 104 test files,
786 passed / 2 skipped, successful Linux build, typecheck and lint with no errors
(46 existing warnings). The new changes affect updater trust/operations/tests,
not that validated application UI or dependencies. This phase additionally ran
five recovery security tests, 34 updater security/failure tests, root CLI
apply/idempotency/rollback rehearsal, and a real disposable upgrade.

All 35 migration SQL files, Prisma schema and dependencies match official v1.9.2.
The actual Hubify migration ledger also matches the candidate; its real installed
metadata accepted package extraction to a disposable directory without DB writes.

`assets/updater-readiness/upgrade-result.json` records the real Controller/Engine
upgrade from the official v1.9.2 source
`d9baa765fb59572b2f51917a02a52b1fe30aa506` on PostgreSQL16. The lab created a fresh
database, fresh independent secrets and synthetic fixtures only. It did not copy
production data or credentials. Image app files were checked against authenticated
package inventories before reuse; both baseline/candidate builds used Linux Node22.

The production signature verifier, immutable package checks, SQLite sequence
floor, readiness preflight, traffic fence, backup/scratch restore, migration,
runtime grants, activation and health checks executed. Whole-row fingerprints for
14 tables, media digests, environment digest and all 35 ledger entries remained
identical after upgrade and after application rollback/reapplication. Fixtures
included product, image, variant, stock/reservation, customer, order, payment,
voucher (Coupon), appearance/footer, bank and shipping settings.

Because the candidate is unpublished, only the lab's artifact transport and
catalog transport were local, using a separate test signer with exact expected
URL/size/SHA checks. Prebuilt source-verified images avoided a redundant build
during the live coexistence test. Proxy/timer/host paths were scoped to the lab;
no production application or database was upgraded. Public TLS was checked on
both real domains, separately from the lab's internal HTTP health checks.

The real capacity guard initially refused the lab while three stores/platform
processes coexisted. A temporary 512MiB swap file allowed the rehearsal without
weakening that guard. It was removed afterward; only the original 1.9GiB swap
remains. Lab containers are stopped. Data/evidence remain isolated for inspection.

## Owner manual review

Open https://hubify.web.id and https://hubify.web.id/admin/customize .
Use desktop and mobile widths. No browser automation was performed.

- Check navigation, search, account/cart icons, category links and product links.
- Check hero image proportions, text contrast, button destination and mobile crop.
- Check New Arrival sorting, price/discount, empty states and product cards.
- In decoration, check promo desktop/mobile assets and every supported mode.
- Check linked active voucher, expired/disabled voucher and destination behavior.
- Check footer text, links, menus, contact/store information and responsive layout.
- Check Classic and Immersive Fashion previews as well as Dark Jeans. Use preview
  or an intentional owner publication; Dark Jeans is not forced on sellers.
- Check product variant selection, quantity, add-to-cart and cart totals.
- Check checkout/address/payment screens. Place an order only if you intend an
  actual test transaction; no real payment/shipment is required for visual review.
- Report display/function issues before approving stable release publication.

## Distribution gate

No v1.9.3 Git tag, GitHub stable release or production catalog entry exists.
The public catalog is authenticated but empty. Provisioning remains restricted to
the existing approved official v1.9.2 pilot; registration/provisioning are not public.

After explicit UI approval, an operator may tag the exact frozen candidate,
publish these exact tested bytes/checksum, then approve one authorized pilot
catalog entry. Recheck backup, current ledger, trusted signer, source baseline,
resources and rollback before any existing-tenant update. Broad rollout and public
registration/provisioning still require separate owner approval.

An old-only tenant must undergo its own authenticated root trust recovery;
publishing this public key does not automatically authorize it on old VPSs.
Fresh v1.9.2 pilot installations also contain the old-only root and need this
explicit recovery before using the new catalog. Future approved v1.9.3 installs
will carry the additive public trust bundle. Never bypass signature verification
or reset a sequence floor to make a tenant accept the feed.
