# StreetStore27: OpenWA on the store VPS

## Behavior

The store app calls `http://streetstore-openwa:8091` on its existing private
Docker network. It no longer calls the central Buattokosendiri WhatsApp relay.
The expected sender for this installation is **+6282211700060** (082211700060).
The owner scans WhatsApp's Linked devices QR in Admin → Settings → WhatsApp.
The saved browser session and SQLite ledger survive container restarts.

Login sends a six-digit OTP from the paired store number to the customer's
number. Codes expire after three minutes, lock after five failed attempts, and
are bound to the initiating browser and a single-use exchange. Only a keyed
digest is stored. Cooldown and rolling limits persist across restarts. The store's
existing account-link/password, email verification, role scope and session
revocation rules still apply. A WhatsApp code alone does not take over an
existing unlinked account or create an administrator. The sender cannot send
an OTP to itself; test with a different customer phone.
The WhatsApp login entry is independent of the temporary email-OTP pause;
turning off email recovery does not hide an enabled WhatsApp login. Disconnect
persists disabled notification preferences in both the app and the local service.

Order notifications require both the store preference and customer consent.
Events include creation, payment, preparation (optional), AWB, shipment,
completion, cancellation, return and refund status. The app's durable outbox
feeds the local service via its authenticated cron endpoint. The local ledger
deduplicates by immutable event ID. Interrupted or uncertain submissions remain
`unknown` and are never blindly resent. `submitted` means provider acceptance,
not delivered/read. This version does not claim recipient delivery receipts.
STOP/BERHENTI revokes local consent only for SDK-resolved phone identities;
opaque LIDs without a resolved sender phone are not treated as phone numbers.
Customers can also revoke consent in the store account.

## Files and boundaries

- `deploy/streetstore27-openwa/`: Node 24 service, pinned OpenWA 5.15.2, Chromium,
  private HTTP protocol, SQLite ledger, persistent browser, outbox worker.
- No published host port, public webhook, Docker socket or central credential.
- `/healthz` reports only that the HTTP process runs; it does **not** mean the
  WhatsApp session is paired. Admin status checks the runtime and paired phone.
- The Chromium child uses `--no-sandbox` inside the non-root, capability-dropped
  container. It receives no database credentials or Docker privileges. Container
  isolation is not a replacement for Chromium's sandbox.
- No application Prisma migration is introduced. Existing WhatsApp migrations
  must already be present in the installed ledger; verify before activation.
- Preparation writes only new private OpenWA configuration files. It never
  changes `runtime.env`, payment settings, databases, or running containers.

## Deployment sequence

This requires a **one-time VPS service installation** in addition to the usual
application image deployment. An ordinary app-only GitHub workflow does not
install new Docker services or mount the local credential automatically.
Do not claim activation from green CI alone.

1. Use a reviewed checkout at the exact CI-green candidate SHA. Record the live
   SHA from `/etc/single-store/version.json`, current app image ID, active Compose
   document and existing runtime configuration before making changes. Preserve
   the last rollback app image and database/media volumes.
2. Check disk and RAM (`df -h /opt/single-store`, `free -h`). The service has a 1 GiB
   memory limit and a Chromium image build. On the existing 2 GiB VPS, measure
   headroom before starting it alongside Next.js, Postgres and GoPay. Container
   build and real concurrent resource use have not been verified locally.
3. From the reviewed checkout, prepare private configuration:

   ```bash
   sudo python3 deploy/streetstore27-openwa/prepare.py --phone +6282211700060
   ```

   This requires an existing valid `APP_ORIGIN` and `CRON_SECRET` in
   `/etc/single-store/runtime.env`; it reuses the cron credential without printing
   it. Files are mode 0400 inside a mode 0700 host directory. Token/cron files
   belong to UID 1000 for the container's node user. Repeating preparation retains
   the token and installation UUID. It refuses an implicit phone/origin switch.

4. Validate Compose without printing resolved environment values, then build and
   start the local service and worker:

   ```bash
   sudo docker network inspect single-store_web >/dev/null
   sudo docker compose -f deploy/streetstore27-openwa/compose.yaml config --quiet
   sudo docker compose -f deploy/streetstore27-openwa/compose.yaml build streetstore-openwa
   sudo docker compose -f deploy/streetstore27-openwa/compose.yaml up -d
   ```

   Copy/retain the reviewed service checkout in a stable directory; do not delete
   it during application source cleanup. `streetstore27-openwa_openwa_data` is
   persistent private session/ledger data. Never prune its volume. The worker may
   find the app feature disabled until the next step; its outbox is durable.

5. Deploy the reviewed application candidate through the existing protected
   GitHub Actions app deployment flow. Do **not** merge the application branch
   into controller `main`. The production root helper still rejects infrastructure,
   workflow and migration changes; this change does not weaken those guards.
6. Apply `/etc/single-store/openwa/app.override.json` to the **actual active app
   Compose document** using the existing reviewed operator cutover procedure.
   Do not substitute the template `deploy/compose.yaml`: it may point at an old
   installed image. Persist the merged active document so future GitHub deployments
   retain the local credential mount and environment file. Recreate only the app
   using its verified current image, retaining the original Compose for rollback.
   The override contains only app env files and the local token mount.
7. In Admin → Settings → WhatsApp, click Hubungkan WhatsApp and scan using
   **082211700060**. Check actual status/phone. Enable notification preferences.
   A mismatched paired number cannot issue login codes or order messages.
8. With a separate consenting customer test account, verify OTP expiry, successful
   login/linking, one order status notification, and opt-out. Confirm all existing
   app, database, proxy and GoPay health checks are still healthy.

No production connection, QR scan, live OTP, live notification or GoPay change
is performed by this source change. If rollback is needed, restore the recorded
app Compose/image and stop only the two OpenWA services. Retain the private
session/ledger volume for investigation; do not restore databases automatically.

## Verification

`npm test` in the service directory runs synthetic protocol, browser adapter,
OTP, replay, cooldown, consent, dedup, restart and HTTP authorization tests.
`python3 -m unittest discover -s . -p 'test_*.py'` checks safe preparation.
The application unit suite invokes these without installing the SDK or launching
a real WhatsApp browser; SDK dependencies are pinned in the service lockfile.
Local verification passed 24 service/adapter tests, five configuration tests,
and 11 focused application tests (the latter include the service/config wrappers).
Live WhatsApp and a Docker image build require separate verification on a
disposable host before production activation.

SDK API references checked during implementation:

- https://openwa.dev/docs/concepts/create-client-and-drivers
- https://openwa.dev/docs/reference/events
- https://openwa.dev/docs/reference/create

The pinned SDK marks `getConnectionState` unsupported. The adapter uses runtime
READY, connection lifecycle events, and `getHostNumber` instead.
