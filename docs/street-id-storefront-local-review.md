# Street.id local review

Worktree `street-id-storefront-checkout`, branch `feat/street-id-storefront-checkout-local`, candidate base `d234ff6489856b9836fe4088e2a7359a487f23be`.

| Before | After | Why |
| --- | --- | --- |
| Dark Jeans used a hardcoded five-item navigation branch | Native BottomNav consumes config.mobile.items and config.mobile.style | Decoration labels, icons, ordering and pill/bar remain authoritative |
| Separate dj-mobile-nav CSS and rendering | One native render, centralized checkout/product exclusion | Avoid duplicate bars and obsolete offsets |
| Tariff-basis gate blocked the actual J&T quote | Merchant-authorized voucher applies to actual official J&T quotes | Owner explicitly authorized activation regardless of tariff metadata |
| Wishlist component state survived account identity change | Provider keyed by account ID | Reset client state at login/logout/account switching |

## Navigation

The existing schema supports four fixed route IDs, editable labels, icons, ordering and pill/bar. There is no existing visibility toggle or arbitrary href setting. Those limitations are preserved. Wishlist remains accessible from the header. Native BottomNav still serves classic themes and appearance preview. The extra storefrontItems list, separate JSX branch, duplicate navigation CSS and associated spacing were removed. The cart badge remains shared with the header.

## J&T actual-rate promotion — owner-authorized local activation

The owner, who registered the official J&T VIP service, explicitly instructed activation on actual J&T rates. The automatic voucher now applies to the cost returned by the server's official J&T adapter regardless of absent, unknown, normal or contract_net tariff metadata. This is a merchant promotion decision, not proof that the API cost is a retail or pre-contract rate. No retail rate is reconstructed and the adapter metadata remains truthful.

The existing voucher retains its seeded default 30%, editable percentage, active state, validity, minimum spend, cap and quotas. Existing disabled or edited settings are not overwritten. A valid manual coupon takes precedence. Snapshot shippingDiscount and net shippingCost remain on orders. Courier shipment cost continues recording the original quote estimate, not a settled courier invoice.

Admin opens Promosi, Voucher, Ongkir J&T otomatis. The editor explains that the voucher applies to actual official rates. No production settings, migration or deployment were performed; activation here is in local code only. Release remains held.

## Verification

Backend enforcement and existing WhatsApp policy remain in effect. The checkout action starts confirmation, and payment follows verified order creation. Mock tests cover wrong/expired OTP, rate limits, cancellation, retries and idempotency. No real WhatsApp delivery is used. The main form keeps recipient contact and address while the confirmation dialog closes.

## Evidence

Local logs and screenshots live in output/street-id-local. revision-tests.log covers targeted unit/database regressions. revision-build.log, revision-lint.log and revision-typecheck.log record required checks. revision-unit-all.log records the broader suite. revision-browser.log and browser-results-after.json record browser checks, including configured navigation, account switching and Decoration publish API.

Google OAuth is unconfigured locally. Chromium autofill is simulated through CDP. Physical keyboard and account autofill remain untested. WebKit console errors on aborted background refreshes must be distinguished from completed UI assertions.

## Verified local results

- Targeted regressions passed, 62 tests across six suites, including real local PostgreSQL order/payment snapshots and mock WhatsApp verification.
- Full unit suite passed, 1,028 tests, six skipped across 138 files.
- Build, typecheck and lint passed. Lint retains the same 49 baseline warnings. Build retains the existing Tailwind easing warning.
- Chromium and WebKit passed the browser assertions across 320, 360, 390, 430, 768 and 1440 widths.
- The Decoration save/publish HTTP boundary updated the native bar style, reversed ordering, custom labels and star icons on the storefront. A single navigation instance was asserted. This test uses the same backend command as the editor, rather than automating pointer interactions within the full Decoration editor.
- Guest wishlist merge, logout, second account isolation and return to the first account passed in both browsers.
- Chromium CDP activated simulated autofill. WebKit focus, validation and layout were exercised; physical autofill remains untested.
- SQL replay preserved a disabled 17% promo.
- Screenshots include after-decoration-config-390.png, after-home-390.png, after-checkout-390.png and WebKit equivalents. Existing before screenshots are retained from the candidate baseline.

An initial local test invocation used the wrong PostgreSQL port and was rerun successfully on the isolated port 5576. Windows held the Prisma engine during concurrent database tests; the successful build ran after those tests completed.

## Actual-rate activation verification

After the owner's explicit instruction, the tariff-basis eligibility gate was removed locally; no adapter tariff classification was changed. Targeted tests passed: 17 tests across automatic-jnt-actual-rate and checkout-shipping-stability. Typecheck passed. The new mocked service tests cover actual rates with absent/unknown/normal/contract_net metadata, admin percentage and inactive state, validity, quotas, caps, nonofficial exclusion, and manual coupon priority. The database regression expectations were updated but that database suite was not rerun in this follow-up. Historical full-suite/build results above predate this follow-up. No production changes were performed.
