# Editable WhatsApp sender and pairing startup repair

## Result

Admin → Settings → WhatsApp now includes a sender-number field and Save number.
Indonesian `08`, `62` and international `+62` inputs use the existing registration
phone normalizer. Admin authorization, same-origin checking and request size
limits are required before changes reach the private service.

The service owns the selected sender in the existing persistent SQLite volume.
`OPENWA_PHONE` is a legacy first-start seed only: it cannot overwrite an admin
choice after a restart or image rebuild. New installations can omit the seed
and configure the sender entirely in the dashboard.

Changing the sender requires explicit UI confirmation. It disables notification
preferences in the app and service, invalidates pending login challenges, stops
the old client and removes only that client's session artifacts. The new sender
must scan a fresh QR. Order history, event-deduplication records, customer consent
and opt-outs remain stored. The paired identity must still match the selected
sender before any OTP or notification can be sent. Concurrent changes/sends are
blocked while replacement is running.

## Startup finding

The pinned OpenWA 5.15.2 core sets its compact authentication browser profile
independently of `userDataDir`. Durable session-file storage instead defaults to
`process.cwd()` unless `sessionDataPath` is provided. The previous image ran in
root-owned `/service` as the node user, and only configured `userDataDir`.
That is a confirmed configuration defect and a plausible cause of the reported
failed pairing. The production exception itself has not been collected, so this
is not proof that it was the only VPS failure.

The adapter now sets `sessionDataPath` to `/data/sessions`, creates that private
directory, and runs the container in writable `/data`. Server and worker entry
points use absolute `/service/...` paths. The image build checks that Chromium's
actual binary exists and can report its version.

Known startup errors become fixed safe status messages (storage, missing browser,
browser launch, timeout, network, SDK mismatch, wrong paired number, or generic
failure). Only the fixed error code is emitted by the adapter's diagnostic log.
Raw exception text, QR data, sessions, provider credentials and message contents
are not returned to the admin. Connect shows progress immediately, polls while
pairing, prevents duplicate clicks and renders backend failure messages beside
the connection controls.

## Upgrade requirements

This change requires **both** an application deployment and rebuilding/recreating
the separate OpenWA service and worker from the same reviewed candidate. An
app-only GitHub deployment cannot update the already running service image.

Use the existing stable checkout
`/opt/streetstore27-openwa-c2c5d9d89dbd`, the existing Compose project and its
`openwa_data` volume. Record the current service image ID/tag for rollback before
rebuilding. Update the checkout to the exact reviewed CI-green candidate, rebuild
the `streetstore-openwa` image, then recreate `streetstore-openwa` and
`whatsapp-worker` using the updated Compose file. Do not remove volumes or run
database restores. No Prisma migration, runtime.env edit, new token or new
application credential mount is required for an already activated installation.

Deploy the matching app candidate using the normal protected GitHub workflow,
with the actual current application SHA (last confirmed `c2c5d9d...`) as its
precondition. Verify service/app health and available RAM/disk, then save the
desired sender in admin, click Connect and scan the new QR. Check an OTP from a
different customer phone and an opted-in test order before claiming live delivery.

For a service rollback, the older code still reads its legacy bootstrap number;
it will not understand a newly selected SQLite sender. Keep notifications off
until its selected/paired identity has been verified. Preserve all ledgers.

## Evidence and limits

Local checks cover 32 service/adapter tests on Node 24 and Node 22, six private
configuration tests, and focused admin UI/API regressions. The real pinned SDK
constructor and listener registration also succeeded without pairing an account.
The local runtime could not generate a real QR because its Chromium wrapper
points to an unavailable executable; this is not evidence about the VPS image.
Actual VPS pairing, resource use after Chromium starts, OTP delivery and order
notification delivery remain to be verified after upgrade.
