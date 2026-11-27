# Dark Jeans — visual refactor review

Branch: `codex/dark-jeans-visual-refactor`
Source baseline: `b5030c529614a9dbe3d5bf2a42efa3e70a989b12` (`feat/theme-dark-jeans`).
Reference: user-supplied Street.id desktop artwork (1024 × 1536).
Status: presentation implemented and locally reviewed. One existing Classic browser geometry assertion remains unresolved. No production deployment, merge or stable release.

## Scope and existing flows

The baseline homepage resolves published appearance/hero, catalog categories, featured/newest products, campaign pricing and wishlist IDs on the server. This change retains those queries and passes their results into the same commerce components.

- Navigation/search: seller links and `/shop?q=…`; category links remain `/category/[slug]`.
- Product links: `/product/[slug]`; quick add still opens `CartInteractionProvider` and uses current purchase metadata, option selection and server cart actions.
- Wishlist: shared `WishlistButton` action and customer authentication.
- Cart/checkout: existing cart, address, shipping quote, payment UI and order creation; no transaction is submitted by this review.
- Customer account/orders: existing authenticated routes and authorization.
- Decoration: existing draft save, isolated preview, explicit publish and revision controls. Hero remains managed separately by the existing Hero editor.

No API, schema, migration, authentication, pricing, stock, shipping, payment or order service was edited.

## Presentation review

| Before | After | Why |
| --- | --- | --- |
| Theme variables declared on `:root` | Variables scoped to `.storefront-root.dark-jeans` | Prevent Dark Jeans tokens leaking into Classic and Immersive Fashion |
| Desktop/mobile New Arrival duplicated markup | One product rail with four desktop columns and a scrollable tablet/mobile rail | Avoid duplicate product controls and keep composition compact |
| Header utilities overridden by icon display rules | Explicit mobile/desktop visibility at 1024px | Prevent duplicate menu/search controls on desktop |
| Broad body-link color made shell links gold | White shell links, gold active state and hover | Match reference hierarchy while retaining seller tokens |
| Large section gaps, pill panels and card padding | Compact spacing, small radii, thin borders and unified trust/footer rows | Follow the reference proportions |
| Fixed hero aspect boxes could letterbox seller artwork | Natural responsive image dimensions, dedicated mobile asset retained | Show the full seller artwork without cropping or empty side panels |
| Unconfigured promo could show reference discount artwork | Reference artwork restricted to preview; active campaign uses shared banner | Avoid presenting an unconfigured discount as a seller offer |
| Price text could become unevenly compressed | Shared price fitting, explicit price scale, wider mobile cards | Keep current/sale prices together and readable |
| White wishlist control could disappear against dark-theme foreground overrides | Theme-scoped contrast and active state | Keep wishlist visible without replacing its behavior |
| Dark Jeans preset had a faint form border and stale preset-count assertion | Accessible default field border; all 13 presets validated | Permit the existing editor contrast checks to pass |

## Verification environment

Local disposable PostgreSQL database, existing migrations applied unchanged. Homepage screenshots use copies of the published public product names/prices/images, public category records, seller identity and hero assets. Customer/admin accounts, stock and checkout settings are synthetic local fixtures; no customer records or production credentials were copied.

The “before-live” screenshots show the public deployed site as observed during this review. They are not an identical-data build of the baseline commit: public deployment content/configuration can differ from the local snapshot.

## Known limits and intentional differences

- Uploaded seller artwork differs from the reference in dimensions and content. Its natural composition and configured logo width take precedence over replacing it with the supplied mockup.
- The exported published configuration has no authored promo asset. The live local comparison therefore hides the unconfigured reference 50% promo; a configured unified promo and a real active campaign remain supported.
- No functional newsletter exists in this theme; no fake subscription form was added.
- Category names/icons and product imagery remain seller data rather than the reference's denim placeholders. Category count follows the catalog.
- The pre-existing Dark Jeans decoration preview still uses its sample catalog and reference artwork. No backend/preview protocol change was made to fetch a second catalog. Live storefront screenshots use real public content.
- Payment-provider settlement, courier execution, OTP delivery and paid order completion are outside this presentation-only test. No real payment or shipment is created.

Final validation results and evidence paths follow below.

## Modified files

Presentation: `app/src/components/dark-jeans/{catalog,category-bar,hero,new-arrival,promo-banner,shell,trust-newsletter}.tsx`, `app/src/components/dark-jeans/dark-jeans.css`, and only the Dark Jeans variant in `app/src/components/storefront/product-card.tsx`.

Preset defaults: `app/src/modules/appearance/presets.ts` (Dark Jeans field-border contrast only).

Tests: `app/tests/unit/dark-jeans-presentation.test.ts`, `product-card-interactive-html.test.ts`, and `store-appearance.test.ts`.

## Functional and build results

- Full unit suite: **771 passed, 5 skipped** across 101 passing files and one skipped file. Database-only tests remain opt-in, not counted as passing.
- Focused component suite: **12 passed** (hero visibility/slide controls/reduced motion, unconfigured promo safety, one product rail, and interactive-card HTML including Dark Jeans).
- `npm run typecheck`: passed.
- `npm run lint -- --quiet`: passed.
- `npm run build`: passed, including the existing security preparation, Prisma client generation and Next production build. Client generation does not apply database changes.
- Local customer browser checks: email login, wishlist persistence, mobile search, category navigation, product detail, quick add, server-confirmed cart, checkout shipping/payment form, account, order history/detail fixture, help/legal pages, and customer denial from seller editor: **14 checks passed, no page errors**.
- Local seller editor browser checks: save draft without publishing, preview reflects draft, explicit publication reaches storefront, Hero save/publish, Classic and Immersive Fashion publication/rendering without Dark Jeans CSS tokens: **6 checks passed, no page errors**. Local settings restored afterward.
- Functional subset of the existing product browser suite run with the Dark Jeans preset: streaming skeleton, touch/keyboard photo navigation, fullscreen/Escape/scroll lock, reduced motion, wishlist, option thumbnails, variant + quantity selection, real server cart mutation, server stock rejection and buy-now checkout entry: **10 checks passed, no page errors**. This is a subset, not a passing result for the unmodified full suite.

### Unresolved browser test

The existing `tests/single-product-ui-browser.mjs` was run against a disposable local database using its Classic preset. Its geometry assertion failed at 360px: the gallery was **x=16px, width=328px**, while the test requires x=0 and width=360px. The run stopped there. The temporary runner changed only its database name/port/evidence directory; the failed geometry assertion was retained. The shared Classic layout and product-detail stylesheet were not changed by this refactor. An identical-build baseline reproduction was not completed, so this is recorded as an unresolved test rather than claimed to be a proven pre-existing failure.

**Release assessment: prepare for review, not a clean all-tests-green release.** Resolve or baseline that Classic geometry assertion before a release. No production deployment, main merge or stable version was made.

Browser JSON evidence beside this report records the passing checks. Screenshots are retained in the local workspace under `output/dark-jeans-review/`; before/live captures are explicitly distinguished from the local public-data copy, and sample-preview captures are labeled separately.


## Final screenshot review

Final production build screenshots were captured and visually inspected at **360, 375, 390, 414, 430, 768, 1024, 1280, 1440 and 1920px**. Every capture waited for all images to load successfully. All ten widths have four actual catalog cards, zero horizontal document overflow, zero broken images and no browser page errors. Header navigation uses the desktop layout from 1024px; mobile/tablet controls stay below that threshold.

The final card image presentation uses bounded 400px intrinsic dimensions with Next image optimization and eager loading for this short four-product section. Square card geometry and the real source image URL remain unchanged. This removed the inconsistent deferred loading observed during the large-screen pass.

| Element | Reference comparison / final behavior |
| --- | --- |
| Announcement/header | Compact strip; 70px desktop and 62px tablet/mobile header; white native links and a thin gold active underline |
| Hero | One full-width artwork; no split card, rounding, hover crop or forced box ratio; seller mobile artwork remains independent |
| Categories | One thin-bordered panel; even desktop columns and an internal mobile scroll rail; real category icons tinted with the seller's accent |
| New Arrival | One 25%/75% composition with four square product cards on desktop; 112px introduction and 172px product rail on narrow screens |
| Promo | Unified artwork in the isolated reference-asset preview; absent in the real-data comparison because no seller promo asset is configured |
| Trust/footer | Unified compact trust row; four footer columns on desktop and two on mobile; existing links retained |

Before/live screenshots: `output/dark-jeans-review/before-live-{390,1024,1440}.png`.

Final real-public-data screenshots: `output/dark-jeans-review/after-{360,375,390,414,430,768,1024,1280,1440,1920}.png`.

Secondary preview-only composition check: `output/dark-jeans-review/preview-reference-assets-1024.png` (existing sample products/reference artwork, **not** the real storefront comparison).

Additional evidence: editor draft, checkout, and Classic/Immersive theme screenshots are in the same local output directory. `visual-metrics.json`, `customer-browser.json`, `editor-browser.json` and `product-functional-subset.json` accompany this report.
